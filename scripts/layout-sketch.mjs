#!/usr/bin/env node
// Layout report + SVG sketch of YAML files, with the engine the hosted `layout_report` and
// `diagram_render` use (estimated sizes, the frozen catalog of the kind baseline), written to
// an output folder as <name>.<direction>.svg and .json. One summary line per file. With
// `--png`, each SVG is also rasterised with the bundled Playwright Chromium.
//
//   node scripts/layout-sketch.mjs [--dir LR|TB] [--out DIR] [--png] files...
// (`PLAYWRIGHT_CHROMIUM=/path/to/chrome` names the browser when the default is not installed.)
import "./register-css-test-loader.mjs"; // ssrLoadModule reaches component CSS
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { frozenCatalog } from "./kind-baseline.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
let direction;
let out = "/tmp/sketches";
let png = false;
const files = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--dir") direction = args[++i];
  else if (args[i] === "--out") out = args[++i];
  else if (args[i] === "--png") png = true;
  else files.push(args[i]);
}
if (files.length === 0) {
  console.error(
    "usage: node scripts/layout-sketch.mjs [--dir LR|TB] [--out DIR] [--png] files...",
  );
  process.exit(1);
}
await mkdir(out, { recursive: true });
const server = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: "custom",
});
const written = [];
try {
  const load = (p) => server.ssrLoadModule(join(root, p));
  const api = await load("src/server-surface.ts");
  const report = await load("src/layout/layout-report.ts");
  const sketch = await load("src/layout/layout-sketch.ts");
  const catalog = await frozenCatalog();
  for (const file of files) {
    const text = await readFile(file, "utf8");
    const checked = await api.checkDiagramResolved(
      text,
      async () => null,
      catalog,
    );
    if (!checked.spec) {
      console.log(`${file}: does not compile`, checked.issues?.slice(0, 3));
      continue;
    }
    const input = { spec: checked.spec, view: checked.view };
    const opts = direction ? { direction } : {};
    const r = await report.layoutReport(input, { ...opts, labelGrowth: false });
    const s = await sketch.layoutSketch(input, opts);
    const stem = `${basename(file).replace(/\.ya?ml$/, "")}.${r.direction}`;
    const svg = join(out, `${stem}.svg`);
    await writeFile(svg, s.svg);
    await writeFile(join(out, `${stem}.json`), JSON.stringify(r, null, 1));
    written.push(svg);
    const zones = r.zones
      .map((z) => `${z.id} ${z.width}x${z.height} fill ${z.fill}%`)
      .join(" | ");
    console.log(`${stem}: ${r.summary}, fill ${r.canvas.fill}% :: ${zones}`);
  }
} finally {
  await server.close();
}
if (png && written.length) {
  const { chromium } = await import("@playwright/test");
  // The repo's Playwright version may differ from the installed browser: an explicit path wins.
  const browser = await chromium.launch(
    process.env.PLAYWRIGHT_CHROMIUM
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
      : {},
  );
  const page = await browser.newPage();
  for (const file of written) {
    const svg = await readFile(file, "utf8");
    const w = Number(/width="(\d+)"/.exec(svg)?.[1] ?? 1600);
    const h = Number(/height="(\d+)"/.exec(svg)?.[1] ?? 900);
    const scale = Math.min(1, 1800 / w);
    await page.setViewportSize({
      width: Math.ceil(w * scale),
      height: Math.ceil(h * scale),
    });
    await page.setContent(
      `<html><body style="margin:0"><div style="transform:scale(${scale});transform-origin:0 0">${svg}</div></body></html>`,
    );
    await page.screenshot({ path: file.replace(/\.svg$/, ".png") });
  }
  await browser.close();
}
