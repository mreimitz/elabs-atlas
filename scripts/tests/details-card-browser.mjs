/** Read-only regression against a running managed diagram; never writes YAML or catalog data. */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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
  process.env.ATLAS_TEST_DOCUMENT ?? "fefa5358-1811-4351-9d76-b97f120e0729";
const out = process.env.ATLAS_EVIDENCE ?? ".local/evidence/details-card";
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const report = [];
const pane = '[data-lens-pane="technical"]';
const card = page.locator('[data-slot="details-card"]');
const ad = page.locator(`${pane} .react-flow__node[data-id="ad"]`);
const protocols = page.locator(`${pane} [data-protocol-trigger]`);
const outside = async () => {
  const box = await page.locator(pane).boundingBox();
  await page.mouse.click(box.x + 12, box.y + 160);
  await expect(card).toHaveCount(0);
};
try {
  await page.goto(origin);
  for (const theme of APP_THEMES) {
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [THEME_PREFERENCE_KEY, theme],
    );
    for (const preview of [true, false]) {
      console.log(`Checking ${theme}, canvas-only=${preview}`);
      await page.goto(
        `${origin}/#m/doc/${documentId}${preview ? "&canvas=only" : ""}`,
      );
      await page.reload();
      await expect(ad).toBeVisible({ timeout: 45000 });
      await expect(page.locator(`${pane} [data-entering]`)).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(protocols).toHaveCount(8);
      const boxes = await protocols.evaluateAll((elements) =>
        elements.map((element) => ({
          ref: element.dataset.protocolRef,
          text: element.textContent,
          width: element.getBoundingClientRect().width,
          height: element.getBoundingClientRect().height,
        })),
      );
      if (preview && process.env.ATLAS_LABEL_BASELINE) {
        const baseline = JSON.parse(
          await readFile(process.env.ATLAS_LABEL_BASELINE, "utf8"),
        );
        boxes.forEach((box, index) => {
          assert.equal(box.ref, baseline[index].ref);
          assert.equal(box.text, baseline[index].text);
          for (const dimension of ["width", "height"])
            assert.ok(
              Math.abs(box[dimension] - baseline[index][dimension]) < 0.1,
            );
        });
      }

      // Hover opens ordinary details; the canvas-only preview requires explicit activation.
      if (preview) await ad.click();
      else await ad.hover();
      await expect(card).toBeVisible();
      await expect(card).toContainText("Active Directory");
      await card.hover();
      await page.waitForTimeout(250);
      await expect(card).toBeVisible();
      await card.getByText("Users and groups", { exact: true }).click();
      await expect(card).toBeVisible();
      await page.screenshot({ path: `${out}/${theme}-${preview}-node.png` });
      await outside();

      await ad.focus();
      await expect(ad).toBeFocused();
      await page.keyboard.press(preview ? "Enter" : "?");
      await expect(card).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
      await expect(ad).toBeFocused();

      for (let index = 0; index < 8; index++) {
        const protocol = protocols.nth(index);
        await expect(protocol).toHaveCSS("cursor", "pointer");
        if (preview) await protocol.click();
        else await protocol.hover();
        await expect(card).toBeVisible();
        await expect(card).toHaveAttribute(
          "data-protocol-ref",
          await protocol.getAttribute("data-protocol-ref"),
        );
        await card.hover();
        await page.waitForTimeout(250);
        await expect(card).toBeVisible();
        await card.getByRole("heading", { level: 2 }).click();
        await expect(card).toBeVisible();
        if (index === 0)
          await page.screenshot({
            path: `${out}/${theme}-${preview}-protocol.png`,
          });
        await outside();
      }
      await protocols.first().focus();
      if (preview) await page.keyboard.press("Enter");
      await expect(card).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
      await expect(protocols.first()).toBeFocused();
      report.push({ theme, preview, boxes, interactions: "passed" });
    }
  }
  assert.deepEqual(errors, []);
  await writeFile(`${out}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.length, errors, evidence: out }));
} finally {
  await browser.close();
}
