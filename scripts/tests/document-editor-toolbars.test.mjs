/**
 * DG-194: where the document tools are drawn (the top bar, its context slot, the bubble), the
 * bubble's content per selection, the node toolbar's Align and Width (the same attributes the
 * Edit settings window writes), Replace, the link popover's edits, Turn into from the bubble,
 * the table controls, and the toolbar choice remembered per person. The browser half is the
 * hosted proof's `toolbarsWalk` (`managed-e2e-browser.mjs`).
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
let tools;
let media;
let nodeTools;
let link;
let prose;
let store;
let chartModel;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  tools = await load("src/document-editor/document-tools.tsx");
  media = await load("src/document-editor/engine/media.ts");
  nodeTools = await load("src/document-editor/node-tools.ts");
  link = await load("src/document-editor/engine/link.ts");
  prose = await import("@milkdown/kit/prose/state");
  store = await load("src/managed/preview-view-store.ts");
  chartModel = await load("src/document-editor/views/chart-editor/model.ts");
});

after(() => window?.close());

const ID = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";

const byId = (groups) =>
  Object.fromEntries(
    groups.flatMap((group) => group.tools.map((tool) => [tool.id, tool])),
  );
const groupIds = (groups) => groups.map((group) => group.id);

async function open(markdown) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  return engine.createAtlasEditor({ root: el, defaultValue: markdown });
}

function textPos(handle, text) {
  let found = null;
  handle.view().state.doc.descendants((node, pos) => {
    if (found !== null || !node.isText) return;
    const at = node.text.indexOf(text);
    if (at !== -1) found = pos + at;
  });
  assert.notEqual(found, null, `found: ${text}`);
  return found;
}

function select(handle, text) {
  const view = handle.view();
  const from = textPos(handle, text);
  view.dispatch(
    view.state.tr.setSelection(
      prose.TextSelection.create(view.state.doc, from, from + text.length),
    ),
  );
}

function caret(handle, text, offset = 1) {
  const view = handle.view();
  const at = textPos(handle, text) + offset;
  view.dispatch(
    view.state.tr.setSelection(prose.TextSelection.create(view.state.doc, at)),
  );
}

function selectNode(handle, test) {
  const view = handle.view();
  let found = null;
  view.state.doc.descendants((node, pos) => {
    if (found === null && test(node)) found = pos;
  });
  assert.notEqual(found, null, "node found");
  view.dispatch(
    view.state.tr.setSelection(
      prose.NodeSelection.create(view.state.doc, found),
    ),
  );
  return found;
}

const isDiagram = (node) =>
  node.type.name === "atlas_leaf" && node.attrs.name === "diagram";
const isChart = (node) => node.attrs?.name === "chart";

function context(handle, extra = {}) {
  return {
    handle,
    state: handle.view().state,
    readOnly: false,
    openLink: () => {},
    insertPicture: () => {},
    insertReference: () => {},
    openMedia: () => {},
    ...extra,
  };
}

function choice(tool, id) {
  const found = tool.choices.find((c) => c.id === id);
  assert.ok(found, `${tool.id} has ${id}`);
  return found;
}

// ── Placement ────────────────────────────────────────────────────────────────────────────

test("top bar + bubble: the bar keeps the document's groups, the bubble the marks and every context group", () => {
  const placed = tools.documentToolbarGroups(
    tools.documentToolGroups(),
    "both",
  );
  assert.deepEqual(groupIds(placed.bar), [
    "history",
    "blocks",
    "lists",
    "structure",
    "insert",
    "find",
  ]);
  assert.deepEqual(placed.slot, [], "no context slot with the bubble");
  assert.deepEqual(groupIds(placed.bubble), [
    "marks",
    "grid",
    "turn-into",
    "table",
    "node",
    "block",
  ]);
  // The bubble per selection: text, a selected block, the caret in a grid or a table.
  assert.deepEqual(groupIds(tools.bubbleGroups(placed.bubble, "text")), [
    "marks",
    "grid",
    "turn-into",
    "table",
  ]);
  assert.deepEqual(groupIds(tools.bubbleGroups(placed.bubble, "block")), [
    "grid",
    "turn-into",
    "node",
    "block",
  ]);
  assert.deepEqual(groupIds(tools.bubbleGroups(placed.bubble, "caret")), [
    "grid",
    "table",
  ]);
});

test("top bar only: the bar keeps the marks too, and the context groups sit in its end slot", () => {
  const placed = tools.documentToolbarGroups(
    tools.documentToolGroups(),
    "fixed",
  );
  assert.deepEqual(groupIds(placed.bar), [
    "history",
    "blocks",
    "marks",
    "lists",
    "structure",
    "insert",
    "find",
  ]);
  assert.deepEqual(groupIds(placed.slot), [
    "grid",
    "turn-into",
    "table",
    "node",
    "block",
  ]);
  assert.deepEqual(placed.bubble, [], "no bubble");
});

test("the bar has no view or zoom: they are not editing tools, so they stay in the header and the pages' corner", () => {
  // DG-194 (owner decision 2026-10-27, replacing the morning's): the header's Web and Pages
  // switch (DG-252 retired Continuous) and the paged view's zoom cluster are the only places;
  // the bar keeps Undo, Redo, Insert and Search and replace beside the document's text tools and
  // its context slot.
  const ids = tools
    .documentToolGroups()
    .flatMap((g) => g.tools.map((t) => t.id));
  assert.deepEqual(
    ids.filter((id) => id.startsWith("view-") || id.startsWith("zoom-")),
    [],
    "no view or zoom tool",
  );
  for (const presentation of ["both", "fixed"]) {
    const placed = tools.documentToolbarGroups(
      tools.documentToolGroups(),
      presentation,
    );
    const drawn = [...placed.bar, ...placed.slot, ...placed.bubble];
    assert.ok(
      !groupIds(drawn).includes("view"),
      `${presentation}: no View group`,
    );
    const barTools = placed.bar.flatMap((g) => g.tools.map((t) => t.id));
    for (const id of ["undo", "redo", "insert", "search"])
      assert.ok(barTools.includes(id), `${presentation}: the bar keeps ${id}`);
  }
});

test("DG-252: the result's views are Web and Pages; the Continuous view is retired", async () => {
  const controls = await load("src/document-editor/document-view-controls.tsx");
  assert.deepEqual(
    controls.PREVIEW_VIEWS.map(({ id, label }) => [id, label]),
    [
      ["web", "Web"],
      ["paged", "Pages"],
    ],
  );
  assert.equal("continuous" in controls.DOCUMENT_VIEW_LABELS, false);
});

test("the paged view's zoom step is the canvas's ×1.2, held between 25 % and 200 %", () => {
  const { steppedZoom } = store;
  assert.equal(steppedZoom(1, 1), 1.2);
  assert.equal(steppedZoom(1.2, -1), 1);
  assert.equal(steppedZoom(2, 1), 2, "held at 200 %");
  assert.equal(steppedZoom(0.25, -1), 0.25, "held at 25 %");
  assert.equal(store.registerPagedZoom, undefined, "no second zoom control");
  assert.equal(store.previewViewActions.stepZoom, undefined);
});

test("the Style select is enabled with the caret in a paragraph and reads Paragraph", async () => {
  const handle = await open("Some text here.\n");
  caret(handle, "text");
  const style = byId(tools.documentToolGroups())["block-style"];
  const ctx = context(handle);
  assert.equal(style.isEnabled(ctx), true);
  const active = style.choices.filter((c) => c.isActive?.(ctx));
  assert.deepEqual(
    active.map((c) => c.label),
    ["Paragraph"],
  );
  await handle.destroy();
});

// ── Node toolbar ─────────────────────────────────────────────────────────────────────────

test("Align centre and Width Half on a figure write what the Edit settings window writes", async () => {
  const markdown = `Intro.\n\n::diagram{ref="ws/${ID}" lens="visual" caption="Fig"}\n`;
  // Through the node toolbar.
  const viaToolbar = await open(markdown);
  selectNode(viaToolbar, isDiagram);
  const all = byId(tools.documentToolGroups());
  let ctx = context(viaToolbar);
  assert.equal(all["node-align"].isShown(ctx), true);
  assert.equal(all["node-width"].isShown(ctx), true);
  choice(all["node-align"], "align-center").run(ctx);
  ctx = context(viaToolbar);
  assert.equal(choice(all["node-align"], "align-center").isActive(ctx), true);
  choice(all["node-width"], "width-half").run(ctx);
  ctx = context(viaToolbar);
  assert.equal(choice(all["node-width"], "width-half").isActive(ctx), true);
  assert.equal(choice(all["node-align"], "align-center").isActive(ctx), true);
  const toolbarText = viaToolbar.markdown();
  await viaToolbar.destroy();
  // Through the settings window's write, with the window's value for the same choice.
  const viaDialog = await open(markdown);
  selectNode(viaDialog, isDiagram);
  const view = viaDialog.view();
  const target = media.mediaTargetAt(view.state);
  const value = media.mediaValueOf(target);
  view.dispatch(
    media.applyMedia(view.state, target, {
      ...value,
      framing: { ...value.framing, align: "center", width: "50%" },
    }),
  );
  const dialogText = viaDialog.markdown();
  await viaDialog.destroy();
  assert.equal(toolbarText, dialogText);
  assert.ok(
    toolbarText.includes(
      `::diagram{ref="ws/${ID}" lens="visual" caption="Fig" width="50%" align="center"}`,
    ),
    toolbarText,
  );
});

test("Width Full is the window's Full width, and Half from full width aligns left", async () => {
  const handle = await open(
    `::diagram{ref="ws/${ID}" lens="visual" width="50%" align="right"}\n`,
  );
  selectNode(handle, isDiagram);
  const all = byId(tools.documentToolGroups());
  choice(all["node-width"], "width-full").run(context(handle));
  assert.ok(
    handle
      .markdown()
      .includes(`::diagram{ref="ws/${ID}" lens="visual" align="full"}`),
    handle.markdown(),
  );
  const ctx = context(handle);
  assert.equal(choice(all["node-width"], "width-full").isActive(ctx), true);
  assert.equal(
    all["node-align"].choices.some((c) => c.isActive(ctx)),
    false,
    "full width has no alignment",
  );
  choice(all["node-width"], "width-half").run(ctx);
  assert.ok(
    handle.markdown().includes(`width="50%"`) &&
      !handle.markdown().includes(`align=`),
    handle.markdown(),
  );
  await handle.destroy();
});

test('Width Card is the window\'s On a card: it writes frame="card", keeps the width, and comes off again', async () => {
  const markdown = `::diagram{ref="ws/${ID}" lens="visual" width="50%" align="center"}\n`;
  const viaToolbar = await open(markdown);
  selectNode(viaToolbar, isDiagram);
  const all = byId(tools.documentToolGroups());
  const card = choice(all["node-width"], "width-card");
  let ctx = context(viaToolbar);
  assert.equal(card.check, true, "Card is on or off beside Full and Half");
  assert.equal(card.isShown(ctx), true);
  assert.equal(card.isActive(ctx), false);
  card.run(ctx);
  ctx = context(viaToolbar);
  assert.equal(card.isActive(ctx), true);
  assert.equal(
    choice(all["node-width"], "width-half").isActive(ctx),
    true,
    "the width stays",
  );
  const toolbarText = viaToolbar.markdown();
  // The settings window's write with its switch on.
  const viaDialog = await open(markdown);
  selectNode(viaDialog, isDiagram);
  const view = viaDialog.view();
  const target = media.mediaTargetAt(view.state);
  const value = media.mediaValueOf(target);
  view.dispatch(
    media.applyMedia(view.state, target, {
      ...value,
      framing: { ...value.framing, card: true },
    }),
  );
  assert.equal(toolbarText, viaDialog.markdown());
  assert.ok(toolbarText.includes('frame="card"'), toolbarText);
  await viaDialog.destroy();
  card.run(context(viaToolbar));
  assert.equal(
    viaToolbar.markdown(),
    markdown,
    "off again: the text as it was",
  );
  await viaToolbar.destroy();
});

test("Width Card shows for a picture and not for a chart (the window has no card for a chart)", async () => {
  const picture = await open(`::image{src="asset:${ID}" alt="Shot"}\n`);
  selectNode(picture, (n) => n.attrs?.name === "image");
  const all = byId(tools.documentToolGroups());
  const card = choice(all["node-width"], "width-card");
  assert.equal(card.isShown(context(picture)), true);
  card.run(context(picture));
  assert.ok(picture.markdown().includes('frame="card"'), picture.markdown());
  await picture.destroy();
  const chart = await open(':::chart{type="bar" title="T"}\nA,B\nx,1\n:::\n');
  selectNode(chart, isChart);
  assert.equal(card.isShown(context(chart)), false);
  await chart.destroy();
});

test("a picture's or figure's side handle snaps as the window's Width slider: 5 % steps from 5 to 100", () => {
  const { draggedWidthPercent, snapWidthPercent } = nodeTools;
  // Left-aligned in a 1000 px column, 300 px wide: 77 px to the right is 37.7 %, snapped to 40.
  assert.equal(draggedWidthPercent(300, 77, 1000, "left"), 40);
  // Centred: it grows on both sides.
  assert.equal(draggedWidthPercent(300, 50, 1000, "center"), 40);
  // Right-aligned: its handle is on the left, so moving left widens it.
  assert.equal(draggedWidthPercent(300, -100, 1000, "right"), 40);
  assert.equal(draggedWidthPercent(300, -1000, 1000, "left"), 5);
  assert.equal(draggedWidthPercent(300, 5000, 1000, "left"), 100);
  assert.equal(snapWidthPercent(52), 50);
  assert.equal(snapWidthPercent(53), 55);
});

test("the side handle writes what the window's Width slider writes; 100 % is the picture's own width", async () => {
  const markdown = `::diagram{ref="ws/${ID}" lens="visual" align="center"}\n`;
  // The window's write for a slider value: `width` in percent, none at 100.
  const viaDialog = async (width) => {
    const handle = await open(markdown);
    selectNode(handle, isDiagram);
    const view = handle.view();
    const target = media.mediaTargetAt(view.state);
    const value = media.mediaValueOf(target);
    const { width: _width, ...rest } = value.framing;
    void _width;
    view.dispatch(
      media.applyMedia(view.state, target, {
        ...value,
        framing: width ? { ...rest, width } : rest,
      }),
    );
    const text = handle.markdown();
    await handle.destroy();
    return text;
  };
  const viaHandle = await open(markdown);
  selectNode(viaHandle, isDiagram);
  const view = viaHandle.view();
  view.dispatch(nodeTools.widthPercentNode(view.state, 37));
  const written = viaHandle.markdown();
  assert.ok(written.includes('width="35%"'), written);
  assert.equal(written, await viaDialog("35%"));
  view.dispatch(nodeTools.widthPercentNode(view.state, 100));
  assert.equal(viaHandle.markdown(), markdown, "100 %: its own width again");
  assert.equal(
    nodeTools.widthPercentNode(view.state, 100),
    null,
    "already its own width: nothing to write",
  );
  await viaHandle.destroy();
});

test("the side handle takes a full-width picture to the left at the dragged width, as Width Half does", async () => {
  const picture = await open(
    `::image{src="asset:${ID}" alt="Shot" align="full"}\n`,
  );
  selectNode(picture, (n) => n.attrs?.name === "image");
  const view = picture.view();
  view.dispatch(nodeTools.widthPercentNode(view.state, 60));
  const text = picture.markdown();
  assert.ok(text.includes('width="60%"'), text);
  assert.ok(!text.includes('align="full"'), text);
  await picture.destroy();
  const chart = await open(':::chart{type="bar" title="T"}\nA,B\nx,1\n:::\n');
  selectNode(chart, isChart);
  assert.equal(
    nodeTools.widthPercentNode(chart.view().state, 60),
    null,
    "a chart keeps its own handles",
  );
  await chart.destroy();
});

/**
 * GitHub #20: the page's drawing of the selected node for the node toolbar's size reads, with
 * the given own width of its picture and text width (the test DOM lays nothing out).
 */
