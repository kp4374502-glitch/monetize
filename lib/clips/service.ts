import { and, asc, desc, eq, inArray, isNotNull, isNull, like, or, sql, gte, lte, count, ne, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db } from "../db/client";
import { campaigns, campaignCreators, clipReviewEvents, clips, users } from "../../drizzle/schema";
import { getCampaignsForUser, getRoleForCampaign, requireRole } from "../auth/roles";
import { fetchClipMetadata, type FetchOptions } from "../scrapecreators";
import { notify } from "../notifications";
import { isValidProofUrl, parseClipUrl } from "./url";
import { vercelBlobStore, type ProofImageStore } from "./proof-store";
import {
  ANALYTICS_GATE_DAYS,
  analyticsGateState,
  canReverseRejection,
  canSetManualViews,
  effectiveViews,
  hasAnalyticsProof,
  computeEconomics,
  duplicateFlag,
  isSubmittedTooLate,
  SUBMISSION_WINDOW_LABEL,
  roleCanMarkPaid,
  roleCanOverride,
  startOfUtcDay,
  usesSingleProof,
  wouldExceedBudget,
} from "./rules";
import { basePayToAdd, decideBasePayFromAnalytics, withdrawBasePayOnReject } from "./base-pay";

const OWN_DUPLICATE_MESSAGE = "You've already submitted this link to this campaign.";
// Deliberately never says WHICH creator: creators must not see each other's activity.
const OTHER_DUPLICATE_MESSAGE = "This link has already been submitted to this campaign by another creator and can't be added again.";
const BASE_PAY_ONLY_MESSAGE =
  "This campaign pays base pay only — use Analytics Approve with the creator's analytics proof.";
// Base pay money, summed in SQL next to the CPM payout everywhere totals are shown (see lib/clips/base-pay.ts).
const BASE_PAID_SUM = sql<string>`coalesce(sum(${clips.basePayAmount}) filter (where ${clips.basePayPaidStatus} = 'paid'), 0)`;
const BASE_OWED_SUM = sql<string>`coalesce(sum(${clips.basePayAmount}) filter (where ${clips.basePayStatus} = 'approved' and ${clips.basePayPaidStatus} = 'unpaid' and ${clips.deletedAt} is null), 0)`;
const NO_ANALYTICS_MESSAGE =
  "This campaign doesn't use analytics proof — posts are paid on views alone, so there is nothing to submit or enter.";

/**
 * Every query here filters by campaign_id (CLAUDE.md's non-negotiable rule). The one exception is
 * refreshAllClips, a system job for the cron route: it selects across campaigns on purpose, and
 * every write it makes is scoped to the clip's own campaign_id.
 */

type Campaign = typeof campaigns.$inferSelect;
type Clip = typeof clips.$inferSelect;

async function loadCampaign(campaignId: string): Promise<Campaign> {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  if (!c) throw new Error("Campaign not found.");
  return c;
}

/** Never returns a soft-deleted clip — every mutation that loads through here treats it as gone. */
async function loadClip(campaignId: string, clipId: string): Promise<Clip> {
  const [c] = await db
    .select()
    .from(clips)
    .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId), isNull(clips.deletedAt)))
    .limit(1);
  if (!c) throw new Error("Post not found.");
  return c;
}

/**
 * A Mod/CPE who is also a creator on this campaign can't review, price or otherwise act on their OWN
 * posts. Admin/Owner aren't limited by this.
 */
function assertNotOwnPost(role: string | null, actorId: string, clip: Pick<Clip, "creatorUserId">) {
  if (role === "mod" && clip.creatorUserId === actorId) throw new Error("Access denied: you can't review your own post.");
}

/** cpm/earnings/payout columns for a clip's current state; nulls when not (yet) earning. */
function economicsColumns(
  clip: Pick<
    Clip,
    | "views"
    | "manualViews"
    | "qualifyingAudiencePct"
    | "videoProofUrl"
    | "analyticsScreenshotPathname"
    | "baseRateOverride"
    | "divisorOverride"
    | "maxPayPerPostOverride"
    | "viewMinimumOverride"
    | "submittedAt"
  >,
  campaign: Campaign,
) {
  const e = computeEconomics({
    views: effectiveViews(clip),
    qualifyingAudiencePct: clip.qualifyingAudiencePct === null ? null : Number(clip.qualifyingAudiencePct),
    videoProofUrl: clip.videoProofUrl,
    analyticsScreenshotPathname: clip.analyticsScreenshotPathname,
    submittedAt: clip.submittedAt,
    campaign: {
      // Each term: the post's own pinned value, if it has one, else the campaign's current value.
      baseRate: Number(clip.baseRateOverride ?? campaign.baseRate),
      divisor: Number(clip.divisorOverride ?? campaign.divisor),
      maxPayPerPost: Number(clip.maxPayPerPostOverride ?? campaign.maxPayPerPost),
      viewMinimum: clip.viewMinimumOverride ?? campaign.viewMinimum,
      requireAnalyticsProof: campaign.requireAnalyticsProof,
    },
  });
  return e.eligible
    ? { cpm: e.cpm, earnings: e.earnings, payout: e.payout }
    : { cpm: null, earnings: null, payout: null };
}

// ---------------------------------------------------------------------------------------------
// Creator actions
// ---------------------------------------------------------------------------------------------

/**
 * `enforceSubmissionWindow: false` exists only for tests that need to create a clip for a post that is
 * already days old (e.g. the 7-day analytics gate). The app's own call sites never pass it.
 */
export async function submitClip(
  actorId: string,
  campaignId: string,
  rawUrl: string,
  fetchOpts?: FetchOptions & { enforceSubmissionWindow?: boolean },
) {
  const [membership] = await db
    .select()
    .from(campaignCreators)
    .where(and(eq(campaignCreators.campaignId, campaignId), eq(campaignCreators.userId, actorId)))
    .limit(1);
  if (!membership) throw new Error("Access denied: you have not joined this campaign.");
  if (membership.suspended) throw new Error("Your submissions are temporarily suspended on this campaign.");

  const campaign = await loadCampaign(campaignId);
  if (campaign.status !== "active") throw new Error("This campaign is not accepting submissions right now.");

  const parsed = parseClipUrl(rawUrl);
  if (!parsed) throw new Error("That doesn't look like a TikTok, Instagram, YouTube or X post link.");
  if (!campaign.eligiblePlatforms.includes(parsed.platform)) {
    throw new Error(`${parsed.platform} posts are not eligible for this campaign.`);
  }

  const now = new Date();
  const [{ n }] = await db
    .select({ n: count() })
    .from(clips)
    .where(
      and(
        eq(clips.campaignId, campaignId),
        eq(clips.creatorUserId, actorId),
        gte(clips.submittedAt, startOfUtcDay(now)),
        isNull(clips.deletedAt),
      ),
    );
  if (n >= campaign.dailySubmissionLimit) {
    throw new Error(
      `You've reached today's limit of ${campaign.dailySubmissionLimit} submissions for this campaign. Come back tomorrow!`,
    );
  }

  // Same underlying post already in THIS campaign (any URL spelling) — tenant-scoped, never cross-campaign.
  const likePattern = `%${parsed.postId.replace(/[\\%_]/g, "\\$&")}%`;
  const matches = await db
    .select({ creatorUserId: clips.creatorUserId, url: clips.url })
    .from(clips)
    .where(and(eq(clips.campaignId, campaignId), eq(clips.platform, parsed.platform), like(clips.url, likePattern), isNull(clips.deletedAt)));
  const flag = duplicateFlag(actorId, matches);
  if (flag.sameCreator) throw new Error(OWN_DUPLICATE_MESSAGE);
  if (matches.some((m) => m.url === parsed.url)) throw new Error(OTHER_DUPLICATE_MESSAGE);

  const meta = await fetchClipMetadata(parsed.url, parsed.platform, fetchOpts);
  const views = meta.ok ? meta.data.views : 0;

  // Submission window (7 days), measured from the post's own publish time. Unknown time = accepted
  // (shown to reviewers as "post time unknown"), never guessed -- see isSubmittedTooLate.
  if (fetchOpts?.enforceSubmissionWindow !== false && isSubmittedTooLate(meta.ok ? meta.data.postedAt : null, new Date())) {
    throw new Error(
      `This post went live more than ${SUBMISSION_WINDOW_LABEL} ago. Links must be submitted within ${SUBMISSION_WINDOW_LABEL} of posting.`,
    );
  }

  try {
    const [row] = await db
      .insert(clips)
      .values({
        campaignId,
        creatorUserId: actorId,
        platform: parsed.platform,
        url: parsed.url,
        views,
        likes: meta.ok ? meta.data.likes : 0,
        thumbnailUrl: meta.ok ? meta.data.thumbnailUrl : null,
        caption: meta.ok ? meta.data.caption : null,
        isVideo: meta.ok ? meta.data.isVideo : null,
        // null when the lookup failed: the UI shows "stats pending" and the cron fills it in later
        lastRefreshedAt: meta.ok && !meta.stale ? meta.fetchedAt : null,
        flaggedDuplicate: flag.reason !== null,
        flaggedReason: flag.reason,
        // Task 5 Part 3: every new clip starts "awaiting_analytics", regardless of how old the post
        // already is — only attachVideoProof (once the 7-day gate, if the campaign has it on, clears)
        // moves it into "pending".
        // A campaign that doesn't collect analytics has no gate: straight into the review queue.
        // A base-pay-only campaign has no CPM analytics either: its only proof goes through base-pay.ts.
        status: campaign.requireAnalyticsProof && campaign.payoutType !== "base_pay" ? "awaiting_analytics" : "pending",
        postedAt: meta.ok ? meta.data.postedAt : null,
        // All-null for a proof-gated campaign (nothing earns until proof + %), so identical to the column
        // defaults there; a no-analytics campaign is priced from views alone, immediately.
        ...economicsColumns(
          {
            views,
            manualViews: null,
            qualifyingAudiencePct: null,
            videoProofUrl: null,
            analyticsScreenshotPathname: null,
            baseRateOverride: null,
            divisorOverride: null,
            maxPayPerPostOverride: null,
            viewMinimumOverride: null,
            submittedAt: new Date(),
          },
          campaign,
        ),
      })
      .returning();
    return { clip: row, statsAvailable: meta.ok };
  } catch (e) {
    if (String((e as { cause?: { code?: string }; code?: string })?.cause?.code ?? (e as { code?: string })?.code) === "23505") {
      // Lost a race with another insert of the same URL (or it's blocked by a paid-then-deleted
      // clip — the partial index still catches those): work out whose it was, deleted or not, so
      // the wording is accurate.
      const [existing] = await db
        .select({ creatorUserId: clips.creatorUserId })
        .from(clips)
        .where(and(eq(clips.campaignId, campaignId), eq(clips.url, parsed.url)))
        .limit(1);
      throw new Error(existing?.creatorUserId === actorId ? OWN_DUPLICATE_MESSAGE : OTHER_DUPLICATE_MESSAGE);
    }
    throw e;
  }
}

