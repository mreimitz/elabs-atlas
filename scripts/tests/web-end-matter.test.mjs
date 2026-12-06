/**
 * DG-378 (RS-33 contract 4 section 5, contract 2 section 4): the Web reader's end of the document
 * and its affordances as the renderer and the stylesheet draw them. The end matter in the
 * contract's order (notes, the assets beside them, the closing band after the notes, previous and
 * next, the colophon); each footnote copied beside the block that refers to it, through the lane
 * groups, drawn only where the frame has a lane, its reference a popover otherwise and the list at
 * the end at every width; the assets from the resolved embeds; previous and next in the folder's
 * order; a heading's section link. An include draws none of the end matter.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { styledAt } from "./helpers/reader-frame-css.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

const ui = (
  await runnerImport("virtual:web-end-matter-test", {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:web-end-matter-test" ? "\0web-end-matter-test" : null,
        load: (id) =>
          id === "\0web-end-matter-test"
            ? `export { DocumentationMarkdown } from "${root}src/documentation/documentation-markdown.tsx";\n` +
              `export { bodyExtensionsOf } from "${root}src/managed/use-document-references.ts";\n` +
              `export { webLayoutExtension, includedWebLayoutExtension } from "${root}src/managed/document-web/web-layout-extension.tsx";\n` +
              `export { WebEndMatterContext, WEB_END_LABELS } from "${root}src/managed/document-web/web-end-matter-view.tsx";\n` +
              `export { endAssets, endAssetsFacts, endNeighbours, endNeighbourFacts } from "${root}src/managed/document-web/web-end-data.ts";\n` +
              `export { toHash, setManagedRoutes } from "${root}src/routes/use-hash.ts";\n` +
              `export { managedPath } from "${root}src/state/managed-path.ts";`
            : null,
      },
    ],
  })
).module;
ui.setManagedRoutes(true);

const CSS = ["web-grid.css", "web-end-matter.css"]
  .map((file) =>
    readFileSync(`${root}src/managed/document-web/${file}`, "utf8"),
  )
  .join("\n");

const PATH = ui.managedPath("00000000-0000-4000-8000-0000000000d1");
const END = {
  assets: [
    {
      key: "a",
      title: "Checkout flow",
      facts: ["Diagram", "Publication 3", "Published"],
    },
  ],
  neighbours: {
    folder: "Guides",
    previous: { title: "Alpha", href: "#m/doc/alpha" },
    next: { title: "Gamma", href: "#m/doc/gamma" },
  },
  colophon: "Published 21 November 2026 · Publication 4",
  sectionHref: (section) => ui.toHash({ kind: "doc", path: PATH, section }),
};

function draw(text, end = END, include = false) {
  const body = h(ui.DocumentationMarkdown, {
    text,
    variant: "document",
    extensions: [
      ...ui.bodyExtensionsOf(text, null, { images: null }),
      include
        ? ui.includedWebLayoutExtension(text)
        : ui.webLayoutExtension(text),
    ],
  });
  return renderToStaticMarkup(
    h(ui.WebEndMatterContext.Provider, { value: end }, body),
  );
}

const TEXT = [
  "## Overview {#s-ov}",
  "",
  "A claim.[^a] Another.[^b]",
  "",
  "A plain paragraph.",
  "",
  "A claim again.[^a]",
  "",
  ":::band{tone=dark}",
  "## About {#s-ab}",
  "Legal text.",
  ":::",
  "",
  "[^a]: The first note.",
  "[^b]: The second note, which cites the first.[^a]",
  "",
].join("\n");

/** The prose's blocks in drawing order (a lane group's and its stack's in theirs), named. */
function outline(document) {
  const prose = document.querySelector(
    '[data-slot="documentation-prose"][data-variant="document"]',
  );
  const names = [];
  const visit = (element) => {
    if (
      element.hasAttribute("data-web-lane-group") ||
      element.hasAttribute("data-web-lane-stack")
    ) {
      for (const child of element.children) visit(child);
      return;
    }
    names.push(
      element.getAttribute("data-web-end") ??
        (element.hasAttribute("data-web-footnote-copy")
          ? "copy"
          : element.querySelector('[data-slot="document-footnotes"]')
            ? "notes"
            : element.getAttribute("data-web-block")),
    );
  };
  for (const child of prose.children) visit(child);
  return names;
}

