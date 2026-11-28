"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * A horizontally scrolling shelf of cards with the reference's prev/next controls.
 *
 * Native overflow scrolling does the work (so touch, trackpad and keyboard all behave), and the
 * buttons just nudge it by roughly one viewport. Arrows disable at each end and hide entirely when
 * everything already fits.
 */
export function CarouselRow({
  title,
  subtitle,
  seeAllHref,
  seeAllLabel = "See all",
  children,
  className,
  headerClassName,
  titleSlot,
}: {
  title?: string;
  subtitle?: string;
  seeAllHref?: string;
  seeAllLabel?: string;
  children: React.ReactNode;
  className?: string;
  headerClassName?: string;
  /** Replaces the plain text title, for themed shelves that render their own artwork. */
  titleSlot?: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(true);

  const sync = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setAtStart(el.scrollLeft <= 1);
    // 1px of slack: sub-pixel widths otherwise leave "next" enabled forever.
    setAtEnd(el.scrollLeft >= max - 1);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", sync);
      ro.disconnect();
    };
  }, [sync]);

  const nudge = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: reduce ? "auto" : "smooth" });
  };

  const hideControls = atStart && atEnd;

  return (
    <section className={cn("min-w-0", className)}>
      <div className={cn("mb-3 flex items-end justify-between gap-3", headerClassName)}>
        <div className="min-w-0">
          {titleSlot ?? (
            title && <h2 className="truncate text-lg font-medium tracking-[-0.03em]">{title}</h2>
          )}
          {subtitle && <p className="mt-0.5 truncate text-sm text-text-secondary">{subtitle}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {seeAllHref && (
            <Link
              href={seeAllHref}
              className="rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-xs font-semibold transition hover:border-gold-border/50 hover:bg-white/10"
            >
              {seeAllLabel}
            </Link>
          )}
          {!hideControls && (
            <div className="hidden items-center gap-1.5 sm:flex">
              <button
                type="button"
                onClick={() => nudge(-1)}
                disabled={atStart}
                aria-label="Scroll back"
                className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] transition hover:border-gold-border/50 hover:bg-white/10 disabled:pointer-events-none disabled:opacity-30"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => nudge(1)}
                disabled={atEnd}
                aria-label="Scroll forward"
                className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] transition hover:border-gold-border/50 hover:bg-white/10 disabled:pointer-events-none disabled:opacity-30"
              >
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          )}
        </div>
      </div>

      <div
        ref={ref}
        className="-mx-1 flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth px-1 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
    </section>
  );
}

/** One slot in a CarouselRow: fixed, responsive width so cards never collapse mid-scroll. */
export function CarouselItem({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex w-[260px] shrink-0 snap-start sm:w-[280px] lg:w-[300px]", className)}>{children}</div>
  );
}
