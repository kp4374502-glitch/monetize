import { buildBrandReport, brandReportCsv, isValidBrandReportToken, type BrandReportSheet } from "@/lib/reports/brand-report";

const SHEETS: BrandReportSheet[] = ["posts", "summary", "daily"];

/**
 * Live CSV feed for a brand's Google Sheet (IMPORTDATA): /api/reports/brand/<campaignId>?sheet=posts|summary|daily
 * &rate=<brand CPM per 1K>&token=<signed>. Public on purpose (Google fetches it with no session), so the
 * token is the only key: wrong/missing token, unknown sheet or no BRAND_REPORT_SECRET -> 404, never a hint.
 * Read-only; never cached, so each sheet refresh sees the site's current numbers.
 */
export async function GET(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = await params;
  const url = new URL(req.url);
  const sheet = url.searchParams.get("sheet") as BrandReportSheet;
  const rate = Number(url.searchParams.get("rate"));
  const token = url.searchParams.get("token") ?? "";
  const secret = process.env.BRAND_REPORT_SECRET;
  const notFound = () => new Response("Not found", { status: 404 });

  if (!secret || !SHEETS.includes(sheet) || !Number.isFinite(rate) || rate <= 0) return notFound();
  if (!/^[0-9a-f-]{36}$/i.test(campaignId) || !isValidBrandReportToken(campaignId, rate, token, secret)) return notFound();

  const report = await buildBrandReport(campaignId, rate);
  if (!report) return notFound();
  return new Response(brandReportCsv(report, sheet), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
