/**
 * DG-165 part 3a: `::block{ref="blk/<id>"}` drawn in a document body, without a browser. The
 * blocks of a text are found by offset as the preview matches nodes; each kind's definition (the
 * server's own validation gives the inline Markdown of a chart, data table or hero) becomes its
 * drawing; the body extension every surface uses (editor preview, Web, Pages, PDF) draws the
 * block once it is read: the latest version for the document's own references, the pinned one
 * for a publication's. A missing, refused or deleted block says it is not available; an internal
 * block draws nothing for a customer; paper draws a call to action as its label.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { validateBlockDefinition } from "../../server/managed/block-kinds.mjs";
import {
  errorBody,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(`${root}/scripts/tests/helpers/document-block-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const DOC = uuid(601);
const BLOCK = uuid(602);
const OTHER = uuid(603);
const HEAD = uuid(604);
const PINNED = uuid(605);
const PUBLICATION = uuid(606);
const ASSET = uuid(607);
const AT = "2026-11-22T10:00:00.000Z";
const BY = { id: uuid(608), displayName: "Ada Lovelace" };
const L = M.BLOCK_ASSET_LABELS;

const COMPARISON =
  'title: Plans compared\ncolumns:\n  - name: Free\n  - name: Team\n    highlight: true\nrows:\n  - feature: SSO\n    values: [false, true]\n  - feature: Seats\n    values: ["1", null]\n';
const PRICING =
  'title: Pricing\nplans:\n  - name: Basic\n    price: 10\n    period: month\n    features: [One seat]\n    cta:\n      label: Start\n      href: https://example.com\n  - name: Pro\n    price: "20 EUR"\n    highlight: true\n';
const HERO = [
  "title: Hello",
  "subtitle: Sub",
  "picture:",
  `  src: asset:${ASSET}`,
  "  alt: A view",
  "lead: Some lead text.",
  "",
].join("\n");
const DATATABLE =
  "caption: People\nrows: 10\ndata: |\n  Name,Age\n  Ada,36\n  Grace,85\n";
const DIAGRAM_VIEW = `ref: ws/${uuid(609)}\nlens: visual\ntitle: Checkout flow\n`;
const TARGET = uuid(609);
const TARGET_REVISION = uuid(611);
const TARGET_PUBLICATION = uuid(612);
const DIAGRAM_VIEW_FULL = [
  `ref: ws/${TARGET}`,
  "lens: technical",
  "step: st-pay1",
  "title: Checkout & pay",
  "description: The path a buyer takes",
  "caption: 'Figure \"one\"'",
  "height: 320",
  'crop: "0,0,0.5,0.5"',
  "hide: [db]",
  "highlight: [api, web]",
  "",
].join("\n");

/** The block as the server answers it: its definition and inline Markdown from its validation. */
function detail(kind, definition, o = {}) {
  const checked = validateBlockDefinition(kind, definition);
  assert.equal(
    checked.ok,
    true,
    `${kind}: ${JSON.stringify(checked.problems)}`,
  );
  return {
    id: BLOCK,
    ref: `blk/${BLOCK}`,
    kind,
    title: `A ${kind}`,
    deleted: false,
    createdAt: AT,
    createdBy: BY,
    revision: {
      id: uuid(610),
      number: 1,
      contentHash: `sha256:${"b".repeat(64)}`,
      createdAt: AT,
      createdBy: BY,
    },
    pinnedInHead: true,
    definition,
    markdown: checked.markdown,
    revisionId: HEAD,
    ...o,
  };
}

const base = `/api/v1/documents/${DOC}/blocks`;

/** Installs a client whose block routes answer `routes`; returns the recorded calls. */
function install(routes) {
  M.forgetDocumentBlocks();
  const { fetcher, calls } = scriptedFetch(routes);
  M.configureManaged({ client: M.createManagedClient(fetcher) });
  return calls;
}

