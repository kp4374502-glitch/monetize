import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  numeric,
  integer,
  pgEnum,
  unique,
  uniqueIndex,
  index,
  date,
  jsonb,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------
export const campaignStatusEnum = pgEnum("campaign_status", [
  "active",
  "paused",
  "closed",
  "archived",
]);

export const platformEnum = pgEnum("platform", ["tiktok", "instagram", "youtube", "x"]);

// "awaiting_analytics" (Task 5 Part 3): a pre-review gate, not a terminal status — a clip sits here
// from submission until proof is attached, which isn't possible before 7 days have passed since the
// POST's own publish date (unless the campaign has paused that wait); then it moves to "pending".
// See lib/clips/rules.ts analyticsGateState.
export const clipStatusEnum = pgEnum("clip_status", ["pending", "approved", "rejected", "awaiting_analytics"]);

export const paidStatusEnum = pgEnum("paid_status", ["unpaid", "paid"]);

export const reviewActionEnum = pgEnum("review_action", [
  "approve",
  "reject",
  "delete",
  "set_posted_at",
  "clip_approve",
  "unlock_analytics_early",
  "edit_rejection_reason",
  "base_pay_approve",
  "base_pay_reject",
]);

// How a campaign pays (Nov 2026): CPM only (the original model), a fixed base pay per approved post,
// or both on the same post — base pay approved on its own early proof, CPM on the 7-day proof.
export const payoutTypeEnum = pgEnum("payout_type", ["cpm", "base_pay", "base_pay_cpm"]);
// A post's base-pay review outcome; null = not reviewed yet.
export const basePayStatusEnum = pgEnum("base_pay_status", ["approved", "rejected"]);

export const notificationTypeEnum = pgEnum("notification_type", [
  "clip_approved",
  "clip_rejected",
  "payout_paid",
  "proof_reminder",
  "budget_low",
  "analytics_unlocked",
  "announcement",
]);

