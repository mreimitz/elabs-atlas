/**
 * DG-557: draws charts in a real browser and takes a picture of each, for a person to look at.
 * Each case is drawn as the older chart block of a document (`before`: its attributes and body),
 * as a chart of its own (`after`: the chart's source), or both next to each other. Used by
 * `tests/chart-look-probe.mjs` (cases from a file) and `chart-conversion-compare.mjs` (the
 * before-and-after comparison of the chart conversion).
 *
 * Serves `chart-look-entry.tsx` from a Vite dev server on 127.0.0.1 only (port ATLAS_PROBE_PORT,
 * default 5196 + the local testPortOffset) and photographs it with Playwright's Chromium. Nothing
 * leaves this machine.
 */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { createServer } from "vite";
import { testPort } from "../server/local-settings.mjs";
import { loadOrganizationPack } from "../server/organization-pack.mjs";
import { atlasPack } from "../server/organization-pack-plugin.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const LOOK_SCHEMES = Object.freeze(["light", "dark"]);
/** Cases drawn on the page at once; more would make one page very long. */
const CHUNK = 30;
/** A case name inside a quoted attribute selector. */
const quoted = (value) => String(value).replace(/["\\]/g, "\\$&");

const page = (light) => `<!doctype html>
<html lang="en" data-theme="${light}" data-color-scheme="light">
  <head><meta charset="UTF-8" /><link rel="icon" href="data:," /><title>Charts</title></head>
  <body><div id="app"></div>
    <script type="module" src="/scripts/chart-look-entry.tsx"></script>
  </body>
</html>`;

/**
 * Draws `cases` (`[{ name, width?, before?, after? }]`, names unique) in each of `schemes` and
 * returns `{ pictures, problems }`: `pictures` a Map from a case's name to `{ [scheme]: PNG
 * Buffer }`, `problems` what the page reported (an error, a side that could not be drawn, a chart
 * source that did not read), each `{ name, problem }` with `name` null when it is the page's.
 * `cacheDir` is Vite's cache folder.
 */
export async function drawChartLooks(
  cases,
  { schemes = LOOK_SCHEMES, cacheDir, port } = {},
) {
  const names = new Set(cases.map((c) => c.name));
  if (names.size !== cases.length)
    throw new TypeError("Every case needs a name of its own.");
  for (const scheme of schemes)
    if (!LOOK_SCHEMES.includes(scheme))
      throw new TypeError(`Unknown scheme ${scheme}.`);
  const listen = port ?? Number(process.env.ATLAS_PROBE_PORT ?? testPort(5196));
  const { light } = loadOrganizationPack({ root: ROOT, log: null }).manifest
    .theme.schemes;
  const server = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: "warn",
    cacheDir,
    esbuild: { jsx: "automatic" },
    server: { host: "127.0.0.1", port: listen, strictPort: true, hmr: false },
    plugins: [
      atlasPack(),
      tailwindcss(),
      {
        name: "atlas-chart-look-page",
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== "/chart-look.html") return next();
            const html = await vite.transformIndexHtml(req.url, page(light));
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(html);
          });
        },
      },
    ],
  });
  const pictures = new Map(cases.map((c) => [c.name, {}]));
  const problems = [];
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch();
    const tab = await browser.newPage({
      viewport: { width: 2000, height: 1200 },
    });
    tab.on("pageerror", (error) =>
      problems.push({ name: null, problem: error.message }),
    );
    tab.on("console", (message) => {
      if (message.type() === "error")
        problems.push({ name: null, problem: message.text() });
    });
    await tab.goto(`http://127.0.0.1:${listen}/chart-look.html`, {
      timeout: 120_000,
    });
    await tab.waitForSelector("body[data-probe-ready]", {
      state: "attached",
      timeout: 120_000,
    });
    for (let from = 0; from < cases.length; from += CHUNK) {
      const chunk = cases.slice(from, from + CHUNK);
      for (const scheme of schemes) {
        await tab.evaluate(
          ([list, look]) => window.__chartLook(list, look),
          [chunk, scheme],
        );
        await tab.waitForLoadState("networkidle");
        // The charts draw themselves in: nothing on the page says when they are done.
        await tab.waitForTimeout(2500);
        for (const { name } of chunk) {
          const section = tab.locator(`[data-look="${quoted(name)}"]`);
          pictures.get(name)[scheme] = await section.screenshot();
          if (scheme !== schemes[0]) continue;
          for (const [selector, label] of [
            ["[data-look-refused]", "Refused"],
            ["[data-look-failed]", "Not drawn"],
          ])
            for (const text of await section.locator(selector).allInnerTexts())
              problems.push({ name, problem: `${label}: ${text}` });
        }
      }
    }
  } finally {
    await browser?.close();
    await server.close();
  }
  return { pictures, problems };
}

export const lookCacheDir = (out) =>
  process.env.ATLAS_PROBE_CACHE ?? join(out, "vite-cache");
