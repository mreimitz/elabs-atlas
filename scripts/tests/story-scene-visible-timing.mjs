/**
 * DG-290 criterion 11: the time for an already-loaded native scene to become visible again,
 * measured in Chromium the way RS-26 study 8 measures a warm scene switch (from the input to the
 * second animation frame after the scene is drawn), and compared with study 8's budgets: 45 ms
 * for a warm scene switch between any pair of types, 5 ms for the script of one action
 * (planning/Research/RS-26-story-platform-investigations/notes/2026-11-06-study-8-large-story-budgets.md).
 *
 * Every native kind is covered on its own harness, hosted by the real DG-289 controller and scene
 * runtime: image, document excerpt, demo and video on the media harness
 * (tests/story-player/media-harness/), diagram and illustration on the canvas harness
 * (tests/story-player/canvas-harness/adapter.html). For each kind and each of 7 runs it:
 * - opens the scene and lets it draw, then steps to its neighbour;
 * - asserts the runtime still holds the scene mounted (it is warm, not re-read);
 * - steps back and times the step: `total` from the call to the second frame after the scene's
 *   container is shown and its stage is no longer loading, `script` the step's own synchronous
 *   work;
 * - asserts the scene's own drawn element is the same node as before (kept, not rebuilt) and, on
 *   the media harness, that stepping back read nothing (no request at all).
 * Three categories (owner decision 2026-11-07):
 * - warm switch: the media kinds, 45 ms;
 * - canvas after non-canvas: the diagram and the illustration coming back after the restricted
 *   placeholder (the diagram on the harness's `route=placeholder-after-diagram`), 45 ms; their
 *   React Flow pane must be the same element, too;
 * - canvas switch: straight from one drawn canvas scene to the other, where the one live canvas
 *   draws the pane again; `CANVAS_SWITCH_BUDGET`, reported as "budget not derived yet" while null.
 * It then asserts every checked category's worst run against its budget and the 5 ms script
 * budget (study 8 set them from its worst warm run plus 25 %, so a median within them proves
 * nothing about the worst case), prints the medians beside the worst runs, and writes both, with
 * the 1-minute load average read before each harness context, to the evidence folder (default
 * `.local/review/story/DG-290-close`, override with ATLAS_EVIDENCE). The exit code follows the checked
 * categories only.
 *
 * `--derive` runs only the canvas switch category and prints its worst warm run plus 25 %,
 * rounded up to the next 5 ms, the value for `CANVAS_SWITCH_BUDGET`. It refuses (exit 2) when the
 * 1-minute load average is above 12, at the start or before its harness opens. Needs no database and no `pnpm dev`: a throwaway Vite server on 127.0.0.1:5331
 * (ATLAS_TIMING_PORT) serves both harnesses; every request leaving the page's origin is aborted.
 *
 * Run: node scripts/tests/story-scene-visible-timing.mjs [--derive]
 */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { loadavg } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_TIMING_PORT ?? testPort(5331));
const out =
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(
    new URL("../../.local/review/story/DG-290-close/", import.meta.url),
  );
await mkdir(out, { recursive: true });

/** Study 8: warm scene switch, key to second frame, any pair of types; one action's script. */
const BUDGET = { total: 45, script: 5 };
/**
 * Owner decision 2026-11-07: a switch straight from one drawn canvas scene to another (the pane
 * is drawn again: one live canvas) has its own budget, derived by `--derive` as study 8 derived
 * the others (worst warm run at a 1-minute load average of 12 or less, plus 25 %, rounded up to
 * the next 5 ms). Null until then: those runs are reported, not checked. Derived 2026-11-07 at a
 * 1-minute load average of 10.7: worst warm run 80.5 ms (diagram from the illustration), so 105.
 * A canvas scene coming back after a non-canvas scene keeps the 45 ms budget. The 5 ms script
 * budget applies to both.
 */
