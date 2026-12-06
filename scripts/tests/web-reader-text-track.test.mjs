/**
 * DG-568: the document Web reader puts every block on the 632 px text track. No role takes a
 * wide track; only full fills break out, and R2 demotes a third full block in a row to the text
 * track. A column section stands on the text track and its columns stack only when one of them
 * would fall below a readable width (`columnsStack`, judged per column and set on the grid as
 * `data-stacked`); its headings and paragraphs read at the sizes outside it, and an aside in it
 * keeps its sidebar text. Print is unchanged: the blocks the Web view once put on its wide track
 * still print across the print area, and outside a Web block a column grid sets no stacking mark.
 * Rendered pixels are the browser walk's (`document-web-text-track`).
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { styledAt } from "./helpers/reader-frame-css.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (file) => readFileSync(`${root}${file}`, "utf8");
const entry = async () =>
  (
    await runnerImport(`${root}scripts/tests/helpers/web-text-track-entry.ts`, {
      server: { fs: { strict: false } },
    })
  ).module;

const CSS = [
  ".text-body { font-size: 0.875rem; }",
  read("src/managed/blocks/whitepaper-blocks.css"),
  read("src/managed/document-web/web-grid.css"),
  read("src/managed/document-web/web-bands.css"),
].join("\n");

function flatten(placements, out = []) {
  for (const p of placements) {
    out.push(p);
    if (p.children) flatten(p.children, out);
  }
  return out;
}

test("no role of the table takes a wide track, and no contract fixture lays a block out on one", async () => {
  const { ROLE_TRACKS, layoutWebBody, readWebBody } = await entry();
  for (const [key, track] of Object.entries(ROLE_TRACKS)) {
    assert.notEqual(track, "wide", key);
    assert.ok(!key.endsWith("@wide"), `${key}: no wide-container key`);
  }
  const dir = `${root}scripts/tests/fixtures/web-document-contract/`;
  const fixtures = readdirSync(dir).filter((name) => name.endsWith(".md"));
  assert.ok(fixtures.length >= 7);
  for (const name of fixtures) {
    const { blocks } = readWebBody(readFileSync(`${dir}${name}`, "utf8"));
    for (const options of [{}, { wide: true }, { wide: true, lane: true }]) {
      const placed = flatten(layoutWebBody(blocks, options).placements);
      assert.ok(placed.length > 0, name);
      for (const p of placed)
        assert.ok(
          [
            "body",
            "full",
            "margin",
            "none",
            "positioned",
            "inherit",
            "backdrop-of-next",
          ].includes(p.track),
          `${name} ${JSON.stringify(options)}: ${p.block} is on ${p.track}`,
        );
    }
  }
});

test("R2 demotes the third full block in a row to the text track", async () => {
  const { layoutWebBody } = await entry();
  const block = (id, role, attributes = {}) => ({
    id,
    role,
    offset: 0,
    attributes,
    facts: {},
    marks: [],
    children: [],
  });
  const { placements, report } = layoutWebBody(
    [
      block("band#0", "band"),
      block("quote#0", "quote", { tone: "dark" }),
      block("band#1", "band"),
    ],
    { wide: true },
  );
  assert.deepEqual(
    placements.map((p) => [p.block, p.track]),
    [
      ["band#0", "full"],
      ["quote#0", "full"],
      ["band#1", "body"],
    ],
  );
  assert.ok(
    report.some(
      (r) => r.block === "band#1" && r.rule === "R2" && r.track === "body",
    ),
  );
});

test("columns stack per column: side by side while every column keeps a readable width", async () => {
  const { columnsStack, gridParts, READABLE_COLUMN } = await entry();
  assert.equal(READABLE_COLUMN, 192);
  const gap = 24;
  for (const [ratio, count, width, stacked] of [
    [undefined, 2, 632, false],
    ["2:1", 2, 632, false],
    ["1:2", 2, 632, false],
    [undefined, 3, 632, false],
    ["1:3", 2, 632, true],
    ["1:2:1", 3, 632, true],
    [undefined, 4, 632, true],
    [undefined, 2, 350, true],
    [undefined, 2, 408, false],
    [undefined, 2, 407, true],
  ])
    assert.equal(
      columnsStack(width, gridParts(ratio, count), gap),
      stacked,
      `${ratio ?? `${count} equal`} at ${width} px`,
    );
  assert.equal(columnsStack(100, [1], gap), false, "one column never stacks");
  // The old rule stacked every block under 640 px of its own width: every one on the text track.
  assert.equal(columnsStack(632, [1, 1], gap), false);
});

function domGlobals() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  const { window } = dom;
  const observers = [];
  Object.assign(globalThis, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    getComputedStyle: window.getComputedStyle.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class {
      constructor(callback) {
        this.callback = callback;
        observers.push(this);
      }
      observe() {}
      disconnect() {}
    },
  });
  Object.defineProperty(globalThis, "navigator", {
    value: window.navigator,
    configurable: true,
  });
  return { window, observers };
}

test("a column grid in a Web block marks itself stacked from its own width; outside one it sets no mark", async () => {
  const { window, observers } = domGlobals();
  const { ColumnsGrid, WebBlockContext } = await entry();
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  let width = 632;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return { width, height: 0, top: 0, left: 0, right: width, bottom: 0 };
  };
  const columns = (ratio, count) =>
    h(
      ColumnsGrid,
      { ratio, count },
      ...Array.from({ length: count }, (_, i) =>
        h("div", { key: i, "data-slot": "atlas-column" }, `Column ${i}`),
      ),
    );
  const mount = async (node) => {
    const host = document.createElement("div");
    document.body.append(host);
    const reactRoot = createRoot(host);
    await act(async () => reactRoot.render(node));
    return {
      grid: host.querySelector('[data-slot="atlas-columns"]'),
      unmount: async () => {
        await act(async () => reactRoot.unmount());
        host.remove();
      },
    };
  };
  const inWeb = (node) =>
    h(
      WebBlockContext.Provider,
      { value: { block: "columns#0", role: "columns" } },
      node,
    );

  const sideBySide = await mount(inWeb(columns("2:1", 2)));
  assert.equal(sideBySide.grid.getAttribute("data-stacked"), "false");
  // The grid narrows to a phone's text track: its observer stacks it.
  width = 350;
  observers.at(-1).callback([]);
  assert.equal(sideBySide.grid.getAttribute("data-stacked"), "true");
  await sideBySide.unmount();

  width = 632;
  const narrowColumn = await mount(inWeb(columns("1:3", 2)));
  assert.equal(narrowColumn.grid.getAttribute("data-stacked"), "true");
  await narrowColumn.unmount();

  // The Pages view, the PDF and the editor: no Web block, no mark, the phone rule as before.
  const paged = await mount(columns("2:1", 2));
  assert.equal(paged.grid.getAttribute("data-stacked"), null);
  await paged.unmount();
});

test("a column section stands on the text track; its headings and paragraphs read at the outside sizes, an aside keeps its sidebar text", async () => {
  const { DocumentationMarkdown, bodyExtensionsOf, webLayoutExtension } =
    await entry();
  const text = `# A chapter

## Outside section

### Outside subsection

Outside words.

:::aside
An aside outside.
:::

:::columns
:::column
## Column section

### Column subsection

Column words.
:::
:::column
Other column words.

:::aside
An aside in a column.
:::
:::
:::
`;
  const markup = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      variant: "document",
      extensions: [
        ...bodyExtensionsOf(text, null, { images: null }),
        webLayoutExtension(text),
      ],
    }),
  );
  const html = `<div data-slot="markdown-preview" data-presentation="web">${markup}</div>`;
  for (const pane of [1392, 390]) {
    const { document, style } = styledAt(CSS, pane, html);
    const type = (node) => [style(node).fontSize, style(node).lineHeight];
    const find = (selector, words) =>
      [...document.querySelectorAll(selector)].find((n) =>
        n.textContent.includes(words),
      );
    const block = document.querySelector(
      '[data-web-block][data-role="columns"]',
    );
    assert.equal(block.getAttribute("data-track"), "body");
    assert.equal(
      style(block).gridColumn,
      "body",
      `${pane}px on the text track`,
    );
    for (const [outside, inside] of [
      ["Outside section", "Column section"],
      ["Outside subsection", "Column subsection"],
    ]) {
      const a = find("h1, h2, h3, h4, h5, h6", outside);
      const b = find("h1, h2, h3, h4, h5, h6", inside);
      assert.ok(a && b, `${outside} and ${inside} are drawn`);
      assert.equal(b.tagName, a.tagName, `${inside}: not demoted`);
      assert.ok(
        b.closest('[data-slot="atlas-column"]'),
        `${inside} in a column`,
      );
      assert.deepEqual(
        type(b),
        type(a),
        `${pane}px ${inside}: the outside size`,
      );
    }
    const words = find("p", "Outside words.");
    for (const inside of ["Column words.", "Other column words."])
      assert.deepEqual(
        type(find("p", inside)),
        type(words),
        `${pane}px ${inside}: the body size`,
      );
    assert.deepEqual(type(words), ["0.9375rem", "1.5rem"], "15/24");
    const asideOutside = find(".atlas-aside p", "An aside outside.");
    const asideInside = find(".atlas-aside p", "An aside in a column.");
    assert.ok(asideOutside && asideInside, "both asides are drawn");
    assert.ok(asideInside.closest('[data-slot="atlas-column"]'));
    assert.deepEqual(
      type(asideInside),
      type(asideOutside),
      `${pane}px: an aside in a column keeps its sidebar text`,
    );
  }
});

test("print is unchanged: the blocks the Web view put on its wide track print across the print area", async () => {
  const { printFormOf } = await entry();
  const block = (role, attributes = {}, facts = {}, marks = []) => ({
    id: `${role}#0`,
    role,
    offset: 0,
    attributes,
    facts,
    marks,
    children: [],
  });
  const area = "print area (~170mm)";
  for (const [b, form] of [
    [block("diagram"), area],
    [block("element"), area],
    [block("image"), area],
    [block("image", {}, {}, ["portrait"]), "text column"],
    [block("columns"), area],
    [block("metrics"), area],
    [block("features"), area],
    [block("features", { columns: "1" }), "text column"],
    [block("steps"), area],
    [block("table", {}, { cols: 4 }), area],
    [block("table", {}, { cols: 2, avgCell: 10 }), "text column"],
    [block("chart", {}, { series: 3 }), area],
    [block("datatable", {}, { cols: 6 }), area],
    [block("list", {}, {}, ["directory"]), area],
    [block("band", {}, {}, ["long"]), area],
    [block("band", {}, {}, ["long", "decorated"]), "band with page art"],
    [block("paragraph"), "text column"],
    [block("hero", {}, {}, ["main", "editorial"]), "cover (design)"],
  ])
    assert.equal(
      printFormOf(b, "body"),
      form,
      `${b.role} ${JSON.stringify(b.attributes)} ${b.marks.join(",")}`,
    );
});

test("the reader's new sizes are the Web view's alone: every rule in its sheets is scoped to it", () => {
  // The profile pages' own header rules in web-grid.css are not the document reader's.
  const profileHeader =
    /^\[data-slot="(product|project)-page"\] \[data-slot="profile-header"\]/;
  for (const file of [
    "src/managed/document-web/web-grid.css",
    "src/managed/document-web/web-bands.css",
    "src/managed/document-web/web-masthead.css",
    "src/managed/document-web/web-end-matter.css",
    "src/managed/document-web/web-archetypes.css",
  ]) {
    const css = read(file).replace(/\/\*[^]*?\*\//g, "");
    for (const match of css.matchAll(/([^{}]+)\{[^{}]*font-size/g)) {
      const selectors = match[1].trim();
      if (selectors.startsWith("@")) continue;
      for (const raw of selectors.split(/,(?![^(]*\))/)) {
        const selector = raw.trim().replace(/\s+/g, " ");
        if (profileHeader.test(selector)) continue;
        assert.match(
          selector,
          /^(:where\( )?\[data-presentation="web"\]/,
          `${file}: ${selector}`,
        );
      }
    }
  }
  // A column's headings read at the document's own sizes (criterion 4): the rules exist, and
  // only under the Web view's scope.
  const grid = read("src/managed/document-web/web-grid.css")
    .replace(/\/\*[^]*?\*\//g, "")
    .replace(/\s+/g, " ");
  for (const heading of ["h2", "h3", "h4"]) {
    const rule = new RegExp(
      `\\[data-presentation="web"\\] \\[data-slot="documentation-prose"\\]\\[data-variant="document"\\] \\[data-slot="atlas-column"\\] > ${heading} \\{[^}]*font-size`,
    );
    assert.match(
      grid,
      rule,
      `web-grid.css sizes a column's ${heading} for the Web view`,
    );
  }
  const print = read("src/managed/document-export/print.css");
  assert.doesNotMatch(print, /data-stacked/, "print never reads the Web mark");
});