const references = (o = {}) => ({
  view: "live",
  documentId: DOC,
  revisionId: HEAD,
  publicationId: null,
  changedSinceApproval: 0,
  embeds: [],
  images: [],
  ...o,
});
const published = () =>
  references({
    view: "internal",
    revisionId: PINNED,
    publicationId: PUBLICATION,
  });

const TEXT = `# Title\n\nBefore.\n\n::block{ref="blk/${BLOCK}"}\n\nAfter.\n`;

function draw(text, refs, display) {
  const body = h(M.DocumentationMarkdown, {
    text,
    extensions: M.bodyExtensionsOf(text, refs, {
      images: refs?.publicationId
        ? { kind: "publication", publicationId: refs.publicationId }
        : { kind: "document" },
    }),
  });
  return renderToStaticMarkup(
    display
      ? h(M.FigureDisplayContext.Provider, { value: display }, body)
      : body,
  );
}

test("documentBlocksOf finds each blk/ block by its offset, internal or not", () => {
  const text = [
    "---",
    "title: T",
    "---",
    `::block{ref="blk/${BLOCK}"}`,
    "",
    ":::internal",
    `::block{ref="blk/${OTHER}"}`,
    ":::",
    "",
    `::block{ref="ws/${OTHER}"}`,
    "",
    `::chart{ref="blk/${OTHER}"}`,
    "",
  ].join("\n");
  const found = M.documentBlocksOf(text);
  assert.deepEqual(
    [...found.entries()],
    [
      [
        text.indexOf(`::block{ref="blk/${BLOCK}`),
        { blockId: BLOCK, internal: false },
      ],
      [
        text.indexOf(`::block{ref="blk/${OTHER}`),
        { blockId: OTHER, internal: true },
      ],
    ],
  );
  assert.equal(M.documentBlocksOf("No blocks.").size, 0);
});

test("each kind's definition becomes its drawing; an unreadable one is unreadable", () => {
  const comparison = M.blockDrawingOf(detail("comparison", COMPARISON));
  assert.deepEqual(comparison, {
    kind: "comparison",
    title: "Plans compared",
    caption: "",
    columns: [
      { name: "Free", highlight: false },
      { name: "Team", highlight: true },
    ],
    rows: [
      { feature: "SSO", values: [false, true] },
      { feature: "Seats", values: ["1", null] },
    ],
  });
  const pricing = M.blockDrawingOf(detail("pricing", PRICING));
  assert.equal(pricing.kind, "pricing");
  assert.deepEqual(
    pricing.plans.map((p) => [p.name, p.price, p.period, p.highlight]),
    [
      ["Basic", "10", "month", false],
      ["Pro", "20 EUR", "", true],
    ],
  );
  assert.deepEqual(pricing.plans[0].cta, {
    label: "Start",
    href: "https://example.com",
    safe: true,
  });
  assert.deepEqual(M.blockDrawingOf(detail("diagram-view", DIAGRAM_VIEW)), {
    kind: "diagram-view",
    ref: `ws/${uuid(609)}`,
    lens: "visual",
    title: "Checkout flow",
    description: "",
    caption: "",
    step: "",
    height: null,
    crop: "",
    hide: [],
    highlight: [],
  });
  assert.deepEqual(
    M.blockDrawingOf(detail("diagram-view", DIAGRAM_VIEW_FULL)),
    {
      kind: "diagram-view",
      ref: `ws/${TARGET}`,
      lens: "technical",
      title: "Checkout & pay",
      description: "The path a buyer takes",
      caption: 'Figure "one"',
      step: "st-pay1",
      height: 320,
      crop: "0,0,0.5,0.5",
      hide: ["db"],
      highlight: ["api", "web"],
    },
  );
  for (const [kind, definition] of [
    ["hero", HERO],
    ["datatable", DATATABLE],
  ]) {
    const drawing = M.blockDrawingOf(detail(kind, definition));
    assert.equal(drawing.kind, "brand", kind);
    assert.equal(drawing.model.kind, kind, kind);
  }
  // A brand block without its inline form, or a definition that is not a mapping.
  assert.deepEqual(
    M.blockDrawingOf({ kind: "hero", definition: HERO, markdown: null }),
    { kind: "unreadable" },
  );
  assert.deepEqual(
    M.blockDrawingOf({ kind: "pricing", definition: "- a\n", markdown: null }),
    { kind: "unreadable" },
  );
  assert.deepEqual(
    M.blockDrawingOf({
      kind: "comparison",
      definition: "rows: []\n",
      markdown: null,
    }),
    { kind: "unreadable" },
  );
});

