import { describe, expect, it } from "vitest";
import { isHeicUrl, pickBrowserSafeImage } from "@/lib/clips/thumbnail";
import { parse } from "@/lib/scrapecreators";

// Shape of a real TikTok cover url_list (Nov 2026): the same signed path, HEIC first, JPEG second.
const HEIC = "https://p16-common-sign.tiktokcdn-us.com/tos-useast5-p-0068-tx/abc~tplv-photomode-image-cover:640:0:q72.heic?dr=9616&x-expires=1797000000&x-signature=AAA";
const JPEG = "https://p16-common-sign.tiktokcdn-us.com/tos-useast5-p-0068-tx/abc~tplv-photomode-image-cover:640:0:q72.jpeg?dr=9616&x-expires=1797000000&x-signature=BBB";

describe("isHeicUrl", () => {
  it("reads the path extension, ignoring the query string", () => {
    expect(isHeicUrl(HEIC)).toBe(true);
    expect(isHeicUrl(JPEG)).toBe(false);
    expect(isHeicUrl("https://cdn.example/a.HEIF?x=1.jpeg")).toBe(true);
    expect(isHeicUrl("https://cdn.example/a.jpeg?format=heic")).toBe(false);
  });

  it("is false for a URL with no extension", () => {
    expect(isHeicUrl("https://scontent.cdninstagram.com/v/t51/123_n")).toBe(false);
  });
});

describe("pickBrowserSafeImage", () => {
  it("takes the JPEG over the HEIC, whatever the order", () => {
    expect(pickBrowserSafeImage([HEIC, JPEG])).toBe(JPEG);
    expect(pickBrowserSafeImage([JPEG, HEIC])).toBe(JPEG);
  });

  it("falls back to the first non-HEIC URL when none has a known image extension", () => {
    const plain = "https://cdn.example/cover?id=1";
    expect(pickBrowserSafeImage([HEIC, plain])).toBe(plain);
  });

  it("is null for a HEIC-only list, an empty list, or something that isn't a list", () => {
    expect(pickBrowserSafeImage([HEIC])).toBeNull();
    expect(pickBrowserSafeImage([])).toBeNull();
    expect(pickBrowserSafeImage(undefined)).toBeNull();
    expect(pickBrowserSafeImage("https://cdn.example/a.jpeg")).toBeNull();
    expect(pickBrowserSafeImage([null, 3, ""])).toBeNull();
  });
});

describe("TikTok thumbnail parsing", () => {
  const body = (urlList: unknown) => ({ aweme_detail: { statistics: { play_count: 1, digg_count: 1 }, video: { cover: { url_list: urlList } } } });

  it("stores the JPEG cover, not url_list[0] (the HEIC, which only Safari can show)", () => {
    expect(parse("tiktok", body([HEIC, JPEG])).thumbnailUrl).toBe(JPEG);
  });

  it("stores no thumbnail rather than a HEIC one", () => {
    expect(parse("tiktok", body([HEIC])).thumbnailUrl).toBeNull();
    expect(parse("tiktok", body(undefined)).thumbnailUrl).toBeNull();
  });
});
