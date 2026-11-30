/**
 * DG-479 (RS-38 contract 1, section 2 and rules R1 to R5): the parts of a source.
 * `searchPartsOfText` (src/spec/search-parts.ts) answers, per revision, the ordered part rows
 * the search index stores: for every document of tests/fixtures/search/corpus.json, its real
 * source (tests/fixtures/search/sources/) yields exactly the parts the corpus lists (type, id,
 * label, identifiers and the folded words of the body), the parts the reference rules
 * (scripts/spikes/rs38/search-reference.mjs `indexSource`) index. Then each kind's part types,
 * the row rules (R1: at most 1,200 characters a row, cut at a block boundary; R2: at most 2,000
 * rows, the rest joining the last row of its type, `truncated`), placeholders as text (R4) and
 * tolerance (R5).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const parts = await load("src/spec/search-parts.ts");
const { searchPartsOfText, searchPartRowsOfText } = parts;

const corpus = JSON.parse(
  readFileSync(`${root}/tests/fixtures/search/corpus.json`, "utf8"),
);
const sourcesDir = `${root}/tests/fixtures/search/sources`;

/** Case- and diacritic-folded, as `normalizeText` (and the spike's `fold`). */
const fold = (text) =>
  String(text).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The folded words of a text, in order: what a vector of it holds. */
