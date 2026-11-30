/**
 * DG-474 milestone 4: the live figure runtime (`runtime.mjs`), run on the real reference engine
 * (reached through the app's lazy loader) in a stand-in browser and stage, with no GPU: a fake
 * clock, fake on-screen entries, fake page visibility and a switchable reduced-motion query.
 * Checked, each against the engine's own state (view direction, zoom, the hero's targets):
 * - the intros: the model's own (stack, draw), none under reduced motion or on the host's word;
 * - hover, click and leave from a real pointer, on a tween hero and on a spring hero;
 * - turning stays inside the engine's limits and springs back after a release; the wheel zooms
 *   only with Ctrl (a plain wheel scrolls the page), a two-finger pinch zooms, zoom is clamped,
 *   a double click resets;
 * - reduced motion: no intro, the view stays where it is left; a change of the media query
 *   mounts the figure again with no intro;
 * - keyboard: arrows, Home and End walk the parts in model order and announce their titles;
 *   Enter or Space click the hero under the walk; Escape ends the walk and rests everything;
 *   leaving the figure ends the walk;
 * - touch: a tap on a part makes it active and clicks it; a tap beside every part clears it;
 * - the clock stops off screen and while the page is hidden;
 * - two figures are independent; dispose gives back the still; every failure leaves the still.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import YAML from "yaml";
import { TOKENS } from "../../src/illustration/kit/tokens.mjs";
import { insidePolygon } from "../../src/illustration/live/adapter.mjs";
import { loadLiveFigures } from "../../src/illustration/live/load.mjs";
import {
  chooseIntro,
  partName,
  startLiveFigure,
  walkOrder,
} from "../../src/illustration/live/runtime.mjs";
import { installDom, stageMaker } from "./helpers/live-figure-dom.mjs";

const MODELS = new URL(
  "../../src/illustration/figure/models/",
  import.meta.url,
);
const file = (name) =>
  YAML.parse(readFileSync(new URL(`${name}.figure.yaml`, MODELS), "utf8"));
const model = (name) => file(name).figure;
const tokens = Object.fromEntries(TOKENS.map((t) => [t, "rgb(1, 2, 3)"]));
const DEG = 180 / Math.PI;

/** A fake browser, a stage maker and a loader that keeps each mount, for one test. */
async function setup(t, domOptions) {
  const dom = installDom(domOptions);
  const stages = stageMaker();
  const handles = [];
  const mounts = [];
  t.after(() => {
    for (const h of handles) h.dispose();
    dom.restore();
  });
  const lib = await loadLiveFigures();
  const load = async () => ({
    ...lib,
    mountLiveFigure(el, figure, options) {
      const made = lib.mountLiveFigure(el, figure, options);
      mounts.push({ el, options, made });
      return made;
    },
  });
  /** Starts a figure in a fresh container holding a still; resolves once it is mounted. */
  const start = async (name = "line-compute-store", extra = {}) => {
    const el = document.createElement("div");
    const still = document.createElement("svg");
    el.appendChild(still);
    document.body.appendChild(el);
    const said = [];
    const active = [];
    const h = startLiveFigure(el, model(name), {
      tokens,
      theme: "light",
      parts: file(name).parts,
      createStage: stages.make,
      load,
      announce: (text) => said.push(text),
      onActive: (id) => active.push(id),
      ...extra,
    });
    handles.push(h);
    const how = await h.ready;
    const mounted = () => mounts.filter((m) => m.el === el).at(-1);
    return {
      el,
      still,
      h,
      how,
      said,
      active,
      mounted,
      get m() {
        return mounted()?.made;
      },
      get fig() {
        return stages.made.at(-1)?.plates.get(el)?.fig;
      },
    };
  };
  /** Frames until the figure sleeps (at most `max`); returns how many ran. */
  const settle = (f, max = 1000) => {
    dom.intersect(f.el, true);
    let n = 0;
    while (f.fig.running && n < max) {
      dom.advance(16);
      n += 1;
    }
    return n;
  };
  return { dom, stages, mounts, start, settle, lib, load };
}

