/**
 * DG-364 milestone 1 in a real browser, over the player harness
 * (tests/story-player/player-harness/: the reader with the hosted story page's entry points):
 *
 * - one Play entry (owner ruling 2026-11-22): Play reads the route; no caret, and no Present,
 *   Rehearse or PDF on a route row (Rehearse is the document bar's More item, PDF its Export,
 *   presenter view the reader's own control after Play);
 * - the reader's chrome is one bar above the scene (back to the storyline, title, position, Draft,
 *   Presenter view S, Edit E, More) and one below (Back, the progress rail, Next): no third bar;
 * - Draft is a badge, shown only on a draft; the next button names the next scene;
 * - S asks for the presenter view from the scene read (the session state carries its route), E
 *   asks to edit the scene shown;
 * - nothing overflows the viewport at 1280 and 390, light and dark.
 *
 * Screenshots (light and dark, 1280 and 390) go to ATLAS_EVIDENCE (default .local/review/story/DG-364/).
 *
 * Run: node scripts/tests/story-player-chrome-browser.mjs
 */
import assert from "node:assert/strict";
import { mkdir, readdir, rm } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_PLAYER_PORT ?? testPort(5194));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.local/review/story/DG-364/", import.meta.url))
).replace(/\/+$/, "")}/`;
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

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
    entries: ["tests/story-player/player-harness/index.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-player/player-harness/index.html`;
const browser = await chromium.launch();
let failures = 0;

async function open({
  width = 1280,
  height = 800,
  theme = "light",
  query = "",
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text()))
      errors.push(m.text());
  });
  const params = new URLSearchParams(query);
  if (theme === "dark") params.set("theme", "dark");
  await page.goto(`${harness}?${params}`);
  await page.waitForFunction(
    () => document.documentElement.dataset.harness === "ready",
  );
  await page.evaluate(() => window.playerHarness.idle());
  return { page, context, errors };
}
const idle = (page) => page.evaluate(() => window.playerHarness.idle());
const calls = (page) => page.evaluate(() => window.playerHarness.calls());
const play = (page) => page.locator("[data-explore='start']");

async function startReading(page) {
  await play(page).click();
  await idle(page);
  await page.locator("[data-slot='explore-scene']").waitFor();
}

/** What lies above and below the scene: the scene view's bars, in document order. */
/**
 * What is drawn above and below the scene, by where it is on screen (the control strip comes
 * before the stage in focus order and is placed below it): every visible child of the scene view
 * that is not the stage area, with what it holds.
 */
const bars = (page) =>
  page.evaluate(() => {
    const scene = document.querySelector("[data-slot='explore-scene']");
    const stageEl = scene.querySelector(
      "[data-story-stage], [data-explore='stage']",
    );
    const area = [...scene.children].find((el) => el.contains(stageEl));
    const box = area.getBoundingClientRect();
    return (
      [...scene.children]
        // A bar is drawn: not the stage area, not a screen-reader-only line (1 px, clipped).
        .filter(
          (el) =>
            el !== area &&
            el.getBoundingClientRect().height > 1 &&
            el.getBoundingClientRect().width > 1,
        )
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            where:
              r.bottom <= box.top + 1
                ? "above"
                : r.top >= box.bottom - 1
                  ? "below"
                  : "over",
            // DG-412 (RS-32 v2 target-20): the bar names the story (the scene's title is the
            // screen-reader heading in the stage area), its actions are the presenter-view and
            // edit buttons, the pad stands where the control strip stood.
            title: Boolean(el.querySelector("[data-explore='story-title']")),
            actions: Boolean(
              el.querySelector("[data-story-action='presenter-view']"),
            ),
            strip:
              el.matches("[data-slot='story-pad']") ||
              Boolean(el.querySelector("[data-slot='story-pad']")),
            rail: Boolean(el.querySelector("[data-explore='rail']")),
            // The told line and the detours line: text and links under the scene, no controls
            // of the bars (target-22, target-23).
            line: el.matches("[data-explore='told'], [data-explore='detours']"),
            what: `${el.tagName.toLowerCase()}.${el.className} ${Math.round(r.width)}x${Math.round(r.height)}`,
          };
        })
    );
  });

const overflow = (page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );

async function test(name, run) {
  try {
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failures++;
    console.log(`not ok - ${name}`);
    console.log(
      `  ${String(error?.stack ?? error)
        .split("\n")
        .slice(0, 6)
        .join("\n  ")}`,
    );
  }
}

