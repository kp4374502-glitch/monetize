import { describe, expect, it } from "vitest";
import { payTypeSchema } from "@/lib/campaigns/schemas";
import { BASE_PAY_SET_BY_TEAM, payLabel } from "@/lib/clips/rules";

describe("base pay with no amount set yet (Set by team)", () => {
  it("labels a base pay + CPM campaign with no amount as Set by team, keeping the CPM rate", () => {
    expect(payLabel({ payoutType: "base_pay_cpm", basePayAmount: null, rate: 3 })).toBe(`${BASE_PAY_SET_BY_TEAM} + $3.00/1K views`);
  });

  it("labels a base-pay-only campaign with no amount as Set by team", () => {
    expect(payLabel({ payoutType: "base_pay", basePayAmount: null, rate: 0 })).toBe(BASE_PAY_SET_BY_TEAM);
  });

  it("still shows the amount once an admin has entered it", () => {
    expect(payLabel({ payoutType: "base_pay_cpm", basePayAmount: "30.00", rate: 3 })).toBe("$30/post + $3.00/1K views");
  });

  it("accepts a blank base pay amount on a base pay campaign (it is set later)", () => {
    const parsed = payTypeSchema.parse({ payoutType: "base_pay_cpm", basePayAmount: "", basePayMinTier1Pct: "40" });
    expect(parsed.basePayAmount).toBeUndefined();
    expect(parsed.basePayMinTier1Pct).toBe(40);
  });

  it("still rejects an amount that is entered as $0 or less", () => {
    expect(payTypeSchema.safeParse({ payoutType: "base_pay", basePayAmount: "0", basePayMinTier1Pct: "30" }).success).toBe(false);
    expect(payTypeSchema.safeParse({ payoutType: "base_pay", basePayAmount: "-5", basePayMinTier1Pct: "30" }).success).toBe(false);
  });

  it("accepts a CPM-only campaign with no base pay fields", () => {
    expect(payTypeSchema.safeParse({ payoutType: "cpm" }).success).toBe(true);
  });
});
