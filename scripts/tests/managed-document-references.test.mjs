import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUNDLE_PART_FOLDERS,
  DOCUMENT_BUDGETS,
  EMBED_DIRECTIVES,
  addHeadingIds,
  directiveSpecOf,
  documentBodyStart,
  documentReferenceOf,
  isBundlePartPath,
  isResearchDocument,
  parseDocumentBody,
  referencedTargets,
} from "../../server/managed/document-references.mjs";
// DG-268: read from the module, so the file loads (and its tests fail) without it.
import * as documentReferences from "../../server/managed/document-references.mjs";
import { inspectDocument } from "../../server/managed/document-inspection.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { packText } from "../../src/themes/base-theme-data.mjs";

// DG-137 step 1: the Markdown body grammar of a document (directives,
// references, fragments, heading ids) and the heading id writer.
const U = "0f3c1a2b-0000-4000-8000-00000000000a";
const V = "9ab1aaaa-0000-4000-8000-00000000000b";
const D = `ws/${U}`;
/**
 * DG-352: a callout's icon is one of the active pack's illustration icon set; under a pack
 * without such a set (the neutral pack) it is a base line icon, `lucide/<name>` (DG-356).
 */
const ICON_SET = packText.illustrationIconSet;
const BLOCK_ICON_SET = ICON_SET ?? "lucide";
/** A callout with an icon of the active pack's block icon set and `attributes`. */
const callout = (attributes = "") =>
  `:::callout{icon="${BLOCK_ICON_SET}/ai"${attributes}}`;

/** The range of `needle` (or of `[prefix, value]`'s value) in `text`. */
function rangeOf(text, needle) {
  const [prefix, value] = Array.isArray(needle) ? needle : ["", needle];
  const i = text.indexOf(prefix + value);
  assert.notEqual(i, -1, `${prefix}${value} not in ${text}`);
  return [i + prefix.length, i + prefix.length + value.length];
}
const parse = (text) => parseDocumentBody(text, documentBodyStart(text));
/** The front matter of a research document: only there do parts exist (DG-146). */
const RESEARCH_FM = "---\nkind: research\n---\n";
/** Parses `body` as the body of a research document. */
const parseResearch = (body) => parse(RESEARCH_FM + body);
/**
 * Asserts that `text` has exactly one body diagnostic, at `needle` (found in
 * `text`). With `prefix` (front matter) the text parsed is `prefix + text`.
 */
function only(text, code, severity, needle, prefix = "") {
  const { diagnostics } = parseDocumentBody(prefix + text, prefix.length);
  assert.equal(
    diagnostics.length,
    1,
    `${text} -> ${JSON.stringify(diagnostics)}`,
  );
  const [d] = diagnostics;
  const [from, to] = rangeOf(text, needle);
  assert.deepEqual(
    { code: d.code, severity: d.severity, range: d.range },
    { code, severity, range: [from + prefix.length, to + prefix.length] },
    text,
  );
  assert.equal(d.stage, "dialect");
  assert.equal(d.path, "");
  assert.ok(d.message.length > 0 && d.message.length <= 2000);
}
/** `only` for `body` in a research document. */
const onlyInResearch = (body, code, severity, needle) =>
  only(body, code, severity, needle, RESEARCH_FM);
const counter = () => {
  let n = 0;
  return (length) => (n++).toString(36).padStart(length, "0");
};

const EXAMPLE = `---
kind: solution-design
title: Acme
customer: Acme
audience: customer
---

# Executive summary {#s-4k2}

Acme moves 140 QuarkView apps …

::diagram{ref="${D}" lens=visual caption="Target architecture" height=480}

## How data reaches the tenant {#s-9fa}

::story{ref="${D}" step=st-2m1}

:::story{ref="${D}" step=st-7q0}
For Acme the gateway runs in their Frankfurt DMZ.
:::

::element{ref="${D}" node=tenant.qca}
::catalog{ref="catalog/quark/quark-answers"}

## Security {#s-1zz}

::include{ref="ws/${V}" section=s-7c3}
::include{ref="${D}" part=documentation}
::include{ref="${D}" part=notes/interviews.md internal=true}

:::internal
Pricing assumptions for the deal team only.
:::
`;

test("the concept's example document parses without diagnostics", () => {
  const parsed = parse(EXAMPLE);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.directives.map((d) => [
      d.name,
      d.container,
      d.ref ?? null,
      d.fragment ?? null,
      d.internal,
    ]),
    [
      ["diagram", false, { form: "ws", documentId: U }, null, false],
      [
        "story",
        false,
        { form: "ws", documentId: U },
        { step: "st-2m1" },
        false,
      ],
      ["story", true, { form: "ws", documentId: U }, { step: "st-7q0" }, false],
      [
        "element",
        false,
        { form: "ws", documentId: U },
        { node: "tenant.qca" },
        false,
      ],
      [
        "catalog",
        false,
        { form: "catalog", ref: "catalog/quark/quark-answers" },
        null,
        false,
      ],
      [
        "include",
        false,
        { form: "ws", documentId: V },
        { section: "s-7c3" },
        false,
      ],
      [
        "include",
        false,
        { form: "ws", documentId: U },
        { part: "documentation" },
        false,
      ],
      [
        "include",
        false,
        { form: "ws", documentId: U },
        { part: "notes/interviews.md" },
        true,
      ],
      ["internal", true, null, null, true],
    ],
  );
  const [diagram, , override] = parsed.directives;
  assert.deepEqual(diagram.attributes, {
    ref: D,
    lens: "visual",
    caption: "Target architecture",
    height: "480",
  });
  assert.equal(
    EXAMPLE.slice(...diagram.headRange),
    `::diagram{ref="${D}" lens=visual caption="Target architecture" height=480}`,
  );
  assert.deepEqual(diagram.range, diagram.headRange);
  assert.equal(
    EXAMPLE.slice(...diagram.attributeRanges.caption.value),
    "Target architecture",
  );
  assert.equal(EXAMPLE.slice(...diagram.attributeRanges.lens.key), "lens");
  assert.equal(
    EXAMPLE.slice(...override.bodyRange),
    "For Acme the gateway runs in their Frankfurt DMZ.\n",
  );
  assert.equal(
    EXAMPLE.slice(...override.range),
    `:::story{ref="${D}" step=st-7q0}\nFor Acme the gateway runs in their Frankfurt DMZ.\n:::`,
  );
  assert.deepEqual(
    parsed.headings.map((h) => [
      h.level,
      h.text,
      h.id,
      EXAMPLE.slice(...h.range),
    ]),
    [
      [1, "Executive summary", "s-4k2", "# Executive summary {#s-4k2}"],
      [
        2,
        "How data reaches the tenant",
        "s-9fa",
        "## How data reaches the tenant {#s-9fa}",
      ],
      [2, "Security", "s-1zz", "## Security {#s-1zz}"],
    ],
  );
  assert.equal(EXAMPLE.slice(...parsed.headings[0].idRange), "{#s-4k2}");
  assert.deepEqual(inspectDocument(EXAMPLE), { valid: true, diagnostics: [] });
  assert.deepEqual(referencedTargets(parsed), {
    documents: [
      { documentId: U, directives: [0, 1, 2, 3, 6, 7] },
      { documentId: V, directives: [5] },
    ],
    catalog: [{ ref: "catalog/quark/quark-answers", directives: [4] }],
  });
  assert.deepEqual(DOCUMENT_BUDGETS, {
    includeDepth: 3,
    embeds: 60,
    resolvedBytes: 2_000_000,
    sourceBytes: 4_000_000,
  });
});

test("every directive accepts each of its attributes", () => {
  const text = [
    `::diagram{ref=${D}}`,
    `::diagram{ref=${D} lens=technical caption="A, b = c" height=1 internal=false}`,
    `::diagram{ref=${D} lens=visual height=10000 internal=true}`,
    `::story{ref=${D}}`,
    `::story{ref=${D} step=st-abc12345 internal=false}`,
    `::element{ref=${D} node=_tenant}`,
    `::element{ref=${D} node="tenant.qca.inner-1" internal=true}`,
    "::catalog{ref=catalog/aws/rds}",
    "::catalog{ref=catalog/quark/parts/answers internal=false}",
    `::include{ref=${D}}`,
    `::include{ref=${D} section=a}`,
    `::include{ref=${D} part=documentation internal=true}`,
    ":::internal{}",
    ":::",
    ":::guidance",
    ":::",
    `:::diagram{ref=${D}}`,
    "Override caption.",
    ":::",
    `:::element{ref=${D} node=api}`,
    ":::",
    ":::catalog{ref=catalog/aws/rds}",
    ":::",
    "",
  ].join("\n");
  const parsed = parseDocumentBody(text);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.directives.length, 17);
  assert.deepEqual(
    parsed.directives.map((d) => d.fragment ?? null).filter(Boolean),
    [
      { step: "st-abc12345" },
      { node: "_tenant" },
      { node: "tenant.qca.inner-1" },
      { section: "a" },
      { part: "documentation" },
      { node: "api" },
    ],
  );
  assert.ok(
    parsed.directives.every(
      (d) => d.name === "internal" || d.name === "guidance" || d.ref,
    ),
  );
  assert.deepEqual(
    parsed.directives.map((d) => d.internal),
    [
      false,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
    ],
  );
});

test("DG-159: pagebreak, columns and column are known structure directives", () => {
  const text = [
    "Before.",
    "",
    "::pagebreak",
    "",
    ':::columns{ratio="1:2"}',
    ":::column",
    "Left.",
    ":::",
    ":::column",
    "Right.",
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
    ":::",
    "",
  ].join("\n");
  const parsed = parseDocumentBody(text);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.directives.map((d) => d.name),
    ["pagebreak", "columns", "column", "column", "columns", "column", "column"],
  );
  assert.ok(
    parsed.directives.every((d) => !d.ref),
    "none is an embed",
  );
  const bad = parseDocumentBody(
    ':::columns{ratio="1:x"}\n:::column\nA\n:::\n:::\n',
  );
  assert.deepEqual(
    bad.diagnostics.map((d) => [d.code, d.severity]),
    [["wrong-type", "error"]],
  );
  const leaf = parseDocumentBody(":::pagebreak\n:::\n");
  assert.equal(leaf.diagnostics[0]?.code, "wrong-type");
  const wide = parseDocumentBody(':::columns{ratio="1:2:3:4:5"}\n:::\n');
  assert.equal(wide.diagnostics[0]?.code, "wrong-type");
});