const html = (markup) => `<div data-presentation="web">${markup}</div>`;

test("the end matter comes in the contract's order: notes, assets, the closing band, previous and next, the colophon", () => {
  const { document } = styledAt(CSS, 800, html(draw(TEXT)));
  const order = outline(document);
  const at = (name) => order.indexOf(name);
  assert.ok(at("notes") >= 0, order.join(", "));
  // The closing band (the run of bands ending the text) is drawn after the notes, not before.
  assert.ok(at("band#0") > at("notes"), order.join(", "));
  assert.deepEqual(order.slice(at("notes")), [
    "notes",
    "assets",
    "band#0",
    "neighbours",
    "colophon",
  ]);
  const notes = document.querySelector('[data-slot="document-footnotes"]');
  assert.equal(notes.getAttribute("aria-label"), "Footnotes");
  assert.equal(
    notes.querySelector('[data-slot="atlas-web-end-label"]')?.textContent,
    ui.WEB_END_LABELS.notes,
  );
  // The parts the page adds are no authored blocks: the section menu never finds them.
  for (const part of ["assets", "neighbours", "colophon"]) {
    const element = document.querySelector(`[data-web-end="${part}"]`);
    assert.equal(element.hasAttribute("data-web-block"), false, part);
    assert.equal(element.hasAttribute("data-offset"), false, part);
  }
});

test("assets follow the notes on the text track at every width; previous, next and colophon stay on that track", () => {
  const markup = draw(TEXT);
  for (const [pane, lane] of [
    [800, false],
    [1000, false],
    [1100, false],
    [1600, false],
  ]) {
    const { document, style } = styledAt(CSS, pane, html(markup));
    const assets = document.querySelector('[data-web-end="assets"]');
    const group = assets.closest("[data-web-lane-group]");
    assert.equal(group?.getAttribute("data-web-lane-group"), "footnotes#0");
    const stack = assets.parentElement;
    assert.ok(stack.hasAttribute("data-web-lane-stack"), `${pane}px`);
    const list = document.querySelector('[data-web-block="footnotes#0"]');
    assert.equal(style(list).gridColumn, "body", `${pane}px: the notes`);
    if (lane) {
      assert.equal(style(group).display, "grid", `${pane}px`);
      assert.equal(style(stack).gridColumn, "lane", `${pane}px`);
    } else {
      assert.equal(style(group).display, "contents", `${pane}px`);
      assert.equal(style(assets).gridColumn, "body", `${pane}px`);
    }
    // Contract 4 section 5: "In this order, on the text track with the lane beside it".
    for (const part of ["neighbours", "colophon"])
      assert.equal(
        style(document.querySelector(`[data-web-end="${part}"]`)).gridColumn,
        "body",
        `${pane}px: ${part}`,
      );
  }
  const { document } = styledAt(CSS, 800, html(markup));
  const row = document.querySelector('[data-slot="atlas-web-asset"]');
  assert.equal(
    row.querySelector('[data-field="title"]').textContent,
    "Checkout flow",
  );
  assert.equal(
    row.querySelector('[data-field="facts"]').textContent,
    "Diagram · Publication 3 · Published",
  );
  const nav = document.querySelector('[data-slot="atlas-web-neighbours"]');
  assert.equal(nav.getAttribute("aria-label"), ui.WEB_END_LABELS.neighbours);
  assert.deepEqual(
    Array.from(nav.querySelectorAll("a")).map((a) => [
      a.getAttribute("href"),
      a.textContent,
    ]),
    [
      ["#m/doc/alpha", "Previous in GuidesAlpha"],
      ["#m/doc/gamma", "Next in GuidesGamma"],
    ],
  );
  assert.equal(
    document.querySelector('[data-slot="atlas-web-colophon"]').textContent,
    END.colophon,
  );
});

