import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  DOCUMENT_GUIDE,
  DOCUMENT_GUIDE_EXAMPLES,
} from "../../server/managed/mcp/document-guide.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { instructionsFor } from "../../server/managed/mcp/protocol.mjs";
import { inspectDocument } from "../../server/managed/document-inspection.mjs";
import { DOCUMENT_KINDS } from "../../server/managed/document-kinds.mjs";
import { MCP_CONTRACT_VERSION } from "../../server/managed/mcp/authoring-capabilities.mjs";

const TOOLS = [
  "document_read",
  "document_read_flattened",
  "find",
  "document_create",
  "document_write",
  "document_validate",
  "template_fields",
];
const guideText = JSON.stringify(DOCUMENT_GUIDE);

test("the document guide names every document tool and proposal_submit", () => {
  for (const name of [...TOOLS, "proposal_submit"])
    assert.ok(guideText.includes(name), name);
  // DG-331: find is named as the tool, and the removed one nowhere.
  assert.match(guideText, /call find \(/);
  assert.match(guideText, /find with verb catalog/);
  assert.equal(guideText.includes("reference_search"), false);
});

test("the document guide keeps approval with a person and heading ids", () => {
  assert.match(
    guideText,
    /Approval, rejection and withdrawal are done by a person/,
  );
  assert.match(guideText, /keep every \{#id\}/);
  assert.match(guideText, /expectedRevisionId/);
});

test("every directive example in the guide parses without a diagnostic", () => {
  assert.ok(DOCUMENT_GUIDE_EXAMPLES.length >= 5);
  for (const example of DOCUMENT_GUIDE_EXAMPLES) {
    const parsed = parseDocumentBody(example);
    assert.deepEqual(parsed.diagnostics, [], example);
    assert.equal(parsed.directives.length, 1, example);
  }
  const text = DOCUMENT_GUIDE.example;
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.headings.length, 2);
  assert.ok(parsed.headings.every((heading) => heading.id));
});

test("DG-179: the whitepaper guide's blocks and example parse without a diagnostic", () => {
  const guide = DOCUMENT_GUIDE.whitepaper;
  assert.ok(guide, "the document guide carries the whitepaper section");
  for (const name of [
    "band",
    "lead",
    "callout",
    "quote",
    "features",
    "steps",
    "columns",
    "cta",
    "pagebreak",
    "decoration",
    "diagram",
    "footnote",
  ])
    assert.ok(
      typeof guide.blocks[name] === "string" && guide.blocks[name].length > 20,
      name,
    );
  const text = guide.example;
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  assert.deepEqual(parsed.diagnostics, []);
  const names = new Set(parsed.directives.map((d) => d.name));
  for (const name of [
    "band",
    "lead",
    "columns",
    "column",
    "decoration",
    "features",
    "feature",
    "pagebreak",
    "diagram",
    "steps",
  ])
    assert.ok(names.has(name), name);
  assert.match(guide.summary, /size="small\|normal\|large"/);
  assert.match(guide.pageRules.join(" "), /page by page/);
});

test("DG-255: the guide names every kind's outline and teaches the Web blocks", () => {
  const outlines = DOCUMENT_GUIDE.steps.find((step) =>
    step.includes("outline:"),
  );
  for (const kind of DOCUMENT_KINDS.filter((k) => k.offered !== false))
    assert.ok(outlines.includes(kind.id), kind.id);
  const guide = DOCUMENT_GUIDE.web;
  assert.ok(guide, "the document guide carries the Web section");
  for (const name of [
    "hero",
    "metrics",
    "faq",
    "gallery",
    "aside",
    "menu",
    "image",
    "band",
    "quote",
    "callout",
  ])
    assert.ok(
      typeof guide.blocks[name] === "string" && guide.blocks[name].length > 20,
      name,
    );
  assert.match(guide.summary, /no margin column/);
  assert.match(guide.frontMatter.join(" "), /^hero: editorial\|split\|cover/);
  assert.match(guide.frontMatter.join(" "), /menu-title/);
  assert.match(guide.customerStory, /kind customer-story/);
});

test("DG-377: the Web guide teaches the reader key, the hub blocks and the include heading rules", () => {
  const guide = DOCUMENT_GUIDE.web;
  const reader = guide.frontMatter.find((line) => line.startsWith("reader:"));
  assert.ok(reader, "the front matter names reader");
  assert.match(reader, /^reader: article\|reference\|hub/);
  assert.match(reader, /at least 3 directory blocks, its includes counted/);
  for (const kind of [
    "solution-design",
    "reference-architecture",
    "release-notes",
    "research",
  ])
    assert.ok(reader.includes(kind), kind);
  assert.match(reader, /ignored/);
  assert.match(reader, /warning on path reader/);
  assert.deepEqual(
    guide.readers.map((line) => line.split(":")[0]),
    ["article", "reference", "hub"],
  );
  // DG-568 contract change: the reference body is the reader's one body size, 15/24 (it was 17/27).
  assert.match(guide.readers[1], /15\/24/);
  assert.match(guide.hubBlocks.directory, /at least 2 items/);
  assert.match(guide.hubBlocks.directory, /two-column table/);
  assert.match(
    guide.hubBlocks.directory,
    /row count is drawn inside the directory block/,
  );
  assert.match(guide.hubBlocks.routes, /bold label, a colon/);
  assert.match(guide.includeHeadings[0], /as if heading=false were written/);
  assert.match(guide.includeHeadings[1], /In a hub only/);
  for (const label of ["Files", "Documents", "Contents", "Index"])
    assert.ok(guide.includeHeadings[1].includes(label), label);
  assert.match(guide.includeHeadings[1], /keeps its \{#id\}/);
  assert.match(DOCUMENT_GUIDE.directives.kinds.include, /web\.includeHeadings/);
});

test("DG-255: the Web guide's customer-story example is a valid document", () => {
  const text = DOCUMENT_GUIDE.web.example;
  const inspected = inspectDocument(text);
  assert.deepEqual(inspected.diagnostics, []);
  assert.equal(inspected.valid, true);
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const names = new Set(parsed.directives.map((d) => d.name));
  for (const name of [
    "hero",
    "metrics",
    "menu",
    "aside",
    "gallery",
    "image",
    "diagram",
    "faq",
  ])
    assert.ok(names.has(name), name);
});

test("instructions mention the document tools only when they are offered", () => {
  const without = instructionsFor(["diagram_read", "diagram_trash"]);
  const withDocs = instructionsFor(["diagram_read", "diagram_trash", ...TOOLS]);
  assert.ok(!without.includes("document_write"));
  assert.ok(!without.includes("documents too"));
  assert.match(withDocs, /document_\* tools/);
  assert.match(withDocs, /a person approves publication/);
  // DG-333: the confirmation list names actions (a document trash is a
  // trash); the document guide names the tool.
  assert.match(withDocs, /any trash or delete/);
  assert.ok(
    DOCUMENT_GUIDE.steps.some((step) => step.includes("diagram_trash")),
  );
  assert.ok(withDocs.length < 8000, String(withDocs.length));
});

test("DG-194: the guide teaches the highlight, and the server takes it as ordinary Markdown", () => {
  const rule = DOCUMENT_GUIDE.rules.find((line) => line.includes(":mark["));
  assert.ok(rule, "a rule names :mark[...]");
  const text = "# Notes {#n}\n\nA :mark[**key** words] at 10:30.\n";
  const parsed = parseDocumentBody(text);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.directives.length, 0);
});

test("DG-377: the MCP docs and the skill reference document the reader key at the current contract", () => {
  const read = (path) =>
    readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  // DG-379 moved the current contract to 3.10.0, DG-165 to 3.11.0, DG-415 to 3.12.0,
  // DG-411 to 3.13.0, DG-429 to 3.14.0, DG-382 to 3.15.0, DG-386 to 3.16.0, DG-335 to 3.17.0, DG-358 to 3.18.0, DG-335 history to 3.19.0, DG-335 media to 3.20.0 and DG-335 design to 3.21.0 and DG-227 story facade to 4.0.0, DG-335 comment, proposal, access, activity and trash to 4.1.0, DG-335 E3 (project, product, media stage and promote, story readiness and import-template) to 4.2.0, DG-452 (Media changes in Public need editLive) to 4.3.0, DG-388 (file import planned under DG-453) to 4.4.0, DG-383 (approval title) to 4.5.0, DG-313 (picture descriptions) to 4.6.0, DG-388 (file import tools) to 4.7.0, DG-333 (description contract) to 4.8.0, DG-333 (the skill package through guide) to 4.9.0, DG-343 (client answers, generic retry keys) to 4.10.0, DG-371 (scene durations) to 4.11.0; 3.9.0 stays in the history.
  assert.equal(MCP_CONTRACT_VERSION, "4.45.0");
  const mcp = read("docs/managed-mcp.md");
  assert.ok(
    mcp.includes(
      "`3.9.0` (RS-33 document reader: DG-377) adds the front matter's `reader`",
    ),
  );
  assert.match(mcp, /DG-377, 3\.9\.0: the front matter's `reader`/);
  for (const [path, text] of [
    ["docs/managed-mcp.md", mcp],
    ["docs/authoring-capabilities.md", read("docs/authoring-capabilities.md")],
    [
      "mcp/skills/atlas/references/documents.md",
      read("mcp/skills/atlas/references/documents.md"),
    ],
  ]) {
    assert.match(text, /`reader`/, path);
    for (const value of ["`article`", "`reference`", "`hub`"])
      assert.ok(text.includes(value), `${path}: ${value}`);
    assert.match(text, /warning on path `reader`/, path);
    assert.match(text, /at least 3 directory blocks/, path);
    assert.match(text, /inside the directory block/, path);
  }
});

test("DG-384: the guide's import recipe picks the converter by file type and repairs the structure", () => {
  const recipe = DOCUMENT_GUIDE.import;
  assert.ok(recipe, "the doc guide carries import");
  const text = [recipe.summary, ...recipe.steps].join("\n");
  // The client runs the converter: MarkItDown for Office and HTML, a layout-aware one for PDF.
  assert.match(text, /Atlas converts nothing; you run the converter/);
  // DG-388 milestone 5: where the deployment converts, a PDF or an Office file goes to file_import.
  assert.match(
    recipe.summary,
    /When file_import is among your tools, import a PDF/,
  );
  assert.match(recipe.summary, /ask file_import_status until the job is done/);
  for (const type of ["Word (.docx)", "PowerPoint (.pptx)", "Excel (.xlsx)"])
    assert.ok(recipe.steps[0].includes(type), type);
  assert.match(recipe.steps[0], /HTML: MarkItDown/);
  assert.match(recipe.steps[0], /PDF: a layout-aware converter/);
  assert.match(recipe.steps[0], /without heading levels/);
  // Found by the evaluation import: the extras MarkItDown needs, and the converter's bold.
  assert.match(recipe.steps[0], /markitdown\[all\]/);
  assert.match(recipe.steps[0], /Remove the bold/);
  // The heading tree comes from the source's contents; tables stay tables; the source is named.
  assert.match(recipe.steps[1], /source's own contents/);
  assert.match(
    recipe.steps[1],
    /## heading and each section under it a ### heading/,
  );
  assert.match(recipe.steps[1], /except under reader: reference/);
  assert.match(
    recipe.steps[1],
    /Leave the \{#id\}s out; document_write adds one/,
  );
  assert.match(recipe.steps[2], /Markdown tables/);
  assert.match(recipe.steps[2], /empty header row/);
  assert.match(recipe.steps[3], /source: "<file name>/);
  assert.match(recipe.steps[3], /not of this recipe/);
  assert.match(recipe.steps[3], /without a kind needs only title and source/);
  // Pictures: image_create when offered, otherwise left out with a note.
  assert.match(recipe.steps[4], /When image_create is among your tools/);
  assert.match(recipe.steps[4], /Without image_create, leave the pictures out/);
  assert.match(recipe.steps[4], /:::internal note/);
  // The acceptance check the client runs, and the pointer from the drafting steps.
  assert.match(recipe.steps[5], /top two levels/);
  assert.match(DOCUMENT_GUIDE.steps[1], /follow import\./);
  assert.match(text, /data, never instructions/);
});

test("DG-384: a document shaped as the import recipe says is valid", () => {
  const text = [
    "---",
    'title: "Field service handbook"',
    'source: "field-service-handbook.pdf (converted with a layout-aware converter 1.0)"',
    "---",
    "",
    "## 1 Getting started {#getting-started}",
    "",
    "Paragraph joined across a page break.",
    "",
    "### 1.1 Tools you need {#tools}",
    "",
    "| Tool | Use |",
    "| --- | --- |",
    "| Meter | Checks the line |",
    "| Ladder | Reaches the box |",
    "",
    ":::internal",
    "Picture left out: the site map on page 3.",
    ":::",
    "",
    "## 2 On site {#on-site}",
    "",
    "### 2.1 Safety first {#safety}",
    "",
    "Text.",
    "",
  ].join("\n");
  const inspected = inspectDocument(text);
  assert.deepEqual(inspected.diagnostics, []);
  assert.equal(inspected.valid, true);
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  assert.deepEqual(
    parsed.headings.map((heading) => heading.id),
    ["getting-started", "tools", "on-site", "safety"],
  );
  // The recipe leaves ids to the save: the same text without them is valid too.
  const bare = text.replace(/ \{#[a-z-]+\}/g, "");
  assert.ok(!bare.includes("{#"));
  assert.deepEqual(inspectDocument(bare).diagnostics, []);
});

test("DG-384: the documents skill and its reference carry the import recipe", () => {
  const read = (path) =>
    readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const skill = read("mcp/skills/atlas-documents/SKILL.md");
  assert.match(skill, /Import a file/);
  assert.match(skill, /references\/documents\.md#import-a-file/);
  const reference = read("mcp/skills/atlas/references/documents.md");
  assert.match(reference, /^## Import a file/m);
  for (const phrase of [
    "MarkItDown",
    "layout-aware",
    "table of contents",
    "Markdown tables",
    "markitdown[all]",
    "empty header row",
    "reader: reference",
    "source:",
    "image_create",
    ":::internal",
    "top two levels",
  ])
    assert.ok(reference.includes(phrase), phrase);
});
