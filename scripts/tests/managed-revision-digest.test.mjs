import test from "node:test";
import assert from "node:assert/strict";
import {
  changeLabel,
  diagramChanges,
  digestOf,
  documentBlocks,
  documentChanges,
  editScript,
  jsonbBytes,
  lineHunks,
  revisionDigest,
  useDigestEngine,
  useDigestLogger,
} from "../../server/managed/revision-digest.mjs";
import {
  revisionHookNames,
  runAfterRevision,
} from "../../server/managed/revision-hooks.mjs";
import { safeYaml } from "../../server/managed/safe-yaml.mjs";

// A stand-in for the content engine's `checkText`: nodes and zones by id,
// flows from `a -> b: label` lines with the dialect's derived ids.
const engine = {
  ICON_NAMES: [],
  checkText(text) {
    const parsed = safeYaml(text);
    if (!parsed.ok) return { spec: null };
    const value = parsed.value;
    const nodes = [
      ...(value.zones ?? []).map((z) => ({
        id: z.id,
        type: "arch/zone",
        data: { title: z.title ?? z.id },
      })),
      ...(value.nodes ?? []).map((n) => ({
        id: n.id,
        type: "arch/service",
        data: { title: n.title ?? n.id },
      })),
    ];
    const edges = (value.flows ?? []).map((flow) => {
      const [[ends, label]] = Object.entries(flow);
      const [source, target] = ends.split(/\s*->\s*/);
      return {
        id: `${source}->${target}`,
        source,
        target,
        type: "arch/flow",
        data: { label },
      };
    });
    return { spec: { nodes, edges } };
  },
};

const diagram = ({ nodes, flow, ref = "catalog/aws/s3", direction = "LR" }) =>
  `diagram: "1"\ntitle: Shop\ndirection: ${direction}\nnodes:\n${nodes
    .map(
      ([id, title], i) =>
        `  - id: ${id}\n    title: ${title}\n${i === 0 ? `    ref: ${ref}\n` : ""}`,
    )
    .join("")}flows:\n  - a -> b: ${flow}\n`;

const BASE = diagram({
  nodes: [
    ["a", "Alpha"],
    ["b", "Beta"],
  ],
  flow: "calls",
});

test("adding two nodes and renaming one flow digests as 2 added, 1 changed, with their names", () => {
  const after = diagram({
    nodes: [
      ["a", "Alpha"],
      ["b", "Beta"],
      ["c", "Gamma"],
      ["d", "Delta"],
    ],
    flow: "invokes",
  });
  const digest = digestOf(diagramChanges(engine, BASE, after));
  assert.equal(digest.version, 1);
  assert.deepEqual(
    { added: digest.added, changed: digest.changed, removed: digest.removed },
    { added: 2, changed: 1, removed: 0 },
  );
  assert.deepEqual(
    digest.items.map(({ kind, change, id, name }) => [kind, change, id, name]),
    [
      ["node", "added", "c", "Gamma"],
      ["node", "added", "d", "Delta"],
      ["flow", "changed", "a->b", "invokes"],
    ],
  );
  assert.equal(digest.truncated, false);
});

test("structured entries label a flow label, a reference and a setting change (DG-77 step 2)", () => {
  const after = diagram({
    nodes: [
      ["a", "Alpha"],
      ["b", "Beta"],
    ],
    flow: "invokes",
    ref: "catalog/aws/sqs",
    direction: "TB",
  });
  const changes = diagramChanges(engine, BASE, after);
  assert.deepEqual(
    changes.map((c) => c.label),
    [
      'Node Alpha: reference "catalog/aws/s3" → "catalog/aws/sqs"',
      'Flow a -> b: label "calls" → "invokes"',
      'Setting direction: "LR" → "TB"',
    ],
  );
  assert.deepEqual(changes[0].fields, [
    { name: "reference", before: "catalog/aws/s3", after: "catalog/aws/sqs" },
  ]);
  assert.equal(changes[1].id, "a->b");
  assert.equal(changes[2].kind, "setting");
  // A removed element is named from the older text.
  const removed = diagramChanges(
    engine,
    BASE,
    diagram({ nodes: [["a", "Alpha"]], flow: "calls" }),
  );
  assert.ok(removed.some((c) => c.label === "Removed node Beta"));
});

test("a paragraph added under Overview digests as one block naming that heading", () => {
  const before =
    "# Shop\n\nIntro.\n\n## Overview {#overview}\n\nFirst.\n\n## Risks\n\nNone.\n";
  const after =
    "# Shop\n\nIntro.\n\n## Overview {#overview}\n\nFirst.\n\nA new paragraph.\n\n## Risks\n\nNone.\n";
  const changes = documentChanges(before, after);
  assert.equal(changes.length, 1);
  assert.equal(
    changes[0].label,
    'Added paragraph under "Overview": "A new paragraph."',
  );
  const digest = digestOf(changes);
  assert.deepEqual(
    { added: digest.added, changed: digest.changed, removed: digest.removed },
    { added: 1, changed: 0, removed: 0 },
  );
  assert.deepEqual(digest.headings, ["Overview"]);
  assert.equal(digest.items[0].heading, "Overview");
  assert.equal(digest.items[0].kind, "paragraph");
});

