import assert from "node:assert/strict";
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