// ---------------------------------------------------------------------------
// users
// ---------------------------------------------------------------------------
export const users = pgTable("users", {
  id: text("id").primaryKey(), // Clerk user ID (e.g. user_2abc...) — single source of identity
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash"), // unused: Clerk owns credentials
  isPlatformOwner: boolean("is_platform_owner").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// campaigns
// ---------------------------------------------------------------------------
export const campaigns = pgTable("campaigns", {
  id: uuid("id").primaryKey().defaultRandom(),
  brandName: text("brand_name").notNull(),
  name: text("name").notNull(),
  status: campaignStatusEnum("status").notNull().default("active"),
  ownerUserId: text("owner_user_id")
    .notNull()
    .references(() => users.id),
  baseRate: numeric("base_rate", { precision: 10, scale: 4 }).notNull(),
  divisor: numeric("divisor", { precision: 10, scale: 4 }).notNull().default("50"),
  maxPayPerPost: numeric("max_pay_per_post", { precision: 10, scale: 2 }).notNull(),
  viewMinimum: integer("view_minimum").notNull().default(1000),
  totalBudget: numeric("total_budget", { precision: 12, scale: 2 }).notNull(),
  budgetSpent: numeric("budget_spent", { precision: 12, scale: 2 }).notNull().default("0"),
  modMarkPaidThreshold: numeric("mod_mark_paid_threshold", { precision: 10, scale: 2 })
    .notNull()
    .default("0"),
  dailySubmissionLimit: integer("daily_submission_limit").notNull().default(100),
  eligiblePlatforms: platformEnum("eligible_platforms").array().notNull(),
  // false = this campaign pays on views alone: no analytics proof, no 7-day wait, no Qualifying
  // Audience % — every post is priced at a fixed 100% audience (see NO_ANALYTICS_QUALIFYING_PCT).
  requireAnalyticsProof: boolean("require_analytics_proof").notNull().default(true),
  // false = the 7-day wait before a creator can submit analytics proof is paused on this campaign:
  // proof can be submitted as soon as the post is, and an unknown post time doesn't block it either.
  // Proof, review and approval are unchanged. Reversible (setAnalyticsWait); meaningless without proof.
  requireAnalyticsWait: boolean("require_analytics_wait").notNull().default(true),
  // true = this campaign's brand report feed (lib/reports/brand-report.ts) also carries each post's
  // creator username, so the brand's sheet can break the numbers down by creator. Off by default: a
  // brand sees no creator identity unless an Owner turns this on (setBrandReportCreators).
  brandReportShowCreators: boolean("brand_report_show_creators").notNull().default(false),
  // The campaign brief creators read before and after joining. All three are required for campaigns
  // created from Nov 2026 on (enforced in the app, not the column, so older campaigns stay valid):
  // description, 1-4 reference links, and a 16:9 thumbnail (a private Vercel Blob pathname, served
  // publicly through /api/campaign-thumbnail/[id] — see lib/campaigns/thumbnail.ts).
  description: text("description"),
  referenceLinks: text("reference_links").array().notNull().default([]),
  thumbnailPath: text("thumbnail_path"),
  // Pay type (see payoutTypeEnum). base_pay_amount = the fixed $ per approved post; a post qualifies for
  // it when its tier-1 (US/UK/CA/AU) audience is at least base_pay_min_tier1_pct. No view minimum.
  // Both null on a CPM-only campaign.
  payoutType: payoutTypeEnum("payout_type").notNull().default("cpm"),
  basePayAmount: numeric("base_pay_amount", { precision: 10, scale: 2 }),
  basePayMinTier1Pct: numeric("base_pay_min_tier1_pct", { precision: 5, scale: 2 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
});

// ---------------------------------------------------------------------------
// platform_admins — presence here = Admin, active on every campaign implicitly
// ---------------------------------------------------------------------------
export const platformAdmins = pgTable("platform_admins", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id),
});

// ---------------------------------------------------------------------------
// campaign_mods — unique(campaignId, userId): a Mod/CPE can be assigned to any number of campaigns,
// but only once per campaign
// ---------------------------------------------------------------------------
export const campaignMods = pgTable(
  "campaign_mods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    addedBy: text("added_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    oneRowPerModPerCampaign: unique("campaign_mods_campaign_id_user_id_unique").on(t.campaignId, t.userId),
    campaignIdx: index("campaign_mods_campaign_id_idx").on(t.campaignId),
  }),
);

// ---------------------------------------------------------------------------
// campaign_brands — unique(userId): a Brand account is scoped to one campaign at a time, same
// shape as campaign_mods. Read-only: never grants review/admin authority, and creator identity is
// never joined into a Brand query (see getBrandClipFeed) rather than merely hidden in the UI.
// ---------------------------------------------------------------------------
export const campaignBrands = pgTable(
  "campaign_brands",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    addedBy: text("added_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    oneCampaignPerBrand: unique("campaign_brands_user_id_unique").on(t.userId),
    campaignIdx: index("campaign_brands_campaign_id_idx").on(t.campaignId),
  }),
);

// ---------------------------------------------------------------------------
// campaign_creators
// ---------------------------------------------------------------------------
export const campaignCreators = pgTable(
  "campaign_creators",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    inviteLinkId: uuid("invite_link_id").references(() => inviteLinks.id),
    suspended: boolean("suspended").notNull().default(false),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    oneRowPerCreatorPerCampaign: unique("campaign_creators_campaign_user_unique").on(
      t.campaignId,
      t.userId,
    ),
    campaignIdx: index("campaign_creators_campaign_id_idx").on(t.campaignId),
  }),
);

