import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: runtime } = await runnerImport(
  `${root}src/illustration/runtime/attach.ts`,
  {
    root,
    configFile: false,
    logLevel: "error",
  },
);
const { module: M } = await runnerImport(
  `${root}scripts/tests/helpers/illustration-kind-entry.ts`,
  {
    root,
    configFile: false,
    logLevel: "error",
  },
);
test("stack hover, click, keys and story open the layer with its nested contents", () => {
  const dom = new JSDOM(`<svg xmlns="http://www.w3.org/2000/svg">
    <g data-part="engine" data-role="group">
      <g data-part="load" data-role="slab" data-axis="z" data-hover="lift">
        <g data-part="file" data-role="prop" data-hover="tint"><path/></g>
      </g>
      <g data-part="model" data-role="slab" data-axis="z" data-hover="lift"/>
      <g data-part="app" data-role="slab" data-axis="z" data-hover="lift"/>
    </g></svg>`);
  const svg = dom.window.document.querySelector("svg");
  const part = (id) => svg.querySelector(`[data-part="${id}"]`);
  const fire = (id, type) =>
    part(id).dispatchEvent(new dom.window.Event(type, { bubbles: true }));
  const key = (value) =>
    svg.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: value, bubbles: true }),
    );
  const handle = runtime.attachIllustrationRuntime(svg);
  assert.ok(
    part("app").hasAttribute("data-stack-active"),
    "top layer is the resting focus",
  );
  assert.ok(part("load").hasAttribute("data-stack-muted"));
  fire("file", "pointerover");
  assert.ok(part("load").hasAttribute("data-stack-active"));
  assert.equal(part("app").style.getPropertyValue("--stack-offset"), "-144px");
  fire("load", "click");
  svg.dispatchEvent(new dom.window.Event("pointerleave"));
  assert.ok(
    part("load").hasAttribute("data-stack-active"),
    "click keeps the layer open",
  );
  key("Home");
  key("ArrowRight");
  assert.ok(
    part("model").hasAttribute("data-stack-active"),
    "keys skip nested decoration",
  );
  handle.highlight(["file"]);
  assert.ok(
    part("load").hasAttribute("data-stack-active"),
    "story targets resolve to their layer",
  );
  handle.highlight([]);
  key("Escape");
  assert.ok(
    part("app").hasAttribute("data-stack-active"),
    "Escape restores the top layer",
  );
  // Icon resolution replaces the SVG children while preserving the root.
  svg.replaceChildren(
    ...Array.from(svg.children, (child) => child.cloneNode(true)),
  );
  fire("file", "pointerover");
  assert.ok(part("load").hasAttribute("data-stack-active"));
  handle.dispose();
  assert.equal(svg.querySelector("[data-stack-open]"), null);
  assert.equal(part("app").style.getPropertyValue("--stack-offset"), "");
});
test("isometric contents move inside their layer while external sources stay outside", () => {
  const spec = {
    diagram: "2",
    kind: "illustration",
    projection: "iso",
    elements: [
      {
        id: "engine",
        type: "stack",
        at: [0, 0, 0],
        size: [8, 8],
        gap: 4,
        layers: [{ id: "base" }, { id: "model" }, { id: "app" }],
      },
      {
        id: "table",
        type: "card",
        at: [1, 1, 4],
        size: [2, 2],
        title: "Symbols",
      },
      { id: "outside", type: "cylinder", at: [-4, 0, 0], radius: 1, height: 2 },
    ],
  };
  const checked = M.checkText(JSON.stringify(spec), M.ICON_NAMES);
  assert.equal(checked.issues.filter((i) => i.severity === "error").length, 0);
  const drawn = M.renderIllustration(checked.ast.illustration, {
    title: "Test",
  });
  const dom = new JSDOM(drawn.svg, { contentType: "image/svg+xml" });
  assert.equal(
    Number(dom.window.document.documentElement.getAttribute("height")),
    drawn.height,
  );
  const table = dom.window.document.querySelector('[data-part="table"]');
  assert.equal(table.parentElement.getAttribute("data-part"), "model");
  assert.equal(
    dom.window.document.querySelector('[data-part="outside"]').parentElement
      .tagName,
    "svg",
  );
  assert.ok(
    drawn.height < 500,
    "resting canvas does not reserve empty opening headroom",
  );
});
