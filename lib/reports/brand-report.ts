import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/client";
import { campaigns, clips, users } from "../../drizzle/schema";
import { computeEconomics, effectiveViews, hasAnalyticsProof, usesSingleProof } from "../clips/rules";

/**
 * Brand report (Dec 2026): a live, read-only data feed for ONE campaign that a Google Sheet pulls with
 * IMPORTDATA, so the brand can track submissions, base pay, CPM and growth without an app login.
 *
 * Access is by a signed link: token = HMAC(campaignId + brand CPM rate, BRAND_REPORT_SECRET). The rate
 * is part of what's signed, so the brand can't edit the URL to change the numbers, and nothing here is
 * special-cased to a campaign id. Every query filters by campaign_id (CLAUDE.md).
 *
 * What the brand sees (product owner's choices):
 *  - CPM at the BRAND rate (e.g. $4/1K while creators are paid $2/1K): the site's exact CPM formula —
 *    tier-1 % scaling, view minimum, Max Pay Per Post — with Base Rate and the cap both multiplied by
 *    brandRate / the campaign's Base Rate. So brand CPM = creator CPM x (4 / 2), cap $300 -> $600.
 *  - Base pay at the real amount (same for brand and creators).
 *  - No creator identity (post # and link only, same rule as the in-app Brand view), unless an Owner
 *    has turned on campaigns.brand_report_show_creators: then the posts feed gets a last "Creator"
 *    column with the username. Nothing else about a creator is ever included.
 *  - One analytics proof column: the post's analytics proof (which also decides base pay).
 */

export type BrandReportSheet = "posts" | "summary" | "daily";

export function brandReportToken(campaignId: string, brandRate: number, secret: string): string {
  return createHmac("sha256", secret).update(`${campaignId}|${brandRate.toFixed(2)}`).digest("hex").slice(0, 40);
}

export function isValidBrandReportToken(campaignId: string, brandRate: number, token: string, secret: string): boolean {
  const want = Buffer.from(brandReportToken(campaignId, brandRate, secret));
  const got = Buffer.from(token);
  return want.length === got.length && timingSafeEqual(want, got);
}

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
const ymdhm = (d: Date | null) => (d ? `${d.toISOString().slice(0, 16).replace("T", " ")} UTC` : "");
const money = (n: number) => Math.round(n * 100) / 100;

type Clip = typeof clips.$inferSelect;
type Campaign = typeof campaigns.$inferSelect;

/** Where the post is in the CPM pipeline, in the brand's four words. */
function postStatus(c: Clip, baseOnly: boolean): "Pending" | "Approved" | "Paid" | "Rejected" {
  if (c.status === "rejected") return "Rejected";
  if (baseOnly) {
    if (c.basePayPaidStatus === "paid") return "Paid";
    return c.basePayStatus === "approved" ? "Approved" : "Pending";
  }
  if (c.paidStatus === "paid") return "Paid";
  return c.status === "approved" ? "Approved" : "Pending";
}

/** CPM line at the brand rate, using the post's own pinned terms when it has them (see economicsColumns). */
function brandCpm(c: Clip, campaign: Campaign, brandRate: number) {
  const campaignRate = Number(campaign.baseRate);
  const m = campaignRate > 0 ? brandRate / campaignRate : 0;
  const e = computeEconomics({
    views: effectiveViews(c),
    qualifyingAudiencePct: c.qualifyingAudiencePct === null ? null : Number(c.qualifyingAudiencePct),
    videoProofUrl: c.videoProofUrl,
    analyticsScreenshotPathname: c.analyticsScreenshotPathname,
    campaign: {
      baseRate: Number(c.baseRateOverride ?? campaign.baseRate) * m,
      divisor: Number(c.divisorOverride ?? campaign.divisor),
      maxPayPerPost: Number(c.maxPayPerPostOverride ?? campaign.maxPayPerPost) * m,
      viewMinimum: c.viewMinimumOverride ?? campaign.viewMinimum,
      requireAnalyticsProof: campaign.requireAnalyticsProof,
    },
  });
  // Counted only once the CPM line is Analytics Approved (or paid), like the site's "earnings".
  const approved = c.status === "approved";
  return { amount: approved && e.eligible ? Number(e.payout) : 0, projected: e.eligible ? Number(e.payout) : null };
}

