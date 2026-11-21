/**
 * DG-159: the preview draws the structure directives the grammar knows: `::pagebreak` as a
 * labelled rule that prints as a page break, `:::columns{ratio}` as a grid of its `:::column`
 * cells with the written ratio (equal when none), nested per the Atlas grammar (three colons
 * everywhere), and the body model lists them without making them embeds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The active pack's illustration icon set (`icons.sets[].illustration`), whose names an icon
// attribute takes.
const ICON_SET = loadOrganizationPack({ root }).manifest.icons.sets.find(
  (set) => set.illustration,
)?.name;
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const TEXT = [
  "# Title {#s-1}",
  "",
  "Intro.",
  "",
  "::pagebreak",
  "",
  ':::columns{ratio="1:2"}',
  ":::column",
  "Left cell.",
  ":::",
  ":::column",
  "Right cell with *emphasis*.",
  ":::",
  ":::",
  "",
  ":::columns",
  ":::column",
  "A",
  ":::",
  ":::column",
  "B",
  ":::",
  ":::column",
  "C",
  ":::",
  ":::",
  "",
].join("\n");

test("the body model lists page breaks, grids and columns as structure, not embeds", async () => {
  const { documentBodyModel } = await load("src/managed/document-embeds.ts");
  const model = documentBodyModel(TEXT, null);
  assert.equal(model.embeds.length, 0);
  assert.deepEqual(
    [...model.structure.values()].map((b) => b.name),
    [
      "pagebreak",
      "columns",
      "column",
      "column",
      "columns",
      "column",
      "column",
      "column",
    ],
  );
  assert.equal(
    model.structure.get(TEXT.indexOf(":::columns")).attributes.ratio,
    "1:2",
  );
  // Every grid and column is a container with an end the grammar closed.
  assert.equal(model.containerEnds.size, 7);
});

test("the preview draws the page break and the grids with their ratios", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const markup = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text: TEXT,
      extensions: bodyExtensionsOf(TEXT, null, { images: null }),
    }),
  );
  assert.match(markup, /data-slot="atlas-pagebreak"/);
  assert.match(markup, /aria-label="Page break"/);
  const grids = markup.match(/data-slot="atlas-columns"[^>]*/g) ?? [];
  assert.equal(grids.length, 2);
  assert.match(
    grids[0],
    /grid-template-columns:minmax\(0, 1fr\) minmax\(0, 2fr\)/,
  );
  assert.match(grids[1], /minmax\(0, 1fr\) minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  assert.equal((markup.match(/data-slot="atlas-column"/g) ?? []).length, 5);
  assert.match(markup, /Left cell\./);
  assert.match(markup, /<em[^>]*>emphasis<\/em>/);
  // No closing-fence text leaks into the page.
  assert.doesNotMatch(markup, />:::</);
});

test("owner 2026-10-19: a grid with divider=true is marked for the line between its columns", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const draw = (text) =>
    renderToStaticMarkup(
      h(DocumentationMarkdown, {
        text,
        extensions: bodyExtensionsOf(text, null, { images: null }),
      }),
    );
  const body = ":::column\nA\n:::\n:::column\nB\n:::\n:::\n";
  const lined = draw(`:::columns{ratio="1:2" divider="true"}\n${body}`);
  const grid = lined.match(/<div[^>]*data-slot="atlas-columns"[^>]*>/)?.[0];
  assert.ok(grid, lined);
  assert.match(grid, /data-divider="true"/);
  assert.match(grid, /minmax\(0, 1fr\) minmax\(0, 2fr\)/);
  // The line is drawn between cells that are the grid's own children (src/index.css).
  assert.match(
    lined,
    /data-slot="atlas-columns"[^>]*><div data-slot="atlas-column"[^>]*>(?:(?!data-slot="atlas-column").)*<\/div><div data-slot="atlas-column"/s,
  );
  for (const text of [
    `:::columns\n${body}`,
    `:::columns{divider="false"}\n${body}`,
  ])
    assert.doesNotMatch(draw(text), /data-divider/, text);
  // The stylesheet draws the mark as a printable border: vertical, horizontal on a phone.
  const css = readFileSync(`${root}src/index.css`, "utf8");
  const rules = css.slice(css.indexOf('[data-divider="true"]'));
  assert.match(rules, /\+ \[data-slot="atlas-column"\]::before/);
  assert.match(rules, /border-left: 1px solid var\(--border\)/);
  assert.match(
    rules,
    /@media \(max-width: 40rem\)[^@]*border-top: 1px solid var\(--border\)/,
  );
});

