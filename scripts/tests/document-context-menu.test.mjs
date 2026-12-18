/**
 * DG-206: the right-click menu's document targets, on the real visual editor under jsdom. A text
 * selection, a block, a chart part and an embedded figure are each named in the header; Mark
 * this section… selects the enclosing block or a heading's section; Copy link to here hands a
 * heading's id to DG-193's Copy anchor link; the Menu key and Shift+F10 open the menu of the
 * selection or the caret's block, and Escape closes the menu alone.
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:document-context-menu-test";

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
  // Radix's focus scope asks whether the element it focuses is a field.
  globalThis.HTMLInputElement ??= window.HTMLInputElement;
  // The editor's paste of plain text makes a paste event; jsdom has no ClipboardEvent.
  globalThis.ClipboardEvent ??= class extends window.Event {};
  React = await import("react");
  client = await import("react-dom/client");
  // A server that stays open: the editor loads some views lazily, after the import.
  server = await ssrTestServer(root, {
    plugins: [
      {
        name: "entry",
        resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
        load: (id) =>
          id === `\0${ENTRY}`
            ? [
                `export { VisualEditor } from "${root}src/document-editor/visual-editor.tsx";`,
                `export { blockHostPlugin } from "${root}src/document-editor/block-host.ts";`,
                `export { $prose } from "@milkdown/kit/utils";`,
                `export * from "${root}src/interaction/document-targets.ts";`,
                `export * from "${root}src/interaction/document-context-menu.tsx";`,
                `export { contextActionsFor } from "${root}src/interaction/context-actions.ts";`,
                `export { toast } from "@elabs-ai/components-ui";`,
                // The canvas's actions are registered too, as in the app.
                `import "${root}src/interaction/context-menu.tsx";`,
              ].join("\n")
            : null,
      },
      {
        // brand-ui's chart packages do not load in Node as published (as in
        // chart-editor-round-trip.test.mjs): the chart's frame is drawn, its bars are not.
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

const CHART = [
  ':::chart{type=bar title="Revenue"}',
  "Region,2024,2025",
  "North,120,140",
  "South,90,",
  ":::",
].join("\n");

const DOC = [
  "# Title {#title}",
  "",
  "Intro line.",
  "",
  "## Costs {#costs}",
  "",
  "There is no reliable multiplier for this.",
  "",
  "### Detail {#detail}",
  "",
  "Detail text.",
  "",
  "## Next {#next}",
  "",
  "Last line.",
  "",
  CHART,
  "",
  '::diagram{ref="ws/platform" title="Platform"}',
  "",
].join("\n");

/** The visual editor, which draws the document menu around its text. */
async function mount(value = DOC, { readOnly = false } = {}) {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const copied = [];
  let view = null;
  const plugins = [
    m.$prose(() => m.blockHostPlugin({ copyAnchor: (id) => copied.push(id) })),
  ];
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(m.VisualEditor, {
        value,
        onChange: () => {},
        readOnly,
        plugins,
        onReady: (next) => {
          view = next ? next.view() : null;
        },
      }),
    );
  });
  assert.ok(
    host.querySelector(
      '[data-slot="document-context-trigger"] [data-slot="atlas-visual-editor-root"]',
    ),
    "the editor draws its text inside the document menu",
  );
  for (let i = 0; i < 50 && !view; i++) await wait(20);
  assert.ok(view, "the editor mounted");
  await wait(30);
  return {
    host,
    view: () => view,
    copied,
    unmount: () => React.act(async () => reactRoot.unmount()),
  };
}

/** The position just inside the text block that reads `text`. */
function posOfText(view, text) {
  let found = null;
  view.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.isTextblock && node.textContent === text) {
      found = pos + 1;
      return false;
    }
    return true;
  });
  assert.ok(found !== null, `no block reads ${text}`);
  return found;
}