const proofSchema = z.string().trim().refine(isValidProofUrl, "Analytics proof must be a YouTube (unlisted) or Google Drive link.");

function analyticsGateError(gate: Extract<ReturnType<typeof analyticsGateState>, { locked: true }>): Error {
  return new Error(
    gate.reason === "unknown_posted_at"
      ? "This post's date isn't available yet, so we can't confirm the 7-day analytics window — ask a Mod/Admin/Owner to confirm it before submitting proof."
      : `Analytics proof can't be submitted until 7 days after the post went live (unlocks ${gate.unlocksAt.toISOString().slice(0, 10)}).`,
  );
}

/**
 * Creator-only, own clips. A clip has one proof at a time, so this also replaces (and deletes) an
 * earlier screenshot. Task 5 Part 3: while the clip is still "awaiting_analytics" (i.e. this would be
 * its FIRST proof), the 7-day-since-the-post's-own-publish-date gate applies unless the campaign has
 * paused it (require_analytics_wait = false) — see analyticsGateState.
 * Once proof clears the gate, the clip moves to "pending" right here. After that, replacing proof on
 * an already-"pending"/approved/rejected clip is unrestricted (existing behavior, unaffected).
 */
export async function attachVideoProof(
  actorId: string,
  campaignId: string,
  clipId: string,
  rawUrl: string,
  store: ProofImageStore = vercelBlobStore,
) {
  const url = proofSchema.parse(rawUrl);
  const [clip] = await db
    .select()
    .from(clips)
    .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId), eq(clips.creatorUserId, actorId), isNull(clips.deletedAt)))
    .limit(1);
  if (!clip) throw new Error("Post not found.");
  if (clip.paidStatus === "paid") throw new Error("This post has already been paid.");

  const campaign = await loadCampaign(campaignId);
  if (!campaign.requireAnalyticsProof) throw new Error(NO_ANALYTICS_MESSAGE);
  if (campaign.payoutType === "base_pay") throw new Error(BASE_PAY_ONLY_MESSAGE);

  const wasAwaitingAnalytics = clip.status === "awaiting_analytics";
  if (wasAwaitingAnalytics) {
    const gate = analyticsGateState(clip, campaign);
    if (gate.locked) throw analyticsGateError(gate);
  }

  const next = { ...clip, videoProofUrl: url, analyticsScreenshotPathname: null };
  const [row] = await db
    .update(clips)
    .set({
      videoProofUrl: url,
      videoProofSubmittedAt: new Date(),
      analyticsScreenshotPathname: null,
      analyticsScreenshotSubmittedAt: null,
      analyticsScreenshotViewsAtSubmit: null,
      ...(wasAwaitingAnalytics ? { status: "pending" as const } : {}),
      ...economicsColumns(next, campaign),
    })
    .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)))
    .returning();
  if (clip.analyticsScreenshotPathname) await store.del(clip.analyticsScreenshotPathname).catch(() => {});
  return row;
}

/**
 * Stream a clip's screenshot to someone allowed to see it: the creator who owns the clip, or a Mod/Admin/
 * Owner of THIS campaign. Anyone else gets "not found" (indistinguishable from a clip with no screenshot).
 *
 * Task 5 Part 2: NEW screenshot submission has been removed — a video link is now the only proof method
 * going forward. This read path (and the underlying Blob storage) stays, so an already-accepted
 * screenshot on an existing clip keeps working and displaying exactly as before; nothing invalidates it.
 */
export async function getProofImage(
  actorId: string,
  campaignId: string,
  clipId: string,
  store: ProofImageStore = vercelBlobStore,
) {
  const role = await getRoleForCampaign(actorId, campaignId);
  if (!role || role === "brand") throw new Error("Post not found."); // reviewer-only artifact -- not part of Brand's read-only feed
  const clip = await loadClip(campaignId, clipId);
  if (role === "creator" && clip.creatorUserId !== actorId) throw new Error("Post not found.");
  if (!clip.analyticsScreenshotPathname) throw new Error("Post not found.");
  const blob = await store.get(clip.analyticsScreenshotPathname);
  if (!blob) throw new Error("Post not found.");
  return blob;
}

// ---------------------------------------------------------------------------------------------
// Refresh
// ---------------------------------------------------------------------------------------------

async function refreshClipRow(clip: Clip, campaign: Campaign, opts: FetchOptions) {
  const meta = await fetchClipMetadata(clip.url, clip.platform, { force: true, ...opts });
  if (!meta.ok || meta.stale) return { updated: false, stale: true };

  const next = { ...clip, views: meta.data.views };
  // Paid clips are frozen: numbers already paid out are never recalculated.
  const econ = clip.paidStatus === "paid" ? {} : economicsColumns(next, campaign);
  await db
    .update(clips)
    .set({
      views: meta.data.views,
      likes: meta.data.likes,
      thumbnailUrl: meta.data.thumbnailUrl ?? clip.thumbnailUrl,
      caption: meta.data.caption ?? clip.caption,
      // Keeps canSetManualViews current. Never touches manualViews itself — a refresh can update
      // what ScrapeCreators says, but only setManualViews (reviewer-only) can change the override.
      isVideo: meta.data.isVideo,
      // Fills in a still-missing posted_at (e.g. the submission-time fetch failed); never overwrites
      // an already-known value — a post's publish date doesn't change, and a reviewer may have
      // manually confirmed it via setPostedAt.
      postedAt: clip.postedAt ?? meta.data.postedAt,
      lastRefreshedAt: meta.fetchedAt,
      ...econ,
    })
    .where(and(eq(clips.id, clip.id), eq(clips.campaignId, clip.campaignId)));
  return { updated: true, stale: false };
}

/** Manual "Refresh views now": the clip's creator, or Mod/Admin/Owner of the campaign. Never Brand — read-only, no reviewer/admin action of any kind. */
export async function refreshViews(actorId: string, campaignId: string, clipId: string, opts: FetchOptions = {}) {
  const role = await getRoleForCampaign(actorId, campaignId);
  if (!role || role === "brand") throw new Error("Access denied.");
  const clip = await loadClip(campaignId, clipId);
  if (role === "creator" && clip.creatorUserId !== actorId) throw new Error("Post not found.");
  const campaign = await loadCampaign(campaignId);
  // Mirrors the UI's disabled-button state; this is the defense-in-depth path for a direct POST.
  if (campaign.status === "paused") throw new Error("This campaign is paused — views don't update until it's reopened.");
  return refreshClipRow(clip, campaign, opts);
}

/**
 * Manual "Refresh all views now" on the campaign dashboard: Mod/Admin/Owner only. Refreshes every
 * pending or approved-unpaid clip in THIS campaign (never touches other campaigns — see CLAUDE.md's
 * non-negotiable rule). Sequential, one ScrapeCreators call per clip, so it's capped per click to
 * bound how long the request runs; anything past the cap still gets picked up by the daily cron.
 */
export interface RefreshBudget {
  /** Stop starting new lookups after this long, so the request always finishes inside the function's maxDuration. */
  deadlineMs?: number;
  /** Lookups in flight at once. */
  concurrency?: number;
  /** Give up early after this many failures in a row (ScrapeCreators down / out of credits). */
  maxConsecutiveFailures?: number;
}

