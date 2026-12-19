/**
 * DG-474 milestone 4: the mount of a live figure (`mount.mjs`), reached through the app's one lazy
 * loader and run on the real reference engine in a stand-in browser and stage (no GPU). Checked:
 * - figures share one stage, counted; the last one gone loses and frees its WebGL context and
 *   removes its stylesheet, and a second dispose changes nothing;
 * - dispose gives the plate element back as it was: the host's theme, no engine class, style name,
 *   position, tone variable or canvas;
 * - a stage that cannot start (no WebGL) takes back everything the mount wrote and says so;
 * - the theme is on the element before any tone colour is resolved in it, at mount and retheme;
 *   a retheme without "light" or "dark" leaves the element's theme as it is;
 * - the host's named state moves the hero and wakes the sleeping figure at once;
 * - the hero's action reaches the page from the adapter's state; the engine is never given it, so
 *   it posts nothing to a framing page and sends no window event.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import YAML from "yaml";
import { TOKENS } from "../../src/illustration/kit/tokens.mjs";
import { loadLiveFigures } from "../../src/illustration/live/load.mjs";
import {
  FakeElement,
  installDom,
  stageMaker,
} from "./helpers/live-figure-dom.mjs";

const MODELS = new URL(
  "../../src/illustration/figure/models/",
  import.meta.url,
);
const model = (name) =>
  YAML.parse(readFileSync(new URL(`${name}.figure.yaml`, MODELS), "utf8"))
    .figure;
const tokens = Object.fromEntries(TOKENS.map((t) => [t, `rgb(1, 2, 3)`]));

/** A fake browser, a stage maker and a plate element in the page, for one test. */
async function setup(t, options) {
  const dom = installDom(options);
  const mounted = [];
  // after-hooks run in order: every figure goes before the fake browser does
  t.after(() => {
    for (const m of mounted) m.dispose();
    dom.restore();
  });
  const stages = stageMaker();
  const { mountLiveFigure, stageUsers } = await loadLiveFigures();
  const plate = () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    return el;
  };
  const mount = (el, name = "line-compute-store", extra = {}) => {
    const m = mountLiveFigure(el, model(name), {
      tokens,
      theme: "light",
      createStage: stages.make,
      ...extra,
    });
    if (m.ok) mounted.push(m);
    return m;
  };
  return { dom, stages, mount, plate, stageUsers };
}

test("figures share one counted stage; the last one gone frees its context and stylesheet", async (t) => {
  const { stages, mount, plate, stageUsers } = await setup(t);
  const headBefore = document.head.children.length;
  const a = mount(plate());
  const b = mount(plate(), "line-crate");
  assert.ok(a.ok && b.ok);
  assert.equal(stages.made.length, 1, "one stage for both figures");
  assert.equal(stageUsers(), 2);
  const [stage] = stages.made;
  assert.equal(document.head.children.length, headBefore + 1);

  a.dispose();
  a.dispose();
  assert.equal(stageUsers(), 1, "a second dispose counts nothing");
  assert.equal(stage.renderer.disposed, false);
  assert.ok(document.head.children.includes(stage.style));

  b.dispose();
  assert.equal(stageUsers(), 0);
  assert.equal(stage.renderer.lost, true, "the WebGL context is lost");
  assert.equal(stage.renderer.disposed, true, "the renderer is freed");
  assert.equal(document.head.children.length, headBefore);

  const c = mount(plate());
  assert.ok(c.ok);
  assert.equal(stages.made.length, 2, "a later figure makes a new stage");
  c.dispose();
});

test("dispose gives the plate back as it was, the host's theme included", async (t) => {
  const { mount, plate } = await setup(t);
  const el = plate();
  el.dataset.theme = "host-theme";
  el.style.position = "";
  const m = mount(el, "line-compute-store", { theme: "dark" });
  assert.ok(m.ok);
  assert.equal(el.dataset.theme, "dark");
  assert.ok(el.classList.contains("kl-plate"));
  assert.ok(el.classList.contains("embed"), "the engine marks the plate");
  assert.ok(el.dataset.style, "the engine names its style");
  assert.equal(el.style.position, "relative", "the stage positions the plate");
  assert.ok(el.style.vars.size > 0, "tones are written");
  assert.ok(el.querySelector("canvas"));

  m.dispose();
  assert.equal(el.dataset.theme, "host-theme");
  assert.equal(el.dataset.style, undefined);
  assert.equal(el.classList.contains("kl-plate"), false);
  assert.equal(el.classList.contains("embed"), false);
  assert.equal(el.style.position, "");
  assert.equal(el.style.vars.size, 0);
  assert.equal(el.querySelector("canvas"), null);

  const bare = plate();
  const n = mount(bare, "line-crate", { theme: "dark" });
  n.dispose();
  assert.equal("theme" in bare.dataset, false, "no theme stays no theme");
});

