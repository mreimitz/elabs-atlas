import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { checkedConvertAnswer } from "../../server/managed/convert-service-client.mjs";
import { importedDocument } from "../../server/managed/convert-import.mjs";
import { documentImageReferences } from "../../server/managed/document-assets.mjs";
import {
  addMissingHeadingIds,
  headingIdsOf,
} from "../../server/managed/document-heading-ids.mjs";
import {
  frontMatterOf,
  inspectDocument,
  boundedYaml,
} from "../../server/managed/document-inspection.mjs";

// DG-388 milestone 3: what Atlas does with a convert answer after any engine
// (server/managed/convert-import.mjs, docs/convert-protocol.md "After the engine").

const FIXTURES = new URL("./fixtures/convert-protocol-v1/", import.meta.url);
const fixture = async (name) =>
  JSON.parse(await readFile(new URL(name, FIXTURES), "utf8"));
const REQUEST = await fixture("request.json");
const ANSWER = await fixture("answer.json");
const ASSET = "0f8e2a6c-4b1d-4e3f-9a7b-5c6d7e8f9a0b";
const OTHER_ASSET = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

/** Deterministic heading ids: aaa, aab, aac, ... */
function counter() {
  let n = 0;
  return (length) => "a".repeat(length - 1) + String.fromCharCode(97 + n++);
}

/** A checked answer with `markdown`, `pages` and optional pictures, for the fixture's request. */
function answerWith(markdown, { pages = 1, pictures = [] } = {}) {
  return checkedConvertAnswer(
    {
      ...ANSWER,
      markdown,
      pictures,
      report: {
        pages,
        tables: 0,
        figures: pictures.length,
        uncertainPages: [],
      },
    },
    REQUEST,
  );
}

const bodyOf = (text) => text.slice(frontMatterOf(text).end);

test("the fixture answer becomes a draft text: front matter line, asset pictures, heading ids, report", () => {
  const answer = checkedConvertAnswer(ANSWER, REQUEST);
  const done = importedDocument(answer, {
    fileName: REQUEST.fileName,
    assetIds: new Map([["figure-1", ASSET]]),
    randomId: counter(),
  });
  assert.equal(
    done.text,
    [
      "---",
      `imported-from: { file: "${REQUEST.fileName}", sha256: "${REQUEST.sha256}", engine: "fixture-engine", version: "1.0.0" }`,
      "---",
      "",
      "# Overview {#s-aaa}",
      "",
      "Atlas imports this page.",
      "",
      "## Scope {#s-aab}",
      "",
      "| Part | Kept |",
      "| --- | --- |",
      "| Headings | yes |",
      "",
      `![The logo](asset:${ASSET})`,
      "",
    ].join("\n"),
  );
  assert.equal(done.title, "Overview");
  // The front matter is one readable mapping naming the file, its hash, the engine and its version.
  const front = boundedYaml(frontMatterOf(done.text).yaml);
  assert.deepEqual(front.value, {
    "imported-from": {
      file: REQUEST.fileName,
      sha256: REQUEST.sha256,
      engine: "fixture-engine",
      version: "1.0.0",
    },
  });
  // A valid document whose only image is the picture's asset.
  const inspected = inspectDocument(done.text);
  assert.equal(inspected.valid, true, JSON.stringify(inspected.diagnostics));
  assert.deepEqual(
    documentImageReferences(done.text).map((r) => r.id),
    [ASSET],
  );
  assert.deepEqual(
    done.pictures.map(({ bytes, ...rest }) => ({
      ...rest,
      bytes: bytes.toString("base64"),
    })),
    [
      {
        pictureId: "figure-1",
        assetId: ASSET,
        mediaType: "image/png",
        bytes: ANSWER.pictures[0].contentBase64,
        width: 2,
        height: 2,
      },
    ],
  );
  assert.deepEqual(done.report, {
    engine: { name: "fixture-engine", version: "1.0.0" },
    sourceSha256: REQUEST.sha256,
    pages: 1,
    tables: 1,
    figures: 1,
    uncertainPages: [],
    headings: 2,
    furniture: { removed: 0, lines: [] },
    headingLevelsRebuilt: 0,
  });
});

test("heading ids are the ones a save gives: the save adds none and keeps every id", () => {
  const done = importedDocument(
    answerWith("# One\n\n## Two\n\n### Three {#kept-id}\n\nText.\n"),
    { fileName: "notes.docx", assetIds: new Map() },
  );
  assert.deepEqual(addMissingHeadingIds(done.text).insertions, []);
  const ids = headingIdsOf(done.text);
  assert.equal(ids.length, 3);
  assert.match(ids[0], /^s-[a-z0-9]{3,8}$/);
  assert.match(ids[1], /^s-[a-z0-9]{3,8}$/);
  assert.equal(ids[2], "kept-id");
  assert.equal(done.report.headings, 3);
});

