/**
 * DG-324 pixel parity, by hand: a marketecture diagram and a kit illustration in the views a person
 * sees them in (canvas, a document's Pages view, the PDF, the published viewer), light and dark,
 * drawn by one checkout. Run it in two checkouts, then compare; zero differing pixels is the bar
 * and there is no threshold to raise.
 *
 *   node scripts/tests/theme-parity-probe.mjs capture <folder>   # in each checkout, own ATLAS_PARITY_PORT
 *   node scripts/tests/theme-parity-probe.mjs compare <before> <after> <folder> <before-sha> <after-sha>
 *
 * `compare` writes `<subject>-<view>-<light|dark>-{before,after,diff}.png` and `summary.md`, and
 * exits 1 on any difference. The PDF is rasterised with CoreGraphics (macOS). Needs no database and
 * no `pnpm dev`; the viewer is the real bundle opened from disk, the rest
 * tests/story-player/theme-parity-harness on a throwaway Vite server.
 */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { buildViewer } from "../build-viewer.mjs";
import { readTestFixtureSync } from "./helpers/dialect-fixtures.mjs";
import { testPort } from "../../server/local-settings.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
const THEME_NAMES = ORGANIZATION_PACK.manifest.theme.schemes;

const root = fileURLToPath(new URL("../../", import.meta.url));
const SUBJECTS = {
  marketecture: "tests/fixtures/design/theme-marketecture.yaml",
  illustration: "tests/fixtures/story-player/scene-illustration.yaml",
};
const VIEWS = ["canvas", "pages", "pdf", "viewer"];
const SCHEMES = ["light", "dark"];
const VIEWPORT = { width: 1280, height: 800 };
const run = promisify(execFile);
/** A debugging aid: capture one view only (`compare` still wants the whole set). */
const ONLY = process.env.ATLAS_PARITY_ONLY ?? null;

/** Four equal shots in a row: the page has stopped drawing. Nothing is averaged or tolerated. */
async function steady(page, label) {
  let last = null;
  let equal = 0;
  for (let tries = 0; tries < 80; tries++) {
    await page.waitForTimeout(250);
    const shot = await page.screenshot();
    equal = last?.equals(shot) ? equal + 1 : 0;
    if (equal === 3) return shot;
    last = shot;
  }
  throw new Error(`${label} never stopped drawing`);
}

/**
 * The page once it has stopped drawing, rasterised afresh at its final camera: a layer keeps the
 * text it rasterised while the camera was still moving, so which glyph pixels it shows depends on
 * the machine's timing. Changing the device scale and back repaints every layer; no layout moves.
 */
async function settled(page, label) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await steady(page, label);
  const cdp = await page.context().newCDPSession(page);
  for (const deviceScaleFactor of [1, 2]) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      ...VIEWPORT,
      deviceScaleFactor,
      mobile: false,
    });
    await steady(page, label);
  }
  await cdp.detach();
  return steady(page, label);
}

