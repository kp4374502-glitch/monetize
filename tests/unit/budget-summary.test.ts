import { describe, expect, it } from "vitest";
import { budgetSummary } from "@/lib/campaigns/budget";

describe("budgetSummary", () => {
  it("normal case: approved-but-unpaid money counts as spent", () => {
    expect(budgetSummary({ totalBudget: "2000.00", paid: "0.00", approvedUnpaid: "412.37" })).toEqual({
      total: 2000,
      paid: 0,
      approvedUnpaid: 412.37,
      spent: 412.37,
      remaining: 1587.63,
      usedPct: 20.6,
      paidBarPct: 0,
      approvedBarPct: 20.62,
      fullyCommitted: false,
    });
  });

  it("zero spent: nothing used, the whole budget left, an empty bar", () => {
    expect(budgetSummary({ totalBudget: 2000, paid: 0, approvedUnpaid: 0 })).toMatchObject({
      spent: 0,
      remaining: 2000,
      usedPct: 0,
      paidBarPct: 0,
      approvedBarPct: 0,
      fullyCommitted: false,
    });
  });

  it("splits the bar into paid and approved-not-paid", () => {
    expect(budgetSummary({ totalBudget: 1000, paid: "250.00", approvedUnpaid: "150.50" })).toMatchObject({
      paid: 250,
      approvedUnpaid: 150.5,
      spent: 400.5,
      remaining: 599.5,
      usedPct: 40.1,
      paidBarPct: 25,
      approvedBarPct: 15.05,
    });
  });

  it("fully spent: 100% and fully committed", () => {
    expect(budgetSummary({ totalBudget: 500, paid: 300, approvedUnpaid: 200 })).toMatchObject({
      spent: 500,
      remaining: 0,
      usedPct: 100,
      paidBarPct: 60,
      approvedBarPct: 40,
      fullyCommitted: true,
    });
  });

  it("more approved than the budget holds: the bar stops at 100%, the money is still reported in full", () => {
    expect(budgetSummary({ totalBudget: 100, paid: 80, approvedUnpaid: 70 })).toMatchObject({
      spent: 150,
      remaining: 0,
      usedPct: 150,
      paidBarPct: 80,
      approvedBarPct: 20,
      fullyCommitted: true,
    });
    expect(budgetSummary({ totalBudget: 100, paid: 120, approvedUnpaid: 10 })).toMatchObject({ paidBarPct: 100, approvedBarPct: 0 });
  });

  it("rounds money to two decimals without float drift", () => {
    expect(budgetSummary({ totalBudget: "10.00", paid: 0.1, approvedUnpaid: 0.2 })).toMatchObject({ spent: 0.3, remaining: 9.7 });
    expect(budgetSummary({ totalBudget: 2000, paid: "1.005", approvedUnpaid: "412.3749999" })).toMatchObject({ approvedUnpaid: 412.37 });
    expect(budgetSummary({ totalBudget: 3, paid: 1, approvedUnpaid: 0 })).toMatchObject({ usedPct: 33.3, paidBarPct: 33.33 });
  });

  it("never shows 100% while a cent is left", () => {
    expect(budgetSummary({ totalBudget: 10000, paid: "9999.99", approvedUnpaid: 0 })).toMatchObject({ usedPct: 99.9, remaining: 0.01, fullyCommitted: false });
  });

  it("is null when the budget is missing, zero or not a number", () => {
    for (const totalBudget of [null, undefined, "", 0, "0.00", "abc"]) {
      expect(budgetSummary({ totalBudget, paid: 0, approvedUnpaid: 10 })).toBeNull();
    }
  });
});