function drawnAt(handle, { own, text }) {
  const view = handle.view();
  const column = document.createElement("div");
  Object.defineProperty(column, "clientWidth", { value: text });
  const drawing = document.createElement("div");
  const img = document.createElement("img");
  img.setAttribute("width", String(own));
  img.setAttribute("height", "300");
  drawing.append(img);
  column.append(drawing);
  view.nodeDOM = () => drawing;
  return img;
}

test("GitHub #20: Align is off with a note where the figure fills the text, as in the settings window", async () => {
  const handle = await open(
    `::diagram{ref="ws/${ID}" lens="visual" align="full"}\n`,
  );
  selectNode(handle, isDiagram);
  const img = drawnAt(handle, { own: 1400, text: 700 });
  const all = byId(tools.documentToolGroups());
  const align = all["node-align"];
  const on = (ctx) => align.choices.map((c) => c.isEnabled(ctx));
  let ctx = context(handle);
  assert.equal(align.isEnabled(ctx), true, "the menu opens");
  assert.deepEqual(on(ctx), [false, false, false]);
  assert.match(align.note(ctx), /narrower than the text/);
  // Half is narrower than the text: they show, without the note.
  choice(all["node-width"], "width-half").run(ctx);
  ctx = context(handle);
  assert.deepEqual(on(ctx), [true, true, true]);
  assert.equal(align.note(ctx), null);
  // A figure narrower than the text at full width centres at its own width.
  choice(all["node-width"], "width-full").run(ctx);
  img.setAttribute("width", "340");
  ctx = context(handle);
  assert.deepEqual(on(ctx), [true, true, true]);
  choice(align, "align-center").run(ctx);
  assert.ok(
    handle
      .markdown()
      .includes(`::diagram{ref="ws/${ID}" lens="visual" align="center"}`),
    handle.markdown(),
  );
  await handle.destroy();
});

