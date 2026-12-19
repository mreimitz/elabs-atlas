// DG-293 chooser and scene panel in a real browser, on the harness
// tests/story-player/studio-harness/chooser.html served by a throwaway Vite server (port 5313 + the local testPortOffset,
// ATLAS_STORY_CHOOSER_PORT).
//
// - Review gate 1: start empty, add a slide, insert a diagram scene after it, insert a slide
//   between them, all through the chooser: three scenes in that order on Main, and the source is
//   the shared fixture's bytes (gate1-insert-three) with the ids the studio chose; every write
//   only inserted lines.
// - Gate 6 through the chooser: a full-stage Atlas asset and an asset inside a slide (DG-224) are
//   references with the asset's id, byte-identical to replaying the same operations.
// - Gate 10 (unavailable asset): a restricted asset is listed as "Content unavailable", says why
//   and cannot be chosen; a failed search offers Try again; a rejected insert keeps the dialog and
//   what was typed; an inserted scene whose asset cannot be opened offers Remove or Keep.
// - Milestone 2: a native scene edits its entry state and explanation (only those lines change);
//   a slide scene's Edit slide opens the slide editor through the studio's return path.
// - Video is never offered; Open asset opens a new tab; no page or console error.
// - ATLAS_STORY_CHOOSER_SHOTS=<dir> saves the review set in light and dark, 1280 and 390 wide.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_CHOOSER_PORT ?? testPort(5313));
const shots = process.env.ATLAS_STORY_CHOOSER_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
const fixture = (name) =>
  readFile(`${root}tests/fixtures/story-ops/${name}`, "utf8");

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
    entries: ["tests/story-player/studio-harness/chooser.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-player/studio-harness/chooser.html`;
const browser = await chromium.launch();
let failed = false;

async function open({ width = 1280, height = 860, query = "" } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  // The first load waits for Vite's cold dependency optimisation.
  await page.goto(`${harness}?${query}`, { timeout: 120_000 });
  await page.waitForSelector("html[data-harness=ready]");
  await page.waitForSelector('[data-slot="story-studio"]');
  await page.waitForTimeout(400);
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

function lineDiff(a, b) {
  const x = a.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const y = b.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const lcs = Array.from({ length: x.length + 1 }, () =>
    new Array(y.length + 1).fill(0),
  );
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      lcs[i][j] =
        x[i] === y[j]
          ? lcs[i + 1][j + 1] + 1
          : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const removed = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      i++;
      j++;
    } else if (
      j < y.length &&
      (i === x.length || lcs[i][j + 1] >= lcs[i + 1][j])
    )
      added.push(y[j++]);
    else removed.push(x[i++]);
  }
  return { removed, added };
}

const dialog = (page) => page.locator('[data-slot="studio-chooser"]');
const edits = (page) => page.evaluate(() => window.harness.edits);
const text = (page) => page.evaluate(() => window.harness.text());

async function shot(page, name) {
  if (!shots) return;
  await page.screenshot({ path: `${shots}/${name}.png` });
}

async function addAfter(page, id) {
  const row = page.locator(`[data-outline-id="${id}"]`);
  // A row's actions are in its menu; a click on a selected row would not keep it so.
  if ((await row.getAttribute("data-selected")) === null) await row.click();
  await row.locator('[data-slot="studio-outline-more"]').click();
  await page
    .locator(
      '[data-slot="studio-outline-actions"] [data-slot="studio-outline-add"]',
    )
    .click();
  await dialog(page).waitFor();
}

async function chooseKind(page, kind) {
  await dialog(page).locator(`[data-kind="${kind}"]`).click();
}

async function addSlide(page, title, layout) {
  await chooseKind(page, "slide");
  await dialog(page).locator('[data-slot="chooser-slide-title"]').fill(title);
  await dialog(page).locator(`[data-layout="${layout}"]`).click();
  await dialog(page).locator('[data-slot="chooser-add"]').click();
  await dialog(page).waitFor({ state: "detached" });
}

async function addAsset(page, title, placement = "scene") {
  await chooseKind(page, "asset");
  const row = dialog(page)
    .locator('[data-slot="chooser-assets"] [role="treeitem"]')
    .filter({ hasText: title });
  await row.click();
  if (placement === "inside")
    await dialog(page).locator('[data-placement="inside"]').click();
  await dialog(page).locator('[data-slot="chooser-add"]').click();
  await dialog(page).waitFor({ state: "detached" });
}

