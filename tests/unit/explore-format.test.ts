import { describe, expect, it } from "vitest";
import { ageLabel, compactCount, compactMoney, rateLabel } from "@/components/explore/format";

/** The Discover card's number formatting. These strings are what a creator compares campaigns on. */
describe("compactMoney", () => {
  it("leaves small amounts exact and compacts thousands and millions", () => {
    expect(compactMoney(0)).toBe("$0");
    expect(compactMoney(24)).toBe("$24");
    expect(compactMoney(999)).toBe("$999");
    expect(compactMoney(1_000)).toBe("$1K");
    expect(compactMoney(1_104)).toBe("$1.1K");
    expect(compactMoney(12_600)).toBe("$12.6K");
    expect(compactMoney(2_000_000)).toBe("$2M");
  });

  it("drops a trailing .0 rather than showing $5.0K", () => {
    expect(compactMoney(5_000)).toBe("$5K");
    expect(compactMoney(5_040)).toBe("$5K"); // rounds to one decimal, then trims
  });

  it("survives junk rather than rendering NaN into the card", () => {
    expect(compactMoney(Number.NaN)).toBe("$0");
    expect(compactMoney(Number.POSITIVE_INFINITY)).toBe("$0");
  });
});

describe("rateLabel", () => {
  it("always shows cents, because campaigns are compared on this number", () => {
    expect(rateLabel(1.5)).toBe("$1.50");
    expect(rateLabel(2)).toBe("$2.00");
    expect(rateLabel(0.35)).toBe("$0.35");
  });
});

describe("compactCount", () => {
  it("compacts creator head-counts", () => {
    expect(compactCount(9)).toBe("9");
    expect(compactCount(169)).toBe("169");
    expect(compactCount(1_630)).toBe("1.6K");
  });
});

describe("ageLabel", () => {
  const now = new Date("2026-11-28T12:00:00Z");
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const DAY = 86_400_000;

  it("steps through days, weeks, months and years", () => {
    expect(ageLabel(ago(5 * DAY), now)).toBe("5d");
    expect(ageLabel(ago(10 * DAY), now)).toBe("1w");
    expect(ageLabel(ago(45 * DAY), now)).toBe("1mo");
    expect(ageLabel(ago(400 * DAY), now)).toBe("1y");
  });

  it("reads anything under a day, or a clock skew into the future, as new", () => {
    expect(ageLabel(ago(3 * 3_600_000), now)).toBe("new");
    expect(ageLabel(new Date(now.getTime() + DAY), now)).toBe("new");
  });

  it("accepts an ISO string, which is how a serialised row arrives", () => {
    expect(ageLabel(ago(5 * DAY).toISOString(), now)).toBe("5d");
  });
});
