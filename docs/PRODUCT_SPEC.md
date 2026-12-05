# Monetize — Product & Technical Spec

2026-09-18 · Compiled with @Someone

## Overview

Monetize is a multi-tenant platform for running paid TikTok/Instagram/YouTube/X clipping campaigns: creators submit links to clips they've posted, a reviewer verifies view counts and audience quality, and the platform tracks what each creator has earned. The platform itself is free — no fee is taken from any campaign.

Each brand runs its own **campaign** with its own payout formula, review team, and creator roster. Payouts are calculated and tracked in-app, but the actual money changes hands manually on Discord — the app is a ledger and review tool, not a payment processor.

## Multi-tenancy & campaigns

- The platform supports many brands, each running one or more campaigns, at a target scale of **thousands of accounts across many campaigns**.
- **Onboarding is not self-serve.** A new brand does not sign up and immediately get a campaign — the platform super admin (Owner) manually reviews and approves each new brand before their campaign goes live.
- Every campaign has its own independent configuration:
  - Payout formula parameters (Base Rate, Divisor, Max Pay Per Post, View Minimum, Total Budget — see Payout formula)
  - Its own roster of creators, reviewers (Admins/Mods), and clips
  - Its own submission rate limits and review queue
- Creators, clips, and earnings are scoped to a single campaign — a creator's activity in one campaign is invisible to another campaign unless they are separately added to it.
- **One shared app,** not per-brand subdomains — users get a campaign switcher inside a single app (similar to switching Slack workspaces).
- **Admin/Mod assignment:** the campaign Owner adds an Admin or Mod directly by username — no invite link for these roles (invite links are for Creators only).

## Roles & permissions

