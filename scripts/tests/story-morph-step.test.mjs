/**
 * DG-369: the auto morph on the player's one stage (src/story-player/stage/player-stage.ts and
 * scene-stage.ts) as the sessions drive it (RS-32 motion contract sections 2 and 5, identity
 * contract section 5). In jsdom, with `Element.animate` stubbed to record each animation and
 * each paired box given a place on the page:
 *
 * - pairing follows the step actually taken: on a route, into a detour and back out of it, on a
 *   go-to, on Back, and on the route again after a detour, a paired box starts its morph where it
 *   was in the scene left, never where it is on the previous slide in source order;
 * - a paired element's `speed`, `delay` and `easing` (setBuild's keys, written by the renderer as
 *   `data-speed`, `data-delay`, `data-easing`) time its morph, `speed` read against the design's
 *   `motion.speeds`; without them it takes the scene transition's timing.
 *
 * Run: node --test scripts/tests/story-morph-step.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createPlayerStage } = await load(
  "src/story-player/stage/player-stage.ts",
);
const { STAGE_EASINGS } = await load("src/story-player/stage/scene-stage.ts");

/** A jsdom page whose animations are recorded and run until a step or `finish()` ends them. */
function page() {
  const dom = new JSDOM("<!doctype html><body><main></main></body>", {
    url: "https://atlas.test/",
  });
  const { window } = dom;
  Object.assign(globalThis, {
    window,
    document: window.document,
    getComputedStyle: window.getComputedStyle.bind(window),
  });
  const made = [];
  window.HTMLElement.prototype.animate = function (frames, timing) {
    let settle;
    const finished = new Promise((resolve, reject) => {
      settle = { resolve, reject };
    });
    finished.catch(() => undefined);
    const animation = {
      target: this,
      frames,
      timing,
      finished,
      cancel() {
        settle.reject(new window.DOMException("cancelled", "AbortError"));
      },
      addEventListener() {},
    };
    made.push(animation);
    return animation;
  };
  const host = window.document.querySelector("main");
  return { dom, host, made };
}

/**
 * A container as the runtime keeps one: a slide drawn with `auto-animate` or not, holding
 * elements `{ id, left, attrs, children }` placed `left` px from the page's edge.
 */
function scene(host, key, { autoAnimate = false, elements = [] } = {}) {
  const el = document.createElement("section");
  el.dataset.key = key;
  el.dataset.storyStage = "";
  el.hidden = true;
  // As the slide adapter draws one: its transition (here the story's fade) and auto-animate.
  const frame = document.createElement("div");
  frame.dataset.slideTransition = "fade";
  if (autoAnimate) frame.dataset.slideAutoAnimate = "true";
  const draw = (parent, spec) => {
    const box = document.createElement("div");
    box.dataset.id = spec.id;
    for (const [name, value] of Object.entries(spec.attrs ?? {}))
      box.setAttribute(name, value);
    const left = spec.left ?? 0;
    box.getBoundingClientRect = () => ({
      left,
      top: 0,
      right: left + 50,
      bottom: 50,
      width: 50,
      height: 50,
      x: left,
      y: 0,
    });
    for (const child of spec.children ?? []) draw(box, child);
    parent.append(box);
  };
  for (const spec of elements) draw(frame, spec);
  el.append(frame);
  host.append(el);
  return el;
}

/** One step as a session takes it: prepare, the runtime enters `to`, play. */
/**
 * One step as a session takes it: prepare, the runtime enters `to`, play. Resolves once the
 * stage has started the transition (a morph waits for the scene entered to lay out first).
 */
async function step(player, from, to, nav, els, edgeId = null) {
  player.prepare(els[from], els[to]);
  const played = player.play({ from, to, nav, edgeId }, els[from], els[to]);
  const host = els[to].parentElement;
  for (let n = 0; n < 50 && !host.hasAttribute("data-transition"); n++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  return played;
}

/** The x the morph of box `id` in scene `el` starts from, as a translate, px; null if none. */
function morphFrom(made, el, id) {
  const target = el.querySelector(`[data-id="${id}"]`);
  const morph = made.findLast(
    (a) => a.target === target && typeof a.frames[0]?.transform === "string",
  );
  const match = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\)$/.exec(
    morph?.frames[0].transform ?? "",
  );
  return match ? Number(match[1]) : null;
}

