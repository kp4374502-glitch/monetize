"use client";

import { useMemo, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { DiscoverCampaign } from "@/lib/campaigns/service";
import { PLATFORMS, PLATFORM_LABELS } from "@/lib/campaigns/schemas";
import { cn } from "@/lib/utils";
import { CampaignCard } from "./campaign-card";
import { CarouselItem, CarouselRow } from "./carousel-row";
import { CommandBar } from "./command-bar";
import { HeroCarousel } from "./hero-carousel";
import { compactMoney } from "./format";

type Tab = "all" | (typeof PLATFORMS)[number];
const TABS: Tab[] = ["all", ...PLATFORMS];

/**
 * The interactive half of Discover. The server hands over every active campaign (the set is small
 * and already tenant-safe), and this filters, sorts and shelves it on the client so switching a tab
 * or typing in the command bar is instant.
 *
 * The shelves are derived orderings of real campaigns — not curated collections, which the schema
 * has no concept of.
 */
export function ExploreBrowser({ campaigns }: { campaigns: DiscoverCampaign[] }) {
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [joinedOnly, setJoinedOnly] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (tab !== "all" && !c.eligiblePlatforms.includes(tab)) return false;
      if (joinedOnly && !c.joined) return false;
      if (openOnly && c.remaining <= 0) return false;
      if (q && !`${c.name} ${c.brandName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [campaigns, tab, query, joinedOnly, openOnly]);

  // Shelves, each a different real ordering. Computed once per filtered set.
  const { featured, newest, topPaying, mostJoined } = useMemo(() => {
    const by = <T,>(fn: (c: DiscoverCampaign) => T) =>
      [...filtered].sort((a, b) => (fn(b) > fn(a) ? 1 : fn(b) < fn(a) ? -1 : 0));
    return {
      featured: by((c) => c.remaining).slice(0, 4),
      newest: by((c) => c.createdAt.getTime()),
      topPaying: by((c) => c.rate),
      mostJoined: by((c) => c.creatorCount).filter((c) => c.creatorCount > 0),
    };
  }, [filtered]);

  const searching = query.trim().length > 0;
  const totalRemaining = filtered.reduce((s, c) => s + c.remaining, 0);
  const activeFilters = (joinedOnly ? 1 : 0) + (openOnly ? 1 : 0);

  return (
    <>
      {/* Tabs + filters, mirroring the reference's pill group. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter campaigns by platform"
          className="flex items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-white/[0.04] p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {TABS.map((t) => (
            <button
              key={t}
              role="tab"
              type="button"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                "shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition",
                tab === t ? "bg-gold-light text-black" : "text-text-secondary hover:bg-white/5 hover:text-text-primary",
              )}
            >
              {t === "all" ? "All" : PLATFORM_LABELS[t]}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setFiltersOpen((o) => !o)}
          aria-expanded={filtersOpen}
          className={cn(
            "flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
            filtersOpen || activeFilters
              ? "border-gold-border/60 bg-gold-light/10 text-gold-light"
              : "border-white/10 bg-white/[0.04] text-text-secondary hover:text-text-primary",
          )}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
          Filters
          {activeFilters > 0 && (
            <span className="rounded-full bg-gold-light px-1.5 text-[11px] font-bold text-black">{activeFilters}</span>
          )}
        </button>
      </div>

      {filtersOpen && (
        <div className="flex flex-wrap gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
          <Toggle on={joinedOnly} onClick={() => setJoinedOnly((v) => !v)}>
            Joined only
          </Toggle>
          <Toggle on={openOnly} onClick={() => setOpenOnly((v) => !v)}>
            Budget remaining
          </Toggle>
        </div>
      )}

      {/* In the page flow here below 1024px; floats at the bottom of the screen from 1024px (see CommandBar). */}
      <CommandBar value={query} onChange={setQuery} />

      {filtered.length === 0 ? (
        <EmptyState searching={searching} onReset={() => { setQuery(""); setTab("all"); setJoinedOnly(false); setOpenOnly(false); }} />
      ) : searching ? (
        // Searching collapses the shelves into one flat result grid — shelves of the same few
        // matches would just repeat themselves.
        <section>
          <h2 className="mb-3 text-lg font-medium tracking-[-0.03em]">
            {filtered.length} result{filtered.length === 1 ? "" : "s"}
          </h2>
          <Grid campaigns={filtered} />
        </section>
      ) : (
        <>
          <HeroCarousel campaigns={featured} />

          {topPaying.length > 1 && (
            <CarouselRow title="Highest paying" subtitle={`Up to $${topPaying[0].rate.toFixed(2)} per 1K views`}>
              {topPaying.map((c) => (
                <CarouselItem key={c.id}>
                  <CampaignCard campaign={c} className="w-full" />
                </CarouselItem>
              ))}
            </CarouselRow>
          )}

          {mostJoined.length > 1 && (
            <CarouselRow title="Most joined" subtitle="Where creators are already posting">
              {mostJoined.map((c) => (
                <CarouselItem key={c.id}>
                  <CampaignCard campaign={c} className="w-full" />
                </CarouselItem>
              ))}
            </CarouselRow>
          )}

          {newest.length > 1 && (
            <CarouselRow title="New campaigns" subtitle="Freshly launched">
              {newest.map((c) => (
                <CarouselItem key={c.id}>
                  <CampaignCard campaign={c} className="w-full" />
                </CarouselItem>
              ))}
            </CarouselRow>
          )}

          <section>
            <div className="mb-3 flex items-end justify-between gap-3">
              <h2 className="text-lg font-medium tracking-[-0.03em]">All campaigns</h2>
              <p className="shrink-0 text-sm text-text-secondary">
                {filtered.length} live · {compactMoney(totalRemaining)} left
              </p>
            </div>
            <Grid campaigns={filtered} />
          </section>
        </>
      )}
    </>
  );
}

function Grid({ campaigns }: { campaigns: DiscoverCampaign[] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="explore-list">
      {campaigns.map((c) => (
        <li key={c.id} className="min-w-0">
          <CampaignCard campaign={c} className="h-full" />
        </li>
      ))}
    </ul>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1.5 text-xs font-semibold transition",
        on
          ? "border-gold-border/60 bg-gold-light/15 text-gold-light"
          : "border-white/10 bg-white/[0.04] text-text-secondary hover:text-text-primary",
      )}
    >
      {children}
    </button>
  );
}

function EmptyState({ searching, onReset }: { searching: boolean; onReset: () => void }) {
  return (
    <div className="rounded-[22px] border border-white/[0.08] bg-white/[0.03] px-6 py-14 text-center">
      <p className="text-lg font-semibold">{searching ? "Nothing matched that" : "No campaigns fit those filters"}</p>
      <p className="mx-auto mt-1.5 max-w-sm text-sm text-text-secondary">
        {searching
          ? "Try a shorter search, or clear it to browse everything that's live."
          : "Loosen the filters to see the rest of what's running."}
      </p>
      <button
        type="button"
        onClick={onReset}
        className="mt-5 rounded-full bg-gold-light px-5 py-2 text-sm font-medium text-black transition hover:brightness-110"
      >
        Clear filters
      </button>
    </div>
  );
}
