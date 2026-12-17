"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireUserId } from "@/lib/auth/ensure-user";
import * as svc from "@/lib/clips/service";
import * as campaignSvc from "@/lib/campaigns/service";
import * as basePay from "@/lib/clips/base-pay";
import type { ActionState } from "@/components/action-form";

/**
 * Turns thrown business-rule errors into a message the form can show. If `fn` resolves with a
 * string, it's shown as a success message (e.g. "Refreshed 12 of 14 posts.").
 */
async function run(campaignId: string, fn: (userId: string) => Promise<unknown>): Promise<ActionState> {
  let result: unknown;
  try {
    result = await fn(await requireUserId());
  } catch (e) {
    if (e instanceof ZodError) return { error: e.issues[0]?.message ?? "Invalid input." };
    return { error: e instanceof Error ? e.message : "Something went wrong." };
  }
  revalidatePath(`/campaigns/${campaignId}`);
  revalidatePath(`/campaigns/${campaignId}/history`); // deleteClipAction can run from either page
  return typeof result === "string" ? { ok: true, message: result } : { ok: true };
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "");

export const submitClipAction = async (campaignId: string, _p: ActionState, fd: FormData) =>
  run(campaignId, async (u) => {
    await svc.submitClip(u, campaignId, text(fd, "url"));
  });

export const attachProofAction = async (campaignId: string, clipId: string, _p: ActionState, fd: FormData) =>
  run(campaignId, (u) => svc.attachVideoProof(u, campaignId, clipId, text(fd, "proofUrl")));

// Task 5 Part 2: attachScreenshotAction (new screenshot upload) has been removed — a video link
// (attachProofAction, above) is now the only proof method going forward. An already-accepted
// screenshot on an existing clip still displays and counts as valid; see hasAnalyticsProof.

export const refreshViewsAction = async (campaignId: string, clipId: string, _p: ActionState, _fd: FormData) =>
  run(campaignId, (u) => svc.refreshViews(u, campaignId, clipId));

/** Dashboard-wide "Refresh all views now" — Mod/Admin/Owner only, scoped to this one campaign. */
export const refreshCampaignViewsAction = async (campaignId: string, _p: ActionState, _fd: FormData) =>
  run(campaignId, async (u) => {
    const r = await svc.refreshCampaignClips(u, campaignId);
    if (r.attempted === 0 && r.remaining === 0) return "No pending or approved-unpaid posts to refresh.";
    if (r.attempted === 0) return "Ran out of time before refreshing any posts — try again in a moment.";
    const failedNote = r.failed ? ` ${r.failed} could not be refreshed right now — ScrapeCreators may be rate-limited or out of credits.` : "";
    const remainingNote = r.remaining ? ` ${r.remaining} more were left for the next refresh.` : "";
    return `Refreshed ${r.updated} of ${r.attempted} post${r.attempted === 1 ? "" : "s"}.${failedNote}${remainingNote}`;
  });

export const setPctAction = async (campaignId: string, clipId: string, _p: ActionState, fd: FormData) =>
  run(campaignId, (u) => svc.setQualifyingAudiencePct(u, campaignId, clipId, text(fd, "pct")));

/**
 * Mod/Admin/Owner only: manual view count for a clip ScrapeCreators confirms is an Instagram photo/
 * carousel (no automatic view data exists for that post type — see canSetManualViews). Blank clears
 * the override. Refused server-side for anything else, regardless of what the UI shows.
 */
export const setManualViewsAction = async (campaignId: string, clipId: string, _p: ActionState, fd: FormData) =>
  run(campaignId, (u) => svc.setManualViews(u, campaignId, clipId, text(fd, "manualViews")));

/** "Post Approve" — content/eligibility only, independent of the 7-day gate. Admin/Owner only. */
export const clipApproveAction = async (campaignId: string, clipId: string, _p: ActionState, _fd: FormData) =>
  run(campaignId, (u) => svc.clipApprove(u, campaignId, clipId));