/** The engine's view: azimuth and elevation in degrees, and the zoom against the rest view. */
const view = (fig) => {
  const [x, y, z] = fig.K.DV;
  const [a, b] = [fig.toClient([0, 0]), fig.toClient([100, 0])];
  return {
    az: Math.atan2(x, y) * DEG,
    el: Math.asin(z) * DEG,
    span: Math.hypot(b[0] - a[0], b[1] - a[1]),
  };
};
/** The client point at the middle of part `id`'s last hit area. */
const pointOn = (fig, id) => {
  const poly = fig.hits.filter((h) => h.id === id).at(-1).poly;
  const c = poly
    .reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0])
    .map((v) => v / poly.length);
  const [clientX, clientY] = fig.toClient(c);
  return { clientX, clientY };
};
const mouse = (at, extra = {}) => ({
  pointerId: 1,
  pointerType: "mouse",
  button: 0,
  ...at,
  ...extra,
});
const key = (el, k, extra = {}) => el.fire("keydown", { key: k, ...extra });

// ------------------------------------------------------------ pure parts

test("the intro is the model's own, the host's choice, or none under reduced motion", () => {
  assert.equal(chooseIntro({ intro: "stack" }), "stack");
  assert.equal(chooseIntro({ intro: "draw" }), "draw");
  assert.equal(chooseIntro({}), "stack");
  assert.equal(chooseIntro({ intro: "draw" }, { intro: "none" }), "none");
  assert.equal(chooseIntro({ intro: "draw" }, { intro: "spin" }), "draw");
  assert.equal(chooseIntro({ intro: "draw" }, { reduced: true }), "none");
  assert.equal(
    chooseIntro({ intro: "stack" }, { reduced: true, intro: "draw" }),
    "none",
  );
});

test("the walk is the model's part order; a part's name is its title or its humanised id", () => {
  const fig = model("line-compute-store");
  assert.deepEqual(
    walkOrder(fig),
    fig.parts.map((p) => p.id),
  );
  assert.deepEqual(walkOrder(fig, ["lid", "base"]), ["base", "lid"]);
  const titles = file("line-compute-store").parts;
  assert.equal(partName("lid", titles), "Store lid");
  assert.equal(partName("side_panel-2", {}), "Side panel 2");
  assert.equal(partName("x", { x: "  Named  " }), "Named");
});

// ------------------------------------------------------------ intros

test("the stack, draw and none intros reach the engine and play", async (t) => {
  const { start, settle } = await setup(t);
  const play = async (name, extra = {}) => {
    const f = await start(name, extra);
    assert.equal(f.how, "live");
    const frames = settle(f);
    assert.equal(f.fig.K.live, true, `${name}: the hand is on`);
    return { intro: f.mounted().options.intro, frames };
  };
  const stack = await play("line-compute-store");
  const draw = await play("turning-dial-instrument");
  const none = await play("line-compute-store", { intro: "none" });
  const dialNone = await play("turning-dial-instrument", { intro: "none" });
  assert.equal(stack.intro, "stack", "the store's model says stack");
  assert.equal(draw.intro, "draw", "the dial's model says draw");
  assert.equal(none.intro, "none");
  assert.ok(stack.frames > 30, `stack plays (${stack.frames} frames)`);
  assert.ok(draw.frames > 30, `draw plays (${draw.frames} frames)`);
  assert.ok(none.frames < 10 && dialNone.frames < 10, "none opens finished");
});

test("the first frame hides the still; the container says it is live", async (t) => {
  const { start, dom } = await setup(t);
  const f = await start();
  assert.equal(f.el.dataset.live, "live");
  assert.equal(f.still.style.opacity, undefined);
  dom.intersect(f.el, true);
  dom.advance(16);
  assert.equal(f.el.dataset.live, "drawn");
  assert.equal(f.still.style.opacity, "0");
  assert.equal(f.el.getAttribute("tabindex"), "0");
  assert.equal(f.el.getAttribute("role"), "group");
  assert.equal(
    f.el.getAttribute("aria-label"),
    "Live figure. Arrow keys step through its parts.",
  );
});