test("a chart's Width and Align write its size attributes, as its resize handles do", async () => {
  const handle = await open(':::chart{type="bar" title="T"}\nA,B\nx,1\n:::\n');
  selectNode(handle, isChart);
  const all = byId(tools.documentToolGroups());
  let ctx = context(handle);
  assert.equal(all["node-width"].isShown(ctx), true);
  // GitHub #20: Align opens, its choices are off and its note says why.
  assert.equal(all["node-align"].isEnabled(ctx), true);
  assert.equal(
    all["node-align"].choices.some((c) => c.isEnabled(ctx)),
    false,
    "a full-width chart has no alignment yet",
  );
  assert.match(all["node-align"].note(ctx), /narrower than the text/);
  choice(all["node-width"], "width-half").run(ctx);
  assert.ok(handle.markdown().includes('width="50%"'), handle.markdown());
  ctx = context(handle);
  assert.equal(all["node-align"].isEnabled(ctx), true);
  assert.equal(choice(all["node-align"], "align-center").isEnabled(ctx), true);
  assert.equal(all["node-align"].note(ctx), null);
  choice(all["node-align"], "align-center").run(ctx);
  assert.ok(
    handle.markdown().includes('width="50%" align="center"'),
    handle.markdown(),
  );
  choice(all["node-width"], "width-full").run(context(handle));
  assert.ok(
    !handle.markdown().includes("width=") &&
      !handle.markdown().includes("align="),
    handle.markdown(),
  );
  await handle.destroy();
});

