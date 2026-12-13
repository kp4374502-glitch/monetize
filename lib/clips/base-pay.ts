import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client";
import { campaigns, clipReviewEvents, clips } from "../../drizzle/schema";
import { requireRole } from "../auth/roles";
import { notify } from "../notifications";
import { isValidProofUrl } from "./url";
import { basePayDecision, effectiveViews, hasBasePay, roleCanMarkPaid, roleCanOverride, usesSingleProof, wouldExceedBudget } from "./rules";

/**
 * Base pay — the fixed per-post amount on campaigns whose payout_type is "base_pay" or "base_pay_cpm"
 * (see lib/clips/rules.ts). It's a separate earning line on the post, with its own proof, review and
 * paid state; the CPM flow (attachVideoProof / setQualifyingAudiencePct / reviewClip / markPaid) is
 * untouched by anything here. Every query filters by campaign_id (CLAUDE.md).
 *
 * Base pay + CPM campaigns (usesSingleProof) have NO separate base pay recording or review: the one
 * analytics proof and "Analytics Approve" decide base pay too, from the tier-1 % the reviewer saves
 * (decideBasePayFromAnalytics, called by lib/clips/service.ts).
 *
 * Base-pay-only campaigns: creator submits the post -> Post Approve (Admin/Owner) -> creator attaches
 * the analytics proof (any time; no 7-day wait, no view minimum) -> a Mod/CPE/Admin/Owner enters the
 * tier-1 % and approves: at/above the campaign's minimum the base pay (snapshotted) is credited and the
 * post is approved; below it the post is rejected, since base pay is all it can earn.
 */

type Campaign = typeof campaigns.$inferSelect;
type Clip = typeof clips.$inferSelect;

const NOT_BASE_PAY = "This campaign doesn't pay base pay.";
const singleProofMessage = (c: Pick<Campaign, "requireAnalyticsWait">) =>
  `This campaign uses one analytics proof: it's ${c.requireAnalyticsWait ? "submitted 7 days after the post goes live and " : ""}approved with Analytics Approve.`;

async function loadCampaign(campaignId: string): Promise<Campaign> {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  if (!c) throw new Error("Campaign not found.");
  return c;
}

async function loadClip(campaignId: string, clipId: string): Promise<Clip> {
  const [c] = await db
    .select()
    .from(clips)
    .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId), isNull(clips.deletedAt)))
    .limit(1);
  if (!c) throw new Error("Post not found.");
  return c;
}

const proofSchema = z
  .string()
  .trim()
  .refine(isValidProofUrl, "The analytics proof must be a YouTube (unlisted) or Google Drive link.");

/**
 * Creator-only, own posts: attach (or replace) the base-pay screen recording. Allowed straight after
 * submitting — no 7-day gate. Refused once base pay is approved; a rejected one can be re-submitted,
 * which sends it back for a fresh review.
 */
export async function attachBasePayProof(actorId: string, campaignId: string, clipId: string, rawUrl: unknown) {
  const url = proofSchema.parse(rawUrl);
  const [clip] = await db
    .select()
    .from(clips)
    .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId), eq(clips.creatorUserId, actorId), isNull(clips.deletedAt)))
    .limit(1);
  if (!clip) throw new Error("Post not found.");
  const campaign = await loadCampaign(campaignId);
  if (!hasBasePay(campaign.payoutType)) throw new Error(NOT_BASE_PAY);
  if (usesSingleProof(campaign)) throw new Error(singleProofMessage(campaign));
  if (clip.basePayStatus === "approved") throw new Error("Base pay on this post is already approved.");
  if (clip.status === "rejected" && campaign.payoutType === "base_pay") throw new Error("This post was rejected.");

  const [row] = await db
    .update(clips)
    .set({
      basePayProofUrl: url,
      basePayProofSubmittedAt: new Date(),
      // A fresh recording after a refusal goes back to "not reviewed".
      ...(clip.basePayStatus === "rejected" ? { basePayStatus: null, basePayRejectionReason: null, basePayTier1Pct: null } : {}),
    })
    .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)))
    .returning();
  return row;
}

const tier1Schema = z.coerce.number({ error: "Enter the tier-1 %" }).min(0, "Must be 0–100").max(100, "Must be 0–100");

/**
 * Base-pay-only "Analytics Approve": Mod/CPE/Admin/Owner enters the tier-1 % read off the analytics proof.
 * >= the campaign's minimum -> approved for the campaign's base pay (snapshotted on the post);
 * below it -> base pay refused with the reason. Needs the recording and Post Approve first. Can be
 * re-entered until paid; a Mod can't overwrite another reviewer's call (Admin/Owner can).
 */