test("owner 2026-10-19: a column grid takes divider true or false", () => {
  const grid = (attributes) =>
    `:::columns${attributes}\n:::column\nA\n:::\n:::column\nB\n:::\n:::\n`;
  for (const attributes of [
    '{divider="true"}',
    "{divider=false}",
    '{ratio="1:2" divider="true"}',
  ])
    assert.deepEqual(
      parseDocumentBody(grid(attributes)).diagnostics,
      [],
      attributes,
    );
  const bad = parseDocumentBody(grid('{divider="yes"}'));
  assert.deepEqual(
    bad.diagnostics.map((d) => [d.code, d.severity]),
    [["not-in-enum", "error"]],
  );
  assert.match(bad.diagnostics[0].message, /divider of columns is/);
  const text = grid('{divider="yes"}');
  assert.equal(
    text.slice(...bad.diagnostics[0].range),
    "yes",
    "the value is reported",
  );
  // A column takes no attributes, a divider included.
  const column = parseDocumentBody(
    ':::columns\n:::column{divider="true"}\nA\n:::\n:::column\nB\n:::\n:::\n',
  );
  assert.equal(column.diagnostics[0]?.code, "unknown-prop");
  assert.deepEqual(directiveSpecOf("columns").enums, {
    divider: ["true", "false"],
    size: ["small", "normal", "large"],
  });
});

test("DG-161: image directives and the framing attributes", () => {
  const ok = parseDocumentBody(
    [
      `::image{src="asset:${U}" alt="A" width="60%" align="center" crop="0.1,0,0.5,0.6" caption="C"}`,
      `::image{src=${D} width="480px" align="full"}`,
      `::diagram{ref=${D} width="50%" align="right" crop="0,0,1,1"}`,
      "",
    ].join("\n"),
  );
  assert.deepEqual(ok.diagnostics, []);
  assert.deepEqual(
    ok.directives.map((d) => d.name),
    ["image", "image", "diagram"],
  );
  const bad = parseDocumentBody(
    [
      '::image{src="nope" width="3%" align="top" crop="0.5,0.5,0.6,0.6"}',
      `::diagram{ref=${D} crop="1,2"}`,
      `:::image{src="asset:${U}"}`,
      ":::",
      "",
    ].join("\n"),
  );
  assert.deepEqual(
    bad.diagnostics.map((d) => d.code),
    [
      "bad-ref",
      "wrong-type",
      "not-in-enum",
      "wrong-type",
      "wrong-type",
      "wrong-type",
    ],
  );
});

test("each diagnostic has its code, severity and exact range", () => {
  const cases = [
    ["::note{a=b}\n", "unknown-type", "warning", "note"],
    ["::Diagram{ref=x}\n", "unknown-type", "warning", "Diagram"],
    [`::diagram{ref=${D} zoom=2}\n`, "unknown-prop", "error", "zoom"],
    [":::internal{who=me}\ntext\n:::\n", "unknown-prop", "error", "who"],
    [
      `::include{ref=${D} section=s-1ab part=documentation}\n`,
      "unknown-prop",
      "error",
      "part",
    ],
    // DG-185: a title, or hiding it, only for a whole document.
    [
      `::include{ref=${D} section=s-1ab title=Other}\n`,
      "unknown-prop",
      "error",
      "title",
    ],
    [
      `::include{ref=${D} section=s-1ab heading=false}\n`,
      "unknown-prop",
      "error",
      "heading",
    ],
    [`::include{ref=${D} heading=no}\n`, "not-in-enum", "error", "no"],
    // Owner request 2026-10-21: newpage on any include, true or false.
    [`::include{ref=${D} newpage=never}\n`, "not-in-enum", "error", "never"],
    [
      "::diagram{lens=visual}\n",
      "missing-prop",
      "error",
      "::diagram{lens=visual}",
    ],
    [`::element{ref=${D}}\n`, "missing-prop", "error", `::element{ref=${D}}`],
    [`::diagram{ref=${D} lens=wide}\n`, "not-in-enum", "error", "wide"],
    [
      "::catalog{ref=catalog/quark/x internal=yes}\n",
      "not-in-enum",
      "error",
      "yes",
    ],
    [`::diagram{ref=${D} height=12px}\n`, "wrong-type", "error", "12px"],
    [
      `::diagram{ref=${D} height=0}\n`,
      "out-of-range",
      "error",
      ["height=", "0"],
    ],
    [`::diagram{ref=${D} height=10001}\n`, "out-of-range", "error", "10001"],
    [
      `::diagram{ref=${D} ${"x=1 ".repeat(31)}last=2}\n`,
      "out-of-range",
      "error",
      "last",
    ],
    [
      `::include{section=s-1ab}\n`,
      "missing-prop",
      "error",
      "::include{section=s-1ab}",
    ],
    ["::diagram{ref=ws/abc}\n", "bad-ref", "error", "ws/abc"],
    [`::diagram{ref="${D}/notes"}\n`, "bad-ref", "error", `${D}/notes`],
    [`::story{ref=${D}#step:st-abc}\n`, "bad-ref", "error", `${D}#step:st-abc`],
    [
      `::diagram{ref=ws/${U.toUpperCase()}}\n`,
      "bad-ref",
      "error",
      `ws/${U.toUpperCase()}`,
    ],
    ["::diagram{ref=components/x}\n", "bad-ref", "error", "components/x"],
    ['::diagram{ref=""}\n', "bad-ref", "error", '""'],
    ["::diagram{ref=catalog/quark/x}\n", "bad-ref", "error", "catalog/quark/x"],
    [`::catalog{ref=${D}}\n`, "bad-ref", "error", D],
    [
      "::catalog{ref=catalog/lucide/star}\n",
      "bad-ref",
      "error",
      "catalog/lucide/star",
    ],
    ["::catalog{ref=catalog/quark}\n", "bad-ref", "error", "catalog/quark"],
    [`::story{ref=${D} step=st-1}\n`, "bad-id", "error", ["step=", "st-1"]],
    [`::story{ref=${D} step=ST-abc}\n`, "bad-id", "error", "ST-abc"],
    [`::element{ref=${D} node=1abc}\n`, "bad-id", "error", "1abc"],
    [`::element{ref=${D} node=a..b}\n`, "bad-id", "error", "a..b"],
    [`::element{ref=${D} node="a b"}\n`, "bad-id", "error", "a b"],
    [`::include{ref=${D} section=S-1}\n`, "bad-id", "error", "S-1"],
    [`::include{ref=${D} part=../x}\n`, "bad-id", "error", "../x"],
    [`::include{ref=${D} part=/x}\n`, "bad-id", "error", ["part=", "/x"]],
    [`::include{ref=${D} part=a//b}\n`, "bad-id", "error", "a//b"],
    [
      `::diagram{ref=${D} ref=${D}}\n`,
      "yaml-duplicate-key",
      "error",
      [`${D} `, "ref"],
    ],
    // Malformed directive lines: one diagnostic, no further checks.
    [`::diagram{ref=${D}\n`, "wrong-type", "error", `{ref=${D}`],
    ['::diagram{caption="open}\n', "wrong-type", "error", '"open}'],
    [
      `::diagram[Label]{ref=${D}}\n`,
      "wrong-type",
      "error",
      `[Label]{ref=${D}}`,
    ],
    [`::diagram{ref=${D}} trailing\n`, "wrong-type", "error", "trailing"],
    [`::diagram {ref=${D}}\n`, "wrong-type", "error", `{ref=${D}}`],
    ["::diagram{ref}\n", "wrong-type", "error", "ref"],
    [`::diagram{#main ref=${D}}\n`, "wrong-type", "error", "#main"],
    [`::diagram{ref='${D}'}\n`, "wrong-type", "error", `'${D}'`],
    [`::diagram{ref=${D} caption=}\n`, "wrong-type", "error", "caption="],
    [
      `::diagram{ref="${D}"lens=visual}\n`,
      "wrong-type",
      "error",
      "lens=visual}",
    ],
    ["::diagram{ref=a<b}\n", "wrong-type", "error", "a<b"],
    ["::::story{a=b}\n", "wrong-type", "error", "::::story{a=b}"],
    ["::::\n", "wrong-type", "error", "::::"],
    ["text\n:::\n", "wrong-type", "error", ":::"],
    [":::internal\nopen\n", "wrong-type", "error", ":::internal"],
    ["::internal\n", "wrong-type", "error", "::internal"],
    ["::guidance{}\n", "wrong-type", "error", "::guidance{}"],
    [
      `:::include{ref=${D}}\nbody\n:::\n`,
      "wrong-type",
      "error",
      `:::include{ref=${D}}`,
    ],
    // Heading ids.
    ["# Title {#Intro}\n", "bad-id", "error", "{#Intro}"],
    ["# Title {#}\n", "bad-id", "error", "{#}"],
    ["# Title {#a b}\n", "bad-id", "error", "{#a b}"],
    ["Title {#X}\n=====\n", "bad-id", "error", "{#X}"],
    [
      "# A {#same}\n\n## B {#same}\n",
      "duplicate-id",
      "error",
      ["## B ", "{#same}"],
    ],
  ];
  for (const [text, code, severity, needle] of cases)
    only(text, code, severity, needle);
});

test("an unknown directive is a warning: the document stays valid", async () => {
  const text = "# Notes\n\n::note{a=b}\n";
  const result = inspectDocument(text);
  assert.equal(result.valid, true);
  assert.deepEqual(
    result.diagnostics.map((d) => [d.code, d.severity, d.range]),
    [["unknown-type", "warning", rangeOf(text, ["::", "note"])]],
  );
  const adapter = createContentCompatibility({
    loadEngine() {
      throw new Error("the engine must not load for a doc");
    },
  });
  const warned = await adapter.inspectContent({ kind: "doc", yamlText: text });
  assert.equal(warned.status, "valid");
  assert.equal(warned.canPublish, true);
  assert.equal(warned.issues.length, 1);
  const broken = await adapter.inspectContent({
    kind: "doc",
    yamlText: "::diagram{lens=visual}\n",
  });
  assert.equal(broken.status, "invalid");
  assert.equal(broken.canPublish, false);
  assert.deepEqual(
    broken.issues.map((d) => d.code),
    ["missing-prop"],
  );
});

