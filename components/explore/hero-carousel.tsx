"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { DiscoverCampaign } from "@/lib/campaigns/service";
import { cn } from "@/lib/utils";
import { CampaignCover } from "./cover-art";
import { PlatformIcons } from "./platform-icon";
import { compactMoney, rateLabel } from "./format";
import { BASE_PAY_SET_BY_TEAM } from "@/lib/clips/rules";

const AUTO_ADVANCE_MS = 7000;

const ARROW =
  "flex h-7 w-7 items-center justify-center rounded-full text-white/80 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-light/60";

/**
 * The featured strip at the top of Discover: one slide per highlighted campaign, with the
 * reference's pagination dots (active dot widens into a pill) and the neighbouring slides peeking
 * in at the edges.
 *
 * Scroll position is the single source of truth — the dots read from it and write to it — so
 * dragging, clicking a dot and the auto-advance timer can never disagree.
 */
export function HeroCarousel({ campaigns }: { campaigns: DiscoverCampaign[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);

  const sync = useCallback(() => {
    const el = ref.current;
    if (!el || el.clientWidth === 0) return;
    setActive(Math.round(el.scrollLeft / el.clientWidth));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.addEventListener("scroll", sync, { passive: true });
    return () => el.removeEventListener("scroll", sync);
  }, [sync]);

  const goTo = useCallback((i: number, smooth = true) => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: i * el.clientWidth, behavior: smooth && !reduce ? "smooth" : "auto" });
  }, []);

  // Auto-advance, but never while the viewer is interacting or the tab is hidden.
  useEffect(() => {
    if (paused || campaigns.length < 2) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      setActive((cur) => {
        const next = (cur + 1) % campaigns.length;
        goTo(next);
        return next;
      });
    }, AUTO_ADVANCE_MS);
    return () => clearInterval(t);
  }, [paused, campaigns.length, goTo]);

  if (campaigns.length === 0) return null;

  return (
    <div
      className="relative"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div
        ref={ref}
        data-testid="explore-hero"
        className="flex snap-x snap-mandatory overflow-x-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {campaigns.map((c, i) => (
          <div key={c.id} className="w-full shrink-0 snap-center px-0.5" aria-hidden={i !== active}>
            <HeroSlide campaign={c} />
          </div>
        ))}
      </div>

      {campaigns.length > 1 && (
        // Prev / dots / next share one pill in the top corner, clear of the slide's text at every width.
        // Each control is a 24px+ tap target; the visible dot inside stays the reference's small dot/pill.
        <div className="absolute right-3 top-3 flex items-center rounded-full bg-black/50 px-0.5 backdrop-blur-sm sm:right-5 sm:top-5">
          <button
            type="button"
            onClick={() => goTo((active - 1 + campaigns.length) % campaigns.length)}
            aria-label="Previous slide"
            data-testid="hero-prev"
            className={ARROW}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
          {campaigns.map((c, i) => (
            <button
              key={c.id}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`Go to slide ${i + 1}`}
              aria-current={i === active}
              className="group flex h-7 min-w-6 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-light/60"
            >
              <span
                className={cn(
                  "block h-1.5 rounded-full transition-all duration-300 motion-reduce:transition-none",
                  i === active ? "w-5 bg-white" : "w-1.5 bg-white/40 group-hover:bg-white/70",
                )}
              />
            </button>
          ))}
          <button
            type="button"
            onClick={() => goTo((active + 1) % campaigns.length)}
            aria-label="Next slide"
            data-testid="hero-next"
            className={ARROW}
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}

function HeroSlide({ campaign }: { campaign: DiscoverCampaign }) {
  const { id, name, brandName, eligiblePlatforms, rate, remaining, joined, thumbnailUrl } = campaign;
  return (
    <div className="relative overflow-hidden rounded-[22px] border border-white/[0.08]">
      <CampaignCover id={id} brandName={brandName} thumbnailUrl={thumbnailUrl} size="hero" eager className="h-[260px] w-full sm:h-[300px]" />
      <div className="absolute inset-0 bg-gradient-to-t from-black via-black/55 to-transparent" />

      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-3 p-5 sm:flex-row sm:items-end sm:justify-between sm:p-7">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-gold-light text-[11px] font-bold text-black">
              {brandName.trim().charAt(0).toUpperCase()}
            </span>
            <span className="truncate text-sm font-semibold">{brandName}</span>
            {joined && (
              <span className="rounded-full border border-gold-border/50 px-2 py-0.5 text-[11px] font-semibold text-gold-light">
                Joined
              </span>
            )}
          </div>

          <h2 className="mt-2 max-w-xl text-2xl font-medium leading-tight tracking-[-0.045em] sm:text-3xl">{name}</h2>

          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-text-secondary">
            <PlatformIcons platforms={eligiblePlatforms} />
            <span className="text-text-primary">
              {campaign.payoutType !== "cpm" && (
                <>
                  {campaign.basePayAmount == null ? (
                    <span className="font-semibold text-gold-light">{BASE_PAY_SET_BY_TEAM}</span>
                  ) : (
                    <>
                      <span className="font-semibold text-gold-light">{compactMoney(campaign.basePayAmount)}</span>/post
                    </>
                  )}
                  {campaign.payoutType === "base_pay_cpm" && " + "}
                </>
              )}
              {campaign.payoutType !== "base_pay" && (
                <>
                  <span className="font-semibold text-gold-light">{rateLabel(rate)}</span>/1K views
                </>
              )}
            </span>
            <span aria-hidden>·</span>
            <span>{compactMoney(remaining)} left</span>
          </div>
        </div>

        <Link
          href={`/campaigns/${id}`}
          className="shrink-0 self-start rounded-full bg-white px-5 py-2 text-sm font-semibold text-black transition hover:brightness-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-light/60 sm:self-auto"
        >
          View campaign
        </Link>
      </div>
    </div>
  );
}
