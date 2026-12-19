/**
 * DG-475 milestone 1: the host contract on a live figure, run on the real reference engine in a
 * stand-in browser and stage (no GPU). Checked, against the engine's own state:
 * - the adapter holds a driving host's named state at once, through the engine's reset (each
 *   re-simulation starts with one), pointer events and `select`, until it lets go;
 * - `progress(t)`, clamped to 0..1: the assembly up to the split (0.75), the hero's move to its
 *   click state after it; each new progress reaches the plate (the engine's stage draws only a
 *   frame whose tick moved);
 * - while driven the figure plays nothing of its own: no clock, no turntable, no pointer or
 *   keyboard move, `resume` and `replay` do nothing;
 * - a named state while driven: at once, kept whatever the progress (the engine's scripted hero
 *   click included), rest too (`null` holds the part at rest, owner-approved contract change
 *   of DG-475 M2); `release` lets the part follow the progress again;
 * - the action: told once when the progress moves up to 1, again only after the progress went
 *   below the split; never on the way back, never from the engine's re-simulations, not for a
 *   drive that starts at 1;
 * - `progress(null)` hands the figure back to its own clock (settled at once under reduced
 *   motion) and lets every named state go;
 * - the turntable: a slow swing, none while driven or under reduced motion, back to rest off;
 * - the runtime's handle: calls before the mount wait for it, a remount (a reduced-motion change)
 *   applies them again without a second action, and after a fallback or dispose they do nothing.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import YAML from "yaml";
import { TOKENS } from "../../src/illustration/kit/tokens.mjs";
import { toEngineDefinition } from "../../src/illustration/live/adapter.mjs";
import { loadLiveFigures } from "../../src/illustration/live/load.mjs";
import { startLiveFigure } from "../../src/illustration/live/runtime.mjs";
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

/** A fake browser, a stage maker and a plate element in the page, for one test. */
async function setup(t, options) {
  const dom = installDom(options);
  const mounted = [];
  t.after(() => {
    for (const m of mounted) m.dispose();
    dom.restore();
  });
  const stages = stageMaker();
  const lib = await loadLiveFigures();
  const plate = () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    return el;
  };
  /** Mounts the store (its lid opens on a click) on a new plate, on screen and settled. */
  const mount = (extra = {}, name = "line-compute-store") => {
    const el = plate();
    const actions = [];
    const pointer = [];
    const m = lib.mountLiveFigure(el, model(name), {
      tokens,
      theme: "light",
      createStage: stages.make,
      action: "open-store",
      onAction: (a) => actions.push(a),
      onPointer: (id, event) => pointer.push([id, event]),
      ...extra,
    });
    assert.ok(m.ok);
    mounted.push(m);
    dom.intersect(el, true);
    dom.advance(6000);
    const p = stages.made.at(-1).plates.get(el);
    return { el, m, p, fig: p.fig, actions, pointer };
  };
  return { dom, stages, lib, mount };
}

/** The middle of part `id`'s hit area, in plate units (where the engine drew it). */
const centre = (fig, id) => {
  const poly = fig.hits.filter((h) => h.id === id).at(-1).poly;
  return poly
    .reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0])
    .map((v) => Math.round((v / poly.length) * 1000) / 1000);
};
const azimuth = (fig) => Math.atan2(fig.K.DV[0], fig.K.DV[1]) * DEG;
const mouse = (fig, id) => {
  const [clientX, clientY] = fig.toClient(centre(fig, id));
  return { pointerId: 1, pointerType: "mouse", button: 0, clientX, clientY };
};

// ------------------------------------------------------------ the adapter's hold

