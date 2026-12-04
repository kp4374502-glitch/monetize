# Database Schema — Monetize Clips

Every table holding campaign-specific data carries a `campaign_id` — this is the tenant boundary. Nothing campaign-scoped is ever queried without filtering on it.

## users

- `id` (pk)
- `username` (unique, locked after signup)
- `password_hash`
- `is_platform_owner` (boolean — exactly one row is `true`)
- `created_at`

## campaigns

- `id` (pk)
- `brand_name`, `name`
- `status` (active | paused | closed | archived)
- `owner_user_id` (fk users — transferable)
- `base_rate`, `divisor` (default 50), `max_pay_per_post`
- `view_minimum`
- `total_budget`, `budget_spent` (running total)
- `mod_mark_paid_threshold` — retired: always stored as 0 and not read anywhere (only Owner/Admin mark paid). Column kept so migrations stay additive.
- `daily_submission_limit` (default 100)
- `eligible_platforms` (array: tiktok, instagram, youtube, x)
- `require_analytics_proof` (boolean, default true — false = paid on views alone at a fixed 100% audience; no proof, no 7-day wait, no Qualifying Audience %. See PRODUCT_SPEC → "Campaigns that don't use analytics")
- `require_analytics_wait` (boolean, default true — false = the 7-day wait before analytics proof is paused on this campaign: proof can be submitted as soon as the post is, even with an unknown `posted_at`. Proof, review and approval unchanged; Owner only, reversible. See PRODUCT_SPEC → "Pausing the 7-day wait on a campaign")
- `brand_report_show_creators` (boolean, default false — true = this campaign's brand report feed also carries each post's creator username. Owner only, reversible. See PRODUCT_SPEC → "Creator names in the brand report")
- `created_at`, `closed_at`

## platform\_admins

- `user_id` (pk, fk users) — presence here = Admin, automatically active on every campaign, no per-campaign row needed

## campaign\_mods

- `id` (pk)
- `campaign_id` (fk campaigns)
- `user_id` (fk users)
- `unique(campaign_id, user_id)` — a Mod/CPE can work on any number of campaigns, but is listed once per campaign
- `added_by` (fk users), `created_at`

## campaign\_brands

Read-only per-campaign viewer role ("Brand" — unrelated to the `brand_requests` "approved brand" concept below). Added directly by username by Owner/Admin, same as a Mod, no invite link.

- `id` (pk)
- `campaign_id` (fk campaigns)
- `user_id` (fk users)
- `unique(user_id)` — enforces "one Brand account works on only one campaign at a time", same shape as campaign\_mods
- `added_by` (fk users), `created_at`

## campaign\_creators

- `id` (pk)
- `campaign_id` (fk campaigns)
- `user_id` (fk users)
- `invite_link_id` (fk invite\_links)
- `suspended` (boolean)
- `joined_at`
- `unique(campaign_id, user_id)` — a creator can join many campaigns, but only once each

## invite\_links

- `id` (pk)
- `campaign_id` (fk campaigns)
- `code` (unique)
- `created_by` (fk users — Owner or Mod)
- `revoked` (boolean)
- `created_at`

## clips

- `id` (pk)
- `campaign_id` (fk campaigns)
- `creator_user_id` (fk users)
- `platform` (tiktok | instagram | youtube | x)
- `url`, partial `unique(campaign_id, url) where deleted_at is null or paid_status = 'paid'` — blocks
  exact-duplicate submission by the same creator; frees up once the clip is soft-deleted, UNLESS it
  was ever paid, in which case the URL stays blocked forever (see below)
- `thumbnail_url`, `caption`
- `views`, `likes`, `last_refreshed_at` (kept in sync via ScrapeCreators)
- `is_video` (nullable bool; ScrapeCreators' own confirmation, Instagram-specific — `false` means a
  confirmed photo/carousel with no automatic view data; `null` = not yet known or not applicable)
- `manual_views` (nullable int, reviewer-entered view count; only settable when `is_video = false` —
  see PRODUCT_SPEC.md "Manual view entry"), `manual_views_set_by` (fk users, nullable),
  `manual_views_set_at` (nullable). Wins over `views` everywhere views matter for payout/display; a
  refresh never touches these three columns.
