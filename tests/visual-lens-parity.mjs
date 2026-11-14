/**
 * DG-93 D3 — visual-lens parity baseline. For every architecture file of the frozen corpus
 * (`scripts/fixtures/kind-baseline/corpus/`, copied into a temporary `workspace/_parity/`), open
 * the visual lens in light and dark at 1440 and 390 px and save a canvas screenshot plus a DOM
 * digest of the drawn lens: every node's id, position and size, every edge's path, every flow
 * label's position and the viewport transform. One example is also exported as interactive HTML
 * and its offline visual lens digested the same way. Run it on two builds and compare the
 * outputs with `PARITY_COMPARE=<other output dir>`: digests must be equal and screenshots
 * byte-identical.
 *
 * Writes `workspace/_parity/` (removed at the end): run it in an isolated checkout only.
 * Env: DIAGRAM_URL (default http://localhost:5180), PARITY_OUT (output dir, required),
 * PARITY_COMPARE (optional baseline dir to compare against).
 */
/* global document, window, localStorage, getComputedStyle, requestAnimationFrame */
import assert from "node:assert/strict";
import { layeredCorpus } from "../scripts/tests/helpers/dialect-fixtures.mjs";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import process from "node:process";
import console from "node:console";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { PACK_INIT_SCRIPT, THEMES } from "./pack-values.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const base = process.env.DIAGRAM_URL ?? "http://localhost:5180";
const out = process.env.PARITY_OUT;
const compare = process.env.PARITY_COMPARE;
if (!out) throw new Error("Set PARITY_OUT to an output directory.");
const corpus = layeredCorpus();
const folder = "_parity";
const target = join(root, "workspace", folder);
const WIDTHS = [1440, 390];
const EXPORTED = "examples/lakehouse-aws.yaml";

async function files(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) =>
      entry.isDirectory()
        ? files(join(dir, entry.name))
        : [join(dir, entry.name)],
    ),
  );
  return nested.flat().sort();
}

