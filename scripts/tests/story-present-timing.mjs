/**
 * DG-291 criterion 12: a scene change in the audience window after a presenter key press,
 * measured over two pages of one browser on the same origin (the DG-291 two-page harness,
 * tests/story-player/present-harness/, with `many=1`: 46 scenes, the size of RS-26 study 8's
 * representative story), against study 8's budgets and study 4's transport budget
 * (planning/Research/RS-26-story-platform-investigations/notes/2026-11-06-study-8-large-story-budgets.md,
 * …/2026-11-06-study-4-presenter-audience-sync.md):
 *
 * - `total`: the presenter's keydown (`timeOrigin + event.timeStamp`) to the audience window's
 *   second animation frame after it shows the scene and beat (its `data-scene` and `data-beat`
 *   name them and its stage holds a drawn, visible scene). Budget: the player's 45 ms (scene
 *   switch, beat), with the channel crossing inside it.
 * - `presenterStep`: the keydown to the presenter posting the state frame (end of the
 *   presenter's own work for the action, then a forced layout). Budget: 5 ms (script and layout).
 * - `audienceApply`: the audience receiving the frame to the end of the last DOM change it makes
 *   for it before the frame that shows it, each change followed by a forced layout. Budget: 5 ms
 *   (script and layout).
 * - `transport`: the presenter's post to the audience's channel handler, matched by `seq`.
 *   Budget: 5 ms (study 4, presenter step to audience).
 *
 * Every time is `performance.timeOrigin + performance.now()` in its own page. The two pages do
 * not always share that clock: an audience window opened on a cold server started about 2 s off
 * the presenter's (2026-12-19, every transport sample of the first context 2,110 ms and then
 * 2,005 ms, flat to 0.1 ms). So each context reads both pages' offset to the wall clock at a
 * `Date.now()` tick, before and after its timed part, and moves the audience's times onto the
 * presenter's clock (`clockShift`, written to the evidence; the two readings must agree). Seven runs, each in a fresh browser context: the route
 * part (PageDown to "Business value", two PageDown beats, PageUp back over both builds and the
 * history) is walked once to mount its scenes (warm), then timed. Worst-run rule as in study 8: each category's
 * worst sample is checked against its budget, the medians are printed beside it. The 1-minute
 * load average is read before each context opens and written with the samples to the evidence
 * folder (default `.local/review/story/DG-291-timing/`, ATLAS_EVIDENCE). Study 8 measured under a load
 * of 6 to 12: above 12 the figures are marked indicative (the checks still run and set the exit
 * code). Needs no database and no `pnpm dev`: a throwaway Vite server on 127.0.0.1:5332
 * (ATLAS_TIMING_PORT); every request leaving the page's origin is aborted.
 *
 * Run: node scripts/tests/story-present-timing.mjs
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { loadavg } from "node:os";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_TIMING_PORT ?? testPort(5332));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(
    new URL("../../.local/review/story/DG-291-timing/", import.meta.url),
  )
).replace(/\/+$/, "")}/`;
await mkdir(out, { recursive: true });

/**
 * Study 8 (player) and study 4 (transport), in ms. The key-to-second-frame
 * total keeps the 45 ms scene and beat budget even though it crosses the
 * channel; transport is also held to its own 5 ms.
 */
const BUDGET = {
  total: 45,
  presenterStep: 5,
  audienceApply: 5,
  transport: 5,
};
const RUNS = 7;
/** Study 8 measured under a 1-minute load average of 6 to 12. */
const QUIET_LOAD = 12;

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
    entries: [
      "tests/story-player/present-harness/presenter.html",
      "tests/story-player/present-harness/audience.html",
    ],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const base = `${origin}/tests/story-player/present-harness/`;

/**
 * In both pages, before any app script: the presenter's keydowns and state posts (each post
 * followed by a forced layout), the audience's channel receipts at its own handler, and every
 * DOM change of the audience window (each followed by a forced layout), on one clock.
 */
const INIT = () => {
  const at = () => performance.timeOrigin + performance.now();
  const layout = () => void document.documentElement.getBoundingClientRect();
  const rec = (window.__timing = {
    keys: [],
    posts: [],
    heard: [],
    changes: [],
  });
  addEventListener(
    "keydown",
    (event) =>
      rec.keys.push({
        key: event.key,
        at: performance.timeOrigin + event.timeStamp,
      }),
    { capture: true },
  );
  const post = BroadcastChannel.prototype.postMessage;
  BroadcastChannel.prototype.postMessage = function (message) {
    const result = post.call(this, message);
    if (message?.type === "state") {
      const sent = at();
      layout();
      rec.posts.push({ seq: message.seq, at: sent, end: at() });
    }
    return result;
  };
  if (location.pathname.endsWith("/audience.html")) {
    const own = Object.getOwnPropertyDescriptor(
      BroadcastChannel.prototype,
      "onmessage",
    );
    Object.defineProperty(BroadcastChannel.prototype, "onmessage", {
      configurable: true,
      get() {
        return own.get.call(this);
      },
      set(handler) {
        own.set.call(
          this,
          typeof handler === "function"
            ? function (event) {
                if (event.data?.type === "state")
                  rec.heard.push({ seq: event.data.seq, at: at() });
                return handler.call(this, event);
              }
            : handler,
        );
      },
    });
    const watch = () => {
      const view = document.querySelector('[data-slot="audience-window"]');
      if (!view) return requestAnimationFrame(watch);
      new MutationObserver(() => {
        layout();
        rec.changes.push(at());
      }).observe(view, { attributes: true, childList: true, subtree: true });
    };
    addEventListener("DOMContentLoaded", watch);
  }
};

