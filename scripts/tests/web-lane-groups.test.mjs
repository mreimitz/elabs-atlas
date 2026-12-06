/**
 * DG-374 (RS-33 contract 2 section 4): lane groups as the Web layout draws them
 * (`web-layout-extension.tsx`, `web-grid.css`). A margin block stands in a group with the body
 * blocks from its anchor on; the group is one wrapper around the blocks' own wrappers, which keep
 * their order, ids and offsets, so the comment anchors (`preview-anchors.ts`) and the section
 * menu's lookup (`[data-web-block][data-offset]`) address the blocks inside a group as before.
 * With a lane the group spans text and lane and its stack stands in the lane from the anchor's
 * top; without one neither draws a box. A margin block sent back (`fallback`) is on the body
 * track at every width. A group of figures alone takes effect only once one earned the lane.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { styledAt } from "./helpers/reader-frame-css.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const css = readFileSync(
  `${root}src/managed/document-web/web-grid.css`,
  "utf8",
);

const TEXT = `# One {#one}

The anchor paragraph the first note stands beside.

:::aside
The first note.
:::

:::aside
The second note, stacked under the first.
:::

A paragraph after the notes, still in their group.

## Two {#two}

:::aside
A note with no body block before the next heading.
:::

## Three {#three}

The closing paragraph.
`;

async function draw(text) {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { webLayoutExtension } = await load(
    "src/managed/document-web/web-layout-extension.tsx",
  );
  return renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      variant: "document",
      extensions: [
        ...bodyExtensionsOf(text, null, { images: null }),
        webLayoutExtension(text),
      ],
    }),
  );
}

const PROSE = '[data-slot="documentation-prose"][data-variant="document"]';
const topLevel = (prose) =>
  Array.from(prose.children).map(
    (child) =>
      child.getAttribute("data-web-block") ??
      `group:${child.getAttribute("data-web-lane-group")}`,
  );

/** The same document with every group and stack replaced by its children: the layout before. */
function flattened(document) {
  for (const box of document.querySelectorAll(
    "[data-web-lane-stack], [data-web-lane-group]",
  ))
    box.replaceWith(...box.childNodes);
  return document;
}

test("a margin block stands in one group with the body blocks from its anchor on, in document order", async () => {
  const markup = await draw(TEXT);
  const { document } = new JSDOM(`<body>${markup}</body>`).window;
  const prose = document.querySelector(PROSE);
  const groups = prose.querySelectorAll("[data-web-lane-group]");
  assert.equal(groups.length, 1);
  const group = groups[0];
  // The anchor and the paragraph after the notes; both notes in one stack.
  assert.equal(group.getAttribute("data-web-lane-group"), "paragraph#0");
  assert.equal(group.getAttribute("style"), "--atlas-lane-rows:2");
  assert.equal(group.hasAttribute("data-conditional"), false);
  assert.equal(group.hasAttribute("data-web-block"), false);
  assert.equal(group.hasAttribute("data-offset"), false);
  assert.deepEqual(
    Array.from(group.children).map(
      (c) => c.getAttribute("data-web-block") ?? "stack",
    ),
    ["paragraph#0", "stack", "paragraph#3"],
  );
  const stack = group.querySelector(":scope > [data-web-lane-stack]");
  assert.deepEqual(
    Array.from(stack.children).map((c) => c.getAttribute("data-web-block")),
    ["aside#0", "aside#1"],
  );
  // The note after "Two" has no body block before the next heading: sent back, not grouped.
  assert.ok(topLevel(prose).includes("aside#2"));
  assert.match(
    prose.querySelector('[data-web-block="aside#2"]').outerHTML,
    /data-lane-track="margin"/,
  );
  // Every block keeps its wrapper, id and offset, in the order of the flat layout.
  const blocks = (doc) =>
    Array.from(doc.querySelectorAll("[data-web-block]")).map((b) => [
      b.getAttribute("data-web-block"),
      b.getAttribute("data-offset"),
    ]);
  const flat = flattened(new JSDOM(`<body>${markup}</body>`).window.document);
  assert.deepEqual(blocks(document), blocks(flat));
  assert.ok(blocks(document).every(([, offset]) => /^-?\d+$/.test(offset)));
  // The section menu's lookup finds every block, the grouped ones too.
  assert.deepEqual(
    Array.from(
      document.querySelectorAll("[data-web-block][data-offset]"),
      (b) => b.getAttribute("data-web-block"),
    ),
    blocks(flat).map(([id]) => id),
  );
});

/**
 * Where each block stands on the page (top, height; x, width), as a pane with a lane draws it:
 * the group spans text and lane, its stack stands in the lane, and the lane keeps space below the
 * notes. Anything not listed (the hero) draws no box.
 */