test("page furniture is removed: page numbers, running headers and footers, never content", () => {
  const page = (n, body) =>
    [
      "ACME Corp · Solution design",
      "",
      body,
      "",
      `Page ${n} of 4`,
      "",
      `${n + 10}`,
      "",
    ].join("\n");
  const markdown = [
    "# Design",
    "",
    page(1, "The first page says why."),
    "## Context",
    "",
    page(2, "Repeated twice."),
    page(3, "Repeated twice."),
    "| Page 4 | of 4 |\n| --- | --- |\n| 1 | 2 |\n",
    "```text\nPage 9 of 9\n```\n",
    page(4, "The last page."),
  ].join("\n");
  const done = importedDocument(answerWith(markdown, { pages: 4 }), {
    fileName: "design.pdf",
    assetIds: new Map(),
    randomId: counter(),
  });
  const body = bodyOf(done.text);
  assert.doesNotMatch(body, /ACME Corp/);
  assert.doesNotMatch(body, /^Page \d of 4$/m);
  assert.doesNotMatch(body, /^1[1-4]$/m);
  // Content stays: a line seen on two of four pages, the headings, the table, the code.
  assert.equal(body.match(/^Repeated twice\.$/gm).length, 2);
  assert.match(body, /^# Design \{#s-/m);
  assert.match(body, /^## Context \{#s-/m);
  assert.match(body, /^\| Page 4 \| of 4 \|$/m);
  assert.match(body, /^Page 9 of 9$/m);
  assert.match(body, /^The first page says why\.$/m);
  assert.match(body, /^The last page\.$/m);
  // No run of blank lines grew where furniture went.
  assert.doesNotMatch(body, /\n\n\n/);
  assert.equal(done.report.furniture.removed, 12);
  assert.deepEqual(done.report.furniture.lines, [
    "ACME Corp · Solution design",
    "Page 1 of 4",
    "11",
    "Page 2 of 4",
    "12",
    "Page 3 of 4",
    "13",
    "Page 4 of 4",
    "14",
  ]);
});

test("a short file keeps its lines: no page numbers below 2 pages, no running lines below 3", () => {
  const one = importedDocument(answerWith("# Count\n\n3\n\nText.\n"), {
    fileName: "count.pdf",
    assetIds: new Map(),
  });
  assert.match(bodyOf(one.text), /^3$/m);
  assert.equal(one.report.furniture.removed, 0);
  const lines = "Note\n\nA.\n\nNote\n\nB.\n\nNote\n\nC.\n";
  const two = importedDocument(answerWith(lines, { pages: 2 }), {
    fileName: "notes.pdf",
    assetIds: new Map(),
  });
  assert.equal(bodyOf(two.text).match(/^Note$/gm).length, 3);
  const six = importedDocument(answerWith(lines, { pages: 6 }), {
    fileName: "notes.pdf",
    assetIds: new Map(),
  });
  assert.equal(bodyOf(six.text).match(/^Note$/gm), null);
  // Three of eight pages is under half: content, not a running line.
  const eight = importedDocument(answerWith(lines, { pages: 8 }), {
    fileName: "notes.pdf",
    assetIds: new Map(),
  });
  assert.equal(bodyOf(eight.text).match(/^Note$/gm).length, 3);
});

test("lines the grammar would read as directives stay the file's text, outside code only", () => {
  const markdown = [
    "# Odd",
    "",
    "::diagram{ref=ws/x}",
    "",
    ":::note",
    "inside",
    ":::",
    "",
    "   ::pagebreak",
    "",
    "```",
    "::kept",
    "```",
    "",
  ].join("\n");
  const done = importedDocument(answerWith(markdown), {
    fileName: "odd.docx",
    assetIds: new Map(),
  });
  const body = bodyOf(done.text);
  assert.match(body, /^\\::diagram\{ref=ws\/x\}$/m);
  assert.match(body, /^\\:::note$/m);
  assert.match(body, /^\\:::$/m);
  assert.match(body, /^ {3}\\::pagebreak$/m);
  assert.match(body, /^::kept$/m);
  const inspected = inspectDocument(done.text);
  assert.equal(inspected.valid, true, JSON.stringify(inspected.diagnostics));
  assert.deepEqual(inspected.diagnostics, []);
});

test("every picture needs its own valid asset id", () => {
  const answer = checkedConvertAnswer(ANSWER, REQUEST);
  for (const assetIds of [
    new Map(),
    new Map([["figure-1", "not-a-uuid"]]),
    new Map([["figure-1", ASSET.toUpperCase()]]),
    { "figure-1": ASSET },
  ])
    assert.throws(
      () => importedDocument(answer, { fileName: REQUEST.fileName, assetIds }),
      TypeError,
    );
  const png = ANSWER.pictures[0];
  const shared = checkedConvertAnswer(
    {
      ...ANSWER,
      markdown: "![a](picture:a)\n\n![b](picture:b)\n",
      pictures: [
        { ...png, id: "a" },
        { ...png, id: "b" },
      ],
    },
    REQUEST,
  );
  assert.throws(
    () =>
      importedDocument(shared, {
        fileName: REQUEST.fileName,
        assetIds: new Map([
          ["a", ASSET],
          ["b", ASSET],
        ]),
      }),
    /share an asset id/,
  );
  const both = importedDocument(shared, {
    fileName: REQUEST.fileName,
    assetIds: new Map([
      ["a", ASSET],
      ["b", OTHER_ASSET],
    ]),
  });
  assert.deepEqual(
    documentImageReferences(both.text).map((r) => r.id),
    [ASSET, OTHER_ASSET],
  );
  assert.throws(
    () => importedDocument(answer, { assetIds: new Map() }),
    /fileName/,
  );
});

test("flat headings take their level from their section number; unnumbered ones and code stay", () => {
  // Docling writes every heading at `##` and keeps the numbering in its text.
  const done = importedDocument(
    answerWith(
      [
        "## Solution design",
        "",
        "## 1 Overview",
        "",
        "## 1.1 Scope",
        "",
        "## 1.1.2. Out of scope",
        "",
        "```",
        "## 2.1 not a heading",
        "```",
        "",
        "## 2 Architecture",
        "",
        "## 2.1.1.1.1.1 Very deep",
        "",
        "## Appendix",
        "",
      ].join("\n"),
    ),
    { fileName: "design.pdf", assetIds: new Map(), randomId: counter() },
  );
  assert.deepEqual(
    bodyOf(done.text)
      .split("\n")
      .filter((line) => line.startsWith("#")),
    [
      "## Solution design {#s-aaa}",
      "## 1 Overview {#s-aab}",
      "### 1.1 Scope {#s-aac}",
      "#### 1.1.2. Out of scope {#s-aad}",
      "## 2.1 not a heading",
      "## 2 Architecture {#s-aae}",
      "###### 2.1.1.1.1.1 Very deep {#s-aaf}",
      "## Appendix {#s-aag}",
    ],
  );
  assert.equal(done.report.headingLevelsRebuilt, 3);
  assert.equal(done.report.headings, 7);
});

test("heading levels are kept when the engine wrote levels or the numbers are not an outline", () => {
  const levels = (markdown) => {
    const done = importedDocument(answerWith(markdown), {
      fileName: "notes.pdf",
      assetIds: new Map(),
    });
    return [
      bodyOf(done.text)
        .split("\n")
        .filter((line) => line.startsWith("#"))
        .map((line) => line.replace(/ \{#[^}]+\}$/, "")),
      done.report.headingLevelsRebuilt,
    ];
  };
  // Levels the engine wrote are its own: not every heading is at one level.
  assert.deepEqual(levels("# 1 Overview\n\n## 1.1 Scope\n\n## 2.1 Goals\n"), [
    ["# 1 Overview", "## 1.1 Scope", "## 2.1 Goals"],
    0,
  ]);
  // Numbers of one part keep the level: "3 Reasons" stays where it was.
  assert.deepEqual(levels("## 3 Reasons to read\n\n## 2 Ways in\n"), [
    ["## 3 Reasons to read", "## 2 Ways in"],
    0,
  ]);
  // One numbered heading is not an outline.
  assert.deepEqual(levels("## Intro\n\n## 1.2 Scope\n"), [
    ["## Intro", "## 1.2 Scope"],
    0,
  ]);
  // A year or a number without text after it is not a section number.
  assert.deepEqual(levels("## 2024 Report\n\n## 1.5\n\n## 3.1 Scope\n"), [
    ["## 2024 Report", "## 1.5", "## 3.1 Scope"],
    0,
  ]);
});

test("the title is the first top heading, else the file name without its extension", () => {
  const plain = importedDocument(answerWith("Just text.\n"), {
    fileName: "Quarterly review.pptx",
    assetIds: new Map(),
  });
  assert.equal(plain.title, "Quarterly review");
  assert.equal(plain.report.headings, 0);
});