test("a host's name for the figure keeps the keyboard hint after it", async (t) => {
  const { start } = await setup(t);
  const f = await start("line-compute-store", { name: "The compute store." });
  assert.equal(
    f.el.getAttribute("aria-label"),
    "The compute store. Arrow keys step through its parts.",
  );
  const g = await start("line-crate", { name: "A crate" });
  assert.equal(
    g.el.getAttribute("aria-label"),
    "A crate. Arrow keys step through its parts.",
  );
  f.h.dispose();
  assert.equal(f.el.getAttribute("aria-label"), null);
});

/** The elements a Tab key reaches under `root`: a tabindex of 0 or more, no inert ancestor. */
const focusStops = (root) => {
  if (root.hasAttribute("inert")) return [];
  const own = Number(root.getAttribute("tabindex") ?? -1) >= 0 ? [root] : [];
  return own.concat(root.children.flatMap(focusStops));
};
/** Whether assistive technology can reach `el` (no aria-hidden or inert on it or above it). */
const exposed = (el) => {
  for (let n = el; n; n = n.parentNode)
    if (n.getAttribute?.("aria-hidden") === "true" || n.hasAttribute?.("inert"))
      return false;
  return true;
};

test("while live, the container is the only focus stop and the still is hidden from assistive technology", async (t) => {
  const { start, dom } = await setup(t);
  const el = document.createElement("div");
  const f = await start("line-crate", {
    still: (() => {
      const svg = document.createElement("svg");
      svg.setAttribute("tabindex", "0");
      svg.setAttribute("aria-label", "A crate");
      svg.setAttribute("aria-hidden", "false");
      el.appendChild(svg);
      return svg;
    })(),
  });
  // the still the host named, not the container's own
  const still = el.children[0];
  f.el.appendChild(still);
  dom.intersect(f.el, true);
  dom.advance(32);
  assert.equal(f.el.dataset.live, "drawn");
  assert.equal(still.getAttribute("aria-hidden"), "true");
  assert.equal(still.hasAttribute("inert"), true);
  assert.equal(exposed(still), false);
  assert.deepEqual(focusStops(f.el), [f.el]);

  f.h.dispose();
  assert.equal(
    still.getAttribute("aria-hidden"),
    "false",
    "the host's value is back",
  );
  assert.equal(still.hasAttribute("inert"), false);
  assert.equal(exposed(still), true);
  assert.deepEqual(focusStops(f.el), [still]);
});

// ------------------------------------------------------------ the hero from a pointer

for (const [name, clock] of [
  ["line-crate", "tween"],
  ["hinged-lid-case", "spring"],
]) {
  test(`a pointer hovers, clicks and leaves the hero on the ${clock}`, async (t) => {
    const { start, settle, dom } = await setup(t);
    const f = await start(name);
    settle(f);
    const hero = f.m.members[0];
    const at = pointOn(f.fig, hero);
    f.el.fire("pointermove", mouse(at));
    const hovered = f.m.targetOf(hero);
    assert.ok(hovered !== null, "the hover state is the target");
    assert.equal(f.active.at(-1), hero, "the pointed part is active");
    dom.advance(400);
    // the hover state may move the hero from under the pointer: follow it
    const on = pointOn(f.fig, hero);
    f.el.fire("pointermove", mouse(on));
    f.el.fire("pointerdown", mouse(on));
    f.el.fire("pointerup", mouse(on));
    const clicked = f.m.targetOf(hero);
    assert.ok(clicked !== null && clicked !== hovered, `clicked: ${clicked}`);
    dom.advance(400);
    f.el.fire("pointerleave", mouse(on));
    dom.advance(4000);
    assert.equal(
      f.m.targetOf(hero),
      null,
      "back to rest once the pointer left",
    );
  });
}

