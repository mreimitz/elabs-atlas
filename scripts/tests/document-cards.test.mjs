/**
 * DG-138 step 7: the document preview's cards, included documentation, override bodies and
 * notes, and internal marks. The embeds render statically with a fake part reader (and, for the
 * figures, a fake renderer) installed in the same module graph
 * (`helpers/document-cards-entry.ts`); a part's content is built from real YAML through the
 * module the browser uses (`part-content-load.ts` `partContentOf`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(`${root}/scripts/tests/helpers/document-cards-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const A = uuid(701);
const C = uuid(703);
const B = uuid(704);
const P = uuid(705);
const ref = `ws/${A}`;
const part = { documentId: A, revisionId: C, publicationId: null };

const diagramYaml = (description, stepText) => `diagram: "1"
title: Shop
documentation: |
  # Overview

  Read <script>alert(1)</script> this.

  ## Details

  More.
nodes:
  - id: api
    title: Orders API
    type: service
    description: "${description}"
    badges: [PCI, Tier 1]
  - id: db
    title: Orders DB
flows:
  - api -> db: writes
story:
  steps:
    - title: Write
      id: st-wri
      targets: [api -> db]
      text: "${stepText}"
`;
const nowYaml = diagramYaml("Takes <b>orders</b>", "Now <i>writes</i> rows");
const thenYaml = diagramYaml("Took <u>orders</u>", "Then <em>wrote</em>");
const source = (yaml) => ({ yaml, files: new Map(), catalog: new Map() });
const now = M.partContentOf(source(nowYaml));
const then = M.partContentOf(source(thenYaml));

const key = (p) =>
  p.publicationId ? `p:${p.publicationId}` : `r:${p.revisionId}`;
const PARTS = new Map([
  [`r:${C}`, now],
  [`r:${B}`, then],
  [`p:${P}`, then],
]);
/** A reader with the given parts in memory; a read never settles (nothing is fetched). */
const fakeReader = (parts = PARTS) => ({
  peek: (p) => parts.get(key(p)),
  read: () => new Promise(() => undefined),
});

const L = M.DOCUMENT_EMBED_LABELS;
const E = M.ELEMENT_CARD_LABELS;
const O = M.OVERRIDE_LABELS;
const target = {
  documentId: A,
  kind: "diagram",
  title: "Shop",
  revisionId: C,
  publicationId: null,
};
const text = (...lines) => lines.join("\n");

/** Resolved references for every `ws/` directive of `body`, as the server lists them. */
function refs(body, { status = "published", override } = {}) {
  const parsed = M.parseDocumentBody(body, M.documentBodyStart(body));
  const embeds = [];
  parsed.directives.forEach((directive, index) => {
    if (directive.ref?.form !== "ws") return;
    const extra = override?.(directive) ?? {};
    embeds.push({
      directive: index,
      name: directive.name,
      reference: directive.attributes.ref,
      status,
      ...(["published", "draft", "withdrawn"].includes(status)
        ? { target }
        : {}),
      ...extra,
    });
  });
  return {
    view: "live",
    documentId: uuid(1),
    revisionId: uuid(2),
    publicationId: null,
    changedSinceApproval: 0,
    embeds,
  };
}

function draw(body, references, { reader = fakeReader(), renderer } = {}) {
  M.replacePartReader(reader);
  if (renderer) M.replaceFigureRenderer(renderer);
  try {
    return renderToStaticMarkup(
      h(M.DocumentationMarkdown, {
        text: body,
        extensions: [M.documentBodyExtension(body, references)],
      }),
    );
  } finally {
    M.replacePartReader(null);
    if (renderer) M.replaceFigureRenderer(null);
  }
}
function drawEntry(entry, reader = fakeReader()) {
  M.replacePartReader(reader);
  try {
    return renderToStaticMarkup(h(M.DocumentEmbed, { entry }));
  } finally {
    M.replacePartReader(null);
  }
}
const count = (html, needle) => html.split(needle).length - 1;
const element = (attributes, extra = {}) => ({
  offset: 0,
  directive: "element",
  state: "published",
  target: { title: "Shop", kind: "diagram", changedSinceApproval: false },
  part,
  attributes,
  ...extra,
});

