/**
 * DG-167: the whitepaper blocks (`:::callout`, `:::quote`, `:::features` / `:::feature`,
 * `:::steps`, `:::band`, `:::lead`, `:::cta`) and the card frame of `::diagram` / `::image`.
 * The grammar accepts every block and attribute and reports each wrong value, missing key and
 * misplaced block; the one renderer (preview, published view, paged view and PDF) draws each
 * block with its data-slot and the band contract; the visual editor round-trips them byte for
 * byte and inserts the same text as the source editor. The cases that need an icon of the
 * pack's illustration icon set are pack checks (pack/<id>/checks/).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  isHttpUrl,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const PACK = loadOrganizationPack({ root }).manifest;
// The active pack's illustration icon set (`icons.sets[].illustration`), whose names an icon
// attribute takes.
const ICON_SET = PACK.icons.sets.find((set) => set.illustration)?.name;

const U = "0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f";

/** Every block, every attribute, nested as the grammar allows. */
const ALL = [
  "# Whitepaper {#s-top}",
  "",
  ":::lead",
  "A large intro paragraph.",
  ":::",
  "",
  `:::callout{icon="${ICON_SET}/lightbulb-insights" tone="green"}`,
  "Large tinted text.",
  ":::",
  "",
  ':::quote{by="Ada Lovelace" role="Analyst &amp; author" tone="light"}',
  "Data is a story.",
  ":::",
  "",
  ':::quote{by="Grace" tone="dark"}',
  "A dark band quote.",
  ":::",
  "",
  ':::features{columns="2" layout="grid"}',
  `:::feature{icon="${ICON_SET}/rocket" title="Fast"}`,
  "Quick to start.",
  ":::",
  ':::feature{title="Safe"}',
  "Governed.",
  ":::",
  ":::",
  "",
  ':::features{layout="list"}',
  `:::feature{icon="${ICON_SET}/cloud-tech" title="Cloud"}`,
  "Runs anywhere.",
  ":::",
  ":::",
  "",
  ':::steps{columns="2"}',
  "1. Connect",
  "2. Model",
  "3. Share",
  ":::",
  "",
  ':::band{tone="dark" page="true"}',
  "## In a band {#s-band}",
  "",
  `:::callout{icon="${ICON_SET}/ai" tone="navy"}`,
  "A callout on the band.",
  ":::",
  ":::",
  "",
  ':::band{tone="light" page="false"}',
  "A light band.",
  ":::",
  "",
  ':::cta{title="Find out more" href="https://www.example.com/" label="Learn more"}',
  "Talk to us.",
  ":::",
  "",
  `::image{src="asset:${U}" alt="Shot" frame="card"}`,
  "",
  `::diagram{ref="ws/${U}" frame="card"}`,
  "",
  ":::internal",
  ':::band{tone="dark"}',
  "An internal band.",
  ":::",
  ":::",
  "",
].join("\n");

const diagnosticsOf = (text) => parseDocumentBody(text).diagnostics;

// ---------------------------------------------------------------- grammar

const ENUM_CASES = [
  [':::quote{tone="grey"}\nx\n:::', "grey"],
  [':::features{columns="3"}\n:::', "3"],
  [':::features{layout="table"}\n:::', "table"],
  [':::steps{columns="4"}\n1. a\n:::', "4"],
  [':::band{tone="navy"}\nx\n:::', "navy"],
  [':::band{page="yes"}\nx\n:::', "yes"],
  [`::image{src="asset:${U}" frame="round"}`, "round"],
  [`::diagram{ref="ws/${U}" frame="shadow"}`, "shadow"],
];

for (const [text, wrong] of ENUM_CASES)
  test(`an enumerated value outside its choices is not-in-enum: ${wrong}`, () => {
    const found = diagnosticsOf(text);
    assert.equal(found.length, 1, JSON.stringify(found));
    assert.equal(found[0].code, "not-in-enum");
    assert.equal(found[0].severity, "error");
    assert.equal(text.slice(...found[0].range), wrong, "at the value");
    assert.ok(!found[0].message.includes(wrong), "the value is never quoted");
  });

