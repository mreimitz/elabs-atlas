/**
 * DG-159: block moves, page breaks and column grids in the engine. Under jsdom: a block moves
 * up and down and stays put at the edges; a page break lands after the current block and
 * writes `::pagebreak`; a grid is inserted, edited inside a column, re-proportioned, grown,
 * shrunk and unwrapped, writing the documented `:::columns` / `:::column` text each time.
 * A move by Alt+Arrow or by dragging is one undo step.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let window;
let engine;
let moves;
let structure;
let prose;
let history;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  moves = await load("src/document-editor/engine/block-moves.ts");
  structure = await load("src/document-editor/engine/structure.ts");
  prose = await import("@milkdown/kit/prose/state");
  history = await import("@milkdown/kit/prose/history");
});

after(() => window?.close());

async function open(markdown) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  return engine.createAtlasEditor({ root: el, defaultValue: markdown });
}

function caretIn(handle, text) {
  const view = handle.view();
  let found = null;
  view.state.doc.descendants((node, pos) => {
    if (found || !node.isText) return;
    const at = node.text.indexOf(text);
    if (at !== -1) found = pos + at;
  });
  assert.notEqual(found, null, `caret in: ${text}`);
  view.dispatch(
    view.state.tr.setSelection(
      prose.TextSelection.create(view.state.doc, found + 1),
    ),
  );
}

const apply = (handle, tr) => {
  assert.ok(tr, "the transaction applies");
  handle.view().dispatch(tr);
};

test("a block moves up and down and stops at the edges", async () => {
  const handle = await open("One\n\nTwo\n\nThree\n");
  caretIn(handle, "Two");
  apply(handle, moves.moveBlock(handle.view().state, -1));
  assert.equal(handle.markdown(), "Two\n\nOne\n\nThree\n");
  assert.equal(
    moves.canMoveBlock(handle.view().state, -1),
    false,
    "at the top",
  );
  assert.equal(moves.moveBlock(handle.view().state, -1), null);
  apply(handle, moves.moveBlock(handle.view().state, 1));
  apply(handle, moves.moveBlock(handle.view().state, 1));
  assert.equal(handle.markdown(), "One\n\nThree\n\nTwo\n");
  assert.equal(
    moves.canMoveBlock(handle.view().state, 1),
    false,
    "at the bottom",
  );
  // The caret stayed in the moved block.
  assert.equal(handle.view().state.selection.$from.parent.textContent, "Two");
  await handle.destroy();
});

test("a page break lands after the current block", async () => {
  const handle = await open("First para\n\nSecond para\n");
  caretIn(handle, "First");
  apply(handle, structure.insertPageBreak(handle.view().state));
  assert.equal(handle.markdown(), "First para\n\n::pagebreak\n\nSecond para\n");
  await handle.destroy();
});

test("a column grid is inserted, filled, re-proportioned, grown, shrunk and unwrapped", async () => {
  const handle = await open("Intro\n");
  caretIn(handle, "Intro");
  apply(handle, structure.insertColumns(handle.view().state, 2, "1:2"));
  assert.equal(
    handle.markdown(),
    'Intro\n\n:::columns{ratio="1:2"}\n:::column\n\n:::\n\n:::column\n\n:::\n:::\n',
  );
  // The caret is inside the first column: typing lands there.
  const view = handle.view();
  view.dispatch(view.state.tr.insertText("Left"));
  assert.ok(
    handle.markdown().includes(":::column\nLeft\n:::"),
    handle.markdown(),
  );
  const grid = structure.gridAt(view.state);
  assert.ok(grid && grid.column && grid.column.index === 0);
  assert.equal(structure.gridRatio(grid.node), "1:2");

  apply(handle, structure.setGridRatio(view.state, "2:1"));
  assert.ok(handle.markdown().includes(':::columns{ratio="2:1"}'));
  assert.equal(
    structure.setGridRatio(view.state, "1:1:1"),
    null,
    "count must match",
  );

  apply(handle, structure.addColumn(view.state));
  assert.ok(handle.markdown().includes(':::columns{ratio="2:1:1}') === false);
  assert.ok(handle.markdown().includes(':::columns{ratio="2:1:1"}'));
  assert.equal(structure.gridAt(view.state).node.childCount, 3);

  apply(handle, structure.removeColumn(view.state));
  assert.equal(structure.gridAt(view.state).node.childCount, 2);
  // The removed first column's text joined its neighbour.
  assert.ok(handle.markdown().includes("Left"));

  apply(handle, structure.unwrapGrid(view.state));
  assert.ok(!handle.markdown().includes(":::columns"), handle.markdown());
  assert.ok(handle.markdown().includes("Left"));
  await handle.destroy();
});

test("a block inside a column moves within the column only", async () => {
  const handle = await open(
    ':::columns{ratio="1:1"}\n:::column\nA1\n\nA2\n:::\n:::column\nB1\n:::\n:::\n',
  );
  caretIn(handle, "A2");
  apply(handle, moves.moveBlock(handle.view().state, -1));
  assert.ok(
    handle.markdown().includes(":::column\nA2\n\nA1\n:::"),
    handle.markdown(),
  );
  assert.equal(moves.canMoveBlock(handle.view().state, -1), false);
  await handle.destroy();
});

test("a move by Alt+Arrow or by dragging is one undo step, and redo moves it again", async () => {
  const pointer = await load("src/document-editor/engine/pointer-move.ts");
  const handle = await open("One\n\nTwo\n\nThree\n");
  const view = handle.view();
  const undo = () => history.undo(view.state, view.dispatch);
  const redo = () => history.redo(view.state, view.dispatch);
  // Alt+ArrowUp through the editor's own keymap.
  caretIn(handle, "Two");
  const key = new window.KeyboardEvent("keydown", {
    key: "ArrowUp",
    altKey: true,
  });
  assert.ok(
    view.someProp("handleKeyDown", (f) => f(view, key)),
    "Alt+ArrowUp moves the block",
  );
  assert.equal(handle.markdown(), "Two\n\nOne\n\nThree\n");
  assert.ok(undo(), "the move can be undone");
  assert.equal(handle.markdown(), "One\n\nTwo\n\nThree\n", "one undo");
  assert.ok(redo(), "the move can be redone");
  assert.equal(handle.markdown(), "Two\n\nOne\n\nThree\n");
  assert.ok(undo());
  // A drag: the first block to the end, then back with one undo.
  const place = pointer.placeOfDom(view, view.nodeDOM(0));
  apply(handle, pointer.moveBlockTo(view.state, place, 3));
  assert.equal(handle.markdown(), "Two\n\nThree\n\nOne\n");
  assert.ok(undo(), "the drag can be undone");
  assert.equal(handle.markdown(), "One\n\nTwo\n\nThree\n", "one undo");
  await handle.destroy();
});

test("DG-161: the media editor targets pictures and figures and writes their framing", async () => {
  const media = await load("src/document-editor/engine/media.ts");
  const id = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const handle = await open(
    `Intro.\n\n![Shot](asset:${id})\n\n::diagram{ref="ws/${id}" lens="visual" caption="Old"}\n`,
  );
  const view = handle.view();
  // Select the inline picture.
  let imagePos = null;
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === "image") imagePos = pos;
  });
  view.dispatch(
    view.state.tr.setSelection(
      prose.NodeSelection.create(view.state.doc, imagePos),
    ),
  );
  let target = media.mediaTargetAt(view.state);
  assert.equal(target.kind, "inline-image");
  assert.deepEqual(media.mediaValueOf(target), {
    framing: { align: "left" },
    alt: "Shot",
    caption: "",
  });
  // Only the alt changes: it stays a plain picture.
  apply(
    handle,
    media.applyMedia(view.state, target, {
      framing: { align: "left" },
      alt: "Better",
      caption: "",
    }),
  );
  assert.ok(
    handle.markdown().includes(`![Better](asset:${id})`),
    handle.markdown(),
  );
  // A crop upgrades it to an ::image directive in place of its paragraph.
  target = media.mediaTargetAt(view.state);
  apply(
    handle,
    media.applyMedia(view.state, target, {
      framing: {
        align: "center",
        width: "60%",
        crop: { x: 0.1, y: 0, w: 0.5, h: 0.6 },
      },
      alt: "Better",
      caption: "A caption",
    }),
  );
  assert.ok(
    handle
      .markdown()
      .includes(
        `::image{src="asset:${id}" alt="Better" caption="A caption" width="60%" align="center" crop="0.1,0,0.5,0.6"}`,
      ),
    handle.markdown(),
  );
  assert.ok(!handle.markdown().includes("![Better]"));
  // The ::image is the target now and edits in place.
  target = media.mediaTargetAt(view.state);
  assert.equal(target.kind, "image");
  apply(
    handle,
    media.applyMedia(view.state, target, {
      framing: { align: "right" },
      alt: "",
      caption: "",
    }),
  );
  assert.ok(
    handle.markdown().includes(`::image{src="asset:${id}" align="right"}`),
    handle.markdown(),
  );
  // The diagram figure keeps ref and lens, gets caption and crop.
  let diagramPos = null;
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === "atlas_leaf" && node.attrs.name === "diagram")
      diagramPos = pos;
  });
  view.dispatch(
    view.state.tr.setSelection(
      prose.NodeSelection.create(view.state.doc, diagramPos),
    ),
  );
  target = media.mediaTargetAt(view.state);
  assert.equal(target.kind, "diagram");
  assert.deepEqual(media.mediaValueOf(target).caption, "Old");
  apply(
    handle,
    media.applyMedia(view.state, target, {
      framing: { align: "full", crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } },
      alt: "",
      caption: "New",
    }),
  );
  assert.ok(
    handle
      .markdown()
      .includes(
        `::diagram{ref="ws/${id}" lens="visual" caption="New" align="full" crop="0.25,0.25,0.5,0.5"}`,
      ),
    handle.markdown(),
  );
  await handle.destroy();
});

test("DG-467: the settings window keeps a diagram's frame none or plain in place unless the card switch turns the card on", async () => {
  const media = await load("src/document-editor/engine/media.ts");
  const ref = "ws/0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const value = (card) => ({
    framing: { align: "left", ...(card ? { card: true } : {}) },
    alt: "",
    caption: "Below",
  });
  for (const frame of ["none", "plain"]) {
    assert.deepEqual(
      media.referenceAttributes("diagram", { ref, frame }, value(false)),
      { ref, frame, caption: "Below" },
      frame,
    );
    assert.deepEqual(
      media.referenceAttributes("diagram", { ref, frame }, value(true)),
      { ref, frame: "card", caption: "Below" },
      `${frame}, the card switched on`,
    );
  }
  // Card off still takes a written card off.
  assert.deepEqual(
    media.referenceAttributes("diagram", { ref, frame: "card" }, value(false)),
    { ref, caption: "Below" },
  );
});

test("DG-177: the settings window writes each kind's own text, look and size and keeps the rest", async () => {
  const media = await load("src/document-editor/engine/media.ts");
  const id = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const other = "1d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const clean = {
    background: false,
    dots: false,
    titleCard: false,
    legend: false,
  };
  // A diagram: text, every look flag, frame and size; lens and internal stay in place.
  assert.deepEqual(
    media.referenceAttributes(
      "diagram",
      {
        ref: `ws/${id}`,
        lens: "visual",
        caption: "Old",
        internal: "true",
        legend: "true",
      },
      {
        framing: { align: "center", width: "60%", card: true },
        alt: "",
        caption: "Footer",
        title: " Order flow ",
        description: "",
        look: { background: true, dots: true, titleCard: false, legend: false },
      },
    ),
    {
      ref: `ws/${id}`,
      lens: "visual",
      internal: "true",
      title: "Order flow",
      caption: "Footer",
      width: "60%",
      align: "center",
      frame: "card",
      background: "color",
      dots: "true",
    },
  );
  // A story: its step changes in place, a new ref in place; no crop, no title card.
  assert.deepEqual(
    media.referenceAttributes(
      "story",
      { ref: `ws/${id}`, step: "a" },
      {
        framing: { align: "left", crop: { x: 0, y: 0, w: 0.5, h: 0.5 } },
        alt: "",
        caption: "",
        look: { ...clean, titleCard: true, dots: true },
        ref: `ws/${other}`,
        step: "b",
      },
    ),
    { ref: `ws/${other}`, step: "b", dots: "true" },
  );
  // A whole story drops its step; a step is added after the ref when none was written.
  assert.deepEqual(
    media.referenceAttributes(
      "story",
      { ref: `ws/${id}`, step: "a" },
      {
        framing: { align: "left" },
        alt: "",
        caption: "",
        step: null,
      },
    ),
    { ref: `ws/${id}` },
  );
  assert.deepEqual(
    media.referenceAttributes(
      "story",
      { ref: `ws/${id}`, internal: "true" },
      {
        framing: { align: "left" },
        alt: "",
        caption: "",
        step: "c",
      },
    ),
    { ref: `ws/${id}`, step: "c", internal: "true" },
  );
  // An element: text only; its node stays; no size.
  assert.deepEqual(
    media.referenceAttributes(
      "element",
      { ref: `ws/${id}`, node: "api" },
      {
        framing: { align: "center", width: "50%" },
        alt: "",
        caption: "Below",
        title: "Front door",
        description: "Every order",
      },
    ),
    {
      ref: `ws/${id}`,
      node: "api",
      title: "Front door",
      description: "Every order",
      caption: "Below",
    },
  );
  // "Change…" on an element: the other part and node replace the written ones in place.
  assert.deepEqual(
    media.referenceAttributes(
      "element",
      { ref: `ws/${id}`, node: "api", internal: "true" },
      {
        framing: { align: "left" },
        alt: "",
        caption: "",
        ref: "ws/00000000-0000-4000-8000-000000000002",
        node: "db",
      },
    ),
    {
      ref: "ws/00000000-0000-4000-8000-000000000002",
      node: "db",
      internal: "true",
    },
  );
  // A catalog entry: title, caption and a size in pixels; never a description or a look.
  assert.deepEqual(
    media.referenceAttributes(
      "catalog",
      { ref: "catalog/aws/lambda" },
      {
        framing: { align: "right", width: "120px", card: true },
        alt: "",
        caption: "Runs jobs",
        title: "Compute",
        description: "Not taken",
        look: { background: true, dots: true, titleCard: true, legend: true },
      },
    ),
    {
      ref: "catalog/aws/lambda",
      title: "Compute",
      caption: "Runs jobs",
      width: "120px",
      align: "right",
    },
  );
  assert.equal(media.REFERENCE_SETTINGS.catalog.width, "pixels");
  assert.deepEqual(media.REFERENCE_SETTINGS.story.look, ["background", "dots"]);
});

test("owner request 2026-10-19: the settings window writes a picture's shape and a reference's hover card switch", async () => {
  const media = await load("src/document-editor/engine/media.ts");
  const id = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const handle = await open(`Intro.\n\n![Shot](asset:${id})\n`);
  const view = handle.view();
  let imagePos = null;
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === "image") imagePos = pos;
  });
  view.dispatch(
    view.state.tr.setSelection(
      prose.NodeSelection.create(view.state.doc, imagePos),
    ),
  );
  // A shape alone upgrades a plain picture to an ::image directive.
  let target = media.mediaTargetAt(view.state);
  apply(
    handle,
    media.applyMedia(view.state, target, {
      framing: { align: "full", aspect: "16:9", fit: "contain" },
      alt: "Shot",
      caption: "",
    }),
  );
  assert.ok(
    handle
      .markdown()
      .includes(
        `::image{src="asset:${id}" alt="Shot" align="full" aspect="16:9" fit="contain"}`,
      ),
    handle.markdown(),
  );
  target = media.mediaTargetAt(view.state);
  assert.equal(target.kind, "image");
  assert.deepEqual(media.mediaValueOf(target).framing, {
    align: "full",
    aspect: "16:9",
    fit: "contain",
  });
  // Filling the shape (the default) writes no fit; the picture's own shape writes nothing.
  apply(
    handle,
    media.applyMedia(view.state, target, {
      framing: { align: "full", aspect: "1:1" },
      alt: "Shot",
      caption: "",
    }),
  );
  assert.ok(
    handle
      .markdown()
      .includes(
        `::image{src="asset:${id}" alt="Shot" align="full" aspect="1:1"}`,
      ),
    handle.markdown(),
  );
  target = media.mediaTargetAt(view.state);
  apply(
    handle,
    media.applyMedia(view.state, target, {
      framing: { align: "full" },
      alt: "Shot",
      caption: "",
    }),
  );
  assert.ok(
    handle
      .markdown()
      .includes(`::image{src="asset:${id}" alt="Shot" align="full"}`),
    handle.markdown(),
  );
  await handle.destroy();

  // The hover card: shown by default (nothing written); off writes details="false" in its
  // place at the end; back on removes it. Only a kind with a hover card takes the switch.
  for (const kind of ["diagram", "story", "catalog"])
    assert.equal(media.REFERENCE_SETTINGS[kind].details, true, kind);
  for (const kind of ["image", "element"])
    assert.equal(media.REFERENCE_SETTINGS[kind].details, false, kind);
  assert.equal(media.REFERENCE_SETTINGS.image.shape, true);
  assert.equal(media.REFERENCE_SETTINGS.diagram.shape, false);
  const value = (extra) => ({
    framing: { align: "left" },
    alt: "",
    caption: "",
    ...extra,
  });
  assert.deepEqual(
    media.referenceAttributes(
      "diagram",
      { ref: `ws/${id}`, lens: "visual" },
      value({ details: false }),
    ),
    { ref: `ws/${id}`, lens: "visual", details: "false" },
  );
  assert.deepEqual(
    media.referenceAttributes(
      "catalog",
      { ref: "catalog/aws/lambda", details: "false", title: "Old" },
      value({ details: true }),
    ),
    { ref: "catalog/aws/lambda" },
  );
  // Absent from the value: kept as written.
  assert.deepEqual(
    media.referenceAttributes(
      "story",
      { ref: `ws/${id}`, details: "false" },
      value({}),
    ),
    { ref: `ws/${id}`, details: "false" },
  );
  // A diagram takes no shape, even when the value carries one.
  assert.deepEqual(
    media.referenceAttributes(
      "diagram",
      { ref: `ws/${id}` },
      value({ framing: { align: "left", aspect: "16:9", fit: "contain" } }),
    ),
    { ref: `ws/${id}` },
  );
  // An element has no hover card: a details value is never written for it.
  assert.deepEqual(
    media.referenceAttributes(
      "element",
      { ref: `ws/${id}`, node: "api" },
      value({ details: false }),
    ),
    { ref: `ws/${id}`, node: "api" },
  );
});

test("DG-185: the settings window renames or hides a whole included document's title", async () => {
  const media = await load("src/document-editor/engine/media.ts");
  const id = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const handle = await open(
    `Intro.\n\n::include{ref="ws/${id}" internal="true"}\n\n::include{ref="ws/${id}" section="setup"}\n`,
  );
  const view = handle.view();
  const select = (index) => {
    const found = [];
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === "atlas_leaf" && node.attrs.name === "include")
        found.push(pos);
    });
    view.dispatch(
      view.state.tr.setSelection(
        prose.NodeSelection.create(view.state.doc, found[index]),
      ),
    );
    return media.mediaTargetAt(view.state);
  };
  // A section or a part of a document has no title to set: no settings window.
  assert.equal(select(1), null);
  let target = select(0);
  assert.equal(target.kind, "include");
  assert.equal(media.mediaValueOf(target).heading, true);
  const value = (extra) => ({
    framing: { align: "left" },
    alt: "",
    caption: "",
    ...extra,
  });
  apply(
    handle,
    media.applyMedia(
      view.state,
      target,
      value({ title: "Other", heading: true }),
    ),
  );
  assert.ok(
    handle
      .markdown()
      .includes(`::include{ref="ws/${id}" internal="true" title="Other"}`),
    handle.markdown(),
  );
  // Hidden: heading="false" in place of the title.
  target = select(0);
  assert.equal(media.mediaValueOf(target).title, "Other");
  apply(
    handle,
    media.applyMedia(
      view.state,
      target,
      value({ title: "Other", heading: false }),
    ),
  );
  assert.ok(
    handle
      .markdown()
      .includes(`::include{ref="ws/${id}" internal="true" heading="false"}`),
    handle.markdown(),
  );
  target = select(0);
  assert.equal(media.mediaValueOf(target).heading, false);
  // Shown again with no title of its own: the document's title, nothing written.
  apply(
    handle,
    media.applyMedia(view.state, target, value({ title: "", heading: true })),
  );
  assert.ok(
    handle.markdown().includes(`::include{ref="ws/${id}" internal="true"}`),
    handle.markdown(),
  );
  assert.ok(
    handle.markdown().includes(`::include{ref="ws/${id}" section="setup"}`),
    handle.markdown(),
  );
  await handle.destroy();
  // Only an include takes the title switch.
  assert.equal(media.REFERENCE_SETTINGS.include.heading, true);
  assert.equal(media.REFERENCE_SETTINGS.diagram.heading, false);
});

test("owner request 2026-10-21: the settings window switches an included document's new page off and on", async () => {
  const media = await load("src/document-editor/engine/media.ts");
  const id = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const handle = await open(`Intro.\n\n::include{ref="ws/${id}"}\n`);
  const view = handle.view();
  const select = () => {
    let at = -1;
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === "atlas_leaf" && node.attrs.name === "include")
        at = pos;
    });
    view.dispatch(
      view.state.tr.setSelection(
        prose.NodeSelection.create(view.state.doc, at),
      ),
    );
    return media.mediaTargetAt(view.state);
  };
  assert.equal(media.mediaValueOf(select()).newPage, true);
  const value = (newPage) => ({
    framing: { align: "left" },
    alt: "",
    caption: "",
    title: "",
    heading: true,
    newPage,
  });
  apply(handle, media.applyMedia(view.state, select(), value(false)));
  assert.ok(
    handle.markdown().includes(`::include{ref="ws/${id}" newpage="false"}`),
    handle.markdown(),
  );
  assert.equal(media.mediaValueOf(select()).newPage, false);
  apply(handle, media.applyMedia(view.state, select(), value(true)));
  assert.ok(
    handle.markdown().includes(`::include{ref="ws/${id}"}\n`),
    handle.markdown(),
  );
  await handle.destroy();
  assert.equal(media.REFERENCE_SETTINGS.include.newPage, true);
  assert.equal(media.REFERENCE_SETTINGS.diagram.newPage, false);
});

// DG-159 (owner report 2026-10-18): the handle's pointer move (`engine/pointer-move.ts`).
test("a dragged block lands at the chosen boundary; before or after itself changes nothing", async () => {
  const pointer = await load("src/document-editor/engine/pointer-move.ts");
  const handle = await open("One\n\nTwo\n\nThree\n\nFour\n");
  const view = handle.view();
  const dom = view.nodeDOM(0);
  const place = pointer.placeOfDom(view, dom);
  assert.ok(place, "the first block is found from its element");
  assert.equal(place.index, 0);
  assert.equal(place.node.textContent, "One");
  // The block's own boundaries move nothing.
  assert.equal(pointer.movesBlock(place, 0), false);
  assert.equal(pointer.movesBlock(place, 1), false);
  assert.equal(pointer.moveBlockTo(view.state, place, 1), null);
  // To the end: after "Four" (index 4 of 4 siblings).
  apply(handle, pointer.moveBlockTo(view.state, place, 4));
  assert.equal(handle.markdown(), "Two\n\nThree\n\nFour\n\nOne\n");
  assert.ok(
    view.state.selection instanceof prose.NodeSelection,
    "the moved block is selected",
  );
  assert.equal(view.state.selection.node.textContent, "One");
  // Back up: the last block (index 3) to before "Three" (index 1).
  const last = pointer.placeOfDom(
    view,
    view.nodeDOM(view.state.selection.from),
  );
  assert.equal(last.index, 3);
  apply(handle, pointer.moveBlockTo(view.state, last, 1));
  assert.equal(handle.markdown(), "Two\n\nOne\n\nThree\n\nFour\n");
  // The nearest boundary to a y is picked; the rects come from jsdom (all zero), so the
  // first boundary wins at 0 and the arithmetic over indexes is what is checked.
  const boundaries = pointer.dropBoundaries(view, last);
  assert.deepEqual(
    boundaries.map((b) => b.index),
    [0, 1, 2, 3, 4],
  );
  assert.equal(pointer.nearestBoundary(boundaries, 0)?.index, 0);
  assert.equal(pointer.nearestBoundary([], 10), null);
});

test("a dragged block inside a column stays among the column's blocks", async () => {
  const pointer = await load("src/document-editor/engine/pointer-move.ts");
  const handle = await open(
    [
      ":::columns",
      ":::column",
      "A",
      "",
      "B",
      "",
      "C",
      ":::",
      ":::column",
      "D",
      ":::",
      ":::",
      "",
    ].join("\n"),
  );
  const view = handle.view();
  caretIn(handle, "C");
  const block = moves.blockAt(view.state);
  const place = pointer.placeOfDom(view, view.nodeDOM(block.pos));
  assert.equal(place.node.textContent, "C");
  assert.equal(place.parent.childCount, 3, "siblings inside the column");
  apply(handle, pointer.moveBlockTo(view.state, place, 0));
  assert.match(handle.markdown(), /:::column\nC\n\nA\n\nB\n:::/);
});

// Owner report 2026-10-18: a block dragged from the page into a grid's column, and back out.
test("a dragged block moves into an empty column and back out to the page", async () => {
  const pointer = await load("src/document-editor/engine/pointer-move.ts");
  const handle = await open(
    [
      "Intro",
      "",
      ":::columns",
      ":::column",
      ":::",
      ":::column",
      "D",
      ":::",
      ":::",
      "",
      "Outro",
      "",
    ].join("\n"),
  );
  const view = handle.view();
  const place = pointer.placeOfDom(view, view.nodeDOM(0));
  assert.equal(place.node.textContent, "Intro");
  const boundaries = pointer.dropBoundaries(view, place);
  const lists = [...new Set(boundaries.map((b) => b.start))];
  assert.equal(lists.length, 3, "the page and both columns take the block");
  // The empty column: its one empty paragraph gives way to the block.
  const empty = boundaries.find((b) => b.start !== 0 && b.index === 0);
  assert.ok(movesBlock(place, empty));
  apply(handle, pointer.moveBlockTo(view.state, place, empty));
  assert.equal(
    handle.markdown(),
    [
      ":::columns",
      ":::column",
      "Intro",
      ":::",
      "",
      ":::column",
      "D",
      ":::",
      ":::",
      "",
      "Outro",
      "",
    ].join("\n"),
  );
  assert.equal(view.state.selection.node.textContent, "Intro");
  // Back out to the end of the page; the column keeps an empty paragraph to type into.
  const back = pointer.placeOfDom(
    view,
    view.nodeDOM(view.state.selection.from),
  );
  apply(
    handle,
    pointer.moveBlockTo(view.state, back, {
      start: 0,
      index: view.state.doc.childCount,
    }),
  );
  assert.match(handle.markdown(), /^:::columns\n:::column\n\n:::\n/);
  assert.match(handle.markdown(), /Outro\n\nIntro\n$/);
  function movesBlock(p, b) {
    return pointer.movesBlock(p, b);
  }
});

test("a dragged column stays among its grid's columns; a pointer in a column picks its boundaries", async () => {
  const pointer = await load("src/document-editor/engine/pointer-move.ts");
  const handle = await open(
    [
      "Intro",
      "",
      ":::columns",
      ":::column",
      "A",
      ":::",
      ":::column",
      "B",
      ":::",
      ":::",
      "",
    ].join("\n"),
  );
  const view = handle.view();
  let columnPos = null;
  view.state.doc.descendants((node, pos) => {
    if (columnPos === null && node.attrs?.name === "column") columnPos = pos;
  });
  const column = pointer.placeOfDom(view, view.nodeDOM(columnPos));
  assert.equal(column.node.attrs.name, "column");
  const own = pointer.dropBoundaries(view, column);
  assert.equal(new Set(own.map((b) => b.start)).size, 1, "its grid alone");
  // Boundaries by hand: the page's at y 0 and 100, a column's at 40 and 60 in a box 30..70.
  const area = { top: 30, bottom: 70, left: 0, right: 50 };
  const marks = [
    { start: 0, index: 0, top: 0, left: 0, width: 100 },
    { start: 0, index: 1, top: 100, left: 0, width: 100 },
    { start: 5, index: 0, top: 40, left: 0, width: 50, area },
    { start: 5, index: 1, top: 60, left: 0, width: 50, area },
  ];
  assert.equal(pointer.nearestBoundary(marks, 45, 10)?.start, 5);
  assert.equal(pointer.nearestBoundary(marks, 45, 80)?.start, 0);
  assert.equal(pointer.nearestBoundary(marks, 45)?.start, 5);
});
