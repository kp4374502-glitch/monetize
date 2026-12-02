import { Suspense } from "react";
import { redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { requireUserId } from "@/lib/auth/ensure-user";
import { listDiscoverCampaigns } from "@/lib/campaigns/service";
import { needsOnboarding } from "@/lib/creators/gate";
import { ExploreBrowser } from "@/components/explore/explore-browser";
import { ExploreSkeleton } from "@/components/explore/explore-skeleton";

/**
 * Every active campaign a creator can join — where new creators land after onboarding. Public: signed-out
 * visitors (e.g. from monetizeugc.com's "Start earning") can browse it, with "Sign in / Sign up" in the header;
 * opening or joining a campaign still needs a session (middleware sends them to /sign-in and back).
 */
export default async function ExplorePage() {
  const { userId: sessionUserId } = await auth();
  const userId = sessionUserId ? await requireUserId() : null;
  if (userId && (await needsOnboarding(userId))) redirect("/onboarding");

  return (
    // pb-28 only from lg, where the command bar floats over the bottom of the page.
    <main className="relative mx-auto max-w-7xl space-y-8 px-4 pb-12 pt-10 sm:px-6 lg:pb-28">
      <div>
        <h1 className="text-3xl font-medium tracking-[-0.045em] sm:text-4xl">
          Discover <span className="text-gold-light">campaigns</span>
        </h1>
        <p className="mt-2 text-text-secondary">Pick a campaign to join, then start submitting your posts.</p>
      </div>

      <Suspense fallback={<ExploreSkeleton />}>
        <Campaigns userId={userId} />
      </Suspense>
    </main>
  );
}

/** Split out so the heading paints immediately and the listing streams in behind the skeleton. */
async function Campaigns({ userId }: { userId: string | null }) {
  const campaigns = await listDiscoverCampaigns(userId);

  if (campaigns.length === 0) {
    return (
      <div className="rounded-[22px] border border-white/[0.08] bg-white/[0.03] px-6 py-14 text-center">
        <p className="text-lg font-semibold">No campaigns are open right now</p>
        <p className="mx-auto mt-1.5 max-w-sm text-sm text-text-secondary">
          New campaigns are announced in our Discord first. Check back soon.
        </p>
      </div>
    );
  }

  return <ExploreBrowser campaigns={campaigns} />;
}
