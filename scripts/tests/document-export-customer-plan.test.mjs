/**
 * DG-141 step 3: the customer filter for a document's text
 * (src/managed/document-export/customer-plan.ts) over DG-144's real
 * `planFlatten`, with a reference table built the way the resolver builds
 * it (directive indices into each whole text, nested entries for included
 * documents) and a fake part reader: internal containers (root, included
 * document, section include, nested), embeds and includes marked
 * `internal=true`, the spans of the slots left, the refused texts, and the
 * internal export that keeps everything.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  FLATTEN_NOTES,
  digestDiagram,
  flattenDocument,
  partKey,
  planFlatten,
} from "../../server/managed/document-flatten.mjs";
import {
  EMBED_DIRECTIVES,
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { customerPlan, exportPlan, CustomerExportError } = await load(
  "src/managed/document-export/customer-plan.ts",
);
// The reading page's guidance rule and Markdown parse (DG-140).
const { guidanceBlocks } = await load("src/managed/document-guidance.ts");
const { parseMarkdown } =
  await import("@elabs-ai/components-editor/markdown/parse");

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SHOP = ID(3);
const SECRET = ID(5);
const GUIDE = ID(20);
const NOTES = ID(21);
const HIDDEN = ID(22);

const SHOP_YAML = `diagram: "1"
title: Shop
kind: architecture
nodes:
  - { id: web, title: Web shop, type: service }
  - { id: db, title: Orders database, type: database }
flows:
  - { from: web, to: db, label: writes orders }
`;

/** Every internal sentence carries this word; a customer export holds it nowhere. */
const SENTINEL = "ZEBRA";

const GUIDE_TEXT = `---
title: Guide
---
# Guide {#guide}

Guide intro for everyone.

:::internal
${SENTINEL} guide-internal paragraph.

::diagram{ref="ws/${SHOP}"}
:::

## Setup {#setup}

Install it.

::diagram{ref="ws/${SHOP}" internal=true}

:::diagram{ref="ws/${SHOP}" internal=true}
${SENTINEL} guide caption override.
:::

After setup.

:::internal
## Keys {#keys}

${SENTINEL} the key is under the mat.
:::
`;

const NOTES_TEXT = `# Notes {#notes}

Shared notes.

::include{ref="ws/${GUIDE}" section="setup" internal=true}
`;

const DOCS = { [GUIDE]: GUIDE_TEXT, [NOTES]: NOTES_TEXT };
const STATUS = {
  [SHOP]: "published",
  [GUIDE]: "published",
  [NOTES]: "published",
  [SECRET]: "restricted",
  [HIDDEN]: "restricted",
};

const targetOf = (documentId) => ({
  documentId,
  kind: DOCS[documentId] ? "doc" : "diagram",
  title: documentId === SHOP ? "Shop" : "Doc",
  revisionId: ID(1000 + Number(documentId.slice(-3))),
  publicationId: documentId === SHOP ? ID(88) : null,
});

/** The resolver's table for `text`: one entry per ws/ embed, nested for readable includes. */
function tableFor(text, depth = 0) {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const embeds = [];
  parsed.directives.forEach((d, directive) => {
    if (!EMBED_DIRECTIVES.includes(d.name)) return;
    const reference = d.attributes.ref;
    if (typeof reference !== "string" || !reference.startsWith("ws/")) return;
    const documentId = reference.slice(3);
    const status = STATUS[documentId] ?? "unknown";
    const readable = status === "published";
    const entry = { directive, name: d.name, reference, status };
    if (readable) entry.target = targetOf(documentId);
    if (readable && d.name === "include" && DOCS[documentId] && depth < 3)
      entry.embeds = tableFor(DOCS[documentId], depth + 1).embeds;
    embeds.push(entry);
  });
  return {
    view: "live",
    documentId: ID(2),
    revisionId: ID(1002),
    publicationId: null,
    changedSinceApproval: false,
    embeds,
  };
}

const readPart = async (ids) => DOCS[ids.documentId];
const parts = () =>
  new Map([[partKey(targetOf(SHOP)), digestDiagram(SHOP_YAML)]]);
