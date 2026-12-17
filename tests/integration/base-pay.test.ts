import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, validCampaign } from "./helpers";
import { campaignCreators, campaignMods, campaigns, clips, notifications, users } from "../../drizzle/schema";

const holder = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db/client", () => ({
  db: new Proxy({}, { get: (_t, p) => Reflect.get(holder.db as object, p) }),
}));

import * as campaignSvc from "@/lib/campaigns/service";
import * as svc from "@/lib/clips/service";
import * as basePay from "@/lib/clips/base-pay";

process.env.SCRAPECREATORS_API_KEY = "test-key";

/**
 * Base pay: the Wayinvideo GTA6 model — $30 per approved post when tier-1 (US/UK/CA/AU) is at least 30%,
 * plus CPM on its views; the post's total is the sum. Since Dec 2026 both come from ONE analytics proof
 * (7 days after the post goes live) and ONE Analytics Approve; there is no separate early recording.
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

  it("a base pay campaign can start with no amount (Set by team), and a typed $0 is still refused", async () => {
    const c = await campaign("No amount", { payoutType: "base_pay_cpm" });
    expect(c).toMatchObject({ payoutType: "base_pay_cpm", basePayAmount: null });
    await expect(campaignSvc.updatePayType("owner", c.id, { payoutType: "base_pay_cpm", basePayAmount: "0", basePayMinTier1Pct: "30" })).rejects.toThrow(/more than \$0/);
    const set = await campaignSvc.updatePayType("owner", c.id, { payoutType: "base_pay_cpm", basePayAmount: "", basePayMinTier1Pct: "40" });
    expect(set).toMatchObject({ payoutType: "base_pay_cpm", basePayAmount: null, basePayMinTier1Pct: "40.00" });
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

describe("Base pay + CPM post (Wayinvideo): one analytics proof, one Analytics Approve", () => {
  const ageToEightDays = (id: string, views: number) =>
    db.update(clips).set({ postedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000), views }).where(eq(clips.id, id));
  const row = async (id: string) => (await db.select().from(clips).where(eq(clips.id, id)))[0];
  /** A post that's a week old, has its analytics proof, is Post Approved and has the tier-1 % saved. */
  async function ready(campaignId: string, pct: number, views = 6000, creator = "c1") {
    const { clip } = await submit(creator, campaignId, views);
    await ageToEightDays(clip.id, views);
    await svc.attachVideoProof(creator, campaignId, clip.id, proof);
    await svc.clipApprove("owner", campaignId, clip.id);
    await svc.setQualifyingAudiencePct("owner", campaignId, clip.id, pct);
    return clip.id;
  }

  it("full flow: wait 7 days -> proof -> Post Approve -> % -> Analytics Approve gives base pay $30 + CPM $12", async () => {
    const c = await campaign("Wayin flow", wayin);
    const { clip } = await submit("c1", c.id, 6000);
    expect(clip.status).toBe("awaiting_analytics");
    // The early base pay recording and its separate review are gone.
    await expect(basePay.attachBasePayProof("c1", c.id, clip.id, proof)).rejects.toThrow(/one analytics proof/);
    await expect(basePay.reviewBasePay("owner", c.id, clip.id, 60)).rejects.toThrow(/one analytics proof/);
    await expect(svc.attachVideoProof("c1", c.id, clip.id, proof)).rejects.toThrow(/7 days after the post went live/);

    await ageToEightDays(clip.id, 6000);
    await svc.attachVideoProof("c1", c.id, clip.id, proof);
    await expect(svc.reviewClip("mod", c.id, clip.id, { action: "approve" })).rejects.toThrow(/Post Approve this post first/);
    await svc.clipApprove("owner", c.id, clip.id);
    await expect(svc.reviewClip("mod", c.id, clip.id, { action: "approve" })).rejects.toThrow(/Enter the tier-1 %/);

    await svc.setQualifyingAudiencePct("mod", c.id, clip.id, 60);
    expect(await row(clip.id)).toMatchObject({ basePayStatus: null }); // saving the % alone decides nothing
    await svc.reviewClip("mod", c.id, clip.id, { action: "approve" });
    expect(await row(clip.id)).toMatchObject({ status: "approved", payout: "12.00", basePayStatus: "approved", basePayAmount: "30.00", basePayTier1Pct: "60.00" });
    expect((await svc.getClipHistory("owner", c.id)).totals).toMatchObject({ owed: "42.00", baseOwed: "30.00" });
    expect((await svc.getCreatorRoster("owner", c.id)).find((r) => r.userId === "c1")).toMatchObject({ earned: "42.00", owed: "42.00" });
    const notes = await db.select().from(notifications).where(eq(notifications.clipId, clip.id));
    expect(notes.map((n) => n.message)).toContain("Your post's analytics were approved. Base pay $30.00 added.");
  });

  it("below the tier-1 minimum, base pay is refused but CPM is still earned; correcting the % re-decides it", async () => {
    const c = await campaign("Wayin low", wayin);
    const id = await ready(c.id, 29.99);
    await svc.reviewClip("mod", c.id, id, { action: "approve" });
    const low = await row(id);
    expect(low).toMatchObject({ status: "approved", basePayStatus: "rejected", basePayAmount: null });
    expect(low.basePayRejectionReason).toMatch(/29\.99%, below the 30% needed/);
    expect(Number(low.payout)).toBeGreaterThan(0);
    const fixed = await svc.setQualifyingAudiencePct("owner", c.id, id, 30); // exactly 30% qualifies
    expect(fixed).toMatchObject({ basePayStatus: "approved", basePayAmount: "30.00" });
  });

  it("Max pay per post ($300) caps only the CPM line; base pay is never cut", async () => {
    const c = await campaign("Wayin cap", wayin);
    const id = await ready(c.id, 100, 1_000_000);
    expect((await row(id)).payout).toBe("300.00");
    await svc.reviewClip("mod", c.id, id, { action: "approve" });
    expect((await svc.getClipHistory("owner", c.id)).totals.owed).toBe("330.00");
  });

  it("rejecting withdraws unpaid base pay, and an Admin/Owner reversal restores it", async () => {
    const c = await campaign("Wayin reject", wayin);
    const id = await ready(c.id, 40);
    await svc.reviewClip("mod", c.id, id, { action: "approve" });
    await svc.reviewClip("owner", c.id, id, { action: "reject", reason: "Reused video" });
    expect(await row(id)).toMatchObject({ status: "rejected", basePayStatus: "rejected", basePayAmount: null, basePayRejectionReason: "Post rejected: Reused video" });
    expect((await svc.getClipHistory("owner", c.id)).totals.owed).toBe("0.00");
    await expect(svc.reviewClip("mod", c.id, id, { action: "approve" })).rejects.toThrow(/only an Admin or Owner/);
    await svc.reviewClip("owner", c.id, id, { action: "approve" });
    expect(await row(id)).toMatchObject({ status: "approved", basePayStatus: "approved", basePayAmount: "30.00" });
  });

  it("a post rejected before any proof or % can still be reversed: proof, then %, then Analytics Approve", async () => {
    const c = await campaign("Wayin early reject", wayin);
    const { clip } = await submit("c1", c.id, 71);
    await ageToEightDays(clip.id, 71);
    await svc.reviewClip("owner", c.id, clip.id, { action: "reject", reason: "Video not available" });
    await svc.clipApprove("owner", c.id, clip.id);

    expect((await svc.attachVideoProof("c1", c.id, clip.id, proof)).status).toBe("rejected"); // proof alone reverses nothing
    await expect(svc.reviewClip("owner", c.id, clip.id, { action: "approve" })).rejects.toThrow(/Enter the tier-1 %/);
    await svc.setQualifyingAudiencePct("owner", c.id, clip.id, 45);
    expect(await row(clip.id)).toMatchObject({ status: "rejected", basePayStatus: "rejected", basePayAmount: null }); // nor does saving the %
    expect((await svc.getClipHistory("owner", c.id)).totals.owed).toBe("0.00");

    await svc.reviewClip("owner", c.id, clip.id, { action: "approve" });
    expect(await row(clip.id)).toMatchObject({ status: "approved", rejectionReason: null, basePayStatus: "approved", basePayAmount: "30.00", basePayRejectionReason: null });
    expect((await svc.getClipHistory("owner", c.id)).totals.owed).toBe("30.00"); // 71 views: under the minimum, no CPM
  });

  it("base pay and CPM are marked paid separately, Owner/Admin only; paid base pay is never taken back", async () => {
    const c = await campaign("Wayin pay", wayin);
    const id = await ready(c.id, 40);
    await svc.reviewClip("mod", c.id, id, { action: "approve" });
    await expect(basePay.markBasePayPaid("mod", c.id, id)).rejects.toThrow(/Access denied/);
    await basePay.markBasePayPaid("owner", c.id, id);
    await expect(basePay.markBasePayPaid("owner", c.id, id)).rejects.toThrow(/already marked paid/);
    expect((await db.select().from(campaigns).where(eq(campaigns.id, c.id)))[0].budgetSpent).toBe("30.00");
    await svc.setQualifyingAudiencePct("owner", c.id, id, 5);
    expect(await row(id)).toMatchObject({ basePayStatus: "approved", basePayPaidStatus: "paid" });
    await svc.reviewClip("owner", c.id, id, { action: "reject", reason: "x" });
    expect(await row(id)).toMatchObject({ status: "rejected", basePayStatus: "approved", basePayAmount: "30.00", basePayPaidStatus: "paid" });
  });

  it("a post can be approved with no amount, and then the Admin/Owner sets its amount per post", async () => {
    const c = await campaign("Per post", { payoutType: "base_pay_cpm", basePayMinTier1Pct: 30 }); // no campaign amount
    const id = await ready(c.id, 40);
    await svc.reviewClip("mod", c.id, id, { action: "approve" }); // Analytics Approve, with no campaign amount
    expect(await row(id)).toMatchObject({ status: "approved", basePayStatus: "approved", basePayAmount: null, basePayTier1Pct: "40.00" });
    await expect(basePay.setBasePayAmount("mod", c.id, id, 45)).rejects.toThrow(/Access denied/);
    await expect(basePay.setBasePayAmount("owner", c.id, id, 0)).rejects.toThrow(/more than \$0/);
    await expect(basePay.markBasePayPaid("owner", c.id, id)).rejects.toThrow(/amount hasn't been set/);
    await basePay.setBasePayAmount("owner", c.id, id, 45);
    expect(await row(id)).toMatchObject({ basePayStatus: "approved", basePayAmount: "45.00" });
    await basePay.markBasePayPaid("owner", c.id, id);
    expect((await db.select().from(campaigns).where(eq(campaigns.id, c.id)))[0].budgetSpent).toBe("45.00");
    await expect(basePay.setBasePayAmount("owner", c.id, id, 50)).rejects.toThrow(/already been paid/);
    expect(await row(id)).toMatchObject({ basePayAmount: "45.00", basePayPaidStatus: "paid" });
  });

  it("an Admin/Owner can set a post's amount before it's approved, and that amount is credited on approval", async () => {
    const c = await campaign("Amount first", { payoutType: "base_pay_cpm", basePayMinTier1Pct: 30 });
    const id = await ready(c.id, 40);
    await expect(basePay.setBasePayAmount("mod", c.id, id, 45)).rejects.toThrow(/Access denied/);
    await basePay.setBasePayAmount("owner", c.id, id, 45);
    expect(await row(id)).toMatchObject({ basePayStatus: null, basePayAmount: "45.00" });
    await svc.reviewClip("mod", c.id, id, { action: "approve" });
    expect(await row(id)).toMatchObject({ status: "approved", basePayStatus: "approved", basePayAmount: "45.00" });
  });

  it("refuses an approval whose base pay + CPM would exceed the budget, changing nothing", async () => {
    const c = await campaign("Wayin budget", { ...wayin, totalBudget: 35 });
    const id = await ready(c.id, 60); // CPM $12 fits, $12 + $30 does not
    await expect(svc.reviewClip("owner", c.id, id, { action: "approve" })).rejects.toThrow(/exceed the campaign's total budget/);
    expect(await row(id)).toMatchObject({ status: "pending", basePayStatus: null });
  });

  it("guards: other campaigns and a Mod's own post", async () => {
    const c = await campaign("Wayin guards", wayin);
    const other = await campaign("Other tenant", wayin);
    const id = await ready(c.id, 40);
    await expect(svc.reviewClip("mod", other.id, id, { action: "approve" })).rejects.toThrow(/Post not found/);
    const own = await ready(c.id, 40, 6000, "mod");
    await expect(svc.reviewClip("mod", c.id, own, { action: "approve" })).rejects.toThrow(/your own post/);
  });

  it("a CPM-only campaign has no base pay, and its approval rules are unchanged", async () => {
    const c = await campaign("CPM only", { payoutType: "cpm" });
    const { clip } = await submit("c1", c.id);
    await expect(basePay.attachBasePayProof("c1", c.id, clip.id, proof)).rejects.toThrow(/doesn't pay base pay/);
    await ageToEightDays(clip.id, 6000);
    await svc.attachVideoProof("c1", c.id, clip.id, proof);
    await svc.reviewClip("mod", c.id, clip.id, { action: "approve" }); // no Post Approve or % needed, as before
    expect(await row(clip.id)).toMatchObject({ status: "approved", basePayStatus: null, basePayAmount: null });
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
