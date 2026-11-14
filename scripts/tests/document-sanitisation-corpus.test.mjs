/**
 * DG-139 step 8: the sanitisation corpus of the document preview pipeline.
 *
 * Hostile document text (raw HTML, script-bearing links in every Markdown form, directive
 * attribute injection, `asset:` destination tricks), hostile server answers (embed titles) and
 * hostile referenced parts (an included documentation, a story's step text, an element's card, a
 * catalog entry) are rendered through the same body extensions the document page and the
 * publication page use (`createBodyExtensions`, which `useBodyExtensions` wraps), through the
 * revision preview's and a proposal review's extensions, and through the catalog card. The
 * markup must hold only the elements and attributes of `ALLOW` below (derived from the renderer
 * and the components it draws), no event handler or inline style outside `STYLE`, and only the
 * link and image addresses of `HREF` and `SRC`. The source editor's title decorations are checked
 * as Monaco receives them: plain text in `after.content`, nothing that Monaco renders as markup.
 *
 * The markup is React's server rendering, which escapes every `<`, `>`, `&`, `"` and `'` in text
 * and attribute values, so a small tokenizer reads it exactly; the test also checks that no `<`
 * or `>` is left outside a tag, so nothing can hide from it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
// One module graph for the body extensions, the part reader and the figure renderer.
const M = await load("scripts/tests/helpers/document-cards-entry.ts");
const { parseDocumentReferences } = await load(
  "src/managed/document-embeds.ts",
);
const { assetImagesExtension } = await load(
  "src/managed/document-asset-images-extension.tsx",
);
const { DOCUMENT_BODY_EXTENSIONS } = await load(
  "src/managed/document-guidance-extension.tsx",
);
const T = await load("src/managed/authoring/title-decorations.ts");
const E = await load("src/managed/authoring/title-decorations-editor.ts");

// ── The allowlist, derived from the renderer ────────────────────────────────────────────────

/**
 * Attributes any allowed element may carry: accessibility, focus, the components' styling and
 * test hooks (`data-*` values the renderer sets, never document text), and React's own ids.
 */
const GLOBAL = [
  "class",
  "role",
  "aria-label",
  "aria-hidden",
  "aria-describedby",
  "aria-busy",
  "tabindex",
  "id",
  "data-slot",
  "data-state",
  "data-part",
  "data-card",
  "data-figure",
  "data-story",
  "data-step",
  "data-variant",
  "data-orientation",
  // DG-161: a framed picture's alignment (an enum) and whether it is cropped ("true").
  "data-align",
  "data-cropped",
  // DG-170: a picture whose address may be a contract SVG is hidden (STYLE `visibility:hidden`)
  // and marked while it is read, so it does not flash before it is drawn inline; value "".
  "data-illustration-pending",
];

/** An `id` (and an ARIA reference to one) is React's `useId`, never document text. */
const REACT_ID = /^_R_[0-9a-zA-Z]+_$/;

/**
 * Element → its own attributes beyond `GLOBAL`. The Markdown renderer
 * (`documentation-markdown.tsx`) draws p, h3–h6, strong, em, del, code, pre, blockquote, ul, ol,
 * li, span, a, br, the separator and the table (in its scroll region); the extensions add the
 * guidance aside with its Lucide icon, the embed groups and badges, the diagram and story
 * figures, the internal mark, the override note's list, the element card (its h2 title) and an
 * attached image; the catalog card adds the catalog mark (a sized span and a monogram svg).
 */
const ALLOW = {
  // A framed picture's figure and crop window carry the framing styles (STYLE).
  div: ["style"],
  p: [],
  span: ["style"],
  h2: [],
  h3: [],
  h4: [],
  h5: [],
  h6: [],
  strong: [],
  em: [],
  del: [],
  code: [],
  pre: [],
  blockquote: [],
  ul: [],
  ol: [],
  li: [],
  br: [],
  a: ["href", "target", "rel"],
  table: [],
  thead: [],
  tbody: [],
  tr: [],
  th: [],
  td: [],
  aside: [],
  figure: ["style"],
  figcaption: [],
  dl: [],
  dt: [],
  dd: [],
  img: ["src", "alt", "loading", "decoding", "width", "height", "style"],
  svg: [
    "xmlns",
    "width",
    "height",
    "viewbox",
    "fill",
    "stroke",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "focusable",
  ],
  path: ["d"],
  text: [
    "x",
    "y",
    "text-anchor",
    "dominant-baseline",
    "font-size",
    "font-weight",
    "fill",
  ],
};

