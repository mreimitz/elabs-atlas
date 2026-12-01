// DG-483 (RS-38 contract 4 sections 6 to 8): the filters' model. Terms typed in the field
// (`tag:` `in:` `kind:`) move into the filters; the timeline's buckets become dated bars; a range
// counts what it touches; the bars sum to the tab's count; the navigator window and the range
// convert both ways on bucket edges.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const model = (
  await runnerImport(`${root}/src/shell/search-modal/model.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

// Three months, Sep to Nov 2026, as the server draws them (oldest first, `end` exclusive).
const timeline = {
  unit: "month",
  start: "2026-09-01T00:00:00Z",
  end: "2026-12-01T00:00:00Z",
  updated: [2, 0, 5],
  created: [4, 1, 2],
};

test("typedTerms moves tag:, in: and kind: out of the question", () => {
  assert.deepEqual(model.typedTerms("tag:security audit log"), {
    text: "audit log",
    kind: null,
    area: null,
    tags: ["security"],
  });
  assert.deepEqual(model.typedTerms("in:public kind:story launch"), {
    text: "launch",
    kind: "story",
    area: "public",
    tags: [],
  });
  assert.equal(model.typedTerms("kind:diag x").kind, "diagram");
  assert.equal(model.typedTerms("kind:catalog x").kind, "catalog-entry");
  assert.equal(model.typedTerms("in:per x").area, "personal");
  assert.equal(model.typedTerms("in:shared x").area, "shared");
});

test("typedTerms acts only on a term followed by a space, and keeps other words", () => {
  const typing = model.typedTerms("tag:secur");
  assert.equal(typing.text, "tag:secur");
  assert.deepEqual(typing.tags, []);
  assert.equal(model.typedTerms("in:public").area, null);
  assert.equal(model.typedTerms("a tag:x b").text, "a b");
  assert.deepEqual(model.typedTerms('tag:"two words" q').tags, ["two words"]);
});

test("typedTerms spells a tag as the answer knows it, several tags add up", () => {
  const known = ["Security", "Platform"];
  assert.deepEqual(model.typedTerms("tag:security tag:plat q", known).tags, [
    "Security",
    "Platform",
  ]);
  assert.deepEqual(
    model.typedTerms("tag:security tag:SECURITY q", known).tags,
    ["Security"],
  );
  assert.deepEqual(model.typedTerms("tag:other q", known).tags, ["other"]);
});

test("rangeText names a range in words", () => {
  assert.equal(model.rangeText(null, null), "any time");
  assert.equal(
    model.rangeText("2026-11-01T00:00:00Z", null),
    "since 1 Nov 2026",
  );
  assert.equal(
    model.rangeText(null, "2026-11-30T23:59:59.999Z"),
    "until 30 Nov 2026",
  );
  assert.equal(
    model.rangeText("2026-10-01T00:00:00Z", "2026-11-30T23:59:59.999Z"),
    "1 Oct – 30 Nov 2026",
  );
  assert.equal(
    model.rangeText("2025-12-01T00:00:00Z", "2026-02-28T23:59:59.999Z"),
    "1 Dec 2025 – 28 Feb 2026",
  );
});

test("bucketsOf dates every bar of the chosen field, the end of one is the start of the next", () => {
  const updated = model.bucketsOf(timeline, "updated");
  assert.deepEqual(
    updated.map((b) => [b.from, b.to, b.count]),
    [
      ["2026-09-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z", 2],
      ["2026-10-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z", 0],
      ["2026-11-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z", 5],
    ],
  );
  assert.deepEqual(
    model.bucketsOf(timeline, "created").map((b) => b.count),
    [4, 1, 2],
  );
  const weeks = model.bucketsOf(
    {
      ...timeline,
      unit: "week",
      end: "2026-09-15T00:00:00Z",
      updated: [1, 1],
      created: [0, 0],
    },
    "updated",
  );
  assert.equal(weeks[1].from, "2026-09-08T00:00:00.000Z");
  const quarters = model.bucketsOf(
    {
      ...timeline,
      unit: "quarter",
      start: "2026-01-01T00:00:00Z",
      end: "2026-10-01T00:00:00Z",
      updated: [1, 2, 3],
      created: [0, 0, 0],
    },
    "updated",
  );
  assert.equal(quarters[2].from, "2026-07-01T00:00:00.000Z");
  assert.deepEqual(model.bucketsOf(undefined, "updated"), []);
});

test("countInRange counts the bars a range touches, an edge on a bucket boundary included", () => {
  const buckets = model.bucketsOf(timeline, "updated");
  assert.equal(model.countInRange(buckets, null, null), 7);
  // Inclusive end on the last millisecond of October keeps November out.
  assert.equal(
    model.countInRange(
      buckets,
      "2026-09-01T00:00:00.000Z",
      "2026-10-31T23:59:59.999Z",
    ),
    2,
  );
  // A range starting exactly on a bucket start takes that bucket whole.
  assert.equal(
    model.countInRange(buckets, "2026-11-01T00:00:00.000Z", null),
    5,
  );
  // The lower edge: from the first of October leaves September's two results out (0 + 5).
  assert.equal(
    model.countInRange(buckets, "2026-10-01T00:00:00.000Z", null),
    5,
  );
  // One millisecond before the boundary still touches October's bucket.
  assert.equal(
    model.countInRange(
      buckets,
      "2026-10-31T23:59:59.999Z",
      "2026-11-01T00:00:00.000Z",
    ),
    5,
  );
  assert.equal(
    model.countInRange(buckets, null, "2026-08-01T00:00:00.000Z"),
    0,
  );
});

test("the bars sum to the tab's count, for both dates", () => {
  const answer = {
    items: [],
    nextCursor: null,
    counts: { all: 7, byKind: {} },
    timeline,
  };
  const all = model.tabsOf(answer).find((t) => t.id === "all");
  const sum = (field) =>
    model.bucketsOf(timeline, field).reduce((n, b) => n + b.count, 0);
  assert.equal(sum("updated"), all.count);
  // Created sums to the same 7 here: both dates describe the same candidates.
  assert.equal(sum("created"), all.count);
});

test("windowOf and rangeOf convert between bars and dates, the whole extent is no range", () => {
  const buckets = model.bucketsOf(timeline, "updated");
  assert.deepEqual(model.windowOf(buckets, null, null), { start: 0, end: 3 });
  assert.deepEqual(
    model.windowOf(
      buckets,
      "2026-10-01T00:00:00.000Z",
      "2026-11-30T23:59:59.999Z",
    ),
    { start: 1, end: 3 },
  );
  assert.deepEqual(model.rangeOf(buckets, { start: 1, end: 3 }), {
    from: "2026-10-01T00:00:00.000Z",
    to: null,
  });
  assert.deepEqual(model.rangeOf(buckets, { start: 0, end: 2 }), {
    from: null,
    to: "2026-10-31T23:59:59.999Z",
  });
  assert.deepEqual(model.rangeOf(buckets, { start: 0, end: 3 }), {
    from: null,
    to: null,
  });
  assert.deepEqual(model.rangeOf(buckets, { start: 1, end: 2 }), {
    from: "2026-10-01T00:00:00.000Z",
    to: "2026-10-31T23:59:59.999Z",
  });
});

test("tagRowsOf lists the chosen tags first, then the answer's tags, narrowed by the find field", () => {
  const counts = [
    { tag: "security", count: 6 },
    { tag: "Platform", count: 4 },
    { tag: "audit", count: 2 },
  ];
  assert.deepEqual(model.tagRowsOf([], counts, ""), [
    { tag: "security", count: 6, on: false },
    { tag: "Platform", count: 4, on: false },
    { tag: "audit", count: 2, on: false },
  ]);
  assert.deepEqual(
    model.tagRowsOf(["audit"], counts, "").map((r) => [r.tag, r.on]),
    [
      ["audit", true],
      ["security", false],
      ["Platform", false],
    ],
  );
  assert.deepEqual(
    model.tagRowsOf([], counts, " PLAT ").map((r) => r.tag),
    ["Platform"],
  );
  // A chosen tag the answer no longer lists stays, without a count.
  assert.deepEqual(model.tagRowsOf(["gone"], counts, "gon"), [
    { tag: "gone", count: null, on: true },
  ]);
});

test("dateOf reads the date field, and the other date when this one is missing", () => {
  const both = {
    updatedAt: "2026-11-20T09:00:00Z",
    createdAt: "2026-01-05T09:00:00Z",
  };
  assert.deepEqual(model.dateOf(both, "updated"), {
    value: "2026-11-20T09:00:00Z",
    field: "updated",
  });
  assert.deepEqual(model.dateOf(both, "created"), {
    value: "2026-01-05T09:00:00Z",
    field: "created",
  });
  assert.deepEqual(model.dateOf({ createdAt: both.createdAt }, "updated"), {
    value: both.createdAt,
    field: "created",
  });
  assert.equal(model.dateOf({}, "updated"), null);
});
