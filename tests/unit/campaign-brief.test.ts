import { describe, expect, it } from "vitest";
import { campaignBriefSchema } from "@/lib/campaigns/schemas";
import { checkThumbnail, checkThumbnailDimensions, readImageInfo, thumbnailUrl } from "@/lib/campaigns/thumbnail";

import { jpeg, png, webpVp8x } from "../fixtures-images";

describe("readImageInfo — size and type from the file's own bytes", () => {
  it("reads PNG, JPEG and WebP headers", () => {
    expect(readImageInfo(png(1920, 1080))).toEqual({ type: "png", width: 1920, height: 1080 });
    expect(readImageInfo(jpeg(1280, 720))).toEqual({ type: "jpeg", width: 1280, height: 720 });
    expect(readImageInfo(webpVp8x(3840, 2160))).toEqual({ type: "webp", width: 3840, height: 2160 });
  });
  it("rejects anything else, whatever it's called", () => {
    expect(readImageInfo(new TextEncoder().encode("GIF89a........................"))).toBeNull();
    expect(readImageInfo(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(readImageInfo(new Uint8Array([0xff, 0xd8, 0x00]))).toBeNull(); // truncated JPEG
  });
});

describe("thumbnail rules: 16:9, at least 1280×720, JPG/PNG/WebP, 4 MB", () => {
  it("accepts 1920×1080 (recommended), 1280×720 (minimum) and bigger 16:9", () => {
    expect(checkThumbnail(png(1920, 1080))).toMatchObject({ ok: true, contentType: "image/png", extension: "png" });
    expect(checkThumbnail(jpeg(1280, 720))).toMatchObject({ ok: true, contentType: "image/jpeg", extension: "jpg" });
    expect(checkThumbnail(webpVp8x(2560, 1440))).toMatchObject({ ok: true, contentType: "image/webp" });
    expect(checkThumbnailDimensions(1366, 768)).toBeNull(); // 1.7786 — within 2% of 16:9
  });
  it("refuses anything smaller than 1280×720", () => {
    expect(checkThumbnail(png(1279, 720))).toMatchObject({ ok: false, error: expect.stringMatching(/at least 1280×720/) });
    expect(checkThumbnail(png(1024, 576))).toMatchObject({ ok: false });
  });
  it("refuses other ratios: 16:10, square, portrait", () => {
    for (const [w, h] of [[1920, 1200], [2000, 2000], [1440, 2560]]) {
      expect(checkThumbnail(png(w, h))).toMatchObject({ ok: false, error: expect.stringMatching(/16:9/) });
    }
  });
  it("refuses empty, oversized and non-image files", () => {
    expect(checkThumbnail(new Uint8Array())).toMatchObject({ ok: false, error: "Add a campaign thumbnail." });
    expect(checkThumbnail(png(1920, 1080, 4 * 1024 * 1024))).toMatchObject({ ok: false, error: expect.stringMatching(/4 MB/) });
    expect(checkThumbnail(new TextEncoder().encode("not an image at all, just text bytes"))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/JPG, PNG or WebP/),
    });
  });
  it("builds a cache-busting public URL only when there is a thumbnail", () => {
    expect(thumbnailUrl("c1", "campaign-thumbnails/abc-123.png")).toBe("/api/campaign-thumbnail/c1?v=abc-123");
    expect(thumbnailUrl("c1", null)).toBeNull();
  });
});

describe("campaign brief: description + 1 to 4 reference links", () => {
  const ok = { description: "Post a clip", referenceLinks: ["https://docs.google.com/x"] };
  it("accepts a description and 1-4 https links", () => {
    expect(campaignBriefSchema.parse(ok)).toEqual(ok);
    const four = ["https://a.com", "https://drive.google.com/b", "https://youtu.be/c", "http://d.com/e.png"];
    expect(campaignBriefSchema.parse({ ...ok, referenceLinks: four }).referenceLinks).toEqual(four);
  });
  it("requires a description", () => {
    expect(() => campaignBriefSchema.parse({ ...ok, description: "   " })).toThrow(/Description is required/);
  });
  it("requires at least one link, and blank boxes don't count", () => {
    expect(() => campaignBriefSchema.parse({ ...ok, referenceLinks: [] })).toThrow(/at least one reference link/);
    expect(() => campaignBriefSchema.parse({ ...ok, referenceLinks: ["", "  "] })).toThrow(/at least one reference link/);
    expect(campaignBriefSchema.parse({ ...ok, referenceLinks: ["", "https://a.com", ""] }).referenceLinks).toEqual(["https://a.com"]);
  });
  it("allows at most 4 links", () => {
    const five = Array.from({ length: 5 }, (_, i) => `https://a.com/${i}`);
    expect(() => campaignBriefSchema.parse({ ...ok, referenceLinks: five })).toThrow(/at most 4/);
  });
  it("only takes real web links (no javascript:, no bare text)", () => {
    for (const bad of ["javascript:alert(1)", "docs.google.com/x", "ftp://a.com/f", "not a link"]) {
      expect(() => campaignBriefSchema.parse({ ...ok, referenceLinks: [bad] })).toThrow(/https:\/\//);
    }
  });
});
