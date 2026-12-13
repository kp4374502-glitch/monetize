-- Dec 2026 pay rules (see NEW_PAY_RULES_FROM in lib/clips/rules.ts).
-- Run ONCE against the production database, BEFORE deploying this branch.
-- 1) Add the two pinned base-pay columns (nullable: null = follow the campaign).
ALTER TABLE clips
  ADD COLUMN IF NOT EXISTS base_pay_amount_override numeric(10, 2),
  ADD COLUMN IF NOT EXISTS base_pay_min_tier1_override numeric(5, 2);

-- 2) Pin every post submitted BEFORE 1 Dec 2026 to the base-pay terms its campaign has today,
--    so the campaign's new $15 / 40% terms never reprice older posts.
UPDATE clips AS c
SET base_pay_amount_override = camp.base_pay_amount,
    base_pay_min_tier1_override = camp.base_pay_min_tier1_pct
FROM campaigns AS camp
WHERE c.campaign_id = camp.id
  AND c.submitted_at < TIMESTAMPTZ '2026-12-01 00:00:00+00'
  AND c.base_pay_amount_override IS NULL
  AND c.base_pay_min_tier1_override IS NULL;