/**
 * Inline style: a figure's reserved or capped height, a mark's size, in whole CSS pixels;
 * and (DG-161) a framed picture's width (`NN%` or `NNNpx`), its placement (`margin-inline`
 * auto) and its crop: the window's proportions and the picture's scale and offset, numbers
 * only; a width in pixels is capped at the text (`max-width:100%`, owner decision 2026-10-27). Every value comes from the grammar's validated attributes, never from free text.
 */
const PCT = String.raw`\d+(?:\.\d+)?%`;
const STYLE = new RegExp(
  "^(?:(?:" +
    [
      String.raw`(?:min-height|max-height|height|width):\d+px`,
      `width:${PCT}`,
      "max-width:none",
      "max-width:100%",
      "height:auto",
      "display:block",
      "overflow:hidden",
      "position:relative",
      String.raw`aspect-ratio:\d+(?:\.\d+)?`,
      String.raw`transform:translate\(-${PCT}, ?-${PCT}\)`,
      "margin-inline(?:-start)?:auto",
      "visibility:hidden",
    ].join("|") +
    ");?)+$",
);

/** Link addresses: web and mail links, in-page anchors and Atlas's own hash routes. */
const HREF = /^(?:https?:\/\/|mailto:|#)/i;

/** Image addresses: an attached image's same-origin content route, or a drawn figure. */
const U = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SRC = new RegExp(
  `^(?:/api/v1/assets/${U}/content(?:\\?revisionId=${U})?` +
    `|/api/v1/(?:publications|proposals)/${U}/assets/${U}/content` +
    `|blob:https://atlas\\.test/${U})$`,
);

/**
 * DG-208: an embed's drawn group names its directive (a lower-case name of the grammar), its
 * offset in the text (a whole number) and the part it draws (a document id), for the read view's
 * comments. Each value is checked by form, so no document text can pass as one.
 */
const EMBED = {
  "data-embed-directive": /^[a-z][a-z-]*$/,
  "data-embed-offset": /^\d+$/,
  "data-embed-document": new RegExp(`^${U}$`),
};

// ── Reading the markup ──────────────────────────────────────────────────────────────────────

const TAG =
  /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[^\s"'<>/=]+(?:="[^"]*")?)*)\s*(\/?)>/g;
