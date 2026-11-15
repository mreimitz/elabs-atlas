/** Read-only mobile/desktop account-footer proof against the running managed app. */
/* global localStorage, getComputedStyle, innerHeight */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { THEMES, THEME_PREFERENCE_KEY } from "./pack-values.mjs";
import { localSettings } from "../server/local-settings.mjs";
const base =
  process.env.DIAGRAM_URL ?? `http://localhost:${localSettings().dockerPort}`;
const out = process.env.UI_EVIDENCE;
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const results = [],
  errors = [],
  writes = [];
try {
  for (const theme of THEMES)
    for (const width of [390, 500, 1440]) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      await context.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_PREFERENCE_KEY, theme],
      );
      const page = await context.newPage();
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (r) => {
        if (
          ["PUT", "POST", "PATCH", "DELETE"].includes(r.method()) &&
          /\/api\/(v1\/documents|me\/)/.test(r.url())
        )
          writes.push(r.url());
      });
      await page.goto(`${base}/#home`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const mobile = width < 768;
      if (mobile)
        await page.locator('[data-slot="sidebar-trigger"]:visible').click();
      const footer = page.locator('[data-slot="sidebar-footer"]:visible');
      await expect(footer).toBeVisible();
      const avatar = footer.locator('[data-slot="avatar-image"]');
      await expect(avatar).toBeVisible({ timeout: 30000 });
      const geometry = await footer.evaluate((el) => {
        const row = el.querySelector('button[aria-haspopup="menu"]'),
          image = el.querySelector('[data-slot="avatar-image"]'),
          avatar = image.parentElement;
        const f = el.getBoundingClientRect(),
          r = row.getBoundingClientRect(),
          a = avatar.getBoundingClientRect(),
          i = image.getBoundingClientRect();
        return {
          bottom: f.bottom,
          rowBottom: r.bottom,
          paddingBelow: innerHeight - r.bottom,
          avatar: { width: a.width, height: a.height },
          image: {
            width: i.width,
            height: i.height,
            fit: getComputedStyle(image).objectFit,
            naturalWidth: image.naturalWidth,
            naturalHeight: image.naturalHeight,
          },
          height: innerHeight,
        };
      });
      assert.ok(
        geometry.bottom <= geometry.height + 1,
        "footer stays in viewport",
      );
      assert.ok(
        geometry.paddingBelow >= (mobile ? 16 : 8) - 1,
        "space below account row",
      );
      assert.deepEqual(geometry.avatar, { width: 32, height: 32 });
      assert.equal(geometry.image.width, 32);
      assert.equal(geometry.image.height, 32);
      assert.equal(geometry.image.fit, "cover");
      assert.ok(geometry.image.naturalWidth > 0);
      await footer.screenshot({ path: `${out}/footer-${theme}-${width}.png` });
      if (mobile)
        await page.screenshot({ path: `${out}/drawer-${theme}-${width}.png` });
      await footer.locator('button[aria-haspopup="menu"]').click();
      await expect(page.locator('[data-slot="nav-user-menu"]')).toBeVisible();
      await expect(
        page.getByRole("menuitem", { name: "Settings", exact: true }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      results.push({ theme, width, ...geometry, menuOpens: true });
      await context.close();
    }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  await writeFile(
    `${out}/results.json`,
    JSON.stringify({ results, errors, writes }, null, 2),
  );
  console.log(`${results.length} responsive account footer cases passed.`);
} finally {
  await browser.close();
}