- `status` (pending | approved | rejected | awaiting_analytics — the last is Task 5 Part 3's pre-review
  gate, not a terminal status; see PRODUCT_SPEC.md "Tier 1 audience verification")
- `rejection_reason` (nullable, shown to the creator)
- `qualifying_audience_pct` (nullable, entered by Admin/Mod)
- `qualifying_pct_set_by` (fk users)
- `video_proof_url`, `video_proof_submitted_at` (nullable, can be submitted early or replaced)
- `video_proof_reminder_sent_at` (nullable)
- `analytics_screenshot_pathname` (nullable, Vercel Blob pathname of an already-accepted proof screenshot; mutually exclusive with `video_proof_url` — a clip holds one proof at a time), `analytics_screenshot_submitted_at` (nullable), `analytics_screenshot_views_at_submit` (nullable int, the views recorded at submission — evidence it was valid when submitted). **Task 5 Part 2: new screenshot submission was removed** — nothing writes a new value into these three columns anymore, but existing values are read and honored exactly as before (see PRODUCT_SPEC.md "Tier 1 audience verification").
- `cpm`, `earnings`, `payout` (computed and cached)
- `paid_status` (unpaid | paid)
- `paid_by` (fk users, nullable), `paid_at` (nullable)
- `flagged_duplicate` (boolean), `flagged_reason` (nullable, manual review flag for cross-creator theft)
- `submitted_at`
- `deleted_at` (nullable), `deleted_by` (fk users, nullable) — soft delete, Owner/Admin only, any
  status. Excluded from every list/query app-wide; never a hard `DELETE` (see PRODUCT_SPEC.md
  "Clip deletion"). Payout/audit data on the row itself is untouched.
- `posted_at` (nullable; Task 5 Part 3) — the post's own real publish date, captured from
  ScrapeCreators at submission (filled in later on a refresh if it was missing then); never
  overwritten once set. `posted_at_set_by` (fk users, nullable) — non-null only if a Mod/Admin/Owner
  set it manually because ScrapeCreators never returned one (see `setPostedAt`; a null `posted_at`
  never counts as "7 days have passed" either way; it only stops mattering on a campaign with
  `require_analytics_wait = false`).
- `analytics_unlock_notified_at` (nullable) — cron dedup for the "you can now submit proof"
  notification, fired at most once per clip.
- `clip_approved` (boolean, default false) — two-step approval: a pure content/eligibility check
  (guidelines, brand integration, CTA), fully independent of `status` and the 7-day gate, and never
  a payout signal — payout is only ever set via the Analytics Approve flow. Settable any time,
  including while still `awaiting_analytics` and before proof exists. Admin/Owner only. Never reset
  by a later Analytics-stage reject, so a clip can be `clip_approved = true` and `status = 'rejected'`
  at the same time — see PRODUCT_SPEC.md "Two-step approval". `clip_approved_at`/`clip_approved_by`
  (fk users, nullable) record when and by whom.
- `analytics_unlocked_early_at` (nullable) — explicit per-clip override that lets a still-gate-locked
  clip submit proof immediately, regardless of `posted_at` or the 7-day math (including an unknown
  `posted_at`). Distinct from `posted_at` — set via `unlockAnalyticsEarly` and never backdates or
  otherwise touches it, so real post-age data stays accurate. Mod/Admin/Owner only; not inherited by
  future clips. `analytics_unlocked_early_by` (fk users, nullable) records who granted it — see
  PRODUCT_SPEC.md "7-day gate" → "Early-unlock override".
- `base_rate_override` (numeric(10,4), nullable) — pins this post to its own Base Rate, winning over
  `campaigns.base_rate` in the payout formula. Null = follow the campaign's current rate. Set by the
  Owner/Admin "Pay & limits" edit (or the one-time Hair u ops script) — see PRODUCT_SPEC.md "Payout
  formula" → "Per-post pay-term pins".
- `divisor_override` (numeric(10,4)), `max_pay_per_post_override` (numeric(10,2)),
  `view_minimum_override` (integer) — all nullable, same idea for the other pay terms: null = follow
  the campaign, set = the value this post was submitted under.

## clip\_review\_events