test("until it is read, a block is a reserved, labelled box; without references too", () => {
  install({});
  for (const refs of [references(), null]) {
    const html = draw(TEXT, refs);
    assert.match(html, /data-slot="document-block"/);
    assert.match(html, new RegExp(`data-block-id="${BLOCK}"`));
    assert.match(html, /data-state="pending"/);
    assert.match(html, new RegExp(`role="status" aria-label="${L.pending}"`));
    assert.match(html, /Before\.[\s\S]*document-block[\s\S]*After\./);
    assert.doesNotMatch(html, /::block|blk\//);
  }
});

test("the document's own view draws the block's latest version", async () => {
  const calls = install({
    [`GET ${base}/${BLOCK}`]: () =>
      respond(200, detail("comparison", COMPARISON)),
  });
  const state = await M.readDocumentBlock(DOC, BLOCK, null);
  assert.equal(state.status, "ready");
  assert.deepEqual(
    calls.map((c) => c.key),
    [`GET ${base}/${BLOCK}`],
  );
  const html = draw(TEXT, references());
  assert.match(html, /data-state="ready"/);
  assert.match(html, /data-block-kind="comparison"/);
  assert.match(html, /data-slot="atlas-comparison"/);
  assert.match(html, /<th[^>]*scope="col"[^>]*>Feature<\/th>/);
  assert.match(html, /data-highlight=""[\s\S]*Team[\s\S]*Recommended/);
  // Every tick and cross is said in words, not only drawn.
  assert.match(html, /data-value="no"[\s\S]*?sr-only">No</);
  assert.match(html, /data-value="yes"[\s\S]*?sr-only">Yes</);
  assert.match(html, /data-value="none"[\s\S]*?sr-only">Not stated</);
  assert.match(html, />1</);
  // The publication's pin is another read: not drawn from the latest one.
  assert.match(draw(TEXT, published()), /data-state="pending"/);
});

test("a publication's view draws the block version its revision pins, also when deleted since", async () => {
  const calls = install({
    [`GET ${base}/${BLOCK}?revisionId=${PINNED}`]: () =>
      respond(
        200,
        detail("pricing", PRICING, { deleted: true, revisionId: PINNED }),
      ),
  });
  const state = await M.readDocumentBlock(DOC, BLOCK, PINNED);
  assert.equal(state.status, "ready");
  assert.deepEqual(
    calls.map((c) => c.key),
    [`GET ${base}/${BLOCK}?revisionId=${PINNED}`],
  );
  const html = draw(TEXT, published());
  assert.match(html, /data-block-kind="pricing"/);
  assert.match(html, /data-slot="atlas-pricing"/);
  assert.match(html, /<h3[^>]*>Basic<\/h3>/);
  assert.match(html, /<h3[^>]*>Pro<\/h3>[\s\S]*Recommended/);
  assert.match(html, /<a [^>]*href="https:\/\/example.com"[^>]*>Start<\/a>/);
  // On paper (the PDF) the call to action is its label.
  const paper = draw(TEXT, published(), {
    audience: "internal",
    eager: true,
    paper: true,
  });
  assert.match(paper, /data-slot="atlas-pricing"/);
  assert.doesNotMatch(paper, /href="https:\/\/example.com"/);
  assert.match(paper, /<span class="text-body">Start<\/span>/);
});

test("a hero block draws as the inline hero, its picture from the body's image route", async () => {
  install({
    [`GET ${base}/${BLOCK}?revisionId=${PINNED}`]: () =>
      respond(200, detail("hero", HERO, { revisionId: PINNED })),
    [`GET ${base}/${BLOCK}`]: () =>
      respond(200, detail("datatable", DATATABLE)),
  });
  await M.readDocumentBlock(DOC, BLOCK, PINNED);
  await M.readDocumentBlock(DOC, BLOCK, null);
  const hero = draw(TEXT, published());
  assert.match(hero, /data-slot="atlas-hero"/);
  assert.match(hero, /Hello[\s\S]*Sub/);
  assert.match(
    hero,
    new RegExp(
      `<img src="/api/v1/publications/${PUBLICATION}/assets/${ASSET}/content" alt="A view"`,
    ),
  );
  // An inline hero of the same definition draws the same section.
  const inline = renderToStaticMarkup(
    h(M.DocumentationMarkdown, {
      text: detail("hero", HERO).markdown,
      extensions: [
        M.documentBodyExtension(detail("hero", HERO).markdown, null),
      ],
    }),
  );
  assert.match(inline, /data-slot="atlas-hero"/);
  const table = draw(TEXT, references());
  assert.match(table, /data-block-kind="datatable"/);
  assert.match(table, /Ada[\s\S]*Grace/);
});

/** The resolver's entry for the diagram view's target, as it answers for a `::diagram`. */
const targetEmbed = (o = {}) => ({
  directive: 0,
  name: "diagram",
  reference: `ws/${TARGET}`,
  status: "published",
  target: {
    documentId: TARGET,
    kind: "diagram",
    title: "Checkout",
    revisionId: TARGET_REVISION,
    publicationId: TARGET_PUBLICATION,
  },
  ...o,
});
/**
 * The `::diagram` directive the full diagram view stands for, field for field. `::diagram` writes
 * no step: a view's step is the figure request's own (`FigureRequest.step`, a story step drawn as
 * the diagram page's story mode shows it), added to the same attributes.
 */
const DIAGRAM_DIRECTIVE = `::diagram{ref="ws/${TARGET}" lens=technical title="Checkout &amp; pay" description="The path a buyer takes" caption="Figure &quot;one&quot;" height=320 crop="0,0,0.5,0.5"}\n`;

test("a diagram view is the figure of its ::diagram directive, field for field", () => {
  const model = M.blockDrawingOf(detail("diagram-view", DIAGRAM_VIEW_FULL));
  for (const [name, embeds] of [
    ["published", [targetEmbed()]],
    ["draft", [targetEmbed({ status: "draft" })]],
    [
      "restricted",
      [{ ...targetEmbed({ status: "restricted" }), target: undefined }],
    ],
    ["unresolved", []],
  ]) {
    const direct = M.documentBodyModel(
      DIAGRAM_DIRECTIVE,
      references({ embeds }),
    );
    const { entry, request } = M.diagramViewFigure(
      model,
      42,
      // The block's entry in the answer stands at another directive index than a body's.
      references({ embeds: embeds.map((e) => ({ ...e, directive: 7 })) }),
    );
    const stepped = (attributes) =>
      attributes ? { ...attributes, step: "st-pay1" } : undefined;
    const expected = { ...direct.embeds[0], offset: 42 };
    if (expected.attributes) expected.attributes = stepped(expected.attributes);
    assert.deepEqual(entry, expected, name);
    const asked = direct.requests.get(0);
    assert.deepEqual(
      request,
      { ...asked, attributes: stepped(asked.attributes) },
      name,
    );
  }
  const { entry } = M.diagramViewFigure(
    model,
    42,
    references({ embeds: [targetEmbed()] }),
  );
  assert.deepEqual(entry.attributes, {
    lens: "technical",
    title: "Checkout & pay",
    description: "The path a buyer takes",
    caption: 'Figure "one"',
    height: 320,
    crop: "0,0,0.5,0.5",
    step: "st-pay1",
  });
  // The drawing it asks for: the target's revision and publication, the lens and the step.
  assert.deepEqual(M.figureRequest(entry), {
    part: {
      documentId: TARGET,
      revisionId: TARGET_REVISION,
      publicationId: TARGET_PUBLICATION,
    },
    lens: "technical",
    step: "st-pay1",
    look: {
      background: false,
      dots: false,
      titleCard: false,
      legend: false,
    },
    // DG-468 (owner decision 2026-11-29, "One frame everywhere"): the embed stands in the
    // document's frame (card, no frame written), so its diagram draws without its ground panel.
    ground: false,
  });
});

test("a diagram view's target is the references answer's entry for its document", () => {
  const ref = `ws/${TARGET}`;
  const include = targetEmbed({
    name: "include",
    reference: ref,
    target: { ...targetEmbed().target, revisionId: uuid(613) },
  });
  const diagram = targetEmbed({ directive: 3 });
  // A `diagram` entry first, else any entry showing the target as a diagram.
  assert.equal(
    M.diagramViewTarget(references({ embeds: [include, diagram] }), ref),
    diagram,
  );
  assert.equal(
    M.diagramViewTarget(references({ embeds: [include] }), ref),
    include,
  );
  // Another document, a story of it, and a nested include's entries are not its target.
  const other = targetEmbed({
    reference: `ws/${OTHER}`,
    target: { ...targetEmbed().target, documentId: OTHER },
  });
  const story = targetEmbed({
    name: "story",
    target: { ...targetEmbed().target, kind: "story" },
  });
  const nested = targetEmbed({ name: "include", embeds: [targetEmbed()] });
  nested.target = { ...nested.target, documentId: OTHER, kind: "doc" };
  nested.reference = `ws/${OTHER}`;
  assert.equal(
    M.diagramViewTarget(references({ embeds: [other, story, nested] }), ref),
    undefined,
  );
  // Not shown to this reader: the `diagram` entry's own status.
  const restricted = {
    directive: 1,
    name: "diagram",
    reference: ref,
    status: "restricted",
  };
  assert.equal(
    M.diagramViewTarget(references({ embeds: [restricted] }), ref),
    restricted,
  );
  assert.equal(M.diagramViewTarget(null, ref), undefined);
});

test("a diagram view draws its figure, never the old placeholder", async () => {
  install({
    [`GET ${base}/${BLOCK}`]: () =>
      respond(200, detail("diagram-view", DIAGRAM_VIEW_FULL)),
  });
  await M.readDocumentBlock(DOC, BLOCK, null);
  const at = TEXT.indexOf("::block");
  const model = M.blockDrawingOf(detail("diagram-view", DIAGRAM_VIEW_FULL));
  for (const embeds of [[targetEmbed({ directive: 2 })], []]) {
    const refs = references({ embeds });
    const html = draw(TEXT, refs);
    assert.match(html, /data-block-kind="diagram-view"/);
    assert.match(
      html,
      new RegExp(`data-slot="atlas-diagram-view" data-ref="ws/${TARGET}"`),
    );
    assert.doesNotMatch(html, /not drawn here yet/);
    assert.doesNotMatch(html, /Diagram view:/);
    // Exactly what the `::diagram` it stands for draws there (the missing target too).
    const direct = M.documentBodyModel(
      DIAGRAM_DIRECTIVE,
      references({ embeds: embeds.map((e) => ({ ...e, directive: 0 })) }),
    );
    // With the view's step added to its attributes, as above.
    const entry = { ...direct.embeds[0], offset: at };
    if (entry.attributes)
      entry.attributes = { ...entry.attributes, step: "st-pay1" };
    const asked = direct.requests.get(0);
    const figure = renderToStaticMarkup(
      h(M.DocumentEmbed, {
        entry,
        request: {
          ...asked,
          attributes: { ...asked.attributes, step: "st-pay1" },
        },
      }),
    );
    assert.ok(html.includes(figure), JSON.stringify(embeds));
    assert.equal(
      M.diagramViewFigure(model, at, refs).entry.state,
      embeds.length ? "published" : "unresolved",
    );
  }
  const shown = draw(TEXT, references({ embeds: [targetEmbed()] }));
  assert.match(shown, /data-slot="document-figure"/);
  assert.match(shown, new RegExp(`data-embed-document="${TARGET}"`));
  assert.match(shown, new RegExp(`data-embed-offset="${at}"`));
  // On paper (the PDF) too, the figure and no placeholder.
  const paper = draw(TEXT, references({ embeds: [targetEmbed()] }), {
    audience: "internal",
    eager: true,
    paper: true,
  });
  assert.match(
    paper,
    /data-slot="atlas-diagram-view"[\s\S]*data-slot="document-figure"/,
  );
});

test("a missing, refused or deleted block, or a failed read, says it is not available", async () => {
  const unavailable = new RegExp(
    `data-state="unavailable"[\\s\\S]*role="note"[\\s\\S]*${L.unavailable.replace(".", "\\.")}`,
  );
  for (const [name, answer] of [
    ["missing", () => respond(404, errorBody("not-found"))],
    ["refused", () => respond(403, errorBody("forbidden"))],
    [
      "deleted",
      () => respond(200, detail("pricing", PRICING, { deleted: true })),
    ],
    [
      "malformed",
      () => respond(200, { ...detail("pricing", PRICING), extra: 1 }),
    ],
    [
      "unreadable",
      () =>
        respond(200, { ...detail("pricing", PRICING), definition: "- a\n" }),
    ],
  ]) {
    install({ [`GET ${base}/${BLOCK}`]: answer });
    const state = await M.readDocumentBlock(DOC, BLOCK, null);
    const html = draw(TEXT, references());
    assert.match(html, unavailable, name);
    assert.doesNotMatch(html, /atlas-pricing/, name);
    if (name !== "unreadable") assert.equal(state.status, "unavailable", name);
  }
});

test("a failed read is asked again; a block's editor can forget a read", async () => {
  let answers = [() => respond(503, errorBody("service-unavailable"))];
  const calls = install({
    [`GET ${base}/${BLOCK}`]: () => answers.shift()(),
  });
  assert.equal(
    (await M.readDocumentBlock(DOC, BLOCK, null)).status,
    "unavailable",
  );
  answers = [() => respond(200, detail("comparison", COMPARISON))];
  assert.equal((await M.readDocumentBlock(DOC, BLOCK, null)).status, "ready");
  // Shared: the same read again asks nothing.
  assert.equal((await M.readDocumentBlock(DOC, BLOCK, null)).status, "ready");
  assert.equal(calls.length, 2);
  M.forgetDocumentBlock(DOC, BLOCK);
  answers = [() => respond(200, detail("pricing", PRICING))];
  const next = await M.readDocumentBlock(DOC, BLOCK, null);
  assert.equal(next.kind, "pricing");
  assert.equal(calls.length, 3);
});

test("an internal block draws nothing for a customer, and its mark for the team", async () => {
  const text = `Intro.\n\n::block{ref="blk/${BLOCK}" internal=true}\n\nOutro.\n`;
  install({
    [`GET ${base}/${BLOCK}?revisionId=${PINNED}`]: () =>
      respond(200, detail("comparison", COMPARISON, { revisionId: PINNED })),
  });
  await M.readDocumentBlock(DOC, BLOCK, PINNED);
  assert.equal(M.documentBlocksOf(text).values().next().value.internal, true);
  const customer = draw(text, published(), {
    audience: "customer",
    eager: true,
    paper: true,
  });
  assert.doesNotMatch(customer, /document-block|atlas-comparison|SSO/);
  assert.match(customer, /Intro\.[\s\S]*Outro\./);
  const team = draw(text, published());
  assert.match(team, /data-slot="atlas-comparison"/);
});
