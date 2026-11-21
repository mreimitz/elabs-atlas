// DG-365: the slide editor's actions as story operations (src/story-editor/slide-actions.ts): the
// duplicateBlock fixture through the editor's own path, primitive starters from the design, the
// insert menu, the filmstrip's groups and actions (hide uses setSceneVisibility in a story with
// routes, `hidden` in a slides-only one), and the layout change's remedy.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { validateTemplate } from "../../server/managed/story-template.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const server = await ssrTestServer(root);
after(() => server.close());
const actions = await server.ssrLoadModule(
  `${root}src/story-editor/slide-actions.ts`,
);
const { setLayout } = await server.ssrLoadModule(
  `${root}src/story/slide-source-edit.ts`,
);
const base = await read("tests/fixtures/stories-rework/base.md");
const manifest = parse(
  await read("tests/fixtures/design/corporate.story-template.yaml"),
);
const { default: contract } =
  await import("../../tests/fixtures/presentation-contract/corporate.mjs");

const apply = (text, ops) => {
  const result = actions.applyEditorOperations(text, ops);
  assert.equal(result.ok, true, result.message);
  return result.text;
};

test("Duplicate on a selected box writes the duplicate-block fixture byte for byte", async () => {
  const fixture = JSON.parse(
    await read("tests/fixtures/stories-rework/operations/duplicate-block.json"),
  );
  const expected = await read(fixture.after);
  const op = {
    ...actions.duplicateBlockOperation("s-overview", "b-engine"),
    id: "b-engine-2",
  };
  assert.deepEqual(op, fixture.operations[0]);
  const result = actions.applyEditorOperations(base, [op]);
  assert.equal(result.ok, true);
  assert.equal(result.text, expected);
  assert.deepEqual(result.previews, fixture.previews);
});

