import { TriangleAlert } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const fmt = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Budget pacing for a campaign, for the people running it: how much of the funded budget has gone
 * out, what is left, and what each 1,000 views has actually cost so far.
 *
 * Every figure is read off the campaign row and the campaign's own clips — nothing estimated. The
 * effective CPM is spend ÷ (views / 1000), which is the realised rate, not the Base Rate ceiling.
 */
export function CampaignPulse({
  totalBudget,
  budgetSpent,
  views,
  owed,
  pendingCount,
}: {
  totalBudget: number;
  budgetSpent: number;
  views: number;
  /** Approved but unpaid — money committed that has not left yet. */
  owed: number;
  pendingCount: number;
}) {
  const remaining = Math.max(totalBudget - budgetSpent, 0);
  const progress = totalBudget > 0 ? Math.min(budgetSpent / totalBudget, 1) : 0;
  const pct = Math.round(progress * 100);
  const effectiveCpm = views > 0 ? budgetSpent / (views / 1000) : null;
  // Committed = already paid + approved-but-unpaid. Warn before the budget is literally gone.
  const committed = budgetSpent + owed;
  const low = totalBudget > 0 && committed / totalBudget >= 0.9;

  return (
    <Card innerClassName="p-5" data-testid="campaign-pulse">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-text-secondary">Budget</p>
          <p className="mt-1 text-3xl font-medium tracking-[-0.045em]">
            {fmt(budgetSpent)}
            <span className="text-text-secondary"> / {fmt(totalBudget)}</span>
          </p>
        </div>
        <div className="text-right">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-text-secondary">Effective CPM</p>
          <p className="mt-1 text-xl font-medium tracking-[-0.03em]" data-testid="pulse-cpm">
            {effectiveCpm === null ? "—" : fmt(effectiveCpm)}
            {effectiveCpm !== null && <span className="text-sm text-text-secondary"> /1K</span>}
          </p>
        </div>
      </div>

      <div
        className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white/[0.06]"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label="Budget used"
      >
        <div className={cn("h-full rounded-full", low ? "bg-amber-400" : "bg-gold-light")} style={{ width: `${pct}%` }} />
      </div>

      <p className="mt-2 text-sm text-text-secondary">
        <span className="font-semibold text-text-primary">{fmt(remaining)}</span> left
        {owed > 0 && (
          <>
            <span className="mx-1.5 text-subtle">·</span>
            <span className="font-semibold text-gold-light">{fmt(owed)}</span> approved, not yet paid
          </>
        )}
        {pendingCount > 0 && (
          <>
            <span className="mx-1.5 text-subtle">·</span>
            {pendingCount} post{pendingCount === 1 ? "" : "s"} still to review
          </>
        )}
      </p>

      {low && (
        <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200" data-testid="pulse-budget-low">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {pct >= 100
              ? "The budget is fully spent. Top it up before approving more posts."
              : "Committed spend is at 90% of the budget. Top it up before approving more posts."}
          </span>
        </p>
      )}
    </Card>
  );
}