const planOf = (text) =>
  planFlatten(text, tableFor(text), { readPart, documentId: ID(2) });
const flatten = async (plan) =>
  (await flattenDocument({ plan, parts: parts() })).markdown;
/** Each slot's text in the plan is its replacement mark; it must still be one. */
const marks = (plan) =>
  plan.slots.map((slot) => plan.text.slice(...slot.span).trim());
const isMark = (text) => /^\uDBFF\uDBFE\d+\uDBFE\uDBFF$/.test(text);
const refused = (plan, code) =>
  assert.throws(
    () => customerPlan(plan),
    (error) => error instanceof CustomerExportError && error.code === code,
  );

test("an internal container goes with everything inside it, figures included", async () => {
  const text = `# Report {#report}

Public intro.

:::internal
${SENTINEL} internal paragraph.

::diagram{ref="ws/${SECRET}"}

::diagram{ref="ws/${SHOP}"}
:::

Public outro.
`;
  const plan = await planOf(text);
  assert.equal(plan.slots.length, 2);
  const customer = customerPlan(plan);
  assert.equal(customer.slots.length, 0);
  assert.equal(
    customer.text,
    "# Report {#report}\n\nPublic intro.\n\n\n\nPublic outro.\n",
  );
  const markdown = await flatten(customer);
  assert.ok(!markdown.includes(SENTINEL));
  assert.ok(!markdown.includes(":::"));
  assert.ok(!markdown.includes(FLATTEN_NOTES.unavailable));
  assert.ok(!markdown.includes("Shop"));
});

test("an embed marked internal=true goes, leaf and container (with its caption)", async () => {
  const text = `# Report

::diagram{ref="ws/${SHOP}" internal=true}

:::diagram{ref="ws/${SHOP}" internal=true}
${SENTINEL} caption override.
:::

::catalog{ref="catalog/aws/compute/ec2" internal=true}

::element{ref="ws/${SHOP}" node=web}
`;
  const plan = await planOf(text);
  assert.equal(plan.slots.length, 4);
  const customer = customerPlan(plan);
  assert.deepEqual(
    customer.slots.map((slot) => slot.directive.name),
    ["element"],
  );
  assert.ok(marks(customer).every(isMark));
  const markdown = await flatten(customer);
  assert.ok(!markdown.includes(SENTINEL));
  assert.ok(markdown.includes("Web shop"), markdown);
  assert.ok(!markdown.includes("writes orders"), "no diagram block is left");
});

test("internal text inside an included document goes; its public text stays", async () => {
  const text = `# Runbook {#runbook}\n\n## Steps {#steps}\n\n::include{ref="ws/${GUIDE}"}\n\nAfter.\n`;
  const plan = await planOf(text);
  // In the plan: the included :::internal fences as written, internal=true embeds as slots.
  assert.ok(plan.text.includes(`:::internal\n${SENTINEL} guide-internal`));
  assert.ok(
    plan.slots.some((slot) => slot.directive.attributes.internal === "true"),
  );
  const internalMarkdown = await flatten(plan);
  assert.ok(internalMarkdown.includes(SENTINEL));
  const customer = customerPlan(plan);
  assert.ok(marks(customer).every(isMark));
  const markdown = await flatten(customer);
  assert.ok(!markdown.includes(SENTINEL), markdown);
  assert.ok(markdown.includes("Guide intro for everyone."));
  assert.ok(markdown.includes("#### Setup {#setup}\n\nInstall it.\n"));
  assert.ok(markdown.includes("After setup."));
  assert.ok(!markdown.includes("Keys"));
  assert.ok(markdown.endsWith("\n\nAfter.\n"));
});

