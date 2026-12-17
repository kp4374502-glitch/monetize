import { CheckCircle2, TriangleAlert } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Callout, Card, SectionHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { attachProofAction, refreshViewsAction, submitClipAction } from "@/app/campaigns/clip-actions";
import { analyticsGateState, hasAnalyticsProof, hasCpm, usesSingleProof, postEarnings, type PayoutType } from "@/lib/clips/rules";
import { BasePayCreatorLine, type BasePayTerms } from "./base-pay-line";
import { ClipApprovedBadge, PostNumber, StatusBadge, Stats, money, type ClipRow } from "./clip-parts";
import { ClipThumbLink } from "./clip-preview";

const onDate = (d: Date) => d.toISOString().slice(0, 10);

/** Creator view: add a clip, and see ONLY their own clips. No payout formula or budget shown. */
export function CreatorClips({
  campaignId,
  clips,
  viewMinimum,
  campaignStatus,
  requireAnalyticsProof = true,
  requireAnalyticsWait = true,
  payoutType = "cpm",
  basePay = null,
}: {
  campaignId: string;
  /** How the campaign pays; "base_pay" has no CPM line at all. */
  payoutType?: PayoutType;
  /** The campaign's base pay terms (null on a CPM-only campaign). */
  basePay?: BasePayTerms | null;
  clips: (ClipRow & { postNumber: number })[];
  viewMinimum: number;
  campaignStatus: string;
  /** false = this campaign pays on views alone: no proof to submit, no 7-day wait, nothing to attach. */
  requireAnalyticsProof?: boolean;
  /** false = the 7-day wait is paused here: proof can be submitted as soon as the post is. */
  requireAnalyticsWait?: boolean;
}) {
  const paused = campaignStatus === "paused";
  // The 7-day proof steps exist only on a campaign that pays CPM; a base-pay-only post has its own proof box.
  const cpmProof = requireAnalyticsProof && hasCpm(payoutType);
  const singleProof = usesSingleProof({ payoutType, requireAnalyticsProof });
  // Until an Admin/Owner sets the amount, creators see a neutral phrase rather than "$0".
  const basePayPhrase = basePay && basePay.amount !== null ? `${money(basePay.amount)} base pay` : "a base pay amount your team sets";
  const addHint = !basePay
    ? requireAnalyticsProof
      ? `Posts earn once they pass ${viewMinimum.toLocaleString()} views and are approved with analytics proof.`
      : `Posts earn once they pass ${viewMinimum.toLocaleString()} views and are approved. No analytics proof needed.`
    : payoutType === "base_pay"
      ? `Each approved post earns ${basePayPhrase} when at least ${basePay.minTier1Pct}% of its audience is US, UK, Canada or Australia.`
      : `${requireAnalyticsWait ? "Submit one analytics proof 7 days after your post goes live." : "Submit one analytics proof for each post, as soon as you've added it."} It covers ${basePayPhrase} (${basePay.minTier1Pct}%+ tier-1 audience) and CPM on your views.`;
  return (
    <>
      <Card>
        <SectionHeader
          title="Add a post"
          description={addHint}
        />
        <ActionForm action={submitClipAction.bind(null, campaignId)} className="flex flex-wrap items-start gap-2">
          {/* Full row and shrinkable on phones (a fixed 288px minimum overflowed a 360px screen); from sm as before. */}
          <Input name="url" placeholder="Paste a TikTok, Instagram, YouTube or X link" required className="min-w-0 flex-1 basis-full sm:min-w-72 sm:basis-0" />
          <Button type="submit">Submit</Button>
        </ActionForm>
      </Card>

      <section>
        <SectionHeader title="Your posts" count={clips.length} />
        {clips.length === 0 && (
          <Card innerClassName="py-10 text-center text-sm text-text-secondary">
            No posts yet — paste a link above to submit your first one.
          </Card>
        )}
        {/* grid-cols-1 = minmax(0,1fr): without it a long unbreakable URL widens the whole column on phones */}
        <ul className="grid grid-cols-1 gap-3">
          {clips.map((c) => {
            const gate = analyticsGateState(c, { requireAnalyticsWait });
            return (
            <li key={c.id} data-testid="my-clip">
              <Card innerClassName="p-4">
                <div className="flex gap-4">
                  <ClipThumbLink clip={c} size="sm" />
                  <div className="min-w-0 flex-1 space-y-2">
                    {/* Post Approved is purely informational -- shown above the real status, which still
                        reads "Awaiting analytics" through the whole pre-proof period unchanged. */}
                    {c.clipApproved && (
                      <div className="flex flex-wrap items-center gap-2">
                        <ClipApprovedBadge clip={c} />
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <PostNumber n={c.postNumber} />
                      <StatusBadge clip={c} analytics={requireAnalyticsProof} />
                      <a href={c.url} target="_blank" rel="noreferrer" className="truncate text-sm text-text-secondary underline-offset-2 hover:text-gold-light hover:underline">
                        {c.url}
                      </a>
                    </div>
                    <Stats clip={c} />
                    <p className="text-sm text-text-secondary">
                      Earnings:{" "}
                      <span className="font-bold text-gold-light" data-testid="my-earnings">
                        {basePay
                          ? postEarnings(c).total > 0
                            ? money(postEarnings(c).total)
                            : "—"
                          : c.status === "approved"
                            ? money(c.payout)
                            : "—"}
                      </span>
                    </p>

                    {c.status === "rejected" && c.rejectionReason && (
                      <Callout tone="danger" data-testid="rejection-reason">
                        <span>
                          <span className="font-semibold">Rejected:</span> {c.rejectionReason}
                        </span>
                      </Callout>
                    )}

                    {basePay && <BasePayCreatorLine campaignId={campaignId} clip={c} terms={basePay} singleProof={singleProof} />}
                    {singleProof && <p className="pt-1 text-sm font-semibold">Analytics proof</p>}

                    {!cpmProof ? null : hasAnalyticsProof(c) ? (
                      <div className="space-y-1.5">
                        <p className="flex items-center gap-1.5 text-xs text-green-400">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Proof submitted{c.analyticsScreenshotPathname && " (screenshot)"}
                        </p>
                        {c.analyticsScreenshotPathname && (
                          <a href={`/api/proof/${campaignId}/${c.id}`} target="_blank" rel="noreferrer" className="inline-block">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/proof/${campaignId}/${c.id}`}
                              alt="Your analytics screenshot"
                              loading="lazy"
                              className="h-24 w-auto rounded-lg border border-subtle bg-black object-contain"
                            />
                          </a>
                        )}
                      </div>
                    ) : gate.locked ? (
                      <Callout tone="info" data-testid="analytics-gate-locked">
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                        <div className="min-w-0 space-y-1">
                          {gate.reason === "unknown_posted_at" ? (
                            <p>
                              We don't have a confirmed post date for this post yet, so the 7-day analytics window hasn't started. A
                              reviewer needs to confirm it before you can submit proof — check back soon.
                            </p>
                          ) : (
                            <p>
                              Analytics proof unlocks 7 days after this post went live — on <strong>{onDate(gate.unlocksAt)}</strong>.
                              Check back then.
                            </p>
                          )}
                        </div>
                      </Callout>
                    ) : (
                      c.status !== "rejected" && (
                        <Callout tone="warning">
                          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                          <div className="min-w-0 space-y-2">
                            <p>Analytics proof needed — this post earns $0 until you attach it.</p>
                            <div data-testid="proof-instructions" className="space-y-1.5 text-sm text-amber-100/90">
                              <p className="font-semibold">To fix this:</p>
                              <ol className="list-decimal space-y-1 pl-5">
                                <li>Start recording your screen from the home screen of your phone or computer.</li>
                                <li>Play this post for 2–3 seconds, then open its analytics.</li>
                                <li>Show your full audience breakdown before you stop recording.</li>
                                {basePay && (
                                  <li>
                                    Include the audience by country: base pay needs at least {basePay.minTier1Pct}% from the US, UK, Canada or
                                    Australia.
                                  </li>
                                )}
                                <li>Upload the video to YouTube (unlisted) or Google Drive, then paste the link below.</li>
                              </ol>
                              <p className="break-all pt-1 text-xs text-text-secondary">
                                Example of a valid proof link:{" "}
                                {/* Clickable but deliberately low-key: inherits the muted colour, underlines only on hover. */}
                                <a
                                  href="https://youtube.com/shorts/jxGG6URvhZQ?si=KbmrzYhnU9LV-Nh8"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="underline-offset-2 hover:underline"
                                >
                                  https://youtube.com/shorts/jxGG6URvhZQ?si=KbmrzYhnU9LV-Nh8
                                </a>
                              </p>
                            </div>
                          </div>
                        </Callout>
                      )
                    )}

                    <div className="flex flex-wrap items-start gap-2 pt-1">
                      {cpmProof && c.paidStatus === "unpaid" && !gate.locked && (
                        <ActionForm
                          action={attachProofAction.bind(null, campaignId, c.id)}
                          className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-2 sm:min-w-64 sm:basis-0"
                        >
                          <Input
                            name="proofUrl"
                            placeholder={hasAnalyticsProof(c) ? "Replace analytics proof link" : "Analytics proof link (YouTube unlisted / Drive)"}
                            required
                            className="min-w-0 flex-1 basis-full sm:min-w-56 sm:basis-0"
                          />
                          <Button type="submit" variant="outline" size="sm">{hasAnalyticsProof(c) ? "Replace proof" : "Submit proof"}</Button>
                        </ActionForm>
                      )}
                      <div className="flex flex-col items-start gap-1">
                        <ActionForm action={refreshViewsAction.bind(null, campaignId, c.id)}>
                          <Button
                            type="submit"
                            variant="ghost"
                            size="sm"
                            disabled={paused}
                            title={paused ? "Views don't update while this campaign is paused." : undefined}
                          >
                            Refresh views now
                          </Button>
                        </ActionForm>
                        {paused && (
                          <p className="text-xs text-text-secondary" data-testid="refresh-paused-note">
                            Views don't update while this campaign is paused.
                          </p>
                        )}
                      </div>
                    </div>
                    {/* Task 5 Part 2: screenshot upload removed — a video link is the only new-proof method now.
                       An existing screenshot (rendered above via hasAnalyticsProof) still counts and stays valid. */}
                  </div>
                </div>
              </Card>
            </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
