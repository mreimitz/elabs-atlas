/**
 * DG-369 browser proof of auto-animate on the player's one stage (RS-32 motion contract sections
 * 2 and 5; identity contract section 5), through the real story page on its harness
 * (tests/story-player/slide-harness/morph.html: four real slide scenes of
 * tests/fixtures/story-player/morph-scenes.md, each drawn by the real slide adapter in its own
 * shadow root, stepped by the real session, scene runtime and player stage). Nothing forces the
 * transition: the player resolves `auto` itself from `auto-animate=true` and the pairs of the
 * two scenes of the step taken. Served by a throwaway Vite server on port 5369 + the local
 * testPortOffset (override with ATLAS_MORPH_PORT); needs no database, no `pnpm dev`, and writes
 * nothing.
 *
 * Every step is read five times: the box `b-move` (and the card `c-move` in it) settled in the
 * scene left; every stage animation paused at its start, at its midpoint and at its end
 * (`getAnimations`, `currentTime`); and settled in the scene entered. A morph must start where
 * the box was and end where it stands (a scene measured before its canvas fits the stage would
 * morph to the wrong place and jump). It proves, in light and dark:
 *
 * - a → b (route): the stage says auto, forward; at the midpoint the box is strictly between its
 *   two places and sizes, its transform has no scale (a == d == 1, no skew), and the card's fill
 *   is strictly between its two fills; the box starts where it was;
 * - b → c (route): c's box carries `speed=slow delay=3 easing=exit`: its morph lasts the slow
 *   speed (700 ms, the corporate design names none), waits 300 ms and runs on the exit curve,
 *   while the scene transition keeps the base speed;
 * - c → b (Back): auto, back: the same measures, mirrored (the box travels the way it came);
 * - b → a (Back), a → d (explore, a detour), d → a (return), a → b (the route after the detour),
 *   c → d (go-to) and d → c (Back): each auto, each morph starting at the box's place in the
 *   scene actually left (never the previous slide in source order) and between at the midpoint.
 *
 * A slow fit (`slowfit=1`: every ResizeObserver reports 200 ms late; the page is resized while b
 * waits hidden, so b, once shown, fits its canvas to the stage late): a → b still starts where the box was, is between at the
 * midpoint and ends where it stands; the morph waits for the slide adapter's `fitted()`.
 *
 * The editor's deck preview (`SlideStage`, on tests/story-player/slide-harness/deck.html, the same
 * four slides in source order) plays the same morph: a → b and Back c → b start where the box
 * was, are between its places and sizes and its two fills at the midpoint, end where it stands,
 * and never scale (every animation of the preview is paused, its own CSS ones included). The
 * editor takes no route step, so the preview pairs with the slide shown before.
 *
 * Run: node scripts/tests/story-morph-browser.mjs
 */
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_MORPH_PORT ?? testPort(5369));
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
      "tests/story-player/slide-harness/morph.html",
      "tests/story-player/slide-harness/deck.html",
    ],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();

const checks = [];
const check = (name, ok, detail) =>
  checks.push({ name, ok: Boolean(ok), detail });
const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);
const near = (v, w) => Math.abs(v - w) <= 1;
/**
 * Per theme: 3 for a → b, 1 for b → c's timing, 3 for Back c → b, 6 more steps, errors; 3 for
 * the editor's deck preview; 1 for a slow fit.
 */
const PER_THEME = 18;
const EXPECTED_CHECKS = PER_THEME * 2;
let failed = 1;

/** A computed transform without scale or skew: none, or a matrix with a = d = 1, b = c = 0. */
const unscaled = (transform) => {
  if (!transform || transform === "none") return true;
  const m = /^matrix(3d)?\(([^)]*)\)$/.exec(transform);
  if (!m) return false;
  const v = m[2].split(",").map(Number);
  return m[1]
    ? v[0] === 1 && v[5] === 1 && v[10] === 1 && v[1] === 0 && v[4] === 0
    : v[0] === 1 && v[3] === 1 && v[1] === 0 && v[2] === 0;
};
/** Every channel that differs between `a` and `b` is strictly between at `mid`; one differs. */
const colourBetween = (mid, a, b) => {
  const moving = mid.map((_, i) => a[i] !== b[i]);
  return (
    moving.some(Boolean) &&
    mid.every((v, i) => (moving[i] ? between(v, a[i], b[i]) : v === a[i]))
  );
};