/** The element drawing the text block that reads `text`. */
function domOfText(view, text) {
  const dom = view.nodeDOM(posOfText(view, text) - 1);
  assert.ok(dom instanceof window.Element, `no element for ${text}`);
  return dom;
}

function rangeText(view, range) {
  return view.state.doc.textBetween(range.from, range.to, "|", "|");
}

const menu = () =>
  document.querySelector('[data-slot="document-context-menu"]');
const header = () =>
  document.querySelector('[data-slot="document-context-header"]')?.textContent;
const entries = () =>
  [
    ...document.querySelectorAll(
      '[data-slot="document-context-menu"] [data-menu-entry]',
    ),
  ].map((el) => el.getAttribute("data-menu-entry"));

/**
 * A right press and the browser's `contextmenu` on `element`; `between` runs between the two,
 * as macOS selects the word under the pointer there. Whether the browser's menu was cancelled.
 */
async function rightClick(element, between) {
  let cancelled = false;
  await React.act(async () => {
    element.dispatchEvent(
      new window.MouseEvent("pointerdown", { bubbles: true, button: 2 }),
    );
    element.dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 2 }),
    );
    await between?.();
    const event = new window.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    element.dispatchEvent(event);
    cancelled = event.defaultPrevented;
  });
  await wait(30);
  return cancelled;
}

/** Whether something cancelled a right press of `type` on `element` (the menu holds it back). */
async function heldPress(element, type) {
  const event = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 2,
  });
  await React.act(async () => {
    element.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

/** jsdom draws nothing: the text position under the pointer is the one a test names. */
function pointerAt(view, pos) {
  view.posAtCoords = () => ({ pos, inside: -1 });
}

/** The caret at `pos`, the editor focused. */
async function caret(view, pos) {
  await select(view, pos, pos);
  view.focus();
}

async function press(target, key, init = {}) {
  let taken = false;
  await React.act(async () => {
    const event = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
    taken = event.defaultPrevented;
  });
  await wait(30);
  return taken;
}

async function select(view, from, to) {
  const { TextSelection } = await import("@milkdown/kit/prose/state");
  await React.act(async () => {
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, from, to),
      ),
    );
  });
}

test("labels: a selection's excerpt is cut with an ellipsis; a short one stays whole", () => {
  assert.equal(
    m.selectionLabel("No multiplier."),
    "Selection · “No multiplier.”",
  );
  assert.equal(
    m.selectionLabel(
      "There is no reliable multiplier for this kind of work at all.",
    ),
    "Selection · “There is no reliable multiplier for…”",
  );
  assert.equal(m.selectionLabel("   "), "Selection");
});

test("a block is named as the handle names it, with its link and its section", async () => {
  const { view, unmount } = await mount();
  const v = view();
  const at = async (text) => {
    await caret(v, posOfText(v, text) + 1);
    return m.keyboardDocumentTarget(v).target;
  };
  const heading = await at("Costs");
  assert.equal(heading.kind, "block");
  assert.equal(heading.label, "Heading 2 · Costs");
  assert.equal(heading.anchor, "costs");
  // A heading's section runs to the next heading of its level, its sub-headings inside.
  assert.equal(
    rangeText(v, heading.section),
    "Costs|There is no reliable multiplier for this.|Detail|Detail text.",
  );
  const paragraph = await at("Intro line.");
  assert.equal(paragraph.kind, "block");
  assert.equal(paragraph.label, "Paragraph");
  assert.equal(paragraph.anchor, undefined, "a paragraph has no heading id");
  assert.equal(rangeText(v, paragraph.section), "Intro line.");
  // The last heading of its level runs to the end of the list of blocks.
  const sub = await at("Detail");
  assert.equal(sub.label, "Heading 3 · Detail");
  assert.equal(rangeText(v, sub.section), "Detail|Detail text.");
  await unmount();
});