export async function refreshCampaignClips(
  actorId: string,
  campaignId: string,
  opts: FetchOptions = {},
  limit = 40,
  budget: RefreshBudget = {},
) {
  const { deadlineMs = 40_000, concurrency = 5, maxConsecutiveFailures = 5 } = budget;
  await requireRole(actorId, campaignId, "mod");
  const campaign = await loadCampaign(campaignId);
  // Mirrors the UI's disabled-button state; this is the defense-in-depth path for a direct POST.
  if (campaign.status === "paused") throw new Error("This campaign is paused — views don't update until it's reopened.");
  const due = await db
    .select()
    .from(clips)
    .where(and(eq(clips.campaignId, campaignId), ne(clips.status, "rejected"), eq(clips.paidStatus, "unpaid"), isNull(clips.deletedAt)))
    .orderBy(sql`${clips.lastRefreshedAt} asc nulls first`)
    .limit(limit);

  // A small worker pool instead of one lookup at a time: 40 sequential ScrapeCreators calls could
  // outlast the serverless function, and a timed-out server action shows up in the browser as
  // "Application error: a client-side exception has occurred". Workers stop picking up new posts
  // once the deadline passes or ScrapeCreators keeps failing; whatever is left stays for the next
  // click / the daily cron (oldest-refreshed first, so nothing starves).
  const startedAt = Date.now();
  let next = 0;
  let attempted = 0;
  let updated = 0;
  let failed = 0;
  let consecutiveFailures = 0;
  const worker = async () => {
    while (next < due.length && Date.now() - startedAt < deadlineMs && consecutiveFailures < maxConsecutiveFailures) {
      const clip = due[next++];
      attempted++;
      let ok = false;
      try {
        ok = (await refreshClipRow(clip, campaign, opts)).updated;
      } catch {
        ok = false; // one bad post must never abort the rest of the run
      }
      if (ok) {
        updated++;
        consecutiveFailures = 0;
      } else {
        failed++;
        consecutiveFailures++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, due.length)) }, worker));
  return { attempted, updated, failed, remaining: due.length - attempted };
}

/**
 * Cron entry point: oldest-refreshed first, capped per run to bound ScrapeCreators credit spend.
 * Already scoped to active campaigns only (paused/closed/archived are excluded via the join below),
 * so a paused campaign never spends ScrapeCreators credits here — no separate opt-out needed, and
 * reopening resumes it automatically since the filter is just the campaign's current status.
 */
export async function refreshAllClips(opts: FetchOptions = {}, limit = 200) {
  const due = await db
    .select({ clip: clips, campaign: campaigns })
    .from(clips)
    .innerJoin(campaigns, eq(campaigns.id, clips.campaignId))
    .where(and(eq(campaigns.status, "active"), ne(clips.status, "rejected"), eq(clips.paidStatus, "unpaid"), isNull(clips.deletedAt)))
    .orderBy(sql`${clips.lastRefreshedAt} asc nulls first`)
    .limit(limit);

  let updated = 0;
  let failed = 0;
  for (const { clip, campaign } of due) {
    const r = await refreshClipRow(clip, campaign, opts);
    if (r.updated) updated++;
    else failed++;
  }
  return { attempted: due.length, updated, failed };
}

/**
 * Task 5 Part 3 cron helper — one daily pass, two jobs, both keyed off the SAME cutoff
 * (posted_at + 7 days <= now, and posted_at itself known — never guessed for a null one):
 *   1. Already has proof (the retroactive case, or a race between cron runs) -> flip straight to
 *      "pending", silently. No notification: the creator already did their part before this
 *      feature (or before the gate cleared) existed to ask them to wait.
 *   2. No proof yet and never notified -> tell the creator they can submit it now, and mark it sent
 *      (analyticsUnlockNotifiedAt) so it never fires twice for the same clip.
 * Deleted clips and paused/closed/archived campaigns are excluded from both, same as sendProofReminders.
 * A campaign with require_analytics_wait = false has no cutoff for job 1 (any waiting clip that has
 * proof moves on) and is skipped by job 2: nothing "unlocks" there, proof was open from the start.
 */
export async function runAnalyticsGateSweep(now: Date = new Date()) {
  const cutoff = new Date(now.getTime() - ANALYTICS_GATE_DAYS * 24 * 60 * 60 * 1000);
  const waiting = and(eq(clips.status, "awaiting_analytics"), isNull(clips.deletedAt));
  const oldEnough = and(isNotNull(clips.postedAt), lte(clips.postedAt, cutoff));

  const readyWithProof = await db
    .select({ id: clips.id, campaignId: clips.campaignId })
    .from(clips)
    .innerJoin(campaigns, eq(campaigns.id, clips.campaignId))
    .where(
      and(
        waiting,
        or(eq(campaigns.requireAnalyticsWait, false), oldEnough),
        or(isNotNull(clips.videoProofUrl), isNotNull(clips.analyticsScreenshotPathname)),
      ),
    );
  for (const c of readyWithProof) {
    await db.update(clips).set({ status: "pending" }).where(and(eq(clips.id, c.id), eq(clips.campaignId, c.campaignId)));
  }

  const dueToNotify = await db
    .select({ id: clips.id, campaignId: clips.campaignId, creatorUserId: clips.creatorUserId, url: clips.url })
    .from(clips)
    .innerJoin(campaigns, eq(campaigns.id, clips.campaignId))
    .where(
      and(
        waiting,
        oldEnough,
        eq(campaigns.requireAnalyticsWait, true),
        isNull(clips.videoProofUrl),
        isNull(clips.analyticsScreenshotPathname),
        isNull(clips.analyticsUnlockNotifiedAt),
        eq(campaigns.status, "active"),
        eq(campaigns.requireAnalyticsProof, true), // never tell a creator to submit proof the campaign doesn't use
      ),
    );
  for (const c of dueToNotify) {
    await db.transaction(async (tx) => {
      await notify(tx, {
        userId: c.creatorUserId,
        campaignId: c.campaignId,
        clipId: c.id,
        type: "analytics_unlocked",
        message: `Your post (${c.url}) has been live for ${ANALYTICS_GATE_DAYS} days — you can now submit your Analytics proof.`,
      });
      await tx.update(clips).set({ analyticsUnlockNotifiedAt: now }).where(and(eq(clips.id, c.id), eq(clips.campaignId, c.campaignId)));
    });
  }

  return { transitioned: readyWithProof.length, notified: dueToNotify.length };
}

// ---------------------------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------------------------

const reviewSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(1, "A reason is required to reject a post") }),
]);

/**
 * "Analytics Approve"/Reject in the UI (relabeled; mechanics AND permissions unchanged) — this is
 * what actually determines and locks in payout. Mod/Admin/Owner, exactly as before Post Approve
 * existed; only the brand-new clipApprove() below is Admin/Owner-only.
 *
 * Both directions of reversal are allowed (approving a rejected clip, rejecting an approved one —
 * neither counts as "already X" against the guard above), gated by roleCanOverride same as any
 * other decision, EXCEPT reversing a rejection back to approved specifically needs canReverseRejection
 * (Admin/Owner) even when roleCanOverride alone would have let the rejecting Mod self-correct. No
 * extra audit-trail shape for a reversal — it's just another clip_review_events row, like any review
 * action. Doesn't touch clip_approved/clip_approved_at (the separate step-1 content check) either
 * way. cpm/earnings/payout aren't recomputed here — they're already kept current by
 * setQualifyingAudiencePct and refreshClipRow regardless of status — so a reversed-to-approved clip
 * shows its correct payout immediately with no separate re-trigger needed.
 */
