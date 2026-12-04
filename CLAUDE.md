# Monetize — Project Memory

This file is read automatically by Claude Code at the start of every session in this repo.
Full context lives in `/docs/PRODUCT_SPEC.md` and `/docs/DATABASE_SCHEMA.md` — read both before
touching any code that involves campaigns, roles, clips, or payouts.

## What this is
A multi-tenant SaaS platform for running paid TikTok/Instagram/YouTube/X clipping campaigns.
Brands each get a campaign with their own payout formula; creators submit clip links; Admins/Mods
review and verify; payouts are calculated in-app but paid out manually on Discord (this app never
moves money).

## Tech stack (fixed — do not substitute without asking)
- **Framework:** Next.js, deployed on Vercel
- **Database:** Postgres, provisioned through Vercel's Storage/Marketplace tab (Neon-backed) — do
  not set up a separate Neon or Supabase account
- **Auth:** Clerk — sign in and sign up with an emailed 6-digit code (no passwords); username is kept
  as the display name
- **External data:** ScrapeCreators API (https://scrapecreators.com/) for views/likes/post
  metadata on TikTok/Instagram/YouTube/X — public-data lookups only, no OAuth, no creator
  account-connect flow. See docs/PRODUCT_SPEC.md → "Clip data layer" for scope limits.
- **File storage:** Vercel Blob (private) — serves already-accepted analytics-proof screenshots only;
  new screenshot upload was removed (Task 5 Part 2), so nothing writes to it anymore
- **Source control:** GitHub, connected to the Vercel project

## Non-negotiable architectural rule
**Every campaign-scoped table carries `campaign_id`, and no query touching campaign data is ever
written without filtering by it.** This is a multi-tenant app serving many brands — a bug that
leaks one campaign's clips, creators, or financials into another campaign's view is the single
worst class of bug this app can ship. When in doubt, over-scope rather than under-scope.

## Roles (four: Owner, Admin, Mod, Creator)
Each role's exact permissions are fully enumerated in docs/PRODUCT_SPEC.md → "Roles & permissions"
(with dedicated "(detailed)" subsections per role). Don't infer permissions — look them up there.
Quick summary:
- **Owner** — exactly one platform-wide Owner; also one Owner per campaign (transferable). Top
  authority, no restrictions.
- **Admin** — platform-wide, automatically active on every campaign, strict superset of Mod. Made by
  the platform Owner only (header "Team" page).
- **Mod / CPE** — assigned per campaign by Owner/Admin, on any number of campaigns (once each). Reviews posts but can
  never mark paid, delete or Post Approve. **Only Owner and Admin mark paid.**
- **Brand** — read-only viewer, assigned per campaign by Owner/Admin, one campaign at a time.
- **Creator** — self-serve sign-up + onboarding (/sign-up -> /onboarding -> /explore), then joins active campaigns in one click or via reusable invite links, fully isolated from other creators'
  data.

## Payout formula (fixed shape, per-campaign parameters)
```
CPM      = (Qualifying Audience % ÷ Divisor) × Base Rate
Earnings = CPM × (Views ÷ 1000)
Payout   = min(Earnings, Max Pay Per Post)
```
`Base Rate`, `Divisor`, `Max Pay Per Post`, `View Minimum` and `Total Budget` all live on the
`campaigns` row — never hardcode them. (`mod_mark_paid_threshold` is retired and unused.) Full detail and a
worked example are in docs/PRODUCT_SPEC.md → "Payout formula".

**Pay types (`campaigns.payout_type`, Nov 2026):** `cpm` (the formula above), `base_pay` (a fixed
`base_pay_amount` per approved post; views tracked but never change earnings) or `base_pay_cpm` (both on the
same post, e.g. Wayinvideo GTA6: $30 + $2 CPM). Base pay is its own line on the clip (`clips.base_pay_*`).
**Base pay + CPM uses ONE analytics proof (Dec 2026):** the usual video link (after the 7-day gate, unless the
campaign has paused it, see "Verification flow"), then Post Approve, then the
reviewer saves the tier-1 (US/UK/CA/AU) % and clicks Analytics Approve, which decides BOTH lines — at or above
`base_pay_min_tier1_pct` the base pay amount is snapshotted onto the post, below it base pay is refused (CPM is
still earned). There is no separate early base pay recording (`usesSingleProof`). Rejecting the post withdraws
unpaid base pay; paid base pay is never taken back. A base-pay-only campaign keeps its own proof box (no 7-day wait). Max Pay Per Post caps the CPM
line only. Base pay and CPM are marked paid separately (Owner/Admin), both count against Total Budget. A post's
total = approved base pay + approved CPM payout. See lib/clips/base-pay.ts and lib/clips/rules.ts.

## Submission window
A post link must be submitted within **7 days** of the post going live on its platform
(`clips.posted_at` from ScrapeCreators, never the submission time) — later submissions are refused and
nothing is saved. If ScrapeCreators can't return the post time, the clip is accepted and shown to
reviewers as "post time unknown" for a manual check. See `isSubmittedTooLate` in lib/clips/rules.ts.

## Verification flow
**Exception:** a campaign with `campaigns.require_analytics_proof = false` (Efootball Diwali) skips all of this —
no proof, no 7-day gate, no Qualifying Audience %; posts go straight to `pending`, are priced at a fixed 100%
audience (= Base Rate per 1,000 views, since Base Rate is the CPM ceiling) and are approved in one step. Always
read the flag off the campaign row; never special-case a campaign id. One-way switch: `disableAnalyticsProof`.

A clip needs analytics proof — a video link (YouTube unlisted / Drive) — before an Admin/Mod can enter a
Qualifying Audience %. Screenshot-upload proof was removed (Task 5 Part 2): a video link is the only way
to submit NEW proof, but a clip with an already-accepted screenshot on file (Vercel Blob) keeps it and
stays valid, no resubmission required.

**7-day gate (Task 5 Part 3):** a clip can't receive proof until 7 days have passed since the POST's own
publish date (`clips.posted_at`, captured from ScrapeCreators — never since submission). Until then it
sits in `awaiting_analytics`, a pre-review status invisible to the reviewer's default queue. A null
`posted_at` never counts as "7 days have passed" either way — see `analyticsGateState` and `setPostedAt`
for the Mod/Admin/Owner manual fallback. See docs/PRODUCT_SPEC.md → "Tier 1 audience verification" before
changing this flow.

**The 7-day gate can be paused per campaign** (`campaigns.require_analytics_wait = false`; default true;
Wayinvideo GTA6, "for now"): proof is accepted as soon as the post is submitted, an unknown `posted_at` doesn't
block it, and posts already waiting are included. Proof, review and the 7-day *submission* window are unchanged.
Owner-only and reversible (`setAnalyticsWait`, "Analytics proof timing" on the campaign page). Always pass the
campaign row to `analyticsGateState`; never special-case a campaign id.

## Conventions
- Prefer server actions / route handlers that go through a single tenant-scoped data-access layer
  (see build step 4) rather than ad hoc Postgres queries scattered through components.
- Keep the ScrapeCreators integration isolated behind one module so its cost/rate-limit handling
  and caching live in one place.
- When a spec detail is ambiguous or missing, stop and ask rather than guessing — this project has
  a habit of encoding business rules as exact numbers (thresholds, limits, caps); silently
  approximating one is worse than asking.

## Design system (see docs/PRODUCT_SPEC.md → "Design system" for full detail)
Brand reference: usemonetize.co, restyled after propgda.com — calm editorial dark theme. Built with
Tailwind CSS + shadcn/ui, restyled to these tokens (wire into `tailwind.config.ts`, not hardcoded per
component; the `gold.*` token names are kept but now hold the single amber accent):
```css
--bg-primary: #000000;
--bg-secondary: #000000;
--text-primary: #FFFFFF;
--text-secondary: #A3A3A3;
--accent-gold-light: #FFB433;
--accent-gold-dark: #C98A1C;
--accent-gradient: #FFB433;   /* flat — no gradient fills */
--border-gold: #FFB433;
--border-subtle: #2A2A2A;
```
Manrope everywhere, headlines at medium weight with tight tracking; no serif/italic accents. Flat amber
pill buttons (secondary: amber outline), hairline 8%-white cards, no glows. A headline's key word goes in
an amber-outlined pill with the rest of the line grey.

## Testing (see docs/PRODUCT_SPEC.md → "Testing strategy" for full detail)
Full coverage expected: **Vitest** for unit tests (payout formula, role/permission resolution,
daily-limit calculation), **integration tests** for Server Actions against a real test database
(this is where Task 1's cross-tenant isolation tests belong), and **Playwright** for e2e flows
(creator submits → reviewer approves → payout marked paid). Tests run in CI on every PR via GitHub
Actions before merge.

## Technical operations (defaults — see docs/PRODUCT_SPEC.md → "Technical operations" for detail)
- **No public REST API.** Use Next.js Server Actions, colocated by domain, validated with `zod` on
  every input.
- **Auth/security:** Clerk handles the emailed sign-in codes and sessions natively (no passwords). Add separate API-level
  rate limiting (login attempts, invite-link redemption) distinct from the business-level 100/day
  submission cap. Validate clip URLs against TikTok/Instagram/YouTube/X patterns before any
  ScrapeCreators call.
- **Bootstrap:** the single platform Owner is created by a one-time seed script at initial
  deploy (`is_platform_owner = true`) — never via a UI route.
- **ScrapeCreators failures:** retry with backoff (3 attempts); on failure keep the last-known-good
  `views`/`likes` rather than zeroing them, and show a "stats may be outdated" indicator using
  `last_refreshed_at`.
- **Monitoring:** Sentry (or Vercel's built-in observability) for exceptions. `clip_review_events`
  already serves as the audit log for review actions.
- **Environments/secrets:** `DATABASE_URL`, Clerk keys, `SCRAPECREATORS_API_KEY` live in Vercel env
  vars (Production/Preview/Development), never committed. Vercel preview deployments serve as
  staging.
- **Timezones:** all timestamps in UTC; the 7-day proof window and the daily submission-limit
  reset are both computed in UTC.
- **Indexes:** `clips(campaign_id, status)`, `clips(campaign_id, creator_user_id, submitted_at)`,
  `campaign_mods(campaign_id)`, `campaign_creators(campaign_id)`, `notifications(user_id, read)`.