export async function reviewBasePay(actorId: string, campaignId: string, clipId: string, rawTier1Pct: unknown) {
  const role = await requireRole(actorId, campaignId, "mod");
  const tier1Pct = tier1Schema.parse(rawTier1Pct);
  const clip = await loadClip(campaignId, clipId);
  if (role === "mod" && clip.creatorUserId === actorId) throw new Error("Access denied: you can't review your own post.");
  const campaign = await loadCampaign(campaignId);
  if (!hasBasePay(campaign.payoutType)) throw new Error(NOT_BASE_PAY);
  if (usesSingleProof(campaign)) throw new Error(singleProofMessage(campaign));
  if (clip.basePayPaidStatus === "paid") throw new Error("Base pay on this post has already been paid.");
  if (!clip.basePayProofUrl) throw new Error("The creator hasn't attached the analytics proof yet.");
  if (!clip.clipApproved) throw new Error("Post Approve this post first, then approve its base pay.");
  if (clip.basePayStatus !== null && !roleCanOverride(role, actorId, clip.basePayReviewedBy)) {
    throw new Error("Access denied: only an Admin or Owner can change another reviewer's base pay decision.");
  }

  const { amount, minPct } = basePayTerms(clip, campaign);
  const decision = basePayDecision(tier1Pct, minPct, postForRule(clip));
  if (decision.approved && amount <= 0) throw new Error("This campaign's base pay amount isn't set.");
  if (decision.approved && wouldExceedBudget(campaign.budgetSpent, amount, campaign.totalBudget)) {
    throw new Error("This base pay would exceed the campaign's total budget.");
  }
  const baseOnly = campaign.payoutType === "base_pay";

  return db.transaction(async (tx) => {
    await tx.insert(clipReviewEvents).values({
      clipId,
      actorUserId: actorId,
      action: decision.approved ? "base_pay_approve" : "base_pay_reject",
      reason: decision.approved ? `Tier-1 ${tier1Pct}%` : decision.reason,
    });
    const [row] = await tx
      .update(clips)
      .set({
        basePayTier1Pct: String(tier1Pct),
        basePayStatus: decision.approved ? "approved" : "rejected",
        basePayAmount: decision.approved ? amount.toFixed(2) : null,
        basePayRejectionReason: decision.approved ? null : decision.reason,
        basePayReviewedBy: actorId,
        basePayReviewedAt: new Date(),
        // Base pay is all a base-pay-only post can earn, so its decision is the post's decision.
        ...(baseOnly
          ? { status: decision.approved ? ("approved" as const) : ("rejected" as const), rejectionReason: decision.approved ? null : decision.reason }
          : {}),
      })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)))
      .returning();
    await notify(tx, {
      userId: clip.creatorUserId,
      campaignId,
      clipId,
      type: decision.approved ? "clip_approved" : "clip_rejected",
      message: decision.approved ? `Base pay approved: $${amount.toFixed(2)} added to your post.` : `Base pay not approved: ${decision.reason}`,
    });
    return row;
  });
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The base pay amount and tier-1 minimum that apply to one post: its pinned terms if it has them (posts
 * from before the Dec 2026 rules), else the campaign's current ones.
 */
export function basePayTerms(
  clip: Pick<Clip, "basePayAmountOverride" | "basePayMinTier1Override">,
  campaign: Pick<Campaign, "basePayAmount" | "basePayMinTier1Pct">,
): { amount: number; minPct: number } {
  return {
    amount: Number(clip.basePayAmountOverride ?? campaign.basePayAmount ?? 0),
    minPct: Number(clip.basePayMinTier1Override ?? campaign.basePayMinTier1Pct ?? 0),
  };
}

/** The post facts the Dec 2026 base pay rules read: views (manual count wins), likes and submission date. */
const postForRule = (clip: Pick<Clip, "views" | "manualViews" | "likes" | "submittedAt">) => ({
  views: effectiveViews(clip),
  likes: clip.likes,
  submittedAt: clip.submittedAt,
});

/** What base pay would be added to the post if it were decided at this tier-1 % now (0 if none, or already credited). */
export function basePayToAdd(clip: Clip, campaign: Campaign, tier1Pct: number): number {
  if (clip.basePayPaidStatus === "paid" || clip.basePayStatus === "approved") return 0;
  const { amount, minPct } = basePayTerms(clip, campaign);
  return basePayDecision(tier1Pct, minPct, postForRule(clip)).approved ? amount : 0;
}

