/**
 * Discover's loading state. The reference holds the page's exact shape while it loads — a hero
 * block, then a shelf of card placeholders — with flat fills rather than a shimmer sweep, which is
 * what frame-to-frame comparison of the reference recording showed.
 */
export function ExploreSkeleton() {
  return (
    <div className="space-y-8" aria-hidden data-testid="explore-skeleton">
      <div className="flex items-center justify-between gap-3">
        <div className="h-9 w-72 rounded-full bg-white/[0.06]" />
        <div className="h-9 w-24 rounded-full bg-white/[0.06]" />
      </div>

      <div className="h-[260px] w-full rounded-[22px] bg-white/[0.06] sm:h-[300px]" />

      {[0, 1].map((row) => (
        <div key={row}>
          <div className="mb-3 h-6 w-44 rounded-lg bg-white/[0.06]" />
          <div className="flex gap-4 overflow-hidden">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="w-[260px] shrink-0 sm:w-[280px] lg:w-[300px]">
                <div className="aspect-[16/10] w-full rounded-t-[22px] bg-white/[0.06]" />
                <div className="space-y-2.5 rounded-b-[22px] bg-white/[0.03] p-4">
                  <div className="h-4 w-28 rounded bg-white/[0.06]" />
                  <div className="h-4 w-full rounded bg-white/[0.06]" />
                  <div className="h-4 w-24 rounded bg-white/[0.06]" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