async function capture(folder) {
  await mkdir(folder, { recursive: true });
  const port = Number(process.env.ATLAS_PARITY_PORT ?? testPort(5472));
  const server = await testViteServer({
    root,
    configFile: false,
    logLevel: "error",
    publicDir: `${root}public`,
    plugins: [atlasPack(), tailwindcss()],
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      hmr: false,
      fs: { allow: [root, realpathSync(`${root}node_modules`)] },
    },
    optimizeDeps: {
      noDiscovery: false,
      entries: ["tests/story-player/theme-parity-harness/index.html"],
    },
  });
  await server.listen();
  // One rasteriser, no sub-pixel text: the same page paints the same bytes on every run.
  const browser = await chromium.launch({
    args: [
      "--disable-gpu",
      "--disable-lcd-text",
      "--disable-partial-raster",
      "--force-color-profile=srgb",
    ],
  });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  const scratch = await mkdtemp(join(tmpdir(), "atlas-parity-"));
  const errorsOf = (page, label) => {
    page.on("pageerror", (error) => {
      throw new Error(`${label}: ${error.message}`);
    });
  };
  try {
    for (const subject of Object.keys(SUBJECTS))
      for (const scheme of SCHEMES)
        for (const view of ["canvas", "pages", "pdf"]) {
          if (ONLY && view !== ONLY) continue;
          const label = `${subject}-${view}-${scheme}`;
          const page = await context.newPage();
          errorsOf(page, label);
          await page.goto(
            `http://127.0.0.1:${port}/tests/story-player/theme-parity-harness/index.html?subject=${subject}&theme=${scheme}&view=${view}`,
            { timeout: 240000 },
          );
          await page.waitForSelector('html[data-harness="ready"]', {
            timeout: 180000,
            state: "attached",
          });
          if (view === "canvas")
            await page.waitForSelector(
              subject === "illustration"
                ? "svg[data-atlas-illustration]"
                : '[data-slot="mk-tile"]',
              { timeout: 60000 },
            );
          if (view === "pages") {
            await page.waitForSelector(
              '[data-slot="paged-view"][data-status="ready"]',
              { timeout: 60000, state: "attached" },
            );
            // The sheet that holds the drawing, not the cover: figures draw as they near the view.
            const figure = page
              .locator('[data-slot="document-figure"]')
              .first();
            await figure.scrollIntoViewIfNeeded();
            await figure
              .locator("img")
              .waitFor({ state: "visible", timeout: 120000 });
            await figure.evaluate((element) => {
              element.scrollIntoView({ block: "center" });
              return element.querySelector("img").decode();
            });
          }
          if (view === "pdf") {
            const pdf = join(scratch, `${label}.pdf`);
            await writeFile(
              pdf,
              await page.pdf({
                preferCSSPageSize: true,
                printBackground: true,
              }),
            );
            await run("swift", [
              `${root}scripts/tests/helpers/pdf-to-png.swift`,
              pdf,
              join(folder, `${label}.png`),
            ]);
          } else
            await writeFile(
              join(folder, `${label}.png`),
              await settled(page, label),
            );
          await page.close();
          console.log(`captured ${label}`);
        }

    if (ONLY && ONLY !== "viewer") return;
    const { createViewerSnapshot } = await server.ssrLoadModule(
      `${root}src/viewer/create-snapshot.ts`,
    );
    const { viewerHtml } = await server.ssrLoadModule(
      `${root}src/viewer/html.ts`,
    );
    // The dev server above set NODE_ENV; the viewer bundle is a production build.
    process.env.NODE_ENV = "production";
    const template = await buildViewer();
    for (const subject of Object.keys(SUBJECTS))
      for (const scheme of SCHEMES) {
        const label = `${subject}-viewer-${scheme}`;
        const snapshot = await createViewerSnapshot({
          text: readTestFixtureSync(SUBJECTS[subject]),
          theme: THEME_NAMES[scheme],
          catalog: [],
          iconNames: new Set(),
          loadDocument: async () => {
            throw new Error("no references");
          },
          loadIcon: async () => {
            throw new Error("no icons");
          },
        });
        const file = join(scratch, `${label}.html`);
        await writeFile(file, await viewerHtml(snapshot, template, "Parity"));
        const page = await context.newPage();
        errorsOf(page, label);
        await page.goto(pathToFileURL(file).href);
        await page.waitForSelector(
          subject === "illustration"
            ? "svg[data-atlas-illustration]"
            : '[data-slot="mk-tile"]',
          { timeout: 60000 },
        );
        await writeFile(
          join(folder, `${label}.png`),
          await settled(page, label),
        );
        await page.close();
        console.log(`captured ${label}`);
      }
  } finally {
    await browser.close();
    await server.close();
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Runs in the page: exact byte comparison, and a picture of the differing pixels in red. */
async function diffInPage(a, b) {
  const image = async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    return img;
  };
  const [before, after] = [await image(a), await image(b)];
  const width = Math.max(before.width, after.width);
  const height = Math.max(before.height, after.height);
  const read = (img) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, width, height);
  };
  const first = read(before);
  const second = read(after);
  const out = new ImageData(width, height);
  let differing = 0;
  for (let i = 0; i < first.data.length; i += 4) {
    const same =
      first.data[i] === second.data[i] &&
      first.data[i + 1] === second.data[i + 1] &&
      first.data[i + 2] === second.data[i + 2] &&
      first.data[i + 3] === second.data[i + 3];
    if (same) {
      const grey = Math.round(
        (first.data[i] + first.data[i + 1] + first.data[i + 2]) / 3,
      );
      const faded = 255 - Math.round((255 - grey) / 4);
      out.data.set([faded, faded, faded, 255], i);
    } else {
      differing += 1;
      out.data.set([255, 0, 0, 255], i);
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").putImageData(out, 0, 0);
  return {
    differing,
    total: width * height,
    sameSize: before.width === after.width && before.height === after.height,
    width,
    height,
    png: canvas.toDataURL("image/png").split(",")[1],
  };
}

async function compare(beforeDir, afterDir, folder, beforeSha, afterSha) {
  await mkdir(folder, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const rows = [];
  try {
    for (const subject of Object.keys(SUBJECTS))
      for (const view of VIEWS)
        for (const scheme of SCHEMES) {
          const label = `${subject}-${view}-${scheme}`;
          const before = join(beforeDir, `${label}.png`);
          const after = join(afterDir, `${label}.png`);
          const result = await page.evaluate(
            `(${diffInPage})(${JSON.stringify((await readFile(before)).toString("base64"))}, ${JSON.stringify((await readFile(after)).toString("base64"))})`,
          );
          await copyFile(before, join(folder, `${label}-before.png`));
          await copyFile(after, join(folder, `${label}-after.png`));
          await writeFile(
            join(folder, `${label}-diff.png`),
            Buffer.from(result.png, "base64"),
          );
          rows.push({ subject, view, scheme, ...result });
          console.log(`${label}: ${result.differing} of ${result.total}`);
        }
  } finally {
    await browser.close();
  }
  const bad = rows.filter((row) => row.differing || !row.sameSize);
  await writeFile(
    join(folder, "summary.md"),
    [
      "# DG-324 pixel parity",
      "",
      `Before: ${beforeSha}. After: ${afterSha}. Exact comparison of every byte of every pixel, no threshold.`,
      "",
      "| Subject | View | Scheme | Size (px) | Differing pixels |",
      "| --- | --- | --- | --- | --- |",
      ...rows.map(
        (row) =>
          `| ${row.subject} | ${row.view} | ${row.scheme} | ${row.width} x ${row.height} | ${row.differing} |`,
      ),
      "",
      bad.length
        ? `${bad.length} of ${rows.length} pairs differ.`
        : `All ${rows.length} pairs are identical.`,
      "",
    ].join("\n"),
  );
  if (bad.length) process.exitCode = 1;
}

const [command, ...args] = process.argv.slice(2);
if (command === "capture" && args.length === 1) await capture(args[0]);
else if (command === "compare" && args.length === 5)
  await compare(args[0], args[1], args[2], args[3], args[4]);
else {
  console.error(
    "Usage: theme-parity-probe.mjs capture <folder> | compare <before> <after> <folder> <before-sha> <after-sha>",
  );
  process.exitCode = 2;
}