/**
 * The base pay half of "Analytics Approve" on a single-proof campaign: decides from the tier-1 % saved
 * off the one analytics proof, writes the post's base pay columns and the audit event, and returns the
 * sentence for the creator's notification. Base pay already PAID is never touched. The caller has
 * checked the reviewer's role, Post Approve and the budget.
 */
export async function decideBasePayFromAnalytics(
  tx: Tx,
  { actorId, clip, campaign, tier1Pct }: { actorId: string; clip: Clip; campaign: Campaign; tier1Pct: number },
): Promise<string> {
  if (clip.basePayPaidStatus === "paid") return "";
  const { amount, minPct } = basePayTerms(clip, campaign);
  const decision = basePayDecision(tier1Pct, minPct, postForRule(clip));
  if (decision.approved && amount <= 0) throw new Error("This campaign's base pay amount isn't set.");
  // A post already credited keeps the amount snapshotted then, even if the campaign's amount changed since.
  const credited = clip.basePayStatus === "approved" && clip.basePayAmount ? clip.basePayAmount : amount.toFixed(2);

  await tx.insert(clipReviewEvents).values({
    clipId: clip.id,
    actorUserId: actorId,
    action: decision.approved ? "base_pay_approve" : "base_pay_reject",
    reason: decision.approved ? `Tier-1 ${tier1Pct}%` : decision.reason,
  });
  await tx
    .update(clips)
    .set({
      basePayTier1Pct: String(tier1Pct),
      basePayStatus: decision.approved ? "approved" : "rejected",
      basePayAmount: decision.approved ? credited : null,
      basePayRejectionReason: decision.approved ? null : decision.reason,
      basePayReviewedBy: actorId,
      basePayReviewedAt: new Date(),
    })
    .where(and(eq(clips.id, clip.id), eq(clips.campaignId, campaign.id)));
  return decision.approved ? `Base pay $${Number(credited).toFixed(2)} added.` : `Base pay not approved: ${decision.reason}`;
}

/** Rejecting a post on a single-proof campaign also takes back its unpaid base pay: there's one decision now. */
export async function withdrawBasePayOnReject(
  tx: Tx,
  { actorId, clip, campaignId, reason }: { actorId: string; clip: Clip; campaignId: string; reason: string },
) {
  if (clip.basePayPaidStatus === "paid") return;
  const why = `Post rejected: ${reason}`;
  await tx.insert(clipReviewEvents).values({ clipId: clip.id, actorUserId: actorId, action: "base_pay_reject", reason: why });
  await tx
    .update(clips)
    .set({ basePayStatus: "rejected", basePayAmount: null, basePayRejectionReason: why, basePayReviewedBy: actorId, basePayReviewedAt: new Date() })
    .where(and(eq(clips.id, clip.id), eq(clips.campaignId, campaignId)));
}

/** Owner/Admin: mark one post's approved base pay as paid. Counts against the campaign budget atomically. */
export async function markBasePayPaid(actorId: string, campaignId: string, clipId: string) {
  const role = await requireRole(actorId, campaignId, "admin");
  if (!roleCanMarkPaid(role)) throw new Error("Access denied: only an Admin or Owner can mark a post paid.");
  const clip = await loadClip(campaignId, clipId);
  if (clip.basePayStatus !== "approved" || !clip.basePayAmount) throw new Error("This post's base pay isn't approved.");
  if (clip.basePayPaidStatus === "paid") throw new Error("Base pay on this post is already marked paid.");
  const amount = clip.basePayAmount;

  await db.transaction(async (tx) => {
    const paid = await tx
      .update(clips)
      .set({ basePayPaidStatus: "paid", basePayPaidBy: actorId, basePayPaidAt: new Date() })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId), eq(clips.basePayPaidStatus, "unpaid")))
      .returning({ id: clips.id });
    if (!paid.length) throw new Error("Base pay on this post is already marked paid.");
    const bumped = await tx
      .update(campaigns)
      .set({ budgetSpent: sql`${campaigns.budgetSpent} + ${amount}` })
      .where(and(eq(campaigns.id, campaignId), sql`${campaigns.budgetSpent} + ${amount} <= ${campaigns.totalBudget}`))
      .returning({ id: campaigns.id });
    if (!bumped.length) throw new Error("Marking this paid would exceed the campaign's total budget.");
    await notify(tx, {
      userId: clip.creatorUserId,
      campaignId,
      clipId,
      type: "payout_paid",
      message: `Your base pay ($${Number(amount).toFixed(2)}) has been marked paid.`,
    });
  });
}
