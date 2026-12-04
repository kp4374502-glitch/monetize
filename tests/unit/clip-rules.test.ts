import { describe, expect, it } from "vitest";
import {
  analyticsGateState,
  canEnterPctInline,
  canRejectInline,
  canReverseRejection,
  canSetManualViews,
  computeEconomics,
  duplicateFlag,
  effectiveViews,
  isSubmittedTooLate,
  roleCanMarkPaid,
  roleCanOverride,
  startOfUtcDay,
  SUBMISSION_WINDOW_LABEL,
  SUBMISSION_WINDOW_MINUTES,
  windowLabel,
  wouldExceedBudget,
} from "@/lib/clips/rules";
import { isValidProofUrl, parseClipUrl } from "@/lib/clips/url";

const campaign = { baseRate: 1, divisor: 50, maxPayPerPost: 500, viewMinimum: 1000 };

describe("7-day submission window", () => {
  const posted = new Date("2026-11-24T17:00:00Z");
  const at = (min: number, sec = 0) => new Date(posted.getTime() + min * 60_000 + sec * 1000);
  const DAY = 24 * 60;
  it("is on time up to and including exactly 7 days after posting", () => {
    expect(isSubmittedTooLate(posted, at(0))).toBe(false);
    expect(isSubmittedTooLate(posted, at(61))).toBe(false); // late under the old 1-hour rule, fine now
    expect(isSubmittedTooLate(posted, at(3 * DAY))).toBe(false);
    expect(isSubmittedTooLate(posted, at(7 * DAY - 1, 59))).toBe(false);
    expect(isSubmittedTooLate(posted, at(7 * DAY))).toBe(false);
  });
  it("is late from 7 days and 1 second on", () => {
    expect(isSubmittedTooLate(posted, at(7 * DAY, 1))).toBe(true);
    expect(isSubmittedTooLate(posted, at(11 * DAY))).toBe(true);
  });
  it("never treats an unknown post time as late", () => {
    expect(isSubmittedTooLate(null, at(99 * DAY))).toBe(false);
  });
  it('uses a 7-day window, worded as "7 days"', () => {
    expect(SUBMISSION_WINDOW_MINUTES).toBe(7 * DAY);
    expect(SUBMISSION_WINDOW_LABEL).toBe("7 days");
  });
  it("words other windows naturally", () => {
    expect(windowLabel(60)).toBe("1 hour");
    expect(windowLabel(120)).toBe("2 hours");
    expect(windowLabel(1440)).toBe("1 day");
    expect(windowLabel(45)).toBe("45 minutes");
  });
});

describe("budget cap", () => {
  it("allows a payout that lands exactly on the cap", () => {
    expect(wouldExceedBudget("900.00", "100.00", "1000.00")).toBe(false);
  });
  it("rejects a payout that would exceed the cap by a cent", () => {
    expect(wouldExceedBudget("900.00", "100.01", "1000.00")).toBe(true);
  });
  it("is exact in cents (no floating point drift)", () => {
    expect(wouldExceedBudget("0.10", "0.20", "0.30")).toBe(false);
  });
});

describe("who can mark a post paid", () => {
  it("is Owner and Admin only", () => {
    expect(roleCanMarkPaid("owner")).toBe(true);
    expect(roleCanMarkPaid("admin")).toBe(true);
  });
  it("never lets a Mod/CPE, Brand or Creator", () => {
    expect(roleCanMarkPaid("mod")).toBe(false);
    expect(roleCanMarkPaid("brand")).toBe(false);
    expect(roleCanMarkPaid("creator")).toBe(false);
  });
});

describe("override rules", () => {
  it("a Mod can act on an untouched clip or their own decision, never another reviewer's", () => {
    expect(roleCanOverride("mod", "m1", null)).toBe(true);
    expect(roleCanOverride("mod", "m1", "m1")).toBe(true);
    expect(roleCanOverride("mod", "m1", "m2")).toBe(false);
    expect(roleCanOverride("mod", "m1", "admin1")).toBe(false);
  });
  it("Admin/Owner can override anyone", () => {
    expect(roleCanOverride("admin", "a", "m2")).toBe(true);
    expect(roleCanOverride("owner", "o", "m2")).toBe(true);
  });
});