test("fixture: the part compiles, with its documentation and the element", () => {
  const compiled = M.compileText(nowYaml, {
    files: new Map(),
    catalog: new Map(),
  });
  assert.ok(compiled.ok, JSON.stringify(compiled.issues));
  assert.ok(now.element("api"));
  assert.equal(now.element("nope"), undefined);
  assert.match(now.documentation, /^# Overview/);
  assert.equal(now.diagram.title, "Shop");
});

// ── The model ───────────────────────────────────────────────────────────────

test("model: override containers, internal flags and :::internal blocks", () => {
  const body = text(
    "# Doc",
    "",
    `::element{ref=${ref} node=api}`,
    "",
    `:::element{ref=${ref} node=api}`,
    "Mine",
    ":::",
    "",
    "::catalog{ref=catalog/aws/lambda internal=true}",
    "",
    ":::internal",
    `::diagram{ref=${ref}}`,
    ":::",
    "",
    `::include{ref=${ref} part=documentation}`,
  );
  const references = refs(body, {
    override: (d) =>
      d.container
        ? { override: { sourceChanged: true, basisRevisionId: B } }
        : undefined,
  });
  const model = M.documentBodyModel(body, references);
  const [leaf, container, catalog, inner, include] = model.embeds;
  assert.equal(model.embeds.length, 5);
  assert.equal(leaf.container, undefined);
  assert.equal(leaf.internal, undefined);
  assert.equal(leaf.override, undefined);
  assert.equal(container.container, true);
  assert.deepEqual(container.override, {
    sourceChanged: true,
    basisRevisionId: B,
  });
  assert.equal(container.offset, body.indexOf(":::element"));
  assert.equal(catalog.state, "catalog");
  assert.equal(catalog.internal, true);
  assert.equal(inner.directive, "diagram");
  assert.equal(inner.internal, true);
  assert.deepEqual(include.attributes, { part: "documentation" });
  assert.deepEqual(model.internalBlocks, [body.indexOf(":::internal")]);
  // The DG-137 list is the same entries.
  assert.deepEqual(M.documentEmbeds(body, references), model.embeds);
});

test("model: a restricted container carries no part data and no override", () => {
  const body = text(`:::element{ref=${ref} node=api}`, "Mine", ":::");
  const references = refs(body, {
    status: "restricted",
    override: () => ({ override: { sourceChanged: true } }),
  });
  const [entry] = M.documentEmbeds(body, references);
  assert.deepEqual(Object.keys(entry).sort(), [
    "container",
    "directive",
    "offset",
    "state",
  ]);
});

// ── ::element ───────────────────────────────────────────────────────────────

test("element: the shared card body's title, type, description and badges; raw HTML stays text", () => {
  const details = M.resolveNodeDetails(now.element("api"));
  assert.ok(details);
  const html = drawEntry(element({ node: "api" }));
  assert.equal(count(html, 'data-slot="document-embed"'), 1);
  assert.match(html, /data-card="element"/);
  assert.match(html, /data-slot="details-card-header"/);
  assert.ok(html.includes(">Orders API<"), html);
  assert.ok(html.includes(details.eyebrow), details.eyebrow);
  assert.ok(html.includes("Takes &lt;b&gt;orders&lt;/b&gt;"));
  assert.doesNotMatch(html, /<b>/);
  for (const badge of ["PCI", "Tier 1"]) assert.ok(html.includes(`>${badge}<`));
  assert.ok(html.includes(`href="#m/doc/${A}"`));
  assert.ok(html.includes(M.FIGURE_LABELS.openInAtlas));
});

test("DG-177: an element reference shows its own title and description above the card and its caption below", () => {
  const html = drawEntry(
    element({
      node: "api",
      title: "The front door",
      description: "Every order passes here",
      caption: "Owned by the shop team",
    }),
  );
  assert.match(
    html,
    /data-slot="reference-title"[^>]*>The front door<.*data-slot="reference-description"[^>]*>Every order passes here<.*data-slot="details-card-header".*data-slot="reference-footer"[^>]*>Owned by the shop team</s,
  );
  const plain = drawEntry(element({ node: "api" }));
  assert.doesNotMatch(plain, /reference-heading|reference-footer/);
});

test("element: an id the diagram does not have is the placeholder with a note", () => {
  const html = drawEntry(element({ node: "missing" }));
  const placeholder = renderToStaticMarkup(
    h(M.EmbedPlaceholder, { entry: element({ node: "missing" }) }),
  );
  assert.ok(html.startsWith(placeholder), html);
  assert.ok(html.includes(E.notInDiagram));
  assert.doesNotMatch(html, /Orders API/);
});

test("element: until the part is read, exactly the placeholder", () => {
  const e = element({ node: "api" });
  assert.equal(
    drawEntry(e, fakeReader(new Map())),
    renderToStaticMarkup(h(M.EmbedPlaceholder, { entry: e })),
  );
});

// ── Restricted and every other non-drawing state ────────────────────────────

test("restricted and non-drawing states show nothing of the part, nor an override's body", () => {
  const body = text(
    `::element{ref=${ref} node=api}`,
    "",
    `::include{ref=${ref} part=documentation}`,
    "",
    `:::element{ref=${ref} node=api}`,
    "Secret override",
    ":::",
    "",
    `:::story{ref=${ref} step=st-wri}`,
    "Secret step",
    ":::",
  );
  for (const status of ["restricted", "cycle", "too-deep", "over-budget"]) {
    const html = draw(body, refs(body, { status }));
    assert.equal(count(html, 'data-slot="document-embed"'), 4, status);
    for (const secret of [
      "Orders API",
      "Overview",
      "Secret override",
      "Secret step",
      "Takes",
    ])
      assert.ok(!html.includes(secret), `${status}: ${secret}`);
    assert.doesNotMatch(html, /document-override-note/);
  }
  const unresolved = draw(body, null);
  assert.ok(!unresolved.includes("Secret override"));
  assert.ok(unresolved.includes(L.unresolved));
});

// ── ::include{part=documentation} ───────────────────────────────────────────

test("include: the documentation inline, headings shifted under the current heading, raw HTML as text", () => {
  const body = text(
    "# Doc",
    "",
    "## Section",
    "",
    `::include{ref=${ref} part=documentation}`,
  );
  const html = draw(body, refs(body));
  // The document's `##` is an h4; the included `#` sits one below (h5), its `##` below that.
  assert.match(html, /<h4[^>]*>Section<\/h4>/);
  assert.match(html, /<h5[^>]*>Overview<\/h5>/);
  assert.match(html, /<h6[^>]*>Details<\/h6>/);
  // Inline raw HTML is drawn as text, tag by tag.
  assert.match(html, /&lt;script&gt;.*alert\(1\).*&lt;\/script&gt;/s);
  assert.doesNotMatch(html, /<script/);
  assert.match(html, /data-part="documentation"/);
  // Before any heading the documentation keeps its own levels; deep levels cap at 6.
  const top = draw(
    `::include{ref=${ref} part=documentation}`,
    refs(`::include{ref=${ref} part=documentation}`),
  );
  assert.match(top, /<h3[^>]*>Overview<\/h3>/);
  const shift = M.shiftedHeadings(5).transform({
    type: "root",
    children: [{ type: "heading", depth: 3, children: [] }],
  });
  assert.equal(shift.children[0].depth, 6);
});

test("include: a section, another part, or a document stays the placeholder", () => {
  for (const attrs of ["section=intro", "part=notes/a.md"]) {
    const body = `::include{ref=${ref} ${attrs}}`;
    const html = draw(body, refs(body));
    assert.doesNotMatch(html, /Overview/, attrs);
    assert.ok(html.includes(L.published));
  }
  const entry = {
    offset: 0,
    directive: "include",
    state: "published",
    target: { title: "Doc", kind: "doc", changedSinceApproval: false },
    part,
    attributes: { part: "documentation" },
  };
  assert.equal(
    drawEntry(entry),
    renderToStaticMarkup(h(M.EmbedPlaceholder, { entry })),
  );
});

// ── ::catalog ───────────────────────────────────────────────────────────────

const lambda = {
  name: "aws/lambda",
  vendor: "aws",
  slug: "lambda",
  label: "AWS Lambda",
  icon: "aws/lambda",
  kind: "service",
  description: "Runs <i>code</i>",
  documentation: "# Using it\n\nCall <iframe src=x></iframe> it.",
  curated: true,
  generic: false,
};
const catalogEntry = (extra = {}) => ({
  offset: 0,
  directive: "catalog",
  state: "catalog",
  reference: "catalog/aws/lambda",
  ...extra,
});

test("DG-177: a catalog entry is its icon; its name, path, kind and description are the hover card, raw HTML as text", () => {
  const html = renderToStaticMarkup(
    h(M.CatalogEntryCard, { entry: catalogEntry(), item: lambda, under: 2 }),
  );
  assert.match(html, /data-slot="document-embed"/);
  assert.match(html, /data-card="catalog"/);
  assert.match(html, /data-slot="catalog-picture"/);
  assert.match(html, /aria-label="AWS Lambda"/);
  const details = html.slice(html.indexOf('data-slot="reference-details"'));
  assert.ok(details.length < html.length, "the hover card is drawn");
  const page = html.slice(0, html.indexOf('data-slot="reference-details"'));
  for (const text of [">AWS Lambda<", ">aws/lambda<", "Runs &lt;i&gt;"])
    assert.ok(!page.includes(text), `${text} is not in the page`);
  assert.ok(details.includes(">AWS Lambda<"));
  assert.ok(details.includes(">aws/lambda<"));
  assert.ok(details.includes(">service<"));
  assert.ok(details.includes("Runs &lt;i&gt;code&lt;/i&gt;"));
  assert.ok(details.includes(M.CATALOG_CARD_LABELS.viewInCatalog));
  assert.doesNotMatch(html, /Using it|<iframe|<i>/, "no documentation");
  assert.doesNotMatch(
    html,
    /reference-heading|figcaption/,
    "no text by default",
  );
  // An override's body replaces the description.
  const mine = renderToStaticMarkup(
    h(M.CatalogEntryCard, {
      entry: catalogEntry({ container: true }),
      item: lambda,
      description: h("p", null, "Our own words"),
    }),
  );
  assert.ok(mine.includes("Our own words"));
  assert.ok(!mine.includes("Runs &lt;i&gt;"));
});

test("DG-177: a catalog picture shows its own title and caption and takes its width", () => {
  const html = renderToStaticMarkup(
    h(M.CatalogEntryCard, {
      entry: catalogEntry({
        attributes: {
          title: "Compute",
          caption: "Runs the jobs",
          width: "120px",
          align: "center",
        },
      }),
      item: lambda,
    }),
  );
  assert.match(
    html,
    /data-slot="reference-title"[^>]*>Compute<.*data-slot="catalog-picture".*data-slot="reference-footer"[^>]*>Runs the jobs</s,
  );
  assert.match(
    html,
    /data-align="center"[^>]*style="width:120px;max-width:100%;margin-inline:auto"/,
  );
  assert.match(html, /aria-label="Compute"/);
});

test("catalog: on paper the card has no View in catalog link (owner report 2026-10-18)", () => {
  const paper = renderToStaticMarkup(
    h(
      M.FigureDisplayContext.Provider,
      { value: { ...M.READING_DISPLAY, paper: true } },
      h(M.CatalogEntryCard, { entry: catalogEntry(), item: lambda }),
    ),
  );
  assert.match(paper, /data-slot="catalog-picture"/, "the picture is drawn");
  assert.ok(!paper.includes(M.CATALOG_CARD_LABELS.viewInCatalog));
  assert.doesNotMatch(paper, /reference-details/, "no hover card on paper");
  assert.doesNotMatch(paper, /<a /);
});

/** The class list of the first `data-slot="reference-details"` element in `html`. */
const detailsClasses = (html) => {
  const match =
    /<div data-slot="reference-details" class="([^"]*)"/.exec(html) ??
    /<div class="([^"]*)" data-slot="reference-details"/.exec(html);
  assert.ok(match, "the hover card is drawn");
  return match[1].split(/\s+/);
};