test("a selection wins where the pointer is inside it, with the blocks it touches as its section", async () => {
  const { view, unmount } = await mount();
  const v = view();
  const start = posOfText(v, "There is no reliable multiplier for this.");
  const selection = { from: start, to: start + 18 };
  const inside = m.resolveDocumentTarget(v, {
    element: domOfText(v, "There is no reliable multiplier for this."),
    pos: start + 4,
    selection,
  });
  assert.equal(inside.kind, "selection");
  assert.equal(inside.label, "Selection · “There is no reliab”");
  assert.deepEqual(inside.range, selection);
  assert.equal(
    rangeText(v, inside.section),
    "There is no reliable multiplier for this.",
  );
  // Outside the selection, and in text without one, the word under the pointer (owner decision
  // 2026-10-27, DG-272); off the word's letters, nothing: the browser's menu.
  const outside = {
    element: domOfText(v, "Intro line."),
    pos: posOfText(v, "Intro line.") + 2,
  };
  for (const pointer of [{ ...outside, selection }, outside]) {
    const word = m.resolveDocumentTarget(v, pointer);
    assert.equal(word.kind, "selection");
    assert.equal(word.label, "Selection · “Intro”");
    assert.equal(rangeText(v, word.range), "Intro");
    assert.equal(rangeText(v, word.section), "Intro line.");
  }
  assert.equal(
    m.resolveDocumentTarget(v, { ...outside, onWord: () => false }),
    null,
  );
  // A selection across two blocks marks both.
  const across = m.resolveDocumentTarget(v, {
    element: domOfText(v, "Intro line."),
    pos: posOfText(v, "Intro line.") + 2,
    selection: { from: posOfText(v, "Intro line.") + 1, to: start + 3 },
  });
  assert.equal(across.kind, "selection");
  assert.equal(
    rangeText(v, across.section),
    "Intro line.|Costs|There is no reliable multiplier for this.",
  );
  await unmount();
});

test("a chart and an embedded figure are named by kind and title", async () => {
  const { host, view, unmount } = await mount();
  const v = view();
  const chart = host.querySelector('[data-slot="atlas-chart"]');
  assert.ok(chart, "the chart is drawn");
  const onChart = m.resolveDocumentTarget(v, { element: chart, pos: null });
  assert.equal(onChart.kind, "block");
  assert.equal(onChart.label, "Chart · Revenue");
  assert.equal(
    v.state.doc.nodeAt(onChart.section.from).type.name,
    "atlas_block",
  );
  const figure = host.querySelector(
    '[data-slot="atlas-directive-leaf"][data-directive="diagram"]',
  );
  assert.ok(figure, "the figure is drawn");
  const onFigure = m.resolveDocumentTarget(v, { element: figure, pos: null });
  assert.equal(onFigure.kind, "figure");
  assert.match(onFigure.label, /^Diagram · Platform$|^Diagram$/);
  assert.equal(onFigure.ref, "ws/platform");
  assert.equal(onFigure.anchor, undefined);
  await unmount();
});

test("DG-557: a placed chart is a chart of the document; its bar is named where one is hit", async () => {
  const { host, view, unmount } = await mount(
    '# Data {#data}\n\n::chart-asset{ref="ws/0b9a6e1c-1d2e-4f00-9a00-000000000557"}\n',
  );
  const leaf = host.querySelector(
    '[data-slot="atlas-directive-leaf"][data-directive="chart-asset"]',
  );
  assert.ok(leaf, "the placed chart is drawn");
  const at = (element) => {
    const { kind, label, series, category } = m.resolveDocumentTarget(view(), {
      element,
      pos: null,
    });
    return { kind, label, series, category };
  };
  assert.deepEqual(at(leaf), {
    kind: "block",
    label: "Chart",
    series: undefined,
    category: undefined,
  });
  const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  drawing.innerHTML =
    '<g></g><g class="bar-series-u0"><rect></rect></g><g class="bar-series-u1"><rect></rect></g>';
  drawing.firstChild.setAttribute(
    "data-chart-parts",
    JSON.stringify({
      categories: ["North", null],
      series: [
        { name: "2024", gaps: [1] },
        { name: "2025", gaps: [0] },
      ],
    }),
  );
  const parts = [];
  const read = (element) => {
    const found = m.placedChartPartAt(leaf, [element]);
    parts.push(found && [found.label, found.category]);
  };
  leaf.append(drawing);
  const [north, unnamed] = drawing.querySelectorAll("rect");
  read(north);
  // Two rows of one name: the series alone.
  read(unnamed);
  // A series hidden in the key: the bars cannot be told apart any more.
  unnamed.parentElement.remove();
  read(north);
  assert.deepEqual(parts, [
    ["Chart · North, 2024", "North"],
    ["Chart · 2025", undefined],
    null,
  ]);
  await unmount();
});

