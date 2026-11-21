// DG-293 S5: the route editor and the connection panel in a real browser, on the harness
// tests/story-player/studio-harness/routes.html served by a throwaway Vite server (port 5314 + the local testPortOffset,
// ATLAS_STORY_ROUTES_PORT).
//
// - Criterion 11 in the browser: a second route made from the main path, a stop added and marked
//   optional, set as the main path and back; the route list and the default flag change only.
// - Gate 7's labelled Explore connection: choosing Explore without a label says what is missing.
// - Light and dark, at 1280 and 390 wide: no sideways scroll, no text outside the panel, no error.
// - ATLAS_STORY_ROUTES_SHOTS=<dir> saves the review set.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_ROUTES_PORT ?? testPort(5314));
const shots = process.env.ATLAS_STORY_ROUTES_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });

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
    entries: ["tests/story-player/studio-harness/routes.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-player/studio-harness/routes.html`;
const browser = await chromium.launch();
let failed = false;

async function open({ width, height = 900, query = "" }) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${harness}?${query}`, { timeout: 120_000 });
  await page.waitForSelector("html[data-harness=ready]");
  await page.waitForTimeout(300);
  return { page, errors, context };
}

async function check(name, run) {
  try {
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}\n  ${error?.stack ?? error}`);
  }
}

const noSideways = (page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth,
  );

for (const theme of ["light", "dark"]) {
  for (const width of [1280, 390]) {
    const phone = width < 600 ? "&phone=1" : "";
    const tag = `${theme}-${width}`;
    await check(
      `route editor ${tag}: create, add, optional, main and back`,
      async () => {
        const { page, errors, context } = await open({
          width,
          query: `theme=${theme}&panel=routes${phone}`,
        });
        await page.getByRole("button", { name: "New route" }).click();
        await page.getByLabel("Route name").fill("Deep dive");
        if (shots)
          await page.screenshot({ path: `${shots}/routes-new-${tag}.png` });
        await page.getByRole("button", { name: "Create route" }).click();
        await page.getByRole("radio", { name: "Edit Deep dive" }).click();
        // Design round: a route row is one line (name, Main path, stop count) over the
        // audience, and the add-stop field and button share one height.
        const layout = await page.evaluate(() => {
          const box = (el) => el?.getBoundingClientRect();
          const mid = (el) => {
            const r = box(el);
            return r ? r.top + r.height / 2 : NaN;
          };
          const row = document.querySelector(
            '[data-route-row="main"]',
          )?.parentElement;
          const label = row?.querySelector("label");
          const leaves = [...(label?.querySelectorAll("span") ?? [])].filter(
            (el) => el.children.length === 0,
          );
          const name = label?.querySelector(".font-medium");
          const badge = label?.querySelector('[data-slot="badge"]');
          const count = leaves.find((el) => /\bstops?\b/.test(el.textContent));
          const add = document.querySelector('[data-slot="route-add-stop"]');
          return {
            row: box(row)?.height,
            name: mid(name),
            badge: mid(badge),
            count: mid(count),
            field: box(add?.querySelector('[role="combobox"]'))?.height,
            button: box(add?.querySelector("button:not([role])"))?.height,
          };
        });
        assert.ok(
          Math.abs(layout.badge - layout.name) <= 2 &&
            Math.abs(layout.count - layout.name) <= 2,
          `route row name, badge and count on one line: ${JSON.stringify(layout)}`,
        );
        assert.ok(layout.row <= 60, `route row about 56px: ${layout.row}`);
        assert.equal(
          layout.field,
          layout.button,
          `add-stop field and button share one height: ${JSON.stringify(layout)}`,
        );
        await page.getByRole("combobox", { name: "Stop to add" }).click();
        await page.getByRole("option", { name: "Detail: lineage" }).click();
        await page.getByRole("button", { name: "Add stop" }).click();
        await page
          .getByRole("button", {
            name: "Move Detail: lineage earlier on this route",
          })
          .click();
        assert.match(
          await page.evaluate(() => window.harness.said.at(-1)),
          /Moved Detail: lineage to stop 4 of 5/,
        );
        await page
          .getByRole("checkbox", { name: "Detail: lineage may be skipped" })
          .check();
        assert.match(
          await page.evaluate(() => window.harness.text()),
          /optional:\n\s+- sc-detail/,
        );
        if (shots)
          await page.screenshot({ path: `${shots}/routes-edit-${tag}.png` });
        await page
          .getByRole("button", { name: "Make Deep dive the default route" })
          .click();
        assert.match(
          await page.evaluate(() => window.harness.said.at(-1)),
          /Deep dive is now the default route/,
        );
        await page.getByRole("radio", { name: "Edit Technical" }).click();
        await page
          .getByRole("button", { name: "Make Technical the default route" })
          .click();
        const text = await page.evaluate(() => window.harness.text());
        assert.match(text, /id: rt-tech\n(?: {6}.*\n)*? {6}default: true\n/);
        assert.doesNotMatch(
          text,
          /id: rt-new\n(?: {6}.*\n)*? {6}default: true/,
        );
        assert.ok(await noSideways(page), "no sideways scroll");
        // Keyboard: Tab lands on a control inside the panel.
        await page.keyboard.press("Tab");
        const focused = await page.evaluate(() => {
          const el = document.activeElement;
          return (
            el &&
            el !== document.body &&
            el.closest('[data-slot="studio-panel"]') !== null
          );
        });
        assert.ok(focused, "Tab lands inside the panel");
        assert.deepEqual(errors, []);
        await context.close();
      },
    );

    await check(`connection panel ${tag}: Explore needs a label`, async () => {
      const { page, errors, context } = await open({
        width,
        query: `theme=${theme}&panel=connection&select=cn-end${phone}`,
      });
      await page.getByRole("radio", { name: /^Explore/ }).check();
      const alert = page.getByRole("alert");
      await alert.waitFor();
      assert.match(await alert.textContent(), /needs a label/);
      assert.equal(
        (await page.evaluate(() => window.harness.edits)).length,
        0,
        "nothing written yet",
      );
      if (shots)
        await page.screenshot({
          path: `${shots}/connection-needs-label-${tag}.png`,
        });
      await page.getByLabel("Label", { exact: true }).fill("A short detour");
      // DG-365 (RS-32 D6): no Save; Enter writes the label, and the kind with it.
      assert.equal(await page.getByRole("button", { name: "Save" }).count(), 0);
      await page.getByLabel("Label", { exact: true }).press("Enter");
      await page.waitForTimeout(200);
      assert.equal(
        (await page.evaluate(() => window.harness.edits)).length,
        1,
        "one write for kind and label",
      );
      const text = await page.evaluate(() => window.harness.text());
      assert.match(
        text,
        /id: cn-end\n {6}from: sc-demo\n {6}to: s-end\n {6}meaning: explore\n {6}label: "?A short detour"?\n/,
      );
      if (shots)
        await page.screenshot({ path: `${shots}/connection-saved-${tag}.png` });
      assert.ok(await noSideways(page), "no sideways scroll");
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}

await browser.close();
await server.close();
if (failed) process.exitCode = 1;