test("a section include: an internal section, an internal=true include and internal text in the section all go", async () => {
  const text = `# Runbook

::include{ref="ws/${GUIDE}" section="setup"}

## Keys

::include{ref="ws/${GUIDE}" section="keys"}

## Shared

::include{ref="ws/${NOTES}"}

::include{ref="ws/${GUIDE}" section="setup" internal=true}

The end.
`;
  const plan = await planOf(text);
  // DG-142 wraps the internal section and the internal=true include in :::internal.
  assert.ok(plan.text.includes(":::internal\n### Keys {#keys}\n"));
  assert.ok(plan.text.includes(":::internal\n### Setup {#setup}\n"));
  // DG-185: the whole Notes include draws its title ("Doc") under "## Shared", so its own
  // headings, and the section it includes, sit one level further down.
  assert.ok(
    plan.text.includes("## Shared\n\n::pagebreak\n\n### Doc\n\n#### Notes"),
  );
  assert.ok(plan.text.includes(":::internal\n##### Setup {#setup}\n"));
  const customer = customerPlan(plan);
  const markdown = await flatten(customer);
  assert.ok(!markdown.includes(SENTINEL), markdown);
  assert.ok(!markdown.includes("under the mat"));
  // The public part of the first section include stays, once.
  assert.equal(markdown.split("Install it.").length - 1, 1);
  assert.ok(markdown.includes("Shared notes."));
  assert.ok(markdown.endsWith("\n\nThe end.\n"));
  // The internal export keeps all of it.
  const all = await flatten(exportPlan(plan, "internal"));
  assert.equal(all.split("Install it.").length - 1, 3);
  assert.ok(all.includes("under the mat"));
});

test("nested containers: an internal block inside guidance goes, the guidance stays; inner internal goes with the outer", async () => {
  const text = `# Doc

:::guidance
Visible guidance.

:::internal
${SENTINEL} inside guidance.
:::
:::

:::internal
${SENTINEL} outer.

:::guidance
${SENTINEL} guidance inside internal.

:::internal
${SENTINEL} innermost.
:::
:::
:::

::diagram{ref="ws/${SHOP}"}
`;
  const plan = await planOf(text);
  const customer = customerPlan(plan);
  assert.equal(
    customer.text.slice(0, customer.slots[0].span[0]),
    "# Doc\n\n:::guidance\nVisible guidance.\n\n\n:::\n\n\n\n",
  );
  const markdown = await flatten(customer);
  assert.ok(!markdown.includes(SENTINEL));
  assert.ok(markdown.includes("## Shop"));
});

test("a slot after a removed span keeps the right span and its heading level", async () => {
  const text = `# Doc

## Public {#public}

:::internal
### Internal heading {#hidden}

${SENTINEL} text.
:::

::diagram{ref="ws/${SHOP}"}

::story{ref="ws/${SHOP}"}
`;
  const plan = await planOf(text);
  assert.deepEqual(
    plan.slots.map((slot) => slot.under),
    [3, 3],
  );
  const customer = customerPlan(plan);
  assert.equal(customer.slots.length, 2);
  // The spans still hold exactly their marks, in the shorter text.
  assert.deepEqual(marks(customer), marks(plan));
  const removed = plan.text.length - customer.text.length;
  assert.ok(removed > 0);
  for (const [i, slot] of customer.slots.entries())
    assert.deepEqual(slot.span, [
      plan.slots[i].span[0] - removed,
      plan.slots[i].span[1] - removed,
    ]);
  // The removed level-3 heading no longer sets the level: under "## Public".
  assert.deepEqual(
    customer.slots.map((slot) => slot.under),
    [2, 2],
  );
  const markdown = await flatten(customer);
  assert.ok(
    markdown.includes("## Public {#public}\n\n\n\n### Shop\n"),
    markdown,
  );
  // The plan it was given is not changed.
  assert.ok(plan.text.includes(SENTINEL));
  assert.equal(plan.slots[0].under, 3);
});

