/**
 * DG-367 browser proof of the player's one stage (src/story-player/stage/scene-stage.ts) with
 * real slide scenes, on its harness (tests/story-player/slide-harness/stage.html: three slides
 * drawn by the real slide scene adapter, each in its own shadow root). It repeats the 15 checks
 * of the RS-32 spike (scripts/spikes/rs32/morph/measure.mjs) inside Atlas. Served by a
 * throwaway Vite server on port 5367 + the local testPortOffset (override with
 * ATLAS_STAGE_PORT); needs no database, no `pnpm dev`, and writes nothing.
 *
 * Every change is paused at the midpoint of each of its animations and read. Elements of a
 * slide are found inside its shadow root; animations are gathered from the stage and from every
 * open shadow root under it.
 *
 * Beyond the spike (DG-367 review): the 15 resolution cases of the RS-32 fixture, each played on
 * the stage and read off its attributes; `slide` mirrored going back; an instant step that still
 * names itself; the design's stage transition beating `fade`; a slide changing to a picture
 * scene (the real image adapter) and back; a slide changing to a diagram scene (the real canvas
 * scene adapter) and back (motion contract §10: slide to diagram and diagram to slide both
 * transition).
 *
 * Run: node scripts/tests/story-scene-stage-browser.mjs
 */
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STAGE_PORT ?? testPort(5367));
const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/slide-harness/stage.html"],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});

let failed = 1;
/** The spike's 15 checks, the DG-367 review's 6 and its fix round's 2 (slide and diagram). */
const EXPECTED_CHECKS = 23;
const checks = [];
const check = (name, ok, detail) =>
  checks.push({ name, ok: Boolean(ok), detail });