test("Caption on writes nothing and asks for the settings window on the empty caption field", async () => {
  const markdown = `::diagram{ref="ws/${ID}" lens="visual" width="50%"}\n`;
  const handle = await open(markdown);
  selectNode(handle, isDiagram);
  const caption = byId(tools.documentToolGroups())["node-caption"];
  assert.equal(caption.kind, "toggle");
  assert.equal(
    caption.isShown(context(handle)),
    false,
    "no settings window, no Caption",
  );
  const asked = [];
  const ctx = context(handle, { openCaption: () => asked.push("caption") });
  assert.equal(caption.isShown(ctx), true);
  assert.equal(caption.isActive(ctx), false);
  caption.run(ctx);
  assert.deepEqual(asked, ["caption"]);
  assert.equal(handle.markdown(), markdown, "nothing is written");
  assert.equal(
    nodeTools.captionOffNode(handle.view().state),
    null,
    "nothing to take off",
  );
  await handle.destroy();
});

test("Caption off removes the caption attribute, as an emptied Footer in the window does", async () => {
  const markdown = `::diagram{ref="ws/${ID}" lens="visual" caption="Fig 1" width="50%"}\n`;
  const viaToolbar = await open(markdown);
  selectNode(viaToolbar, isDiagram);
  const caption = byId(tools.documentToolGroups())["node-caption"];
  const asked = [];
  const extra = { openCaption: () => asked.push("caption") };
  let ctx = context(viaToolbar, extra);
  assert.equal(caption.isActive(ctx), true);
  caption.run(ctx);
  assert.deepEqual(asked, [], "off does not open the window");
  ctx = context(viaToolbar, extra);
  assert.equal(caption.isActive(ctx), false);
  const toolbarText = viaToolbar.markdown();
  assert.ok(!toolbarText.includes("caption="), toolbarText);
  const viaDialog = await open(markdown);
  selectNode(viaDialog, isDiagram);
  const view = viaDialog.view();
  const target = media.mediaTargetAt(view.state);
  view.dispatch(
    media.applyMedia(view.state, target, {
      ...media.mediaValueOf(target),
      caption: "",
    }),
  );
  assert.equal(toolbarText, viaDialog.markdown());
  await viaDialog.destroy();
  await viaToolbar.destroy();
});