test("the 61st embed directive is over budget", () => {
  const line = `::diagram{ref=${D}}\n`;
  assert.deepEqual(parseDocumentBody(line.repeat(60)).diagnostics, []);
  const text = `${line.repeat(30)}:::internal\n${`::catalog{ref=catalog/aws/rds}\n`.repeat(30)}:::\n${line}${line}`;
  const { diagnostics } = parseDocumentBody(text);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, "out-of-range");
  const start = text.lastIndexOf(line, text.length - line.length - 1);
  assert.deepEqual(diagnostics[0].range, [start, start + line.length - 1]);
});

test("fenced and indented code hold no directives and no headings", () => {
  for (const text of [
    "```\n::diagram{ref=bad}\n# Not a heading\n:::\n```\n",
    "~~~\n::diagram{ref=bad}\n~~~\n",
    "````md\n```\n::diagram{ref=bad}\n```\n# still code\n````\n",
    "  ~~~~ info string\n::diagram{ref=bad}\n~~~\n~~~~~\n",
    "```\n::diagram{ref=bad}\n# unclosed fence runs to the end\n",
    "    ::diagram{ref=bad}\n    # not a heading\n\n    :::\n",
    "\t::diagram{ref=bad}\n",
    " \t# tab reaches column 4\n",
    "para\n    ::diagram{ref=bad}\n",
  ]) {
    const parsed = parseDocumentBody(text);
    assert.deepEqual(
      [parsed.directives, parsed.headings, parsed.diagnostics],
      [[], [], []],
      text,
    );
  }
  // After the fence closes, and when a backtick info string holds a backtick
  // (not a fence), directives count again.
  for (const text of [
    `\`\`\`js\nx\n\`\`\`\n::diagram{ref=${D}}\n`,
    `\`\`\` a\`b\n::diagram{ref=${D}}\n`,
    `   ::diagram{ref=${D}}   \t\n`,
  ])
    assert.equal(parseDocumentBody(text).directives.length, 1, text);
});

test("lines inside a list item or a blockquote are not directives or headings", () => {
  for (const text of [
    "- ::diagram{ref=bad}\n",
    "* ::x\n+ :::internal\n",
    "1. ::diagram{ref=bad}\n2) # Not read\n",
    "- item\n  ::diagram{ref=bad}\n",
    "- item\n\n  ::diagram{ref=bad}\n  # Heading in a list\n",
    "- item\n  ```\n  :::\n  ```\n",
    "> ::diagram{ref=bad}\n",
    "> # Quoted\n>\n> :::\n",
    "> quote\nlazy ::diagram{ref=bad}\n",
    "- item\nlazy\n===\n",
  ]) {
    const parsed = parseDocumentBody(text);
    assert.deepEqual(
      [parsed.directives, parsed.headings, parsed.diagnostics],
      [[], [], []],
      text,
    );
  }
  // A directive line, a heading or a blank line ends them.
  const text = `- item\n::diagram{ref=${D}}\n> quote\n# Heading\n- item\n\nParagraph\n---\n`;
  const parsed = parseDocumentBody(text);
  assert.equal(parsed.directives.length, 1);
  assert.deepEqual(
    parsed.headings.map((h) => [h.level, h.text, h.setext]),
    [
      [1, "Heading", false],
      [2, "Paragraph", true],
    ],
  );
});

test("containers nest, mark internal content and report unclosed or stray closers", () => {
  const text = [
    ":::internal",
    "Deal notes.",
    `:::story{ref=${D} step=st-abc}`,
    "Override text.",
    `::diagram{ref=ws/${V}}`,
    ":::",
    "## Inside {#s-in}",
    ":::",
    `::catalog{ref=catalog/quark/quark-answers internal=true}`,
    `::diagram{ref=${D} internal=false}`,
    ":::guidance",
    "Write the summary here.",
    ":::",
    "## Outside",
    "",
  ].join("\n");
  const parsed = parseDocumentBody(text);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.directives.map((d) => [d.name, d.container, d.parent, d.internal]),
    [
      ["internal", true, undefined, true],
      ["story", true, 0, true],
      ["diagram", false, 1, true],
      ["catalog", false, undefined, true],
      ["diagram", false, undefined, false],
      ["guidance", true, undefined, false],
    ],
  );
  const [internal, story, , , , guidance] = parsed.directives;
  const firstClose = text.indexOf("\n:::\n") + 1;
  const secondClose = text.indexOf("\n:::\n", firstClose) + 1;
  assert.deepEqual(story.range, [text.indexOf(":::story"), firstClose + 3]);
  assert.equal(
    text.slice(...story.bodyRange),
    `Override text.\n::diagram{ref=ws/${V}}\n`,
  );
  assert.deepEqual(internal.range, [0, secondClose + 3]);
  assert.deepEqual(internal.bodyRange, [":::internal\n".length, secondClose]);
  assert.equal(text.slice(...guidance.bodyRange), "Write the summary here.\n");
  assert.deepEqual(
    parsed.headings.map((h) => [h.text, h.internal, h.parent]),
    [
      ["Inside", true, 0],
      ["Outside", false, undefined],
    ],
  );

  // The innermost container closes first; the outer one is left open.
  const unclosed = `:::internal\n:::story{ref=${D}}\ntext\n:::\n`;
  const result = parseDocumentBody(unclosed);
  assert.deepEqual(
    result.diagnostics.map((d) => [d.code, d.range]),
    [["wrong-type", [0, ":::internal".length]]],
  );
  assert.deepEqual(result.directives[0].range, [0, unclosed.length]);
  assert.deepEqual(result.directives[1].range, [12, unclosed.length - 1]);

  // As in remark-directive, a fence opened inside a container ends at the
  // container's closing line; a fence outside any container hides `:::`.
  const fenced = ":::internal\n```\n:::\nafter\n";
  const inner = parseDocumentBody(fenced);
  assert.deepEqual(inner.diagnostics, []);
  assert.deepEqual(inner.directives[0].range, [0, fenced.indexOf("\nafter")]);
  assert.deepEqual(parseDocumentBody("```\n:::\n```\n").diagnostics, []);
  assert.deepEqual(
    parseDocumentBody(":::internal\n:::\n:::\n:::\n").diagnostics.map((d) => [
      d.code,
      d.range,
    ]),
    [
      ["wrong-type", [16, 19]],
      ["wrong-type", [20, 23]],
    ],
  );
});

test("CRLF input gives the same structure with ranges that exclude CR", () => {
  const crlf = EXAMPLE.replaceAll("\n", "\r\n");
  const lf = parse(EXAMPLE);
  const parsed = parse(crlf);
  assert.deepEqual(parsed.diagnostics, []);
  const slices = (text, p) => [
    ...p.directives.map((d) => [
      d.name,
      d.ref,
      text.slice(...d.headRange),
      text.slice(...d.range).replaceAll("\r\n", "\n"),
    ]),
    ...p.headings.map((h) => [h.id, text.slice(...h.range)]),
  ];
  assert.deepEqual(slices(crlf, parsed), slices(EXAMPLE, lf));
  const override = parsed.directives[2];
  assert.equal(
    crlf.slice(...override.bodyRange),
    "For Acme the gateway runs in their Frankfurt DMZ.\r\n",
  );
  only(
    "::diagram{lens=visual}\r\n",
    "missing-prop",
    "error",
    "::diagram{lens=visual}",
  );
  assert.deepEqual(parseDocumentBody(":::internal\r\n:::\r\n").diagnostics, []);
});

test("ranges count UTF-16 code units after multi-byte characters", () => {
  const text = `é😀 intro\n::diagram{ref=${D} caption="Ünïcode 😀" lens=wide}\n## Café {#café}\n`;
  const { directives, headings, diagnostics } = parseDocumentBody(text);
  assert.equal(directives[0].headRange[0], 10);
  assert.equal(
    text.slice(...directives[0].attributeRanges.caption.value),
    "Ünïcode 😀",
  );
  assert.deepEqual(
    diagnostics.map((d) => [d.code, text.slice(...d.range)]),
    [
      ["not-in-enum", "wide"],
      ["bad-id", "{#café}"],
    ],
  );
  assert.deepEqual(diagnostics[0].range, rangeOf(text, "wide"));
  assert.equal(headings[0].text, "Café");
});

test("the inspection reads the body after the front matter only", () => {
  const text = "---\ntitle: x\n# a YAML comment\n---\n# Body {#bad id}\n";
  const result = inspectDocument(text);
  assert.equal(result.valid, false);
  assert.deepEqual(
    result.diagnostics.map((d) => [d.code, d.range]),
    [["bad-id", rangeOf(text, "{#bad id}")]],
  );
  // Unclosed front matter leaves no body to read.
  assert.deepEqual(
    inspectDocument("---\n# c\n::diagram{ref=bad}\n").diagnostics.map(
      (d) => d.code,
    ),
    ["yaml-syntax"],
  );
  assert.equal(documentBodyStart("﻿# A\n"), 1);
  assert.equal(
    documentBodyStart("---\na: 1\n...\r\nB"),
    "---\na: 1\n...\r\n".length,
  );
  assert.equal(documentBodyStart("---\na: 1\n"), "---\na: 1\n".length);
  assert.equal(documentBodyStart("---"), 0);
});

