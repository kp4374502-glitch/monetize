import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, validCampaign } from "./helpers";
import { campaignCreators, campaignMods, campaigns, clips, users } from "../../drizzle/schema";

const holder = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db/client", () => ({
  db: new Proxy({}, { get: (_t, p) => Reflect.get(holder.db as object, p) }),
}));

import * as campaignSvc from "@/lib/campaigns/service";
import { getCampaignBudget, getClipHistory, getReviewQueue } from "@/lib/clips/service";
import { budgetSummary } from "@/lib/campaigns/budget";

/** The figures behind the Budget card, which everyone on a campaign now sees. */
let db: Awaited<ReturnType<typeof createTestDb>>;
let A: string;
let B: string;
let n = 0;

const post = (campaignId: string, over: Partial<typeof clips.$inferInsert>) => ({
  campaignId,
  creatorUserId: "c1",
  platform: "tiktok" as const,
  url: `https://www.tiktok.com/@u/video/${7_000_000 + ++n}`,
  views: 1000,
  ...over,
});

beforeAll(async () => {
  db = await createTestDb();
  holder.db = db;
  await db.insert(users).values(["owner", "mod1", "brandviewer", "c1", "c2", "outsider"].map((id) => ({ id, username: id, isPlatformOwner: id === "owner" })));
  A = (await campaignSvc.createCampaign("owner", { ...validCampaign, name: "A", totalBudget: 2000 })).id;
  B = (await campaignSvc.createCampaign("owner", { ...validCampaign, name: "B" })).id;
  await db.insert(campaignMods).values({ campaignId: A, userId: "mod1", addedBy: "owner" });
  await db.insert(campaignCreators).values([{ campaignId: A, userId: "c1" }, { campaignId: B, userId: "c2" }]);
  await campaignSvc.addBrand("owner", A, "brandviewer");

  await db.insert(clips).values([
    post(A, { status: "approved", payout: "100.10" }), // approved, not paid
    post(A, { status: "approved", paidStatus: "paid", payout: "50.00" }), // paid
    post(A, { status: "pending", basePayStatus: "approved", basePayAmount: "30.00" }), // base pay approved, CPM still to review
    post(A, { status: "awaiting_analytics", payout: "999.00" }), // priced but not approved: not spent
    post(A, { status: "rejected", payout: "999.00" }),
    post(A, { status: "approved", payout: "999.00", deletedAt: new Date() }), // deleted and never paid
    post(B, { creatorUserId: "c2", status: "approved", payout: "777.00" }), // another campaign
    post(B, { creatorUserId: "c2", status: "pending" }),
  ]);
});

describe("getCampaignBudget", () => {
  it("counts paid and approved-not-paid separately, for this campaign only", async () => {
    const b = await getCampaignBudget("owner", A);
    expect(b).toEqual({ paid: "50.00", owed: "130.10", pendingCount: 2, views: 5000 });
    expect(budgetSummary({ totalBudget: "2000.00", paid: b.paid, approvedUnpaid: b.owed })).toMatchObject({ spent: 180.1, remaining: 1819.9 });
  });

  it("is the same data the reviewer dashboard uses", async () => {
    const history = await getClipHistory("mod1", A);
    const queue = await getReviewQueue("mod1", A);
    expect(await getCampaignBudget("mod1", A)).toEqual({ paid: history.totals.paid, owed: history.totals.owed, pendingCount: queue.pending.length, views: history.totals.views });
  });

  it("gives creators the money and count but no views (so no Effective CPM); brand viewers get views", async () => {
    expect(await getCampaignBudget("c1", A)).toEqual({ paid: "50.00", owed: "130.10", pendingCount: 2, views: null });
    expect((await getCampaignBudget("brandviewer", A)).views).toBe(5000);
  });

  it("refuses anyone with no role on the campaign", async () => {
    for (const [actor, campaign] of [["outsider", A], ["c2", A], ["c1", B], ["brandviewer", B]]) {
      await expect(getCampaignBudget(actor, campaign)).rejects.toThrow(/Access denied/);
    }
  });

  it("writes nothing", async () => {
    const before = await db.select().from(campaigns).where(eq(campaigns.id, A));
    await getCampaignBudget("c1", A);
    expect(await db.select().from(campaigns).where(eq(campaigns.id, A))).toEqual(before);
  });
});
