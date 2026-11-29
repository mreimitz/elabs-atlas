// DG-401 (design prototype): a development-only server for the setup wizard's screens, so
// the preview needs no shared registration and no database. It serves this folder's
// index.html with the app's pack, React and Tailwind plugins, and none of the server
// middleware. Start it with:
//   pnpm exec vite --config src/managed/setup/preview/vite.config.mjs
// and open http://localhost:6291/src/managed/setup/preview/index.html?screen=token&scheme=dark
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../../../server/organization-pack-plugin.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

export default defineConfig({
  root,
  cacheDir: "node_modules/.vite-setup-preview",
  server: { port: 6291, strictPort: true, host: "127.0.0.1" },
  plugins: [atlasPack(), react(), tailwindcss()],
});
