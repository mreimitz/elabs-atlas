/**
 * DG-208: comments on a Markdown document, on the real visual editor under jsdom and in the
 * pure drawing code. A block is a heading's `{#id}` section (text before the first one takes no
 * comment); a selection's anchor carries its passage and the words around it, and a repeated
 * passage is found again by them; chart parts and figure placements are found by their names
 * and references; the marks plugin reports the view and never writes, so the Markdown stays
 * byte-identical; twenty chips in the margin never overlap; a highlight draws one stroke per
 * line, the same strokes after a reload. Owner report 2026-10-27: under a heading written without
 * its id, a person who may edit comments on the section its next save gives it, those ids
 * written into the draft first; without a draft (a reader) it takes none.
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  headingIdsOf,
  prepareMarkdownForSave,
} from "../../server/managed/document-heading-ids.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:document-comments-test";

let window;
let React;
let client;
let m;
let server;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMRect ??= window.DOMRect;
  globalThis.HTMLInputElement ??= window.HTMLInputElement;
  globalThis.ClipboardEvent ??= class extends window.Event {};
  React = await import("react");
  client = await import("react-dom/client");
  server = await ssrTestServer(root, {
    plugins: [
      {
        name: "entry",
        resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
        load: (id) =>
          id === `\0${ENTRY}`
            ? [
                `export { VisualEditor } from "${root}src/document-editor/visual-editor.tsx";`,
                `export { $prose } from "@milkdown/kit/utils";`,
                `export * from "${root}src/document-editor/engine/comment-marks.ts";`,
                `export { layoutMarginChips, marginColumn, CHIP_HEIGHT, CHIP_WIDTH } from "${root}src/comments/marks/chip-layout.ts";`,
                `export { markPaths } from "${root}src/comments/marks/comment-mark.tsx";`,
                `export { MarkOverlay } from "${root}src/comments/marks/mark-layer.tsx";`,
                `export { chartPartTarget, commentOnSelection, lineBoxes, textMarkKind } from "${root}src/comments/document-comments.tsx";`,
                `export { provideSectionIds } from "${root}src/comments/section-ids.ts";`,
                `export { comments } from "${root}src/comments/store.ts";`,
                `export { CONTEXT_ACTION_ICONS } from "${root}src/interaction/context-menu-entries.tsx";`,
                `export { chartModelOf, chartPartMarks, chartValueLabel } from "${root}src/interaction/document-targets.ts";`,
              ].join("\n")
            : null,
      },
      {
        // brand-ui's chart packages do not load in Node as published: the frame is drawn only.
        name: "no-chart-renderer",
        enforce: "pre",
        resolveId: (id) =>
          /chart-spec-view(\.tsx)?$/.test(id) ? "\0no-renderer" : null,
        load: (id) =>
          id === "\0no-renderer"
            ? "export default function ChartSpecView() { return null; }"
            : null,
      },
      {
        name: "no-css",
        enforce: "pre",
        resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
        load: (id) => (id === "\0no-css" ? "export default {}" : null),
      },
    ],
  });
  m = await server.ssrLoadModule(ENTRY);
});

after(async () => {
  await server?.close();
  window?.close();
});

const wait = (ms) =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, ms)));

const DOC = [
  "Before any heading.",
  "",
  "# Title {#title}",
  "",
  "Pay the bill. Then pay the bill again, later.",
  "",
  "## Numbers {#data}",
  "",
  ':::chart{type=bar title="Regions"}',
  "Region,Alpha,Beta",
  "North,2,7",
  "South,4,9",
  ":::",
  "",
  "## Figure {#figure}",
  "",
  '::diagram{ref="ws/0b9a6e1c-1d2e-4f00-9a00-000000000001" caption="Figure"}',
  "",
  '::diagram{ref="catalog/platform" caption="Catalog"}',
  "",
  "# Plain heading",
  "",
  "In no section.",
  "",
].join("\n");

/** The visual editor with the marks plugin, and every change it reports. */
async function mount(value = DOC, { readOnly = false } = {}) {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const changes = [];
  const views = [];
  const keys = [];
  let view = null;
  const plugins = [
    m.$prose(() =>
      m.commentMarksPlugin({
        onView: (next, gone) => views.push([next, gone]),
        onCommentKey: (next, state) => {
          keys.push(state.selection.from);
          return true;
        },
      }),
    ),
  ];
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(m.VisualEditor, {
        value,
        onChange: (next) => changes.push(next),
        readOnly,
        plugins,
        onReady: (next) => {
          view = next ? next.view() : null;
        },
      }),
    );
  });
  for (let i = 0; i < 50 && !view; i++) await wait(20);
  assert.ok(view, "the editor mounted");
  await wait(30);
  return {
    view,
    changes,
    views,
    keys,
    unmount: () => React.act(async () => reactRoot.unmount()),
  };
}