Five roles exist. Owner/Admin/Mod/Creator each exist in two scopes — **platform-wide** (applies across every campaign) and **per-campaign** (applies only within one Owner's campaign); Brand is per-campaign only. One person can hold multiple roles at once (e.g. a Campaign Owner who is also a Creator elsewhere).

| Role | Platform-wide scope | Per-campaign scope |
| --- | --- | --- |
| Owner | Approves new brands onto the platform | Owns a campaign: sets payout formula, roster, review team |
| Admin | Cross-campaign oversight/support | Full review powers within one campaign |
| Mod | Cross-campaign moderation support | Reviews and approves/rejects clips within one campaign |
| Brand | — | Read-only: every clip and aggregate stats, never creator identity |
| Creator | — | Submits clips, uploads proof, views own stats only |

**Note on naming:** this "Brand" role (a read-only per-campaign viewer, `campaign_brands` table) is unrelated to the "approved brand" concept elsewhere in this doc (a prospective campaign OWNER's platform-level approval status, granted via the brand-signup request flow — see `lib/brand/service.ts`). Same English word, two different things.

**Data isolation:** creators cannot see any other creator's clips, views, or earnings — not even within the same campaign.

### Admin permissions (detailed)

A platform-wide **Admin is a strict superset of Mod** — anything a Mod can do, an Admin can do, plus more. Admins are automatically active on **every** campaign (no per-campaign assignment needed, and no limit on how many they cover).

**Campaigns**

- Cannot create a new campaign — that's Owner-only. An Admin manages a campaign once the Owner has created it.
- Can pause, close, or archive a campaign.
- Can edit campaign payout settings (Base Rate, Divisor, Max Pay Per Post, View Minimum, Total Budget) — same authority as the Owner.

**People**

- Can add or remove Mods/CPEs and Brand viewers on any campaign, picking from everyone who has signed up (see "Role assignment" below).
- **Cannot** make or remove other Admins — that is the platform Owner's call alone.
- Can generate and revoke creator invite links.
- Can remove/ban a creator from a campaign.
- Cannot change anyone's platform-wide role.
- The **Owner**, in turn, can remove or demote an Admin.

**Clip review**

- Can Post Approve (see "Two-step approval" below) — a Mod cannot. (Analytics Approve stays Mod/Admin/Owner, unchanged.)
- Can override a Mod's decision (re-approve something rejected, or reverse an approval).
- Can edit a Qualifying Audience % that a Mod already entered.
- Can delete a clip in any status (pending, approved, rejected, or paid) — see "Clip deletion" below. A Mod cannot.

**Money**

- Can mark a clip "Mark paid" — not Owner-exclusive.

**New-brand approval**

- Cannot approve new brands onto the platform — that stays strictly **Owner-only**.

**Visibility & oversight**

- Sees financial totals (earned/owed) **across all campaigns**, not just ones they're active on.
- Gets a full audit log / history of who approved, rejected, or edited what.
- Can see other reviewers' activity (clips processed per Mod, review speed).
- Gets a **cross-campaign dashboard** — an aggregated view across every brand, not a one-campaign-at-a-time view like a Mod's.

### Mod permissions (detailed)

Unlike Admin, a Mod is **not** automatic across campaigns — they must be explicitly added to each one, and a single Mod account can be assigned to **any number of campaigns** (once per campaign). There's no cap on how many Mods a single campaign can have. Despite being scoped to one campaign for review duties, a Mod **can still view** clips/creators in campaigns they aren't assigned to — that read visibility isn't restricted the way review authority is.

**People**

- Can generate and revoke creator invite links.
- Cannot remove/ban a creator.
- Cannot add or remove other Mods.
- Cannot change anyone's role.
- An Admin can remove or demote a Mod.

**Clip review**

- **Cannot Post Approve — Admin/Owner only** (see "Two-step approval" below). Can still Analytics Approve and Reject, exactly as before.
- Can Reject at any stage, including a clip that's already been Post Approved (Post Approved is never a payout guarantee) — subject to the override rule below.
- Cannot override another reviewer's prior decision on the same clip (approve or reject).
- Cannot edit a Qualifying Audience % that a different Mod already entered.
- A Mod's reject decision is final on its own — but an Admin can review and change it afterward.
- Cannot delete a clip in any status — that's Owner/Admin-only.

**Campaign & money**

- Cannot edit campaign payout settings (Base Rate, Divisor, Max Pay, View Minimum, Total Budget).
- Cannot pause or close a campaign.
- **Cannot mark a clip paid, at any amount** — "Mark paid" is Owner/Admin only. (The old Mod Mark-Paid Threshold setting is retired.)
- Can see the campaign's financial totals (earned/owed).
- Can see the campaign's remaining Total Budget.

**Visibility & multi-role**

- Cannot see other Mods' review activity or speed.
- One person can be a Mod on one campaign and a Creator on a different campaign at the same time.
- Dashboard is the same style as Admin's (the original Liftly reviewer view — "X waiting on you," creator roster, clip feed), just scoped to their one assigned campaign rather than aggregated across all.

### Owner permissions (detailed)

**Platform level**

- There is exactly **one** platform-wide Owner — no multiple platform Owners.
- The platform Owner creates each campaign on behalf of the brand themselves (not the brand's own staff).
- Can remove/ban an entire brand and its campaign from the platform.
- Sees financial totals across every campaign on the platform.

**Campaign level**

- Exactly one Owner per campaign.
- Campaign ownership can be transferred to someone else, though this is an occasional action rather than a routine one.
- Can delete, pause, or close a campaign at will.
- A closed/archived campaign can be reopened by the Owner.
- **Archive / Unarchive** (button on every campaign page, Owner and Admin; archiving asks to confirm): an ARCHIVED campaign is visible to the Owner, Admins, Mods and Brand viewers only. Creators lose all access to it: it disappears from their campaign list and switcher, its page is a 404, they can't submit, it isn't on `/explore`, and its invite link stops working (no join, no campaign name shown). Their membership and posts are kept, so **Unarchive** (back to `active`) restores everything. Archived campaigns sort under an "Archived" heading on the home list. No creator announcement notifications are sent while archived. Enforced centrally in `getRoleForCampaign`/`getCampaignsForUser` (`lib/auth/roles.ts`), plus `lookupInvite` and `getCreatorClips`.

**People**

- Can remove/ban a creator directly, same as Admin.
- Can remove or demote an Admin.
- There's no people-management action Admin can do that Owner can't — Owner is at least as capable here.

**Clip review**

- Same review powers as Admin: can Post Approve, Analytics Approve, override a Mod's decision, and edit a Qualifying Audience % already entered.
- Can see everyone's individual review speed/activity, same as Admin.
- Can delete a clip in any status, same as Admin — see "Clip deletion" below.

**Money**

- Can mark any clip paid regardless of amount. Owner and Admin are the only roles that can.
- Gets an alert when a campaign's Total Budget is close to running out.
- Can reverse/undo a "Mark paid" status if it was marked by mistake.

**Settings**

- Beyond the payout parameters, the Owner also configures campaign name/branding and which social platforms (TikTok/Instagram/YouTube/X) are eligible for submission on that campaign.
- Can change the campaign's daily submission rate limit (default 100, adjustable per campaign).

**Oversight**

- Gets the same cross-campaign dashboard as Admin when they own multiple campaigns.
- Nothing a platform Admin can do exceeds what the Owner can do — Owner is the top authority.

### Creator permissions (detailed)

**Account & multi-campaign**

- A single creator account can join multiple campaigns (via separate invite links); they use the same **campaign switcher** as reviewers to move between them.
- Username is locked after signup, not editable.
- **Ownership verification:** no OAuth or bio-code step at submission — relies entirely on the existing manual review (Admin/Mod catches non-owned links via duplicate/stolen-link flagging, see Fraud prevention).

**Submitting clips**

- Exact-duplicate link submissions from the same creator are blocked by the system.
- No in-place editing of a submitted link — a mistake can only be fixed by an Owner/Admin deleting the clip (see "Clip deletion" below), not by the creator themselves.
- Cannot delete/withdraw their own clip once submitted — that's Owner/Admin-only.
- Once a clip is rejected, the creator **cannot** resubmit the same link again.
- No minimum wait before a clip is eligible for review — a reviewer can review it immediately regardless of current view count (though it won't earn anything until it clears the campaign's View Minimum).

**Proof submission**

- Dashboard shows a visible countdown/reminder for when the 7-day analytics-proof window opens (not on a campaign that has paused the wait: the proof box is there straight away).
- A creator can submit the analytics proof early, before day 7 — not forced to wait exactly until then.
- A creator can replace/resubmit their analytics proof link if they submitted the wrong one.

**Visibility & stats**

- Can see *why* a clip was rejected — the Admin/Mod's reason text is shown, not just a rejected status.
- Cannot see the campaign's payout formula (Base Rate/Divisor) — only their own resulting earnings per clip.
- Sees the campaign's **Budget card** (Total Budget, spent, remaining; see "Budget card" below) — but **not** its Effective CPM, any other creator's posts or figures, or who submitted anything.
- Can see the campaign's View Minimum and other rules up front (not just discovered via warnings).

**Money**

- Sees a clip's status change to "paid" in-app, not only via Discord.
- Sees a running earnings total **per campaign only** — no aggregated lifetime total across all their campaigns.

**Limits & enforcement**

- Hitting the 100/day submission limit shows a clear "come back tomorrow"-style message, not a bare rejection.
- A creator can be temporarily suspended from submitting (e.g. while under fraud review) without being fully banned.

### Brand permissions (detailed)

Read-only, per-campaign viewer for the brand whose campaign it is — not the same thing as the "approved brand" platform-onboarding concept elsewhere in this doc (see the naming note above). Added directly by username by the campaign's Owner or Admin, exactly like a Mod (no invite link) — but, unlike a Mod, a single Brand account works on only **one campaign at a time**.

**Can**

- View the full list of submitted clips across every status (pending, approved, rejected, paid, awaiting analytics) for that campaign.
- Click into each clip's own post link to view the actual post.
- View aggregate stats: Total Views, Approved Views, Paid so far, and Total Clips Posted (every submitted clip, any status).
- See the campaign's **Budget card**, Effective CPM included (see "Budget card" below).

**Cannot**

- Approve, reject, mark paid, delete, set manual views, set a clip's posted date, refresh a clip's views, or take any other reviewer/admin action — every one of those is refused server-side, the same as any other non-privileged actor.
- Add or remove Mods, Brands, or invite links, change campaign settings, or manage people in any way.
- See which creator submitted a given clip. Creator identity — username, creator roster, review history — is never exposed to Brand: the query behind Brand's feed never joins against `users`, so there is nothing to leak, not merely something hidden in the UI.
- View a clip's private analytics-proof screenshot (a reviewer-facing artifact, not part of Brand's feed).

## Clip data layer — ScrapeCreators

Views, likes, captions, and thumbnails are pulled automatically via the [ScrapeCreators API](https://scrapecreators.com/), covering TikTok, Instagram, YouTube and X (posts on X: `/v1/twitter/tweet`; views = `views.count`, which X only reports for newer posts, so an older post shows 0 views; likes = `legacy.favorite_count`; publish date = `legacy.created_at`).

- **No creator OAuth required.** ScrapeCreators reads public data from a pasted link/handle — creators keep the existing "paste a link" flow, they never connect or authorize their social account.
- Scope of use: **views, likes, and post metadata only.** It does not replace the audience-quality verification step (see next section).
- It is a third-party scraping service, not an official platform API — no ToS-backed data guarantee from TikTok/Meta/Google. Worth monitoring for reliability as usage scales.
- "Refresh views now" (manual trigger) and a scheduled background refresh (e.g. Vercel Cron) both call ScrapeCreators to update view/like counts on existing clips.
- **A paused campaign never refreshes.** Both manual triggers — the creator's per-clip "Refresh views now" and the dashboard-wide "Refresh all views now" — are disabled (with a visible note explaining why, not a silent disappearance) while `campaign.status = 'paused'`, and the service functions behind them (`refreshViews`/`refreshCampaignClips`) refuse the same way server-side. The scheduled cron (`refreshAllClips`) already scopes to active campaigns only, so a paused campaign spends no ScrapeCreators credits in the background either. Reopening a campaign resumes all of this immediately — no catch-up logic, since it's just the campaign's current status being read each time.
- **Instagram photo/carousel posts have no view data at all.** Instagram's public data only exposes a
  view/play count for video content (Reels); a multi-photo carousel post genuinely carries no such
  field, confirmed by ScrapeCreators' own `is_video: false`. This is a hard platform limitation, not a
  bug — see "Manual view entry" below for how those clips still earn.

### Manual view entry (Instagram photo/carousel posts only)

For a clip ScrapeCreators has confirmed is an Instagram photo/carousel (`is_video: false`), a Mod/
Admin/Owner may manually type in a view count — read off the creator's own private analytics screen in
their proof video — instead of relying on the (nonexistent) automatic number. Rules:

- **Never for a real video.** A clip where ScrapeCreators returns `is_video: true` always uses the
  automatic number; manual entry is refused server-side regardless of what the UI shows. An unrefreshed
  clip (`is_video` still unknown) is refused too — confirmation must come from an actual successful fetch.
- **Feeds the payout formula exactly like an auto-fetched count would** — same CPM formula, same budget
  cap, same view-minimum gate. The manual number always wins over the (0) automatic one when present; a
  later "Refresh views now" never overwrites or clears it.
- **Reviewer-only.** The creator's own submission flow is unchanged — they still submit the same
  Analytics proof (video link or screenshot) as for any other clip; entering the view count is not
  something they do. The same "a Mod can't override another reviewer's entry, but Admin/Owner can" rule
  used for Qualifying Audience % applies here too.
- A blank submission clears the override and reverts to the automatic (0) number.

## Tier 1 audience verification

TikTok does not expose per-video audience-demographic data to anyone but the account owner, so this step is manual and human-reviewed — the following proof is **required** for every clip before it can earn anything:

1. **Analytics proof, 7 days after the POST went live** (Task 5 Part 3 — this is 7 days since the post's own publish date, **not** since it was submitted to Monetize):
   - **Video link (the only proof method):** an unlisted YouTube or Drive video link of their TikTok analytics. Recording must start from the home screen of the creator's phone or computer, show 2–3 seconds of the post itself playing, then navigate into that post's analytics and show all analytics data before ending.
   - **Screenshot upload has been removed** (Task 5 Part 2) — a creator can no longer submit a new screenshot, regardless of the clip's view count. **Existing clips that already have an accepted screenshot on file are unaffected:** it stays valid proof exactly as before (no resubmission required, no expiry), the reviewer can still enter a Qualifying Audience % against it, and the clip can still be approved and paid. Reviewers still see it **inline** in the review queue (private: only the clip's own creator and the Mod/Admin/Owner of that campaign can view it), served from Vercel Blob, which stays in place purely to keep serving these — nothing writes to it anymore.

   A clip holds one proof at a time: submitting a video link on a clip that still has an old screenshot removes it. There is no way to go the other direction (screenshot replacing a video link) any more.

**The 7-day gate (`awaiting_analytics`).** (On by default; an Owner can pause it per campaign, see "Pausing the 7-day wait on a campaign" below.) A creator submits just the post link — no proof field is shown at all yet. The clip sits in a pre-review status, `awaiting_analytics` (not a terminal status; approved/rejected/paid are unaffected), until BOTH of these clear:
- 7 days have passed since the post's own real publish date (`posted_at`, captured from ScrapeCreators at submission — confirmed live per platform: TikTok's `create_time`, Instagram's `taken_at_timestamp` [present even for a photo/carousel], YouTube's top-level `publishDate`), **and**
- the creator has submitted the video-link proof.

Only once both are true does the `status` column itself move from `awaiting_analytics` to `pending`. The reviewer's Pending queue and the History "Pending" tile, however, surface **both** statuses — Pending means "submitted, not yet Analytics Approved/Rejected," regardless of whether proof has landed yet, and each row shows its own analytics-proof link (or its absence) directly, so a reviewer never has to guess.

**A missing `posted_at` never silently counts as "7 days have passed."** If ScrapeCreators couldn't return a publish date (rate-limited, a later refresh usually fills it in), the clip stays locked indefinitely rather than guessing either way, until a Mod/Admin/Owner manually confirms the real date (a one-time action, refused if a date is already known).

**Early-unlock override.** A Mod/Admin/Owner can also unlock one specific gate-locked clip for proof submission immediately, regardless of `posted_at` math or whether `posted_at` is even known — `clips.analytics_unlocked_early_at`/`analytics_unlocked_early_by`, set via `unlockAnalyticsEarly`. This is a separate column from `posted_at`, which it never touches or backdates, so real post-age data stays accurate everywhere else it's used. It fires the same "you can now submit your Analytics proof" notification the daily cron sends on a natural unlock, and logs a `unlock_analytics_early` `clip_review_events` row. It refuses if the clip isn't actually gate-locked, or was already unlocked early, to avoid redundant notifications. The override applies only to the clip it's set on — it is never inherited by future clips or automatically re-applied, so every new submission still waits the full 7 days by default. (Used once, 2026-10-01, as a one-time ops action to unlock all 54 clips that were gate-locked platform-wide at the time.)

**Notification.** Once the 7 days elapse and the creator still hasn't submitted proof, a daily cron notifies them ("...you can now submit your Analytics proof"), sent at most once per clip, and a new announcement in a campaign's channels (see "Campaign channels"). A clip that already has proof (the retroactive case below, or a race with the cron) instead flows straight into `pending` silently — no notification, since the creator already did their part.

**Retroactive handling.** Every clip that was already `pending` before this gate existed already has proof (the old flow required link+proof together). A one-time migration backfilled each one's `posted_at` and re-bucketed by post age: 7+ days old stayed `pending` untouched; younger than 7 days moved to `awaiting_analytics` even though proof is already attached — no resubmission needed, it flows back into `pending` automatically once the window clears. A handful where ScrapeCreators couldn't return a date at all were also moved to `awaiting_analytics`, flagged for manual confirmation, per the same "never guess" rule above.

### Creator names in the brand report

The brand report is a read-only data feed for one campaign, opened by a signed link, that the brand's live tracker sheet pulls from (`lib/reports/brand-report.ts`). By default it carries **no creator identity**. An Owner (the platform Owner or the campaign's owner; not Admin or Mod) can turn on names for one campaign (`campaigns.brand_report_show_creators`) from **Brand report** on the campaign page (`setBrandReportCreators`), and turn it off the same way. While it's on, the posts feed has a last column, `Creator`, holding the username; nothing else about a creator is included. Anyone who can open the brand's sheet can then see it. The in-app Brand view is not affected and stays creator-identity-free. First use: Wayinvideo GTA6 (Dec 2026), for a creators dashboard in its tracker sheet.

### Pausing the 7-day wait on a campaign

An Owner (the platform Owner or the campaign's owner; not Admin or Mod) can pause the wait on one campaign (`campaigns.require_analytics_wait = false`; on by default for every campaign) from **Analytics proof timing** on the campaign page, and turn it back on the same way (`setAnalyticsWait`). First use: Wayinvideo GTA6, paused "for now" (Dec 2026).

While it's paused, on that campaign only:

- **Proof can be submitted as soon as the post is.** The proof box sits on the post from the moment it's added. There is no countdown or date calculation, and an unknown `posted_at` doesn't block it, so nobody has to confirm a post date.
- **Posts already waiting are included.** The gate is worked out live from the campaign, so nothing is written per post. A waiting post that already has proof on file moves into `pending` when the wait is paused (the daily cron does the same).
- **Nothing else changes.** Proof is still required, and Post Approve, the %, Analytics Approve, base pay and payouts work as before. A post still reads "Awaiting analytics" until its proof is in. The 7-day window for submitting the **post link** (see "Submission window" rules) is a different rule and stays.
- **No "live for 7 days" notice** is sent, and the early-unlock override has nothing to do.
- Screens and messages on the campaign drop the 7-day wait and the post-date confirmation; only the Owner's switch itself names it. A reviewer still sees "Post time unknown" on a Dashboard row whose post time couldn't be read, because that is about the submission window.

**Turning it back on** re-locks waiting posts that have no proof yet and are under 7 days old or have no known post date. Posts whose proof is already in stay in review and can still replace it. The setting means nothing on a campaign without analytics proof, or on a Base pay only campaign (which has no wait).

An early proof is read at whatever age the post is then, and nothing stops a post being approved and marked paid soon after it goes live; a paid CPM line is frozen at the views it had.

An Admin or Mod reads the proof and manually enters the **Qualifying Audience %** on the clip — this is never self-reported by the creator directly into a number field. Until the proof is attached and a % is entered, the clip shows a blocking warning and earns $0, even if it has cleared the view minimum.

If a creator never submits the analytics proof once unlocked, there's no automatic rejection or expiry — the clip just stays blocked, and the assigned reviewer gets an in-app notification reminding them to chase it up (this older per-campaign reminder is separate from the unlock notification above, and no longer fires for a clip still gated — it would always be a false alarm, since a gated clip can't have proof yet by construction).

## Base pay + CPM: one analytics proof

On a campaign that pays **Base pay + CPM** (e.g. Wayinvideo GTA6: $30 per post when at least 30% of the audience is US/UK/Canada/Australia, plus $2 CPM), a post needs **one** analytics proof, not two:

1. The creator submits the post. It waits ("Awaiting analytics") until **7 days after the post went live**, unless the campaign has paused that wait (Wayinvideo GTA6 has, see "Pausing the 7-day wait on a campaign"), in which case the proof can go in at once.
2. The creator attaches **one** screen recording (YouTube unlisted / Drive) of the post's analytics, including the audience by country.
3. An Admin/Owner **Post Approves** the content.
4. A Mod/CPE/Admin/Owner reads the tier-1 % (US, UK, Canada, Australia) off the recording, saves it, and clicks **Analytics Approve**. That one click decides both lines: base pay is credited when the % meets the campaign's minimum (otherwise refused with the reason), and CPM is priced on the views.
5. Owner/Admin mark base pay and CPM paid separately, as before.

- Correcting the % on an already approved post re-decides its base pay (unless that base pay is already paid).
- Rejecting the post also withdraws its unpaid base pay. Paid base pay is never taken back. An Admin/Owner reversing a rejection restores it.
- The approval is refused if base pay + CPM together would exceed the campaign's Total Budget.
- Base pay still has no view minimum; CPM keeps the campaign's.
- A **Base pay only** campaign is unchanged: one proof box on the post, no 7-day wait, Analytics Approve decides the post.
- Posts that already had an early base pay recording keep it on record; it is no longer asked for or reviewed separately.

## Two-step approval: Post Approved vs. Analytics Approved

Solves a retention problem: creators were dropping off while waiting the full 7-day analytics cycle for their only feedback signal. **Post Approved** gives them fast content-validity feedback without touching payout at all.

**Post Approved** (`clips.clip_approved`/`clip_approved_at`/`clip_approved_by`) is a pure content/eligibility check — do the post/clip itself follow every campaign guideline, brand-integration requirement, and CTA requirement (required brand slide present, caption hashtags, bio link, no violations)? It never involves audience %, views, or CPM — those are set later, only at Analytics Approved.

- **Independent of `status` and of the 7-day analytics gate.** Settable any time, including while a clip is still `awaiting_analytics` and before any proof exists — that's the whole point: a reviewer can give the fast content signal well before the 7-day/proof cycle finishes.
- **Admin/Owner only** — a Mod cannot Post Approve (see the Mod/Admin/Owner permissions above).
- **Never a payout signal.** It has zero effect on `cpm`/`earnings`/`payout` and zero effect on the campaign budget. Only Analytics Approve (below) ever sets those.
- **Never reset.** If a clip was Post Approved and is later Analytics-Rejected (bad proof, disqualifying audience, a mismatch caught late, etc.), the final outcome is a full Reject — no payout, regardless of the earlier Post Approved state. A clip can be `clip_approved = true` and `status = 'rejected'` at the same time; Post Approved is never a guarantee of payment.
- **One-way in the UI.** There's no "un-approve" — a bad Post Approve call is caught downstream by an Analytics-stage Reject instead.

**Analytics Approved** is the existing full-approval flow (proof + Qualifying Audience % → CPM/payout) — same mechanics *and* same permissions as always, just labeled "Analytics Approve" in the UI to distinguish it from Post Approve. This is what actually determines and locks in payout, and stays **Mod/Admin/Owner**, unchanged. Only Post Approve (above) is the new Admin/Owner-only action; Reject also stays Mod/Admin/Owner.

**Reversing an Analytics decision.** Analytics Approve/Reject already supports multi-round review in both directions — approving a previously-Rejected clip, or rejecting a previously-Approved one — gated by the normal Mod/Admin/Owner override rule (a Mod may act on an untouched clip or their own prior decision; Admin/Owner may always override anyone). **One exception: reversing a Rejection back to Approved specifically requires Admin/Owner**, even when the override rule alone would let the original rejecting Mod self-correct — undoing a rejection and letting a clip earn again is a judgment call, not a routine correction. The other direction (rejecting a previously-Approved clip) is unaffected — undoing a payout back to not-earning needs no extra gate. A reversal writes a normal `clip_review_events` row exactly like any other review action — no separate audit-trail shape. It never touches `clip_approved`/`clip_approved_at` (Post Approve stays a one-way, step-1-only flag either way), and never needs to re-trigger `cpm`/`earnings`/`payout` — those stay current via `setQualifyingAudiencePct`/view refreshes regardless of `status`, so a clip reversed back to Approved shows its already-correct payout immediately. In the UI, the reversal button appears wherever a Rejected clip is visible (the dashboard's condensed History and the full `/history` page) for Admin/Owner only. On a Base pay + CPM campaign the reversal is an Analytics Approve, which needs Post Approve and a saved tier-1 %, so both of those lists also show a rejected, unpaid post's analytics proof and the % box to Admin/Owner once the post has proof (`canEnterPctToReverse`). A creator can attach proof to a rejected post; neither that nor saving the % changes the rejection.

**Editing a rejection reason.** A rejected post's reason can be changed after the fact (`updateRejectionReason`; "Edit reason" under the reason on rejected posts, on the home page's Rejected list and the Dashboard). It changes only the reason text: the rejection, status, payout and everything else stay as they were. Same override rule as reviews: a Mod can edit a reason they wrote, Admin/Owner can edit anyone's, and "who wrote it" is the latest reject or edit event, so once an Admin rewords a Mod's reason the Mod can't put theirs back. A new reason is required (not blank, not identical to the current one). It's audited (`edit_rejection_reason` event carrying the new wording; earlier wording stays on the previous reject/edit event) and the creator is **not** notified: they simply see the new wording on their post (there is no "edited" marker either).

**Reviewer UI** shows four actions per clip: Post Approve, Analytics Approve, Reject, Delete (Owner/Admin only, unchanged from Task 5).

**Creator-facing display:** a green "Post Approved" badge appears as soon as it's set, shown additively alongside — never instead of — the clip's real status. A clip can show "Post Approved" plus "Awaiting analytics" at the same time; Post Approved has no bearing on when the proof-submission field unlocks, which is strictly the 7-day rule (or immediate on a campaign that has paused it).

**Naming:** "Post Approved"/"Post Approve" is the display name for step 1 everywhere user-facing; the underlying `clips.clip_approved`/`clip_approved_at`/`clip_approved_by` columns, `clipApprove()`, and the `clip_approve` audit action keep their original names.

**History filter** is a seven-option dropdown of workflow stages ("what is this clip waiting on next?"), in this order:

| Label | Condition |
|---|---|
| All Submissions | no filter |
| Waiting for Post Approved | `clip_approved = false` and `status != rejected` |
| Waiting for Analytics Approved | `clip_approved = true` and `status` in (`awaiting_analytics`, `pending`) |
| Waiting for Audience % | `clip_approved = true`, `status = approved`, and `qualifying_audience_pct` is null |
| Waiting for Payment | `status = approved`, `paid_status != paid`, and `qualifying_audience_pct` is not null |
| Paid | `paid_status = paid` |
| Rejected | `status = rejected` |

A rejected clip is excluded from "Waiting for Post Approved" because it's a dead end, not waiting on anything. The two steps are independent, so a clip Analytics Approved without ever being Post Approved still shows under "Waiting for Post Approved" (step 1 genuinely wasn't done) as well as "Waiting for Payment". The summary tiles above the list (Submitted, Waiting, Pending, Approved, Rejected, Paid, Total Views, Approved Views) are separate from the dropdown and unchanged.

