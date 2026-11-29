import { getCampaignThumbnailPath } from "@/lib/campaigns/service";
import { vercelThumbnailStore } from "@/lib/campaigns/thumbnail-store";

/**
 * Public: streams a campaign's thumbnail from the private Blob store. Thumbnails are marketing images
 * shown on the public Discover page, so no session is needed. URLs carry ?v=<file id> (see thumbnailUrl),
 * which changes when the image is replaced, so each version can be cached for a year.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const path = await getCampaignThumbnailPath(id);
  if (!path) return new Response("Not found", { status: 404 });
  const file = await vercelThumbnailStore.get(path);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(file.stream, {
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.size),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
