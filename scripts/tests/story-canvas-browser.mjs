/**
 * DG-290a browser check: the diagram and illustration scene adapters in Chromium, hosted by the
 * real DG-289 controller and runtime (harness tests/story-player/canvas-harness/adapter.html),
 * served by a throwaway Vite server on port 5310 + the local testPortOffset (override with ATLAS_CANVAS_PORT). Writes
 * nothing outside its evidence folder (default .local/review/story/DG-290a/, ATLAS_EVIDENCE) unless
 * ATLAS_UPDATE_BASELINES=1, which rewrites the committed baselines.
 *
 * Criteria (planning/Roadmap/completed/DG-290-native-scene-adapters/item.md):
 *  1. diagram: the walkthrough steps are the beats; Continue advances one beat with that step's
 *     callouts; Continue at the last beat leaves the scene; Return after a detour restores camera
 *     and step; a deep link opens the beat with the step's own camera (never a restored one);
 *  2. panning, zooming and 20 story keys inside the canvas never change the URL's scene id;
 *     an arrow moves the story one step (DG-412: arrows move the story when a diagram has focus);
 *  3. the illustration scene does the same with its DG-174 steps;
 * 10. light and dark, 1280 and 390 px, loading / ready / placeholder: screenshots match the
 *     committed baselines (tests/story-player/canvas-harness/baselines/), and no element is
 *     clipped or off the viewport;
 * 11. the time a scene already loaded takes to become visible again, against RS-26 study 8's
 *     budgets (scene switch and beat: 45 ms key to second frame; reported, see below), and a
 *     scene whose pane stayed mounted is ready in the first frame after Back, same drawing and
 *     camera (asserted);
 * plus the compatibility half: with the scene prop off, the pane keeps its story bar, its
 * `&step` link and DG-18 present mode; with it on, the lens stays technical.
 *
 * Run: node scripts/tests/story-canvas-browser.mjs
 */
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import {
  CANVAS_SCENE_DOCUMENTS,
  CANVAS_SCENE_IDS as IDS,
} from "../../tests/fixtures/story-player/canvas-scenes.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_CANVAS_PORT ?? testPort(5310));
const out =
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.local/review/story/DG-290a/", import.meta.url));
const baselines = fileURLToPath(
  new URL(
    "../../tests/story-player/canvas-harness/baselines/",
    import.meta.url,
  ),
);
const updateBaselines = process.env.ATLAS_UPDATE_BASELINES === "1";
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
if (updateBaselines) await mkdir(baselines, { recursive: true });

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/canvas-harness/adapter.html"],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const harnessUrl = `${origin}/tests/story-player/canvas-harness/adapter.html`;

const browser = await chromium.launch();
const report = [];
const note = (line) => {
  report.push(line);
  console.log(`ok - ${line}`);
};

const DIAGRAM_STEPS = [
  ["Two ways in", 0],
  ["The app path", 1],
  ["The assistant path", 1],
  ["One engine answers", 1],
];
const ILLUSTRATION_STEPS = [
  ["Ask", 0],
  ["Search", 1],
  ["Prompt", 0],
  ["Answer", 1],
];

/** A harness page, its errors recorded. */
async function open({
  width = 1280,
  height = 720,
  theme = "light",
  query = "",
  hash = "",
  ready = true,
} = {}) {
  const page = await browser.newPage({
    viewport: { width, height },
    ...(width < 600 ? { hasTouch: true, isMobile: true } : {}),
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${harnessUrl}?theme=${theme}${query}${hash}`);
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 60000 });
  if (ready) await settled(page);
  return { page, errors };
}

const view = (page) => page.evaluate(() => window.storyHarness.view());
const idle = (page) => page.evaluate(() => window.storyHarness.idle());

/** The active scene drawn and its camera bridged (the loading overlay gone). */
async function settled(page) {
  await idle(page);
  await page.waitForFunction(
    () => {
      const v = window.storyHarness.view();
      const section = document.querySelector(
        `#stage > section[data-scene="${v.active}"]`,
      );
      if (!section || section.hidden) return false;
      if (section.querySelector(".story-placeholder")) return true;
      const view = section.querySelector('[data-slot="canvas-scene-view"]');
      return (
        view?.getAttribute("data-state") === "ready" &&
        section.querySelectorAll(".react-flow__node").length > 0
      );
    },
    null,
    { timeout: 30000 },
  );
  await idle(page);
  // The step camera's own fit tween (reduced motion is not set here) runs out.
  await page.waitForTimeout(700);
}