test("a held state is reached at once and kept through reset, pointer events and select", () => {
  const made = toEngineDefinition(model("line-compute-store"));
  assert.ok(made.ok);
  const { hero } = made;
  const K = {
    t: 0,
    dt: 0.016,
    REDUCED: false,
    step: (c) => c,
    tween: (x) => x,
  };
  assert.equal(hero.hold("lid", "open"), true);
  assert.equal(hero.heldOf("lid"), "open");
  assert.equal(hero.targetOf("lid"), "open");
  assert.deepEqual(
    { open: hero.state(K)["lid/open"], peek: hero.state(K)["lid/peek"] },
    { open: 1, peek: 0 },
    "at once: no tween, no spring",
  );
  hero.reset();
  assert.equal(hero.targetOf("lid"), "open", "an engine reset keeps it");
  assert.equal(hero.state(K)["lid/open"], 1);
  hero.hover("lid", K);
  hero.click("lid", K);
  hero.leave("lid", K);
  assert.equal(hero.select("lid", "peek", K), false, "select moves nothing");
  assert.equal(hero.targetOf("lid"), "open");
  assert.equal(hero.state(K)["lid/open"], 1);

  assert.equal(hero.hold("lid", null), true, "held at rest");
  assert.equal(hero.state(K)["lid/open"], 0);
  assert.equal(hero.hold("lid", "no-such-state"), false);
  assert.equal(hero.hold("store", "open"), false, "a part with no states");

  hero.unhold();
  assert.equal(hero.heldOf("lid"), undefined);
  assert.equal(hero.select("lid", "peek", K), true, "free again");
  assert.equal(hero.targetOf("lid"), "peek");
  hero.reset();
  assert.equal(hero.targetOf("lid"), null, "a reset rests a part let go");
});

// ------------------------------------------------------------ progress

test("progress runs the assembly up to the split and the hero's move after it, clamped", async (t) => {
  const { mount } = await setup(t);
  const { m, fig } = mount();
  assert.equal(m.driven, false);

  m.progress(0);
  assert.equal(m.driven, true);
  assert.equal(fig.K.t, 0, "the start of the assembly");
  assert.equal(fig.K.stacking, true, "the parts are still arriving");
  const clocks = [0.2, 0.5, 0.74].map((v) => {
    m.progress(v);
    assert.equal(m.targetOf("lid"), null, `${v}: the hero rests`);
    return fig.K.t;
  });
  assert.ok(
    clocks[0] > 0 && clocks[0] < clocks[1] && clocks[1] < clocks[2],
    `the assembly follows the progress (${clocks})`,
  );

  m.progress(0.9);
  assert.equal(m.targetOf("lid"), "open", "past the split the hero opens");
  assert.equal(fig.K.stacking, false, "assembled");
  const partway = centre(fig, "lid");
  m.progress(1);
  const open = centre(fig, "lid");
  assert.notDeepEqual(open, partway, "the hero moves on to its click state");

  m.progress(7);
  assert.deepEqual(centre(fig, "lid"), open, "above 1 is 1");
  m.progress(-3);
  assert.equal(fig.K.t, 0, "below 0 is 0");
  m.progress(Number.NaN);
  m.progress("soon");
  assert.equal(fig.K.t, 0, "a value that is not a number changes nothing");
  assert.equal(m.driven, true);
});

test("each new progress reaches the plate", async (t) => {
  const { dom, mount } = await setup(t);
  const { m, p } = mount();
  for (const v of [0.2, 0.5, 0.9, 1, 0.4]) {
    const before = p.painted;
    m.progress(v);
    dom.advance(16);
    assert.equal(p.painted, before + 1, `${v}: drawn once`);
    dom.advance(500);
    assert.equal(p.painted, before + 1, `${v}: and then holds still`);
  }
});

test("while driven the figure plays nothing of its own", async (t) => {
  const { dom, mount } = await setup(t);
  const { el, m, p, fig, pointer } = mount();
  m.turntable(true);
  m.progress(0.4);
  dom.advance(16);
  const at = {
    t: fig.K.t,
    az: azimuth(fig),
    ticks: p.ticks,
    dv: [...fig.K.DV],
  };
  m.resume();
  m.replay();
  dom.advance(10000);
  assert.equal(fig.K.t, at.t, "no clock");
  assert.deepEqual([...fig.K.DV], at.dv, "no turn");
  assert.equal(p.ticks, at.ticks, "no frame of its own");
  assert.equal(fig.running, false);

  m.progress(1);
  const lid = centre(fig, "lid");
  const target = m.targetOf("lid");
  pointer.length = 0;
  el.fire("pointermove", mouse(fig, "lid"));
  el.fire("pointerdown", mouse(fig, "lid"));
  el.fire("pointerup", mouse(fig, "lid"));
  assert.equal(m.hover("lid"), false, "no hover from the keyboard walk");
  assert.equal(m.leave("lid"), false);
  m.click("lid");
  dom.advance(2000);
  assert.deepEqual(pointer, [], "no pointer event told");
  assert.equal(m.targetOf("lid"), target, "the hero did not move");
  m.progress(1);
  assert.deepEqual(centre(fig, "lid"), lid, "nothing waits to play either");
});