export async function buildBrandReport(campaignId: string, brandRate: number) {
  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  if (!campaign) return null;
  const baseOnly = campaign.payoutType === "base_pay";

  // Campaign-wide post numbers (deleted posts keep their number), same as the site's "#N".
  const numbered = await db
    .select({ id: clips.id, n: sql<number>`(row_number() over (order by ${clips.submittedAt}, ${clips.id}))::int` })
    .from(clips)
    .where(eq(clips.campaignId, campaignId));
  const postNo = new Map(numbered.map((r) => [r.id, Number(r.n)]));

  const rows = await db
    .select({ clip: clips, username: users.username })
    .from(clips)
    .innerJoin(users, eq(users.id, clips.creatorUserId))
    .where(and(eq(clips.campaignId, campaignId), isNull(clips.deletedAt)))
    .orderBy(asc(clips.submittedAt), asc(clips.id));
  const showCreators = campaign.brandReportShowCreators;

  const posts = rows.map(({ clip: c, username }) => {
    const cpm = brandCpm(c, campaign, brandRate);
    const basePay = c.basePayStatus === "approved" ? Number(c.basePayAmount ?? 0) : 0;
    const status = postStatus(c, baseOnly);
    return {
      postNumber: postNo.get(c.id) ?? 0,
      link: c.url,
      platform: c.platform,
      postedAt: c.postedAt,
      submittedAt: c.submittedAt,
      views: effectiveViews(c),
      likes: c.likes,
      postApproved: c.clipApproved,
      basePayStatus:
        c.basePayStatus === "approved"
          ? "Approved"
          : c.basePayStatus === "rejected"
            ? "Not approved"
            : (usesSingleProof(campaign) ? hasAnalyticsProof(c) : Boolean(c.basePayProofUrl))
              ? "In review"
              : "Waiting",
      basePayTier1Pct: c.basePayTier1Pct === null ? null : Number(c.basePayTier1Pct),
      basePay,
      basePayPaid: c.basePayPaidStatus === "paid",
      cpmTier1Pct: c.qualifyingAudiencePct === null ? null : Number(c.qualifyingAudiencePct),
      analyticsProcessed: c.qualifyingAudiencePct !== null,
      analyticsProof: c.videoProofUrl ?? (c.analyticsScreenshotPathname ? "Screenshot on file" : ""),
      hasAnalyticsProof: hasAnalyticsProof(c),
      cpmAmount: cpm.amount,
      earnings: money(basePay + cpm.amount),
      status,
      rejectionReason: status === "Rejected" ? c.rejectionReason ?? "" : "",
      creator: showCreators ? username : null,
    };
  });

  const sum = (f: (p: (typeof posts)[number]) => number, only?: (p: (typeof posts)[number]) => boolean) =>
    money(posts.filter((p) => !only || only(p)).reduce((n, p) => n + f(p), 0));
  const isApproved = (p: (typeof posts)[number]) => p.status === "Approved" || p.status === "Paid";
  const summary = {
    asOf: new Date(),
    campaign: `${campaign.brandName} · ${campaign.name}`,
    cpmRate: brandRate,
    basePayAmount: campaign.basePayAmount === null ? null : Number(campaign.basePayAmount),
    totalSubmissions: posts.length,
    pending: posts.filter((p) => p.status === "Pending").length,
    approved: posts.filter(isApproved).length,
    paid: posts.filter((p) => p.status === "Paid").length,
    rejected: posts.filter((p) => p.status === "Rejected").length,
    postApproved: posts.filter((p) => p.postApproved).length,
    analyticsApproved: posts.filter((p) => isApproved(p) && p.analyticsProcessed).length,
    basePayApproved: posts.filter((p) => p.basePayStatus === "Approved").length,
    totalViews: sum((p) => p.views),
    approvedViews: sum((p) => p.views, isApproved),
    rejectedViews: sum((p) => p.views, (p) => p.status === "Rejected"),
    totalBasePay: sum((p) => p.basePay),
    totalCpm: sum((p) => p.cpmAmount),
    totalPayout: sum((p) => p.earnings),
    totalBudget: Number(campaign.totalBudget),
  };

  // Growth by submission day (UTC). Views are each post's CURRENT views, grouped by the day it was submitted.
  const byDay = new Map<string, { posts: number; views: number; basePay: number; cpm: number }>();
  for (const p of posts) {
    const d = ymd(p.submittedAt);
    const e = byDay.get(d) ?? { posts: 0, views: 0, basePay: 0, cpm: 0 };
    e.posts++;
    e.views += p.views;
    e.basePay += p.basePay;
    e.cpm += p.cpmAmount;
    byDay.set(d, e);
  }
  let cumPosts = 0;
  let cumViews = 0;
  let cumPayout = 0;
  const daily = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, e]) => {
      cumPosts += e.posts;
      cumViews += e.views;
      cumPayout += e.basePay + e.cpm;
      return { date, posts: e.posts, totalPosts: cumPosts, views: e.views, totalViews: cumViews, payout: money(e.basePay + e.cpm), totalPayout: money(cumPayout) };
    });

  return { summary, posts, daily, showCreators };
}