test("an internal=true include that became a note goes; a plain one keeps its note", async () => {
  const text = `# Doc\n\n::include{ref="ws/${HIDDEN}" internal=true}\n\n::include{ref="ws/${HIDDEN}"}\n\n::include{ref="ws/${GUIDE}" internal=true}\n`;
  const plan = await planOf(text);
  const customer = customerPlan(plan);
  const markdown = await flatten(customer);
  assert.equal(markdown.split(FLATTEN_NOTES.unavailable).length - 1, 1);
  assert.ok(!markdown.includes("Guide intro"));
  assert.equal(markdown, `# Doc\n\n\n\n${FLATTEN_NOTES.unavailable}\n\n\n`);
  const all = await flatten(exportPlan(plan, "internal"));
  assert.equal(all.split(FLATTEN_NOTES.unavailable).length - 1, 2);
});

test("an unclosed internal container is refused with a message, at any depth of nesting", async () => {
  for (const text of [
    `# Doc\n\nPublic.\n\n:::internal\n${SENTINEL} never closed.\n`,
    `# Doc\n\n:::internal\n:::guidance\n${SENTINEL} closes the guidance only.\n:::\n`,
    `# Doc\n\n:::guidance\nGuidance.\n:::internal\n${SENTINEL} unclosed under guidance.\n`,
  ]) {
    const plan = await planOf(text);
    assert.throws(
      () => customerPlan(plan),
      (error) =>
        error instanceof CustomerExportError &&
        error.name === "CustomerExportError" &&
        error.code === "unclosed-internal" &&
        /never closed/.test(error.message),
    );
    // The internal export is not filtered and not refused.
    assert.equal(exportPlan(plan, "internal"), plan);
  }
});

test("a text past the parser's directive bound is refused", async () => {
  const text = `# Doc\n\n${":::guidance\nx\n:::\n\n".repeat(2001)}:::internal\n${SENTINEL}\n:::\n`;
  const plan = await planOf(text);
  assert.throws(
    () => customerPlan(plan),
    (error) =>
      error instanceof CustomerExportError &&
      error.code === "too-many-directives",
  );
});

test("a plan whose slots are out of order is refused", () => {
  const bad = {
    text: "abc",
    sources: [],
    slots: [
      {
        span: [2, 3],
        under: 0,
        directive: { name: "diagram", attributes: {}, fragment: {} },
        state: "note",
        note: "unavailable",
      },
      {
        span: [0, 1],
        under: 0,
        directive: { name: "diagram", attributes: {}, fragment: {} },
        state: "note",
        note: "unavailable",
      },
    ],
  };
  assert.throws(
    () => customerPlan(bad),
    (error) => error.code === "not-removable",
  );
  // A plan without its included stretches cannot be read text by text.
  const one = { text: bad.text, slots: [bad.slots[1]] };
  assert.throws(
    () => customerPlan(one),
    (error) => error.code === "not-removable",
  );
  assert.doesNotThrow(() => customerPlan({ ...one, sources: [] }));
});

test("a customer export of a document holding every form holds the internal sentence nowhere; an internal export keeps all", async () => {
  const text = `---
title: Solution design
audience: customer
---
# Design {#design}

Public intro.

:::internal
${SENTINEL} root internal.
:::

::include{ref="ws/${GUIDE}"}

## Notes

::include{ref="ws/${NOTES}"}

:::diagram{ref="ws/${SHOP}" internal=true}
${SENTINEL} root caption.
:::

> Quoted public line.

- A list item.

\`\`\`
Code stays: it is code.
\`\`\`

Closing.
`;
  const plan = await planOf(text);
  const internal = await flatten(exportPlan(plan, "internal"));
  assert.ok(internal.split(SENTINEL).length - 1 >= 6, internal);
  const customer = exportPlan(plan, "customer");
  assert.ok(marks(customer).every(isMark));
  const markdown = await flatten(customer);
  assert.ok(!markdown.includes(SENTINEL), markdown);
  assert.ok(markdown.startsWith("---\ntitle: Solution design\n"));
  assert.ok(markdown.includes("Public intro."));
  assert.ok(markdown.includes("> Quoted public line."));
  assert.ok(markdown.includes("- A list item."));
  assert.ok(markdown.includes("Code stays"));
  assert.ok(markdown.endsWith("\nClosing.\n"));
});