// ------------------------------------------------------------ named states

test("a named state while driven is reached at once and kept whatever the progress", async (t) => {
  const { mount } = await setup(t);
  const { m, fig } = mount();
  m.progress(0.9);
  const partway = centre(fig, "lid");

  m.progress(0.5);
  assert.equal(m.state("lid", "open"), true);
  assert.equal(m.targetOf("lid"), "open");
  m.progress(0.55);
  assert.equal(m.targetOf("lid"), "open", "kept through the re-simulation");

  m.progress(1);
  const held = centre(fig, "lid");
  m.progress(0.9);
  assert.deepEqual(centre(fig, "lid"), held, "fully open, not partway");
  assert.notDeepEqual(held, partway);

  assert.equal(m.state("lid", "peek"), true);
  assert.equal(m.targetOf("lid"), "peek");
  assert.notDeepEqual(centre(fig, "lid"), held, "shown at once");
  m.progress(1);
  assert.equal(m.targetOf("lid"), "peek", "the hero's click does not move it");

  assert.equal(m.state("lid", "no-such-state"), false);
  assert.equal(m.state("store", "open"), false, "a part without states");

  // Rest is a state: `null` holds the part at rest whatever the progress.
  m.progress(1);
  const clicked = centre(fig, "lid");
  assert.equal(m.state("lid", null), true, "held at rest");
  assert.equal(m.targetOf("lid"), null);
  assert.notDeepEqual(centre(fig, "lid"), clicked, "shown at rest at once");
  const rest = centre(fig, "lid");
  m.progress(0.9);
  m.progress(1);
  assert.equal(m.targetOf("lid"), null, "at progress 1 the part rests");
  assert.deepEqual(centre(fig, "lid"), rest, "not at its click state");

  // `release` lets it go: it follows the progress again.
  m.release("lid");
  m.progress(0.9);
  assert.deepEqual(centre(fig, "lid"), partway, "it follows the progress");
  assert.equal(m.targetOf("lid"), "open");
  m.progress(0.5);
  assert.equal(m.targetOf("lid"), null);
  m.release("lid");
  m.release();
  m.progress(0.9);
  assert.deepEqual(centre(fig, "lid"), partway, "nothing held, nothing moved");
});

test("release lets every held part go, and does nothing while not driven", async (t) => {
  const { mount } = await setup(t);
  const { m, fig } = mount({ reduced: true, intro: "none" });
  // Not driven: a selected state stays; release is not the host's way out of it.
  assert.equal(m.state("lid", "open"), true);
  m.release();
  assert.equal(m.targetOf("lid"), "open", "not driven: nothing to let go");
  m.progress(0.9);
  const partway = centre(fig, "lid");
  m.state("lid", "peek");
  m.release();
  m.progress(0.9);
  assert.equal(m.targetOf("lid"), "open", "every held part let go");
  assert.deepEqual(centre(fig, "lid"), partway);
});

test("a named state while driven settles at once under reduced motion too", async (t) => {
  const { mount } = await setup(t);
  const { m, fig } = mount({ reduced: true, intro: "none" });
  m.progress(1);
  assert.equal(m.state("lid", "open"), true);
  const held = centre(fig, "lid");
  m.progress(0.8);
  assert.deepEqual(centre(fig, "lid"), held);
});

// ------------------------------------------------------------ the action