/** The document range of the `nth` occurrence of `text` inside one text node. */
function rangeOf(view, text, nth = 0) {
  const found = [];
  view.state.doc.descendants((node, pos) => {
    if (!node.isText) return true;
    for (
      let at = node.text.indexOf(text);
      at >= 0;
      at = node.text.indexOf(text, at + 1)
    )
      found.push({ from: pos + at, to: pos + at + text.length });
    return false;
  });
  assert.ok(found[nth], `no occurrence ${nth} of ${text}`);
  return found[nth];
}

test("a block is a heading's {#id} section; text before the first heading is the opening block; under a heading without an id takes no comment", async () => {
  const { view, changes, unmount } = await mount();
  const doc = view.state.doc;
  assert.deepEqual(
    m.documentSections(doc).map((s) => [s.id, s.title]),
    [
      ["_opening", ""],
      ["title", "Title"],
      ["data", "Numbers"],
      ["figure", "Figure"],
    ],
  );
  // Owner decision 2026-10-27 (5): the opening text takes a comment, and the
  // Markdown is not changed for it (no heading, no id added).
  const opening = m.anchorOfSelection(doc, rangeOf(view, "Before any heading"));
  assert.deepEqual(opening.anchor, {
    kind: "text",
    blockId: "_opening",
    quote: "Before any heading",
    suffix: ".",
  });
  assert.equal(opening.section.from, 0);
  assert.equal(
    m.locateDocumentAnchor(doc, opening.anchor).from,
    rangeOf(view, "Before any heading").from,
  );
  assert.equal(m.sectionLabel(opening.section), "Opening text");
  assert.equal(m.sectionAt(doc, rangeOf(view, "Title").from).id, "title");
  assert.equal(m.anchorOfSelection(doc, rangeOf(view, "In no section")), null);
  assert.equal(m.sectionLabel(m.sectionOf(doc, "data")), "Section · Numbers");
  assert.deepEqual(changes, [], "the editor reported no new Markdown");
  await unmount();
  // A document that starts with its heading has no opening block.
  const starts = await mount("# Only {#only}\n\nText.\n");
  assert.deepEqual(
    m.documentSections(starts.view.state.doc).map((s) => s.id),
    ["only"],
  );
  await starts.unmount();
});

test("a selection's anchor is its passage with the words around it, and a repeated passage is found again by them", async () => {
  const { view, unmount } = await mount();
  const doc = view.state.doc;
  const second = rangeOf(view, "pay the bill", 0);
  const found = m.anchorOfSelection(doc, second);
  assert.equal(found.section.id, "title");
  assert.deepEqual(
    { ...found.anchor, prefix: found.anchor.prefix?.trim() },
    {
      kind: "text",
      blockId: "title",
      quote: "pay the bill",
      prefix: "Title Pay the bill. Then",
      suffix: " again, later.",
    },
  );
  // "Pay the bill" comes first; its words before and after are not the anchor's.
  const located = m.locateDocumentAnchor(doc, found.anchor);
  assert.deepEqual(located, { kind: "text", ...second });
  // Without context the first occurrence counts.
  const first = m.locateDocumentAnchor(doc, {
    kind: "text",
    blockId: "title",
    quote: "pay the bill",
  });
  assert.equal(first.from, rangeOf(view, "Pay the bill").from);
  // A passage that is gone falls back to its section; a block that is gone is not found.
  assert.equal(
    m.locateDocumentAnchor(doc, {
      kind: "text",
      blockId: "title",
      quote: "words that are gone",
    }).kind,
    "section",
  );
  assert.equal(
    m.locateDocumentAnchor(doc, { kind: "block", blockId: "nowhere" }),
    null,
  );
  await unmount();
});

test("a chart part and a figure placement are found by their names and reference; only ws/ figures are the document's own", async () => {
  const { view, unmount } = await mount();
  const doc = view.state.doc;
  const chart = m.locateDocumentAnchor(doc, {
    kind: "chart",
    blockId: "data",
    series: "Beta",
    category: "South",
  });
  assert.equal(chart.kind, "node");
  assert.ok(m.chartModelOf(doc.nodeAt(chart.pos)), "the chart block itself");
  assert.deepEqual(
    { series: chart.series, category: chart.category },
    { series: "Beta", category: "South" },
  );
  assert.equal(
    m.locateDocumentAnchor(doc, {
      kind: "chart",
      blockId: "data",
      category: "West",
    }),
    null,
    "a category the chart does not have",
  );
  const ref = "ws/0b9a6e1c-1d2e-4f00-9a00-000000000001";
  const figures = m.documentFigures(doc);
  assert.deepEqual(
    figures.map((f) => [f.ref, f.documentId]),
    [[ref, "0b9a6e1c-1d2e-4f00-9a00-000000000001"]],
  );
  const embed = m.locateDocumentAnchor(doc, {
    kind: "embed",
    blockId: "figure",
    ref,
  });
  assert.deepEqual(embed, { kind: "node", pos: figures[0].pos });
  assert.equal(
    m.locateDocumentAnchor(doc, { kind: "embed", blockId: "data", ref }),
    null,
    "the figure is not in that section",
  );
  await unmount();
});

