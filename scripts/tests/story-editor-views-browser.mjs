// DG-225 D1: the story editor's views and panel shell in a real browser, on the harness
// tests/story-player/editor-views-harness/ served by a throwaway Vite server (port 5301 + the local testPortOffset).
// - Switching Source, Split and Slides keeps the presented slide and the selection; the source
//   cursor and the slides follow each other.
// - A layout change rewrites only the slide's `layout=` value (byte-exact) and lists the
//   regions the new layout leaves out (L-003); nothing is auto-fixed.
// - A Notes edit changes only that slide's notes block (byte-exact).
// - Escape closes the panel and returns focus to its toggle.
// - A reader's view has no layers, no node marks, no panel and no view controls.
// - Light and dark at 1280 and 390 px (screenshots), stressed with long titles and many slides.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testFixturePath } from "./helpers/dialect-fixtures.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(
  process.env.ATLAS_STORY_EDITOR_VIEWS_PORT ?? testPort(5301),
);
const shots = process.env.ATLAS_STORY_EDITOR_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
/** The pilot's s-layer title as the fixture writes it (another builder's fixture text). */
const LAYER_TITLE =
  readFileSync(
    testFixturePath("tests/fixtures/presentations/pilot-ai-analysis.md"),
    "utf8",
  )
    .split(/^--- /m)
    .find((part) => part.startsWith("{#s-layer "))
    ?.match(/^# (.*)$/m)?.[1] ?? "";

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
    entries: ["tests/story-player/editor-views-harness/index.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-player/editor-views-harness/index.html`;
const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);
let failed = false;

async function open({ width = 1280, height = 800, query = "" } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${harness}${query}`);
  await page.waitForSelector("html[data-harness=ready]");
  await page.waitForSelector(
    '[data-slot="story-slides"], [data-slot="harness-source"]',
  );
  return { page, errors, context };
}

const slideId = (page) =>
  page.locator('[data-slot="story-slides"]').getAttribute("data-slide-id");
const story = (page) => page.evaluate(() => window.harness.story());
const view = (page, name) =>
  page
    .locator(`[data-slot="story-view-controls"] [data-story-view="${name}"]`)
    .click();
const lastEdit = (page) => page.evaluate(() => window.harness.edits.at(-1));

async function check(name, run) {
  try {
    await run();
    note(name);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}\n${error.stack ?? error}`);
  }
}

