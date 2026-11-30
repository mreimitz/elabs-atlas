/**
 * DG-228 D2 browser test (acceptance A1): the Create dialog's Story step, one case per starter,
 * in a real browser on the harness tests/story-create/create-harness/ (a throwaway Vite server,
 * port 5193 + the local testPortOffset; the starters are read from workspace/templates/ and Create records what it would
 * send). For each of Linear deck, Walkthrough with detours and Demo story: choose it on the
 * Story step, name it, check the placeholders are listed as information (the story's own and the
 * slides'), press Create, and validate the recorded text as a story (DG-287) in Node: no error,
 * the expected scene count and, for the walkthrough, one named detour route. Also: the chooser
 * offers exactly the three starters, the Story step keeps keyboard access, and the screenshots.
 *
 * Run: node scripts/tests/story-starters-browser.mjs
 * Screenshots go to ATLAS_EVIDENCE (default .local/review/story/DG-228-create/).
 */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import {
  slideIndex,
  validateStory,
} from "../../server/managed/story-validation.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
/** The pack's corporate story design (its starters folder); the scenario needs a pack that ships it. */
const CORPORATE_TEMPLATE = `${ORGANIZATION_PACK.files["starters.folder"]}/templates/corporate.story-template.yaml`;

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_STARTERS_PORT ?? testPort(5193));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(
    new URL("../../.local/review/story/DG-228-create/", import.meta.url),
  )
).replace(/\/+$/, "")}/`;
await mkdir(out, { recursive: true });

const { manifest } = parseTemplate(readFileSync(CORPORATE_TEMPLATE, "utf8"));
const contract = contractFromManifest(manifest);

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
    entries: ["tests/story-create/create-harness/index.html"],
  },
});
await server.listen();
const base = `http://127.0.0.1:${port}/tests/story-create/create-harness/`;
const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);

const CASES = [
  { id: "linear-deck", label: "Linear deck", scenes: 6, routes: ["rt-main"] },
  {
    id: "walkthrough-with-detours",
    label: "Walkthrough with detours",
    scenes: 7,
    routes: ["rt-main", "rt-deep-dive"],
  },
  { id: "demo-story", label: "Demo story", scenes: 5, routes: ["rt-main"] },
];

async function open({ theme = "light", width = 1280, height = 900 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${base}?theme=${theme}`);
  await page.waitForSelector('html[data-harness="ready"]', {
    state: "attached",
    timeout: 60000,
  });
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await dialog.getByRole("radio", { name: "Story", exact: true }).click();
  await page.waitForSelector("[data-story-starter]");
  await page.waitForSelector('[data-slot="story-placeholders"]');
  return { ctx, page, dialog, errors };
}

try {
  // The chooser: exactly the three starters, Create waits for a name, the keyboard moves the choice.
  {
    const { ctx, page, dialog, errors } = await open();
    const ids = await page
      .locator("[data-story-starter]")
      .evaluateAll((nodes) =>
        nodes.map((n) => n.getAttribute("data-story-starter")),
      );
    assert.deepEqual(
      ids,
      CASES.map((c) => c.id),
    );
    assert.equal(
      await dialog
        .getByRole("button", { name: /Create story and open/ })
        .isDisabled(),
      true,
      "Create waits for a name",
    );
    await page.locator('[data-story-starter="linear-deck"]').focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(
      await page
        .locator('[data-story-starter="walkthrough-with-detours"]')
        .getAttribute("aria-checked"),
      "true",
      "ArrowRight moves the choice",
    );
    assert.deepEqual(errors, []);
    await ctx.close();
    note(
      "the chooser offers exactly the three starters; keyboard moves the choice",
    );
  }

  for (const c of CASES) {
    const { ctx, page, dialog, errors } = await open();
    await page.locator(`[data-story-starter="${c.id}"]`).click();
    await dialog.getByLabel(/^Name/).fill(`Acme ${c.label}`);
    // The placeholders are listed as information: the story's own and the slides'.
    const list = page.locator('[data-slot="story-placeholders"]');
    await list.locator('[data-slot="story-placeholders-story"]').waitFor();
    assert.ok(
      await list
        .locator(
          '[data-slot="story-placeholders-story"] [data-placeholder="audience"]',
        )
        .count(),
      `${c.id}: audience listed`,
    );
    assert.ok(
      await list.locator('[data-slot="story-placeholders-slides"] li').count(),
      `${c.id}: slide placeholders listed`,
    );
    assert.equal(await list.locator('[role="alert"]').count(), 0);
    assert.equal(await page.locator('[data-slot="create-error"]').count(), 0);
    await dialog.getByRole("button", { name: /Create story and open/ }).click();
    await page.waitForFunction(() => window.__created.length === 1);
    const created = await page.evaluate(() => window.__created[0]);
    assert.equal(created.name, `Acme ${c.label}`);
    const result = validateStory(created.text, { contract });
    assert.deepEqual(
      result.diagnostics.filter((d) => d.severity === "error"),
      [],
    );
    assert.equal(result.valid, true);
    const sceneCount =
      slideIndex(result.slides).length +
      result.story.scenes.filter((s) => s.type !== "slide").length;
    assert.equal(sceneCount, c.scenes, `${c.id}: scenes`);
    assert.deepEqual(
      result.story.routes.map((r) => r.id),
      c.routes,
    );
    if (c.id === "walkthrough-with-detours") {
      const named = result.story.routes.filter((r) => r.default !== true);
      assert.equal(named.length, 1);
      assert.equal(named[0].title, "Deep dive");
    }
    assert.ok(created.text.includes(`Acme ${c.label}`));
    assert.deepEqual(errors, []);
    await ctx.close();
    note(
      `${c.id}: Create sent a valid story (${c.scenes} scenes, routes ${c.routes.join(", ")}), placeholders listed`,
    );
  }

  // Screenshots: the chooser with the placeholder list, light and dark, 1280 and 390.
  for (const theme of ["light", "dark"])
    for (const [width, height] of [
      [1280, 900],
      [390, 844],
    ]) {
      const { ctx, page, dialog } = await open({ theme, width, height });
      await page
        .locator('[data-story-starter="walkthrough-with-detours"]')
        .click();
      await dialog.getByLabel(/^Name/).fill("Acme walkthrough");
      await page.waitForSelector('[data-slot="story-placeholders-story"]');
      await page.screenshot({ path: `${out}story-step-${theme}-${width}.png` });
      await page
        .locator('[data-slot="story-placeholders"]')
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `${out}story-placeholders-${theme}-${width}.png`,
      });
      await ctx.close();
    }
  note("screenshots written");
} finally {
  await browser.close();
  await server.close();
}