test("DG-268: with two charts in a section a chart anchor finds its own chart by its hidden name or place, never another section's, and a right-click names the chart", async () => {
  const text = [
    "# Numbers {#data}",
    "",
    ':::chart{id="chart-aa" type=bar title="First"}',
    "Region,Alpha,Beta\nNorth,2,7",
    ":::",
    "",
    ':::chart{type=bar title="Second"}',
    "Region,Alpha,Beta\nNorth,3,8",
    ":::",
    "",
    "## Other {#other}",
    "",
    ':::chart{id="chart-zz" type=bar title="Third"}',
    "Region,Alpha,Beta\nNorth,1,1",
    ":::",
    "",
  ].join("\n");
  const { view, unmount } = await mount(text);
  const doc = view.state.doc;
  const charts = [];
  doc.descendants((node, pos) => {
    if (m.chartModelOf(node)) charts.push({ node, pos });
  });
  assert.equal(charts.length, 3);
  const at = (anchor) =>
    m.locateDocumentAnchor(doc, { kind: "chart", blockId: "data", ...anchor })
      ?.pos ?? null;
  assert.equal(at({ chartId: "chart-aa", series: "Beta" }), charts[0].pos);
  assert.equal(at({ chartIndex: 2, series: "Beta" }), charts[1].pos);
  assert.equal(at({ chartIndex: 2 }), charts[1].pos);
  assert.equal(at({ series: "Beta" }), charts[0].pos, "an older anchor");
  assert.equal(at({ chartId: "chart-zz" }), null, "another section's chart");
  assert.equal(at({ chartIndex: 3 }), null, "past the section's charts");
  assert.equal(at({ chartId: "chart-aa", series: "Gamma" }), null);
  assert.equal(
    m.locateDocumentAnchor(doc, {
      kind: "chart",
      blockId: "other",
      chartId: "chart-zz",
    }).pos,
    charts[2].pos,
  );
  const target = (index, rest) => ({
    label: "Chart",
    range: {
      from: charts[index].pos,
      to: charts[index].pos + charts[index].node.nodeSize,
    },
    ...rest,
  });
  assert.deepEqual(
    m.anchorOfDocumentTarget(
      doc,
      target(0, { kind: "chart-part", series: "Beta" }),
    ).anchor,
    { kind: "chart", blockId: "data", chartId: "chart-aa", series: "Beta" },
  );
  assert.deepEqual(
    m.anchorOfDocumentTarget(
      doc,
      target(1, { kind: "chart-part", series: "Beta", category: "North" }),
    ).anchor,
    {
      kind: "chart",
      blockId: "data",
      chartIndex: 2,
      series: "Beta",
      category: "North",
    },
  );
  assert.deepEqual(
    m.anchorOfDocumentTarget(doc, target(1, { kind: "block" })).anchor,
    { kind: "chart", blockId: "data", chartIndex: 2 },
  );
  assert.deepEqual(
    m.anchorOfDocumentTarget(doc, target(2, { kind: "block" })).anchor,
    { kind: "chart", blockId: "other", chartId: "chart-zz" },
  );
  await unmount();
});

test("the marks plugin reports the view and writes nothing: the Markdown stays byte-identical", async () => {
  const { view, changes, views, unmount } = await mount();
  assert.ok(
    views.some(([next]) => next === view),
    "the view was reported",
  );
  // Selecting text (as Add comment does first) changes nothing in the document.
  await React.act(async () => {
    const { from, to } = rangeOf(view, "Then pay the bill again");
    view.dispatch(
      view.state.tr.setSelection(
        view.state.selection.constructor.create(view.state.doc, from, to),
      ),
    );
  });
  await wait(30);
  assert.deepEqual(changes, [], "the editor reported no new Markdown");
  // Shift+C is a capital C, not a comment (Cmd/Ctrl+Alt+M replaced it).
  const event = new window.KeyboardEvent("keydown", {
    key: "C",
    shiftKey: true,
  });
  let handled = false;
  view.someProp("handleKeyDown", (f) => {
    handled ||= f(view, event) === true;
  });
  assert.equal(handled, false);
  await unmount();
  assert.ok(
    views.some(([next, gone]) => next === null && gone === view),
    "the view's end is reported with the view that went",
  );
});