test("Markdown blocks: front matter and fenced code are one block each; a rewrite under one heading is a change", () => {
  const text = "---\ntitle: x\n---\n# A\n\n```\none\n\ntwo\n```\n\n- item\n";
  assert.deepEqual(
    documentBlocks(text).map((b) => [b.type, b.heading]),
    [
      ["front-matter", null],
      ["heading", "A"],
      ["code", "A"],
      ["list", "A"],
    ],
  );
  const changed = documentChanges("# A\n\nOld text.\n", "# A\n\nNew text.\n");
  assert.deepEqual(
    changed.map((c) => [c.change, c.heading, c.fields[0]?.after]),
    [["changed", "A", "New text."]],
  );
});

test("the edit script turns one sequence into the other and is bounded", () => {
  const a = "abcabba".split("");
  const b = "cbabac".split("");
  const script = editScript(a, b);
  assert.deepEqual(
    script
      .filter((o) => o[0] !== "-")
      .map((o) => b[o[0] === "=" ? o[2] : o[1]]),
    b,
  );
  assert.deepEqual(
    script.filter((o) => o[0] !== "+").map((o) => a[o[1]]),
    a,
  );
  // Myers finds the shortest script: 5 edits for this classic pair.
  assert.equal(script.filter((o) => o[0] !== "=").length, 5);
  const wide = Array.from({ length: 1200 }, (_, i) => `x${i}`);
  const other = Array.from({ length: 1200 }, (_, i) => `y${i}`);
  assert.equal(editScript(wide, other), null);
});

test("line hunks carry three lines of context, split far-apart changes and stay bounded", () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
  const changed = [...lines];
  changed[2] = "line 2 edited";
  changed[25] = "line 25 edited";
  const { hunks, truncated } = lineHunks(lines.join("\n"), changed.join("\n"));
  assert.equal(truncated, false);
  assert.equal(hunks.length, 2);
  assert.deepEqual(hunks[0], {
    oldStart: 1,
    oldLines: 6,
    newStart: 1,
    newLines: 6,
    section: null,
    lines: [
      " line 0",
      " line 1",
      "-line 2",
      "+line 2 edited",
      " line 3",
      " line 4",
      " line 5",
    ],
  });
  assert.equal(hunks[1].oldStart, 23);
  // Past the edit bound: one hunk after the common prefix, at most 2,000 lines.
  const many = Array.from({ length: 3000 }, (_, i) => `a${i}`).join("\n");
  const others = Array.from({ length: 3000 }, (_, i) => `b${i}`).join("\n");
  const big = lineHunks(many, others);
  assert.equal(big.truncated, true);
  assert.equal(
    big.hunks.reduce((n, h) => n + h.lines.length, 0),
    2000,
  );
  // A very long line is clipped.
  const long = lineHunks("x", "y".repeat(5000)).hunks[0].lines[1];
  assert.equal(long.length, 1001);
});

test("the history.digest hook stores a digest in the revision's transaction, only for diagrams, components and documents", async () => {
  assert.ok(revisionHookNames().includes("history.digest"));
  useDigestEngine(async () => engine);
  const queries = [];
  const tx = {
    async query(sql, values) {
      queries.push([sql, values]);
      if (sql.startsWith("SELECT source_bytes"))
        return { rows: [{ source_bytes: Buffer.from(BASE) }] };
      // The schema probe: the current schema (migration 042) has the table.
      if (sql.includes("to_regclass('public.revision_digests')"))
        return { rows: [{ revision_kind: true, digests: true }] };
      return { rows: [] };
    },
  };
  const event = (kind, text) =>
    Object.freeze({
      documentId: "11111111-1111-4111-8111-111111111111",
      kind,
      visibility: "shared",
      actorId: "22222222-2222-4222-8222-222222222222",
      parentRevisionId: "33333333-3333-4333-8333-333333333333",
      restoredFromRevisionId: null,
      sourceBytes: Buffer.from(text),
      revisionKind: "edit",
      revisionId: "44444444-4444-4444-8444-444444444444",
    });
  await runAfterRevision(
    tx,
    event(
      "diagram",
      diagram({
        nodes: [
          ["a", "Alpha"],
          ["b", "Beta"],
          ["c", "Gamma"],
        ],
        flow: "calls",
      }),
    ),
  );
  const insert = queries.find(([sql]) => sql.startsWith("INSERT"));
  assert.ok(insert, "a digest row was written");
  assert.equal(insert[1][0], "44444444-4444-4444-8444-444444444444");
  assert.equal(JSON.parse(insert[1][1]).added, 1);
  // An image has no digest: nothing is read or written.
  queries.length = 0;
  assert.equal(await revisionDigest(tx, event("image", "x")), null);
  assert.equal(queries.length, 0);
  // An engine that cannot load leaves the revision without a digest rather
  // than failing the save.
  useDigestEngine(async () => {
    throw new Error("engine unavailable");
  });
  assert.equal(await revisionDigest(tx, event("diagram", BASE)), null);
  useDigestEngine(async () => engine);
});

