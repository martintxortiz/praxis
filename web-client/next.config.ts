import type { NextConfig } from "next";

/** Next.js stores this in the build, so changing it needs a new build. */
const API = `${process.env.PRAXIS_API_URL || "http://127.0.0.1:8000"}/api/v1`;

const nextConfig: NextConfig = {
  output: "standalone",
  devIndicators: { position: "bottom-right" }, // The other corner has the tabs of the event bar.
  // What the browser asks the API itself. It goes through the address of the page, so there is no second address to configure.
  rewrites: async () =>
    ["/ws/live", "/commands/:key", "/channels/:key/history"].map((path) => ({ source: `/api/v1${path}`, destination: `${API}${path}` })),
  experimental: {
    agentFeedback: true,
    serverActions: {
      bodySizeLimit: "8mb",
    },
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