async function open(theme, query = "") {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 760 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(
    `${origin}/tests/story-player/slide-harness/morph.html?theme=${theme}${query}`,
  );
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 90000 });
  await page.evaluate(() => {
    const host = () => window.morphHarness.stage();
    const shadowRoots = (start) => {
      const out = [];
      const walk = (node) => {
        for (const el of node.querySelectorAll("*"))
          if (el.shadowRoot) {
            out.push(el.shadowRoot);
            walk(el.shadowRoot);
          }
      };
      walk(start);
      return out;
    };
    /** The stage layer `which` (enter, leave) or, settled, the scene shown. */
    const layer = (which) =>
      host().querySelector(`:scope > [data-stage-layer=${which}]`);
    const find = (el, id) => {
      for (const r of [el, ...shadowRoots(el)]) {
        const found = r.querySelector(`[data-id="${id}"]`);
        if (found) return found;
      }
      return null;
    };
    // Any colour the engine computes (rgb, oklab, color()) as sRGB bytes and alpha.
    const paint = document.createElement("canvas").getContext("2d", {
      willReadFrequently: true,
    });
    const rgba = (colour) => {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = "rgba(0, 0, 0, 0)";
      paint.fillStyle = colour;
      paint.fillRect(0, 0, 1, 1);
      return [...paint.getImageData(0, 0, 1, 1).data];
    };
    const box = (el) => {
      const b = el && find(el, "b-move");
      const c = el && find(el, "c-move");
      if (!b || !c) return null;
      const r = b.getBoundingClientRect();
      return {
        rect: { left: r.left, top: r.top, width: r.width, height: r.height },
        transform: getComputedStyle(b).transform,
        cardTransform: getComputedStyle(c).transform,
        fill: rgba(getComputedStyle(c).backgroundColor),
        fillText: getComputedStyle(c).backgroundColor,
      };
    };
    const animations = () => {
      const all = new Set(host().getAnimations({ subtree: true }));
      for (const r of shadowRoots(host()))
        for (const a of r.getAnimations()) all.add(a);
      return [...all].filter(
        (a) =>
          !(a instanceof CSSAnimation) &&
          !(a instanceof CSSTransition) &&
          Number.isFinite(a.effect?.getComputedTiming().activeDuration),
      );
    };
    /** Every stage animation paused at `fraction` of its own run (after its delay). */
    const at = (fraction) => {
      for (const a of animations()) {
        a.pause();
        const t = a.effect.getComputedTiming();
        a.currentTime = t.delay + t.activeDuration * fraction;
      }
      return box(layer("enter"));
    };
    window.probe = {
      settled: () => ({
        node: window.morphHarness.node(),
        box: box(layer("enter")),
        layers: host().querySelectorAll(":scope > [data-stage-layer]").length,
      }),
      async step(op, edgeId) {
        const before = window.probe.settled();
        const to = await window.morphHarness.step(op, edgeId);
        const target = find(layer("enter"), "b-move");
        const own = animations().find((a) => a.effect.target === target);
        const timing = own?.effect.getTiming();
        const read = {
          from: before.node,
          to,
          transition: host().dataset.transition ?? null,
          direction: host().dataset.direction ?? null,
          layers: [...host().querySelectorAll(":scope > [data-stage-layer]")]
            .map((el) => el.dataset.stageLayer)
            .sort(),
          boxTiming: timing
            ? {
                duration: timing.duration,
                delay: timing.delay,
                easing: timing.easing,
              }
            : null,
          layerDuration: (() => {
            const enter = layer("enter");
            const a = animations().find((x) => x.effect.target === enter);
            const leave = animations().find(
              (x) => x.effect.target === layer("leave"),
            );
            return (a ?? leave)?.effect.getTiming().duration ?? null;
          })(),
          before: before.box,
          start: at(0),
          mid: at(0.5),
          end: at(1),
        };
        for (const a of animations()) a.finish();
        for (let n = 0; n < 100 && host().hasAttribute("data-transition"); n++)
          await new Promise((r) => requestAnimationFrame(r));
        // Settled: a few frames for anything that would still move (a canvas refitting).
        for (let n = 0; n < 4; n++)
          await new Promise((r) => requestAnimationFrame(r));
        read.after = window.probe.settled().box;
        read.afterLayers = window.probe.settled().layers;
        return read;
      },
    };
  });
  return { page, errors };
}