/** Whether the editor's own key handlers take `init` as a keydown. */
function press(view, init) {
  const event = new window.KeyboardEvent("keydown", {
    ...init,
    cancelable: true,
  });
  let handled = false;
  view.someProp("handleKeyDown", (f) => {
    handled ||= f(view, event) === true;
  });
  return { handled, prevented: event.defaultPrevented };
}

test("Cmd/Ctrl+Alt+M on a selection opens the composer in Edit and View mode; Shift+C does not", async () => {
  // Owner decision 2026-10-27 (2). Option changes `key` on macOS, so the
  // shortcut is read from `code`.
  const mac = { code: "KeyM", key: "µ", metaKey: true, altKey: true };
  const windows = { code: "KeyM", key: "m", ctrlKey: true, altKey: true };
  for (const readOnly of [false, true]) {
    const { view, keys, changes, unmount } = await mount(DOC, { readOnly });
    assert.equal(view.editable, !readOnly);
    // No selection: nothing to comment on, the key is left alone.
    assert.equal(press(view, mac).handled, false);
    const { from, to } = rangeOf(view, "Then pay the bill again");
    await React.act(async () => {
      view.dispatch(
        view.state.tr.setSelection(
          view.state.selection.constructor.create(view.state.doc, from, to),
        ),
      );
    });
    assert.deepEqual(press(view, mac), { handled: true, prevented: true });
    assert.deepEqual(press(view, windows), { handled: true, prevented: true });
    assert.deepEqual(keys, [from, from]);
    for (const other of [
      { key: "C", code: "KeyC", shiftKey: true },
      { ...mac, shiftKey: true },
      { ...mac, altKey: false },
      { ...mac, ctrlKey: true },
      { ...windows, code: "KeyN", key: "n" },
    ])
      assert.equal(press(view, other).handled, false, JSON.stringify(other));
    assert.equal(keys.length, 2);
    assert.deepEqual(changes, [], "the shortcut writes nothing");
    await unmount();
  }
});

const thread = (n) => ({
  id: `thread-${n}`,
  number: n,
  anchor: { kind: "block", blockId: `p-${n}` },
  authorId: "a",
  authorName: "A",
  firstLine: `Thread ${n}`,
  status: "open",
  // Relative to now: a chip shows its age, and no fixture date may age past a time window.
  createdAt: new Date(Date.now() - 60_000).toISOString(),
});

test("a narrow page (split view, panel open) never puts a chip over the text", () => {
  // The text fills the pane: its right edge is the editor's 24 px padding short of the width.
  const targets = Array.from({ length: 6 }, (_, i) => ({
    thread: thread(i + 1),
    kind: i % 2 === 0 ? "highlight" : "bracket",
    box: { x: 24, y: 30 + i * 90, width: 400, height: 16 },
    lines:
      i % 2 === 0
        ? [{ x: 24, y: 30 + i * 90, width: 400, height: 16 }]
        : undefined,
    edge: 0,
  }));
  const chipsAt = (width, edge) => {
    const column = m.marginColumn(width, edge);
    const shaped = targets.map((t) => ({ ...t, edge }));
    return column === null
      ? []
      : m.layoutMarginChips(shaped, column.x, column.compact);
  };
  const clear = (width, edge) => {
    for (const p of chipsAt(width, edge)) {
      assert.ok(
        p.x >= edge,
        `at ${width} px a chip starts at ${p.x}, inside the text that ends at ${edge}`,
      );
      assert.ok(
        p.x + p.width <= width,
        `at ${width} px a chip runs off the page`,
      );
    }
  };
  for (const width of [420, 560, 640, 760, 900, 1100, 1280]) {
    // Text up to 768 px wide, centred, 24 px padding each side.
    const text = Math.min(width - 48, 768);
    const edge = (width - text) / 2 + text;
    clear(width, edge);
  }
  // Wide: full chips. Middling: the avatar form. Split view: the marks only.
  assert.equal(m.marginColumn(1400, 1084)?.compact, false);
  assert.equal(chipsAt(1400, 1084)[0].width, m.CHIP_WIDTH);
  assert.equal(m.marginColumn(1000, 884)?.compact, true);
  assert.ok(chipsAt(1000, 884).every((p) => p.cluster && p.width <= 60));
  assert.equal(m.marginColumn(640, 616), null);
});

