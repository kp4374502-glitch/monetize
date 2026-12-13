-- Dec 2026 pay rules (see NEW_PAY_RULES_FROM in lib/clips/rules.ts).
-- Run ONCE against the production database, BEFORE deploying this branch.
-- Campaign 2fdeebb4-6afd-4d5b-9617-f9ba07d40d35 (Wayinvideo GTA6 UGC).

-- 1) Add the two pinned base-pay columns (nullable: null = follow the campaign).
ALTER TABLE clips
  ADD COLUMN IF NOT EXISTS base_pay_amount_override numeric(10, 2),
  ADD COLUMN IF NOT EXISTS base_pay_min_tier1_override numeric(5, 2);

-- 2) Pin posts submitted BEFORE 1 Dec 2026 to the terms they were submitted under ($30 / 30%),
--    regardless of the campaign's current values.
UPDATE clips
SET base_pay_amount_override = 30.00,
    base_pay_min_tier1_override = 30.00
WHERE campaign_id = '2fdeebb4-6afd-4d5b-9617-f9ba07d40d35'
  AND submitted_at < TIMESTAMPTZ '2026-12-01 00:00:00+00'
  AND base_pay_amount_override IS NULL
  AND base_pay_min_tier1_override IS NULL;

-- 3) Move the posts rejected for "minimum 500 views not reached" back to Waiting for Post Approved.
--    Preview first (expect 11 rows), then run the UPDATE.
-- SELECT id, status, clip_approved, rejection_reason FROM clips
--   WHERE campaign_id = '2fdeebb4-6afd-4d5b-9617-f9ba07d40d35'
--     AND status = 'rejected' AND rejection_reason = 'minimum 500 views not reached';
-- UPDATE clips
--   SET status = 'awaiting_analytics', rejection_reason = NULL,
--       clip_approved = false, clip_approved_at = NULL, clip_approved_by = NULL
--   WHERE campaign_id = '2fdeebb4-6afd-4d5b-9617-f9ba07d40d35'
--     AND status = 'rejected' AND rejection_reason = 'minimum 500 views not reached';

-- Check: pinned posts, and any pre-December posts left unpinned (expect 0 unpinned).
SELECT
  count(*) FILTER (WHERE base_pay_amount_override = 30 AND base_pay_min_tier1_override = 30) AS pinned,
  count(*) FILTER (WHERE submitted_at < TIMESTAMPTZ '2026-12-01 00:00:00+00' AND base_pay_amount_override IS NULL) AS unpinned_old
FROM clips
WHERE campaign_id = '2fdeebb4-6afd-4d5b-9617-f9ba07d40d35';