export const reviewAction = async (campaignId: string, clipId: string, _p: ActionState, fd: FormData) =>
  run(campaignId, (u) =>
    svc.reviewClip(
      u,
      campaignId,
      clipId,
      text(fd, "intent") === "reject" ? { action: "reject", reason: text(fd, "reason") } : { action: "approve" },
    ),
  );

/** Change the reason on an already-rejected post. Mod/Admin/Owner; a Mod only for a reason they wrote (see svc.updateRejectionReason). */
export const editRejectionReasonAction = async (campaignId: string, clipId: string, _p: ActionState, fd: FormData) =>
  run(campaignId, (u) => svc.updateRejectionReason(u, campaignId, clipId, text(fd, "reason")));

export const markPaidAction =async (campaignId: string, clipId: string, _p: ActionState, _fd: FormData) =>
  run(campaignId, (u) => svc.markPaid(u, campaignId, clipId));

// ---- base pay (campaigns paying "Base pay only" or "Base pay + CPM"; see lib/clips/base-pay.ts) ----

/** Creator, base-pay-only campaigns: attach the analytics proof (no 7-day wait). */
export const attachBasePayProofAction = async (campaignId: string, clipId: string, _p: ActionState, fd: FormData) =>
  run(campaignId, (u) => basePay.attachBasePayProof(u, campaignId, clipId, text(fd, "basePayProofUrl")));

/** Base-pay-only "Analytics Approve": Mod/CPE/Admin/Owner enters the tier-1 %; the minimum decides approve/refuse. */
export const reviewBasePayAction = async (campaignId: string, clipId: string, _p: ActionState, fd: FormData) =>
  run(campaignId, (u) => basePay.reviewBasePay(u, campaignId, clipId, text(fd, "tier1Pct")));

/** Admin/Owner: set one approved post's base pay amount (the per-post box; see basePay.setBasePayAmount). */
export const setBasePayAmountAction = async (campaignId: string, clipId: string, _p: ActionState, fd: FormData) =>
  run(campaignId, (u) => basePay.setBasePayAmount(u, campaignId, clipId, text(fd, "amount")));

/** Owner/Admin: mark a post's approved base pay as paid. */
export const markBasePayPaidAction = async (campaignId: string, clipId: string, _p: ActionState, _fd: FormData) =>
  run(campaignId, (u) => basePay.markBasePayPaid(u, campaignId, clipId));

/** Owner only: pause or restore this campaign's 7-day wait before analytics proof (see svc.setAnalyticsWait). */
export const setAnalyticsWaitAction = async (campaignId: string, required: boolean, _p: ActionState, _fd: FormData) =>
  run(campaignId, async (u) => {
    const { movedToPending } = await svc.setAnalyticsWait(u, campaignId, required);
    const moved = movedToPending ? ` ${movedToPending} waiting post${movedToPending === 1 ? "" : "s"} with proof already in moved to review.` : "";
    return `Saved.${moved}`;
  });

/** Owner only: whether this campaign's brand report feed names creators (see setBrandReportCreators). */
export const setBrandReportCreatorsAction = async (campaignId: string, show: boolean, _p: ActionState, _fd: FormData) =>
  run(campaignId, async (u) => {
    await campaignSvc.setBrandReportCreators(u, campaignId, show);
    return "Saved. The sheet picks it up at its next refresh.";
  });

/** Owner/Admin only, any status — soft delete (see svc.deleteClip). The frontend confirms before submitting. */
export const deleteClipAction = async (campaignId: string, clipId: string, _p: ActionState, _fd: FormData) =>
  run(campaignId, (u) => svc.deleteClip(u, campaignId, clipId));

/**
 * Mod/Admin/Owner only, one-time: manually confirm a clip's post date when ScrapeCreators never
 * captured one — the only way out of an indefinitely-locked "awaiting_analytics" clip (see
 * analyticsGateState / svc.setPostedAt). Refused server-side if a date is already known.
 */
export const setPostedAtAction = async (campaignId: string, clipId: string, _p: ActionState, fd: FormData) =>
  run(campaignId, (u) => svc.setPostedAt(u, campaignId, clipId, text(fd, "postedAt")));
