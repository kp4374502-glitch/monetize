import Link from "next/link";
import { Users } from "lucide-react";
import type { DiscoverCampaign } from "@/lib/campaigns/service";
import { cn } from "@/lib/utils";
import { CampaignCover } from "./cover-art";
import { PlatformIcons } from "./platform-icon";
import { ageLabel, compactCount, compactMoney, rateLabel } from "./format";
import { BASE_PAY_SET_BY_TEAM } from "@/lib/clips/rules";

/**
 * The Discover campaign card, laid out like the reference: cover art on top, then a body of
 * brand row -> title -> money row, with a budget progress bar pinned to the bottom edge.
 *
 * Every value is real campaign data. The one generated element is the cover art (no image column
 * exists yet) — see CampaignCover / CoverArt.
 */
export function CampaignCard({ campaign, className }: { campaign: DiscoverCampaign; className?: string }) {
  const { id, name, brandName, eligiblePlatforms, joined, creatorCount, rate, spent, budget, progress, createdAt, thumbnailUrl } =
    campaign;

  return (
    <Link
      href={`/campaigns/${id}`}
      data-testid="explore-card"
      data-campaign-id={id}
      aria-label={`${name} by ${brandName}`}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-[22px] border border-white/[0.08] bg-white/[0.03]",
        "transition duration-200 ease-out hover:-translate-y-0.5 hover:border-gold-border/40 hover:bg-white/[0.05]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-light/60",
        "motion-reduce:transition-none motion-reduce:hover:translate-y-0",
        className,
      )}
    >
      <div className="relative">
        <CampaignCover id={id} brandName={brandName} thumbnailUrl={thumbnailUrl} className="aspect-video w-full" />
        {joined && (
          <span className="absolute right-3 top-3 rounded-full border border-gold-border/50 bg-black/70 px-2.5 py-0.5 text-[11px] font-semibold text-gold-light backdrop-blur-sm">
            Joined
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2.5 p-4 pb-5">
        {/* Brand row: who is running it, how old it is, and where posts can go. */}
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-gold-light text-[11px] font-bold text-black">
            {brandName.trim().charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0 truncate text-sm font-semibold">{brandName}</span>
          <span className="shrink-0 text-xs text-text-secondary">· {ageLabel(createdAt)}</span>
          <PlatformIcons platforms={eligiblePlatforms} className="ml-auto shrink-0" />
        </div>

        <h3 className="line-clamp-2 text-[15px] font-semibold leading-snug tracking-[-0.02em]">{name}</h3>

        {/* Money row: budget drawn down so far, head-count, and the CPM ceiling. */}
        <div className="mt-auto flex items-center gap-2 pt-1">
          <p className="min-w-0 truncate text-sm font-semibold">
            {compactMoney(spent)}
            <span className="font-medium text-text-secondary">/{compactMoney(budget)}</span>
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {creatorCount > 0 && (
              <span
                className="flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-xs text-text-secondary"
                title={`${creatorCount} creator${creatorCount === 1 ? "" : "s"} joined`}
              >
                <Users className="h-3 w-3" aria-hidden />
                {compactCount(creatorCount)}
              </span>
            )}
            <span
              className="rounded-full border border-gold-border/40 bg-gold-light/15 px-2 py-0.5 text-xs font-semibold text-gold-light"
              title="Up to this much per 1,000 qualifying views"
            >
              {campaign.payoutType !== "cpm" && (
                <>
                  {campaign.basePayAmount == null ? (
                    BASE_PAY_SET_BY_TEAM
                  ) : (
                    <>
                      {compactMoney(campaign.basePayAmount)}
                      <span className="font-medium opacity-80">/post</span>
                    </>
                  )}
                  {campaign.payoutType === "base_pay_cpm" && <span className="font-medium opacity-80"> + </span>}
                </>
              )}
              {campaign.payoutType !== "base_pay" && (
                <>
                  {rateLabel(rate)}
                  <span className="font-medium opacity-80">/1K</span>
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Budget progress, flush to the card's bottom edge like the reference. */}
      <div
        className="absolute inset-x-0 bottom-0 h-[3px] bg-white/[0.06]"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        aria-label="Budget used"
      >
        <div className="h-full bg-gold-light transition-[width] duration-500" style={{ width: `${progress * 100}%` }} />
      </div>
    </Link>
  );
}