const press = async (page, key) => {
  await page.keyboard.press(key);
  await settled(page);
};
const click = async (page, op) => {
  await page.click(`[data-slot="harness-controls"] [data-op="${op}"]`);
  await settled(page);
};
const sceneOfHash = (hash) => hash.split("/")[2] ?? null;
const near = (a, b, tolerance = 1.5) =>
  a &&
  b &&
  Math.abs(a.x - b.x) <= tolerance &&
  Math.abs(a.y - b.y) <= tolerance &&
  Math.abs(a.zoom - b.zoom) <= 0.01;

/** Shows each step of the active scene, checking caption, pins and walkthrough. */
async function walkBeats(page, scene, steps, label) {
  for (let beat = 0; beat < steps.length; beat++) {
    const [title, callouts] = steps[beat];
    const v = await view(page);
    assert.equal(v.scene, scene, `${label} beat ${beat}: scene`);
    assert.equal(v.beat, beat, `${label}: controller beat`);
    assert.equal(v.adapterBeat, beat, `${label}: adapter beat`);
    assert.equal(v.walkIndex, beat, `${label}: walkthrough step = beat`);
    assert.equal(v.caption?.title, title, `${label} beat ${beat}: caption`);
    assert.equal(v.caption?.callouts.length, callouts, `${label}: callouts`);
    assert.equal(sceneOfHash(v.hash), scene, `${label}: hash scene`);
    const shown = await page.evaluate(() => ({
      title: document.querySelector('[data-slot="harness-step-title"]')
        ?.textContent,
      letters: [
        ...document.querySelectorAll('[data-slot="harness-callouts"] li'),
      ].map((li) => li.dataset.letter),
      pins: document.querySelectorAll(
        '#stage > section:not([hidden]) [data-slot="story-callout-pin"]',
      ).length,
    }));
    assert.equal(shown.title, title);
    assert.equal(shown.letters.length, callouts);
    if (scene === IDS.diagram) assert.equal(shown.pins, callouts, "pins");
    await page.screenshot({ path: join(out, `${label}-beat-${beat}.png`) });
    if (beat < steps.length - 1) await press(page, "ArrowRight");
  }
}

/**
 * The beat's framing: every node the step lights (its box with its label) and every story marker
 * and callout pin drawn on or beside a lit node sits inside the stage with `pad` px to spare.
 * Returns what does not, empty when the frame is right.
 */
const frameProblems = (page, pad = 8) =>
  page.evaluate((pad) => {
    const v = window.storyHarness.view();
    const lit = new Set(v.lit);
    // A scene's section, or (compat) the shipped pane filling the stage.
    const section =
      document.querySelector("#stage > section:not([hidden])") ??
      document.getElementById("stage");
    if (lit.size === 0) return [];
    const stage = document.getElementById("stage").getBoundingClientRect();
    const union = (els) => {
      let box = null;
      for (const el of els)
        for (const part of [el, ...el.querySelectorAll("*")]) {
          const r = part.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (getComputedStyle(part).visibility === "hidden") continue;
          box = box
            ? {
                left: Math.min(box.left, r.left),
                top: Math.min(box.top, r.top),
                right: Math.max(box.right, r.right),
                bottom: Math.max(box.bottom, r.bottom),
              }
            : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        }
      return box;
    };
    // A lit illustration frames the step's parts, not the whole figure; a lit node its box and label.
    const nodes = [...section.querySelectorAll(".react-flow__node")]
      .filter((el) => lit.has(el.dataset.id))
      .map((el) => {
        const parts = v.litParts?.[el.dataset.id];
        const shown = parts?.length
          ? [...el.querySelectorAll("[data-part]")].filter((p) =>
              parts.includes(p.getAttribute("data-part")),
            )
          : [el];
        return {
          name: parts?.length
            ? `parts ${parts.join("+")} of ${el.dataset.id}`
            : `node ${el.dataset.id}`,
          box: union(shown),
        };
      })
      .filter(({ box }) => box);
    const reach = 48;
    const nearLit = (r) =>
      nodes.some(
        ({ box }) =>
          r.right >= box.left - reach &&
          r.left <= box.right + reach &&
          r.bottom >= box.top - reach &&
          r.top <= box.bottom + reach,
      );
    const marks = [
      ...section.querySelectorAll(
        '[data-slot="story-node-marker"], [data-slot="edge-story-trigger"], [data-slot="story-callout-pin"]',
      ),
    ].flatMap((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return [];
      const pin = el.dataset.slot === "story-callout-pin";
      const current = el
        .getAttribute("aria-label")
        ?.startsWith(`Step ${v.walkIndex + 1}:`);
      return pin || current || nearLit(r)
        ? [{ name: `${el.dataset.slot} "${el.textContent.trim()}"`, box: r }]
        : [];
    });
    return [...nodes, ...marks].flatMap(({ name, box }) =>
      box.left < stage.left + pad ||
      box.top < stage.top + pad ||
      box.right > stage.right - pad ||
      box.bottom > stage.bottom - pad
        ? [
            `${name} [${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.right)},${Math.round(box.bottom)}] in stage [${Math.round(stage.left)},${Math.round(stage.top)},${Math.round(stage.right)},${Math.round(stage.bottom)}]`,
          ]
        : [],
    );
  }, pad);

