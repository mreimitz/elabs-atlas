/** Run against an isolated local checkout; changes only a disposable workspace fixture. */
import assert from "node:assert/strict";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

// The active pack's app theme names and the key the app keeps the theme preference under.
const APP_THEME = loadOrganizationPack({ log: null }).manifest.theme;
const APP_THEMES = [APP_THEME.schemes.light, APP_THEME.schemes.dark];
const THEME_PREFERENCE_KEY = `${APP_THEME.storagePrefix}-theme-preference`;

const origin = process.env.ATLAS_TEST_ORIGIN ?? "http://127.0.0.1:5187";
const out =
  process.env.ATLAS_EVIDENCE ?? ".local/evidence/playwright/canvas-only";
await mkdir(out, { recursive: true });
const path = "canvas-only-proof.yaml";
const childFixture = new URL(
  "../../workspace/canvas-only-child.yaml",
  import.meta.url,
);
const fixture = new URL(`../../workspace/${path}`, import.meta.url);
const yaml = (label) =>
  `diagram: "1"\ntitle: Canvas preview proof\nnodes:\n  - id: api\n    title: ${label}\n    type: service\n    description: Read-only details remain available\n  - id: db\n    title: Database\n    type: database\nflows:\n  - from: api\n    to: db\n    protocolRef: catalog/generic/protocols/web/https\n`;
await writeFile(fixture, yaml("Initial label"));
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const absent =
  '[data-slot="diagram-toolbar"], [data-slot="diagram-title"], [data-slot="canvas-navigation"], [data-slot="diagram-legend"], [data-slot="story-bar"], [data-slot="presentation-controls"], [data-slot="canvas-sheet-marks"], [data-sidebar="sidebar"], [role="tablist"], .monaco-editor, .react-flow__minimap';