// DG-568 contract change: the caption role is 13/18 under the 15/24 body (it was 14/20).
test("the end matter's labels, asset rows, neighbour labels and colophon are the caption role, 13/18 (contract 1 section 3, DG-568)", () => {
  const markup = draw(TEXT);
  for (const pane of [390, 800, 1600]) {
    const { document, style } = styledAt(CSS, pane, html(markup));
    const parts = [
      ...document.querySelectorAll(
        '[data-slot="atlas-web-end-label"], [data-slot="atlas-web-asset"], [data-slot="atlas-web-neighbour"] [data-field="label"], [data-slot="atlas-web-colophon"]',
      ),
    ];
    // Two labels (notes, assets), one asset row, two neighbour labels, the colophon.
    assert.equal(parts.length, 6, `${pane}px`);
    for (const part of parts)
      assert.deepEqual(
        [style(part).fontSize, style(part).lineHeight],
        ["0.8125rem", "1.125rem"],
        `${pane}px: ${part.getAttribute("data-slot")} "${part.textContent}"`,
      );
  }
});

test("a part not known yet and never drawn before holds nothing and takes no space (contract 2 section 3)", () => {
  const pending = {
    place: PATH,
    assets: undefined,
    neighbours: undefined,
    colophon: undefined,
    sectionHref: null,
  };
  for (const pane of [390, 1600]) {
    const { document, style } = styledAt(CSS, pane, html(draw(TEXT, pending)));
    for (const part of ["assets", "neighbours", "colophon"]) {
      const element = document.querySelector(`[data-web-end="${part}"]`);
      const held = element.querySelector(":scope > [data-web-end-held]");
      assert.equal(held?.getAttribute("data-web-end-held"), "", part);
      assert.equal(held.innerHTML, "", `${part}: nothing drawn yet`);
      assert.equal(held.getAttribute("style"), null, `${part}: no height`);
      assert.equal(
        style(element).getPropertyValue("--atlas-space-before").trim(),
        "0px",
        `${pane}px: ${part} takes no space`,
      );
    }
    // The notes come with the text: drawn from the first paint.
    assert.ok(document.querySelector("[data-web-notes]"));
  }
});

test("a part with nothing to say draws no box; a text without notes keeps its assets on the text track", () => {
  const text = "One paragraph.\n";
  const { document, style } = styledAt(
    CSS,
    1600,
    html(
      draw(text, {
        assets: [],
        neighbours: null,
        colophon: null,
        sectionHref: null,
      }),
    ),
  );
  for (const part of ["assets", "neighbours", "colophon"]) {
    const element = document.querySelector(`[data-web-end="${part}"]`);
    assert.equal(element.innerHTML, "", part);
    assert.equal(style(element).display, "none", part);
  }
  const assets = document.querySelector('[data-web-end="assets"]');
  assert.equal(assets.closest("[data-web-lane-group]"), null);
});