test("typing into the placeholder of a new slide's empty body fills it through setSlot", () => {
  const text = apply(base, [
    {
      op: "insertSlide",
      after: "s-value",
      layout: "title-content",
      id: "s-new",
    },
  ]);
  const op = actions.fillSlotOperation(
    text,
    "s-new",
    { region: null },
    "Our first sentence",
  );
  assert.equal(op.op, "setSlot");
  const filled = apply(text, [op]);
  assert.match(
    filled,
    /--- \{#s-new layout=title-content\}\nOur first sentence\n/,
  );
  const title = apply(filled, [
    actions.fillSlotOperation(filled, "s-new", "title", "A new title"),
  ]);
  assert.match(title, /--- \{#s-new layout=title-content\}\n# A new title\n/);
});

test("typing into a region the slide does not open yet uses addRegion", async () => {
  const op = actions.fillSlotOperation(
    base,
    "s-next",
    { region: "contact" },
    "pilot@example.com",
  );
  assert.deepEqual(op, {
    op: "addRegion",
    slideId: "s-next",
    region: "contact",
    body: "pilot@example.com",
  });
  assert.equal(
    apply(base, [op]),
    await read("tests/fixtures/stories-rework/editor/add-region.after.md"),
  );
  assert.equal(
    actions.fillSlotOperation(base, "s-next", { region: "contact" }, "  "),
    null,
  );
});

test("every insertable primitive of the design has a starter that compiles without an error", () => {
  const ids = actions.insertablePrimitives(manifest);
  assert.ok(
    ids.includes("card") && ids.includes("card-row") && ids.includes("stat"),
  );
  assert.ok(
    !ids.includes("side"),
    "a child-only primitive is not offered alone",
  );
  for (const id of ids) {
    const starter = actions.primitiveStarter(manifest, id);
    assert.ok(starter, id);
    const text = apply(base, [
      {
        op: "insertSlide",
        after: "s-value",
        layout: "title-content",
        id: "s-p",
        title: "P",
      },
      ...actions.insertOperations(base, manifest, {
        kind: "primitive",
        slideId: "s-p",
        region: null,
        primitive: id,
      }),
    ]);
    const errors = compilePresentation(text, contract, null, {
      purpose: "save",
    }).diagnostics.filter((d) => d.severity === "error" && d.slide === "s-p");
    assert.deepEqual(errors, [], `${id}:\n${starter}`);
  }
});

test("a design's own starter wins", () => {
  const own = structuredClone(manifest);
  own.primitives.card.starter = ':::card{title="Why"}\nBecause\n:::';
  // The schema'd `starter` key: the design stays valid with it.
  assert.deepEqual(
    validateTemplate(own).filter((d) => d.severity === "error"),
    [],
  );
  assert.equal(
    actions.primitiveStarter(own, "card"),
    ':::card{title="Why"}\nBecause\n:::',
  );
});

test("the insert menu: text, picture, diagram, box", () => {
  const text = (kind, extra = {}) =>
    actions.insertOperations(base, manifest, {
      kind,
      slideId: "s-security",
      region: null,
      ...extra,
    });
  assert.deepEqual(text("text"), [
    {
      op: "appendSlot",
      slideId: "s-security",
      region: null,
      body: "Your text",
    },
  ]);
  assert.deepEqual(text("picture", { ref: "asset:pic-1" }), [
    {
      op: "appendSlot",
      slideId: "s-security",
      region: null,
      body: '::image{src="asset:pic-1"}',
    },
  ]);
  assert.ok("refusal" in text("picture"));
  assert.deepEqual(text("diagram", { ref: "ws/arch" }), [
    {
      op: "insertSlideAsset",
      slide: "s-security",
      directive: "diagram",
      ref: "ws/arch",
    },
  ]);
  const [box] = text("box");
  assert.equal(box.op, "insertBox");
  assert.equal(box.id, "b-box-1");
  for (const kind of ["text", "box"]) apply(base, text(kind));
  apply(base, text("diagram", { ref: "ws/arch" }));
});

test("the filmstrip groups by route (default first) and lists slides on no route", () => {
  const ids = ["s-open", "s-overview", "s-value", "s-security", "s-next"];
  const groups = actions.filmstripGroups(base, ids, {
    onNoRoute: "Not on a route",
    slides: "Slides",
  });
  assert.deepEqual(
    groups.map((g) => [g.route, g.entries.map((e) => e.slideId)]),
    [
      ["rt-exec", ["s-open", "s-overview", "s-value", "s-next"]],
      ["rt-tech", ["s-open", "s-overview", "s-security", "s-next"]],
    ],
  );
  assert.equal(groups[1].entries[2].optional, true);
  const slidesOnly =
    "---\ntemplate: corporate\n---\n\n--- {#s-a layout=cover}\n# A\n";
  assert.deepEqual(
    actions.filmstripGroups(slidesOnly, ["s-a"], {
      onNoRoute: "x",
      slides: "Slides",
    }),
    [
      {
        route: null,
        title: "Slides",
        entries: [{ slideId: "s-a", section: null, optional: false }],
      },
    ],
  );
});

test("filmstrip actions: add, duplicate, hide (routes: off every route; slides only: hidden), delete", () => {
  const ctx = {
    layouts: ["cover", "title-content"],
    layout: "title-content",
    route: "rt-exec",
  };
  const added = apply(
    base,
    actions.filmstripOperations(base, "add", "s-overview", ctx),
  );
  assert.match(added, /--- \{#s-slide-1 layout=title-content\}/);
  assert.match(
    added,
    /stops: \[s-open, s-overview, s-slide-1, s-value, s-next\]/,
  );
  const duplicated = apply(
    base,
    actions.filmstripOperations(base, "duplicate", "s-value", ctx),
  );
  assert.match(duplicated, /--- \{#s-value-2 layout=title-content\}/);
  const [hide] = actions.filmstripOperations(base, "hide", "s-value", ctx);
  assert.deepEqual(hide, {
    op: "setSceneVisibility",
    id: "s-value",
    route: "*",
    state: "off",
  });
  const hidden = apply(base, [hide]);
  assert.equal(actions.slideShown(hidden, "s-value"), false);
  assert.doesNotMatch(hidden, /hidden=true/);
  const shown = apply(
    hidden,
    actions.filmstripOperations(hidden, "show", "s-value", ctx),
  );
  assert.equal(actions.slideShown(shown, "s-value"), true);
  const deleted = apply(
    base,
    actions.filmstripOperations(base, "delete", "s-value", ctx),
  );
  assert.doesNotMatch(deleted, /#s-value/);
  const slidesOnly =
    "---\ntemplate: corporate\n---\n\n--- {#s-a layout=cover}\n# A\n";
  const [flag] = actions.filmstripOperations(slidesOnly, "hide", "s-a", ctx);
  assert.equal(flag.op, "setSlideHeader");
  assert.equal(actions.slideShown(apply(slidesOnly, [flag]), "s-a"), false);
});

test("a layout change that leaves content without a place offers a move that brings it back", () => {
  const changed = setLayout(base, "s-overview", "title-2-content", contract);
  assert.equal(changed.ok, true);
  assert.deepEqual(changed.orphans, [null]);
  const layout = contract.layouts.find((l) => l.id === "title-2-content");
  const remedies = actions.layoutRemedies(
    layout,
    changed.orphans,
    "s-overview",
  );
  assert.deepEqual(
    remedies.map((r) => [r.from, r.to]),
    [[null, "left"]],
  );
  const fixed = apply(
    changed.text,
    remedies.map((r) => r.operation),
  );
  const again = setLayout(fixed, "s-overview", "title-2-content", contract);
  assert.deepEqual(again.orphans, []);
});

test("a layout with no region for the text offers to switch to a layout that has one", () => {
  // appendix holds a title only: the body has no place and nowhere to move to.
  const changed = setLayout(base, "s-security", "appendix", contract);
  assert.equal(changed.ok, true);
  assert.deepEqual(changed.orphans, [null]);
  const appendix = contract.layouts.find((l) => l.id === "appendix");
  assert.deepEqual(
    actions.layoutRemedies(appendix, changed.orphans, "s-security"),
    [],
  );
  const remedy = actions.layoutSwitchRemedy(
    changed.text,
    "s-security",
    "appendix",
    contract,
  );
  // The first layout whose main region takes blocks, so the sentence stays a sentence.
  assert.deepEqual(remedy, {
    layout: "title-content",
    operation: {
      op: "setSlideHeader",
      slideId: "s-security",
      set: { layout: "title-content" },
    },
  });
  const fixed = apply(changed.text, [remedy.operation]);
  assert.equal(fixed, base);
  assert.deepEqual(
    compilePresentation(fixed, contract, null, {
      purpose: "save",
    }).diagnostics.filter(
      (d) => d.slide === "s-security" && d.code === "L-003",
    ),
    [],
  );
  assert.equal(
    actions.layoutSwitchRemedy(changed.text, "s-nope", "appendix", contract),
    null,
  );
});

test("the layout picker's change is setSlideHeader: only the layout value changes, as setLayout would", async () => {
  const picker = await server.ssrLoadModule(
    `${root}src/story-editor/layout-picker.tsx`,
  );
  const changed = apply(base, [
    {
      op: "setSlideHeader",
      slideId: "s-overview",
      set: { layout: "title-2-content" },
    },
  ]);
  assert.equal(
    changed,
    setLayout(base, "s-overview", "title-2-content", contract).text,
  );
  assert.deepEqual(
    picker.layoutOrphans(changed, "s-overview", "title-2-content", contract),
    [null],
  );
  const rects = picker.layoutThumbnailRects(manifest, "title-2-content");
  assert.deepEqual(
    rects.map((r) => r.name),
    Object.keys(manifest.layouts["title-2-content"].regions),
  );
  assert.equal(rects.find((r) => r.name === "title").heading, true);
  assert.deepEqual(picker.layoutThumbnailRects(null, "cover"), []);
});
