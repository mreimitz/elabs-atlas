import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { parse } from "yaml";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  MERGE_LIMITS,
  MergeTooLargeError,
  threeWayYamlMerge,
} from "../../server/managed/three-way-merge.mjs";

const base = `# Payments
diagram: "1"
title: Payments
nodes:
  - id: api # entry
    label: API
  - id: db
    label: Database
edges: []
`;

test("clean merge keeps ours' text and takes theirs' independent changes", () => {
  const ours = base.replace("label: API", "label: Public API");
  const theirs = base
    .replace("label: Database", "label: Ledger")
    .replace("edges: []", "edges:\n  - from: api\n    to: db\n")
    .concat("notes: added upstream\n");
  const result = threeWayYamlMerge({ base, ours, theirs });
  assert.deepEqual(result.conflicts, []);
  const value = parse(result.yaml);
  assert.equal(value.nodes[0].label, "Public API");
  assert.equal(value.nodes[1].label, "Ledger");
  assert.deepEqual(value.edges, [{ from: "api", to: "db" }]);
  assert.equal(value.notes, "added upstream");
  // Ours' comments survive.
  assert.match(result.yaml, /^# Payments/);
  assert.match(result.yaml, /id: api # entry/);
});

test("id-keyed sequences merge item by item; deletions on one side apply", () => {
  const ours = base
    .replace("edges: []", "edges: []\n")
    .replace(
      "  - id: db\n    label: Database\n",
      "  - id: db\n    label: Database\n  - id: cache\n    label: Cache\n",
    );
  const theirs = base.replace("  - id: api # entry\n    label: API\n", "");
  const result = threeWayYamlMerge({ base, ours, theirs });
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(
    parse(result.yaml).nodes.map((n) => n.id),
    ["db", "cache"],
  );
});

test("identical results return exactly one side's text", () => {
  const theirs = base.replace("Payments\nnodes", "Payments v2\nnodes");
  assert.equal(threeWayYamlMerge({ base, ours: base, theirs }).yaml, theirs);
  assert.equal(
    threeWayYamlMerge({ base, ours: theirs, theirs: base }).yaml,
    theirs,
  );
});

test("conflicts are reported with path and the three sides, never resolved", () => {
  const ours = base.replace("label: API", "label: Ours");
  const theirs = base.replace("label: API", "label: Theirs");
  const result = threeWayYamlMerge({ base, ours, theirs });
  assert.equal(result.yaml, null);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.conflicts, [
    {
      path: ["nodes", "api", "label"],
      base: "API\n",
      ours: "Ours\n",
      theirs: "Theirs\n",
    },
  ]);
  // Delete versus edit is a conflict; a missing side is null.
  const deleted = base.replace("  - id: db\n    label: Database\n", "");
  const edited = base.replace("label: Database", "label: Ledger");
  const removal = threeWayYamlMerge({ base, ours: deleted, theirs: edited });
  assert.deepEqual(removal.conflicts[0].path, ["nodes", "db"]);
  assert.equal(removal.conflicts[0].ours, null);
});

test("no ancestor: only agreeing additions merge", () => {
  const ours = 'diagram: "1"\ntitle: A\n';
  const theirs = 'diagram: "1"\ntitle: B\nnotes: x\n';
  const result = threeWayYamlMerge({ base: null, ours, theirs });
  assert.deepEqual(
    result.conflicts.map((c) => [c.path, c.base]),
    [[["title"], null]],
  );
});

test("non-plain YAML is one root conflict; conflict lists are bounded", () => {
  const aliased = "a: &x 1\nb: *x\n";
  const result = threeWayYamlMerge({ base, ours: aliased, theirs: base });
  assert.equal(result.yaml, null);
  assert.deepEqual(result.conflicts[0].path, []);
  assert.equal(
    threeWayYamlMerge({ base, ours: "a: [", theirs: base }).yaml,
    null,
  );
  const many = (side) =>
    Array.from(
      { length: MERGE_LIMITS.maxConflicts + 5 },
      (_, i) => `k${i}: ${side}`,
    ).join("\n");
  const bounded = threeWayYamlMerge({
    base: many("base"),
    ours: many("ours"),
    theirs: many("theirs"),
  });
  assert.equal(bounded.conflicts.length, MERGE_LIMITS.maxConflicts);
  assert.equal(bounded.truncated, true);
});

test("a __proto__ key survives a merge as data, never silently dropped", () => {
  const ancestor = "__proto__:\n  id: x\na: 1\nb: 1\n";
  const result = threeWayYamlMerge({
    base: ancestor,
    ours: ancestor.replace("a: 1", "a: 2"),
    theirs: ancestor.replace("b: 1", "b: 2"),
  });
  assert.deepEqual(result.conflicts, []);
  const value = parse(result.yaml);
  assert.ok(Object.hasOwn(value, "__proto__"));
  assert.deepEqual(value.__proto__, { id: "x" });
  assert.equal(value.a, 2);
  assert.equal(value.b, 2);
  assert.match(result.yaml, /^__proto__:\n {2}id: x$/m);
  // Theirs changing it while ours changes something else carries it over.
  const changed = threeWayYamlMerge({
    base: ancestor,
    ours: ancestor.replace("a: 1", "a: 2"),
    theirs: ancestor.replace("id: x", "id: y"),
  });
  assert.deepEqual(changed.conflicts, []);
  assert.deepEqual(parse(changed.yaml).__proto__, { id: "y" });
  assert.equal(parse(changed.yaml).a, 2);
  // constructor and prototype keys are ordinary data too.
  const plain = "constructor: 1\nprototype: 1\na: 1\n";
  const other = threeWayYamlMerge({
    base: plain,
    ours: plain.replace("a: 1", "a: 2"),
    theirs: plain.replace("constructor: 1", "constructor: 2"),
  });
  assert.deepEqual(parse(other.yaml), { constructor: 2, prototype: 1, a: 2 });
});

test("number and string keys with one string form never leave stale duplicate text", () => {
  const ancestor = "1: a\nx: 1\n";
  const ours = ancestor.replace("x: 1", "x: 2");
  // Theirs adds "1" next to the integer 1: one data key, two YAML keys.
  const colliding = threeWayYamlMerge({
    base: ancestor,
    ours,
    theirs: `${ancestor}"1": b\n`,
  });
  assert.equal(colliding.yaml, null);
  assert.deepEqual(
    colliding.conflicts.map((c) => c.path),
    [[]],
  );
  // Theirs changes the integer key's value: edited in place, one key.
  const changed = threeWayYamlMerge({
    base: ancestor,
    ours,
    theirs: ancestor.replace("1: a", "1: b"),
  });
  assert.deepEqual(changed.conflicts, []);
  assert.equal(changed.yaml, "1: b\nx: 2\n");
  // Theirs writes the key as a string: still the same single key.
  const quoted = threeWayYamlMerge({
    base: ancestor,
    ours,
    theirs: ancestor.replace("1: a", '"1": c'),
  });
  assert.deepEqual(quoted.conflicts, []);
  assert.deepEqual(parse(quoted.yaml), { 1: "c", x: 2 });
  assert.equal(quoted.yaml.match(/^"?1"?:/gm).length, 1);
  // Theirs deletes it: the integer pair is removed, not left behind.
  const deleted = threeWayYamlMerge({
    base: ancestor,
    ours,
    theirs: "x: 1\n",
  });
  assert.equal(deleted.yaml, "x: 2\n");
});

/** Every merge result must fit the contract's ProposalReconciliation. */
const reconciliation = (result) =>
  validateManagedModel("ProposalReconciliation", {
    proposalId: randomUUID(),
    outcome: result.yaml === null ? "conflicts" : "reconciled",
    documentId: randomUUID(),
    revisionId: result.yaml === null ? null : randomUUID(),
    ancestorPublicationId: randomUUID(),
    currentPublicationId: randomUUID(),
    conflicts: result.conflicts,
    conflictsTruncated: result.truncated ?? false,
    requiresSubmission: true,
  });

test("a .nan value merges like any other scalar", () => {
  const ancestor = "a: 1\nb: 1\n";
  const result = threeWayYamlMerge({
    base: ancestor,
    ours: ancestor.replace("a: 1", "a: 2"),
    theirs: `${ancestor}c: .nan\n`,
  });
  assert.deepEqual(result.conflicts, []);
  assert.equal(parse(result.yaml).a, 2);
  assert.ok(Number.isNaN(parse(result.yaml).c));
  reconciliation(result);
});

test("conflict paths the contract cannot carry collapse to one root conflict", () => {
  const key = "k".repeat(MERGE_LIMITS.maxPathSegmentLength + 1);
  const long = threeWayYamlMerge({
    base: `? ${key}\n: base\n`,
    ours: `? ${key}\n: ours\n`,
    theirs: `? ${key}\n: theirs\n`,
  });
  assert.equal(long.yaml, null);
  assert.deepEqual(
    long.conflicts.map((c) => c.path),
    [[]],
  );
  reconciliation(long);
  // A key at the limit (explicit, since implicit keys stop at 1024
  // characters) is still reported at its own path.
  const edge = "k".repeat(MERGE_LIMITS.maxPathSegmentLength);
  const atLimit = threeWayYamlMerge({
    base: `? ${edge}\n: base\n`,
    ours: `? ${edge}\n: ours\n`,
    theirs: `? ${edge}\n: theirs\n`,
  });
  assert.deepEqual(
    atLimit.conflicts.map((c) => c.path),
    [[edge]],
  );
  reconciliation(atLimit);
  // The deepest mergeable conflict fits the contract's path bound.
  const nest = (depth, leaf) =>
    `${"{a: ".repeat(depth - 1)}${leaf}${"}".repeat(depth - 1)}`;
  const deepest = MERGE_LIMITS.maxDepth;
  const deep = threeWayYamlMerge({
    base: `a: ${nest(deepest, "base")}\n`,
    ours: `a: ${nest(deepest, "ours")}\n`,
    theirs: `a: ${nest(deepest, "theirs")}\n`,
  });
  assert.equal(deep.yaml, null);
  assert.ok(deep.conflicts[0].path.length <= MERGE_LIMITS.maxPathItems);
  reconciliation(deep);
});

test("combined input over maxInputBytes is refused before parsing", () => {
  const limit = MERGE_LIMITS.maxInputBytes;
  assert.equal(limit, 2_000_000);
  // Exactly at the limit (multibyte text counts in UTF-8 bytes): merged.
  const fill = (bytes) => `a: 1\n# ${"é".repeat((bytes - 8) / 2)}\n`;
  const side = fill(limit / 2);
  assert.equal(Buffer.byteLength(side), limit / 2);
  assert.doesNotThrow(() =>
    threeWayYamlMerge({ base: null, ours: side, theirs: side }),
  );
  // One byte more, even of unparseable text: refused, not parsed.
  assert.throws(
    () => threeWayYamlMerge({ base: "[", ours: side, theirs: side }),
    MergeTooLargeError,
  );
  assert.throws(
    () =>
      threeWayYamlMerge({
        base: "x".repeat(limit / 2),
        ours: "y".repeat(limit / 2),
        theirs: "z",
      }),
    MergeTooLargeError,
  );
});