describe("canRejectInline (which rows get the inline Reject control)", () => {
  const row = (status: string, paidStatus: string) => ({ status, paidStatus });

  it("covers every not-yet-paid clip still in play, including Waiting for Payment", () => {
    expect(canRejectInline(row("awaiting_analytics", "unpaid"))).toBe(true); // waiting for Post/Analytics Approved
    expect(canRejectInline(row("pending", "unpaid"))).toBe(true);
    expect(canRejectInline(row("approved", "unpaid"))).toBe(true); // waiting for Audience % or for Payment
  });
  it("excludes already-rejected and paid clips", () => {
    expect(canRejectInline(row("rejected", "unpaid"))).toBe(false);
    expect(canRejectInline(row("approved", "paid"))).toBe(false);
  });
});

describe("canEnterPctInline (which History rows get the Qualifying Audience % box)", () => {
  const row = (o: Partial<{ status: string; paidStatus: string; qualifyingAudiencePct: string | null; platform: string; isVideo: boolean | null }>) => ({
    status: "pending",
    paidStatus: "unpaid",
    qualifyingAudiencePct: null,
    platform: "tiktok",
    isVideo: true,
    ...o,
  });
  const slideshow = { platform: "instagram", isVideo: false };

  it("an Instagram photo/carousel gets it while Pending or Approved, so views and % are entered on one card", () => {
    expect(canEnterPctInline(row({ ...slideshow, status: "pending" }))).toBe(true);
    expect(canEnterPctInline(row({ ...slideshow, status: "approved", qualifyingAudiencePct: null }))).toBe(true);
    expect(canEnterPctInline(row({ ...slideshow, status: "approved", qualifyingAudiencePct: "25.00" }))).toBe(true); // re-edit after changing views
  });
  it("an Approved clip with no % still gets it, whatever the platform (existing behaviour)", () => {
    expect(canEnterPctInline(row({ status: "approved", qualifyingAudiencePct: null }))).toBe(true);
    expect(canEnterPctInline(row({ status: "approved", qualifyingAudiencePct: "25.00" }))).toBe(false);
  });
  it("a Pending real video or an Instagram Reel does not get it on History (that's the dashboard queue)", () => {
    expect(canEnterPctInline(row({ platform: "tiktok", status: "pending" }))).toBe(false);
    expect(canEnterPctInline(row({ platform: "instagram", isVideo: true, status: "pending" }))).toBe(false);
    expect(canEnterPctInline(row({ platform: "instagram", isVideo: null, status: "pending" }))).toBe(false);
  });
  it("never for rejected or paid clips, even a photo/carousel", () => {
    expect(canEnterPctInline(row({ ...slideshow, status: "rejected" }))).toBe(false);
    expect(canEnterPctInline(row({ ...slideshow, status: "approved", paidStatus: "paid" }))).toBe(false);
    expect(canEnterPctInline(row({ status: "approved", paidStatus: "paid" }))).toBe(false);
  });
});

describe("canReverseRejection (reversing a rejection back to Approved)", () => {
  it("is Admin/Owner only, even for the Mod who made the original rejection", () => {
    expect(canReverseRejection("mod")).toBe(false);
    expect(canReverseRejection("admin")).toBe(true);
    expect(canReverseRejection("owner")).toBe(true);
    expect(canReverseRejection("brand")).toBe(false);
    expect(canReverseRejection("creator")).toBe(false);
  });
});

describe("duplicate flag", () => {
  it("flags a post already submitted by a different creator, without naming them", () => {
    const r = duplicateFlag("c1", [{ creatorUserId: "c2" }]);
    expect(r.reason).toMatch(/another creator/);
    expect(r.reason).not.toMatch(/c2/);
    expect(r.sameCreator).toBe(false);
  });
  it("reports same-creator matches and no flag when there are none", () => {
    expect(duplicateFlag("c1", [{ creatorUserId: "c1" }]).sameCreator).toBe(true);
    expect(duplicateFlag("c1", []).reason).toBeNull();
  });
});

