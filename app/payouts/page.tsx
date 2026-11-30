import Link from "next/link";
import { notFound } from "next/navigation";
import { Wallet } from "lucide-react";
import { requireUserId } from "@/lib/auth/ensure-user";
import { getPayoutsOverview } from "@/lib/clips/service";
import { markBasePayPaidAction, markPaidAction } from "@/app/campaigns/clip-actions";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Card, StatCard } from "@/components/ui/card";
import { ClipLinkLine, ClipThumbLink } from "@/components/clips/clip-preview";
import { money } from "@/components/clips/clip-parts";
import { effectiveViews } from "@/lib/clips/rules";

const fmt = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Everything owed right now, across every campaign the viewer can actually pay out on, grouped by
 * creator — the page an Owner/Admin works down before paying people on Discord.
 *
 * Posts appear as LINK PREVIEWS, never embedded video: the post stays on its platform and this app
 * stores only the URL plus the metadata it already fetches.
 */
export default async function PayoutsPage() {
  const userId = await requireUserId();
  const { owed, paidAllTime, creatorsOwed, rows, campaigns } = await getPayoutsOverview(userId);

  // No campaign where this user can mark paid = nothing here is theirs to see.
  if (campaigns.length === 0) notFound();

  // Group by creator, biggest balance first, so the largest payment is the first job.
  const byCreator = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = byCreator.get(r.creatorUsername) ?? [];
    list.push(r);
    byCreator.set(r.creatorUsername, list);
  }
  const groups = [...byCreator.entries()]
    .map(([creatorUsername, list]) => ({
      creatorUsername,
      list,
      total: list.reduce((n, r) => n + r.cpmOwed + r.basePayOwed, 0),
    }))
    .sort((a, b) => b.total - a.total);

  return (
    <main className="mx-auto max-w-5xl space-y-8 px-4 py-10 sm:px-6">
      <header>
        <h1 className="text-3xl font-medium tracking-[-0.045em] sm:text-4xl">
          Pay<span className="text-gold-light">outs</span>
        </h1>
        <p className="mt-2 text-text-secondary">
          Approved posts waiting to be paid, across {campaigns.length} campaign{campaigns.length === 1 ? "" : "s"}.
          Payments themselves happen on Discord — marking paid here records it.
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Owed now" value={fmt(owed)} hint={`${rows.length} post${rows.length === 1 ? "" : "s"}`} emphasis valueTestId="payouts-owed" />
        <StatCard label="Creators owed" value={creatorsOwed} hint={creatorsOwed === 0 ? "nobody waiting" : "awaiting payment"} />
        <StatCard label="Paid all time" value={fmt(paidAllTime)} hint="across these campaigns" />
      </div>

      {groups.length === 0 ? (
        <Card innerClassName="py-14 text-center">
          <Wallet className="mx-auto h-6 w-6 text-text-secondary" aria-hidden />
          <p className="mt-3 text-lg font-semibold">Nothing is owed right now</p>
          <p className="mx-auto mt-1.5 max-w-sm text-sm text-text-secondary">
            Approved posts land here as soon as a reviewer sets their qualifying audience %.
          </p>
        </Card>
      ) : (
        <ul className="space-y-4" data-testid="payout-groups">
          {groups.map(({ creatorUsername, list, total }) => (
            <li key={creatorUsername}>
              <Card innerClassName="p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-subtle pb-3">
                  <div>
                    <p className="text-lg font-semibold" data-testid="payout-creator">{creatorUsername}</p>
                    <p className="text-sm text-text-secondary">
                      {list.length} post{list.length === 1 ? "" : "s"} approved
                    </p>
                  </div>
                  <p className="text-right">
                    <span className="block text-[11px] font-semibold uppercase tracking-widest text-text-secondary">Owed</span>
                    <span className="text-2xl font-medium tracking-[-0.045em] text-gold-light" data-testid="payout-total">
                      {fmt(total)}
                    </span>
                  </p>
                </div>

                <ul className="space-y-3">
                  {list.map((r) => (
                    <li key={r.clip.id} className="flex flex-wrap items-start gap-3" data-testid="payout-row">
                      <ClipThumbLink clip={r.clip} size="sm" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <ClipLinkLine clip={r.clip} showCaption={false} />
                        <p className="text-sm text-text-secondary">
                          <span className="font-semibold text-text-primary">
                            {effectiveViews(r.clip).toLocaleString("en-US")}
                          </span>{" "}
                          views
                          {r.clip.qualifyingAudiencePct !== null && (
                            <>
                              <span className="mx-1.5 text-subtle">·</span>
                              {Number(r.clip.qualifyingAudiencePct)}% qualifying
                            </>
                          )}
                        </p>
                        <p className="text-sm text-text-secondary">
                          <Link href={`/campaigns/${r.campaignId}`} className="underline-offset-2 hover:text-gold-light hover:underline">
                            {r.campaignName}
                          </Link>
                          <span className="mx-1.5 text-subtle">·</span>
                          {r.brandName}
                        </p>
                      </div>
                      {/* One row per post; base pay and CPM are separate lines, each paid on its own. */}
                      <div className="flex shrink-0 flex-col items-end gap-2">
                        {r.basePayOwed > 0 && (
                          <div className="flex items-center gap-3" data-testid="payout-base-pay">
                            <span className="text-xs text-text-secondary">Base pay</span>
                            <span className="text-base font-medium tracking-[-0.03em] text-gold-light">{money(r.basePayOwed)}</span>
                            <ActionForm action={markBasePayPaidAction.bind(null, r.campaignId, r.clip.id)}>
                              <Button type="submit" size="sm">Mark paid</Button>
                            </ActionForm>
                          </div>
                        )}
                        {r.cpmOwed > 0 && (
                          <div className="flex items-center gap-3">
                            {r.basePayOwed > 0 && <span className="text-xs text-text-secondary">CPM</span>}
                            <span className="text-base font-medium tracking-[-0.03em] text-gold-light">{money(r.cpmOwed)}</span>
                            <ActionForm action={markPaidAction.bind(null, r.campaignId, r.clip.id)}>
                              <Button type="submit" size="sm">Mark paid</Button>
                            </ActionForm>
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