test("a pane with no room for a chip still draws every mark, with no chip and no connector", async () => {
  const targets = [
    {
      thread: thread(1),
      kind: "highlight",
      box: { x: 24, y: 30, width: 400, height: 16 },
      lines: [{ x: 24, y: 30, width: 400, height: 16 }],
      edge: 616,
    },
    {
      thread: thread(2),
      kind: "bracket",
      box: { x: 24, y: 120, width: 400, height: 40 },
      edge: 616,
    },
  ];
  const host = document.getElementById("root");
  host.innerHTML = "";
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(m.MarkOverlay, {
        marks: {
          focusedThreadId: null,
          onFocus() {},
          onOpen() {},
          onOpenMany() {},
        },
        targets,
        sheet: null,
        canvas: { width: 640, height: 400 },
        // What the read view lays out when `marginColumn` finds no room (a 640 px pane).
        layout: () => [],
        style: { width: 640, height: 400 },
      }),
    );
  });
  const layer = host.querySelector('[data-slot="comment-marks"]');
  assert.ok(layer, "the marks layer is drawn");
  assert.deepEqual(
    [...layer.querySelectorAll("[data-comment-mark]")].map((g) =>
      g.getAttribute("data-thread"),
    ),
    ["thread-1", "thread-2"],
  );
  assert.equal(layer.querySelectorAll("[data-comment-chip]").length, 0);
  // A bracket alone: its stroke and the hit stroke beneath it, no connector (and its hit stroke).
  assert.equal(
    layer.querySelectorAll('[data-thread="thread-2"] path').length,
    2,
    "no connector to a chip",
  );
  await React.act(async () => reactRoot.unmount());
});

test("every right-click comment entry on a document shows an icon", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(
    `${root}src/comments/document-comments.tsx`,
    "utf8",
  );
  const body = source.slice(
    source.indexOf("export function registerDocumentCommentActions"),
  );
  const ids = [...body.matchAll(/id: "([a-z-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(ids, [
    "add-document-comment",
    "suggest-document-change",
    "comment-on-figure",
    "comment-on-placement",
    "reattach-document-comment",
  ]);
  for (const id of ids)
    assert.ok(m.CONTEXT_ACTION_ICONS[id], `"${id}" has no icon`);
});

test("twenty threads in the margin: one column of chips, none overlapping, the same layout every time", () => {
  // Marks bunched near the top (as short sections are), some on one line.
  const targets = Array.from({ length: 20 }, (_, i) => ({
    thread: thread(i + 1),
    kind: i % 3 === 0 ? "highlight" : "bracket",
    box: { x: 40, y: 30 + Math.floor(i / 2) * 18, width: 400, height: 16 },
    lines:
      i % 3 === 0
        ? [{ x: 40, y: 30 + Math.floor(i / 2) * 18, width: 400, height: 16 }]
        : undefined,
    edge: 460,
  }));
  const column = 500;
  const placed = m.layoutMarginChips(targets, column);
  assert.deepEqual(
    placed.flatMap((p) => p.targets.map((t) => t.thread.id)).sort(),
    targets.map((t) => t.thread.id).sort(),
    "every thread has a chip",
  );
  for (const p of placed) {
    assert.equal(p.x, column);
    assert.equal(p.gutter, "right");
  }
  for (let i = 0; i < placed.length; i++)
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      const apart =
        a.y + a.height <= b.y ||
        b.y + b.height <= a.y ||
        a.x + a.width <= b.x ||
        b.x + b.width <= a.x;
      assert.ok(apart, `chips ${i} and ${j} overlap`);
    }
  assert.deepEqual(m.layoutMarginChips(targets, column), placed);
  // A mark lower down keeps its chip at its own height.
  const alone = m.layoutMarginChips(
    [{ ...targets[1], box: { ...targets[1].box, y: 800 } }],
    column,
  );
  assert.equal(alone[0].y, 798);
});

test("a highlight draws one stroke per line it runs over, the same strokes after a reload; a bracket sits right of the text, an under-bracket below the bars", () => {
  const lines = [
    { x: 40, y: 100, width: 500, height: 20 },
    { x: 40, y: 124, width: 500, height: 20 },
    { x: 40, y: 148, width: 120, height: 20 },
  ];
  const target = {
    thread: thread(1),
    kind: "highlight",
    box: { x: 40, y: 100, width: 500, height: 68 },
    lines,
    edge: 560,
  };
  const paths = m.markPaths(target, { x: 600, y: 118 });
  assert.equal(paths.highlighter, true);
  assert.equal(paths.mark.length, 3);
  assert.ok(paths.connector.startsWith("M"));
  assert.deepEqual(m.markPaths(target, { x: 600, y: 118 }), paths);
  const startOf = (d) =>
    d
      .match(/-?\d+(\.\d+)?/g)
      .slice(0, 2)
      .map(Number);
  paths.mark.forEach((d, i) => {
    const [, y] = startOf(d);
    assert.ok(
      y > lines[i].y && y < lines[i].y + lines[i].height,
      `stroke ${i} lies on its line`,
    );
  });
  const bracket = m.markPaths(
    { ...target, kind: "bracket", lines: undefined },
    { x: 600, y: 118 },
  );
  assert.equal(bracket.highlighter, undefined);
  assert.ok(startOf(bracket.mark[0])[0] >= 560, "right of the text's edge");
  const under = m.markPaths(
    { ...target, kind: "under", lines: undefined },
    { x: 600, y: 118 },
  );
  const ys = under.mark[0]
    .match(/-?\d+(\.\d+)?/g)
    .map(Number)
    .filter((_, i) => i % 2 === 1);
  assert.ok(Math.min(...ys) > 160, "below the bars");
});

