/**
 * DG-292 Explore mode, in a real browser over the explore harness
 * (tests/story-player/explore-harness/): opening, linear path, nested detail and Return, Back
 * after Go to, deep link, explanations without presenter notes, the map, route endings, phone
 * layout and the full-screen viewer, keyboard-only reading, fallbacks, revocation and the RS-26
 * study 8 timing budgets on the 40-scene story. Screenshots (opening, scene with choices, map,
 * ending; light and dark; 1280 and 390) and the keyboard recording go to `ATLAS_EVIDENCE`.
 *
 * Run: node scripts/tests/story-explore-browser.mjs   (port ATLAS_STORY_EXPLORE_PORT, 5193 + the local testPortOffset)
 * One test: ATLAS_STORY_EXPLORE_ONLY="study 8" node scripts/tests/story-explore-browser.mjs
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_EXPLORE_PORT ?? testPort(5193));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.local/review/story/DG-292/", import.meta.url))
).replace(/\/+$/, "")}/`;
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const NOTE_MARK = "PRESENTER-NOTE";
const MAIN_ORDER = [
  "s-open",
  "s-overview",
  "in-gov/s-why",
  "in-gov/s-how",
  "s-demo",
  "s-video",
  "s-locked",
  "s-gone",
  "s-next",
];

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
    entries: ["tests/story-player/explore-harness/index.html"],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const harness = `${origin}/tests/story-player/explore-harness/index.html`;

const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);
let failures = 0;

/** A tab on the harness; outside requests (the demo's site) are refused, errors recorded. */
async function open({
  width = 1280,
  height = 800,
  theme = "light",
  query = "",
  hash = "",
  video = false,
  touch = false,
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    ...(touch ? { hasTouch: true } : {}),
    reducedMotion: "reduce",
    ...(video
      ? { recordVideo: { dir: `${out}video/`, size: { width, height } } }
      : {}),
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
  await page.goto(`${harness}?${params}${hash}`);
  await page.waitForFunction(
    () => document.documentElement.dataset.harness === "ready",
  );
  await page.evaluate(() => window.exploreHarness.idle());
  return { page, context, errors };
}

const view = (page) => page.evaluate(() => window.exploreHarness.view());
const idle = (page) => page.evaluate(() => window.exploreHarness.idle());
// DG-412 (RS-32 v2 target-20, -22, -23): the reader's pad (next, back, up, down, link) stands
// where the control strip stood; the explanation is the one told line under the scene; the
// route's end is that line's "end" kind; the bar's back leads to the story page.
const control = (page, slot) =>
  page.locator(`[data-slot='story-pad'] [data-pad='${slot}']`).first();
const told = (page) => page.locator("[data-explore='told']");
const endLine = (page) =>
  page.locator("[data-explore='told'][data-kind='end']");
/** A detour named under the scene (the old Explore menu item), one click. */
const detour = (page, name) =>
  page
    .locator("[data-explore='detours'] [data-explore='detour']")
    .filter({ hasText: name });
const nextName = (page) => control(page, "next").getAttribute("aria-label");
async function press(page, slot) {
  await control(page, slot).click();
  await idle(page);
}
/**
 * DG-411 (RS-32 v2): every route is a row with its own Play, so there is nothing to choose first.
 * Plays the route from its row: the accent Play on the main route, the gray plate on the others.
 */
async function startRoute(page, routeId) {
  await page
    .locator(`[data-board-action='play'][data-route='${routeId}']`)
    .click();
  await idle(page);
}
const shot = (page, name) => page.screenshot({ path: `${out}${name}.png` });

async function noHorizontalScroll(page, what) {
  const over = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  assert.ok(over <= 0, `${what}: page scrolls sideways by ${over}px`);
}

// ATLAS_STORY_EXPLORE_ONLY=<text>: run only the tests whose name contains it.
const only = process.env.ATLAS_STORY_EXPLORE_ONLY ?? "";
async function test(name, fn) {
  if (only && !name.includes(only)) return;
  try {
    await fn();
    note(name);
  } catch (error) {
    failures++;
    console.log(
      `not ok - ${name}\n  ${String(error?.stack ?? error)
        .split("\n")
        .slice(0, 6)
        .join("\n  ")}`,
    );
  }
}

// 1. The story page (DG-361) and the empty state.
await test("opening: title, promise, audience, scene counts, route choices and the section stop", async () => {
  const { page, context, errors } = await open();
  assert.equal((await view(page)).view, "opening");
  assert.equal(
    await page.locator("[data-explore='title']").textContent(),
    "From data to decisions",
  );
  assert.match(
    await page.locator("[data-explore='promise']").textContent(),
    /In ten minutes/,
  );
  // DG-411 (RS-32 v2): the counts are on the tabs, not in an eyebrow (a state is shown once).
  assert.equal(await page.locator("[data-explore='story-eyebrow']").count(), 0);
  assert.equal(
    await page.locator("[data-board-tab='routes'] .sb-count").textContent(),
    "2",
  );
  assert.equal(
    await page.locator("[data-board-tab='scenes'] .sb-count").textContent(),
    "14",
  );
  // Replaces the route picker and its choices: one row per route, in order, each saying whom it
  // is for and how many scenes it takes (the linked section's two scenes count on the main
  // route); the main route is tagged and is the only one with the accent Play.
  assert.deepEqual(
    await page
      .locator("[data-board-route]")
      .evaluateAll((els) => els.map((e) => e.dataset.boardRoute)),
    ["rt-main", "rt-tech"],
  );
  assert.match(
    await page
      .locator("[data-board-route='rt-main'] [data-board='meta']")
      .innerText(),
    /^For business leads · 9 scenes/,
  );
  assert.match(
    await page
      .locator("[data-board-route='rt-tech'] [data-board='meta']")
      .innerText(),
    /^For architects · 4 scenes/,
  );
  assert.equal(
    await page.locator("[data-board-route='rt-main'] .sb-tag").innerText(),
    "Main",
  );
  assert.equal(
    await page.locator("[data-board-route='rt-tech'] .sb-tag").count(),
    0,
  );
  assert.equal(
    await page.locator("[data-explore='route-picker-button']").count(),
    0,
  );
  assert.equal(await page.locator("[data-explore='start']").count(), 1);
  assert.equal(
    await page.locator("[data-explore='start']").getAttribute("data-route"),
    "rt-main",
  );
  assert.equal(
    await page
      .locator("[data-board-route='rt-tech'] [data-board-action='play']")
      .getAttribute("aria-label"),
    `Play ${await page.locator("[data-board-route='rt-tech'] h3").innerText()}`,
  );
  assert.equal(
    await page.locator("[data-explore='open-in-studio']").count(),
    0,
  );
  assert.deepEqual(errors, []);
  await context.close();

  const empty = await open({ query: "story=empty" });
  assert.match(
    await empty.page.locator("[data-slot='explore-opening']").innerText(),
    /This story has no route yet/,
  );
  assert.equal(
    await empty.page
      .locator("[data-explore='open-in-studio']")
      .getAttribute("href"),
    "/studio/pilot",
  );
  // The empty story keeps the DG-363 page (v2 designs no empty state): Play is there, off.
  assert.equal(await empty.page.locator("[data-board='v2']").count(), 0);
  assert.equal(await empty.page.locator("[data-board-route]").count(), 0);
  assert.equal(
    await empty.page.locator("[data-explore='start']").isDisabled(),
    true,
  );
  await empty.context.close();
});

// The story page's anatomy (DG-411, RS-32 v2 README): a title block (title, description), the
// Routes and Scenes tabs, then one row per route whose header holds the accent Play on the main
// route only and whose line holds the route's scenes numbered in order, in light and dark,
// desktop and phone. Supersedes DG-363's eyebrow, route picker, preview and strip anatomy.
const MAIN_STOPS = [
  "s-open",
  "s-overview",
  "in-gov",
  "s-demo",
  "s-video",
  "s-locked",
  "s-gone",
  "s-next",
];
await test("opening anatomy: title and description, the tabs, one row per route, one accent Play, the main route's scenes numbered in order", async () => {
  for (const theme of ["light", "dark"])
    for (const width of [1280, 390]) {
      const at = `${theme} ${width}`;
      const { page, context, errors } = await open({
        width,
        height: width === 390 ? 844 : 800,
        theme,
      });
      await page.locator("[data-explore='scene']").first().waitFor();
      const m = await page.evaluate(() => {
        const box = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        };
        const shown = (el) => Boolean(el && el.getClientRects().length);
        const title = document.querySelector("[data-explore='title']");
        const promise = document.querySelector("[data-explore='promise']");
        const tabs = document.querySelector("[data-board-tab='routes']");
        const start = document.querySelector("[data-explore='start']");
        const filled = start ? getComputedStyle(start).backgroundColor : null;
        const rows = [...document.querySelectorAll("[data-board-route]")];
        const main = document.querySelector("[data-board-route='rt-main']");
        return {
          title: title?.textContent.trim(),
          titleBox: box(title),
          promise: promise?.textContent.trim(),
          promiseBox: box(promise),
          tabsBox: box(tabs),
          start: start?.getAttribute("aria-label"),
          page: getComputedStyle(document.body).backgroundColor,
          filled,
          // One accent: the only visible button or link filled like the main route's Play.
          primary: [...document.querySelectorAll("button, a")]
            .filter(shown)
            .filter((el) => getComputedStyle(el).backgroundColor === filled)
            .map((el) => el.dataset.explore ?? el.textContent.trim()),
          rows: rows.map((row) => ({
            id: row.dataset.boardRoute,
            top: box(row).y,
            header: box(row.querySelector(".sb-rh")),
          })),
          numbered: [
            ...(main?.querySelectorAll("[data-board-cell]") ?? []),
          ].map((li) => ({
            scene: li.dataset.boardCell,
            number: li.querySelector(".sb-st")?.textContent.trim(),
            band: box(li.querySelector("[data-slot='explore-scene-preview']")),
          })),
        };
      });
      // The title block: title, then description.
      assert.equal(m.title, "From data to decisions", `${at}: title`);
      assert.match(m.promise ?? "", /In ten minutes/, `${at}: description`);
      assert.ok(
        m.titleBox.y < m.promiseBox.y,
        `${at}: title, then description`,
      );
      // The tabs under the title block, then the rows in route order.
      assert.ok(
        m.tabsBox.y >= m.promiseBox.y + m.promiseBox.h - 1,
        `${at}: the tabs under the description`,
      );
      assert.deepEqual(
        m.rows.map((r) => r.id),
        ["rt-main", "rt-tech"],
        `${at}: one row per route`,
      );
      assert.ok(
        m.rows[0].top >= m.tabsBox.y && m.rows[1].top > m.rows[0].top,
        `${at}: rows under the tabs, one under the other`,
      );
      // One accent: Play on the main route.
      assert.match(m.start ?? "", /^Play /, `${at}: Play`);
      assert.deepEqual(m.primary, ["start"], `${at}: one accent control`);
      assert.notEqual(m.filled, m.page, `${at}: Play is filled`);
      // The main route's line: one column per scene, numbered in order, 16:9 thumbnails.
      assert.deepEqual(
        m.numbered.map((c) => [c.scene, c.number]),
        MAIN_STOPS.map((scene, index) => [scene, String(index + 1)]),
        `${at}: one column per scene of the main route, numbered in order`,
      );
      for (const c of m.numbered)
        assert.ok(
          Math.abs(c.band.w / c.band.h - 16 / 9) < 0.02,
          `${at} ${c.scene}: a 16:9 thumbnail`,
        );
      await noHorizontalScroll(page, at);
      await shot(page, `opening-${width}-${theme}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  // With a picture source (hosted: the thumbnail service) the picture fills each frame it is
  // drawn in (frames load their picture when they near the viewport).
  const { page, context, errors } = await open({ query: "picture=1" });
  await page.locator("[data-explore='scene']").first().scrollIntoViewIfNeeded();
  await page
    .locator("[data-explore='scene'] img[data-harness-picture]")
    .first()
    .waitFor();
  await idle(page);
  const pictures = await page.evaluate(() =>
    [...document.querySelectorAll("img[data-harness-picture]")].map((img) => {
      const holder = img.closest("[data-slot='explore-scene-preview']");
      const r = img.getBoundingClientRect();
      const h = holder.getBoundingClientRect();
      return [
        img.closest("[data-board-frame]")?.dataset.scene ?? null,
        img.dataset.harnessPicture,
        Math.abs(r.width - h.width) < 2 && Math.abs(r.height - h.height) < 2,
      ];
    }),
  );
  assert.ok(
    pictures.length >= 2,
    `frames draw pictures: ${JSON.stringify(pictures)}`,
  );
  for (const [where, key, fills] of pictures) {
    assert.equal(where, key, `frame ${where} shows its own scene`);
    assert.ok(fills, `frame ${where}: the picture fills its band`);
  }
  await shot(page, "opening-1280-light-picture");
  assert.deepEqual(errors, []);
  await context.close();
});

// 2, 8, 11. The default route with Continue only; fallbacks; the route ending.
await test("linear path: Continue only walks the default route, fallbacks hold, ending is one line to the story page", async () => {
  const { page, context, errors } = await open();
  await page.locator("[data-explore='start']").click();
  await idle(page);
  const seen = [];
  const unreadablePanels = {};
  for (let n = 0; n < 20; n++) {
    const v = await view(page);
    seen.push(v.scene);
    assert.equal(v.stack, 0, `Continue pushed a detour at ${v.scene}`);
    if (v.scene === "s-demo") {
      // The unframeable demo: its authored fallback and Open externally after Start demo.
      const stage = page.locator("[data-story-stage][data-scene='s-demo']");
      const startDemo = stage.getByRole("button", { name: /Start demo/i });
      if (await startDemo.count()) {
        await startDemo.click();
        await page.waitForTimeout(50);
      }
      await stage
        .getByText("The portal lists every open request with its owner.")
        .waitFor();
      assert.ok(
        await stage.getByRole("link", { name: /new tab/i }).count(),
        "demo offers Open in a new tab",
      );
    }
    if (v.scene === "s-video") {
      const stage = page.locator("[data-story-stage][data-scene='s-video']");
      assert.match(
        await stage.innerText(),
        /The walkthrough shows the checkout in three steps\./,
      );
      assert.match(
        await told(page).innerText(),
        /A short walkthrough of the checkout\./,
      );
    }
    if (v.scene === "s-locked" || v.scene === "s-gone") {
      assert.equal(
        await page.locator("[data-explore='scene-title']").textContent(),
        "Content unavailable",
      );
      assert.equal(
        await page.locator("[data-explore='unavailable']").textContent(),
        "The pricing details are shared in the meeting.",
      );
      // The told line (the old explanation panel; the route position is in the bar now, not in
      // it), markup included.
      unreadablePanels[v.scene] = await page.evaluate(
        () => document.querySelector("[data-explore='told']").innerHTML,
      );
    }
    if (v.scene !== "s-next" && MAIN_ORDER.includes(v.scene)) {
      const index = MAIN_ORDER.indexOf(v.scene);
      assert.equal(
        await page.locator("[data-explore='route-position']").textContent(),
        `${index + 1} of ${MAIN_ORDER.length}`,
      );
    }
    if (await endLine(page).count()) break;
    await press(page, "next");
  }
  assert.deepEqual(seen, MAIN_ORDER);
  // DG-288: a restricted and a withdrawn scene are indistinguishable to the reader.
  assert.equal(
    unreadablePanels["s-locked"],
    unreadablePanels["s-gone"],
    "restricted and withdrawn panels are identical",
  );
  assert.doesNotMatch(
    unreadablePanels["s-locked"],
    /restricted|withdrawn|no longer/i,
  );
  assert.deepEqual(errors, []);
  // DG-412 (target-23, owner ruling 2026-11-22): the route's end is one line under the last
  // scene; the unvisited topics are not listed (the line's pointer to the story page replaces
  // that list). A route carries no takeaway or next action (owner 2026-11-24).
  const ending = endLine(page);
  assert.equal(await ending.count(), 1);
  assert.equal(
    await ending
      .locator("[data-explore='takeaway'], [data-explore='next-action'], a")
      .count(),
    0,
  );
  assert.match(
    await ending.textContent(),
    /^End of Main story\. The other routes are on the story page\.$/,
  );
  await context.close();
});

await test("ending: the second named route ends with its own end line; a detail branch offers Return to its origin", async () => {
  const { page, context } = await open();
  await startRoute(page, "rt-tech");
  for (let n = 0; n < 6 && !(await endLine(page).count()); n++)
    await press(page, "next");
  const v = await view(page);
  assert.equal(v.scene, "s-next");
  assert.equal(v.route, "rt-tech");

  // A detail branch: no ending; Next names its origin (the pad's "Back to <origin>").
  // DG-412 (target-20): the bar's back is the way to the story page.
  await page.locator("[data-explore='storyline']").click();
  await idle(page);
  await startRoute(page, "rt-main");
  await press(page, "next");
  await detour(page, "How the engine works").click();
  await idle(page);
  assert.equal((await view(page)).scene, "s-engine");
  assert.equal(await endLine(page).count(), 0);
  // At a branch end Next is the way back ("Back to <origin>"), named once (target-20).
  assert.match(await nextName(page), /Back to “Platform overview”/);
  assert.equal(
    await page.locator("[data-explore='route-position']").textContent(),
    // DG-361: a detour names the stop it left from ("detour from 2": Platform overview is the
    // route's second scene; the bar's "Detour from scene N." is the told line's).
    `detour from ${MAIN_ORDER.indexOf("s-overview") + 1}`,
  );
  // DG-412 (target-23): the second route's end line names that route (no takeaway or next
  // action, owner 2026-11-24).
  await page.locator("[data-explore='storyline']").click();
  await idle(page);
  await startRoute(page, "rt-tech");
  for (let n = 0; n < 6 && !(await endLine(page).count()); n++)
    await press(page, "next");
  assert.equal(
    await endLine(page).textContent(),
    "End of Technical deep dive. The other routes are on the story page.",
  );
  await context.close();
});

// 3, 4. Detours and Return; Back after Go to.
// DG-412 (RS-32 v2 "Navigation: two directions"): a detour is one level. Inside one, Down and Up
// move between the scene's detours and Next is the way back, so the old overview > architecture >
// security nesting (stack 2, "Return twice") is not reachable from the pad. This test keeps its
// assertions on what is: Return restores the scene and adapter state, a detour's Next names its
// origin, and Back after Go to restores the actual previous scene and its adapter state.
await test("detours: overview > architecture, Return restores scene and adapter state; Back after Go to", async () => {
  const { page, context, errors } = await open();
  await page.locator("[data-explore='start']").click();
  await idle(page);
  await press(page, "next");
  assert.equal((await view(page)).scene, "s-overview");
  await page.evaluate(() =>
    window.exploreHarness.setCapture("s-overview", { zoom: 2 }),
  );
  assert.equal(
    await page
      .locator("[data-explore='detours'] [data-explore='detour']")
      .count(),
    2,
    "the line under the scene names both detours",
  );
  await detour(page, "Explore the architecture").click();
  await idle(page);
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-arch", 1],
  );
  await shot(page, "scene-with-choices-detail");
  // DG-442 (owner 2026-11-23, "Down goes deeper"): inside a detour whose scene has a detour of
  // its own, Down enters that one; Up comes back to the scene it hangs from.
  await press(page, "down");
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-security", 2],
  );
  await press(page, "up");
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-arch", 1],
  );
  // Up again returns to the overview, the scene the first detour hangs from.
  await press(page, "up");
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-overview", 0],
  );
  // The overview's second detour has no detour of its own; its Next goes back to the overview.
  await detour(page, "How the engine works").click();
  await idle(page);
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-engine", 1],
  );
  assert.match(await nextName(page), /Back to “Platform overview”/);
  await press(page, "next");
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-overview", 0],
  );
  assert.ok(
    (
      await page.evaluate(() => window.exploreHarness.calls("s-overview"))
    ).includes('restore({"zoom":2})'),
    "overview's adapter state restored",
  );

  // 4. On the technical route: Go to the appendix, then Back: the actual previous scene and its
  // adapter state (the old nested Return's restore of the architecture).
  await page.locator("[data-explore='storyline']").click();
  await idle(page);
  await startRoute(page, "rt-tech");
  await press(page, "next");
  assert.equal((await view(page)).scene, "s-arch");
  await page.evaluate(() =>
    window.exploreHarness.setCapture("s-arch", { zoom: 3 }),
  );
  await press(page, "next");
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-security", 0],
  );
  await press(page, "link");
  assert.equal((await view(page)).scene, "s-appendix");
  await press(page, "back");
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-security", 0],
  );
  await press(page, "back");
  assert.equal((await view(page)).scene, "s-arch");
  assert.ok(
    (await page.evaluate(() => window.exploreHarness.calls("s-arch"))).includes(
      'restore({"zoom":3})',
    ),
    "architecture's adapter state restored",
  );
  assert.deepEqual(errors, []);
  await context.close();
});

// 5. Deep link to a detail.
await test("deep link: a detail opens with its section context, no Back, the bar's back leads to the story page", async () => {
  const { page, context } = await open({ hash: "#story/pilot/in-gov/s-audit" });
  const v = await view(page);
  assert.deepEqual(
    [v.view, v.scene, v.entry, v.history],
    ["scene", "in-gov/s-audit", "deep-link", 0],
  );
  // DG-412 (target-20): the pad's Back is dimmed, not absent; the bar's back is Story overview.
  assert.equal(
    await page
      .locator(
        "[data-slot='story-pad'] [data-pad='back']:not([aria-disabled='true'])",
      )
      .count(),
    0,
    "no fabricated Back",
  );
  await page.locator("[data-explore='storyline']").click();
  await idle(page);
  assert.equal((await view(page)).view, "opening");
  assert.equal((await view(page)).hash, "#story/pilot");
  // DG-412 (target-20, owner ruling 2026-11-22): the section is named in the bar's place text.
  await context.close();
  const again = await open({ hash: "#story/pilot/in-gov/s-audit" });
  assert.match(
    await again.page
      .locator("[data-explore='position'] [data-explore='section-title']")
      .textContent(),
    /Governance essentials/,
  );
  await again.context.close();
});

// 6, 7, 12. Explanations without notes, the map, revocation.
await test("explanations shown, no presenter notes anywhere; map marks; revocation leaves no title", async () => {
  const { page, context, errors } = await open();
  assert.equal(
    await page.evaluate(() => window.exploreHarness.manifestHasNotes()),
    false,
  );
  await startRoute(page, "rt-tech");
  assert.equal(
    await page.locator("[data-explore='explanation']").textContent(),
    "Sources feed one engine; apps read from it. Two optional detours explain the parts.",
  );
  await press(page, "next");
  assert.equal((await view(page)).scene, "s-arch");
  assert.equal(
    await page.locator("[data-explore='explanation']").textContent(),
    "The engine sits between the sources and every app.",
  );

  // DG-413: the flow is the story's navigator (target-21), over the bottom of the scene.
  await page.keyboard.press("m");
  await page.locator("[data-slot='explore-flow']").waitFor();
  const map = page.locator("[data-slot='explore-flow']");
  const row = (key) =>
    map
      .locator(`[data-slot='studio-scene-card'][data-scene-id='${key}']`)
      .first();
  assert.equal(await row("s-arch").getAttribute("aria-current"), "step");
  assert.equal(
    await row("s-arch").getAttribute("data-station-state"),
    "current",
  );
  assert.equal(
    await row("s-overview").getAttribute("data-station-state"),
    "visited",
  );
  assert.equal(await row("s-next").getAttribute("data-station-state"), "ahead");
  // Current, Visited and Not visited are read with each stop's name, not only drawn.
  const said = (key) =>
    map
      .locator(`.react-flow__node[data-id='${key}']`)
      .getAttribute("aria-label");
  assert.match(await said("s-arch"), /, current$/i);
  assert.match(await said("s-overview"), /, visited$/i);
  assert.doesNotMatch(await said("s-overview"), /not visited/i);
  assert.match(await said("s-next"), /, not visited$/i);
  assert.match(
    await map.locator("p.sr-only").first().textContent(),
    /not a secret/,
  );
  await page.keyboard.press("Escape");
  await idle(page);
  assert.equal((await view(page)).map, false);

  // 12. Revoke the architecture diagram while it is on screen.
  await page.evaluate(() => window.exploreHarness.revoke());
  await idle(page);
  assert.equal(
    await page.locator("[data-explore='scene-title']").textContent(),
    "Content unavailable",
  );
  const stage = await page
    .locator("[data-story-stage][data-scene='s-arch']")
    .innerText();
  assert.doesNotMatch(stage, /Architecture/);
  await page.keyboard.press("m");
  await map.waitFor();
  await idle(page);
  assert.match(await row("s-arch").innerText(), /Content unavailable/);
  assert.doesNotMatch(await map.innerText(), /\bArchitecture\b/);
  await page.keyboard.press("Escape");
  await press(page, "next");
  assert.equal(
    (await view(page)).scene,
    "s-security",
    "the route continues after a revocation",
  );

  const html = await page.content();
  assert.ok(!html.includes(NOTE_MARK), "no presenter note reached the DOM");
  assert.deepEqual(errors, []);
  await context.close();
});

// 9. Phone, both themes.
for (const theme of ["light", "dark"])
  await test(`phone 360 x 740 (${theme}): no sideways scroll, controls in reach, the stage fills the width`, async () => {
    const { page, context, errors } = await open({
      width: 360,
      height: 740,
      theme,
      touch: true,
    });
    await noHorizontalScroll(page, "opening");
    await page.locator("[data-explore='start']").tap();
    assert.notEqual((await view(page)).view, "opening", "a tap starts reading");
    await idle(page);
    await noHorizontalScroll(page, "scene");
    await press(page, "next");
    assert.equal((await view(page)).scene, "s-overview");
    // DG-412 (target-28): the reader has no full-screen viewer button; the stage itself takes
    // the phone's width, which is what the viewer was for. It stands inside the viewport.
    assert.equal(
      await page.locator("[data-explore='viewer-open']").count(),
      0,
      "no full-screen viewer button",
    );
    const box = await page.locator("[data-explore='stage']").boundingBox();
    assert.ok(
      box.x >= 0 && box.x + box.width <= 360 && box.width >= 360 - 24,
      `the stage fills the phone width: ${JSON.stringify(box)}`,
    );
    // Every visible control lies inside the viewport width and is at least 24 px, or, as WCAG
    // 2.5.8 allows, a 24 px circle on its centre meets no other control (the spacing exception
    // the hosted walk's storyExplorePhoneWalk applies; the route line's 20 px current station
    // passes by it).
    const outside = await page.evaluate(() => {
      const controls = [...document.querySelectorAll("button, a[href]")]
        .filter(
          (el) =>
            el.getClientRects().length &&
            getComputedStyle(el).visibility !== "hidden",
        )
        .map((el) => ({
          el: el.textContent?.trim() || el.getAttribute("aria-label"),
          r: el.getBoundingClientRect(),
        }))
        .filter(({ r }) => r.width > 0);
      const small = ({ r }) => r.width < 24 || r.height < 24;
      const centre = ({ r }) => [r.left + r.width / 2, r.top + r.height / 2];
      const toRect = ([x, y], { r }) =>
        Math.hypot(
          Math.max(r.left - x, 0, x - r.right),
          Math.max(r.top - y, 0, y - r.bottom),
        );
      const spaced = (c) =>
        controls.every((o) => {
          if (o === c) return true;
          const [x, y] = centre(c);
          if (!small(o)) return toRect([x, y], o) >= 12;
          const [u, v] = centre(o);
          return Math.hypot(x - u, y - v) >= 24;
        });
      return controls
        .filter(
          (c) => c.r.left < 0 || c.r.right > 360 || (small(c) && !spaced(c)),
        )
        .map(
          ({ el, r }) =>
            `${el} ${Math.round(r.left)}-${Math.round(r.right)} ${Math.round(r.width)}x${Math.round(r.height)}`,
        );
    });
    assert.deepEqual(outside, []);
    await page.keyboard.press("m");
    await page.locator("[data-slot='explore-flow']").waitFor();
    await noHorizontalScroll(page, "map");
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    await context.close();
  });

// 10. Keyboard only, recorded.
await test("keyboard only: default route, one detail and Return, map by key, Escape order and focus return", async () => {
  const { page, context, errors } = await open({
    video: true,
    width: 1280,
    height: 720,
  });
  // Tab reaches Start from the top of the page.
  let focused = null;
  for (let n = 0; n < 12 && focused !== "start"; n++) {
    await page.keyboard.press("Tab");
    focused = await page.evaluate(
      () => document.activeElement?.dataset.explore ?? null,
    );
  }
  assert.equal(focused, "start");
  await page.keyboard.press("Enter");
  await idle(page);
  assert.equal((await view(page)).scene, "s-open");
  assert.match((await view(page)).spoken, /1 of 9 on this route/);
  await page.keyboard.press("ArrowRight");
  await idle(page);
  assert.equal((await view(page)).scene, "s-overview");
  // One detail: the line under the scene names two detours, ArrowDown enters the first (no
  // menu to pick from: DG-412, target-22), ArrowUp returns.
  assert.equal(
    await page
      .locator("[data-explore='detours'] [data-explore='detour']")
      .count(),
    2,
  );
  await page.keyboard.press("ArrowDown");
  await idle(page);
  assert.equal((await view(page)).stack, 1);
  await page.keyboard.press("ArrowUp");
  await idle(page);
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-overview", 0],
  );
  // The map by key; Escape closes it.
  await page.keyboard.press("m");
  await page.locator("[data-slot='explore-flow']").waitFor();
  await page.keyboard.press("Escape");
  await idle(page);
  assert.equal((await view(page)).map, false);
  // The Map control reached by Tab opens it; Escape closes it and focus returns to the control.
  let onMap = false;
  for (let n = 0; n < 20 && !onMap; n++) {
    await page.keyboard.press("Tab");
    onMap = await page.evaluate(
      // DG-412: the Map control is the flow icon at the left of the line under the scene.
      () => document.activeElement?.dataset.explore === "flow",
    );
  }
  assert.ok(onMap, "Tab reaches the Map control");
  await page.keyboard.press("Enter");
  await page.locator("[data-slot='explore-flow']").waitFor();
  // DG-413: the flow is not a dialog; the next Tab reaches it, and its arrows move the story.
  await page.keyboard.press("Tab");
  assert.ok(
    await page.evaluate(() =>
      Boolean(document.activeElement?.closest("[data-slot='explore-flow']")),
    ),
    "Tab moves from the flow button into the flow",
  );
  const fromScene = (await view(page)).scene;
  await page.keyboard.press("ArrowRight");
  await idle(page);
  assert.notEqual(
    (await view(page)).scene,
    fromScene,
    "an arrow in the flow moves the story",
  );
  assert.equal((await view(page)).map, true, "the flow stays open");
  await page.keyboard.press("Escape");
  await idle(page);
  assert.equal((await view(page)).map, false);
  assert.equal(
    await page.evaluate(() => document.activeElement?.dataset.explore),
    "flow",
    "focus returns to the Map control",
  );
  for (let n = 0; n < 12; n++) {
    if (await endLine(page).count()) break;
    await page
      .locator("body")
      .focus()
      .catch(() => undefined);
    await page.keyboard.press("ArrowRight");
    await idle(page);
  }
  assert.equal((await view(page)).scene, "s-next");
  assert.ok(await endLine(page).count());
  // Home leads back to the opening.
  await page.keyboard.press("Home");
  await idle(page);
  assert.equal((await view(page)).view, "opening");
  assert.deepEqual(errors, []);
  const video = page.video();
  await context.close();
  if (video) await rename(await video.path(), `${out}keyboard-only.webm`);
  await rm(`${out}video/`, { recursive: true, force: true });
});

// 13. Timing on the 40-scene story.
await test("map on a long story: the current scene, or the section holding it, is in view when the map opens", async () => {
  // 12 steps end inside a (collapsed) section of the stress story, 20 on a plain route scene.
  for (const [width, height, steps] of [
    [1280, 800, 12],
    [1280, 800, 20],
    [390, 844, 12],
    [390, 844, 20],
  ]) {
    const tag = `${width} after ${steps}`;
    const { page, context, errors } = await open({
      width,
      height,
      query: "story=stress&long=1",
    });
    await page.locator("[data-explore='start']").click();
    await idle(page);
    for (let n = 0; n < steps; n++) await press(page, "next");
    const scene = (await view(page)).scene;
    // A route longer than the line scrolls inside it: no station lies over the pad (they took
    // its clicks), and the current station is in view on the line.
    const line = await page.evaluate(() => {
      const next = document.querySelector(
        "[data-slot='story-pad'] [data-pad='next']",
      );
      const r = next.getBoundingClientRect();
      const hit = document.elementFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2,
      );
      const box = document
        .querySelector("[data-explore='rail-line']")
        .getBoundingClientRect();
      const stop = document
        .querySelector("[data-explore='rail-stop'][aria-current='step']")
        .getBoundingClientRect();
      return {
        padFree: next.contains(hit),
        stopSeen: stop.left >= box.left && stop.right <= box.right,
      };
    });
    assert.ok(line.padFree, `${tag}: a station lies over the pad's Next`);
    assert.ok(line.stopSeen, `${tag}: the current station is out of view`);
    await page.keyboard.press("m");
    await page.locator("[data-slot='explore-flow']").waitFor();
    await idle(page);
    // DG-413: the navigator opens on the current scene's stop and keeps it inside the flow.
    const seen = await page.evaluate(() => {
      const map = document.querySelector("[data-slot='explore-flow']");
      const row = map.querySelector("[aria-current='step']");
      if (!row) return { found: false };
      const r = row.getBoundingClientRect();
      const b = map.getBoundingClientRect();
      return {
        found: true,
        scene: row.getAttribute("data-scene-id"),
        inside:
          r.left >= b.left &&
          r.right <= b.right &&
          r.top >= b.top &&
          r.bottom <= b.bottom,
      };
    });
    assert.ok(seen.found, `${tag}: the navigator marks the current scene`);
    // The navigator lays a section's scenes out as stops: inside a section, too, the stop marked
    // is the scene itself.
    assert.equal(seen.scene, scene, `${tag}: the current stop is the scene`);
    assert.ok(seen.inside, `${tag}: the current stop is in view`);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

await test("timing: study 8 budgets on the 40-scene story", async () => {
  const results = {};
  for (const [label, width, height, shellBudget] of [
    ["desktop", 1280, 800, 55],
    ["phone", 390, 844, 60],
  ]) {
    const { page, context, errors } = await open({
      width,
      height,
      query: "story=stress",
    });
    const shell = await page.evaluate(() => window.exploreHarness.shellMs());
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    const work = async () => {
      const { metrics } = await cdp.send("Performance.getMetrics");
      const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
      return (m.ScriptDuration + m.LayoutDuration) * 1000;
    };
    const timed = (fn) =>
      page.evaluate(async (body) => {
        const started = performance.now();
        await new Function(`return (${body})()`)();
        await window.exploreHarness.idle();
        return performance.now() - started;
      }, fn.toString());
    // DG-411 (RS-32 v2): there is no route to choose before Play. The redraw that the picker's
    // route switch stood for is now the Scenes tab drawing every scene once, and back to the
    // Routes tab drawing every route row; each is timed and held to the same 45 ms budget. Play
    // is then pressed on the "technical" route's own row.
    const tabSwitch = await timed(() =>
      document
        .querySelector("[data-board-tab='scenes']")
        .dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, button: 0 }),
        ),
    );
    assert.ok(
      await page.locator("[data-board-view='scenes']").count(),
      `${label}: the Scenes tab drew`,
    );
    const routeSwitch = await timed(() =>
      document
        .querySelector("[data-board-tab='routes']")
        .dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, button: 0 }),
        ),
    );
    assert.ok(
      await page.locator("[data-board-view='routes']").count(),
      `${label}: the Routes tab drew`,
    );
    const routeStart = await timed(() =>
      document
        .querySelector("[data-board-action='play'][data-route='technical']")
        .click(),
    );
    // Study 8 defines the 5 ms budget over warm actions ("script and layout of any action,
    // warm"). The first Continue in a tab also mounts the phone strip's "More" menu for the
    // first time (cold code, paid once per page): warm up with one Continue and Back, keep
    // that cold cost as information, and assert the budget on the warm loop.
    const coldBefore = await work();
    await timed(() =>
      document
        .querySelector("[data-slot='story-pad'] [data-pad='next']")
        .click(),
    );
    const coldAction = (await work()) - coldBefore;
    await timed(() =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
      ),
    );
    const switches = [];
    const actions = [];
    for (let n = 0; n < 8; n++) {
      const before = await work();
      switches.push(
        await timed(() =>
          document
            .querySelector("[data-slot='story-pad'] [data-pad='next']")
            .click(),
        ),
      );
      actions.push((await work()) - before);
    }
    const mapRender = await timed(() =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "m", bubbles: true }),
      ),
    );
    assert.ok(
      await page.locator("[data-slot='explore-flow']").count(),
      "map opened",
    );
    // `idle()` waits two frames (about 33 ms) after the step: subtract them from every timing.
    const frame = await page.evaluate(async () => {
      const t = performance.now();
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
      return performance.now() - t;
    });
    const less = (ms) => Math.max(0, ms - frame);
    results[label] = {
      shell: Math.round(shell),
      tabSwitch: Math.round(less(tabSwitch)),
      routeSwitch: Math.round(less(routeSwitch)),
      routeStart: Math.round(less(routeStart)),
      sceneSwitchMax: Math.round(less(Math.max(...switches))),
      mapRender: Math.round(less(mapRender)),
      actionWorkMax: Number(Math.max(...actions).toFixed(1)),
      coldFirstAction: Number(coldAction.toFixed(1)),
      idleFrames: Math.round(frame),
    };
    assert.ok(shell <= shellBudget, `${label} shell ${shell} ms`);
    assert.ok(less(tabSwitch) <= 45, `${label} scenes tab ${tabSwitch} ms`);
    assert.ok(
      less(routeSwitch) <= 45,
      `${label} route switch ${routeSwitch} ms`,
    );
    assert.ok(less(routeStart) <= 45, `${label} route start ${routeStart} ms`);
    assert.ok(
      less(Math.max(...switches)) <= 45,
      `${label} scene switch ${switches}`,
    );
    assert.ok(less(mapRender) <= 45, `${label} map render ${mapRender} ms`);
    assert.ok(
      Math.max(...actions) <= 5,
      `${label} script and layout ${actions}`,
    );
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(`# timing ${JSON.stringify(results)}`);
});