// ── 1 + 3: beats, leaving, Return restores camera and beat, deep link does not ──────────────────
{
  const { page, errors } = await open();
  let v = await view(page);
  assert.equal(v.scene, IDS.diagram);
  assert.equal(v.focused, true, "the scene took focus on enter");
  assert.deepEqual(v.beatIds, ["st-ways", "st-app", "st-asst", "st-engine"]);
  assert.equal(v.lens.lens, "technical");
  const chromeless = await page.evaluate(() =>
    [
      "story-bar",
      "presentation-controls",
      "diagram-title",
      "diagram-legend",
      "canvas-navigation",
    ].filter((slot) => document.querySelector(`[data-slot="${slot}"]`)),
  );
  assert.deepEqual(chromeless, [], "the pane's own chrome is off in a scene");
  await walkBeats(page, IDS.diagram, DIAGRAM_STEPS, "diagram");
  await press(page, "ArrowRight");
  v = await view(page);
  assert.equal(v.scene, IDS.illustration, "Continue at the last beat leaves");
  assert.equal(v.beat, 0);
  note("diagram: four beats = four walkthrough steps, captions and pins match");
  await walkBeats(page, IDS.illustration, ILLUSTRATION_STEPS, "illustration");
  await press(page, "ArrowRight");
  v = await view(page);
  assert.equal(v.scene, IDS.restricted, "illustration: last beat leaves");
  note("illustration: four DG-174 beats, captions match, last beat leaves");

  for (const [scene, detourOp, steps, label] of [
    [IDS.diagram, "explore", DIAGRAM_STEPS, "diagram"],
    [IDS.illustration, "explore", ILLUSTRATION_STEPS, "illustration"],
  ]) {
    await page.evaluate(([s]) => window.storyHarness.goTo(s, 2), [scene]);
    await settled(page);
    v = await view(page);
    assert.equal(v.beat, 2);
    const framed = v.viewport;
    const linkHash = v.hash;
    assert.ok(framed, `${label}: camera bridged`);
    // Pan by dragging empty canvas, then zoom with the wheel.
    const box = await page
      .locator("#stage > section:not([hidden]) .react-flow__pane")
      .boundingBox();
    await page.mouse.move(box.x + 30, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 150, box.y + 110, { steps: 6 });
    await page.mouse.up();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -240);
    await settled(page);
    const moved = (await view(page)).viewport;
    assert.ok(!near(moved, framed), `${label}: the reader moved the camera`);
    await click(page, detourOp);
    v = await view(page);
    assert.notEqual(v.scene, scene, `${label}: explored`);
    await click(page, "return");
    v = await view(page);
    assert.equal(v.scene, scene);
    assert.equal(v.beat, 2, `${label}: Return restores the beat`);
    assert.equal(v.walkIndex, 2, `${label}: and the walkthrough step`);
    assert.ok(
      near(v.viewport, moved),
      `${label}: Return restores the camera ${JSON.stringify([v.viewport, moved])}`,
    );
    assert.equal(v.caption?.title, steps[2][0]);
    note(
      `${label}: Return after a detour restores beat 2 and the moved camera`,
    );
    // A deep link to the same beat: the step's own camera, not the moved one.
    await page.evaluate(() => window.storyHarness.goTo("sc-restricted", 0));
    await settled(page);
    await page.evaluate((hash) => (location.hash = hash), linkHash);
    await settled(page);
    v = await view(page);
    assert.equal(v.scene, scene);
    assert.equal(v.beat, 2);
    assert.ok(!near(v.viewport, moved), `${label}: no camera from a deep link`);
    assert.ok(
      near(v.viewport, framed, 2),
      `${label}: deep link frames the step ${JSON.stringify([v.viewport, framed])}`,
    );
    note(`${label}: a deep link to beat 2 frames the step, no restored camera`);
  }
  assert.deepEqual((await view(page)).errors, []);
  assert.deepEqual(errors, []);
  await page.close();
}

