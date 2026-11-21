/**
 * DG-367 browser proof: the player's one stage keeps two layers for every scene kind (RS-32
 * motion contract, sections 2, 3 and 10), through the real story page on its harness
 * (tests/story-player/slide-harness/kinds.html: one route through a slide, a diagram, an
 * illustration, a document excerpt, an image, a demo, a video and a slide, each drawn by its real
 * adapter, stepped by the real session, scene runtime and player stage). Served by a throwaway
 * Vite server on port 5368 + the local testPortOffset (override with ATLAS_STAGE_KINDS_PORT);
 * needs no database, no `pnpm dev`, and writes nothing.
 *
 * Every step is read the moment it has played: each of its animations is paused at its midpoint
 * and the stage is read (layers, transition, direction, what each layer draws), then the
 * animations are finished. In Chromium it proves:
 *
 * - each of the seven changes forward, and each of the seven back, has a leave layer and an
 *   enter layer, both drawn (the scene left still shows while it fades: a slide's shadow root,
 *   a diagram's or an illustration's nodes, the excerpt's text, the picture, the demo's poster,
 *   the video's Resume card);
 * - the transition each step resolves is on the stage (fade, the image scene's own zoom), and
 *   Back plays the mirror of what led into the scene left (zoom out of the image);
 * - a playing video and a running demo stop the moment the step is taken: the leave layer holds
 *   no `<video>` and no frame, nothing plays twice, and going back never restarts either;
 * - no scene container is ever removed or moved (a moved frame reloads, a moved player stops);
 * - quick steps across kinds never leave more than one leave layer; the last scene stands alone;
 * - reduced motion (the system setting and Atlas's own) and render mode play nothing: no
 *   animation, no leave layer, the stage says `none`.
 *
 * Run: node scripts/tests/story-stage-kinds-browser.mjs
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STAGE_KINDS_PORT ?? testPort(5368));
const DEMO_SITE = "https://demo.atlas.test";
const VIDEO_SITE = "https://video.atlas.test";
const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/slide-harness/kinds.html"],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();
const work = await mkdtemp(join(tmpdir(), "atlas-stage-kinds-"));

/** A clip of about 6 s recorded by Chromium (webm): the video scene plays it. */
async function makeClip() {
  const context = await browser.newContext({
    viewport: { width: 320, height: 180 },
    recordVideo: { dir: work, size: { width: 320, height: 180 } },
  });
  const page = await context.newPage();
  await page.setContent(
    `<body style="margin:0;display:grid;place-items:center;height:100vh;font:48px sans-serif;background:#223">
      <span id="t" style="color:#fff">0.0</span>
      <script>const s=performance.now();(function f(){t.textContent=((performance.now()-s)/1000).toFixed(1);requestAnimationFrame(f)})()</script>
    </body>`,
  );
  await page.waitForTimeout(6000);
  const video = page.video();
  await context.close();
  return readFile(await video.path());
}
const clip = await makeClip();
const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#888"/></svg>';

const checks = [];
const check = (name, ok, detail) =>
  checks.push({ name, ok: Boolean(ok), detail });