test("an internal mark the grammar does not read (list item, quote, indented text) is refused, not guessed at", async () => {
  for (const body of [
    `> Quoted.\n>\n> :::internal\n> ${SENTINEL} quoted.\n> :::\n`,
    `- Item.\n\n  :::internal\n  ${SENTINEL} in the item.\n  :::\n`,
    `- Item.\n\n    :::internal\n    ${SENTINEL} indented under the item.\n    :::\n`,
    `1. Step.\n   ::diagram{ref="ws/${SHOP}" internal=true}\n`,
    `> ::diagram{ref="ws/${SHOP}" internal="true"}\n`,
    // A fence opened in a list item does not hide what follows the item.
    `- Item.\n  \`\`\`\n  code\n> :::internal\n> ${SENTINEL} after the item.\n> :::\n`,
  ]) {
    const plan = await planOf(`# Doc\n\nPublic.\n\n${body}`);
    assert.throws(
      () => customerPlan(plan),
      (error) =>
        error instanceof CustomerExportError &&
        error.code === "unread-internal" &&
        /list or quote/.test(error.message) &&
        /code sample/.test(error.message),
      body,
    );
  }
  // Code that shows the syntax is refused too (fail closed); an internal
  // export keeps it.
  for (const sample of [
    "```markdown\n> :::internal\n```\n",
    "```markdown\n- ::diagram{internal=true}\n```\n",
    '```\n::: Internal\n```\n\n~~~\n::x{a=1 internal = "true"}\n~~~\n',
  ]) {
    const code = await planOf(`# Doc\n\n${sample}`);
    refused(code, "unread-internal");
    assert.equal(exportPlan(code, "internal"), code);
  }
});

test("internal text inside a kept embed's caption goes; the caption's public text stays", async () => {
  const text = `# Report

:::diagram{ref="ws/${SHOP}"}
Public caption.

:::internal
${SENTINEL} caption note.
:::

::catalog{ref="catalog/aws/compute/ec2" internal=true}
:::

:::element{ref="ws/${SHOP}" node=web}
> :::internal
> ${SENTINEL} quoted in the caption.
> :::
:::
`;
  const plan = await planOf(text);
  assert.ok(
    plan.slots[0].body.includes(SENTINEL),
    "the caption is the slot's body",
  );
  // The quoted mark in the element's caption is one the grammar does not read.
  assert.throws(
    () => customerPlan(plan),
    (error) =>
      error instanceof CustomerExportError && error.code === "unread-internal",
  );
  const kept = await planOf(text.slice(0, text.indexOf(":::element")));
  const customer = customerPlan(kept);
  assert.equal(customer.slots.length, 1);
  assert.equal(customer.slots[0].body.trim(), "Public caption.");
  assert.ok(
    kept.slots[0].body.includes(SENTINEL),
    "the input plan is not changed",
  );
  const markdown = await flatten(customer);
  assert.ok(!markdown.includes(SENTINEL), markdown);
  assert.ok(markdown.includes("> Public caption."), markdown);
  // An internal block never closed in a caption (so the caption is not closed
  // either) is refused like one in the text.
  const open = await planOf(
    `# Report\n\n:::diagram{ref="ws/${SHOP}"}\nPublic.\n\n:::internal\n${SENTINEL}\n`,
  );
  assert.ok(open.slots[0].body.includes(SENTINEL));
  assert.throws(
    () => customerPlan(open),
    (error) =>
      error instanceof CustomerExportError &&
      error.code === "unclosed-internal",
  );
  // An internal export keeps the caption as written.
  assert.equal(exportPlan(kept, "internal"), kept);
});

// Fix round: the expanded text does not parse like the texts it is made of,
// so the filter reads each text on its own (its probe); what is left is
// refused when any line still looks like an internal mark.

const LISTED = ID(30);
const GUIDED = ID(31);
DOCS[LISTED] =
  "# Listed {#listed}\n\n- Included item one.\n- Included item two.\n";
DOCS[GUIDED] = `# Guided {#guided}

:::guidance
GUIDE-C hint in a filled section.
:::

Included content.

## Empty {#empty}

:::guidance
GUIDE-D hint in an empty section.
:::
`;
STATUS[LISTED] = "published";
STATUS[GUIDED] = "published";

