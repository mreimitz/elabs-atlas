/** Read-only Home shell-tab regression. Uses real shipped documents without editing files. */
/* global localStorage, performance, URL, process, console */
import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { PACK_INIT_SCRIPT, THEMES, packFixture } from "./pack-values.mjs";
import { localSettings } from "../server/local-settings.mjs";
const packSample = packFixture("starters.json");
const base =
  process.env.DIAGRAM_URL ?? `http://localhost:${localSettings().devPort}`;
const evidence = process.env.TAB_EVIDENCE ?? ".evidence/home-tabs";
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch();
const results = [];
const paths = [
  "examples/lakehouse-aws.yaml",
  packSample.files.gateway,
  packSample.files.onprem,
  "examples/clickhouse-cloud-stack.yaml",
];
for (const width of [900, 390])
  for (const theme of THEMES) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
    });
    await context.addInitScript(PACK_INIT_SCRIPT);
    await context.addInitScript(
      ({ theme }) => {
        localStorage.setItem(globalThis.__atlasPack.themeKey, theme);
        localStorage.removeItem("brand-ui-theme-system");
      },
      { theme },
    );
    const page = await context.newPage(),
      errors = [],
      writes = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (["POST", "PUT", "PATCH", "DELETE"].includes(r.method()))
        writes.push(r.url());
      if (r.url().includes("atlas%3Ahome") || r.url().includes("atlas:home"))
        throw Error("Home requested as a file");
    });
    const tabs = () => page.locator('[data-slot="doc-tabs"] [role="tab"]');
    const ready = async (path) =>
      expect
        .poll(() =>
          page
            .evaluate(async () => {
              const url = performance
                .getEntriesByType("resource")
                .find(
                  (e) =>
                    new URL(e.name).pathname ===
                    "/src/workspace/workspace-store.ts",
                )?.name;
              if (!url) return null;
              const { workspaceStore } = await import(url);
              return workspaceStore.get().current?.path;
            })
            .catch((error) => {
              if (
                /Execution context was destroyed|Module is not loaded/.test(
                  error.message,
                )
              )
                return null;
              throw error;
            }),
        )
        .toBe(path);
    const home = () => page.locator("#doc-tab-atlas_home");
    const order = () =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem("atlas.shell.tabs") ?? "[]"),
      );
    await page.goto(base + "/#d/" + paths[0]);
    await ready(paths[0]);
    await expect.poll(order).toEqual([paths[0]]);
    if (width === 390)
      await page
        .locator('[data-slot="doc-tabs"] [data-slot="sidebar-trigger"]')
        .click();
    await page.locator('a[href="#home"]:visible').first().click();
    await expect(home()).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#diagram-workspace")).toHaveAttribute(
      "aria-labelledby",
      "doc-tab-atlas_home",
    );
    await expect.poll(order).toEqual([paths[0], "atlas:home"]);
    await page.goto(base + "/#home&collection=catalog");
    await expect(home()).toHaveAttribute("aria-selected", "true");
    await expect.poll(order).toEqual([paths[0], "atlas:home"]);
    await page.keyboard.press("Alt+Shift+]");
    await expect(page).toHaveURL(/#d\/examples\/lakehouse-aws.yaml$/);
    await page.keyboard.press("Alt+Shift+]");
    await expect(page).toHaveURL(/#home&collection=catalog$/);
    await home().focus();
    await page.keyboard.press("Delete");
    await expect(page).toHaveURL(/#d\/examples\/lakehouse-aws.yaml$/);
    await expect.poll(order).toEqual([paths[0]]);
    await page.reload();
    await expect.poll(order).toEqual([paths[0]]);
    await expect(home()).toHaveCount(0);
    await page.keyboard.press("Alt+w");
    await expect(page).toHaveURL(/#workspace$/);
    await expect(
      page.getByRole("heading", { name: "Your workspace is ready" }),
    ).toBeVisible();
    await expect.poll(order).toEqual([]);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Your workspace is ready" }),
    ).toBeVisible();
    await expect(tabs()).toHaveCount(0);
    await page.getByRole("button", { name: "Open Home", exact: true }).click();
    await expect(home()).toHaveAttribute("aria-selected", "true");
    await expect.poll(order).toEqual(["atlas:home"]);
    for (const path of paths) {
      await page.goto(base + "/#d/" + path);
      await ready(path);
      await expect(
        page.locator('[role="tab"][aria-selected="true"]'),
      ).toHaveCount(1);
    }
    const overflow = page.getByRole("button", { name: /More open tabs/ });
    await expect(overflow).toBeVisible();
    await overflow.click();
    const menuHome = page.getByRole("menuitem", { name: "Home", exact: true });
    await expect(menuHome).toBeVisible();
    await menuHome.click();
    await expect(home()).toHaveAttribute("aria-selected", "true");
    await expect(home()).toBeFocused();
    await home().focus();
    await page.keyboard.press("End");
    await page.keyboard.press("Home");
    await expect(tabs().first()).toBeFocused();
    assert.equal(
      await page
        .locator('[data-slot="doc-tabs"]')
        .evaluate((e) => e.scrollWidth > e.clientWidth),
      false,
    );
    await page.goto(base + "/#d/" + paths[0]);
    await ready(paths[0]);
    // A simulated failed save is state-only: no source text or files are changed.
    await page.evaluate(async () => {
      const url = performance
        .getEntriesByType("resource")
        .find(
          (e) =>
            new URL(e.name).pathname === "/src/workspace/workspace-store.ts",
        ).name;
      const { workspaceStore } = await import(url);
      workspaceStore.set({ save: "error" });
    });
    await page.locator('[role="tab"][aria-selected="true"]').focus();
    await page.keyboard.press("Delete");
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button", { name: "Keep it open", exact: true })
      .click();
    await expect(
      page.locator('[role="tab"][aria-selected="true"]'),
    ).toBeFocused();
    await page.evaluate(async () => {
      const url = performance
        .getEntriesByType("resource")
        .find(
          (e) =>
            new URL(e.name).pathname === "/src/workspace/workspace-store.ts",
        ).name;
      const { workspaceStore } = await import(url);
      workspaceStore.set({ save: "saved" });
    });
    await page.screenshot({ path: `${evidence}/${theme}-${width}.png` });
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
    results.push({
      theme,
      width,
      unique: true,
      closeReopen: true,
      persistence: true,
      cycle: true,
      overflow: true,
      keyboard: true,
      unsavedGuard: true,
      noWrites: true,
    });
    await context.close();
  }
await browser.close();
await writeFile(`${evidence}/results.json`, JSON.stringify(results, null, 2));
console.log(JSON.stringify({ result: "pass", results }, null, 2));
