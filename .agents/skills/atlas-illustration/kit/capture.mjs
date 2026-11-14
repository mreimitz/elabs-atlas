#!/usr/bin/env node
/**
 * Capture an illustration in the light and dark themes at desktop and phone
 * width with headless Chromium (from the repository's @playwright/test).
 *
 *   node kit/capture.mjs <file.svg> --out <dir>
 *
 * Writes `<name>-<theme>-<viewport>.png`. Exits 2 on a usage error and 3
 * when no browser can be launched.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { themeCss, THEMES } from "./tokens.mjs";

export const VIEWPORTS = Object.freeze({ desktop: 1280, phone: 390 });
export const CAPTURE_THEMES = Object.freeze(["light", "dark"]);

const REPO = new URL("../../../../package.json", import.meta.url);

async function loadChromium() {
  const require = createRequire(REPO);
  for (const name of ["@playwright/test", "playwright-core", "playwright"]) {
    try {
      const mod = await import(pathToFileURL(require.resolve(name)).href);
      const chromium = mod.chromium ?? mod.default?.chromium;
      if (chromium) return chromium;
    } catch {
      // try the next package
    }
  }
  return null;
}

/** The capture page: theme variables, the paper background and the inline SVG. */
export function capturePage(svg, theme) {
  const body = svg.replace(/^<\?xml[^>]*>\s*/, "");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
:root { ${themeCss(theme)} }
html, body { margin: 0; background: ${THEMES[theme].paper}; }
main { padding: 16px; }
main svg { display: block; max-width: 100%; height: auto; margin: 0 auto; }
</style></head><body><main>${body}</main></body></html>`;
}

/** Capture `file` into `out`; returns the written paths. */
export async function capture(file, out) {
  const chromium = await loadChromium();
  if (!chromium)
    throw Object.assign(
      new Error("Playwright is not installed in this checkout (pnpm install)."),
      { code: "NO_BROWSER" },
    );
  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    throw Object.assign(
      new Error(
        `Chromium could not start: ${error.message.split("\n")[0]}. Install it with: pnpm exec playwright install chromium`,
      ),
      { code: "NO_BROWSER" },
    );
  }
  const svg = readFileSync(file, "utf8");
  const name = basename(file).replace(/\.svg$/i, "");
  mkdirSync(out, { recursive: true });
  const written = [];
  try {
    for (const [viewport, width] of Object.entries(VIEWPORTS)) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      for (const theme of CAPTURE_THEMES) {
        await page.setContent(capturePage(svg, theme));
        const target = join(out, `${name}-${theme}-${viewport}.png`);
        await page.locator("main").screenshot({ path: target });
        written.push(target);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  return written;
}

async function main(argv) {
  const at = argv.indexOf("--out");
  const out = at >= 0 ? argv[at + 1] : null;
  const files = argv.filter((a, i) => !a.startsWith("--") && i !== at + 1);
  if (files.length !== 1 || !out) {
    console.error("usage: node kit/capture.mjs <file.svg> --out <dir>");
    return 2;
  }
  if (!existsSync(files[0])) {
    console.error(`${files[0]}: no such file`);
    return 2;
  }
  try {
    for (const path of await capture(resolve(files[0]), resolve(out)))
      console.log(path);
    return 0;
  } catch (error) {
    if (error.code !== "NO_BROWSER") throw error;
    console.error(`capture: ${error.message}`);
    return 3;
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  process.exitCode = await main(process.argv.slice(2));
}