const outlineIds = (page) =>
  page
    .locator('[data-slot="studio-outline"] [data-outline-id]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute("data-outline-id")));

await check(
  "review gate 1: three scenes through the chooser, the shared fixture's bytes, inserts only",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=empty" });
    const empty = await fixture("empty.md");
    await page.locator('[data-slot="studio-add-first"]').click();
    await dialog(page).waitFor();
    await shot(page, "chooser-slide-light-1280");
    await addSlide(page, "Introduction", "cover");
    await addAfter(page, "s-new");
    await addAsset(page, "The architecture");
    await addAfter(page, "s-new");
    await addSlide(page, "Why it matters", "title-content");
    const writes = await edits(page);
    assert.equal(writes.length, 3, "one write per insertion");
    let before = empty;
    for (const [index, after] of writes.entries()) {
      assert.deepEqual(
        lineDiff(before, after).removed,
        [],
        `write ${index + 1} only inserted lines`,
      );
      before = after;
    }
    const expected = (await fixture("gate1-insert-three.after.md"))
      .replaceAll("s-intro", "s-new")
      .replaceAll("sc-arch", "sc-new")
      .replaceAll("s-why", "s-new-2");
    assert.equal(await text(page), expected, "the shared fixture's bytes");
    assert.deepEqual(await outlineIds(page), ["s-new", "s-new-2", "sc-new"]);
    const routes = await page
      .locator('[data-slot="studio-outline"]')
      .innerText();
    assert.doesNotMatch(routes, /rt-default/, "the route reads Main");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "gate 6: a full-stage asset and an asset inside a slide are references by id",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=pilot" });
    await addAfter(page, "s-layer");
    await chooseKind(page, "asset");
    const list = dialog(page).locator('[data-slot="chooser-assets"]');
    await list.waitFor();
    const listed = await list.innerText();
    assert.doesNotMatch(listed, /Launch video/, "no video entry");
    assert.doesNotMatch(listed, /Board-only roadmap/, "no restricted title");
    assert.match(listed, /Content unavailable/);
    const link = dialog(page)
      .locator('[data-slot="chooser-assets"] [role="treeitem"]')
      .filter({ hasText: "Order flow" })
      .locator("a");
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.match(await link.getAttribute("rel"), /noopener/);
    assert.match(
      await link.getAttribute("href"),
      /00000000-0000-4000-8000-000000000002$/,
    );
    await addAsset(page, "Order flow");
    await addAfter(page, "s-yours");
    await chooseKind(page, "asset");
    await dialog(page)
      .locator('[data-slot="chooser-assets"] [role="treeitem"]')
      .filter({ hasText: "Pricing guide" })
      .click();
    await shot(page, "chooser-asset-inside-light-1280");
    await dialog(page).locator('[data-placement="inside"]').click();
    await dialog(page).locator('[data-slot="chooser-add"]').click();
    await dialog(page).waitFor({ state: "detached" });
    const expected = await page.evaluate(
      () =>
        window.harness.replay([
          {
            op: "insertScene",
            after: "s-layer",
            route: "rt-default",
            scene: {
              kind: "asset",
              id: "sc-new",
              type: "diagram",
              ref: "ws/00000000-0000-4000-8000-000000000002",
              title: "Order flow",
            },
          },
          {
            op: "insertSlideAsset",
            slide: "s-yours",
            directive: "include",
            ref: "ws/00000000-0000-4000-8000-000000000003",
          },
        ]).text,
    );
    const source = await text(page);
    assert.equal(source, expected, "byte-identical to the operations");
    assert.match(
      source,
      /\n {6}ref: ws\/00000000-0000-4000-8000-000000000002\n/,
    );
    assert.match(
      source,
      /\n::include\{ref="ws\/00000000-0000-4000-8000-000000000003"\}\n/,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "gate 10: a restricted asset cannot be chosen; a failed search recovers with what was typed",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=pilot&assets=fail",
    });
    await addAfter(page, "s-layer");
    // DG-612: a story with routes of its own opens on Existing stop; the slide is chosen.
    await chooseKind(page, "slide");
    await dialog(page)
      .locator('[data-slot="chooser-slide-title"]')
      .fill("Kept title");
    await chooseKind(page, "asset");
    const failure = dialog(page).locator('[data-slot="chooser-load-failed"]');
    await failure.waitFor();
    assert.match(await failure.innerText(), /could not be loaded/);
    // P5: a destructive Alert, no "ERROR" eyebrow, one label.
    assert.equal(await failure.locator('[data-slot="alert"]').count(), 1);
    assert.doesNotMatch(await failure.innerText(), /^ERROR$/m);
    assert.equal(
      await failure.locator('[data-slot="chooser-retry"]').innerText(),
      "Try again",
    );
    await shot(page, "chooser-load-failed-light-1280");
    await failure.locator('[data-slot="chooser-retry"]').click();
    await dialog(page).locator('[data-slot="chooser-assets"]').waitFor();
    const locked = dialog(page).locator(
      '[data-slot="chooser-assets"] [role="treeitem"][aria-disabled="true"]',
    );
    assert.equal(await locked.count(), 1);
    assert.match(await locked.innerText(), /Content unavailable/);
    // The row is read with why; the same words show once under the list.
    assert.match(await locked.textContent(), /Ask its owner for access/);
    assert.match(
      await dialog(page)
        .locator('[data-slot="chooser-restricted-why"]')
        .innerText(),
      /Ask its owner for access/,
    );
    await locked.click({ force: true });
    assert.equal(await locked.getAttribute("aria-selected"), "false");
    assert.equal(
      await dialog(page).locator('[data-slot="chooser-add"]').isDisabled(),
      true,
      "nothing to add",
    );
    await shot(page, "chooser-restricted-light-1280");
    await chooseKind(page, "slide");
    assert.equal(
      await dialog(page)
        .locator('[data-slot="chooser-slide-title"]')
        .inputValue(),
      "Kept title",
      "the typed title survives",
    );
    assert.deepEqual(await edits(page), [], "nothing written");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "gate 10: a rejected insert keeps the dialog and its fields; the retry lands",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=pilot&refuse=1",
    });
    await addAfter(page, "s-layer");
    await chooseKind(page, "demo");
    await dialog(page)
      .locator('[data-slot="chooser-demo-address"]')
      .fill("https://example.invalid/app");
    await dialog(page)
      .locator('[data-slot="chooser-demo-fallback"]')
      .fill("A screenshot of the app");
    await dialog(page).locator('[data-slot="chooser-add"]').click();
    await dialog(page).locator('[data-slot="chooser-refused"]').waitFor();
    // Critic round 4: the dialog's own line says why, not a pointer to a hidden status line.
    assert.equal(
      await dialog(page).locator('[data-slot="chooser-refused"]').innerText(),
      "Not added: That value cannot be used here.",
    );
    assert.equal(
      await dialog(page)
        .locator('[data-slot="chooser-demo-fallback"]')
        .inputValue(),
      "A screenshot of the app",
    );
    assert.deepEqual(await edits(page), []);
    await dialog(page).locator('[data-slot="chooser-add"]').click();
    await dialog(page).waitFor({ state: "detached" });
    assert.match(await text(page), /- type: demo\n {6}id: sc-new\n/);
    assert.match(await text(page), /fallback: "A screenshot of the app"/);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "gate 10: an inserted scene whose asset cannot be opened offers Keep or Remove",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=mixed&restricted=sc-arch&select=sc-arch",
    });
    const panel = page.locator('[data-slot="scene-panel"]');
    await panel.waitFor();
    assert.equal(await panel.getAttribute("data-restricted"), "true");
    const shown = await panel.innerText();
    assert.match(shown, /Content unavailable/);
    assert.doesNotMatch(shown, /The architecture/, "no title of the asset");
    await shot(page, "panel-restricted-light-1280");
    await panel.locator('[data-slot="scene-panel-keep"]').click();
    await panel.locator('[data-slot="scene-panel-kept"]').waitFor();
    assert.deepEqual(await edits(page), [], "keeping changes nothing");
    await context.close();

    const second = await open({
      query: "fixture=mixed&restricted=sc-arch&select=sc-arch",
    });
    const before = await second.page.evaluate(() => window.harness.text());
    await second.page.locator('[data-slot="scene-panel-remove"]').click();
    const after = await second.page.evaluate(() => window.harness.text());
    assert.notEqual(after, before);
    assert.doesNotMatch(after, /id: sc-arch\n/);
    assert.equal(
      after,
      await second.page.evaluate(
        () =>
          window.harness.replay([{ op: "removeScene", id: "sc-arch" }]).text,
      ),
    );
    assert.deepEqual([...errors, ...second.errors], []);
    await second.context.close();
  },
);