test("catalog: the hover card below a small icon has a width of its own and a real height (owner report 2026-10-19)", () => {
  const html = renderToStaticMarkup(
    h(M.CatalogEntryCard, {
      entry: catalogEntry(),
      item: {
        ...lambda,
        name: "generic/analytics/qws-dashboard-gauge",
        label: "Dashboard gauge",
      },
    }),
  );
  const classes = detailsClasses(html);
  // Owner request 2026-10-19: details=false turns the hover card off.
  const quiet = renderToStaticMarkup(
    h(M.CatalogEntryCard, {
      entry: catalogEntry({ attributes: { details: false } }),
      item: lambda,
    }),
  );
  assert.match(quiet, /data-slot="catalog-picture"/);
  assert.doesNotMatch(quiet, /reference-details/);
  assert.deepEqual(
    M.documentEmbeds(
      '::catalog{ref="catalog/aws/lambda" details="false"}\n',
      null,
    )[0].attributes,
    { details: false },
  );
  // Below the icon: top-full with bottom-2 still set stretched it to a negative height.
  assert.ok(classes.includes("top-full"));
  assert.ok(!classes.includes("bottom-2"), "bottom-2 is overridden");
  assert.ok(classes.includes("bottom-auto"));
  // Its width is its own, never a share of the 64px icon it hangs from.
  assert.ok(classes.includes("w-72"));
  const maxWidth = classes.filter((c) => c.startsWith("max-w-"));
  assert.equal(maxWidth.length, 1, "one max width");
  assert.doesNotMatch(maxWidth[0], /100%/, "no max width tied to the icon");
  // The catalog path breaks anywhere rather than spilling over the page.
  assert.match(
    html,
    /class="[^"]*\[overflow-wrap:anywhere\][^"]*"[^>]*>generic\/analytics\/qws-dashboard-gauge</,
  );
});