test("DG-557: a placed chart's thread is on the chart, with the part it names; the chart is no figure of its own", async () => {
  const ref = "ws/0b9a6e1c-1d2e-4f00-9a00-000000000557";
  const { view, unmount } = await mount(
    `::chart-asset{ref="${ref}"}\n\n# Data {#data}\n\n::chart-asset{ref="${ref}"}\n`,
  );
  const doc = view.state.doc;
  assert.deepEqual(
    m.documentSections(doc).map(({ id }) => id),
    ["_opening", "data"],
    "a chart alone before the first heading is an opening section",
  );
  assert.deepEqual(m.documentFigures(doc), []);
  const part = { series: "Beta", category: "South" };
  const anchor = { kind: "embed", blockId: "data", ref };
  const whole = m.locateDocumentAnchor(doc, anchor);
  assert.equal(whole.kind, "node");
  assert.deepEqual(m.locateDocumentAnchor(doc, { ...anchor, ...part }), {
    ...whole,
    ...part,
  });
  const range = {
    from: whole.pos,
    to: whole.pos + doc.nodeAt(whole.pos).nodeSize,
  };
  assert.deepEqual(
    m.anchorOfDocumentTarget(doc, {
      kind: "chart-part",
      label: "Chart · South, Beta",
      range,
      ...part,
    }),
    { anchor: { ...anchor, ...part }, label: "Chart · South, Beta" },
  );
  assert.deepEqual(
    m.anchorOfDocumentTarget(doc, { kind: "block", label: "Chart", range }),
    { anchor, label: "Chart" },
  );
  await unmount();
});

test("a range's rectangles become one box per line; empty ones are left out", () => {
  assert.deepEqual(
    m.lineBoxes([
      { x: 200, y: 10, width: 50, height: 20 },
      { x: 40, y: 11, width: 150, height: 18 },
      { x: 40, y: 34, width: 90, height: 20 },
      { x: 300, y: 34, width: 0, height: 20 },
    ]),
    [
      { x: 40, y: 10, width: 210, height: 20 },
      { x: 40, y: 34, width: 90, height: 20 },
    ],
  );
});

test("a chart part's drawn marks: one value, a category across the series, a whole series", () => {
  const ns = "http://www.w3.org/2000/svg";
  const figure = document.createElement("figure");
  const svg = document.createElementNS(ns, "svg");
  const defs = document.createElementNS(ns, "defs");
  defs.appendChild(document.createElementNS(ns, "rect"));
  svg.appendChild(defs);
  const groups = [2, 1].map((count, k) => {
    const g = document.createElementNS(ns, "g");
    g.setAttribute("class", `bar-series-u${k}`);
    for (let i = 0; i < count; i++)
      g.appendChild(document.createElementNS(ns, "rect"));
    svg.appendChild(g);
    return g;
  });
  figure.appendChild(svg);
  const model = {
    categories: ["North", "South"],
    series: [
      { name: "2024", values: [120, 90] },
      { name: "2025", values: [140, null] },
    ],
  };
  assert.deepEqual(
    m.chartPartMarks(figure, model, { series: 0, category: 1 }),
    [groups[0].children[1]],
  );
  assert.deepEqual(m.chartPartMarks(figure, model, { category: 0 }), [
    groups[0].children[0],
    groups[1].children[0],
  ]);
  assert.deepEqual(m.chartPartMarks(figure, model, { series: 1 }), [
    groups[1].children[0],
  ]);
  assert.deepEqual(
    m.chartPartMarks(figure, model, { category: 1, series: 1 }),
    [],
  );
});

