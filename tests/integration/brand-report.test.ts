import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, validCampaign } from "./helpers";
import { clips, platformAdmins, users } from "../../drizzle/schema";

const holder = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db/client", () => ({
  db: new Proxy({}, { get: (_t, p) => Reflect.get(holder.db as object, p) }),
}));

import * as campaignSvc from "@/lib/campaigns/service";
import { brandReportCsv, brandReportToken, buildBrandReport, isValidBrandReportToken } from "@/lib/reports/brand-report";
import { GET } from "@/app/api/reports/brand/[campaignId]/route";

/**
 * The Wayinvideo brand report: creators are paid $2/1K + $30 base pay; the brand's sheet shows CPM at
 * $4/1K (same formula, cap doubled to $600), the real base pay, and no creator's name unless an Owner
 * has turned names on for the campaign.
 */
let db: Awaited<ReturnType<typeof createTestDb>>;
let camp: string;
let other: string;
const SECRET = "test-report-secret";
const proof = "https://youtu.be/abcdefghijk";

const clip = (o: Partial<typeof clips.$inferInsert>) => ({
  campaignId: camp,
  creatorUserId: "secretcreator",
  platform: "tiktok" as const,
  url: `https://www.tiktok.com/@u/video/${Math.floor(Math.random() * 1e12)}`,
  ...o,
});

beforeAll(async () => {
  db = await createTestDb();
  holder.db = db;
  await db.insert(users).values([
    { id: "owner", username: "owner", isPlatformOwner: true },
    { id: "secretcreator", username: "secretcreator" },
  ]);
  camp = (
    await campaignSvc.createCampaign("owner", {
      ...validCampaign,
      name: "GTA6 UGC",
      brandName: "Wayinvideo",
      baseRate: 2,
      divisor: 30,
      maxPayPerPost: 300,
      viewMinimum: 1000,
      totalBudget: 2000,
      payoutType: "base_pay_cpm",
      basePayAmount: 30,
      basePayMinTier1Pct: 30,
    })
  ).id;
  other = (await campaignSvc.createCampaign("owner", { ...validCampaign, name: "Other brand" })).id;

  let minute = 0; // distinct submission times, so post numbers are deterministic
  const day = (d: number) => new Date(Date.UTC(2026, 10, d, 12, minute++));
  await db.insert(clips).values([
    // #1 fully approved: base pay $30 + CPM at 60% (full rate): creator $12 on 6,000 views -> brand $24
    clip({ submittedAt: day(20), views: 6000, clipApproved: true, basePayStatus: "approved", basePayAmount: "30.00", basePayTier1Pct: "34",
      status: "approved", videoProofUrl: proof, qualifyingAudiencePct: "60", cpm: "2.0000", earnings: "12.00", payout: "12.00" }),
    // #2 huge post, capped: creator $300 -> brand $600, paid
    clip({ submittedAt: day(20), views: 1_000_000, clipApproved: true, status: "approved", paidStatus: "paid", videoProofUrl: proof,
      qualifyingAudiencePct: "100", cpm: "2.0000", earnings: "2000.00", payout: "300.00" }),
    // #3 base pay only so far; CPM still waiting (counts $30, CPM 0)
    clip({ submittedAt: day(21), views: 120, clipApproved: true, basePayStatus: "approved", basePayAmount: "30.00", basePayProofUrl: proof, status: "awaiting_analytics" }),
    // #4 rejected, with a comma in the reason
    clip({ submittedAt: day(21), views: 500, status: "rejected", rejectionReason: "Off-brief, no CTA" }),
    // #5 deleted: excluded, but keeps its number (so #6 stays #6)
    clip({ submittedAt: day(22), views: 999, deletedAt: new Date() }),
    // #6 pending, % entered but not approved yet: projected CPM not counted
    clip({ submittedAt: day(22), views: 3000, status: "pending", videoProofUrl: proof, qualifyingAudiencePct: "15" }),
  ]);
  // Another campaign's post must never appear.
  await db.insert(clips).values({ ...clip({}), campaignId: other, views: 77_777 });
});

describe("brand report data", () => {
  it("prices CPM at the brand rate with the site's formula (x2 at $4 vs $2), cap doubled, only once approved", async () => {
    const r = (await buildBrandReport(camp, 4))!;
    const byNo = new Map(r.posts.map((p) => [p.postNumber, p]));
    expect(byNo.get(1)).toMatchObject({ basePay: 30, cpmAmount: 24, earnings: 54, status: "Approved", analyticsProcessed: true });
    expect(byNo.get(2)).toMatchObject({ cpmAmount: 600, earnings: 600, status: "Paid" });
    expect(byNo.get(3)).toMatchObject({ basePay: 30, cpmAmount: 0, earnings: 30, status: "Pending", basePayStatus: "Approved" });
    expect(byNo.get(4)).toMatchObject({ status: "Rejected", earnings: 0, rejectionReason: "Off-brief, no CTA" });
    expect(byNo.get(6)).toMatchObject({ status: "Pending", cpmAmount: 0, analyticsProcessed: true });
    expect(byNo.has(5)).toBe(false); // deleted
    expect(r.posts.map((p) => p.postNumber)).toEqual([1, 2, 3, 4, 6]);
  });

  it("summary totals match the rows", async () => {
    const { summary } = (await buildBrandReport(camp, 4))!;
    expect(summary).toMatchObject({
      cpmRate: 4,
      basePayAmount: 30,
      totalSubmissions: 5,
      pending: 2,
      approved: 2,
      paid: 1,
      rejected: 1,
      basePayApproved: 2,
      totalViews: 6000 + 1_000_000 + 120 + 500 + 3000,
      approvedViews: 1_006_000,
      rejectedViews: 500,
      totalBasePay: 60,
      totalCpm: 624,
      totalPayout: 684,
      totalBudget: 2000,
    });
  });

  it("daily growth is cumulative by submission day (UTC)", async () => {
    const { daily } = (await buildBrandReport(camp, 4))!;
    expect(daily.map((d) => [d.date, d.posts, d.totalPosts, d.totalPayout])).toEqual([
      ["2026-11-20", 2, 2, 654],
      ["2026-11-21", 2, 4, 684],
      ["2026-11-22", 1, 5, 684],
    ]);
  });

  it("CSV never contains a creator's identity, quotes commas, and only this campaign's posts", async () => {
    const r = (await buildBrandReport(camp, 4))!;
    const posts = brandReportCsv(r, "posts");
    expect(posts).not.toMatch(/secretcreator/);
    expect(posts).toContain('"Off-brief, no CTA"');
    expect(posts).not.toContain("77777");
    expect(posts.split("\n")[0]).toBe(
      "Post #,Post link,Platform,Posted (UTC),Submitted (UTC),Views,Likes,Post approved,Base pay status,Base pay tier-1 %,Base pay ($),Tier 1 % (CPM),Analytics processed,CPM rate ($/1K),CPM amount ($),Earnings ($),Status,Analytics proof (CPM),Rejection reason",
    );
    expect(brandReportCsv(r, "summary")).toContain("Total CPM ($),624");
  });
});