test("a 2,000,000-byte document is inspected in bounded time", () => {
  const SIZE = 2_000_000;
  const fill = (unit) => {
    const n = Math.floor(SIZE / unit.length);
    return unit.repeat(n) + "x".repeat(SIZE - unit.length * n);
  };
  for (const text of [
    fill(`::diagram{ref=${D} lens=visual}\n`),
    fill("::note{a=b}\n"),
    fill("# Heading {#same}\n"),
    fill(":::\n"),
    fill(":::internal\n"),
    fill('::diagram{caption="\n'),
    fill("```\n::diagram{ref=bad}\n"),
    fill("- a\n  ::b\n"),
    fill("a|b\n|-|-|\n"),
    fill("Title\n=\n"),
    fill("# }\n"),
    `::diagram{${"a=b ".repeat(499_997)}xx`,
    `# ${"{".repeat(SIZE - 3)}}`,
    `::diagram{${Array.from({ length: 180_000 }, (_, i) => `k${i}=v`).join(" ")}`.padEnd(
      SIZE,
      "x",
    ),
  ]) {
    assert.equal(text.length, SIZE);
    const started = performance.now();
    const result = inspectDocument(text);
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 3000, `${text.slice(0, 20)} took ${elapsed} ms`);
    assert.ok(result.diagnostics.length <= 200);
  }
  // Past the memory bounds: one error each, lists stay bounded.
  const directives = parseDocumentBody("::note\n".repeat(2001));
  assert.equal(directives.directives.length, 2000);
  assert.equal(directives.diagnostics.length, 200);
  assert.deepEqual(
    directives.diagnostics
      .filter((d) => d.severity === "error")
      .map((d) => [d.code, d.range]),
    [["out-of-range", [2000 * 7, 2000 * 7 + 6]]],
  );
  assert.equal(inspectDocument("::note\n".repeat(2001)).valid, false);
  const headings = parseDocumentBody("# h\n".repeat(10001));
  assert.equal(headings.headings.length, 10000);
  assert.deepEqual(
    headings.diagnostics.map((d) => [d.code, d.range]),
    [["out-of-range", [40000, 40003]]],
  );
});

test("diagnostics are capped at 200 and an error always survives the cap", () => {
  assert.equal(parseDocumentBody(":::\n".repeat(300)).diagnostics.length, 200);
  const text = `${"::note\n".repeat(250)}::diagram\n`;
  const { diagnostics } = parseDocumentBody(text);
  assert.equal(diagnostics.length, 200);
  assert.deepEqual(
    diagnostics.filter((d) => d.severity === "error").map((d) => d.code),
    ["missing-prop"],
  );
  assert.equal(inspectDocument(text).valid, false);
});

test("messages never quote attribute values", () => {
  const text =
    '::diagram{ref="ws/secret-token-123" lens="secret lens" height=secret caption="secret"}\n' +
    "::story{ref=catalog/secret/x step=secret}\n# Secret {#Secret}\n";
  const { diagnostics } = parseDocumentBody(text);
  assert.ok(diagnostics.length >= 5);
  for (const d of diagnostics) assert.ok(!/secret/i.test(d.message), d.message);
});

test("references: ws/<uuid> exactly, catalog/<pack>/<entry>", () => {
  assert.deepEqual(documentReferenceOf(D), { form: "ws", documentId: U });
  assert.deepEqual(documentReferenceOf("catalog/aws/rds"), {
    form: "catalog",
    ref: "catalog/aws/rds",
  });
  for (const bad of [
    `${D}/x`,
    `${D}.yaml`,
    "ws/components/x",
    `WS/${U}`,
    "catalog/lucide/star",
    "catalog/AWS/rds",
    "catalog/aws",
    `catalog/${"a/".repeat(9)}b`,
    "",
    null,
  ])
    assert.equal(documentReferenceOf(bad), null, String(bad));
  // A malformed directive names no target, even with a valid ref.
  const parsed = parseDocumentBody(
    `::diagram{ref=${D} tail\n::catalog{ref=catalog/aws/rds}\n`,
  );
  assert.deepEqual(referencedTargets(parsed), {
    documents: [],
    catalog: [{ ref: "catalog/aws/rds", directives: [1] }],
  });
  assert.throws(() => parseDocumentBody(null), TypeError);
  for (const start of [-1, 1.5, 2])
    assert.throws(() => parseDocumentBody("x", start), RangeError);
});