const CANVAS_SWITCH_BUDGET = 105;
const RUNS = 7;
/** Study 8 measured under a 1-minute load average of 6 to 12; `--derive` refuses above it. */
const DERIVE_MAX_LOAD = 12;
const derive = process.argv.includes("--derive");
if (derive && loadavg()[0] > DERIVE_MAX_LOAD) {
  console.error(
    `--derive refused: the 1-minute load average is ${loadavg()[0].toFixed(1)}, above ${DERIVE_MAX_LOAD}. A budget is derived only on a quiet machine, as study 8 was; run it again when the load is ${DERIVE_MAX_LOAD} or less.`,
  );
  process.exit(2);
}

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  optimizeDeps: {
    noDiscovery: false,
    entries: [
      "tests/story-player/media-harness/index.html",
      "tests/story-player/canvas-harness/adapter.html",
    ],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const picture = await readFile(ORGANIZATION_PACK.files["brand.favicon"]);

const browser = await chromium.launch();
const results = [];
/** The 1-minute load average read before each harness context opened, by harness. */
const loads = {};

/** A page whose requests outside its own origin are aborted, with every request recorded. */
async function open(url, harness) {
  loads[harness] = loadavg()[0];
  console.log(
    `${harness} harness: 1-minute load average ${loads[harness].toFixed(1)}`,
  );
  if (derive && loads[harness] > DERIVE_MAX_LOAD) {
    console.error(
      `--derive stopped: the 1-minute load average rose to ${loads[harness].toFixed(1)}, above ${DERIVE_MAX_LOAD}, before the ${harness} harness opened; nothing was derived.`,
    );
    await browser.close();
    await server.close();
    process.exit(2);
  }
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });
  const page = await context.newPage();
  const requests = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  context.on("request", (request) => requests.push(request.url()));
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin)) return route.abort();
    if (url.includes("/api/v1/link-info?")) {
      const target = new URL(new URL(url).searchParams.get("url"));
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          url: target.href,
          domain: target.hostname,
          title: null,
          frameable: true,
        }),
      });
    }
    if (/\/api\/v1\/assets\/[^/]+\/content\?/.test(url))
      return route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: picture,
      });
    return route.continue();
  });
  // Every run starts a dev server with an empty dependency cache, so the first load transforms
  // the harness's whole module graph (about 690 modules for the media harness since it shows
  // presenter previews and scene pictures: 76 s at a load average of 4). Nothing is timed until
  // the harness is ready, so the load gets its own generous bound.
  await page.goto(url, { timeout: 180000 });
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 60000 });
  return { context, page, requests, errors };
}

const sorted = (xs) => [...xs].sort((a, b) => a - b);
const median = (xs) => sorted(xs)[Math.floor(xs.length / 2)];
const worst = (xs) => sorted(xs)[xs.length - 1];

function record(kind, category, runs) {
  for (const run of runs)
    assert.ok(Number.isFinite(run.total), `${kind}: drawn again within 5 s`);
  const total = runs.map((r) => r.total);
  const script = runs.map((r) => r.script);
  results.push({
    kind,
    category,
    total: { median: median(total), worst: worst(total) },
    script: { median: median(script), worst: worst(script) },
    runs: runs.map(({ total, script, frames, longest, paneKept }) => ({
      total,
      script,
      frames,
      longest,
      ...(paneKept === undefined ? {} : { paneKept }),
    })),
  });
  const frames = median(runs.map((r) => r.frames));
  const longest = median(runs.map((r) => r.longest));
  console.log(
    `ok - ${kind} (${category}${runs.some((r) => r.paneKept === false) ? ", pane drawn again" : ""}): ${frames} frames to drawn, longest frame ${longest.toFixed(1)} ms (medians); total median ${median(total).toFixed(1)} ms, worst ${worst(total).toFixed(1)} ms; script median ${median(script).toFixed(2)} ms, worst ${worst(script).toFixed(2)} ms`,
  );
}

// ── Image, excerpt, demo, video on the media harness ──────────────────────────────────────

