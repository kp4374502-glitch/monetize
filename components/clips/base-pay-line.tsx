import { CheckCircle2, ExternalLink, TriangleAlert } from "lucide-react";
import { BASE_PAY_SET_BY_TEAM } from "@/lib/clips/rules";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { attachBasePayProofAction, markBasePayPaidAction, reviewBasePayAction, setBasePayAmountAction } from "@/app/campaigns/clip-actions";
import { hasAnalyticsProof, postEarnings, type PayoutType } from "@/lib/clips/rules";
import { money, type ClipRow } from "./clip-parts";

/** The campaign's base pay terms, as the cards need them. */
/** amount is null while the campaign's base pay amount is still "Set by team". */
export type BasePayTerms = { amount: number | null; minTier1Pct: number };

function Status({ clip, singleProof }: { clip: ClipRow; singleProof: boolean }) {
  if (clip.basePayPaidStatus === "paid") return <span className="rounded-full bg-green-500/15 px-2 py-0.5 text-[11px] font-semibold text-green-400">Paid</span>;
  if (clip.basePayStatus === "approved") return <span className="rounded-full bg-gold-light/15 px-2 py-0.5 text-[11px] font-semibold text-gold-light">Approved</span>;
  if (clip.basePayStatus === "rejected") return <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-400">Not approved</span>;
  if (singleProof ? hasAnalyticsProof(clip) : clip.basePayProofUrl) return <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-text-secondary">Waiting for review</span>;
  return <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-text-secondary">{singleProof ? "Waiting for analytics proof" : "Analytics proof needed"}</span>;
}

function ProofLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 text-xs text-gold-light underline-offset-2 hover:underline">
      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">Analytics proof</span>
    </a>
  );
}

/**
 * Reviewer side of a post's base pay line: status, amount and Mark paid (Owner/Admin). On a
 * single-proof (Base pay + CPM) campaign that's all of it — Analytics Approve decides it. On a
 * base-pay-only campaign it also carries the proof link, the tier-1 % box and Analytics Approve.
 */
export function BasePayReviewLine({
  campaignId,
  clip,
  terms,
  canMarkPaid,
  singleProof,
}: {
  campaignId: string;
  clip: ClipRow;
  terms: BasePayTerms;
  canMarkPaid: boolean;
  singleProof: boolean;
}) {
  const decided = clip.basePayStatus !== null;
  return (
    <div className="rounded-xl border border-gold-border/30 bg-gold-light/[0.04] p-3" data-testid="base-pay-line">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Base pay</span>
        <Status clip={clip} singleProof={singleProof} />
        <span className="text-xs text-text-secondary">
          {terms.amount === null ? BASE_PAY_SET_BY_TEAM : `$${terms.amount.toFixed(2)}`} if tier-1 ≥ {terms.minTier1Pct}%
        </span>
        <span className="ml-auto font-medium text-gold-light" data-testid="base-pay-amount">
          {clip.basePayStatus === "approved" ? money(clip.basePayAmount) : "—"}
        </span>
      </div>
      {!singleProof && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {clip.basePayProofUrl ? <ProofLink url={clip.basePayProofUrl} /> : <span className="text-xs text-text-secondary">No analytics proof yet.</span>}
          {clip.basePayTier1Pct !== null && <span className="text-xs text-text-secondary">Tier-1: {Number(clip.basePayTier1Pct)}%</span>}
        </div>
      )}
      {singleProof && clip.basePayStatus === null && (
        <p className="mt-1.5 text-xs text-text-secondary">
          Decided by Analytics Approve from the saved tier-1 %.{!clip.clipApproved && " Needs Post Approve first."}
        </p>
      )}
      {clip.basePayStatus === "rejected" && clip.basePayRejectionReason && (
        <p className="mt-1.5 text-xs text-red-400">{clip.basePayRejectionReason}</p>
      )}
      {!singleProof && clip.basePayPaidStatus !== "paid" && clip.basePayProofUrl && (
        <ActionForm action={reviewBasePayAction.bind(null, campaignId, clip.id)} className="mt-2 flex flex-wrap items-center gap-2">
          <Input
            name="tier1Pct"
            type="number"
            min={0}
            max={100}
            step="0.01"
            required
            defaultValue={clip.basePayTier1Pct === null ? undefined : Number(clip.basePayTier1Pct)}
            placeholder="Tier-1 %"
            aria-label="Tier-1 audience %"
            className="w-28"
            data-testid="base-pay-tier1"
          />
          <Button type="submit" size="sm" variant={decided ? "outline" : "primary"} data-testid="base-pay-approve">
            {decided ? "Update decision" : "Analytics Approve"}
          </Button>
          {!clip.clipApproved && <span className="text-xs text-text-secondary">Needs Post Approve first.</span>}
        </ActionForm>
      )}
      {canMarkPaid && clip.basePayStatus === "approved" && clip.basePayPaidStatus === "unpaid" && (
        <ActionForm action={setBasePayAmountAction.bind(null, campaignId, clip.id)} className="mt-2 flex flex-wrap items-center gap-2">
          <Input
            name="amount"
            type="number"
            min={0.01}
            step="0.01"
            required
            defaultValue={clip.basePayAmount === null ? undefined : Number(clip.basePayAmount)}
            placeholder="Amount $"
            aria-label="Base pay amount ($)"
            className="w-32"
            data-testid="base-pay-amount-set"
          />
          <Button type="submit" size="sm" variant="outline" data-testid="base-pay-amount-save">
            {clip.basePayAmount === null ? "Set amount" : "Update amount"}
          </Button>
        </ActionForm>
      )}
      {canMarkPaid && clip.basePayStatus === "approved" && clip.basePayPaidStatus === "unpaid" && (
        <ActionForm action={markBasePayPaidAction.bind(null, campaignId, clip.id)} className="mt-2">
          <Button type="submit" size="sm" data-testid="base-pay-mark-paid">
            Mark base pay paid
          </Button>
        </ActionForm>
      )}
    </div>
  );
}