test("DG-167: a whitepaper block inside a column draws inside that column", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const text = `:::columns\n:::column\n:::callout{icon="${ICON_SET}/ai"}\nInside.\n:::\n:::\n:::column\nRight.\n:::\n:::\n`;
  const markup = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      extensions: bodyExtensionsOf(text, null, { images: null }),
    }),
  );
  assert.match(
    markup,
    /data-slot="atlas-column"[^>]*>(?:(?!data-slot="atlas-column").)*data-slot="atlas-callout"(?:(?!data-slot="atlas-column").)*Inside\./s,
  );
  assert.doesNotMatch(markup, />:::</);
});

test("DG-161: a framed picture and a framed figure draw their crop, width and alignment", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { frameStyles, framingOf, framingAttributes } = await load(
    "src/managed/figures/framing.ts",
  );
  const id = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const text = `::image{src="asset:${id}" alt="Shot" width="60%" align="center" crop="0.1,0,0.5,0.6" caption="A caption"}\n`;
  const markup = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      extensions: bodyExtensionsOf(text, null, {
        images: { kind: "document" },
      }),
    }),
  );
  assert.match(
    markup,
    /data-slot="framed-picture"[^>]*data-align="center"[^>]*data-cropped="true"/,
  );
  assert.match(markup, /width:60%/);
  assert.match(markup, /margin-inline:auto/);
  assert.match(markup, /translate\(-10(?:\.0000)?%, ?-0(?:\.0000)?%\)/);
  assert.match(markup, /width:200(?:\.0000)?%/, "the picture is scaled by 1/w");
  assert.match(markup, new RegExp(`/api/v1/assets/${id}/content`));
  assert.match(markup, /A caption/);
  // The model round-trips: attributes → framing → attributes.
  const framing = framingOf({
    width: "60%",
    align: "center",
    crop: "0.1,0,0.5,0.6",
  });
  assert.deepEqual(framingAttributes(framing), {
    width: "60%",
    align: "center",
    crop: "0.1,0,0.5,0.6",
  });
  assert.deepEqual(
    framingAttributes(framingOf({ crop: "0,0,1,1", align: "left" })),
    {},
  );
  const styles = frameStyles(framing, 2);
  assert.equal(styles.window.aspectRatio, String((0.5 / 0.6) * 2));
});

test("DG-161 (owner decision 2026-10-27): a width in pixels is drawn at most as wide as the text", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { frameStyles, framingOf } = await load(
    "src/managed/figures/framing.ts",
  );
  const pixels = frameStyles(framingOf({ width: "1200px", align: "center" }));
  assert.equal(pixels.box.width, "1200px");
  assert.equal(pixels.box.maxWidth, "100%");
  // A percent is a share of the text already; it gets no cap of its own.
  const percent = frameStyles(framingOf({ width: "60%" }));
  assert.equal(percent.box.width, "60%");
  assert.equal(percent.box.maxWidth, undefined);
  const id = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const text = `::image{src="asset:${id}" alt="Shot" width="1200px" crop="0,0,0.5,0.5"}\n`;
  const markup = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      extensions: bodyExtensionsOf(text, null, {
        images: { kind: "document" },
      }),
    }),
  );
  assert.match(markup, /width:1200px;max-width:100%/);
});

test("GitHub #20: a picture at its own width, centred or at the right, fits its box and stands on that side", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { frameStyles, framingOf } = await load(
    "src/managed/figures/framing.ts",
  );
  const own = { ownSize: true };
  assert.deepEqual(frameStyles(framingOf({ align: "center" }), null, own).box, {
    width: "fit-content",
    maxWidth: "100%",
    alignItems: "center",
    marginInline: "auto",
  });
  assert.deepEqual(frameStyles(framingOf({ align: "right" }), null, own).box, {
    width: "fit-content",
    maxWidth: "100%",
    alignItems: "flex-end",
    marginInlineStart: "auto",
  });
  // At the left, with a width, cropped (its window takes the text's width) or holding other
  // content (a chart, a story), the box is drawn as before.
  assert.deepEqual(frameStyles(framingOf({}), null, own).box, {});
  assert.deepEqual(
    frameStyles(framingOf({ align: "center", width: "60%" }), null, own).box,
    { width: "60%", marginInline: "auto" },
  );
  assert.deepEqual(
    frameStyles(framingOf({ align: "center", crop: "0,0,0.5,0.5" }), null, own)
      .box,
    { marginInline: "auto" },
  );
  assert.deepEqual(frameStyles(framingOf({ align: "center" })).box, {
    marginInline: "auto",
  });
  // The reader's page draws it so (the editor and the published view draw the same picture).
  const id = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const text = `::image{src="asset:${id}" alt="Shot" align="center"}\n`;
  const markup = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      extensions: bodyExtensionsOf(text, null, {
        images: { kind: "document" },
      }),
    }),
  );
  assert.match(
    markup,
    /width:fit-content;max-width:100%;align-items:center;margin-inline:auto/,
  );
});