if (!derive) {
  const { context, page, requests, errors } = await open(
    `${origin}/tests/story-player/media-harness/index.html`,
    "media",
  );
  /**
   * The scene's container shown and its stage drawn past loading (a scene without `show`, the
   * neighbour after the video, draws the placeholder instead of a stage).
   */
  const drawn = (key) =>
    page.waitForFunction(
      (key) => {
        if (
          document.querySelector(
            `section[data-container="${key}"] .story-placeholder`,
          )
        )
          return window.mediaHarness.state().node === key;
        const section = document.querySelector(
          `section[data-container="${key}"]`,
        );
        const stage = section?.querySelector('[data-slot="scene-stage"]');
        return (
          window.mediaHarness.state().node === key &&
          section &&
          !section.hidden &&
          stage &&
          stage.getAttribute("data-state") !== "loading"
        );
      },
      key,
      { timeout: 30000 },
    );
  for (const [kind, key] of [
    ["image", "picture"],
    ["excerpt", "excerpt"],
    ["demo", "demo"],
    ["video", "video"],
  ]) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      await page.evaluate((key) => window.mediaHarness.jump(key), key);
      await drawn(key);
      await page.evaluate(() => window.mediaHarness.next());
      const away = await page.evaluate(() => window.mediaHarness.state().node);
      assert.notEqual(away, key, `${kind}: Next leaves the scene`);
      await drawn(away);
      const mounted = await page.evaluate(() => window.mediaHarness.mounted());
      assert.ok(
        mounted.includes(key),
        `${kind}: the runtime keeps the scene mounted after leaving it (${mounted.join(", ")})`,
      );
      await page.evaluate((key) => {
        document.querySelector(
          `section[data-container="${key}"] [data-slot="scene-stage"]`,
        ).dataset.timingProbe = "kept";
      }, key);
      const before = requests.length;
      const run = await page.evaluate(async (key) => {
        const frame = () => new Promise((done) => requestAnimationFrame(done));
        const start = performance.now();
        const stepped = window.mediaHarness.previous();
        const script = performance.now() - start;
        let frames = 0;
        let longest = 0;
        let last = start;
        for (;;) {
          const at = await frame();
          frames++;
          longest = Math.max(longest, at - last);
          last = at;
          const section = document.querySelector(
            `section[data-container="${key}"]`,
          );
          const stage = section?.querySelector('[data-slot="scene-stage"]');
          if (
            window.mediaHarness.state().node === key &&
            section &&
            !section.hidden &&
            stage &&
            stage.getAttribute("data-state") !== "loading"
          )
            break;
          if (performance.now() - start > 5000) return { total: NaN, script };
        }
        await frame();
        const total = performance.now() - start;
        await stepped;
        const stage = document.querySelector(
          `section[data-container="${key}"] [data-slot="scene-stage"]`,
        );
        return {
          total,
          script,
          frames,
          longest,
          kept: stage?.dataset.timingProbe === "kept",
        };
      }, key);
      assert.ok(run.kept, `${kind}: stepping back shows the same drawn stage`);
      assert.deepEqual(
        requests.slice(before),
        [],
        `${kind}: stepping back to a loaded scene reads nothing`,
      );
      runs.push(run);
    }
    record(kind, "warm switch", runs);
  }
  assert.deepEqual(errors, [], "media harness: no page errors");
  await context.close();
}

// ── Diagram and illustration on the canvas harness ────────────────────────────────────────

/**
 * Times canvas scenes on the canvas harness page `query` selects. Each case goes to `enter`
 * (scene, beat), clicks the `leave` controls (ending on `away`, with `scene` drawn on the way);
 * `op` then steps back, timed to `scene` at `beat`. Both the scene's host element and its React Flow pane are marked before the timed
 * step, so the run says whether the pane itself came back or was drawn again.
 */