// Screenshots: opening, scene with choices, map, ending; light and dark; 1280 and 390.
await test("screenshots", async () => {
  for (const theme of ["light", "dark"])
    for (const [width, height] of [
      [1280, 800],
      [390, 844],
    ]) {
      const tag = `${theme}-${width}`;
      const { page, context } = await open({ width, height, theme });
      await shot(page, `opening-${tag}`);
      await page.locator("[data-explore='start']").click();
      await idle(page);
      await press(page, "next");
      await shot(page, `scene-choices-${tag}`);
      await page.keyboard.press("m");
      await page.locator("[data-slot='explore-flow']").waitFor();
      await idle(page);
      await shot(page, `map-${tag}`);
      await page.keyboard.press("Escape");
      for (let n = 0; n < 10 && !(await endLine(page).count()); n++)
        await press(page, "next");
      await endLine(page).scrollIntoViewIfNeeded();
      await shot(page, `ending-${tag}`);
      await context.close();

      const stress = await open({
        width,
        height,
        theme,
        query: "story=stress&long=1",
      });
      await noHorizontalScroll(stress.page, `stress opening ${tag}`);
      await shot(stress.page, `stress-opening-${tag}`);
      await stress.page.locator("[data-explore='start']").click();
      await idle(stress.page);
      for (let n = 0; n < 12; n++) await press(stress.page, "next");
      await noHorizontalScroll(stress.page, `stress scene ${tag}`);
      await shot(stress.page, `stress-scene-${tag}`);
      await stress.page.keyboard.press("m");
      await stress.page.locator("[data-slot='explore-flow']").waitFor();
      await idle(stress.page);
      await noHorizontalScroll(stress.page, `stress map ${tag}`);
      await shot(stress.page, `stress-map-${tag}`);
      await stress.context.close();
    }
  note(`screenshots in ${out}: ${(await readdir(out)).length} files`);
});

await browser.close();
await server.close();
if (failures) {
  console.log(`# ${failures} failed`);
  process.exit(1);
}
console.log("# all passed");
