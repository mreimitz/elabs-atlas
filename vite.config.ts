import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// The offline viewer template (`/viewer.template.json`) on a dev server. DG-113 removed local
// mode's workspace service (`/api/workspace/*`); hosted Atlas runs through `pnpm dev`.
import { atlasViewer } from "./server/viewer-plugin.mjs";
// The active organization pack as build-time modules (docs/organization-pack.md).
import { atlasPack } from "./server/organization-pack-plugin.mjs";
import { fontNotices } from "./server/font-notices.mjs";
// The port of `pnpm preview`: the active pack's local settings. `pnpm dev` sets its own server
// options; a bare `vite` takes Vite's default port or `--port`.
import { localSettings } from "./server/local-settings.mjs";

const local = localSettings();

export default defineConfig({
  // SSR validation servers use Vite's default cache. Keep the running app's dependency
  // cache separate so validation cannot invalidate modules already loaded by the browser.
  cacheDir: "node_modules/.vite-atlas",
  optimizeDeps: { include: ["@elabs-ai/components-editor/markdown"] },
  preview: { port: local.previewPort },
  css: { postcss: { plugins: [fontNotices()] } },
  plugins: [atlasPack(), react(), tailwindcss(), atlasViewer()],
});