// ---------------------------------------------------------------------------
// invite_links
// ---------------------------------------------------------------------------
export const inviteLinks = pgTable("invite_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  campaignId: uuid("campaign_id")
    .notNull()
    .references(() => campaigns.id),
  code: text("code").notNull().unique(),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  revoked: boolean("revoked").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// clips
// ---------------------------------------------------------------------------
export const clips = pgTable(
  "clips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    creatorUserId: text("creator_user_id")
      .notNull()
      .references(() => users.id),
    platform: platformEnum("platform").notNull(),
    url: text("url").notNull(),
    thumbnailUrl: text("thumbnail_url"),
    caption: text("caption"),
    views: integer("views").notNull().default(0),
    likes: integer("likes").notNull().default(0),
    lastRefreshedAt: timestamp("last_refreshed_at", { withTimezone: true }),
    status: clipStatusEnum("status").notNull().default("pending"),
    rejectionReason: text("rejection_reason"),
    qualifyingAudiencePct: numeric("qualifying_audience_pct", { precision: 5, scale: 2 }),
    qualifyingPctSetBy: text("qualifying_pct_set_by").references(() => users.id),
    videoProofUrl: text("video_proof_url"),
    videoProofSubmittedAt: timestamp("video_proof_submitted_at", { withTimezone: true }),
    videoProofReminderSentAt: timestamp("video_proof_reminder_sent_at", { withTimezone: true }),
    // Analytics-proof SCREENSHOT (alternative to the video link, only accepted while the clip has < 10,000
    // views). Stored as a PRIVATE Vercel Blob; we keep its pathname, never a public URL. A clip has one
    // proof at a time: setting a screenshot clears the video link and vice versa.
    analyticsScreenshotPathname: text("analytics_screenshot_pathname"),
    analyticsScreenshotSubmittedAt: timestamp("analytics_screenshot_submitted_at", { withTimezone: true }),
    // The clip's view count when the screenshot was accepted — the evidence that it was valid at the time.
    // Never re-checked: later view growth does not invalidate accepted proof.
    analyticsScreenshotViewsAtSubmit: integer("analytics_screenshot_views_at_submit"),
    // ScrapeCreators' own confirmation of content type (its "is_video" field) — Instagram only. null
    // means not yet known (never successfully fetched) or not applicable (TikTok/YouTube posts are
    // always video). false = confirmed photo/carousel, which is what unlocks manual view entry below.
    isVideo: boolean("is_video"),
    // A Mod/Admin/Owner's manually-entered view count, for a confirmed Instagram photo/carousel post
    // where ScrapeCreators has no automatic view number at all (see lib/clips/rules.ts effectiveViews,
    // canSetManualViews). Wins over the auto-fetched `views` everywhere views matter for payout/display.
    // A refresh never touches this — only setManualViews (reviewer-only) does.
    manualViews: integer("manual_views"),
    manualViewsSetBy: text("manual_views_set_by").references(() => users.id),
    manualViewsSetAt: timestamp("manual_views_set_at", { withTimezone: true }),
    cpm: numeric("cpm", { precision: 10, scale: 4 }),
    earnings: numeric("earnings", { precision: 12, scale: 2 }),
    payout: numeric("payout", { precision: 12, scale: 2 }),
    paidStatus: paidStatusEnum("paid_status").notNull().default("unpaid"),
    paidBy: text("paid_by").references(() => users.id),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    flaggedDuplicate: boolean("flagged_duplicate").notNull().default(false),
    flaggedReason: text("flagged_reason"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    // Soft delete (Owner/Admin only) — never a hard DELETE, so payout math and the audit trail
    // (clip_review_events) for anything ever paid stay intact. A deleted clip is excluded from every
    // list/query app-wide (see lib/clips/rules.ts NOT_DELETED and its call sites).
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by").references(() => users.id),
    // The POST's own real publish date (Task 5 Part 3) — NOT when it was submitted to Monetize.
    // Captured from ScrapeCreators at submission (and filled in on a later refresh if it was missing
    // then), never overwritten once set. null = never successfully captured; see setPostedAt for the
    // Mod/Admin/Owner manual fallback — a null value never silently counts as "7 days have passed".
    postedAt: timestamp("posted_at", { withTimezone: true }),
    postedAtSetBy: text("posted_at_set_by").references(() => users.id), // non-null only if a reviewer set it manually
    // Cron dedup: the "you can now submit your analytics proof" notification fires at most once.
    analyticsUnlockNotifiedAt: timestamp("analytics_unlock_notified_at", { withTimezone: true }),
    // Explicit per-clip override: lets a still-gate-locked clip submit proof immediately, regardless
    // of posted_at or the 7-day math (including an unknown posted_at). Distinct from posted_at --
    // never backdates or otherwise touches it, so real post-age data used elsewhere stays accurate.
    // Non-null only if a reviewer (or a one-time ops action) explicitly granted an early unlock.
    analyticsUnlockedEarlyAt: timestamp("analytics_unlocked_early_at", { withTimezone: true }),
    analyticsUnlockedEarlyBy: text("analytics_unlocked_early_by").references(() => users.id),
    // Optional per-post Base Rate that wins over campaigns.base_rate. Null = follow the campaign's
    // current rate (the normal case). Used to pin posts to the rate they were submitted under when
    // a campaign's rate later changes, so a rate change applies going forward only (see PRODUCT_SPEC).
    baseRateOverride: numeric("base_rate_override", { precision: 10, scale: 4 }),
    // Same idea for the other pay terms: null = follow the campaign; set = the value this post was
    // submitted under. Written by updatePayoutSettings when a campaign's term changes, only on posts
    // that don't already have their own pin, so an edit never re-prices posts already submitted.
    divisorOverride: numeric("divisor_override", { precision: 10, scale: 4 }),
    maxPayPerPostOverride: numeric("max_pay_per_post_override", { precision: 10, scale: 2 }),
    viewMinimumOverride: integer("view_minimum_override"),
    // Base-pay terms pinned on posts submitted before the Dec 2026 pay rules (NEW_PAY_RULES_FROM in
    // lib/clips/rules.ts), so changing the campaign's base pay amount or tier-1 minimum never reprices
    // them. Null = follow the campaign. Filled once by docs/migrations/2026-12-new-pay-rules.sql.
    basePayAmountOverride: numeric("base_pay_amount_override", { precision: 10, scale: 2 }),
    basePayMinTier1Override: numeric("base_pay_min_tier1_override", { precision: 5, scale: 2 }),
    // Two-step approval: a pure content/eligibility check (guidelines, brand integration, CTA) —
    // independent of `status`, the 7-day analytics gate, and payout math. Settable any time,
    // including while still `awaiting_analytics` and before any proof exists. Never reset by a
    // later Analytics-stage reject — it records that the content passed, not the final outcome; a
    // clip can be `clip_approved = true` and `status = 'rejected'` at the same time (no payout
    // either way; see setQualifyingAudiencePct / reviewClip for the actual payout-determining step).
    clipApproved: boolean("clip_approved").notNull().default(false),
    clipApprovedAt: timestamp("clip_approved_at", { withTimezone: true }),
    clipApprovedBy: text("clip_approved_by").references(() => users.id),
    // Base pay (campaigns.payout_type base_pay / base_pay_cpm) — a second, independent earning line on
    // the same post, with its own early proof, review, amount and paid state. The CPM columns above are
    // untouched by it. base_pay_amount is the campaign's amount SNAPSHOTTED at approval, so a later change
    // to the campaign's base pay never re-prices an approved post.
    basePayProofUrl: text("base_pay_proof_url"),
    basePayProofSubmittedAt: timestamp("base_pay_proof_submitted_at", { withTimezone: true }),
    basePayTier1Pct: numeric("base_pay_tier1_pct", { precision: 5, scale: 2 }),
    basePayStatus: basePayStatusEnum("base_pay_status"),
    basePayAmount: numeric("base_pay_amount", { precision: 12, scale: 2 }),
    basePayRejectionReason: text("base_pay_rejection_reason"),
    basePayReviewedBy: text("base_pay_reviewed_by").references(() => users.id),
    basePayReviewedAt: timestamp("base_pay_reviewed_at", { withTimezone: true }),
    basePayPaidStatus: paidStatusEnum("base_pay_paid_status").notNull().default("unpaid"),
    basePayPaidBy: text("base_pay_paid_by").references(() => users.id),
    basePayPaidAt: timestamp("base_pay_paid_at", { withTimezone: true }),
  },
  (t) => ({
    // Partial (not table-level unique): a deleted clip's URL frees up for resubmission — EXCEPT a
    // clip that was ever paid, which keeps its URL permanently blocked even after deletion, so a
    // paid-then-deleted clip can never be resubmitted and re-earned. See lib/clips/service.ts deleteClip.
    noDuplicateUrlPerCampaign: uniqueIndex("clips_campaign_url_unique")
      .on(t.campaignId, t.url)
      .where(sql`${t.deletedAt} is null or ${t.paidStatus} = 'paid' or ${t.basePayPaidStatus} = 'paid'`),
    reviewQueueIdx: index("clips_campaign_status_idx").on(t.campaignId, t.status),
    dailyLimitIdx: index("clips_campaign_creator_submitted_idx").on(
      t.campaignId,
      t.creatorUserId,
      t.submittedAt,
    ),
  }),
);

// ---------------------------------------------------------------------------
// clip_review_events — audit log, supports multi-round review
// ---------------------------------------------------------------------------
export const clipReviewEvents = pgTable("clip_review_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  clipId: uuid("clip_id")
    .notNull()
    .references(() => clips.id),
  actorUserId: text("actor_user_id")
    .notNull()
    .references(() => users.id),
  action: reviewActionEnum("action").notNull(),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// notifications
// ---------------------------------------------------------------------------
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    campaignId: uuid("campaign_id").references(() => campaigns.id),
    clipId: uuid("clip_id").references(() => clips.id),
    type: notificationTypeEnum("type").notNull(),
    message: text("message").notNull(),
    read: boolean("read").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    bellIdx: index("notifications_user_read_idx").on(t.userId, t.read),
  }),
);

