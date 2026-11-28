import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { isPlatformAdmin, isPlatformOwner } from "@/lib/auth/roles";
import { buttonVariants } from "@/components/ui/button";

/**
 * Header link to /payouts, for whoever can actually mark a post paid — the platform Owner and
 * Admins. Mods review but never pay, so they never see it. Mirrors TeamLink's defensive shape: a
 * header must never throw a whole page down over an auth hiccup.
 */
export async function PayoutsLink() {
  let userId: string | null = null;
  try {
    ({ userId } = await auth());
  } catch {
    return null;
  }
  if (!userId) return null;
  try {
    if (!((await isPlatformOwner(userId)) || (await isPlatformAdmin(userId)))) return null;
  } catch {
    return null;
  }
  return (
    <Link
      href="/payouts"
      className={buttonVariants({ variant: "ghost", size: "sm", className: "hidden sm:inline-flex" })}
    >
      Payouts
    </Link>
  );
}
