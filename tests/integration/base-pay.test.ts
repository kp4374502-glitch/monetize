import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, validCampaign } from "./helpers";
import { campaignCreators, campaignMods, campaigns, clips, users } from "../../drizzle/schema";

const holder = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db/client", () => ({
  db: new Proxy({}, { get: (_t, p) => Reflect.get(holder.db as object, p) }),
}));

import * as campaignSvc from "@/lib/campaigns/service";
import * as svc from "@/lib/clips/service";
import * as basePay from "@/lib/clips/base-pay";

process.env.SCRAPECREATORS_API_KEY = "test-key";

/**
 * Base pay (Nov 2026): the Wayinvideo GTA6 model — $30 per approved post when tier-1 (US/UK/CA/AU) is at
 * least 30%, approved on an early recording, plus CPM on the 7-day recording; the post's total is the sum.
 */
let db: Awaited<ReturnType<typeof createTestDb>>;
let n = 0;
const tiktok = () => `https://www.tiktok.com/@u/video/${700000 + ++n}`;
const proof = "https://youtu.be/abcdefghijk";
const minutesAgo = (m: number) => Math.floor(Date.now() / 1000) - m * 60;
const fetchPostedMinutesAgo = (views: number, m: number) =>
  (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      aweme_detail: { statistics: { play_count: views, digg_count: 3 }, desc: "x", video: { cover: { url_list: [] } }, create_time: minutesAgo(m) },
    }),
  })) as unknown as typeof fetch;
const submit = (creator: string, campaignId: string, views = 100) =>
  svc.submitClip(creator, campaignId, tiktok(), { fetchImpl: fetchPostedMinutesAgo(views, 10), sleep: async () => {} });

async function campaign(name: string, pay: Record<string, unknown>) {
  const c = await campaignSvc.createCampaign("owner", { ...validCampaign, name, baseRate: 2, maxPayPerPost: 300, ...pay });
  await db.insert(campaignCreators).values([
    { campaignId: c.id, userId: "c1" },
    { campaignId: c.id, userId: "mod" },
  ]);
  await db.insert(campaignMods).values({ campaignId: c.id, userId: "mod", addedBy: "owner" });
  return c;
}
const wayin = { payoutType: "base_pay_cpm", basePayAmount: 30, basePayMinTier1Pct: 30 };

beforeAll(async () => {
  db = await createTestDb();
  holder.db = db;
  await db.insert(users).values([
    { id: "owner", username: "owner", isPlatformOwner: true },
    { id: "c1", username: "c1" },
    { id: "mod", username: "mod" },
  ]);
});

describe("campaign pay type", () => {
  it("stores Base pay + CPM with its amount and tier-1 minimum; CPM-only clears them", async () => {
    const c = await campaign("Wayin", wayin);
    expect(c).toMatchObject({ payoutType: "base_pay_cpm", basePayAmount: "30.00", basePayMinTier1Pct: "30.00" });
    const plain = await campaign("Plain", { payoutType: "cpm", basePayAmount: 99 });
    expect(plain).toMatchObject({ payoutType: "cpm", basePayAmount: null, basePayMinTier1Pct: null });
  });

  it("base pay needs an amount", async () => {
    await expect(campaign("No amount", { payoutType: "base_pay_cpm" })).rejects.toThrow(/base pay per approved post/);
  });

  it("a live campaign switches CPM only <-> Base pay + CPM, but never to or from Base pay only", async () => {
    const c = await campaign("Switch", { payoutType: "cpm" });
    await campaignSvc.updatePayType("owner", c.id, wayin);
    const [row] = await db.select().from(campaigns).where(eq(campaigns.id, c.id));
    expect(row).toMatchObject({ payoutType: "base_pay_cpm", basePayAmount: "30.00" });
    await expect(campaignSvc.updatePayType("owner", c.id, { payoutType: "base_pay", basePayAmount: 30 })).rejects.toThrow(/only be chosen when a campaign is created/);
    await expect(campaignSvc.updatePayType("mod", c.id, wayin)).rejects.toThrow(/Access denied/);
  });

  it("Explore and the Join screen carry the pay type", async () => {
    const c = await campaign("Shown", wayin);
    const card = (await campaignSvc.listDiscoverCampaigns(null)).find((r) => r.id === c.id)!;
    expect(card).toMatchObject({ payoutType: "base_pay_cpm", basePayAmount: 30, rate: 2 });
    expect(await campaignSvc.getJoinableCampaign(c.id)).toMatchObject({ payoutType: "base_pay_cpm", basePayAmount: "30.00" });
  });
});

