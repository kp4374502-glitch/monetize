import { cn } from "@/lib/utils";

/**
 * The reference Discover page is built on per-campaign cover photography. The `campaigns` table has
 * no image column, so rather than ship grey placeholders or invent image URLs, every campaign gets
 * a STABLE generated brand plate derived from its id: the same campaign always renders the same
 * artwork, for every user, in every session.
 *
 * It's deliberately typographic rather than photo-imitating — a plate that looks intentional beats
 * a gradient pretending to be a photo. Swap in a real <Image> the moment a cover column exists; the
 * card's aspect ratio and layout don't change.
 */

/** FNV-1a: deterministic, so artwork never shifts between renders or servers. */
function hash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Warm, amber-anchored duotones so covers stay inside the brand's range but read distinctly. */
const PALETTES: ReadonlyArray<readonly [string, string]> = [
  ["#b4680f", "#1c0e03"],
  ["#8d3f14", "#170a05"],
  ["#6d6016", "#1a1604"],
  ["#a8501a", "#210c05"],
  ["#5c4a24", "#141004"],
  ["#c27c1a", "#2a1807"],
];

export function CoverArt({
  seed,
  label,
  className,
  size = "card",
}: {
  /** Stable per-campaign key — pass the campaign id. */
  seed: string;
  /** Brand name; its initials become the plate's monogram. */
  label: string;
  className?: string;
  /** Scales the monogram; the plate itself is sized by className. */
  size?: "card" | "hero";
}) {
  const h = hash(seed);
  const [from, to] = PALETTES[h % PALETTES.length];
  const angle = 115 + (h % 90);
  const bx = 25 + ((h >> 5) % 50);

  const initials =
    label
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "?";

  return (
    <div
      aria-hidden
      className={cn("relative overflow-hidden bg-black", className)}
      style={{ backgroundImage: `linear-gradient(${angle}deg, ${from} 0%, ${to} 70%)` }}
    >
      {/* Warm bloom, offset per campaign so no two plates sit identically. */}
      <div
        className="absolute inset-0"
        style={{ backgroundImage: `radial-gradient(55% 75% at ${bx}% 20%, #ffb43340, transparent 70%)` }}
      />
      {/* Fine diagonal rule texture — stops large plates reading as flat fills. */}
      <div
        className="absolute inset-0 opacity-[0.18]"
        style={{
          backgroundImage:
            "repeating-linear-gradient(135deg, #ffffff12 0px, #ffffff12 1px, transparent 1px, transparent 9px)",
        }}
      />
      <span
        className={cn(
          "absolute inset-0 flex items-center justify-center font-bold leading-none tracking-[-0.08em] text-white/[0.14]",
          size === "hero" ? "text-[9rem] sm:text-[11rem]" : "text-7xl",
        )}
      >
        <span className="select-none">{initials}</span>
      </span>
      {/* Scrim so the card body below reads as one continuous surface. */}
      <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
    </div>
  );
}

/**
 * A campaign's real 16:9 thumbnail when it has one, otherwise the generated plate above. Cropped from the
 * centre (the upload hint asks for the subject/face to be centred), lazy-loaded below the fold.
 */
export function CampaignCover({
  id,
  brandName,
  thumbnailUrl,
  className,
  size = "card",
  eager = false,
}: {
  id: string;
  brandName: string;
  thumbnailUrl: string | null;
  className?: string;
  size?: "card" | "hero";
  eager?: boolean;
}) {
  if (!thumbnailUrl) return <CoverArt seed={id} label={brandName} size={size} className={className} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- served by our own cached route, already sized 16:9
    <img
      src={thumbnailUrl}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      className={cn("block bg-white/[0.04] object-cover object-center", className)}
      data-testid="campaign-thumbnail"
    />
  );
}
