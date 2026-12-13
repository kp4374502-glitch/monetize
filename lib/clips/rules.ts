import { calculatePayout } from "../payout";

/** Pure business rules — no DB, so they are unit-tested directly. Money math is in integer cents. */

export const toCents = (v: number | string): number => Math.round(Number(v) * 100);
export const fromCents = (c: number): string => (c / 100).toFixed(2);

export interface EconomicsInput {
  views: number;
  qualifyingAudiencePct: number | null;
  videoProofUrl: string | null;
  /** Private-blob pathname of an uploaded analytics screenshot; counts as proof just like a video link. */
  analyticsScreenshotPathname?: string | null;
  campaign: {
    baseRate: number;
    divisor: number;
    maxPayPerPost: number;
    viewMinimum: number;
    /** campaigns.require_analytics_proof. Omitted = true (the original, proof-gated behaviour). */
    requireAnalyticsProof?: boolean;
  };
  /** When the post was submitted. Posts on/after NEW_PAY_RULES_FROM get the Dec 2026 CPM tier-1 minimum. */
  submittedAt?: Date | null;
}

export type Economics =
  | { eligible: false; reason: "no_proof" | "no_pct" | "below_view_minimum" | "below_tier1_minimum" }
  | { eligible: true; cpm: string; earnings: string; payout: string };

/**
 * Dec 2026 pay rules. Posts submitted on or after NEW_PAY_RULES_FROM follow them; older posts keep the
 * terms they were submitted under (their base pay terms are pinned on the clip, see the migration).
 *   Base pay: at least NEW_BASE_PAY_MIN_VIEWS views and NEW_BASE_PAY_MIN_ENGAGEMENT_PCT likes-to-views,
 *             plus the tier-1 minimum.
 *   CPM:      at least NEW_CPM_MIN_TIER1_PCT tier-1 audience; below that the post earns no CPM.
 */
export const NEW_PAY_RULES_FROM = new Date("2026-12-01T00:00:00Z");
export const NEW_BASE_PAY_MIN_VIEWS = 500;
export const NEW_BASE_PAY_MIN_ENGAGEMENT_PCT = 1;
export const NEW_CPM_MIN_TIER1_PCT = 40;
export const usesNewPayRules = (submittedAt: Date): boolean => submittedAt.getTime() >= NEW_PAY_RULES_FROM.getTime();

/**
 * The Qualifying Audience % used when a campaign doesn't collect analytics (require_analytics_proof
 * = false). There is no per-post audience data to enter, so every post is priced as 100% qualifying.
 * Under the current formula (lib/payout.ts) Base Rate is the CPM ceiling: CPM = min(100 / Divisor, 1)
 * x Base Rate, so for any Divisor up to 100 a no-analytics post earns exactly the Base Rate per 1,000
 * views (Efootball: $0.10). Chosen by the Owner for the Efootball Diwali campaign.
 */
export const NO_ANALYTICS_QUALIFYING_PCT = 100;

/**
 * Gating per docs/PRODUCT_SPEC.md ("Tier 1 audience verification" + "Payout formula"): no payout
 * until analytics proof is attached, a Qualifying Audience % is entered, and views clear the campaign's
 * View Minimum. (Approval is checked separately — it gates owing/paying, not the calculation.)
 * A campaign with require_analytics_proof = false skips the first two gates and prices every post at
 * NO_ANALYTICS_QUALIFYING_PCT; the View Minimum still applies.
 * cpm keeps 4 decimals; earnings and payout are rounded to cents.
 */
export function computeEconomics(i: EconomicsInput): Economics {
  const needsAnalytics = i.campaign.requireAnalyticsProof !== false;
  if (needsAnalytics) {
    if (!i.videoProofUrl && !i.analyticsScreenshotPathname) return { eligible: false, reason: "no_proof" };
    if (i.qualifyingAudiencePct === null) return { eligible: false, reason: "no_pct" };
  }
  if (i.views < i.campaign.viewMinimum) return { eligible: false, reason: "below_view_minimum" };
  if (needsAnalytics && i.submittedAt && usesNewPayRules(i.submittedAt) && i.qualifyingAudiencePct! < NEW_CPM_MIN_TIER1_PCT) {
    return { eligible: false, reason: "below_tier1_minimum" };
  }

  const r = calculatePayout({
    qualifyingAudiencePct: needsAnalytics ? i.qualifyingAudiencePct! : NO_ANALYTICS_QUALIFYING_PCT,
    divisor: i.campaign.divisor,
    baseRate: i.campaign.baseRate,
    views: i.views,
    maxPayPerPost: i.campaign.maxPayPerPost,
  });
  const earningsCents = toCents(r.earnings);
  const payoutCents = Math.min(earningsCents, toCents(i.campaign.maxPayPerPost));
  return { eligible: true, cpm: r.cpm.toFixed(4), earnings: fromCents(earningsCents), payout: fromCents(payoutCents) };
}