test("a cta href is an absolute http(s) address", () => {
  for (const href of [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,x",
    "/relative",
    "www.example.com",
    "ftp://example.com",
    "https://",
    "https:// space.com",
    "mailto:a@b.c",
    `https://example.com/${"a".repeat(2048)}`,
  ]) {
    const text = `:::cta{title="T" href="${href}" label="L"}\nx\n:::`;
    const found = diagnosticsOf(text);
    assert.deepEqual(
      found.map((d) => d.code),
      ["bad-ref"],
      href,
    );
    if (href !== "https://")
      assert.ok(!found[0].message.includes(href), "the value is never quoted");
  }
  for (const href of [
    "https://www.example.com/",
    "http://example.com/a?b=c#d",
    "HTTPS://EXAMPLE.COM",
  ])
    assert.deepEqual(
      diagnosticsOf(`:::cta{title="T" href="${href}" label="L"}\nx\n:::`),
      [],
      href,
    );
  assert.equal(isHttpUrl("https://example.com"), true);
  assert.equal(isHttpUrl("javascript:alert(1)"), false);
  assert.equal(isHttpUrl(42), false);
});

test("a feature belongs directly inside features", () => {
  for (const text of [
    ':::feature{title="A"}\nx\n:::',
    `:::callout{icon="${ICON_SET}/ai"}\n:::feature{title="A"}\nx\n:::\n:::`,
    ':::features\n:::steps\n:::feature{title="A"}\nx\n:::\n:::\n:::',
  ]) {
    const found = diagnosticsOf(text).filter((d) => d.code === "wrong-type");
    assert.equal(found.length, 1, text);
    assert.equal(text.slice(...found[0].range), ':::feature{title="A"}');
    assert.match(found[0].message, /inside :::features/);
  }
});

test("a band and a dark quote stand at the top level (internal and guidance may wrap them)", () => {
  for (const [text, head] of [
    [
      ":::columns\n:::column\n:::band\nx\n:::\n:::\n:::column\ny\n:::\n:::",
      ":::band",
    ],
    [':::lead\n:::band{tone="light"}\nx\n:::\n:::', ':::band{tone="light"}'],
    [
      ':::features\n:::feature{title="F"}\n:::quote{tone="dark"}\nq\n:::\n:::\n:::',
      ':::quote{tone="dark"}',
    ],
    [
      `:::internal\n:::callout{icon="${ICON_SET}/ai"}\n:::band\nx\n:::\n:::\n:::`,
      ":::band",
    ],
  ]) {
    const found = diagnosticsOf(text).filter((d) => d.code === "wrong-type");
    assert.equal(found.length, 1, text);
    assert.equal(text.slice(...found[0].range), head);
  }
  for (const text of [
    ":::internal\n:::band\nx\n:::\n:::",
    ':::guidance\n:::quote{tone="dark"}\nq\n:::\n:::',
    ":::internal\n:::guidance\n:::band\nx\n:::\n:::\n:::",
    // A light quote may sit anywhere.
    ':::band\n:::quote{tone="light"}\nq\n:::\n:::',
    ":::columns\n:::column\n:::quote\nq\n:::\n:::\n:::column\ny\n:::\n:::",
  ])
    assert.deepEqual(diagnosticsOf(text), [], text);
});

// ---------------------------------------------------------------- rendering

async function draw(text, which = "body") {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const extensions =
    which === "body"
      ? (await load("src/managed/use-document-references.ts")).bodyExtensionsOf(
          text,
          null,
          { images: { kind: "document" } },
        )
      : // The revision preview and proposal review: structure only.
        [
          ...(await load("src/managed/document-guidance-extension.tsx"))
            .DOCUMENT_BODY_EXTENSIONS,
          (
            await load("src/managed/document-embeds-extension.tsx")
          ).structureExtension(text),
        ];
  return renderToStaticMarkup(h(DocumentationMarkdown, { text, extensions }));
}

test("the body model lists the blocks as structure, never as embeds", async () => {
  const { documentBodyModel } = await load("src/managed/document-embeds.ts");
  const model = documentBodyModel(ALL, null);
  const names = [...model.structure.values()].map((b) => b.name);
  assert.deepEqual(
    names.filter((n) => n !== "image"),
    [
      "lead",
      "callout",
      "quote",
      "quote",
      "features",
      "feature",
      "feature",
      "features",
      "feature",
      "steps",
      "band",
      "callout",
      "band",
      "cta",
      "band",
    ],
  );
  assert.equal(model.embeds.length, 1, "only the diagram is an embed");
});

