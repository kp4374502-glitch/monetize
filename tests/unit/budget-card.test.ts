import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CampaignPulse } from "@/components/campaigns/campaign-pulse";

type Props = ComponentProps<typeof CampaignPulse>;
const reviewer: Props = { totalBudget: "2000.00", paid: "0.00", approvedUnpaid: "412.37", pendingCount: 12, views: 20000, showTopUpWarning: true };
const render = (over: Partial<Props> = {}) => renderToStaticMarkup(createElement(CampaignPulse, { ...reviewer, ...over }));
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

describe("Budget card", () => {
  it("shows approved money as spent, with what is left and the share used", () => {
    const t = text(render());
    expect(t).toContain("$412.37 / $2,000.00");
    expect(t).toContain("$1,587.63 left·$412.37 approved, not yet paid·12 posts still to review·20.6% of budget used");
    expect(t).toContain("Effective CPM$20.62 /1K");
  });

  it("draws paid solid and approved lighter on one track, both growing in unless motion is reduced", () => {
    const html = render({ paid: "500.00" });
    const seg = (id: string) => html.match(new RegExp(`<div class="([^"]*)" style="width:([^"]*)" data-testid="${id}"`))!;
    const [, paidClass, paidWidth] = seg("pulse-bar-paid");
    const [, approvedClass, approvedWidth] = seg("pulse-bar-approved");
    expect([paidWidth, approvedWidth]).toEqual(["25%", "20.62%"]);
    expect(paidClass).toContain("bg-gold-light");
    expect(paidClass).not.toContain("bg-gold-light/40");
    expect(approvedClass).toContain("bg-gold-light/40");
    for (const c of [paidClass, approvedClass]) expect(c).toContain("motion-safe:animate-grow-width");
  });

  it("creators get no Effective CPM and no top-up warning", () => {
    const html = render({ views: null, showTopUpWarning: false, approvedUnpaid: "1900.00" });
    expect(html).not.toContain("Effective CPM");
    expect(html).not.toContain("pulse-cpm");
    expect(html).not.toContain("pulse-budget-low");
    expect(text(html)).toContain("$1,900.00 / $2,000.00");
  });

  it("nothing spent: an empty bar", () => {
    const html = render({ approvedUnpaid: "0.00", pendingCount: 0 });
    expect(html.match(/style="width:0%"/g)).toHaveLength(2);
    expect(text(html)).toContain("$2,000.00 left·0% of budget used");
  });

  it("fully committed: full bar and its label", () => {
    const html = render({ paid: "1500.00", approvedUnpaid: "500.00" });
    expect(html).toContain('aria-valuenow="100"');
    expect(text(html)).toContain("$0.00 left");
    expect(text(html)).toContain("Budget fully committed");
    expect(text(html)).not.toContain("% of budget used");
  });

  it("is hidden when there is no budget", () => {
    expect(render({ totalBudget: null })).toBe("");
    expect(render({ totalBudget: "0.00" })).toBe("");
  });
});
