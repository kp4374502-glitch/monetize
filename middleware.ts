import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Sign-in/sign-up and the invite-link redemption route stay public; everything else requires a
// session. Invite-link acceptance itself creates the session, so it can't require one first.
const isPublicRoute = createRouteMatcher([
  "/", // landing page for signed-out visitors (signed-in users are sent to their campaigns)
  "/sign-in(.*)",
  "/sign-up(.*)", // self-serve creator sign-up (then /onboarding, which requires the new session)
  "/brand-signup(.*)", // access-code gate + Clerk sign-up; /brand-request (the request form) requires a session
  "/invite/(.*)",
  "/explore", // browsable signed out (public campaign cards only); opening or joining a campaign needs a session
  "/api/campaign-thumbnail/(.*)", // the card images on public /explore
  "/api/reports/brand/(.*)", // brand Google Sheet feed; protected by its signed token, not a session
  "/api/cron/(.*)", // authenticated by CRON_SECRET inside the route, not by a Clerk session
  // Marketing pages answered by the landing project through the rewrites in next.config.mjs.
  "/brand",
  "/case-studies",
  "/services",
]);

export default clerkMiddleware(
  async (auth, req) => {
    if (!isPublicRoute(req)) {
      await auth.protect();
    }
  },
  // Send signed-out visitors of protected pages to OUR themed /sign-in, not Clerk's hosted page
  // (which shows an ungated "Don't have an account? Sign up" link we can't restyle or hide).
  { signInUrl: "/sign-in" },
);

export const config = {
  matcher: ["/((?!_next|.*\\..*).*)", "/(api|trpc)(.*)"],
};
