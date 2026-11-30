import Link from "next/link";
import { joinCampaignAction } from "@/app/campaigns/actions";
import { CampaignBrief } from "@/components/campaigns/campaign-brief";
import { CampaignCover } from "@/components/explore/cover-art";
import { PlatformIcons } from "@/components/explore/platform-icon";
import { payLabel, type PayoutType } from "@/lib/clips/rules";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/**
 * Shown on /campaigns/[id] to a signed-in user who isn't on that (active) campaign yet — instead of a
 * 404 — so "View campaign" on /explore and campaign links shared on Discord lead somewhere useful.
 * Shows the public brief: thumbnail, description and reference links, so creators can read it first.
 */
export function JoinCampaignCard({
  campaign,
}: {
  campaign: {
    id: string;
    name: string;
    brandName: string;
    eligiblePlatforms: string[];
    rate: number;
    payoutType: PayoutType;
    basePayAmount: string | null;
    description: string | null;
    referenceLinks: string[];
    thumbnailUrl: string | null;
  };
}) {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-xl items-center px-4 py-12">
      <Card className="w-full overflow-hidden" innerClassName="p-0">
        <CampaignCover
          id={campaign.id}
          brandName={campaign.brandName}
          thumbnailUrl={campaign.thumbnailUrl}
          size="hero"
          eager
          className="aspect-video w-full"
        />
        <div className="p-6 text-center sm:p-7">
          <p className="text-sm font-semibold text-gold-light">{campaign.brandName}</p>
          <h1 className="mt-1 text-3xl font-medium tracking-[-0.045em]" data-testid="join-campaign-name">
            Join {campaign.name}
          </h1>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm text-text-secondary">
            <PlatformIcons platforms={campaign.eligiblePlatforms} size="sm" />
            <span className="font-semibold text-gold-light" data-testid="join-pay">
              {campaign.payoutType === "cpm" ? "Up to " : ""}
              {payLabel(campaign)}
            </span>
          </div>
          <div className="mt-5">
            <CampaignBrief description={campaign.description} referenceLinks={campaign.referenceLinks} align="center" />
          </div>
          <form action={joinCampaignAction.bind(null, campaign.id)} className="mt-6">
            <Button type="submit" size="lg" className="w-full" data-testid="join-campaign">
              Join campaign
            </Button>
          </form>
          <Link href="/explore" className={buttonVariants({ variant: "ghost", size: "sm", className: "mt-3" })}>
            Browse other campaigns
          </Link>
        </div>
      </Card>
    </main>
  );
}