/** The internal containers the reader's grammar reads in one stored text. */
const readerInternal = (text) =>
  parseDocumentBody(text, documentBodyStart(text)).directives.filter(
    (d) => d.name === "internal" && d.container,
  ).length;

test("the reported leak: a list ended by an embed line, then an indented internal block", async () => {
  const text = `# Doc

\`\`\`md
:::
\`\`\`
- Step one
::diagram{ref="ws/${SHOP}"}
  :::internal
  ${SENTINEL} secret pricing.
  :::

Public after.
`;
  // The reader reads the internal block in the stored text...
  assert.equal(readerInternal(text), 1);
  const plan = await planOf(text);
  // ...the expanded text, where the embed is a mark, does not.
  assert.equal(readerInternal(plan.text), 0);
  const customer = customerPlan(plan);
  assert.ok(!customer.text.includes(SENTINEL), customer.text);
  const markdown = await flatten(customer);
  assert.ok(!markdown.includes(SENTINEL), markdown);
  assert.ok(markdown.includes("- Step one"));
  assert.ok(markdown.includes("## Shop"));
  assert.ok(markdown.includes("Public after."));
});

test("an include of a document that ends in a list, then an indented internal block in the root", async () => {
  const text = `# Doc

::include{ref="ws/${LISTED}"}
  :::internal
  ${SENTINEL} after the included list.
  :::

Public after.
`;
  assert.equal(readerInternal(text), 1);
  const plan = await planOf(text);
  assert.equal(plan.sources.length, 1);
  assert.equal(readerInternal(plan.text), 0);
  const once = customerPlan(plan);
  const markdown = await flatten(once);
  assert.ok(!markdown.includes(SENTINEL), markdown);
  assert.ok(markdown.includes("- Included item two."));
  assert.ok(markdown.includes("Public after."));
  // The plan an export returns keeps its stretch, so it reads the same again.
  assert.equal(once.sources.length, 1);
  assert.ok(once.text.slice(...once.sources[0].span).endsWith("item two."));
  assert.deepEqual(customerPlan(once), once);
  // The same inside the included document: its own block is read in its text.
  DOCS[ID(32)] =
    `# Inner\n\n- Item.\n::diagram{ref="ws/${SHOP}"}\n  :::internal\n  ${SENTINEL} in the included text.\n  :::\n`;
  STATUS[ID(32)] = "published";
  const nested = await planOf(`# Doc\n\n::include{ref="ws/${ID(32)}"}\n`);
  const kept = await flatten(customerPlan(nested));
  assert.ok(!kept.includes(SENTINEL), kept);
  assert.ok(kept.includes("- Item."));
});

test("an indented internal opener: up to three spaces is a block and goes, four is code and is refused", async () => {
  for (const pad of [" ", "  ", "   "]) {
    const text = `# Doc\n\nPublic.\n\n${pad}:::internal\n${pad}${SENTINEL} indented.\n${pad}:::\n\nAfter.\n`;
    assert.equal(readerInternal(text), 1, JSON.stringify(pad));
    const markdown = await flatten(customerPlan(await planOf(text)));
    assert.ok(!markdown.includes(SENTINEL), markdown);
    assert.ok(markdown.includes("After."));
  }
  const code = `# Doc\n\nPublic.\n\n    :::internal\n    ${SENTINEL} indented code.\n    :::\n`;
  assert.equal(readerInternal(code), 0);
  refused(await planOf(code), "unread-internal");
  // A fence opened with indentation hides nothing from the check either.
  refused(
    await planOf(
      `# Doc\n\n  \`\`\`\n:::internal\n${SENTINEL} fenced.\n:::\n  \`\`\`\n`,
    ),
    "unread-internal",
  );
});

