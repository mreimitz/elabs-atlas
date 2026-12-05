/**
 * RS-42 spike (DG-555): serves the chart sheet spike page with the app's own build plugins, so
 * the page shows the real component with the real tokens and organization pack. Not a product
 * route: nothing in the hosted app links here and `pnpm dev` does not serve it.
 *
 * Start (from the repository root; local only, never exposed):
 *   pnpm exec vite --config scripts/spikes/rs42/vite.config.mjs
 * Open:
 *   http://127.0.0.1:6242/scripts/spikes/rs42/index.html
 */
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { fontNotices } from "../../../server/font-notices.mjs";
import { atlasPack } from "../../../server/organization-pack-plugin.mjs";

export default defineConfig({
  root: fileURLToPath(new URL("../../../", import.meta.url)),
  // Its own dependency cache: the running app's cache is never invalidated by the spike.
  cacheDir: "node_modules/.vite-rs42",
  css: { postcss: { plugins: [fontNotices()] } },
  plugins: [atlasPack(), react(), tailwindcss()],
  server: { host: "127.0.0.1", port: 6242, strictPort: true, open: false },
});