await check(
  "switching Source, Split and Slides keeps the slide and the selection",
  async () => {
    const { page, errors, context } = await open();
    await view(page, "slides");
    await page.locator('[data-slot="story-slide-next"]').click();
    await page.locator('[data-slot="story-slide-next"]').click();
    assert.equal(await slideId(page), "s-missing");
    const before = await story(page);
    assert.deepEqual(before.selection, {
      slideId: "s-missing",
      kind: null,
      nodeId: null,
    });
    // Source: the cursor stands on the presented slide's header.
    await view(page, "source");
    assert.equal(await page.locator('[data-slot="story-slides"]').count(), 0);
    const header = await page.evaluate(() =>
      window.harness.text().indexOf("--- {#s-missing"),
    );
    assert.equal(
      await page
        .locator('[data-slot="harness-source"]')
        .evaluate((a) => a.selectionStart),
      header,
    );
    assert.deepEqual(await story(page), before);
    // Split, then Slides: the same slide, the same selection.
    await view(page, "split");
    assert.equal(await slideId(page), "s-missing");
    assert.deepEqual(await story(page), before);
    await view(page, "slides");
    assert.equal(await slideId(page), "s-missing");
    assert.deepEqual(await story(page), before);
    // The source cursor moved by the author selects its slide on the slides. Split is Source's
    // toggle (DG-413): from Slides the author opens Source, then turns Split on.
    await view(page, "source");
    await view(page, "split");
    await page
      .locator('[data-slot="harness-source"]')
      .evaluate((area, title) => {
        const at = area.value.indexOf(title);
        area.focus();
        area.setSelectionRange(at, at);
        area.dispatchEvent(
          new KeyboardEvent("keyup", { key: "ArrowDown", bubbles: true }),
        );
      }, LAYER_TITLE);
    assert.equal(await slideId(page), "s-layer");
    assert.equal((await story(page)).selection.slideId, "s-layer");
    // Navigation on the slides moves the cursor to that slide's header.
    await page.locator('[data-slot="story-slide-previous"]').click();
    assert.equal(await slideId(page), "s-missing");
    assert.equal(
      await page
        .locator('[data-slot="harness-source"]')
        .evaluate((a) => a.selectionStart),
      header,
    );
    // Viewing and switching wrote nothing.
    assert.equal(await page.evaluate(() => window.harness.edits.length), 0);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a layout change rewrites only layout= and lists the orphaned regions",
  async () => {
    const { page, errors, context } = await open();
    await view(page, "slides");
    await page.locator('[data-slot="story-slide-next"]').click();
    await page.locator('[data-slot="story-slide-next"]').click();
    assert.equal(await slideId(page), "s-missing");
    const before = await page.evaluate(() => window.harness.text());
    assert.equal(
      await page.locator('[data-slot="story-layout-orphans"]').count(),
      0,
    );
    await page.locator('[data-slot="story-layout-trigger"]').click();
    await page
      .locator('[role="option"][data-layout-id="title-content"]')
      .click();
    const after = await lastEdit(page);
    const expected = before.replace(
      "--- {#s-missing layout=title-2-content}",
      "--- {#s-missing layout=title-content}",
    );
    assert.notEqual(expected, before);
    assert.equal(after, expected, "only the layout value changed");
    assert.equal(await page.evaluate(() => window.harness.edits.length), 1);
    const orphans = await page
      .locator('[data-slot="story-layout-orphans"] [data-orphan-region]')
      .evaluateAll((items) =>
        items.map((i) => i.getAttribute("data-orphan-region")),
      );
    assert.deepEqual(orphans, ["left", "right"]);
    // Plain, with no fix: nothing in the list is a button.
    assert.equal(
      await page.locator('[data-slot="story-layout-orphans"] button').count(),
      0,
    );
    // Back to the old layout: the orphans go, and the source is the original again.
    await page.locator('[data-slot="story-layout-trigger"]').click();
    await page
      .locator('[role="option"][data-layout-id="title-2-content"]')
      .click();
    assert.equal(await lastEdit(page), before);
    assert.equal(
      await page.locator('[data-slot="story-layout-orphans"]').count(),
      0,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check("a Notes edit changes only that slide's notes block", async () => {
  const { page, errors, context } = await open();
  await view(page, "slides");
  await page.locator('[data-slot="story-slide-next"]').click();
  await page.locator('[data-slot="story-slide-next"]').click();
  const before = await page.evaluate(() => window.harness.text());
  await page.locator('[data-story-panel-tab="notes"]').click();
  const field = page.locator('[data-slot="story-notes-field"]');
  assert.match(await field.inputValue(), /^Most AI stacks are built/);
  await field.fill("New notes for the missing layer.\nSecond line.");
  // The field writes once the typing pauses.
  await page.waitForFunction(() => window.harness.edits.length === 1);
  const start = before.indexOf("::notes", before.indexOf("--- {#s-missing"));
  const end = before.indexOf("\n::\n", start);
  const expected = `${before.slice(0, start)}::notes\nNew notes for the missing layer.\nSecond line.${before.slice(end)}`;
  assert.equal(await lastEdit(page), expected);
  // A value that would end the notes is refused and changes nothing.
  const edits = await page.evaluate(() => window.harness.edits.length);
  await field.fill("Ends here\n::\nbroken");
  await page.locator('[data-slot="story-notes-refusal"]').waitFor();
  assert.equal(await page.evaluate(() => window.harness.edits.length), edits);
  assert.deepEqual(errors, []);
  await context.close();
});

await check(
  "one burst of typing in Notes is one source change; leaving the field writes at once",
  async () => {
    const { page, errors, context } = await open();
    await view(page, "slides");
    await page.locator('[data-slot="story-slide-next"]').click();
    await page.locator('[data-slot="story-slide-next"]').click();
    assert.equal(await slideId(page), "s-missing");
    await page.locator('[data-story-panel-tab="notes"]').click();
    const field = page.locator('[data-slot="story-notes-field"]');
    await field.click();
    await field.evaluate((area) =>
      area.setSelectionRange(area.value.length, area.value.length),
    );
    await page.keyboard.type(" Typed in one go.", { delay: 15 });
    await page.waitForFunction(() => window.harness.edits.length === 1);
    // Idle well past the pause: the burst stays one change, and it holds every keystroke.
    await page.waitForTimeout(1000);
    assert.equal(await page.evaluate(() => window.harness.edits.length), 1);
    assert.match(
      await page.evaluate(() => window.harness.text()),
      /Typed in one go\.\n::\n/,
    );
    // Typing then leaving at once (Tab) writes on the way out, the last keystroke included.
    await page.keyboard.type(" Then left.", { delay: 15 });
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => window.harness.edits.length), 2);
    assert.match(
      await page.evaluate(() => window.harness.text()),
      /Typed in one go\. Then left\.\n::\n/,
    );
    assert.equal(await field.getAttribute("data-pending"), null);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a layout switch that orphans regions lists L-003 in Validation, counted on its tab",
  async () => {
    const { page, errors, context } = await open();
    await view(page, "slides");
    await page.locator('[data-slot="story-slide-next"]').click();
    await page.locator('[data-slot="story-slide-next"]').click();
    assert.equal(await slideId(page), "s-missing");
    const count = page.locator('[data-slot="story-validation-count"]');
    assert.equal(await count.count(), 0, "the pilot has no problems");
    await page.locator('[data-slot="story-layout-trigger"]').click();
    await page
      .locator('[role="option"][data-layout-id="title-content"]')
      .click();
    await count.waitFor();
    await page.locator('[data-story-panel-tab="validation"]').click();
    const entries = page.locator(
      '[data-slot="validation-entry"][data-code="L-003"][data-slide="s-missing"]',
    );
    await entries.first().waitFor();
    const all = await page
      .locator('[data-slot="validation-entry"]')
      .evaluateAll((items) =>
        items.map((i) => `${i.getAttribute("data-code")}@${i.dataset.slide}`),
      );
    assert.ok(all.length > 0);
    assert.ok(
      all.every((entry) => entry === "L-003@s-missing"),
      all.join(", "),
    );
    assert.equal(await count.textContent(), String(all.length));
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a press where a locked zone overlaps the title reaches the title slot",
  async () => {
    const { page, errors, context } = await open({
      query: "?boxes=1&zoneOverTitle=1",
    });
    await view(page, "slides");
    const title = await page
      .locator('[data-slot-target="title"]')
      .boundingBox();
    // The harness moves the design's first locked zone over the title's top edge (no shipped
    // design lets one reach a title); the layer draws it from the manifest as any other zone.
    const zone = await page.locator("[data-chrome-zone]").first().boundingBox();
    const x = Math.max(title.x, zone.x) + 20;
    const y = title.y + 4;
    assert.ok(y < zone.y + zone.height && x < zone.x + zone.width);
    assert.equal(
      await page.evaluate(
        ([px, py]) =>
          document
            .elementFromPoint(px, py)
            ?.closest("[data-slot-target], [data-chrome-zone]")
            ?.getAttribute("data-slot-target"),
        [x, y],
      ),
      "title",
    );
    await page.mouse.click(x, y);
    await page.locator('[data-slot="story-slot-editor"]').waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a double-click on a box frame over a text slot opens that slot's editor, over the frame",
  async () => {
    const { page, errors, context } = await open({ query: "?boxes=1" });
    await view(page, "slides");
    const title = await page
      .locator('[data-slot-target="title"]')
      .boundingBox();
    // No template lets a box cover a text slot, so the frame is moved over the title by hand:
    // what is under test is the order and the hand-over, not a reachable layout.
    const frame = page.locator('[data-box-frame="b-left"]');
    await frame.evaluate((element, top) => {
      const canvas = element.offsetParent.getBoundingClientRect();
      element.style.top = `${top - canvas.y}px`;
    }, title.y);
    const box = await frame.boundingBox();
    const x = box.x + 20;
    const y = title.y + title.height / 2;
    assert.equal(
      await page.evaluate(
        ([px, py]) =>
          document
            .elementFromPoint(px, py)
            ?.closest("[data-box-frame], [data-slot-target]")
            ?.getAttribute("data-box-frame"),
        [x, y],
      ),
      "b-left",
      "the frame is over the slot",
    );
    const before = await page.evaluate(() => window.harness.edits.length);
    await page.mouse.dblclick(x, y);
    const editor = page.locator('[data-slot="story-slot-editor"]');
    await editor.waitFor();
    assert.equal(
      await page.evaluate(
        ([px, py]) =>
          !!document
            .elementFromPoint(px, py)
            ?.closest('[data-slot="story-slot-editor"]'),
        [x, y],
      ),
      true,
      "the open editor is over the frame",
    );
    assert.equal(
      await page.locator('[data-slot-target="title"]').count(),
      0,
      "the title is the slot being edited",
    );
    assert.equal(
      await page.evaluate(() => window.harness.edits.length),
      before,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "Tab selects each box and the Slide tab shows the selected box's geometry",
  async () => {
    const { page, errors, context } = await open({ query: "?boxes=1" });
    await view(page, "slides");
    await page.locator('[data-story-panel-tab="slide"]').click();
    await page.locator('[data-box-frame="b-left"]').focus();
    await page.locator('[data-geometry-fields="b-left"]').waitFor();
    assert.equal(
      await page
        .locator('[data-slot="story-slide-tab-box"] [data-geometry-field="x"]')
        .inputValue(),
      "4",
    );
    await page.keyboard.press("Tab");
    await page.locator('[data-box-frame="b-right"][data-selected]').waitFor();
    await page.locator('[data-geometry-fields="b-right"]').waitFor();
    assert.equal(
      await page.locator('[data-geometry-fields="b-left"]').count(),
      0,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

for (const width of [1280, 390])
  for (const theme of ["light", "dark"])
    await check(
      `${theme} ${width}: the panel's three tabs fit their strip while the Validation count shows`,
      async () => {
        const { page, errors, context } = await open({
          width,
          height: width < 768 ? 844 : 800,
          query: `?theme=${theme}`,
        });
        await view(page, "slides");
        await page.locator('[data-slot="story-slide-next"]').click();
        await page.locator('[data-slot="story-slide-next"]').click();
        assert.equal(await slideId(page), "s-missing");
        if (
          (await page
            .locator('[data-slot="story-panel"][data-state="closed"]')
            .count()) > 0
        )
          await page.locator('[data-slot="story-panel-toggle"]').click();
        await page.locator('[data-story-panel-tab="slide"]').click();
        await page.locator('[data-slot="story-layout-trigger"]').click();
        await page
          .locator('[role="option"][data-layout-id="title-content"]')
          .click();
        await page.locator('[data-slot="story-validation-count"]').waitFor();
        await page.locator('[data-story-panel-tab="validation"]').click();
        const fit = await page
          .locator('[data-slot="story-panel"] [role="tablist"]')
          .evaluate((list) => {
            const strip = list.getBoundingClientRect();
            return {
              scrolls: list.scrollWidth > list.clientWidth,
              outside: [...list.querySelectorAll('[role="tab"]')]
                .filter((tab) => {
                  const box = tab.getBoundingClientRect();
                  return (
                    box.left < strip.left - 0.5 || box.right > strip.right + 0.5
                  );
                })
                .map((tab) => tab.getAttribute("data-story-panel-tab")),
            };
          });
        assert.deepEqual(fit, { scrolls: false, outside: [] });
        if (shots) {
          // The tab change animates its underline and content: shoot once it has settled.
          await page.evaluate(() =>
            Promise.all(
              document
                .getAnimations()
                .filter(
                  (a) => a.effect?.getComputedTiming().iterations !== Infinity,
                )
                .map((a) => a.finished.catch(() => undefined)),
            ),
          );
          await page.screenshot({
            path: `${shots}/validation-count-${theme}-${width}-fix.png`,
          });
        }
        assert.deepEqual(errors, []);
        await context.close();
      },
    );

await check(
  "the embed bubble's All settings opens the panel on the Slide tab",
  async () => {
    const { page, errors, context } = await open();
    await view(page, "slides");
    await page.locator('[data-slot="story-slide-next"]').click();
    await page.locator('[data-slot="story-slide-next"]').click();
    assert.equal(await slideId(page), "s-missing");
    await page.locator('[data-story-panel-tab="notes"]').click();
    await page.locator('[data-slot="story-panel-toggle"]').click();
    await page
      .locator('[data-slot="story-panel"][data-state="closed"]')
      .waitFor({ state: "attached" });
    await page.locator('[data-embed-target="e-til"]').click();
    const bubble = page.locator('[data-slot="atlas-floating-toolbar"]');
    await bubble.getByRole("button", { name: "All settings" }).click();
    await page
      .locator('[data-slot="story-panel"][data-state="open"]')
      .waitFor();
    assert.equal(
      await page
        .locator('[data-story-panel-tab="slide"]')
        .getAttribute("data-state"),
      "active",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "Escape closes the panel, focus returns to its toggle, the toggle reopens it",
  async () => {
    const { page, errors, context } = await open();
    await view(page, "slides");
    await page.locator('[data-story-panel-tab="slide"]').click();
    await page.keyboard.press("Escape");
    await page
      .locator('[data-slot="story-panel"][data-state="closed"]')
      .waitFor({ state: "attached" });
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute("data-slot") ===
        "story-panel-toggle",
    );
    await page.keyboard.press("Enter");
    await page
      .locator('[data-slot="story-panel"][data-state="open"]')
      .waitFor();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute("role") === "tab",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "the editor marks the nodes it edits; a reader's view has no layers or controls",
  async () => {
    const { page, errors, context } = await open();
    await view(page, "slides");
    assert.ok((await page.locator('[data-editable="slot"]').count()) > 0);
    await context.close();
    const read = await open({ query: "?reader=1" });
    assert.equal(await slideId(read.page), "s-cover");
    assert.equal(await read.page.locator("[data-editable]").count(), 0);
    assert.equal(
      await read.page.locator('[data-slot="story-panel"]').count(),
      0,
    );
    assert.equal(
      await read.page.locator('[data-slot="story-panel-toggle"]').count(),
      0,
    );
    assert.equal(
      await read.page.locator('[data-slot="story-view-controls"]').count(),
      0,
    );
    assert.equal(
      await read.page.locator('[data-slot="story-layout-picker"]').count(),
      0,
    );
    // Its navigation reads, and writes nothing.
    await read.page.locator('[data-slot="story-slide-next"]').click();
    assert.equal(await slideId(read.page), "s-value");
    assert.equal(
      await read.page.evaluate(() => window.harness.edits.length),
      0,
    );
    assert.deepEqual(read.errors, []);
    assert.deepEqual(errors, []);
    await read.context.close();
  },
);

await check(
  "a phone offers Story, Slides or Source (DG-365), the story map inside Story, Split not at all, the panel opens over the slide",
  async () => {
    const { page, errors, context } = await open({ width: 390, height: 844 });
    const views = await page
      .locator('[data-slot="story-view-controls"] [data-story-view]')
      .evaluateAll((items) =>
        items.map((i) => i.getAttribute("data-story-view")),
      );
    assert.deepEqual(views, ["page", "slides", "source"]);
    await view(page, "slides");
    await page
      .locator('[data-slot="story-panel"][data-state="closed"]')
      .waitFor({ state: "attached" });
    await page.locator('[data-slot="story-panel-toggle"]').click();
    await page
      .locator('[data-slot="story-panel"][data-state="open"]')
      .waitFor();
    const box = await page.locator('[data-slot="story-panel"]').boundingBox();
    assert.ok(box && box.width >= 380, `panel over the slide: ${box?.width}`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "hidden slides stay in the editor's deck and are marked",
  async () => {
    const { page, errors, context } = await open();
    await view(page, "slides");
    const next = page.locator('[data-slot="story-slide-next"]');
    // The fixture's last slide (s-paths) is hidden too: the editor reaches it.
    while (await next.isEnabled()) {
      const id = await slideId(page);
      const marked =
        (await page.locator('[data-slot="story-slide-hidden"]').count()) > 0;
      const hidden = [
        "s-appendix",
        "s-reason-1",
        "s-reason-2",
        "s-cost",
        "s-estate",
      ].includes(id);
      assert.equal(marked, hidden, id);
      await next.click();
    }
    assert.equal(await slideId(page), "s-paths");
    await page.locator('[data-slot="story-slide-hidden"]').waitFor();
    assert.equal(
      await page.locator('[data-slot="story-slide-position"]').textContent(),
      "15 / 15",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

if (shots)
  await check(
    "screenshots: light and dark at 1280 and 390, stressed",
    async () => {
      for (const theme of ["light", "dark"])
        for (const [width, height] of [
          [1280, 800],
          [390, 844],
        ]) {
          for (const stress of [false, true]) {
            const { page, errors, context } = await open({
              width,
              height,
              query: `?theme=${theme}${stress ? "&stress=1" : ""}`,
            });
            // A wide editor opens in Split; Split is Source's toggle (DG-413), so a click on it
            // would turn it off. A phone opens one pane: Slides.
            if (width < 768) await view(page, "slides");
            else
              assert.equal(
                await page
                  .locator('[data-slot="harness-area"]')
                  .getAttribute("data-view"),
                "split",
              );
            if (width < 768)
              await page.locator('[data-slot="story-panel-toggle"]').click();
            else {
              await page.locator('[data-slot="story-slide-next"]').click();
              await page.locator('[data-slot="story-slide-next"]').click();
            }
            await page.waitForTimeout(300);
            const name = `${theme}-${width}${stress ? "-stress" : ""}.png`;
            await page.screenshot({ path: `${shots}/${name}` });
            assert.deepEqual(errors, [], name);
            await context.close();
          }
          const read = await open({
            width,
            height,
            query: `?theme=${theme}&reader=1`,
          });
          await read.page.waitForTimeout(300);
          await read.page.screenshot({
            path: `${shots}/${theme}-${width}-reader.png`,
          });
          await read.context.close();
        }
    },
  );

await browser.close();
await server.close();
if (failed) process.exit(1);