for (const [name, hero] of [
  ["hinged-lid-case", "lid"],
  ["line-compute-store", "lid"],
  ["line-crate", "lid"],
  ["line-gauge", "pointer"],
]) {
  test(`${name}: a 1 px move after the hover or the click never leaves the hero`, async (t) => {
    const { start, settle, dom } = await setup(t);
    const f = await start(name);
    settle(f);
    assert.ok(f.m.members.includes(hero), `${name} moves ${hero}`);
    // entry points: a grid over the hero's rest hit areas
    const polys = f.fig.hits.filter((h) => h.id === hero).map((h) => h.poly);
    const xs = polys.flat().map((q) => q[0]);
    const ys = polys.flat().map((q) => q[1]);
    const [x0, x1, y0, y1] = [
      Math.min(...xs),
      Math.max(...xs),
      Math.min(...ys),
      Math.max(...ys),
    ];
    const points = [];
    for (let i = 0; i <= 12; i += 1)
      for (let j = 0; j <= 12; j += 1) {
        const p = [x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * j) / 12];
        if (polys.some((poly) => insidePolygon(p, poly))) points.push(p);
      }
    assert.ok(points.length >= 20, `${points.length} entry points`);
    const leaves = [];
    const misses = [];
    for (const p of points) {
      const [clientX, clientY] = f.fig.toClient(p);
      const at = mouse({ clientX, clientY });
      const nudge = mouse({ clientX: clientX + 1, clientY });
      f.el.fire("pointermove", at);
      if (f.m.targetOf(hero) === null) continue; // a part in front at rest
      dom.advance(1200);
      f.el.fire("pointermove", nudge);
      if (f.m.targetOf(hero) === null) leaves.push(["hover", p]);
      f.el.fire("pointerdown", nudge);
      f.el.fire("pointerup", nudge);
      const clicked = f.m.targetOf(hero);
      dom.advance(300);
      f.el.fire("pointermove", at);
      if (f.m.targetOf(hero) !== clicked) misses.push(["click", p]);
      f.el.fire("pointerleave", at);
      dom.advance(3000);
      assert.equal(f.m.targetOf(hero), null);
    }
    assert.deepEqual(leaves, [], "the hover held");
    assert.deepEqual(misses, [], "the click held");
  });
}

test("a hero moved away by the host's named state leaves the parts it reveals to the pointer", async (t) => {
  const { start, settle } = await setup(t);
  const f = await start("line-crate");
  settle(f);
  const lidAt = () =>
    f.fig.hits.filter((h) => h.id === "lid").map((h) => h.poly);
  const rest = lidAt();
  assert.equal(f.m.state("lid", "off"), true);
  settle(f);
  assert.equal(f.fig.K.hover, null, "nothing under the pointer");
  const now = lidAt();
  assert.equal(now.length, rest.length, "the lid hits only where it is drawn");
  // points of the lid's rest outline that now show the crate under it
  const body = f.fig.hits.filter((h) => h.id === "body").map((h) => h.poly);
  const xs = rest.flat().map((q) => q[0]);
  const ys = rest.flat().map((q) => q[1]);
  const shown = [];
  for (let i = 0; i <= 16; i += 1)
    for (let j = 0; j <= 16; j += 1) {
      const p = [
        Math.min(...xs) + ((Math.max(...xs) - Math.min(...xs)) * i) / 16,
        Math.min(...ys) + ((Math.max(...ys) - Math.min(...ys)) * j) / 16,
      ];
      if (
        rest.some((poly) => insidePolygon(p, poly)) &&
        !now.some((poly) => insidePolygon(p, poly)) &&
        body.some((poly) => insidePolygon(p, poly))
      )
        shown.push(p);
    }
  assert.ok(shown.length >= 5, `${shown.length} revealed points`);
  for (const p of shown) {
    const [clientX, clientY] = f.fig.toClient(p);
    f.el.fire("pointermove", mouse({ clientX, clientY }));
    assert.notEqual(f.fig.K.hover, "lid", `the crate at ${p}`);
  }
});

// ------------------------------------------------------------ turning and zooming