test("each footnote is copied beside the block that first refers to it, through the lane groups, and drawn only where the frame has a lane", () => {
  const markup = draw(TEXT);
  // Every id once: the copies carry none, and the reference inside a note is a plain number.
  for (const id of markup.match(/ id="[^"]+"/g) ?? [])
    assert.equal(markup.split(id).length - 1, 1, id);
  for (const [pane, lane] of [
    [800, false],
    [1000, false],
    [1100, false],
    [1600, false],
  ]) {
    const { document, style } = styledAt(CSS, pane, html(markup));
    const copies = Array.from(
      document.querySelectorAll("[data-web-footnote-copy]"),
    );
    // One copy for the block that refers to notes 1 and 2 first; none for "A claim again".
    assert.equal(copies.length, 1, `${pane}px`);
    const [copy] = copies;
    assert.equal(copy.getAttribute("aria-hidden"), "true");
    assert.equal(copy.hasAttribute("data-web-block"), false);
    assert.equal(copy.hasAttribute("data-offset"), false);
    assert.deepEqual(
      Array.from(copy.querySelectorAll("[data-footnote-copy]")).map((li) => [
        li.getAttribute("value"),
        li.textContent,
      ]),
      [
        ["1", "The first note."],
        ["2", "The second note, which cites the first.1"],
      ],
    );
    const group = copy.closest("[data-web-lane-group]");
    assert.equal(group?.getAttribute("data-web-lane-group"), "paragraph#0");
    assert.ok(copy.parentElement.hasAttribute("data-web-lane-stack"));
    assert.equal(
      style(copy).display,
      lane ? "block" : "none",
      `${pane}px: the copy`,
    );
    // The list at the end is drawn at every width, on the text track, in no lane stack (the
    // assets beside it make it a group's anchor).
    const list = document.querySelector('[data-web-block="footnotes#0"]');
    assert.equal(list.closest("[data-web-lane-stack]"), null, `${pane}px`);
    assert.notEqual(style(list).display, "none", `${pane}px`);
    assert.equal(style(list).gridColumn, "body", `${pane}px`);
    assert.equal(
      list.querySelectorAll('[data-slot="document-footnote-item"]').length,
      2,
    );
  }
});

test("a reference opens its note in a popover and keeps the list link and the address", () => {
  const { document } = styledAt(CSS, 800, html(draw(TEXT)));
  const refs = Array.from(
    document.querySelectorAll('sup[data-slot="document-footnote-ref"] a'),
  ).filter((a) => !a.closest('[data-slot="document-footnotes"]'));
  // The body's three references (the second note's own reference to the first is the list's,
  // and in the note's copy it is a plain number, no link).
  assert.equal(refs.length, 3);
  assert.deepEqual(
    refs.map((a) => a.id.replace(/^fnref-[a-z0-9]+-/, "")),
    ["1", "2", "1-3"],
  );
  for (const a of refs) {
    assert.equal(a.getAttribute("aria-haspopup"), "dialog");
    assert.equal(a.getAttribute("aria-expanded"), "false");
    assert.equal(a.getAttribute("aria-label"), `Footnote ${a.textContent}`);
    // The link still names the note in the list, which stands at every width.
    assert.ok(document.getElementById(a.getAttribute("href").slice(1)));
  }
  // The popover is drawn only once it opens; the page holds no second copy of the note.
  assert.equal(
    document.querySelector('[data-slot="atlas-web-footnote-popover"]'),
    null,
  );
});

test("a heading has a section link that copies the page's address at the section, keyboard reachable", () => {
  const { document } = styledAt(CSS, 1600, html(draw(TEXT)));
  const heading = document.querySelector('[data-web-block="heading s-ov"]');
  const anchor = heading.querySelector(":scope > a[data-web-heading-anchor]");
  assert.ok(anchor, "the section link");
  assert.equal(
    anchor.getAttribute("href"),
    ui.toHash({ kind: "doc", path: PATH, section: "s-ov" }),
  );
  assert.equal(
    anchor.getAttribute("aria-label"),
    ui.WEB_END_LABELS.copyLink("Overview"),
  );
  // A link outside the heading: its text and accessible name stay the heading's own.
  assert.equal(heading.querySelector("h3").textContent, "Overview");
  assert.equal(anchor.getAttribute("tabindex"), null);
  // Without a page to link to, no link.
  const bare = styledAt(
    CSS,
    1600,
    html(draw(TEXT, { ...END, sectionHref: null })),
  ).document;
  assert.equal(bare.querySelector("[data-web-heading-anchor]"), null);
});

test("the section link is hidden until the heading is hovered or the link is focused, and fades only without reduced motion", () => {
  const { document, style } = styledAt(CSS, 1600, html(draw(TEXT)));
  const anchor = document.querySelector("[data-web-heading-anchor]");
  assert.equal(style(anchor).opacity, "0");
  assert.equal(style(anchor).position, "absolute");
  assert.match(
    CSS,
    /\[data-web-block\]:hover\s*> \[data-web-heading-anchor\],\s*\[data-presentation="web"\] \[data-web-heading-anchor\]:focus-visible/,
  );
  assert.match(
    CSS,
    /@media \(prefers-reduced-motion: no-preference\) \{\s*\[data-presentation="web"\] \[data-web-heading-anchor\] \{\s*transition/,
  );
});

test("an include draws no end matter and no section links; its notes stay listed at its end", () => {
  const markup = draw(TEXT, END, true);
  assert.doesNotMatch(markup, /data-web-end=/);
  assert.doesNotMatch(markup, /data-web-heading-anchor/);
  assert.match(markup, /data-slot="document-footnotes"/);
  assert.doesNotMatch(markup, /data-slot="atlas-web-end-label"/);
});

test("the assets are one row per resolved document, in text order, with title, kind, publication and state", () => {
  const target = (documentId, extra = {}) => ({
    documentId,
    kind: "diagram",
    title: `T ${documentId}`,
    revisionId: "r",
    publicationId: null,
    ...extra,
  });
  const rows = ui.endAssets([
    { status: "published", target: target("a", { publicationNumber: 2 }) },
    { status: "draft", target: target("b", { kind: "doc" }) },
    { status: "published", target: target("a", { publicationNumber: 2 }) },
    { status: "restricted" },
    {
      status: "published",
      target: target("c", { changedSinceApproval: true }),
    },
    { status: "withdrawn", target: target("d") },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.title, r.facts.join(" · ")]),
    [
      ["T a", "Diagram · Publication 2 · Published"],
      ["T b", "Document · Draft, only you see this"],
      ["T c", "Diagram · Published · Changed since approval"],
      ["T d", "Diagram · Withdrawn"],
    ],
  );
  assert.equal(ui.endAssets(null), null);
});

// DG-378 review: the assets part holds its place while the references read is on its way, and
// lets go of it once the read answered, with embeds or not, or failed.
test("the assets hold their place only while the references read is on its way", () => {
  assert.equal(ui.endAssetsFacts(null, false), undefined, "loading");
  assert.equal(ui.endAssetsFacts(null, true), null, "the read failed");
  assert.deepEqual(ui.endAssetsFacts({ embeds: [] }, true), []);
  const embeds = [
    {
      status: "published",
      target: {
        documentId: "a",
        kind: "diagram",
        title: "A",
        revisionId: "r",
        publicationId: null,
      },
    },
  ];
  assert.deepEqual(ui.endAssetsFacts({ embeds }, true), ui.endAssets(embeds));
});

test("previous and next are the folder's Markdown documents around this one, in the folder's order", () => {
  const doc = (id, title, kind = "doc") => ({ id, title, kind });
  const docs = [
    doc("10", "Item 10"),
    doc("2", "Item 2"),
    doc("d", "A diagram", "diagram"),
    doc("1", "item 1"),
    doc("2", "Item 2"),
  ];
  const { previous, next } = ui.endNeighbours("2", docs, undefined);
  assert.deepEqual(previous, {
    title: "item 1",
    href: ui.toHash({ kind: "doc", path: ui.managedPath("1") }),
  });
  assert.deepEqual(next, {
    title: "Item 10",
    href: ui.toHash({ kind: "doc", path: ui.managedPath("10") }),
  });
  assert.deepEqual(ui.endNeighbours("1", docs, undefined).previous, null);
  assert.deepEqual(ui.endNeighbours("x", docs, undefined), {
    previous: null,
    next: null,
  });
});

// RS-33 contract 2 section 3: "on a second visit the scroll height does not change after first
// paint". Previous and next stay not known (undefined, the part holds its remembered place) until
// both the folder's listing and the folder (its name, its order) have come; only then is a folder
// with nothing around the page null.
test("previous and next stay not known until both the folder's listing and the folder have come", () => {
  const listing = {
    items: [
      { id: "1", title: "One", kind: "doc" },
      { id: "2", title: "Two", kind: "doc" },
    ],
  };
  const folder = { name: "Guides" };
  assert.equal(ui.endNeighbourFacts("1", null, listing, folder), null);
  assert.equal(ui.endNeighbourFacts("1", "f", undefined, folder), undefined);
  assert.equal(ui.endNeighbourFacts("1", "f", listing, undefined), undefined);
  assert.equal(ui.endNeighbourFacts("1", "f", { items: [] }, folder), null);
  // The first page being (re)read: the store empties the listing meanwhile (`loadDocuments`).
  assert.equal(
    ui.endNeighbourFacts("1", "f", { status: "loading", items: [] }, folder),
    undefined,
  );
  assert.equal(
    ui.endNeighbourFacts("1", "f", { status: "error", items: [] }, folder),
    null,
  );
  // DG-378 review: a listing that failed before the folder came never comes; nothing to hold.
  assert.equal(
    ui.endNeighbourFacts("1", "f", { status: "error", items: [] }, undefined),
    null,
  );
  assert.deepEqual(ui.endNeighbourFacts("1", "f", listing, folder), {
    folder: "Guides",
    previous: null,
    next: {
      title: "Two",
      href: ui.toHash({ kind: "doc", path: ui.managedPath("2") }),
    },
  });
});
