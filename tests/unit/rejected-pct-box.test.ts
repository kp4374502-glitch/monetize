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

import { ClipHistory } from "@/components/clips/clip-history";
import { ClipHistoryBrowser } from "@/components/clips/clip-history-browser";
import type { ClipRow } from "@/components/clips/clip-parts";

const campaignId = "22222222-2222-2222-2222-222222222222";
const rejected = (over: Partial<ClipRow> = {}) =>
  ({
    id: "11111111-1111-1111-1111-111111111111",
    campaignId,
    creatorUserId: "creator",
    platform: "tiktok",
    url: "https://www.tiktok.com/@u/video/1",
    thumbnailUrl: null,
    caption: null,
    views: 71,
    manualViews: null,
    likes: 1,
    lastRefreshedAt: new Date(),
    submittedAt: new Date(),
    postedAt: new Date(),
    status: "rejected",
    rejectionReason: "Video not available",
    qualifyingAudiencePct: null,
    videoProofUrl: "https://youtu.be/abcdefghijk",
    analyticsScreenshotPathname: null,
    analyticsUnlockedEarlyAt: null,
    cpm: null,
    earnings: null,
    payout: null,
    paidStatus: "unpaid",
    basePayStatus: "rejected",
    basePayAmount: null,
    basePayPaidStatus: "unpaid",
    clipApproved: true,
    isVideo: true,
    ...over,
  }) as unknown as ClipRow;

type Opts = { singleProof?: boolean; admin?: boolean };

/** The Dashboard (/history) rows. */
const dashboard = (clip: ClipRow, { singleProof = true, admin = true }: Opts = {}) =>
  renderToStaticMarkup(
    createElement(ClipHistoryBrowser, {
      campaignId,
      basePath: `/campaigns/${campaignId}/history`,
      status: "rejected",
      from: "",
      to: "",
      summary: { total: 1, awaitingAnalytics: 0, pending: 0, approved: 0, rejected: 1, paid: 0, totalViews: 71, approvedViews: 0, paidAmount: "0.00", owedAmount: "0.00" },
      rows: [{ clip, creatorUsername: "someone", postNumber: 78, creatorPostNumber: 1 }],
      showCreator: true,
      canReview: true,
      canClipApprove: admin,
      canReverseRejection: admin,
      requireAnalyticsWait: false,
      singleProof,
    }),
  );

/** The Rejected list on the campaign page. */
const campaignPage = (clip: ClipRow, { singleProof = true, admin = true }: Opts = {}) =>
  renderToStaticMarkup(
    createElement(ClipHistory, {
      campaignId,
      history: {
        paid: [],
        rejected: [{ clip, creatorUsername: "someone", rejectedBy: "owner", postNumber: 78, creatorPostNumber: 1 }],
        totals: { paid: "0.00", owed: "0.00", basePaid: "0.00", baseOwed: "0.00", views: 71 },
      },
      canReverseRejection: admin,
      singleProof,
    }),
  );

describe.each([
  ["Dashboard", dashboard],
  ["campaign page", campaignPage],
])("tier-1 %% box on a rejected post (%s)", (_name, view) => {
  it("is offered to an Admin/Owner on a Base pay + CPM post with proof, with the proof to read it from", () => {
    const html = view(rejected());
    expect(html).toContain('name="pct"');
    expect(html).toContain("Tier-1 audience %");
    expect(html).toContain('data-testid="proof-video-link"');
    // Save the % first, then reverse the rejection.
    expect(html.indexOf('name="pct"')).toBeLessThan(html.indexOf('data-testid="reverse-rejection"'));
  });

  it("is not offered without proof, to a Mod, once the post is paid, or on a campaign without single proof", () => {
    expect(view(rejected({ videoProofUrl: null }))).not.toContain('name="pct"');
    expect(view(rejected(), { admin: false })).not.toContain('name="pct"');
    expect(view(rejected({ paidStatus: "paid" }))).not.toContain('name="pct"');
    expect(view(rejected(), { singleProof: false })).not.toContain('name="pct"');
  });
});