test("Caption shows for a picture, a reference and a chart, not for an included document", async () => {
  const caption = byId(tools.documentToolGroups())["node-caption"];
  const extra = { openCaption: () => {} };
  const picture = await open(`::image{src="asset:${ID}" alt="Shot"}\n`);
  selectNode(picture, (n) => n.attrs?.name === "image");
  assert.equal(caption.isShown(context(picture, extra)), true);
  await picture.destroy();
  const include = await open(`::include{ref="ws/${ID}"}\n`);
  selectNode(include, (n) => n.attrs?.name === "include");
  assert.equal(caption.isShown(context(include, extra)), false);
  await include.destroy();
  const chart = await open(':::chart{type="bar" title="T"}\nA,B\nx,1\n:::\n');
  selectNode(chart, isChart);
  assert.equal(
    caption.isShown(context(chart)),
    true,
    "a chart's caption is its own editor's, not the settings window's",
  );
  await chart.destroy();
});

test("a chart's Caption on writes nothing and asks its own editor to open on the caption field", async () => {
  const markdown = ':::chart{type="bar" title="T"}\nA,B\nx,1\n:::\n';
  const handle = await open(markdown);
  const pos = selectNode(handle, isChart);
  const caption = byId(tools.documentToolGroups())["node-caption"];
  const ctx = context(handle);
  assert.equal(caption.isActive(ctx), false);
  const element = handle.view().nodeDOM(pos);
  const asked = [];
  element.addEventListener("atlas-block-edit", (event) =>
    asked.push(event.detail?.start),
  );
  caption.run(ctx);
  assert.deepEqual(asked, ["caption"]);
  assert.equal(handle.markdown(), markdown, "nothing is written");
  assert.equal(nodeTools.captionOffNode(handle.view().state), null);
  await handle.destroy();
});

