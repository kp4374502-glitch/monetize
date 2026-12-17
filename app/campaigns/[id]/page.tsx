import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUserId } from "@/lib/auth/ensure-user";
import { getCampaignForUser, getRoleForCampaign } from "@/lib/auth/roles";
import { getJoinableCampaign, listAssignableUsernames, listBrands, listInviteLinks, listMods } from "@/lib/campaigns/service";
import { JoinCampaignCard } from "@/components/campaigns/join-campaign-card";
import { CREATOR_ROSTER_LIMIT, getBrandClipFeed, getCampaignBudget, getClipHistory, getCreatorClips, getCreatorRoster, getReviewQueue } from "@/lib/clips/service";
import { CreatorRoster } from "@/components/clips/creator-roster";
import { CreatorClips } from "@/components/clips/creator-clips";
import { ReviewQueue } from "@/components/clips/review-queue";
import { ClipHistory } from "@/components/clips/clip-history";
import { BrandFeed } from "@/components/clips/brand-feed";
import { money } from "@/components/clips/clip-parts";
import { effectiveViews, hasBasePay, postEarnings, usesSingleProof } from "@/lib/clips/rules";
import { PayTypeFields } from "@/components/campaigns/pay-type-fields";
import { getCampaignChannels } from "@/lib/channels/service";
import { ChannelsPanel } from "@/components/channels/channels-panel";
import { generateInviteLinkAction, revokeInviteLinkAction, setLifecycleAction, updateCampaignBriefAction, updatePayTypeAction } from "../actions";
import { addBrandViewerAction, addModAction, removeBrandViewerAction, removeModAction, setPlatformsAction, updateDetailsAction, updatePayoutSettingsAction } from "../team-actions";
import { ArchiveCampaignButton } from "@/components/campaigns/archive-campaign-button";
import { PlatformForm } from "@/components/campaigns/platform-form";
import { DetailsForm } from "@/components/campaigns/details-form";
import { BriefForm } from "@/components/campaigns/brief-form";
import { CampaignBrief } from "@/components/campaigns/campaign-brief";
import { CampaignCover } from "@/components/explore/cover-art";
import { thumbnailUrl } from "@/lib/campaigns/thumbnail";
import { PayoutSettingsForm } from "@/components/campaigns/payout-settings-form";
import { CampaignPulse } from "@/components/campaigns/campaign-pulse";
import { AssignForm, RemoveForm } from "@/components/team/assign-form";
import { refreshCampaignViewsAction, setAnalyticsWaitAction, setBrandReportCreatorsAction } from "../clip-actions";
import { AnalyticsWaitForm } from "@/components/campaigns/analytics-wait-form";
import { BrandReportCreatorsForm } from "@/components/campaigns/brand-report-creators-form";
import { ActionForm } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, SectionHeader, StatCard } from "@/components/ui/card";