test("reference details: a narrow figure's hover card never wraps below 12rem nor runs past the viewport", () => {
  const classes = detailsClasses(
    renderToStaticMarkup(h(M.ReferenceDetails, null, "Orders")),
  );
  assert.ok(classes.includes("w-max"), "sized by its content");
  const maxWidth = classes.filter((c) => c.startsWith("max-w-"));
  assert.equal(maxWidth.length, 1);
  assert.match(maxWidth[0], /max\(calc\(100%-1rem\),12rem\)/);
  assert.match(maxWidth[0], /calc\(100vw-2rem\)/);
});

test("catalog: an entry the catalog does not have keeps the placeholder unchanged", () => {
  const entry = catalogEntry({ reference: "catalog/nope/missing-entry" });
  assert.equal(M.catalogEntryName(entry.reference), "nope/missing-entry");
  assert.equal(
    renderToStaticMarkup(h(M.CatalogCard, { entry })),
    renderToStaticMarkup(h(M.EmbedPlaceholder, { entry })),
  );
});

// ── Overrides ───────────────────────────────────────────────────────────────

test("override: an element's body replaces its description as safe Markdown", () => {
  const body = text(
    `:::element{ref=${ref} node=api}`,
    "Our **own** words <b>raw</b>",
    ":::",
  );
  const html = draw(
    body,
    refs(body, { override: () => ({ override: { sourceChanged: false } }) }),
  );
  assert.ok(html.includes("<strong>own</strong>"));
  assert.match(html, /&lt;b&gt;.*raw.*&lt;\/b&gt;/s);
  assert.doesNotMatch(html, /<b>/);
  assert.ok(!html.includes("Takes"), "the source description is replaced");
  assert.ok(html.includes(">Orders API<"));
  // Not changed: no note.
  assert.doesNotMatch(html, /document-override-note/);
});

test("override note: only when the source changed, with then and now as text", () => {
  const body = text(`:::element{ref=${ref} node=api}`, "Ours", ":::");
  const html = draw(
    body,
    refs(body, {
      override: () => ({
        override: { sourceChanged: true, basisRevisionId: B },
      }),
    }),
  );
  assert.equal(count(html, 'data-slot="document-override-note"'), 1);
  assert.match(html, /role="note"/);
  assert.ok(html.includes(O.sourceChanged));
  assert.match(
    html,
    /data-slot="document-override-then"[^>]*>Took &lt;u&gt;orders&lt;\/u&gt;</,
  );
  assert.match(
    html,
    /data-slot="document-override-now"[^>]*>Takes &lt;b&gt;orders&lt;\/b&gt;</,
  );
  assert.doesNotMatch(html, /<u>|<b>/);
  // A publication basis reads the same way.
  const byPublication = draw(
    body,
    refs(body, {
      override: () => ({
        override: { sourceChanged: true, basisPublicationId: P },
      }),
    }),
  );
  assert.ok(byPublication.includes("Took &lt;u&gt;orders&lt;/u&gt;"));
});