test("line breaks: a CRLF file is read like LF; a CR-only file is refused, not guessed at", async () => {
  const crlf = `# Doc\r\n\r\nPublic.\r\n\r\n:::internal\r\n${SENTINEL} crlf.\r\n:::\r\n\r\nAfter.\r\n`;
  const markdown = await flatten(customerPlan(await planOf(crlf)));
  assert.ok(!markdown.includes(SENTINEL), markdown);
  assert.ok(markdown.includes("After."));
  for (const text of [
    `# Doc\r\rPublic.\r\r:::internal\r${SENTINEL} cr only.\r:::\r`,
    `# Doc\n\nPublic.\n\nText\r:::internal\r${SENTINEL} lone cr.\r:::\n`,
    `# Doc\n\nPublic \u200b:::\u200binternal ${SENTINEL} hidden by a format character.\n`,
  ])
    refused(await planOf(text), "unread-internal");
});

test("the probe reads every text as the reader does, in each context an embed or include line ends", async () => {
  const contexts = [
    (line) => `- List item PUBLIC-1.\n${line}`,
    (line) => `> Quote PUBLIC-1.\n${line}`,
    (line) => `Paragraph PUBLIC-1.\n${line}`,
    (line) => `1. Ordered PUBLIC-1.\n${line}`,
    (line) => `- Item PUBLIC-1.\n\n${line}`,
  ];
  const lines = [
    `::diagram{ref="ws/${SHOP}"}`,
    `::element{ref="ws/${SHOP}" node=web}`,
    `::include{ref="ws/${LISTED}"}`,
    `::catalog{ref="catalog/aws/compute/ec2"}`,
  ];
  const tails = [
    `  :::internal\n  ${SENTINEL} two.\n  :::\n`,
    `:::internal\n${SENTINEL} zero.\n:::\n`,
    `   :::internal\n   ${SENTINEL} three.\n   :::\n`,
  ];
  for (const context of contexts)
    for (const line of lines)
      for (const tail of tails) {
        const text = `# Doc\n\n${context(line)}\n${tail}\nPUBLIC-2 after.\n`;
        const case_ = JSON.stringify(text);
        // Every case is one the reader marks as internal...
        assert.equal(readerInternal(text), 1, case_);
        // ...and the export removes it, keeping the rest.
        const markdown = await flatten(customerPlan(await planOf(text)));
        assert.ok(!markdown.includes(SENTINEL), case_);
        assert.ok(markdown.includes("PUBLIC-1"), case_);
        assert.ok(markdown.includes("PUBLIC-2 after."), case_);
      }
});

test("guidance follows the reading page's rule for both audiences, in the root and in an included text", async () => {
  const text = `# Doc {#doc}

:::guidance
GUIDE-A hint in an empty section.
:::

## Filled {#filled}

:::guidance
GUIDE-B hint in a filled section.
:::

Real content.

::include{ref="ws/${GUIDED}"}
`;
  // The reading page's own reading of the root.
  const shownByPage = guidanceBlocks(parseMarkdown(text)).map((block) => [
    text.slice(block.start, block.end).includes("GUIDE-A") ? "A" : "B",
    block.sectionHasContent,
  ]);
  assert.deepEqual(shownByPage, [
    ["A", false],
    ["B", true],
  ]);
  const plan = await planOf(text);
  for (const audience of ["customer", "internal"]) {
    const kept = exportPlan(plan, audience);
    const markdown = await flatten(kept);
    assert.ok(markdown.includes("GUIDE-A"), audience);
    assert.ok(!markdown.includes("GUIDE-B"), audience);
    assert.ok(!markdown.includes("GUIDE-C"), audience);
    assert.ok(markdown.includes("GUIDE-D"), audience);
    assert.ok(markdown.includes("Real content."), audience);
    assert.ok(markdown.includes("Included content."), audience);
    assert.notEqual(kept, plan);
  }
  // A guidance block the page reads as content (never closed) stays.
  const open = await planOf(
    "# Doc\n\nContent.\n\n:::guidance\nGUIDE-E open.\n",
  );
  assert.ok((await flatten(exportPlan(open, "internal"))).includes("GUIDE-E"));
});