const words = (text) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * A part as the comparison reads it. The corpus writes a part's identifiers as `ids`, or leaves
 * them to its `id` (the spike's `indexSource` indexes `ids ?? id`). Contract 1 section 2 gives
 * a profile card no id; the corpus names it "card", so a card's expected id is null.
 */
const expected = (part, ordinal) => ({
  ordinal,
  type: part.type,
  id: part.type === "card" ? null : part.id,
  label: part.label,
  identifiers: words(part.ids ?? part.id ?? ""),
  body: words(part.body ?? ""),
});
const actual = (part) => ({
  ordinal: part.ordinal,
  type: part.type,
  id: part.id,
  label: part.label,
  identifiers: words(part.identifiers),
  body: words(part.body),
});

test("every corpus document's source yields the corpus parts", () => {
  const files = readdirSync(sourcesDir).filter((name) => name !== "README.md");
  let compared = 0;
  for (const doc of corpus.documents)
    for (const source of ["head", "publication"]) {
      const file = files.find((name) =>
        name.startsWith(`${doc.id}.${source}.`),
      );
      if (!doc[source]) {
        assert.equal(file, undefined, `${doc.id} has no ${source}`);
        continue;
      }
      assert.ok(file, `a source for ${doc.id} ${source}`);
      const text = readFileSync(`${sourcesDir}/${file}`, "utf8");
      assert.deepEqual(
        searchPartsOfText(text, doc.kind).map(actual),
        doc[source].map(expected),
        `${doc.id} ${source} (${doc.kind})`,
      );
      compared += 1;
    }
  // Every file stands for a corpus document's source.
  assert.equal(compared, files.length);
  assert.ok(compared >= 18);
});

test("a part keeps its text as written: stored text is not folded", () => {
  const [section] = searchPartsOfText(
    "## Café {#s-cafe}\n\nThe *Café* terminal stays [online](https://x.invalid).\n",
    "doc",
  );
  assert.deepEqual(section, {
    type: "section",
    id: "s-cafe",
    ordinal: 0,
    label: "Café",
    identifiers: "s-cafe",
    // DG-478's reading of a link keeps a space where its target was.
    body: "The Café terminal stays online .",
  });
});

test("a diagram: root, elements, flows in every written form, steps", () => {
  const text = [
    'diagram: "1"',
    "title: Payments",
    "description: Money moves {{region}} only.",
    "zones:",
    "  - id: edge",
    "    title: Edge",
    "    badge: Customer managed",
    "    children:",
    "      - id: gw",
    "        ref: catalog/aws/networking/api-gateway",
    "        icon: gateway",
    "        subtitle: Public entry",
    "        badges: [pii, external]",
    "      - id: plain",
    "flows:",
    "  - gw -> ledger: { label: posts entries, description: Every payment once. }",
    "  - ledger <- audit: reads",
    "  - { from: ledger, to: bank, label: settles }",
    "  - gw -> plain",
    "story:",
    "  title: Walkthrough",
    "  steps:",
    "    - id: st-1",
    "      text: The gateway takes the call. Then the ledger posts it.",
    "    - id: st-2",
    "      title: Settle",
    "      description: Nightly.",
    "      text: The bank settles.",
    "",
  ].join("\n");
  assert.deepEqual(
    searchPartsOfText(text, "diagram").map((p) => [
      p.ordinal,
      p.type,
      p.id,
      p.label,
      p.identifiers,
      p.body,
    ]),
    [
      [0, "root", null, "", "", "Money moves {{region}} only."],
      [1, "element", "edge", "Edge", "edge", "Customer managed"],
      [
        2,
        "element",
        "gw",
        "api-gateway",
        "gw catalog/aws/networking/api-gateway gateway",
        "Public entry\npii\nexternal",
      ],
      [3, "element", "plain", "", "plain", ""],
      [
        4,
        "flow",
        "gw -> ledger",
        "posts entries",
        "gw ledger",
        "Every payment once.",
      ],
      [5, "flow", "ledger <- audit", "reads", "ledger audit", ""],
      [6, "flow", "ledger -> bank", "settles", "ledger bank", ""],
      [7, "element", null, "Walkthrough", "", ""],
      [
        8,
        "step",
        "st-1",
        "The gateway takes the call.",
        "st-1",
        "The gateway takes the call. Then the ledger posts it.",
      ],
      [9, "step", "st-2", "Settle", "st-2", "Nightly.\nThe bank settles."],
    ],
  );
  // Any other kind reads as a diagram; a component's own description is its root.
  assert.deepEqual(
    searchPartsOfText(
      "component:\n  description: Shared loader\nnodes:\n  - id: a\n",
      "component",
    ).map((p) => [p.type, p.id, p.body]),
    [
      ["root", null, "Shared loader"],
      ["element", "a", ""],
    ],
  );
  assert.deepEqual(
    searchPartsOfText("nodes:\n  - id: a\n    title: A\n", undefined).map(
      (p) => p.type,
    ),
    ["element"],
  );
});

test("a Markdown document: the lead, then one section per heading", () => {
  const text = [
    "---",
    "title: Handbook",
    "---",
    "Before any heading.",
    "",
    "# Handbook",
    "",
    "Intro.",
    "",
    "## Deep {#s-deep}",
    "",
    "| a | b |",
    "| - | - |",
    "| one | two |",
    "",
    '::figure{ref=ws/x caption="A picture"}',
    "",
  ].join("\n");
  assert.deepEqual(
    searchPartsOfText(text, "doc").map((p) => [
      p.type,
      p.id,
      p.label,
      p.identifiers,
      p.body,
    ]),
    [
      ["lead", null, "", "", "Before any heading."],
      ["section", null, "Handbook", "", "Intro."],
      ["section", "s-deep", "Deep", "s-deep", "a b\none two\nA picture"],
    ],
  );
});

test("a story: slides by their shown name, then scenes, sections and routes", () => {
  const text = [
    "---",
    "title: Pitch",
    "story:",
    "  scenes:",
    "    - type: diagram",
    "      id: sc-arch",
    "      title: The architecture",
    "      ref: ws/arch",
    "      explanation: How the parts connect.",
    "  sections:",
    "    - id: sec-a",
    "      title: Part A",
    "      scenes: [sc-arch]",
    "  routes:",
    "    - id: rt-a",
    "      title: Short",
    "      audience: Board",
    "      default: true",
    "      stops: [s-one]",
    "---",
    "",
    "--- {#s-one layout=title-content}",
    "## Only a subtitle",
    "",
    "Body line.",
    "",
    "--- {#s-two layout=title-2-content}",
    "",
  ].join("\n");
  assert.deepEqual(
    searchPartsOfText(text, "story").map((p) => [
      p.type,
      p.id,
      p.label,
      p.identifiers,
      p.body,
    ]),
    [
      [
        "slide",
        "s-one",
        "Only a subtitle",
        "s-one",
        "Only a subtitle\nBody line.",
      ],
      ["slide", "s-two", "Title 2 content", "s-two", ""],
      [
        "scene",
        "sc-arch",
        "The architecture",
        "sc-arch ws/arch",
        "How the parts connect.",
      ],
      ["section", "sec-a", "Part A", "sec-a", ""],
      ["route", "rt-a", "Short", "rt-a", "Board"],
    ],
  );
});

test("profiles and images are one card", () => {
  assert.deepEqual(
    searchPartsOfText(
      [
        "name: Atlas",
        "slug: atlas",
        "summary: Diagrams.",
        "type: internal",
        "tags: [maps]",
        "links:",
        "  - label: Repo",
        "",
      ].join("\n"),
      "project",
    ),
    [
      {
        type: "card",
        id: null,
        ordinal: 0,
        label: "Atlas",
        identifiers: "atlas",
        body: "Diagrams.\ninternal\nmaps\nRepo",
      },
    ],
  );
  assert.deepEqual(
    searchPartsOfText(
      [
        "asset: sha256:" + "a".repeat(64),
        "title: Harbour at dawn",
        "alt: Cranes over the water",
        "caption: The north quay.",
        "credit: Photo desk",
        "",
      ].join("\n"),
      "image",
    ),
    [
      {
        type: "card",
        id: null,
        ordinal: 0,
        label: "Harbour at dawn",
        identifiers: "",
        body: "Cranes over the water\nThe north quay.\nPhoto desk",
      },
    ],
  );
});

test("R1: a body is cut into rows of at most 1,200 characters at a block boundary", () => {
  const block = (n) => `${"word ".repeat(100).trim()} ${n}.`; // about 500 characters
  const text = `## Long {#s-long}\n\n${[1, 2, 3].map(block).join("\n\n")}\n`;
  const rows = searchPartsOfText(text, "doc");
  assert.deepEqual(
    rows.map((r) => [r.ordinal, r.type, r.id, r.label, r.identifiers]),
    [
      [0, "section", "s-long", "Long", "s-long"],
      [1, "section", "s-long", "Long", "s-long"],
    ],
  );
  assert.equal(rows[0].body, `${block(1)}\n${block(2)}`);
  assert.equal(rows[1].body, block(3));
  // One block longer than a row is cut at a space.
  const long = Array.from({ length: 700 }, (_, i) => `w${i}`).join(" ");
  const cut = searchPartsOfText(`## L\n\n${long}\n`, "doc");
  assert.ok(cut.length > 1);
  for (const row of cut) assert.ok(row.body.length <= 1200, row.body.length);
  assert.equal(cut.map((r) => r.body).join(" "), long);
  // A long label is kept to 1,200 characters.
  const [titled] = searchPartsOfText(`## ${"x".repeat(5000)}\n`, "doc");
  assert.equal(titled.label.length, 1200);
});

test("R2: at most 2,000 rows; the rest joins the last row of its type", () => {
  const sections = Array.from(
    { length: 2100 },
    (_, i) => `## S${i} {#s-${i}}\n\nText ${i}.\n`,
  ).join("\n");
  const text = `Lead text.\n\n${sections}`;
  const { parts: rows, truncated } = searchPartRowsOfText(text, "doc");
  assert.equal(truncated, true);
  assert.equal(rows.length, 2000);
  assert.deepEqual(
    rows.map((r) => r.ordinal),
    rows.map((_, i) => i),
  );
  const last = rows.at(-1);
  assert.equal(last.type, "section");
  assert.equal(last.id, "s-1998");
  for (const i of [1999, 2050, 2099]) {
    assert.ok(last.body.includes(`Text ${i}.`), `text ${i}`);
    assert.ok(last.body.includes(`S${i}`), `label ${i}`);
  }
  assert.equal(searchPartRowsOfText("## A\n\nB.\n", "doc").truncated, false);
});

test("R5: any text yields parts and nothing throws", () => {
  const odd = [
    "",
    "nodes: [\n  - id: x\n",
    "- just\n- a list\n",
    "\0\uD800 binary",
    "---\nstory: [\n---\n--- {#s-x\n# T\n",
    "a: &x [*x]",
    "{".repeat(60),
  ];
  for (const kind of [
    "diagram",
    "doc",
    "story",
    "product",
    "project",
    "image",
    "theme",
    undefined,
  ])
    for (const text of odd) {
      const rows = searchPartsOfText(text, kind);
      assert.ok(Array.isArray(rows), `${kind}: ${text.slice(0, 20)}`);
      for (const row of rows) {
        assert.equal(typeof row.label, "string");
        assert.equal(typeof row.body, "string");
        assert.equal(typeof row.identifiers, "string");
      }
    }
  // A Markdown document's text never reads as YAML, nor a diagram's as Markdown.
  assert.deepEqual(searchPartsOfText("nodes:\n  - id: a\n", "doc"), [
    {
      type: "lead",
      id: null,
      ordinal: 0,
      label: "",
      identifiers: "",
      body: "nodes: id: a",
    },
  ]);
  assert.deepEqual(searchPartsOfText("# Title\n\nText.\n", "diagram"), []);
});

test("the content engine exports the extractor", () => {
  const entry = readFileSync(
    `${root}/server/managed/content-engine-entry.ts`,
    "utf8",
  );
  assert.match(
    entry,
    /export \{[^}]*\bsearchPartRowsOfText\b[^}]*\bsearchPartsOfText\b[^}]*\} from "\.\.\/\.\.\/src\/spec\/search-parts";/,
  );
});
