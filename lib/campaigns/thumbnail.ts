/**
 * Campaign thumbnails: the 16:9 image shown on Discover and campaign cards, the Join screen and the
 * campaign page. Rules (from the product owner, Nov 2026):
 *   - 16:9, 1920x1080 recommended, 1280x720 minimum; subject/face centred (cards crop from the centre).
 *   - JPG, PNG or WebP. Max 4 MB: Vercel refuses request bodies over 4.5 MB, so anything bigger would
 *     fail before it ever reached this check.
 * Pure (no I/O) so it runs the same in the browser preview, the server action and unit tests. The type
 * and size are read from the file's own bytes — never trusted from its name or the browser's MIME type.
 */

export const THUMBNAIL_MIN_WIDTH = 1280;
export const THUMBNAIL_MIN_HEIGHT = 720;
export const THUMBNAIL_MAX_BYTES = 4 * 1024 * 1024;
/** 16:9 within 2%: 1920x1080 and 1280x720 pass; 1920x1200 (16:10) and 1080x1080 don't. */
export const THUMBNAIL_RATIO = 16 / 9;
export const THUMBNAIL_RATIO_TOLERANCE = 0.02;

export const THUMBNAIL_HINT =
  "Ratio 16:9, 1920×1080 recommended (1280×720 minimum) - shown on Discover and campaign cards. The subject/face should be positioned in the center.";

type ImageType = "jpeg" | "png" | "webp";
export type ImageInfo = { type: ImageType; width: number; height: number };

const CONTENT_TYPES: Record<ImageType, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const EXTENSIONS: Record<ImageType, string> = { jpeg: "jpg", png: "png", webp: "webp" };

const u16be = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u16le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u24le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
const u32be = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

/** Width/height/type from the file header, or null if it isn't a JPG, PNG or WebP we can read. */
export function readImageInfo(b: Uint8Array): ImageInfo | null {
  // PNG: 8-byte signature, then the IHDR chunk with width/height as big-endian u32.
  if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG" && ascii(b, 12, 4) === "IHDR") {
    return { type: "png", width: u32be(b, 16), height: u32be(b, 20) };
  }
  // JPEG: walk the marker segments to the first Start-Of-Frame.
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) return null;
      const marker = b[o + 1];
      if (marker === 0xff) {
        o += 1; // fill byte
        continue;
      }
      const len = u16be(b, o + 2);
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) return { type: "jpeg", height: u16be(b, o + 5), width: u16be(b, o + 7) };
      if (len < 2) return null;
      o += 2 + len;
    }
    return null;
  }
  // WebP: RIFF....WEBP then a VP8 (lossy), VP8L (lossless) or VP8X (extended) chunk.
  if (b.length >= 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const chunk = ascii(b, 12, 4);
    if (chunk === "VP8 ") return { type: "webp", width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
    if (chunk === "VP8L") {
      const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
      return { type: "webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8X") return { type: "webp", width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  }
  return null;
}

/** Same rule for a size already known (the browser preview uses this with naturalWidth/Height). */
export function checkThumbnailDimensions(width: number, height: number): string | null {
  if (width < THUMBNAIL_MIN_WIDTH || height < THUMBNAIL_MIN_HEIGHT) {
    return `The thumbnail is ${width}×${height}. It must be at least ${THUMBNAIL_MIN_WIDTH}×${THUMBNAIL_MIN_HEIGHT} (1920×1080 recommended).`;
  }
  if (Math.abs(width / height - THUMBNAIL_RATIO) / THUMBNAIL_RATIO > THUMBNAIL_RATIO_TOLERANCE) {
    return `The thumbnail is ${width}×${height}, which isn't 16:9. Crop it to 16:9 (e.g. 1920×1080).`;
  }
  return null;
}

export type ThumbnailCheck =
  | { ok: true; info: ImageInfo; contentType: string; extension: string }
  | { ok: false; error: string };

export function checkThumbnail(bytes: Uint8Array): ThumbnailCheck {
  if (bytes.length === 0) return { ok: false, error: "Add a campaign thumbnail." };
  if (bytes.length > THUMBNAIL_MAX_BYTES) return { ok: false, error: "The thumbnail must be 4 MB or smaller." };
  const info = readImageInfo(bytes);
  if (!info) return { ok: false, error: "The thumbnail must be a JPG, PNG or WebP image." };
  const sizeError = checkThumbnailDimensions(info.width, info.height);
  if (sizeError) return { ok: false, error: sizeError };
  return { ok: true, info, contentType: CONTENT_TYPES[info.type], extension: EXTENSIONS[info.type] };
}

/**
 * Public URL for a campaign's thumbnail, or null if it has none. The `v` param changes whenever the image
 * is replaced (it's the blob's random file name), so browsers and the CDN can cache each version forever.
 */
export function thumbnailUrl(campaignId: string, thumbnailPath: string | null): string | null {
  if (!thumbnailPath) return null;
  const v = thumbnailPath.split("/").pop()?.split(".")[0] ?? "1";
  return `/api/campaign-thumbnail/${campaignId}?v=${encodeURIComponent(v)}`;
}