async function canvasHarness(query, label, cases) {
  const { context, page, errors } = await open(
    `${origin}/tests/story-player/canvas-harness/adapter.html${query}`,
    label,
  );
  const settled = () =>
    page.waitForFunction(
      () => {
        const v = window.storyHarness.view();
        const section = document.querySelector(
          `#stage > section[data-scene="${v.active}"]`,
        );
        if (section?.querySelector(".story-placeholder"))
          return !section.hidden;
        return (
          section &&
          !section.hidden &&
          section
            .querySelector('[data-slot="canvas-scene-view"]')
            ?.getAttribute("data-state") === "ready"
        );
      },
      null,
      { timeout: 30000 },
    );
  const ready = async () => {
    await page.evaluate(() => window.storyHarness.idle());
    await settled();
    await page.evaluate(() => window.storyHarness.idle());
  };
  /** Clicks control `op`, timed to the second frame after `scene` is drawn at `beat`. */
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
        let longest = 0;
        let last = start;
        for (;;) {
          const at = await frame();
          frames++;
          longest = Math.max(longest, at - last);
          last = at;
          const v = window.storyHarness.view();
          const section = document.querySelector(
            `#stage > section[data-scene="${scene}"]`,
          );
          if (
            v.active === scene &&
            v.beat === beat &&
            section &&
            !section.hidden &&
            section
              .querySelector('[data-slot="canvas-scene-view"]')
              ?.getAttribute("data-state") === "ready"
          )
            break;
          if (performance.now() - start > 5000) return { total: NaN, script };
        }
        await frame();
        const total = performance.now() - start;
        const section = document.querySelector(
          `#stage > section[data-scene="${scene}"]`,
        );
        return {
          total,
          script,
          frames,
          longest,
          kept:
            section?.querySelector('[data-slot="canvas-scene"]')?.dataset
              .timingProbe === "kept",
          paneKept:
            section?.querySelector(".react-flow")?.dataset.timingProbe ===
            "kept",
        };
      },
      [op, scene, beat],
    );
  const probe = (scene) =>
    page.evaluate((scene) => {
      const section = document.querySelector(
        `#stage > section[data-scene="${scene}"]`,
      );
      section.querySelector('[data-slot="canvas-scene"]').dataset.timingProbe =
        "kept";
      const flow = section.querySelector(".react-flow");
      if (flow) flow.dataset.timingProbe = "kept";
    }, scene);
  const click = (op) =>
    page.locator(`[data-slot="harness-controls"] [data-op="${op}"]`).click();
  const view = () => page.evaluate(() => window.storyHarness.view());
  const runs = new Map(cases.map((c) => [c, []]));
  for (let i = 0; i < RUNS; i++)
    for (const c of cases) {
      await page.evaluate(
        ([scene, beat]) => window.storyHarness.goTo(scene, beat),
        c.enter,
      );
      await ready();
      for (const op of c.leave) {
        await click(op);
        await ready();
      }
      const away = await view();
      assert.equal(
        away.active,
        c.away,
        `${c.name}: ${c.leave.join(", ")} leaves for ${c.away}`,
      );
      assert.ok(
        away.mounted.includes(c.scene),
        `${c.name}: the runtime keeps the scene mounted after leaving it`,
      );
      await probe(c.scene);
      const run = await time(c.op, c.scene, c.beat);
      assert.ok(run.kept, `${c.name}: stepping back shows the same scene host`);
      if (c.category !== "canvas switch")
        // The one live canvas stayed with it: the drawn pane itself comes back.
        assert.ok(
          run.paneKept,
          `${c.name}: stepping back shows the same React Flow pane, not a new one`,
        );
      runs.get(c).push(run);
      await ready();
    }
  for (const c of cases) record(c.name, c.category, runs.get(c));
  assert.deepEqual(errors, [], `${label} harness: no page errors`);
  await context.close();
}

/** Straight from one drawn canvas scene to another: the pane is drawn again (one live canvas). */
const CANVAS_SWITCHES = [
  {
    name: "diagram, from the illustration",
    category: "canvas switch",
    enter: ["sc-diagram", 3],
    leave: ["continue"],
    away: "sc-illustration",
    op: "back",
    scene: "sc-diagram",
    beat: 3,
  },
  {
    name: "illustration, from the diagram",
    category: "canvas switch",
    // The illustration drawn, then left for the diagram: Continue there comes straight back.
    enter: ["sc-diagram", 3],
    leave: ["continue", "back"],
    away: "sc-diagram",
    op: "continue",
    scene: "sc-illustration",
    beat: 0,
  },
];
/** A canvas scene coming back after a scene that is not a canvas (the restricted placeholder). */
const illustrationAfterPlaceholder = {
  name: "illustration, after a non-canvas scene",
  category: "canvas after non-canvas",
  enter: ["sc-illustration", 3],
  leave: ["continue"],
  away: "sc-restricted",
  op: "back",
  scene: "sc-illustration",
  beat: 3,
};
const diagramAfterPlaceholder = {
  name: "diagram, after a non-canvas scene",
  category: "canvas after non-canvas",
  enter: ["sc-diagram", 3],
  leave: ["continue"],
  away: "sc-restricted",
  op: "back",
  scene: "sc-diagram",
  beat: 3,
};