test("a drag turns inside the engine's limits and the view springs back after release", async (t) => {
  const { start, settle, dom } = await setup(t);
  const f = await start();
  settle(f);
  const rest = view(f.fig);
  assert.ok(Math.abs(rest.az - 45) < 1e-6 && Math.abs(rest.el - 30) < 1e-6);
  const from = { clientX: 395, clientY: 300 };
  f.el.fire("pointerdown", mouse(from));
  f.el.fire("pointermove", mouse({ clientX: -2000, clientY: 3000 }));
  dom.advance(1500);
  const turned = view(f.fig);
  assert.ok(
    Math.abs(turned.az - 85) < 0.5,
    `azimuth held at 45 + 40: ${turned.az}`,
  );
  assert.ok(
    Math.abs(turned.el - 60) < 0.5,
    `elevation held at 60: ${turned.el}`,
  );
  f.el.fire("pointerup", mouse({ clientX: -2000, clientY: 3000 }));
  dom.advance(1500);
  assert.ok(Math.abs(view(f.fig).az - 85) < 0.5, "still turned before 2 s");
  dom.advance(2500);
  const back = view(f.fig);
  assert.ok(Math.abs(back.az - 45) < 0.5 && Math.abs(back.el - 30) < 0.5);
});

test("only Ctrl and the wheel or a pinch zoom; zoom is clamped and a double click resets", async (t) => {
  const { start, settle, dom } = await setup(t);
  const f = await start();
  settle(f);
  const rest = view(f.fig).span;
  const mid = { clientX: 200, clientY: 160 };
  const plain = f.el.fire("wheel", { ...mid, deltaY: -500 });
  dom.advance(800);
  assert.equal(plain.defaultPrevented, false, "a plain wheel scrolls the page");
  assert.ok(Math.abs(view(f.fig).span / rest - 1) < 1e-6);

  const ctrl = f.el.fire("wheel", { ...mid, deltaY: -5000, ctrlKey: true });
  dom.advance(1200);
  assert.equal(ctrl.defaultPrevented, true);
  assert.ok(Math.abs(view(f.fig).span / rest - 2.5) < 0.02, "at most 2.5");
  f.el.fire("wheel", { ...mid, deltaY: 5000, ctrlKey: true });
  dom.advance(1200);
  assert.ok(Math.abs(view(f.fig).span / rest - 0.8) < 0.02, "at least 0.8");
  f.el.fire("dblclick", mid);
  dom.advance(1200);
  assert.ok(Math.abs(view(f.fig).span / rest - 1) < 0.01, "reset");

  const touch = (id, x) => ({
    pointerId: id,
    pointerType: "touch",
    clientX: x,
    clientY: 160,
  });
  f.el.fire("pointerdown", touch(2, 180));
  f.el.fire("pointerdown", touch(3, 220));
  f.el.fire("pointermove", touch(3, 260));
  dom.advance(1200);
  assert.ok(view(f.fig).span / rest > 1.5, "two fingers apart zoom in");
  f.el.fire("pointerup", touch(3, 260));
  f.el.fire("pointerup", touch(2, 180));
});

// ------------------------------------------------------------ reduced motion

test("reduced motion: no intro, the view stays where it is left; a change remounts with no intro", async (t) => {
  const { start, settle, dom, stages } = await setup(t, { reduced: true });
  const f = await start();
  assert.equal(f.mounted().options.reduced, true);
  assert.equal(f.mounted().options.intro, "none");
  assert.ok(settle(f) < 10);
  f.el.fire("pointerdown", mouse({ clientX: 395, clientY: 300 }));
  f.el.fire("pointermove", mouse({ clientX: 300, clientY: 300 }));
  f.el.fire("pointerup", mouse({ clientX: 300, clientY: 300 }));
  dom.advance(200);
  const left = view(f.fig).az;
  assert.ok(Math.abs(left - 45) > 10, `turned: ${left}`);
  dom.advance(4000);
  assert.ok(Math.abs(view(f.fig).az - left) < 1e-6, "no spring back");

  const first = f.m;
  dom.media.reduced.set(false);
  assert.notEqual(f.m, first, "mounted again");
  assert.equal(stages.made.length, 1, "the one figure kept its stage");
  assert.equal(stages.made[0].renderer.lost, false, "and its WebGL context");
  assert.equal(f.mounted().options.reduced, false);
  assert.equal(f.mounted().options.intro, "none", "no intro on a remount");
  assert.equal(
    f.el.children.filter((c) => c.localName === "canvas").length,
    1,
    "one canvas: the first mount's is gone",
  );
  assert.ok(settle(f) < 10);
  f.el.fire("pointerdown", mouse({ clientX: 395, clientY: 300 }));
  f.el.fire("pointermove", mouse({ clientX: 300, clientY: 300 }));
  f.el.fire("pointerup", mouse({ clientX: 300, clientY: 300 }));
  dom.advance(4500);
  assert.ok(Math.abs(view(f.fig).az - 45) < 0.5, "full motion springs back");
});

