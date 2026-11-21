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
const checks = [];
const check = (name, ok, detail) =>
  checks.push({ name, ok: Boolean(ok), detail });
const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);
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
    const { prepare, start } = window.stageHarness;
    const probe = window.probe;
    start(await prepare("b"), { transition: "auto", direction: "forward" });
    return {
      layers: probe.layers(),
      animations: probe.animations().length,
      transition: window.stageHarness.host.dataset.transition ?? null,
    };
  });
  check(
    "reduced motion: the change is instant",
    reduced.layers.join() === "enter:b" &&
      reduced.animations === 0 &&
      reduced.transition === null,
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
process.exit(failed || checks.length !== 15 ? 1 : 0);