describe("computeEconomics gating", () => {
  const base = { views: 4_000_000, qualifyingAudiencePct: 25, videoProofUrl: "https://youtu.be/abcdefghijk", campaign };
  it("matches the spec's worked example: capped at $500", () => {
    expect(computeEconomics(base)).toEqual({ eligible: true, cpm: "0.5000", earnings: "2000.00", payout: "500.00" });
  });
  it("earns nothing without proof, without a %, or below the view minimum", () => {
    expect(computeEconomics({ ...base, videoProofUrl: null })).toEqual({ eligible: false, reason: "no_proof" });
    expect(computeEconomics({ ...base, qualifyingAudiencePct: null })).toEqual({ eligible: false, reason: "no_pct" });
    expect(computeEconomics({ ...base, views: 999 })).toEqual({ eligible: false, reason: "below_view_minimum" });
    expect(computeEconomics({ ...base, views: 1000 }).eligible).toBe(true);
  });
  it("keeps cpm at 4 decimals and rounds earnings/payout to cents", () => {
    const r = computeEconomics({ ...base, qualifyingAudiencePct: 33, views: 12_345 });
    // cpm = 33/50 = 0.66; earnings = 0.66 * 12.345 = 8.1477 -> 8.15
    expect(r).toEqual({ eligible: true, cpm: "0.6600", earnings: "8.15", payout: "8.15" });
  });
});

describe("UTC day boundary", () => {
  it("resets at midnight UTC", () => {
    expect(startOfUtcDay(new Date("2026-09-19T23:59:59Z")).toISOString()).toBe("2026-09-19T00:00:00.000Z");
  });
});

describe("analyticsGateState early-unlock override", () => {
  const now = new Date("2026-09-20T00:00:00Z");
  const waitOn = { requireAnalyticsWait: true };

  it("stays locked (not_yet_7_days) with no override, 2 days after posting", () => {
    const clip = { status: "awaiting_analytics", postedAt: new Date("2026-09-18T00:00:00Z"), analyticsUnlockedEarlyAt: null };
    expect(analyticsGateState(clip, waitOn, now)).toMatchObject({ locked: true, reason: "not_yet_7_days" });
  });

  it("stays locked (unknown_posted_at) with no override and no posted_at", () => {
    const clip = { status: "awaiting_analytics", postedAt: null, analyticsUnlockedEarlyAt: null };
    expect(analyticsGateState(clip, waitOn, now)).toEqual({ locked: true, reason: "unknown_posted_at", unlocksAt: null });
  });

  it("the override unlocks a clip still well within the 7-day window, without touching postedAt math", () => {
    const clip = { status: "awaiting_analytics", postedAt: new Date("2026-09-19T00:00:00Z"), analyticsUnlockedEarlyAt: new Date("2026-09-20T00:00:00Z") };
    expect(analyticsGateState(clip, waitOn, now)).toEqual({ locked: false });
  });

  it("the override also unlocks a clip whose posted_at is unknown", () => {
    const clip = { status: "awaiting_analytics", postedAt: null, analyticsUnlockedEarlyAt: new Date("2026-09-20T00:00:00Z") };
    expect(analyticsGateState(clip, waitOn, now)).toEqual({ locked: false });
  });

  it("is irrelevant once the clip has moved past awaiting_analytics", () => {
    const clip = { status: "pending", postedAt: null, analyticsUnlockedEarlyAt: null };
    expect(analyticsGateState(clip, waitOn, now)).toEqual({ locked: false });
  });
});

describe("analyticsGateState on a campaign that has paused the 7-day wait", () => {
  const now = new Date("2026-09-20T00:00:00Z");
  const waitOff = { requireAnalyticsWait: false };

  it.each([
    ["posted 5 minutes ago", new Date("2026-09-19T23:55:00Z")],
    ["posted 2 days ago", new Date("2026-09-18T00:00:00Z")],
    ["with an unknown post time", null],
  ])("is never locked for a waiting post %s", (_label, postedAt) => {
    const clip = { status: "awaiting_analytics", postedAt, analyticsUnlockedEarlyAt: null };
    expect(analyticsGateState(clip, waitOff, now)).toEqual({ locked: false });
    // The same post on a campaign with the wait on is still locked.
    expect(analyticsGateState(clip, { requireAnalyticsWait: true }, now).locked).toBe(true);
  });
});