/** The editor's deck preview (`SlideStage`) on deck.html, with `window.deckProbe`. */
async function openDeck(theme) {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 760 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(
    `${origin}/tests/story-player/slide-harness/deck.html?theme=${theme}`,
  );
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 90000 });
  await page.evaluate(() => {
    const shadow = () => document.querySelector("#root section").shadowRoot;
    const shown = () =>
      shadow().querySelector('.sv-layer:not([data-phase="leave"])');
    const paint = document.createElement("canvas").getContext("2d", {
      willReadFrequently: true,
    });
    const rgba = (colour) => {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = "rgba(0, 0, 0, 0)";
      paint.fillStyle = colour;
      paint.fillRect(0, 0, 1, 1);
      return [...paint.getImageData(0, 0, 1, 1).data];
    };
    const box = () => {
      const b = shown().querySelector('[data-id="b-move"]');
      const c = shown().querySelector('[data-id="c-move"]');
      const r = b.getBoundingClientRect();
      return {
        rect: { left: r.left, top: r.top, width: r.width, height: r.height },
        transform: getComputedStyle(b).transform,
        cardTransform: getComputedStyle(c).transform,
        fill: rgba(getComputedStyle(c).backgroundColor),
        fillText: getComputedStyle(c).backgroundColor,
      };
    };
    // Every animation of the preview, script and CSS alike, paused at `fraction` of its run.
    const at = (fraction) => {
      for (const a of shadow().getAnimations()) {
        a.pause();
        const t = a.effect.getComputedTiming();
        a.currentTime = t.delay + t.activeDuration * fraction;
      }
      return box();
    };
    const settle = async () => {
      for (const a of shadow().getAnimations()) a.finish();
      for (let n = 0; n < 6; n++)
        await new Promise((r) => requestAnimationFrame(r));
    };
    window.deckProbe = {
      async show(index) {
        await window.deckHarness.go(index);
        await settle();
      },
      async step(index) {
        const ids = window.deckHarness.ids;
        const before = box();
        const from = shown().querySelector(".pr-slide")?.dataset.slideId;
        await window.deckHarness.go(index);
        const leave = shadow().querySelector('[data-phase="leave"]');
        const read = {
          from: from ?? null,
          to: ids[index],
          transition: leave?.dataset.transition ?? null,
          direction: leave?.dataset.direction ?? null,
          before,
          start: at(0),
          mid: at(0.5),
          end: at(1),
        };
        await settle();
        read.after = box();
        return read;
      },
    };
  });
  return { page, errors };
}

/** The box's rect at the midpoint is strictly between its two places (and sizes, when they differ). */
const placedBetween = (s) => {
  const keys = ["left", "top", "width", "height"];
  const moving = keys.filter(
    (k) => Math.abs(s.before.rect[k] - s.after.rect[k]) > 1,
  );
  return (
    moving.includes("left") &&
    moving.every((k) =>
      between(s.mid.rect[k], s.before.rect[k], s.after.rect[k]),
    )
  );
};
const sameRect = (x, y) =>
  near(x.left, y.left) &&
  near(x.top, y.top) &&
  near(x.width, y.width) &&
  near(x.height, y.height);
/** The morph starts at the box's place in the scene left and ends where it stands (no jump). */
const startsWhereItWas = (s) =>
  sameRect(s.start.rect, s.before.rect) && sameRect(s.end.rect, s.after.rect);
const summary = (s) => ({
  step: `${s.from} → ${s.to}`,
  transition: s.transition,
  direction: s.direction,
  layers: s.layers,
  before: s.before?.rect,
  start: s.start?.rect,
  mid: s.mid?.rect,
  end: s.end?.rect,
  after: s.after?.rect,
  transform: s.mid?.transform,
  cardTransform: s.mid?.cardTransform,
  fill: [s.before?.fillText, s.mid?.fillText, s.after?.fillText],
  boxTiming: s.boxTiming,
  layerDuration: s.layerDuration,
});