if (derive) await canvasHarness("", "canvas", CANVAS_SWITCHES);
else {
  await canvasHarness("", "canvas", [
    ...CANVAS_SWITCHES,
    illustrationAfterPlaceholder,
  ]);
  await canvasHarness(
    "?route=placeholder-after-diagram",
    "canvas (placeholder after the diagram)",
    [diagramAfterPlaceholder],
  );
}

await browser.close();
await server.close();

if (derive) {
  // The load is read again after the measured runs: a quiet start does not vouch for the runs.
  const endLoad = loadavg()[0];
  console.log(`end: 1-minute load average ${endLoad.toFixed(1)}`);
  if (endLoad > DERIVE_MAX_LOAD) {
    console.error(
      `--derive stopped: the 1-minute load average is ${endLoad.toFixed(1)} after the measured runs, above ${DERIVE_MAX_LOAD}; nothing was derived.`,
    );
    process.exit(2);
  }
  // Study 8's rule: the worst warm run plus 25 %, rounded up to the next 5 ms.
  const worstRun = Math.max(...results.map((r) => r.total.worst));
  const derived = Math.ceil((worstRun * 1.25) / 5) * 5;
  await writeFile(
    join(out, "canvas-switch-derive.json"),
    `${JSON.stringify({ runs: RUNS, loadAverage1m: loads, loadAverageEnd1m: endLoad, worst: worstRun, derived, results }, null, 2)}\n`,
  );
  console.log(
    `canvas switch: worst warm run ${worstRun.toFixed(1)} ms; plus 25 %, rounded up to the next 5 ms: CANVAS_SWITCH_BUDGET = ${derived}`,
  );
  process.exit(0);
}

await writeFile(
  join(out, "scene-visible-timing.json"),
  `${JSON.stringify({ budget: BUDGET, canvasSwitchBudget: CANVAS_SWITCH_BUDGET, runs: RUNS, loadAverage1m: loads, results }, null, 2)}\n`,
);

// Study 8's budgets are its worst warm run plus 25 %: every kind's worst run must be within them.
const over = [];
for (const { kind, category, total, script } of results) {
  const limit =
    category === "canvas switch" ? CANVAS_SWITCH_BUDGET : BUDGET.total;
  if (limit === null) {
    console.log(
      `- ${kind}: worst ${total.worst.toFixed(1)} ms (median ${total.median.toFixed(1)}), script worst ${script.worst.toFixed(2)} ms: total-time budget not derived yet`,
    );
  } else if (!(total.worst <= limit))
    over.push(
      `${kind}: worst ${total.worst.toFixed(1)} ms (median ${total.median.toFixed(1)}) over the ${limit} ms ${category} budget`,
    );
  if (!(script.worst <= BUDGET.script))
    over.push(
      `${kind}: worst script ${script.worst.toFixed(2)} ms (median ${script.median.toFixed(2)}) over the ${BUDGET.script} ms action budget`,
    );
}
assert.deepEqual(
  over,
  [],
  "every native kind's worst run within study 8's budgets",
);
const totalJudged = results
  .filter(
    (r) => !(r.category === "canvas switch" && CANVAS_SWITCH_BUDGET === null),
  )
  .map((r) => r.category);
console.log(
  `ok - criterion 11: script budget (${BUDGET.script} ms) judged for every category; total-time budget judged for ${[...new Set(totalJudged)].join(", ")}${CANVAS_SWITCH_BUDGET === null ? "; canvas switch total-time budget not derived yet (unchecked)" : ""} (worst runs)`,
);