**"Post", not "clip", in the UI.** Everything users see says post/posts (labels, hints, buttons, error messages, notification text). "Clip" remains the internal name throughout the code, database and this spec. The one remaining use of the word is "clipping" in the landing-page copy and site description, which names the product category. The home page's top row also has a "Total views" tile: every post on the campaign, any status, manual override winning (the same number as the Dashboard's Total Views).

**Post numbers.** Every post row shows a gold "#N" badge: N is its position in submission order, so with 282 posts a reviewer can tell them apart and refer to one by number. Reviewers see the campaign-wide number (#137 = the 137th post ever submitted to the campaign) plus a small "their #5" beside the creator's name, which is that creator's own count. Creators see only their own sequence (#5 = their 5th post), so "update my post #5" matches the reviewer's "their #5". Creators are never given the campaign-wide number: its gaps would reveal how many posts other creators submitted. The number is the same in every list and filter (it's computed over the whole campaign before any filter, `loadPostNumbers`), and deleted posts keep their place in the sequence: deleting one leaves a gap instead of renumbering the rest, so a number someone already quoted keeps meaning the same post. Computed from `submitted_at` (ties broken by id); nothing is stored.

**Naming and creator scope.** The filterable page (route still `/campaigns/[id]/history`; internal names unchanged) is labeled "Dashboard" in the nav and as its page heading. Clicking a creator's name in the home page's Creators roster opens it scoped to that creator (`?creator=<id>`): the summary tiles and the row list both narrow to their clips, and the status/date filters keep working within that scope. A "Viewing: <username>" line with a "View all creators" link shows above the filters. The `creator` param is never trusted: `getCampaignCreator` must resolve it to a real creator on this campaign (username looked up server-side), otherwise it's ignored and the unscoped view shows. The scope is always ANDed with the campaign scope, so it can never reach another campaign's clips, and a creator's own view ignores it.

**Money tiles.** Under the count tiles, the Dashboard shows "Paid out" (sum of payouts on clips marked paid) and "Owed" (sum of payouts on Analytics Approved, unpaid clips) — the same definitions as the home page's campaign-wide "Paid so far"/"Owed". They follow the date range and the creator scope, so on a creator's scoped Dashboard they show that creator's money (matching their Owed in the roster), and they ignore the status dropdown like every other tile. The existing "Paid" count tile is now labeled "clips" to tell it apart.

**Audience % from History.** Analytics Approve doesn't require a Qualifying Audience %, so a clip can be approved with no % and therefore no payout (it can't be paid). "Waiting for Audience %" surfaces those clips, and each of their History rows has the same % entry form as the dashboard (`PctForm`, shared). Saving it computes `cpm`/`earnings`/`payout` via `setQualifyingAudiencePct`, which moves the clip into "Waiting for Payment". The two buckets are disjoint by construction (one needs a %, the other requires one). One edge: a clip Analytics Approved but never Post Approved, with no %, appears in neither bucket (it shows only under "Waiting for Post Approved"), because "Waiting for Audience %" requires both steps done. None exist today.