/** budget_spent + payout <= total_budget, compared in cents. */
export function wouldExceedBudget(budgetSpent: number | string, payout: number | string, totalBudget: number | string) {
  return toCents(budgetSpent) + toCents(payout) > toCents(totalBudget);
}

/** Only Owner and Admin may mark a post paid. Mod/CPE, Brand and Creator never can (the Mod threshold no longer exists). */
export function roleCanMarkPaid(role: "owner" | "admin" | "mod" | "brand" | "creator") {
  return role === "owner" || role === "admin";
}

/**
 * A Mod may act on a clip's review/audience-% only if nobody else has (or they did it themselves).
 * Admin/Owner may always override anyone. Brand/Creator: never (requireRole("mod") already blocks them from reaching here).
 */
export function roleCanOverride(
  role: "owner" | "admin" | "mod" | "brand" | "creator",
  actorId: string,
  lastDecisionBy: string | null,
): boolean {
  if (role === "owner" || role === "admin") return true;
  if (role === "mod") return lastDecisionBy === null || lastDecisionBy === actorId;
  return false;
}

/**
 * Whether a row gets the inline Reject-with-reason control (dashboard "awaiting payment" list and
 * History rows): any clip that isn't already rejected or paid, including Waiting for Payment ones.
 * UI-only convenience: reviewClip's reject path enforces roles, the override rule, and the paid
 * lock itself regardless.
 */
export function canRejectInline(clip: { status: string; paidStatus: string }): boolean {
  return clip.status !== "rejected" && clip.paidStatus !== "paid";
}

/**
 * Whether a History row gets the Qualifying Audience % box. Two cases:
 *  - an Analytics Approved clip that still has no % (the "waiting for Audience %" step), and
 *  - an Instagram photo/carousel the reviewer is already working on from History (it has the manual
 *    views box there), so views and % can both be entered on the one card instead of bouncing back to
 *    the dashboard queue. That covers Pending and Approved, but not rejected or paid ones.
 * UI-only convenience: setQualifyingAudiencePct enforces roles, proof, the override rule and the paid
 * lock itself regardless. The box is rendered disabled until the clip has analytics proof.
 */
export function canEnterPctInline(clip: {
  status: string;
  paidStatus: string;
  qualifyingAudiencePct: string | null;
  platform: string;
  isVideo: boolean | null;
}): boolean {
  if (clip.paidStatus === "paid") return false;
  if (clip.status === "approved" && clip.qualifyingAudiencePct === null) return true;
  return canSetManualViews(clip) && clip.status !== "rejected";
}

/**
 * Reversing a prior Analytics Reject back to Approved is a judgment call, not a routine
 * self-correction -- restricted to Admin/Owner even when roleCanOverride would otherwise let the
 * rejecting Mod undo their own call. The other direction (rejecting a previously-approved clip)
 * keeps using roleCanOverride unchanged -- undoing a payout back to not-earning needs no extra gate.
 */
export function canReverseRejection(role: "owner" | "admin" | "mod" | "brand" | "creator"): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Base pay + CPM campaigns only: whether a rejected post gets the tier-1 % box. Reversing the rejection
 * there is an Analytics Approve, which needs a saved %, so a post rejected before anyone saved one
 * could never be approved without it. Needs proof to read the % from. The caller limits it to
 * Admin/Owner (canReverseRejection) on a single-proof campaign (usesSingleProof).
 */
export function canEnterPctToReverse(clip: {
  status: string;
  paidStatus: string;
  videoProofUrl: string | null;
  analyticsScreenshotPathname: string | null;
}): boolean {
  return clip.status === "rejected" && clip.paidStatus !== "paid" && hasAnalyticsProof(clip);
}

/**
 * Soft duplicate/stolen-link flag: the same underlying post already submitted by a DIFFERENT
 * creator in the same campaign. Returns a reason string (never names the other creator) or null.
 */
export function duplicateFlag(
  creatorId: string,
  matches: Array<{ creatorUserId: string }>,
): { sameCreator: boolean; reason: string | null } {
  const sameCreator = matches.some((m) => m.creatorUserId === creatorId);
  const other = matches.some((m) => m.creatorUserId !== creatorId);
  return {
    sameCreator,
    reason: other ? "This post was already submitted by another creator in this campaign." : null,
  };
}

