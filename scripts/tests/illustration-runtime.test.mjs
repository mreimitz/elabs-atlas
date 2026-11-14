import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
const root = fileURLToPath(new URL("../../", import.meta.url));
const { attachIllustrationRuntime, partLabel } = (
  await runnerImport(`${root}src/illustration/runtime/attach.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const SVG = `<div id="host"><svg data-atlas-illustration xmlns="http://www.w3.org/2000/svg">
<g data-part="layer-1" data-role="slab" data-hover="lift" data-axis="z"><text data-slot="label">Base</text></g>
<g data-part="layer-2" data-role="slab" data-hover="tint" aria-label="Middle"></g>
<g data-part="layer-3" data-role="slab" data-hover="none"></g>
<g data-part="top_layer" data-role="prop" data-hover="glow"></g>
</svg></div>`;
function build() {
  const dom = new JSDOM(SVG);
  const { document } = dom.window;
  const svg = document.querySelector("svg");
  const part = (id) => svg.querySelector(`[data-part="${id}"]`);
  const fire = (target, type, init = {}) =>
    target.dispatchEvent(
      new dom.window.Event(type, { bubbles: type !== "pointerleave", ...init }),
    );
  const key = (k) => {
    const event = new dom.window.KeyboardEvent("keydown", {
      key: k,
      bubbles: true,
      cancelable: true,
    });
    svg.dispatchEvent(event);
    return event;
  };
  const playing = () =>
    [...svg.querySelectorAll("[data-play]")].map((p) =>
      p.getAttribute("data-part"),
    );
  const held = () =>
    [...svg.querySelectorAll("[data-held]")].map((p) =>
      p.getAttribute("data-part"),
    );
  return { dom, document, svg, part, fire, key, playing, held };
}

// Owner 2026-10-20: the pointer near a drawing, on its empty background, plays nothing; only
// the part under the pointer ever plays, never the whole illustration.
test("hovering the asset's empty background plays nothing", () => {
  const t = build();
  attachIllustrationRuntime(t.svg);
  t.fire(t.part("layer-2"), "pointerover");
  assert.deepEqual(t.playing(), ["layer-2"]);
  t.fire(t.svg, "pointerover");
  assert.deepEqual(t.playing(), []);
  t.fire(t.svg, "pointerleave");
  assert.deepEqual(t.playing(), []);
});

test("hovering a part plays only that part, and a none part plays nothing", () => {
  const t = build();
  attachIllustrationRuntime(t.svg);
  t.fire(t.part("layer-2"), "pointerover");
  assert.deepEqual(t.playing(), ["layer-2"]);
  t.fire(t.part("layer-3"), "pointerover");
  assert.deepEqual(t.playing(), []);
});

test("highlight holds the effect on named parts and clears the others", () => {
  const t = build();
  const handle = attachIllustrationRuntime(t.svg);
  handle.highlight(["layer-1", "missing"]);
  assert.deepEqual(t.held(), ["layer-1"]);
  handle.highlight(["top_layer"]);
  assert.deepEqual(t.held(), ["top_layer"]);
  t.fire(t.svg, "pointerleave");
  assert.deepEqual(
    t.held(),
    ["top_layer"],
    "pointer leave does not release a hold",
  );
  handle.highlight([]);
  assert.deepEqual(t.held(), []);
});

test("keyboard steps through parts in order and announces labels", () => {
  const t = build();
  const said = [];
  attachIllustrationRuntime(t.svg, { announce: (s) => said.push(s) });
  assert.equal(t.svg.getAttribute("tabindex"), "0");
  assert.equal(t.svg.getAttribute("role"), "group");
  assert.ok(t.svg.getAttribute("aria-label"));
  assert.equal(t.key("ArrowRight").defaultPrevented, true);
  assert.deepEqual(t.playing(), ["layer-1"]);
  t.key("ArrowDown");
  t.key("ArrowRight");
  t.key("ArrowRight");
  t.key("ArrowRight"); // clamps at the end
  t.key("ArrowLeft");
  t.key("Home");
  t.key("End");
  assert.deepEqual(said, [
    "Base",
    "Middle",
    "Layer 3",
    "Top layer",
    "Top layer",
    "Layer 3",
    "Base",
    "Top layer",
  ]);
  t.key("Escape");
  assert.deepEqual(t.playing(), []);
  assert.equal(t.key("a").defaultPrevented, false);
});

// DG-182: the floor grid (role decor) is decoration, never a stop for the keyboard cursor.
test("keyboard stepping skips the decorative floor grid", () => {
  const dom =
    new JSDOM(`<svg data-atlas-illustration xmlns="http://www.w3.org/2000/svg">
<g data-part="scene-grid" data-role="decor"></g>
<g data-part="scene" data-role="group" data-hover="float"><g data-part="db" data-role="prop" data-hover="lift"></g></g>
</svg>`);
  const svg = dom.window.document.querySelector("svg");
  const said = [];
  attachIllustrationRuntime(svg, { announce: (s) => said.push(s) });
  const key = (k) =>
    svg.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: k, bubbles: true }),
    );
  key("Home");
  key("ArrowLeft");
  key("End");
  assert.deepEqual(said, ["Scene", "Scene", "Db"]);
});

test("without announce a polite live region is added and removed on dispose", () => {
  const t = build();
  const handle = attachIllustrationRuntime(t.svg);
  t.key("Home");
  const region = t.document.querySelector("[aria-live=polite]");
  assert.equal(region.textContent, "Base");
  handle.dispose();
  assert.equal(t.document.querySelector("[aria-live]"), null);
});

test("non-interactive asset gets no focus, hover or keys", () => {
  const t = build();
  attachIllustrationRuntime(t.svg, { interactive: false });
  assert.equal(t.svg.hasAttribute("tabindex"), false);
  t.fire(t.svg, "pointerover");
  t.key("Home");
  assert.deepEqual(t.playing(), []);
});

test("reducedMotion flag marks the svg", () => {
  const t = build();
  const handle = attachIllustrationRuntime(t.svg, { reducedMotion: true });
  assert.equal(t.svg.hasAttribute("data-reduced-motion"), true);
  handle.dispose();
  assert.equal(t.svg.hasAttribute("data-reduced-motion"), false);
});

test("dispose removes listeners, state and the attributes it added", () => {
  const t = build();
  const handle = attachIllustrationRuntime(t.svg);
  t.fire(t.svg, "pointerover");
  handle.highlight(["layer-1"]);
  handle.dispose();
  assert.deepEqual(t.playing(), []);
  assert.deepEqual(t.held(), []);
  assert.equal(t.svg.hasAttribute("tabindex"), false);
  assert.equal(t.svg.hasAttribute("role"), false);
  t.fire(t.svg, "pointerover");
  t.key("Home");
  assert.deepEqual(t.playing(), []);
});

test("partLabel falls back from label slot to aria-label to the humanised id", () => {
  const t = build();
  assert.equal(partLabel(t.part("layer-1")), "Base");
  assert.equal(partLabel(t.part("layer-2")), "Middle");
  assert.equal(partLabel(t.part("top_layer")), "Top layer");
});

test("the stylesheet scopes under the asset and has reduced-motion and print blocks", async () => {
  const css = await readFile(
    `${root}src/illustration/runtime/illustration-runtime.css`,
    "utf8",
  );
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media print/);
  for (const effect of ["lift", "tint", "glow", "float"])
    assert.ok(css.includes(`data-hover="${effect}"`), effect);
  const reduced = css.slice(css.indexOf("prefers-reduced-motion"));
  assert.match(
    reduced.slice(0, reduced.indexOf("@media print")),
    /animation: none/,
  );
  // DG-182: the whole-scene float is more specific than the plain float; both must stop.
  const scene = '[data-part][data-role="group"][data-hover="float"]';
  assert.ok(css.includes(scene));
  // Once in the media query, once under the reducedMotion flag.
  assert.equal(
    reduced.slice(0, reduced.indexOf("@media print")).split(scene).length - 1,
    2,
    "the scene float stops under reduced motion",
  );
  const print = css.slice(css.indexOf("@media print"));
  assert.match(print, /transform: none !important/);
  for (const selector of css.match(/^\[data-[^{]*\{/gm) ?? [])
    assert.ok(selector.startsWith("[data-atlas-illustration]"), selector);
});