test("a cta whose href is not http(s) draws its button without a link", async () => {
  const text =
    ':::cta{title="T" href="javascript:alert(1)" label="Go"}\nx\n:::\n';
  const markup = await draw(text);
  assert.match(markup, /<span class="atlas-cta__button">Go<\/span>/);
  assert.doesNotMatch(markup, /javascript:/);
  assert.doesNotMatch(markup, /<a [^>]*atlas-cta__button/);
});

test("an icon the pack lacks draws an empty labelled frame", async () => {
  const markup = await draw(
    `:::callout{icon="${ICON_SET}/no-such-icon"}\nx\n:::\n`,
  );
  assert.match(
    markup,
    /atlas-wp-icon--missing[^>]*role="img"[^>]*aria-label="Icon not found"/,
  );
  assert.doesNotMatch(markup, /no-such-icon\.svg/);
});

test("DG-356: without an illustration set a callout draws its base line icon in the text colour", async () => {
  const markup = await draw(
    ':::callout{icon="lucide/sparkles"}\nx\n:::\n\n:::callout{icon="lucide/no-such-icon"}\ny\n:::\n',
  );
  const icons = markup.match(/<span[^>]*data-slot="atlas-wp-icon"[^>]*>/g);
  assert.equal(icons?.length, 2);
  // The second name is no base line icon: the empty labelled frame, under every pack.
  assert.match(icons[1], /atlas-wp-icon--missing/);
  if (ICON_SET) {
    // A pack with an illustration set keeps it: a base line icon is not one of its icons.
    assert.match(icons[0], /atlas-wp-icon--missing/);
    assert.doesNotMatch(markup, /<svg/);
  } else {
    assert.match(icons[0], /atlas-wp-icon--line/);
    assert.match(markup, /atlas-wp-icon--line[^>]*><svg[^>]*lucide-sparkles/);
    assert.match(markup, /<svg[^>]*stroke="currentColor"/);
    assert.doesNotMatch(markup, /<img/);
  }
});

test('frame="card" puts a picture on a card', async () => {
  const markup = await draw(
    `::image{src="asset:${U}" alt="Shot" frame="card"}\n\n::image{src="asset:${U}" alt="Plain"}\n`,
  );
  const pictures =
    markup.match(/<figure[^>]*data-slot="framed-picture"[^>]*>/g) ?? [];
  assert.equal(pictures.length, 2);
  assert.match(pictures[0], /data-frame="card"/);
  assert.match(pictures[0], /atlas-card-frame/);
  assert.doesNotMatch(pictures[1], /data-frame/);
  const { framingOf, framingAttributes, cardFrameProps } = await load(
    "src/managed/figures/framing.ts",
  );
  assert.equal(framingOf({ frame: "card" }).card, true);
  assert.equal(framingOf({ frame: "round" }).card, undefined);
  assert.deepEqual(
    framingAttributes(framingOf({ frame: "card", align: "center" })),
    {
      align: "center",
      frame: "card",
    },
  );
  assert.deepEqual(cardFrameProps(framingOf({})), {});
});

// ---------------------------------------------------------------- editor

let window;
let engine;
let writeBack;
let blocks;
let whitepaper;
let prose;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  writeBack = await load("src/document-editor/engine/write-back.ts");
  blocks = await load("src/document-editor/engine/blocks.ts");
  whitepaper = await load("src/document-editor/engine/whitepaper.ts");
  prose = await import("@milkdown/kit/prose/state");
});

after(() => window?.close());

async function open(markdown) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  return engine.createAtlasEditor({ root: el, defaultValue: markdown });
}

function caretIn(handle, text) {
  const view = handle.view();
  let found = null;
  view.state.doc.descendants((node, pos) => {
    if (found !== null || !node.isText) return;
    const at = node.text.indexOf(text);
    if (at !== -1) found = pos + at;
  });
  assert.notEqual(found, null, `caret in: ${text}`);
  view.dispatch(
    view.state.tr.setSelection(
      prose.TextSelection.create(view.state.doc, found + 1),
    ),
  );
}

