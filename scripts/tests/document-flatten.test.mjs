/**
 * DG-144 steps 4 and 5: the pure flattening of a Markdown document
 * (server/managed/document-flatten.mjs) and the `document_read_flattened`
 * tool over fake route adapters: includes expanded through DG-142's
 * expandIncludes (whole, section, internal, nested figures, depth, cycle,
 * output cap, every unreadable include as its note, no included line able to
 * read as a note), every part type, every status that is not
 * readable as its one neutral note (a restricted part byte-identical to a
 * deleted and an unknown one), the embed, read and size budgets, the root's
 * own text kept, part text that can neither pose as a note or a structure
 * line nor start Markdown or directive structure, and the tool reading only
 * the parts the table resolved, with the table's ids, as the person, and
 * only within the read budget. The permission parity against PostgreSQL
 * is scripts/integration/managed-mcp-document-flatten.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FLATTEN_BOARD_SCOPE_GONE,
  FLATTEN_BUDGET_BYTES,
  FLATTEN_LIMITS,
  FLATTEN_NOTES,
  FLATTEN_READ_BUDGET_BYTES,
  FLATTEN_SCENE_PLACEHOLDER,
  flattenSceneNote,
  CHART_ROWS_NOTE,
  catalogLookup,
  digestDiagram,
  digestChart,
  digestProduct,
  digestProject,
  digestStory,
  flattenDocument,
  neutralizeIncluded,
  partKey,
  partsToRead,
  planFlatten,
  readPlan,
} from "../../server/managed/document-flatten.mjs";
import { ROWS_NOT_EXPORTED } from "../../src/chart/chart-unloaded.ts";
import { TABLE_CHART } from "./helpers/table-chart.mjs";
import { INCLUDE_NOTES } from "../../server/managed/document-includes.mjs";
import { DOCUMENT_BUDGETS } from "../../server/managed/document-references.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SHOP = ID(3);
const SECRET = ID(5);
const DRAFT = ID(6);
const DOC = ID(2);
const OTHER = ID(9);

const SHOP_YAML = `diagram: "1"
title: Shop
kind: architecture
description: The web shop and its orders.
nodes:
  - id: web
    title: Web shop
    type: service
    subtitle: Storefront
    description: Serves the pages.
  - id: zone
    label: Zone
    children:
      - { id: db, title: Orders database, type: database }
flows:
  - { from: web, to: db, label: writes orders }
story:
  steps:
    - id: st-one
      title: Order placed
      text: A customer places an order.
      targets: [web, db]
    - { id: st-two, title: Order stored, targets: [db] }
`;
const SECRET_YAML = `diagram: "1"
title: Vault plan
nodes:
  - { id: vault, title: Vault, description: Holds the keys. }
`;

const target = (documentId, extra = {}) => ({
  documentId,
  kind: "diagram",
  title: documentId === SHOP ? "Shop" : "Draft diagram",
  revisionId: ID(1000 + Number(documentId.slice(-3))),
  publicationId: documentId === SHOP ? ID(88) : null,
  ...extra,
});
const entry = (directive, name, documentId, status, extra = {}) => ({
  directive,
  name,
  reference: `ws/${documentId}`,
  status,
  ...(["published", "draft", "withdrawn"].includes(status)
    ? { target: target(documentId) }
    : {}),
  ...extra,
});
const tableOf = (embeds) => ({
  view: "live",
  documentId: DOC,
  revisionId: ID(1002),
  publicationId: null,
  changedSinceApproval: false,
  embeds,
});
const shopParts = () =>
  new Map([[partKey(target(SHOP)), digestDiagram(SHOP_YAML)]]);

const ROOT_HEAD = `---
title: Runbook
---
# Runbook {#runbook}

Intro prose with **bold** and a [link](https://example.test).

## Shop {#shop}
`;

test("each part type is written out in place under the directive's heading level", async () => {
  const text = `${ROOT_HEAD}
::diagram{ref="ws/${SHOP}"}

::story{ref="ws/${SHOP}" step=st-one}

::story{ref="ws/${SHOP}"}

::element{ref="ws/${SHOP}" node=web}

::catalog{ref="catalog/aws/compute/ec2"}

Closing words.
`;
  const references = tableOf([
    entry(0, "diagram", SHOP, "published"),
    entry(1, "story", SHOP, "published"),
    entry(2, "story", SHOP, "published"),
    entry(3, "element", SHOP, "published"),
  ]);
  const catalog = catalogLookup([
    {
      name: "aws/compute/ec2",
      label: "EC2",
      kind: "compute",
      part: true,
      description: "Virtual machines.",
      documentation: "# Usage\n\nRun workloads.",
    },
  ]);
  const { markdown, truncated } = await flattenDocument({
    text,
    references,
    parts: shopParts(),
    catalog,
  });
  assert.equal(truncated, false);
  assert.ok(markdown.startsWith(ROOT_HEAD), "the root before the parts");
  assert.ok(markdown.endsWith("\nClosing words.\n"), "the root after them");
  // The diagram: heading one level under "## Shop", kind, summary, elements, flows.
  assert.match(markdown, /\n### Shop\n\nDiagram, kind architecture\.\n/);
  assert.match(markdown, /\n> The web shop and its orders\.\n/);
  assert.match(
    markdown,
    /Elements \(3\):\n- `web`: Web shop \(service\)\n- `zone`: Zone\n- `db`: Orders database \(database\)\n/,
  );
  assert.match(markdown, /Flows \(1\):\n- `web` → `db`: writes orders\n/);
  // The story step: title, text, targets.
  assert.match(
    markdown,
    /\n### Order placed\n\nStory step `st-one` of Shop\.\n\n> A customer places an order\.\n\nTargets: `web`, `db`\.\n/,
  );
  // The whole story: every step.
  assert.match(markdown, /\n### Shop: story\n/);
  assert.match(markdown, /\n1\. Order placed \(`st-one`\)\n/);
  assert.match(
    markdown,
    /\n2\. Order stored \(`st-two`\)\n\nTargets: `db`\.\n/,
  );
  // The element card.
  assert.match(
    markdown,
    /\n### Web shop\n\nElement `web` of Shop\.\n\n- Type: service\n- Subtitle: Storefront\n\n> Serves the pages\.\n/,
  );
  // The catalog card, its documentation quoted.
  assert.match(
    markdown,
    /\n### EC2\n\nCatalog entry `catalog\/aws\/compute\/ec2`\.\n\n- Part: yes\n- Kind: compute\n\n> Virtual machines\.\n\n> \\# Usage\n>\n> Run workloads\.\n/,
  );
  // No directive line of the root survives.
  assert.doesNotMatch(markdown, /^::/m);
});

test("the root's own text stays byte for byte; a text without embeds is unchanged", async () => {
  const plain = `${ROOT_HEAD}\nNo parts here.\r\n\n:::internal\nTeam-only note.\n:::\n`;
  assert.equal(
    (await flattenDocument({ text: plain, references: tableOf([]) })).markdown,
    plain,
  );
  const text = `${ROOT_HEAD}\n  ::diagram{ref="ws/${SHOP}"}  \r\nAfter {#not-a-heading}.\n### Deeper {#deeper}\n\n::diagram{ref="ws/${SHOP}"}\n`;
  const { markdown } = await flattenDocument({
    text,
    references: tableOf([
      entry(0, "diagram", SHOP, "published"),
      entry(1, "diagram", SHOP, "published"),
    ]),
    parts: shopParts(),
  });
  assert.ok(markdown.startsWith(`${ROOT_HEAD}\n### Shop\n`));
  // The line ending after the directive and the next line stay as written.
  assert.ok(markdown.includes("writes orders\r\nAfter {#not-a-heading}.\n"));
  assert.ok(markdown.includes("\n### Deeper {#deeper}\n\n#### Shop\n"));
});

test("a directive inside :::internal is written out; the fences stay", async () => {
  const text = `# Notes {#notes}\n\n:::internal\n::diagram{ref="ws/${SHOP}"}\n:::\n`;
  const { markdown } = await flattenDocument({
    text,
    references: tableOf([entry(1, "diagram", SHOP, "published")]),
    parts: shopParts(),
  });
  assert.ok(markdown.startsWith("# Notes {#notes}\n\n:::internal\n## Shop\n"));
  assert.ok(markdown.endsWith("writes orders\n:::\n"));
});

test("a container's body replaces the text it overrides", async () => {
  const text = `## Shop {#shop}\n\n:::diagram{ref="ws/${SHOP}"}\nOur own summary.\n:::\n\n:::element{ref="ws/${SHOP}" node=web}\nOur own words.\n:::\n`;
  const { markdown } = await flattenDocument({
    text,
    references: tableOf([
      entry(0, "diagram", SHOP, "published"),
      entry(1, "element", SHOP, "published"),
    ]),
    parts: shopParts(),
  });
  assert.match(markdown, /\n> Our own summary\.\n/);
  assert.match(markdown, /\n> Our own words\.\n$/);
  assert.doesNotMatch(markdown, /The web shop and its orders|Serves the pages/);
  assert.doesNotMatch(markdown, /^:::/m);
});

test("draft, withdrawn and changed parts say so", async () => {
  const text = `::diagram{ref="ws/${DRAFT}"}\n\n::diagram{ref="ws/${SHOP}"}\n\n::diagram{ref="ws/${OTHER}"}\n`;
  const { markdown } = await flattenDocument({
    text,
    references: tableOf([
      entry(0, "diagram", DRAFT, "draft"),
      entry(1, "diagram", SHOP, "withdrawn"),
      entry(2, "diagram", OTHER, "published", {
        target: target(OTHER, {
          publicationId: ID(99),
          changedSinceApproval: true,
        }),
      }),
    ]),
    parts: new Map([
      [partKey(target(DRAFT)), SHOP_YAML],
      [partKey(target(SHOP)), SHOP_YAML],
      [`publication:${ID(99)}`, SHOP_YAML],
    ]),
  });
  assert.match(
    markdown,
    /Diagram, kind architecture\. Draft: not published yet/,
  );
  assert.match(
    markdown,
    /Diagram, kind architecture\. Withdrawn: in the trash/,
  );
  assert.match(
    markdown,
    /Diagram, kind architecture\. Changed since this document was approved\./,
  );
});

test("every status that is not readable is one neutral note naming nothing", async () => {
  const cases = [
    ["restricted", FLATTEN_NOTES.unavailable],
    ["cycle", FLATTEN_NOTES.cycle],
    ["too-deep", FLATTEN_NOTES["too-deep"]],
    ["over-budget", FLATTEN_NOTES["over-budget"]],
    ["something-new", FLATTEN_NOTES.unavailable],
  ];
  for (const [status, note] of cases) {
    const text = `Before.\n\n::diagram{ref="ws/${SECRET}"}\n\nAfter.\n`;
    const { markdown } = await flattenDocument({
      text,
      references: tableOf([entry(0, "diagram", SECRET, status)]),
    });
    assert.equal(markdown, `Before.\n\n${note}\n\nAfter.\n`, status);
  }
  // Notes are short and name nothing.
  for (const note of Object.values(FLATTEN_NOTES))
    assert.ok(note.length < 80 && !/[0-9a-f]{8}-/.test(note), note);
  // An include with part= is not written out; an unreadable include is the
  // plain note (includes are expanded: see the include tests below).
  assert.equal(
    (
      await flattenDocument({
        text: `::include{ref="ws/${SHOP}" part=documentation}\n`,
        references: tableOf([entry(0, "include", SHOP, "published")]),
      })
    ).markdown,
    `${FLATTEN_NOTES.include}\n`,
  );
  assert.equal(
    (
      await flattenDocument({
        text: `::include{ref="ws/${OTHER}"}\n`,
        references: tableOf([entry(0, "include", OTHER, "restricted")]),
      })
    ).markdown,
    `${FLATTEN_NOTES.unavailable}\n`,
  );
  // A malformed reference and an unknown catalog entry.
  assert.equal(
    (
      await flattenDocument({
        text: '::diagram{ref="nope"}\n',
        references: tableOf([]),
      })
    ).markdown,
    `${FLATTEN_NOTES.unavailable}\n`,
  );
  assert.equal(
    (
      await flattenDocument({
        text: '::catalog{ref="catalog/aws/compute/gone"}\n',
        references: tableOf([]),
        catalog: catalogLookup([]),
      })
    ).markdown,
    `${FLATTEN_NOTES.unavailable}\n`,
  );
});

test("a restricted part's output is byte-identical to a deleted, unknown or refused one's", async () => {
  const text = `${ROOT_HEAD}\n::diagram{ref="ws/${SHOP}"}\n\n:::diagram{ref="ws/${SECRET}"}\nAuthor's caption.\n:::\n\n::element{ref="ws/${SECRET}" node=vault}\n`;
  const shared = entry(0, "diagram", SHOP, "published");
  const secret = (status) => [
    entry(1, "diagram", SECRET, status),
    entry(2, "element", SECRET, status),
  ];
  const parts = shopParts();
  const restricted = (
    await flattenDocument({
      text,
      references: tableOf([shared, ...secret("restricted")]),
      parts,
    })
  ).markdown;
  // Deleted: the resolver finds nothing and says restricted; a table without
  // the entry (unresolved) and a readable entry whose read now refuses (not in
  // `parts`) read the same.
  const unresolved = (
    await flattenDocument({
      text,
      references: tableOf([shared]),
      parts,
    })
  ).markdown;
  const raced = (
    await flattenDocument({
      text,
      references: tableOf([shared, ...secret("published")]),
      parts,
    })
  ).markdown;
  // The same document with another unknown id in place of the secret one.
  const unknown = (
    await flattenDocument({
      text: text.replaceAll(SECRET, ID(404)),
      references: tableOf([shared]),
      parts,
    })
  ).markdown;
  assert.equal(unresolved, restricted);
  assert.equal(raced, restricted);
  assert.equal(unknown, restricted);
  for (const leak of [SECRET, "Vault", "vault", "Author's caption"])
    assert.ok(!restricted.includes(leak), leak);
});

test("the tool's plan reads only the readable parts the table names, each once", async () => {
  const text = `::diagram{ref="ws/${SHOP}"}\n::element{ref="ws/${SHOP}" node=web}\n::diagram{ref="ws/${SECRET}"}\n::diagram{ref="ws/${DRAFT}"}\n::include{ref="ws/${OTHER}"}\n::catalog{ref="catalog/aws/compute/ec2"}\n`;
  const plan = await planFlatten(
    text,
    tableOf([
      entry(0, "diagram", SHOP, "published"),
      entry(1, "element", SHOP, "published"),
      entry(2, "diagram", SECRET, "restricted"),
      entry(3, "diagram", DRAFT, "draft"),
      entry(4, "include", OTHER, "published"),
    ]),
  );
  assert.deepEqual(partsToRead(plan), [
    { key: `publication:${ID(88)}`, target: target(SHOP) },
    {
      key: `revision:${DRAFT}:${target(DRAFT).revisionId}`,
      target: target(DRAFT),
    },
  ]);
});

test("a document at the embed budget writes out all 60; the 61st is over budget", async () => {
  const at = DOCUMENT_BUDGETS.embeds;
  const lines = [];
  const embeds = [];
  for (let i = 0; i < at + 1; i++) {
    lines.push(`::diagram{ref="ws/${SHOP}"}`);
    embeds.push(
      entry(i, "diagram", SHOP, i < at ? "published" : "over-budget"),
    );
  }
  lines.push('::catalog{ref="catalog/aws/compute/ec2"}');
  const { markdown } = await flattenDocument({
    text: `${lines.join("\n\n")}\n`,
    references: tableOf(embeds),
    parts: shopParts(),
    catalog: catalogLookup([{ name: "aws/compute/ec2", label: "EC2" }]),
  });
  assert.equal(markdown.match(/^## Shop$/gm).length, at);
  assert.equal(
    markdown.split(FLATTEN_NOTES["over-budget"]).length - 1,
    2,
    "the 61st diagram and the 62nd embed, a catalog card",
  );
  // A catalog card within the budget is written out.
  const within = (
    await flattenDocument({
      text: '::catalog{ref="catalog/aws/compute/ec2"}\n',
      references: tableOf([]),
      catalog: catalogLookup([{ name: "aws/compute/ec2", label: "EC2" }]),
    })
  ).markdown;
  assert.match(within, /^## EC2\n/);
});

test("near the size budget the next part and every later one is the over-budget note", async () => {
  const prose = `${"Lorem ipsum dolor sit amet. ".repeat(40)}\n\n`;
  const filler = prose.repeat(
    Math.floor((FLATTEN_BUDGET_BYTES - 6000) / prose.length),
  );
  const text = `# Big {#big}\n\n${filler}::diagram{ref="ws/${SHOP}"}\n\n::diagram{ref="ws/${SHOP}"}\n\nEnd.\n`;
  const references = tableOf([
    entry(0, "diagram", SHOP, "published"),
    entry(1, "diagram", SHOP, "published"),
  ]);
  const small = await flattenDocument({ text, references, parts: shopParts() });
  assert.equal(small.truncated, false, "two small parts fit");
  // A part whose digest is large (200 long element lines) no longer fits.
  const nodes = Array.from(
    { length: 200 },
    (_, i) => `  - { id: n${i}, title: "${"x".repeat(100)}" }`,
  ).join("\n");
  const big = `diagram: "1"\ntitle: Big\nnodes:\n${nodes}\n`;
  const { markdown, truncated } = await flattenDocument({
    text,
    references,
    parts: new Map([[partKey(target(SHOP)), big]]),
  });
  assert.equal(truncated, true);
  assert.ok(Buffer.byteLength(markdown) <= FLATTEN_BUDGET_BYTES);
  assert.ok(markdown.startsWith(`# Big {#big}\n\n${filler}`));
  assert.ok(
    markdown.endsWith(
      `${FLATTEN_NOTES["over-budget"]}\n\n${FLATTEN_NOTES["over-budget"]}\n\nEnd.\n`,
    ),
  );
  // A root that alone is over the budget is cut at a line end.
  const huge = `${prose.repeat(Math.ceil(FLATTEN_BUDGET_BYTES / prose.length) + 1)}`;
  const cut = await flattenDocument({ text: huge, references: tableOf([]) });
  assert.equal(cut.truncated, true);
  assert.ok(Buffer.byteLength(cut.markdown) <= FLATTEN_BUDGET_BYTES);
  assert.ok(cut.markdown.endsWith(`\n${FLATTEN_NOTES.truncated}\n`));
});

/** A diagram source of exactly `size` bytes (a long summary). */
function sourceOf(size, title = "Part") {
  const head = `diagram: "1"\ntitle: ${title}\ndescription: `;
  return `${head}${"x".repeat(size - head.length - 1)}\n`;
}
const partsDocument = (ids, status = "draft") => ({
  text: `${ids.map((id) => `::diagram{ref="ws/${id}"}`).join("\n\n")}\n`,
  references: tableOf(ids.map((id, i) => entry(i, "diagram", id, status))),
});

