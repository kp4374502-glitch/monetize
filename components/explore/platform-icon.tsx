import { PLATFORM_LABELS, PLATFORMS } from "@/lib/campaigns/schemas";
import { cn } from "@/lib/utils";

type Platform = (typeof PLATFORMS)[number];

/**
 * The reference clusters small round platform marks on each card. lucide dropped its brand icons,
 * and hand-redrawing the platforms' logos isn't something to ship, so these are short code chips
 * with the full platform name exposed to screen readers and on hover.
 */
const CODES: Record<Platform, string> = { tiktok: "TT", instagram: "IG", youtube: "YT", x: "X" };

export function PlatformIcons({
  platforms,
  className,
  size = "md",
}: {
  platforms: string[];
  className?: string;
  size?: "sm" | "md";
}) {
  const visible = platforms.filter((p): p is Platform => p in CODES);
  if (visible.length === 0) return null;

  return (
    <div className={cn("flex items-center gap-1", className)}>
      {visible.map((p) => (
        <span
          key={p}
          title={PLATFORM_LABELS[p]}
          className={cn(
            "flex items-center justify-center rounded-full border border-white/10 bg-white/[0.06] font-semibold text-text-secondary",
            size === "sm" ? "h-5 w-5 text-[9px]" : "h-6 w-6 text-[10px]",
          )}
        >
          <span aria-hidden>{CODES[p]}</span>
          <span className="sr-only">{PLATFORM_LABELS[p]}</span>
        </span>
      ))}
    </div>
  );
}