test("override note: without a basis id the earlier text is not available", () => {
  const body = text(`:::element{ref=${ref} node=api}`, "Ours", ":::");
  const html = draw(
    body,
    refs(body, { override: () => ({ override: { sourceChanged: true } }) }),
  );
  assert.ok(html.includes(O.thenUnavailable));
  assert.ok(html.includes("Takes &lt;b&gt;orders&lt;/b&gt;"));
  assert.ok(!html.includes("Took"));
  assert.equal(M.basisPart({ part, override: { sourceChanged: true } }), null);
});

/** A renderer with the story in memory and a figure for every request. */
function fakeRenderer() {
  const compiled = M.compileText(nowYaml, {
    files: new Map(),
    catalog: new Map(),
  });
  const story = M.figureStory(compiled);
  return {
    render: () => new Promise(() => undefined),
    peek: (req) => ({
      url: `blob:${req.step ?? "diagram"}`,
      width: 320,
      height: 180,
    }),
    story: () => new Promise(() => undefined),
    peekStory: () => story,
    themeOf: () => "light",
    clear: () => undefined,
    size: () => 0,
  };
}

test("override: a story step's body replaces the step text; the note shows then and now", () => {
  const body = text(
    `:::story{ref=${ref} step=st-wri}`,
    "Our step <script>x</script>",
    ":::",
  );
  const html = draw(
    body,
    refs(body, {
      override: () => ({
        override: { sourceChanged: true, basisRevisionId: B },
      }),
    }),
    { renderer: fakeRenderer() },
  );
  assert.match(html, /data-slot="story-figure-step"/);
  assert.match(html, /data-slot="story-figure-text-override"/);
  assert.ok(html.includes("Our step"));
  assert.match(html, /&lt;script&gt;.*x.*&lt;\/script&gt;/s);
  assert.doesNotMatch(html, /<script/);
  // The source's step text is shown only as "now" in the note.
  assert.equal(count(html, "Now &lt;i&gt;writes&lt;/i&gt; rows"), 1);
  assert.match(
    html,
    /data-slot="document-override-then"[^>]*>Then &lt;em&gt;wrote&lt;\/em&gt;</,
  );
});

test("override: a diagram's body replaces the caption; the image keeps the source title", () => {
  const body = text(`:::diagram{ref=${ref}}`, "Our *caption*", ":::");
  const html = draw(
    body,
    refs(body, { override: () => ({ override: { sourceChanged: false } }) }),
    { renderer: fakeRenderer() },
  );
  assert.match(html, /<img src="blob:diagram" alt="Shop"/);
  assert.match(html, /data-slot="document-figure-caption-override"/);
  assert.ok(html.includes("Our <em>caption</em>"));
});

// ── Internal marks ──────────────────────────────────────────────────────────

test("internal: an :::internal block and an internal=true embed carry the mark, once each", () => {
  const body = text(
    "Intro",
    "",
    ":::internal",
    "Only for us.",
    "",
    `::element{ref=${ref} node=api}`,
    ":::",
    "",
    `::element{ref=${ref} node=api internal=true}`,
    "",
    `::element{ref=${ref} node=db}`,
  );
  const html = draw(body, refs(body));
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 2);
  assert.equal(count(html, 'data-slot="document-internal"'), 1);
  assert.equal(count(html, 'data-slot="document-internal-embed"'), 1);
  assert.ok(html.includes(`>${M.INTERNAL_LABELS.mark}<`));
  // Nothing is hidden: the block's text and all three cards are drawn.
  assert.ok(html.includes("Only for us."));
  assert.equal(count(html, 'data-card="element"'), 3);
  // The embeds extension alone leaves the block as plain content (DG-137)
  const plain = renderToStaticMarkup(
    h(M.DocumentationMarkdown, {
      text: body,
      extensions: [M.documentEmbedsExtension(body, null)],
    }),
  );
  // (an internal=true embed still carries its own mark there).
  assert.equal(count(plain, 'data-slot="document-internal"'), 0);
  assert.ok(plain.includes("Only for us."));
});

test("wiring: the preview's extensions draw the internal blocks, seven extensions with DG-139's attached images, DG-169's footnotes, DG-194's highlight and DG-596's formula values", () => {
  const build = M.createBodyExtensions();
  const body = text(":::internal", "Ours", ":::");
  const extensions = build(body, null);
  assert.equal(extensions.length, 7);
  const html = renderToStaticMarkup(
    h(M.DocumentationMarkdown, { text: body, extensions }),
  );
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 1);
});

// ── The part reader ─────────────────────────────────────────────────────────