test("GitHub #20: alignment shows only on a picture drawn narrower than the text", async () => {
  const { alignmentShows } = await load("src/managed/figures/framing.ts");
  const text = 700;
  assert.equal(alignmentShows({ width: "60%" }, { own: 1400, text }), true);
  assert.equal(alignmentShows({ width: "100%" }, { own: 340, text }), false);
  assert.equal(alignmentShows({ width: "480px" }, { text }), true);
  assert.equal(alignmentShows({ width: "800px" }, { text }), false);
  assert.equal(alignmentShows({ width: "700px" }, { text }), false);
  assert.equal(alignmentShows({}, { own: 340, text }), true);
  assert.equal(alignmentShows({}, { own: 1400, text }), false);
  assert.equal(
    alignmentShows(
      { crop: { x: 0, y: 0, w: 0.5, h: 0.5 } },
      { own: 340, text },
    ),
    false,
    "a cropped picture at its own width fills the text",
  );
  // A size the page cannot tell turns nothing off.
  assert.equal(alignmentShows({}, { own: null, text }), true);
  assert.equal(alignmentShows({}, { own: 1400, text: null }), true);
  assert.equal(alignmentShows({ width: "800px" }, {}), true);
});

test("DG-177: a picture shows its own title and description above it and its caption below", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const id = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const draw = (text) =>
    renderToStaticMarkup(
      h(DocumentationMarkdown, {
        text,
        extensions: bodyExtensionsOf(text, null, {
          images: { kind: "document" },
        }),
      }),
    );
  const markup = draw(
    `::image{src="asset:${id}" alt="Shot" title="Login screen" description="What a person sees first" caption="Footer text"}\n`,
  );
  assert.match(
    markup,
    /data-slot="reference-heading".*data-slot="reference-title"[^>]*>Login screen<.*data-slot="reference-description"[^>]*>What a person sees first<.*data-slot="framed-picture-window".*data-slot="reference-footer"[^>]*>Footer text</s,
    "title and description stand above the picture, the footer below it",
  );
  const plain = draw(`::image{src="asset:${id}" alt="Shot"}\n`);
  assert.doesNotMatch(plain, /reference-heading|reference-footer|figcaption/);
});

test("owner request 2026-10-19: a picture's shape is drawn, filled or whole, in the page; a crop's own shape wins", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { frameStyles, framingOf, framingAttributes } = await load(
    "src/managed/figures/framing.ts",
  );
  const id = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";
  const draw = (text) =>
    renderToStaticMarkup(
      h(DocumentationMarkdown, {
        text,
        extensions: bodyExtensionsOf(text, null, {
          images: { kind: "document" },
        }),
      }),
    );
  // Full width at 16:9: the picture fills the width and is cut to the shape.
  const filled = draw(
    `::image{src="asset:${id}" alt="Shot" align="full" aspect="16:9"}\n`,
  );
  assert.match(
    filled,
    /data-slot="framed-picture"[^>]*data-aspect="16:9"[^>]*data-fit="cover"/,
  );
  assert.match(filled, /style="width:100%"/);
  assert.match(
    filled,
    /<img[^>]*class="[^"]*\bw-full\b[^"]*"[^>]*style="aspect-ratio:16 \/ 9;object-fit:cover[;"]/,
  );
  // Shown whole, at the picture's own width.
  const whole = draw(
    `::image{src="asset:${id}" alt="Shot" aspect="1:1" fit="contain"}\n`,
  );
  assert.match(whole, /data-aspect="1:1"[^>]*data-fit="contain"/);
  assert.match(
    whole,
    /<img[^>]*class="[^"]*\bw-auto\b[^"]*"[^>]*style="aspect-ratio:1 \/ 1;object-fit:contain[;"]/,
  );
  // No shape: nothing changes.
  const plain = draw(`::image{src="asset:${id}" alt="Shot"}\n`);
  assert.doesNotMatch(plain, /data-aspect|data-fit|aspect-ratio|object-fit/);
  // The model round-trips, writes nothing for the defaults, and a crop's shape wins.
  assert.deepEqual(
    framingAttributes(framingOf({ aspect: "4:3", fit: "contain" })),
    { aspect: "4:3", fit: "contain" },
  );
  assert.deepEqual(
    framingAttributes(framingOf({ aspect: "4:3", fit: "cover" })),
    { aspect: "4:3" },
  );
  assert.deepEqual(framingAttributes(framingOf({ fit: "contain" })), {});
  assert.deepEqual(framingAttributes(framingOf({ aspect: "5:4" })), {});
  const cropped = framingOf({ crop: "0.1,0,0.5,0.6", aspect: "16:9" });
  assert.equal(cropped.aspect, undefined);
  assert.deepEqual(framingAttributes(cropped), { crop: "0.1,0,0.5,0.6" });
  assert.deepEqual(
    framingAttributes({
      align: "left",
      crop: { x: 0, y: 0, w: 0.5, h: 0.5 },
      aspect: "1:1",
    }),
    { crop: "0,0,0.5,0.5" },
  );
  assert.deepEqual(frameStyles(framingOf({ aspect: "3:4" })).picture, {
    aspectRatio: "3 / 4",
    objectFit: "cover",
  });
});