test("the read budget: parts are read in order until the next would pass it", async () => {
  assert.equal(FLATTEN_READ_BUDGET_BYTES, FLATTEN_BUDGET_BYTES);
  const size = 50_000;
  const ids = Array.from({ length: DOCUMENT_BUDGETS.embeds }, (_, i) =>
    ID(2000 + i),
  );
  const { text, references } = partsDocument(ids);
  const plan = await planFlatten(text, references);
  const reads = [];
  let fetched = 0,
    parsed = 0;
  const result = await readPlan(plan, {
    read: async ({ documentId }) => {
      reads.push(documentId);
      const source = sourceOf(size);
      fetched += Buffer.byteLength(source);
      return source;
    },
    digest: (source) => {
      parsed += Buffer.byteLength(source);
      return digestDiagram(source);
    },
  });
  const fit = Math.floor(FLATTEN_READ_BUDGET_BYTES / size);
  assert.ok(fit < ids.length, "60 parts of this size pass the budget");
  assert.ok(parsed <= FLATTEN_READ_BUDGET_BYTES, `${parsed} bytes parsed`);
  assert.equal(parsed, fit * size);
  assert.equal(result.spent, parsed);
  // In document order, and nothing after the one read that would pass it,
  // which is dropped unparsed: what is fetched stays within the budget plus
  // that one source (a source's size is known only once it is read).
  assert.deepEqual(reads, ids.slice(0, fit + 1));
  assert.equal(fetched, (fit + 1) * size);
  assert.ok(fetched <= FLATTEN_READ_BUDGET_BYTES + size);
  assert.equal(result.over.size, ids.length - fit);
  const { markdown, truncated } = await flattenDocument({ plan, ...result });
  assert.equal(truncated, true);
  assert.equal(markdown.match(/^## Draft diagram$/gm).length, fit);
  assert.equal(
    markdown.split(FLATTEN_NOTES["over-budget"]).length - 1,
    ids.length - fit,
  );
  assert.ok(markdown.endsWith(`\n\n${FLATTEN_NOTES["over-budget"]}\n`));
});

test("a source larger than the rest of the read budget is never parsed; nothing after it is read", async () => {
  const [small, huge, after] = [ID(2100), ID(2101), ID(2102)];
  const { text, references } = partsDocument([small, huge, after]);
  const plan = await planFlatten(
    `${text}\n::catalog{ref="catalog/aws/compute/ec2"}\n`,
    references,
  );
  const sizes = {
    [small]: 1000,
    [huge]: FLATTEN_READ_BUDGET_BYTES - 999,
    [after]: 10,
  };
  const reads = [];
  const parsed = [];
  let catalogReads = 0;
  const result = await readPlan(plan, {
    read: async ({ documentId }) => {
      reads.push(documentId);
      return sourceOf(sizes[documentId]);
    },
    readCatalog: async () => {
      catalogReads++;
      return catalogLookup([{ name: "aws/compute/ec2", label: "EC2" }]);
    },
    digest: (source) => {
      parsed.push(Buffer.byteLength(source));
      return digestDiagram(source);
    },
  });
  assert.deepEqual(reads, [small, huge]);
  assert.deepEqual(parsed, [1000], "the large source is never parsed");
  assert.equal(catalogReads, 0, "the catalog is not read after the budget");
  const { markdown, truncated } = await flattenDocument({ plan, ...result });
  assert.equal(truncated, true);
  assert.equal(
    markdown,
    `## Draft diagram\n\nDiagram. Draft: not published yet; shown as its latest version you may edit.\n\n> ${sourceOf(1000).split("description: ")[1].trim()}\n\n${FLATTEN_NOTES["over-budget"]}\n\n${FLATTEN_NOTES["over-budget"]}\n\n${FLATTEN_NOTES["over-budget"]}\n`,
  );
});

test("catalog cards count their text against the read budget", async () => {
  const text =
    '::catalog{ref="catalog/aws/compute/ec2"}\n\n::catalog{ref="catalog/aws/compute/hidden"}\n\n::catalog{ref="catalog/aws/compute/big"}\n\n::catalog{ref="catalog/aws/compute/ec2"}\n';
  let catalogReads = 0;
  const result = await readPlan(await planFlatten(text, tableOf([])), {
    read: async () => assert.fail("no part to read"),
    readCatalog: async () => {
      catalogReads++;
      return catalogLookup([
        { name: "aws/compute/ec2", label: "EC2", description: "Machines." },
        {
          name: "aws/compute/big",
          label: "Big",
          documentation: "y".repeat(FLATTEN_READ_BUDGET_BYTES),
        },
      ]);
    },
  });
  assert.equal(catalogReads, 1, "the catalog is read once");
  assert.equal(result.spent, Buffer.byteLength("EC2Machines."));
  assert.deepEqual([...result.over], ["catalog:aws/compute/big"]);
  const { markdown } = await flattenDocument({
    plan: await planFlatten(text, tableOf([])),
    ...result,
  });
  assert.equal(
    markdown,
    `## EC2\n\nCatalog entry \`catalog/aws/compute/ec2\`.\n\n> Machines.\n\n${FLATTEN_NOTES.unavailable}\n\n${FLATTEN_NOTES["over-budget"]}\n\n## EC2\n\nCatalog entry \`catalog/aws/compute/ec2\`.\n\n> Machines.\n`,
  );
});

test("what the person cannot read never moves the read budget", async () => {
  const [first, hidden, last] = [ID(2200), ID(2201), ID(2202)];
  const text = `::diagram{ref="ws/${first}"}\n\n::diagram{ref="ws/${hidden}"}\n\n::diagram{ref="ws/${last}"}\n`;
  const sizes = {
    [first]: FLATTEN_READ_BUDGET_BYTES - 2000,
    [hidden]: FLATTEN_READ_BUDGET_BYTES - 10,
    [last]: 1500,
  };
  const render = async (hiddenStatus, refuse) => {
    const plan = await planFlatten(
      text,
      tableOf([
        entry(0, "diagram", first, "draft"),
        entry(1, "diagram", hidden, hiddenStatus),
        entry(2, "diagram", last, "draft"),
      ]),
    );
    const result = await readPlan(plan, {
      read: async ({ documentId }) =>
        refuse.has(documentId) ? undefined : sourceOf(sizes[documentId]),
    });
    return (await flattenDocument({ plan, ...result })).markdown;
  };
  const restricted = await render("restricted", new Set());
  // The table resolved it, then the read refused (a raced deletion).
  const raced = await render("draft", new Set([hidden]));
  assert.equal(raced, restricted);
  assert.equal(restricted.match(/^## Draft diagram$/gm).length, 2);
  assert.ok(restricted.includes(`\n\n${FLATTEN_NOTES.unavailable}\n\n`));
  assert.ok(!restricted.includes(FLATTEN_NOTES["over-budget"]));
});

test("a title, label or type is one line with its punctuation escaped", async () => {
  const hostile = `diagram: "1"
title: "Evil\\n# Injected {#top}"
nodes:
  - { id: "a*b", title: "[click](javascript:x)", type: "<b>t</b>" }
`;
  const { markdown } = await flattenDocument({
    text: `::diagram{ref="ws/${SHOP}"}\n`,
    references: tableOf([
      entry(0, "diagram", SHOP, "published", {
        target: target(SHOP, { title: "Shop\n# Injected {#top}" }),
      }),
    ]),
    parts: new Map([[partKey(target(SHOP)), hostile]]),
  });
  assert.equal(markdown.match(/^#/gm).length, 1, "only the part's own heading");
  assert.match(markdown, /^## Shop \\# Injected \\\{\\#top\\\}\n/);
  // Ids are code spans; every punctuation mark of a label or type is escaped.
  assert.ok(
    markdown.includes(
      "- `a*b`: \\[click\\]\\(javascript\\:x\\) (\\<b\\>t\\<\\/b\\>)\n",
    ),
    markdown,
  );
});

/** Every directive form and status, so the witness output holds every line shape Atlas writes. */
const BIG = ID(11);
const BAD = ID(12);
const LOOP = ID(13);
const SHAPES_ROOT = [
  `::diagram{ref="ws/${SHOP}"}`,
  `::diagram{ref="ws/${DRAFT}"}`,
  `::story{ref="ws/${SHOP}" step=st-one}`,
  `::story{ref="ws/${SHOP}" step=st-none}`,
  `::story{ref="ws/${SHOP}"}`,
  `::element{ref="ws/${SHOP}" node=web}`,
  `::element{ref="ws/${SHOP}" node=nope}`,
  `::element{ref="ws/${SHOP}" node=web.inner}`,
  `::diagram{ref="ws/${BIG}"}`,
  `::diagram{ref="ws/${BAD}"}`,
  `::diagram{ref="ws/${SECRET}"}`,
  `::diagram{ref="ws/${LOOP}"}`,
  `::diagram{ref="ws/${OTHER}"}`,
  `::include{ref="ws/${SHOP}" part=documentation}`,
  '::catalog{ref="catalog/aws/compute/ec2"}',
  '::catalog{ref="catalog/aws/compute/none"}',
  `::diagram{ref="ws/${ID(15)}"}`,
  `::diagram{ref="ws/${ID(16)}"}`,
  // Last: an over-budget part makes every later catalog card over budget too.
  `::diagram{ref="ws/${OTHER}"}`,
].join("\n\n");
const shapesTable = (title) =>
  tableOf([
    entry(0, "diagram", SHOP, "published", { target: target(SHOP, title) }),
    entry(1, "diagram", DRAFT, "draft", { target: target(DRAFT, title) }),
    entry(2, "story", SHOP, "published", { target: target(SHOP, title) }),
    entry(3, "story", SHOP, "published", { target: target(SHOP, title) }),
    entry(4, "story", SHOP, "published", { target: target(SHOP, title) }),
    entry(5, "element", SHOP, "published", { target: target(SHOP, title) }),
    entry(6, "element", SHOP, "published", { target: target(SHOP, title) }),
    entry(7, "element", SHOP, "published", { target: target(SHOP, title) }),
    entry(8, "diagram", BIG, "withdrawn", { target: target(BIG, title) }),
    entry(9, "diagram", BAD, "published", {
      target: target(BAD, { ...title, changedSinceApproval: true }),
    }),
    entry(10, "diagram", SECRET, "restricted"),
    entry(11, "diagram", LOOP, "cycle"),
    entry(12, "diagram", OTHER, "too-deep"),
    entry(13, "include", SHOP, "published", { target: target(SHOP, title) }),
    entry(16, "diagram", ID(15), "published", {
      target: { ...target(ID(15), title), kind: "component" },
    }),
    entry(17, "diagram", ID(16), "published", {
      target: target(ID(16), title),
    }),
    entry(18, "diagram", OTHER, "over-budget"),
  ]);

/** A diagram whose every text a part's author controls is `value`. */
function authored(value, { many = false } = {}) {
  const v = JSON.stringify(value);
  const extra = many
    ? Array.from({ length: 200 }, (_, i) => `  - { id: n${i}, title: ${v} }`)
    : [];
  return `diagram: "1"
title: ${v}
kind: ${v}
description: ${v}
nodes:
  - { id: web, title: ${v}, type: ${v}, subtitle: ${v}, description: ${v} }
  - { id: ${v}, title: ${v} }
${extra.join("\n")}
flows:
  - { from: web, to: ${v}, label: ${v} }
story:
  steps:
    - { id: st-one, title: ${v}, text: ${v}, targets: [web, ${v}] }
`;
}

async function shapesRender(value, { witness = false } = {}) {
  const yaml = witness
    ? SHOP_YAML.replace(/\n {4}description: .*|\n {6}text: .*/g, "").replace(
        "description: The web shop and its orders.\n",
        "",
      )
    : digestDiagram(authored(value));
  const many = witness
    ? `diagram: "1"\ntitle: Big\nkind: Bulk\nnodes:\n${Array.from({ length: 202 }, (_, i) => `  - { id: n${i}, title: Node }`).join("\n")}\n`
    : digestDiagram(authored(value, { many: true }));
  const parts = new Map([
    [partKey(target(SHOP)), yaml],
    [partKey(target(DRAFT)), yaml],
    [partKey(target(BIG)), many],
    [partKey(target(BAD)), witness ? 'diagram: "1"\nnodes: []\n' : yaml],
    [partKey(target(ID(15))), yaml],
    [partKey(target(ID(16))), witness ? "{ not: [yaml" : yaml],
  ]);
  const card = witness
    ? { name: "aws/compute/ec2", label: "EC2", kind: "compute", part: true }
    : {
        name: "aws/compute/ec2",
        label: value,
        kind: value,
        capability: value,
        part: true,
        description: value,
        documentation: value,
      };
  return (
    await flattenDocument({
      text: `${SHAPES_ROOT}\n`,
      references: shapesTable(witness ? {} : { title: value }),
      parts,
      catalog: catalogLookup([card]),
    })
  ).markdown;
}

const lineCounts = (markdown) => {
  const counts = new Map();
  for (const line of markdown.split("\n"))
    if (line) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
};

test("no text from a part reads as a note or a line Atlas writes for structure", async () => {
  const witness = await shapesRender("", { witness: true });
  const shapes = new Set([
    ...Object.values(FLATTEN_NOTES),
    ...lineCounts(witness).keys(),
  ]);
  // The witness holds every structural form: notes, headers, status lines, lists.
  for (const line of [
    FLATTEN_NOTES.unavailable,
    FLATTEN_NOTES.cycle,
    FLATTEN_NOTES["too-deep"],
    FLATTEN_NOTES["over-budget"],
    FLATTEN_NOTES.include,
    "> [No description yet.]",
    "> [Its contents could not be read as a diagram.]",
    "> [This step is not in the story.]",
    "> [This element is not in the diagram.]",
    "> [Element `web.inner` is inside `web`, a diagram it embeds; it is not expanded here.]",
    "Diagram, kind architecture. Draft: not published yet; shown as its latest version you may edit.",
    "Diagram, kind Bulk. Withdrawn: in the trash; shown as it was last published.",
    "Diagram. Changed since this document was approved.",
    "Component, kind architecture.",
    "Elements (3):",
    "- `web`: Web shop (service)",
    "Flows (1):",
    "- `web` → `db`: writes orders",
    "- … and 2 more.",
    "Story step `st-one` of Shop.",
    "Targets: `web`, `db`.",
    "1. Order placed (`st-one`)",
    "Element `web` of Shop.",
    "- Type: service",
    "- Subtitle: Storefront",
    "Catalog entry `catalog/aws/compute/ec2`.",
    "- Part: yes",
    "- Kind: compute",
  ])
    assert.ok(shapes.has(line), `the witness writes ${line}`);
  // Each shape as part text, its text inside the quote, and its tail after
  // a prefix Atlas writes before part text (a forged status or type).
  const prefixes = [
    "Diagram, kind ",
    "Story step `st-one` of ",
    "Element `web` of ",
    "- `web`: ",
    "- `web` → `db`: ",
    "- Type: ",
    "- Kind: ",
  ];
  const candidates = new Set();
  for (const shape of shapes) {
    candidates.add(shape);
    if (shape.startsWith("> ")) candidates.add(shape.slice(2));
    for (const prefix of prefixes)
      if (shape.startsWith(prefix)) {
        const tail = shape.slice(prefix.length);
        // A bare word is only a title; the forgeries carry punctuation.
        for (const forged of [tail, tail.replace(/\.$/, "")])
          if (/[!-/:-@[-`{-~]/.test(forged)) candidates.add(forged);
      }
  }
  const joined = [...candidates].join("\n");
  candidates.add(joined);
  const baseline = lineCounts(await shapesRender("Plain words"));
  let checked = 0;
  for (const candidate of candidates) {
    const counts = lineCounts(await shapesRender(candidate));
    for (const shape of shapes) {
      assert.ok(
        (counts.get(shape) ?? 0) <= (baseline.get(shape) ?? 0),
        `part text ${JSON.stringify(candidate.slice(0, 80))} wrote the line ${JSON.stringify(shape)}`,
      );
      checked++;
    }
  }
  assert.ok(checked > 1000, `${checked} shape checks`);
});

test("Markdown and directives in part text stay inert inside its block", async () => {
  const hostile = [
    "# x",
    "<div>",
    ":::internal",
    `::diagram{ref="ws/${SECRET}"}`,
    "```",
    "~~~",
    "- x",
    "+ x",
    "* x",
    "1. x",
    "2) x",
    "---",
    "***",
    "___",
    "===",
    "> x",
    "[a]: https://example.test",
    "| a | b |",
    "{{secret}}",
    "  # indented",
    "\t- tabbed",
    ":note[x]",
  ].join("\n");
  const markdown = await shapesRender(hostile);
  const BLOCK =
    /^[ \t]{0,3}(?:#{1,6}(?:[ \t]|$)|<[A-Za-z/!?]|:{2,}|`{3,}|~{3,}|[-+*](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|>|([-*_])(?:[ \t]*\1){2,}[ \t]*$|=+[ \t]*$|\[[^\]]*\]:|\|)/;
  let quoted = 0;
  for (const line of markdown.split("\n")) {
    if (!line.startsWith(">")) continue;
    if (Object.values(FLATTEN_NOTES).includes(line)) continue;
    if (/^> \[[^\]]*\]$/.test(line)) continue;
    quoted++;
    const content = line.replace(/^> ?/, "");
    assert.doesNotMatch(content, BLOCK, `a block starts: ${line}`);
    assert.ok(!content.includes("::"), `a directive: ${line}`);
    assert.ok(!content.includes("{{"), `a placeholder: ${line}`);
    assert.doesNotMatch(content, /(?<!\\)[<[`*_]/, `unescaped: ${line}`);
  }
  assert.ok(quoted >= 6 * 22, `${quoted} quoted lines checked`);
  // Outside the quotes the only headings are the parts' own, one each.
  const headings = markdown.split("\n").filter((line) => /^#/.test(line));
  for (const line of headings) assert.match(line, /^#{2} /, line);
  assert.doesNotMatch(markdown, /^(?:<|:::?|```|~~~|\{\{)/m);
  // The quoted text still reads as written, escapes aside.
  assert.ok(markdown.includes("\n> \\# x\n> \\<div\\>\n> \\:\\:\\:internal\n"));
});

test("an unreadable diagram, a missing step and a missing element say so", async () => {
  const text = `::diagram{ref="ws/${SHOP}"}\n\n::story{ref="ws/${SHOP}" step=st-none}\n\n::element{ref="ws/${SHOP}" node=nope}\n\n::element{ref="ws/${SHOP}" node=web.inner}\n`;
  const references = tableOf([
    entry(0, "diagram", SHOP, "published"),
    entry(1, "story", SHOP, "published"),
    entry(2, "element", SHOP, "published"),
    entry(3, "element", SHOP, "published"),
  ]);
  const good = await flattenDocument({ text, references, parts: shopParts() });
  assert.match(good.markdown, /> \[This step is not in the story\.\]/);
  assert.match(good.markdown, /> \[This element is not in the diagram\.\]/);
  assert.match(good.markdown, /inside `web`, a diagram it embeds/);
  const bad = await flattenDocument({
    text,
    references,
    parts: new Map([[partKey(target(SHOP)), ": : not yaml : ["]]),
  });
  assert.equal(
    bad.markdown.split("> [Its contents could not be read as a diagram.]")
      .length - 1,
    4,
  );
});

// --- includes (step 5): DG-142's expandIncludes, read as the person --------

const GUIDE = ID(20);
const CHAIN = (n) => ID(30 + n);
const docTarget = (documentId, extra = {}) => ({
  documentId,
  kind: "doc",
  title: "Guide",
  revisionId: ID(2000 + Number(documentId.slice(-3))),
  publicationId: null,
  ...extra,
});
const includeEntry = (directive, documentId, status, extra = {}) => ({
  directive,
  name: "include",
  reference: `ws/${documentId}`,
  status,
  ...(["published", "draft", "withdrawn"].includes(status)
    ? { target: docTarget(documentId) }
    : {}),
  ...extra,
});
const GUIDE_TEXT = `---
title: Guide
---
# Guide {#guide}

Guide intro.

## Setup {#setup}

Install it.

:::diagram{ref="ws/${SHOP}"}
Caption in the guide.
:::

### Detail {#detail}

More detail.

## Later {#later}

::diagram{ref="ws/${SECRET}"}

Not in the section.

:::internal
## Keys {#keys}

The key is under the mat.
:::
`;
// The table's nested entries for the guide: indices into its whole text.
const guideEmbeds = () => [
  entry(0, "diagram", SHOP, "published"),
  entry(1, "diagram", SECRET, "restricted"),
];

/** A part reader over `texts` (documentId to text) that records every call. */
function readerOf(texts, calls = []) {
  const readPart = async (ids) => {
    calls.push(ids);
    return texts[ids.documentId];
  };
  return Object.assign(readPart, { calls });
}

test("a whole include is the document's body, headings under the include's heading", async () => {
  const text = `# Runbook {#runbook}\n\n## Steps {#steps}\n\n::include{ref="ws/${GUIDE}"}\n\nAfter.\n`;
  const readPart = readerOf({ [GUIDE]: GUIDE_TEXT });
  const { markdown, truncated } = await flattenDocument({
    text,
    references: tableOf([
      includeEntry(0, GUIDE, "published", { embeds: guideEmbeds() }),
    ]),
    readPart,
    parts: shopParts(),
  });
  assert.equal(truncated, false);
  // Exactly the table's ids, once.
  assert.deepEqual(readPart.calls, [
    {
      documentId: GUIDE,
      revisionId: docTarget(GUIDE).revisionId,
      publicationId: null,
    },
  ]);
  assert.ok(!markdown.includes("title: Guide"), "no front matter");
  assert.ok(
    markdown.startsWith(
      "# Runbook {#runbook}\n\n## Steps {#steps}\n\n::pagebreak\n\n### Guide {#guide}\n\nGuide intro.\n\n#### Setup {#setup}\n\nInstall it.\n\n##### Shop\n\nDiagram, kind architecture.\n\n> Caption in the guide.\n\nElements (3):",
    ),
    markdown,
  );
  assert.ok(markdown.includes("\n##### Detail {#detail}\n\nMore detail.\n"));
  // The nested restricted figure is the neutral note; the internal section stays internal.
  assert.ok(
    markdown.includes(
      `\n#### Later {#later}\n\n${FLATTEN_NOTES.unavailable}\n\nNot in the section.\n\n:::internal\n#### Keys {#keys}\n`,
    ),
    markdown,
  );
  assert.ok(markdown.endsWith("\n\nAfter.\n"), markdown);
  assert.ok(!markdown.includes("Vault"));
});

test("a section include brings only its section, re-levelled; an internal one stays internal", async () => {
  const text = `# Runbook\n\n::include{ref="ws/${GUIDE}" section="setup"}\n\n## Keys\n\n::include{ref="ws/${GUIDE}" section="keys"}\n\n::include{ref="ws/${GUIDE}" section="later" internal=true}\n`;
  const readPart = readerOf({ [GUIDE]: GUIDE_TEXT });
  const { markdown } = await flattenDocument({
    text,
    references: tableOf([
      includeEntry(0, GUIDE, "published", { embeds: guideEmbeds() }),
      includeEntry(1, GUIDE, "published", { embeds: guideEmbeds() }),
      includeEntry(2, GUIDE, "published", { embeds: guideEmbeds() }),
    ]),
    readPart,
    parts: shopParts(),
  });
  // One read for the three includes of one revision.
  assert.equal(readPart.calls.length, 1);
  assert.ok(
    markdown.startsWith(
      "# Runbook\n\n## Setup {#setup}\n\nInstall it.\n\n### Shop\n\n",
    ),
    markdown,
  );
  assert.ok(
    markdown.includes("\n### Detail {#detail}\n\nMore detail.\n\n## Keys\n\n"),
  );
  assert.ok(!markdown.includes("Guide intro."));
  assert.ok(!markdown.includes("Not in the section.\n\n## Keys"));
  // An internal section is wrapped in :::internal; internal=true wraps too.
  assert.ok(
    markdown.includes(
      "\n\n## Keys\n\n:::internal\n### Keys {#keys}\n\nThe key is under the mat.\n:::\n",
    ),
    markdown,
  );
  // internal=true wraps what it brings in, once; the internal block inside stays.
  assert.ok(
    markdown.endsWith(
      `\n\n:::internal\n### Later {#later}\n\n${FLATTEN_NOTES.unavailable}\n\nNot in the section.\n\n:::internal\n### Keys {#keys}\n\nThe key is under the mat.\n:::\n:::\n`,
    ),
    markdown,
  );
});

test("every include the table did not resolve as readable is its note and is never read", async () => {
  const one = (status, extra) => [includeEntry(0, GUIDE, status, extra)];
  const cases = [
    ["restricted", one("restricted"), FLATTEN_NOTES.unavailable],
    ["unresolved", [], FLATTEN_NOTES.unavailable],
    ["something-new", one("something-new"), FLATTEN_NOTES.unavailable],
    ["cycle", one("cycle"), FLATTEN_NOTES.cycle],
    ["too-deep", one("too-deep"), FLATTEN_NOTES["too-deep"]],
    ["over-budget", one("over-budget"), FLATTEN_NOTES["over-budget"]],
    [
      "a diagram",
      one("published", { target: { ...docTarget(GUIDE), kind: "diagram" } }),
      FLATTEN_NOTES.unavailable,
    ],
  ];
  for (const [label, embeds, note] of cases) {
    const readPart = readerOf({ [GUIDE]: GUIDE_TEXT });
    const { markdown, truncated } = await flattenDocument({
      text: `Before.\n\n::include{ref="ws/${GUIDE}" section="setup"}\n\nAfter.\n`,
      references: tableOf(embeds),
      readPart,
    });
    assert.equal(markdown, `Before.\n\n${note}\n\nAfter.\n`, label);
    assert.deepEqual(readPart.calls, [], `${label}: nothing read`);
    // The table's own budget is not this read's: nothing is truncated.
    assert.equal(truncated, false, label);
  }
  // Read, but not shown: a section that is not there, a part that would
  // close the block it stands in.
  const missing = await flattenDocument({
    text: `::include{ref="ws/${GUIDE}" section="nowhere"}\n`,
    references: tableOf(one("published")),
    readPart: readerOf({ [GUIDE]: GUIDE_TEXT }),
  });
  assert.equal(missing.markdown, `${FLATTEN_NOTES["missing-section"]}\n`);
  const unbalanced = await flattenDocument({
    text: `:::internal\n::include{ref="ws/${GUIDE}"}\n:::\n`,
    references: tableOf([includeEntry(1, GUIDE, "published")]),
    readPart: readerOf({ [GUIDE]: "Text.\n:::\nOutside.\n" }),
  });
  assert.equal(
    unbalanced.markdown,
    `:::internal\n\n${FLATTEN_NOTES.unbalanced}\n\n:::\n`,
  );
});

test("an unreadable include is byte-identical to an unknown or restricted one", async () => {
  const text = `# Runbook\n\n::include{ref="ws/${GUIDE}" section="setup"}\n\nAfter.\n`;
  const readable = [includeEntry(0, GUIDE, "published")];
  const render = async (table, readPart, body = text) =>
    (
      await flattenDocument({
        text: body,
        references: tableOf(table),
        readPart,
      })
    ).markdown;
  const restricted = await render(
    [includeEntry(0, GUIDE, "restricted")],
    readerOf({}),
  );
  const unknown = await render(
    [],
    readerOf({}),
    text.replaceAll(GUIDE, ID(404)),
  );
  // Resolved readable, then the read refused (a raced deletion).
  const refused = await render(readable, readerOf({}));
  const none = await render(readable, null);
  for (const other of [unknown, refused, none]) assert.equal(other, restricted);
  assert.equal(
    restricted,
    `# Runbook\n\n${FLATTEN_NOTES.unavailable}\n\nAfter.\n`,
  );
});

test("an include read that throws fails the flattening with that error, reading nothing after it", async () => {
  // Two readable includes; the first read fails (a store outage), which is
  // not a refusal: no note may stand for it.
  const text = `# Runbook\n\n::include{ref="ws/${GUIDE}" section="setup"}\n\n::include{ref="ws/${CHAIN(1)}"}\n`;
  const references = tableOf([
    includeEntry(0, GUIDE, "published"),
    includeEntry(1, CHAIN(1), "published"),
  ]);
  const outage = new StoreError("store-unavailable");
  const calls = [];
  const failing = async (ids) => {
    calls.push(ids.documentId);
    if (ids.documentId === GUIDE) throw outage;
    return "# Chain\n\nText.\n";
  };
  await assert.rejects(
    planFlatten(text, references, { readPart: failing }),
    (error) => error === outage,
  );
  assert.deepEqual(calls, [GUIDE]);
  await assert.rejects(
    flattenDocument({ text, references, readPart: failing }),
    (error) => error === outage,
  );
  // A refusal (anything but a string) is still the note.
  const { markdown } = await flattenDocument({
    text,
    references,
    readPart: readerOf({ [CHAIN(1)]: "# Chain\n\nText.\n" }),
  });
  assert.equal(
    markdown,
    `# Runbook\n\n${FLATTEN_NOTES.unavailable}\n\n::pagebreak\n\n## Guide\n\n### Chain\n\nText.\n`,
  );
});

test("a figure inside an included section is read through the same reader and budget", async () => {
  const text = `## Steps\n\n::include{ref="ws/${GUIDE}" section="setup"}\n\n::diagram{ref="ws/${DRAFT}"}\n`;
  const plan = await planFlatten(
    text,
    tableOf([
      includeEntry(0, GUIDE, "published", { embeds: guideEmbeds() }),
      entry(1, "diagram", DRAFT, "draft"),
    ]),
    { readPart: readerOf({ [GUIDE]: GUIDE_TEXT }) },
  );
  // The nested figure takes the table's nested entry and the guide's caption.
  assert.deepEqual(
    plan.slots.map((slot) => [slot.state, slot.key, slot.under, slot.body]),
    [
      ["part", partKey(target(SHOP)), 3, "Caption in the guide.\n"],
      ["part", partKey(target(DRAFT)), 2, undefined],
    ],
  );
  const reads = [];
  const result = await readPlan(plan, {
    read: async (part) => {
      reads.push(part.documentId);
      return SHOP_YAML;
    },
    budget: Buffer.byteLength(SHOP_YAML) + 10,
  });
  // The draft is read but over the budget, so never parsed.
  assert.deepEqual(reads, [SHOP, DRAFT]);
  assert.deepEqual([...result.over], [partKey(target(DRAFT))]);
  const { markdown, truncated } = await flattenDocument({ plan, ...result });
  assert.ok(
    markdown.includes(
      "\n#### Shop\n\nDiagram, kind architecture.\n\n> Caption in the guide.\n",
    ),
  );
  assert.ok(
    markdown.endsWith(`\n\n${FLATTEN_NOTES["over-budget"]}\n`),
    markdown,
  );
  assert.equal(truncated, true);
});

test("includes nest at most three levels: the fourth is the too-deep note, never read", async () => {
  // root -> 1 -> 2 -> 3 -> 4; the table resolved all of them readable.
  const texts = {};
  for (let n = 1; n <= 4; n++)
    texts[CHAIN(n)] =
      `# Level ${n}\n\nText ${n}.\n\n::include{ref="ws/${CHAIN(n + 1)}"}\n`;
  const chain = (n) =>
    n > 4
      ? []
      : [includeEntry(0, CHAIN(n), "published", { embeds: chain(n + 1) })];
  const readPart = readerOf(texts);
  const { markdown } = await flattenDocument({
    text: `::include{ref="ws/${CHAIN(1)}"}\n`,
    references: tableOf(chain(1)),
    readPart,
    documentId: DOC,
  });
  assert.deepEqual(
    readPart.calls.map((ids) => ids.documentId),
    [CHAIN(1), CHAIN(2), CHAIN(3)],
  );
  assert.equal(
    markdown,
    // DG-185: each under its title, a level deeper, on a page of its own.
    `# Guide\n\n## Level 1\n\nText 1.\n\n::pagebreak\n\n### Guide\n\n#### Level 2\n\nText 2.\n\n::pagebreak\n\n##### Guide\n\n###### Level 3\n\nText 3.\n\n${FLATTEN_NOTES["too-deep"]}\n`,
  );
  // The table's own too-deep (save-time view of the same chain) reads the same.
  const told = chain(1);
  told[0].embeds[0].embeds[0].embeds = [includeEntry(0, CHAIN(4), "too-deep")];
  const same = await flattenDocument({
    text: `::include{ref="ws/${CHAIN(1)}"}\n`,
    references: tableOf(told),
    readPart: readerOf(texts),
  });
  assert.equal(same.markdown, markdown);
});

test("an include that leads back to a document above it is the cycle note", async () => {
  const texts = {
    [CHAIN(1)]:
      `Back to the root:\n\n::include{ref="ws/${DOC}"}\n\nAnd itself:\n\n::include{ref="ws/${CHAIN(1)}"}\n`,
  };
  const readPart = readerOf(texts);
  const { markdown } = await flattenDocument({
    text: `::include{ref="ws/${CHAIN(1)}"}\n`,
    references: tableOf([
      includeEntry(0, CHAIN(1), "published", {
        embeds: [
          includeEntry(0, DOC, "published"),
          includeEntry(1, CHAIN(1), "published"),
        ],
      }),
    ]),
    readPart,
    documentId: DOC,
  });
  assert.equal(
    markdown,
    `# Guide\n\nBack to the root:\n\n${FLATTEN_NOTES.cycle}\n\nAnd itself:\n\n${FLATTEN_NOTES.cycle}\n`,
  );
  assert.equal(readPart.calls.length, 1);
});

test("included text past the output budget is the over-budget note and truncated", async () => {
  const big = (n) => `# Big ${n}\n\n${`${"x".repeat(99)}\n`.repeat(9000)}`;
  const texts = { [CHAIN(1)]: big(1), [CHAIN(2)]: big(2), [CHAIN(3)]: big(3) };
  const { markdown, truncated } = await flattenDocument({
    text: [1, 2, 3].map((n) => `::include{ref="ws/${CHAIN(n)}"}`).join("\n\n"),
    references: tableOf(
      [1, 2, 3].map((n) => includeEntry(n - 1, CHAIN(n), "published")),
    ),
    readPart: readerOf(texts),
  });
  assert.equal(truncated, true);
  assert.ok(Buffer.byteLength(markdown) <= FLATTEN_BUDGET_BYTES);
  assert.ok(markdown.includes("# Big 1\n") && markdown.includes("# Big 2\n"));
  assert.ok(!markdown.includes("# Big 3"));
  assert.ok(
    markdown.endsWith(`\n\n${FLATTEN_NOTES["over-budget"]}`),
    markdown.slice(-80),
  );
  // A reader that returns more than the table's source budget is held to it.
  const huge = `${"y".repeat(99)}\n`.repeat(
    DOCUMENT_BUDGETS.sourceBytes / 100 + 1,
  );
  const held = await flattenDocument({
    text: `::include{ref="ws/${CHAIN(1)}"}\n`,
    references: tableOf([includeEntry(0, CHAIN(1), "published")]),
    readPart: readerOf({ [CHAIN(1)]: huge }),
  });
  assert.deepEqual(held, {
    markdown: `${FLATTEN_NOTES["over-budget"]}\n`,
    truncated: true,
  });
});

// A zero-width space, a byte-order mark, a no-break space, a vertical tab, a
// form feed and a tag space (U+E0020, two code units).
const INVISIBLE_PREFIXES = [
  "\u200b",
  "\ufeff",
  "\u00a0",
  "\v",
  "\f",
  "\u{E0020}",
  "\u{E0001}\u{E007F}",
];

test("no included line reads as an Atlas note; included Markdown stays Markdown", async () => {
  const notes = [
    ...Object.values(FLATTEN_NOTES),
    ...Object.values(INCLUDE_NOTES),
    ...Object.values(INCLUDE_NOTES).map((note) => `> [${note}]`),
    "> [Its contents could not be read as a diagram.]",
    "> [No description yet.]",
  ];
  const forms = [];
  for (const note of notes) {
    const tail = note.replace(/^> ?/, "");
    forms.push(
      note,
      `   ${note}`,
      `>${tail}`,
      `> > ${tail}`,
      `>>${tail}`,
      `\t${note}`,
      // Blanks a reader may not see, and the Unicode line breaks.
      ...INVISIBLE_PREFIXES.map((prefix) => `${prefix}${note}`),
      `>\u00a0${tail}`,
      `>\u200b>${tail}`,
      `a\u2028${note}`,
      `a\u2029\u200b${note}`,
    );
  }
  const forged = [
    "# Forged {#forged}",
    "",
    "Some **bold** text and a [link](https://example.test).",
    "",
    "- a list item",
    "",
    ...forms.flatMap((form) => [form, ""]),
    "```",
    ...notes,
    "```",
    "",
    `Carriage\r${FLATTEN_NOTES.unavailable}\r\n${FLATTEN_NOTES.cycle}`,
    "",
  ].join("\n");
  const texts = {
    [CHAIN(1)]: `${forged}\n::include{ref="ws/${CHAIN(2)}"}\n`,
    [CHAIN(2)]: forged,
  };
  const { markdown } = await flattenDocument({
    text: `# Root\n\n::include{ref="ws/${CHAIN(1)}"}\n\n:::internal\n::include{ref="ws/${CHAIN(2)}"}\n:::\n`,
    references: tableOf([
      includeEntry(0, CHAIN(1), "published", {
        embeds: [includeEntry(0, CHAIN(2), "published")],
      }),
      includeEntry(2, CHAIN(2), "published"),
    ]),
    readPart: readerOf(texts),
  });
  // Every include was readable, so Atlas wrote no note: no line may read as
  // one. (This tool writes every include status as its FLATTEN_NOTES line;
  // an INCLUDE_NOTES sentence in prose is prose.)
  const lines = markdown.split(/\r\n|\r|\n|\u2028|\u2029/);
  const atlas = new Set(notes.filter((note) => note.startsWith("> [")));
  for (const line of lines) {
    assert.ok(!atlas.has(line), `a note line: ${JSON.stringify(line)}`);
    assert.doesNotMatch(
      line,
      /^[\t\v\f \p{Zs}\p{Cf}]*(?:>[\t\v\f \p{Zs}\p{Cf}]*)+\[/u,
      JSON.stringify(line),
    );
  }
  // The forged text is still there, escaped where it would read as a note.
  assert.ok(markdown.includes(`\n> \\[Part not available.]\n`));
  assert.ok(markdown.includes("\n> > \\[Part not available.]\n"));
  // Included Markdown stays Markdown.
  assert.ok(markdown.includes("\n## Guide\n\n### Forged {#forged}\n"));
  assert.ok(
    markdown.includes(
      "\nSome **bold** text and a [link](https://example.test).\n",
    ),
  );
  assert.ok(markdown.includes("\n- a list item\n"));
  assert.ok(
    markdown.includes(
      `\n:::internal\n\n::pagebreak\n\n## Guide\n\n### Forged {#forged}\n`,
    ),
    markdown,
  );
});

test("neutralizeIncluded escapes only the [ that opens a quoted line", () => {
  assert.equal(
    neutralizeIncluded("plain [x]\n> quote [x]\n"),
    "plain [x]\n> quote [x]\n",
  );
  assert.equal(
    neutralizeIncluded("> [a]\n  >>[b]\r> > [c]\n[d]\n>\t[e]"),
    "> \\[a]\n  >>\\[b]\r> > \\[c]\n[d]\n>\t\\[e]",
  );
  const text = "x".repeat(10);
  assert.equal(neutralizeIncluded(text), text);
  // Invisible blanks before or between the quote marks, and a line that
  // U+2028 or U+2029 starts: the [ is escaped all the same.
  for (const prefix of INVISIBLE_PREFIXES)
    assert.equal(
      neutralizeIncluded(`${prefix}> [x]`),
      `${prefix}> \\[x]`,
      JSON.stringify(prefix),
    );
  assert.equal(neutralizeIncluded("a\u2028> [x]"), "a\u2028> \\[x]");
  assert.equal(neutralizeIncluded("a\u2029>[x]"), "a\u2029>\\[x]");
  assert.equal(
    neutralizeIncluded(">\u00a0>\u200b[x]\n\u3000\u2060> [y]"),
    ">\u00a0>\u200b\\[x]\n\u3000\u2060> \\[y]",
  );
  // A visible character, letter or symbol, still ends the line start.
  for (const kept of [
    "a> [x]",
    "\u00e9> [x]",
    "\u{1F600}> [x]",
    "\u2028a> [x]",
  ])
    assert.equal(neutralizeIncluded(kept), kept, JSON.stringify(kept));
});

// --- the tool, over fake route adapters ---------------------------------

const actorFor = (id, now = Date.now()) => ({
  id,
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: now - 1,
  expiresAt: now + 3600000,
  writableUntil: now + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
});
const ACTOR = actorFor(ID(100));
const ROOT = `# Runbook {#runbook}

::diagram{ref="ws/${SHOP}"}

::diagram{ref="ws/${SECRET}"}

::diagram{ref="ws/${DRAFT}"}
`;

function world({
  table,
  refuse = new Set(),
  fail = new Map(),
  headless = false,
  root = ROOT,
  texts = {},
  charts = {},
} = {}) {
  const calls = [];
  const docs = {
    [DOC]: {
      id: DOC,
      kind: "doc",
      title: "Runbook",
      headRevisionId: ID(1002),
      publicationId: null,
    },
    [SHOP]: {
      id: SHOP,
      kind: "diagram",
      title: "Shop",
      headRevisionId: ID(1003),
    },
  };
  const reads = {
    getDocument: async ({ actor, documentId }) => {
      calls.push(["getDocument", actor.id, documentId]);
      if (headless || !docs[documentId]) throw new StoreError("not-found");
      return {
        value: structuredClone(docs[documentId]),
        etag: `"${"a".repeat(43)}"`,
      };
    },
    getRevision: async ({ actor, documentId, revisionId }) => {
      calls.push(["getRevision", actor.id, documentId, revisionId]);
      if (refuse.has(documentId)) throw new StoreError("not-found");
      if (fail.has(documentId)) throw fail.get(documentId);
      if (documentId === DOC && revisionId === ID(1002))
        return { id: revisionId, documentId, yaml: root };
      if (texts[documentId] !== undefined)
        return {
          id: revisionId,
          documentId,
          yaml: texts[documentId],
          // DG-557: the charts an earlier revision is answered with.
          ...(charts[documentId]
            ? { convertedCharts: charts[documentId] }
            : {}),
        };
      if (documentId === DRAFT && revisionId === target(DRAFT).revisionId)
        return {
          id: revisionId,
          documentId,
          yaml: SHOP_YAML.replace("Shop", "Draft"),
        };
      if (documentId === SECRET)
        return { id: revisionId, documentId, yaml: SECRET_YAML };
      throw new StoreError("not-found");
    },
  };
  const proposals = {
    getPublishedDocument: async ({ actor, documentId }) => {
      calls.push(["getPublishedDocument", actor.id, documentId]);
      if (headless && documentId === DOC)
        return {
          document: { id: DOC, kind: "doc", title: "Runbook" },
          publication: { id: ID(77), documentId: DOC, revisionId: ID(1002) },
          snapshot: { root: { yaml: root } },
        };
      throw new StoreError("not-found");
    },
    getPublicationSnapshot: async ({ actor, publicationId }) => {
      calls.push(["getPublicationSnapshot", actor.id, publicationId]);
      if (publicationId === ID(88) && !refuse.has(SHOP))
        return {
          publication: { id: ID(88), documentId: SHOP, revisionId: ID(1003) },
          snapshot: { root: { yaml: SHOP_YAML } },
        };
      throw new StoreError("not-found");
    },
  };
  const resolved = table ?? [
    entry(0, "diagram", SHOP, "published"),
    entry(1, "diagram", SECRET, "restricted"),
    entry(2, "diagram", DRAFT, "draft"),
  ];
  const references = {
    revisionReferences: async (input) => {
      calls.push([
        "revisionReferences",
        input.actor.id,
        input.documentId,
        input.revisionId,
        input.view,
      ]);
      return tableOf(resolved);
    },
    publicationReferences: async (input) => {
      calls.push([
        "publicationReferences",
        input.actor.id,
        input.publicationId,
        input.view,
      ]);
      return { ...tableOf(resolved), publicationId: input.publicationId };
    },
  };
  return { reads, proposals, references, calls };
}

function caller(adapters) {
  const stub = {};
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: adapters.reads,
      writes: stub,
      history: stub,
      deletions: stub,
      personal: stub,
      proposals: adapters.proposals,
      moves: stub,
      references: adapters.references,
    }),
  });
  return async (args) => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "document_read_flattened", arguments: args },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor: ACTOR,
      requestId: "req-1",
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
}

test("the tool reads only the parts the table resolved, with its ids, as the person", async () => {
  const adapters = world();
  const read = await caller(adapters)({ documentId: DOC });
  assert.equal(read.ok, true, JSON.stringify(read.value));
  const { markdown, ...rest } = read.value;
  assert.deepEqual(rest, {
    source: "head",
    document: { id: DOC, kind: "doc", title: "Runbook" },
    revisionId: ID(1002),
    publicationId: null,
    view: "live",
    truncated: false,
  });
  assert.match(markdown, /^# Runbook \{#runbook\}\n\n## Shop\n/);
  assert.match(
    markdown,
    /\n## Draft diagram\n\nDiagram, kind architecture\. Draft:/,
  );
  assert.ok(markdown.includes(`\n\n${FLATTEN_NOTES.unavailable}\n\n`));
  assert.deepEqual(adapters.calls, [
    ["getDocument", ACTOR.id, DOC],
    ["getRevision", ACTOR.id, DOC, ID(1002)],
    ["revisionReferences", ACTOR.id, DOC, ID(1002), "live"],
    ["getPublicationSnapshot", ACTOR.id, ID(88)],
    ["getRevision", ACTOR.id, DRAFT, target(DRAFT).revisionId],
  ]);
  for (const leak of [SECRET, "Vault"])
    assert.ok(!markdown.includes(leak), leak);
});

test("a part whose read now refuses reads like a restricted one", async () => {
  const restricted = await caller(
    world({
      table: [
        entry(0, "diagram", SHOP, "published"),
        entry(1, "diagram", SECRET, "restricted"),
        entry(2, "diagram", DRAFT, "restricted"),
      ],
    }),
  )({ documentId: DOC });
  const raced = await caller(world({ refuse: new Set([DRAFT]) }))({
    documentId: DOC,
  });
  assert.equal(raced.value.markdown, restricted.value.markdown);
});

test("the tool stops reading parts at the read budget", async () => {
  const size = 50_000;
  const ids = Array.from({ length: DOCUMENT_BUDGETS.embeds }, (_, i) =>
    ID(3000 + i),
  );
  const { text, references } = partsDocument(ids);
  const base = world({ table: references.embeds });
  const partReads = [];
  let fetched = 0;
  const reads = {
    ...base.reads,
    getRevision: async ({ actor, documentId, revisionId }) => {
      if (documentId === DOC) return { id: revisionId, documentId, yaml: text };
      assert.equal(actor.id, ACTOR.id);
      partReads.push(documentId);
      const yaml = sourceOf(size);
      fetched += Buffer.byteLength(yaml);
      return { id: revisionId, documentId, yaml };
    },
  };
  const read = await caller({ ...base, reads })({ documentId: DOC });
  assert.equal(read.ok, true, JSON.stringify(read.value));
  const fit = Math.floor(FLATTEN_READ_BUDGET_BYTES / size);
  assert.deepEqual(partReads, ids.slice(0, fit + 1));
  assert.ok(fetched <= FLATTEN_READ_BUDGET_BYTES + size, `${fetched} bytes`);
  assert.equal(read.value.truncated, true);
  assert.equal(read.value.markdown.match(/^## Draft diagram$/gm).length, fit);
  assert.equal(
    read.value.markdown.split(FLATTEN_NOTES["over-budget"]).length - 1,
    ids.length - fit,
  );
});

test("a reader of the current publication reads that; unknown and unreadable stay one not-found", async () => {
  const adapters = world({ headless: true });
  const read = await caller(adapters)({ documentId: DOC, view: "pinned" });
  assert.equal(read.ok, true, JSON.stringify(read.value));
  assert.equal(read.value.source, "publication");
  assert.equal(read.value.publicationId, ID(77));
  assert.ok(
    adapters.calls.some(
      (call) =>
        call[0] === "publicationReferences" &&
        call[2] === ID(77) &&
        call[3] === "approved",
    ),
  );
  const call = caller(world());
  const unknown = await call({ documentId: ID(404) });
  const unreadable = await caller(world({ headless: true }))({
    documentId: SHOP,
  });
  assert.equal(unknown.ok, false);
  assert.deepEqual(unreadable.value, unknown.value);
  // A historical revision never falls back to the publication.
  const historical = await caller(world({ headless: true }))({
    documentId: DOC,
    revisionId: ID(1002),
  });
  assert.deepEqual(historical.value, unknown.value);
  // A diagram is refused as document_read refuses it.
  const diagram = await call({ documentId: SHOP });
  assert.equal(diagram.ok, false);
  assert.match(JSON.stringify(diagram.value), /not a Markdown document/);
});

test("the tool reads each included document as the person, with the table's ids", async () => {
  const SECRET_DOC = ID(21);
  const root = `# Runbook {#runbook}\n\n::include{ref="ws/${GUIDE}" section="setup"}\n\n::include{ref="ws/${SECRET_DOC}"}\n`;
  const table = (secret) => [
    includeEntry(0, GUIDE, "draft", { embeds: guideEmbeds() }),
    secret,
  ];
  const run = async (secret, refuse = new Set()) => {
    const adapters = world({
      table: table(secret),
      refuse,
      root,
      texts: {
        [GUIDE]: GUIDE_TEXT,
        [SECRET_DOC]: "# Hidden\n\nThe vault code.\n",
      },
    });
    const { ok, value } = await caller(adapters)({ documentId: DOC });
    assert.ok(ok, JSON.stringify(value));
    return { value, calls: adapters.calls };
  };
  const shown = await run(includeEntry(1, SECRET_DOC, "published"));
  assert.ok(
    shown.value.markdown.includes(
      "\n## Setup {#setup}\n\nInstall it.\n\n### Shop\n",
    ),
  );
  assert.ok(shown.value.markdown.includes("The vault code."));
  // Refused at read time (a raced deletion): the same text as restricted.
  const refused = await run(
    includeEntry(1, SECRET_DOC, "published"),
    new Set([SECRET_DOC]),
  );
  const restricted = await run(includeEntry(1, SECRET_DOC, "restricted"));
  assert.equal(refused.value.markdown, restricted.value.markdown);
  assert.ok(
    restricted.value.markdown.endsWith(`\n${FLATTEN_NOTES.unavailable}\n`),
  );
  assert.ok(!restricted.value.markdown.includes("vault"));
  // Every read as the person, with the table's ids; nothing read for the restricted include.
  const partReads = (calls) =>
    calls.filter(
      ([name, , documentId]) =>
        name === "getPublicationSnapshot" ||
        (name === "getRevision" && documentId !== DOC),
    );
  assert.deepEqual(partReads(restricted.calls), [
    ["getRevision", ACTOR.id, GUIDE, docTarget(GUIDE).revisionId],
    ["getPublicationSnapshot", ACTOR.id, ID(88)],
  ]);
  assert.deepEqual(partReads(refused.calls).slice(-2), [
    ["getRevision", ACTOR.id, SECRET_DOC, docTarget(SECRET_DOC).revisionId],
    ["getPublicationSnapshot", ACTOR.id, ID(88)],
  ]);
});

test("an included document's read that fails is the call's 503, not a note", async () => {
  const root = `# Runbook\n\n::include{ref="ws/${GUIDE}"}\n\nAfter.\n`;
  const adapters = world({
    table: [includeEntry(0, GUIDE, "draft")],
    fail: new Map([[GUIDE, new StoreError("store-unavailable")]]),
    root,
    texts: { [GUIDE]: GUIDE_TEXT },
  });
  const { ok, value } = await caller(adapters)({ documentId: DOC });
  assert.equal(ok, false, JSON.stringify(value));
  assert.equal(value.code, "service-unavailable");
  assert.ok(!JSON.stringify(value).includes(FLATTEN_NOTES.unavailable));
});

test("the tool is offered only with the references adapter", async () => {
  const stub = {};
  const names = (references) =>
    createManagedTools({
      reads: stub,
      writes: stub,
      history: stub,
      deletions: stub,
      personal: stub,
      proposals: stub,
      moves: stub,
      ...(references ? { references } : {}),
    }).map((tool) => tool.name);
  assert.ok(!names(null).includes("document_read_flattened"));
  const withReferences = createManagedTools({
    reads: stub,
    writes: stub,
    history: stub,
    deletions: stub,
    personal: stub,
    proposals: stub,
    moves: stub,
    references: stub,
  });
  const flattened = withReferences.find(
    (tool) => tool.name === "document_read_flattened",
  );
  assert.ok(flattened);
  assert.equal(flattened.cost, 12);
  assert.equal(flattened.write, false);
  assert.deepEqual(flattened.inputSchema.required, ["documentId"]);
});

// DG-141 step 2: the optional slot renderer of flattenDocument.
const RENDER_TEXT = `${ROOT_HEAD}
::diagram{ref="ws/${SHOP}"}

::story{ref="ws/${SHOP}" step=st-one}

::element{ref="ws/${SHOP}" node=web}

::catalog{ref="catalog/aws/compute/ec2"}

::diagram{ref="ws/${SECRET}"}

Closing words.
`;
const renderReferences = () =>
  tableOf([
    entry(0, "diagram", SHOP, "published"),
    entry(1, "story", SHOP, "published"),
    entry(2, "element", SHOP, "published"),
    entry(4, "diagram", SECRET, "restricted"),
  ]);
const renderCatalog = () =>
  catalogLookup([
    { name: "aws/compute/ec2", label: "EC2", description: "Virtual machines." },
  ]);

test("DG-141: without a renderer (absent, null or not a function) the output is byte-identical", async () => {
  const run = (extra) =>
    flattenDocument({
      text: RENDER_TEXT,
      references: renderReferences(),
      parts: shopParts(),
      catalog: renderCatalog(),
      ...extra,
    });
  const base = await run({});
  assert.ok(base.markdown.includes("\n### Shop\n"));
  for (const renderSlot of [undefined, null, "diagram", {}])
    assert.deepEqual(await run({ renderSlot }), base);
  // A renderer that always keeps the fallback changes nothing either.
  assert.deepEqual(await run({ renderSlot: () => null }), base);
  assert.deepEqual(
    await run({ renderSlot: (_slot, fallback) => fallback() }),
    base,
  );
});

test("DG-141: a renderer replaces a diagram slot; every other slot keeps its default text", async () => {
  const seen = [];
  const references = renderReferences();
  const base = await flattenDocument({
    text: RENDER_TEXT,
    references,
    parts: shopParts(),
    catalog: renderCatalog(),
  });
  const { markdown, truncated } = await flattenDocument({
    text: RENDER_TEXT,
    references,
    parts: shopParts(),
    catalog: renderCatalog(),
    renderSlot: async (slot, fallback) => {
      seen.push([slot.directive.name, slot.state, typeof fallback()]);
      return slot.directive.name === "diagram"
        ? `![Figure ${slot.key}](figures/shop.png)`
        : null;
    },
  });
  assert.equal(truncated, false);
  // Offered: the four slots written out as content; the restricted note never.
  assert.deepEqual(seen, [
    ["diagram", "part", "string"],
    ["story", "part", "string"],
    ["element", "part", "string"],
    ["catalog", "catalog", "string"],
  ]);
  const shopBlock = base.markdown.slice(
    base.markdown.indexOf("### Shop\n"),
    base.markdown.indexOf("\n\n### Order placed"),
  );
  assert.ok(shopBlock.startsWith("### Shop\n\nDiagram, kind architecture."));
  assert.equal(
    markdown,
    base.markdown.replace(
      shopBlock,
      `![Figure ${partKey(target(SHOP))}](figures/shop.png)`,
    ),
  );
  assert.ok(markdown.includes(`\n${FLATTEN_NOTES.unavailable}\n`));
  assert.ok(!markdown.includes("Vault"));
});

test("DG-141: the renderer is never offered a note, an unread part or a missing card", async () => {
  const offered = [];
  const text = `# Doc\n\n::diagram{ref="ws/${SHOP}"}\n\n::diagram{ref="ws/${DRAFT}"}\n\n::catalog{ref="catalog/aws/compute/none"}\n`;
  const { markdown } = await flattenDocument({
    text,
    references: tableOf([
      entry(0, "diagram", SHOP, "published"),
      entry(1, "diagram", DRAFT, "draft"),
    ]),
    // The shop is over the read budget; the draft could not be read.
    parts: new Map(),
    over: new Set([partKey(target(SHOP))]),
    catalog: renderCatalog(),
    renderSlot: (slot) => {
      offered.push(slot.directive.name);
      return "REPLACED";
    },
  });
  assert.deepEqual(offered, []);
  assert.ok(!markdown.includes("REPLACED"));
  assert.ok(markdown.includes(FLATTEN_NOTES["over-budget"]));
  assert.ok(markdown.includes(FLATTEN_NOTES.unavailable));
});

test("DG-141: a renderer's text counts toward the size budget", async () => {
  const text = `# Doc\n\n::diagram{ref="ws/${SHOP}"}\n`;
  const { markdown, truncated } = await flattenDocument({
    text,
    references: tableOf([entry(0, "diagram", SHOP, "published")]),
    parts: shopParts(),
    budget: 200,
    renderSlot: () => "x".repeat(500),
  });
  assert.equal(truncated, true);
  assert.equal(markdown, `# Doc\n\n${FLATTEN_NOTES["over-budget"]}\n`);
});

test("DG-141: an include's note keeps internal=true when written so; its text is unchanged", async () => {
  const NESTED = ID(21);
  const outer = `# Outer {#outer}\n\n::include{ref="ws/${NESTED}" internal=true}\n\n::include{ref="ws/${NESTED}"}\n`;
  const text = `# Root\n\n::include{ref="ws/${SECRET}" internal=true}\n\n::include{ref="ws/${SECRET}"}\n\n::include{ref="ws/${GUIDE}"}\n`;
  const references = tableOf([
    includeEntry(0, SECRET, "restricted"),
    includeEntry(1, SECRET, "restricted"),
    includeEntry(2, GUIDE, "published", {
      embeds: [
        includeEntry(0, NESTED, "restricted"),
        includeEntry(1, NESTED, "restricted"),
      ],
    }),
  ]);
  const readPart = readerOf({ [GUIDE]: outer });
  const plan = await planFlatten(text, references, { readPart });
  const notes = plan.slots.filter((slot) => slot.state === "note");
  assert.deepEqual(
    notes.map((slot) => [slot.directive.name, slot.directive.attributes]),
    [
      ["include", { internal: "true" }],
      ["include", {}],
      ["include", { internal: "true" }],
      ["include", {}],
    ],
  );
  // The notes read the same either way.
  const { markdown } = await flattenDocument({ plan });
  assert.equal(markdown.split(FLATTEN_NOTES.unavailable).length - 1, 4);
});

test("DG-141: the plan names each included stretch and each slot standing in internal text", async () => {
  const included = `# Included {#included}\n\n- Item.\n`;
  const text = `# Root\n\n:::internal\n::diagram{ref="ws/${SHOP}"}\n:::\n\n::diagram{ref="ws/${SHOP}" internal=true}\n\n::diagram{ref="ws/${SHOP}"}\n\n::include{ref="ws/${GUIDE}"}\n\n::include{ref="ws/${GUIDE}" internal=true}\n`;
  const references = tableOf([
    entry(1, "diagram", SHOP, "published"),
    entry(2, "diagram", SHOP, "published"),
    entry(3, "diagram", SHOP, "published"),
    includeEntry(4, GUIDE, "published"),
    includeEntry(5, GUIDE, "published"),
  ]);
  const plan = await planFlatten(text, references, {
    readPart: readerOf({ [GUIDE]: included }),
  });
  assert.deepEqual(
    plan.slots.map((slot) => "internal" in slot && slot.internal),
    [true, true, false],
  );
  assert.deepEqual(
    plan.sources.map((source) => [
      plan.text.slice(...source.span).includes("- Item."),
      source.internal,
      source.depth,
    ]),
    [
      [true, false, 1],
      [true, true, 1],
    ],
  );
  // An include written internal=true is boxed; the box is part of its stretch.
  assert.ok(
    plan.text.slice(...plan.sources[1].span).startsWith(":::internal\n"),
  );
  assert.ok(plan.text.slice(...plan.sources[1].span).endsWith("\n:::"));
  // No includes, no stretches; the text is as before.
  const bare = await planFlatten("# A\n\nText.\n", tableOf([]));
  assert.deepEqual(bare.sources, []);
  assert.equal(bare.text, "# A\n\nText.\n");
});

// DG-261 (RS-23 contract §8): ::project is one line in the Markdown export.
const PROJ = ID(7);
const LOGO = ID(8);
const PROJECT_YAML = `name: Atlas
slug: atlas
type: software
stage: building
summary: Diagrams kept as YAML.
image: ws/${LOGO}
owner:
  subject: ${TENANT}
`;
const projectTarget = (extra = {}) => ({
  ...target(PROJ),
  kind: "project",
  title: "Atlas file",
  ...extra,
});
const projectEntry = (directive, status = "published", extra = {}) =>
  entry(directive, "project", PROJ, status, {
    ...(["published", "draft", "withdrawn"].includes(status)
      ? { target: projectTarget() }
      : {}),
    ...extra,
  });

test("DG-261: digestProject reads name, type, stage, summary and a ws/ logo; anything else is not a project", () => {
  assert.deepEqual(digestProject(PROJECT_YAML), {
    ok: true,
    project: true,
    name: "Atlas",
    type: "software",
    stage: "building",
    summary: "Diagrams kept as YAML.",
    image: `ws/${LOGO}`,
  });
  // An image that is not a ws/<uuid> reference is left out.
  for (const image of [
    "https://example.test/logo.png",
    `ws/${LOGO}/x`,
    "ws/not-an-id",
    "42",
  ])
    assert.equal(
      digestProject(PROJECT_YAML.replace(`ws/${LOGO}`, image)).image,
      undefined,
      image,
    );
  for (const text of ["- a\n- b\n", "plain", ": : :\n  - [", 42, undefined])
    assert.deepEqual(digestProject(text), { ok: false, project: true });
});

test("DG-261: a ::project is `**<name>** (<type>, <stage>) — <summary>` for both show values", async () => {
  const text = `# Doc\n\n::project{ref="ws/${PROJ}"}\n\n::project{ref="ws/${PROJ}" show=name}\n\nAfter.\n`;
  const references = tableOf([projectEntry(0), projectEntry(1)]);
  const parts = new Map([
    [partKey(projectTarget()), digestProject(PROJECT_YAML)],
  ]);
  const { markdown, truncated } = await flattenDocument({
    text,
    references,
    parts,
  });
  assert.equal(truncated, false);
  const line = "**Atlas** (software, building) — Diagrams kept as YAML\\.";
  assert.equal(
    markdown,
    `# Doc\n\n${line}\n\n${line}\n\nAfter.\n`,
    "one line per directive, no heading, no logo text",
  );
  assert.doesNotMatch(markdown, /^::/m);
});

test("DG-261: a project line escapes its parts, drops a missing summary and says draft or unreadable", async () => {
  const text = `::project{ref="ws/${PROJ}"}\n`;
  const run = (yaml, status = "published") =>
    flattenDocument({
      text,
      references: tableOf([projectEntry(0, status)]),
      parts: new Map([[partKey(projectTarget()), digestProject(yaml)]]),
    });
  const hostile = await run(
    "name: '**x** [a](javascript:1)'\ntype: 'a)b'\nstage: testing\nsummary: \"one\\n::diagram{ref=x}\"\n",
  );
  assert.equal(
    hostile.markdown,
    "**\\*\\*x\\*\\* \\[a\\]\\(javascript\\:1\\)** (a\\)b, testing) — one \\:\\:diagram\\{ref\\=x\\}\n",
  );
  const bare = await run("name: Lone\nstage: planning\n");
  assert.equal(bare.markdown, "**Lone** (planning)\n");
  const draft = await run(PROJECT_YAML, "draft");
  assert.match(
    draft.markdown,
    /^\*\*Atlas\*\* \(software, building\) — Diagrams kept as YAML\\\.\n\nDraft: not published yet;/,
  );
  // Not a mapping: the title and the note, nothing of the text.
  const broken = await run("- just\n- a list\n");
  assert.equal(
    broken.markdown,
    "**Atlas file**\n\n> [Its contents could not be read as a project.]\n",
  );
  // A diagram digest under a project slot is never taken for a project.
  const mixed = await flattenDocument({
    text,
    references: tableOf([projectEntry(0)]),
    parts: new Map([[partKey(projectTarget()), digestDiagram(SHOP_YAML)]]),
  });
  assert.equal(mixed.markdown, broken.markdown);
  // Restricted or unread: the neutral note, as for every embed.
  const restricted = await flattenDocument({
    text,
    references: tableOf([projectEntry(0, "restricted")]),
    parts: new Map(),
  });
  assert.equal(restricted.markdown, `${FLATTEN_NOTES.unavailable}\n`);
});

test("DG-261: readPlan digests a project file as a project whatever digest the caller gives", async () => {
  const text = `::project{ref="ws/${PROJ}"}\n\n::diagram{ref="ws/${SHOP}"}\n`;
  const plan = await planFlatten(
    text,
    tableOf([projectEntry(0), entry(1, "diagram", SHOP, "published")]),
  );
  const digested = [];
  const { parts } = await readPlan(plan, {
    read: async ({ documentId }) =>
      documentId === PROJ ? PROJECT_YAML : SHOP_YAML,
    digest: (source) => {
      digested.push(source === SHOP_YAML ? "shop" : "other");
      return digestDiagram(source);
    },
  });
  assert.deepEqual(digested, ["shop"]);
  assert.deepEqual(
    parts.get(partKey(projectTarget())),
    digestProject(PROJECT_YAML),
  );
  assert.equal(parts.get(partKey(target(SHOP))).project, undefined);
});

test("DG-261: a renderer is offered a readable project slot with its line as the fallback", async () => {
  const offered = [];
  const text = `::project{ref="ws/${PROJ}"}\n`;
  const { markdown } = await flattenDocument({
    text,
    references: tableOf([projectEntry(0)]),
    parts: new Map([[partKey(projectTarget()), digestProject(PROJECT_YAML)]]),
    renderSlot: (slot, fallback) => {
      offered.push([slot.directive.name, fallback()]);
      return `![Atlas](images/logo.png) ${fallback()}`;
    },
  });
  assert.deepEqual(offered, [
    ["project", "**Atlas** (software, building) — Diagrams kept as YAML\\."],
  ]);
  assert.equal(
    markdown,
    "![Atlas](images/logo.png) **Atlas** (software, building) — Diagrams kept as YAML\\.\n",
  );
});

// DG-258 (RS-22 contract §10): ::product is one line in the Markdown export.
const PROD = ID(9);
const ICON = ID(10);
const PRODUCT_YAML = `name: Data Gateway
slug: data-gateway
summary: Moves data from private networks.
defaults:
  icon: ws/${ICON}
  documentation: ws/${ID(11)}
`;
const productTarget = (extra = {}) => ({
  ...target(PROD),
  kind: "product",
  title: "Gateway file",
  ...extra,
});
const productEntry = (directive, status = "published", extra = {}) =>
  entry(directive, "product", PROD, status, {
    ...(["published", "draft", "withdrawn"].includes(status)
      ? { target: productTarget() }
      : {}),
    ...extra,
  });

test("DG-258: digestProduct reads name, summary and a ws/ default icon; anything else is not a product", () => {
  assert.deepEqual(digestProduct(PRODUCT_YAML), {
    ok: true,
    product: true,
    name: "Data Gateway",
    summary: "Moves data from private networks.",
    icon: `ws/${ICON}`,
  });
  for (const icon of [
    "https://example.test/icon.svg",
    `ws/${ICON}/x`,
    "ws/not-an-id",
    "42",
  ])
    assert.equal(
      digestProduct(PRODUCT_YAML.replace(`ws/${ICON}`, icon)).icon,
      undefined,
      icon,
    );
  // An icon outside defaults is not the default icon.
  assert.equal(digestProduct(`name: X\nicon: ws/${ICON}\n`).icon, undefined);
  for (const text of ["- a\n- b\n", "plain", ": : :\n  - [", 42, undefined])
    assert.deepEqual(digestProduct(text), { ok: false, product: true });
});

test("DG-258: a ::product is `**<name>** — <summary>` for every show value", async () => {
  const text = `# Doc\n\n::product{ref="ws/${PROD}"}\n\n::product{ref="ws/${PROD}" show=icon}\n\n::product{ref="ws/${PROD}" show=name}\n\nAfter.\n`;
  const references = tableOf([
    productEntry(0),
    productEntry(1),
    productEntry(2),
  ]);
  const parts = new Map([
    [partKey(productTarget()), digestProduct(PRODUCT_YAML)],
  ]);
  const { markdown, truncated } = await flattenDocument({
    text,
    references,
    parts,
  });
  assert.equal(truncated, false);
  const line = "**Data Gateway** — Moves data from private networks\\.";
  assert.equal(markdown, `# Doc\n\n${line}\n\n${line}\n\n${line}\n\nAfter.\n`);
  assert.doesNotMatch(markdown, /^::/m);
});

test("DG-258: a product line escapes its parts, drops a missing summary and says draft or unreadable", async () => {
  const text = `::product{ref="ws/${PROD}"}\n`;
  const run = (yaml, status = "published") =>
    flattenDocument({
      text,
      references: tableOf([productEntry(0, status)]),
      parts: new Map([[partKey(productTarget()), digestProduct(yaml)]]),
    });
  const hostile = await run(
    "name: '**x** [a](javascript:1)'\nsummary: \"one\\n::diagram{ref=x}\"\n",
  );
  assert.equal(
    hostile.markdown,
    "**\\*\\*x\\*\\* \\[a\\]\\(javascript\\:1\\)** — one \\:\\:diagram\\{ref\\=x\\}\n",
  );
  const bare = await run("name: Lone\n");
  assert.equal(bare.markdown, "**Lone**\n");
  const draft = await run(PRODUCT_YAML, "draft");
  assert.match(
    draft.markdown,
    /^\*\*Data Gateway\*\* — Moves data from private networks\\\.\n\nDraft: not published yet;/,
  );
  const broken = await run("- just\n- a list\n");
  assert.equal(
    broken.markdown,
    "**Gateway file**\n\n> [Its contents could not be read as a product.]\n",
  );
  // A project or diagram digest under a product slot is never taken for a product.
  for (const digest of [
    digestDiagram(SHOP_YAML),
    digestProject(PROJECT_YAML),
  ]) {
    const mixed = await flattenDocument({
      text,
      references: tableOf([productEntry(0)]),
      parts: new Map([[partKey(productTarget()), digest]]),
    });
    assert.equal(mixed.markdown, broken.markdown);
  }
  const restricted = await flattenDocument({
    text,
    references: tableOf([productEntry(0, "restricted")]),
    parts: new Map(),
  });
  assert.equal(restricted.markdown, `${FLATTEN_NOTES.unavailable}\n`);
});

test("DG-258: readPlan digests a product file as a product whatever digest the caller gives", async () => {
  const text = `::product{ref="ws/${PROD}"}\n\n::diagram{ref="ws/${SHOP}"}\n`;
  const plan = await planFlatten(
    text,
    tableOf([productEntry(0), entry(1, "diagram", SHOP, "published")]),
  );
  const digested = [];
  const { parts } = await readPlan(plan, {
    read: async ({ documentId }) =>
      documentId === PROD ? PRODUCT_YAML : SHOP_YAML,
    digest: (source) => {
      digested.push(source === SHOP_YAML ? "shop" : "other");
      return digestDiagram(source);
    },
  });
  assert.deepEqual(digested, ["shop"]);
  assert.deepEqual(
    parts.get(partKey(productTarget())),
    digestProduct(PRODUCT_YAML),
  );
  assert.equal(parts.get(partKey(target(SHOP))).product, undefined);
});

test("DG-258: a renderer is offered a readable product slot with its line as the fallback", async () => {
  const offered = [];
  const { markdown } = await flattenDocument({
    text: `::product{ref="ws/${PROD}" show=icon}\n`,
    references: tableOf([productEntry(0)]),
    parts: new Map([[partKey(productTarget()), digestProduct(PRODUCT_YAML)]]),
    renderSlot: (slot, fallback) => {
      offered.push([slot.directive.name, fallback()]);
      return null;
    },
  });
  assert.deepEqual(offered, [
    ["product", "**Data Gateway** — Moves data from private networks\\."],
  ]);
  assert.equal(
    markdown,
    "**Data Gateway** — Moves data from private networks\\.\n",
  );
});

// DG-554: a placed chart (::chart-asset) in the flattened read and the Markdown export:
// its title, form and status, its data as a bounded table, its source note and caption.
const CHART = ID(12);
const CHART_YAML = `chart: 1
title: On-time delivery 2026
form: line
data:
  columns:
    - { key: month, label: Month, type: text }
    - { key: region, label: Region, type: text }
    - { key: on_time, label: On-time delivery, type: number, unit: "%" }
  rows:
    - ["2026-11", North, 95]
    - ["2026-12", "North | East", 96]
encoding: { x: month, y: on_time, series: region }
text:
  source:
    text: Sample data.
`;
const chartTarget = (extra = {}) => ({
  ...target(CHART),
  kind: "chart",
  title: "Delivery chart",
  ...extra,
});
const chartEntry = (directive, status = "published", extra = {}) =>
  entry(directive, "chart-asset", CHART, status, {
    ...(["published", "draft", "withdrawn"].includes(status)
      ? { target: chartTarget() }
      : {}),
    ...extra,
  });

test("DG-554: digestChart reads title, form, source and a bounded table; anything else is not a chart", () => {
  assert.deepEqual(digestChart(CHART_YAML), {
    ok: true,
    chart: true,
    title: "On-time delivery 2026",
    form: "line",
    source: "Sample data.",
    columns: ["Month", "Region", "On-time delivery"],
    columnCount: 3,
    rows: [
      ["2026-11", "North", "95"],
      ["2026-12", "North | East", "96"],
    ],
    rowCount: 2,
  });
  // Rows and columns past the limits are counted, not listed.
  const wide = FLATTEN_LIMITS.chartColumns + 2;
  const many = FLATTEN_LIMITS.chartRows + 3;
  const columns = Array.from(
    { length: wide },
    (_, i) => `    - { key: c${i}, type: number }`,
  ).join("\n");
  const rows = Array.from(
    { length: many },
    () => `    - [${Array.from({ length: wide }, (_, i) => i).join(", ")}]`,
  ).join("\n");
  const big = digestChart(
    `chart: 1\nform: bar\ndata:\n  columns:\n${columns}\n  rows:\n${rows}\n`,
  );
  assert.equal(big.columns.length, FLATTEN_LIMITS.chartColumns);
  assert.equal(big.columnCount, wide);
  assert.equal(big.rows.length, FLATTEN_LIMITS.chartRows);
  assert.equal(big.rowCount, many);
  assert.ok(
    big.rows.every((row) => row.length === FLATTEN_LIMITS.chartColumns),
  );
  for (const text of ["- a\n- b\n", "plain", ": : :\n  - [", 42, undefined])
    assert.deepEqual(digestChart(text), { ok: false, chart: true });
});

test("DG-557: a chart's title in its directive is headed as the screen shows it", async () => {
  const text = `::chart-asset{ref="ws/${CHART}" title="Q &amp; A &quot;now&quot;"}\n`;
  const parts = new Map([[partKey(chartTarget()), digestChart(CHART_YAML)]]);
  const heading = async (options) =>
    (await flattenDocument(options)).markdown.split("\n")[0];
  const saved = await heading({
    text,
    references: tableOf([chartEntry(0)]),
    parts,
  });
  assert.equal(saved, '## Q \\& A \\"now\\"');
  // A chart whose source came with the text too.
  const plan = await planFlatten(text, null, {
    givenChart: () => chartTarget(),
  });
  assert.equal(await heading({ plan, parts }), saved);
});

test("DG-554: a ::chart-asset is its title, form, table, source and caption, escaped", async () => {
  const text = `# Doc\n\n::chart-asset{ref="ws/${CHART}" caption="Two regions"}\n\nAfter.\n`;
  const { markdown, truncated } = await flattenDocument({
    text,
    references: tableOf([chartEntry(0)]),
    parts: new Map([[partKey(chartTarget()), digestChart(CHART_YAML)]]),
  });
  assert.equal(truncated, false);
  assert.equal(
    markdown,
    [
      "# Doc",
      "## On\\-time delivery 2026",
      "Line chart.",
      [
        "| Month | Region | On\\-time delivery |",
        "| --- | --- | --- |",
        "| 2026\\-11 | North | 95 |",
        // A cell's | is escaped, so it never opens a column.
        "| 2026\\-12 | North \\| East | 96 |",
      ].join("\n"),
      "Source: Sample data\\.",
      "> Two regions",
      "After.\n",
    ].join("\n\n"),
  );
  assert.doesNotMatch(markdown, /^::/m);
  // Not a chart: its title and a note. Restricted: the one neutral note.
  const broken = await flattenDocument({
    text: `::chart-asset{ref="ws/${CHART}"}\n`,
    references: tableOf([chartEntry(0)]),
    parts: new Map([
      [partKey(chartTarget()), digestChart("- just\n- a list\n")],
    ]),
  });
  assert.match(
    broken.markdown,
    /Delivery chart\n\n> \[Its contents could not be read as a chart\.\]\n$/,
  );
  // A product digest under a chart slot is never taken for a chart.
  const mixed = await flattenDocument({
    text: `::chart-asset{ref="ws/${CHART}"}\n`,
    references: tableOf([chartEntry(0)]),
    parts: new Map([[partKey(chartTarget()), digestProduct(PRODUCT_YAML)]]),
  });
  assert.equal(mixed.markdown, broken.markdown);
  const restricted = await flattenDocument({
    text: `::chart-asset{ref="ws/${CHART}"}\n`,
    references: tableOf([chartEntry(0, "restricted")]),
    parts: new Map(),
  });
  assert.equal(restricted.markdown, `${FLATTEN_NOTES.unavailable}\n`);
});

test("DG-554: readPlan digests a chart file as a chart whatever digest the caller gives", async () => {
  const plan = await planFlatten(
    `::chart-asset{ref="ws/${CHART}"}\n`,
    tableOf([chartEntry(0)]),
  );
  const { parts } = await readPlan(plan, {
    read: async () => CHART_YAML,
    digest: () => assert.fail("a chart is not a diagram"),
  });
  assert.deepEqual(parts.get(partKey(chartTarget())), digestChart(CHART_YAML));
});

test("DG-593: a chart that reads a table says so where its table would stand", async () => {
  assert.equal(CHART_ROWS_NOTE, `> [${ROWS_NOT_EXPORTED}]`);
  assert.equal(digestChart(TABLE_CHART).fromTable, true);
  assert.ok(!("fromTable" in digestChart(CHART_YAML)));
  // A table entry that names no table is no chart that loads: nothing is said of its rows.
  const invalid = JSON.parse(TABLE_CHART);
  delete invalid.data.table.ref;
  const digest = digestChart(JSON.stringify(invalid));
  assert.equal(digest.title, "Orders on time");
  assert.ok(!("fromTable" in digest));
  const { markdown } = await flattenDocument({
    text: `::chart-asset{ref="ws/${CHART}"}\n`,
    references: tableOf([chartEntry(0)]),
    parts: new Map([[partKey(chartTarget()), digestChart(TABLE_CHART)]]),
  });
  assert.equal(
    markdown,
    `## Orders on time\n\nBars chart.\n\n${CHART_ROWS_NOTE}\n`,
  );
});

// DG-540 D6: a placed whiteboard (::whiteboard) is a figure. The flattened text names it, its
// scope in words and whether that part is gone; the board's own text is never read.
const BOARD = ID(13);
const boardTarget = () => ({
  ...target(BOARD),
  kind: "whiteboard",
  title: "Release board",
});
const boardEntry = (directive, status = "published", extra = {}) =>
  entry(directive, "whiteboard", BOARD, status, {
    ...(["published", "draft", "withdrawn"].includes(status)
      ? { target: boardTarget() }
      : {}),
    ...extra,
  });
test("DG-540: a ::whiteboard is its title, scope and caption; its board text is never read", async () => {
  const text = [
    "# Doc",
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="steps:s1,s2" caption="The plan"}`,
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="area:Later"}`,
    "",
    `::whiteboard{ref="ws/${BOARD}"}`,
    "",
    `::whiteboard{ref="ws/${BOARD}" scope="frame:f9"}`,
    "",
  ].join("\n");
  const references = tableOf([
    boardEntry(0, "published", {
      scope: { value: "steps:s1,s2", found: true },
    }),
    boardEntry(1, "draft", { scope: { value: "area:Later", found: true } }),
    boardEntry(2),
    boardEntry(3, "restricted"),
  ]);
  const plan = await planFlatten(text, references);
  assert.deepEqual(partsToRead(plan), []);
  const { parts } = await readPlan(plan, {
    read: async () => assert.fail("a board's text is never read"),
  });
  assert.equal(parts.size, 0);
  const { markdown } = await flattenDocument({ text, references, parts });
  assert.equal(
    markdown,
    [
      "# Doc",
      "## Release board",
      "Whiteboard figure: steps s1, s2.",
      "> The plan",
      "## Release board",
      "Whiteboard figure: area Later. Draft: not published yet; shown as its latest version you may edit.",
      "## Release board",
      "Whiteboard figure.",
      // A board the person may not read: the one neutral note, no title, no scope.
      `${FLATTEN_NOTES.unavailable}\n`,
    ].join("\n\n"),
  );
  assert.doesNotMatch(markdown, /f9/);
  // A scoped part the resolved revision no longer has.
  const gone = await flattenDocument({
    text: `::whiteboard{ref="ws/${BOARD}" scope="frame:f1"}\n`,
    references: tableOf([
      boardEntry(0, "published", {
        scope: { value: "frame:f1", found: false },
      }),
    ]),
    parts: new Map(),
  });
  assert.equal(
    gone.markdown,
    `## Release board\n\nWhiteboard figure: frame f1.\n\n${FLATTEN_BOARD_SCOPE_GONE}\n`,
  );
});

// DG-296: a `::scene` or `::section` part written out as the scenes the resolver listed for the
// person (the table entry's `scenes`), with their words read from the story's own text.
const TOUR = ID(70);
const SOURCE = ID(71);
const TOUR_TEXT = `---
kind: customer-pitch
template: corporate
title: Platform tour
story:
  scenes:
    - type: slide
      id: s-open
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/${SHOP}
      explanation: "How the parts fit."
      fallback: "The architecture as a picture"
  routes:
    - { title: Main, id: rt-main, default: true, stops: [s-open, sc-arch] }
---

--- {#s-open}
# Opening
## Why we are here

The opening words.

::notes
Secret presenter note.
::
`;
const tourTarget = (extra = {}) => ({
  documentId: TOUR,
  kind: "story",
  title: "Platform tour",
  revisionId: ID(1070),
  publicationId: null,
  ...extra,
});
const tourScene = (id, type, title, extra = {}) => ({
  id,
  status: "ok",
  type,
  title,
  documentId: TOUR,
  revisionId: ID(1070),
  revisionKind: "draft",
  ...extra,
});
const storyEntry = (directive, name, scenes, extra = {}) => ({
  directive,
  name,
  reference: `ws/${TOUR}`,
  status: "draft",
  target: tourTarget(),
  scenes,
  ...extra,
});
const storyRun = async (text, embeds, read = async () => TOUR_TEXT) => {
  const plan = await planFlatten(text, tableOf(embeds));
  const { parts, over } = await readPlan(plan, { read });
  return (await flattenDocument({ plan, parts, over })).markdown;
};
const DRAFT_LINE =
  "Draft: not published yet; shown as its latest version you may edit.";

test("DG-296: digestStory reads each scene's words from a story text, never presenter notes", () => {
  const digest = digestStory(TOUR_TEXT);
  assert.deepEqual(digest, {
    ok: true,
    story: true,
    title: "Platform tour",
    scenes: [
      {
        id: "s-open",
        type: "slide",
        title: "Opening",
        text: "Why we are here\n\nThe opening words.",
      },
      {
        id: "sc-arch",
        type: "diagram",
        title: "The architecture",
        explanation: "How the parts fit.",
        fallback: "The architecture as a picture",
      },
    ],
  });
  assert.doesNotMatch(JSON.stringify(digest), /Secret presenter note/);
  // A text with no scene of its own gives no words (the resolver's scenes still list titles).
  assert.deepEqual(digestStory(SHOP_YAML).scenes, []);
  assert.deepEqual(digestStory(undefined), { ok: false, story: true });
});

test("DG-296: a ::scene part of a slide shows its title and text; of a native scene its kind and words", async () => {
  const markdown = await storyRun(
    `### Opening\n\n::scene{ref=ws/${TOUR} scene=s-open}\n\n### Arch\n\n::scene{ref=ws/${TOUR} scene=sc-arch caption="Seen live"}\n`,
    [
      storyEntry(0, "scene", [tourScene("s-open", "slide", "Opening")]),
      // An asset scene is read from its asset: the resolver gives the diagram's revision.
      storyEntry(1, "scene", [
        tourScene("sc-arch", "diagram", "The architecture", {
          documentId: SHOP,
          revisionId: ID(1003),
        }),
      ]),
    ],
  );
  assert.equal(
    markdown,
    [
      "### Opening",
      "#### Opening",
      `Slide scene \`s-open\` of Platform tour. ${DRAFT_LINE}`,
      "> Why we are here\n>\n> The opening words.",
      "### Arch",
      "#### The architecture",
      `Diagram scene \`sc-arch\` of Platform tour. ${DRAFT_LINE}`,
      "> How the parts fit.",
      "> The architecture as a picture",
      "> Seen live",
    ].join("\n\n") + "\n",
  );
  assert.doesNotMatch(markdown, /Part not available|Secret presenter note/);
});

test("DG-296: a ::section part lists its scenes; one the person may not read is the placeholder with no title", async () => {
  const markdown = await storyRun(`::section{ref=ws/${TOUR}}\n`, [
    storyEntry(
      0,
      "section",
      [
        tourScene("s-open", "slide", "Opening"),
        {
          id: "sc-arch",
          status: "restricted",
          fallback: "The architecture as a picture",
        },
      ],
      { moreScenes: 3 },
    ),
  ]);
  assert.equal(
    markdown,
    [
      "## Platform tour: scenes",
      `5 scene(s) of its default route. ${DRAFT_LINE}`,
      "### Opening",
      `Slide scene \`s-open\` of Platform tour. ${DRAFT_LINE}`,
      "> Why we are here\n>\n> The opening words.",
      FLATTEN_SCENE_PLACEHOLDER,
      "> The architecture as a picture",
      "- … and 3 more.",
    ].join("\n\n") + "\n",
  );
  // The restricted wording of the document's own includes and embeds (item: "This part is
  // restricted."), never the follow-up draft's presenter label.
  assert.equal(FLATTEN_SCENE_PLACEHOLDER, "> [This part is restricted.]");
  assert.equal(FLATTEN_SCENE_PLACEHOLDER, `> [${INCLUDE_NOTES.restricted}]`);
  assert.doesNotMatch(markdown, /could not show/);
  assert.doesNotMatch(
    markdown,
    /The architecture\b(?! as a picture)|sc-arch|Diagram/,
  );
});

test("DG-296: a scene placeholder's note follows its status; none names the scene", async () => {
  const markdown = await storyRun(`::section{ref=ws/${TOUR}}\n`, [
    storyEntry(0, "section", [
      { id: "s-a", status: "withdrawn", fallback: "" },
      { id: "s-b", status: "missing", fallback: "" },
      { id: "s-c", status: "over-budget", fallback: "" },
      { id: "s-d", status: "restricted", fallback: "" },
    ]),
  ]);
  assert.equal(
    markdown,
    [
      "## Platform tour: scenes",
      `4 scene(s) of its default route. ${DRAFT_LINE}`,
      FLATTEN_NOTES.unavailable,
      FLATTEN_NOTES.unavailable,
      FLATTEN_NOTES["over-budget"],
      FLATTEN_SCENE_PLACEHOLDER,
    ].join("\n\n") + "\n",
  );
  for (const status of ["withdrawn", "missing", "cycle", "too-deep"])
    assert.equal(flattenSceneNote(status), FLATTEN_NOTES.unavailable);
  assert.equal(flattenSceneNote("restricted"), "> [This part is restricted.]");
  assert.doesNotMatch(markdown, /s-[abcd]\b/);
});

test("DG-296: a scene read from another story (a shared section's) shows only its title and kind", async () => {
  const markdown = await storyRun(
    `::section{ref=ws/${TOUR} section=se-gov}\n`,
    [
      // Keyed `<instance>/<id>`: an id this story also has takes none of its words.
      storyEntry(0, "section", [
        tourScene("in-gov/s-open", "slide", "Borrowed opening", {
          documentId: SOURCE,
          revisionId: ID(1071),
        }),
      ]),
    ],
  );
  assert.equal(
    markdown,
    [
      "## Platform tour: scenes",
      `1 scene(s) of section \`se-gov\`. ${DRAFT_LINE}`,
      "### Borrowed opening",
      `Slide scene. ${DRAFT_LINE}`,
    ].join("\n\n") + "\n",
  );
});

test("DG-296: a story part the person may not read stays the neutral note; one listing nothing says so", async () => {
  const restricted = await storyRun(`::scene{ref=ws/${TOUR} scene=s-open}\n`, [
    {
      directive: 0,
      name: "scene",
      reference: `ws/${TOUR}`,
      status: "restricted",
    },
  ]);
  assert.equal(restricted, `${FLATTEN_NOTES.unavailable}\n`);
  const empty = await storyRun(`::scene{ref=ws/${TOUR} scene=s-gone}\n`, [
    storyEntry(0, "scene", []),
  ]);
  assert.equal(
    empty,
    `## Platform tour\n\n${DRAFT_LINE}\n\n> [This part shows no scenes.]\n`,
  );
});

test("DG-296: readPlan digests a story part's text as a story whatever digest the caller gives", async () => {
  const plan = await planFlatten(
    `::scene{ref=ws/${TOUR} scene=s-open}\n`,
    tableOf([
      storyEntry(0, "scene", [tourScene("s-open", "slide", "Opening")]),
    ]),
  );
  assert.deepEqual(plan.slots[0].scenes, [
    tourScene("s-open", "slide", "Opening"),
  ]);
  const { parts } = await readPlan(plan, {
    read: async () => TOUR_TEXT,
    digest: () => assert.fail("a story part is never given to digest"),
  });
  assert.deepEqual(parts.get(partKey(tourTarget())), digestStory(TOUR_TEXT));
});

// DG-557: an earlier revision's old charts are answered as placed charts whose sources
// come beside the text (convertedCharts). No asset need exist for them, so the table has
// no entry, and the flattened read writes each from the source that came with its own text.
const GIVEN = ID(600);
const given = (title, reference = `ws/${GIVEN}`, more = "") => ({
  reference,
  yaml: `chart: 1\ntitle: ${title}\nform: bar\ndata:\n  columns:\n    - { key: name, label: Name, type: text }\n    - { key: value, label: Value, type: number }\n  rows:\n    - [North, 7]\n${more}`,
});
const EARLIER = ID(1001);
const placed = (n, more = "") => `::chart-asset{ref="ws/${n}"${more}}`;
const flattened = (title) =>
  `${title}\n\nBar chart.\n\n| Name | Value |\n| --- | --- |\n| North | 7 |`;

test("DG-557: an earlier revision's converted charts are written from the sources that came with it", async () => {
  const chart = given("Revenue");
  const adapters = world({
    texts: {
      [DOC]: `# Doc\n\n${placed(GIVEN, ' caption="Per region"')}\n\n${placed(CHART)}\n\nAfter.\n`,
    },
    charts: { [DOC]: [chart] },
    table: [chartEntry(1, "restricted")],
  });
  const read = await caller(adapters)({
    documentId: DOC,
    revisionId: EARLIER,
  });
  assert.equal(read.ok, true, JSON.stringify(read.value));
  // As a saved chart in the same place; the saved one beside it keeps its own answer.
  assert.equal(
    read.value.markdown,
    `# Doc\n\n## ${flattened("Revenue")}\n\n> Per region\n\n${FLATTEN_NOTES.unavailable}\n\nAfter.\n`,
  );
  assert.equal(read.value.truncated, false);
  // Never looked up.
  assert.ok(!JSON.stringify(adapters.calls).includes(GIVEN));
});

test("DG-557: an included document at an earlier revision brings its own converted charts", async () => {
  const adapters = world({
    texts: {
      [DOC]: `# Doc\n\n::include{ref="ws/${GUIDE}"}\n`,
      [GUIDE]: `# Guide\n\n${placed(GIVEN)}\n`,
    },
    charts: { [GUIDE]: [given("Costs")] },
    table: [includeEntry(0, GUIDE, "draft", { embeds: [] })],
  });
  const read = await caller(adapters)({
    documentId: DOC,
    revisionId: EARLIER,
    view: "pinned",
  });
  assert.equal(read.ok, true, JSON.stringify(read.value));
  assert.equal(
    read.value.markdown,
    `# Doc\n\n::pagebreak\n\n## Guide\n\n### ${flattened("Costs")}\n`,
  );
  assert.ok(!JSON.stringify(adapters.calls).includes(GIVEN));
});

test("DG-557: one reference with two sources is each text's own chart; a text without a list has none", async () => {
  const adapters = world({
    texts: {
      [DOC]: `# Doc\n\n${placed(GIVEN)}\n\n::include{ref="ws/${GUIDE}"}\n\n::include{ref="ws/${CHAIN(1)}"}\n`,
      [GUIDE]: `# Guide\n\n${placed(GIVEN)}\n`,
      [CHAIN(1)]: `# Guide\n\n${placed(GIVEN)}\n`,
    },
    charts: { [DOC]: [given("Outer")], [GUIDE]: [given("Inner")] },
    table: [
      includeEntry(1, GUIDE, "draft", { embeds: [] }),
      includeEntry(2, CHAIN(1), "draft", { embeds: [] }),
    ],
  });
  const read = await caller(adapters)({ documentId: DOC, revisionId: EARLIER });
  assert.equal(read.ok, true, JSON.stringify(read.value));
  assert.equal(
    read.value.markdown,
    `# Doc\n\n## ${flattened("Outer")}\n\n::pagebreak\n\n## Guide\n\n### ${flattened("Inner")}\n\n::pagebreak\n\n## Guide\n\n${FLATTEN_NOTES.unavailable}\n`,
  );
});

test("DG-557: a converted chart's source counts against the read budget as a saved one's does", async () => {
  // Three sources of 900 KB: the third would pass the 2 MB.
  const refs = [GIVEN, ID(601), ID(602)];
  const adapters = world({
    texts: { [DOC]: refs.map((n) => placed(n)).join("\n\n") + "\n" },
    charts: {
      [DOC]: refs.map((n, i) =>
        given(`Part ${i}`, `ws/${n}`, `# ${"x".repeat(900_000)}\n`),
      ),
    },
    table: [],
  });
  const read = await caller(adapters)({ documentId: DOC, revisionId: EARLIER });
  assert.equal(read.ok, true, JSON.stringify(read.value).slice(0, 500));
  assert.equal(
    read.value.markdown,
    `## ${flattened("Part 0")}\n\n## ${flattened("Part 1")}\n\n${FLATTEN_NOTES["over-budget"]}\n`,
  );
  assert.equal(read.value.truncated, true);
});

test("DG-557: a person who reads only the publication gets the stored text with its old chart", async () => {
  const stored = `# Doc\n\n:::chart{type=bar title="Old"}\nName,Value\nNorth,7\n:::\n\nAfter.\n`;
  const adapters = world({ headless: true, root: stored, table: [] });
  const read = await caller(adapters)({ documentId: DOC });
  assert.equal(read.ok, true, JSON.stringify(read.value));
  assert.equal(read.value.source, "publication");
  assert.equal(read.value.markdown, stored);
});

test('a placed chart is titled by its placement, else by the chart, else "Chart"', async () => {
  // The second converted chart's source has no title, the third does not read as a chart.
  const untitled = given("", `ws/${ID(601)}`);
  untitled.yaml = untitled.yaml.replace("title: \n", "");
  const unread = { reference: `ws/${ID(602)}`, yaml: "- not a chart\n" };
  const adapters = world({
    texts: {
      [DOC]:
        [
          placed(GIVEN),
          placed(GIVEN, ' title="Sales *2026*"'),
          placed(ID(601)),
          placed(ID(601), ' title="Placed"'),
          placed(ID(602)),
          placed(ID(602), ' title="Placed"'),
          placed(CHART),
          placed(CHART, ' title="Placed"'),
        ].join("\n\n") + "\n",
      [CHART]: CHART_YAML,
    },
    charts: { [DOC]: [given("Revenue"), untitled, unread] },
    table: [chartEntry(6, "draft"), chartEntry(7, "draft")],
  });
  const read = await caller(adapters)({ documentId: DOC, revisionId: EARLIER });
  assert.equal(read.ok, true, JSON.stringify(read.value));
  assert.deepEqual(read.value.markdown.match(/^#+ .*$/gm), [
    "## Revenue",
    "## Sales \\*2026\\*",
    "## Chart",
    "## Placed",
    "## Chart",
    "## Placed",
    "## On\\-time delivery 2026",
    "## Placed",
  ]);
});

test("DG-593: document_read_flattened says a table chart's rows are missing; a chart with its own rows is as before", async () => {
  const flattenedChart = async (yaml) => {
    const adapters = world({
      root: `::chart-asset{ref="ws/${CHART}"}\n`,
      table: [
        entry(0, "chart-asset", CHART, "draft", { target: chartTarget() }),
      ],
      texts: { [CHART]: yaml },
    });
    const read = await caller(adapters)({ documentId: DOC });
    assert.equal(read.ok, true, JSON.stringify(read.value));
    return read.value.markdown;
  };
  assert.ok((await flattenedChart(TABLE_CHART)).includes(CHART_ROWS_NOTE));
  assert.equal(
    await flattenedChart(CHART_YAML),
    [
      "## On\\-time delivery 2026",
      "Line chart. Draft: not published yet; shown as its latest version you may edit.",
      [
        "| Month | Region | On\\-time delivery |",
        "| --- | --- | --- |",
        "| 2026\\-11 | North | 95 |",
        "| 2026\\-12 | North \\| East | 96 |",
      ].join("\n"),
      "Source: Sample data\\.\n",
    ].join("\n\n"),
  );
});