test("part reader: one read per part at a time, kept in memory, bounded", async () => {
  const loads = [];
  const reader = M.createPartReader(async (p) => {
    loads.push(key(p));
    return now;
  }, 2);
  const first = reader.read(part);
  const second = reader.read(part);
  assert.equal(await first, now);
  assert.equal(await second, now);
  assert.deepEqual(loads, [`r:${C}`]);
  assert.equal(reader.peek(part), now);
  await reader.read({ ...part, revisionId: B });
  await reader.read({ ...part, publicationId: P });
  assert.equal(reader.peek(part), undefined, "the oldest part is dropped");
  // A caller's abort rejects its own wait only.
  const controller = new AbortController();
  const slow = M.createPartReader(() => new Promise(() => undefined));
  const waiting = slow.read(part, controller.signal);
  controller.abort();
  await assert.rejects(waiting, { name: "AbortError" });
});

// ── Nesting as the Atlas grammar reads it ───────────────────────────────────

/** A node's text, all of its descendants' text joined. */
const plainText = (node) =>
  node.value ?? (node.children ?? []).map(plainText).join("");
/** The preview's tree of `body`: parsed, then the body extension's transform. */
const previewTree = (body, references = refs(body)) =>
  M.documentBodyExtension(body, references).transform(M.parseMarkdown(body));
const kinds = (node) => node.children.map((child) => child.type);

test("nesting: an :::internal block holding a :::story override keeps its own end", () => {
  const body = text(
    "Intro.",
    "",
    ":::internal",
    "Before the step.",
    "",
    `:::story{ref=${ref} step=st-wri}`,
    "Our step.",
    ":::",
    "",
    "After the step.",
    "",
    ":::",
    "",
    "Outside.",
  );
  // The Markdown parser alone closes the outer block at the story's `:::`: the rest of the
  // block follows it as document text, and the block's own `:::` is a stray paragraph.
  const plain = M.parseMarkdown(body);
  const plainRoot = plain.children.map(plainText);
  assert.ok(plainRoot.includes("After the step."), JSON.stringify(plainRoot));
  assert.ok(plainRoot.includes(":::"), JSON.stringify(plainRoot));
  // The Atlas grammar ends the block at its own closing line.
  const start = body.indexOf(":::internal");
  assert.equal(
    M.documentBodyModel(body, null).containerEnds.get(start),
    body.lastIndexOf(":::") + 3,
  );
  const tree = previewTree(body);
  assert.deepEqual(kinds(tree), ["paragraph", "atlasInternal", "paragraph"]);
  const [, block, outside] = tree.children;
  assert.deepEqual(kinds(block), ["paragraph", "atlasEmbed", "paragraph"]);
  assert.deepEqual(block.children.map(plainText), [
    "Before the step.",
    "Our step.",
    "After the step.",
  ]);
  assert.equal(block.children[1].entry.directive, "story");
  assert.equal(plainText(outside), "Outside.");
  assert.ok(!plainText(tree).includes(":::"));
  // Drawn: one mark, the override body in the step, no stray `:::`.
  const html = draw(
    body,
    refs(body, { override: () => ({ override: { sourceChanged: false } }) }),
    { renderer: fakeRenderer() },
  );
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 1);
  assert.match(html, /data-slot="story-figure-text-override"/);
  assert.ok(!html.includes(":::"));
  const inside = html.slice(
    html.indexOf('data-slot="document-internal"'),
    html.indexOf("Outside."),
  );
  for (const piece of ["Before the step.", "Our step.", "After the step."])
    assert.ok(inside.includes(piece), piece);
});

test("nesting: an override's body holding an :::internal block keeps the rest of its body", () => {
  // The override's closing line follows a paragraph directly: the Markdown parser reads it as
  // that paragraph's last line.
  const body = text(
    `:::element{ref=${ref} node=api}`,
    "Our words.",
    "",
    ":::internal",
    "Inner note.",
    ":::",
    "",
    "After the inner block.",
    ":::",
    "",
    "Outside.",
  );
  const plainRoot = M.parseMarkdown(body).children.map(plainText);
  assert.ok(
    plainRoot.includes("After the inner block.\n:::"),
    JSON.stringify(plainRoot),
  );
  const tree = previewTree(body);
  assert.deepEqual(kinds(tree), ["atlasEmbed", "paragraph"]);
  const [override, outside] = tree.children;
  assert.deepEqual(kinds(override), [
    "paragraph",
    "atlasInternal",
    "paragraph",
  ]);
  assert.deepEqual(override.children.map(plainText), [
    "Our words.",
    "Inner note.",
    "After the inner block.",
  ]);
  assert.equal(plainText(outside), "Outside.");
  assert.ok(!plainText(tree).includes(":::"));
  const html = draw(
    body,
    refs(body, { override: () => ({ override: { sourceChanged: false } }) }),
  );
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 1);
  assert.ok(!html.includes(":::"));
  // The whole body is the card's description; the text after the override is not.
  const card = html.indexOf('data-card="element"');
  const badges = html.indexOf(">PCI<");
  for (const piece of ["Our words.", "Inner note.", "After the inner block."]) {
    const at = html.indexOf(piece);
    assert.ok(card < at && at < badges, piece);
  }
  assert.ok(html.indexOf("Outside.") > badges);
});

