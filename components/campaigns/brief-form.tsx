import { ActionForm, type ActionState } from "@/components/action-form";
import { DescriptionField, ReferenceLinksField, ThumbnailField } from "@/components/campaigns/brief-fields";
import { Button } from "@/components/ui/button";

/**
 * Owner/Admin: edit a live campaign's brief. The thumbnail is required only when the campaign has none
 * yet (campaigns created before thumbnails existed); otherwise choosing a file replaces it.
 */
export function BriefForm({
  action,
  description,
  referenceLinks,
  thumbnailUrl,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  description: string | null;
  referenceLinks: string[];
  thumbnailUrl: string | null;
}) {
  return (
    <ActionForm action={action} className="grid gap-5">
      <ThumbnailField required={!thumbnailUrl} currentUrl={thumbnailUrl} />
      <DescriptionField defaultValue={description ?? ""} />
      <ReferenceLinksField defaultLinks={referenceLinks} />
      <div>
        <Button type="submit" size="sm" data-testid="brief-save">Save brief</Button>
      </div>
    </ActionForm>
  );
}