/** A chart figure drawn as brand-ui draws bars: one group per series, one mark per number. */
function barFigure(seriesMarks) {
  const figure = document.createElement("figure");
  figure.setAttribute("data-slot", "atlas-chart");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
  defs.appendChild(
    document.createElementNS("http://www.w3.org/2000/svg", "rect"),
  );
  svg.appendChild(defs);
  const groups = seriesMarks.map((count, k) => {
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("class", `bar-series-u${k}`);
    for (let i = 0; i < count; i++)
      g.appendChild(
        document.createElementNS("http://www.w3.org/2000/svg", "rect"),
      );
    svg.appendChild(g);
    return g;
  });
  figure.appendChild(svg);
  return { figure, groups, defs };
}

const MODEL = {
  categories: ["North", "South"],
  series: [
    { name: "2024", values: [120, 90] },
    { name: "2025", values: [140, null] },
  ],
};

test("a chart part is the bar's series and category; a missing value draws no bar", () => {
  const { figure, groups, defs } = barFigure([2, 1]);
  const south2024 = groups[0].children[1];
  assert.deepEqual(m.chartPartAt(figure, [south2024], MODEL), {
    series: 0,
    category: 1,
  });
  assert.deepEqual(m.chartPartLabel(MODEL, { series: 0, category: 1 }), {
    label: "Chart · South, 2024",
    series: "2024",
    category: "South",
  });
  // 2025 has no South value: its one bar is North.
  assert.deepEqual(m.chartPartAt(figure, [groups[1].children[0]], MODEL), {
    series: 1,
    category: 0,
  });
  // A stack of elements at the point: the first chart mark counts.
  assert.deepEqual(
    m.chartPartAt(figure, [svg(figure), groups[1].children[0]], MODEL),
    { series: 1, category: 0 },
  );
  assert.equal(
    m.chartPartAt(figure, [defs.firstChild], MODEL),
    null,
    "a pattern is no bar",
  );
  assert.equal(m.chartPartAt(figure, [figure], MODEL), null);
  // One series: the category alone names the part.
  const one = {
    categories: ["North"],
    series: [{ name: "2024", values: [1] }],
  };
  assert.equal(
    m.chartPartLabel(one, { series: 0, category: 0 }).label,
    "Chart · North",
  );
  // Atlas's own drawing numbers its series.
  const own = document.createElement("figure");
  own.innerHTML = '<svg><g data-series="1"><circle></circle></g></svg>';
  assert.deepEqual(m.chartPartAt(own, [own.querySelector("circle")], MODEL), {
    series: 1,
    category: 0,
  });
});

function svg(figure) {
  return figure.querySelector("svg");
}

