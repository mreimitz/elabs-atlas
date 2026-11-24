// DG-293 S5: the connection panel in a real browser, on the harness
// tests/story-player/studio-harness/routes.html served by a throwaway Vite server (port 5314 + the local testPortOffset,
// ATLAS_STORY_ROUTES_PORT). DG-413 milestone 7 removed the route editor panel this file also
// drove; criterion 11 is checked through the route plans in story-studio-routes.test.mjs.
//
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