test("the action is told once on the way up to 1, never on the way back", async (t) => {
  const { mount } = await setup(t);
  const { m, actions } = mount();
  m.progress(0);
  m.progress(0.5);
  m.progress(0.9);
  assert.deepEqual(actions, [], "not from the engine's re-simulations");
  m.progress(1);
  assert.deepEqual(actions, ["open-store"], "the forward crossing");
  m.progress(1);
  m.progress(0.9);
  m.progress(1);
  assert.deepEqual(actions, ["open-store"], "not again above the split");
  m.progress(0.3);
  m.progress(0);
  assert.deepEqual(actions, ["open-store"], "never on the way back");
  m.progress(1);
  assert.deepEqual(actions, ["open-store", "open-store"], "armed again");

  const late = mount();
  late.m.progress(1);
  late.m.progress(0.95);
  late.m.progress(1);
  assert.deepEqual(late.actions, [], "a drive that starts at 1 is not a move");
  late.m.progress(null);
  late.m.progress(0.2);
  late.m.progress(1);
  assert.deepEqual(late.actions, ["open-store"]);
});

test("handed back, the figure plays its own clock again and lets its states go", async (t) => {
  const { dom, mount } = await setup(t);
  const { m, p, fig, actions } = mount();
  m.progress(0.4);
  m.state("lid", "open");
  const ticks = p.ticks;
  m.progress(null);
  assert.equal(m.driven, false);
  assert.equal(m.targetOf("lid"), null, "the named state is let go");
  dom.advance(200);
  assert.ok(p.ticks > ticks, "its own frames again");
  assert.equal(fig.K.stacking, true, "its intro plays again");
  m.progress(null);
  assert.equal(m.driven, false);
  dom.advance(6000);
  assert.equal(m.targetOf("lid"), null, "settled at rest");
  assert.deepEqual(actions, [], "handing back tells no action");

  const calm = mount({ reduced: true, intro: "none" });
  calm.m.progress(0.3);
  calm.m.progress(null);
  assert.equal(calm.fig.K.stacking, false, "reduced motion: no intro");
  dom.advance(48);
  assert.equal(calm.fig.K.live, true, "settled within a few frames");
});

// ------------------------------------------------------------ the turntable

test("the turntable swings slowly, not while driven or under reduced motion", async (t) => {
  const { dom, mount } = await setup(t);
  const { m, fig } = mount();
  const rest = azimuth(fig);
  m.turntable(true);
  dom.advance(5000);
  const swung = azimuth(fig);
  assert.ok(Math.abs(swung - rest) > 5, `it turns (${rest} to ${swung})`);
  assert.ok(Math.abs(swung - rest) <= 35.5, "within the swing");
  m.turntable(false);
  dom.advance(4000);
  assert.ok(Math.abs(azimuth(fig) - rest) < 0.5, "off: back to rest");

  const calm = mount({ reduced: true, intro: "none" });
  const still = azimuth(calm.fig);
  calm.m.turntable(true);
  dom.advance(5000);
  assert.equal(azimuth(calm.fig), still, "reduced motion: no turn");
});

// ------------------------------------------------------------ the runtime's handle

/**
 * A started runtime on the store, with its mounts kept. With `gated`, the engine's load waits
 * until `r.open()`, so a test can call the handle before the mount.
 */
async function startRuntime(t, extra = {}, { gated = false } = {}) {
  const dom = installDom();
  const stages = stageMaker();
  const handles = [];
  let open = () => {};
  const gate = gated
    ? new Promise((resolve) => {
        open = resolve;
      })
    : null;
  t.after(() => {
    for (const h of handles) h.dispose();
    dom.restore();
  });
  const lib = await loadLiveFigures();
  const mounts = [];
  const load = async () => {
    await gate;
    return {
      ...lib,
      mountLiveFigure(el, figure, options) {
        const made = lib.mountLiveFigure(el, figure, options);
        mounts.push(made);
        return made;
      },
    };
  };
  const el = document.createElement("div");
  el.appendChild(document.createElement("svg"));
  document.body.appendChild(el);
  const actions = [];
  const h = startLiveFigure(el, model("line-compute-store"), {
    tokens,
    theme: "light",
    createStage: stages.make,
    load,
    announce: () => {},
    action: "open-store",
    onAction: (a) => actions.push(a),
    ...extra,
  });
  handles.push(h);
  return {
    dom,
    el,
    h,
    actions,
    mounts,
    open: () => open(),
    get fig() {
      return stages.made.at(-1)?.plates.get(el)?.fig;
    },
  };
}