test("a chart's Caption off removes the caption attribute, as its editor's emptied Caption does", async () => {
  const markdown =
    ':::chart{type="bar" title="T" caption="Fig 2" width="50%"}\nA,B\nx,1\n:::\n';
  const handle = await open(markdown);
  const pos = selectNode(handle, isChart);
  const caption = byId(tools.documentToolGroups())["node-caption"];
  let ctx = context(handle);
  assert.equal(caption.isActive(ctx), true);
  const asked = [];
  handle
    .view()
    .nodeDOM(pos)
    .addEventListener("atlas-block-edit", () => asked.push("edit"));
  caption.run(ctx);
  assert.deepEqual(asked, [], "off does not open the editor");
  ctx = context(handle);
  assert.equal(caption.isActive(ctx), false);
  const attributes = handle.view().state.selection.node.attrs.attributes;
  assert.deepEqual(
    attributes,
    chartModel.valueOf(
      {
        ...chartModel.draftOf({
          attributes: {
            type: "bar",
            title: "T",
            caption: "Fig 2",
            width: "50%",
          },
          body: "A,B\nx,1",
        }),
        caption: "",
      },
      {
        attributes: { type: "bar", title: "T", caption: "Fig 2", width: "50%" },
        body: "A,B\nx,1",
      },
    ).attributes,
    "the chart editor writes the same attributes for an emptied Caption",
  );
  assert.ok(!handle.markdown().includes("caption="), handle.markdown());
  await handle.destroy();
});

test("Open diagram and Replace show for a workspace reference; Replace asks for the settings window's Replace step", async () => {
  const handle = await open(
    `::diagram{ref="ws/${ID}" lens="visual" caption="Fig"}\n`,
  );
  selectNode(handle, isDiagram);
  const all = byId(tools.documentToolGroups());
  assert.equal(
    all["node-replace"].isShown(context(handle)),
    false,
    "no picker, no Replace",
  );
  const asked = [];
  const ctx = context(handle, {
    replaceReference: () => asked.push("reference"),
    replacePicture: () => asked.push("picture"),
  });
  assert.equal(all["node-replace"].isShown(ctx), true);
  assert.equal(all["node-open"].isShown(ctx), true);
  assert.equal(
    nodeTools.nodeOpenHref(nodeTools.nodeTargetAt(ctx.state)),
    `#m/doc/${ID}`,
  );
  all["node-replace"].run(ctx);
  assert.deepEqual(asked, ["reference"]);
  await handle.destroy();
});

test("a picture's Replace chooses a new file; Open is not shown", async () => {
  const handle = await open(`::image{src="asset:${ID}" alt="Shot"}\n`);
  selectNode(handle, (node) => node.attrs?.name === "image");
  const all = byId(tools.documentToolGroups());
  assert.equal(
    all["node-replace"].isShown(
      context(handle, { replaceReference: () => {} }),
    ),
    false,
    "the reference list does not replace a picture",
  );
  const asked = [];
  const ctx = context(handle, {
    replaceReference: () => asked.push("reference"),
    replacePicture: () => asked.push("picture"),
  });
  assert.equal(all["node-align"].isShown(ctx), true);
  assert.equal(all["edit-media"].isShown(ctx), true);
  assert.equal(all["node-replace"].isShown(ctx), true);
  assert.equal(all["node-open"].isShown(ctx), false);
  all["node-replace"].run(ctx);
  assert.deepEqual(asked, ["picture"]);
  await handle.destroy();
});

