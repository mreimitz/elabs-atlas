/**
 * DG-231 browser proof (read-only): a diagram with `emphasis: focal` draws the focal node with the
 * accent border and tint, every flow touching it with the accent stroke and arrowhead, and every
 * other flow muted, in both themes.
 *
 * Needs an existing managed diagram that writes `emphasis: focal` on one node and has flows both
 * touching and not touching it. It changes nothing (no write request is allowed):
 *   ATLAS_TEST_ORIGIN   hosted dev server (default http://localhost:<dockerPort>, the pack's local settings)
 *   ATLAS_TEST_DOCUMENT id of that diagram
 *   ATLAS_FOCAL_NODE    the focal node's id
 */
import assert from "node:assert/strict";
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
const documentId = process.env.ATLAS_TEST_DOCUMENT;
const focalNode = process.env.ATLAS_FOCAL_NODE;
assert.ok(
  documentId && focalNode,
  "set ATLAS_TEST_DOCUMENT and ATLAS_FOCAL_NODE",
);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
const writes = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("request", (request) => {
  if (
    request.url().includes(`/documents/${documentId}`) &&
    !["GET", "HEAD", "OPTIONS"].includes(request.method())
  )
    writes.push(`${request.method()} ${request.url()}`);
});
const pane = '[data-lens-pane="technical"]';

/** A colour token as the browser resolves it for this theme. */
const resolved = (token) =>
  page.evaluate((name) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, token);

try {
  await page.goto(origin);
  for (const theme of APP_THEMES) {
    console.log(`Checking ${theme}`);
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [THEME_PREFERENCE_KEY, theme],
    );
    await page.goto(`${origin}/#m/doc/${documentId}&canvas=only`);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const focal = page.locator(
      `${pane} .react-flow__node[data-id="${focalNode}"] [data-focal]`,
    );
    await expect(focal.first()).toBeVisible({ timeout: 45000 });
    await expect(page.locator(`${pane} [data-entering]`)).toHaveCount(0);
    const primary = await resolved("--primary");
    const weak = await resolved("--flow-edge-weak");

    // The focal node: the accent border on its box (card) or its tile (icon), and a tinted fill.
    const box = await focal.first().evaluate((element) => {
      const target =
        element.querySelector('[data-slot="arch-node-tile"]') ?? element;
      const style = getComputedStyle(target);
      return { border: style.borderTopColor, fill: style.backgroundColor };
    });
    assert.equal(box.border, primary, `${theme}: focal border is the accent`);
    assert.notEqual(
      box.fill,
      "rgba(0, 0, 0, 0)",
      `${theme}: focal fill is tinted`,
    );

    // Flows: focal ones take the accent stroke and head, the rest the muted rung.
    const edges = await page
      .locator(`${pane} path[data-slot="data-flow-edge"]`)
      .evaluateAll((paths) =>
        paths.map((path) => ({
          focal: path.dataset.focal !== undefined,
          muted: path.dataset.muted !== undefined,
          stroke: getComputedStyle(path).stroke,
        })),
      );
    assert.ok(
      edges.some((e) => e.focal),
      `${theme}: an accent flow is drawn`,
    );
    assert.ok(
      edges.some((e) => e.muted),
      `${theme}: a muted flow is drawn`,
    );
    for (const edge of edges) {
      if (edge.focal)
        assert.equal(edge.stroke, primary, `${theme}: accent flow`);
      if (edge.muted) assert.equal(edge.stroke, weak, `${theme}: muted flow`);
    }
    const heads = await page
      .locator(`${pane} marker polyline, ${pane} marker path`)
      .evaluateAll((marks) =>
        marks.map((mark) => getComputedStyle(mark).stroke),
      );
    assert.ok(
      heads.includes(primary),
      `${theme}: an accent arrowhead is drawn`,
    );
    assert.ok(heads.includes(weak), `${theme}: a muted arrowhead is drawn`);
  }
  assert.deepEqual(errors, [], "no page errors");
  assert.deepEqual(writes, [], "the proof wrote nothing");
  console.log(`focal emphasis: ok in ${APP_THEMES.join(" and ")}`);
} finally {
  await browser.close();
}