/**
 * Creator side: where base pay stands and the amount once approved. On a single-proof campaign there's
 * nothing to submit here (the one analytics proof covers it); on a base-pay-only campaign this is
 * where the proof link goes in.
 */
export function BasePayCreatorLine({
  campaignId,
  clip,
  terms,
  singleProof,
}: {
  campaignId: string;
  clip: ClipRow;
  terms: BasePayTerms;
  singleProof: boolean;
}) {
  const canSubmit = !singleProof && clip.basePayStatus !== "approved" && clip.basePayPaidStatus === "unpaid" && clip.status !== "rejected";
  return (
    <div className="rounded-xl border border-gold-border/30 bg-gold-light/[0.04] p-3" data-testid="my-base-pay">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Base pay</span>
        <Status clip={clip} singleProof={singleProof} />
        <span className="ml-auto font-medium text-gold-light">
          {clip.basePayStatus === "approved"
            ? clip.basePayAmount === null
              ? BASE_PAY_SET_BY_TEAM
              : money(clip.basePayAmount)
            : terms.amount === null
              ? BASE_PAY_SET_BY_TEAM
              : `$${terms.amount.toFixed(2)}`}
        </span>
      </div>
      {clip.basePayStatus === "approved" ? (
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-green-400">
          <CheckCircle2 className="h-3.5 w-3.5" /> Base pay approved{clip.basePayPaidStatus === "paid" ? " and paid" : ""}.
        </p>
      ) : (
        <>
          {clip.basePayStatus === "rejected" && clip.basePayRejectionReason && (
            <Callout tone="danger" className="mt-2">
              <span>{clip.basePayRejectionReason}</span>
            </Callout>
          )}
          {singleProof && clip.basePayStatus === null && (
            <p className="mt-1.5 text-xs text-text-secondary">
              Added when your analytics proof shows at least {terms.minTier1Pct}% of the audience from the US, UK, Canada or Australia.
              One analytics proof covers both base pay and views.
            </p>
          )}
          {!singleProof && !clip.basePayProofUrl && (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs text-text-secondary">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold-light" />
              <span>
                Earn {terms.amount === null ? "the base pay your team sets" : `$${terms.amount.toFixed(2)}`} for this post when at least {terms.minTier1Pct}% of its audience is from the US, UK, Canada or
                Australia. Screen-record the post&apos;s analytics showing the audience by country, upload it to YouTube (unlisted) or Google
                Drive, and paste the link here.
              </span>
            </p>
          )}
          {!singleProof && clip.basePayProofUrl && clip.basePayStatus === null && (
            <p className="mt-1.5 text-xs text-text-secondary">Analytics proof submitted — waiting for review.</p>
          )}
          {canSubmit && (
            <ActionForm action={attachBasePayProofAction.bind(null, campaignId, clip.id)} className="mt-2 flex flex-wrap items-center gap-2">
              <Input
                name="basePayProofUrl"
                required
                placeholder={clip.basePayProofUrl ? "Replace analytics proof link" : "Analytics proof link (YouTube unlisted / Drive)"}
                className="min-w-0 flex-1 basis-full sm:min-w-56 sm:basis-0"
                data-testid="base-pay-proof-input"
              />
              <Button type="submit" size="sm" variant="outline">
                {clip.basePayProofUrl ? "Replace proof" : "Submit proof"}
              </Button>
            </ActionForm>
          )}
        </>
      )}
    </div>
  );
}

/** "Base pay $30 + CPM $12 = $42" — shown on a Base pay + CPM post. */
export function PostTotal({ clip, payoutType }: { clip: ClipRow; payoutType: PayoutType }) {
  if (payoutType !== "base_pay_cpm") return null;
  const e = postEarnings(clip);
  return (
    <p className="text-sm text-text-secondary" data-testid="post-total">
      Base pay {money(e.basePay)} + CPM {money(e.cpm)} = <span className="font-bold text-gold-light">{money(e.total)}</span>
    </p>
  );
}