// ── 1: a story marker in the drawing moves the beat; Return restores that beat and camera ──────
// A node or part marker starts its step; an edge marker in a running story only pins its card.
{
  const { page, errors } = await open();
  await page.evaluate(
    (id) => window.storyHarness.goTo(id, 2),
    IDS.illustration,
  );
  await settled(page);
  const marker = page
    .locator(
      '#stage > section:not([hidden]) [data-slot="story-node-marker"][aria-label^="Step 4:"]',
    )
    .first();
  await marker.click();
  await settled(page);
  let v = await view(page);
  assert.equal(v.walkIndex, 3, "the marker moved the walkthrough");
  assert.equal(v.adapterBeat, 3, "the scene's beat follows the marker");
  assert.equal(
    v.beat,
    3,
    "the chrome heard the scene's beat through signals.beat",
  );
  assert.equal(v.caption?.title, ILLUSTRATION_STEPS[3][0]);
  assert.match(v.hash, /\/sc-illustration\/3$/, "the URL names beat 3");
  const framed = v.viewport;
  await click(page, "explore");
  assert.equal((await view(page)).scene, IDS.detour);
  await click(page, "return");
  await settled(page);
  v = await view(page);
  assert.equal(v.scene, IDS.illustration);
  assert.equal(v.beat, 3, "Return restores the marker's beat");
  assert.equal(v.walkIndex, 3);
  assert.equal(v.caption?.title, ILLUSTRATION_STEPS[3][0]);
  assert.ok(
    near(v.viewport, framed),
    `Return restores the camera ${JSON.stringify([v.viewport, framed])}`,
  );
  await press(page, "ArrowRight");
  assert.notEqual(
    (await view(page)).scene,
    IDS.illustration,
    "Continue from the adopted last beat leaves the scene",
  );
  assert.deepEqual(errors, []);
  note(
    "illustration: the step 4 marker moves beat 2 to 3; Return after a detour restores beat 3 and camera",
  );
  await page.close();
}

// ── 1: on focus after leaving, the scene opens at its entry beat (no goTo, no restore) ─────────
{
  const { page } = await open();
  await press(page, "ArrowRight");
  await press(page, "ArrowRight");
  assert.equal((await view(page)).beat, 2);
  await page.evaluate(() => window.storyHarness.goTo("sc-illustration", 0));
  await settled(page);
  await press(page, "ArrowLeft");
  let v = await view(page);
  assert.equal(v.scene, IDS.diagram);
  note(`Back from the illustration lands on the diagram at beat ${v.beat}`);
  await page.evaluate(() => window.storyHarness.goTo("sc-diagram", 0));
  await settled(page);
  v = await view(page);
  assert.equal(v.beat, 0);
  assert.equal(v.walkIndex, 0, "jump: the entry beat");
  await page.close();
}

// ── 2: pan, zoom and 20 story keys inside the canvas keep the scene in the URL ─────────────────
for (const width of [1280, 390]) {
  const { page, errors } = await open({
    width,
    height: width < 600 ? 844 : 720,
  });
  await press(page, "ArrowRight");
  const before = await view(page);
  assert.equal(before.beat, 1);
  const box = await page
    .locator("#stage > section:not([hidden]) .react-flow__pane")
    .boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 90, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -300);
  // Pinch on a trackpad or phone reaches the canvas as a ctrl-wheel.
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await idle(page);
  const zoomed = (await view(page)).viewport;
  assert.ok(zoomed.zoom > before.viewport.zoom, "the canvas zoomed");
  // Focus a node: focus inside the drawing belongs to the canvas.
  await page.evaluate(() =>
    document
      .querySelector("#stage > section:not([hidden]) .react-flow__node")
      ?.focus(),
  );
  assert.equal((await view(page)).focusOwner, "canvas");
  const logged = (await view(page)).keys.length;
  // DG-412 (owner, 2026-11-22): the four arrows move the story also when a diagram has the
  // focus, so the 20 presses are the story's other keys, which a focused drawing keeps.
  const keys = [" ", "Home", "j", "m"];
  for (let i = 0; i < 20; i++) await page.keyboard.press(keys[i % 4]);
  await idle(page);
  const after = await view(page);
  assert.equal(after.scene, IDS.diagram);
  assert.equal(after.beat, 1);
  assert.equal(after.walkIndex, 1, "no walkthrough step moved");
  for (const hash of [after.hash, ...after.hashes])
    assert.equal(sceneOfHash(hash), IDS.diagram, `hash ${hash}`);
  assert.ok(!/[&?]step=/.test(after.hash), "no &step in a scene's URL");
  assert.equal(
    after.keys.slice(logged).filter((k) => !k.endsWith(":none")).length,
    0,
    `the canvas kept every story key: ${after.keys.slice(logged).join(" ")} (focus ${after.focusOwner})`,
  );
  // An arrow from inside the drawing moves the story exactly one step, in the same scene.
  await press(page, "ArrowRight");
  const stepped = await view(page);
  assert.equal(stepped.scene, IDS.diagram, "an arrow keeps the scene");
  assert.equal(stepped.beat, 2, "an arrow moves one beat");
  assert.equal(stepped.walkIndex, 2, "and one walkthrough step");
  assert.equal(sceneOfHash(stepped.hash), IDS.diagram);
  assert.ok(!/[&?]step=/.test(stepped.hash), "no &step in a scene's URL");
  assert.deepEqual(errors, []);
  note(
    `${width} px: pan, wheel, pinch zoom ${before.viewport.zoom.toFixed(2)} to ${zoomed.zoom.toFixed(2)} and 20 story keys: scene ${after.scene}, beat ${after.beat}; one arrow: beat ${stepped.beat}`,
  );
  await page.close();
}