describe("Base pay + CPM post (Wayinvideo)", () => {
  it("full flow: recording -> Post Approve -> base pay $30 -> CPM on the 7-day proof -> total $42", async () => {
    const c = await campaign("Wayin flow", wayin);
    const { clip } = await submit("c1", c.id, 100); // only 100 views: no view minimum for base pay
    expect(clip.status).toBe("awaiting_analytics"); // CPM still waits for the 7-day proof

    await basePay.attachBasePayProof("c1", c.id, clip.id, proof); // straight away, no 7-day wait
    await expect(basePay.reviewBasePay("mod", c.id, clip.id, 34)).rejects.toThrow(/Post Approve this post first/);
    await svc.clipApprove("owner", c.id, clip.id);
    const approved = await basePay.reviewBasePay("mod", c.id, clip.id, 34);
    expect(approved).toMatchObject({ basePayStatus: "approved", basePayAmount: "30.00", basePayTier1Pct: "34.00", status: "awaiting_analytics" });

    // It's owed now: the queue's awaiting-payment list and the totals include it.
    const queue = await svc.getReviewQueue("owner", c.id);
    expect(queue.awaitingPayment.map((r) => r.clip.id)).toContain(clip.id);
    expect((await svc.getClipHistory("owner", c.id)).totals).toMatchObject({ owed: "30.00", baseOwed: "30.00" });

    // Day 7: CPM proof + % -> CPM earnings on top. $2 CPM ceiling at 50%+ of the divisor, 6,000 views -> $12.
    await db.update(clips).set({ status: "pending", videoProofUrl: proof, views: 6000 }).where(eq(clips.id, clip.id));
    await svc.setQualifyingAudiencePct("mod", c.id, clip.id, 60);
    await svc.reviewClip("mod", c.id, clip.id, { action: "approve" });
    const totals = (await svc.getClipHistory("owner", c.id)).totals;
    expect(totals).toMatchObject({ owed: "42.00", baseOwed: "30.00" });
    const roster = await svc.getCreatorRoster("owner", c.id);
    expect(roster.find((r) => r.userId === "c1")).toMatchObject({ earned: "42.00", owed: "42.00" });
  });

  it("below the tier-1 minimum, base pay is refused but the post can still earn CPM", async () => {
    const c = await campaign("Wayin low", wayin);
    const { clip } = await submit("c1", c.id);
    await basePay.attachBasePayProof("c1", c.id, clip.id, proof);
    await svc.clipApprove("owner", c.id, clip.id);
    const r = await basePay.reviewBasePay("mod", c.id, clip.id, 29.99);
    expect(r).toMatchObject({ basePayStatus: "rejected", basePayAmount: null, status: "awaiting_analytics" });
    expect(r.basePayRejectionReason).toMatch(/29\.99%, below the 30% needed/);
    expect(await basePay.reviewBasePay("owner", c.id, clip.id, 30)).toMatchObject({ basePayStatus: "approved" }); // exactly 30% qualifies
  });

  it("Max pay per post ($300) caps only the CPM line; base pay is never cut", async () => {
    const c = await campaign("Wayin cap", wayin);
    const { clip } = await submit("c1", c.id);
    await basePay.attachBasePayProof("c1", c.id, clip.id, proof);
    await svc.clipApprove("owner", c.id, clip.id);
    await basePay.reviewBasePay("mod", c.id, clip.id, 50);
    await db.update(clips).set({ status: "pending", videoProofUrl: proof, views: 1_000_000 }).where(eq(clips.id, clip.id));
    const priced = await svc.setQualifyingAudiencePct("mod", c.id, clip.id, 100);
    expect(priced.payout).toBe("300.00"); // $2,000 earned, capped at $300
    await svc.reviewClip("mod", c.id, clip.id, { action: "approve" });
    expect((await svc.getClipHistory("owner", c.id)).totals.owed).toBe("330.00");
  });

  it("base pay and CPM are marked paid separately, Owner/Admin only, each counted in the budget once", async () => {
    const c = await campaign("Wayin pay", wayin);
    const { clip } = await submit("c1", c.id);
    await basePay.attachBasePayProof("c1", c.id, clip.id, proof);
    await svc.clipApprove("owner", c.id, clip.id);
    await basePay.reviewBasePay("mod", c.id, clip.id, 40);
    await expect(basePay.markBasePayPaid("mod", c.id, clip.id)).rejects.toThrow(/Access denied/);
    await basePay.markBasePayPaid("owner", c.id, clip.id);
    await expect(basePay.markBasePayPaid("owner", c.id, clip.id)).rejects.toThrow(/already marked paid/);
    const [after] = await db.select().from(campaigns).where(eq(campaigns.id, c.id));
    expect(after.budgetSpent).toBe("30.00");
    expect((await svc.getClipHistory("owner", c.id)).totals).toMatchObject({ paid: "30.00", basePaid: "30.00", owed: "0.00" });
    // Paid base pay is frozen.
    await expect(basePay.reviewBasePay("owner", c.id, clip.id, 10)).rejects.toThrow(/already been paid/);
    // The payouts page lists it no more; the paid total includes it.
    const overview = await svc.getPayoutsOverview("owner");
    expect(overview.rows.map((r) => r.clip.id)).not.toContain(clip.id);
    expect(overview.paidAllTime).toBeGreaterThanOrEqual(30);
  });

  it("guards: no recording, own post, other campaigns, a Mod overriding another reviewer", async () => {
    const c = await campaign("Wayin guards", wayin);
    const { clip } = await submit("c1", c.id);
    await svc.clipApprove("owner", c.id, clip.id);
    await expect(basePay.reviewBasePay("mod", c.id, clip.id, 40)).rejects.toThrow(/hasn't attached a base pay recording/);
    await expect(basePay.attachBasePayProof("mod", c.id, clip.id, proof)).rejects.toThrow(/Post not found/); // not their post
    await expect(basePay.attachBasePayProof("c1", c.id, clip.id, "https://example.com/x")).rejects.toThrow(/YouTube \(unlisted\) or Google Drive/);
    await basePay.attachBasePayProof("c1", c.id, clip.id, proof);
    const other = await campaign("Other tenant", wayin);
    await expect(basePay.reviewBasePay("mod", other.id, clip.id, 40)).rejects.toThrow(/Post not found/);
    await basePay.reviewBasePay("owner", c.id, clip.id, 20); // owner refuses
    await expect(basePay.reviewBasePay("mod", c.id, clip.id, 40)).rejects.toThrow(/only an Admin or Owner can change/);
    const { clip: own } = await submit("mod", c.id);
    await basePay.attachBasePayProof("mod", c.id, own.id, proof);
    await svc.clipApprove("owner", c.id, own.id);
    await expect(basePay.reviewBasePay("mod", c.id, own.id, 40)).rejects.toThrow(/your own post/);
  });

  it("a refused recording can be replaced and goes back for review", async () => {
    const c = await campaign("Wayin retry", wayin);
    const { clip } = await submit("c1", c.id);
    await basePay.attachBasePayProof("c1", c.id, clip.id, proof);
    await svc.clipApprove("owner", c.id, clip.id);
    await basePay.reviewBasePay("mod", c.id, clip.id, 10);
    const again = await basePay.attachBasePayProof("c1", c.id, clip.id, "https://drive.google.com/file/d/abc/view");
    expect(again).toMatchObject({ basePayStatus: null, basePayTier1Pct: null });
    await basePay.reviewBasePay("mod", c.id, clip.id, 45);
    await expect(basePay.attachBasePayProof("c1", c.id, clip.id, proof)).rejects.toThrow(/already approved/);
  });

  it("a CPM-only campaign has no base pay", async () => {
    const c = await campaign("CPM only", { payoutType: "cpm" });
    const { clip } = await submit("c1", c.id);
    await expect(basePay.attachBasePayProof("c1", c.id, clip.id, proof)).rejects.toThrow(/doesn't pay base pay/);
  });
});

describe("Base pay only post", () => {
  it("goes straight to review, has no CPM step, and its base pay decision is the post's", async () => {
    const c = await campaign("Base only", { payoutType: "base_pay", basePayAmount: 15, baseRate: 0 });
    const { clip } = await submit("c1", c.id, 50);
    expect(clip.status).toBe("pending");
    await expect(svc.reviewClip("mod", c.id, clip.id, { action: "approve" })).rejects.toThrow(/base pay only/);
    await expect(svc.attachVideoProof("c1", c.id, clip.id, proof)).rejects.toThrow(/base pay only/);
    await basePay.attachBasePayProof("c1", c.id, clip.id, proof);
    await svc.clipApprove("owner", c.id, clip.id);
    expect(await basePay.reviewBasePay("mod", c.id, clip.id, 31)).toMatchObject({ status: "approved", basePayAmount: "15.00", payout: null });
    expect((await svc.getClipHistory("owner", c.id)).totals.owed).toBe("15.00");

    const { clip: low } = await submit("c1", c.id, 50);
    await basePay.attachBasePayProof("c1", c.id, low.id, proof);
    await svc.clipApprove("owner", c.id, low.id);
    const refused = await basePay.reviewBasePay("mod", c.id, low.id, 5);
    expect(refused.status).toBe("rejected");
    expect(refused.rejectionReason).toMatch(/below the 30% needed/);
  });
});