export async function reviewClip(actorId: string, campaignId: string, clipId: string, input: unknown) {
  const role = await requireRole(actorId, campaignId, "mod");
  const decision = reviewSchema.parse(input);
  const clip = await loadClip(campaignId, clipId);
  assertNotOwnPost(role, actorId, clip);
  if (clip.paidStatus === "paid") throw new Error("This post has already been paid; its review can't be changed.");
  if (clip.status === (decision.action === "approve" ? "approved" : "rejected")) {
    throw new Error(`This post is already ${clip.status}.`);
  }

  const [last] = await db
    .select({ actorUserId: clipReviewEvents.actorUserId })
    .from(clipReviewEvents)
    // Only a real decision can be "overridden": an Admin Post Approving (or confirming the date) isn't one.
    .where(and(eq(clipReviewEvents.clipId, clipId), inArray(clipReviewEvents.action, ["approve", "reject"])))
    .orderBy(desc(clipReviewEvents.createdAt))
    .limit(1);
  if (!roleCanOverride(role, actorId, last?.actorUserId ?? null)) {
    throw new Error("Access denied: only an Admin or Owner can override another reviewer's decision.");
  }
  if (decision.action === "approve" && clip.status === "rejected" && !canReverseRejection(role)) {
    throw new Error("Access denied: only an Admin or Owner can approve a previously rejected post.");
  }

  const campaign = await loadCampaign(campaignId);
  if (decision.action === "approve") {
    if (campaign.payoutType === "base_pay") throw new Error(BASE_PAY_ONLY_MESSAGE);
    if (campaign.requireAnalyticsProof && !hasAnalyticsProof(clip)) {
      throw new Error("Analytics proof is missing — attach it before Analytics Approving.");
    }
    // One Analytics Approve decides base pay too, so it needs what base pay needs: Post Approve and the %.
    if (usesSingleProof(campaign)) {
      if (!clip.clipApproved) throw new Error("Post Approve this post first, then Analytics Approve it.");
      if (clip.qualifyingAudiencePct === null) {
        throw new Error("Enter the tier-1 % from the analytics proof and click Save % before Analytics Approving.");
      }
    }
    const basePayAdded = usesSingleProof(campaign) ? basePayToAdd(clip, campaign, Number(clip.qualifyingAudiencePct)) : 0;
    if (wouldExceedBudget(campaign.budgetSpent, Number(clip.payout ?? 0) + basePayAdded, campaign.totalBudget)) {
      throw new Error("This post's payout would exceed the campaign's total budget.");
    }
  }

  await db.transaction(async (tx) => {
    await tx.insert(clipReviewEvents).values({
      clipId,
      actorUserId: actorId,
      action: decision.action,
      reason: decision.action === "reject" ? decision.reason : null,
    });
    await tx
      .update(clips)
      .set({
        status: decision.action === "approve" ? "approved" : "rejected",
        rejectionReason: decision.action === "reject" ? decision.reason : null,
      })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)));
    let basePayNote = "";
    if (usesSingleProof(campaign)) {
      if (decision.action === "approve") {
        basePayNote = await decideBasePayFromAnalytics(tx, { actorId, clip, campaign, tier1Pct: Number(clip.qualifyingAudiencePct) });
      } else {
        await withdrawBasePayOnReject(tx, { actorId, clip, campaignId, reason: decision.reason });
      }
    }
    await notify(tx, {
      userId: clip.creatorUserId,
      campaignId,
      clipId,
      type: decision.action === "approve" ? "clip_approved" : "clip_rejected",
      message:
        decision.action === "approve"
          ? campaign.requireAnalyticsProof
            ? `Your post's analytics were approved.${basePayNote ? ` ${basePayNote}` : ""}`
            : "Your post was approved."
          : `Your post was rejected: ${decision.reason}`,
    });
  });
}

const rejectionReasonSchema = z.string().trim().min(1, "A reason is required");

/**
 * Change the reason shown on an already-rejected post. Mod/Admin/Owner, under the same override rule
 * as reviews: a Mod may edit a reason they wrote themselves; an Admin/Owner may edit anyone's. "Who
 * wrote it" is the actor of the latest reject OR edit event, so once an Admin rewords a Mod's reason
 * the Mod can't quietly put theirs back. Changes only the reason: the rejection itself, status,
 * payout and everything else stay as they are. Audited (new reason on the event; earlier wording is
 * the previous reject/edit event). Deliberately sends NO notification: the creator just sees the new
 * wording on their post.
 */
export async function updateRejectionReason(actorId: string, campaignId: string, clipId: string, rawReason: unknown) {
  const role = await requireRole(actorId, campaignId, "mod");
  const reason = rejectionReasonSchema.parse(rawReason);
  const clip = await loadClip(campaignId, clipId);
  assertNotOwnPost(role, actorId, clip);
  if (clip.status !== "rejected") throw new Error("Only a rejected post has a rejection reason to edit.");
  if (clip.rejectionReason === reason) throw new Error("That is already the rejection reason.");

  const [last] = await db
    .select({ actorUserId: clipReviewEvents.actorUserId })
    .from(clipReviewEvents)
    .where(and(eq(clipReviewEvents.clipId, clipId), inArray(clipReviewEvents.action, ["reject", "edit_rejection_reason"])))
    .orderBy(desc(clipReviewEvents.createdAt))
    .limit(1);
  if (!roleCanOverride(role, actorId, last?.actorUserId ?? null)) {
    throw new Error("Access denied: only an Admin or Owner can edit a rejection reason another reviewer wrote.");
  }

  await db.transaction(async (tx) => {
    await tx.insert(clipReviewEvents).values({ clipId, actorUserId: actorId, action: "edit_rejection_reason", reason });
    await tx
      .update(clips)
      .set({ rejectionReason: reason })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)));
  });
}

/**
 * "Post Approve" in the UI — a pure content/eligibility check (guidelines, brand integration, CTA),
 * independent of `status` and the 7-day gate. Admin/Owner only. Never a payout signal by itself:
 * payout is only ever set by reviewClip's approve path. Idempotent-guarded, not reversible here —
 * there's no "un-approve"; a bad call is caught downstream by an Analytics-stage Reject instead.
 */
export async function clipApprove(actorId: string, campaignId: string, clipId: string) {
  await requireRole(actorId, campaignId, "admin");
  const clip = await loadClip(campaignId, clipId);
  if (clip.clipApproved) throw new Error("This post has already been Post Approved.");

  await db.transaction(async (tx) => {
    await tx.insert(clipReviewEvents).values({ clipId, actorUserId: actorId, action: "clip_approve" });
    await tx
      .update(clips)
      .set({ clipApproved: true, clipApprovedAt: new Date(), clipApprovedBy: actorId })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)));
  });
}

const pctSchema = z.coerce.number().min(0, "Must be 0–100").max(100, "Must be 0–100");

export async function setQualifyingAudiencePct(actorId: string, campaignId: string, clipId: string, rawPct: unknown) {
  const role = await requireRole(actorId, campaignId, "mod");
  const pct = pctSchema.parse(rawPct);
  const clip = await loadClip(campaignId, clipId);
  assertNotOwnPost(role, actorId, clip);
  if (clip.paidStatus === "paid") throw new Error("This post has already been paid.");
  const campaign = await loadCampaign(campaignId);
  // No analytics on this campaign = no per-post audience %: the fixed rate is applied automatically.
  if (!campaign.requireAnalyticsProof) throw new Error(NO_ANALYTICS_MESSAGE);
  if (campaign.payoutType === "base_pay") throw new Error(BASE_PAY_ONLY_MESSAGE);
  // CLAUDE.md verification flow: proof must exist before a % can be entered.
  if (!hasAnalyticsProof(clip)) throw new Error("Analytics proof is missing — the creator must attach it before a Qualifying Audience % can be entered.");
  if (!roleCanOverride(role, actorId, clip.qualifyingPctSetBy)) {
    throw new Error("Access denied: only an Admin or Owner can edit a % another reviewer entered.");
  }

  const next = { ...clip, qualifyingAudiencePct: String(pct) };
  // Correcting the % on a post that's already Analytics Approved re-decides its (unpaid) base pay too.
  const redecide = usesSingleProof(campaign) && clip.status === "approved" && clip.clipApproved && clip.basePayPaidStatus !== "paid";
  if (redecide) {
    const added = basePayToAdd(clip, campaign, pct);
    if (added > 0 && wouldExceedBudget(campaign.budgetSpent, added, campaign.totalBudget)) {
      throw new Error("This base pay would exceed the campaign's total budget.");
    }
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(clips)
      .set({ qualifyingAudiencePct: String(pct), qualifyingPctSetBy: actorId, ...economicsColumns(next, campaign) })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)))
      .returning();
    if (!redecide) return row;
    await decideBasePayFromAnalytics(tx, { actorId, clip, campaign, tier1Pct: pct });
    const [fresh] = await tx.select().from(clips).where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)));
    return fresh;
  });
}

// A blank submission clears the override (reverts to the automatic number); otherwise a whole,
// non-negative view count. Kept generous on the upper end (clips.views is a 32-bit int column).
const manualViewsSchema = z.union([
  z.literal("").transform(() => null),
  z.coerce
    .number()
    .int("Enter a whole number of views.")
    .min(0, "Must be 0 or greater.")
    .max(2_000_000_000, "That number is too large."),
]);

/**
 * Mod/Admin/Owner only: manually record a view count for a clip ScrapeCreators has confirmed is an
 * Instagram photo/carousel — that post type has no automatic view data at all (canSetManualViews).
 * Real videos always use the auto-fetched number; this is refused for them. Feeds the payout formula
 * exactly like an auto-fetched count would (effectiveViews). A blank value clears the override.
 */
export async function setManualViews(actorId: string, campaignId: string, clipId: string, rawViews: unknown) {
  const role = await requireRole(actorId, campaignId, "mod");
  const manualViews = manualViewsSchema.parse(rawViews);
  const clip = await loadClip(campaignId, clipId);
  assertNotOwnPost(role, actorId, clip);
  if (clip.paidStatus === "paid") throw new Error("This post has already been paid.");
  if (!canSetManualViews(clip)) {
    throw new Error(
      "Manual view entry is only for an Instagram post ScrapeCreators has confirmed is a photo/carousel — a real video's automatic view count is used as-is.",
    );
  }
  if (!roleCanOverride(role, actorId, clip.manualViewsSetBy)) {
    throw new Error("Access denied: only an Admin or Owner can edit a manual view count another reviewer entered.");
  }

  const campaign = await loadCampaign(campaignId);
  const next = { ...clip, manualViews };
  const [row] = await db
    .update(clips)
    .set({
      manualViews,
      manualViewsSetBy: manualViews === null ? null : actorId,
      manualViewsSetAt: manualViews === null ? null : new Date(),
      ...economicsColumns(next, campaign),
    })
    .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)))
    .returning();
  return row;
}