/** The drawn visual lens, independent of the modules that computed it. */
const digest = (page) =>
  page.locator('[data-lens-pane="visual"]').evaluate((pane) => {
    const style = (el) => ({
      transform: el.style.transform,
      width: el.style.width || String(el.offsetWidth),
      height: el.style.height || String(el.offsetHeight),
    });
    return {
      viewport: pane.querySelector(".react-flow__viewport")?.style.transform,
      nodes: [...pane.querySelectorAll(".react-flow__node")]
        .map((node) => ({
          id: node.dataset.id,
          type: [...node.classList]
            .find((c) => c.startsWith("react-flow__node-"))
            ?.slice("react-flow__node-".length),
          ...style(node),
          text: node.textContent,
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      edges: [...pane.querySelectorAll(".react-flow__edge")]
        .map((edge) => ({
          id: edge.dataset.id ?? edge.getAttribute("data-testid"),
          paths: [...edge.querySelectorAll("path")].map((path) =>
            path.getAttribute("d"),
          ),
          markerEnd:
            edge
              .querySelector(".react-flow__edge-path")
              ?.getAttribute("marker-end") ?? null,
        }))
        .sort((a, b) => String(a.id).localeCompare(String(b.id))),
      labels: [...pane.querySelectorAll('[data-slot="visual-flow-label"]')]
        .map((label) => ({
          text: label.textContent,
          transform: label.style.transform || getComputedStyle(label).transform,
          width: label.style.width || label.style.maxWidth,
        }))
        .sort((a, b) =>
          `${a.text}${a.transform}`.localeCompare(`${b.text}${b.transform}`),
        ),
    };
  });

/** Wait until the lens is shown and the viewport has stopped moving. */
async function settled(page) {
  const pane = page.locator('[data-lens-pane="visual"]');
  await expect(pane).toHaveCSS("opacity", "1", { timeout: 60000 });
  await expect(page.locator('[data-lens-chrome="visual"]')).toHaveCSS(
    "visibility",
    "visible",
  );
  // A file with nothing to draw (a bare component) shows the lens's empty state instead.
  await expect(
    pane
      .locator(".react-flow__node")
      .first()
      .or(pane.getByText("Nothing to draw yet", { exact: true })),
  ).toBeVisible({ timeout: 60000 });
  let last = "";
  for (let i = 0; i < 40; i += 1) {
    const now = await pane.evaluate(
      (el) =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              resolve(
                `${el.querySelector(".react-flow__viewport")?.style.transform}|${el.querySelectorAll(".react-flow__node").length}|${el.querySelectorAll(".react-flow__edge").length}`,
              ),
            ),
          ),
        ),
    );
    if (now === last) break;
    last = now;
    await page.waitForTimeout(150);
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
}

const results = [];
const errors = [];
await rm(target, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const sources = (await files(corpus)).filter((file) => file.endsWith(".yaml"));
for (const file of sources)
  await cp(file, join(target, relative(corpus, file)), { recursive: true });
const paths = sources.map((file) => relative(corpus, file));

const browser = await chromium.launch();
try {
  // Warm the dev server (dependency optimisation may reload the first page) before measuring.
  const warm = await browser.newPage();
  await warm.goto(`${base}/#d/${folder}/${EXPORTED}&lens=visual`);
  await settled(warm);
  await warm.close();
  for (const theme of THEMES)
    for (const width of WIDTHS) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        reducedMotion: "reduce",
        deviceScaleFactor: 1,
      });
      await context.addInitScript(PACK_INIT_SCRIPT);
      await context.addInitScript((theme) => {
        // about:blank (between files) has no storage.
        if (window.location.protocol.startsWith("http"))
          localStorage.setItem(globalThis.__atlasPack.preferenceKey, theme);
      }, theme);
      const page = await context.newPage();
      page.on("pageerror", (error) =>
        errors.push(`${theme} ${width}: ${error.message}`),
      );
      for (const path of paths) {
        const name = `${path.replace(/[/.]/g, "_")}-${theme}-${width}`;
        await page.goto("about:blank");
        await page.goto(`${base}/#d/${folder}/${path}&lens=visual`);
        await settled(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const dom = await digest(page);
        await writeFile(
          join(out, `${name}.json`),
          `${JSON.stringify(dom, null, 1)}\n`,
        );
        await page.locator('[data-lens-pane="visual"]').screenshot({
          path: join(out, `${name}.png`),
          animations: "disabled",
        });
        results.push({
          name,
          nodes: dom.nodes.length,
          edges: dom.edges.length,
          labels: dom.labels.length,
        });
      }
      await context.close();
    }

  // The exported, offline viewer's visual lens for one example.
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  await context.addInitScript(PACK_INIT_SCRIPT);
  await context.addInitScript(() => {
    if (window.location.protocol.startsWith("http"))
      localStorage.setItem(
        globalThis.__atlasPack.preferenceKey,
        globalThis.__atlasPack.light,
      );
  });
  const page = await context.newPage();
  await page.goto(`${base}/#d/${folder}/${EXPORTED}`);
  await expect(
    page.locator('[data-lens-pane="technical"] .react-flow__node').first(),
  ).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const downloading = page.waitForEvent("download", { timeout: 120000 });
  await page
    .getByRole("menuitem", { name: "Interactive HTML", exact: true })
    .click();
  const html = join(out, "viewer-export.html");
  await (await downloading).saveAs(html);
  const viewer = await context.newPage();
  viewer.on("pageerror", (error) => errors.push(`viewer: ${error.message}`));
  await viewer.goto(pathToFileURL(html).href);
  await expect(
    viewer.locator('[data-lens-pane="technical"] .react-flow__node').first(),
  ).toBeVisible({ timeout: 60000 });
  await viewer.getByRole("radio", { name: "Visual", exact: true }).click();
  await settled(viewer);
  const dom = await digest(viewer);
  await writeFile(
    join(out, "viewer-visual.json"),
    `${JSON.stringify(dom, null, 1)}\n`,
  );
  await viewer.locator('[data-lens-pane="visual"]').screenshot({
    path: join(out, "viewer-visual.png"),
    animations: "disabled",
  });
  results.push({
    name: "viewer-visual",
    nodes: dom.nodes.length,
    edges: dom.edges.length,
    labels: dom.labels.length,
  });
  await rm(html, { force: true });
  await context.close();
} finally {
  await browser.close();
  await rm(target, { recursive: true, force: true });
}

const summary = { results, errors };
if (compare) {
  const differing = [];
  for (const { name } of results)
    for (const ext of ["json", "png"]) {
      const [a, b] = await Promise.all([
        readFile(join(compare, `${name}.${ext}`)).catch(() => null),
        readFile(join(out, `${name}.${ext}`)),
      ]);
      if (!a || !a.equals(b)) differing.push(`${name}.${ext}`);
    }
  summary.compare = { against: compare, differing };
}
await writeFile(
  join(out, "summary.json"),
  `${JSON.stringify(summary, null, 2)}\n`,
);
console.log(JSON.stringify(summary, null, 2));
assert.deepEqual(errors, [], "page errors");
if (compare)
  assert.deepEqual(summary.compare.differing, [], "parity differences");