test("a right-click on a word without a selection opens the menu on that word and selects it", async () => {
  // Owner decision 2026-10-27 (DG-272): "when nothing is selected the word".
  const { view, unmount } = await mount();
  const v = view();
  for (const [text, word] of [
    ["Intro line.", "Intro"],
    ["Costs", "Costs"],
  ]) {
    const start = posOfText(v, text);
    pointerAt(v, start + 2);
    assert.equal(
      await heldPress(domOfText(v, text), "mousedown"),
      true,
      `${text}: the menu holds the press back`,
    );
    assert.equal(
      await rightClick(domOfText(v, text)),
      true,
      `${text}: the browser's menu is cancelled`,
    );
    assert.equal(header(), `Selection · “${word}”`);
    assert.ok(entries().includes("copy-selection"), entries().join());
    assert.equal(
      rangeText(v, { from: v.state.selection.from, to: v.state.selection.to }),
      word,
      "the word is selected, so Cut and Copy act on what is shown",
    );
    await press(document.activeElement ?? document.body, "Escape");
  }
  // macOS selects the word under a right press: the menu is the word's all the same.
  const start = posOfText(v, "Intro line.");
  await select(v, start, start);
  pointerAt(v, start + 1);
  assert.equal(
    await rightClick(domOfText(v, "Intro line."), () =>
      select(v, start, start + 5),
    ),
    true,
  );
  assert.equal(header(), "Selection · “Intro”");
  await press(document.activeElement ?? document.body, "Escape");
  // Off the word's letters (past the end of the line): the browser's menu.
  await select(v, start, start);
  pointerAt(v, start + 2);
  const coordsAtPos = v.coordsAtPos;
  v.coordsAtPos = () => ({ left: 100, right: 100, top: 100, bottom: 120 });
  try {
    assert.equal(await rightClick(domOfText(v, "Intro line.")), false);
    assert.equal(menu(), null);
  } finally {
    v.coordsAtPos = coordsAtPos;
  }
  await unmount();
});

test("a word is the run of letters, digits and inner apostrophes around a text offset", () => {
  const word = (text, offset) => {
    const found = m.wordAround(text, offset);
    return found ? text.slice(found.from, found.to) : null;
  };
  assert.equal(word("Pay the bill.", 5), "the");
  assert.equal(word("Pay the bill.", 4), "the", "at the word's start");
  assert.equal(word("Pay the bill.", 7), "the", "at its end");
  assert.equal(word("Pay the bill.", 13), null, "after the full stop");
  assert.equal(word("Pay  the", 4), null, "between two spaces");
  assert.equal(word("the owner’s view", 6), "owner’s");
  assert.equal(word("don't", 0), "don't");
  assert.equal(
    word("'quoted'", 3),
    "quoted",
    "an outer quote is not the word's",
  );
  assert.equal(word("Größe 2026", 7), "2026");
  assert.equal(word("Größe 2026", 2), "Größe");
  assert.equal(word("", 0), null);
});

test("a right-click inside a selection made before it opens the menu, Cut, Copy and Paste above Mark this section…", async () => {
  const { view, unmount } = await mount();
  const v = view();
  const start = posOfText(v, "There is no reliable multiplier for this.");
  const calls = [];
  const execCommand = document.execCommand;
  document.execCommand = (command) => {
    calls.push([command, v.state.selection.from, v.state.selection.to]);
    return true;
  };
  try {
    await select(v, start, start + 8);
    pointerAt(v, start + 3);
    const element = domOfText(v, "There is no reliable multiplier for this.");
    assert.equal(
      await rightClick(element),
      true,
      "the browser's menu is cancelled",
    );
    assert.equal(header(), "Selection · \u201cThere is\u201d");
    assert.equal(menu().getAttribute("data-target-kind"), "selection");
    assert.deepEqual(
      [...menu().querySelectorAll("[data-menu-group]")].map((g) =>
        g.getAttribute("data-menu-group"),
      ),
      ["edit", "comment"],
    );
    assert.deepEqual(entries(), [
      "cut-selection",
      "copy-selection",
      "paste-selection",
      "mark-section",
    ]);
    // A press outside the selection: the word there (owner decision 2026-10-27, DG-272).
    pointerAt(v, posOfText(v, "Intro line.") + 1);
    await press(document.activeElement ?? document.body, "Escape");
    await select(v, start, start + 8);
    assert.equal(await rightClick(domOfText(v, "Intro line.")), true);
    assert.equal(header(), "Selection · “Intro”");
    await press(document.activeElement ?? document.body, "Escape");
    await select(v, start, start + 8);
    // Copy and Cut act on the selection, as the editor's own keys do.
    pointerAt(v, start + 3);
    await rightClick(element);
    await React.act(async () => {
      menu().querySelector('[data-menu-entry="copy-selection"]').click();
    });
    await wait(30);
    assert.equal(menu(), null);
    await rightClick(element);
    await React.act(async () => {
      menu().querySelector('[data-menu-entry="cut-selection"]').click();
    });
    await wait(30);
    assert.deepEqual(calls, [
      ["copy", start, start + 8],
      ["cut", start, start + 8],
    ]);
    // Mark this section… selects the paragraph the selection is in.
    await rightClick(element);
    await React.act(async () => {
      menu().querySelector('[data-menu-entry="mark-section"]').click();
    });
    await wait(30);
    assert.equal(
      rangeText(v, { from: v.state.selection.from, to: v.state.selection.to }),
      "There is no reliable multiplier for this.",
    );
  } finally {
    document.execCommand = execCommand;
  }
  await unmount();
});