describe("creator names (campaigns.brand_report_show_creators)", () => {
  const lines = async (id: string) => brandReportCsv((await buildBrandReport(id, 4))!, "posts").trim().split("\n");

  it("only an Owner can change it, and it's off until someone does", async () => {
    await db.insert(users).values({ id: "admin", username: "admin" });
    await db.insert(platformAdmins).values({ userId: "admin" });
    for (const actor of ["admin", "secretcreator"]) {
      await expect(campaignSvc.setBrandReportCreators(actor, camp, true)).rejects.toThrow(/Access denied/);
    }
    await expect(campaignSvc.setBrandReportCreators("owner", camp, "true")).rejects.toThrow();
    expect((await buildBrandReport(camp, 4))!.posts.every((p) => p.creator === null)).toBe(true);
    expect((await lines(camp))[0]).not.toContain("Creator");
  });

  it("adds a last Creator column with each post's username, on that campaign only; turning it off removes it", async () => {
    const before = await lines(camp);
    await campaignSvc.setBrandReportCreators("owner", camp, true);
    const on = await lines(camp);
    // Appended only: every earlier column is exactly as it was, so the sheet's formulas still line up.
    expect(on).toEqual(before.map((line, i) => `${line},${i === 0 ? "Creator" : "secretcreator"}`));
    expect(on.join("\n")).not.toContain("77777");
    expect((await lines(other)).join("\n")).not.toMatch(/Creator|secretcreator/);
    expect(brandReportCsv((await buildBrandReport(camp, 4))!, "summary")).not.toContain("secretcreator");

    await campaignSvc.setBrandReportCreators("owner", camp, false);
    expect(await lines(camp)).toEqual(before);
  });
});

describe("signed link", () => {
  it("accepts only the exact campaign + rate it was signed for", () => {
    const t = brandReportToken(camp, 4, SECRET);
    expect(isValidBrandReportToken(camp, 4, t, SECRET)).toBe(true);
    expect(isValidBrandReportToken(camp, 8, t, SECRET)).toBe(false); // can't edit the rate in the URL
    expect(isValidBrandReportToken(other, 4, t, SECRET)).toBe(false); // can't point it at another campaign
    expect(isValidBrandReportToken(camp, 4, t, "other-secret")).toBe(false);
    expect(isValidBrandReportToken(camp, 4, "short", SECRET)).toBe(false);
  });

  it("the route serves CSV for a valid link and a bare 404 for anything else", async () => {
    process.env.BRAND_REPORT_SECRET = SECRET;
    const call = (q: string, id = camp) => GET(new Request(`http://x/api/reports/brand/${id}?${q}`), { params: Promise.resolve({ campaignId: id }) });
    const t = brandReportToken(camp, 4, SECRET);
    const ok = await call(`sheet=summary&rate=4&token=${t}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toMatch(/text\/csv/);
    expect(await ok.text()).toContain("Total payout ($),684");
    expect((await call(`sheet=summary&rate=8&token=${t}`)).status).toBe(404);
    expect((await call(`sheet=summary&rate=4&token=nope`)).status).toBe(404);
    expect((await call(`sheet=secrets&rate=4&token=${t}`)).status).toBe(404);
    expect((await call(`sheet=posts&rate=4&token=${t}`, other)).status).toBe(404);
    delete process.env.BRAND_REPORT_SECRET;
    expect((await call(`sheet=summary&rate=4&token=${t}`)).status).toBe(404); // not configured -> nothing
  });
});

describe("a post's pinned terms", () => {
  it("scales a post's own pinned base rate and cap by the same brand multiplier", async () => {
    const [p] = await db
      .insert(clips)
      .values(clip({ submittedAt: new Date(Date.UTC(2026, 10, 23)), views: 10_000, status: "approved", videoProofUrl: proof, qualifyingAudiencePct: "30", baseRateOverride: "1", maxPayPerPostOverride: "5" }))
      .returning();
    const r = (await buildBrandReport(camp, 4))!;
    // pinned $1 -> brand $2 per 1K: 10,000 views = $20, but the pinned $5 cap -> brand $10
    expect(r.posts.find((x) => x.link === p.url)?.cpmAmount).toBe(10);
    await db.delete(clips).where(eq(clips.id, p.id));
  });
});