// ── compatibility: the scene prop off ───────────────────────────────────────────────────────────
{
  const own = `#m/doc/${CANVAS_SCENE_DOCUMENTS.diagram}&step=2`;
  const { page, errors } = await open({
    query: "&compat=pane",
    hash: own,
    ready: false,
  });
  await page.waitForSelector('[data-slot="story-bar"]', { timeout: 30000 });
  let c = await page.evaluate(() => window.storyHarness.compat());
  assert.equal(c.scene, false);
  assert.equal(c.storyBar, true, "the walkthrough's own controls");
  assert.equal(c.index, 1, "&step=2 opens step 2");
  await page.evaluate(() => window.storyHarness.go(2));
  await page.waitForFunction(() => location.hash.endsWith("&step=3"));
  note(
    "prop off: story bar shown, &step=2 opens step 2, a step writes &step=3",
  );
  assert.deepEqual(errors, []);
  await page.close();
  const present = await open({
    query: "&compat=present",
    // DG-18: presentation mode lives in the URL.
    hash: `${own}&present`,
    ready: false,
  });
  await present.page.waitForSelector('[data-slot="presentation-controls"]', {
    timeout: 30000,
  });
  c = await present.page.evaluate(() => window.storyHarness.compat());
  assert.equal(c.presentation, true, "DG-18 present mode keeps its controls");
  assert.equal(c.storyBar, true);
  assert.equal(c.index, 1);
  note("prop off, presenting: present controls and story bar, &step honoured");
  await present.page.close();
}

// ── 10: screenshots against baselines, nothing clipped or off the viewport ──────────────────────
/**
 * Elements of the chrome and the scene that are drawn but clipped or outside the viewport. Of the
 * drawing, the nodes the step lights must sit inside the stage: the step camera frames them, so
 * the rest of a larger drawing may lie beyond the stage's edge by design.
 */
const clipped = (page) =>
  page.evaluate(() => {
    const lit = new Set(window.storyHarness.view().lit);
    const selectors = [
      '[data-slot="harness-controls"] button',
      '[data-slot="harness-caption"] p, [data-slot="harness-caption"] li',
      '[data-slot="canvas-scene-loading"] *',
      ".story-placeholder, .story-placeholder *",
      "#stage > section:not([hidden]) .react-flow__node",
    ];
    const isNode = (el) => el.classList.contains("react-flow__node");
    const out = [];
    const stage = document.getElementById("stage").getBoundingClientRect();
    for (const el of document.querySelectorAll(selectors.join(","))) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      if (el.closest("[hidden]")) continue;
      if (isNode(el) && !lit.has(el.dataset.id)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const name = `${el.tagName.toLowerCase()}${el.dataset.slot ? `[${el.dataset.slot}]` : ""} "${(el.textContent ?? "").trim().slice(0, 30)}"`;
      const box = isNode(el)
        ? stage
        : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      if (
        r.left < box.left - 1 ||
        r.top < box.top - 1 ||
        r.right > box.right + 1 ||
        r.bottom > box.bottom + 1
      )
        out.push(`${name} outside`);
      if (
        el.scrollWidth > el.clientWidth + 1 &&
        ["hidden", "clip"].includes(style.overflowX)
      )
        out.push(`${name} clipped`);
    }
    return out;
  });

/**
 * A lit illustration part's title, in the scene: each `<text>` of a lit part that has a box (a
 * card, a label pill) is in the DOM, inside that box, and painted there: its own rectangle in a
 * screenshot holds ink, not only the box's fill (Chrome once kept the scaled SVG font of an
 * earlier camera step and drew the title elsewhere, or not at all). Returns what is wrong.
 */
