/** @type {import('next').NextConfig} */

// The marketing site is a separate project. It is shown on this domain (monetizeugc.com) so the whole
// product lives at one address: monetizeugc.com/ is the marketing page, monetizeugc.com/explore the app.
const LANDING_ORIGIN = "https://monetize-six.vercel.app";

const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // Campaign thumbnails (up to 4 MB, see lib/campaigns/thumbnail.ts) are posted to server actions,
    // whose default body limit is 1 MB. Vercel itself caps request bodies at 4.5 MB.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
  async rewrites() {
    return {
      // Signed-out visitors get the marketing page at "/". Anyone with a Clerk session cookie falls
      // through to the app's own "/", which sends them on to their campaigns.
      beforeFiles: [
        { source: "/", missing: [{ type: "cookie", key: "__session" }], destination: `${LANDING_ORIGIN}/` },
      ],
      afterFiles: [],
      // Anything the app doesn't own (/brand, /case-studies, /services, the marketing images and
      // videos, ...) is answered by the marketing site instead of a 404.
      fallback: [{ source: "/:path*", destination: `${LANDING_ORIGIN}/:path*` }],
    };
  },
};

export default nextConfig;