describe("clip URL parsing", () => {
  it("normalises equivalent spellings of one post to the same stored URL and id", () => {
    const a = parseClipUrl("https://youtu.be/dQw4w9WgXcQ?si=track")!;
    const b = parseClipUrl("https://www.youtube.com/shorts/dQw4w9WgXcQ")!;
    const c = parseClipUrl("http://m.youtube.com/watch?v=dQw4w9WgXcQ&utm=1")!;
    expect([a.url, b.url, c.url]).toEqual(Array(3).fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    expect(a.postId).toBe("dQw4w9WgXcQ");
  });
  it("recognises TikTok and Instagram posts and strips tracking params", () => {
    expect(parseClipUrl("https://www.tiktok.com/@Some.User/video/7301234567890?is_from_webapp=1")).toMatchObject({
      platform: "tiktok",
      postId: "7301234567890",
    });
    expect(parseClipUrl("https://instagram.com/reels/C1aBcDeFgH/?igsh=x")).toMatchObject({
      platform: "instagram",
      postId: "C1aBcDeFgH",
    });
  });
  it("keeps the real Instagram post type in the stored URL — a photo/carousel or IGTV link is never rewritten to look like a Reel", () => {
    // /reels/ (plural) is just a spelling variant of /reel/ — same content, normalised.
    expect(parseClipUrl("https://www.instagram.com/reels/C1aBcDeFgH/")).toMatchObject({ url: "https://www.instagram.com/reel/C1aBcDeFgH" });
    expect(parseClipUrl("https://www.instagram.com/reel/C1aBcDeFgH/")).toMatchObject({ url: "https://www.instagram.com/reel/C1aBcDeFgH" });
    // /p/ (photo/carousel) and /tv/ (IGTV) are a different post type and must stay distinguishable.
    expect(parseClipUrl("https://www.instagram.com/p/C1aBcDeFgH/")).toMatchObject({ url: "https://www.instagram.com/p/C1aBcDeFgH" });
    expect(parseClipUrl("https://www.instagram.com/tv/C1aBcDeFgH/")).toMatchObject({ url: "https://www.instagram.com/tv/C1aBcDeFgH" });
  });
  it("rejects non-post and non-supported URLs", () => {
    for (const u of ["https://example.com/x", "not a url", "https://www.tiktok.com/@u", "javascript:alert(1)", "https://youtube.com/watch"]) {
      expect(parseClipUrl(u)).toBeNull();
    }
  });
  it("accepts only YouTube/Drive proof links over https", () => {
    expect(isValidProofUrl("https://youtu.be/abc123")).toBe(true);
    expect(isValidProofUrl("https://drive.google.com/file/d/xyz/view")).toBe(true);
    expect(isValidProofUrl("http://youtu.be/abc123")).toBe(false);
    expect(isValidProofUrl("https://evil.com/youtu.be/abc")).toBe(false);
  });
});

describe("manual view entry (Instagram photo/carousel posts)", () => {
  it("effectiveViews: a manual entry wins over the auto-fetched number, including an explicit 0", () => {
    expect(effectiveViews({ views: 0, manualViews: 42_000 })).toBe(42_000);
    expect(effectiveViews({ views: 0, manualViews: 0 })).toBe(0);
    expect(effectiveViews({ views: 5000, manualViews: null })).toBe(5000);
  });

  it("canSetManualViews: only an Instagram post ScrapeCreators has confirmed is NOT a video", () => {
    expect(canSetManualViews({ platform: "instagram", isVideo: false })).toBe(true);
    expect(canSetManualViews({ platform: "instagram", isVideo: true })).toBe(false);
    // null = never successfully fetched, or not applicable — not confirmed either way, so refused.
    expect(canSetManualViews({ platform: "instagram", isVideo: null })).toBe(false);
    expect(canSetManualViews({ platform: "tiktok", isVideo: null })).toBe(false);
    expect(canSetManualViews({ platform: "youtube", isVideo: null })).toBe(false);
  });
});