test("in a read-only document a selection's menu has no Cut, Copy or Paste", async () => {
  const { view, unmount } = await mount(DOC, { readOnly: true });
  const v = view();
  const start = posOfText(v, "Intro line.");
  await select(v, start, start + 5);
  pointerAt(v, start + 2);
  assert.equal(await rightClick(domOfText(v, "Intro line.")), true);
  assert.deepEqual(entries(), ["mark-section"]);
  await press(document.activeElement ?? document.body, "Escape");
  await unmount();
});

test("Paste puts the clipboard's text in place of the selection; a refused read changes nothing and says so", async () => {
  const { view, unmount } = await mount();
  const v = view();
  const errors = [];
  const toastError = m.toast.error;
  m.toast.error = (title, options) =>
    errors.push([title, options?.description]);
  const had = Object.getOwnPropertyDescriptor(
    globalThis.navigator,
    "clipboard",
  );
  let read = async () => "Nothing";
  Object.defineProperty(globalThis.navigator, "clipboard", {
    configurable: true,
    value: { readText: () => read() },
  });
  const paste = async (text, length) => {
    const start = posOfText(v, text);
    await select(v, start, start + length);
    pointerAt(v, start + 2);
    assert.equal(await rightClick(domOfText(v, text)), true);
    await React.act(async () => {
      menu().querySelector('[data-menu-entry="paste-selection"]').click();
    });
    await wait(30);
    assert.equal(menu(), null);
    return start;
  };
  try {
    const start = await paste("There is no reliable multiplier for this.", 8);
    assert.equal(
      v.state.doc.resolve(start).parent.textContent,
      "Nothing no reliable multiplier for this.",
    );
    assert.deepEqual(errors, []);
    // The browser refuses the read: the document stays as it was, and the person is told.
    read = async () => {
      throw new window.DOMException(
        "Read permission denied.",
        "NotAllowedError",
      );
    };
    const before = v.state.doc;
    await paste("Nothing no reliable multiplier for this.", 7);
    assert.ok(v.state.doc.eq(before), "the document is unchanged");
    assert.deepEqual(errors, [
      [
        "Could not paste",
        "Your browser did not allow access to the clipboard.",
      ],
    ]);
  } finally {
    m.toast.error = toastError;
    if (had) Object.defineProperty(globalThis.navigator, "clipboard", had);
    else delete globalThis.navigator.clipboard;
  }
  await unmount();
});

