import Link from "next/link";
import { Megaphone } from "lucide-react";
import { joinCampaignAction } from "@/app/campaigns/actions";
import { PlatformIcons } from "@/components/explore/platform-icon";
import { rateLabel } from "@/components/explore/format";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/**
 * Shown on /campaigns/[id] to a signed-in user who isn't on that (active) campaign yet — instead of a
 * 404 — so "View campaign" on /explore and campaign links shared on Discord lead somewhere useful.
 * Only public, /explore-level facts appear here.
 */
export function JoinCampaignCard({
  campaign,
}: {
  campaign: { id: string; name: string; brandName: string; eligiblePlatforms: string[]; rate: number };
}) {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-md items-center px-4 py-12">
      <Card className="w-full" innerClassName="text-center">
        <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-gold-gradient text-black">
          <Megaphone className="h-6 w-6" />
        </span>
        <p className="text-sm font-semibold text-gold-light">{campaign.brandName}</p>
        <h1 className="mt-1 text-3xl font-medium tracking-[-0.045em]" data-testid="join-campaign-name">
          Join {campaign.name}
        </h1>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm text-text-secondary">
          <PlatformIcons platforms={campaign.eligiblePlatforms} size="sm" />
          <span>
            Up to <span className="font-semibold text-gold-light">{rateLabel(campaign.rate)}</span>/1K views
          </span>
        </div>
        <form action={joinCampaignAction.bind(null, campaign.id)} className="mt-6">
          <Button type="submit" size="lg" className="w-full" data-testid="join-campaign">
            Join campaign
          </Button>
        </form>
        <Link href="/explore" className={buttonVariants({ variant: "ghost", size: "sm", className: "mt-3" })}>
          Browse other campaigns
        </Link>
      </Card>
    </main>
  );
}
