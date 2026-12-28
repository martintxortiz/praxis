import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

const proxy = { "/api/v1": { target: process.env.PRAXIS_API_URL || "http://127.0.0.1:8000", ws: true } };

const preloadDashboard: Plugin = {
  name: "preload-dashboard",
  transformIndexHtml(_html, { bundle }) {
    const chunk = Object.values(bundle ?? {}).find((file) => file.type === "chunk" && file.name === "dashboard");
    return chunk && [{ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: `/${chunk.fileName}` }, injectTo: "head" }];
  },
};

export default defineConfig({
  plugins: [solid({ performanceTracks: false }), tailwindcss(), preloadDashboard],
  resolve: { tsconfigPaths: true },
  server: { port: 3000, strictPort: true, proxy },
  preview: { port: 3000, strictPort: true, proxy },
});