await check(
  "milestone 2: a native scene edits lens and explanation in those lines only",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=mixed&select=sc-arch",
    });
    const panel = page.locator('[data-slot="scene-panel"]');
    await panel.waitFor();
    const shown = await panel.innerText();
    assert.doesNotMatch(shown, /sc-arch|rt-default/, "no ids shown");
    const before = await text(page);
    await panel.locator('[data-lens="visual"]').click();
    await panel
      .locator('[data-slot="scene-panel-explanation"]')
      .fill("How the parts connect, at a glance.");
    await shot(page, "panel-native-light-1280");
    // DG-365 (RS-32 D6): no Save. The lens is written when chosen, the explanation when it is
    // left: one step each.
    await panel.locator('[data-slot="scene-panel-explanation"]').blur();
    await page.waitForTimeout(200);
    const writes = await edits(page);
    assert.equal(writes.length, 2, "one write for the lens, one for the words");
    const diff = lineDiff(before, writes[1]);
    assert.deepEqual(diff.removed, [
      "      lens: technical\n",
      '      explanation: "How the parts of the platform connect."\n',
    ]);
    assert.deepEqual(diff.added, [
      "      lens: visual\n",
      '      explanation: "How the parts connect, at a glance."\n',
    ]);
    assert.equal(
      await panel.locator('[data-slot="scene-panel-save"]').count(),
      0,
      "no Save",
    );
    await panel.locator('[data-slot="scene-panel-explanation"]').focus();
    await panel.locator('[data-slot="scene-panel-explanation"]').blur();
    await page.waitForTimeout(200);
    assert.equal((await edits(page)).length, 2, "nothing left to write");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "milestone 2: a slide scene's Edit slide opens the slide editor with return",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=mixed&select=s-open",
    });
    const panel = page.locator('[data-slot="scene-panel"]');
    await panel.waitFor();
    await shot(page, "panel-slide-light-1280");
    await panel.locator('[data-slot="scene-panel-edit-slide"]').click();
    assert.deepEqual(await page.evaluate(() => window.harness.opened), [
      "s-open",
    ]);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "phone and dark: the chooser and the panel fit 390 and 360 wide without sideways scroll",
  async () => {
    for (const [width, theme] of [
      [390, "dark"],
      [360, "light"],
    ]) {
      const { page, errors, context } = await open({
        width,
        height: 800,
        query: `fixture=pilot&phone=1&theme=${theme}`,
      });
      await addAfter(page, "s-layer");
      await chooseKind(page, "asset");
      await dialog(page).locator('[data-slot="chooser-assets"]').waitFor();
      await dialog(page)
        .locator('[data-slot="chooser-assets"] [role="treeitem"]')
        .filter({ hasText: "Order flow" })
        .click();
      await shot(page, `chooser-asset-${theme}-${width}`);
      const wide = await page.evaluate(() => {
        const d = document.querySelector('[data-slot="studio-chooser"]');
        return {
          page: document.documentElement.scrollWidth > window.innerWidth,
          dialog: d ? d.scrollWidth > d.clientWidth + 1 : true,
          right: d
            ? d.getBoundingClientRect().right <= window.innerWidth
            : false,
        };
      });
      assert.deepEqual(wide, { page: false, dialog: false, right: true });
      assert.deepEqual(errors, []);
      await context.close();
    }
  },
);

