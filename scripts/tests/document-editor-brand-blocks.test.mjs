/**
 * DG-162: the brand blocks in the visual editor. Under jsdom, a document with a hero, a chart
 * and a data table (one of them inside a column grid) opens in the engine as `atlas_block`
 * nodes whose body is the block's text exactly as written, never parsed as Markdown; opening and
 * saving it changes no byte; editing a block's attributes or body writes the new directive; and
 * the Insert menu of both editors adds each block with its starter content.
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
let writeBack;
let parse;
let node;
let insert;
let blocks;
let tools;
let view;
let grammar;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  writeBack = await load("src/document-editor/engine/write-back.ts");
  parse = await load("src/document-editor/engine/blocks.ts");
  node = await load("src/document-editor/blocks/editor-node.ts");
  insert = await load("src/document-editor/blocks/brand-block-insert.ts");
  blocks = await load("src/document-editor/blocks/brand-blocks.ts");
  tools = await load("src/document-editor/document-tools.tsx");
  view = await load("src/document-editor/views/brand-block-editor-view.tsx");
  grammar = await import("../../server/managed/document-references.mjs");
});

after(() => window?.close());

const HERO_BODY = [
  "![The platform](asset:0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f)",
  "",
  "One workspace for *diagrams*,",
  "documents and stories.",
  "",
  "- [Read more](https://example.com/atlas)",
].join("\n");
const CHART_BODY = "Region,2024,2025\n- North,120,140\n# South,90,110";
const TABLE_BODY = 'Region,Owner\nNorth,"Ana, Jr."\n\nSouth,Ben';

const SAMPLE = [
  "# Report {#s-top}",
  "",
  `:::hero{title="Atlas" subtitle="Architecture as data"}`,
  HERO_BODY,
  ":::",
  "",
  "Between the blocks.",
  "",
  ":::columns",
  ":::column",
  `:::chart{type=bar title="Revenue" caption="In k EUR"}`,
  CHART_BODY,
  ":::",
  ":::",
  ":::column",
  "Text in the second column.",
  ":::",
  ":::",
  "",
  ':::datatable{caption="Owners" rows="5" sortable=false}',
  TABLE_BODY,
  ":::",
  "",
  "Last paragraph.",
  "",
].join("\n");

async function open(markdown) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  return engine.createAtlasEditor({ root: el, defaultValue: markdown });
}

function brandNodes(handle) {
  const found = [];
  handle.view().state.doc.descendants((n, pos) => {
    if (n.type.name === node.BRAND_BLOCK) found.push({ node: n, pos });
  });
  return found;
}

const mergeTools = (handle) => ({
  blocksOf: parse.blocksOf,
  normalize: handle.normalize,
});

test("the sample is a valid document", () => {
  assert.deepEqual(grammar.parseDocumentBody(SAMPLE).diagnostics, []);
});

test("each block opens as one atomic node with its body as written", async () => {
  const handle = await open(SAMPLE);
  const found = brandNodes(handle);
  assert.deepEqual(
    found.map(({ node: n }) => [n.attrs.name, n.attrs.body]),
    [
      ["hero", HERO_BODY],
      ["chart", CHART_BODY],
      ["datatable", TABLE_BODY],
    ],
  );
  assert.deepEqual(found[1].node.attrs.attributes, {
    type: "bar",
    title: "Revenue",
    caption: "In k EUR",
  });
  assert.equal(found[1].node.isAtom, true);
  // The chart sits in the first column of the grid; no list or heading came out of its CSV.
  const column = handle.view().state.doc.resolve(found[1].pos).parent;
  assert.equal(column.attrs.name, "column");
  let lists = 0;
  handle.view().state.doc.descendants((n) => {
    if (n.type.name === "bullet_list" || n.type.name === "heading") lists++;
  });
  assert.equal(lists, 1, "only the title heading");
  await handle.destroy();
});

test("opening and saving a document with blocks changes no byte", async () => {
  const handle = await open(SAMPLE);
  const out = handle.markdown();
  for (const line of [
    ":::hero",
    ":::chart",
    ":::datatable",
    "- North,120,140",
    "# South,90,110",
    'North,"Ana, Jr."',
    "- [Read more](https://example.com/atlas)",
  ])
    assert.ok(out.includes(line), `${line} in:\n${out}`);
  assert.deepEqual(grammar.parseDocumentBody(out).diagnostics, []);
  assert.equal(
    writeBack.mergeWriteBack(SAMPLE, out, mergeTools(handle)),
    SAMPLE,
  );
  await handle.destroy();
});

test("editing a block's attributes or body writes the new directive", async () => {
  const handle = await open(SAMPLE);
  const pm = handle.view();
  const [, chart] = brandNodes(handle);
  pm.dispatch(
    pm.state.tr.setNodeMarkup(chart.pos, undefined, {
      ...chart.node.attrs,
      attributes: view.withAttribute(
        chart.node.attrs.attributes,
        "type",
        "line",
        false,
      ),
      body: "Month,Sales\nJan,10\nFeb,12",
    }),
  );
  const out = handle.markdown();
  const merged = writeBack.mergeWriteBack(SAMPLE, out, mergeTools(handle));
  const parsed = grammar.parseDocumentBody(merged);
  assert.deepEqual(parsed.diagnostics, []);
  const d = parsed.directives.find((x) => x.name === "chart");
  assert.equal(d.attributes.type, "line");
  assert.equal(d.attributes.title, "Revenue");
  assert.equal(merged.slice(...d.bodyRange), "Month,Sales\nJan,10\nFeb,12\n");
  // The untouched blocks keep their bytes.
  assert.ok(
    merged.includes(
      `:::hero{title="Atlas" subtitle="Architecture as data"}\n${HERO_BODY}\n:::`,
    ),
  );
  assert.ok(merged.includes(`${TABLE_BODY}\n:::`));
  await handle.destroy();
});

test("withAttribute keeps the order, replaces in place and drops a cleared key", () => {
  const attrs = { type: "bar", title: "T", caption: "C" };
  assert.deepEqual(
    Object.keys(view.withAttribute(attrs, "title", "U", false)),
    ["type", "title", "caption"],
  );
  assert.deepEqual(view.withAttribute(attrs, "title", "", true), {
    type: "bar",
    caption: "C",
  });
  assert.deepEqual(view.withAttribute({}, "rows", "5", false), { rows: "5" });
  assert.deepEqual(attrs, { type: "bar", title: "T", caption: "C" });
});

test("containerBody slices from the line after the head to the closer", () => {
  const text = ":::chart{type=bar}\nA,B\nx,1\n:::\nafter";
  const end = text.indexOf("\nafter");
  assert.equal(node.containerBody(text, 0, end), "A,B\nx,1");
  assert.equal(node.containerBody(":::chart\n:::", 0, 12), "");
  assert.equal(node.containerBody(":::chart{type=bar}", 0, 18), "");
  // An unclosed block runs to its end.
  assert.equal(node.containerBody(":::chart\nA,B\nx,1", 0, 16), "A,B\nx,1");
  const crlf = ":::chart\r\nA,B\r\nx,1\r\n:::";
  assert.equal(node.containerBody(crlf, 0, crlf.length), "A,B\r\nx,1");
});

test("the Insert menu adds each block with its starter content", async () => {
  const insertTool = tools
    .documentToolGroups()
    .flatMap((g) => g.tools)
    .find((t) => t.id === "insert");
  const ids = insertTool.choices.map((c) => c.id);
  for (const id of ["insert-hero", "insert-chart", "insert-datatable"])
    assert.equal(ids.filter((x) => x === id).length, 1, id);
  for (const name of blocks.BRAND_BLOCK_NAMES) {
    const handle = await open("Intro paragraph.\n");
    const pm = handle.view();
    const choice = insertTool.choices.find((c) => c.id === `insert-${name}`);
    choice.run({
      handle,
      state: pm.state,
      readOnly: false,
      openLink: () => {},
      insertPicture: () => {},
      insertReference: () => {},
      openMedia: () => {},
    });
    const out = handle.markdown();
    const [inserted] = brandNodes(handle);
    // DG-268: a new chart gets its hidden name, written first as `id="…"`.
    const chartId = inserted.node.attrs.attributes.id;
    if (name === "chart") assert.match(chartId, /^chart-[a-z0-9]{4,8}$/);
    else assert.equal(chartId, undefined, name);
    const source = blocks.brandBlockSource(name);
    assert.ok(
      out.includes(
        name === "chart" ? source.replace("{", `{id="${chartId}" `) : source,
      ),
      `${name}: the starter block in\n${out}`,
    );
    assert.ok(out.startsWith("Intro paragraph.\n"), out);
    assert.deepEqual(grammar.parseDocumentBody(out).diagnostics, [], out);
    assert.equal(
      inserted.node.attrs.body,
      blocks.BRAND_BLOCK_STARTERS[name].body,
    );
    await handle.destroy();
  }
  // The transaction helper the visual Insert menu calls.
  const handle = await open("Intro paragraph.\n");
  assert.notEqual(insert.insertBrandBlock(handle.view().state, "chart"), null);
  await handle.destroy();
});

test("DG-196: a chart from the Insert menu opens its editor once; other blocks do not", async () => {
  const fresh = await load("scripts/tests/helpers/fresh-chart-entry.ts");
  const handle = await open("Intro paragraph.\n");
  const insertedBy = (name) => {
    const tr = fresh.insertBrandBlock(handle.view().state, name);
    let found = null;
    tr.doc.descendants((child) => {
      if (child.type.name === "atlas_block" && child.attrs.name === name)
        found = child;
      return !found;
    });
    return found;
  };
  const chart = insertedBy("chart");
  assert.ok(chart, "the inserted chart");
  assert.equal(fresh.isFreshChart(chart), true);
  // A changed node (an edit, an undo) is a new node: it opens no editor.
  assert.equal(fresh.isFreshChart(chart.type.create(chart.attrs)), false);
  fresh.forgetFreshChart(chart);
  assert.equal(fresh.isFreshChart(chart), false);
  for (const name of ["hero", "datatable"])
    assert.equal(fresh.isFreshChart(insertedBy(name)), false, name);
  await handle.destroy();
});

// ── DG-268: each chart's hidden name (its `id`), given once and kept through moves ──

const TWO_CHARTS = [
  "# Numbers {#data}",
  "",
  ':::chart{id="chart-aa" type=bar title="First"}',
  "Region,Alpha\nNorth,2",
  ":::",
  "",
  ':::chart{type=bar title="Old"}',
  "Region,Alpha\nNorth,3",
  ":::",
  "",
  "After.",
  "",
].join("\n");

const chartIds = (handle) =>
  brandNodes(handle).map(({ node: n }) => n.attrs.attributes.id);

test("DG-268: Duplicate gives the copy's chart a new id; the original keeps its own", async () => {
  const moves = await load("src/document-editor/engine/block-moves.ts");
  const { NodeSelection } = await import("@milkdown/kit/prose/state");
  const handle = await open(TWO_CHARTS);
  const pm = handle.view();
  const [first] = brandNodes(handle);
  pm.dispatch(
    pm.state.tr.setSelection(NodeSelection.create(pm.state.doc, first.pos)),
  );
  pm.dispatch(moves.duplicateBlock(pm.state));
  const [original, copy, old] = chartIds(handle);
  assert.equal(original, "chart-aa");
  assert.match(copy, /^chart-[a-z0-9]{4,8}$/);
  assert.notEqual(copy, original);
  assert.equal(old, undefined, "the old chart is not touched");
  assert.deepEqual(
    grammar.parseDocumentBody(handle.markdown()).diagnostics,
    [],
  );
  await handle.destroy();
});

test("DG-268: a pasted chart whose id is taken gets a new one; a chart dragged in the editor keeps its id, a dropped copy does not", async () => {
  const { NodeSelection } = await import("@milkdown/kit/prose/state");
  const handle = await open(TWO_CHARTS);
  const pm = handle.view();
  const [first] = brandNodes(handle);
  const slice = NodeSelection.create(pm.state.doc, first.pos).content();
  const pasted = (from) => {
    let out = from;
    pm.someProp("transformPasted", (f) => {
      out = f(out, pm, false);
    });
    return out.content.firstChild.attrs.attributes.id;
  };
  const renamed = pasted(slice);
  assert.match(renamed, /^chart-[a-z0-9]{4,8}$/);
  assert.notEqual(renamed, "chart-aa", "a paste of a chart the page has");
  // A drag inside the editor: unchanged while it drops (it may be a move).
  pm.dragging = { slice, move: true };
  assert.equal(pasted(slice), "chart-aa");
  pm.dragging = null;
  // The drop of a move: the chart leaves its place and keeps its id.
  let tr = pm.state.tr.delete(first.pos, first.pos + first.node.nodeSize);
  const at = tr.doc.content.size;
  tr.insert(at, first.node);
  tr.setSelection(NodeSelection.create(tr.doc, at)).setMeta("uiEvent", "drop");
  pm.dispatch(tr);
  assert.deepEqual(chartIds(handle), [undefined, "chart-aa"]);
  // The drop of a copy: the copy gets its own id.
  tr = pm.state.tr.insert(0, first.node);
  tr.setSelection(NodeSelection.create(tr.doc, 0)).setMeta("uiEvent", "drop");
  pm.dispatch(tr);
  const [copy, old, moved] = chartIds(handle);
  assert.match(copy, /^chart-[a-z0-9]{4,8}$/);
  assert.notEqual(copy, "chart-aa");
  assert.deepEqual([old, moved], [undefined, "chart-aa"]);
  await handle.destroy();
});

test("DG-268: sizing a chart from the toolbar gives an old chart its id; a named chart keeps its own", async () => {
  const nodeTools = await load("src/document-editor/node-tools.ts");
  const { NodeSelection } = await import("@milkdown/kit/prose/state");
  const handle = await open(TWO_CHARTS);
  const pm = handle.view();
  for (const index of [0, 1]) {
    const chart = brandNodes(handle)[index];
    pm.dispatch(
      pm.state.tr.setSelection(NodeSelection.create(pm.state.doc, chart.pos)),
    );
    pm.dispatch(nodeTools.widthNode(pm.state, "half"));
  }
  const [named, old] = chartIds(handle);
  assert.equal(named, "chart-aa");
  assert.match(old, /^chart-[a-z0-9]{4,8}$/);
  const out = handle.markdown();
  assert.ok(out.includes(`:::chart{id="${old}" type="bar" title="Old"`), out);
  assert.deepEqual(grammar.parseDocumentBody(out).diagnostics, []);
  await handle.destroy();
});

test("the node view lets its own form and controls keep their events", () => {
  const event = (target) => ({ target });
  const inside = {
    closest: (sel) => (sel === view.BRAND_BLOCK_OWN_EVENTS ? {} : null),
  };
  const outside = { closest: () => null };
  assert.equal(view.brandBlockStopEvent(event(inside)), true);
  assert.equal(view.brandBlockStopEvent(event(outside)), false);
  assert.equal(view.brandBlockStopEvent(event(null)), false);
});
