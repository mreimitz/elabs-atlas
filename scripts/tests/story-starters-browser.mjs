/**
 * DG-228 D2 browser test (acceptance A1): a story in the Create window, one case per starter,
 * in a real browser on the harness tests/story-create/create-harness/ (a throwaway Vite server,
 * port 5193 + the local testPortOffset; the starters are read from workspace/templates/ and Create records what it would
 * send). For each of Linear deck, Walkthrough with detours and Demo story: choose its picture,
 * name it, see it drawn on the sheet, press Create, and validate the recorded text as a story
 * (DG-287) in Node: no error, the expected scene count and, for the walkthrough, one named detour
 * route. Also: the gallery offers exactly the three starters, the keyboard chooses among them, and
 * the screenshots.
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
import { createWindow } from "./helpers/create-window.mjs";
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
    // Found only once the sheet loads a renderer; a second build then would give the page two
    // copies of React.
    include: [
      "@elabs-ai/components-ui/lib/cn",
      "@elabs-ai/components-editor/markdown",
      "@milkdown/kit/prose/transform",
      "modern-screenshot",
      "monaco-editor",
    ],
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
  // The harness has no server: a refused read is expected, anything else is not.
  page.on(
    "console",
    (m) =>
      m.type() === "error" &&
      !/Failed to load resource/.test(m.text()) &&
      errors.push(m.text()),
  );
  await page.route("**/api/v1/**", (route) =>
    route.request().url().includes("/story-contract?")
      ? route.fulfill({
          json: {
            template: new URL(route.request().url()).searchParams.get(
              "template",
            ),
            version: "1",
            publicationId: "p1",
            documentId: "d1",
            contract,
          },
        })
      : route.fulfill({ status: 404, json: {} }),
  );
  await page.goto(`${base}?theme=${theme}`);
  await page.waitForSelector('html[data-harness="ready"]', {
    state: "attached",
    timeout: 60000,
  });
  const ui = createWindow(page);
  await ui.opened();
  await ui.type("story");
  await ui.tiles.first().waitFor();
  return { ctx, page, ui, errors };
}

try {
  // The gallery: exactly the three starters, Create waits for a name, the keyboard moves the choice.
  {
    const { ctx, page, ui, errors } = await open();
    assert.deepEqual(
      await ui.tiles.evaluateAll((nodes) =>
        nodes.map((n) => n.getAttribute("data-tile")),
      ),
      CASES.map((c) => `story:${c.id}`),
    );
    assert.equal(
      await ui.submit.getAttribute("aria-disabled"),
      "true",
      "Create waits for a name",
    );
    await ui.tile("story:linear-deck");
    await ui.tileOf("story:linear-deck").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(
      await ui
        .tileOf("story:walkthrough-with-detours")
        .getAttribute("aria-checked"),
      "true",
      "ArrowRight moves the choice",
    );
    assert.deepEqual(errors, []);
    await ctx.close();
    note(
      "the gallery offers exactly the three starters; keyboard moves the choice",
    );
  }

  for (const c of CASES) {
    const { ctx, page, ui, errors } = await open();
    await ui.tile(`story:${c.id}`);
    await ui.name(`Acme ${c.label}`);
    await ui.drawn("story");
    assert.equal(await ui.dialog.locator('[role="alert"]').count(), 0);
    await ui.create();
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
      `${c.id}: Create sent a valid story (${c.scenes} scenes, routes ${c.routes.join(", ")}), drawn on the sheet first`,
    );
  }

  // Screenshots: a starter chosen, named and drawn, light and dark, 1280 and 390.
  for (const theme of ["light", "dark"])
    for (const [width, height] of [
      [1280, 900],
      [390, 844],
    ]) {
      const { ctx, page, ui } = await open({ theme, width, height });
      await ui.tile("story:walkthrough-with-detours");
      await ui.name("Acme walkthrough");
      await ui.drawn("story");
      await page.screenshot({ path: `${out}story-step-${theme}-${width}.png` });
      await ctx.close();
    }
  note("screenshots written");
} finally {
  await browser.close();
  await server.close();
}