test("addHeadingIds adds ids only where missing and keeps every other byte", () => {
  const source = [
    "---",
    "title: x",
    "# not a heading",
    "---",
    "# One",
    "",
    "## Two ##",
    "",
    "### Three {#keep-me}",
    "",
    "#",
    "",
    "Setext line one",
    "line two",
    "======",
    "",
    "```",
    "# in code",
    "```",
    "",
    "    # indented",
    "",
    "> # quoted",
    "",
    "- # listed",
    "",
    "#### Bad {#Nope}",
    "",
    ":::internal",
    "##### Five\t",
    ":::",
    "",
    "Trailing spaces   ",
    "---",
    "",
  ].join("\n");
  const result = addHeadingIds(source, { randomId: counter() });
  assert.equal(result.added, 6);
  assert.equal(
    result.text,
    source
      .replace("# One", "# One {#s-000}")
      .replace("## Two ##", "## Two {#s-001} ##")
      .replace("\n#\n", "\n# {#s-002}\n")
      .replace("line two\n", "line two {#s-003}\n")
      .replace("##### Five\t", "##### Five {#s-004}\t")
      .replace("Trailing spaces   ", "Trailing spaces {#s-005}   "),
  );
  assert.equal(result.text.replace(/ \{#s-[0-9a-z]+\}/g, ""), source);
  const reparsed = parse(result.text);
  assert.deepEqual(
    reparsed.headings.map((h) => h.id),
    ["s-000", "s-001", "keep-me", "s-002", "s-003", null, "s-004", "s-005"],
  );
  assert.deepEqual(
    reparsed.diagnostics.map((d) => d.code),
    ["bad-id"],
  );
  // Idempotent: a second run adds nothing and returns the same text.
  const again = addHeadingIds(result.text, { randomId: counter() });
  assert.deepEqual(again, { text: result.text, added: 0 });
});

test("addHeadingIds never generates a reserved id; reuseId may give one back", () => {
  const source = "# One\n\n## Two\n";
  // counter() draws s-000 and s-001 first: both reserved, so the writer draws again.
  const result = addHeadingIds(source, {
    randomId: counter(),
    reserved: ["s-000", "s-001"],
  });
  assert.deepEqual(
    parse(result.text).headings.map((h) => h.id),
    ["s-002", "s-003"],
  );
  const reused = addHeadingIds(source, {
    randomId: counter(),
    reuseId: (heading) => (heading.text === "Two" ? "s-000" : undefined),
    reserved: ["s-000"],
  });
  assert.deepEqual(
    parse(reused.text).headings.map((h) => h.id),
    ["s-001", "s-000"],
  );
});

// DG-146 step 1: research bundle parts in the shared parser. A part is a
// top-level `::part{path=…}` line, its own front matter on the next line, then
// its body up to the next marker or the end of the text.
const TOPIC = `---
kind: research
type: Research Topic
title: Bundle
---

# Topic {#s-top}

Why this research.

`;
/** One part: marker, front matter and body, with each line ending `nl`. */
const partOf = (path, body, nl = "\n") =>
  [
    `::part{path="${path}"}`,
    "---",
    "type: Research Note",
    `title: ${path}`,
    "---",
    ...body.split("\n"),
  ].join(nl);
/** The parts a bundle of `pieces` (topic first) must report, from the pieces' lengths. */
function expectedParts(pieces, nl = "\n") {
  const parts = [];
  let at = pieces[0].length;
  pieces.slice(1).forEach((piece, i) => {
    const marker = piece.slice(0, piece.indexOf(nl));
    const fmStart = at + marker.length + nl.length;
    const yamlStart = fmStart + 3 + nl.length;
    const closeStart =
      at +
      piece.indexOf(`${nl}---${nl}`, marker.length + nl.length + 3) +
      nl.length;
    const fmEnd = closeStart + 3 + nl.length;
    parts.push({
      path: marker.slice('::part{path="'.length, -2),
      start: at,
      markerRange: [at, at + marker.length],
      frontMatter: {
        start: fmStart,
        end: fmEnd,
        yamlRange: [yamlStart, closeStart],
        closed: true,
      },
      bodyStart: fmEnd,
      end: at + piece.length,
      directive: i,
    });
    at += piece.length;
  });
  return parts;
}

test("a research bundle: the topic, then parts with marker, front matter and body ranges", () => {
  for (const nl of ["\n", "\r\n"]) {
    const pieces = [
      TOPIC.replaceAll("\n", nl),
      partOf("notes/interviews", `# Interviews\n\nNotes.\n\n`, nl),
      partOf("outputs/report", `# Report\n\n`, nl),
      partOf("sources/paper-1.pdf", `Cited.\n\n`, nl),
      partOf("notes/a/b/c", `## Deep\n`, nl),
    ];
    const text = pieces.join("");
    const parsed = parse(text);
    assert.deepEqual(parsed.diagnostics, [], JSON.stringify(nl));
    assert.deepEqual(parsed.parts, expectedParts(pieces, nl));
    // Markers are directives named part with only path, never embeds or references.
    assert.deepEqual(
      parsed.directives.map((d) => [d.name, d.container, d.attributes, d.ref]),
      parsed.parts.map((p) => ["part", false, { path: p.path }, undefined]),
    );
    assert.ok(!EMBED_DIRECTIVES.includes("part"));
    assert.deepEqual(referencedTargets(parsed), { documents: [], catalog: [] });
    // Headings come from the topic and the part bodies only.
    assert.deepEqual(
      parsed.headings.map((h) => h.text),
      ["Topic", "Interviews", "Report", "Deep"],
    );
  }
});

// A text with nested lists, quotes, fences, a container, directives and
// headings but no part marker. NO_MARKER_BASE is what the parser gave for it
// before DG-146: the base parser (540d245b) run on this exact text.
const NO_MARKER_SAMPLE = [
  "# Title {#intro}",
  "",
  "Intro text with ::partial inline.",
  "",
  "- item one",
  "  - nested",
  "    > quoted in a list",
  "    ::note",
  "- item two",
  "",
  "  ```js",
  "  ::diagram{ref=ws/0f3c1a2b-0000-4000-8000-00000000000a}",
  "  ```",
  "",
  "1. ordered",
  "   ## not a heading",
  "",
  "> quote line",
  "> > nested quote",
  ">     ::partial{x=1}",
  "",
  ":::internal",
  "## Internal {#inside}",
  "::diagram{ref=ws/0f3c1a2b-0000-4000-8000-00000000000a}",
  ":::",
  "",
  "~~~",
  "::note",
  "~~~",
  "",
  "    ::indented code",
  "",
  "Setext",
  "------",
  "",
  "::partial{x=1}",
  "::diagram{ref=bad}",
  "## Again {#intro}",
  "",
].join("\n");
const NO_MARKER_BASE = {
  directives: [
    {
      name: "internal",
      container: true,
      attributes: {},
      attributeRanges: {},
      range: [277, 369],
      headRange: [277, 288],
      nameRange: [280, 288],
      internal: true,
      bodyRange: [289, 366],
    },
    {
      name: "diagram",
      container: false,
      attributes: { ref: "ws/0f3c1a2b-0000-4000-8000-00000000000a" },
      attributeRanges: { ref: { key: [321, 324], value: [325, 364] } },
      range: [311, 365],
      headRange: [311, 365],
      nameRange: [313, 320],
      internal: true,
      parent: 0,
      ref: { form: "ws", documentId: "0f3c1a2b-0000-4000-8000-00000000000a" },
    },
    {
      name: "partial",
      container: false,
      attributes: { x: "1" },
      attributeRanges: { x: { key: [433, 434], value: [435, 436] } },
      range: [423, 437],
      headRange: [423, 437],
      nameRange: [425, 432],
      internal: false,
    },
    {
      name: "diagram",
      container: false,
      attributes: { ref: "bad" },
      attributeRanges: { ref: { key: [448, 451], value: [452, 455] } },
      range: [438, 456],
      headRange: [438, 456],
      nameRange: [440, 447],
      internal: false,
    },
  ],
  headings: [
    {
      level: 1,
      text: "Title",
      id: "intro",
      range: [0, 16],
      textRange: [2, 7],
      setext: false,
      internal: false,
      idRange: [8, 16],
    },
    {
      level: 2,
      text: "Internal",
      id: "inside",
      range: [289, 310],
      textRange: [292, 300],
      setext: false,
      internal: true,
      parent: 0,
      idRange: [301, 310],
    },
    {
      level: 2,
      text: "Setext",
      id: null,
      range: [408, 421],
      textRange: [408, 414],
      setext: true,
      internal: false,
    },
    {
      level: 2,
      text: "Again",
      id: "intro",
      range: [457, 474],
      textRange: [460, 465],
      setext: false,
      internal: false,
      idRange: [466, 474],
    },
  ],
  diagnostics: [
    {
      stage: "dialect",
      code: "unknown-type",
      severity: "warning",
      path: "",
      message:
        'Atlas does not know the directive "partial"; it is shown as written.',
      range: [425, 432],
    },
    {
      stage: "dialect",
      code: "bad-ref",
      severity: "error",
      path: "",
      message: "diagram takes a reference ws/<document id>.",
      range: [452, 455],
    },
    {
      stage: "dialect",
      code: "duplicate-id",
      severity: "error",
      path: "",
      message:
        "Another heading in this document already uses this id; give each heading its own id.",
      range: [466, 474],
    },
  ],
};

test("a text without a part marker has no parts and is read as before", () => {
  for (const text of [EXAMPLE, "", "# Title\n\nText\n", "::partial{x=1}\n"]) {
    const parsed = parse(text);
    assert.deepEqual(Object.keys(parsed), [
      "directives",
      "headings",
      "diagnostics",
      "parts",
      "heroSynthesised",
    ]);
    assert.deepEqual(parsed.parts, []);
  }
  // `::partial` is an unknown directive, not a marker.
  assert.deepEqual(
    parse("::partial{x=1}\n").diagnostics.map((d) => d.code),
    ["unknown-type"],
  );
  // The whole result is the base parser's, with an empty parts list added.
  assert.deepEqual(parseDocumentBody(NO_MARKER_SAMPLE), {
    ...NO_MARKER_BASE,
    parts: [],
    heroSynthesised: true,
  });
});

test("a part marker inside a container, a list or a quote is an error and no boundary", () => {
  const marker = '::part{path="notes/x"}';
  for (const text of [
    `:::internal\n${marker}\n---\ntitle: x\n---\n:::\n`,
    `:::guidance\n${marker}\n:::\n`,
    `:::diagram{ref=${D}}\n${marker}\n:::\n`,
    `- ${marker}\n`,
    `- item\n  ${marker}\n`,
    `1. item\n\n   - ${marker}\n`,
    `> ${marker}\n`,
    `> quote\n>${marker}\n`,
    `- item\n  > ${marker}\n`,
    `>    ${marker}\n`,
    `>\t${marker}\n`,
    `-    ${marker}\n`,
  ]) {
    const parsed = parseResearch(text);
    assert.deepEqual(parsed.parts, [], text);
    const errors = parsed.diagnostics.map((d) => [
      d.code,
      d.severity,
      (RESEARCH_FM + text).slice(...d.range),
    ]);
    assert.deepEqual(errors, [["wrong-type", "error", marker]], text);
  }
  // In code (fenced, indented, or fenced inside a list item or quote) it is nothing.
  for (const text of [
    `\`\`\`\n${marker}\n---\n\`\`\`\n`,
    `~~~md\n${marker}\n~~~\n`,
    `    ${marker}\n`,
    `- item\n  \`\`\`\n  ${marker}\n  \`\`\`\n`,
    `- \`\`\`\n  ${marker}\n  \`\`\`\n`,
    `> \`\`\`\n> ${marker}\n> \`\`\`\n`,
    `:::internal\n\`\`\`\n${marker}\n\`\`\`\n:::\n`,
    // Indented code: five or more columns past a quote or list marker.
    `>     ${marker}\n`,
    `>\t\t${marker}\n`,
    `> >     ${marker}\n`,
    `-     ${marker}\n`,
    `1.      ${marker}\n`,
    `- >     ${marker}\n`,
    `- item\n      ${marker}\n`,
  ]) {
    const parsed = parseResearch(text);
    assert.deepEqual([parsed.parts, parsed.diagnostics], [[], []], text);
  }
  // A marker right after a list or quote ends it and is a boundary.
  const after = `- item\n${marker}\n---\n---\n> quote\n${marker.replace("x", "y")}\n---\n---\n`;
  assert.deepEqual(
    parseResearch(after).parts.map((p) => p.path),
    ["notes/x", "notes/y"],
  );
  assert.deepEqual(parseResearch(after).diagnostics, []);
});

test("each part diagnostic has its code, severity and exact range", () => {
  const fm = "---\ntitle: x\n---\n";
  onlyInResearch(
    '::part{path="notes/x"}\nNo front matter.\n',
    "missing-field",
    "error",
    '::part{path="notes/x"}',
  );
  onlyInResearch(
    '::part{path="notes/x"}',
    "missing-field",
    "error",
    '::part{path="notes/x"}',
  );
  onlyInResearch(
    '::part{path="notes/x"}\n --- \n---\n',
    "missing-field",
    "error",
    '::part{path="notes/x"}',
  );
  onlyInResearch(
    '::part{path="notes/x"}\n---\ntitle: x\n# Not a heading\n',
    "yaml-syntax",
    "error",
    "---",
  );
  onlyInResearch('::part{path="notes/x"}\n---', "yaml-syntax", "error", "---");
  onlyInResearch(
    `::part{path="notes/x"}\n${fm}::part{path="notes/x"}\n${fm}`,
    "duplicate-id",
    "error",
    [`${fm}::part{path="`, "notes/x"],
  );
  onlyInResearch(
    `::part{path="drafts/x"}\n${fm}`,
    "not-in-enum",
    "error",
    "drafts/x",
  );
  onlyInResearch(
    `::part{path=documentation}\n${fm}`,
    "not-in-enum",
    "error",
    "documentation",
  );
  for (const path of [
    ".",
    "..",
    "notes/./x",
    "notes/../x",
    "notes/",
    "notes//x",
    "/notes/x",
    "notes/-x",
    "notes/a b",
    "notes/a/b/c/d/e/f/g/h",
    `notes/${"x".repeat(507)}`,
  ])
    onlyInResearch(`::part{path="${path}"}\n${fm}`, "bad-id", "error", [
      'path="',
      path,
    ]);
  // 512 characters and 8 segments are the limits.
  for (const path of [`notes/${"x".repeat(506)}`, "notes/a/b/c/d/e/f/g"])
    assert.deepEqual(
      parseResearch(`::part{path="${path}"}\n${fm}`).diagnostics,
      [],
      path,
    );
  onlyInResearch(`::part\n${fm}`, "missing-prop", "error", "::part");
  onlyInResearch(
    `::part{path="notes/x" ref=${D}}\n${fm}`,
    "unknown-prop",
    "error",
    "ref",
  );
  onlyInResearch(
    ':::part{path="notes/x"}\n:::\n',
    "wrong-type",
    "error",
    ':::part{path="notes/x"}',
  );
  onlyInResearch(
    `::part{path="notes/x}\n${fm}`,
    "wrong-type",
    "error",
    '"notes/x}',
  );
  // Every top-level marker is a boundary, whatever its path; a bad one has path null.
  const text = `::part{path="notes/x"}\n${fm}::part{path="drafts/x"}\n${fm}::part\n${fm}::part{path="notes/x"}\n${fm}::part{path="notes/y}\n${fm}`;
  assert.deepEqual(
    parseResearch(text).parts.map((p) => p.path),
    ["notes/x", null, null, "notes/x", null],
  );
  // An unclosed part front matter takes the rest of the text.
  // Offsets count from the start of the text, past the research front matter.
  const n = RESEARCH_FM.length;
  const unclosed = `${RESEARCH_FM}::part{path="notes/x"}\n---\ntitle: x\n::part{path="notes/y"}\n# Data\n`;
  assert.deepEqual(parse(unclosed).parts, [
    {
      path: "notes/x",
      start: n,
      markerRange: [n, n + 22],
      frontMatter: {
        start: n + 23,
        end: unclosed.length,
        yamlRange: [n + 27, unclosed.length],
        closed: false,
      },
      bodyStart: unclosed.length,
      end: unclosed.length,
      directive: 0,
    },
  ]);
  const missing = '::part{path="notes/x"}\n# Body\n';
  assert.deepEqual(parseResearch(missing).parts[0].frontMatter, null);
  assert.equal(parseResearch(missing).parts[0].bodyStart, n + 23);
  assert.deepEqual(
    parseResearch(missing).headings.map((h) => h.text),
    ["Body"],
  );
});

test("a part's front matter is data: no heading, id, directive, list, quote or fence", () => {
  const yaml = [
    "type: Research Note",
    "title: x",
    "## Not a heading {#s-yml}",
    `::diagram{ref=bad}`,
    "- not a list",
    "> not a quote",
    "```",
    "description: one line",
    "===",
  ].join("\n");
  for (const close of ["---", "..."]) {
    const text = `${TOPIC}::part{path="notes/x"}\n---\n${yaml}\n${close}\n## Body {#s-yml}\n\nText\n`;
    const parsed = parse(text);
    assert.deepEqual(parsed.diagnostics, [], close);
    assert.deepEqual(
      parsed.headings.map((h) => [h.text, h.id]),
      [
        ["Topic", "s-top"],
        ["Body", "s-yml"],
      ],
    );
    assert.deepEqual(
      parsed.directives.map((d) => d.name),
      ["part"],
    );
    const [part] = parsed.parts;
    assert.equal(text.slice(...part.frontMatter.yamlRange), `${yaml}\n`);
    assert.equal(
      text.slice(part.bodyStart, part.end),
      "## Body {#s-yml}\n\nText\n",
    );
  }
  // A YAML line followed by the closing --- is never a setext heading.
  const setext = '::part{path="notes/x"}\n---\ntitle: x\n---\nBody\n';
  assert.deepEqual(parseResearch(setext).headings, []);
});

test("addHeadingIds on a bundle adds ids only in the topic and part bodies", () => {
  const source = [
    "---",
    "kind: research",
    "title: Bundle",
    "---",
    "# Topic",
    "",
    '::part{path="notes/x"}',
    "---",
    "title: x",
    "## Not a heading",
    "---",
    "## Note",
    "",
    '::part{path="outputs/y"}',
    "---",
    "title: y",
    "...",
    "Report",
    "======",
    "",
  ].join("\n");
  const result = addHeadingIds(source, { randomId: counter() });
  assert.equal(
    result.text,
    source
      .replace("# Topic", "# Topic {#s-000}")
      .replace("## Note", "## Note {#s-001}")
      .replace("Report\n", "Report {#s-002}\n"),
  );
  assert.equal(result.added, 3);
  assert.deepEqual(parse(result.text).diagnostics, []);
});

test("part markers count toward the directive bound, never toward embeds", () => {
  const fm = "---\ntitle: x\n---\n";
  const embeds = `::diagram{ref=${D}}\n`.repeat(DOCUMENT_BUDGETS.embeds);
  const markers = Array.from(
    { length: 5 },
    (_, i) => `::part{path="notes/n${i}"}\n${fm}`,
  ).join("");
  assert.deepEqual(parseResearch(embeds + markers).diagnostics, []);
  // 2001 markers: the last is past the directive and the part bound: still a
  // boundary, but no entry, no check and one error (the directive bound's).
  const many =
    RESEARCH_FM +
    Array.from(
      { length: 2001 },
      (_, i) => `::part{path="notes/n${i}"}\n${fm}`,
    ).join("");
  const parsed = parse(many);
  assert.equal(parsed.directives.length, 2000);
  assert.equal(parsed.parts.length, 2000);
  assert.deepEqual(
    parsed.diagnostics.map((d) => [d.code, many.slice(...d.range), d.message]),
    [
      [
        "out-of-range",
        '::part{path="notes/n2000"}',
        "A document holds at most 2000 directives.",
      ],
    ],
  );
  const last = parsed.parts.at(-1);
  assert.equal(last.path, "notes/n1999");
  assert.equal(last.directive, 1999);
  // DG-146: the last recorded part ends at the first marker past the bound.
  assert.equal(last.end, many.indexOf('::part{path="notes/n2000"}'));
});

test("at most 2000 parts are recorded; a later marker is still a boundary", () => {
  const fm = "---\ntitle: x\n---\n";
  const markers = (n, name) =>
    Array.from(
      { length: n },
      (_, i) => `::part{path="notes/${name}${i}"}\n${fm}`,
    ).join("");
  // 2,500 markers: 2,000 entries and one out-of-range error.
  const many = RESEARCH_FM + markers(2500, "n");
  const parsed = parse(many);
  assert.equal(parsed.parts.length, 2000);
  assert.deepEqual(
    parsed.diagnostics.map((d) => [d.code, many.slice(...d.range)]),
    [["out-of-range", '::part{path="notes/n2000"}']],
  );
  assert.equal(
    parsed.parts.at(-1).end,
    many.indexOf('::part{path="notes/n2000"}'),
  );
  // The part bound alone: 1,000 containers fill half the directive bound, so
  // markers 1,001 to 2,000 are entries with a null path and the 2,001st is
  // past the part bound. Its front matter is still data, and nothing past
  // the bound is checked (the last marker has no front matter).
  const text =
    RESEARCH_FM +
    ":::internal\n:::\n".repeat(1000) +
    markers(2000, "m") +
    '::part{path="notes/late"}\n---\n# Hidden\n---\n# Shown\n' +
    "::part\n# After\n";
  const bounded = parse(text);
  assert.equal(bounded.parts.length, 2000);
  assert.deepEqual(
    bounded.diagnostics.map((d) => [d.code, text.slice(...d.range), d.message]),
    [
      [
        "out-of-range",
        '::part{path="notes/m1000"}',
        "A document holds at most 2000 directives.",
      ],
      [
        "out-of-range",
        '::part{path="notes/late"}',
        "A document holds at most 2000 parts.",
      ],
    ],
  );
  assert.deepEqual(
    bounded.headings.map((h) => h.text),
    ["Shown", "After"],
  );
  const last = bounded.parts.at(-1);
  assert.equal(last.path, null);
  assert.equal(last.end, text.indexOf('::part{path="notes/late"}'));
  // Bare markers (a hostile save): bounded entries and kept diagnostics.
  const bare = parseResearch("::part\n".repeat(300_000));
  assert.equal(bare.parts.length, 2000);
  assert.equal(bare.diagnostics.length, 200);
});

test("a research document: a front-matter line `kind: research`, the one rule for parts", () => {
  for (const front of [
    "kind: research",
    'kind: "research"',
    "kind: 'research'",
    "kind:\tresearch  # a bundle",
    "title: x\nkind: research\nstatus: draft",
  ]) {
    const text = `---\n${front}\n---\n::part{path="notes/a"}\n---\ntitle: a\n---\n`;
    assert.equal(isResearchDocument(text), true, front);
    assert.equal(
      isResearchDocument(text.replaceAll("\n", "\r\n")),
      true,
      front,
    );
    assert.equal(isResearchDocument(`\ufeff${text}`), true, front);
    assert.equal(parse(text).parts.length, 1, front);
  }
  for (const text of [
    '::part{path="notes/a"}\n---\ntitle: a\n---\n',
    "---\nkind: solution-design\n---\n",
    "---\nkind: research#x\n---\n",
    "---\nkind: researchers\n---\n",
    "---\n  kind: research\n---\n",
    "# Body\n\nkind: research\n",
    "---\ntitle: x\n---\nkind: research\n",
    " ---\nkind: research\n---\n",
  ])
    assert.equal(isResearchDocument(text), false, text);
  // Without a body start there is no front matter: never a research document.
  const text = `${RESEARCH_FM}::part{path="notes/a"}\n---\ntitle: a\n---\n`;
  assert.deepEqual(parseDocumentBody(text).parts, []);
});

test("outside a research document every ::part line is one warning and no boundary", () => {
  const marker = '::part{path="notes/x"}';
  const diagram = `::diagram{ref=${D}}`;
  for (const front of ["", "---\nkind: solution-design\ntitle: A\n---\n"]) {
    for (const body of [
      `${marker}\nText.\n\n${diagram}\n`,
      `${marker}\n---\n${diagram}\n---\n`,
      `${marker}\n---\n${diagram}\n`,
      `::part{path="chapter1"}\n---\n${diagram}\n---\n`,
      `::part\n---\n${diagram}\n---\n`,
      `::part{path="notes/x" ref=${D}}\n${diagram}\n`,
      `- ${marker}\n\n${diagram}\n`,
      `> ${marker}\n\n${diagram}\n`,
      `- item\n  > ${marker}\n\n${diagram}\n`,
      `:::internal\n${marker}\n:::\n${diagram}\n`,
      `:::part{path="notes/x"}\n${diagram}\n:::\n`,
    ]) {
      const text = front + body;
      const parsed = parse(text);
      assert.deepEqual(parsed.parts, [], text);
      assert.deepEqual(
        parsed.diagnostics.map((d) => [
          d.code,
          d.severity,
          d.message,
          /^:::?part/.test(text.slice(...d.range)),
        ]),
        [
          [
            "wrong-type",
            "warning",
            "Parts belong to research documents, whose front matter says `kind: research`.",
            true,
          ],
        ],
        text,
      );
      // The diagram after the marker is a directive, as in any document.
      assert.ok(
        parsed.directives.some(
          (d) => d.name === "diagram" && d.attributes.ref === D,
        ),
        text,
      );
    }
    // In code it stays code.
    const code = `${front}\`\`\`\n${marker}\n---\n\`\`\`\n`;
    assert.deepEqual(parse(code).diagnostics, [], code);
  }
});

test("part paths: the exported folders and validity check", () => {
  assert.deepEqual(BUNDLE_PART_FOLDERS, ["notes", "outputs", "sources"]);
  assert.ok(Object.isFrozen(BUNDLE_PART_FOLDERS));
  for (const path of ["notes/x", "outputs/a.b_c-d", "sources/x/y", "notes"])
    assert.equal(isBundlePartPath(path), true, path);
  for (const path of [
    "documentation",
    "drafts/x",
    "notes/../x",
    "",
    null,
    42,
    "Notes/x",
  ])
    assert.equal(isBundlePartPath(path), false, String(path));
});

test("part messages never quote the path", () => {
  const fm = "---\ntitle: x\n---\n";
  const text = `${RESEARCH_FM}::part{path="secret/x"}\n${fm}::part{path="notes/secret/../x"}\n${fm}::part{path="notes/secret"}\n${fm}::part{path="notes/secret"}\nsecret\n:::internal\n::part{path="notes/secret"}\n:::\n- ::part{path="notes/secret"}\n::part{path="notes/secretz"}\n---\nsecret: 1\n`;
  const { diagnostics } = parse(text);
  assert.deepEqual(
    diagnostics.map((d) => d.code),
    [
      "not-in-enum",
      "bad-id",
      "missing-field",
      "duplicate-id",
      "wrong-type",
      "wrong-type",
      "yaml-syntax",
    ],
  );
  for (const d of diagnostics) assert.ok(!/secret/i.test(d.message), d.message);
});

test("DG-167: whitepaper blocks nest in columns, a band does not, and a card frame is a figure attribute", () => {
  const block = callout();
  const ok = `:::columns\n:::column\n${block}\nx\n:::\n:::\n:::column\n:::quote{by="A"}\nq\n:::\n:::\n:::\n\n::image{src="asset:${U}" alt="x" frame="card"}\n\n::diagram{ref="${D}" frame="card"}\n`;
  assert.deepEqual(parse(ok).diagnostics, []);
  const band =
    ":::columns\n:::column\n:::band\nx\n:::\n:::\n:::column\ny\n:::\n:::\n";
  assert.deepEqual(
    parse(band).diagnostics.map((d) => [d.code, band.slice(...d.range)]),
    [["wrong-type", ":::band"]],
  );
  const frame = `::image{src="asset:${U}" alt="x" frame="round"}\n`;
  assert.deepEqual(
    parse(frame).diagnostics.map((d) => [d.code, d.range]),
    [["not-in-enum", rangeOf(frame, ['frame="', "round"])]],
  );
});

test("DG-467: a diagram takes frame none, plain or card; another value, and none or plain on an image, are not in its enum", () => {
  const ok = ["none", "plain", "card"]
    .map((frame) => `::diagram{ref="${D}" frame="${frame}"}\n`)
    .join("\n");
  assert.deepEqual(parse(ok).diagnostics, []);
  const odd = `::diagram{ref="${D}" frame="shadow"}\n`;
  assert.deepEqual(
    parse(odd).diagnostics.map((d) => [d.code, d.range]),
    [["not-in-enum", rangeOf(odd, ['frame="', "shadow"])]],
  );
  // Only a diagram takes them: an image's frame stays card only.
  for (const frame of ["none", "plain"]) {
    const image = `::image{src="asset:${U}" alt="x" frame="${frame}"}\n`;
    assert.deepEqual(
      parse(image).diagnostics.map((d) => [d.code, d.range]),
      [["not-in-enum", rangeOf(image, ['frame="', frame])]],
      frame,
    );
  }
});

test("DG-177: every reference takes its own text, a diagram its look, a catalog entry its picture's size", () => {
  const ok = [
    `::diagram{ref="${D}" title="Flow" description="How data moves." caption="Source: ops" background="color" dots="true" titlecard="false" legend="true"}`,
    `::image{src="asset:${U}" alt="x" title="Lobby" description="The front door."}`,
    `::story{ref="${D}" title="Tour" caption="End" background="none" dots="false" width="60%" align="center" frame="card"}`,
    `::element{ref="${D}" node="api" title="API" description="The gateway." caption="Owned by ops"}`,
    `::catalog{ref="catalog/aws/compute/lambda" title="Lambda" caption="Runs code" width="96px" align="center"}`,
  ].join("\n\n");
  assert.deepEqual(parse(`${ok}\n`).diagnostics, []);
  const bad = `::diagram{ref="${D}" background="blue" legend="yes" title=""}\n`;
  assert.deepEqual(
    parse(bad).diagnostics.map((d) => [d.code, bad.slice(...d.range)]),
    [
      ["not-in-enum", "blue"],
      ["not-in-enum", "yes"],
      ["wrong-type", '""'],
    ],
  );
  // The look is a diagram's: a catalog entry is a picture, not a drawing.
  const look = `::catalog{ref="catalog/aws/compute/lambda" dots="true"}\n`;
  assert.deepEqual(
    parse(look).diagnostics.map((d) => d.code),
    ["unknown-prop"],
  );
});

test("owner request 2026-10-19: a picture takes a shape and a fit; a diagram, story or catalog entry can hide its hover card", () => {
  const ok = [
    `::image{src="asset:${U}" alt="x" aspect=16:9}`,
    `::image{src="asset:${U}" alt="x" width="100%" aspect="1:1" fit="contain"}`,
    `::image{src="asset:${U}" alt="x" aspect="9:16" fit="cover"}`,
    `::diagram{ref="${D}" details="false"}`,
    `::story{ref="${D}" details="true"}`,
    `::catalog{ref="catalog/aws/compute/lambda" details="false"}`,
  ].join("\n\n");
  assert.deepEqual(parse(`${ok}\n`).diagnostics, []);
  const bad = `::image{src="asset:${U}" aspect="5:4" fit="stretch"}\n\n::diagram{ref="${D}" details="off"}\n`;
  assert.deepEqual(
    parse(bad).diagnostics.map((d) => [d.code, bad.slice(...d.range)]),
    [
      ["not-in-enum", "5:4"],
      ["not-in-enum", "stretch"],
      ["not-in-enum", "off"],
    ],
  );
  // A shape is a picture's; a hover card is a diagram's, story's or catalog entry's.
  const wrong = `::diagram{ref="${D}" aspect="16:9"}\n\n::image{src="asset:${U}" details="false"}\n\n::element{ref="${D}" node="api" details="false"}\n`;
  assert.deepEqual(
    parse(wrong).diagnostics.map((d) => [d.code, wrong.slice(...d.range)]),
    [
      ["unknown-prop", "aspect"],
      ["unknown-prop", "details"],
      ["unknown-prop", "details"],
    ],
  );
});

test("DG-185: a whole document's include takes a title and heading=false", () => {
  for (const text of [
    `::include{ref=${D} title="Other &quot;one&quot;"}\n`,
    `::include{ref=${D} heading=false}\n`,
    `::include{ref=${D} heading=true title=Other}\n`,
  ])
    assert.deepEqual(parse(text).diagnostics, [], text);
});

// DG-261 (RS-23 contract §8): ::project{ref show internal}, a ws/ embed of a
// project file shown as its card (the default) or its name.
test("DG-261: ::project takes ref, show=card|name and internal, one line only, and counts as an embed", () => {
  assert.ok(EMBED_DIRECTIVES.includes("project"));
  assert.deepEqual(directiveSpecOf("project"), {
    keys: ["ref", "show", "internal"],
    required: ["ref"],
    enums: { show: ["card", "name"] },
    container: false,
  });
  const ok = `::project{ref=${D}}\n\n::project{ref="${D}" show=name}\n\n::project{ref=${D} show=card internal=true}\n`;
  const parsed = parse(ok);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.directives.map((d) => [d.name, d.container, d.ref, d.internal]),
    [
      ["project", false, { form: "ws", documentId: U }, false],
      ["project", false, { form: "ws", documentId: U }, false],
      ["project", false, { form: "ws", documentId: U }, true],
    ],
  );
  assert.deepEqual(referencedTargets(parsed), {
    documents: [{ documentId: U, directives: [0, 1, 2] }],
    catalog: [],
  });
  const bad = [
    `::project{ref=${D} show=logo}`,
    "::project{show=card}",
    "::project{ref=catalog/aws/rds}",
    `::project{ref=${D} node=api}`,
    `:::project{ref=${D}}\nOverride\n:::`,
  ].join("\n\n");
  assert.deepEqual(
    parse(`${bad}\n`).diagnostics.map((d) => [d.code, d.message]),
    [
      ["not-in-enum", "show of project is card or name."],
      ["missing-prop", "project needs the attribute ref."],
      [
        "bad-ref",
        "project takes a reference ws/<document id>, not a catalog/ reference.",
      ],
      [
        "unknown-prop",
        "project does not take the attribute node; it takes ref, show, internal.",
      ],
      [
        "wrong-type",
        "project has no block form; write ::project{…} on one line.",
      ],
    ],
  );
  // The embed budget counts project cards like any other embed.
  const line = `::project{ref=${D}}\n`;
  assert.deepEqual(parse(line.repeat(60)).diagnostics, []);
  assert.deepEqual(
    parse(line.repeat(61)).diagnostics.map((d) => d.code),
    ["out-of-range"],
  );
});

test("DG-253: an aside takes size, internal and light/dark tone, in block form, with at most one picture", () => {
  const picture = `::image{src="asset:${U}" alt="x"}`;
  const ok = [
    ":::aside\nA note.\n:::",
    `:::aside{size=small internal=true}\n${picture}\nA note.\n:::`,
    `${callout(" placement=margin")}\nBeside.\n:::`,
    `${callout(" placement=inline")}\nIn the text.\n:::`,
  ].join("\n\n");
  assert.deepEqual(parse(`${ok}\n`).diagnostics, []);
  assert.deepEqual(directiveSpecOf("aside")?.keys, [
    "size",
    "internal",
    "tone",
  ]);
  assert.deepEqual(directiveSpecOf("callout")?.enums.placement, [
    "inline",
    "margin",
  ]);
  only(`${callout(" placement=side")}\nx\n:::\n`, "not-in-enum", "error", [
    "placement=",
    "side",
  ]);
  only("::aside{}\n", "wrong-type", "error", "::aside{}");
  only(
    `:::aside\n${picture}\n${picture.replace('"x"', '"y"')}\n:::\n`,
    "wrong-type",
    "error",
    picture.replace('"x"', '"y"'),
  );
});

test("DG-352, DG-356: a callout icon is one of the active pack's illustration icon set, or a base line icon without one", () => {
  const text = (icon) => `:::callout{icon="${icon}"}\nx\n:::\n`;
  const refused = (icon) =>
    parse(text(icon)).diagnostics.map((d) => [
      d.code,
      d.severity,
      text(icon).slice(...d.range),
    ]);
  // The icon stays required (owner decision 2026-11-14), under every pack.
  only(":::callout\nx\n:::\n", "missing-prop", "error", ":::callout");
  if (ICON_SET) {
    assert.deepEqual(parse(text(`${ICON_SET}/ai`)).diagnostics, []);
    assert.deepEqual(parse(text(`${ICON_SET}/cloud-2`)).diagnostics, []);
    // A pack with an illustration set keeps it: the base line icons are not accepted there.
    for (const icon of [
      "lucide:cloud",
      "lucide/cloud",
      `x${ICON_SET}/ai`,
      `${ICON_SET}/AI`,
    ])
      assert.deepEqual(refused(icon), [["bad-ref", "error", icon]], icon);
    const [{ message }] = parse(text("lucide:cloud")).diagnostics;
    assert.ok(message.includes(`${ICON_SET}/`), message);
  } else {
    for (const icon of ["lucide/sparkles", "lucide/cloud", "lucide/file-text"])
      assert.deepEqual(parse(text(icon)).diagnostics, [], icon);
    for (const icon of [
      "lucide:cloud",
      "set/ai",
      "ai",
      "lucide/Cloud",
      "xlucide/ai",
    ])
      assert.deepEqual(refused(icon), [["bad-ref", "error", icon]], icon);
    assert.deepEqual(
      parse(text("set/ai")).diagnostics.map((d) => d.message),
      [
        "icon is a base line icon such as lucide/sparkles: lucide/ followed by lower-case letters, digits or hyphens.",
      ],
    );
  }
  // A feature takes the same icons; its icon is optional.
  const feature = (icon) =>
    `:::features\n:::feature{title="T"${icon ? ` icon="${icon}"` : ""}}\nx\n:::\n:::\n`;
  assert.deepEqual(parse(feature()).diagnostics, []);
  assert.deepEqual(parse(feature(`${BLOCK_ICON_SET}/rocket`)).diagnostics, []);
  assert.deepEqual(
    parse(feature("set/ai")).diagnostics.map((d) => d.code),
    ["bad-ref"],
  );
  // The image's icon slot keeps the illustration set only: it draws that set's artwork.
  const slot = `::image{src="asset:${U}" alt="x" icon="lucide/sparkles"}\n`;
  assert.deepEqual(
    parse(slot).diagnostics.map((d) => [d.code, slot.slice(...d.range)]),
    [["bad-ref", "lucide/sparkles"]],
  );
});

test("DG-253: an aside of more than 90 words gets the long-aside warning on its opening line, which promises no margin", () => {
  const words = (n) => Array.from({ length: n }, () => "word").join(" ");
  assert.deepEqual(parse(`:::aside\n${words(90)}\n:::\n`).diagnostics, []);
  only(`:::aside\n${words(91)}\n:::\n`, "long-aside", "warning", ":::aside");
  const [long] = parse(`:::aside\n${words(91)}\n:::\n`).diagnostics;
  assert.doesNotMatch(long.message, /margin/i);
  // Only runs with a letter or a digit count: a dash or a bullet is not a word.
  assert.deepEqual(
    parse(`:::aside\n${words(90)} - — •\n:::\n`).diagnostics,
    [],
  );
});

test("DG-253: a heading inside a band is inBand and keeps its id; one outside is not", () => {
  const { headings } = parse(
    ":::band{tone=dark}\n## Inside {#inside}\nText.\n:::\n\n## Outside {#outside}\n",
  );
  assert.deepEqual(
    headings.map((h) => [h.id, h.inBand]),
    [
      ["inside", true],
      ["outside", undefined],
    ],
  );
});

// DG-258 (RS-22 contract §10): ::product{ref show internal}, a ws/ embed of a
// product file shown as its card (the default), its icon or its name.
test("DG-258: ::product takes ref, show=card|icon|name and internal, one line only, and counts as an embed", () => {
  assert.ok(EMBED_DIRECTIVES.includes("product"));
  assert.deepEqual(directiveSpecOf("product"), {
    keys: ["ref", "show", "internal"],
    required: ["ref"],
    enums: { show: ["card", "icon", "name"] },
    container: false,
  });
  const ok = `::product{ref=${D}}\n\n::product{ref="${D}" show=icon}\n\n::product{ref=${D} show=name internal=true}\n`;
  const parsed = parse(ok);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.directives.map((d) => [d.name, d.container, d.ref, d.internal]),
    [
      ["product", false, { form: "ws", documentId: U }, false],
      ["product", false, { form: "ws", documentId: U }, false],
      ["product", false, { form: "ws", documentId: U }, true],
    ],
  );
  assert.deepEqual(referencedTargets(parsed), {
    documents: [{ documentId: U, directives: [0, 1, 2] }],
    catalog: [],
  });
  const bad = [
    `::product{ref=${D} show=logo}`,
    "::product{show=card}",
    "::product{ref=catalog/aws/rds}",
    `::product{ref=${D} node=api}`,
    `:::product{ref=${D}}\nOverride\n:::`,
  ].join("\n\n");
  assert.deepEqual(
    parse(`${bad}\n`).diagnostics.map((d) => [d.code, d.message]),
    [
      ["not-in-enum", "show of product is card, icon or name."],
      ["missing-prop", "product needs the attribute ref."],
      [
        "bad-ref",
        "product takes a reference ws/<document id>, not a catalog/ reference.",
      ],
      [
        "unknown-prop",
        "product does not take the attribute node; it takes ref, show, internal.",
      ],
      [
        "wrong-type",
        "product has no block form; write ::product{…} on one line.",
      ],
    ],
  );
  // The embed budget counts product cards like any other embed.
  const line = `::product{ref=${D}}\n`;
  assert.deepEqual(parse(line.repeat(60)).diagnostics, []);
  assert.deepEqual(
    parse(line.repeat(61)).diagnostics.map((d) => d.code),
    ["out-of-range"],
  );
});

// DG-554: ::chart-asset{ref …}, a saved chart (kind chart) drawn in place, one
// line only, with a figure's width and alignment; `:::chart{type}` is unchanged.
test("DG-554: ::chart-asset takes ref, internal, title, description, caption, width, align and (DG-562) heading, one line only", () => {
  assert.ok(EMBED_DIRECTIVES.includes("chart-asset"));
  assert.deepEqual(directiveSpecOf("chart-asset"), {
    keys: [
      "ref",
      "internal",
      "title",
      "description",
      "caption",
      "width",
      "align",
      "heading",
    ],
    required: ["ref"],
    enums: { heading: ["true", "false"] },
    container: false,
  });
  const ok = [
    `::chart-asset{ref=${D}}`,
    `::chart-asset{ref="${D}" caption="Q3" title="T" description="d" width=80% align=center internal=true}`,
    `::chart-asset{ref=${D} width=320px align=full}`,
    ":::chart{type=bar}\nK,V\na,1\n:::",
  ].join("\n\n");
  const parsed = parse(`${ok}\n`);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.directives.map((d) => [d.name, d.container, d.ref, d.internal]),
    [
      ["chart-asset", false, { form: "ws", documentId: U }, false],
      ["chart-asset", false, { form: "ws", documentId: U }, true],
      ["chart-asset", false, { form: "ws", documentId: U }, false],
      ["chart", true, undefined, false],
    ],
  );
  assert.deepEqual(referencedTargets(parsed), {
    documents: [{ documentId: U, directives: [0, 1, 2] }],
    catalog: [],
  });
  const bad = [
    `::chart-asset{ref=${D} width=wide}`,
    `::chart-asset{ref=${D} align=middle}`,
    "::chart-asset{caption=x}",
    "::chart-asset{ref=catalog/aws/rds}",
    `::chart-asset{ref=${D} lens=technical}`,
    `:::chart-asset{ref=${D}}\nx\n:::`,
  ].join("\n\n");
  assert.deepEqual(
    parse(`${bad}\n`).diagnostics.map((d) => [d.code, d.message]),
    [
      [
        "wrong-type",
        "width is a percentage of the text width from 5% to 100%, or 16px to 4000px.",
      ],
      ["not-in-enum", "align is left, center, right or full."],
      ["missing-prop", "chart-asset needs the attribute ref."],
      [
        "bad-ref",
        "chart-asset takes a reference ws/<document id>, not a catalog/ reference.",
      ],
      [
        "unknown-prop",
        "chart-asset does not take the attribute lens; it takes ref, internal, title, description, caption, width, align, heading.",
      ],
      [
        "wrong-type",
        "chart-asset has no block form; write ::chart-asset{…} on one line.",
      ],
    ],
  );
});