test("the host can ask for reduced motion whatever the page says", async (t) => {
  const { start } = await setup(t);
  const f = await start("line-crate", { reducedMotion: true });
  assert.equal(f.mounted().options.reduced, true);
  assert.equal(f.mounted().options.intro, "none");
});

// ------------------------------------------------------------ keyboard

test("keyboard: the walk, Enter or Space on the hero, Escape, and leaving", async (t) => {
  const { start, settle, dom } = await setup(t);
  const actions = [];
  const f = await start("line-compute-store", {
    action: "open-store",
    onAction: (a) => actions.push(a),
  });
  settle(f);
  const order = model("line-compute-store").parts.map((p) => p.id);
  f.el.focus();
  assert.equal(key(f.el, "ArrowRight").defaultPrevented, true);
  assert.equal(f.active.at(-1), order[0]);
  assert.equal(f.said.at(-1), "Base plate");
  key(f.el, "ArrowDown");
  assert.equal(f.active.at(-1), order[1]);
  key(f.el, "ArrowLeft");
  key(f.el, "ArrowUp");
  assert.equal(f.active.at(-1), order.at(-1), "the walk wraps");
  key(f.el, "Home");
  assert.equal(f.active.at(-1), order[0]);
  assert.equal(
    key(f.el, " ").defaultPrevented,
    false,
    "Space on a still part does nothing",
  );
  key(f.el, "End");
  assert.equal(f.active.at(-1), "lid");
  assert.equal(f.said.at(-1), "Store lid");
  assert.equal(f.m.targetOf("lid"), "peek", "the hero under the walk hovers");
  assert.equal(
    key(f.el, "ArrowRight", { ctrlKey: true }).defaultPrevented,
    false,
  );
  assert.equal(f.active.at(-1), "lid", "a modified key is not the walk's");

  let clicks = 0;
  const click = f.m.click;
  f.m.click = (id) => {
    clicks += 1;
    return click(id);
  };
  assert.equal(key(f.el, "Enter").defaultPrevented, true);
  assert.equal(f.m.targetOf("lid"), "open");
  key(f.el, "Enter", { repeat: true });
  dom.advance(1500);
  assert.equal(clicks, 1, "a held key clicks once");
  assert.deepEqual(actions, ["open-store"], "the action is told once");
  key(f.el, " ");
  assert.equal(f.m.targetOf("lid"), "open", "Space clicks too");

  assert.equal(key(f.el, "Escape").defaultPrevented, true);
  assert.equal(f.m.targetOf("lid"), null);
  assert.equal(f.active.at(-1), null);
  assert.equal(
    key(f.el, "Escape").defaultPrevented,
    false,
    "nothing left to end",
  );

  key(f.el, "End");
  assert.equal(f.m.targetOf("lid"), "peek");
  f.el.blur();
  assert.equal(f.active.at(-1), null, "leaving the figure ends the walk");
  assert.equal(f.m.targetOf("lid"), null);
});

test("Escape puts a turned view back", async (t) => {
  const { start, settle, dom } = await setup(t, { reduced: true });
  const f = await start();
  settle(f);
  f.el.fire("pointerdown", mouse({ clientX: 395, clientY: 300 }));
  f.el.fire("pointermove", mouse({ clientX: 300, clientY: 300 }));
  f.el.fire("pointerup", mouse({ clientX: 300, clientY: 300 }));
  dom.advance(200);
  assert.ok(Math.abs(view(f.fig).az - 45) > 10);
  const ended = key(f.el, "Escape");
  assert.equal(ended.defaultPrevented, true, "a turned view is ended");
  dom.advance(200);
  assert.ok(Math.abs(view(f.fig).az - 45) < 0.5);
  settle(f);
  const idle = key(f.el, "Escape");
  assert.equal(idle.defaultPrevented, false, "a view at rest lets Escape go");
});

