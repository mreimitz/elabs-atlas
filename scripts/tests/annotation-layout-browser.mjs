/** Read-only geometry regression for the managed SAP RFC component. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { localSettings } from "../../server/local-settings.mjs";

// The active pack's app theme names and the key the app keeps the theme preference under.
const APP_THEME = loadOrganizationPack({ log: null }).manifest.theme;
const APP_THEMES = [APP_THEME.schemes.light, APP_THEME.schemes.dark];
const THEME_PREFERENCE_KEY = `${APP_THEME.storagePrefix}-theme-preference`;

const origin =
  process.env.ATLAS_TEST_ORIGIN ??
  `http://localhost:${localSettings().dockerPort}`;
const documentId =
  process.env.ATLAS_TEST_DOCUMENT ?? "7cef1eb0-ed81-4003-a625-28992de0c479";
const out = process.env.ATLAS_EVIDENCE ?? ".local/evidence/annotation-layout";
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 1100 } });
const errors = [],
  writes = [],
  report = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("request", (request) => {
  if (
    request.url().includes(`/documents/${documentId}`) &&
    !["GET", "HEAD", "OPTIONS"].includes(request.method())
  )
    writes.push(request.url());
});
const pane = '[data-lens-pane="technical"]';
const anchors = {
  "note:0": "application",
  "note:1": "rfc_client",
  "note:2": "sap_function",
};
const overlap = (a, b) =>
  a.x < b.x + b.width - 0.5 &&
  a.x + a.width > b.x + 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  a.y + a.height > b.y + 0.5;
async function inspect(theme, zoom) {
  const geometry = await page
    .locator(`${pane} .react-flow__node`)
    .evaluateAll((elements) =>
      elements.map((element) => ({
        id: element.dataset.id,
        width: element.offsetWidth,
        height: element.offsetHeight,
        box: element.getBoundingClientRect().toJSON(),
      })),
    );
  const byId = new Map(geometry.map((n) => [n.id, n.box]));
  const application = byId.get("application");
  for (const id of ["rfc_client", "sap_function"]) {
    const b = byId.get(id);
    assert.ok(
      Math.abs(b.x + b.width / 2 - application.x - application.width / 2) < 1,
      `${id} is on the main axis`,
    );
  }
  for (const [id, anchor] of Object.entries(anchors)) {
    const b = byId.get(id),
      a = byId.get(anchor);
    assert.ok(Math.abs(b.y - a.y) < 1, `${id} top-aligns with ${anchor}`);
    assert.ok(
      Math.abs(b.x - byId.get("note:0").x) < 1,
      `${id} shares the annotation column`,
    );
    assert.ok(b.x > a.x + a.width, `${id} is beside its anchor`);
    for (const other of [
      ...Object.keys(anchors),
      ...Object.values(anchors),
    ].filter((n) => n !== id))
      assert.equal(
        overlap(b, byId.get(other)),
        false,
        `${id} overlaps ${other}`,
      );
    const zone = byId.get(anchor === "sap_function" ? "sap_system" : "caller");
    assert.ok(
      b.x >= zone.x &&
        b.y >= zone.y &&
        b.x + b.width <= zone.x + zone.width + 1 &&
        b.y + b.height <= zone.y + zone.height + 1,
      `${id} fits its zone`,
    );
  }
  const paths = await page
    .locator(`${pane} .react-flow__edge-path`)
    .evaluateAll((elements) =>
      elements.map((path) => {
        const length = path.getTotalLength(),
          matrix = path.getScreenCTM(),
          points = [];
        for (let i = 0; i <= Math.ceil(length); i++) {
          const p = path
            .getPointAtLength(Math.min(i, length))
            .matrixTransform(matrix);
          points.push({ x: p.x, y: p.y });
        }
        return points;
      }),
    );
  assert.ok(paths.length >= 2, "both real connections render");
  for (const [id] of Object.entries(anchors)) {
    const b = byId.get(id);
    assert.equal(
      paths.some((points) =>
        points.some(
          (p) =>
            p.x > b.x + 0.5 &&
            p.x < b.x + b.width - 0.5 &&
            p.y > b.y + 0.5 &&
            p.y < b.y + b.height - 0.5,
        ),
      ),
      false,
      `connection crosses ${id}`,
    );
  }
  const labels = await page
    .locator(`${pane} [data-slot="edge-label-cluster"]`)
    .evaluateAll((elements) =>
      elements.map((e) => e.getBoundingClientRect().toJSON()),
    );
  assert.ok(labels.length >= 1, "the SAP RFC connection label renders");
  for (const id of Object.keys(anchors))
    for (const label of labels)
      assert.equal(
        overlap(byId.get(id), label),
        false,
        `connection label overlaps ${id}`,
      );
  await page.screenshot({ path: `${out}/${theme}-${zoom}.png` });
  report.push({
    theme,
    zoom,
    geometry,
    paths: paths.length,
    labels: labels.length,
  });
}
try {
  await page.goto(origin);
  for (const theme of APP_THEMES) {
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [THEME_PREFERENCE_KEY, theme],
    );
    await page.goto(`${origin}/#m/doc/${documentId}&canvas=only`);
    await page.reload();
    await expect(
      page.locator(`${pane} .react-flow__node[data-id="application"]`),
    ).toBeVisible({ timeout: 45000 });
    await expect(page.locator(`${pane} [data-entering]`)).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await inspect(theme, "fit");
    const viewport = page.locator(`${pane} .react-flow__viewport`),
      before = await viewport.getAttribute("style");
    await page.mouse.move(900, 500);
    await page.mouse.wheel(0, 250);
    await expect(viewport).not.toHaveAttribute("style", before);
    await page.waitForTimeout(300);
    await inspect(theme, "zoom-out");
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  await writeFile(
    `${out}/after.json`,
    JSON.stringify({ report, errors, writes }, null, 2),
  );
  console.log(
    JSON.stringify({ passed: report.length, errors, writes, evidence: out }),
  );
} finally {
  await browser.close();
}