await check("dark at 1280: chooser and panel", async () => {
  const { page, errors, context } = await open({
    query: "fixture=mixed&theme=dark&select=sc-arch",
  });
  await page.locator('[data-slot="scene-panel"]').waitFor();
  await shot(page, "panel-native-dark-1280");
  await addAfter(page, "sc-arch");
  await chooseKind(page, "asset");
  await dialog(page).locator('[data-slot="chooser-assets"]').waitFor();
  await shot(page, "chooser-asset-dark-1280");
  assert.deepEqual(errors, []);
  await context.close();
});

await check("keyboard: the chooser is reachable and labelled", async () => {
  const { page, errors, context } = await open({ query: "fixture=empty" });
  await page.locator('[data-slot="studio-add-first"]').focus();
  await page.keyboard.press("Enter");
  await dialog(page).waitFor();
  // The dialog places the opening focus after its open animation starts; let it settle.
  await page.waitForTimeout(300);
  const focused = await page.evaluate(() =>
    document.activeElement?.getAttribute("data-kind"),
  );
  assert.ok(focused, "focus starts in the kind choice");
  // The kind choice is one Tab stop; arrow keys move within it.
  const kindNow = () =>
    page.evaluate(() => document.activeElement?.getAttribute("data-kind"));
  await page.keyboard.press("ArrowRight");
  assert.equal(
    await kindNow(),
    "asset",
    `reaches Atlas asset (from ${focused})`,
  );
  await page.keyboard.press("Space");
  await dialog(page).locator('[data-slot="chooser-assets"]').waitFor();
  let into = null;
  for (let n = 0; n < 8 && into?.role !== "treeitem"; n++) {
    await page.keyboard.press("Tab");
    into = await page.evaluate(() => {
      const el = document.activeElement;
      const style = el ? getComputedStyle(el) : null;
      return {
        role: el?.getAttribute("role"),
        ring: style
          ? style.boxShadow !== "none" || style.outlineStyle !== "none"
          : false,
      };
    });
  }
  assert.equal(into?.role, "treeitem", "Tab reaches the asset list");
  assert.ok(into.ring, "focus is visible");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const checked = await dialog(page)
    .locator(
      '[data-slot="chooser-assets"] [role="treeitem"][aria-selected="true"]',
    )
    .count();
  assert.equal(checked, 1, "arrow keys choose an asset");
  const unlabelled = await dialog(page)
    .locator("input, button, a")
    .evaluateAll(
      (els) =>
        els.filter(
          (el) =>
            !(
              el.getAttribute("aria-label") ||
              el.textContent.trim() ||
              (el.id && document.querySelector(`label[for="${el.id}"]`))
            ),
        ).length,
    );
  assert.equal(unlabelled, 0, "every control has a name");
  // Escape closes the chooser and gives focus back to what opened it.
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  // Radix's focus scope hands focus back in a timeout after the dialog is removed, so for a
  // moment the page's focus is on the body; wait out that moment, then read where focus went.
  await page
    .waitForFunction(
      () => document.activeElement && document.activeElement !== document.body,
      null,
      { timeout: 2000 },
    )
    .catch(() => {});
  assert.equal(
    await page.evaluate(() =>
      document.activeElement?.getAttribute("data-slot"),
    ),
    "studio-add-first",
    "focus returns to the opener",
  );
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic round 1 on the hosted wiring.
await check(
  "a card added from the chooser stays in view and the map keeps its place (F3)",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=pilot" });
    await page.locator('[data-slot="studio-map"]').waitFor();
    await page.locator(".react-flow__node").first().waitFor();
    // Selecting the outline row frames (and centres) it first: settle after that.
    const viewport = () =>
      page.evaluate(
        () =>
          getComputedStyle(document.querySelector(".react-flow__viewport"))
            .transform,
      );
    const settled = async () => {
      let last = await viewport();
      for (let i = 0; i < 40; i += 1) {
        await page.waitForTimeout(100);
        const now = await viewport();
        if (now === last && i > 5) return now;
        last = now;
      }
      return last;
    };
    await addAfter(page, "s-layer");
    const before = await settled();
    const known = new Set(await outlineIds(page));
    await addSlide(page, "Landed here", "title-content");
    const added = (await outlineIds(page)).find((id) => !known.has(id));
    assert.ok(added, "a new row");
    const card = page.locator(`.react-flow__node[data-id="${added}"]`);
    await card.waitFor();
    const after = await settled();
    const paneBox = await page.locator(".react-flow").boundingBox();
    const box = await card.boundingBox();
    assert.ok(
      box.x >= paneBox.x &&
        box.y >= paneBox.y &&
        box.x + box.width <= paneBox.x + paneBox.width &&
        box.y + box.height <= paneBox.y + paneBox.height,
      "the new card is inside the map",
    );
    // A centring would move the map by half a pane. The map moves only as far as brings the
    // card in: none on the axis it already fits, and to the 16 px margin on the one it does not.
    const parts = (t) => t.match(/-?[\d.]+/g).map(Number);
    const rightGap = paneBox.x + paneBox.width - (box.x + box.width);
    assert.ok(
      Math.abs(parts(after)[5] - parts(before)[5]) < 2 &&
        (Math.abs(parts(after)[4] - parts(before)[4]) < 2 ||
          Math.abs(rightGap - 16) < 3),
      `the map moved no further than the card needs: ${before} then ${after}, ${rightGap} px from the right`,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "the panel's tabs sit on one row at the panel's width (F2)",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=mixed&select=sc-arch&tabs=4",
    });
    const panel = page.locator('[data-slot="studio-panel"]');
    await panel.waitFor();
    const tabs = panel.locator('[role="tab"]');
    const boxes = [];
    for (let i = 0; i < (await tabs.count()); i += 1)
      boxes.push(await tabs.nth(i).boundingBox());
    assert.equal(boxes.length, 4, "the hosted app's four tabs");
    assert.equal(new Set(boxes.map((b) => Math.round(b.y))).size, 1, "one row");
    const panelBox = await panel.boundingBox();
    const last = boxes.at(-1);
    assert.ok(last.x + last.width <= panelBox.x + panelBox.width, "inside it");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "the Scene tab's last field scrolls into view uncovered and is written when left, no Save (F6, DG-365)",
  async () => {
    const { page, errors, context } = await open({
      width: 1280,
      height: 520,
      query: "fixture=mixed&select=sc-arch",
    });
    const panel = page.locator('[data-slot="scene-panel"]');
    await panel.waitFor();
    assert.equal(
      await panel.locator('[data-slot="scene-panel-save"]').count(),
      0,
      "no Save",
    );
    const notes = panel.locator('[data-slot="scene-panel-notes"]');
    await notes.scrollIntoViewIfNeeded();
    await notes.fill("Typed.");
    const box = await notes.boundingBox();
    assert.ok(box, "the last field is drawn");
    assert.ok(
      box.y + box.height <= 520,
      `the last field ends at ${box.y + box.height}, the window at 520`,
    );
    // Nothing floats over the form: what is under the field's middle is the field itself.
    const hit = await page.evaluate(
      ([x, y]) =>
        document
          .elementFromPoint(x, y)
          ?.closest('[data-slot="scene-panel-notes"]') !== null,
      [box.x + box.width / 2, box.y + box.height / 2],
    );
    assert.ok(hit, "nothing covers the last field");
    await notes.blur();
    await page.waitForTimeout(200);
    const writes = await edits(page);
    assert.equal(writes.length, 1, "leaving the field writes it once");
    assert.match(writes[0], /notes: "?Typed\."?/);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "an outline title uses the row until the menu shows (P13)",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const row = page.locator('[data-outline-id="sc-demo"]').first();
    await row.waitFor();
    const more = row.locator('[data-slot="studio-outline-more"]');
    assert.equal(Math.round((await more.boundingBox())?.width ?? 0), 0);
    await row.hover();
    await page.waitForTimeout(250);
    assert.ok(
      ((await more.boundingBox())?.width ?? 0) > 16,
      "hover reveals it",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "the search has the design system's clear, one empty box and no blue mark (P11)",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await page.locator('[data-slot="studio-edge-insert"]').first().focus();
    await page.keyboard.press("Enter");
    const dialog = page.locator('[data-slot="studio-chooser"]');
    await dialog.waitFor();
    await dialog.locator('[data-kind="asset"]').click();
    const search = dialog.locator('input[data-slot="chooser-search"]');
    await search.fill("nothing is called this");
    const none = dialog.locator('[data-slot="chooser-none"]');
    await none.waitFor();
    // Chromium answers no computed style for this part, so its rule is read off the input.
    assert.match(
      await search.getAttribute("class"),
      /::-webkit-search-cancel-button\]:hidden/,
      "the native mark is hidden",
    );
    assert.equal(
      await none.evaluate((el) => getComputedStyle(el).borderTopWidth),
      "0px",
      "one box, not two",
    );
    await dialog.getByRole("button", { name: "Clear search" }).click();
    assert.equal(await search.inputValue(), "");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "Cancel holds its place between the chooser's tabs, and rows name their owner (P4, P10)",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await page.locator('[data-slot="studio-edge-insert"]').first().focus();
    await page.keyboard.press("Enter");
    const dialog = page.locator('[data-slot="studio-chooser"]');
    await dialog.waitFor();
    const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
    const places = new Set();
    for (const kind of ["slide", "asset", "demo", "section"]) {
      await dialog.locator(`[data-kind="${kind}"]`).click();
      await page.waitForTimeout(100);
      places.add(Math.round((await cancel.boundingBox()).x));
    }
    assert.equal(places.size, 1, [...places].join());
    await dialog.locator('[data-kind="asset"]').click();
    await dialog
      .locator('[data-slot="chooser-assets"] [role="treeitem"]')
      .first()
      .waitFor();
    assert.match(
      await dialog.locator('[data-slot="chooser-assets"]').innerText(),
      /Dana Reyes/,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a long asset title and owner stay on one row, cut with an ellipsis, in both themes and on a phone",
  async () => {
    for (const [width, theme, name] of [
      [1280, "light", "light"],
      [1280, "dark", "dark"],
      [390, "light", "phone-light"],
      [390, "dark", "phone-dark"],
    ]) {
      const { page, errors, context } = await open({
        width,
        query: `fixture=pilot&long=1&theme=${theme}${width < 640 ? "&phone=1" : ""}`,
      });
      await addAfter(page, "s-layer");
      const dialog = page.locator('[data-slot="studio-chooser"]');
      await dialog.waitFor();
      await dialog.locator('[data-kind="asset"]').click();
      const rows = dialog.locator(
        '[data-slot="chooser-assets"] [role="treeitem"]',
      );
      await rows.first().waitFor();
      const [long, short] = [
        await rows.first().boundingBox(),
        await rows.nth(1).boundingBox(),
      ];
      assert.equal(long.height, short.height, "one row's height");
      const inside = await rows.first().evaluate((row) => {
        const end = row.getBoundingClientRect().right;
        return [...row.querySelectorAll("*")].every(
          (part) => part.getBoundingClientRect().right <= end + 0.5,
        );
      });
      assert.ok(inside, "nothing stands past the row's edge");
      if (width >= 640) {
        const name = await rows
          .first()
          .getByText(/^Dana Reyes/)
          .boundingBox();
        assert.ok(name.width <= 144, `a long owner name yields: ${name.width}`);
      }
      await shot(page, `chooser-long-rows-${name}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  },
);

await check(
  "each layout shows a sketch drawn from its template regions (owner, layout picker)",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=pilot" });
    await addAfter(page, "s-layer");
    await dialog(page).locator('[data-kind="slide"]').click();
    const place = (layout, region) =>
      page.evaluate(
        ([l, r]) => {
          const sketch = document.querySelector(
            `[data-layout="${l}"] [data-slot="chooser-layout-sketch"]`,
          );
          const box = sketch.getBoundingClientRect();
          const inner = sketch
            .querySelector(`[data-region="${r}"]`)
            .getBoundingClientRect();
          const border = sketch.clientLeft;
          const across = box.width - 2 * border;
          const down = box.height - 2 * border;
          return {
            left: (inner.left - box.left - border) / across,
            top: (inner.top - box.top - border) / down,
            width: inner.width / across,
            height: inner.height / down,
            aspect: box.width / box.height,
          };
        },
        [layout, region],
      );
    const left = await place("two-column", "left");
    const right = await place("two-column", "right");
    const near = (actual, expected, what) =>
      assert.ok(
        Math.abs(actual - expected) < 0.03,
        `${what}: ${actual} vs ${expected}`,
      );
    // The harness's custom template, 1000 by 500: left at (50, 50), 200 by 400.
    near(left.left, 0.05, "left x");
    near(left.top, 0.1, "left y");
    near(left.width, 0.2, "left width");
    near(left.height, 0.8, "left height");
    near(right.left, 0.3, "right x");
    near(right.width, 0.65, "right width");
    near(left.aspect, 2, "the canvas's shape");
    // A layout that places nothing draws no sketch rather than a made-up one.
    assert.equal(
      await page
        .locator('[data-layout="section"] [data-slot="chooser-layout-sketch"]')
        .count(),
      0,
    );
    assert.equal(
      (await page.locator('[data-layout="two-column"]').innerText()).trim(),
      "Two columns",
      "the name stays beside it; the sketch adds no words",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await browser.close();
await server.close();
if (failed) process.exitCode = 1;
