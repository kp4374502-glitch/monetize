import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * The product rule: a post is shown as a LINK PREVIEW, never played or stored here. Video files are
 * expensive to host and the post already lives on its platform, so these assertions guard the shape
 * of every clip surface rather than any one component's markup.
 */
const read = (p: string) => readFileSync(p, "utf8");

const CLIP_SURFACES = [
  "components/clips/clip-preview.tsx",
  "components/clips/clip-parts.tsx",
  "components/clips/review-queue.tsx",
  "components/clips/clip-history-browser.tsx",
  "components/clips/clip-history.tsx",
  "components/clips/creator-clips.tsx",
  "components/clips/brand-feed.tsx",
  "app/payouts/page.tsx",
];

describe("clips are links with previews, never embedded media", () => {
  it("no clip surface embeds a player or an iframe", () => {
    for (const f of CLIP_SURFACES) {
      const src = read(f);
      expect(src, `${f} must not embed a <video> player`).not.toMatch(/<video[\s>]/);
      expect(src, `${f} must not embed an <iframe>`).not.toMatch(/<iframe[\s>]/);
      expect(src, `${f} must not embed <source>`).not.toMatch(/<source[\s>]/);
    }
  });

  it("no clip surface offers a video file upload", () => {
    for (const f of CLIP_SURFACES) {
      expect(read(f), `${f} must not accept video uploads`).not.toMatch(/type="file"|accept="video/);
    }
  });

  it("the preview opens the original post in a new tab, safely", () => {
    const src = read("components/clips/clip-preview.tsx");
    expect(src).toContain('target="_blank"');
    expect(src).toContain('rel="noreferrer"');
    // Third-party CDN thumbnails must not leak the app's URLs as a referrer.
    expect(src).toContain('referrerPolicy="no-referrer"');
  });

  it("falls back to a platform tile when a thumbnail is missing or fails to load", () => {
    const src = read("components/clips/clip-preview.tsx");
    // The tile is always rendered; the image sits on top of it, so a broken image degrades to it.
    expect(src).toContain("PLATFORM_CODES");
    expect(src).toMatch(/absolute inset-0 h-full w-full object-cover/);
  });
});

describe("funding a campaign", () => {
  it("the funding step's action reads 'Get Live'", () => {
    const src = read("components/new-campaign-form.tsx");
    expect(src).toContain("Get Live");
    expect(src).toContain("Fund the campaign");
    expect(src).not.toContain("Create campaign");
  });
});
