// Owner ruling 2026-11-09: a new slide saves as unfinished at any layout of the template. The
// chooser's own operations, at every layout, reach a save with no error; what the slide still
// lacks is a warning, and it draws without a crash or raw markup.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { renderSlide } from "../../server/managed/story-render.mjs";
import { contractFromManifest } from "../../server/managed/story-template.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "new-slide-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0new-slide-css" : null),
  load: (id) => (id === "\0new-slide-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());

const manifest = await sampleDesign();
const contract = contractFromManifest(manifest);
const { chooserLayouts, unfinishedSlidesOf, restrictedScenesOf } =
  await server.ssrLoadModule("/src/managed/story-studio-extensions.tsx");
const { chooserOperations } = await server.ssrLoadModule(
  "/src/story-studio/studio-chooser.tsx",
);
const { dispatchStoryOperation } = await server.ssrLoadModule(
  "/src/spec/story-ops/dispatch.ts",
);

const STORY = `---
kind: customer-pitch
template: corporate
title: "A story"
customer: "Acme"
story:
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-open]
---

--- {#s-open layout=cover}
# A story
`;

function added(layout) {
  let text = STORY;
  for (const operation of chooserOperations(
    { after: "s-open", route: "rt-main" },
    {
      kind: "slide",
      id: "s-new",
      layout: layout.name,
      title: "Pricing",
      ...(layout.titleRegion === undefined
        ? {}
        : { titleRegion: layout.titleRegion }),
    },
  )) {
    const result = dispatchStoryOperation(text, operation);
    assert.equal(result.ok, true, `${layout.name}: ${result.reason ?? ""}`);
    text = result.text;
  }
  return text;
}

for (const layout of chooserLayouts(contract, STORY)) {
  test(`a new slide at ${layout.name} saves; what it lacks only warns; it draws`, () => {
    const text = added(layout);
    const compiled = compilePresentation(text, contract, null, {
      purpose: "save",
    });
    assert.deepEqual(
      compiled.diagnostics
        .filter((d) => d.severity === "error")
        .map((d) => d.message),
      [],
    );
    assert.ok(!/lorem|placeholder|add content/i.test(text));
    const slide = compiled.tree.slides.find((s) => s.id === "s-new");
    const html = renderSlide(slide, manifest, {});
    assert.ok(!/::slot|\{#|undefined/.test(html), html);
  });
}

test("the chooser's title reaches the one text region of a layout without a heading", () => {
  const end = chooserLayouts(contract, STORY).find((l) => l.name === "end");
  assert.equal(end.titleRegion, "cta");
  const text = added(end);
  assert.match(text, /::slot\{name=cta\}\nPricing/);
  assert.ok(!/^# Pricing/m.test(text));
  assert.deepEqual(
    compilePresentation(text, contract, null, { purpose: "save" }).diagnostics,
    [],
  );
});

test("a list or a picture holding only the slide's heading is empty: flagged at save, refused at approval", () => {
  for (const [layout, region] of [
    ["agenda", "items"],
    ["image", "image"],
  ]) {
    const entry = chooserLayouts(contract, STORY).find(
      (l) => l.name === layout,
    );
    const text = added(entry);
    const finding = (purpose) =>
      compilePresentation(text, contract, null, { purpose }).diagnostics.filter(
        (d) => d.code === "L-003" && d.region === region,
      );
    assert.equal(finding("save")[0]?.severity, "warn", layout);
    assert.equal(finding("approve")[0]?.severity, "error", layout);
  }
});

test("a heading fills a quote, and a list with too few items stays refused", () => {
  const quote = compilePresentation(
    STORY +
      "\n--- {#s-q layout=quote}\n# Said well\n\n::slot{name=attribution}\nA person\n",
    contract,
    null,
    { purpose: "approve" },
  );
  assert.deepEqual(
    quote.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  const short = compilePresentation(
    STORY + "\n--- {#s-a layout=agenda}\n- one\n",
    contract,
    null,
    { purpose: "save" },
  );
  assert.deepEqual(
    short.diagnostics.filter((d) => d.severity === "error").map((d) => d.code),
    ["L-004"],
  );
});

test("the chooser lists the story kind's default layout first", () => {
  assert.equal(chooserLayouts(contract, STORY)[0].name, "title-content");
  assert.deepEqual(chooserLayouts(null, STORY), []);
});

test("the map's flags and sentences name each unfinished slide, and only those", () => {
  const { flags, slides } = unfinishedSlidesOf(
    contract,
    added(chooserLayouts(contract, STORY)[0]),
  );
  assert.deepEqual(
    [...flags],
    [["s-new", [{ sentence: "Needs content", tone: "warning" }]]],
  );
  const named = slides.find(({ sentence }) => sentence.includes("“Pricing”"));
  assert.match(named.sentence, /^Stop \d+, “Pricing”: .+ is empty\.$/);
  // The way to it is a structured id, never parsed out of the sentence.
  assert.equal(named.sceneId, "s-new");
  assert.equal(unfinishedSlidesOf(contract, STORY).flags.size, 0);
  assert.equal(unfinishedSlidesOf(null, STORY).flags.size, 0);
});

test("the scenes the manifest answers with a placeholder are the restricted ones", () => {
  const restricted = restrictedScenesOf({
    scenes: [
      { id: "sc-mine", type: "diagram", status: "ok" },
      { id: "sc-hidden", status: "restricted" },
    ],
  });
  assert.deepEqual([...restricted], ["sc-hidden"]);
  assert.equal(restrictedScenesOf(null).size, 0);
});

test("a layout's sketch follows the template's regions, so a custom template's are right too", () => {
  const custom = structuredClone(manifest);
  assert.deepEqual(custom.canvas, { width: 1920, height: 1080 });
  custom.layouts["title-content"].regions = {
    title: {
      type: "inline",
      required: true,
      max: 60,
      at: { x: 192, y: 108, w: 768, h: 216 },
    },
    content: {
      type: "blocks",
      required: true,
      allow: ["markdown"],
      at: { x: 960, y: 324, w: 480, h: 540 },
    },
  };
  const customContract = contractFromManifest(custom);
  assert.ok(customContract, "the custom template is valid");
  const layouts = chooserLayouts(customContract, STORY, custom);
  const sketch = layouts.find((l) => l.name === "title-content").sketch;
  assert.equal(sketch.aspect, 1920 / 1080);
  assert.deepEqual(sketch.regions, [
    { name: "title", type: "inline", left: 10, top: 10, width: 40, height: 20 },
    {
      name: "content",
      type: "blocks",
      left: 50,
      top: 30,
      width: 25,
      height: 50,
    },
  ]);
  // The same layout name in the shipped template has its own shape: nothing keys on the name.
  const shipped = chooserLayouts(contract, STORY, manifest).find(
    (l) => l.name === "title-content",
  ).sketch;
  assert.notDeepEqual(shipped.regions, sketch.regions);
  assert.ok(
    chooserLayouts(contract, STORY, manifest).every(
      (l) => l.sketch?.regions.length,
    ),
    "every layout of the shipped template places its regions",
  );
  // No manifest yet: no sketch, never a made-up one.
  assert.equal(chooserLayouts(contract, STORY)[0].sketch, null);
});

test("two layouts that differ only in their surface draw apart (P8)", async () => {
  const layouts = chooserLayouts(contract, STORY, manifest);
  const dark = layouts.find((l) => l.name === "title-content").sketch;
  const light = layouts.find((l) => l.name === "title-content-light").sketch;
  assert.deepEqual(dark.regions, light.regions, "the same regions");
  assert.equal(dark.surface, "dark");
  assert.equal(light.surface, "light");
  const { LayoutSketch } = await server.ssrLoadModule(
    "/src/story-studio/layout-sketch.tsx",
  );
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement: h } = await import("react");
  const frame = (shape) => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(h(LayoutSketch, { shape }));
    return host.firstElementChild;
  };
  assert.match(frame(dark).className, /\bbg-foreground\/80\b/);
  assert.doesNotMatch(frame(dark).className, /\bbg-background\b/);
  assert.match(frame(light).className, /\bbg-background\b/);
  assert.notEqual(frame(dark).className, frame(light).className);
});