**Inline Reject.** Rows that don't already carry the full review form get a Reject-with-reason control (same `reviewClip` reject path, same role/override rules enforced server-side): the dashboard's "Analytics Approved — awaiting payment" list and every History row that is not already rejected or paid — including "Waiting for Payment" clips, whose earnings are already showing. Rejecting one is allowed (subject to the override rule: a Mod can only reverse their own approval, Admin/Owner anyone's); a paid clip is locked and never gets the control. Rule: `canRejectInline` in `rules.ts`.

**Naming:** the status badge, the dashboard section ("Analytics Approved — awaiting payment") and the History "Analytics Approved" tile all say "Analytics Approved" for `status = approved`. "Post Approved" remains the separate step-1 badge.

**Mark paid from History.** Every approved, unpaid History row (most usefully under "Waiting for Payment") has a "Mark paid" button for Admin/Owner only, the same `markPaid` action as the dashboard's "Approved — awaiting payment" list, so the role check, budget cap, and approved + unpaid + payout > 0 rules apply identically (enforced server-side). Once paid, the row moves from "Waiting for Payment" to "Paid" on the next load.

**Backfill (existing clips, applied once on deploy):** clips already `approved` or `paid` → `clip_approved = true` retroactively (they already passed full review, so they clearly passed the content bar too). Clips `rejected` → left `false` (a past rejection stands; not implied to have been content-approved). Clips `pending`/`awaiting_analytics` → left `false` — genuinely not yet Post Approved; reviewers work through them going forward with the new button.

## Payout formula

Each campaign sets its own three parameters; the formula shape is fixed platform-wide.

The Owner can edit a campaign's Base Rate, Divisor, and Max Pay Per Post at any time; changes apply only to clips reviewed/paid going forward and are not applied retroactively to already-earned amounts.

**Per-post pay-term pins.** A post's earnings are recalculated from the campaign's *current* terms whenever its views refresh or its audience % is saved, so changing a campaign's terms would otherwise re-price older posts too. Each pay term has a nullable per-post pin (`clips.base_rate_override`, `divisor_override`, `max_pay_per_post_override`, `view_minimum_override`): the formula uses the pin when set, else the campaign's value. Null is the normal case. First use: Hair u moved from $1.00 to $0.50 for posts submitted (to the app, UTC) on/after 2026-09-24, via a one-time script; the campaign's Base Rate became $0.50 and every older post was pinned at $1.00.

**Editing pay terms on a live campaign ("Pay & limits", Owner/Admin).** The campaign page lets Owner/Admin edit Base Rate, Divisor, Max Pay Per Post, View Minimum, Total Budget and the Daily Submission Limit. Saving a changed pay term first pins the *old* value onto every post already in the campaign (paid and deleted included) that doesn't already have its own pin, then updates the campaign, in one transaction — so posts already submitted keep the terms they were submitted under, and only posts submitted afterwards use the new ones. Total Budget and the Daily Submission Limit apply immediately. Total Budget may be set to any non-negative amount, even below what has already been paid out (the budget cap then blocks further approvals/payments until it's raised). Blank fields are rejected, never reset to a default.