- `id` (pk)
- `clip_id` (fk clips)
- `actor_user_id` (fk users)
- `action` (approve | reject | delete | set_posted_at | clip_approve | unlock_analytics_early | edit_rejection_reason)
- `reason` (nullable; for a delete, records the clip's prior status)
- `created_at`

Supports multi-round review (a clip can be approved, later reverted, re-approved) and gives Admin/Owner the audit log/history they're entitled to see.

## notifications

- `id` (pk)
- `user_id` (fk users, recipient)
- `campaign_id`, `clip_id` (nullable)
- `type` (clip\_approved | clip\_rejected | payout\_paid | proof\_reminder | budget\_low | analytics\_unlocked | announcement)
- `message`
- `read` (boolean)
- `created_at`

## campaign\_channel\_posts

Posts in a campaign's "Campaign channels" panel. Written by Owner/Admin only.

- `id` (pk)
- `campaign_id` (fk campaigns) — every query filters by it
- `channel` (campaign_channel enum: announcements | post_requirements | cpm_calculation | bonus | link_in_bio_cta | content_brief | content_example | assets | how_to_submit_posts)
- `title` (1–120 chars), `body` (1–4000 chars, plain text)
- `links` (jsonb, `[{url, label}]`, at most 3, http/https only)
- `author_user_id` (fk users)
- `created_at`, `updated_at`
- Index on `(campaign_id, channel, created_at)`

## campaign\_channel\_reads

When each person last opened each channel; drives the per-viewer "N new" badges.

- `id` (pk), `campaign_id` (fk), `user_id` (fk users), `channel` (campaign_channel enum), `last_read_at`
- unique(`user_id`, `campaign_id`, `channel`)

## scrapecreators\_cache (cost-saving, optional)

- `id` (pk)
- `platform`, `url`
- `views`, `likes`
- `fetched_at`

## Relationships summary

- One `platform_owner` (flag on `users`, not a separate table)
- `users` —< `campaign_mods` >— `campaigns` (join table; unique(campaign\_id, user\_id) — a Mod can be on many campaigns, once each)
- `users` —< `campaign_brands` >— `campaigns` (join table; unique(user\_id) keeps a Brand viewer on exactly one campaign, same as Mod)
- `users` —< `campaign_creators` >— `campaigns` (join table; unlimited campaigns per creator)
- `campaigns` 1—1 `owner_user_id`
- `campaigns` 1—< `clips`
- `clips` 1—< `clip_review_events`
- `clips` 1—1 `creator_user_id`
- `campaigns` 1—< `campaign_channel_posts`, `campaigns` 1—< `campaign_channel_reads` (both removed when a campaign is deleted)

## creator_profiles

Self-serve creator onboarding answers (one row per user, NOT campaign-scoped — it describes the person). Accounts created before self-signup have no row.

- `user_id` (pk, fk users)
- `first_name`, `last_name`, `birthday` (date), `gender`, `country`, `phone_country_code`, `phone_number`
- `discord_username` (text, nullable) — their Discord handle (leading @ dropped), so the team can find them in the server. Required by the onboarding form for every new save; null only on profiles saved before it existed. Shown to Owner/Admin on the creator details page.
- `creator_type` (faceless | face)
- `socials` (jsonb: [{ platform, handle, language }])
- `showcase_urls` (text[], up to 3)
- `terms_accepted_at`
- `discord_join_clicked_at` (the "Join Community" click — not verified membership)
- `onboarding_completed_at` (null = unfinished; the app routes the user back to /onboarding)
- `created_at`, `updated_at`

## Business-rule notes

- **Daily submission limit:** enforced with a rolling count against `clips.submitted_at` per `(campaign_id, creator_user_id)`, compared to `campaigns.daily_submission_limit`.
- **Budget cap:** before approving or marking a clip paid, check `campaigns.budget_spent + clip.payout <= campaigns.total_budget`.
- **Mark paid:** only Admin or Owner may set `paid_status = paid`; a Mod/CPE is refused at any amount. (`campaigns.mod_mark_paid_threshold` is retired.)
- **Admin scope:** Admin authority is computed as "is this user in `platform_admins`?" — no join against `campaign_mods` needed, since it applies to every campaign implicitly.