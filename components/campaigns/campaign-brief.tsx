import { ExternalLink } from "lucide-react";

/** "docs.google.com" from a stored link; the full URL if it can't be parsed. */
function host(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * The campaign's description and reference links, as creators read them — on the Join screen (before
 * joining) and the campaign page (after). Links open in a new tab and pass no referrer or ranking.
 */
export function CampaignBrief({
  description,
  referenceLinks,
  align = "left",
}: {
  description: string | null;
  referenceLinks: string[];
  align?: "left" | "center";
}) {
  if (!description && referenceLinks.length === 0) return null;
  return (
    <div className={align === "center" ? "text-left" : undefined} data-testid="campaign-brief">
      {description && (
        <p className="whitespace-pre-line text-sm leading-relaxed text-text-secondary" data-testid="campaign-description">
          {description}
        </p>
      )}
      {referenceLinks.length > 0 && (
        <div className={description ? "mt-4" : undefined}>
          <p className="mb-2 text-xs font-bold uppercase tracking-widest text-text-secondary">Reference materials</p>
          <ul className="grid min-w-0 gap-2">
            {referenceLinks.map((url, i) => (
              <li key={`${i}-${url}`} className="min-w-0">
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="flex w-full min-w-0 items-center gap-2 overflow-hidden rounded-xl border border-subtle px-3 py-2 text-sm transition hover:border-gold-border/60 hover:bg-gold-light/5"
                  data-testid="reference-link"
                >
                  <ExternalLink className="h-4 w-4 shrink-0 text-gold-light" />
                  <span className="shrink-0 font-medium text-text-primary">{host(url)}</span>
                  <span className="min-w-0 truncate text-text-secondary">{url}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