const postedAtSchema = z.coerce.date().refine((d) => d.getTime() <= Date.now(), "The post date can't be in the future.");

/**
 * Mod/Admin/Owner only, one-time: manually confirm a clip's post date when ScrapeCreators never
 * captured one (analyticsGateState — a null posted_at is never guessed or defaulted). Refuses if a
 * date is already known, auto-captured or previously confirmed, to avoid silently overriding real
 * data. If the clip already has proof and this newly-set date already clears the 7-day gate, unlocks
 * it into "pending" immediately — no need to wait for the creator to resubmit or the next cron pass.
 */
export async function setPostedAt(actorId: string, campaignId: string, clipId: string, rawDate: unknown) {
  const role = await requireRole(actorId, campaignId, "mod");
  const postedAt = postedAtSchema.parse(rawDate);
  const clip = await loadClip(campaignId, clipId);
  assertNotOwnPost(role, actorId, clip);
  if (clip.postedAt !== null) throw new Error("This post's date is already known.");

  const campaign = await loadCampaign(campaignId);
  const shouldUnlock =
    clip.status === "awaiting_analytics" && hasAnalyticsProof(clip) && !analyticsGateState({ ...clip, postedAt }, campaign).locked;

  const [row] = await db.transaction(async (tx) => {
    await tx.insert(clipReviewEvents).values({ clipId, actorUserId: actorId, action: "set_posted_at" });
    return tx
      .update(clips)
      .set({ postedAt, postedAtSetBy: actorId, ...(shouldUnlock ? { status: "pending" as const } : {}) })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)))
      .returning();
  });
  return row;
}

/**
 * Mod/Admin/Owner: lets one still-gate-locked clip submit Analytics proof immediately, regardless
 * of posted_at or the 7-day math (including an unknown posted_at) -- an explicit override, distinct
 * from posted_at itself, which this never touches. Fires the same "you can now submit your
 * Analytics proof" notification the daily cron sends on a natural unlock. Refuses if the clip isn't
 * actually gate-locked, or was already unlocked early, to avoid redundant notifications/no-op audit
 * events.
 */
export async function unlockAnalyticsEarly(actorId: string, campaignId: string, clipId: string) {
  const role = await requireRole(actorId, campaignId, "mod");
  const clip = await loadClip(campaignId, clipId);
  assertNotOwnPost(role, actorId, clip);
  if (clip.analyticsUnlockedEarlyAt !== null) throw new Error("This post has already been unlocked early.");
  if (!analyticsGateState(clip, await loadCampaign(campaignId)).locked) throw new Error("This post isn't currently gate-locked.");

  const [row] = await db.transaction(async (tx) => {
    await tx.insert(clipReviewEvents).values({ clipId, actorUserId: actorId, action: "unlock_analytics_early" });
    const updated = await tx
      .update(clips)
      .set({ analyticsUnlockedEarlyAt: new Date(), analyticsUnlockedEarlyBy: actorId })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)))
      .returning();
    await notify(tx, {
      userId: clip.creatorUserId,
      campaignId,
      clipId,
      type: "analytics_unlocked",
      message: `Your post (${clip.url}) has been live for ${ANALYTICS_GATE_DAYS} days — you can now submit your Analytics proof.`,
    });
    return updated;
  });
  return row;
}

// ---------------------------------------------------------------------------------------------
// Campaign setting: analytics proof
// ---------------------------------------------------------------------------------------------

/**
 * Switch a campaign over to "no analytics": posts are paid on views alone at a fixed 100% audience
 * (NO_ANALYTICS_QUALIFYING_PCT), with no proof to submit, no 7-day wait and no % to enter. Owner only
 * (the platform Owner or this campaign's owner) — deliberately NOT Admin, since it changes what posts
 * are paid. In one transaction it also (1) moves every post still stuck in "awaiting_analytics" into
 * the normal review queue ("pending") and (2) re-prices every unpaid, non-rejected post from its
 * current views. Paid posts are frozen and never touched, same as everywhere else.
 *
 * One-way on purpose: there is no matching "re-enable". Turning proof back on would null out the
 * payout of any approved-but-unpaid post that never had proof (the next refresh recomputes it), and
 * what to do about those is a business decision nobody has made. Not audited in clip_review_events:
 * the status move isn't a review decision, and that table's action enum is reserved for those.
 * Any Qualifying Audience % already entered on a post stays stored but is ignored from now on.
 */
export async function disableAnalyticsProof(actorId: string, campaignId: string) {
  const role = await requireRole(actorId, campaignId, "admin");
  if (role !== "owner") throw new Error("Access denied: only an Owner can change whether a campaign uses analytics proof.");

  const campaign = await loadCampaign(campaignId);
  if (!campaign.requireAnalyticsProof) return { alreadyOff: true as const, movedToPending: 0, repriced: 0 };
  const updated = { ...campaign, requireAnalyticsProof: false };

  return db.transaction(async (tx) => {
    await tx.update(campaigns).set({ requireAnalyticsProof: false }).where(eq(campaigns.id, campaignId));

    const open = await tx
      .select()
      .from(clips)
      .where(and(eq(clips.campaignId, campaignId), eq(clips.paidStatus, "unpaid"), ne(clips.status, "rejected"), isNull(clips.deletedAt)));

    let movedToPending = 0;
    for (const c of open) {
      const moved = c.status === "awaiting_analytics";
      if (moved) movedToPending++;
      await tx
        .update(clips)
        .set({ ...(moved ? { status: "pending" as const } : {}), ...economicsColumns(c, updated) })
        .where(and(eq(clips.id, c.id), eq(clips.campaignId, campaignId)));
    }
    return { alreadyOff: false as const, movedToPending, repriced: open.length };
  });
}

// ---------------------------------------------------------------------------------------------
// Campaign setting: the 7-day wait before analytics proof
// ---------------------------------------------------------------------------------------------

const analyticsWaitSchema = z.boolean();

/**
 * Pause (false) or restore (true) the 7-day wait before creators can submit analytics proof on ONE
 * campaign. Owner only (the platform Owner or this campaign's owner), like disableAnalyticsProof. Proof
 * is still required either way, and review and approval don't change.
 *
 * Pausing applies to posts already waiting as well as new ones: the gate is worked out live from the
 * campaign (analyticsGateState), so nothing has to be written per post, and a waiting post that already
 * has proof on file moves straight into review. Restoring it re-locks waiting posts that still have no
 * proof and are under 7 days old (or have no known post date); posts whose proof is already in stay in
 * review. Not audited in clip_review_events: it isn't a review decision.
 */
export async function setAnalyticsWait(actorId: string, campaignId: string, rawRequired: unknown) {
  const role = await requireRole(actorId, campaignId, "admin");
  if (role !== "owner") throw new Error("Access denied: only an Owner can change the wait before analytics proof.");
  const required = analyticsWaitSchema.parse(rawRequired);

  const campaign = await loadCampaign(campaignId);
  if (!campaign.requireAnalyticsProof) throw new Error(NO_ANALYTICS_MESSAGE);

  return db.transaction(async (tx) => {
    await tx.update(campaigns).set({ requireAnalyticsWait: required }).where(eq(campaigns.id, campaignId));
    if (required) return { movedToPending: 0 };
    const moved = await tx
      .update(clips)
      .set({ status: "pending" })
      .where(
        and(
          eq(clips.campaignId, campaignId),
          eq(clips.status, "awaiting_analytics"),
          isNull(clips.deletedAt),
          or(isNotNull(clips.videoProofUrl), isNotNull(clips.analyticsScreenshotPathname)),
        ),
      )
      .returning({ id: clips.id });
    return { movedToPending: moved.length };
  });
}

// ---------------------------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------------------------

