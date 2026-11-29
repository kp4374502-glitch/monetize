import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * requireUserId on a brand-new user's first visit (production, Nov 2026): two requests raced, and the
 * loser's INSERT ... ON CONFLICT (id) failed on the *username* unique index instead of skipping.
 */
const state = vi.hoisted(() => ({
  userId: "user_new" as string | null,
  insertError: null as unknown,
  existingRow: null as { id: string } | null,
  inserted: [] as unknown[],
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: state.userId }),
  currentUser: async () => ({ username: "tarikultori" }),
}));
vi.mock("@/lib/db/client", () => ({
  db: {
    insert: () => ({
      values: (v: unknown) => ({
        onConflictDoNothing: async () => {
          if (state.insertError) throw state.insertError;
          state.inserted.push(v);
        },
      }),
    }),
    select: () => ({ from: () => ({ where: () => ({ limit: async () => (state.existingRow ? [state.existingRow] : []) }) }) }),
  },
}));

import { requireUserId } from "@/lib/auth/ensure-user";

const usernameClash = Object.assign(new Error("Failed query: insert into users"), {
  cause: { code: "23505", constraint_name: "users_username_unique" },
});

beforeEach(() => Object.assign(state, { userId: "user_new", insertError: null, existingRow: null, inserted: [] }));

describe("requireUserId", () => {
  it("mirrors a new user into users and returns their id", async () => {
    await expect(requireUserId()).resolves.toBe("user_new");
    expect(state.inserted).toEqual([{ id: "user_new", username: "tarikultori" }]);
  });

  it("lost the first-visit race: the username clash is ours, so it carries on", async () => {
    state.insertError = usernameClash;
    state.existingRow = { id: "user_new" }; // the other request's insert of the same user won
    await expect(requireUserId()).resolves.toBe("user_new");
  });

  it("the username really belongs to a different account: a clear error, never a silent skip", async () => {
    state.insertError = usernameClash;
    state.existingRow = null;
    await expect(requireUserId()).rejects.toThrow(/already linked to a different account/);
  });

  it("any other database error still fails loudly", async () => {
    state.insertError = Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });
    await expect(requireUserId()).rejects.toThrow(/connection refused/);
  });

  it("signed out: refuses", async () => {
    state.userId = null;
    await expect(requireUserId()).rejects.toThrow(/Not signed in/);
  });
});