/** Rolling-window start for the daily submission limit: midnight UTC (spec: UTC uniformly). */
export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Submission window: a post's link must reach Monetize within 7 days of the post going live on its
 * platform (clips.posted_at, from ScrapeCreators -- never the submission time). A post submitted later is
 * refused outright, nothing saved. An unknown posted_at is NOT treated as late: the clip is accepted and
 * shows "post time unknown" so a reviewer can check it by hand (an API hiccup must not block creators).
 * Exactly 7 days still counts as on time. (Was 30 minutes, then 1 hour, until 30 Nov 2026.)
 */
export const SUBMISSION_WINDOW_MINUTES = 7 * 24 * 60;

/** "7 days" / "1 hour" / "45 minutes" -- how the window reads in messages to creators and reviewers. */
export function windowLabel(minutes: number): string {
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (minutes % 1440 === 0) return plural(minutes / 1440, "day");
  if (minutes % 60 === 0) return plural(minutes / 60, "hour");
  return plural(minutes, "minute");
}
export const SUBMISSION_WINDOW_LABEL = windowLabel(SUBMISSION_WINDOW_MINUTES);

export function isSubmittedTooLate(postedAt: Date | null, now: Date = new Date()): boolean {
  if (postedAt === null) return false;
  return now.getTime() - postedAt.getTime() > SUBMISSION_WINDOW_MINUTES * 60 * 1000;
}

/**
 * A clip has analytics proof if it carries a video link OR an accepted screenshot.
 *
 * Task 5 Part 2: new screenshot submission has been removed — a video link is now the only proof
 * method going forward. An already-accepted screenshot on an existing clip still counts here and
 * stays valid as-is; this is why the check remains "either", not just the video link.
 */
export const hasAnalyticsProof = (c: {
  videoProofUrl: string | null;
  analyticsScreenshotPathname?: string | null;
}): boolean => !!(c.videoProofUrl || c.analyticsScreenshotPathname);

/**
 * The view count actually used everywhere views matter — payout, the view-minimum gate, and every
 * display of "views". A Mod/Admin/Owner's manual entry (see canSetManualViews) always wins over the
 * auto-fetched number when present; a refresh never clears or overrides it.
 */
export const effectiveViews = (c: { views: number; manualViews: number | null }): number =>
  c.manualViews ?? c.views;

/**
 * Manual view entry exists only for a clip ScrapeCreators has CONFIRMED is an Instagram photo/
 * carousel post (is_video: false) — that post type has no automatic view data at all. It is never
 * offered for a real video: there, the auto-fetched number is trusted as-is. `isVideo` is null until
 * a fetch has actually succeeded at least once, so an unrefreshed clip can't be hand-edited either.
 */
export const canSetManualViews = (c: { platform: string; isVideo: boolean | null }): boolean =>
  c.platform === "instagram" && c.isVideo === false;

/**
 * Task 5 Part 3: a creator can't submit Analytics proof until 7 days have passed since the POST's
 * own publish date (posted_at) — not since it was submitted to Monetize. Only relevant while a clip
 * is still "awaiting_analytics"; once proof has been attached the clip has moved to "pending" and
 * this no longer applies (proof can always be replaced there, unaffected).
 *
 * A null posted_at NEVER counts as "7 days have passed" either way — it stays locked until a
 * Mod/Admin/Owner manually confirms the date (setPostedAt). Guessing or defaulting here would risk
 * unlocking (or permanently blocking) a clip based on data that was never actually confirmed.
 *
 * A campaign with require_analytics_wait = false has no wait at all: nothing is ever locked, whatever
 * posted_at says (or doesn't). The campaign argument is required so no caller can forget to ask.
 */
export const ANALYTICS_GATE_DAYS = 7;

export type AnalyticsGateState =
  | { locked: false }
  | { locked: true; reason: "unknown_posted_at"; unlocksAt: null }
  | { locked: true; reason: "not_yet_7_days"; unlocksAt: Date };

export function analyticsGateState(
  clip: { status: string; postedAt: Date | null; analyticsUnlockedEarlyAt: Date | null },
  campaign: { requireAnalyticsWait: boolean },
  now: Date = new Date(),
): AnalyticsGateState {
  if (clip.status !== "awaiting_analytics") return { locked: false };
  if (!campaign.requireAnalyticsWait) return { locked: false };
  // Explicit override (unlockAnalyticsEarly) always wins, including over an unknown posted_at --
  // it never touches posted_at itself, so the 7-day math below stays accurate for every other clip.
  if (clip.analyticsUnlockedEarlyAt !== null) return { locked: false };
  if (clip.postedAt === null) return { locked: true, reason: "unknown_posted_at", unlocksAt: null };
  const unlocksAt = new Date(clip.postedAt.getTime() + ANALYTICS_GATE_DAYS * 24 * 60 * 60 * 1000);
  if (now < unlocksAt) return { locked: true, reason: "not_yet_7_days", unlocksAt };
  return { locked: false };
}

