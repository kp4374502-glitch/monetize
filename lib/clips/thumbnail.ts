/**
 * Thumbnail URL helpers shared by the ScrapeCreators parser (which picks the URL to store) and the
 * clip preview (which decides whether a stored URL is worth rendering at all).
 *
 * Why this exists: TikTok's `video.cover.url_list` holds the SAME cover in two formats, HEIC first
 * and JPEG second (confirmed live, Nov 2026: `...~tplv-photomode-image-cover:640:0:q72.heic` served as
 * `image/heic`, then the identical path ending `.jpeg` served as `image/jpeg`). Only Safari can
 * display HEIC; Chrome, Edge and Firefox show a broken image. So never store or render a HEIC URL.
 *
 * The URLs are signed per path, so a stored `.heic` link can't be fixed by rewriting its extension —
 * it is replaced the next time the clip is refreshed (refreshClipRow always refetches).
 */

/** Path extension of a URL, lower-cased, ignoring the query string. "" if there isn't one. */
function extensionOf(url: string): string {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url.split(/[?#]/)[0] ?? "";
  }
  const m = /\.([a-z0-9]+)$/i.exec(path);
  return m ? m[1].toLowerCase() : "";
}

/** HEIC/HEIF: an image format most browsers can't display. */
export function isHeicUrl(url: string): boolean {
  const ext = extensionOf(url);
  return ext === "heic" || ext === "heif";
}

const BROWSER_SAFE = new Set(["jpeg", "jpg", "png", "webp", "gif", "avif"]);

/**
 * From a list of URLs for the same image, the one every browser can display: an explicitly
 * browser-safe format first, else the first URL that at least isn't HEIC. Null when the list is empty
 * or HEIC-only, so the preview shows its platform tile instead of a broken image.
 */
export function pickBrowserSafeImage(urls: unknown): string | null {
  if (!Array.isArray(urls)) return null;
  const candidates = urls.filter((u): u is string => typeof u === "string" && u.length > 0);
  return (
    candidates.find((u) => BROWSER_SAFE.has(extensionOf(u))) ??
    candidates.find((u) => !isHeicUrl(u)) ??
    null
  );
}