const VAULT = ID(40);
/** A diagram the compiler accepts (customer omission refuses one with errors). */
const VAULT_YAML = `diagram: 1
title: Vault
nodes:
  - { id: web, title: Web shop }
  - { id: db, title: Orders database }
  - id: vault
    title: ${SENTINEL} key vault
    description: ${SENTINEL} holds the signing keys.
    audience: internal
flows:
  - web -> db
  - web -> vault
story:
  steps:
    - id: st-one
      title: Orders
      text: The shop writes orders.
      targets: [web, db]
    - id: st-two
      title: ${SENTINEL} keys
      text: ${SENTINEL} the shop reads the keys.
      targets: [vault]
`;
STATUS[VAULT] = "published";
/** A diagram whose internal parts cannot be left out: customer omission refuses it. */
const BROKEN = ID(41);
const BROKEN_YAML = `diagram: 1
title: Broken
nodes:
  - { id: a, title: ${SENTINEL} unsure node, audience: secret }
`;
STATUS[BROKEN] = "published";

test("customer flattening: figures digested from customer text, an internal element is a note, the renderer is never asked for it", async () => {
  const { exportFlatten } = await load(
    "src/managed/document-export/customer-flatten.ts",
  );
  const text = `# Report

::diagram{ref="ws/${VAULT}"}

::story{ref="ws/${VAULT}"}

::element{ref="ws/${VAULT}" node=vault}

::element{ref="ws/${VAULT}" node=vault.inner}

::element{ref="ws/${VAULT}" node=web}

::story{ref="ws/${VAULT}" step=st-two}

::story{ref="ws/${VAULT}" step=st-one}

::diagram{ref="ws/${BROKEN}"}

::story{ref="ws/${BROKEN}"}

::element{ref="ws/${BROKEN}" node=a}
`;
  const plan = await planOf(text);
  const read = async (target) =>
    ({ [VAULT]: VAULT_YAML, [BROKEN]: BROKEN_YAML })[target.documentId];
  const label = (slot) =>
    slot.directive.fragment.node ??
    (slot.directive.fragment.step
      ? `step:${slot.directive.fragment.step}`
      : slot.directive.name) +
      (slot.target?.documentId === BROKEN ? ":broken" : "");
  // The internal export shows what a leak would look like.
  const all = await exportFlatten({ plan, audience: "internal", read });
  assert.ok(all.markdown.includes(`${SENTINEL} holds the signing keys`));
  assert.ok(all.markdown.includes(`${SENTINEL} keys`));
  assert.ok(all.markdown.includes(`${SENTINEL} unsure node`));
  // An internal export offers the renderer every slot written out as content.
  const offered = [];
  await exportFlatten({
    plan,
    audience: "internal",
    read,
    renderSlot: (slot) => void offered.push(label(slot)),
  });
  assert.deepEqual(offered, [
    "diagram",
    "story",
    "vault",
    "vault.inner",
    "web",
    "step:st-two",
    "step:st-one",
    "diagram:broken",
    "story:broken",
    "a",
  ]);
  const asked = [];
  for (const renderSlot of [
    null,
    (slot) => {
      asked.push(label(slot));
      return null;
    },
  ]) {
    const { markdown } = await exportFlatten({
      plan,
      audience: "customer",
      read,
      renderSlot,
    });
    assert.ok(!markdown.includes(SENTINEL), markdown);
    assert.ok(markdown.includes("Web shop"), markdown);
    assert.ok(markdown.includes("The shop writes orders."), markdown);
    assert.equal(markdown.split(FLATTEN_NOTES.unavailable).length - 1, 2);
  }
  // A customer export never offers what the customer digest left out: an
  // internal element, an internal story step, a diagram it could not omit from.
  assert.deepEqual(asked, ["diagram", "story", "web", "step:st-one"]);
  // Renderer output is checked like the text.
  await assert.rejects(
    exportFlatten({
      plan,
      audience: "customer",
      read,
      renderSlot: () => ":::internal\nleaked\n:::",
    }),
    // Its own module load: the class is not this file's copy.
    (error) =>
      error.name === "CustomerExportError" && error.code === "unread-internal",
  );
});