const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);
const scaleOf = (transform) =>
  transform && transform !== "none"
    ? Number(transform.match(/matrix\(([^,]+)/)?.[1])
    : 1;
let failed = 1;
/** Forward and back per kind, the media, containers, quick steps, three motionless modes, errors. */
const EXPECTED_CHECKS = 23;

/** A harness page with the test's routes and the stage probe; `query` adds to the URL. */
async function open(query = "", media = {}) {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 760 },
  });
  if (media.reducedMotion) await page.emulateMedia(media);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const demoLoads = [];
  await page.route("**/api/v1/assets/*/content**", (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: PICTURE }),
  );
  await page.route(`${DEMO_SITE}/**`, (route) => {
    demoLoads.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Demo</title><body><h1>Live dashboard</h1></body>",
    });
  });
  await page.route(`${VIDEO_SITE}/**`, (route) =>
    route.fulfill({ status: 200, contentType: "video/webm", body: clip }),
  );
  await page.goto(
    `${origin}/tests/story-player/slide-harness/kinds.html?theme=light${query}`,
  );
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 90000 });
  await page.evaluate(() => {
    const host = window.kindsHarness.stage();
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
    const layer = (which) =>
      host.querySelector(`:scope > [data-stage-layer=${which}]`);
    /** What a layer draws, light DOM and shadow roots together. */
    const drawn = (el) => {
      if (!el) return null;
      const roots = [el, ...shadowRoots(el)];
      const count = (selector) =>
        roots.reduce((n, r) => n + r.querySelectorAll(selector).length, 0);
      const text = roots
        .map((r) => (r === el ? el.innerText : r.textContent) ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      return {
        text: text.length,
        loading: count('[data-slot="scene-loading"]'),
        slide: count('[aria-roledescription="slide"]'),
        nodes: count(".react-flow__node"),
        img: count("img"),
        frame: count("iframe"),
        video: count("video"),
        resume: count('[data-slot="video-resume"]'),
        poster: count('[data-slot="demo-poster"]'),
        excerpt: el.innerText.includes("Internal words about the rollout"),
      };
    };
    const record = { maxLeave: 0, removed: [], moved: 0 };
    // A container put in once is new; one put in again was taken out first (moved).
    const placed = new WeakSet(host.querySelectorAll("[data-story-stage]"));
    new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.removedNodes)
          if (node.dataset?.storyStage !== undefined)
            record.removed.push(node.dataset.scene);
        for (const node of r.addedNodes)
          if (node.dataset?.storyStage !== undefined) {
            if (placed.has(node)) record.moved += 1;
            placed.add(node);
          }
      }
      record.maxLeave = Math.max(
        record.maxLeave,
        host.querySelectorAll(':scope > [data-stage-layer="leave"]').length,
      );
    }).observe(host, {
      childList: true,
      attributes: true,
      subtree: true,
      attributeFilter: ["data-stage-layer"],
    });
    /**
     * The stage's own animations: the ones it starts with `animate()` (the layers, a morph's
     * boxes, an auto step's entering parts). A scene's CSS animations (a loading panel easing
     * in, a hover tint) are the scene's, not the stage's.
     */
    const staged = (a) =>
      !(a instanceof CSSAnimation) && !(a instanceof CSSTransition);
    window.probe = {
      record,
      shadowRoots: () => shadowRoots(host),
      animations() {
        const all = new Set(host.getAnimations({ subtree: true }));
        for (const r of shadowRoots(host))
          for (const a of r.getAnimations()) all.add(a);
        return [...all].filter((a) =>
          Number.isFinite(a.effect?.getComputedTiming().activeDuration),
        );
      },
      /** Reads the stage now; with `pause`, every animation first at its midpoint. */
      read(pause) {
        const animations = window.probe.animations();
        if (pause)
          for (const a of animations) {
            a.pause();
            const t = a.effect.getComputedTiming();
            a.currentTime = t.delay + t.activeDuration * 0.5;
          }
        const style = (which) => {
          const el = layer(which);
          if (!el) return null;
          const s = getComputedStyle(el);
          return { opacity: Number(s.opacity), transform: s.transform };
        };
        return {
          layers: [...host.querySelectorAll(":scope > [data-stage-layer]")]
            .map((el) => `${el.dataset.stageLayer}:${el.dataset.scene}`)
            .sort((x, y) => y.localeCompare(x)),
          transition: host.dataset.transition ?? null,
          direction: host.dataset.direction ?? null,
          animations: animations.length,
          staged: animations.filter(staged).length,
          slowContent: animations.filter(
            (a) =>
              !staged(a) && a.effect.getComputedTiming().activeDuration > 1,
          ).length,
          enter: style("enter"),
          leave: style("leave"),
          enterDrawn: drawn(layer("enter")),
          leaveDrawn: drawn(layer("leave")),
          videos: document.querySelectorAll("video").length,
          playing: [...document.querySelectorAll("video")].filter(
            (v) => !v.paused,
          ).length,
          frames: document.querySelectorAll("iframe").length,
        };
      },
      /** Ends every running animation; resolves when the stage names nothing. */
      async end() {
        for (const a of window.probe.animations()) a.finish();
        for (let n = 0; n < 100 && host.hasAttribute("data-transition"); n++)
          await new Promise((r) => requestAnimationFrame(r));
        return window.probe.read(false);
      },
    };
  });
  return { page, errors, demoLoads };
}

/** One step (`next` or `back`), read at its midpoint, then finished and read again. */
const stepRead = (page, op) =>
  page.evaluate(async (op) => {
    const from = window.kindsHarness.session().snapshot().state.node;
    const to = await window.kindsHarness[op]();
    const mid = window.probe.read(true);
    const after = await window.probe.end();
    return { from, to, mid, after };
  }, op);

/** Waits until scene `to` (of kind `k`) is drawn; on timeout says what it shows. */
async function drawnScene(page, to, k) {
  const ready = ([to, k]) => {
    const el = document.querySelector(`[data-story-stage][data-scene="${to}"]`);
    if (!el || el.querySelector('[data-slot="scene-loading"]')) return false;
    if (k === "diagram" || k === "illustration")
      return el.querySelectorAll(".react-flow__node").length > 0;
    if (k === "image") return el.querySelector("img")?.complete === true;
    if (k === "document-excerpt")
      return el.innerText.includes("Internal words about the rollout");
    return true;
  };
  try {
    await page.waitForFunction(ready, [to, k], { timeout: 30000 });
  } catch {
    const shows = await page.evaluate(
      (to) =>
        document
          .querySelector(`[data-story-stage][data-scene="${to}"]`)
          ?.outerHTML.slice(0, 1500) ?? "no container",
      to,
    );
    throw new Error(`scene ${to} (${k}) never drew: ${shows}`);
  }
}

