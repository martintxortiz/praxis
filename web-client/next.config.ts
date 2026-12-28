import type { NextConfig } from "next";

/** Next.js stores this in the build, so changing it needs a new build. */
const API = `${process.env.PRAXIS_API_URL || "http://127.0.0.1:8000"}/api/v1`;

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Without X-Frame-Options, another site could show Praxis in a hidden frame and trick a user into sending a command.
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
      ],
    },
  ],
  devIndicators: { position: "bottom-right" }, // The other corner has the tabs of the event bar.
  // What the browser asks the API itself. It goes through the address of the page, so there is no second address to configure.
  rewrites: async () =>
    ["/login", "/logout", "/ws/live", "/commands/:key", "/channels/:key/history"].map((path) => ({ source: `/api/v1${path}`, destination: `${API}${path}` })),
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