await test("one Play entry (owner ruling 2026-11-22): Play reads the route; presenter view and rehearse live off the route row", async () => {
  const { page, context, errors } = await open();
  // Play is one icon control that names itself and the route it reads.
  assert.match(await play(page).getAttribute("aria-label"), /^Play/);
  const route = await play(page).getAttribute("data-route");
  assert.ok(route, "Play names the route it reads");
  // No caret and no Present/Rehearse/PDF entry on the route rows, even inside the route's more menu.
  assert.equal(
    await page.locator("[data-story-action='play-menu']").count(),
    0,
  );
  assert.equal(await page.locator("[data-slot='play-entry']").count(), 0);
  const more = page.locator(
    `[data-board-route='${route}'] [data-board-action='more']`,
  );
  assert.equal(await more.count(), 1, "the route keeps its more icon");
  // In reading the route's more is off (the board enables it in Edit only), so it opens no
  // menu that could carry a Present, Rehearse or PDF entry.
  assert.equal(
    await more.isDisabled(),
    true,
    "in reading the route's more is off",
  );
  for (const gone of [
    "[data-story-menu='present']",
    "[data-story-menu='rehearse']",
    "[data-explore='download-pdf']",
  ])
    assert.equal(await page.locator(gone).count(), 0, gone);
  await page.keyboard.press("Escape");
  assert.deepEqual(await calls(page), []);
  // Presenter view is the reader's own control once Play has started the route.
  await startReading(page);
  assert.equal(
    await page.getByRole("button", { name: /presenter view/i }).count(),
    1,
  );
  assert.deepEqual(errors, []);
  await context.close();
});

await test("the reader's chrome is one bar above the scene and one below; Draft is a badge; Next names the next scene", async () => {
  const { page, context, errors } = await open();
  await startReading(page);
  const layout = await bars(page);
  // DG-412 (target-20, -22, -23): one bar above and one line below the scene, as before; the
  // told line and the detours line sit between the scene and that line and hold no bar controls.
  const lines = layout.filter((x) => x.line);
  const bars2 = layout.filter((x) => !x.line);
  assert.equal(bars2.length, 2, JSON.stringify(layout));
  assert.ok(
    lines.every((x) => x.where === "below" && !x.strip && !x.rail && !x.title),
    JSON.stringify(layout),
  );
  const [above, below] = [...bars2].sort((x) => (x.where === "above" ? -1 : 1));
  assert.ok(
    above.where === "above" &&
      above.title &&
      above.actions &&
      !above.strip &&
      !above.rail,
    `one bar above: title and actions ${JSON.stringify(layout)}`,
  );
  assert.ok(
    below.where === "below" && below.strip && below.rail && !below.title,
    `one bar below: controls and the rail ${JSON.stringify(layout)}`,
  );
  assert.equal(await page.locator("[data-explore='rail']").count(), 1);
  const draft = page.locator("[data-explore='draft']");
  assert.equal((await draft.innerText()).trim(), "Draft");
  // DG-412: Next is the pad's icon control; its name is "Next, <the scene>" (pad-model).
  const next = page.locator("[data-slot='story-pad'] [data-pad='next']");
  assert.match((await next.getAttribute("aria-label")).trim(), /^Next, \S/);
  assert.deepEqual(errors, []);
  await context.close();

  const published = await open({ query: "draft=0" });
  await startReading(published.page);
  assert.equal(
    await published.page.locator("[data-explore='draft']").count(),
    0,
  );
  await published.context.close();
});

await test("S asks for the presenter view from the scene read; E edits the scene shown; More offers rehearse", async () => {
  const { page, context, errors } = await open();
  await startReading(page);
  const scene = await page
    .locator("[data-slot='explore-scene']")
    .getAttribute("data-scene");
  const presenter = page.locator("[data-story-action='presenter-view']");
  const edit = page.locator("[data-story-action='edit-scene']");
  assert.equal(await presenter.getAttribute("aria-keyshortcuts"), "S");
  assert.equal(await edit.getAttribute("aria-keyshortcuts"), "E");
  // DG-412: the bar's buttons are bare icons; the name is the accessible name.
  assert.match(
    await edit.getAttribute("aria-label"),
    /Edit this (slide|scene)/,
  );
  await page.locator("[data-slot='explore-scene']").focus();
  await page.keyboard.press("s");
  await page.keyboard.press("e");
  assert.deepEqual(await calls(page), ["play:present:", `edit:${scene}`]);
  await page.locator("[data-story-action='player-menu']").click();
  await page.locator("[data-story-menu='rehearse']").click();
  assert.equal((await calls(page)).at(-1), "play:rehearse:");
  assert.deepEqual(errors, []);
  await context.close();
});

await test("screenshots: the Play entry and the reader's bars, light and dark, 1280 and 390", async () => {
  for (const theme of ["light", "dark"])
    for (const [width, height] of [
      [1280, 800],
      [390, 844],
    ]) {
      const { page, context, errors } = await open({ width, height, theme });
      await play(page).waitFor();
      await page.screenshot({ path: `${out}play-entry-${theme}-${width}.png` });
      await startReading(page);
      assert.equal(
        await overflow(page),
        false,
        `${theme} ${width}: no overflow`,
      );
      // The Draft badge is drawn whole, beside the actions, never under them.
      const [badge, actions] = await Promise.all(
        ["[data-explore='draft']", "[data-story-action='presenter-view']"].map(
          (q) => page.locator(q).boundingBox(),
        ),
      );
      assert.ok(
        badge.x + badge.width <= actions.x,
        `${theme} ${width}: Draft ends before the actions (${badge.x + badge.width} > ${actions.x})`,
      );
      await page.screenshot({ path: `${out}reader-${theme}-${width}.png` });
      assert.deepEqual(errors, []);
      await context.close();
    }
  console.log(`# screenshots in ${out}: ${(await readdir(out)).length} files`);
});

await browser.close();
await server.close();
if (failures) {
  console.log(`# ${failures} failed`);
  process.exit(1);
}