/** The fixture's cards (tests/fixtures/story-player/scene-illustration.yaml) and their titles. */
const CARD_TITLES = {
  retriever: "Retriever",
  model: "Language model",
  documents: "Documents",
  answer: "Answer",
};
async function titleProblems(page) {
  const titles = await page.evaluate((cards) => {
    const v = window.storyHarness.view();
    const section = document.querySelector("#stage > section:not([hidden])");
    const out = [];
    for (const node of section.querySelectorAll(".react-flow__node")) {
      for (const part of v.litParts?.[node.dataset.id] ?? []) {
        const el = node.querySelector(`[data-part="${CSS.escape(part)}"]`);
        if (!el) {
          out.push({ name: part, problem: "not drawn" });
          continue;
        }
        const own = (sel) =>
          [...el.querySelectorAll(sel)].filter(
            (x) =>
              x.closest("[data-part]") === el && !x.closest("foreignObject"),
          );
        const box = own("rect")
          .map((r) => r.getBoundingClientRect())
          .sort((a, b) => b.width * b.height - a.width * a.height)[0];
        if (!box) continue;
        const texts = own("text").filter((t) => t.textContent.trim());
        const title = cards[part];
        if (title && !texts.some((t) => t.textContent.trim() === title))
          out.push({ name: part, problem: `no title "${title}"` });
        for (const t of texts) {
          const r = t.getBoundingClientRect();
          const name = `${part} "${t.textContent.trim()}"`;
          if (
            r.left < box.left - 1 ||
            r.right > box.right + 1 ||
            r.top < box.top - 1 ||
            r.bottom > box.bottom + 1
          )
            out.push({ name, problem: "outside its box" });
          else
            out.push({
              name,
              clip: { x: r.left, y: r.top, width: r.width, height: r.height },
            });
        }
      }
    }
    return out;
  }, CARD_TITLES);
  const problems = titles
    .filter((t) => t.problem)
    .map((t) => `${t.name}: ${t.problem}`);
  for (const { name, clip } of titles.filter((t) => t.clip)) {
    const png = await page.screenshot({ clip });
    const ink = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = `data:image/png;base64,${src}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      // The box's fill is the commonest colour in the title's rectangle; ink is what differs.
      const count = new Map();
      for (let i = 0; i < d.length; i += 4) {
        const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
        count.set(k, (count.get(k) ?? 0) + 1);
      }
      const fill = [...count].sort((a, b) => b[1] - a[1])[0][0];
      let ink = 0;
      for (let i = 0; i < d.length; i += 4)
        if (
          Math.abs(d[i] - ((fill >> 16) & 255)) +
            Math.abs(d[i + 1] - ((fill >> 8) & 255)) +
            Math.abs(d[i + 2] - (fill & 255)) >
          96
        )
          ink++;
      return ink / (d.length / 4);
    }, png.toString("base64"));
    if (ink < 0.05)
      problems.push(`${name}: not painted (ink ${ink.toFixed(3)})`);
  }
  return problems;
}

/** Fraction of pixels that differ by more than 24 in any channel (drawn in the page). */
async function diff(page, a, b) {
  return page.evaluate(
    async ([a, b]) => {
      const load = (src) =>
        new Promise((done, fail) => {
          const img = new Image();
          img.onload = () => done(img);
          img.onerror = fail;
          img.src = `data:image/png;base64,${src}`;
        });
      const [x, y] = await Promise.all([load(a), load(b)]);
      if (x.width !== y.width || x.height !== y.height) return 1;
      const read = (img) => {
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, c.width, c.height).data;
      };
      const p = read(x);
      const q = read(y);
      let bad = 0;
      for (let i = 0; i < p.length; i += 4)
        if (
          Math.abs(p[i] - q[i]) > 24 ||
          Math.abs(p[i + 1] - q[i + 1]) > 24 ||
          Math.abs(p[i + 2] - q[i + 2]) > 24
        )
          bad++;
      return bad / (p.length / 4);
    },
    [a.toString("base64"), b.toString("base64")],
  );
}

const MAX_DIFF = 0.01;
for (const theme of ["light", "dark"])
  for (const width of [1280, 390]) {
    const height = width < 600 ? 844 : 720;
    for (const state of ["loading", "ready", "placeholder"]) {
      const { page, errors } = await open({
        width,
        height,
        theme,
        query: state === "loading" ? "&hold=1" : "",
        ready: false,
      });
      if (state === "loading") {
        await page.waitForSelector('[data-slot="canvas-scene-loading"]');
        await idle(page);
        const v = await view(page);
        assert.equal(v.sceneState, "loading");
      } else {
        await settled(page);
        if (state === "placeholder") {
          await page.evaluate(() =>
            window.storyHarness.goTo("sc-restricted", 0),
          );
          await settled(page);
          await page.waitForSelector(
            "#stage > section:not([hidden]) .story-placeholder",
          );
        } else {
          const v = await view(page);
          assert.equal(v.sceneState, "ready");
          // Phone: the drawing fits the stage, the strip is a counter.
          if (width < 600) {
            const detail = await page.isVisible(
              '[data-slot="harness-caption-detail"]',
            );
            assert.equal(detail, false, "phone: beat strip is a counter");
          }
        }
      }
      // The caret and focus ring are not part of the picture.
      await page.evaluate(() => document.activeElement?.blur?.());
      await idle(page);
      const name = `${state}-${theme}-${width}`;
      const problems = await clipped(page);
      assert.deepEqual(problems, [], `${name}: clipped or off the viewport`);
      const shot = await page.screenshot();
      await writeFile(join(out, `${name}.png`), shot);
      const baseline = `${baselines}${name}.png`;
      if (updateBaselines) await writeFile(baseline, shot);
      else {
        assert.ok(existsSync(baseline), `${name}: no committed baseline`);
        const share = await diff(page, shot, await readFile(baseline));
        assert.ok(
          share <= MAX_DIFF,
          `${name}: ${(share * 100).toFixed(2)} % of pixels differ from the baseline`,
        );
      }
      assert.deepEqual(errors, [], name);
      await page.close();
    }
    note(
      `${theme} ${width} px: loading, ready, placeholder match, none clipped`,
    );
  }

// ── 10: every beat framed at desktop and phone; the scene beside shipped Present mode ───────────
/** Two screenshots side by side on one white sheet, drawn in the page. */
const sideBySide = (page, a, b) =>
  page
    .evaluate(
      async ([a, b]) => {
        const load = (src) =>
          new Promise((done, fail) => {
            const img = new Image();
            img.onload = () => done(img);
            img.onerror = fail;
            img.src = `data:image/png;base64,${src}`;
          });
        const [x, y] = await Promise.all([load(a), load(b)]);
        const c = document.createElement("canvas");
        c.width = x.width + y.width + 24;
        c.height = Math.max(x.height, y.height);
        const g = c.getContext("2d");
        g.fillStyle = "#ff00ff";
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(x, 0, 0);
        g.drawImage(y, x.width + 24, 0);
        return c.toDataURL("image/png").split(",")[1];
      },
      [a.toString("base64"), b.toString("base64")],
    )
    .then((data) => Buffer.from(data, "base64"));

for (const theme of ["light", "dark"])
  for (const width of [1280, 390]) {
    const height = width < 600 ? 844 : 720;
    for (const [kind, id, steps] of [
      ["diagram", IDS.diagram, DIAGRAM_STEPS],
      ["illustration", IDS.illustration, ILLUSTRATION_STEPS],
    ]) {
      const { page, errors } = await open({ width, height, theme });
      const scene = page.locator("#stage > section:not([hidden])");
      const shots = [];
      const found = [];
      for (let beat = 0; beat < steps.length; beat++) {
        await page.evaluate(
          ([id, beat]) => window.storyHarness.goTo(id, beat),
          [id, beat],
        );
        await settled(page);
        await page.evaluate(() => document.activeElement?.blur?.());
        found[beat] = await frameProblems(page);
        if (kind === "illustration")
          assert.deepEqual(
            await titleProblems(page),
            [],
            `${theme} ${width} illustration beat ${beat}: the lit parts' titles in the scene`,
          );
        shots[beat] = await scene.screenshot();
      }
      assert.deepEqual(errors, []);
      await page.close();
      // The same walkthrough step in the shipped pane's Present mode (no scene): the scene frames
      // every lit node, part and marker that Present mode frames, and draws them alike.
      for (let beat = 0; beat < steps.length; beat++) {
        const present = await open({
          width,
          height,
          theme,
          query: `&compat=present&doc=${kind}`,
          hash: `#m/doc/${CANVAS_SCENE_DOCUMENTS[kind]}&step=${beat + 1}&present`,
          ready: false,
        });
        await present.page.waitForSelector(
          '[data-slot="presentation-controls"]',
          { timeout: 30000 },
        );
        await present.page.waitForTimeout(900);
        await present.page.evaluate(() => document.activeElement?.blur?.());
        const shipped = await frameProblems(present.page);
        const what = (list) => list.map((p) => p.split(" [")[0]);
        const worse = what(found[beat]).filter(
          (p) => !what(shipped).includes(p),
        );
        assert.deepEqual(
          worse,
          [],
          `${theme} ${width} ${kind} beat ${beat}: outside the stage in the scene only (scene ${JSON.stringify(found[beat])}, Present ${JSON.stringify(shipped)})`,
        );
        if (found[beat].length)
          note(
            `  ${theme} ${width} ${kind} beat ${beat}: as in Present mode, ${what(found[beat]).join(", ")} outside the stage`,
          );
        const drawn = await present.page
          .locator(".react-flow")
          .first()
          .screenshot();
        await writeFile(
          join(out, `compare-${kind}-${theme}-${width}-beat-${beat}.png`),
          await sideBySide(present.page, shots[beat], drawn),
        );
        await present.page.close();
      }
    }
    note(
      `${theme} ${width} px: every beat frames its lit nodes and markers; compare-* written`,
    );
  }

