import { describe, expect, it } from "vitest";
import { basePayDecision, computeEconomics, NEW_PAY_RULES_FROM, usesNewPayRules } from "@/lib/clips/rules";

/** Dec 2026 pay rules: posts submitted on/after 1 Dec 2026 follow them; older posts keep their terms. */
const NEW = new Date("2026-12-05T12:00:00Z");
const OLD = new Date("2026-11-30T23:59:00Z");
const post = (over: Partial<{ views: number; likes: number; submittedAt: Date }> = {}) => ({
  views: 1000,
  likes: 50,
  submittedAt: NEW,
  ...over,
});

describe("cutoff", () => {
  it("1 Dec 2026 (UTC) and later use the new rules; the day before does not", () => {
    expect(usesNewPayRules(NEW_PAY_RULES_FROM)).toBe(true);
    expect(usesNewPayRules(NEW)).toBe(true);
    expect(usesNewPayRules(OLD)).toBe(false);
  });
});

describe("base pay: new rules (posts from 1 Dec)", () => {
  it("approves at the tier-1 minimum when the post has 500+ views and at least 1% likes-to-views", () => {
    expect(basePayDecision(40, 40, post({ views: 500, likes: 5 }))).toEqual({ approved: true });
  });

  it("refuses under 500 views, however good the audience", () => {
    const d = basePayDecision(99, 40, post({ views: 499, likes: 400 }));
    expect(d).toEqual({ approved: false, reason: "Post has 499 views, below the 500 needed for base pay." });
  });

  it("refuses below 1% engagement (likes ÷ views), even with 500+ views", () => {
    const d = basePayDecision(99, 40, post({ views: 1000, likes: 9 }));
    expect(d.approved).toBe(false);
    if (!d.approved) expect(d.reason).toBe("Engagement is 0.90%, below the 1% needed for base pay.");
  });

  it("still applies the tier-1 minimum after the view and engagement checks pass", () => {
    const d = basePayDecision(39.99, 40, post({ views: 1000, likes: 50 }));
    expect(d).toEqual({ approved: false, reason: "Tier-1 audience is 39.99%, below the 40% needed for base pay." });
  });
});

describe("base pay: posts before 1 Dec keep the old rule", () => {
  it("has no view or engagement minimum, only the tier-1 minimum", () => {
    expect(basePayDecision(30, 30, { views: 3, likes: 0, submittedAt: OLD })).toEqual({ approved: true });
    expect(basePayDecision(29.99, 30, { views: 3, likes: 0, submittedAt: OLD }).approved).toBe(false);
  });

  it("without a post, the decision is the original tier-1 check", () => {
    expect(basePayDecision(30, 30)).toEqual({ approved: true });
  });
});

describe("CPM: new posts need 40% tier-1 to earn", () => {
  const campaign = { baseRate: 3, divisor: 40, maxPayPerPost: 300, viewMinimum: 1000 };
  const economics = (pct: number, submittedAt: Date) =>
    computeEconomics({
      views: 1000,
      qualifyingAudiencePct: pct,
      videoProofUrl: "https://youtu.be/abcdefghijk",
      campaign,
      submittedAt,
    });

  it("earns nothing below 40% on a new post", () => {
    expect(economics(39.99, NEW)).toEqual({ eligible: false, reason: "below_tier1_minimum" });
  });

  it("earns the full $3 per 1,000 views at 40% on a new post", () => {
    expect(economics(40, NEW)).toMatchObject({ eligible: true, cpm: "3.0000", payout: "3.00" });
  });

  it("older posts still earn in proportion below 40%, as before", () => {
    expect(economics(39.99, OLD)).toMatchObject({ eligible: true });
    expect(economics(20, OLD)).toMatchObject({ eligible: true, cpm: "1.5000", payout: "1.50" });
  });
});