const report = [];
try {
  await page.goto(`${origin}/#d/${path}&canvas=only`);
  for (const theme of APP_THEMES) {
    for (const width of [1440, 700, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_PREFERENCE_KEY, theme],
      );
      await page.reload();
      const node = page.locator(
        '[data-lens-pane="technical"] .react-flow__node[data-id="api"]',
      );
      await expect(node).toBeVisible({ timeout: 45000 });
      await expect(
        page.locator(
          '[data-lens-pane="technical"] [inert], [data-lens-pane="technical"] [data-entering]',
        ),
      ).toHaveCount(0, { timeout: 45000 });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.locator(absent)).toHaveCount(0);
      const box = await page
        .locator('[data-slot="canvas-only-workspace"]')
        .boundingBox();
      assert.deepEqual(box, { x: 0, y: 0, width, height: 900 });
      await page.screenshot({ path: `${out}/${theme}-${width}.png` });
      report.push(`${theme} ${width}: full viewport; no chrome`);
    }
  }
  await page.setViewportSize({ width: 1000, height: 800 });
  const viewport = page.locator(
    '[data-lens-pane="technical"] .react-flow__viewport',
  );
  const before = await viewport.getAttribute("style");
  await page.mouse.move(40, 450);
  await page.mouse.down();
  await page.mouse.move(180, 490, { steps: 8 });
  await page.mouse.up();
  await expect(viewport).not.toHaveAttribute("style", before);
  const panned = await viewport.getAttribute("style");
  await page.mouse.wheel(0, 200);
  await expect(viewport).not.toHaveAttribute("style", panned);
  report.push("Pan and zoom work");
  await page.reload();
  const api = page.locator(
    '[data-lens-pane="technical"] .react-flow__node[data-id="api"]',
  );
  await expect(api).toBeVisible();
  await expect(
    page.locator(
      '[data-lens-pane="technical"] [inert], [data-lens-pane="technical"] [data-entering]',
    ),
  ).toHaveCount(0);
  await api.hover();
  await page.waitForTimeout(650);
  await expect(page.locator('[data-slot="details-card"]')).toHaveCount(0);
  await api.click();
  await expect(
    page.getByText("Read-only details remain available", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await api.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-slot="details-card"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("e");
  await page.keyboard.press("p");
  await page.keyboard.press("Delete");
  await expect(page.locator(absent)).toHaveCount(0);
  await expect(api).toBeVisible();
  assert.ok(page.url().endsWith("&canvas=only"));
  report.push(
    "Click and keyboard activation open details; hover does not; editing shortcuts stay disabled",
  );
  const protocol = page.locator(
    '[data-lens-pane="technical"] [role="button"][data-protocol-ref]',
  );
  await protocol.hover();
  await page.waitForTimeout(650);
  await expect(page.locator('[data-slot="details-card"]')).toHaveCount(0);
  await protocol.click();
  await expect(page.locator('[data-slot="details-card"]')).toBeVisible();
  await expect(page.locator('[data-slot="details-card"] a')).toHaveCount(0);
  await page.keyboard.press("Escape");
  report.push(
    "Protocol details open only on activation and have no navigation links",
  );
  await writeFile(fixture, yaml("Live update"));
  await expect(api).toContainText("Live update", { timeout: 10000 });
  report.push("External source edits update the preview");
  await page.goto(`${origin}/#d/${path}`);
  await expect(page.locator('[data-slot="diagram-toolbar"]')).toBeVisible();
  await expect(
    page.locator('[data-lens-chrome="technical"] [data-slot="diagram-title"]'),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page.locator('[data-slot="canvas-only-workspace"]'),
  ).toBeVisible();
  await expect(page.locator(absent)).toHaveCount(0);
  report.push("Removing flag restores full interface; Back restores preview");
  await page.goto(`${origin}/#d/${path}&canvas=only&lens=visual`);
  await expect(
    page.locator('[data-lens-pane="visual"] .react-flow__node').first(),
  ).toBeVisible();
  await expect(page.locator(absent)).toHaveCount(0);
  report.push("Visual lens also hides chrome");
  await page.goto(`${origin}/#d/${path}&canvas=only`);
  await expect(api).toBeVisible();
  await writeFile(fixture, 'diagram: "1"\nnodes: [');
  await expect(
    page.getByText("Showing the last valid diagram", { exact: true }),
  ).toBeVisible();
  await expect(api).toBeVisible();
  await writeFile(fixture, yaml("Recovered label"));
  await expect(api).toContainText("Recovered label", { timeout: 10000 });
  await expect(
    page.getByText("Showing the last valid diagram", { exact: true }),
  ).toHaveCount(0);
  report.push(
    "Invalid update retains last picture with warning; valid update recovers",
  );
  await writeFile(
    childFixture,
    'diagram: "1"\ncomponent: {}\nnodes:\n  - id: child\n    title: Child service\n',
  );
  await writeFile(
    fixture,
    'diagram: "1"\nnodes:\n  - id: sub\n    ref: ws/canvas-only-child\n',
  );
  await page.goto(`${origin}/#d/${path}&canvas=only&into=sub`);
  const sub = page.locator(
    '[data-lens-pane="technical"] .react-flow__node[data-id="sub"]',
  );
  await expect(sub).toBeVisible({ timeout: 30000 });
  await expect(page.locator('[data-slot="drill-down"]')).toHaveCount(0);
  await sub.dblclick();
  await expect(page.locator('[data-slot="drill-down"]')).toHaveCount(0);
  await expect(page.locator(absent)).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Open diagram", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  report.push(
    "Drill URL and double-click cannot leave the preview; detail navigation is absent",
  );
  await page.goto(`${origin}/#d/missing-preview.yaml&canvas=only`);
  await expect(page.locator('[data-slot="document-load-error"]')).toBeVisible();
  report.push("Missing document displays an actionable error");
  await page.setViewportSize({ width: 700, height: 1000 });
  await page.goto(`${origin}/#d/examples/lakehouse-aws.yaml&canvas=only`);
  await expect(
    page.locator('[data-lens-pane="technical"] .react-flow__node').first(),
  ).toBeVisible({ timeout: 30000 });
  await expect(
    page.locator(
      '[data-lens-pane="technical"] [inert], [data-lens-pane="technical"] [data-entering]',
    ),
  ).toHaveCount(0, { timeout: 30000 });
  await expect(page.locator(absent)).toHaveCount(0);
  await page.screenshot({ path: `${out}/lakehouse-aws-700.png` });
  report.push(
    "The lakehouse example renders without chrome at side-panel width",
  );
  await expect(
    page.locator('[data-lens-pane="technical"] .react-flow__node button'),
  ).toHaveCount(0);
  await page.goto(
    `${origin}/#d/starters/tree/capability-tree.yaml&canvas=only`,
  );
  await expect(
    page.locator('[data-lens-pane="technical"] .react-flow__node').first(),
  ).toBeVisible({ timeout: 30000 });
  await expect(
    page.locator('[data-lens-pane="technical"] [inert]'),
  ).toHaveCount(0, { timeout: 30000 });
  await expect(page.locator('[data-slot="tree-branch-control"]')).toHaveCount(
    0,
  );
  report.push("Zone and tree expand/collapse controls are absent");
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await writeFile(
    `${out}/report.json`,
    JSON.stringify({ report, errors }, null, 2),
  );
  await browser.close();
  await rm(fixture, { force: true });
  await rm(childFixture, { force: true });
}
