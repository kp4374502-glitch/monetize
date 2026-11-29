/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // Campaign thumbnails (up to 4 MB, see lib/campaigns/thumbnail.ts) are posted to server actions,
    // whose default body limit is 1 MB. Vercel itself caps request bodies at 4.5 MB.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
};

export default nextConfig;
