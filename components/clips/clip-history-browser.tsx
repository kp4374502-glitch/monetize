import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Callout, Card, SectionHeader, StatCard } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { clipApproveAction, markPaidAction, reviewAction, setPostedAtAction } from "@/app/campaigns/clip-actions";
import { analyticsGateState, canEnterPctInline, canEnterPctToReverse, hasAnalyticsProof, canRejectInline, canSetManualViews, SUBMISSION_WINDOW_LABEL } from "@/lib/clips/rules";
import type { ClipHistoryStatusFilter } from "@/lib/clips/service";
import { AutoSubmitSelect } from "./auto-submit-select";
import { DeleteClipButton } from "./delete-clip-button";
import { AnalyticsProof, ClipApprovedBadge, CreatorPostNumber, EditReasonForm, InlineRejectForm, ManualViewsForm, PctForm, PostNumber, Stats, StatusBadge, money, type ClipRow } from "./clip-parts";
import { ClipLinkLine, ClipThumbLink } from "./clip-preview";

type Row = { clip: ClipRow; creatorUsername: string; postNumber: number; creatorPostNumber: number | null };

const STATUS_OPTIONS: { value: ClipHistoryStatusFilter; label: string }[] = [
  { value: "all", label: "All Submissions" },
  { value: "waiting_post_approved", label: "Waiting for Post Approved" },
  { value: "waiting_analytics_approved", label: "Waiting for Analytics Approved" },
  { value: "waiting_audience_pct", label: "Waiting for Audience %" },
  { value: "waiting_payment", label: "Waiting for Payment" },
  { value: "paid", label: "Paid" },
  { value: "rejected", label: "Rejected" },
];

/**
 * A campaign without analytics has one approval and never collects a Qualifying Audience %, so the
 * "waiting for audience %" stage doesn't exist and "waiting for analytics approved" is just "waiting
 * for approval".
 */
function statusOptions(requireAnalyticsProof: boolean) {
  if (requireAnalyticsProof) return STATUS_OPTIONS;
  // No Post Approve step either, so "Waiting for Post Approved" would just list everything not yet rejected.
  return STATUS_OPTIONS.filter((o) => o.value !== "waiting_audience_pct" && o.value !== "waiting_post_approved").map((o) =>
    o.value === "waiting_analytics_approved" ? { ...o, label: "Waiting for Approval" } : o,
  );
}

const onDate = (d: Date) => d.toISOString().slice(0, 10);
const submittedOn = onDate;

/**
 * Mod/Admin/Owner only, and only for a clip whose post date was never captured — the sole way out
 * of an otherwise indefinitely-locked "awaiting_analytics" clip (analyticsGateState never guesses).
 */
function SetPostedAtForm({ campaignId, clipId }: { campaignId: string; clipId: string }) {
  return (
    <div className="mt-1.5 space-y-1" data-testid="set-posted-at">
      <p className="text-xs text-text-secondary">
        ScrapeCreators never returned a post date for this post, so the 7-day window hasn't started. Confirm the real
        publish date to unlock it.
      </p>
      <ActionForm action={setPostedAtAction.bind(null, campaignId, clipId)} className="flex flex-wrap items-center gap-2">
        <Input type="date" name="postedAt" max={onDate(new Date())} required className="w-40" />
        <Button type="submit" variant="outline" size="sm">
          Confirm post date
        </Button>
      </ActionForm>
    </div>
  );
}

/**
 * A filterable view over the SAME clips already used elsewhere (getReviewQueue, getClipHistory) —
 * every clip ever submitted, or (on the creator's page) just their own. GET-based filter form so the
 * whole page stays server-rendered and shareable/bookmarkable as a URL, no client state needed.
 */
