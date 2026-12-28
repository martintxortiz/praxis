import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

/** The browser asks the API through the address of the page. In production, the Caddyfile does the same. */
const proxy = { "/api/v1": { target: process.env.PRAXIS_API_URL || "http://127.0.0.1:8000", ws: true } };

export default defineConfig({
  plugins: [solid(), tailwindcss()],
  resolve: { tsconfigPaths: true },
  server: { port: 3000, strictPort: true, proxy },
  preview: { port: 3000, strictPort: true, proxy },
});
