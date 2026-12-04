import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The real module is a "use server" file that pulls in the DB client and Clerk; the forms only need
// *some* function to bind to, so any export resolves to a no-op.
vi.mock(
  "@/app/campaigns/clip-actions",
  () =>
    new Proxy(
      {},
      {
        has: () => true,
        get: (_t, key) => (key === "then" ? undefined : key === "__esModule" ? true : async () => ({})),
      },
    ),
);

import { PayTypeFields } from "@/components/campaigns/pay-type-fields";
import { ClipHistoryBrowser } from "@/components/clips/clip-history-browser";
import type { ClipRow } from "@/components/clips/clip-parts";
import { CreatorClips } from "@/components/clips/creator-clips";

const clip = (over: Partial<ClipRow> = {}) =>
  ({
    id: "11111111-1111-1111-1111-111111111111",
    campaignId: "22222222-2222-2222-2222-222222222222",
    creatorUserId: "creator",
    platform: "tiktok",
    url: "https://www.tiktok.com/@u/video/1",
    thumbnailUrl: null,
    caption: null,
    views: 5000,
    manualViews: null,
    likes: 10,
    lastRefreshedAt: new Date(),
    submittedAt: new Date(),
    status: "awaiting_analytics",
    rejectionReason: null,
    qualifyingAudiencePct: null,
    videoProofUrl: null,
    analyticsScreenshotPathname: null,
    analyticsUnlockedEarlyAt: null,
    cpm: null,
    earnings: null,
    payout: null,
    paidStatus: "unpaid",
    basePayStatus: null,
    basePayAmount: null,
    basePayPaidStatus: "unpaid",
    basePayProofUrl: null,
    clipApproved: false,
    isVideo: true,
    postedAt: new Date(),
    ...over,
  }) as unknown as ClipRow;

const recent = clip();
const undated = clip({ id: "33333333-3333-3333-3333-333333333333", postedAt: null });
const campaignId = "22222222-2222-2222-2222-222222222222";
const basePay = { amount: 30, minTier1Pct: 30 };

const creatorView = (c: ClipRow, requireAnalyticsWait: boolean) =>
  renderToStaticMarkup(
    createElement(CreatorClips, {
      campaignId,
      clips: [{ ...c, postNumber: 1 }],
      viewMinimum: 1000,
      campaignStatus: "active",
      requireAnalyticsWait,
      payoutType: "base_pay_cpm",
      basePay,
    }),
  );

const reviewerView = (c: ClipRow, requireAnalyticsWait: boolean) =>
  renderToStaticMarkup(
    createElement(ClipHistoryBrowser, {
      campaignId,
      basePath: `/campaigns/${campaignId}/history`,
      status: "all",
      from: "",
      to: "",
      summary: { total: 1, awaitingAnalytics: 1, pending: 1, approved: 0, rejected: 0, paid: 0, totalViews: 5000, approvedViews: 0, paidAmount: "0.00", owedAmount: "0.00" },
      rows: [{ clip: c, creatorUsername: "someone", postNumber: 1, creatorPostNumber: 1 }],
      showCreator: true,
      canReview: true,
      requireAnalyticsWait,
      singleProof: true,
    }),
  );

describe("screens on a campaign with the 7-day wait paused", () => {
  it.each([
    ["a post that just went live", recent],
    ["a post with an unknown post time", undated],
  ])("offers the creator the proof box for %s, with no mention of a wait", (_label, c) => {
    const html = creatorView(c, false);
    expect(html).toContain('name="proofUrl"');
    expect(html).toContain("Analytics proof needed");
    expect(html).not.toContain('data-testid="analytics-gate-locked"');
    expect(html).not.toMatch(/7 days|7-day|post date/i);
  });

  it("shows the reviewer no unlock date and asks for no post-date confirmation", () => {
    for (const c of [recent, undated]) {
      const html = reviewerView(c, false);
      expect(html).not.toMatch(/Unlocks |Post date unknown|Confirm post date|7-day/);
      expect(html).not.toContain('data-testid="set-posted-at"');
    }
  });

  it("drops the 7 days from the pay type hint", () => {
    const html = renderToStaticMarkup(createElement(PayTypeFields, { defaultType: "base_pay_cpm", analyticsWait: false }));
    expect(html).toContain("one analytics proof.");
    expect(html).not.toContain("7 days");
  });
});

describe("screens on a campaign with the wait on (every other campaign)", () => {
  it("shows the creator the countdown instead of the proof box", () => {
    const html = creatorView(recent, true);
    expect(html).toContain("Submit one analytics proof 7 days after your post goes live.");
    expect(html).toContain("Analytics proof unlocks 7 days after this post went live");
    expect(html).not.toContain('name="proofUrl"');
    expect(creatorView(undated, true)).toContain("A reviewer needs to confirm it before you can submit proof");
  });

  it("shows the reviewer the unlock date and the post-date confirmation", () => {
    expect(reviewerView(recent, true)).toContain("Unlocks ");
    expect(reviewerView(undated, true)).toContain('data-testid="set-posted-at"');
  });

  it("keeps the 7 days in the pay type hint", () => {
    expect(renderToStaticMarkup(createElement(PayTypeFields, { defaultType: "base_pay_cpm" }))).toContain("7 days after the post goes live");
  });
});