test("nesting: three levels follow the grammar too", () => {
  const body = text(
    ":::internal",
    "One.",
    "",
    `:::element{ref=${ref} node=api}`,
    "Two.",
    "",
    ":::internal",
    "Three.",
    ":::",
    "",
    "Two again.",
    ":::",
    "",
    "One again.",
    ":::",
    "",
    "Outside.",
  );
  const tree = previewTree(body);
  assert.deepEqual(kinds(tree), ["atlasInternal", "paragraph"]);
  const [outer, outside] = tree.children;
  assert.deepEqual(outer.children.map(plainText), [
    "One.",
    "Two.Three.Two again.",
    "One again.",
  ]);
  const override = outer.children[1];
  assert.equal(override.type, "atlasEmbed");
  assert.deepEqual(kinds(override), [
    "paragraph",
    "atlasInternal",
    "paragraph",
  ]);
  assert.equal(plainText(outside), "Outside.");
  assert.ok(!plainText(tree).includes(":::"));
});

test("internal: one mark for an internal override and the embed in its body", () => {
  const body = text(
    `:::diagram{ref=${ref} internal=true}`,
    "Our caption.",
    "",
    `::element{ref=${ref} node=api}`,
    ":::",
  );
  const [container, inner] = M.documentEmbeds(body, refs(body));
  assert.equal(container.internal, true);
  assert.equal(inner.internal, true, "internal through its container");
  const html = draw(
    body,
    refs(body, { override: () => ({ override: { sourceChanged: false } }) }),
    { renderer: fakeRenderer() },
  );
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 1);
  const caption = html.indexOf('data-slot="document-figure-caption-override"');
  assert.ok(caption > 0 && html.indexOf('data-card="element"') > caption);
});

test("internal: one mark for an :::internal block inside an internal override", () => {
  const body = text(
    `:::element{ref=${ref} node=api internal=true}`,
    "Our words.",
    "",
    ":::internal",
    "Inner note.",
    ":::",
    ":::",
  );
  const html = draw(
    body,
    refs(body, { override: () => ({ override: { sourceChanged: false } }) }),
  );
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 1);
  assert.equal(count(html, 'data-slot="document-internal-embed"'), 1);
  assert.equal(count(html, 'data-slot="document-internal"'), 1);
  assert.ok(html.includes("Inner note."));
  assert.ok(!html.includes(":::"));
});

// ── Closing lines the Markdown parser reads as text ─────────────────────────

const withOverride = (body) =>
  refs(body, { override: () => ({ override: { sourceChanged: false } }) });
/** How many `div`s are open around `piece` in the prose: 0 when it stands in none. */
const divDepth = (html, piece) => {
  const prose = html.indexOf('data-slot="documentation-prose"');
  const before = html.slice(html.indexOf(">", prose) + 1, html.indexOf(piece));
  return count(before, "<div") - count(before, "</div>");
};

test("closing lines: text right after a container's closing line stays outside it", () => {
  const body = text(
    ":::internal",
    "Note.",
    "",
    `:::diagram{ref=${ref}}`,
    "Our caption.",
    ":::",
    ":::",
    "Public text.",
  );
  // The Markdown parser alone reads the block's closing line and the next one as a paragraph.
  const plainRoot = M.parseMarkdown(body).children.map(plainText);
  assert.ok(plainRoot.includes(":::\nPublic text."), JSON.stringify(plainRoot));
  const tree = previewTree(body, withOverride(body));
  assert.deepEqual(kinds(tree), ["atlasInternal", "paragraph"]);
  const [block, outside] = tree.children;
  assert.deepEqual(kinds(block), ["paragraph", "atlasEmbed"]);
  assert.deepEqual(block.children.map(plainText), ["Note.", "Our caption."]);
  assert.equal(plainText(outside), "Public text.");
  assert.ok(!plainText(tree).includes(":::"));
  const html = draw(body, withOverride(body), { renderer: fakeRenderer() });
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 1);
  assert.ok(!html.includes(":::"));
  assert.ok(divDepth(html, "Our caption.") > 0);
  assert.equal(divDepth(html, "Public text."), 0);
});

test("closing lines: an override's closing line between two lines of text splits them", () => {
  const body = text(
    `:::element{ref=${ref} node=api}`,
    ":::internal",
    "Inner note.",
    ":::",
    "After the inner block.",
    ":::",
    "Outside.",
  );
  const plainRoot = M.parseMarkdown(body).children.map(plainText);
  assert.ok(
    plainRoot.includes("After the inner block.\n:::\nOutside."),
    JSON.stringify(plainRoot),
  );
  const tree = previewTree(body);
  assert.deepEqual(kinds(tree), ["atlasEmbed", "paragraph"]);
  const [override, outside] = tree.children;
  assert.deepEqual(kinds(override), ["atlasInternal", "paragraph"]);
  assert.deepEqual(override.children.map(plainText), [
    "Inner note.",
    "After the inner block.",
  ]);
  assert.equal(plainText(outside), "Outside.");
  const html = draw(body, withOverride(body));
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 1);
  assert.ok(!html.includes(":::"));
  const badges = html.indexOf(">PCI<");
  const card = html.indexOf('data-card="element"');
  const after = html.indexOf("After the inner block.");
  assert.ok(card < after && after < badges);
  assert.ok(html.indexOf("Outside.") > badges);
  assert.equal(divDepth(html, "Outside."), 0);
});