test("the handle's drive, states and turntable wait for the mount", async (t) => {
  const r = await startRuntime(t, {}, { gated: true });
  assert.equal(r.h.driven, false);
  r.h.progress(0.3);
  r.h.progress(0.5);
  assert.equal(r.h.driven, true, "driven before the mount");
  assert.equal(r.h.state("lid", "open"), false, "nothing moved yet");
  r.h.turntable(true);
  assert.equal(r.mounts.length, 0, "not mounted yet");
  r.open();
  assert.equal(await r.h.ready, "live");
  const [m] = r.mounts;
  assert.equal(m.driven, true);
  assert.equal(m.targetOf("lid"), "open");
  r.dom.intersect(r.el, true);
  const t0 = r.fig.K.t;
  r.dom.advance(3000);
  assert.equal(r.fig.K.t, t0, "driven: no clock of its own");
  r.h.progress(1);
  assert.deepEqual(r.actions, ["open-store"]);

  r.h.progress(null);
  assert.equal(r.h.driven, false);
  assert.equal(m.driven, false);
  r.dom.advance(6000);
  assert.ok(r.fig.K.live, "its own clock runs on screen");
  const az = Math.atan2(r.fig.K.DV[0], r.fig.K.DV[1]) * DEG;
  r.dom.advance(5000);
  const later = Math.atan2(r.fig.K.DV[0], r.fig.K.DV[1]) * DEG;
  assert.ok(Math.abs(later - az) > 1, "the turntable asked before the mount");
});

test("a remount keeps the drive and the named states, and tells no second action", async (t) => {
  const r = await startRuntime(t);
  assert.equal(await r.h.ready, "live");
  r.dom.intersect(r.el, true);
  r.h.progress(0.5);
  r.h.progress(1);
  assert.equal(r.h.state("lid", "peek"), true);
  assert.equal(r.h.state("lid", "no-such-state"), false);
  assert.deepEqual(r.actions, ["open-store"]);
  r.dom.media.reduced.set(true);
  assert.equal(r.mounts.length, 2, "mounted again");
  const again = r.mounts[1];
  assert.equal(again.driven, true);
  assert.equal(again.targetOf("lid"), "peek");
  r.dom.advance(2000);
  assert.deepEqual(r.actions, ["open-store"], "no second action");

  r.h.state("lid", null);
  r.dom.media.reduced.set(false);
  assert.equal(r.mounts[2].targetOf("lid"), null, "a rest hold is kept too");
  r.h.release("lid");
  r.dom.media.reduced.set(true);
  assert.equal(r.mounts[3].targetOf("lid"), "open", "let go: the progress");
  r.h.state("lid", "peek");
  r.h.release();
  r.dom.media.reduced.set(false);
  assert.equal(r.mounts[4].targetOf("lid"), "open", "every hold let go");
});

test("after a fallback or dispose the handle's drive does nothing", async (t) => {
  const failed = await startRuntime(t, {
    load: async () => {
      throw new Error("no engine");
    },
  });
  assert.equal(await failed.h.ready, "still");
  failed.h.progress(0.5);
  failed.h.turntable(true);
  assert.equal(failed.h.state("lid", "open"), false);
  assert.equal(failed.h.driven, false);
  failed.h.progress(null);

  const r = await startRuntime(t);
  assert.equal(await r.h.ready, "live");
  r.h.progress(0.5);
  r.h.dispose();
  assert.equal(r.h.driven, false);
  r.h.progress(1);
  r.h.progress(null);
  r.h.turntable(true);
  assert.equal(r.h.state("lid", "open"), false);
  r.h.release();
  r.h.release("lid");
  assert.deepEqual(r.actions, []);
});