// ---------------------------------------------------------------------------
// scrapecreators_cache — optional cost-saving cache
// ---------------------------------------------------------------------------
export const scrapeCreatorsCache = pgTable(
  "scrapecreators_cache",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    platform: platformEnum("platform").notNull(),
    url: text("url").notNull(),
    views: integer("views").notNull(),
    likes: integer("likes").notNull(),
    // Task 3: added so a cache hit can fully populate a clip (thumbnail/caption) without an API call.
    thumbnailUrl: text("thumbnail_url"),
    caption: text("caption"),
    // Mirrors clips.is_video — a cache hit must be able to fully populate a clip, including this flag.
    isVideo: boolean("is_video"),
    // Mirrors clips.posted_at — the post's real publish date (Task 5 Part 3).
    postedAt: timestamp("posted_at", { withTimezone: true }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    // Public post data, deliberately not tenant-scoped; one row per (platform, url) for upserts.
    onePerUrl: unique("scrapecreators_cache_platform_url_unique").on(t.platform, t.url),
  }),
);

// ---------------------------------------------------------------------------
// brand_requests — a signed-up user asking to become a brand. NOT tenant/campaign data: it is a
// platform-level queue the platform Owner reviews by hand. Approval grants no power by itself; it
// only makes the user assignable as a campaign's owner (campaigns.owner_user_id, transferable).
// ---------------------------------------------------------------------------
export const brandRequestStatusEnum = pgEnum("brand_request_status", ["pending", "approved", "rejected"]);