test("Escape ends a zoom too, and passes on once the view is back", async (t) => {
  const { start, settle, dom } = await setup(t);
  const f = await start();
  settle(f);
  const mid = { clientX: 200, clientY: 160 };
  const zoom = () => {
    f.el.fire("wheel", { ...mid, deltaY: -500, ctrlKey: true });
    dom.advance(1200);
  };
  zoom();
  assert.equal(key(f.el, "Escape").defaultPrevented, true, "a zoom is ended");
  settle(f);
  assert.equal(key(f.el, "Escape").defaultPrevented, false);

  f.el.fire("wheel", { ...mid, deltaY: -500 });
  dom.advance(1200);
  assert.equal(
    key(f.el, "Escape").defaultPrevented,
    false,
    "a plain wheel scrolled the page, it did not zoom",
  );

  zoom();
  f.el.fire("dblclick", mid);
  settle(f);
  assert.equal(
    key(f.el, "Escape").defaultPrevented,
    false,
    "a double click put the view back",
  );

  const touch = (id, x) => ({
    pointerId: id,
    pointerType: "touch",
    clientX: x,
    clientY: 160,
  });
  f.el.fire("pointerdown", touch(2, 180));
  f.el.fire("pointerdown", touch(3, 220));
  f.el.fire("pointermove", touch(3, 260));
  f.el.fire("pointerup", touch(3, 260));
  f.el.fire("pointerup", touch(2, 180));
  dom.advance(1200);
  assert.equal(key(f.el, "Escape").defaultPrevented, true, "a pinch is ended");
  settle(f);

  zoom();
  for (const at of [0, 100]) {
    dom.advance(at);
    f.el.fire("pointerdown", touch(4, 300));
    f.el.fire("pointerup", touch(4, 300));
  }
  settle(f);
  assert.equal(
    key(f.el, "Escape").defaultPrevented,
    false,
    "a double tap put the view back",
  );
});

// ------------------------------------------------------------ touch

test("touch: a tap on a part makes it active and clicks the hero; a tap beside clears it", async (t) => {
  const { start, settle, dom } = await setup(t);
  const f = await start();
  settle(f);
  const tap = (at) => {
    const e = { pointerId: 7, pointerType: "touch", ...at };
    f.el.fire("pointerdown", e);
    f.el.fire("pointerup", e);
  };
  tap(pointOn(f.fig, "lid"));
  assert.equal(f.active.at(-1), "lid");
  assert.equal(f.m.targetOf("lid"), "open");
  dom.advance(400);
  tap(pointOn(f.fig, "base"));
  assert.equal(f.active.at(-1), "base");
  dom.advance(400); // not a double tap
  tap({ clientX: 1, clientY: 1 });
  assert.equal(f.active.at(-1), null);
});

// ------------------------------------------------------------ pause

test("the clock stops off screen and while the page is hidden", async (t) => {
  const { start, dom } = await setup(t);
  const f = await start();
  dom.intersect(f.el, true);
  dom.advance(320);
  const t0 = f.fig.K.t;
  assert.ok(t0 > 0);
  dom.intersect(f.el, false);
  dom.advance(5000);
  dom.intersect(f.el, true);
  dom.advance(32);
  assert.ok(
    f.fig.K.t - t0 < 100,
    `off screen: the clock waited (${f.fig.K.t - t0})`,
  );
  const t1 = f.fig.K.t;
  dom.setHidden(true);
  dom.advance(5000);
  dom.setHidden(false);
  dom.advance(32);
  assert.ok(
    f.fig.K.t - t1 < 100,
    `hidden: the clock waited (${f.fig.K.t - t1})`,
  );
});

// ------------------------------------------------------------ two figures, dispose, fallbacks