const ATTRIBUTE = /\s+([^\s"'<>/=]+)(?:="([^"]*)")?/g;
const ENTITY = {
  amp: "&",
  quot: '"',
  lt: "<",
  gt: ">",
  "#x27": "'",
  "#39": "'",
};
const decode = (value) =>
  value.replace(/&(amp|quot|lt|gt|#x27|#39);/g, (_, name) => ENTITY[name]);

/** Every opening tag of `html` with its attributes (values decoded). */
function tagsOf(html) {
  const tags = [];
  let outside = "";
  let last = 0;
  for (const match of html.matchAll(TAG)) {
    outside += html.slice(last, match.index);
    last = match.index + match[0].length;
    if (match[1]) continue;
    const attributes = [...match[3].matchAll(ATTRIBUTE)].map((a) => [
      a[1].toLowerCase(),
      decode(a[2] ?? ""),
    ]);
    tags.push({ name: match[2].toLowerCase(), attributes });
  }
  outside += html.slice(last);
  assert.doesNotMatch(
    outside,
    /[<>]/,
    "every < and > outside a tag is escaped text",
  );
  return tags;
}

/**
 * React's server rendering hints the browser to preload an eagerly loaded `<img>` with a
 * `<link rel="preload" as="image">` ahead of the markup; the browser's own rendering draws no such
 * element. It is accepted only in exactly that form, for an allowed image address.
 */
function isImagePreload(name, attributes) {
  if (name !== "link") return false;
  const map = Object.fromEntries(attributes);
  return (
    attributes.length === 3 &&
    map.rel === "preload" &&
    map.as === "image" &&
    SRC.test(map.href ?? "")
  );
}

/** The violations of the allowlist in `html`: one line each, empty when there are none. */
function violations(html) {
  const out = [];
  for (const { name, attributes } of tagsOf(html)) {
    if (isImagePreload(name, attributes)) continue;
    const own = ALLOW[name];
    if (!own) {
      out.push(`element <${name}>`);
      continue;
    }
    for (const [attribute, value] of attributes) {
      if (attribute.startsWith("on")) out.push(`<${name} ${attribute}>`);
      else if (Object.hasOwn(EMBED, attribute)) {
        if (!EMBED[attribute].test(value))
          out.push(`<${name} ${attribute}="${value}">`);
      } else if (!GLOBAL.includes(attribute) && !own.includes(attribute))
        out.push(`<${name} ${attribute}="${value}">`);
      else if (attribute === "href" && !HREF.test(value))
        out.push(`<${name} href="${value}">`);
      else if (attribute === "src" && !SRC.test(value))
        out.push(`<${name} src="${value}">`);
      else if (attribute === "style" && !STYLE.test(value))
        out.push(`<${name} style="${value}">`);
      else if (
        (attribute === "id" || attribute === "aria-describedby") &&
        !REACT_ID.test(value)
      )
        out.push(`<${name} ${attribute}="${value}">`);
    }
  }
  return out;
}

const count = (html, pattern) => (html.match(pattern) ?? []).length;

// ── The corpus ──────────────────────────────────────────────────────────────────────────────

import {
  ASSET,
  PART_DOC,
  PART_REV,
  PUBLICATION,
  PROPOSAL,
  SELF_DOC,
  SELF_REV,
  REF,
  FIGURE_URL,
  HOSTILE_TITLE,
  lines,
  BAD_LINKS,
  GOOD_LINKS,
  ASSET_IMAGES,
  ASSET_IMAGE_COUNT,
  DIRECTIVES,
  MARKDOWN,
  BODY,
} from "./helpers/document-sanitisation-texts.mjs";

/** A diagram part whose documentation, story text and element carry the same corpus. */
const indent = (text, by) =>
  text
    .split("\n")
    .map((line) => (line ? `${" ".repeat(by)}${line}` : ""))
    .join("\n");
const PART_YAML = lines(
  'diagram: "1"',
  "title: Part",
  "documentation: |",
  indent(lines("# Included <script>alert(1)</script>", "", MARKDOWN), 2),
  "nodes:",
  "  - id: api",
  "    title: '<img src=x onerror=alert(1)>'",
  "    type: service",
  "    description: '<script>alert(1)</script> [d-js](javascript:alert(1))'",
  "    docs: 'javascript:alert(1)'",
  "    href: 'javascript:alert(1)'",
  "    badges: ['<b>x</b>', '\" onclick=\"alert(1)']",
  "  - id: db",
  "    title: DB",
  "flows:",
  "  - api -> db: writes",
  "story:",
  "  steps:",
  "    - title: '<script>alert(1)</script>'",
  "      id: st-one",
  "      targets: [api]",
  "      text: '<img src=x onerror=alert(1)> [s-js](javascript:alert(1)) [s-ok](https://example.com) [s-ctl](https://x.example/a\u0001b)'",
);

const partSource = { yaml: PART_YAML, files: new Map(), catalog: new Map() };
const PART_CONTENT = M.partContentOf(partSource);
const STORY = M.figureStory(
  M.compileText(PART_YAML, { files: new Map(), catalog: new Map() }),
);
const fakeReader = () => ({
  peek: (part) =>
    part.revisionId === PART_REV && !part.publicationId
      ? PART_CONTENT
      : undefined,
  read: () => new Promise(() => undefined),
});
const fakeRenderer = () => ({
  render: () => new Promise(() => undefined),
  peek: () => ({ url: FIGURE_URL, width: 320, height: 180 }),
  story: () => new Promise(() => undefined),
  peekStory: () => STORY,
  themeOf: () => "light",
  clear: () => undefined,
  size: () => 0,
});

/**
 * The server's answer for every `ws/` directive of `body`, published with the hostile title, put
 * through the client's strict guard as the client does.
 */
function referencesFor(
  body,
  { publicationId = null, status = "published" } = {},
) {
  const parsed = M.parseDocumentBody(body, M.documentBodyStart(body));
  const embeds = [];
  parsed.directives.forEach((directive, index) => {
    if (directive.ref?.form !== "ws") return;
    embeds.push({
      directive: index,
      name: directive.name,
      reference: directive.attributes.ref,
      status,
      ...(status === "restricted"
        ? {}
        : {
            target: {
              documentId: PART_DOC,
              kind: "diagram",
              title: HOSTILE_TITLE,
              revisionId: PART_REV,
              publicationId: null,
              changedSinceApproval: true,
            },
          }),
      ...(directive.container
        ? { override: { sourceChanged: true, basisRevisionId: PART_REV } }
        : {}),
    });
  });
  return parseDocumentReferences({
    view: "live",
    documentId: SELF_DOC,
    revisionId: SELF_REV,
    publicationId,
    changedSinceApproval: 1,
    embeds,
  });
}

function drawWith(text, extensions) {
  M.replacePartReader(fakeReader());
  M.replaceFigureRenderer(fakeRenderer());
  try {
    return renderToStaticMarkup(
      h(M.DocumentationMarkdown, { text, extensions }),
    );
  } finally {
    M.replacePartReader(null);
    M.replaceFigureRenderer(null);
  }
}

/** The document page's and the publication page's preview of `text` with `references`. */
const drawPage = (text, references) =>
  drawWith(text, M.createBodyExtensions()(text, references));

const PAGES = {
  "document page, references loading": () => drawPage(BODY, null),
  "document page": () => drawPage(BODY, referencesFor(BODY)),
  "document page, parts restricted": () =>
    drawPage(BODY, referencesFor(BODY, { status: "restricted" })),
  "publication page": () =>
    drawPage(BODY, referencesFor(BODY, { publicationId: PUBLICATION })),
  "revision preview": () =>
    drawWith(BODY, [
      ...DOCUMENT_BODY_EXTENSIONS,
      M.structureExtension(BODY),
      assetImagesExtension({ kind: "document", revisionId: SELF_REV }),
    ]),
  "proposal review": () =>
    drawWith(BODY, [
      ...DOCUMENT_BODY_EXTENSIONS,
      M.structureExtension(BODY),
      assetImagesExtension({ kind: "proposal", proposalId: PROPOSAL }),
    ]),
  "plain renderer": () => drawWith(BODY, undefined),
};

// ── Tests ───────────────────────────────────────────────────────────────────────────────────

for (const [name, draw] of Object.entries(PAGES)) {
  test(`${name}: only allowlisted elements, attributes and addresses`, () => {
    const html = draw();
    assert.deepEqual(violations(html), []);
    // Every hostile tag of the corpus stays text.
    assert.doesNotMatch(
      html,
      /<(?:script|iframe|object|embed|form|input|style|math|circle|b)[\s>/]/i,
    );
    assert.ok(
      html.includes("&lt;script&gt;alert(&#x27;block&#x27;)&lt;/script&gt;"),
    );
  });
}

test("the document page draws its embeds, figures, cards and parts from the corpus", () => {
  const html = PAGES["document page"]();
  // The corpus reached every extension: figures, a story step, an element card, an included
  // documentation, the override body, the internal block and the guidance.
  assert.match(html, /data-slot="document-figure"/);
  assert.match(html, /data-slot="story-figure-step"/);
  assert.match(html, /data-card="element"/);
  assert.match(html, /data-part="documentation"/);
  assert.match(html, /data-slot="document-figure-caption-override"/);
  assert.match(html, /data-slot="document-internal"/);
  assert.match(html, /data-slot="document-guidance"/);
  assert.match(html, /data-slot="document-override-note"/);
  // The hostile title is text, escaped, wherever it shows (placeholder, alt, label).
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;"));
  // ... and never an attribute: the title's quotes stay inside the attribute value.
  for (const tag of tagsOf(html))
    for (const [attribute] of tag.attributes)
      assert.ok(!attribute.startsWith("on"), `<${tag.name} ${attribute}>`);
});

test("links: only web, mail and anchor addresses become links", () => {
  const html = PAGES["document page"]();
  const anchors = tagsOf(html)
    .filter((tag) => tag.name === "a")
    .map((tag) => Object.fromEntries(tag.attributes).href);
  for (const href of anchors) assert.match(href, HREF);
  for (const label of BAD_LINKS.match(/\[(l|r)-[a-z-]+\]/g)) {
    const word = label.slice(1, -1);
    assert.ok(html.includes(word), `${word} is shown`);
    assert.doesNotMatch(
      html,
      new RegExp(`<a [^>]*>${word}</a>`),
      `${word} is not a link`,
    );
  }
  for (const label of GOOD_LINKS.match(/\[g-[a-z]+\]/g)) {
    const word = label.slice(1, -1);
    assert.match(html, new RegExp(`<a [^>]*>${word}</a>`), `${word} is a link`);
  }
  // A quote in a destination ends no attribute: the space breaks the link, and the address
  // before it is a literal web link.
  assert.ok(html.includes("[q-quote]("));
  assert.doesNotMatch(html, /<a [^>]*>q-quote<\/a>/);
  assert.doesNotMatch(html, /href="[^"]*onmouseover/);
});

test("asset images: only `asset:<lower-case uuid>` draws an image, on the shown route", () => {
  const routes = {
    "document page": `/api/v1/assets/${ASSET}/content`,
    "publication page": `/api/v1/publications/${PUBLICATION}/assets/${ASSET}/content`,
    "revision preview": `/api/v1/assets/${ASSET}/content?revisionId=${SELF_REV}`,
    "proposal review": `/api/v1/proposals/${PROPOSAL}/assets/${ASSET}/content`,
  };
  for (const [page, route] of Object.entries(routes)) {
    const html = PAGES[page]();
    const images = tagsOf(html)
      .filter((tag) => tag.name === "img")
      .map((tag) => Object.fromEntries(tag.attributes))
      .filter((img) => img.src.startsWith("/api/"));
    // The top-level corpus's 4 valid images, the override body's one and the framed `::image`
    // (DG-161; its hostile twin has no `asset:` source and draws nothing).
    assert.equal(images.length, ASSET_IMAGE_COUNT + 2, page);
    const framed = images.filter((img) => img.alt === "framed <b>");
    assert.equal(framed.length, 1, page);
    assert.match(
      framed[0].style ?? "",
      /^display:block;width:200\.0000%/,
      page,
    );
    for (const img of images) {
      assert.equal(img.src, route, page);
      if (img === framed[0]) continue;
      // DG-170: until its type is known the picture is hidden and marked pending; a contract
      // SVG then draws inline in its place (`illustration-asset-image.test.mjs`).
      assert.deepEqual(
        Object.keys(img).sort(),
        [
          "alt",
          "class",
          "data-illustration-pending",
          "decoding",
          "loading",
          "src",
          "style",
        ],
        page,
      );
      assert.equal(img["data-illustration-pending"], "", page);
      assert.equal(img.style, "visibility:hidden", page);
    }
    for (const word of ASSET_IMAGES.match(/!\[x-[a-z0-9-]+\]/g)) {
      const alt = word.slice(2, -1);
      if (alt === "x-ref") continue; // a reference image draws nothing (no alt text either)
      assert.ok(html.includes(alt), `${page}: ${alt} is shown as text`);
    }
  }
  // Before the references arrive, and in the plain renderer, no image is fetched at all.
  for (const page of ["document page, references loading", "plain renderer"]) {
    const html = PAGES[page]();
    assert.equal(count(html, /<img [^>]*src="\/api\//g), 0, page);
  }
});

test("directive attributes never reach an element; captions and heights stay values", () => {
  const html = PAGES["document page"]();
  for (const tag of tagsOf(html))
    for (const [attribute, value] of tag.attributes) {
      assert.ok(!attribute.startsWith("on"), `<${tag.name} ${attribute}>`);
      assert.notEqual(value, "evil", `<${tag.name} ${attribute}="evil">`);
      if (attribute === "style") assert.match(value, STYLE);
    }
  // The decoded caption is an image's text alternative and a caption, escaped.
  assert.ok(
    html.includes(
      'alt="&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;&lt;b&gt;"',
    ),
  );
  // An unknown leaf directive's label is text; `::script` draws nothing.
  assert.ok(html.includes(">label<"));
});

test("an included documentation, a story step and an element card carry the corpus as text", () => {
  const html = PAGES["document page"]();
  const part = html.slice(html.indexOf('data-part="documentation"'));
  // Inline raw HTML is a paragraph of its own text, escaped.
  assert.match(part, /Included <p [^>]*>&lt;script&gt;<\/p>alert\(1\)/);
  // An included documentation draws no attached image: `asset:` is the including document's.
  assert.equal(
    count(part.slice(0, part.indexOf("Open in Atlas")), /<img /g),
    0,
  );
  // The story step's text: its javascript: link stays text, its web link is a link.
  assert.match(html, /<a [^>]*href="https:\/\/example\.com"[^>]*>s-ok<\/a>/);
  assert.doesNotMatch(html, /<a [^>]*>s-js<\/a>/);
  assert.doesNotMatch(html, /<a [^>]*>s-ctl<\/a>/);
  // The element card shows no link for a javascript: `docs` or `href`.
  assert.doesNotMatch(html, /href="javascript:/i);
});

test("the catalog card: hostile catalog text and documentation stay text", () => {
  const item = {
    name: 'aws/<script>alert(1)</script>"',
    vendor: "aws",
    label: "<img src=x onerror=alert(1)>",
    kind: "<b>kind</b>",
    icon: "javascript:alert(1)",
    description: "<script>alert(1)</script>",
    documentation: lines(
      "# Doc <script>alert(1)</script>",
      "",
      MARKDOWN,
      "",
      DIRECTIVES,
    ),
    curated: true,
    generic: false,
  };
  const entry = {
    offset: 0,
    directive: "catalog",
    state: "catalog",
    reference: "catalog/aws/x",
  };
  const html = renderToStaticMarkup(
    h(M.CatalogEntryCard, { entry, item, under: 2 }),
  );
  assert.deepEqual(violations(html), []);
  assert.match(html, /data-card="catalog"/);
  // A catalog entry's documentation draws no attached image and no embed.
  assert.equal(count(html, /<img [^>]*src="\/api\//g), 0);
  assert.doesNotMatch(html, /data-slot="document-figure"/);
});

test("title decorations: hostile titles become one bounded line of plain text", () => {
  const text = lines(
    `::diagram{ref=${REF}}`,
    `::story{ref="ws/${uuid(910)}" step=1}`,
  );
  const references = referencesFor(text);
  const inserted = new Map([
    [`ws/${uuid(910)}`, "<b>bold</b>‮\u0000\nnext line"],
  ]);
  const found = T.titleDecorations({ text, references, inserted });
  assert.equal(found.length, 2);
  for (const item of found) {
    assert.doesNotMatch(item.text, /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    assert.ok([...item.text].length <= T.TITLE_LIMIT);
  }
  // Monaco receives the title only as injected text with a fixed class: no hover message, no
  // class name from the data, nothing Monaco renders as Markdown or HTML.
  let drawn = [];
  const editor = {
    getModel: () => ({ getValue: () => text }),
    createDecorationsCollection: () => ({
      set: (decorations) => {
        drawn = decorations;
      },
      clear: () => undefined,
    }),
    onDidChangeModelContent: () => ({ dispose: () => undefined }),
    onDidChangeModel: () => ({ dispose: () => undefined }),
  };
  const drawing = E.attachTitleDecorations(editor, {
    references: () => references,
    titles: () => inserted,
    delay: 0,
  });
  try {
    assert.equal(drawn.length, 2);
    for (const decoration of drawn) {
      assert.deepEqual(Object.keys(decoration.options).sort(), [
        "after",
        "showIfCollapsed",
      ]);
      assert.deepEqual(Object.keys(decoration.options.after).sort(), [
        "content",
        "inlineClassName",
        "inlineClassNameAffectsLetterSpacing",
      ]);
      assert.equal(
        decoration.options.after.inlineClassName,
        "atlas-reference-title",
      );
      assert.equal(typeof decoration.options.after.content, "string");
    }
  } finally {
    drawing.dispose();
  }
});