test("a chart and a figure always open the menu", async () => {
  const { host, view, unmount } = await mount();
  const v = view();
  const chart = host.querySelector('[data-slot="atlas-chart"]');
  // The press goes no further: the editor does not select the chart under it (DG-194 opens
  // the node toolbar for a selected block) and the focus stays where it was.
  for (const type of ["pointerdown", "mousedown"])
    assert.equal(await heldPress(chart, type), true, `${type} held back`);
  assert.equal(await rightClick(chart), true);
  assert.equal(header(), "Chart · Revenue");
  assert.deepEqual(entries(), ["mark-section"]);
  await press(document.activeElement ?? document.body, "Escape");
  assert.equal(menu(), null);
  const figure = host.querySelector(
    '[data-slot="atlas-directive-leaf"][data-directive="diagram"]',
  );
  assert.equal(await rightClick(figure), true);
  assert.equal(menu().getAttribute("data-target-kind"), "figure");
  assert.match(header(), /^Diagram/);
  await React.act(async () => {
    menu().querySelector('[data-menu-entry="mark-section"]').click();
  });
  await wait(30);
  const selected = v.state.doc.nodeAt(v.state.selection.from);
  assert.equal(selected.attrs.name, "diagram", "the figure is selected");
  assert.equal(
    v.state.selection.to - v.state.selection.from,
    selected.nodeSize,
  );
  await unmount();
});

test("Shift+F10 on a heading opens the heading's menu; Escape closes only it", async () => {
  const { view, copied, unmount } = await mount();
  const v = view();
  await caret(v, posOfText(v, "Costs") + 2);
  assert.equal(
    await press(v.dom, "F10", { shiftKey: true }),
    true,
    "Shift+F10 is taken",
  );
  assert.equal(menu().getAttribute("data-target-kind"), "block");
  assert.equal(header(), "Heading 2 · Costs");
  assert.deepEqual(entries(), ["mark-section", "copy-block-link"]);
  assert.equal(
    menu().querySelector('[data-menu-entry="copy-block-link"]').textContent,
    "Copy link to here",
  );
  await press(document.activeElement, "Escape");
  assert.equal(menu(), null, "Escape closed the menu");
  assert.equal(
    v.state.selection.from,
    posOfText(v, "Costs") + 2,
    "the caret stays",
  );
  // Copy link to here: DG-193's Copy anchor link with the heading's id.
  await press(v.dom, "ContextMenu");
  await React.act(async () => {
    menu().querySelector('[data-menu-entry="copy-block-link"]').click();
  });
  await wait(30);
  assert.deepEqual(copied, ["costs"]);
  // Mark this section… selects the heading's section.
  await press(v.dom, "F10", { shiftKey: true });
  await React.act(async () => {
    menu().querySelector('[data-menu-entry="mark-section"]').click();
  });
  await wait(30);
  assert.equal(
    rangeText(v, { from: v.state.selection.from, to: v.state.selection.to }),
    "Costs|There is no reliable multiplier for this.|Detail|Detail text.",
  );
  // A selection made by keyboard: the Menu key opens its menu.
  const start = posOfText(v, "There is no reliable multiplier for this.");
  await select(v, start, start + 5);
  assert.equal(await press(v.dom, "ContextMenu"), true);
  assert.equal(header(), "Selection · \u201cThere\u201d");
  await press(document.activeElement, "Escape");
  // A modifier makes it someone else's key.
  assert.equal(
    await press(v.dom, "F10", { shiftKey: true, ctrlKey: true }),
    false,
  );
  assert.equal(menu(), null);
  await unmount();
});

test("the canvas's actions stay off a document target and the document's off a diagram target", async () => {
  const { view, unmount } = await mount();
  const v = view();
  await caret(v, posOfText(v, "Costs") + 1);
  const { target } = m.keyboardDocumentTarget(v);
  const ids = m
    .contextActionsFor(target)
    .flatMap((g) => g.actions.map((a) => a.id));
  assert.ok(
    !ids.includes("mark-area") && !ids.includes("copy-link"),
    ids.join(),
  );
  const diagram = { kind: "node", label: "Node", id: "api" };
  const forDiagram = m
    .contextActionsFor(diagram)
    .flatMap((g) => g.actions.map((a) => a.id));
  assert.ok(
    !forDiagram.includes("mark-section") &&
      !forDiagram.includes("copy-block-link"),
  );
  await unmount();
});
