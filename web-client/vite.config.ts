import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

/** The browser asks the API through the address of the page. In production, the Caddyfile does the same. */
const proxy = { "/api/v1": { target: process.env.PRAXIS_API_URL || "http://127.0.0.1:8000", ws: true } };

/** Loads the code of the dashboard next to the first script, instead of after it. */
const preloadDashboard: Plugin = {
  name: "preload-dashboard",
  transformIndexHtml(_html, { bundle }) {
    const chunk = Object.values(bundle ?? {}).find((file) => file.type === "chunk" && file.name === "dashboard");
    return chunk && [{ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: `/${chunk.fileName}` }, injectTo: "head" }];
  },
};

export default defineConfig({
  // Performance tracks record every effect for the profiler of Chrome. That made long lists several times slower in development.
  plugins: [solid({ performanceTracks: false }), tailwindcss(), preloadDashboard],
  resolve: { tsconfigPaths: true },
  server: { port: 3000, strictPort: true, proxy },
  preview: { port: 3000, strictPort: true, proxy },
});
