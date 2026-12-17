"use client";

import * as React from "react";
import { PAYOUT_TYPE_LABELS, type PayoutType } from "@/lib/clips/rules";
import { Field, Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

const HINTS: Record<PayoutType, string> = {
  cpm: "Posts earn on views: CPM × views, after Post Approve and Analytics Approve.",
  base_pay: "Each approved post earns a fixed amount. Views are still tracked but don't change earnings.",
  base_pay_cpm:
    "Each post can earn both: fixed base pay plus CPM on its views, approved together from one analytics proof submitted 7 days after the post goes live.",
};
/** The same line for a campaign that has paused the 7-day wait before analytics proof. */
const BASE_PAY_CPM_NO_WAIT = "Each post can earn both: fixed base pay plus CPM on its views, approved together from one analytics proof.";

/**
 * Pay type + base pay amount + tier-1 minimum. The base pay fields show only when the type includes base
 * pay. `allowBaseOnly` is false on a live campaign: "Base pay only" is a create-time choice.
 */
export function PayTypeFields({
  defaultType = "cpm",
  defaultAmount,
  defaultMinPct = 30,
  allowBaseOnly = true,
  analyticsWait = true,
}: {
  defaultType?: PayoutType;
  defaultAmount?: number | null;
  defaultMinPct?: number | null;
  allowBaseOnly?: boolean;
  /** campaigns.require_analytics_wait; a new campaign always starts with the wait on. */
  analyticsWait?: boolean;
}) {
  const [type, setType] = React.useState<PayoutType>(defaultType);
  const types = (Object.keys(PAYOUT_TYPE_LABELS) as PayoutType[]).filter((t) => allowBaseOnly || t !== "base_pay" || defaultType === "base_pay");
  const basePay = type !== "cpm";
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Pay type" hint={type === "base_pay_cpm" && !analyticsWait ? BASE_PAY_CPM_NO_WAIT : HINTS[type]} className="sm:col-span-2">
        <Select name="payoutType" value={type} onChange={(e) => setType(e.currentTarget.value as PayoutType)} data-testid="payout-type">
          {types.map((t) => (
            <option key={t} value={t}>
              {PAYOUT_TYPE_LABELS[t]}
            </option>
          ))}
        </Select>
      </Field>
      {basePay && (
        <>
          <Field
            label="Base pay per approved post ($)"
            hint="Leave blank to show “Set by team” on Explore. No post can be base-pay approved until an amount is entered."
          >
            <Input
              name="basePayAmount"
              type="number"
              step="0.01"
              min="0.01"
              defaultValue={defaultAmount ?? undefined}
              placeholder="Set by team"
              data-testid="base-pay-amount-input"
            />
          </Field>
          <Field label="Tier-1 audience needed (%)" hint="US, UK, Canada and Australia combined. No view minimum.">
            <Input name="basePayMinTier1Pct" type="number" step="0.01" min="0" max="100" required defaultValue={defaultMinPct ?? 30} />
          </Field>
        </>
      )}
    </div>
  );
}
