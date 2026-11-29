import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The header must fit a 360px phone with an Owner's full set of links (QA, Nov 2026: it overflowed by
 * 220px at 390px and 12px at 768px). Page links fold into a "More" menu below the width they need,
 * and every link stays reachable from that menu.
 */
const who = vi.hoisted(() => ({ userId: "owner" as string | null, owner: true, admin: false, ownerThrows: false, pending: 0 }));

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: who.userId }) }));
vi.mock("@/lib/auth/roles", () => ({
  isPlatformOwner: async () => {
    if (who.ownerThrows) throw new Error("db down");
    return who.owner;
  },
  isPlatformAdmin: async () => who.admin,
}));
vi.mock("@/lib/brand/service", () => ({ countPendingBrandRequests: async () => who.pending }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => createElement("a", { href, ...rest }, children),
}));

import { HeaderMoreMenu, HeaderNavLinks, getNavItems } from "@/components/header-nav";

const html = async (C: () => Promise<React.ReactElement | null>) => {
  const el = await C();
  return el ? renderToStaticMarkup(el) : "";
};
/** The `class` of the bar link with this visible label. */
const barClass = (markup: string, label: string) =>
  new RegExp(`<a href="[^"]+" class="([^"]*)">${label}`).exec(markup)?.[1] ?? null;

beforeEach(() => Object.assign(who, { userId: "owner", owner: true, admin: false, ownerThrows: false, pending: 0 }));

describe("header page links", () => {
  it("Owner: Brand requests and Team join the bar from lg, Payouts and Explore from md", async () => {
    const bar = await html(HeaderNavLinks);
    expect(barClass(bar, "Brand requests")).toMatch(/(^| )hidden( |$)/);
    expect(barClass(bar, "Brand requests")).toContain("lg:inline-flex");
    expect(barClass(bar, "Team")).toContain("lg:inline-flex");
    expect(barClass(bar, "Payouts")).toContain("md:inline-flex");
    expect(barClass(bar, "Explore")).toContain("md:inline-flex");
  });

  it("Owner: the More menu lists every link, only shows below xl, and drops Payouts/Explore from md", async () => {
    const items = await getNavItems();
    expect(items?.map((i) => i.label)).toEqual(["New campaign", "Brand requests", "Team", "Payouts", "Explore"]);
    const menu = await html(HeaderMoreMenu);
    expect(menu).toMatch(/data-testid="header-more"/);
    expect(menu).toMatch(/class="[^"]*xl:hidden[^"]*" data-testid="header-more"/);
    expect(menu).toMatch(/aria-label="More pages"/);
  });

  it("keeps the pending brand-request count on the link in both places", async () => {
    who.pending = 3;
    const items = await getNavItems();
    expect(items?.find((i) => i.href === "/brand-requests")?.badge).toBe(3);
    expect(await html(HeaderNavLinks)).toMatch(/Brand requests<span[^>]*>3<\/span>/);
  });

  it("Admin: Payouts and Explore only, so the menu is only needed below md", async () => {
    Object.assign(who, { owner: false, admin: true });
    expect((await getNavItems())?.map((i) => i.label)).toEqual(["Payouts", "Explore"]);
    expect(await html(HeaderMoreMenu)).toMatch(/class="[^"]*md:hidden[^"]*" data-testid="header-more"/);
  });

  it("Creator or Mod: Explore only (never Payouts, Team or Brand requests)", async () => {
    Object.assign(who, { owner: false, admin: false });
    expect((await getNavItems())?.map((i) => i.label)).toEqual(["Explore"]);
    const bar = await html(HeaderNavLinks);
    expect(bar).not.toMatch(/Payouts|Team|Brand requests/);
  });

  it("a failed role lookup hides the Owner links instead of breaking the page", async () => {
    who.ownerThrows = true;
    expect((await getNavItems())?.map((i) => i.label)).toEqual(["Explore"]);
  });

  it("renders nothing when signed out", async () => {
    who.userId = null;
    expect(await getNavItems()).toBeNull();
    expect(await html(HeaderNavLinks)).toBe("");
    expect(await html(HeaderMoreMenu)).toBe("");
  });

  it("Owner: New campaign is an amber pill in the bar from xl, and in the More menu below that", async () => {
    const items = await getNavItems();
    expect(items?.[0]).toMatchObject({ href: "/campaigns/new", label: "New campaign", style: "primary", from: "xl" });
    expect(barClass(await html(HeaderNavLinks), "New campaign")).toContain("xl:inline-flex");
    // The menu (whose items render on open) stays available up to xl for it.
    expect(await html(HeaderMoreMenu)).toMatch(/class="[^"]*xl:hidden[^"]*" data-testid="header-more"/);
  });

  it("only the platform Owner gets New campaign", async () => {
    Object.assign(who, { owner: false, admin: true });
    expect((await getNavItems())?.map((i) => i.href)).not.toContain("/campaigns/new");
    Object.assign(who, { owner: false, admin: false, userId: "creator" });
    expect((await getNavItems())?.map((i) => i.href)).not.toContain("/campaigns/new");
  });
});