```
CPM      = min(Qualifying Audience % ÷ Divisor, 1) × Base Rate
Earnings = CPM × (Views ÷ 1000)
Payout   = min(Earnings, Max Pay Per Post)
```

**Base Rate is a ceiling on CPM, not just a multiplier.** The Divisor is the qualifying threshold: below
it, CPM scales proportionally as usual. At or above it, CPM stays flat at Base Rate — a clip can't earn
a higher CPM by clearing the threshold with room to spare. (78% qualifying with a 50 Divisor is *not*
worth $1.56 CPM at a $1.00 Base Rate; it's worth $1.00, same as exactly 50% or a full 100%.)

| Parameter | Set by | Default |
| --- | --- | --- |
| Base Rate | Campaign | e.g. $1.00 |
| Divisor | Campaign | 50 |
| Max Pay Per Post | Campaign | e.g. $500 (varies per campaign — not global) |
| Qualifying Audience % | Admin/Mod, per clip | — (manually entered from proof) |
| View Minimum | Campaign | e.g. 1,000 views |
| Total Budget | Campaign | e.g. $10,000 — approvals/payouts stop once spent |
| ~~Mod Mark-Paid Threshold~~ | retired | No longer used: only Admin/Owner mark paid. The column remains (always 0) but nothing reads it |

**Worked example** (Divisor 50, Base Rate $1.00): a clip with 25% qualifying audience → CPM = (25÷50)×$1.00 = $0.50. At 4,000,000 views → Earnings = $0.50 × 4,000 = $2,000 → capped at the campaign's Max Pay Per Post (e.g. $500), so the clip pays out $500, not $2,000.

Nothing is owed until a clip is: (1) approved, (2) past the campaign's view minimum, and (3) has the analytics proof attached and a Qualifying Audience % entered.

### Campaigns that don't use analytics

A campaign can opt out of analytics (`campaigns.require_analytics_proof = false`; on by default for every campaign). It is paid on views alone:

- **No proof, no 7-day wait, no Qualifying Audience %.** A new post goes straight to the review queue (`pending`), is priced from its views the moment it's submitted, and a reviewer approves it in one step ("Approve", not "Analytics Approve"). Creators see no proof prompts and can't submit proof; reviewers see no proof line or audience-% box, and the server refuses both.
- **Every post is priced at a fixed 100% qualifying audience.** Because Base Rate is the CPM ceiling (above), 100% reaches the ceiling whenever the Divisor is 100 or less, so a post earns exactly the **Base Rate per 1,000 views** — e.g. Base Rate $0.10 → 100,000 views = $10.00. A Divisor above 100 would pay less than the Base Rate. Max Pay Per Post, View Minimum and Total Budget apply exactly as before.
- **No proof reminders and no "you can now submit proof" notices** are sent for these campaigns.
- Only the Owner can switch a campaign over (`disableAnalyticsProof`). It moves every post still stuck awaiting analytics into the review queue and re-prices the unpaid, non-rejected ones from their current views; **paid posts are never touched.** There is deliberately no switch back: re-enabling proof would zero the payout of any approved-but-unpaid post that never had proof, and that needs a business decision first.

Once a campaign's Total Budget is fully spent, no further clips are approved or paid out on it — the Owner/Admin sees remaining budget and can raise the cap or close the campaign.

### Budget card

On the campaign page, for **everyone on the campaign** (Dec 2026; creators previously saw no budget figures).

- **Spent = paid + approved-but-not-yet-paid** (CPM payout and base pay alike), so committed money is visible before it is paid. Remaining = Total Budget − spent, never below 0. The bar has a solid segment (paid) and a lighter one (approved, not paid); it stops at 100% and the label reads "Budget fully committed".
- Under it: remaining, approved not yet paid, posts still to review (a count only), and % of budget used.
- **Effective CPM** = spent ÷ (all posts' views ÷ 1,000). Shown to Owner, Admin, Mod and Brand; **never to creators**.
- The "top it up" warning (committed ≥ 90%) is for Owner, Admin and Mod only.
- Hidden when the campaign has no budget (zero or missing).
- Display only: it changes no approval or payment rule. The cap is still enforced against money already **paid** (`budget_spent`), so approved-but-unpaid money can add up to more than the budget.
- Arithmetic: `budgetSummary` (`lib/campaigns/budget.ts`); data: `getCampaignBudget` (`lib/clips/service.ts`), the same sums as the reviewer dashboard.

## Fraud prevention & rate limits

- **Duplicate/stolen-link detection** — flag a submitted URL that has already been submitted by another creator, or that shows signs of not belonging to the submitting creator.
- **Multi-round review** — Admins/Mods can approve or reject a clip more than once over its lifetime (not a one-shot decision), each rejection carrying a required reason — used in particular when bot-like behavior is suspected (e.g. sudden unnatural view/like spikes).
- **Submission rate limit:** 100 clip submissions per creator per day by default — configurable per campaign by the Owner.

*At launch, bot-behavior detection is fully manual* — no automated flagging. Admins/Mods judge suspicious view/like patterns themselves when deciding whether to reject with a reason. Automated detection (ratio checks, velocity thresholds) is a future enhancement, not required for v1.

## Clip deletion

**Owner/Admin only** — a Mod or Creator has no delete option anywhere in the UI, and the server refuses
the attempt regardless. Works on a clip in **any** status: pending, approved-unpaid, rejected, or paid.

- **Soft delete, never a hard `DELETE`.** The row gets `deleted_at`/`deleted_by` set and drops out of
  every list and query app-wide — the review queue, both clip-history views, and the creator roster's
  aggregates (clip count, views, earned, owed) — but the row itself, its payout math, and its
  `clip_review_events` audit trail stay intact, the same treatment already given to anything ever paid.
- A `clip_review_events` row is logged for the deletion (actor, timestamp, and the clip's prior status),
  same as an approve/reject decision.
- **The deleted clip's URL frees up** for resubmission — by the same creator or a different one — since
  the uniqueness check on `(campaign_id, url)` only applies to non-deleted rows. **Exception:** a clip
  that was ever **paid** keeps its URL permanently blocked even after deletion, so it can never be
  resubmitted and re-earned a second time.
- The frontend confirms before submitting a delete; there's no "undo" once it's confirmed.

## Notifications

New capability (the original Monetize build had none). **In-app only** — no email, no Discord bot.

**Delivery:** a bell icon with a dropdown list, notifications persist until the user dismisses them (standard SaaS pattern) — not a disappearing toast.

**Events that trigger a notification** (kept to the essentials): clip approved, clip rejected (with reason), payout marked paid, a reviewer reminder when a clip's proof is still missing 7 days after submission, and (Task 5 Part 3) a creator notification once their clip's 7-day analytics window clears and they haven't submitted proof yet — sent at most once per clip.

## Eligible platforms

Each campaign accepts posts from any combination of **TikTok, Instagram, YouTube and X**. The Owner picks them when creating the campaign, and Owner or Admin can change them later from the campaign page ("Eligible platforms"). At least one must stay on. Changing the list only affects **new** submissions; posts already submitted stay as they are.

X links are accepted as `x.com` or `twitter.com` post links (`/<handle>/status/<id>`, with or without `/photo/1`, `/video/1`, tracking parameters, or the `/i/web/status/<id>` share form) and are stored as `https://x.com/<handle>/status/<id>`. The numeric post id is the duplicate key, so the same post in any spelling is one post. X reports views for every post type, so there is no manual view entry for X; a post with no view count from X shows 0.

## Role assignment

Every campaign has the same cast: **Owner, Admin, Brand, Mod/CPE, Creator**. Creators sign up themselves; everyone else is *promoted from signed-up accounts* (the person must have signed in once, which creates their account here).

| Role | Scope | Who assigns | Where |
| --- | --- | --- | --- |
| Admin | Platform-wide, every campaign | **Platform Owner only** | Header "Team" page (`/team`) |
| Mod / CPE | Any number of campaigns, assigned one by one | Owner or Admin | That campaign's page, "Mod / CPE" |
| Brand viewer | One campaign at a time, read-only | Owner or Admin | That campaign's page, "Brand viewers" |

- Each form is a username box with a dropdown of eligible signed-up accounts (the Owner, Admins, and people already holding that role on this campaign are left out).
- **Mod/CPE** reviews posts on each campaign they're assigned to. They can Analytics Approve, reject, enter the audience %, generate invite links and refresh views. They **cannot** mark paid, delete, Post Approve, change settings, or assign roles. "CPE" is an internal label; in the app it is the Mod role.
- **Only Owner and Admin mark paid.**
- A creator can also be made a Mod/CPE on a campaign they joined: both memberships are kept and the Mod role wins. A Mod/CPE can never review, price or otherwise act on their **own** posts (another Mod, an Admin or the Owner has to).
- A person can't be both Mod/CPE and Brand viewer on the same campaign, and an Owner/Admin can't be given a campaign-scoped role (they already see every campaign).

## Campaign channels

A Discord-style panel on every campaign page, in the right-hand column (on a phone it is a collapsed card between the stats and the "Add a post" card). Clicking a channel expands it; one channel is open at a time.

**Nine channels, fixed:** announcements, post-requirements, cpm-calculation, bonus, link-in-bio-cta, content-brief, content-example, assets, how-to-submit-posts. There is deliberately no chat channel and no "submit your posts" channel (submission already has its own card).

- **Who posts:** Owner and Admin only (create, edit, delete). Mods do not post.
- **Who reads:** creators on the campaign, its Mods, Admin and Owner. **Brand viewers never see the channels** (the service refuses them).
- **Content:** a title, a plain-text message (links in the text are clickable; nothing is rendered as HTML) and up to 3 http/https links (e.g. Drive, Dropbox). Links only, no file uploads.
- **Notifications:** a new post in **announcements** (only) sends every creator on that campaign a bell notification (type `announcement`). Editing a post never re-notifies.
- **Unread:** each channel shows an "N new" badge per viewer (other people's posts newer than the viewer's last open of that channel); opening the channel clears it.
- Everything is scoped by `campaign_id`; deleting a campaign deletes its channel posts and read markers.

## Payouts

The app calculates what's owed but **never moves money**. Actual payment happens manually on Discord, outside the platform. In-app, an Admin/Mod/Owner marks a clip **"Mark paid"** once payment has actually been sent, which moves it out of "Still Owed." No payment processor, no tax handling, and no FTC paid-partnership tagging enforcement are in scope.

## Tech stack & architecture

- **Framework/hosting:** Next.js on Vercel, source on GitHub (kept from the current build).
- **Scale target:** thousands of creator/reviewer accounts spread across many independent campaigns — implies the data model must be tenant-scoped from the start (every core table keyed by campaign\_id), not retrofitted later.
- **External dependency:** ScrapeCreators API for view/like/metadata refresh — needs a background job (Vercel Cron or similar) for scheduled refresh plus the existing manual "Refresh views now" trigger, with sensible rate/credit-usage handling given ScrapeCreators is metered per request.
- **File storage:** Vercel Blob (private store, `BLOB_READ_WRITE_TOKEN`) holds only analytics-proof screenshots, and only for clips under 10,000 views; images are served through an access-checked route (`/api/proof/[campaignId]/[clipId]`), never a public URL. The video-link option stays external (YouTube unlisted / Drive).
- **Database:** Postgres, provisioned directly through Vercel's Storage/Marketplace tab (Neon-backed) — no separate Neon or Supabase account.
- **Auth:** turnkey provider (e.g. Clerk), chosen and fully implemented end-to-end — handles multi-role (Owner/Admin/Mod/Creator), platform-wide and per-campaign scoping. **Login is an emailed 6-digit code** (no passwords, so no forgot-password flow); the username is kept as the display name used across the app.
- **Creator onboarding:** two ways in, both landing in the same `campaign_creators` row.
  - **Self-serve sign-up** (homepage "Sign Up as a New Creator" -> `/sign-up`): email + username, then a 6-digit code emailed by Clerk (no password is collected). Then `/onboarding`: about you (name, birthday, gender, country, phone, **Discord username**, terms), creator type (Faceless / Face), social accounts (platform + username + language, at least one), up to 3 showcase video links (optional), profile picture (required, stored as the Clerk avatar), review, then a **mandatory Discord step**: Next stays blocked until "Join Community" is clicked. The app can't see Discord, so this records the click (`creator_profiles.discord_join_clicked_at`), not confirmed membership. Finishing lands on `/explore`. Until onboarding is finished, `/` and `/explore` send the account back to `/onboarding` (only accounts carrying the Clerk `unsafeMetadata.signupFlow = "creator"` flag; older accounts are never affected).
  - **Discord username** is a required field in the first onboarding step (2-32 letters, numbers, dots or underscores; a leading @ is dropped; the old `name#1234` form is still accepted), so the team can find the creator in the Discord server. Stored as `creator_profiles.discord_username` (null only for the few profiles saved before this field existed).
  - **Creator details for Owner/Admin.** The campaign home page's Creators list has a "Details" link per creator (Owner/Admin only) to `/campaigns/[id]/creators/[creatorId]`: the creator's Username and Discord username together, plus everything from their onboarding form (name, birthday/age, gender, country, phone, creator type, social accounts, showcase links, terms/Discord/onboarding dates). It's sensitive, so Mods, creators and Brand get "not found", and it only reaches creators who are members of THIS campaign. A creator who joined by invite link before self-serve sign-up has no form: the page shows the username and "No onboarding form on file".
  - **`/explore`**: every ACTIVE campaign (name, brand, platforms only) with a one-click Join (`joinActiveCampaign`, `invite_link_id` null). Paused/closed/archived campaigns can't be joined; a suspended creator stays suspended.
  - **Invite links** still work as before: an Owner or Mod generates a reusable invite link per campaign, active until revoked. A new creator arriving from one goes through sign-up + onboarding, then back to the invite.
- **Sign-in:** one Clerk sign-in page for every role. The homepage "Sign In as Existing Creator" and the header's "Owner / Admin Sign In" (`/sign-in?as=admin`, wording only) both use it; email + 6-digit code only (Clerk's Password is turned off; every existing account already had a verified email).

## Technical operations

The sections below fill gaps between the business spec and an actually-buildable system — defaults chosen where no explicit decision was made; flag if any should change.

### API / route design

No public REST API is needed — this isn't consumed by external clients. Use **Next.js Server Actions**, colocated by domain, validated with `zod` schemas on every input:

- **Campaigns:** `createCampaign`, `updateCampaignSettings`, `pauseCampaign`, `closeCampaign`, `reopenCampaign`, `transferCampaignOwnership`
- **People:** `generateInviteLink`, `revokeInviteLink`, `addAdmin`, `addMod`, `removeMod`, `addBrand`, `removeBrand`, `removeCreator`, `changeRole`
- **Clips:** `submitClip`, `deleteClip` (delete-and-resubmit pattern), `refreshViews` (manual + a scheduled version for Vercel Cron)
- **Review:** `reviewClip` (approve/reject with reason), `setQualifyingAudiencePct`, `attachVideoProof`, `markPaid`
- **Notifications:** `listNotifications`, `markNotificationRead`

### Security

- **Sign-in codes & sessions:** handled natively by Clerk — no passwords are stored or handled, no custom crypto code needed.
- **Devices (signed-in sessions):** the header's account menu → Manage account has a "Devices" tab (a Clerk custom profile page: `components/account-menu.tsx` + `devices-panel.tsx`). It lists every device signed in to the account (device, browser, location/IP, last active, "This device" marker) and lets the user sign any other one out, or all others at once, via Clerk's own `user.getSessions()`/`session.revoke()`. Clerk scopes both calls to the signed-in user, so it can only ever touch their own sessions. Shown to every signed-in user, not only admins; the current device has no button there (use the menu's Sign out).
- **API-level rate limiting** (distinct from the business-level 100/day submission cap): throttle login attempts and invite-link redemption attempts, e.g. via Upstash Redis or Vercel Edge Middleware.
- **Input validation:** `zod` on every Server Action; submitted clip URLs are validated against expected TikTok/Instagram/YouTube/X URL patterns before a ScrapeCreators call is made, rejecting anything malformed up front.

### Bootstrap process

There's no self-signup path for the platform Owner (by design — exactly one exists). The first Owner row is created by a one-time seed script run during initial deployment, setting `is_platform_owner = true` — never exposed through any UI route.

### ScrapeCreators failure handling

Wrap every call in try/catch with retry-with-backoff (e.g. 3 attempts). On failure, keep showing the last-known-good `views`/`likes` values rather than zeroing them out, and surface a small "stats may be outdated" indicator using `last_refreshed_at` rather than blocking the page.

### Error monitoring & logging

Sentry (or Vercel's built-in observability) for exception tracking. `clip_review_events` already doubles as a structured audit log for review actions; no separate logging system is required for that specific need.

### Environments & secrets

`DATABASE_URL`, Clerk keys, and `SCRAPECREATORS_API_KEY` live in Vercel's environment variables (scoped to Production/Preview/Development), never committed to the repo. Vercel's preview deployments (one per PR) serve as staging before promoting to production.

### Indexes

Beyond the uniqueness constraints already in the schema: `clips(campaign_id, status)` for the review queue, `clips(campaign_id, creator_user_id, submitted_at)` for the daily-limit check and a creator's own clip list, and `notifications(user_id, read)` for the bell dropdown. Full detail lives in the Database Schema tab.

### Timezone handling

All timestamps stored in UTC. The 7-day analytics-proof window and the daily submission-limit reset are both computed in UTC uniformly, not per-campaign local time — flag if a campaign needs its own timezone instead.

### Legal basics

A lightweight privacy policy should exist at launch, covering stored usernames/passwords (via Clerk), stored analytics-proof links, and campaign/creator data — standard financial-services compliance doesn't apply since payouts happen outside the app on Discord. This still needs a human (ideally legal) review, not something Claude Code should draft as binding legal text.


## Design system

Brand reference: [usemonetize.co](https://usemonetize.co/), restyled (Oct 2026) after [propgda.com](https://www.propgda.com/): calm editorial dark theme — pure black, one amber accent, light-weight sans headlines, hairline cards, no glows or gradient fills.

### Colors

```css
--bg-primary: #000000;       /* page background */
--bg-secondary: #000000;     /* panels */
--text-primary: #FFFFFF;
--text-secondary: #A3A3A3;   /* muted/secondary text */
--accent-gold-light: #FFB433; /* the single amber accent (Tailwind `gold.light`; token names kept) */
--accent-gold-dark: #C98A1C;
--accent-gradient: #FFB433;  /* flat on purpose — no gradient fills */
--border-gold: #FFB433;      /* used at reduced opacity for outlines/pills */
--border-subtle: #2A2A2A;    /* low-contrast dividers */
```

### Shape & component language

- Fully rounded pill-shaped buttons and badges: flat amber with black text on primary actions; secondary = white text on an amber outline.
- Cards: a hairline 8%-white border on a 3%-white fill, ~22px radius. No glows, no gradient borders.
- Emphasis word in a marketing headline: white text inside an amber-outlined pill, the rest of the line grey (#C2C2C2).
- Toggle switches: dark track, white knob.

### Typography

Manrope everywhere. Headlines at medium weight (500) with tight tracking (≈ -0.045em to -0.05em, line-height ≈ 1.02–1.06); body 15–16px with slightly tight tracking. No serif or italic accents. Semibold/bold only where dense data needs it (numbers, table emphasis).

### Implementation

Tailwind CSS + shadcn/ui, with the tokens above wired into Tailwind's theme config (`tailwind.config.ts`) rather than hardcoded per component, so the palette stays a single source of truth. shadcn components get restyled to the amber/black palette and pill shape rather than left at their default look.

## Testing strategy

Full coverage: unit + integration + e2e.

- **Unit:** Vitest, covering business logic in isolation — the payout formula (CPM/Earnings/Payout math, including the Max Pay Per Post cap, and who may mark paid), role/permission resolution, and the daily submission-limit calculation.
- **Integration:** Server Actions tested end-to-end against a real test database (a disposable Postgres schema or a tool like Testcontainers) — this is where the cross-tenant isolation tests from Task 1 belong, plus things like "a Mod above the pay threshold gets rejected."
- **E2E:** Playwright, simulating real flows in a browser — at minimum: a creator signs up via invite link and submits a clip; an Admin/Mod reviews, sets Qualifying Audience %, and approves it; a payout appears and gets marked paid.
- **CI:** tests run automatically on every pull request via GitHub Actions before merge — flag if a different CI setup is preferred.


## Open questions & next steps

**All open questions are now resolved.** This spec is ready to hand to Claude Code for implementation — starting with the database schema (tables, relationships, tenant-scoping), then auth (Clerk) and campaign CRUD.
