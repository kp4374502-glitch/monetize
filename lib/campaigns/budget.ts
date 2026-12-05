import { toCents } from "../clips/rules";

export interface BudgetSummary {
  total: number;
  /** Money marked paid. */
  paid: number;
  /** Approved and not yet paid: committed, but it hasn't left yet. */
  approvedUnpaid: number;
  /** paid + approvedUnpaid. */
  spent: number;
  /** total - spent, never below 0. */
  remaining: number;
  /** spent as a share of total, to one decimal. Over 100 if more has been approved than the budget holds. */
  usedPct: number;
  /** Widths of the bar's two segments, in % of the track. Together they never exceed 100. */
  paidBarPct: number;
  approvedBarPct: number;
  fullyCommitted: boolean;
}

/**
 * The Budget card's arithmetic, in cents so two-decimal money never drifts. Null when there is no
 * budget to measure against (missing, zero or not a number): the card is hidden.
 */
export function budgetSummary(input: {
  totalBudget: number | string | null | undefined;
  paid: number | string;
  approvedUnpaid: number | string;
}): BudgetSummary | null {
  if (input.totalBudget === null || input.totalBudget === undefined) return null;
  const total = toCents(input.totalBudget);
  if (!Number.isFinite(total) || total <= 0) return null;

  const paid = toCents(input.paid);
  const approved = toCents(input.approvedUnpaid);
  const spent = paid + approved;
  const fullyCommitted = spent >= total;
  const rounded = Math.round((spent / total) * 1000) / 10;
  const paidBar = Math.min(paid, total);
  const percentOfTrack = (cents: number) => Math.round((cents / total) * 10000) / 100;

  return {
    total: total / 100,
    paid: paid / 100,
    approvedUnpaid: approved / 100,
    spent: spent / 100,
    remaining: Math.max(total - spent, 0) / 100,
    // Never read as "100%" while there is still money left.
    usedPct: fullyCommitted ? rounded : Math.min(rounded, 99.9),
    paidBarPct: percentOfTrack(paidBar),
    approvedBarPct: percentOfTrack(Math.min(approved, total - paidBar)),
    fullyCommitted,
  };
}