test("a stage that cannot start takes back everything the mount wrote and says so", async (t) => {
  const { plate, stageUsers } = await setup(t);
  const { mountLiveFigure } = await loadLiveFigures();
  const el = plate();
  el.dataset.theme = "host-theme";
  const headBefore = [...document.head.children];
  // the engine's own stage needs WebGL, which this stand-in browser does not have
  const m = mountLiveFigure(el, model("line-compute-store"), {
    tokens,
    theme: "dark",
  });
  assert.equal(m.ok, false);
  assert.deepEqual(m.findings, []);
  assert.ok(m.error, "the error is kept for the fallback");
  assert.equal(el.dataset.theme, "host-theme");
  assert.equal(el.style.vars.size, 0, "no tone variable stays");
  assert.deepEqual([...document.head.children], headBefore);
  assert.equal(stageUsers(), 0);

  const thrown = new Error("no context");
  const n = mountLiveFigure(el, model("line-crate"), {
    tokens,
    theme: "dark",
    createStage: () => {
      throw thrown;
    },
  });
  assert.equal(n.ok, false);
  assert.equal(n.error, thrown);
  assert.equal(el.dataset.theme, "host-theme");
  assert.equal(el.style.vars.size, 0);
});

test("the theme is on the plate before a tone colour is resolved in it", async (t) => {
  const { mount, plate } = await setup(t);
  const el = plate();
  const seen = [];
  const set = el.style.setProperty.bind(el.style);
  el.style.setProperty = (name, value) => {
    if (name.startsWith("--")) seen.push(el.dataset.theme);
    set(name, value);
  };
  const m = mount(el, "line-compute-store", { theme: "dark" });
  assert.ok(m.ok);
  assert.ok(seen.length > 0);
  assert.ok(seen.every((theme) => theme === "dark"));

  seen.length = 0;
  m.retheme(tokens, "light");
  assert.ok(seen.length > 0);
  assert.ok(seen.every((theme) => theme === "light"));
});

test("a retheme with no light or dark theme keeps the plate's theme, the host's own included", async (t) => {
  const { mount, plate } = await setup(t);
  const el = plate();
  el.dataset.theme = "host-theme";
  const m = mount(el, "line-compute-store", { theme: undefined });
  assert.ok(m.ok);
  assert.equal(el.dataset.theme, "host-theme");
  m.retheme(tokens, undefined);
  assert.equal(el.dataset.theme, "host-theme", "the host's theme stays");
  m.retheme(tokens, "dark");
  assert.equal(el.dataset.theme, "dark");
  m.retheme(tokens, undefined);
  assert.equal(el.dataset.theme, "dark", "the last named theme stays");
  m.dispose();
  assert.equal(el.dataset.theme, "host-theme");
});

test("the host's named state moves the hero and wakes the sleeping figure at once", async (t) => {
  const { dom, stages, mount, plate } = await setup(t);
  const el = plate();
  const m = mount(el);
  dom.intersect(el, true);
  dom.advance(6000);
  const p = stages.made[0].plates.get(el);
  assert.equal(p.fig.running, false, "the figure has settled and sleeps");

  const [lid] = m.members;
  assert.equal(m.state(lid, "open"), true);
  assert.equal(m.targetOf(lid), "open");
  assert.equal(p.fig.running, true, "woken in the same call");
  dom.advance(2000);
  assert.equal(m.targetOf(lid), "open", "a named state has no hold");

  assert.equal(m.state(lid, null), true);
  assert.equal(m.targetOf(lid), null);
  assert.equal(m.state(lid, "no-such-state"), false);
  assert.equal(m.state("store", "open"), false, "a part without states");
});