const browser = await chromium.launch();
const samples = { scene: [], beat: [] };
const runsOut = [];

const control = (page) => ({
  idle: () => page.evaluate(() => window.presentHarness.idle()),
  snap: () => page.evaluate(() => window.presentHarness.snapshot()),
});

/**
 * The page's wall clock minus its own `timeOrigin + now()` clock, read at the instant `Date.now()`
 * ticks (so to well under its 1 ms step); the median of seven ticks.
 */
const wallOffset = (page) =>
  page.evaluate(() => {
    const reads = [];
    for (let i = 0; i < 7; i++) {
      const from = Date.now();
      let wall = from;
      let own = 0;
      while (wall === from) {
        own = performance.timeOrigin + performance.now();
        wall = Date.now();
      }
      reads.push(wall - own);
    }
    return reads.sort((a, b) => a - b)[3];
  });

/** Milliseconds to add to an audience time to put it on the presenter's clock. */
const clockShift = async (presenter, audience) =>
  (await wallOffset(audience)) - (await wallOffset(presenter));

/** The audience frame loop: resolves at the second frame after it shows `scene` at `beat`. */
const arm = (audience, scene, beat) =>
  audience.evaluate(
    ([scene, beat]) => {
      const at = () => performance.timeOrigin + performance.now();
      const shows = () => {
        const view = document.querySelector('[data-slot="audience-window"]');
        const stage = view?.querySelector(
          '[data-story-stage]:not([hidden]):not([data-stage-layer="leave"]):not([inert])',
        );
        return (
          view?.dataset.scene === scene &&
          view?.dataset.beat === String(beat) &&
          Boolean(stage?.textContent?.trim())
        );
      };
      window.__shown = new Promise((done) => {
        const started = at();
        const step = () => {
          if (at() - started > 5000) return done({ first: NaN, second: NaN });
          if (!shows()) return requestAnimationFrame(step);
          const first = at();
          requestAnimationFrame(() => done({ first, second: at() }));
        };
        requestAnimationFrame(step);
      });
    },
    [scene, beat],
  );

