import Link from "next/link";
import { SignedIn, SignedOut } from "@clerk/nextjs";
import { AccountMenu } from "@/components/account-menu";
import { Logo } from "@/components/logo";
import { HeaderMoreMenu, HeaderNavLinks } from "@/components/header-nav";
import { CampaignSwitcher } from "@/components/campaign-switcher";
import { NotificationBell } from "@/components/notification-bell";
import { buttonVariants } from "@/components/ui/button";

/**
 * The one header for every page: logo, page links, campaign switcher, notification bell, account/sign-out.
 * It must fit the narrowest phone (360px) with an Owner's full set of links, so page links fold into a
 * "More" menu below 1024px (see HeaderNav) and the logo and switcher shrink to icons on phones.
 */
export function AppHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-subtle bg-bg-primary/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        {/* The logo goes to the marketing site. In the app, signed-in users move between their campaigns with the
            campaign switcher and reach active campaigns via Explore. */}
        <Logo href="https://monetizeugc.com/" label="Monetize website" compact />
        <nav className="flex min-w-0 items-center gap-2.5" aria-label="Main">
          <SignedIn>
            {/* Order matches the bar before HeaderNav existed: page links, then switcher, bell, account. The
                More menu HeaderNav adds on narrower screens renders after the account button. */}
            <HeaderNavLinks />
            <CampaignSwitcher />
            <NotificationBell />
            {/* The account menu carries "Sign out", and Manage account has a Devices tab */}
            <AccountMenu />
            <HeaderMoreMenu />
          </SignedIn>
          <SignedOut>
            {/* Signed-out visitors (e.g. browsing /explore from monetizeugc.com) sign in or sign up here — it sits
                where the Campaigns switcher is once they're in. Owners/Admins keep their own sign-in link. */}
            <Link
              href="/sign-in?as=admin"
              className={buttonVariants({ variant: "ghost", size: "sm", className: "hidden sm:inline-flex" })}
            >
              Owner / Admin
            </Link>
            <Link href="/sign-in?redirect_url=%2Fexplore" className={buttonVariants({ variant: "primary", size: "sm" })}>
              Sign in / Sign up
            </Link>
          </SignedOut>
        </nav>
      </div>
    </header>
  );
}