export const brandRequests = pgTable(
  "brand_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id)
      .unique(),
    brandName: text("brand_name").notNull(),
    discord: text("discord").notNull(),
    note: text("note"),
    status: brandRequestStatusEnum("status").notNull().default("pending"),
    reviewedBy: text("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    statusIdx: index("brand_requests_status_idx").on(t.status),
  }),
);

// ---------------------------------------------------------------------------
// brand_signup_attempts — failed guesses at the shared BRAND_SIGNUP_CODE, for per-IP lockout
// ---------------------------------------------------------------------------
export const brandSignupAttempts = pgTable(
  "brand_signup_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ip: text("ip").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    ipTimeIdx: index("brand_signup_attempts_ip_created_idx").on(t.ip, t.createdAt),
  }),
);

// ---------------------------------------------------------------------------
// creator_profiles — filled in by the self-serve creator onboarding (/sign-up -> /onboarding). One row
// per user, NOT campaign-scoped: it describes the person, not their work on any campaign. Accounts made
// before self-signup existed (or through an invite link before onboarding shipped) have no row.
// ---------------------------------------------------------------------------
export const creatorTypeEnum = pgEnum("creator_type", ["faceless", "face"]);

export type CreatorSocial = { platform: string; handle: string; language: string };

export const creatorProfiles = pgTable("creator_profiles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  birthday: date("birthday").notNull(),
  gender: text("gender").notNull(),
  country: text("country").notNull(),
  phoneCountryCode: text("phone_country_code").notNull(),
  phoneNumber: text("phone_number").notNull(),
  // Their Discord handle, so the team can find them in the server. Nullable only because profiles saved before
  // this field existed have none; the onboarding form requires it for every new save.
  discordUsername: text("discord_username"),
  creatorType: creatorTypeEnum("creator_type").notNull(),
  socials: jsonb("socials").$type<CreatorSocial[]>().notNull().default([]),
  showcaseUrls: text("showcase_urls").array().notNull().default(sql`'{}'::text[]`),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }).notNull(),
  // Set when the creator clicks "Join Community". The app can't see Discord, so this records the click,
  // not a confirmed membership.
  discordJoinClickedAt: timestamp("discord_join_clicked_at", { withTimezone: true }),
  // Set by the final onboarding step; null means onboarding is unfinished and / sends them back to it.
  onboardingCompletedAt: timestamp("onboarding_completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// campaign_channel_posts / campaign_channel_reads — the Discord-style "Campaign channels" panel on a
// campaign's page (announcements, assets, brief...). The channels themselves are a fixed list (see
// lib/channels/schemas.ts); each campaign has its own posts. Both tables are campaign-scoped: every
// query filters by campaign_id. Only Owner/Admin write; creators, Mods, Admin and Owner read; Brand never.
// ---------------------------------------------------------------------------
export const campaignChannelEnum = pgEnum("campaign_channel", [
  "announcements",
  "post_requirements",
  "cpm_calculation",
  "bonus",
  "link_in_bio_cta",
  "content_brief",
  "content_example",
  "assets",
  "how_to_submit_posts",
]);

export type ChannelLink = { url: string; label: string };

export const campaignChannelPosts = pgTable(
  "campaign_channel_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    channel: campaignChannelEnum("channel").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    // Up to 3 http(s) links (Drive, Dropbox, example posts...). Links only for now: no file uploads.
    links: jsonb("links").$type<ChannelLink[]>().notNull().default([]),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    channelIdx: index("campaign_channel_posts_campaign_channel_idx").on(t.campaignId, t.channel, t.createdAt),
  }),
);

// When a person last opened a channel, so the panel can show "N new". One row per (user, campaign, channel).
export const campaignChannelReads = pgTable(
  "campaign_channel_reads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    channel: campaignChannelEnum("channel").notNull(),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    onePerUserChannel: unique("campaign_channel_reads_user_campaign_channel_unique").on(t.userId, t.campaignId, t.channel),
  }),
);