export function ClipHistoryBrowser({
  campaignId,
  basePath,
  status,
  from,
  to,
  summary,
  rows,
  showCreator,
  creator,
  canDelete = false,
  canReview = false,
  canClipApprove = false,
  canReverseRejection = false,
  canMarkPaid = false,
  requireAnalyticsProof = true,
  requireAnalyticsWait = true,
  singleProof = false,
}: {
  /** false = this campaign pays on views alone (see campaigns.require_analytics_proof). */
  requireAnalyticsProof?: boolean;
  /** false = the 7-day wait before analytics proof is paused: nothing is locked or needs a post date. */
  requireAnalyticsWait?: boolean;
  /** Base pay + CPM campaign: one analytics proof, so Pending rows need the % box next to Analytics Approve. */
  singleProof?: boolean;
  campaignId: string;
  basePath: string;
  status: ClipHistoryStatusFilter;
  from: string;
  to: string;
  summary: {
    total: number;
    awaitingAnalytics: number;
    pending: number;
    approved: number;
    rejected: number;
    paid: number;
    totalViews: number;
    approvedViews: number;
    paidAmount: string;
    owedAmount: string;
  };
  rows: Row[];
  showCreator: boolean;
  /** Set only when the page already verified this is a real creator on this campaign (never straight from the URL). */
  creator?: { id: string; username: string };
  /** Owner/Admin only — the server re-checks this regardless of what's rendered. */
  canDelete?: boolean;
  /** Mod/Admin/Owner — gates the manual post-date form and inline review actions. Server re-checks regardless. */
  canReview?: boolean;
  /** Admin/Owner only — gates the Post Approve button. Server re-checks regardless. */
  canClipApprove?: boolean;
  /** Admin/Owner only — gates reversing a Rejected clip back to Approved. Server re-checks regardless. */
  canReverseRejection?: boolean;
  /** Owner/Admin only — gates the Mark paid button. Server re-checks regardless (role, budget cap). */
  canMarkPaid?: boolean;
}) {
  const filtered = status !== "all" || !!from || !!to;
  return (
    <section className="space-y-4">
      <SectionHeader
        title="Dashboard"
        description={showCreator ? "Every post ever submitted to this campaign." : "Your submissions to this campaign."}
      />

      {creator && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="creator-scope">
          <span>
            Viewing: <span className="font-bold text-gold-light">{creator.username}</span>
          </span>
          <a href={basePath} className="text-text-secondary underline-offset-2 hover:text-gold-light hover:underline" data-testid="view-all-creators">
            View all creators
          </a>
        </p>
      )}

      <Card innerClassName="p-4">
        <form method="get" action={basePath} className="flex flex-wrap items-end gap-3">
          {creator && <input type="hidden" name="creator" value={creator.id} />}
          <Field label="Status" className="w-full sm:w-56">
            <AutoSubmitSelect name="status" defaultValue={status}>
              {statusOptions(requireAnalyticsProof).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </AutoSubmitSelect>
          </Field>
          <Field label="From">
            <Input type="date" name="from" defaultValue={from} className="w-40" />
          </Field>
          <Field label="To">
            <Input type="date" name="to" defaultValue={to} className="w-40" />
          </Field>
          <Button type="submit" size="sm">
            Filter
          </Button>
          {filtered && (
            <a
              href={creator ? `${basePath}?creator=${encodeURIComponent(creator.id)}` : basePath}
              className="text-sm text-text-secondary underline-offset-2 hover:text-gold-light hover:underline"
            >
              Clear filters
            </a>
          )}
        </form>
      </Card>

      {/* The date range narrows this too, but the status tab never does — so it stays a stable overview while the list below is filtered by both. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="history-summary">
        <StatCard label="Submitted" value={summary.total.toLocaleString()} valueTestId="history-total" emphasis />
        {requireAnalyticsProof && <StatCard label="Waiting" value={summary.awaitingAnalytics.toLocaleString()} hint="for analytics" />}
        <StatCard label="Pending" value={summary.pending.toLocaleString()} />
        <StatCard label={requireAnalyticsProof ? "Analytics Approved" : "Approved"} value={summary.approved.toLocaleString()} />
        <StatCard label="Rejected" value={summary.rejected.toLocaleString()} />
        <StatCard label="Paid" value={summary.paid.toLocaleString()} hint="posts" />
        <StatCard label="Total Views" value={summary.totalViews.toLocaleString()} valueTestId="history-total-views" hint="Every submitted post, any status" />
        <StatCard
          label="Approved Views"
          value={summary.approvedViews.toLocaleString()}
          valueTestId="history-approved-views"
          hint="Posts that passed review (approved or paid)"
        />
      </div>

      <div className="grid grid-cols-2 gap-3" data-testid="history-money">
        <StatCard
          label="Paid out"
          value={money(summary.paidAmount)}
          valueTestId="history-paid-amount"
          emphasis
          hint="Payouts marked paid"
        />
        <StatCard
          label="Owed"
          value={money(summary.owedAmount)}
          valueTestId="history-owed-amount"
          hint={requireAnalyticsProof ? "Analytics Approved, not yet paid" : "Approved, not yet paid"}
        />
      </div>

      {rows.length === 0 ? (
        <Card innerClassName="py-10 text-center text-sm text-text-secondary">No posts match this filter.</Card>
      ) : (
        <ul className="grid grid-cols-1 gap-2.5" data-testid="history-list">
          {rows.map(({ clip: c, creatorUsername, postNumber, creatorPostNumber }) => {
            const gate = analyticsGateState(c, { requireAnalyticsWait });
            return (
            <li key={c.id} data-testid="history-row">
              <Card innerClassName="flex flex-wrap items-center gap-4 p-4">
                <ClipThumbLink clip={c} size="md" />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <PostNumber n={postNumber} />
                    <StatusBadge clip={c} analytics={requireAnalyticsProof} />
                    <ClipApprovedBadge clip={c} />
                    {showCreator && <span className="font-bold" data-testid="history-creator">{creatorUsername}</span>}
                    {showCreator && <CreatorPostNumber n={creatorPostNumber} />}
                  </div>
                  <div className="mt-1">
                    <ClipLinkLine clip={c} />
                  </div>
                  <div className="mt-1">
                    <Stats clip={c} />
                  </div>
                  {requireAnalyticsProof && (
                    <div className="mt-1">
                      <AnalyticsProof clip={c} campaignId={campaignId} />
                    </div>
                  )}
                  <p className="mt-1 text-xs text-text-secondary">Submitted {submittedOn(c.submittedAt)}</p>
                  {/* Submission window: an unknown post time was let through, so a reviewer checks it by hand.
                      (Proof-gated clips already say "Post date unknown" below; don't say it twice.) */}
                  {c.postedAt === null && !(gate.locked && gate.reason === "unknown_posted_at") && (
                    <p className="mt-1 text-xs text-amber-300" data-testid="posted-at-unknown">
                      Post time unknown — couldn&apos;t check the {SUBMISSION_WINDOW_LABEL} submission window. Check it by hand.
                    </p>
                  )}
                  {/* Instagram photo/carousel only (ScrapeCreators has no views for it). Hidden once paid
                      or rejected, same as the server, which refuses a paid post. */}
                  {canReview && canSetManualViews(c) && c.paidStatus !== "paid" && c.status !== "rejected" && (
                    <div className="mt-2">
                      <ManualViewsForm campaignId={campaignId} clip={c} />
                    </div>
                  )}
                  {c.status === "rejected" && c.rejectionReason && (
                    <p className="mt-1 text-xs text-red-300">Rejected: {c.rejectionReason}</p>
                  )}
                  {c.status === "rejected" && canReview && (
                    <EditReasonForm campaignId={campaignId} clipId={c.id} reason={c.rejectionReason} />
                  )}
                  {gate.locked && (
                    <p className="mt-1 text-xs text-sky-300">
                      {gate.reason === "unknown_posted_at" ? "Post date unknown — needs manual confirmation." : `Unlocks ${onDate(gate.unlocksAt)}.`}
                    </p>
                  )}
                  {canReview && gate.locked && gate.reason === "unknown_posted_at" && (
                    <SetPostedAtForm campaignId={campaignId} clipId={c.id} />
                  )}
                  {requireAnalyticsProof && canClipApprove && !c.clipApproved && (
                    <ActionForm action={clipApproveAction.bind(null, campaignId, c.id)} className="mt-1.5">
                      <Button type="submit" variant="outline" size="sm" data-testid="clip-approve">
                        Post Approve
                      </Button>
                    </ActionForm>
                  )}
                  {requireAnalyticsProof &&
                    ((canReview && (canEnterPctInline(c) || (singleProof && c.status === "pending" && hasAnalyticsProof(c)))) ||
                      (singleProof && canReverseRejection && canEnterPctToReverse(c))) && (
                    <div className="mt-1.5">
                      <PctForm campaignId={campaignId} clip={c} placeholder={singleProof ? "Tier-1 audience %" : undefined} />
                    </div>
                  )}
                  {c.status === "rejected" && canReverseRejection && (
                    <ActionForm action={reviewAction.bind(null, campaignId, c.id)} className="mt-1.5 flex flex-wrap items-center gap-2">
                      <input type="hidden" name="intent" value="approve" />
                      <Button type="submit" variant="outline" size="sm" data-testid="reverse-rejection">
                        {requireAnalyticsProof ? "Analytics Approve" : "Approve"}
                      </Button>
                      <span className="text-xs text-text-secondary">Reverses this rejection — Admin/Owner only.</span>
                    </ActionForm>
                  )}
                  {/* Same action as the dashboard review queue's Approve button (reviewClip re-checks roles,
                      proof and the budget), so a Pending post can be finished here without going back. */}
                  {canReview && c.status === "pending" && (
                    <ActionForm action={reviewAction.bind(null, campaignId, c.id)} className="mt-1.5">
                      <input type="hidden" name="intent" value="approve" />
                      <Button type="submit" size="sm" data-testid="history-approve">
                        {requireAnalyticsProof ? "Analytics Approve" : "Approve"}
                      </Button>
                    </ActionForm>
                  )}
                  {canMarkPaid && c.status === "approved" && c.paidStatus !== "paid" && (
                    <ActionForm action={markPaidAction.bind(null, campaignId, c.id)} className="mt-1.5">
                      <Button type="submit" size="sm" disabled={c.payout === null} data-testid="history-mark-paid">
                        Mark paid
                      </Button>
                    </ActionForm>
                  )}
                  {canReview && canRejectInline(c) && (
                    <div className="mt-1.5">
                      <InlineRejectForm campaignId={campaignId} clipId={c.id} />
                    </div>
                  )}
                </div>
                <span className="text-base font-medium tracking-[-0.03em] text-gold-light" data-testid="history-payout">
                  {/* With approved base pay, the post's amount is base pay + its CPM payout. */}
                  {c.basePayStatus === "approved" ? money(Number(c.basePayAmount ?? 0) + Number(c.payout ?? 0)) : money(c.payout)}
                </span>
                {canDelete && <DeleteClipButton campaignId={campaignId} clipId={c.id} />}
              </Card>
            </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
