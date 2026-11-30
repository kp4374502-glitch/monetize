import { z } from "zod";

export const PLATFORMS = ["tiktok", "instagram", "youtube", "x"] as const;

export const PLATFORM_LABELS: Record<(typeof PLATFORMS)[number], string> = {
  tiktok: "TikTok",
  instagram: "Instagram",
  youtube: "YouTube",
  x: "X",
};

/** Two-letter marks for tight spaces (thumbnail fallbacks, card chips). Never a raw enum slice,
 *  which would render "instagram" as "IN" and "youtube" as "YO". */
export const PLATFORM_CODES: Record<(typeof PLATFORMS)[number], string> = {
  tiktok: "TT",
  instagram: "IG",
  youtube: "YT",
  x: "X",
};

/** The set of platforms a campaign accepts posts from. At least one. */
export const eligiblePlatformsSchema = z.array(z.enum(PLATFORMS)).min(1, "Select at least one platform");

const money = (label: string) =>
  z.coerce
    .number({ error: `${label} must be a number` })
    .nonnegative(`${label} cannot be negative`);

export const campaignFieldsSchema = z.object({
  brandName: z.string().trim().min(1, "Brand name is required"),
  name: z.string().trim().min(1, "Campaign name is required"),
  baseRate: money("Base rate"),
  divisor: z.coerce.number().positive("Divisor must be greater than 0").default(50),
  maxPayPerPost: money("Max pay per post"),
  viewMinimum: z.coerce.number().int("View minimum must be a whole number").nonnegative().default(1000),
  totalBudget: money("Total budget"),
  // Retired: only Owner/Admin mark paid now. The column stays (additive-only schema) and is always stored as 0.
  modMarkPaidThreshold: money("Mod mark-paid threshold").default(0),
  dailySubmissionLimit: z.coerce.number().int().positive("Daily limit must be at least 1").default(100),
  eligiblePlatforms: eligiblePlatformsSchema,
});

// Editing (unlike creating) has no defaults: a blank field is an error, never a silent reset to 50/1000/100.
const blankIsMissing = <T extends z.ZodType>(s: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), s);

/** The pay terms and limits editable on a live campaign. Same rules as creation, minus the defaults. */
export const payoutSettingsSchema = z.object({
  baseRate: blankIsMissing(z.coerce.number({ error: "Enter a base rate" }).nonnegative("Base rate cannot be negative")),
  divisor: blankIsMissing(z.coerce.number({ error: "Enter a divisor" }).positive("Divisor must be greater than 0")),
  maxPayPerPost: blankIsMissing(
    z.coerce.number({ error: "Enter a max pay per post" }).nonnegative("Max pay per post cannot be negative"),
  ),
  viewMinimum: blankIsMissing(
    z.coerce.number({ error: "Enter a view minimum" }).int("View minimum must be a whole number").nonnegative("View minimum cannot be negative"),
  ),
  totalBudget: blankIsMissing(z.coerce.number({ error: "Enter a total budget" }).nonnegative("Total budget cannot be negative")),
  dailySubmissionLimit: blankIsMissing(
    z.coerce.number({ error: "Enter a daily submission limit" }).int("Daily limit must be a whole number").positive("Daily limit must be at least 1"),
  ),
});

/** Just the descriptive details. Renaming never touches payout settings, platforms or status. */
export const campaignDetailsSchema = campaignFieldsSchema.pick({ brandName: true, name: true });

/** How many reference links a campaign carries: at least 1, at most 4. */
export const MIN_REFERENCE_LINKS = 1;
export const MAX_REFERENCE_LINKS = 4;
export const MAX_DESCRIPTION_LENGTH = 2000;

const referenceLink = z
  .string()
  .trim()
  .max(2048, "That link is too long")
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === "https:" || u.protocol === "http:") && !!u.hostname;
    } catch {
      return false;
    }
  }, "Each reference link must be a full web address starting with https://");

/**
 * The campaign brief: what creators read before and after joining. Description and 1-4 reference links
 * (Google Docs, Drive, videos, images, brand assets) — blank link boxes are dropped before counting.
 * The thumbnail is a file, so it's checked separately (lib/campaigns/thumbnail.ts).
 */
export const campaignBriefSchema = z.object({
  description: z
    .string({ error: "Description is required" })
    .trim()
    .min(1, "Description is required")
    .max(MAX_DESCRIPTION_LENGTH, `Keep the description under ${MAX_DESCRIPTION_LENGTH} characters`),
  referenceLinks: z.preprocess(
    (v) => (Array.isArray(v) ? v.filter((x) => !(typeof x === "string" && x.trim() === "")) : v),
    z
      .array(referenceLink)
      .min(MIN_REFERENCE_LINKS, "Add at least one reference link")
      .max(MAX_REFERENCE_LINKS, `Add at most ${MAX_REFERENCE_LINKS} reference links`),
  ),
});

export const PAYOUT_TYPES = ["cpm", "base_pay", "base_pay_cpm"] as const;

/**
 * How the campaign pays (lib/clips/rules.ts PayoutType). Base pay needs an amount above $0 and the
 * tier-1 minimum (default 30%) a post's audience must reach for it. On CPM-only both are cleared.
 */
export const payTypeSchema = z
  .object({
    payoutType: z.enum(PAYOUT_TYPES).default("cpm"),
    basePayAmount: z.preprocess(
      (v) => (v === "" || v === null ? undefined : v),
      z.coerce.number({ error: "Base pay must be a number" }).positive("Base pay must be more than $0").optional(),
    ),
    basePayMinTier1Pct: z.preprocess(
      (v) => (v === "" || v === null ? undefined : v),
      z.coerce.number({ error: "Tier-1 minimum must be a number" }).min(0, "Must be 0–100").max(100, "Must be 0–100").default(30),
    ),
  })
  .superRefine((v, ctx) => {
    if (v.payoutType !== "cpm" && v.basePayAmount === undefined) {
      ctx.addIssue({ code: "custom", path: ["basePayAmount"], message: "Enter the base pay per approved post" });
    }
  });

export const createCampaignSchema = campaignFieldsSchema.extend(campaignBriefSchema.shape).and(payTypeSchema);
export const updateCampaignSchema = campaignFieldsSchema;

export type CampaignInput = z.infer<typeof campaignFieldsSchema>;
