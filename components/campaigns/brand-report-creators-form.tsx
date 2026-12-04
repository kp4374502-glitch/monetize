"use client";

import { ActionForm, type ActionState } from "@/components/action-form";
import { Button } from "@/components/ui/button";

/**
 * Owner-only switch for campaigns.brand_report_show_creators. `action` is already bound to the opposite
 * of the current value; the server re-checks the role.
 */
export function BrandReportCreatorsForm({
  action,
  showCreators,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  showCreators: boolean;
}) {
  return (
    <ActionForm action={action} className="space-y-3">
      <p className="text-sm text-text-secondary" data-testid="report-creators-state">
        {showCreators
          ? "Creator usernames are included. Anyone who can open the brand's sheet can see each creator's posts and earnings."
          : "Creators are hidden. The brand's sheet shows posts and numbers without names."}
      </p>
      <Button type="submit" size="sm" variant="outline" data-testid="report-creators-toggle">
        {showCreators ? "Hide creator names" : "Show creator names"}
      </Button>
    </ActionForm>
  );
}