test("the visual editor keeps a document with every block byte for byte", async () => {
  const handle = await open(ALL);
  const tools = { blocksOf: blocks.blocksOf, normalize: handle.normalize };
  assert.equal(writeBack.mergeWriteBack(ALL, handle.markdown(), tools), ALL);
  // The nesting survived: features hold features, the band holds its callout.
  const names = [];
  handle.view().state.doc.descendants((node) => {
    if (node.type.name === "atlas_container") names.push(node.attrs.name);
  });
  assert.deepEqual(names, [
    "lead",
    "callout",
    "quote",
    "quote",
    "features",
    "feature",
    "feature",
    "features",
    "feature",
    "steps",
    "band",
    "callout",
    "band",
    "cta",
    "internal",
    "band",
  ]);
  await handle.destroy();
});

for (const insert of [
  "lead",
  "quote",
  "quote-dark",
  "features",
  "features-list",
  "steps",
  "band",
  "band-light",
  "cta",
])
  test(`inserting ${insert} writes the source editor's snippet and a valid body`, async () => {
    const handle = await open("First para\n\nSecond para\n");
    caretIn(handle, "First");
    const tr = whitepaper.insertWhitepaperBlock(handle.view().state, insert);
    assert.ok(tr);
    handle.view().dispatch(tr);
    const out = handle.markdown();
    const snippet = whitepaper.whitepaperSnippet(insert);
    assert.equal(out, `First para\n\n${snippet}\n\nSecond para\n`);
    assert.deepEqual(diagnosticsOf(out), [], out);
    await handle.destroy();
  });

test("a band inserted from inside a column lands at the top level", async () => {
  const text =
    ":::columns\n:::column\nLeft\n:::\n\n:::column\nRight\n:::\n:::\n\nAfter\n";
  const handle = await open(text);
  caretIn(handle, "Left");
  handle
    .view()
    .dispatch(whitepaper.insertWhitepaperBlock(handle.view().state, "band"));
  const out = handle.markdown();
  assert.equal(
    out,
    `:::columns\n:::column\nLeft\n:::\n\n:::column\nRight\n:::\n:::\n\n${whitepaper.whitepaperSnippet("band")}\n\nAfter\n`,
  );
  assert.deepEqual(diagnosticsOf(out), []);
  // A callout from the same place stays in the column.
  const again = await open(text);
  caretIn(again, "Left");
  again
    .view()
    .dispatch(whitepaper.insertWhitepaperBlock(again.view().state, "callout"));
  assert.match(again.markdown(), /:::column\nLeft\n\n:::callout/);
  await handle.destroy();
  await again.destroy();
});

test("add a feature appends one to the features block", async () => {
  const text = ':::features\n:::feature{title="A"}\nOne\n:::\n:::\n';
  const handle = await open(text);
  const state = handle.view().state;
  assert.equal(
    whitepaper.addFeature(state, 1),
    null,
    "not at a features block",
  );
  handle.view().dispatch(whitepaper.addFeature(state, 0));
  const out = handle.markdown();
  assert.equal((out.match(/:::feature\{/g) ?? []).length, 2, out);
  assert.deepEqual(diagnosticsOf(out), []);
  await handle.destroy();
});

test("a form edit keeps every written key in its place", () => {
  const { withAttribute } = whitepaper;
  const a = { by: "Ada", role: "Analyst", tone: "dark" };
  assert.deepEqual(Object.keys(withAttribute(a, "role", "Lead")), [
    "by",
    "role",
    "tone",
  ]);
  assert.deepEqual(withAttribute(a, "role", "Lead").role, "Lead");
  assert.deepEqual(withAttribute(a, "tone", ""), {
    by: "Ada",
    role: "Analyst",
  });
  assert.deepEqual(Object.keys(withAttribute({ by: "Ada" }, "tone", "dark")), [
    "by",
    "tone",
  ]);
  assert.deepEqual(
    a,
    { by: "Ada", role: "Analyst", tone: "dark" },
    "never changed in place",
  );
});

test("both toolbars offer every whitepaper block in the Insert menu", async () => {
  const tools = await load("src/document-editor/document-tools.tsx");
  const source = await load("src/document-editor/source-tools.ts");
  const ids = (groups) =>
    groups
      .flatMap((g) => g.tools)
      .find((t) => t.id === "insert")
      .choices.map((c) => c.id);
  const expected = whitepaper.WHITEPAPER_INSERTS.map(
    (i) => `whitepaper-${i.id}`,
  );
  for (const id of expected) {
    assert.ok(ids(tools.documentToolGroups()).includes(id), `visual ${id}`);
    assert.ok(ids(source.sourceToolGroups()).includes(id), `source ${id}`);
  }
});
