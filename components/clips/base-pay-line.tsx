import { CheckCircle2, ExternalLink, TriangleAlert } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { attachBasePayProofAction, markBasePayPaidAction, reviewBasePayAction } from "@/app/campaigns/clip-actions";
import { postEarnings, type PayoutType } from "@/lib/clips/rules";
import { money, type ClipRow } from "./clip-parts";

/** The campaign's base pay terms, as the cards need them. */
export type BasePayTerms = { amount: number; minTier1Pct: number };

function Status({ clip }: { clip: ClipRow }) {
  if (clip.basePayPaidStatus === "paid") return <span className="rounded-full bg-green-500/15 px-2 py-0.5 text-[11px] font-semibold text-green-400">Paid</span>;
  if (clip.basePayStatus === "approved") return <span className="rounded-full bg-gold-light/15 px-2 py-0.5 text-[11px] font-semibold text-gold-light">Approved</span>;
  if (clip.basePayStatus === "rejected") return <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-400">Not approved</span>;
  if (clip.basePayProofUrl) return <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-text-secondary">Waiting for review</span>;
  return <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-text-secondary">Recording needed</span>;
}

function ProofLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 text-xs text-gold-light underline-offset-2 hover:underline">
      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">Base pay recording</span>
    </a>
  );
}

/**
 * Reviewer side of a post's base pay line: the recording, the tier-1 % box with "Analytics Approve
 * (Base pay)", the decision and amount, and Mark paid (Owner/Admin). The server enforces every rule
 * again (Post Approve first, the minimum %, roles, budget).
 */
export function BasePayReviewLine({
  campaignId,
  clip,
  terms,
  canMarkPaid,
}: {
  campaignId: string;
  clip: ClipRow;
  terms: BasePayTerms;
  canMarkPaid: boolean;
}) {
  const decided = clip.basePayStatus !== null;
  return (
    <div className="rounded-xl border border-gold-border/30 bg-gold-light/[0.04] p-3" data-testid="base-pay-line">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Base pay</span>
        <Status clip={clip} />
        <span className="text-xs text-text-secondary">
          ${terms.amount.toFixed(2)} if tier-1 ≥ {terms.minTier1Pct}%
        </span>
        <span className="ml-auto font-medium text-gold-light" data-testid="base-pay-amount">
          {clip.basePayStatus === "approved" ? money(clip.basePayAmount) : "—"}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {clip.basePayProofUrl ? <ProofLink url={clip.basePayProofUrl} /> : <span className="text-xs text-text-secondary">No base pay recording yet.</span>}
        {clip.basePayTier1Pct !== null && <span className="text-xs text-text-secondary">Tier-1: {Number(clip.basePayTier1Pct)}%</span>}
      </div>
      {clip.basePayStatus === "rejected" && clip.basePayRejectionReason && (
        <p className="mt-1.5 text-xs text-red-400">{clip.basePayRejectionReason}</p>
      )}
      {clip.basePayPaidStatus !== "paid" && clip.basePayProofUrl && (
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
            aria-label="Tier-1 audience % for base pay"
            className="w-28"
            data-testid="base-pay-tier1"
          />
          <Button type="submit" size="sm" variant={decided ? "outline" : "primary"} data-testid="base-pay-approve">
            {decided ? "Update base pay" : "Analytics Approve (Base pay)"}
          </Button>
          {!clip.clipApproved && <span className="text-xs text-text-secondary">Needs Post Approve first.</span>}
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
 * Creator side: what base pay needs (a screen recording, any time after posting — no 7-day wait, no
 * view minimum), where it stands, and the amount once approved.
 */
export function BasePayCreatorLine({ campaignId, clip, terms }: { campaignId: string; clip: ClipRow; terms: BasePayTerms }) {
  const canSubmit = clip.basePayStatus !== "approved" && clip.basePayPaidStatus === "unpaid" && clip.status !== "rejected";
  return (
    <div className="rounded-xl border border-gold-border/30 bg-gold-light/[0.04] p-3" data-testid="my-base-pay">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Base pay</span>
        <Status clip={clip} />
        <span className="ml-auto font-medium text-gold-light">{clip.basePayStatus === "approved" ? money(clip.basePayAmount) : `$${terms.amount.toFixed(2)}`}</span>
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
          {!clip.basePayProofUrl && (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs text-text-secondary">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold-light" />
              <span>
                Earn ${terms.amount.toFixed(2)} for this post when at least {terms.minTier1Pct}% of its audience is from the US, UK, Canada or
                Australia. Screen-record the post&apos;s analytics showing the audience by country (no need to wait 7 days), upload it to
                YouTube (unlisted) or Google Drive, and paste the link here.
              </span>
            </p>
          )}
          {clip.basePayProofUrl && clip.basePayStatus === null && (
            <p className="mt-1.5 text-xs text-text-secondary">Recording submitted — waiting for review.</p>
          )}
          {canSubmit && (
            <ActionForm action={attachBasePayProofAction.bind(null, campaignId, clip.id)} className="mt-2 flex flex-wrap items-center gap-2">
              <Input
                name="basePayProofUrl"
                required
                placeholder={clip.basePayProofUrl ? "Replace base pay recording link" : "Base pay recording link (YouTube unlisted / Drive)"}
                className="min-w-0 flex-1 basis-full sm:min-w-56 sm:basis-0"
                data-testid="base-pay-proof-input"
              />
              <Button type="submit" size="sm" variant="outline">
                {clip.basePayProofUrl ? "Replace recording" : "Submit recording"}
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