export async function markPaid(actorId: string, campaignId: string, clipId: string) {
  // Owner/Admin only. A Mod/CPE can review but never marks paid, so the role check comes first.
  const role = await requireRole(actorId, campaignId, "admin");
  const clip = await loadClip(campaignId, clipId);
  if (clip.status !== "approved") throw new Error("Only approved posts can be marked paid.");
  if (clip.paidStatus === "paid") throw new Error("This post is already marked paid.");
  if (clip.payout === null || Number(clip.payout) <= 0) throw new Error("Nothing is owed on this post yet.");

  const campaign = await loadCampaign(campaignId);
  if (!roleCanMarkPaid(role)) throw new Error("Access denied: only an Admin or Owner can mark a post paid.");
  if (wouldExceedBudget(campaign.budgetSpent, clip.payout, campaign.totalBudget)) {
    throw new Error("Marking this paid would exceed the campaign's total budget.");
  }

  await db.transaction(async (tx) => {
    const paid = await tx
      .update(clips)
      .set({ paidStatus: "paid", paidBy: actorId, paidAt: new Date() })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId), eq(clips.paidStatus, "unpaid")))
      .returning({ id: clips.id });
    if (!paid.length) throw new Error("This post is already marked paid.");

    // Atomic cap check-and-increment: two concurrent payouts can't both slip under the cap.
    const bumped = await tx
      .update(campaigns)
      .set({ budgetSpent: sql`${campaigns.budgetSpent} + ${clip.payout}` })
      .where(and(eq(campaigns.id, campaignId), sql`${campaigns.budgetSpent} + ${clip.payout} <= ${campaigns.totalBudget}`))
      .returning({ id: campaigns.id });
    if (!bumped.length) throw new Error("Marking this paid would exceed the campaign's total budget.");

    await notify(tx, {
      userId: clip.creatorUserId,
      campaignId,
      clipId,
      type: "payout_paid",
      message: "Your post has been marked paid.",
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------------------------

/**
 * Soft delete — Owner/Admin only (platform-wide roles; "owner" here also covers a campaign's own
 * owner, and ROLE_RANK treats admin as rank-equal — mod and creator are refused). Works on ANY
 * status, including paid. Never a hard DELETE: sets deleted_at/deleted_by so the row drops out of
 * every list/query app-wide (loadClip and every read function above all exclude it), while its
 * payout math and clip_review_events audit trail stay intact for anything that was ever paid — same
 * treatment the rest of this app gives clip_review_events elsewhere. Frees the clip's URL up for
 * resubmission (the unique index is partial: WHERE deleted_at IS NULL).
 */
export async function deleteClip(actorId: string, campaignId: string, clipId: string) {
  await requireRole(actorId, campaignId, "owner");
  const clip = await loadClip(campaignId, clipId);

  await db.transaction(async (tx) => {
    await tx.insert(clipReviewEvents).values({
      clipId,
      actorUserId: actorId,
      action: "delete",
      reason: `Prior status: ${clip.status}${clip.paidStatus === "paid" ? " (paid)" : ""}.`,
    });
    await tx
      .update(clips)
      .set({ deletedAt: new Date(), deletedBy: actorId })
      .where(and(eq(clips.id, clipId), eq(clips.campaignId, campaignId)));
  });
}

// ---------------------------------------------------------------------------------------------
// Reads for the dashboard
// ---------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------
// Post numbers: "post #137" = the 137th post ever submitted to this campaign, so a reviewer looking
// at 282 posts can tell them apart and refer to one by number.
// ---------------------------------------------------------------------------------------------

type PostNumbers = Map<string, { campaign: number; creator: number }>;

/**
 * Ranks every post on THIS campaign by submission order -- overall, and within each creator's own
 * posts. Soft-deleted posts are deliberately included in the ranking, so deleting one leaves a gap
 * instead of renumbering every later post (a number someone already quoted keeps meaning the same
 * post). Computed over the whole campaign BEFORE any list filter is applied, so a post's number
 * never depends on which list or filter it happens to appear in.
 *
 * Call this AFTER fetching the rows you're numbering: posts are never hard-deleted, so every fetched
 * row is guaranteed to be in the map.
 */
async function loadPostNumbers(campaignId: string): Promise<PostNumbers> {
  const rows = await db
    .select({
      id: clips.id,
      campaign: sql<number>`(row_number() over (order by ${clips.submittedAt}, ${clips.id}))::int`,
      creator: sql<number>`(row_number() over (partition by ${clips.creatorUserId} order by ${clips.submittedAt}, ${clips.id}))::int`,
    })
    .from(clips)
    .where(eq(clips.campaignId, campaignId));
  return new Map(rows.map((r) => [r.id, { campaign: r.campaign, creator: r.creator }]));
}

/**
 * Reviewer view: the campaign-wide number, plus the creator's own count of their posts (so "my post
 * #5" from a creator can be matched to the row a reviewer is looking at).
 */
function withReviewerNumbers<T extends { clip: Clip }>(rows: T[], nums: PostNumbers) {
  return rows.map((r) => {
    const n = nums.get(r.clip.id);
    return { ...r, postNumber: n?.campaign ?? 0, creatorPostNumber: n?.creator ?? 0 };
  });
}

/**
 * A creator's own posts on one campaign -- never anyone else's -- each with its number in THEIR OWN
 * sequence. Creators are never given the campaign-wide number: its gaps would reveal how many posts
 * other creators have submitted.
 */
export async function getCreatorClips(actorId: string, campaignId: string) {
  // No role on this campaign (never joined, or it is archived, which hides it from creators) -> nothing, not an error.
  if (!(await getRoleForCampaign(actorId, campaignId))) return [];
  const mine = await db
    .select()
    .from(clips)
    .where(and(eq(clips.campaignId, campaignId), eq(clips.creatorUserId, actorId), isNull(clips.deletedAt)))
    .orderBy(desc(clips.submittedAt));
  const nums = await loadPostNumbers(campaignId);
  return mine.map((c) => ({ ...c, postNumber: nums.get(c.id)?.creator ?? 0 }));
}

/**
 * "Pending" here means "submitted, not yet Analytics Approved/Rejected" -- status `pending` OR
 * `awaiting_analytics`, regardless of whether proof has been submitted yet. Proof (or its absence)
 * is visible per-row; the queue itself is no longer split into two hidden buckets.
 */
export async function getReviewQueue(actorId: string, campaignId: string) {
  await requireRole(actorId, campaignId, "mod");
  const rows = (status: "pending" | "approved") =>
    db
      .select({ clip: clips, creatorUsername: users.username })
      .from(clips)
      .innerJoin(users, eq(users.id, clips.creatorUserId))
      .where(
        status === "pending"
          ? and(eq(clips.campaignId, campaignId), inArray(clips.status, ["pending", "awaiting_analytics"]), isNull(clips.deletedAt))
          : and(
              eq(clips.campaignId, campaignId),
              isNull(clips.deletedAt),
              or(
                and(eq(clips.status, "approved"), eq(clips.paidStatus, "unpaid")),
                and(eq(clips.basePayStatus, "approved"), eq(clips.basePayPaidStatus, "unpaid")),
              ),
            ),
      )
      .orderBy(asc(clips.submittedAt));
  const pending = await rows("pending");
  const awaitingPayment = await rows("approved");
  const nums = await loadPostNumbers(campaignId);
  return { pending: withReviewerNumbers(pending, nums), awaitingPayment: withReviewerNumbers(awaitingPayment, nums) };
}

const HISTORY_LIMIT = 50;

/**
 * Paid and Rejected history plus the money totals, for Mods/Admins/Owner of THIS campaign.
 * Totals are exact (summed in SQL over numeric columns): paid = payout of paid clips,
 * owed = payout of approved-but-unpaid clips. Lists are newest first, capped at 50 each.
 */
export async function getClipHistory(actorId: string, campaignId: string) {
  await requireRole(actorId, campaignId, "mod");

  const payer = alias(users, "payer");
  const paid = await db
    .select({ clip: clips, creatorUsername: users.username, paidByUsername: payer.username })
    .from(clips)
    .innerJoin(users, eq(users.id, clips.creatorUserId))
    .leftJoin(payer, eq(payer.id, clips.paidBy))
    .where(and(eq(clips.campaignId, campaignId), or(eq(clips.paidStatus, "paid"), eq(clips.basePayPaidStatus, "paid")), isNull(clips.deletedAt)))
    .orderBy(desc(sql`greatest(${clips.paidAt}, ${clips.basePayPaidAt})`))
    .limit(HISTORY_LIMIT);

  const rejectedRows = await db
    .select({ clip: clips, creatorUsername: users.username })
    .from(clips)
    .innerJoin(users, eq(users.id, clips.creatorUserId))
    .where(and(eq(clips.campaignId, campaignId), eq(clips.status, "rejected"), isNull(clips.deletedAt)))
    .orderBy(desc(clips.submittedAt))
    .limit(HISTORY_LIMIT);

  // Who made the latest reject call on each clip (from the audit log).
  const rejecters = new Map<string, string>();
  if (rejectedRows.length) {
    const events = await db
      .select({ clipId: clipReviewEvents.clipId, username: users.username })
      .from(clipReviewEvents)
      .innerJoin(users, eq(users.id, clipReviewEvents.actorUserId))
      .where(
        and(
          inArray(clipReviewEvents.clipId, rejectedRows.map((r) => r.clip.id)),
          eq(clipReviewEvents.action, "reject"),
        ),
      )
      .orderBy(desc(clipReviewEvents.createdAt));
    for (const e of events) if (!rejecters.has(e.clipId)) rejecters.set(e.clipId, e.username);
  }

  const totals = await campaignMoneyTotals(campaignId);
  const nums = await loadPostNumbers(campaignId);
  return {
    paid: withReviewerNumbers(paid, nums),
    rejected: withReviewerNumbers(
      rejectedRows.map((r) => ({ ...r, rejectedBy: rejecters.get(r.clip.id) ?? null })),
      nums,
    ),
    totals,
  };
}

/** One campaign's money and views, summed in SQL. Callers check the actor's role first. */
async function campaignMoneyTotals(campaignId: string) {
  const [totals] = await db
    .select({
      // Money that actually went out, so it matches campaigns.budget_spent: a paid post that was later
      // soft-deleted still counts (it was paid). Owed and views only cover posts that still exist.
      paid: sql<string>`coalesce(sum(${clips.payout}) filter (where ${clips.paidStatus} = 'paid'), 0)`,
      owed: sql<string>`coalesce(sum(${clips.payout}) filter (where ${clips.status} = 'approved' and ${clips.paidStatus} = 'unpaid' and ${clips.deletedAt} is null), 0)`,
      basePaid: BASE_PAID_SUM,
      baseOwed: BASE_OWED_SUM,
      // Every post on the campaign, any status; manual override wins (same as effectiveViews and the Dashboard's Total Views).
      views: sql<string>`coalesce(sum(coalesce(${clips.manualViews}, ${clips.views})) filter (where ${clips.deletedAt} is null), 0)`,
    })
    .from(clips)
    .where(eq(clips.campaignId, campaignId));

  // Paid/owed include base pay (both lines are real money); basePay* break it out for display.
  return {
    paid: (Number(totals.paid) + Number(totals.basePaid)).toFixed(2),
    owed: (Number(totals.owed) + Number(totals.baseOwed)).toFixed(2),
    basePaid: Number(totals.basePaid).toFixed(2),
    baseOwed: Number(totals.baseOwed).toFixed(2),
    views: Number(totals.views),
  };
}

/**
 * The Budget card's figures for anyone with a role on THIS campaign, creators and brand viewers
 * included: campaign-wide sums and a count only, never a post or a person. Views feed Effective CPM,
 * which creators are not shown, so they come back null for a creator.
 */
export async function getCampaignBudget(actorId: string, campaignId: string) {
  const role = await requireRole(actorId, campaignId, "creator");
  const totals = await campaignMoneyTotals(campaignId);
  const [waiting] = await db
    .select({ n: count() })
    .from(clips)
    .where(and(eq(clips.campaignId, campaignId), inArray(clips.status, ["pending", "awaiting_analytics"]), isNull(clips.deletedAt)));
  return {
    paid: totals.paid,
    owed: totals.owed,
    pendingCount: Number(waiting.n),
    views: role === "creator" ? null : totals.views,
  };
}

// ---------------------------------------------------------------------------------------------
// Filterable clip history (Mod/Admin/Owner and creator's own) — a broader, filtered view over the
// same clips rows getReviewQueue/getClipHistory already read, not a separate data model.
// ---------------------------------------------------------------------------------------------

// Workflow-stage filters, not raw statuses: each one answers "what is this clip waiting on next?"
export type ClipHistoryStatusFilter =
  | "all"
  | "waiting_post_approved"
  | "waiting_analytics_approved"
  | "waiting_audience_pct"
  | "waiting_payment"
  | "paid"
  | "rejected";
export interface ClipHistoryFilters {
  status?: ClipHistoryStatusFilter;
  from?: Date;
  to?: Date;
  // Narrows to one creator's clips. Always ANDed with the caller's campaign scope, so it can only
  // ever narrow within this campaign, never reach another one.
  creatorId?: string;
}
const CLIP_HISTORY_LIMIT = 500;

function clipHistoryStatusCondition(status: ClipHistoryStatusFilter | undefined, requireAnalyticsProof = true) {
  switch (status) {
    // Step 1 not done yet. A rejected clip is excluded: it's a dead end, not waiting on anything.
    case "waiting_post_approved":
      return and(eq(clips.clipApproved, false), ne(clips.status, "rejected"));
    // Step 1 done, step 2 (Analytics Approve/Reject) not. awaiting_analytics covers a clip whether
    // still gate-locked or unlocked-but-no-proof-yet; pending is proof-attached, awaiting review.
    // A no-analytics campaign has a single approval: this tab is simply "not yet approved/rejected".
    case "waiting_analytics_approved":
      return requireAnalyticsProof
        ? and(eq(clips.clipApproved, true), inArray(clips.status, ["awaiting_analytics", "pending"]))
        : inArray(clips.status, ["awaiting_analytics", "pending"]);
    // Steps 1 and 2 both done, but no Qualifying Audience % entered yet -- earnings can't be
    // calculated, so it can't be paid. Disjoint from waiting_payment below (which needs a %).
    // Never applies without analytics: no % is ever entered, the fixed rate is applied instead.
    case "waiting_audience_pct":
      return requireAnalyticsProof
        ? and(eq(clips.clipApproved, true), eq(clips.status, "approved"), isNull(clips.qualifyingAudiencePct))
        : sql`false`;
    // Analytics Approved with a % entered, not yet marked paid. Requiring the % keeps it from
    // overlapping waiting_audience_pct. (getReviewQueue's awaitingPayment list is looser: it has no % condition.)
    case "waiting_payment":
      return requireAnalyticsProof
        ? and(eq(clips.status, "approved"), ne(clips.paidStatus, "paid"), isNotNull(clips.qualifyingAudiencePct))
        : and(eq(clips.status, "approved"), ne(clips.paidStatus, "paid"));
    case "paid":
      return or(eq(clips.paidStatus, "paid"), eq(clips.basePayPaidStatus, "paid"));
    case "rejected":
      return eq(clips.status, "rejected");
    default:
      return undefined;
  }
}

/**
 * Shared core: `scope` is the caller's already-checked tenant/creator condition. The summary counts
 * are for the DATE RANGE alone (every status at once), so switching the status tab narrows the list
 * below without the summary bar itself jumping around; the list applies both the range and the tab.
 */
async function filteredClipHistory(scope: SQL, filters: ClipHistoryFilters, campaignId: string, view: "reviewer" | "creator") {
  const rangeParts = [scope];
  if (filters.from) rangeParts.push(gte(clips.submittedAt, filters.from));
  if (filters.to) rangeParts.push(lte(clips.submittedAt, filters.to));
  // In rangeParts (not just the row query) so the summary tiles narrow together with the list.
  if (filters.creatorId) rangeParts.push(eq(clips.creatorUserId, filters.creatorId));
  const dateScope = rangeParts.length > 1 ? and(...rangeParts) : scope;

  const [summaryRow] = await db
    .select({
      total: count(),
      awaitingAnalytics: sql<number>`count(*) filter (where ${clips.status} = 'awaiting_analytics')`,
      // Every submitted, not-yet-Analytics-Approved/Rejected clip -- includes awaiting_analytics
      // (the "Waiting" tile above is the narrower still-missing-proof sub-count, shown alongside it).
      pending: sql<number>`count(*) filter (where ${clips.status} in ('pending', 'awaiting_analytics'))`,
      approved: sql<number>`count(*) filter (where ${clips.status} = 'approved')`,
      rejected: sql<number>`count(*) filter (where ${clips.status} = 'rejected')`,
      paid: sql<number>`count(*) filter (where ${clips.paidStatus} = 'paid')`,
      // Effective views (manual override wins, same as effectiveViews()) summed in SQL rather than
      // over `rows`, which is capped at CLIP_HISTORY_LIMIT — this must total every matching clip.
      totalViews: sql<string>`coalesce(sum(coalesce(${clips.manualViews}, ${clips.views})), 0)`,
      approvedViews: sql<string>`coalesce(sum(coalesce(${clips.manualViews}, ${clips.views})) filter (where ${clips.status} = 'approved'), 0)`,
      // Same definitions as getClipHistory's campaign-wide totals, but over this scope (date range
      // and, when set, one creator): paid = payouts marked paid; owed = Analytics Approved, unpaid.
      paidAmount: sql<string>`coalesce(sum(${clips.payout}) filter (where ${clips.paidStatus} = 'paid'), 0) + ${BASE_PAID_SUM}`,
      owedAmount: sql<string>`coalesce(sum(${clips.payout}) filter (where ${clips.status} = 'approved' and ${clips.paidStatus} = 'unpaid'), 0) + ${BASE_OWED_SUM}`,
    })
    .from(clips)
    .where(dateScope);

  const { requireAnalyticsProof } = await loadCampaign(campaignId);
  const statusCondition = clipHistoryStatusCondition(filters.status, requireAnalyticsProof);
  const rows = await db
    .select({ clip: clips, creatorUsername: users.username })
    .from(clips)
    .innerJoin(users, eq(users.id, clips.creatorUserId))
    .where(statusCondition ? and(dateScope, statusCondition) : dateScope)
    .orderBy(desc(clips.submittedAt))
    .limit(CLIP_HISTORY_LIMIT);
  const nums = await loadPostNumbers(campaignId); // after the rows, see loadPostNumbers

  return {
    summary: {
      total: Number(summaryRow.total),
      awaitingAnalytics: Number(summaryRow.awaitingAnalytics),
      pending: Number(summaryRow.pending),
      approved: Number(summaryRow.approved),
      rejected: Number(summaryRow.rejected),
      paid: Number(summaryRow.paid),
      totalViews: Number(summaryRow.totalViews),
      approvedViews: Number(summaryRow.approvedViews),
      paidAmount: Number(summaryRow.paidAmount).toFixed(2),
      owedAmount: Number(summaryRow.owedAmount).toFixed(2),
    },
    // A creator only ever gets the number within their OWN posts; the campaign-wide number (whose
    // gaps would leak other creators' activity) is reviewer-only. See loadPostNumbers.
    rows:
      view === "reviewer"
        ? withReviewerNumbers(rows, nums)
        : rows.map((r) => ({ ...r, postNumber: nums.get(r.clip.id)?.creator ?? 0, creatorPostNumber: null as number | null })),
  };
}

/** Every clip ever submitted to THIS campaign, filtered — Mod/Admin/Owner only. */
export async function getReviewerClipHistory(actorId: string, campaignId: string, filters: ClipHistoryFilters = {}) {
  await requireRole(actorId, campaignId, "mod");
  return filteredClipHistory(and(eq(clips.campaignId, campaignId), isNull(clips.deletedAt))!, filters, campaignId, "reviewer");
}

/** A creator's own submissions to THIS campaign, filtered — never anyone else's (same scoping as getCreatorClips). */
export async function getMyClipHistory(actorId: string, campaignId: string, filters: ClipHistoryFilters = {}) {
  return filteredClipHistory(and(eq(clips.campaignId, campaignId), eq(clips.creatorUserId, actorId), isNull(clips.deletedAt))!, filters, campaignId, "creator");
}

/**
 * Read-only feed for the Brand role: every submitted clip on THIS campaign, any status, but never
 * joined against `users` — creator identity (username, roster) must never reach a Brand actor, so
 * it's excluded at the query level rather than merely hidden in the UI. `requireRole(..., "brand")`
 * also passes for Mod/Admin/Owner (they outrank brand), which is harmless: they have their own
 * richer, identity-including views elsewhere and have no reason to use this one.
 */
export async function getBrandClipFeed(actorId: string, campaignId: string) {
  await requireRole(actorId, campaignId, "brand");
  const rows = await db
    .select({ clip: clips })
    .from(clips)
    .where(and(eq(clips.campaignId, campaignId), isNull(clips.deletedAt)))
    .orderBy(desc(clips.submittedAt))
    .limit(CLIP_HISTORY_LIMIT);

  const [agg] = await db
    .select({
      totalClips: count(),
      totalViews: sql<string>`coalesce(sum(coalesce(${clips.manualViews}, ${clips.views})), 0)`,
      approvedViews: sql<string>`coalesce(sum(coalesce(${clips.manualViews}, ${clips.views})) filter (where ${clips.status} = 'approved'), 0)`,
      paidSoFar: sql<string>`coalesce(sum(${clips.payout}) filter (where ${clips.paidStatus} = 'paid'), 0) + ${BASE_PAID_SUM}`,
    })
    .from(clips)
    .where(and(eq(clips.campaignId, campaignId), isNull(clips.deletedAt)));

  return {
    rows: rows.map((r) => r.clip),
    stats: {
      totalClips: Number(agg.totalClips),
      totalViews: Number(agg.totalViews),
      approvedViews: Number(agg.approvedViews),
      paidSoFar: Number(agg.paidSoFar).toFixed(2),
    },
  };
}

const ROSTER_LIMIT = 500;

/**
 * Creators on THIS campaign with per-creator clip aggregates, for Mods/Admins/Owner.
 *   clips  = every clip they submitted (any status)      views = total views across those clips
 *   earned = payout on APPROVED clips (paid + unpaid)     owed  = approved-but-unpaid payout
 * Creators who have joined but not submitted anything still appear (zeros). The clips join carries
 * the campaign_id, so nothing from another campaign can leak into a row. Sorted by earned, then name.
 */
export async function getCreatorRoster(actorId: string, campaignId: string) {
  await requireRole(actorId, campaignId, "mod");

  const rows = await db
    .select({
      userId: campaignCreators.userId,
      username: users.username,
      suspended: campaignCreators.suspended,
      joinedAt: campaignCreators.joinedAt,
      clips: sql<number>`count(${clips.id})::int`,
      views: sql<string>`coalesce(sum(coalesce(${clips.manualViews}, ${clips.views})), 0)`,
      earned: sql<string>`coalesce(sum(${clips.payout}) filter (where ${clips.status} = 'approved'), 0) + coalesce(sum(${clips.basePayAmount}) filter (where ${clips.basePayStatus} = 'approved'), 0)`,
      owed: sql<string>`coalesce(sum(${clips.payout}) filter (where ${clips.status} = 'approved' and ${clips.paidStatus} = 'unpaid'), 0) + ${BASE_OWED_SUM}`,
    })
    .from(campaignCreators)
    .innerJoin(users, eq(users.id, campaignCreators.userId))
    .leftJoin(
      clips,
      and(eq(clips.campaignId, campaignCreators.campaignId), eq(clips.creatorUserId, campaignCreators.userId), isNull(clips.deletedAt)),
    )
    .where(eq(campaignCreators.campaignId, campaignId))
    .groupBy(campaignCreators.id, users.username)
    .orderBy(
      sql`coalesce(sum(${clips.payout}) filter (where ${clips.status} = 'approved'), 0) + coalesce(sum(${clips.basePayAmount}) filter (where ${clips.basePayStatus} = 'approved'), 0) desc`,
      asc(users.username),
    )
    .limit(ROSTER_LIMIT);

  return rows.map((r) => ({
    userId: r.userId,
    username: r.username,
    suspended: r.suspended,
    joinedAt: r.joinedAt,
    clips: r.clips,
    views: Number(r.views),
    earned: Number(r.earned).toFixed(2),
    owed: Number(r.owed).toFixed(2),
  }));
}

export const CREATOR_ROSTER_LIMIT = ROSTER_LIMIT;

/**
 * Resolves a creator id (e.g. from a URL) to a verified member of THIS campaign, with the username
 * looked up here rather than trusted from the caller. Null if they aren't a creator on this
 * campaign. Mod/Admin/Owner only.
 */
export async function getCampaignCreator(actorId: string, campaignId: string, creatorId: string) {
  await requireRole(actorId, campaignId, "mod");
  const [row] = await db
    .select({ userId: campaignCreators.userId, username: users.username })
    .from(campaignCreators)
    .innerJoin(users, eq(users.id, campaignCreators.userId))
    .where(and(eq(campaignCreators.campaignId, campaignId), eq(campaignCreators.userId, creatorId)))
    .limit(1);
  return row ?? null;
}

/**
 * Cross-campaign payouts overview for the /payouts page.
 *
 * Multi-tenant safety: this never selects clips unscoped. It first resolves the campaigns the actor
 * holds owner/admin authority on (getCampaignsForUser already encodes platform Owner/Admin reach),
 * then every clip query filters by `inArray(campaignId, allowed)`. An actor with no such campaign
 * gets an empty overview rather than a broad read.
 *
 * Only Owner/Admin can mark paid (roleCanMarkPaid), so Mod-only campaigns are excluded: showing a
 * reviewer money they cannot action would be noise.
 */
export async function getPayoutsOverview(actorId: string) {
  const campaignsForUser = await getCampaignsForUser(actorId);
  const allowed = campaignsForUser.filter((c) => roleCanMarkPaid(c.role as "owner" | "admin"));
  const ids = allowed.map((c) => c.id);
  const empty = { campaigns: [], owed: 0, paidAllTime: 0, creatorsOwed: 0, rows: [] as PayoutRow[] };
  if (ids.length === 0) return empty;

  const nameById = new Map(allowed.map((c) => [c.id, { name: c.name, brandName: c.brandName }]));

  // Approved, unpaid, not deleted — the money actually owed right now.
  const owedRows = await db
    .select({ clip: clips, creatorUsername: users.username })
    .from(clips)
    .innerJoin(users, eq(users.id, clips.creatorUserId))
    .where(
      and(
        inArray(clips.campaignId, ids),
        isNull(clips.deletedAt),
        or(
          and(eq(clips.status, "approved"), eq(clips.paidStatus, "unpaid")),
          and(eq(clips.basePayStatus, "approved"), eq(clips.basePayPaidStatus, "unpaid")),
        ),
      ),
    )
    .orderBy(asc(clips.submittedAt));

  // Paid total, summed in SQL so it stays exact over numeric columns. Includes paid posts that were
  // later soft-deleted: that money went out (it's in budget_spent), so "Paid all time" must show it.
  const [paidAgg] = await db
    .select({ total: sql<string>`coalesce(sum(${clips.payout}) filter (where ${clips.paidStatus} = 'paid'), 0) + ${BASE_PAID_SUM}` })
    .from(clips)
    .where(and(inArray(clips.campaignId, ids), or(eq(clips.paidStatus, "paid"), eq(clips.basePayPaidStatus, "paid"))));

  const rows: PayoutRow[] = owedRows.map(({ clip, creatorUsername }) => ({
    clip,
    creatorUsername,
    // What's owed on this post right now, per line (a line already paid or not approved counts 0).
    cpmOwed: clip.status === "approved" && clip.paidStatus === "unpaid" ? Number(clip.payout ?? 0) : 0,
    basePayOwed: clip.basePayStatus === "approved" && clip.basePayPaidStatus === "unpaid" ? Number(clip.basePayAmount ?? 0) : 0,
    campaignId: clip.campaignId,
    campaignName: nameById.get(clip.campaignId)?.name ?? "",
    brandName: nameById.get(clip.campaignId)?.brandName ?? "",
  }));

  const owed = rows.reduce((n, r) => n + r.cpmOwed + r.basePayOwed, 0);

  return {
    campaigns: allowed,
    owed,
    paidAllTime: Number(paidAgg?.total ?? 0),
    creatorsOwed: new Set(rows.map((r) => r.creatorUsername)).size,
    rows,
  };
}

export type PayoutRow = {
  clip: typeof clips.$inferSelect;
  creatorUsername: string;
  cpmOwed: number;
  basePayOwed: number;
  campaignId: string;
  campaignName: string;
  brandName: string;
};
