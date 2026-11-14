import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// DG-21: the workspace service (`/api/workspace/*` + SSE), dev server only.
import { atlasViewer } from "./server/viewer-plugin.mjs";
import { atlasWorkspace } from "./server/workspace-plugin.mjs";
// The active organization pack as build-time modules (docs/organization-pack.md).
import { atlasPack } from "./server/organization-pack-plugin.mjs";

export default defineConfig({
  // SSR validation servers use Vite's default cache. Keep the running app's dependency
  // cache separate so validation cannot invalidate modules already loaded by the browser.
  cacheDir: "node_modules/.vite-atlas",
  optimizeDeps: { include: ["@elabs-ai/components-editor/markdown"] },
  plugins: [
    atlasPack(),
    react(),
    tailwindcss(),
    atlasWorkspace(),
    atlasViewer(),
  ],
});