test("a replaced picture takes the new file and keeps its other attributes", async () => {
  const next = "99999999-8888-4777-8666-555555555555";
  const handle = await open(
    `::image{src="asset:${ID}" alt="Shot" caption="Cap" width="50%" align="center"}\n\nText ![Small](asset:${ID}) here.\n`,
  );
  selectNode(handle, (node) => node.attrs?.name === "image");
  let view = handle.view();
  let at = view.state.selection.from;
  view.dispatch(
    nodeTools.replacePictureSource(view.state, at, `asset:${next}`),
  );
  assert.equal(view.state.selection.from, at, "it stays selected");
  view = handle.view();
  let inline = null;
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === "image") inline = pos;
  });
  assert.notEqual(inline, null);
  view.dispatch(
    nodeTools.replacePictureSource(view.state, inline, `asset:${next}`),
  );
  assert.equal(
    handle.markdown(),
    `::image{src="asset:${next}" alt="Shot" caption="Cap" width="50%" align="center"}\n\nText ![Small](asset:${next}) here.\n`,
  );
  let paragraph = null;
  view.state.doc.descendants((node, pos) => {
    if (paragraph === null && node.type.name === "paragraph") paragraph = pos;
  });
  assert.equal(
    nodeTools.replacePictureSource(view.state, paragraph, "asset:x"),
    null,
    "no picture there: nothing written",
  );
  await handle.destroy();
});

test("DG-574: a local copy takes the placement nearest to where it was asked for", async () => {
  const placed = (id, more = "") => `::chart-asset{ref="ws/${id}"${more}}`;
  const handle = await open(
    `${placed("a")}\n\nText.\n\n${placed("a", ' caption="Second"')}\n`,
  );
  const view = handle.view();
  const at = [];
  view.state.doc.descendants((node, pos) => {
    if (node.attrs?.name === "chart-asset") at.push(pos);
  });
  assert.equal(at.length, 2);
  // The text moved by a little since: the second one is still the nearest.
  view.dispatch(
    nodeTools.replaceChartReference(view.state, at[1] - 2, "ws/a", "ws/b"),
  );
  assert.equal(
    handle.markdown(),
    `${placed("a")}\n\nText.\n\n${placed("b", ' caption="Second"')}\n`,
  );
  assert.equal(
    nodeTools.replaceChartReference(view.state, at[1], "ws/gone", "ws/b"),
    null,
    "no such chart any more: nothing written",
  );
  await handle.destroy();
});

test("DG-540: Edit reference sets the scope of the board nearest to where it was asked for", async () => {
  const handle = await open(
    `::whiteboard{ref="ws/a" scope="step:s1"}\n\nText.\n\n::whiteboard{ref="ws/a" scope="step:s1" caption="Second"}\n`,
  );
  const view = handle.view();
  const at = () => {
    const found = [];
    view.state.doc.descendants((node, pos) => {
      if (node.attrs?.name === "whiteboard") found.push(pos);
    });
    return found;
  };
  assert.equal(at().length, 2);
  view.dispatch(
    nodeTools.replaceWhiteboardScope(
      view.state,
      at()[1] - 2,
      "ws/a",
      "steps:s1,s2",
    ),
  );
  assert.equal(
    handle.markdown(),
    `::whiteboard{ref="ws/a" scope="step:s1"}\n\nText.\n\n::whiteboard{ref="ws/a" scope="steps:s1,s2" caption="Second"}\n`,
    "the second board only, its caption kept",
  );
  // The whole board is written without a scope.
  view.dispatch(
    nodeTools.replaceWhiteboardScope(view.state, at()[0], "ws/a", null),
  );
  assert.equal(
    handle.markdown(),
    `::whiteboard{ref="ws/a"}\n\nText.\n\n::whiteboard{ref="ws/a" scope="steps:s1,s2" caption="Second"}\n`,
  );
  assert.equal(
    nodeTools.replaceWhiteboardScope(view.state, at()[0], "ws/gone", null),
    null,
    "no such board any more: nothing written",
  );
  // A whole board takes its new scope right after the reference.
  view.dispatch(
    nodeTools.replaceWhiteboardScope(view.state, at()[0], "ws/a", "area:Intro"),
  );
  assert.match(
    handle.markdown(),
    /^::whiteboard\{ref="ws\/a" scope="area:Intro"\}\n/,
  );
  await handle.destroy();
});