// ── 11: a loaded scene becoming visible again, and a beat, key to second frame ──────────────────
{
  const { page } = await open();
  /**
   * Clicks the control `op` and times, on animation frames as study 8 does, from the click to
   * the second frame after the target is drawn: the controller at `scene`/`beat`, the walkthrough
   * on that step and the scene's pane ready with its nodes. `script` is the click's own
   * synchronous work.
   */
  const time = (op, scene, beat) =>
    page.evaluate(
      async ([op, scene, beat]) => {
        const frame = () => new Promise((done) => requestAnimationFrame(done));
        const start = performance.now();
        document
          .querySelector(`[data-slot="harness-controls"] [data-op="${op}"]`)
          .click();
        const script = performance.now() - start;
        let frames = 0;
        for (;;) {
          await frame();
          frames++;
          const v = window.storyHarness.view();
          const section = document.querySelector(
            `#stage > section[data-scene="${scene}"]`,
          );
          const drawn =
            v.active === scene &&
            v.beat === beat &&
            v.walkIndex === beat &&
            section &&
            !section.hidden &&
            section
              .querySelector('[data-slot="canvas-scene-view"]')
              ?.getAttribute("data-state") === "ready" &&
            section.querySelectorAll(".react-flow__node").length > 0;
          if (drawn) break;
          if (performance.now() - start > 5000) return { total: NaN, script };
        }
        await frame();
        return { total: performance.now() - start, script, frames };
      },
      [op, scene, beat],
    );
  const runs = { beat: [], back: [], return: [] };
  for (let i = 0; i < 7; i++) {
    await page.evaluate(() => window.storyHarness.goTo("sc-diagram", 0));
    await settled(page);
    runs.beat.push(await time("continue", "sc-diagram", 1));
    await settled(page);
    await page.evaluate(() => window.storyHarness.goTo("sc-diagram", 3));
    await settled(page);
    await click(page, "continue");
    runs.back.push(await time("back", "sc-diagram", 3));
    await settled(page);
    await click(page, "explore");
    runs.return.push(await time("return", "sc-diagram", 3));
    await settled(page);
  }
  const stats = (xs) => {
    const pick = (key) => {
      const s = xs.map((x) => x[key]).sort((a, b) => a - b);
      return `median ${s[Math.floor(s.length / 2)].toFixed(1)}, worst ${s[s.length - 1].toFixed(1)}`;
    };
    return `${pick("total")} ms (click script ${pick("script")} ms)`;
  };
  for (const [name, xs] of Object.entries(runs))
    assert.ok(
      xs.every((x) => Number.isFinite(x.total)),
      `${name}: drawn within 5 s`,
    );
  note(
    `criterion 11 (study 8 budget 45 ms, key to second frame): beat ${stats(runs.beat)}; back to the diagram from the illustration ${stats(runs.back)}; Return from the aside ${stats(runs.return)}`,
  );

  // A scene whose pane is still mounted and laid out (it kept the one live canvas: its neighbour
  // is not a canvas scene) is drawn in the first frame after Back, with the camera it was left
  // with and the same React Flow element: no remount, no layout, no camera handoff waited for.
  const shown = (scene) =>
    page.evaluate((scene) => {
      const section = document.querySelector(
        `#stage > section[data-scene="${scene}"]`,
      );
      const flow = section?.querySelector(".react-flow");
      return {
        flow: flow?.dataset.timingProbe ?? null,
        camera:
          section?.querySelector(".react-flow__viewport")?.style.transform ??
          null,
      };
    }, scene);
  const reshown = [];
  for (let i = 0; i < 7; i++) {
    await page.evaluate(() => window.storyHarness.goTo("sc-illustration", 3));
    await settled(page);
    await click(page, "continue");
    assert.equal(
      await page.evaluate(() => window.storyHarness.view().active),
      IDS.restricted,
      "Continue at the illustration's last beat leaves for the placeholder",
    );
    await page.evaluate(() => {
      const flow = document.querySelector(
        '#stage > section[data-scene="sc-illustration"] .react-flow',
      );
      if (flow) flow.dataset.timingProbe = "kept";
    });
    const left = await shown("sc-illustration");
    assert.equal(
      left.flow,
      "kept",
      "the illustration keeps its drawn pane while the placeholder shows",
    );
    const run = await time("back", "sc-illustration", 3);
    const back = await shown("sc-illustration");
    assert.equal(
      run.frames,
      1,
      `an already-drawn scene shown again is ready in the first frame (took ${run.frames})`,
    );
    assert.equal(
      back.flow,
      "kept",
      "the same drawing comes back, not a remount",
    );
    assert.equal(back.camera, left.camera, "with the camera it was left with");
    reshown.push(run);
    await settled(page);
  }
  note(
    `criterion 11, pane kept (back to the illustration from a placeholder): ready in frame 1, ${stats(reshown)}`,
  );
  await page.close();
}

await browser.close();
await server.close();
await writeFile(join(out, "report.txt"), `${report.join("\n")}\n`);
console.log(`evidence: ${out}`);
