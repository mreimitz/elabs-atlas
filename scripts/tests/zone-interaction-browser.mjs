/** Exercise existing managed content without changing its YAML. */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { localSettings } from "../../server/local-settings.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
const THEME_NAMES = ORGANIZATION_PACK.manifest.theme.schemes;
const THEME_PREFERENCE_KEY = `${ORGANIZATION_PACK.manifest.theme.storagePrefix}-theme-preference`;

const origin =
  process.env.ATLAS_TEST_ORIGIN ??
  `http://localhost:${localSettings().dockerPort}`;
const documentId =
  process.env.ATLAS_TEST_DOCUMENT ?? "fefa5358-1811-4351-9d76-b97f120e0729";
const out = process.env.ATLAS_EVIDENCE ?? ".local/evidence/zone-edit-by-header";
await mkdir(out, { recursive: true });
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
const zones = page.locator(`${pane} .react-flow__node-arch\\/zone`);
const selectedZones = page.locator(
  `${pane} .react-flow__node-arch\\/zone:is(.selected,.hl-selected)`,
);
const report = [];
try {
  await page.goto(origin);
  for (const theme of [THEME_NAMES.light, THEME_NAMES.dark]) {
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [THEME_PREFERENCE_KEY, theme],
    );
    for (const mode of ["preview", "view", "edit"]) {
      console.log(`Checking ${theme}, ${mode}`);
      await page.goto(
        `${origin}/#m/doc/${documentId}${mode === "preview" ? "&canvas=only" : ""}`,
      );
      await page.reload();
      await expect(zones).toHaveCount(6, { timeout: 45000 });
      await expect(page.locator(`${pane} [data-entering]`)).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      if (mode === "edit") {
        await page.getByRole("button", { name: "Edit", exact: true }).click();
        await expect(page.locator(".monaco-editor")).toBeVisible();
      }

      for (const zone of await zones.all()) {
        // The wrapper is passive in every mode: the body never takes the pointer.
        await expect(zone).toHaveCSS("pointer-events", "none");
        const label = await zone
          .locator('[data-slot="arch-zone-label"]')
          .boundingBox();
        if (mode === "edit") {
          // Owner decision 2026-10-10: active by the header band in edit mode.
          await expect(zone).toHaveAttribute("tabindex", /.+/);
          await expect(zone).toHaveClass(/selectable/);
          await expect(zone).toHaveClass(/draggable/);
          await expect(
            zone.locator('[data-slot="arch-zone-header"]'),
          ).toHaveCSS("pointer-events", "auto");
          await page.mouse.click(
            label.x + label.width / 2,
            label.y + label.height / 2,
          );
          await expect(selectedZones).toHaveCount(1);
          await expect(zone).toHaveClass(/selected/);
          await expect(
            zone.locator(".react-flow__resize-control.handle"),
          ).not.toHaveCount(0);
          await page.keyboard.press("Escape");
          await expect(selectedZones).toHaveCount(0);
        } else {
          await expect(zone).not.toHaveAttribute("tabindex", /.+/);
          await expect(zone).not.toHaveClass(/selectable|draggable|selected/);
          await page.mouse.click(
            label.x + label.width / 2,
            label.y + label.height / 2,
          );
          await expect(selectedZones).toHaveCount(0);
        }
      }

      const ad = page.locator(`${pane} .react-flow__node[data-id="ad"]`);
      await ad.click();
      await expect(ad).toHaveClass(/selected/);
      if (mode === "preview")
        await expect(page.locator('[data-slot="details-card"]')).toBeVisible();
      const outer = zones.filter({
        has: page.locator('[data-slot="arch-zone-label"]', {
          hasText: "Customer data center",
        }),
      });
      const bounds = await outer.boundingBox();
      await page.mouse.click(bounds.x + 4, bounds.y + bounds.height / 2);
      await expect(selectedZones).toHaveCount(0);
      await expect(page.locator('[data-slot="details-card"]')).toHaveCount(0);
      await expect(ad).not.toHaveClass(/selected/);

      if (mode !== "preview") {
        const collapse = page.getByRole("button", {
          name: "Collapse Data sources",
          exact: true,
        });
        await collapse.focus();
        await page.keyboard.press("Enter");
        const expand = page.getByRole("button", {
          name: "Expand Data sources",
          exact: true,
        });
        await expect(expand).toBeVisible();
        await expect(selectedZones).toHaveCount(0);
        await expand.click();
        await expect(collapse).toBeVisible();
        await expect(selectedZones).toHaveCount(0);
      }
      await page.screenshot({ path: `${out}/${theme}-${mode}.png` });
      report.push({ theme, mode, zones: 6, result: "passed" });
      if (mode === "edit")
        await page.getByRole("button", { name: "Done", exact: true }).click();
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  await writeFile(
    `${out}/report.json`,
    JSON.stringify({ report, errors, writes }, null, 2),
  );
  console.log(
    JSON.stringify({ passed: report.length, errors, writes, evidence: out }),
  );
} finally {
  await browser.close();
}
