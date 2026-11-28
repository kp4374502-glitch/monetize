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
  "components/clips/thumb-image.tsx",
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
    expect(read("components/clips/thumb-image.tsx")).toContain('referrerPolicy="no-referrer"');
  });

  it("falls back to a platform tile when a thumbnail is missing or fails to load", () => {
    const src = read("components/clips/clip-preview.tsx");
    // The tile is always rendered; the image sits on top of it.
    expect(src).toContain("PLATFORM_CODES");
    // A stored HEIC link is never rendered (only Safari can decode it).
    expect(src).toMatch(/!isHeicUrl\(clip\.thumbnailUrl\)/);
    // A failed image removes itself, so the browser's broken-image icon never covers the tile —
    // including one that failed before hydration.
    const img = read("components/clips/thumb-image.tsx");
    expect(img).toMatch(/absolute inset-0 h-full w-full object-cover/);
    expect(img).toMatch(/onError=\{\(\) => setFailed\(true\)\}/);
    expect(img).toMatch(/complete && img\.naturalWidth === 0/);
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