test("owner 2026-10-21: the editor draws a page break's mark, the continuous views a green line, the paged view nothing", async () => {
  const { JSDOM } = await import("jsdom");
  // The app's page-break rules (top-level rules of `src/index.css` naming the mark; a long
  // selector may run over two lines).
  const app = readFileSync(`${root}src/index.css`, "utf8");
  const appRules = [
    ...app.matchAll(/^\[data-slot[^{]*atlas-pagebreak"\][^{]*\{[^}]*\}/gm),
  ].map((match) => match[0]);
  assert.ok(appRules.length > 0, "index.css styles the page-break mark");
  // The paged view: Paged.js puts the print stylesheet into the head, after the app's styles.
  const print = readFileSync(
    `${root}src/managed/document-export/print.css`,
    "utf8",
  );
  const mark =
    '<div data-slot="atlas-pagebreak" class="flex"><span class="rule"></span><span class="label">Page break</span></div>';
  const dom = new JSDOM(`<!doctype html><html><head>
    <style>${appRules.join("\n")}</style>
    <style data-pagedjs-inserted-styles="true">${print}</style>
    </head><body>
    <div data-slot="markdown-document-workspace" data-mode="edit">
      <div data-slot="markdown-visual"><div class="ProseMirror" id="editor">${mark}</div></div>
      <div data-slot="markdown-preview" id="preview">${mark}</div>
    </div>
    <div data-slot="markdown-document-workspace" data-mode="view">
      <div data-slot="markdown-preview" id="reading">${mark}</div>
    </div>
    <div data-slot="markdown-document-workspace" data-mode="edit">
      <div data-slot="markdown-visual"><div class="ProseMirror" id="web-editor">${mark}</div></div>
      <div data-slot="markdown-preview" data-presentation="web" id="web-preview">${mark}</div>
    </div>
    <div data-slot="markdown-document-workspace" data-mode="view">
      <div data-slot="markdown-preview" data-presentation="web" id="web">${mark}</div>
    </div>
    <div data-slot="document-print-surface" id="surface">${mark}</div>
    </body></html>`);
  const style = (id, part = "") =>
    dom.window.getComputedStyle(
      dom.window.document.querySelector(
        `#${id} [data-slot="atlas-pagebreak"]${part}`,
      ),
    );
  assert.equal(style("editor").display, "flex", "the editor draws the mark");
  assert.notEqual(style("editor", " .label").display, "none");
  assert.notEqual(style("editor").borderTopStyle, "solid", "and no line");
  // Owner request 2026-10-21: the continuous views draw a plain line in the
  // brand green, with space above and below, and no label.
  for (const id of ["preview", "reading"]) {
    assert.equal(style(id).display, "block", id);
    assert.equal(style(id).borderTopStyle, "solid", id);
    assert.equal(style(id).borderTopWidth, "2px", id);
    assert.equal(style(id).borderTopColor, "var(--primary)", id);
    assert.equal(style(id).marginTop, "2.5rem", id);
    assert.equal(style(id).marginBottom, "2.5rem", id);
    assert.equal(style(id, " .label").display, "none", id);
  }
  // RS-33 D10 (owner 2026-11-21): the Web presentation draws nothing for a page break, beside
  // the editor and in the reading view; the editor beside it keeps its mark.
  for (const id of ["web-preview", "web"])
    assert.equal(style(id).display, "none", `${id} draws no page break`);
  assert.equal(
    style("web-editor").display,
    "flex",
    "the editor keeps the mark",
  );
  assert.notEqual(style("web-editor", " .label").display, "none");
  assert.equal(style("surface").display, "none", "the print surface does not");
  dom.window.close();
});

test("owner report 2026-10-21: a code block's long line wraps in the views, the paged view and the editor", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const text =
    '```json\n{ "measures": [{ "expression": "Avg([fare_amount])" }] }\n```\n';
  const markup = renderToStaticMarkup(h(DocumentationMarkdown, { text }));
  const pre = markup.match(/<pre[^>]*>/)?.[0] ?? "";
  assert.match(pre, /data-slot="documentation-code"/);
  assert.match(pre, /\bwhitespace-pre-wrap\b/, "its lines wrap");
  assert.match(pre, /\[overflow-wrap:anywhere\]/, "a long word breaks");
  assert.doesNotMatch(pre, /overflow-x-auto/, "it never scrolls sideways");
  const editor = readFileSync(
    `${root}src/document-editor/visual-editor.css`,
    "utf8",
  );
  const rule =
    editor.match(/\.ProseMirror pre \{[^}]*\}/)?.[0] ?? "no editor rule";
  assert.match(rule, /white-space: pre-wrap;/);
  assert.match(rule, /overflow-wrap: anywhere;/);
  assert.doesNotMatch(rule, /overflow-x: auto/);
});

test("owner request 2026-10-21: a document's heading levels differ in size and sit closer to their text than to the text before", async () => {
  const { JSDOM } = await import("jsdom");
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const text =
    "Intro.\n\n# One\n\nText.\n\n## Two\n\nText.\n\n### Three\n\nText.\n\n#### Four\n\nText.\n";
  const app = readFileSync(`${root}src/index.css`, "utf8");
  const appRules = [
    ...app.matchAll(/^\[data-slot="documentation-prose"\][^{]*\{[^}]*\}/gm),
  ].map((match) => match[0]);
  const editor = readFileSync(
    `${root}src/document-editor/visual-editor.css`,
    "utf8",
  );
  const editorRules = [
    ...editor.matchAll(
      /^\.atlas-visual-editor-host \.ProseMirror[^{]*\{[^}]*\}/gm,
    ),
  ].map((match) => match[0]);
  const draw = (variant) =>
    renderToStaticMarkup(h(DocumentationMarkdown, { text, variant }));
  const dom = new JSDOM(`<!doctype html><html><head>
    <style>${appRules.join("\n")}</style>
    <style>${editorRules.join("\n")}</style>
    </head><body>
    <div id="document">${draw("document")}</div>
    <div id="panel">${draw(undefined)}</div>
    <div class="atlas-visual-editor-host"><div class="ProseMirror" id="editor">
      <p>Intro.</p><h1>One</h1><p>Text.</p><h2>Two</h2><p>Text.</p>
      <h3>Three</h3><p>Text.</p><h4>Four</h4><p>Text.</p>
    </div></div>
    </body></html>`);
  const rem = (value) => {
    if (value === "" || value === "0" || value === "0px") return 0;
    const match = /^(-?[0-9.]+)rem$/.exec(value);
    assert.ok(match, `a rem length, not "${value}"`);
    return Number(match[1]);
  };
  const style = (selector) =>
    dom.window.getComputedStyle(dom.window.document.querySelector(selector));
  // The document column has a 1rem gap; the editor none (`> * + *` spaces it).
  const levels = (id, tags, gap) =>
    tags.map((tag) => {
      const heading = style(
        `#${id} > ${id === "editor" ? "" : "div > "}${tag}`,
      );
      const after = style(
        `#${id} > ${id === "editor" ? "" : "div > "}${tag} + *`,
      );
      return {
        size: rem(heading.fontSize),
        above: gap + rem(heading.marginTop),
        below:
          gap +
          rem(heading.marginBottom) +
          (id === "editor" ? rem(after.marginTop) : 0),
      };
    });
  const document = levels("document", ["h3", "h4", "h5", "h6"], 1);
  for (let level = 0; level < document.length; level++) {
    const { size, above, below } = document[level];
    assert.ok(above > below, `level ${level + 1}: more space above than below`);
    if (level === 0) continue;
    assert.ok(size < document[level - 1].size, `level ${level + 1} is smaller`);
    assert.ok(above < document[level - 1].above, `and has less space above`);
  }
  assert.ok(document[3].size > 0.875, "the fourth level is above body size");
  // The editor draws `#` as h1: the same sizes and the same space.
  assert.deepEqual(levels("editor", ["h1", "h2", "h3", "h4"], 0), document);
  // Documentation beside a diagram keeps the design system's own headings.
  assert.notEqual(
    style("#panel > div > h3").fontSize,
    style("#document > div > h3").fontSize,
  );
  dom.window.close();
});