test("pairing follows the step actually taken: route, detour, go-to, Back, and the route after a detour", async () => {
  const { dom, host, made } = page();
  // Source order a, b, d, c: the previous slide of d is b and of c is d, never the scene left.
  const at = { a: 0, b: 100, d: 400, c: 250 };
  const els = Object.fromEntries(
    Object.entries(at).map(([key, left]) => [
      key,
      scene(host, key, {
        autoAnimate: key !== "a",
        elements: [{ id: "b-move", left }],
      }),
    ]),
  );
  const manifest = {
    scenes: ["a", "b", "d", "c"].map((id) => ({ id })),
    connections: [
      { id: "cn-detail", from: "a", to: "d", meaning: "explore" },
      { id: "cn-jump", from: "c", to: "d", meaning: "goto" },
    ],
  };
  const player = createPlayerStage(host, {
    manifest: () => manifest,
    reducedMotion: () => false,
  });
  player.show(els.a);
  const walk = [
    // [from, to, nav, edge, the translate the box in `to` starts at: left of from − left of to]
    ["a", "b", "continue", null, at.a - at.b],
    ["b", "c", "continue", null, at.b - at.c],
    ["c", "b", "back", null, at.c - at.b],
    ["b", "a", "back", null, at.b - at.a],
    ["a", "d", "explore", "cn-detail", at.a - at.d],
    ["d", "a", "return", null, at.d - at.a],
    ["a", "b", "continue", null, at.a - at.b],
    ["b", "c", "continue", null, at.b - at.c],
    ["c", "d", "goto", "cn-jump", at.c - at.d],
    ["d", "c", "back", null, at.d - at.c],
  ];
  for (const [from, to, nav, edge, expected] of walk) {
    const played = await step(player, from, to, nav, els, edge);
    const label = `${from} to ${to} (${nav})`;
    assert.equal(played.transition, "auto", `${label}: auto plays`);
    assert.equal(
      played.direction,
      nav === "back" || nav === "return" ? "back" : "forward",
      `${label}: direction`,
    );
    assert.equal(
      morphFrom(made, els[to], "b-move"),
      expected,
      `${label}: the box starts where it was in the scene left`,
    );
    player.finish();
  }
  dom.window.close();
});

test("a scene entered with auto-animate pairs with the scene left only: no pair there, no morph", async () => {
  const { dom, host, made } = page();
  const els = {
    a: scene(host, "a", { elements: [{ id: "b-move", left: 0 }] }),
    x: scene(host, "x", { elements: [{ id: "b-other", left: 0 }] }),
    b: scene(host, "b", {
      autoAnimate: true,
      elements: [{ id: "b-move", left: 100 }],
    }),
  };
  // In source order `a` comes right before `b` and pairs with it; the step comes from `x`.
  const manifest = {
    scenes: ["a", "b", "x"].map((id) => ({ id })),
    connections: [{ id: "cn-jump", from: "x", to: "b", meaning: "goto" }],
  };
  const player = createPlayerStage(host, {
    manifest: () => manifest,
    reducedMotion: () => false,
  });
  player.show(els.x);
  const played = await step(player, "x", "b", "goto", els, "cn-jump");
  assert.equal(played.transition, "fade", "nothing pairs with x: fade");
  assert.equal(morphFrom(made, els.b, "b-move"), null, "no morph");
  player.finish();
  dom.window.close();
});

test("a paired element's speed, delay and easing time its morph; speed is the design's", async () => {
  const { dom, host, made } = page();
  const els = {
    a: scene(host, "a", {
      elements: [
        { id: "b-move", left: 0, children: [{ id: "c-move", left: 0 }] },
        { id: "b-plain", left: 0 },
      ],
    }),
    b: scene(host, "b", {
      autoAnimate: true,
      elements: [
        {
          id: "b-move",
          left: 100,
          attrs: {
            "data-speed": "slow",
            "data-delay": "3",
            "data-easing": "exit",
          },
          children: [{ id: "c-move", left: 100 }],
        },
        { id: "b-plain", left: 60 },
        { id: "b-new", left: 0, attrs: { "data-speed": "fast" } },
      ],
    }),
  };
  const design = { motion: { speeds: { fast: 150, base: 500, slow: 1100 } } };
  const player = createPlayerStage(host, {
    manifest: () => ({ scenes: [{ id: "a" }, { id: "b" }], connections: [] }),
    design: () => design,
    reducedMotion: () => false,
  });
  player.show(els.a);
  const played = await step(player, "a", "b", "continue", els);
  assert.equal(played.transition, "auto");
  assert.equal(
    played.duration,
    500,
    "the scene transition is the design's base",
  );
  const timingOf = (id) =>
    made.findLast((a) => a.target === els.b.querySelector(`[data-id="${id}"]`))
      ?.timing;
  const timed = timingOf("b-move");
  assert.deepEqual(
    { duration: timed?.duration, delay: timed?.delay, easing: timed?.easing },
    { duration: 1100, delay: 300, easing: STAGE_EASINGS.exit },
    "the box's own speed (the design's slow), delay and easing",
  );
  assert.deepEqual(
    {
      duration: timingOf("b-plain")?.duration,
      delay: timingOf("b-plain")?.delay,
      easing: timingOf("b-plain")?.easing,
    },
    { duration: 500, delay: 0, easing: STAGE_EASINGS.standard },
    "a pair without its own keys takes the scene transition's timing",
  );
  assert.equal(
    timingOf("c-move")?.duration,
    500,
    "a paired child without keys interpolates on the scene transition's timing",
  );
  assert.equal(
    timingOf("b-new")?.duration,
    150,
    "an unpaired element fades in at its own speed, the design's fast",
  );
  player.finish();

  // A design that names no speeds: the contract's defaults.
  design.motion = {};
  await step(player, "b", "a", "continue", els);
  player.finish();
  await step(player, "a", "b", "continue", els);
  assert.equal(timingOf("b-move")?.duration, 700, "slow is 700 ms by default");
  player.finish();
  dom.window.close();
});