// ---------------------------------------------------------------------------------------------
// Base pay (Nov 2026). A campaign's payout_type decides which earning lines a post has:
//   cpm          — the CPM formula above only (every campaign before this existed)
//   base_pay     — a fixed amount per approved post; views are tracked but never change earnings
//   base_pay_cpm — both, from ONE analytics proof (submitted 7 days after the post goes live, unless
//                  the campaign has paused that wait) and ONE "Analytics Approve" (Dec 2026; the
//                  separate early base pay recording is gone). Base pay has no view minimum; CPM does.
//                  They're still paid separately; total = the sum.
// Max Pay Per Post caps the CPM line only; base pay is never cut by it.
// ---------------------------------------------------------------------------------------------

export type PayoutType = "cpm" | "base_pay" | "base_pay_cpm";

export const hasBasePay = (t: PayoutType) => t === "base_pay" || t === "base_pay_cpm";
export const hasCpm = (t: PayoutType) => t === "cpm" || t === "base_pay_cpm";

/**
 * Base pay + CPM on a proof-gated campaign: the one analytics proof and the one Analytics Approve
 * decide both earning lines. (Base-pay-only campaigns keep their own recording: see base-pay.ts.)
 */
export const usesSingleProof = (c: { payoutType: PayoutType; requireAnalyticsProof: boolean }) =>
  c.payoutType === "base_pay_cpm" && c.requireAnalyticsProof;

export const PAYOUT_TYPE_LABELS: Record<PayoutType, string> = {
  cpm: "CPM only",
  base_pay: "Base pay only",
  base_pay_cpm: "Base pay + CPM",
};

/**
 * A post qualifies for base pay when its tier-1 audience is AT LEAST the minimum — exactly 30% with a
 * 30% minimum qualifies. Posts submitted on/after NEW_PAY_RULES_FROM also need NEW_BASE_PAY_MIN_VIEWS
 * views and a likes-to-views rate of at least NEW_BASE_PAY_MIN_ENGAGEMENT_PCT. Older posts have no view
 * minimum, as before.
 */
export function basePayDecision(
  tier1Pct: number,
  minTier1Pct: number,
  post?: { views: number; likes: number; submittedAt: Date },
): { approved: true } | { approved: false; reason: string } {
  if (post && usesNewPayRules(post.submittedAt)) {
    if (post.views < NEW_BASE_PAY_MIN_VIEWS) {
      return { approved: false, reason: `Post has ${post.views} views, below the ${NEW_BASE_PAY_MIN_VIEWS} needed for base pay.` };
    }
    const engagementPct = (post.likes / post.views) * 100;
    if (engagementPct < NEW_BASE_PAY_MIN_ENGAGEMENT_PCT) {
      return {
        approved: false,
        reason: `Engagement is ${engagementPct.toFixed(2)}%, below the ${NEW_BASE_PAY_MIN_ENGAGEMENT_PCT}% needed for base pay.`,
      };
    }
  }
  if (tier1Pct >= minTier1Pct) return { approved: true };
  return {
    approved: false,
    reason: `Tier-1 audience is ${tier1Pct}%, below the ${minTier1Pct}% needed for base pay.`,
  };
}

/** What a post has earned so far: approved base pay + its CPM payout once Analytics Approved. */
export function postEarnings(clip: { status: string; payout: string | null; basePayStatus: string | null; basePayAmount: string | null }) {
  const basePay = clip.basePayStatus === "approved" ? Number(clip.basePayAmount ?? 0) : 0;
  const cpm = clip.status === "approved" ? Number(clip.payout ?? 0) : 0;
  return { basePay, cpm, total: basePay + cpm };
}

/** "$30/post + $2.00/1K views", "$30/post" or "$2.00/1K views" — a campaign's pay on Explore and the Join screen. */
export function payLabel(c: { payoutType: PayoutType; basePayAmount: string | number | null; rate: number }) {
  const base = `$${Number(c.basePayAmount ?? 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}/post`;
  const cpm = `$${c.rate.toFixed(2)}/1K views`;
  if (c.payoutType === "base_pay") return base;
  if (c.payoutType === "base_pay_cpm") return `${base} + ${cpm}`;
  return cpm;
}