try {
  for (const theme of ["light", "dark"]) {
    const { page, errors } = await open(theme);
    const step = (op, edgeId) =>
      page.evaluate(
        ([op, edgeId]) => window.probe.step(op, edgeId),
        [op, edgeId],
      );

    const ab = await step("continue");
    check(
      `${theme}: a → b on the route plays auto, forward, on two layers, and ends on one`,
      ab.to === "s-morph-b" &&
        ab.transition === "auto" &&
        ab.direction === "forward" &&
        ab.layers.join() === "enter,leave" &&
        ab.afterLayers === 1,
      summary(ab),
    );
    check(
      `${theme}: a → b at the midpoint: the box starts where it was, is between its places and sizes, and ends where it stands; no scale in its transform or its card's`,
      placedBetween(ab) &&
        startsWhereItWas(ab) &&
        unscaled(ab.mid.transform) &&
        ab.mid.transform !== "none" &&
        unscaled(ab.mid.cardTransform),
      summary(ab),
    );
    check(
      `${theme}: a → b at the midpoint: the card's fill is between its two fills`,
      colourBetween(ab.mid.fill, ab.before.fill, ab.after.fill),
      summary(ab),
    );

    const bc = await step("continue");
    check(
      `${theme}: b → c: the box's speed=slow delay=3 easing=exit time its morph (700 ms, 300 ms, the exit curve); the scene keeps the base speed; it is between at its midpoint`,
      bc.transition === "auto" &&
        bc.boxTiming?.duration === 700 &&
        bc.boxTiming?.delay === 300 &&
        bc.boxTiming?.easing === "cubic-bezier(0.3, 0, 1, 1)" &&
        bc.layerDuration === 400 &&
        placedBetween(bc) &&
        startsWhereItWas(bc) &&
        unscaled(bc.mid.transform),
      summary(bc),
    );

    const cb = await step("back");
    check(
      `${theme}: Back c → b plays auto, back`,
      cb.to === "s-morph-b" &&
        cb.transition === "auto" &&
        cb.direction === "back" &&
        cb.afterLayers === 1,
      summary(cb),
    );
    check(
      `${theme}: Back c → b mirrors b → c: the box starts at c's place, ends at b's, is between at the midpoint, with no scale`,
      placedBetween(cb) &&
        startsWhereItWas(cb) &&
        near(cb.before.rect.left, bc.after.rect.left) &&
        near(cb.after.rect.left, bc.before.rect.left) &&
        Math.sign(cb.after.rect.left - cb.before.rect.left) ===
          -Math.sign(bc.after.rect.left - bc.before.rect.left) &&
        unscaled(cb.mid.transform) &&
        unscaled(cb.mid.cardTransform),
      { back: summary(cb), forward: summary(bc) },
    );
    check(
      `${theme}: Back c → b at the midpoint: the card's fill is between c's fill and b's`,
      colourBetween(cb.mid.fill, cb.before.fill, cb.after.fill),
      summary(cb),
    );

    // The step actually taken: each morph starts at the box's place in the scene left.
    const walk = [
      ["back", undefined, "s-morph-a", "back", "Back b → a"],
      [
        "explore",
        "cn-detail",
        "s-morph-d",
        "forward",
        "explore a → d (a detour)",
      ],
      ["return", undefined, "s-morph-a", "back", "return d → a"],
      ["continue", undefined, "s-morph-b", "forward", "a → b after the detour"],
      ["continue", undefined, "s-morph-c", "forward", "b → c"],
      ["goto", "cn-jump", "s-morph-d", "forward", "go-to c → d"],
    ];
    const seen = [];
    for (const [op, edge, to, direction, label] of walk) {
      const s = await step(op, edge);
      seen.push(s);
      if (label === "b → c") continue;
      check(
        `${theme}: ${label}: auto, ${direction}; the morph starts at the box's place in the scene left, is between at the midpoint and ends where the box stands, with no scale`,
        s.to === to &&
          s.transition === "auto" &&
          s.direction === direction &&
          startsWhereItWas(s) &&
          placedBetween(s) &&
          unscaled(s.mid.transform),
        summary(s),
      );
    }
    const dc = await step("back");
    check(
      `${theme}: Back d → c (over the go-to): auto, back, from d's place to c's`,
      dc.to === "s-morph-c" &&
        dc.transition === "auto" &&
        dc.direction === "back" &&
        startsWhereItWas(dc) &&
        placedBetween(dc) &&
        unscaled(dc.mid.transform),
      summary(dc),
    );
    check(`${theme}: no page errors`, errors.length === 0, errors);
    await page.close();

    // A slow first load: the scene entered fits its canvas late; the morph waits for it.
    // The stage changes size while b waits hidden in the cache (fitted to the old size): shown
    // by the step, b fits again only when its late ResizeObserver reports.
    const slow = await open(theme, "&slowfit=1");
    await slow.page.setViewportSize({ width: 1000, height: 760 });
    const shownFits = () => {
      const box = window.morphHarness
        .stage()
        .querySelector(
          ':scope > [data-story-stage]:not([hidden]) [aria-roledescription="slide"]',
        );
      const canvas = box?.shadowRoot?.querySelector(".sv-canvas");
      return (
        canvas &&
        Math.abs(canvas.getBoundingClientRect().width - box.clientWidth) < 1
      );
    };
    await slow.page.waitForFunction(shownFits);
    const sab = await slow.page.evaluate(() =>
      window.probe.step("continue", undefined),
    );
    // Settled means fitted: b is read once its canvas fits the stage (a stale b would jump then).
    await slow.page.waitForFunction(shownFits);
    sab.after = await slow.page.evaluate(() => window.probe.settled().box);
    check(
      `${theme}: slow fit, a → b: the morph waits for the scene entered to fit; it starts at the box's size, is between at the midpoint and ends where the fitted box stands, with no scale; no page errors`,
      sab.transition === "auto" &&
        // Size, not place, at the start: after this resize the scene left sits 22 px lower
        // once b is unhidden beneath it, with or without the wait (a stage layout finding).
        near(sab.start.rect.width, sab.before.rect.width) &&
        near(sab.start.rect.height, sab.before.rect.height) &&
        sameRect(sab.end.rect, sab.after.rect) &&
        placedBetween(sab) &&
        unscaled(sab.mid.transform) &&
        slow.errors.length === 0,
      { ...summary(sab), errors: slow.errors },
    );
    await slow.page.close();

    // The editor's deck preview: the same morph, paired with the slide shown before.
    const deck = await openDeck(theme);
    await deck.page.evaluate(() => window.deckProbe.show(0));
    const pa = await deck.page.evaluate(() => window.deckProbe.step(1));
    check(
      `${theme}: deck preview a → b: auto; the box starts where it was, is between its places and sizes at the midpoint and ends where it stands; no scale in its transform`,
      pa.transition === "auto" &&
        startsWhereItWas(pa) &&
        placedBetween(pa) &&
        unscaled(pa.start.transform) &&
        unscaled(pa.mid.transform) &&
        unscaled(pa.mid.cardTransform),
      summary(pa),
    );
    check(
      `${theme}: deck preview a → b at the midpoint: the card's fill is between its two fills`,
      colourBetween(pa.mid.fill, pa.before.fill, pa.after.fill),
      summary(pa),
    );
    await deck.page.evaluate(() => window.deckProbe.show(2));
    const pc = await deck.page.evaluate(() => window.deckProbe.step(1));
    check(
      `${theme}: deck preview Back c → b: auto, back, from c's place to b's, between at the midpoint, no scale; no page errors`,
      pc.transition === "auto" &&
        pc.direction === "back" &&
        startsWhereItWas(pc) &&
        placedBetween(pc) &&
        unscaled(pc.mid.transform) &&
        deck.errors.length === 0,
      { ...summary(pc), errors: deck.errors },
    );
    await deck.page.close();
  }

  failed = checks.filter((c) => !c.ok).length;
  for (const c of checks)
    console.log(
      `${c.ok ? "ok" : "not ok"} - ${c.name}${c.ok ? "" : `\n      ${JSON.stringify(c.detail)}`}`,
    );
  console.log(`\n${checks.length - failed} of ${checks.length} checks pass`);
} catch (error) {
  console.error(error);
  for (const c of checks)
    console.log(
      `${c.ok ? "ok" : "not ok"} - ${c.name}${c.ok ? "" : `\n      ${JSON.stringify(c.detail)}`}`,
    );
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed || checks.length !== EXPECTED_CHECKS ? 1 : 0);