try {
  for (let run = 0; run < RUNS; run++) {
    const load = loadavg()[0];
    console.log(`run ${run + 1}: 1-minute load average ${load.toFixed(1)}`);
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    await ctx.addInitScript(INIT);
    await ctx.route("**/*", (route) =>
      route.request().url().startsWith(origin)
        ? route.continue()
        : route.abort(),
    );
    const errors = [];
    ctx.on("page", (page) =>
      page.on("pageerror", (e) => errors.push(e.message)),
    );
    const presenter = await ctx.newPage();
    await presenter.goto(
      `${base}presenter.html?theme=light&many=1#story/concept/s-overview&present`,
    );
    await presenter.waitForSelector('html[data-harness="ready"]', {
      timeout: 60000,
    });
    // The audience window joins the presenter's own presentation session (its id is in the
    // URL the presenter opens), so it is opened the way a presenter opens it.
    const [audience] = await Promise.all([
      ctx.waitForEvent("page"),
      presenter.locator('[data-present-control="open-audience"]').click(),
    ]);
    await audience.waitForSelector('html[data-harness="ready"]', {
      timeout: 60000,
    });
    const p = control(presenter);
    const a = control(audience);
    const settle = async (scene, beat) => {
      await p.idle();
      await audience.waitForFunction(
        ([scene, beat]) => {
          const s = window.presentHarness.snapshot();
          return s.scene === scene && s.beat === beat;
        },
        [scene, beat],
        { timeout: 10000 },
      );
      await a.idle();
      const snap = await p.snap();
      assert.equal(snap.scene, scene, "presenter scene");
      assert.equal(snap.beat, beat, "presenter beat");
    };
    await settle("s-overview", 0);
    const route = [
      ["PageDown", "s-value", 0, "scene"],
      ["PageDown", "s-value", 1, "beat"],
      ["PageDown", "s-value", 2, "beat"],
      // Since DG-412 Back (PageUp) steps back through the scene's builds before the history.
      ["PageUp", "s-value", 1, "beat"],
      ["PageUp", "s-value", 0, "beat"],
      ["PageUp", "s-overview", 0, "scene"],
    ];
    // Warm: every scene of the route mounted once in this context.
    for (const [key, scene, beat] of route) {
      await presenter.keyboard.press(key);
      await settle(scene, beat);
    }
    const shiftBefore = await clockShift(presenter, audience);
    const timed = [];
    for (const [key, scene, beat, kind] of route) {
      const before = await presenter.evaluate(() => ({
        keys: window.__timing.keys.length,
        posts: window.__timing.posts.length,
      }));
      const heardBefore = await audience.evaluate(
        () => window.__timing.heard.length,
      );
      await arm(audience, scene, beat);
      await presenter.keyboard.press(key);
      const shown = await audience.evaluate(() => window.__shown);
      await settle(scene, beat);
      const pr = await presenter.evaluate(
        (b) => ({
          key: window.__timing.keys[b.keys],
          post: window.__timing.posts.at(-1),
          posts: window.__timing.posts.length - b.posts,
        }),
        before,
      );
      const au = await audience.evaluate(
        (n) => ({
          heard: window.__timing.heard.slice(n),
          changes: window.__timing.changes,
        }),
        heardBefore,
      );
      assert.ok(Number.isFinite(shown.second), `${key}: shown within 5 s`);
      assert.equal(pr.key?.key, key, "the timed keydown");
      assert.ok(pr.posts >= 1, `${key}: the presenter posted a frame`);
      const heard = au.heard.find((h) => h.seq === pr.post.seq);
      assert.ok(heard, `${key}: the audience heard frame ${pr.post.seq}`);
      const applied = au.changes.filter(
        (t) => t >= heard.at && t <= shown.first,
      );
      const sample = {
        key,
        scene,
        beat,
        kind,
        total: shown.second + shiftBefore - pr.key.at,
        presenterStep: pr.post.end - pr.key.at,
        transport: heard.at + shiftBefore - pr.post.at,
        audienceApply: (applied.at(-1) ?? heard.at) - heard.at,
      };
      timed.push(sample);
      samples[kind].push(sample);
    }
    assert.deepEqual(errors, [], "no page errors");
    const shiftAfter = await clockShift(presenter, audience);
    console.log(
      `run ${run + 1}: audience clock shift ${shiftBefore.toFixed(2)} ms (after ${shiftAfter.toFixed(2)} ms)`,
    );
    assert.ok(
      Math.abs(shiftAfter - shiftBefore) < 1,
      `the two pages' clocks drifted ${(shiftAfter - shiftBefore).toFixed(2)} ms during the timed part`,
    );
    runsOut.push({
      run: run + 1,
      load,
      clockShift: { before: shiftBefore, after: shiftAfter },
      samples: timed,
    });
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.close();
}

const sorted = (xs) => [...xs].sort((a, b) => a - b);
const median = (xs) => sorted(xs)[Math.floor(xs.length / 2)];
const worst = (xs) => sorted(xs)[xs.length - 1];
const loads = runsOut.map((r) => r.load);
const indicative = loads.some((l) => l > QUIET_LOAD);
const all = [...samples.scene, ...samples.beat];
const summary = {};
for (const [name, list] of [
  ["total (scene)", samples.scene.map((s) => s.total)],
  ["total (beat)", samples.beat.map((s) => s.total)],
  ["presenterStep", all.map((s) => s.presenterStep)],
  ["audienceApply", all.map((s) => s.audienceApply)],
  ["transport", all.map((s) => s.transport)],
])
  summary[name] = { n: list.length, median: median(list), worst: worst(list) };
await writeFile(
  `${out}present-timing.json`,
  JSON.stringify(
    { budget: BUDGET, indicative, loads, summary, runs: runsOut },
    null,
    2,
  ),
);
const ms = (v) => `${v.toFixed(1)} ms`;
for (const [name, s] of Object.entries(summary))
  console.log(
    `${name}: median ${ms(s.median)}, worst ${ms(s.worst)} (n ${s.n})`,
  );
console.log(
  `1-minute load average per context: ${loads.map((l) => l.toFixed(1)).join(", ")}${indicative ? ` (above ${QUIET_LOAD}: these figures are indicative)` : ""}`,
);
const over = [];
const check = (name, value, budget) => {
  if (!(value <= budget))
    over.push(`${name} worst ${ms(value)} > ${budget} ms`);
};
check("total (scene)", summary["total (scene)"].worst, BUDGET.total);
check("total (beat)", summary["total (beat)"].worst, BUDGET.total);
check("presenter step", summary.presenterStep.worst, BUDGET.presenterStep);
check("audience apply", summary.audienceApply.worst, BUDGET.audienceApply);
check("transport", summary.transport.worst, BUDGET.transport);
if (over.length) {
  console.error(`not ok - over budget: ${over.join("; ")}`);
  process.exitCode = 1;
} else console.log("ok - every worst run within its budget");
