import { auth, currentUser } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { db } from "../db/client";
import { users } from "../../drizzle/schema";

const isUniqueViolation = (e: unknown) =>
  String((e as { cause?: { code?: string }; code?: string })?.cause?.code ?? (e as { code?: string })?.code) === "23505";

/**
 * Returns the signed-in Clerk user's ID, mirroring them into `users` on first sight.
 *
 * A brand-new user's first page load can run this from two requests at once. Both inserts race;
 * `ON CONFLICT (id)` only arbitrates the id index, so Postgres reports the loser's clash on the
 * *username* unique index instead of skipping it (seen in production, Nov 2026). If our own row is
 * there afterwards, that was the race and all is well. If it isn't, the username genuinely belongs
 * to a different account id — that needs a human, never a silent rename or a skipped row.
 */
export async function requireUserId(): Promise<string> {
  const { userId } = await auth();
  if (!userId) throw new Error("Not signed in.");
  const u = await currentUser();
  const username = u?.username ?? userId;
  try {
    await db.insert(users).values({ id: userId, username }).onConflictDoNothing({ target: users.id });
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    const [mine] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
    if (mine) return userId;
    throw new Error(`The username "${username}" is already linked to a different account. Ask an admin to sort it out.`);
  }
  return userId;
}