test("the hero's action comes from the adapter; the engine never posts it", async (t) => {
  const { dom, mount, plate } = await setup(t);
  const posts = [];
  const events = [];
  globalThis.parent = { postMessage: (msg) => posts.push(msg) };
  globalThis.CustomEvent = class extends Event {};
  t.after(() => delete globalThis.CustomEvent);
  const take = window.dispatchEvent;
  window.dispatchEvent = (e) => {
    events.push(e.type);
    return take(e);
  };
  const actions = [];
  const el = plate();
  const m = mount(el, "line-compute-store", {
    action: "open-store",
    onAction: (a) => actions.push(a),
  });
  assert.ok(m.ok);
  assert.equal(
    el.getAttribute("role"),
    null,
    "the plate is not the engine's button",
  );
  dom.intersect(el, true);
  dom.advance(6000);

  m.click(m.members[0]);
  dom.advance(1500);
  assert.deepEqual(actions, ["open-store"], "told once, when the hero opened");
  assert.deepEqual(
    posts.filter((p) => p?.type === "action"),
    [],
    "nothing posted to a framing page",
  );
  assert.deepEqual(
    events.filter((e) => /action/.test(e)),
    [],
    "no window event",
  );
  for (const p of posts)
    assert.match(String(p?.id ?? p?.figure ?? ""), /^(live-figure-\d+)?$/);
});

test("the host's hero drawing reaches the engine: the solid accent draws in Atlas's own style", async (t) => {
  const { mount, plate } = await setup(t);
  const solid = plate();
  assert.ok(mount(solid, "line-crate", { hero: "solid-accent" }).ok);
  assert.equal(
    solid.dataset.style,
    "custom",
    "the adapter's solid accent style object, not the engine's line art",
  );
  const line = plate();
  assert.ok(mount(line, "line-crate", { hero: "accent-line" }).ok);
  assert.equal(line.dataset.style, "lineart");
});

test("DG-476 slice 2: the WebGL contexts the engine's export makes are lost when the figure goes", async (t) => {
  const { mount, plate, stages } = await setup(t);
  // a canvas that answers WebGL with a context that can be lost (the fake DOM's answers 2D only)
  const made = [];
  const proto = FakeElement.prototype;
  const getContext = proto.getContext;
  const hadCanvasClass = "HTMLCanvasElement" in globalThis;
  const canvasClass = globalThis.HTMLCanvasElement;
  globalThis.HTMLCanvasElement = FakeElement;
  proto.getContext = function (kind, ...rest) {
    if (!/webgl/.test(String(kind)))
      return getContext.call(this, kind, ...rest);
    const gl = {
      lost: false,
      getExtension: (name) =>
        name === "WEBGL_lose_context"
          ? {
              loseContext() {
                gl.lost = true;
              },
            }
          : null,
    };
    made.push(gl);
    return gl;
  };
  t.after(() => {
    proto.getContext = getContext;
    if (hadCanvasClass) globalThis.HTMLCanvasElement = canvasClass;
    else delete globalThis.HTMLCanvasElement;
  });
  const el = plate();
  const m = mount(el, "line-crate");
  assert.ok(m.ok);
  // the engine's export draws with a renderer of its own (a context made on its canvas); the
  // stand-in stage has no GPU, so the capture is stood in for the same way
  const fig = stages.made[0].plates.get(el).fig;
  fig.capture = () => {
    const canvas = document.createElement("canvas");
    canvas.getContext("webgl2");
    canvas.width = 10;
    canvas.height = 8;
    return canvas;
  };
  assert.ok(m.printFrame(undefined, 1).canvas);
  assert.ok(m.printFrame(undefined, 1).canvas);
  assert.equal(made.length, 2, "each capture made its context");
  assert.deepEqual(
    made.map((gl) => gl.lost),
    [false, false],
    "kept while the figure is up: a later print draws with them",
  );
  // a context the page makes outside a capture is not the figure's
  document.createElement("canvas").getContext("webgl");
  m.dispose();
  assert.deepEqual(
    made.map((gl) => gl.lost),
    [true, true, false],
    "the figure gone, its export contexts are lost at once, not left to the garbage collector",
  );
});