// DG-562: `heading=false` places a chart without its headline and subheader, here only.
test("DG-562: ::chart-asset takes heading=true|false and refuses any other value", () => {
  const good = parse(
    `::chart-asset{ref=${D} heading=false}\n\n::chart-asset{ref=${D} heading=true}\n`,
  );
  assert.deepEqual(good.diagnostics, []);
  assert.deepEqual(
    good.directives.map((d) => d.attributes.heading),
    ["false", "true"],
  );
  const bad = parse(`::chart-asset{ref=${D} heading=maybe}\n`);
  assert.equal(bad.diagnostics.length, 1);
  assert.match(bad.diagnostics[0].message, /heading/);
});
test("DG-268: a chart's id is a heading-style name, used once per document", () => {
  const chart = (attributes) =>
    `:::chart{type=bar ${attributes}}\nK,V\na,1\n:::\n\n`;
  const codes = (text) => parse(text).diagnostics.map(({ code }) => code);
  assert.deepEqual(codes(chart("id=chart-a1") + chart("id=chart-b2")), []);
  // A chart id and a heading id live apart: the same name is no clash.
  assert.deepEqual(codes(`# A {#same}\n\n${chart("id=same")}`), []);
  for (const bad of ["Chart", "1chart", "chart_a", '""', "x".repeat(65)])
    assert.deepEqual(codes(chart(`id=${bad}`)), ["bad-id"], bad);
  const twice = `# A {#a}\n\n${chart("id=chart-a")}# B {#b}\n\n${chart("id=chart-a")}`;
  const { diagnostics } = parse(twice);
  assert.deepEqual(
    diagnostics.map(({ code, severity }) => [code, severity]),
    [["duplicate-id", "error"]],
  );
  // Reported on the second chart's id.
  assert.ok(diagnostics[0].range[0] > twice.indexOf("# B"));
});

test("DG-268: freshChartId draws an id no chart has yet", () => {
  const drawn = ["0000", "0000", "0001"];
  const id = documentReferences.freshChartId(new Set(["chart-0000"]), {
    randomId: () => drawn.shift(),
  });
  assert.equal(id, "chart-0001");
  assert.match(
    documentReferences.freshChartId(new Set()),
    /^chart-[a-z0-9]{4,8}$/,
  );
  assert.throws(
    () =>
      documentReferences.freshChartId(new Set(), { randomId: () => "Bad!" }),
    TypeError,
  );
  const same = (length) => "a".repeat(length);
  const full = new Set([4, 5, 6, 7, 8].map((n) => `chart-${same(n)}`));
  assert.throws(
    () => documentReferences.freshChartId(full, { randomId: same }),
    /No free chart id/,
  );
});