/** Whether a layer draws its scene: what each kind shows when it is drawn. */
const drawsKind = (kind, d) => {
  if (!d || d.loading > 0) return false;
  switch (kind) {
    case "slide":
      return d.slide === 1 && d.text > 0;
    case "diagram":
    case "illustration":
      return d.nodes > 0;
    case "document-excerpt":
      return d.excerpt;
    case "image":
      return d.img > 0;
    case "demo":
      return d.poster === 1 || d.frame === 1;
    case "video":
      return d.text > 0;
    default:
      return false;
  }
};

/** The checks of one step between two kinds. */
function stepOk(s, kind, transition, direction) {
  const { mid, after } = s;
  const fading = transition === "fade";
  const zoom =
    direction === "forward"
      ? scaleOf(mid.enter?.transform) < 1 && scaleOf(mid.leave?.transform) > 1
      : scaleOf(mid.enter?.transform) > 1 && scaleOf(mid.leave?.transform) < 1;
  return (
    mid.layers.join() === `leave:${s.from},enter:${s.to}` &&
    mid.transition === transition &&
    mid.direction === direction &&
    between(mid.enter.opacity, 0, 1) &&
    between(mid.leave.opacity, 0, 1) &&
    (fading || zoom) &&
    drawsKind(kind[s.from], mid.leaveDrawn) &&
    after.layers.join() === `enter:${s.to}` &&
    after.transition === null
  );
}

/**
 * The harness reaches modules the dependency scan misses (the excerpt's Markdown path, Monaco's
 * language data): Vite bundles them when a page first asks and, with HMR off, a page open then
 * mixes two copies of React. One walk through the route first, on a page that is then thrown
 * away, and a wait until no dependency is left to bundle, so every page measured loads one copy.
 */