type Report = NonNullable<Awaited<ReturnType<typeof buildBrandReport>>>;

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return "";
  const s = typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

/** The CSV a sheet tab imports. Column order is part of the sheet's contract — append, never reorder. */
export function brandReportCsv(r: Report, sheet: BrandReportSheet): string {
  if (sheet === "summary") {
    const s = r.summary;
    return csv([
      ["Metric", "Value"],
      ["Campaign", s.campaign],
      ["Data as of", ymdhm(s.asOf)],
      ["CPM rate ($ per 1,000 views)", s.cpmRate],
      ["Base pay per approved post ($)", s.basePayAmount ?? ""],
      ["Total submissions", s.totalSubmissions],
      ["Pending", s.pending],
      ["Approved (incl. paid)", s.approved],
      ["Paid", s.paid],
      ["Rejected", s.rejected],
      ["Post approved", s.postApproved],
      ["Analytics approved", s.analyticsApproved],
      ["Base pay approved", s.basePayApproved],
      ["Total views", s.totalViews],
      ["Approved views", s.approvedViews],
      ["Rejected views", s.rejectedViews],
      ["Total base pay ($)", s.totalBasePay],
      ["Total CPM ($)", s.totalCpm],
      ["Total payout ($)", s.totalPayout],
      ["Campaign budget ($)", s.totalBudget],
    ]);
  }
  if (sheet === "daily") {
    return csv([
      ["Date (UTC)", "New submissions", "Total submissions", "Views (posts submitted that day)", "Total views", "Payout ($)", "Total payout ($)"],
      ...r.daily.map((d) => [d.date, d.posts, d.totalPosts, d.views, d.totalViews, d.payout, d.totalPayout]),
    ]);
  }
  return csv([
    [
      "Post #",
      "Post link",
      "Platform",
      "Posted (UTC)",
      "Submitted (UTC)",
      "Views",
      "Likes",
      "Post approved",
      "Base pay status",
      "Base pay tier-1 %",
      "Base pay ($)",
      "Tier 1 % (CPM)",
      "Analytics processed",
      "CPM rate ($/1K)",
      "CPM amount ($)",
      "Earnings ($)",
      "Status",
      "Analytics proof (CPM)",
      "Rejection reason",
      ...(r.showCreators ? ["Creator"] : []),
    ],
    ...r.posts.map((p) => [
      p.postNumber,
      p.link,
      p.platform,
      ymdhm(p.postedAt),
      ymdhm(p.submittedAt),
      p.views,
      p.likes,
      p.postApproved,
      p.basePayStatus,
      p.basePayTier1Pct,
      p.basePay,
      p.cpmTier1Pct,
      p.analyticsProcessed,
      r.summary.cpmRate,
      p.cpmAmount,
      p.earnings,
      p.status,
      p.analyticsProof,
      p.rejectionReason,
      ...(r.showCreators ? [p.creator] : []),
    ]),
  ]);
}
