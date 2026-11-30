import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * Phone/tablet fixes from the Nov 2026 QA pass: carousel arrows and 24px+ dot tap targets, a 32px tap
 * height on "Open post", and a command bar that no longer floats over the first shelf below 1024px.
 */
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => createElement("a", { href, ...rest }, children),
}));

import { HeroCarousel } from "@/components/explore/hero-carousel";
import { CommandBar } from "@/components/explore/command-bar";
import { ClipLinkLine } from "@/components/clips/clip-preview";
import type { DiscoverCampaign } from "@/lib/campaigns/service";
import type { ClipRow } from "@/components/clips/clip-parts";

const campaign = (id: string, name: string): DiscoverCampaign => ({
  id,
  name,
  brandName: "Acme",
  eligiblePlatforms: ["tiktok"],
  joined: false,
  creatorCount: 3,
  thumbnailUrl: null,
  payoutType: "cpm",
  basePayAmount: null,
  rate: 1,
  maxPayPerPost: 100,
  viewMinimum: 1000,
  requireAnalyticsProof: true,
  budget: 1000,
  spent: 0,
  remaining: 1000,
  progress: 0,
  createdAt: new Date("2026-11-20T00:00:00Z"),
});

const hero = (n: number) =>
  renderToStaticMarkup(
    createElement(HeroCarousel, { campaigns: Array.from({ length: n }, (_, i) => campaign(`c${i}`, `Campaign ${i}`)) }),
  );

describe("Explore hero carousel controls", () => {
  it("has previous/next buttons when there is more than one slide", () => {
    const html = hero(3);
    expect(html).toContain('aria-label="Previous slide"');
    expect(html).toContain('aria-label="Next slide"');
  });

  it("shows no arrows and no dots for a single slide", () => {
    const html = hero(1);
    expect(html).not.toContain("Previous slide");
    expect(html).not.toContain("Next slide");
    expect(html).not.toContain("Go to slide");
  });

  it("gives every dot a 24px+ tap target while the visible dot stays small", () => {
    const html = hero(3);
    const dots = [...html.matchAll(/<button[^>]*aria-label="Go to slide \d"[^>]*class="([^"]*)"[^>]*><span class="([^"]*)"/g)];
    expect(dots).toHaveLength(3);
    for (const [, button, dot] of dots) {
      expect(button).toMatch(/\bh-7\b/); // 28px tall
      expect(button).toMatch(/\bmin-w-6\b/); // at least 24px wide
      expect(dot).toMatch(/\bh-1\.5\b/); // the visible dot is still 6px
    }
  });

  it("arrows are 28px tap targets", () => {
    const html = hero(2);
    for (const label of ["Previous slide", "Next slide"]) {
      const cls = new RegExp(`aria-label="${label}"[^>]*class="([^"]*)"`).exec(html)?.[1] ?? "";
      expect(cls).toMatch(/\bh-7\b/);
      expect(cls).toMatch(/\bw-7\b/);
    }
  });
});

describe("Explore command bar", () => {
  it("floats at the bottom only from lg; below that it sits in the page flow", () => {
    const html = renderToStaticMarkup(createElement(CommandBar, { value: "", onChange: () => {} }));
    const outer = /<div class="([^"]*)" data-testid="explore-command-bar"/.exec(html)?.[1] ?? "";
    const classes = outer.split(/\s+/);
    expect(classes).toContain("lg:fixed");
    expect(classes).toContain("lg:bottom-0");
    expect(classes).not.toContain("fixed");
  });
});

describe("form boxes fit a 360px phone", () => {
  // A fixed 224px+ minimum width next to a thumbnail overflowed 360px screens (review queue, inline
  // reject, edit reason, the creator's link and proof boxes). Those minimums now apply from sm only.
  const FILES = [
    "components/clips/review-queue.tsx",
    "components/clips/clip-parts.tsx",
    "components/clips/creator-clips.tsx",
  ];
  it("no bare min-w-56/64/72 (only sm: and up)", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of FILES) {
      const src = readFileSync(f, "utf8");
      expect(src, `${f} has a phone-width minimum`).not.toMatch(/(?<![:\w-])min-w-(56|64|72)\b/);
    }
  });
});

describe('"Open post" link', () => {
  it("has a 32px tap height without changing the row it sits in", () => {
    const clip = {
      id: "11111111-1111-1111-1111-111111111111",
      platform: "tiktok",
      url: "https://www.tiktok.com/@u/video/1",
      caption: null,
    } as unknown as ClipRow;
    const html = renderToStaticMarkup(createElement(ClipLinkLine, { clip }));
    const cls = /<a [^>]*class="([^"]*)"[^>]*data-testid="clip-open-post"/.exec(html)?.[1] ?? "";
    expect(cls.split(/\s+/)).toEqual(expect.arrayContaining(["min-h-8", "py-1.5", "-my-1.5"]));
  });
});