async function warmUp() {
  const { page } = await open();
  await page
    .evaluate(async () => {
      for (const _ of window.kindsHarness.order.slice(1)) {
        await window.kindsHarness.next();
        await new Promise((r) => setTimeout(r, 400));
      }
    })
    .catch(() => undefined);
  await page.close();
  const optimizer = server.environments?.client?.depsOptimizer;
  for (let n = 0; n < 300; n += 1) {
    const pending = Object.keys(optimizer?.metadata?.discovered ?? {});
    if (pending.length === 0) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  await server.environments?.client?.waitForRequestsIdle?.();
}

try {
  await warmUp();
  const { page, errors, demoLoads } = await open();
  const { order, kind } = await page.evaluate(() => ({
    order: window.kindsHarness.order,
    kind: window.kindsHarness.kind,
  }));
  const expectFor = (to) => (kind[to] === "image" ? "zoom" : "fade");

  const forward = [];
  for (let i = 1; i < order.length; i += 1) {
    if (order[i - 1] === "demo") {
      // Start the demo: the step away must stop it.
      await page
        .locator('[data-slot="demo-start"]')
        .filter({ visible: true })
        .click();
      await page.waitForFunction(
        () => document.querySelector('[data-slot="demo-frame"]') !== null,
        null,
        { timeout: 15000 },
      );
    }
    let playedTo = null;
    if (order[i - 1] === "video") {
      await page
        .locator('[data-slot="video-play"]')
        .filter({ visible: true })
        .click();
      await page.waitForFunction(
        () =>
          (document.querySelector('[data-slot="video-player"]')?.currentTime ??
            0) > 0.5,
        null,
        { timeout: 15000 },
      );
      playedTo = await page.evaluate(
        () => document.querySelector('[data-slot="video-player"]').currentTime,
      );
    }
    // The scene entered has drawn before the next step leaves it (canvases lay out, pictures load).
    const s = await stepRead(page, "next");
    s.playedTo = playedTo;
    forward.push(s);
    await drawnScene(page, order[i], kind[order[i]]);
  }
  for (const s of forward)
    check(
      `forward ${kind[s.from]} to ${kind[s.to]}: a leave and an enter layer, the scene left still drawn, ${expectFor(s.to)} forward, then one layer`,
      stepOk(s, kind, expectFor(s.to), "forward"),
      s,
    );

  const demoStep = forward.find((s) => s.from === "demo");
  check(
    "demo: the step away stops it at once; the leave layer shows the poster, no frame anywhere, the page was loaded once",
    demoStep &&
      demoStep.mid.frames === 0 &&
      demoStep.mid.leaveDrawn?.poster === 1 &&
      demoLoads.length === 1,
    { mid: demoStep?.mid, demoLoads },
  );
  const videoStep = forward.find((s) => s.from === "video");
  check(
    "video: the step away stops it at once; the leave layer shows Resume, no <video> plays or exists anywhere",
    videoStep &&
      videoStep.playedTo > 0.5 &&
      videoStep.mid.videos === 0 &&
      videoStep.mid.playing === 0 &&
      videoStep.mid.leaveDrawn?.resume === 1,
    videoStep,
  );

  const backward = [];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const s = await stepRead(page, "back");
    backward.push(s);
    await drawnScene(page, order[i - 1], kind[order[i - 1]]);
  }
  // Back plays what led into the scene left: zoom out of the picture, fade elsewhere.
  for (const s of backward)
    check(
      `back ${kind[s.from]} to ${kind[s.to]}: a leave and an enter layer, the scene left still drawn, ${expectFor(s.from)} mirrored (back), then one layer`,
      stepOk(s, kind, expectFor(s.from), "back"),
      s,
    );
  const backToVideo = backward.find((s) => s.to === "video");
  const backToDemo = backward.find((s) => s.to === "demo");
  check(
    "going back never restarts the media: the video enters on Resume with no player, the demo on its poster with no frame, and neither loads again",
    backToVideo?.mid.videos === 0 &&
      backToVideo?.mid.enterDrawn?.resume === 1 &&
      backToDemo?.mid.frames === 0 &&
      backToDemo?.mid.enterDrawn?.poster === 1 &&
      demoLoads.length === 1,
    { video: backToVideo?.mid, demo: backToDemo?.mid, demoLoads },
  );

  const rapid = await page.evaluate(async () => {
    const { next } = window.kindsHarness;
    window.probe.record.maxLeave = 0;
    const seen = [];
    // Each step lands while the one before still plays: nothing is finished in between.
    for (let n = 0; n < 3; n += 1) {
      await next();
      seen.push(window.probe.read(false).layers);
    }
    const after = await window.probe.end();
    return { seen, maxLeave: window.probe.record.maxLeave, after };
  });
  check(
    "quick steps across slide, diagram, illustration and excerpt: never more than one leave layer; the last scene stands alone",
    rapid.maxLeave === 1 &&
      rapid.seen.every(
        (layers) => layers.filter((l) => l.startsWith("leave:")).length === 1,
      ) &&
      rapid.after.layers.join() === `enter:${order[3]}`,
    rapid,
  );
  const record = await page.evaluate(() => window.probe.record);
  check(
    "no scene container is ever removed from the stage or put back (a moved frame reloads, a moved player stops)",
    record.removed.length === 0 && record.moved === 0,
    record,
  );
  check("no page errors", errors.length === 0, errors);
  await page.close();

  /** Two steps on a page that must play nothing. */
  const motionless = async (query, media) => {
    const opened = await open(query, media);
    const out = await opened.page.evaluate(async () => {
      const steps = [];
      for (let n = 0; n < 2; n += 1) {
        await window.kindsHarness.next();
        steps.push(window.probe.read(false));
        await window.probe.end();
      }
      return { steps, maxLeave: window.probe.record.maxLeave };
    });
    out.errors = opened.errors;
    await opened.page.close();
    return out;
  };
  /** `content`: the scenes' own CSS motion obeys the setting too (reduced motion, not render). */
  const still = (out, content) =>
    out.maxLeave === 0 &&
    out.errors.length === 0 &&
    out.steps.every(
      (s) =>
        s.staged === 0 &&
        (!content || s.slowContent === 0) &&
        s.layers.length === 1 &&
        s.layers[0].startsWith("enter:") &&
        s.transition === "none" &&
        s.direction === "forward",
    );
  const system = await motionless("", { reducedMotion: "reduce" });
  check(
    "reduced motion (the system setting): the stage animates nothing, no scene motion outlasts a millisecond, no leave layer, the stage says none",
    still(system, true),
    system,
  );
  const own = await motionless("&motion=reduced", {
    reducedMotion: "no-preference",
  });
  check(
    "reduced motion (Atlas's own setting): the stage animates nothing, no scene motion outlasts a millisecond, no leave layer, the stage says none",
    still(own, true),
    own,
  );
  const render = await motionless("&render=1", {
    reducedMotion: "no-preference",
  });
  check(
    "render mode: the stage animates nothing, no leave layer, the stage says none",
    still(render, false),
    render,
  );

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
  await rm(work, { recursive: true, force: true });
}
process.exit(failed || checks.length !== EXPECTED_CHECKS ? 1 : 0);