/** Campaign dashboard: creators see their own clips; Brand sees a read-only feed; Mods/Admins/Owner see the review queue. */
// The "Refresh all views now" server action runs under this page's limits. Without an explicit value a
// slow ScrapeCreators run can be killed mid-request, which the browser reports as a client-side crash.
// refreshCampaignClips stops starting new lookups after ~40s so it always finishes inside this.
export const maxDuration = 60;

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = await requireUserId();
  const campaign = await getCampaignForUser(userId, id);
  if (!campaign) {
    // Not on this campaign: if it's open for creators, offer to join (the /explore "View campaign"
    // button and shared campaign links land here). Otherwise "not found" and "not yours" look identical.
    const joinable = await getJoinableCampaign(id);
    if (!joinable) notFound();
    return <JoinCampaignCard campaign={joinable} />;
  }
  const role = (await getRoleForCampaign(userId, id))!;

  const canInvite = role === "owner" || role === "admin" || role === "mod";
  const coverUrl = thumbnailUrl(id, campaign.thumbnailPath);
  const hasBrief = !!coverUrl || !!campaign.description || campaign.referenceLinks.length > 0;
  const links = canInvite ? await listInviteLinks(userId, id) : [];
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const isAdmin = role === "owner" || role === "admin";
  const myClips = role === "creator" ? await getCreatorClips(userId, id) : [];
  const brandFeed = role === "brand" ? await getBrandClipFeed(userId, id) : null;
  const queue = canInvite ? await getReviewQueue(userId, id) : null;
  const history = canInvite ? await getClipHistory(userId, id) : null;
  const roster = canInvite ? await getCreatorRoster(userId, id) : null;
  const brands = isAdmin ? await listBrands(userId, id) : [];
  const mods = isAdmin ? await listMods(userId, id) : [];
  const assignable = isAdmin ? await listAssignableUsernames(userId, id) : [];
  // The channels panel is for everyone on the campaign except Brand viewers.
  const channelData = role !== "brand" ? await getCampaignChannels(userId, id) : null;
  const panelChannels = channelData?.channels.map((c) => ({
    ...c,
    posts: c.posts.map((p) => ({ ...p, createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString() })),
  }));

  // Everyone on the campaign sees the Budget card. Reviewers' figures are already loaded above.
  const budget =
    history && queue
      ? { paid: history.totals.paid, owed: history.totals.owed, pendingCount: queue.pending.length, views: history.totals.views }
      : await getCampaignBudget(userId, id);

  // Creator stat cards come from their own clip list (no extra query).
  const myViews = myClips.reduce((n, c) => n + effectiveViews(c), 0);
  // Base pay + CPM, each counted once approved (postEarnings).
  const myEarned = myClips.reduce((n, c) => n + postEarnings(c).total, 0);
  const basePay = hasBasePay(campaign.payoutType)
    ? { amount: campaign.basePayAmount == null ? null : Number(campaign.basePayAmount), minTier1Pct: Number(campaign.basePayMinTier1Pct ?? 0) }
    : null;

  return (
    <main className={"mx-auto space-y-8 px-4 py-8 sm:px-6 " + (panelChannels ? "max-w-6xl" : "max-w-4xl")}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-gold-light">{campaign.brandName}</p>
          <h1 className="text-3xl font-medium tracking-[-0.045em] sm:text-4xl" data-testid="campaign-name">{campaign.name}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-text-secondary">
            Your role: <Badge status={role} data-testid="role" />
            <span className="text-subtle">·</span>
            Status: <Badge status={campaign.status} />
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/campaigns/${id}/history`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Dashboard
          </Link>
          {isAdmin && campaign.status === "archived" && (
            <ArchiveCampaignButton action={setLifecycleAction.bind(null, id, "reopen")} archived />
          )}
          {isAdmin &&
            campaign.status !== "archived" &&
            (["pause", "reopen"] as const).map((a) => {
              // Close and Delete are intentionally not exposed anywhere in the UI — too risky to be one
              // click away on a live campaign. The service-layer functions (closeCampaign/deleteCampaign)
              // still exist for a deliberate, manual, direct action if ever genuinely needed. Archive is
              // exposed (below) behind a confirm and is fully reversible.
              const resultStatus = { pause: "paused", reopen: "active" }[a];
              const isCurrent = campaign.status === resultStatus;
              return (
                <form key={a} action={setLifecycleAction.bind(null, id, a)}>
                  <Button
                    variant={isCurrent ? "primary" : "outline"}
                    size="sm"
                    type="submit"
                    className="capitalize"
                    disabled={isCurrent}
                  >
                    {a}
                  </Button>
                </form>
              );
            })}
          {isAdmin && campaign.status !== "archived" && (
            <ArchiveCampaignButton action={setLifecycleAction.bind(null, id, "archive")} archived={false} />
          )}
        </div>
      </header>

      <div className={panelChannels ? "grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]" : "space-y-8"}>
      <div className={panelChannels ? "space-y-8 lg:col-start-1" : "contents"}>
      {hasBrief && (
        <section data-testid="brief-section">
          <Card innerClassName="p-0 overflow-hidden">
            {coverUrl && (
              <CampaignCover id={id} brandName={campaign.brandName} thumbnailUrl={coverUrl} eager className="aspect-video w-full" />
            )}
            {(campaign.description || campaign.referenceLinks.length > 0) && (
              <div className="p-5">
                <CampaignBrief description={campaign.description} referenceLinks={campaign.referenceLinks} />
              </div>
            )}
          </Card>
        </section>
      )}
      <CampaignPulse
        totalBudget={campaign.totalBudget}
        paid={budget.paid}
        approvedUnpaid={budget.owed}
        pendingCount={budget.pendingCount}
        views={role === "creator" ? null : budget.views}
        showTopUpWarning={canInvite}
      />
      {role === "creator" && (
        <div className="grid grid-cols-3 gap-3" data-testid="totals">
          <StatCard label="Posts" value={myClips.length.toLocaleString()} />
          <StatCard label="Total views" value={myViews.toLocaleString()} />
          <StatCard label="Earned" value={money(myEarned)} emphasis />
        </div>
      )}
      {history && queue && (
        <div className={"grid grid-cols-2 gap-3 " + (panelChannels ? "sm:grid-cols-3" : "lg:grid-cols-5")} data-testid="totals">
          <StatCard label="Paid so far" value={money(history.totals.paid)} valueTestId="total-paid" emphasis />
          <StatCard label="Owed" value={money(history.totals.owed)} valueTestId="total-owed" hint="approved, unpaid" />
          <StatCard label="Waiting on you" value={queue.pending.length} hint="posts to review" />
          <StatCard label="Awaiting payment" value={queue.awaitingPayment.length} hint="approved posts" />
          <StatCard label="Total views" value={history.totals.views.toLocaleString()} valueTestId="total-views" hint="every post, any status" />
        </div>
      )}
      </div>

      {panelChannels && channelData && (
        <aside className="lg:col-start-2 lg:row-start-1 lg:row-span-2" aria-label="Campaign channels">
          <div className="lg:sticky lg:top-6">
            <ChannelsPanel campaignId={id} canPost={channelData.canPost} channels={panelChannels} />
          </div>
        </aside>
      )}

      <div className={panelChannels ? "min-w-0 space-y-8 lg:col-start-1" : "contents"}>
      {role === "creator" && <CreatorClips campaignId={id} clips={myClips} viewMinimum={campaign.viewMinimum} campaignStatus={campaign.status} requireAnalyticsProof={campaign.requireAnalyticsProof} requireAnalyticsWait={campaign.requireAnalyticsWait} payoutType={campaign.payoutType} basePay={basePay} />}
      {brandFeed && <BrandFeed rows={brandFeed.rows} stats={brandFeed.stats} requireAnalyticsProof={campaign.requireAnalyticsProof} />}
      {roster && <CreatorRoster roster={roster} limit={CREATOR_ROSTER_LIMIT} campaignId={id} canViewDetails={isAdmin} />}
      {queue && (
        <>
          <div className="flex flex-col items-end gap-1">
            <ActionForm action={refreshCampaignViewsAction.bind(null, id)}>
              <Button
                type="submit"
                variant="outline"
                size="sm"
                data-testid="refresh-campaign-views"
                disabled={campaign.status === "paused"}
                title={campaign.status === "paused" ? "Views don't update while this campaign is paused." : undefined}
              >
                Refresh all views now
              </Button>
            </ActionForm>
            {campaign.status === "paused" && (
              <p className="text-xs text-text-secondary" data-testid="refresh-paused-note">
                Views don't update while this campaign is paused.
              </p>
            )}
          </div>
          <ReviewQueue campaignId={id} pending={queue.pending} awaitingPayment={queue.awaitingPayment} canDelete={isAdmin} canClipApprove={isAdmin} canMarkPaid={isAdmin} requireAnalyticsProof={campaign.requireAnalyticsProof} payoutType={campaign.payoutType} basePay={basePay} />
        </>
      )}
      {history && <ClipHistory history={history} campaignId={id} canDelete={isAdmin} canReverseRejection={isAdmin} canEditReason requireAnalyticsProof={campaign.requireAnalyticsProof} singleProof={usesSingleProof(campaign)} />}

      {canInvite && (
        <section>
          <SectionHeader
            title="Invite links"
            description="Anyone with an active link can join this campaign as a creator."
            action={
              <form action={generateInviteLinkAction.bind(null, id)}>
                <Button type="submit" size="sm">Generate invite link</Button>
              </form>
            }
          />
          <Card>
            {links.length === 0 && <p className="text-sm text-text-secondary">No invite links yet.</p>}
            <ul className="grid grid-cols-1 gap-2.5">
              {links.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 text-sm" data-testid="invite-row">
                  <code
                    className={`min-w-0 max-w-full truncate rounded-lg bg-white/5 px-2.5 py-1 ${l.revoked ? "text-text-secondary line-through" : "text-gold-light"}`}
                  >{`${origin}/invite/${l.code}`}</code>
                  {l.revoked ? (
                    <Badge status="archived">revoked</Badge>
                  ) : (
                    <form action={revokeInviteLinkAction.bind(null, id, l.id)}>
                      <Button variant="outline" size="sm" type="submit">Revoke</Button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      {isAdmin && (
        <section data-testid="details-section">
          <SectionHeader title="Campaign details" description="Rename the campaign or its brand. Shows everywhere the campaign appears, for everyone on it." />
          <Card>
            <DetailsForm action={updateDetailsAction.bind(null, id)} brandName={campaign.brandName} name={campaign.name} />
          </Card>
        </section>
      )}

      {isAdmin && (
        <section data-testid="brief-edit-section">
          <SectionHeader
            title="Campaign brief"
            description="Thumbnail, description and reference materials. Shown to every creator, before and after they join."
          />
          <Card>
            <BriefForm
              action={updateCampaignBriefAction.bind(null, id)}
              description={campaign.description}
              referenceLinks={campaign.referenceLinks}
              thumbnailUrl={coverUrl}
            />
          </Card>
        </section>
      )}

      {isAdmin && (
        <section data-testid="pay-type-section">
          <SectionHeader
            title="Pay type"
            description="CPM only, or Base pay + CPM. Base pay already approved keeps its amount; changes apply to new approvals."
          />
          <Card>
            <ActionForm action={updatePayTypeAction.bind(null, id)} className="grid gap-4">
              <PayTypeFields
                defaultType={campaign.payoutType}
                defaultAmount={campaign.basePayAmount === null ? null : Number(campaign.basePayAmount)}
                defaultMinPct={campaign.basePayMinTier1Pct === null ? 30 : Number(campaign.basePayMinTier1Pct)}
                allowBaseOnly={false}
                analyticsWait={campaign.requireAnalyticsWait}
              />
              <div>
                <Button type="submit" size="sm" data-testid="pay-type-save">Save pay type</Button>
              </div>
            </ActionForm>
          </Card>
        </section>
      )}

      {/* Owner only (the service re-checks). Nothing to wait for on a campaign without CPM analytics proof. */}
      {role === "owner" && campaign.requireAnalyticsProof && campaign.payoutType !== "base_pay" && (
        <section data-testid="analytics-wait-section">
          <SectionHeader title="Analytics proof timing" description="When creators can submit the analytics proof for a post. Changing it also applies to posts already waiting." />
          <Card>
            <AnalyticsWaitForm action={setAnalyticsWaitAction.bind(null, id, !campaign.requireAnalyticsWait)} waitRequired={campaign.requireAnalyticsWait} />
          </Card>
        </section>
      )}

      {/* Owner only (the service re-checks): whether the brand's report feed names creators. */}
      {role === "owner" && (
        <section data-testid="report-creators-section">
          <SectionHeader title="Brand report" description="The live data feed behind a brand's tracker sheet." />
          <Card>
            <BrandReportCreatorsForm action={setBrandReportCreatorsAction.bind(null, id, !campaign.brandReportShowCreators)} showCreators={campaign.brandReportShowCreators} />
          </Card>
        </section>
      )}

      {isAdmin && (
        <section data-testid="payout-settings-section">
          <SectionHeader title="Pay & limits" description="The payout terms and limits set when the campaign was created." />
          <Card>
            <PayoutSettingsForm
              action={updatePayoutSettingsAction.bind(null, id)}
              current={{
                baseRate: campaign.baseRate,
                divisor: campaign.divisor,
                maxPayPerPost: campaign.maxPayPerPost,
                viewMinimum: campaign.viewMinimum,
                totalBudget: campaign.totalBudget,
                dailySubmissionLimit: campaign.dailySubmissionLimit,
                budgetSpent: campaign.budgetSpent,
              }}
            />
          </Card>
        </section>
      )}

      {isAdmin && (
        <section data-testid="platforms-section">
          <SectionHeader title="Eligible platforms" description="Where creators can post from on this campaign. Only affects new submissions; posts already submitted stay as they are." />
          <Card>
            <PlatformForm action={setPlatformsAction.bind(null, id)} current={campaign.eligiblePlatforms} />
          </Card>
        </section>
      )}

      {isAdmin && (
        <section data-testid="team-section" className="space-y-8">
          <div>
            <SectionHeader
              title="Mod / CPE"
              description="Reviews posts on this campaign. Can't mark paid, delete, Post Approve or change settings. Can be a Mod/CPE on several campaigns."
              action={<AssignForm action={addModAction.bind(null, id)} usernames={assignable} listId="assignable-mods" submitLabel="Add Mod / CPE" />}
            />
            <Card>
              {mods.length === 0 && <p className="text-sm text-text-secondary">No Mods or CPEs yet.</p>}
              <ul className="grid grid-cols-1 gap-2.5">
                {mods.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 text-sm" data-testid="mod-row">
                    <span className="font-bold">{m.username}</span>
                    <RemoveForm action={removeModAction.bind(null, id, m.id)} confirmText={`Remove ${m.username} as Mod / CPE?`} />
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <div>
            <SectionHeader
              title="Brand viewers"
              description="Read-only access for this campaign's brand — sees every post and aggregate stats, never who submitted it."
              action={<AssignForm action={addBrandViewerAction.bind(null, id)} usernames={assignable} listId="assignable-brands" submitLabel="Add Brand" />}
            />
            <Card>
              {brands.length === 0 && <p className="text-sm text-text-secondary">No brand viewers yet.</p>}
              <ul className="grid grid-cols-1 gap-2.5">
                {brands.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 text-sm" data-testid="brand-row">
                    <span className="font-bold">{b.username}</span>
                    <RemoveForm action={removeBrandViewerAction.bind(null, id, b.id)} confirmText={`Remove ${b.username} as Brand viewer?`} />
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </section>
      )}
      </div>
      </div>
    </main>
  );
}
