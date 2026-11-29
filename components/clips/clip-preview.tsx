import { ExternalLink } from "lucide-react";
import { PLATFORM_CODES, PLATFORM_LABELS } from "@/lib/campaigns/schemas";
import { effectiveViews } from "@/lib/clips/rules";
import { isHeicUrl } from "@/lib/clips/thumbnail";
import { cn } from "@/lib/utils";
import type { ClipRow } from "./clip-parts";
import { ThumbImage } from "./thumb-image";

/**
 * A post's LINK PREVIEW — deliberately not a video player.
 *
 * The post itself always stays on TikTok/Instagram/YouTube/X; this app never uploads, stores or
 * streams the video file. All we hold is the URL plus the metadata ScrapeCreators already returns
 * (`thumbnail_url`, `caption`, `views`, `likes`), so a preview costs one remote image and nothing
 * in storage or bandwidth. Clicking opens the original post in a new tab.
 *
 * The thumbnail is a third-party CDN URL, so it is a plain <img> (in ThumbImage) with
 * `referrerPolicy="no-referrer"` (matching the rest of the app) rather than next/image, which would
 * need every platform CDN added to remotePatterns. The platform tile sits BEHIND the image, and
 * ThumbImage removes itself when the image fails (404, expired link, hotlink block, HEIC), so the
 * tile shows instead of the browser's broken-image icon.
 */

const ASPECT = {
  // TikTok, Reels and Shorts are portrait; X and YouTube land closer to landscape, but a single
  // portrait frame keeps rows aligned and object-cover handles the rest.
  sm: "h-20 w-14",
  md: "h-28 w-20",
  lg: "h-36 w-24",
} as const;

export function ClipThumb({
  clip,
  size = "sm",
  className,
}: {
  clip: ClipRow;
  size?: keyof typeof ASPECT;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/5 text-xs font-semibold uppercase text-text-secondary ring-1 ring-subtle",
        ASPECT[size],
        className,
      )}
    >
      <span aria-hidden>{PLATFORM_CODES[clip.platform as keyof typeof PLATFORM_CODES] ?? clip.platform.slice(0, 2).toUpperCase()}</span>
      {/* A stored HEIC link (saved before the parser picked JPEG) can't render outside Safari: skip it
          and show the tile until the next refresh replaces it. */}
      {clip.thumbnailUrl && !isHeicUrl(clip.thumbnailUrl) && <ThumbImage src={clip.thumbnailUrl} />}
    </span>
  );
}

/** The thumbnail as a link to the original post, with a hover affordance. */
export function ClipThumbLink({
  clip,
  size = "md",
  className,
}: {
  clip: ClipRow;
  size?: keyof typeof ASPECT;
  className?: string;
}) {
  const platform = PLATFORM_LABELS[clip.platform as keyof typeof PLATFORM_LABELS] ?? clip.platform;
  return (
    <a
      href={clip.url}
      target="_blank"
      rel="noreferrer"
      title={`Open this post on ${platform}`}
      className={cn(
        "group relative shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-light/60",
        className,
      )}
      data-testid="clip-thumb-link"
    >
      <ClipThumb clip={clip} size={size} />
      <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/0 opacity-0 transition group-hover:bg-black/45 group-hover:opacity-100 motion-reduce:transition-none">
        <ExternalLink className="h-4 w-4 text-white" aria-hidden />
      </span>
    </a>
  );
}

/**
 * Platform chip, "Open post" link and the caption — the text half of a preview. Replaces printing
 * the raw URL, which told a reviewer nothing about the post and wrapped badly.
 */
export function ClipLinkLine({
  clip,
  showCaption = true,
  className,
}: {
  clip: ClipRow;
  showCaption?: boolean;
  className?: string;
}) {
  const platform = PLATFORM_LABELS[clip.platform as keyof typeof PLATFORM_LABELS] ?? clip.platform;
  return (
    <span className={cn("flex min-w-0 flex-col gap-1", className)}>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="rounded-full border border-subtle bg-white/5 px-2 py-0.5 text-[11px] font-semibold text-text-secondary">
          {platform}
        </span>
        {/* py-1.5 with an equal -my-1.5 gives the link a 32px-tall tap area without moving anything around it. */}
        <a
          href={clip.url}
          target="_blank"
          rel="noreferrer"
          className="-my-1.5 inline-flex min-h-8 items-center gap-1 py-1.5 text-gold-light underline-offset-2 hover:underline"
          data-testid="clip-open-post"
        >
          Open post
          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
        </a>
      </span>
      {showCaption && clip.caption && (
        <span className="line-clamp-2 text-sm text-text-secondary" title={clip.caption}>
          {clip.caption}
        </span>
      )}
    </span>
  );
}

/**
 * Thumbnail + caption + stats, the whole card linking out to the original post. Use this anywhere a
 * reviewer needs to see WHAT was posted before acting on it — the review queue, payouts, history.
 */
export function ClipPreview({
  clip,
  size = "md",
  showCaption = true,
  className,
  children,
}: {
  clip: ClipRow;
  size?: keyof typeof ASPECT;
  /** Off in dense tables, where the caption would wrap the row. */
  showCaption?: boolean;
  className?: string;
  /** Extra meta rendered under the stats line (badges, payout, actions). */
  children?: React.ReactNode;
}) {
  const views = effectiveViews(clip);
  return (
    <div className={cn("flex min-w-0 items-start gap-3", className)}>
      <ClipThumbLink clip={clip} size={size} />

      <div className="min-w-0 flex-1 space-y-1">
        <ClipLinkLine clip={clip} showCaption={showCaption} />

        <p className="text-sm text-text-secondary">
          <span className="font-semibold text-text-primary">{views.toLocaleString("en-US")}</span> views
          {clip.manualViews !== null && <span className="ml-1 text-xs text-gold-light">(manual)</span>} ·{" "}
          <span className="font-semibold text-text-primary">{clip.likes.toLocaleString("en-US")}</span> likes
        </p>

        {children}
      </div>
    </div>
  );
}