// ── Link popover ─────────────────────────────────────────────────────────────────────────

test("the link tool always opens the popover; it sets, changes and removes the whole link", async () => {
  const all = byId(tools.documentToolGroups());
  const handle = await open("Visit here now.\n");
  select(handle, "here");
  let asked = 0;
  all.link.run(context(handle, { openLink: () => asked++ }));
  assert.equal(asked, 1);
  const view = handle.view();
  assert.equal(link.linkAt(view.state), null, "no link yet");
  const { from, to } = view.state.selection;
  view.dispatch(link.setLink(view.state, from, to, " https://a.test "));
  assert.equal(handle.markdown(), "Visit [here](https://a.test) now.\n");
  assert.equal(link.setLink(view.state, from, to, "  "), null, "no address");
  // A caret inside the link (and right after it) finds the whole run.
  caret(handle, "here", 2);
  const inside = link.linkAt(view.state);
  assert.deepEqual(inside, { from, to, href: "https://a.test" });
  caret(handle, "here", 4);
  assert.deepEqual(link.linkAt(view.state), inside);
  all.link.run(context(handle, { openLink: () => asked++ }));
  assert.equal(asked, 2, "an active link opens the popover too");
  view.dispatch(
    link.setLink(view.state, inside.from, inside.to, "https://b.test"),
  );
  assert.equal(handle.markdown(), "Visit [here](https://b.test) now.\n");
  view.dispatch(link.removeLink(view.state, inside.from, inside.to));
  assert.equal(handle.markdown(), "Visit here now.\n");
  await handle.destroy();
});

// ── Turn into and the table ──────────────────────────────────────────────────────────────

test("Turn into in the bubble changes the whitepaper block around the selection", async () => {
  const handle = await open(
    ':::band{tone="dark"}\nBand text.\n:::\n\nLast line.\n',
  );
  const all = byId(tools.documentToolGroups());
  const turn = all["turn-into"];
  select(handle, "Last");
  assert.equal(turn.isShown(context(handle)), false, "no block around");
  select(handle, "Band");
  const ctx = context(handle);
  assert.equal(turn.isShown(ctx), true);
  const shown = turn.choices.filter((c) => c.isShown(ctx));
  assert.ok(shown.some((c) => c.id === "turn-into-band-light"));
  assert.ok(
    shown.every((c) => c.id.startsWith("turn-into-band")),
    shown.map((c) => c.id).join(),
  );
  assert.equal(choice(turn, "turn-into-band").isActive(ctx), true);
  choice(turn, "turn-into-band-light").run(ctx);
  assert.ok(
    handle.markdown().includes(':::band{tone="light"}'),
    handle.markdown(),
  );
  await handle.destroy();
});

test("the table controls show with the caret in a table and add and delete rows and columns", async () => {
  const handle = await open("| A | B |\n| - | - |\n| c | d |\n\nAfter.\n");
  const all = byId(tools.documentToolGroups());
  const ids = [
    "table-add-row",
    "table-add-column",
    "table-delete-row",
    "table-delete-column",
    "table-delete",
  ];
  caret(handle, "After");
  for (const id of ids)
    assert.equal(all[id].isShown(context(handle)), false, `${id} hidden`);
  caret(handle, "c", 0);
  assert.notEqual(tools.tableAt(handle.view().state), null);
  for (const id of ids)
    assert.equal(all[id].isShown(context(handle)), true, `${id} shown`);
  const rows = () => tools.tableAt(handle.view().state)?.node.childCount;
  const cols = () =>
    tools.tableAt(handle.view().state)?.node.firstChild.childCount;
  all["table-add-row"].run(context(handle));
  assert.equal(rows(), 3);
  all["table-add-column"].run(context(handle));
  assert.equal(cols(), 3);
  all["table-delete-column"].run(context(handle));
  assert.equal(cols(), 2);
  all["table-delete-row"].run(context(handle));
  assert.equal(rows(), 2);
  all["table-delete"].run(context(handle));
  assert.equal(tools.tableAt(handle.view().state), null);
  assert.ok(!handle.markdown().includes("|"), handle.markdown());
  await handle.destroy();
});
