import test from "node:test";
import assert from "node:assert/strict";
import {
  matchLines,
  threeWayTextMerge,
} from "../../server/managed/three-way-text-merge.mjs";
import {
  MERGE_LIMITS,
  MergeTooLargeError,
} from "../../server/managed/three-way-merge.mjs";
import {
  mergeIntoCurrent,
  proposalMergeMode,
  reconcileMerge,
} from "../../server/managed/proposal-merge.mjs";

// DG-315: the line-based three-way merge a Markdown document or a
// presentation takes at approval and reconcile.

const DOC = [
  "# Payments",
  "",
  "Intro paragraph.",
  "",
  "## Flow",
  "",
  "Card is charged.",
  "",
  "## Risks",
  "",
  "Fraud.",
  "",
].join("\n");
const edit = (text, from, to) => {
  assert.ok(text.includes(from), from);
  return text.replace(from, to);
};

test("edits in separate places merge, both kept, in order", () => {
  const ours = edit(DOC, "Intro paragraph.", "Intro paragraph, owner edit.");
  const theirs = edit(DOC, "Fraud.", "Fraud and chargebacks.");
  const result = threeWayTextMerge({ base: DOC, ours, theirs });
  assert.deepEqual(result.conflicts, []);
  assert.equal(
    result.yaml,
    edit(
      edit(DOC, "Intro paragraph.", "Intro paragraph, owner edit."),
      "Fraud.",
      "Fraud and chargebacks.",
    ),
  );
});

test("insertions at the start and the end merge", () => {
  const ours = `Owner note.\n\n${DOC}`;
  const theirs = `${DOC}Reader appendix.\n`;
  const result = threeWayTextMerge({ base: DOC, ours, theirs });
  assert.equal(result.yaml, `Owner note.\n\n${DOC}Reader appendix.\n`);
});

test("a deletion on one side and an edit elsewhere merge", () => {
  const ours = edit(DOC, "## Risks\n\nFraud.\n", "");
  const theirs = edit(DOC, "Card is charged.", "Card is charged once.");
  const result = threeWayTextMerge({ base: DOC, ours, theirs });
  assert.equal(
    result.yaml,
    edit(
      edit(DOC, "## Risks\n\nFraud.\n", ""),
      "Card is charged.",
      "Card is charged once.",
    ),
  );
});

test("the same change on both sides is taken once", () => {
  const changed = edit(DOC, "Fraud.", "Fraud (reviewed).");
  const result = threeWayTextMerge({
    base: DOC,
    ours: edit(changed, "Intro paragraph.", "Intro."),
    theirs: changed,
  });
  assert.equal(result.yaml, edit(changed, "Intro paragraph.", "Intro."));
});

test("different edits of one line conflict, named by the base line", () => {
  const result = threeWayTextMerge({
    base: DOC,
    ours: edit(DOC, "Card is charged.", "Card is charged at once."),
    theirs: edit(DOC, "Card is charged.", "Card is charged later."),
  });
  assert.equal(result.yaml, null);
  assert.deepEqual(result.conflicts, [
    {
      path: [7],
      base: "Card is charged.\n",
      ours: "Card is charged at once.\n",
      theirs: "Card is charged later.\n",
    },
  ]);
  assert.equal(result.truncated, false);
});

test("edits on neighbouring lines with nothing kept between conflict", () => {
  const base = "a\nb\nc\n";
  const result = threeWayTextMerge({
    base,
    ours: "a\nB\nc\n",
    theirs: "a\nb\nC\n",
  });
  assert.equal(result.yaml, null);
  assert.deepEqual(result.conflicts[0].path, [2]);
});

test("different additions at the same place conflict; an empty side is null", () => {
  const result = threeWayTextMerge({
    base: DOC,
    ours: `${DOC}Owner tail.\n`,
    theirs: `${DOC}Reader tail.\n`,
  });
  assert.equal(result.yaml, null);
  assert.deepEqual(result.conflicts, [
    {
      path: [DOC.split("\n").length],
      base: null,
      ours: "Owner tail.\n",
      theirs: "Reader tail.\n",
    },
  ]);
});

test("no base merges two texts that agree, else conflicts", () => {
  assert.equal(
    threeWayTextMerge({ base: null, ours: "x\n", theirs: "x\n" }).yaml,
    "x\n",
  );
  const result = threeWayTextMerge({ base: null, ours: "x\n", theirs: "y\n" });
  assert.equal(result.yaml, null);
  assert.equal(result.conflicts.length, 1);
});

test("a side unchanged from the base takes the other side exactly", () => {
  const theirs = "completely\nnew\ntext";
  assert.equal(
    threeWayTextMerge({ base: DOC, ours: DOC, theirs }).yaml,
    theirs,
  );
  assert.equal(
    threeWayTextMerge({ base: DOC, ours: theirs, theirs: DOC }).yaml,
    theirs,
  );
});

test("line endings and a missing final newline are kept exactly", () => {
  const base = "a\r\nb\r\nc";
  const result = threeWayTextMerge({
    base,
    ours: "A\r\nb\r\nc",
    theirs: "a\r\nb\r\nC",
  });
  assert.equal(result.yaml, "A\r\nb\r\nC");
});