test("closing lines: a code block left open runs past the closing line and stays outside", () => {
  const body = text(
    ":::internal",
    `:::diagram{ref=${ref}}`,
    "Caption.",
    ":::",
    "```js",
    "code",
    ":::",
    "Public.",
  );
  // The grammar ends the open fence and the block at the block's closing line.
  const lines = body.split("\n");
  const closing = lines.slice(0, 7).join("\n").length;
  assert.equal(M.documentBodyModel(body, null).containerEnds.get(0), closing);
  // The Markdown parser's code block runs to the end of the text.
  assert.deepEqual(kinds(M.parseMarkdown(body)), [
    "containerDirective",
    "code",
  ]);
  const tree = previewTree(body, withOverride(body));
  assert.deepEqual(kinds(tree), ["atlasInternal", "code"]);
  const [block] = tree.children;
  assert.deepEqual(kinds(block), ["atlasEmbed"]);
  assert.ok(!plainText(block).includes("Public."));
  const html = draw(body, withOverride(body), { renderer: fakeRenderer() });
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 1);
  assert.equal(divDepth(html, "Public."), 0);
  // Its `:::` is code text, drawn as such, never as prose.
  const code = html.slice(html.indexOf("<pre"), html.indexOf("</pre>"));
  assert.ok(code.includes(":::") && code.includes("Public."));
  assert.equal(count(html, ":::"), 1);
});

test("closing lines: a hard break before a closing line goes with it", () => {
  for (const [hard, tail] of [
    ["After the inner block.  ", ["", "Outside."]],
    ["After the inner block.\\", ["Outside."]],
  ]) {
    const body = text(
      `:::element{ref=${ref} node=api}`,
      ":::internal",
      "Inner note.",
      ":::",
      hard,
      ":::",
      ...tail,
    );
    const plainParagraph = M.parseMarkdown(body).children[1];
    assert.ok(kinds(plainParagraph).includes("break"), hard);
    const tree = previewTree(body);
    assert.deepEqual(kinds(tree), ["atlasEmbed", "paragraph"], hard);
    const [override, outside] = tree.children;
    assert.deepEqual(kinds(override), ["atlasInternal", "paragraph"], hard);
    assert.deepEqual(kinds(override.children[1]), ["text"], hard);
    assert.equal(plainText(override.children[1]), "After the inner block.");
    assert.equal(plainText(outside), "Outside.");
    const html = draw(body, withOverride(body));
    assert.equal(count(html, 'data-slot="document-internal-mark"'), 1, hard);
    assert.ok(!html.includes(":::"), hard);
    assert.ok(!html.includes("<br"), hard);
    assert.ok(html.indexOf("Outside.") > html.indexOf(">PCI<"), hard);
  }
});

test("closing lines: three closing lines in a row close three levels", () => {
  const body = text(
    ":::internal",
    `:::element{ref=${ref} node=api}`,
    ":::internal",
    "Three.",
    ":::",
    ":::",
    ":::",
    "Outside.",
  );
  const plainRoot = M.parseMarkdown(body).children.map(plainText);
  assert.ok(
    plainRoot.includes(":::\n:::\nOutside."),
    JSON.stringify(plainRoot),
  );
  const tree = previewTree(body);
  assert.deepEqual(kinds(tree), ["atlasInternal", "paragraph"]);
  const [outer, outside] = tree.children;
  assert.deepEqual(kinds(outer), ["atlasEmbed"]);
  assert.deepEqual(kinds(outer.children[0]), ["atlasInternal"]);
  assert.equal(plainText(outer.children[0]), "Three.");
  assert.equal(plainText(outside), "Outside.");
  assert.ok(!plainText(tree).includes(":::"));
  const html = draw(body, withOverride(body));
  assert.equal(count(html, 'data-slot="document-internal-mark"'), 1);
  assert.ok(!html.includes(":::"));
  assert.equal(divDepth(html, "Outside."), 0);
});

test("closing lines: a list or table ending at a closing line goes in; one going on stays out", () => {
  const head = [
    `:::element{ref=${ref} node=api}`,
    ":::internal",
    "Inner.",
    ":::",
  ];
  // A list whose last item took the closing line in as its last line.
  let tree = previewTree(text(...head, "- one", ":::", "", "Outside."));
  assert.deepEqual(kinds(tree), ["atlasEmbed", "paragraph"]);
  assert.deepEqual(kinds(tree.children[0]), ["atlasInternal", "list"]);
  assert.equal(plainText(tree.children[0].children[1]), "one");
  // A table whose last row is the closing line.
  const table = text(
    ...head,
    "| a | b |",
    "| - | - |",
    "| 1 | 2 |",
    ":::",
    "",
    "Outside.",
  );
  tree = previewTree(table);
  assert.deepEqual(kinds(tree), ["atlasEmbed", "paragraph"]);
  assert.deepEqual(kinds(tree.children[0]), ["atlasInternal", "table"]);
  assert.ok(!plainText(tree).includes(":::"));
  assert.ok(!draw(table, withOverride(table)).includes(":::"));
  // A list going on after the closing line stays outside, as a whole.
  tree = previewTree(text(...head, "- one", ":::", "- two"));
  assert.deepEqual(kinds(tree), ["atlasEmbed", "list"]);
  assert.deepEqual(kinds(tree.children[0]), ["atlasInternal"]);
});