test("a short passage on one line takes a pen underline under its words; a longer or wrapped one a highlighter", () => {
  const one = [{ x: 40, y: 100, width: 280, height: 20 }];
  // The marker prototype's two sentences: 43 characters underlined, 66 highlighted.
  assert.equal(
    m.textMarkKind("There is no reliable multiplier per source.", one),
    "underline",
  );
  assert.equal(
    m.textMarkKind(
      "The 10 GB was counted when it arrived; dropping it changes nothing.",
      one,
    ),
    "highlight",
  );
  assert.equal(
    m.textMarkKind("short", [...one, { x: 40, y: 124, width: 40, height: 20 }]),
    "highlight",
    "a passage over two lines is highlighted",
  );
  const target = {
    thread: thread(2),
    kind: "underline",
    box: one[0],
    lines: one,
    edge: 560,
  };
  const paths = m.markPaths(target, { x: 600, y: 98 });
  assert.equal(paths.highlighter, undefined, "a pen, not a highlighter");
  assert.equal(paths.mark.length, 1);
  const ys = paths.mark[0]
    .match(/-?\d+(\.\d+)?/g)
    .map(Number)
    .filter((_, i) => i % 2 === 1);
  assert.ok(
    Math.min(...ys) > 116 && Math.max(...ys) < 128,
    `the stroke runs just under the words (${Math.min(...ys)}..${Math.max(...ys)})`,
  );
  const xs = paths.connector
    .match(/-?\d+(\.\d+)?/g)
    .map(Number)
    .filter((_, i) => i % 2 === 0);
  assert.ok(xs[0] >= 560, "the leader starts right of the text's edge");
  const [chip] = m.layoutMarginChips([target], 600);
  assert.equal(chip.y, 92, "the chip sits at the line's height");
});

test("DG-209: an open suggestion strikes its old words and writes its new words above them", async () => {
  const one = [{ x: 40, y: 100, width: 90, height: 20 }];
  assert.equal(m.textMarkKind("four regions", one, true), "strike");
  assert.equal(
    m.textMarkKind("four regions", one, false),
    "underline",
    "a comment on the same words",
  );
  const target = {
    thread: { ...thread(3), replacement: "five regions" },
    kind: "strike",
    box: one[0],
    lines: one,
    edge: 560,
  };
  const paths = m.markPaths(target, { x: 600, y: 98 });
  assert.equal(paths.highlighter, undefined, "a pen, not a highlighter");
  assert.equal(paths.mark.length, 1);
  const ys = paths.mark[0]
    .match(/-?\d+(\.\d+)?/g)
    .map(Number)
    .filter((_, i) => i % 2 === 1);
  assert.ok(
    Math.min(...ys) > 104 && Math.max(...ys) < 116,
    `the stroke runs through the words (${Math.min(...ys)}..${Math.max(...ys)})`,
  );
  assert.equal(paths.insert?.text, "five regions");
  assert.ok(paths.insert.y <= 100, "the new words sit above the old ones");
  assert.ok(paths.insert.x >= 40 && paths.insert.x < 130);
  const deletion = m.markPaths(
    { ...target, thread: { ...thread(4), replacement: "" } },
    { x: 600, y: 98 },
  );
  assert.equal(deletion.insert, undefined, "a deletion is struck only");

  const host = document.getElementById("root");
  host.innerHTML = "";
  const reactRoot = client.createRoot(host);
  const opened = [];
  await React.act(async () => {
    reactRoot.render(
      React.createElement(m.MarkOverlay, {
        marks: {
          focusedThreadId: null,
          onFocus() {},
          onOpen: (id) => opened.push(id),
          onOpenMany() {},
        },
        targets: [target],
        sheet: null,
        canvas: { width: 640, height: 400 },
        layout: () => [],
        style: { width: 640, height: 400 },
      }),
    );
  });
  const mark = host.querySelector(
    '[data-comment-mark][data-thread="thread-3"]',
  );
  assert.equal(mark?.getAttribute("data-mark-kind"), "strike");
  const words = mark.querySelector("[data-mark-insert]");
  assert.equal(words?.textContent, "five regions");
  words.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.deepEqual(opened, ["thread-3"], "the new words open the thread");
  await React.act(async () => reactRoot.unmount());
});

