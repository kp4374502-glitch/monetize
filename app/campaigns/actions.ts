"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireUserId } from "@/lib/auth/ensure-user";
import * as svc from "@/lib/campaigns/service";
import type { ActionState } from "@/components/action-form";

function parseCampaignForm(fd: FormData) {
  return {
    brandName: fd.get("brandName"),
    name: fd.get("name"),
    baseRate: fd.get("baseRate"),
    divisor: fd.get("divisor") || undefined,
    maxPayPerPost: fd.get("maxPayPerPost"),
    viewMinimum: fd.get("viewMinimum") || undefined,
    totalBudget: fd.get("totalBudget"),
    dailySubmissionLimit: fd.get("dailySubmissionLimit") || undefined,
    eligiblePlatforms: fd.getAll("eligiblePlatforms"),
  };
}

/** Pay type fields (new-campaign form and the campaign's Pay type card). */
function parsePayType(fd: FormData) {
  return {
    payoutType: fd.get("payoutType") || undefined,
    basePayAmount: fd.get("basePayAmount"),
    basePayMinTier1Pct: fd.get("basePayMinTier1Pct"),
  };
}

/** The brief fields (description + 1-4 reference links) from the new-campaign and edit-brief forms. */
function parseBrief(fd: FormData) {
  return { description: fd.get("description"), referenceLinks: fd.getAll("referenceLinks") };
}

/** The uploaded thumbnail's bytes, or null if no file was chosen. */
async function thumbnailBytes(fd: FormData): Promise<Uint8Array | null> {
  const f = fd.get("thumbnail");
  if (!(f instanceof File) || f.size === 0) return null;
  return new Uint8Array(await f.arrayBuffer());
}

const friendly = (e: unknown): ActionState => ({
  // A ZodError's .message is a JSON dump; show the first rule that failed instead.
  error: e instanceof ZodError ? (e.issues[0]?.message ?? "Invalid input.") : e instanceof Error ? e.message : "Something went wrong.",
});

export async function createCampaignAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  let id: string;
  try {
    const userId = await requireUserId();
    const brandOwner = String(fd.get("brandOwnerUserId") ?? "").trim() || null; // approved brand, or the Owner
    const thumbnail = await thumbnailBytes(fd);
    if (!thumbnail) return { error: "Add a campaign thumbnail (16:9, at least 1280×720)." };
    const campaign = await svc.createCampaign(userId, { ...parseCampaignForm(fd), ...parseBrief(fd), ...parsePayType(fd) }, brandOwner, thumbnail);
    id = campaign.id;
  } catch (e) {
    return friendly(e);
  }
  revalidatePath("/explore");
  redirect(`/campaigns/${id}`); // outside the try: redirect() works by throwing
}

/** Owner/Admin: switch CPM only <-> Base pay + CPM, and set the base pay amount and tier-1 minimum. */
export async function updatePayTypeAction(campaignId: string, _p: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await svc.updatePayType(await requireUserId(), campaignId, parsePayType(fd));
  } catch (e) {
    return friendly(e);
  }
  for (const path of [`/campaigns/${campaignId}`, "/explore"]) revalidatePath(path);
  return { ok: true, message: "Saved. Base pay already approved keeps its amount; new approvals use this." };
}

/** Owner/Admin: edit description and reference links; a chosen file replaces the thumbnail. */
export async function updateCampaignBriefAction(campaignId: string, _p: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const userId = await requireUserId();
    await svc.updateCampaignBrief(userId, campaignId, parseBrief(fd), await thumbnailBytes(fd));
  } catch (e) {
    return friendly(e);
  }
  for (const path of [`/campaigns/${campaignId}`, "/explore"]) revalidatePath(path);
  return { ok: true, message: "Saved." };
}

export async function updateCampaignSettingsAction(campaignId: string, fd: FormData) {
  const userId = await requireUserId();
  await svc.updateCampaignSettings(userId, campaignId, parseCampaignForm(fd));
  revalidatePath(`/campaigns/${campaignId}`);
}

export async function setLifecycleAction(campaignId: string, action: "pause" | "close" | "archive" | "reopen") {
  const userId = await requireUserId();
  const fn = { pause: svc.pauseCampaign, close: svc.closeCampaign, archive: svc.archiveCampaign, reopen: svc.reopenCampaign }[action];
  await fn(userId, campaignId);
  revalidatePath(`/campaigns/${campaignId}`);
}

export async function deleteCampaignAction(campaignId: string) {
  const userId = await requireUserId();
  await svc.deleteCampaign(userId, campaignId);
  redirect("/");
}

export async function generateInviteLinkAction(campaignId: string) {
  const userId = await requireUserId();
  await svc.generateInviteLink(userId, campaignId);
  revalidatePath(`/campaigns/${campaignId}`);
}

export async function revokeInviteLinkAction(campaignId: string, linkId: string) {
  const userId = await requireUserId();
  await svc.revokeInviteLink(userId, campaignId, linkId);
  revalidatePath(`/campaigns/${campaignId}`);
}

export async function redeemInviteAction(code: string) {
  const userId = await requireUserId();
  const campaign = await svc.redeemInvite(userId, code);
  redirect(`/campaigns/${campaign.id}`);
}

/** One-click join from the /explore directory of active campaigns. */
export async function joinCampaignAction(campaignId: string) {
  const userId = await requireUserId();
  const campaign = await svc.joinActiveCampaign(userId, campaignId);
  redirect(`/campaigns/${campaign.id}`);
}
