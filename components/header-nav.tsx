import { cache } from "react";
import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { Menu } from "lucide-react";
import { isPlatformAdmin, isPlatformOwner } from "@/lib/auth/roles";
import { countPendingBrandRequests } from "@/lib/brand/service";
import { Dropdown } from "@/components/dropdown";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The header's page links for the signed-in viewer's role:
 *   - New campaign (amber pill): platform Owner only — the only other way in was the "Your campaigns"
 *     page, which nothing in the header links to since the logo moved to the marketing site.
 *   - Brand requests (with its pending count) and Team: platform Owner only.
 *   - Payouts: Owner and Admins (whoever can mark a post paid; Mods never pay).
 *   - Explore: everyone.
 *
 * They sit in the bar where there is room and fold into a "More" menu where there isn't, so every
 * link stays one tap away on a phone and nothing pushes the header past the screen edge:
 *   - lg (1024px+): all links in the bar, no menu. The same bar as before the menu existed.
 *   - md (768-1023px): Payouts and Explore in the bar; Brand requests and Team in the menu.
 *   - below md: everything in the menu.
 */
export type NavItem = {
  href: string;
  label: string;
  badge?: number;
  /** The bar look each link already had: Owner pages as outlined pills, the rest as plain text links;
   *  "primary" (amber) for the one action link, New campaign. */
  style: "subtle" | "ghost" | "primary";
  /** The breakpoint from which the link sits in the bar instead of the More menu. */
  from: "md" | "lg" | "xl";
};

/**
 * One role lookup per request, shared by the bar links and the More menu (React `cache`). A header
 * must never take a page down, so a failed lookup just hides the links that depend on it.
 */
export const getNavItems = cache(async (): Promise<NavItem[] | null> => {
  let userId: string | null = null;
  try {
    ({ userId } = await auth());
  } catch {
    return null;
  }
  if (!userId) return null;

  let owner = false;
  let admin = false;
  let pending = 0;
  try {
    owner = await isPlatformOwner(userId);
  } catch {
    owner = false;
  }
  if (owner) {
    try {
      pending = await countPendingBrandRequests();
    } catch {
      pending = 0;
    }
  } else {
    try {
      admin = await isPlatformAdmin(userId);
    } catch {
      admin = false;
    }
  }

  return [
    ...(owner
      ? [
          { href: "/campaigns/new", label: "New campaign", style: "primary", from: "xl" } as const,
          { href: "/brand-requests", label: "Brand requests", badge: pending, style: "subtle", from: "lg" } as const,
          { href: "/team", label: "Team", style: "subtle", from: "lg" } as const,
        ]
      : []),
    ...(owner || admin ? [{ href: "/payouts", label: "Payouts", style: "ghost", from: "md" } as const] : []),
    { href: "/explore", label: "Explore", style: "ghost", from: "md" } as const,
  ];
});

/** Literal class names, so Tailwind's scanner sees every one. */
const FROM_CLASS = { md: "md:inline-flex", lg: "lg:inline-flex", xl: "xl:inline-flex" } as const;
const MENU_HIDDEN = { md: "md:hidden", lg: "lg:hidden", xl: "xl:hidden" } as const;

const Badge = ({ n }: { n?: number }) =>
  n ? <span className="rounded-full bg-gold-gradient px-1.5 text-[10px] font-bold text-black">{n}</span> : null;

/** The links that sit in the bar, each hidden below the width it needs. */
export async function HeaderNavLinks() {
  const items = await getNavItems();
  if (!items) return null;
  return (
    <>
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          className={buttonVariants({
            variant: i.style,
            size: "sm",
            className: cn(i.style !== "ghost" && "text-sm font-medium", "hidden", FROM_CLASS[i.from]),
          })}
        >
          {i.label}
          <Badge n={i.badge} />
        </Link>
      ))}
    </>
  );
}

/** The same links as a menu, for the widths where the bar has no room for them. */
export async function HeaderMoreMenu() {
  const items = await getNavItems();
  if (!items) return null;
  // Needed only below the widest breakpoint any of this viewer's links waits for.
  const widest = items.some((i) => i.from === "xl") ? "xl" : items.some((i) => i.from === "lg") ? "lg" : "md";
  const hiddenFrom = MENU_HIDDEN[widest];
  return (
    <div className={cn("shrink-0", hiddenFrom)} data-testid="header-more">
      <Dropdown label="More pages" trigger={<Menu className="h-4 w-4" aria-hidden />} panelClassName="w-56" triggerClassName="h-8 w-8 px-0">
        <ul>
          {items.map((i) => (
            <li key={i.href} className={MENU_HIDDEN[i.from]}>
              <Link
                href={i.href}
                role="menuitem"
                className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition hover:bg-white/5"
              >
                {i.label}
                <Badge n={i.badge} />
              </Link>
            </li>
          ))}
        </ul>
      </Dropdown>
    </div>
  );
}