test("labels never interpret user text: quotes and newlines stay quoted data", () => {
  const label = changeLabel({
    kind: "flow",
    change: "changed",
    id: "a->b",
    name: "x",
    ends: "a -> b",
    fields: [{ name: "label", before: 'say "hi"', after: "line\nbreak" }],
  });
  assert.equal(label, 'Flow a -> b: label "say \\"hi\\"" → "line\\nbreak"');
});

test("a digest of elements with very long ids fits the 64 KiB column bound", () => {
  // Dialect ids have no length limit: 50 elements with 1.5 KB ids measured
  // 77,939 bytes before ids were clipped.
  const long = (i) => `n${i}${"x".repeat(1500)}`;
  const changes = Array.from({ length: 60 }, (_, i) => ({
    kind: "node",
    change: "added",
    id: long(i),
    name: long(i),
  }));
  const digest = digestOf(changes);
  assert.ok(jsonbBytes(digest) <= 65536, `${jsonbBytes(digest)} bytes`);
  assert.equal(digest.items.length, 50);
  assert.ok(digest.items.every((item) => item.id.length <= 120));
  assert.equal(digest.added, 60);
  assert.equal(digest.truncated, true);
  // Control characters print as six-byte escapes, so clipped texts can still
  // pass the bound: items are dropped from the end until the digest fits,
  // and the counts stay whole.
  const wide = Array.from({ length: 50 }, (_, i) => ({
    kind: "block",
    blockType: "paragraph",
    change: "changed",
    id: `${i}${"\u0001".repeat(200)}`,
    name: `${i}${"\u0001".repeat(200)}`,
    heading: `${i}${"\u0001".repeat(200)}`,
  }));
  const fitted = digestOf(wide);
  assert.ok(jsonbBytes(fitted) <= 65536, `${jsonbBytes(fitted)} bytes`);
  assert.ok(fitted.items.length < 50);
  assert.equal(fitted.changed, 50);
  assert.equal(fitted.truncated, true);
});

test("digest texts are valid jsonb: no lone surrogate from clipping, no NUL", () => {
  const name = `${"a".repeat(118)}\u{1F600}tail`;
  const [item] = digestOf([
    { kind: "node", change: "added", id: "a\0b", name },
  ]).items;
  assert.equal(item.id, "a\uFFFDb");
  assert.equal(item.name.isWellFormed(), true);
  assert.ok(!/\\ud[89ab]/i.test(JSON.stringify(item)));
});

test("a comparison that fails is logged without user text, writes no digest and never fails the save", async () => {
  // An engine that loads but is defective (its icon list is not a list):
  // the comparison itself throws.
  useDigestEngine(async () => ({ ...engine, ICON_NAMES: 42 }));
  const logged = [];
  useDigestLogger((entry) => logged.push(entry));
  const queries = [];
  const tx = {
    async query(sql) {
      queries.push(sql);
      if (sql.startsWith("SELECT source_bytes"))
        return { rows: [{ source_bytes: Buffer.from(BASE) }] };
      return { rows: [] };
    },
  };
  await runAfterRevision(
    tx,
    Object.freeze({
      documentId: "11111111-1111-4111-8111-111111111111",
      kind: "diagram",
      visibility: "shared",
      actorId: "22222222-2222-4222-8222-222222222222",
      parentRevisionId: "33333333-3333-4333-8333-333333333333",
      restoredFromRevisionId: null,
      sourceBytes: Buffer.from(
        diagram({
          nodes: [
            ["a", "Alpha"],
            ["b", "Beta"],
            ["c", "Gamma"],
          ],
          flow: "calls",
        }),
      ),
      revisionKind: "edit",
      revisionId: "44444444-4444-4444-8444-444444444444",
    }),
  );
  assert.equal(
    queries.filter((sql) => sql.startsWith("INSERT")).length,
    0,
    "no digest row",
  );
  assert.deepEqual(logged, [
    {
      level: "warn",
      event: "history-digest-skipped",
      revisionId: "44444444-4444-4444-8444-444444444444",
      reason: "TypeError",
    },
  ]);
  useDigestEngine(async () => engine);
  useDigestLogger((entry) => console.log(JSON.stringify(entry)));
});