const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);
/** The horizontal translation of a computed transform, in px (0 for none). */
const translateXOf = (transform) => {
  const m = /^matrix(3d)?\(([^)]*)\)$/.exec(transform ?? "");
  if (!m) return 0;
  const values = m[2].split(",").map(Number);
  return m[1] ? values[12] : values[4];
};
const scaleOf = (transform) =>
  transform && transform !== "none"
    ? Number(transform.match(/matrix\(([^,]+)/)?.[1])
    : 1;
/** `rgb(r, g, b)` or `rgba(r, g, b, a)` as four numbers (alpha 1 when absent). */
const channels = (colour) => {
  const [r, g, b, a = 1] = (colour.match(/[\d.]+/g) ?? []).map(Number);
  return [r, g, b, a];
};
const colourBetween = (mid, a, b) => {
  const [m, x, y] = [mid, a, b].map(channels);
  const moving = m.map((_, i) => x[i] !== y[i]);
  return (
    moving.some(Boolean) &&
    m.every((v, i) => (moving[i] ? between(v, x[i], y[i]) : v === x[i]))
  );
};

// The picture scene's bytes (the image adapter asks the asset route of its revision).
await page.route("**/api/v1/assets/stage-picture/content**", (route) =>
  route.fulfill({
    status: 200,
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#888"/></svg>',
  }),
);

try {
  await page.goto(
    `${origin}/tests/story-player/slide-harness/stage.html?theme=light`,
  );
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 60000 });

  // The probe: shadow-piercing reads of the stage, in the page.
  await page.evaluate(() => {
    const { host } = window.stageHarness;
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
    /** The drawn slide canvas of a stage layer (`enter` or `leave`). */
    const canvas = (layer) =>
      host
        .querySelector(
          `[data-stage-layer=${layer}] [aria-roledescription="slide"]`,
        )
        ?.shadowRoot?.querySelector('.sv-layer:not([data-phase="leave"])') ??
      null;
    window.probe = {
      shadowRoots: () => shadowRoots(host),
      /** Every animation of the stage, its layers and every shadow root under it. */
      animations() {
        const all = new Set(host.getAnimations({ subtree: true }));
        for (const r of shadowRoots(host))
          for (const a of r.getAnimations()) all.add(a);
        return [...all];
      },
      /** How many of those `host.getAnimations({ subtree: true })` alone sees. */
      lightAnimations: () => host.getAnimations({ subtree: true }).length,
      el: (layer, id) => canvas(layer)?.querySelector(`[data-id="${id}"]`),
      layers: () =>
        [...host.querySelectorAll(":scope > [data-stage-layer]")].map(
          (el) => `${el.dataset.stageLayer}:${el.dataset.scene}`,
        ),
      leftovers: () =>
        shadowRoots(host).reduce(
          (n, r) => n + r.querySelectorAll("[data-morph]").length,
          host.querySelectorAll("[data-morph]").length,
        ) +
        (host.hasAttribute("data-transition") ? 1 : 0) +
        (host.hasAttribute("data-direction") ? 1 : 0),
      read(el) {
        if (!el) return null;
        const style = getComputedStyle(el);
        return {
          rect: el.getBoundingClientRect().toJSON(),
          background: style.backgroundColor,
          fontSize: style.fontSize,
          opacity: style.opacity,
          transform: style.transform,
        };
      },
    };
  });

  /** Starts a change to `name`, pauses every animation at `at` of its length, reads the stage. */
  const sample = (name, transition, direction, at) =>
    page.evaluate(
      async ([name, transition, direction, at]) => {
        const { stage, host, prepare, start } = window.stageHarness;
        const probe = window.probe;
        const ids = ["b-engine", "p-engine", "h-engine"];
        const before = Object.fromEntries(
          ids.map((id) => [id, probe.read(probe.el("enter", id))]),
        );
        const next = await prepare(name);
        start(next, { transition, direction });
        const animations = probe.animations();
        for (const animation of animations) {
          animation.pause();
          const t = animation.effect.getComputedTiming();
          animation.currentTime = t.delay + t.activeDuration * at;
        }
        const mid = Object.fromEntries(
          ids.map((id) => [id, probe.read(probe.el("enter", id))]),
        );
        const engine = probe.el("enter", "b-engine");
        const matrix = engine
          ? new DOMMatrix(getComputedStyle(engine).transform)
          : null;
        const layer = (name) =>
          host.querySelector(`:scope > [data-stage-layer=${name}]`);
        const out = {
          layers: probe.layers(),
          transition: host.dataset.transition ?? null,
          direction: host.dataset.direction ?? null,
          animations: animations.length,
          lightAnimations: probe.lightAnimations(),
          before,
          mid,
          engineScale: matrix ? [matrix.a, matrix.d] : null,
          enterLayerTransform: layer("enter")
            ? getComputedStyle(layer("enter")).transform
            : null,
          leaveLayerTransform: layer("leave")
            ? getComputedStyle(layer("leave")).transform
            : null,
          newBoxOpacity: probe.el("enter", "b-apps")
            ? getComputedStyle(probe.el("enter", "b-apps")).opacity
            : null,
        };
        stage.finish();
        out.after = {
          layers: probe.layers(),
          leftovers: probe.leftovers(),
          ...Object.fromEntries(
            ids.map((id) => [id, probe.read(probe.el("enter", id))]),
          ),
        };
        return out;
      },
      [name, transition, direction, at],
    );

  const pairs = {
    ab: await page.evaluate(() => window.stageHarness.pairing("a", "b")),
    bc: await page.evaluate(() => window.stageHarness.pairing("b", "c")),
  };
  check(
    "pairing a>b: boxes and their parts by id, the title by role, the paragraph by text; the new box enters",
    JSON.stringify(pairs.ab) ===
      JSON.stringify({
        pairs: [
          "b-sources>b-sources:id",
          "b-engine>b-engine:id",
          "h-engine>h-engine:id",
          "p-engine>p-engine:id",
          "title>title:role",
          "paragraph>paragraph:text",
        ],
        enter: ["b-apps"],
        leave: [],
      }),
    pairs.ab,
  );
  check(
    "pairing b>c: only the title pairs; the boxes, their parts and the paragraph leave, the diagram enters",
    JSON.stringify(pairs.bc) ===
      JSON.stringify({
        pairs: ["title>title:role"],
        enter: ["e-layers"],
        leave: [
          "paragraph",
          "b-sources",
          "b-engine",
          "h-engine",
          "p-engine",
          "b-apps",
        ],
      }),
    pairs.bc,
  );

  // At its very start the morph draws each pair where it was: the box (through the slide
  // canvas's scale) and the heading inside it, which travels with its box.
  const start0 = await sample("b", "auto", "forward", 0);
  await sample("a", "none", "forward", 0);
  const near = (a, b) =>
    Math.abs(a.left - b.left) < 1.5 && Math.abs(a.top - b.top) < 1.5;
  const auto = await sample("b", "auto", "forward", 0.5);
  check(
    "auto: a leave layer and an enter layer share the stage",
    auto.layers.join() === "leave:a,enter:b",
    auto.layers,
  );
  check(
    "auto: the stage names transition and direction",
    auto.transition === "auto" && auto.direction === "forward",
    [auto.transition, auto.direction],
  );
  check(
    "auto: the paired box starts where it was and is between its old and new place and size at the midpoint; the heading in it travels with it",
    near(start0.mid["b-engine"].rect, start0.before["b-engine"].rect) &&
      near(start0.mid["h-engine"].rect, start0.before["h-engine"].rect) &&
      between(
        auto.mid["b-engine"].rect.left,
        auto.before["b-engine"].rect.left,
        auto.after["b-engine"].rect.left,
      ) &&
      between(
        auto.mid["b-engine"].rect.top,
        auto.before["b-engine"].rect.top,
        auto.after["b-engine"].rect.top,
      ) &&
      between(
        auto.mid["b-engine"].rect.width,
        auto.before["b-engine"].rect.width,
        auto.after["b-engine"].rect.width,
      ),
    {
      start: [start0.before["b-engine"].rect, start0.mid["b-engine"].rect],
      heading: [start0.before["h-engine"].rect, start0.mid["h-engine"].rect],
      from: auto.before["b-engine"].rect,
      mid: auto.mid["b-engine"].rect,
      to: auto.after["b-engine"].rect,
    },
  );
  check(
    "auto: text is not stretched (no scale in the transform)",
    auto.engineScale?.[0] === 1 && auto.engineScale?.[1] === 1,
    auto.engineScale,
  );
  check(
    "auto: fill and type size interpolate (the paired card's fill, the paired heading's size)",
    colourBetween(
      auto.mid["p-engine"].background,
      auto.before["p-engine"].background,
      auto.after["p-engine"].background,
    ) &&
      between(
        parseFloat(auto.mid["h-engine"].fontSize),
        parseFloat(auto.before["h-engine"].fontSize),
        parseFloat(auto.after["h-engine"].fontSize),
      ),
    {
      fill: [
        auto.before["p-engine"].background,
        auto.mid["p-engine"].background,
        auto.after["p-engine"].background,
      ],
      size: [
        auto.before["h-engine"].fontSize,
        auto.mid["h-engine"].fontSize,
        auto.after["h-engine"].fontSize,
      ],
    },
  );
  check(
    "auto: the unpaired box fades in",
    between(Number(auto.newBoxOpacity), 0, 1),
    auto.newBoxOpacity,
  );
  check(
    "after: one layer, nothing left behind",
    auto.after.layers.join() === "enter:b" && auto.after.leftovers === 0,
    auto.after,
  );

  const back = await sample("a", "auto", "back", 0.5);
  check(
    "back: the same pair moves the other way",
    back.transition === "auto" &&
      back.direction === "back" &&
      Math.sign(
        back.after["b-engine"].rect.left - back.before["b-engine"].rect.left,
      ) ===
        -Math.sign(
          auto.after["b-engine"].rect.left - auto.before["b-engine"].rect.left,
        ) &&
      between(
        back.mid["b-engine"].rect.left,
        back.before["b-engine"].rect.left,
        back.after["b-engine"].rect.left,
      ),
    {
      from: back.before["b-engine"].rect.left,
      mid: back.mid["b-engine"].rect.left,
      to: back.after["b-engine"].rect.left,
    },
  );

  const slideOn = await sample("b", "slide", "forward", 0.5);
  const slideBack = await sample("a", "slide", "back", 0.5);
  check(
    "slide: forward enters from the right and leaves to the left; back is mirrored",
    slideOn.transition === "slide" &&
      slideOn.direction === "forward" &&
      slideOn.layers.join() === "leave:a,enter:b" &&
      translateXOf(slideOn.enterLayerTransform) > 0 &&
      translateXOf(slideOn.leaveLayerTransform) < 0 &&
      slideBack.transition === "slide" &&
      slideBack.direction === "back" &&
      slideBack.layers.join() === "leave:b,enter:a" &&
      translateXOf(slideBack.enterLayerTransform) < 0 &&
      translateXOf(slideBack.leaveLayerTransform) > 0,
    {
      forward: [slideOn.enterLayerTransform, slideOn.leaveLayerTransform],
      back: [slideBack.enterLayerTransform, slideBack.leaveLayerTransform],
    },
  );

  const instant = await page.evaluate(async () => {
    const { prepare, start, settled, host } = window.stageHarness;
    start(await prepare("b"), { transition: "none", direction: "back" });
    const during = {
      layers: window.probe.layers(),
      animations: window.probe.animations().length,
      transition: host.dataset.transition ?? null,
      direction: host.dataset.direction ?? null,
    };
    await settled();
    return {
      during,
      after: {
        layers: window.probe.layers(),
        leftovers: window.probe.leftovers(),
      },
    };
  });
  check(
    "none: the step is instant and still names itself (transition none, its direction), then nothing is left",
    instant.during.layers.join() === "enter:b" &&
      instant.during.animations === 0 &&
      instant.during.transition === "none" &&
      instant.during.direction === "back" &&
      instant.after.layers.join() === "enter:b" &&
      instant.after.leftovers === 0,
    instant,
  );

  const resolved = await page.evaluate(async () => {
    const { prepare, start, stage, host, resolve, cases } = window.stageHarness;
    const out = [];
    let at = "b";
    for (const c of cases.cases) {
      const input = {
        design: c.design === null ? null : cases.designs[c.design],
        story: c.story,
        scene: c.scene,
        connection: c.connection,
        nav: c.nav,
        entered: c.entered ?? null,
        autoAnimate: c.autoAnimate ?? false,
        pairs: c.pairs ?? 0,
        reducedMotion: c.reducedMotion ?? false,
      };
      const result = resolve(input);
      at = at === "a" ? "b" : "a";
      start(await prepare(at), result);
      const layers = window.probe.layers();
      out.push({
        name: c.name,
        expect: c.expect,
        transition: host.dataset.transition ?? null,
        direction: host.dataset.direction ?? null,
        layers: layers.length,
      });
      stage.finish();
    }
    return out;
  });
  const wrong = resolved.filter(
    (r) =>
      r.transition !== r.expect.transition ||
      r.direction !== r.expect.direction ||
      r.layers !== (r.expect.transition === "none" ? 1 : 2),
  );
  check(
    "the 15 resolution cases: each result is on the stage's attributes, with two layers unless it is none",
    resolved.length === 15 && wrong.length === 0,
    wrong,
  );

  const staged = await page.evaluate(async () => {
    const { prepare, start, stage, host, resolve } = window.stageHarness;
    const result = resolve({
      design: { stage: { transition: "zoom" }, motion: { meaning: {} } },
      nav: "continue",
    });
    start(await prepare("b"), result);
    const out = {
      result,
      transition: host.dataset.transition ?? null,
      layers: window.probe.layers(),
    };
    stage.finish();
    return out;
  });
  check(
    "the design's stage transition beats fade: zoom plays",
    staged.result.transition === "zoom" &&
      staged.transition === "zoom" &&
      staged.layers.join() === "leave:a,enter:b",
    staged,
  );

  /** A change between a slide and the picture or the diagram scene, read at the midpoint. */
  const kinds = (name, direction) =>
    page.evaluate(
      async ([name, direction]) => {
        const { prepare, start, stage, host } = window.stageHarness;
        const next = await prepare(name);
        start(next, { transition: "fade", direction });
        // The stage's own animations (a loading scene may run an endless one of its own).
        for (const animation of window.probe.animations()) {
          const t = animation.effect.getComputedTiming();
          if (!Number.isFinite(t.activeDuration)) continue;
          animation.pause();
          animation.currentTime = t.delay + t.activeDuration * 0.5;
        }
        const layer = (which) =>
          host.querySelector(`:scope > [data-stage-layer=${which}]`);
        const out = {
          layers: window.probe.layers(),
          transition: host.dataset.transition ?? null,
          enter: Number(getComputedStyle(layer("enter")).opacity),
          leave: Number(getComputedStyle(layer("leave")).opacity),
          picture: Boolean(layer("enter")?.querySelector("img")),
          canvas: Boolean(
            layer("enter")?.querySelector('[data-slot="canvas-scene"]'),
          ),
          leavingCanvas: Boolean(
            layer("leave")?.querySelector('[data-slot="canvas-scene"]'),
          ),
        };
        stage.finish();
        out.after = window.probe.layers();
        return out;
      },
      [name, direction],
    );
  const toPicture = await kinds("img", "forward");
  check(
    "slide to picture: a leave and an enter layer, the picture fading in over the slide fading out",
    toPicture.layers.join() === "leave:b,enter:img" &&
      toPicture.transition === "fade" &&
      between(toPicture.enter, 0, 1) &&
      between(toPicture.leave, 0, 1) &&
      toPicture.picture &&
      toPicture.after.join() === "enter:img",
    toPicture,
  );
  const fromPicture = await kinds("a", "back");
  check(
    "picture to slide: the same, the other way",
    fromPicture.layers.join() === "leave:img,enter:a" &&
      fromPicture.transition === "fade" &&
      between(fromPicture.enter, 0, 1) &&
      between(fromPicture.leave, 0, 1) &&
      fromPicture.after.join() === "enter:a",
    fromPicture,
  );
  const toDiagram = await kinds("diagram", "forward");
  // The diagram has drawn its nodes once the change is over (the canvas pane draws them).
  const drawn = await page
    .waitForFunction(
      () =>
        window.stageHarness.host.querySelectorAll(
          ':scope > [data-stage-layer=enter] [data-slot="canvas-scene"] .react-flow__node',
        ).length > 0,
      null,
      { timeout: 15000 },
    )
    .then(
      () => true,
      () => false,
    );
  check(
    "slide to diagram: a leave and an enter layer, the diagram fading in over the slide fading out",
    toDiagram.layers.join() === "leave:a,enter:diagram" &&
      toDiagram.transition === "fade" &&
      between(toDiagram.enter, 0, 1) &&
      between(toDiagram.leave, 0, 1) &&
      toDiagram.canvas &&
      toDiagram.after.join() === "enter:diagram" &&
      drawn,
    { ...toDiagram, drawn },
  );
  const fromDiagram = await kinds("a", "back");
  check(
    "diagram to slide: the same, the other way, the diagram still drawn while it leaves",
    fromDiagram.layers.join() === "leave:diagram,enter:a" &&
      fromDiagram.transition === "fade" &&
      between(fromDiagram.enter, 0, 1) &&
      between(fromDiagram.leave, 0, 1) &&
      fromDiagram.leavingCanvas &&
      fromDiagram.after.join() === "enter:a",
    fromDiagram,
  );

  const zoomIn = await sample("c", "zoom", "forward", 0.5);
  check(
    "explore: the entering layer grows, the leaving layer grows past it",
    zoomIn.transition === "zoom" &&
      scaleOf(zoomIn.enterLayerTransform) < 1 &&
      scaleOf(zoomIn.leaveLayerTransform) > 1,
    [zoomIn.enterLayerTransform, zoomIn.leaveLayerTransform],
  );
  const zoomOut = await sample("a", "zoom", "back", 0.5);
  check(
    "return: the reverse",
    zoomOut.direction === "back" &&
      scaleOf(zoomOut.enterLayerTransform) > 1 &&
      scaleOf(zoomOut.leaveLayerTransform) < 1,
    [zoomOut.enterLayerTransform, zoomOut.leaveLayerTransform],
  );

  const rapid = await page.evaluate(async () => {
    const { prepare, start, settled } = window.stageHarness;
    const probe = window.probe;
    const [b, c, a] = [
      await prepare("b"),
      await prepare("c"),
      await prepare("a"),
    ];
    start(b, { transition: "slide", direction: "forward" });
    start(c, { transition: "slide", direction: "forward" });
    const during = probe.layers();
    start(a, { transition: "fade", direction: "back", duration: 60 });
    const third = probe.layers();
    await settled();
    return { during, third, after: probe.layers() };
  });
  check(
    "rapid changes: never more than one leave layer, and the last scene stands alone at the end",
    rapid.during.join() === "leave:b,enter:c" &&
      rapid.third.join() === "leave:c,enter:a" &&
      rapid.after.join() === "enter:a",
    rapid,
  );

  await page.emulateMedia({ reducedMotion: "reduce" });
  const reduced = await page.evaluate(async () => {
    const { prepare, start, settled, host } = window.stageHarness;
    const probe = window.probe;
    start(await prepare("b"), { transition: "auto", direction: "forward" });
    const out = {
      layers: probe.layers(),
      animations: probe.animations().length,
      transition: host.dataset.transition ?? null,
      direction: host.dataset.direction ?? null,
    };
    await settled();
    out.after = host.dataset.transition ?? null;
    return out;
  });
  check(
    "reduced motion: the change is instant; the stage says none, then nothing",
    reduced.layers.join() === "enter:b" &&
      reduced.animations === 0 &&
      reduced.transition === "none" &&
      reduced.direction === "forward" &&
      reduced.after === null,
    reduced,
  );
  check("no page errors", errors.length === 0, errors);

  failed = checks.filter((c) => !c.ok).length;
  for (const c of checks)
    console.log(
      `${c.ok ? "ok" : "not ok"} - ${c.name}${c.ok ? "" : `\n      ${JSON.stringify(c.detail)}`}`,
    );
  console.log(
    `# shadow roots: the auto step made ${auto.animations} animations; host.getAnimations({ subtree: true }) alone saw ${auto.lightAnimations}`,
  );
  const diagnostics = await page.evaluate(() =>
    (window.stageHarness.diagnostics ?? []).map(
      (d) => `${d.severity ?? ""} ${d.code ?? ""} ${d.message ?? ""}`,
    ),
  );
  console.log(`# compiler on the scenes: ${JSON.stringify(diagnostics)}`);
  console.log(`\n${checks.length - failed} of ${checks.length} checks pass`);
} catch (error) {
  console.error(error);
  for (const c of checks) console.log(`${c.ok ? "ok" : "not ok"} - ${c.name}`);
  console.error("page errors:", errors);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed || checks.length !== EXPECTED_CHECKS ? 1 : 0);
