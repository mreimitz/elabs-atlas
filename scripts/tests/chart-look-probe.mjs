/**
 * DG-557: takes pictures of charts, for a person to look at (run by hand; not part of
 * `pnpm check`). Each case of a JSON file is drawn as the older chart block of a document
 * (`before`: its attributes and body), as a chart of its own (`after`: the chart's source), or both
 * next to each other, in the light and the dark theme.
 *
 *   node scripts/tests/chart-look-probe.mjs cases.json output-folder
 *
 * A case: `{ name, width?: "full" | "column" | "phone", before?, after? }`. Writes
 * `<name>.<light|dark>.png`; exits 1 when the page reports an error or a chart was refused. Serves
 * `helpers/chart-look-entry.tsx` from a Vite dev server on 127.0.0.1 (port ATLAS_PROBE_PORT,
 * default 5196 + the local testPortOffset).
 */
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { createServer } from "vite";
import { testPort } from "../../server/local-settings.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";

const [file, out] = process.argv.slice(2);
if (!file || !out) {
  console.error("Usage: chart-look-probe.mjs <cases.json> <output folder>");
  process.exit(2);
}
const cases = JSON.parse(await readFile(file, "utf8"));
const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_PROBE_PORT ?? testPort(5196));
await mkdir(out, { recursive: true });
const { light } = loadOrganizationPack({ root, log: null }).manifest.theme
  .schemes;

const PAGE = `<!doctype html>
<html lang="en" data-theme="${light}" data-color-scheme="light">
  <head><meta charset="UTF-8" /><link rel="icon" href="data:," /><title>Charts</title></head>
  <body><div id="app"></div>
    <script type="module" src="/scripts/tests/helpers/chart-look-entry.tsx"></script>
  </body>
</html>`;

const server = await createServer({
  root,
  configFile: false,
  logLevel: "warn",
  cacheDir: process.env.ATLAS_PROBE_CACHE ?? join(out, "vite-cache"),
  esbuild: { jsx: "automatic" },
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  plugins: [
    atlasPack(),
    tailwindcss(),
    {
      name: "atlas-chart-look-page",
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (req.url !== "/chart-look.html") return next();
          const html = await vite.transformIndexHtml(req.url, PAGE);
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(html);
        });
      },
    },
  ],
});

let browser;
const problems = [];
try {
  await server.listen();
  browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 2000, height: 1200 },
  });
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await page.goto(`http://127.0.0.1:${port}/chart-look.html`, {
    timeout: 120_000,
  });
  await page.waitForSelector("body[data-probe-ready]", {
    state: "attached",
    timeout: 120_000,
  });
  for (const scheme of ["light", "dark"]) {
    await page.evaluate(
      ([list, look]) => window.__chartLook(list, look),
      [cases, scheme],
    );
    await page.waitForLoadState("networkidle");
    // The charts draw themselves in: nothing on the page says when they are done.
    await page.waitForTimeout(2500);
    for (const { name } of cases)
      await page
        .locator(`[data-look="${name}"]`)
        .screenshot({ path: join(out, `${name}.${scheme}.png`) });
  }
  for (const text of await page.locator("[data-look-refused]").allInnerTexts())
    problems.push(`Refused: ${text}`);
} finally {
  await browser?.close();
  await server.close();
}
for (const problem of new Set(problems)) console.error(problem);
console.log(`${cases.length} cases drawn in ${out}`);
process.exitCode = problems.length ? 1 : 0;