const RECTS = {
  "heading one": [0, 40, 0, 700],
  "group:paragraph#0": [50, 200, 0, 1000],
  "paragraph#0": [50, 45, 0, 700],
  stack: [50, 200, 740, 260],
  "aside#0": [50, 40, 740, 260],
  "aside#1": [100, 15, 740, 260],
  "paragraph#3": [120, 50, 0, 700],
  "heading two": [260, 40, 0, 700],
  "aside#2": [310, 30, 0, 700],
  "heading three": [350, 40, 0, 700],
  "paragraph#5": [400, 40, 0, 700],
};

function placed(dom) {
  const { Element, DOMRect } = dom.window;
  Element.prototype.getBoundingClientRect = function () {
    const key = this.hasAttribute("data-web-lane-group")
      ? `group:${this.getAttribute("data-web-lane-group")}`
      : this.hasAttribute("data-web-lane-stack")
        ? "stack"
        : this.getAttribute("data-web-block");
    const [top, height, x, width] = RECTS[key] ?? [0, 0, 0, 0];
    return new DOMRect(x, top, width, height);
  };
  return dom;
}

test("comment anchors address the blocks inside a group as they address the flat layout", async () => {
  const markup = await draw(TEXT);
  const grouped = placed(new JSDOM(`<body>${markup}</body>`));
  const flat = placed(new JSDOM(`<body>${markup}</body>`));
  flattened(flat.window.document);
  // The markup these anchors run on really is grouped: one group, its notes in one stack.
  const group = grouped.window.document.querySelectorAll(
    `${PROSE} > [data-web-lane-group]`,
  );
  assert.equal(group.length, 1);
  assert.deepEqual(
    Array.from(
      group[0].querySelectorAll(
        ":scope > [data-web-lane-stack] > [data-web-block]",
      ),
      (b) => b.getAttribute("data-web-block"),
    ),
    ["aside#0", "aside#1"],
  );
  assert.equal(
    flat.window.document.querySelector(
      "[data-web-lane-group], [data-web-lane-stack]",
    ),
    null,
  );
  const { previewSections, previewAnchorOfSelection, previewSectionAt } =
    await load("src/comments/preview-anchors.ts");
  const { previewBlockAt } = await load("src/comments/preview-comments.tsx");
  const BLOCKS = {
    "paragraph#0": "The anchor paragraph",
    "aside#0": ":::aside\nThe first note.",
    "aside#1": ":::aside\nThe second note",
    "paragraph#3": "A paragraph after the notes",
  };
  const anchorsOf = (dom) => {
    const before = { Range: globalThis.Range, Node: globalThis.Node };
    globalThis.Range = dom.window.Range;
    globalThis.Node = dom.window.Node;
    try {
      const { document } = dom.window;
      const prose = document.querySelector(PROSE);
      const sections = previewSections(prose, TEXT);
      const out = {
        sections: sections.map((s) => s.id),
        anchors: {},
        offsets: {},
        margin: {},
      };
      for (const block of Object.keys(BLOCKS)) {
        const wrapper = document.querySelector(`[data-web-block="${block}"]`);
        out.offsets[block] = Number(wrapper.getAttribute("data-offset"));
        const text = wrapper.querySelector("p");
        const range = document.createRange();
        range.setStart(text.firstChild, 4);
        range.setEnd(text.firstChild, 12);
        const anchor = previewAnchorOfSelection(prose, TEXT, range)?.anchor;
        out.anchors[block] = {
          section: previewSectionAt(prose, sections, text.firstChild, 4)?.id,
          blockId: anchor?.blockId,
          quote: anchor?.quote,
        };
      }
      // The margin "+" beside the block under the pointer: a block in the group is itself.
      for (const y of [20, 70, 105, 160, 200, 320, 420]) {
        const hit = previewBlockAt(prose, sections, y);
        out.margin[y] = hit
          ? [hit.block.getAttribute("data-web-block"), hit.section.id]
          : null;
      }
      return out;
    } finally {
      globalThis.Range = before.Range;
      globalThis.Node = before.Node;
    }
  };
  const inGroup = anchorsOf(grouped);
  assert.deepEqual(inGroup.sections, ["one", "two", "three"]);
  assert.deepEqual(
    inGroup.offsets,
    Object.fromEntries(
      Object.entries(BLOCKS).map(([block, source]) => [
        block,
        TEXT.indexOf(source),
      ]),
    ),
  );
  assert.deepEqual(inGroup.anchors, {
    "paragraph#0": { section: "one", blockId: "one", quote: "anchor p" },
    "aside#0": { section: "one", blockId: "one", quote: "first no" },
    "aside#1": { section: "one", blockId: "one", quote: "second n" },
    "paragraph#3": { section: "one", blockId: "one", quote: "ragraph" },
  });
  assert.deepEqual(inGroup.margin, {
    20: ["heading one", "one"],
    70: ["paragraph#0", "one"],
    105: ["aside#1", "one"],
    160: ["paragraph#3", "one"],
    // The space the lane keeps below the notes is no block.
    200: null,
    320: ["aside#2", "two"],
    420: ["paragraph#5", "three"],
  });
  assert.deepEqual(inGroup, anchorsOf(flat));
});

