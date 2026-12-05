import { TriangleAlert } from "lucide-react";
import { Card } from "@/components/ui/card";
import { budgetSummary } from "@/lib/campaigns/budget";
import { cn } from "@/lib/utils";

const fmt = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Budget pacing for a campaign: how much of the funded budget is committed (paid, plus approved and
 * not yet paid), what is left, and what each 1,000 views has cost on that basis. Shown to everyone on
 * the campaign; creators get no Effective CPM.
 *
 * Every figure is read off the campaign row and the campaign's own clips; the arithmetic is
 * budgetSummary. Effective CPM is spent ÷ (views / 1000), the realised rate, not the Base Rate ceiling.
 */
export function CampaignPulse({
  totalBudget,
  paid,
  approvedUnpaid,
  pendingCount,
  views,
  showTopUpWarning,
}: {
  totalBudget: string | number | null;
  paid: string | number;
  /** Approved but unpaid: money committed that has not left yet. */
  approvedUnpaid: string | number;
  pendingCount: number;
  /** Null hides Effective CPM (creators). */
  views: number | null;
  /** The "top it up" warning is for the people approving posts. */
  showTopUpWarning: boolean;
}) {
  const budget = budgetSummary({ totalBudget, paid, approvedUnpaid });
  if (!budget) return null;

  const effectiveCpm = views !== null && views > 0 ? budget.spent / (views / 1000) : null;
  // Warn before the budget is literally gone.
  const low = budget.spent / budget.total >= 0.9;
  const usedLabel = budget.fullyCommitted ? "Budget fully committed" : `${budget.usedPct}% of budget used`;
  const segment = "h-full motion-safe:animate-grow-width";

  return (
    <Card innerClassName="p-5" data-testid="campaign-pulse">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-text-secondary">Budget</p>
          <p className="mt-1 text-3xl font-medium tracking-[-0.045em]" data-testid="pulse-spent">
            {fmt(budget.spent)}
            <span className="text-text-secondary"> / {fmt(budget.total)}</span>
          </p>
        </div>
        {views !== null && (
          <div className="text-right">
            <p className="text-[11px] font-semibold uppercase tracking-widest text-text-secondary">Effective CPM</p>
            <p className="mt-1 text-xl font-medium tracking-[-0.03em]" data-testid="pulse-cpm">
              {effectiveCpm === null ? "—" : fmt(effectiveCpm)}
              {effectiveCpm !== null && <span className="text-sm text-text-secondary"> /1K</span>}
            </p>
          </div>
        )}
      </div>

      {/* Solid = paid, lighter = approved and not yet paid. */}
      <div
        className="mt-4 flex h-2 w-full overflow-hidden rounded-full bg-white/[0.06]"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(Math.round(budget.usedPct), 100)}
        aria-valuetext={usedLabel}
        aria-label="Budget used"
      >
        <div
          className={cn(segment, budget.approvedBarPct === 0 && "rounded-r-full", low ? "bg-amber-400" : "bg-gold-light")}
          style={{ width: `${budget.paidBarPct}%` }}
          data-testid="pulse-bar-paid"
        />
        <div
          className={cn(segment, "rounded-r-full", low ? "bg-amber-400/40" : "bg-gold-light/40")}
          style={{ width: `${budget.approvedBarPct}%` }}
          data-testid="pulse-bar-approved"
        />
      </div>

      <p className="mt-2 text-sm text-text-secondary" data-testid="pulse-summary">
        <span className="font-semibold text-text-primary">{fmt(budget.remaining)}</span> left
        {budget.approvedUnpaid > 0 && (
          <>
            <span className="mx-1.5 text-subtle">·</span>
            <span className="font-semibold text-gold-light">{fmt(budget.approvedUnpaid)}</span> approved, not yet paid
          </>
        )}
        {pendingCount > 0 && (
          <>
            <span className="mx-1.5 text-subtle">·</span>
            {pendingCount} post{pendingCount === 1 ? "" : "s"} still to review
          </>
        )}
        <span className="mx-1.5 text-subtle">·</span>
        {usedLabel}
      </p>

      {showTopUpWarning && low && (
        <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200" data-testid="pulse-budget-low">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {budget.paid >= budget.total
              ? "The budget is fully spent. Top it up before approving more posts."
              : "Committed spend is at 90% of the budget. Top it up before approving more posts."}
          </span>
        </p>
      )}
    </Card>
  );
}