test("a chart value with a label is circled, without one it gets an arrow; a category a bracket under its bars; every chart chip hangs below the axis", () => {
  const ns = "http://www.w3.org/2000/svg";
  const at = (element, x, y, width, height) => {
    element.getBoundingClientRect = () => ({
      left: x,
      top: y,
      width,
      height,
      right: x + width,
      bottom: y + height,
    });
    return element;
  };
  const scroller = at(document.createElement("div"), 0, 0, 1400, 900);
  const figure = document.createElement("figure");
  const svg = document.createElementNS(ns, "svg");
  const series = document.createElementNS(ns, "g");
  series.setAttribute("class", "bar-series-u0");
  // brand-ui draws a labelled bar as its own group, the bar and then its label.
  const labelled = document.createElementNS(ns, "g");
  const bar = at(document.createElementNS(ns, "rect"), 100, 120, 30, 80);
  const label = at(document.createElementNS(ns, "text"), 106, 102, 18, 14);
  labelled.append(bar, label);
  const plain = at(document.createElementNS(ns, "rect"), 140, 150, 30, 50);
  series.append(labelled, plain);
  svg.appendChild(series);
  figure.appendChild(svg);
  assert.equal(m.chartValueLabel(bar), label);
  assert.equal(m.chartValueLabel(plain), null);

  const one = m.chartPartTarget(
    [bar],
    { series: "2024", category: "North" },
    scroller,
  );
  assert.equal(one.kind, "circle");
  assert.deepEqual(one.box, { x: 106, y: 102, width: 18, height: 14 });
  assert.equal(one.axis, 200);
  const circle = m.markPaths({ thread: thread(3), ...one }, { x: 600, y: 224 });
  const points = circle.mark[0].match(/-?\d+(\.\d+)?/g).map(Number);
  const cx = points.filter((_, i) => i % 2 === 0);
  const cy = points.filter((_, i) => i % 2 === 1);
  assert.ok(
    Math.min(...cx) < 106 && Math.max(...cx) > 124,
    "the circle rings the label across",
  );
  assert.ok(
    Math.min(...cy) < 102 && Math.max(...cy) > 116,
    "the circle rings the label down",
  );

  const arrow = m.chartPartTarget(
    [plain],
    { series: "2024", category: "South" },
    scroller,
  );
  assert.equal(arrow.kind, "arrow");
  const category = m.chartPartTarget(
    [bar, plain],
    { category: "North" },
    scroller,
  );
  assert.equal(category.kind, "under");
  const under = m.markPaths(
    { thread: thread(4), ...category },
    { x: 600, y: 224 },
  );
  const uy = under.mark[0]
    .match(/-?\d+(\.\d+)?/g)
    .map(Number)
    .filter((_, i) => i % 2 === 1);
  assert.ok(Math.max(...uy) > 200, "the bracket runs under the bars");

  const chips = m.layoutMarginChips(
    [one, arrow, category].map((t, i) => ({
      thread: thread(10 + i),
      ...t,
      edge: 560,
    })),
    600,
  );
  for (const chip of chips)
    assert.ok(chip.y >= 200, `a chart chip hangs below the axis (y ${chip.y})`);
});

test("owner report 2026-10-27: under a heading without an id the editor comments on the section its save gives it, with only the ids written first", async () => {
  const bare =
    "# Intro\n\nFirst words here.\n\n<!-- kept -->\n\n## Detail\n\nMore words.\n";
  const { view, changes, unmount } = await mount(bare);
  const documentId = "0b9a6e1c-1d2e-4f00-9a00-000000000273";
  m.comments.store.set({
    ...m.comments.store.get(),
    host: {
      documentId,
      subjectId: "writer",
      moderate: false,
      shownPublication: null,
      assetHash: `#doc/${documentId}`,
    },
    load: "ready",
    visible: true,
    composer: null,
    reattaching: null,
  });
  const draft = { text: bare, writes: [] };
  let release = () => {};
  try {
    const { from, to } = rangeOf(view, "More words");
    await React.act(async () => {
      view.dispatch(
        view.state.tr.setSelection(
          view.state.selection.constructor.create(view.state.doc, from, to),
        ),
      );
    });
    // A reader (no draft): no section, no composer.
    assert.equal(m.commentOnSelection(view), false);
    assert.equal(m.comments.store.get().composer, null);

    release = m.provideSectionIds({
      text: () => draft.text,
      prepare: (typed) => prepareMarkdownForSave(typed, bare),
      write: (next) => {
        draft.writes.push(next);
        draft.text = next;
      },
    });
    assert.equal(m.commentOnSelection(view), true);
    assert.equal(draft.writes.length, 1, "the ids were written first, once");
    const [, detail] = headingIdsOf(draft.writes[0]);
    const composer = m.comments.store.get().composer;
    assert.equal(composer.anchor.blockId, detail);
    assert.equal(composer.anchor.quote, "More words");
    // DG-273 (owner example 8.png): written in the card beside the passage, not the panel.
    assert.equal(composer.floating, true, "the composer floats by the passage");
    assert.equal(
      draft.writes[0].replace(/ \{#s-[a-z0-9]{3,8}\}/g, ""),
      bare,
      "only the ids differ",
    );
    assert.deepEqual(changes, [], "the editor itself wrote nothing");
  } finally {
    release();
    m.comments.unbind(documentId);
    await unmount();
  }
});