test("conflict text is clipped to the reported bound", () => {
  const long = "x".repeat(MERGE_LIMITS.maxValueBytes + 100);
  const result = threeWayTextMerge({
    base: "a\nb\n",
    ours: `a\n${long}1\n`,
    theirs: `a\n${long}2\n`,
  });
  assert.equal(result.yaml, null);
  for (const side of [result.conflicts[0].ours, result.conflicts[0].theirs]) {
    assert.ok(side.endsWith("…"));
    assert.ok(Buffer.byteLength(side) <= MERGE_LIMITS.maxValueBytes + 3);
  }
});

test("conflicts beyond the reported number are truncated", () => {
  const n = MERGE_LIMITS.maxConflicts + 5;
  const lines = (tag) =>
    Array.from({ length: n }, (_, i) => `line ${i}${tag}\nkeep ${i}\n`).join(
      "",
    );
  const result = threeWayTextMerge({
    base: lines(""),
    ours: lines(" ours"),
    theirs: lines(" theirs"),
  });
  assert.equal(result.yaml, null);
  assert.equal(result.conflicts.length, MERGE_LIMITS.maxConflicts);
  assert.equal(result.truncated, true);
});

test("sides too different to align are one conflict at the root", () => {
  const many = (tag) =>
    Array.from({ length: 1500 }, (_, i) => `${tag} ${i}\n`).join("");
  const result = threeWayTextMerge({
    base: many("base"),
    ours: many("ours"),
    theirs: many("theirs"),
  });
  assert.equal(result.yaml, null);
  assert.deepEqual(result.conflicts.length, 1);
  assert.deepEqual(result.conflicts[0].path, []);
});

test("input over the combined cap throws before merging", () => {
  const third = "x".repeat(Math.ceil(MERGE_LIMITS.maxInputBytes / 3) + 1);
  assert.throws(
    () => threeWayTextMerge({ base: third, ours: third, theirs: `${third}y` }),
    MergeTooLargeError,
  );
  assert.throws(
    () => threeWayTextMerge({ base: "", ours: 1, theirs: "" }),
    TypeError,
  );
});

test("matchLines is a shortest edit script", () => {
  const a = ["a", "b", "c", "a", "b", "b", "a"];
  const b = ["c", "b", "a", "b", "a", "c"];
  const match = matchLines(a, b);
  const kept = [...match].filter((j) => j >= 0).length;
  // The longest common subsequence of the classic Myers example is 4.
  assert.equal(kept, 4);
  let last = -1;
  for (let i = 0; i < a.length; i++)
    if (match[i] >= 0) {
      assert.equal(a[i], b[match[i]]);
      assert.ok(match[i] > last);
      last = match[i];
    }
  assert.equal(matchLines(["a"], ["b", "c"], 1), null);
});

test("each kind takes its merge: YAML data, text, or none", () => {
  for (const kind of ["diagram", "component", "project", "product"])
    assert.equal(proposalMergeMode(kind), "yaml", kind);
  for (const kind of ["doc", "story"])
    assert.equal(proposalMergeMode(kind), "text", kind);
  for (const kind of ["image", "catalog-entry", "story-template", "x"])
    assert.equal(proposalMergeMode(kind), null, kind);
  // Reconcile keeps merging every YAML kind as before DG-315.
  assert.ok(reconcileMerge("image"));
  assert.ok(reconcileMerge("catalog-entry"));
  assert.equal(reconcileMerge("story-template"), null);
});

test("mergeIntoCurrent keeps the current text's changes and labels clashes as a reconcile does", () => {
  const base = "# T\n\nA.\n\nB.\n";
  assert.deepEqual(
    mergeIntoCurrent({
      kind: "doc",
      base,
      current: "# T\n\nA, current.\n\nB.\n",
      submitted: "# T\n\nA.\n\nB, suggested.\n",
    }),
    { outcome: "merged", text: "# T\n\nA, current.\n\nB, suggested.\n" },
  );
  const clash = mergeIntoCurrent({
    kind: "doc",
    base,
    current: "# T\n\nA, current.\n\nB.\n",
    submitted: "# T\n\nA, suggested.\n\nB.\n",
  });
  assert.equal(clash.outcome, "conflicts");
  assert.deepEqual(clash.conflicts, [
    {
      path: [3],
      base: "A.\n",
      ours: "A, suggested.\n",
      theirs: "A, current.\n",
    },
  ]);
  const yaml = mergeIntoCurrent({
    kind: "diagram",
    base: `diagram: "1"\ntitle: T\na: 1\nb: 1\n`,
    current: `diagram: "1"\ntitle: T\na: 2\nb: 1\n`,
    submitted: `diagram: "1"\ntitle: T\na: 1\nb: 2\n`,
  });
  assert.equal(yaml.outcome, "merged");
  assert.match(yaml.text, /a: 2\nb: 2/);
  assert.deepEqual(
    mergeIntoCurrent({ kind: "image", base: "", current: "a", submitted: "b" }),
    { outcome: "unavailable" },
  );
  const big = "x".repeat(MERGE_LIMITS.maxInputBytes);
  assert.deepEqual(
    mergeIntoCurrent({ kind: "doc", base: big, current: "a", submitted: "b" }),
    { outcome: "unavailable" },
  );
});
