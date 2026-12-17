import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client";
import { campaigns, clipReviewEvents, clips } from "../../drizzle/schema";
import { requireRole } from "../auth/roles";
import { notify } from "../notifications";
import { isValidProofUrl } from "./url";
import { basePayDecision, hasBasePay, roleCanMarkPaid, roleCanOverride, usesSingleProof, wouldExceedBudget } from "./rules";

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
/** A post can be approved without an amount ("Set by team"); it can't be marked paid until an Admin/Owner enters one. */
const BASE_PAY_NOT_SET = "This post's base pay amount hasn't been set yet. An Admin or Owner enters it on the post first.";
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

  const minPct = Number(campaign.basePayMinTier1Pct ?? 0);
  const decision = basePayDecision(tier1Pct, minPct);
  const approvedAmount = approvalAmount(clip, campaign);
  if (decision.approved && approvedAmount && wouldExceedBudget(campaign.budgetSpent, Number(approvedAmount), campaign.totalBudget)) {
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
        basePayAmount: decision.approved ? approvedAmount : null,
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
      message: decision.approved
        ? approvedAmount
          ? `Base pay approved: $${Number(approvedAmount).toFixed(2)} added to your post.`
          : "Base pay approved. Your team will add the amount to your post shortly."
        : `Base pay not approved: ${decision.reason}`,
    });
    return row;
  });
}

/**
 * The amount an approved post is credited with: the amount already on the post (set per post, or
 * snapshotted at an earlier approval), else the campaign's amount. Null when neither is set, which
 * approves the post with "Set by team" until an Admin/Owner enters it.
 */
function approvalAmount(clip: Clip, campaign: Campaign): string | null {
  if (clip.basePayAmount) return clip.basePayAmount;
  const campaignAmount = Number(campaign.basePayAmount ?? 0);
  return campaignAmount > 0 ? campaignAmount.toFixed(2) : null;
}

const amountSchema = z.coerce.number({ error: "Enter the base pay amount" }).positive("Base pay must be more than $0");

/**
 * Admin/Owner only: enter or change one approved post's base pay amount, set by the team per post
 * (the campaign's amount is only the default for new approvals). Allowed while the post's base pay is
 * approved and not yet paid, so "Mark base pay paid" can only ever pay a real amount. Audited as a
 * base_pay_approve event and the creator is notified.
 */
export async function setBasePayAmount(actorId: string, campaignId: string, clipId: string, rawAmount: unknown) {
  const role = await requireRole(actorId, campaignId, "admin");
  if (!roleCanMarkPaid(role)) throw new Error("Access denied: only an Admin or Owner can set a post's base pay amount.");
  const amount = amountSchema.parse(rawAmount);
  const clip = await loadClip(campaignId, clipId);
  const campaign = await loadCampaign(campaignId);
  if (!hasBasePay(campaign.payoutType)) throw new Error(NOT_BASE_PAY);
  if (clip.basePayPaidStatus === "paid") throw new Error("Base pay on this post has already been paid, so its amount can't change.");
  if (clip.basePayStatus === "rejected") throw new Error("This post's base pay was not approved, so it has no amount to set.");
  if (clip.basePayStatus === "approved" && wouldExceedBudget(campaign.budgetSpent, amount, campaign.totalBudget)) {
    throw new Error("This base pay would exceed the campaign's total budget.");
  }
  const money = amount.toFixed(2);

  return db.transaction(async (tx) => {
    await tx.insert(clipReviewEvents).values({
      clipId,
      actorUserId: actorId,
      action: "base_pay_approve",
      reason: `Base pay amount set to $${money}`,
    });
    const [row] = await tx
      .update(clips)
      .set({ basePayAmount: money })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId), eq(clips.basePayPaidStatus, "unpaid")))
      .returning();
    if (clip.basePayStatus === "approved") {
      await notify(tx, {
        userId: clip.creatorUserId,
        campaignId,
        clipId,
        type: "clip_approved",
        message: `Base pay: $${money} set for your post.`,
      });
    }
    return `Base pay amount set to $${money}.`;
  });
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** What base pay would be added to the post if it were decided at this tier-1 % now (0 if none, or already credited). */
export function basePayToAdd(clip: Clip, campaign: Campaign, tier1Pct: number): number {
  if (clip.basePayPaidStatus === "paid" || clip.basePayStatus === "approved") return 0;
  return basePayDecision(tier1Pct, Number(campaign.basePayMinTier1Pct ?? 0)).approved ? Number(approvalAmount(clip, campaign) ?? 0) : 0;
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
  const decision = basePayDecision(tier1Pct, Number(campaign.basePayMinTier1Pct ?? 0));
  // The post's own amount (set per post, or snapshotted when it was credited) wins over the campaign's; with
  // neither, the post is approved with a blank amount, which an Admin/Owner sets per post.
  const credited = approvalAmount(clip, campaign);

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
  if (!decision.approved) return `Base pay not approved: ${decision.reason}`;
  return credited ? `Base pay $${Number(credited).toFixed(2)} added.` : "Base pay approved. Its amount is set by your team per post.";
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
  if (clip.basePayStatus !== "approved") throw new Error("This post's base pay isn't approved.");
  if (!clip.basePayAmount) throw new Error(BASE_PAY_NOT_SET);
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