test("two figures are independent", async (t) => {
  const { start, settle, dom } = await setup(t);
  const a = await start();
  const b = await start();
  settle(a);
  settle(b);
  a.el.fire("pointermove", mouse(pointOn(a.fig, "lid")));
  assert.equal(a.m.targetOf("lid"), "peek");
  assert.equal(b.m.targetOf("lid"), null);
  assert.deepEqual(b.active, []);
  b.el.focus();
  key(b.el, "End");
  assert.equal(a.active.at(-1), "lid");
  assert.equal(b.active.at(-1), "lid");
  a.el.fire("pointerdown", mouse({ clientX: 395, clientY: 300 }));
  a.el.fire("pointermove", mouse({ clientX: -2000, clientY: 3000 }));
  dom.advance(1500);
  assert.ok(Math.abs(view(a.fig).az - 85) < 0.5, "a is turned");
  const still = view(b.fig);
  assert.ok(
    Math.abs(still.az - 45) < 1e-6 && Math.abs(still.el - 30) < 1e-6,
    `b's view stays at 45/30: ${still.az}/${still.el}`,
  );
  a.el.fire("pointerup", mouse({ clientX: -2000, clientY: 3000 }));
  a.h.dispose();
  assert.equal(b.m.targetOf("lid"), "peek");
  assert.ok(b.fig, "the other figure stays on the stage");
});

test("dispose gives the still back and takes back what the runtime wrote", async (t) => {
  const { start, dom } = await setup(t);
  const f = await start("line-crate", { announce: undefined });
  dom.intersect(f.el, true);
  dom.advance(32);
  f.el.focus();
  key(f.el, "ArrowRight");
  assert.equal(f.still.style.opacity, "0");
  f.h.dispose();
  f.h.dispose();
  assert.ok(!f.still.style.opacity, "the still shows");
  assert.equal(f.el.getAttribute("tabindex"), null);
  assert.equal(f.el.getAttribute("role"), null);
  assert.equal(f.el.getAttribute("aria-label"), null);
  assert.equal("live" in f.el.dataset, false);
  assert.deepEqual(f.el.children, [f.still], "only the still is left");
  assert.equal(f.el.listenerCount(), 0, "no listener is left");
});

test("dispose before the engine has loaded leaves the still and mounts nothing", async (t) => {
  const { mounts, stages, load } = await setup(t);
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const el = document.createElement("div");
  const h = startLiveFigure(el, model("line-crate"), {
    tokens,
    createStage: stages.make,
    load: async () => {
      await gate;
      return load();
    },
  });
  h.dispose();
  release();
  assert.equal(await h.ready, "still");
  assert.equal(el.children.length, 0);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(mounts, [], "nothing mounted once the load came in");
  assert.equal(el.children.length, 0);
});

test("every failure to start leaves the still and says why", async (t) => {
  const { start } = await setup(t);
  const why = async (name, extra) => {
    const reasons = [];
    const f = await start(name, {
      ...extra,
      onFallback: (reason) => reasons.push(reason),
    });
    assert.equal(f.how, "still");
    assert.equal(f.el.dataset.live, "still");
    assert.ok(!f.still.style.opacity, "the still shows");
    assert.equal(
      f.el.getAttribute("tabindex"),
      null,
      "no focus stop on a still",
    );
    assert.deepEqual(f.el.children, [f.still]);
    return reasons;
  };
  assert.deepEqual(
    await why("line-crate", {
      createStage: () => {
        throw new Error("no context");
      },
    }),
    ["engine-failed"],
  );
  assert.deepEqual(
    await why("line-crate", {
      load: () => Promise.reject(new Error("offline")),
    }),
    ["load-failed"],
  );
  const broken = { ...model("line-crate"), parts: "none" };
  const reasons = [];
  const el = document.createElement("div");
  const h = startLiveFigure(el, broken, {
    tokens,
    onFallback: (r) => reasons.push(r),
  });
  assert.equal(await h.ready, "still");
  assert.deepEqual(reasons, ["invalid-model"]);
  delete globalThis.WebGLRenderingContext;
  assert.deepEqual(await why("line-crate", {}), ["no-webgl"]);
});