test("notes stay in flow at every width without a reserved lane", async () => {
  const markup = await draw(TEXT);
  for (const [pane, lane] of [
    [800, false],
    [1000, false],
    [1100, false],
    [1600, false],
  ]) {
    const { document, style } = styledAt(
      css,
      pane,
      `<div data-presentation="web">${markup}</div>`,
    );
    const group = document.querySelector("[data-web-lane-group]");
    const stack = group.querySelector("[data-web-lane-stack]");
    const block = (id) => document.querySelector(`[data-web-block="${id}"]`);
    if (lane) {
      assert.equal(style(group).display, "grid", `${pane}px`);
      assert.equal(style(group).gridColumn, "body-start / lane-end");
      assert.equal(style(group).gridTemplateColumns, "subgrid");
      // One row per body block, and the space the lane holds beyond them after the group.
      assert.equal(
        style(group).gridTemplateRows,
        "repeat(var(--atlas-lane-rows, 1), auto) 1fr",
      );
      assert.equal(style(group).alignItems, "start");
      assert.equal(style(stack).gridColumn, "lane", `${pane}px`);
      assert.equal(style(stack).gridRow, "1 / -1", `${pane}px`);
      // The stack's first note starts at the anchor's top.
      assert.equal(style(block("aside#0")).marginBlockStart, "0", `${pane}px`);
      assert.equal(style(block("paragraph#0")).marginBlockStart, "0");
    } else {
      assert.equal(style(group).display, "contents", `${pane}px`);
      assert.equal(style(stack).display, "contents", `${pane}px`);
      for (const id of ["paragraph#0", "aside#0", "aside#1", "paragraph#3"])
        assert.equal(style(block(id)).gridColumn, "body", `${pane}px: ${id}`);
    }
    // A note sent back is on the body track at every width, as is the paragraph outside groups.
    assert.equal(style(block("aside#2")).gridColumn, "body", `${pane}px`);
    assert.equal(style(block("paragraph#5")).gridColumn, "body", `${pane}px`);
  }
});

test("figure groups stay in flow even with a previously margin-sized figure", async () => {
  const markup = (size) => `<div data-presentation="web">
    <div data-slot="documentation-prose" data-variant="document">
      <div data-web-lane-group="paragraph#0" data-role="paragraph" data-conditional="" style="--atlas-lane-rows:1">
        <div data-web-block="paragraph#0" data-role="paragraph"><p>Text.</p></div>
        <div data-web-lane-stack=""><div data-web-block="diagram#0" data-role="diagram" data-size="${size}"></div></div>
      </div>
    </div></div>`;
  for (const [size, active] of [
    ["margin", false],
    ["wide", false],
    ["body", false],
  ]) {
    const { document, style } = styledAt(css, 1600, markup(size));
    const group = document.querySelector("[data-web-lane-group]");
    const figure = document.querySelector('[data-web-block="diagram#0"]');
    assert.equal(style(group).display, active ? "grid" : "contents", size);
    // DG-568 contract change: a figure marked wide (a stale mark) stays on the text track too
    // (it took the wide track).
    if (!active) assert.equal(style(figure).gridColumn, "body", size);
  }
  // Without a lane a figure that earned nothing wider stays on the body.
  const { document, style } = styledAt(css, 800, markup("margin"));
  assert.equal(
    style(document.querySelector("[data-web-lane-group]")).display,
    "contents",
  );
  assert.equal(
    style(document.querySelector('[data-web-block="diagram#0"]')).gridColumn,
    "body",
  );
});

// DG-568 contract change: no size class takes a figure off the text track (a wide one took the
// wide track from 640 px of container).
test("a figure's block stands on the text track whatever its size class, on a phone too (DG-568)", () => {
  const markup = (size) =>
    `<div data-presentation="web"><div data-slot="documentation-prose" data-variant="document"><div data-web-block="diagram#0" data-role="diagram" data-track="body" data-size="${size}"></div></div></div>`;
  for (const [pane, size, column] of [
    [1600, "wide", "body"],
    [1600, "body", "body"],
    [1600, "margin", "body"],
    [900, "wide", "body"],
    [600, "wide", "body"],
  ]) {
    const { document, style } = styledAt(css, pane, markup(size));
    assert.equal(
      style(document.querySelector("[data-web-block]")).gridColumn,
      column,
      `${pane}px ${size}`,
    );
  }
});
