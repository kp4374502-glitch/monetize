"use client";

import { ActionForm, type ActionState } from "@/components/action-form";
import { Button } from "@/components/ui/button";

/**
 * Owner-only switch for campaigns.require_analytics_wait. `action` is already bound to the opposite of
 * the current value; the server re-checks the role.
 */
export function AnalyticsWaitForm({
  action,
  waitRequired,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  waitRequired: boolean;
}) {
  return (
    <ActionForm action={action} className="space-y-3">
      <p className="text-sm text-text-secondary" data-testid="analytics-wait-state">
        {waitRequired
          ? "Creators can submit analytics proof 7 days after their post goes live."
          : "Creators can submit analytics proof as soon as they've added a post. The 7-day wait is paused."}
      </p>
      <Button type="submit" size="sm" variant="outline" data-testid="analytics-wait-toggle">
        {waitRequired ? "Pause the 7-day wait" : "Turn the 7-day wait back on"}
      </Button>
    </ActionForm>
  );
}
