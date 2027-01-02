/**
 * DG-593: an approval refuses, as a whole, to publish a part along that would reach Public without
 * a table: a chart that has or reads one, a document that shows such a chart of its own, and (where
 * the part is copied) a document with its own tables. The three ways a part goes along
 * (review-services.mjs): its first Public copy (`publicTwin`), its newer head into the Public
 * document it was published as (`updatedAlong`), and a draft in Public (`publishHeadIn`). Real
 * services over a transaction double (brand-public-fixtures.mjs); the same on PostgreSQL is in
 * scripts/integration/managed-owned-tables-in-charts.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test <this file>
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalError } from "../../server/managed/routes/domain.mjs";
import {
  OWNED_CHART_REFUSALS,
  ownedChartMessage,
} from "../../server/managed/owned-charts.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  CHART_COPY_CHANGED,
  TABLE_COPY_CHANGED,
} from "../../server/managed/approval-copy-refusals.mjs";
import { loadChartDefinition } from "../../src/spec/chart-source.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";
import { answers, bytes } from "./brand-public-fixtures.mjs";
import {
  COPY_COLUMNS,
  COPY_ROWS,
  INLINE,
  LINKED,
  LIBRARY_TABLE,
  SMALL_BOARD,
  laterBatch,
  world,
} from "./approval-chart-fixtures.mjs";

test("the linked chart text reads a table", () => {
  assert.equal(
    loadChartDefinition(LINKED).chart.rowsFrom.ref,
    `ws/${LIBRARY_TABLE}`,
  );
});

const WRITES = [
  "publications.nextNumber",
  "publications.insert",
  "proposals.decide",
  "documents.append",
  "documents.createWithRevision",
];
/** Refused before anything was published, and named to a client only when `named`. */
function assertRefused(w, error, { named = false } = {}) {
  assert.ok(
    error instanceof StoreError,
    `${error?.stack}\n${w.calls.join(", ")}`,
  );
  assert.equal(
    error.code,
    "dependency-unpublished",
    `${error.stack}\n${error.cause?.stack}`,
  );
  assert.equal(error.followed, undefined);
  assert.equal(error.reference, named ? `ws/${w.part.id}` : undefined);
  for (const write of WRITES)
    assert.ok(!w.calls.includes(write), w.calls.join(", "));
  for (const body of answers(error, approvalError)) {
    assert.equal(body.code, "conflict");
    assert.equal(JSON.stringify(body).includes(w.part.id), named);
    if (w.own) assert.ok(!JSON.stringify(body).includes(w.own.id));
  }
}
/** The run got past the question to its first write of a publication. */
function assertWent(w, error) {
  assert.notEqual(error?.code, "dependency-unpublished", error?.stack);
  assert.ok(
    WRITES.some((write) => w.calls.includes(write)),
    `${error?.stack}\n${w.calls.join(", ")}`,
  );
}

const WAYS = [
  ["first", "a first Public copy"],
  ["again", "a newer head of a published part"],
  ["head", "a draft in Public"],
];
for (const [way, name] of WAYS) {
  // Dana reads the draft in the Public folder she manages, never Alice's Personal part.
  const named = way === "head";

  test(`${name}: a part whose chart has or reads a table refuses the approval`, async () => {
    for (const chart of [
      { text: INLINE, table: true },
      { text: LINKED },
      { text: LINKED, table: true },
    ]) {
      const w = world(way, { chart });
      const { error } = await w.run();
      assertRefused(w, error, { named });
      if (way === "first") assert.ok(!w.calls.includes("proposals.insert"));
    }
  });

  test(`${name}: a part without a table goes as before`, async () => {
    for (const chart of [null, { text: INLINE }]) {
      const w = world(way, { chart });
      const { error } = await w.run();
      assertWent(w, error);
    }
  });

  test(`${name}: a table that arrives just before the locks is seen`, async () => {
    const w = world(way, { chart: { text: INLINE } });
    w.hooks.locked = (ids) => {
      if (ids.includes(w.own.id)) w.tables.add(w.own.id);
    };
    const { error } = await w.run();
    assertRefused(w, error, { named });
  });
}

test("a copied part with a table of its own refuses the approval; a draft in Public with one is not refused", async () => {
  for (const way of ["first", "again"]) {
    const w = world(way, { ownTable: true });
    const { error } = await w.run();
    assertRefused(w, error);
  }
  const w = world("head", { ownTable: true });
  const { error } = await w.run();
  assertWent(w, error);
});

test("the revision that would go is asked about, not a later save of the chart", async () => {
  for (const way of ["first", "again"]) {
    const later = world(way, { chart: { text: INLINE, later: LINKED } });
    assertWent(later, (await later.run()).error);
    const before = world(way, { chart: { text: LINKED, later: INLINE } });
    assertRefused(before, (await before.run()).error);
  }
  // A draft in Public is published with its charts as last saved.
  const w = world("head", { chart: { text: INLINE, later: LINKED } });
  assertRefused(w, (await w.run()).error, { named: true });
});

test("a board's chart is asked about as it is published: a revision that lands after the request row is not", async () => {
  // The formula job saves a chart without its board's lock (chart-formula-conversion.mjs).
  const late = (shown, later) => {
    const w = world("head", { isBoard: true, chart: { text: shown } });
    w.hooks.proposed = ({ submittedDocumentId }) => {
      if (submittedDocumentId === w.part.id) w.saveChart(later);
    };
    return w;
  };
  const reads = late(LINKED, INLINE);
  assertRefused(reads, (await reads.run()).error, { named: true });
  const plain = late(INLINE, LINKED);
  assertWent(plain, (await plain.run()).error);
});

test("a broken chart a board shows refuses the approval: named to who may read it, neutral otherwise", async () => {
  const run = async (edit, options = {}) => {
    const w = world("head", {
      isBoard: true,
      chart: { text: INLINE },
      ...options,
    });
    edit(w);
    return { w, error: (await w.run()).error };
  };
  const refused = ({ w, error }, sentence) => {
    assert.equal(error?.code, "owned-chart-refused", error?.stack);
    for (const write of ["publications.insert", "proposals.decide"])
      assert.ok(!w.calls.includes(write), w.calls.join(", "));
    for (const body of answers(error, approvalError)) {
      assert.equal(body.code, "conflict");
      assert.equal(body.error, sentence);
    }
  };
  const errors = (w) => {
    w.own.title = "Sales";
    w.facts.revisions[w.own.headRevisionId].valid = false;
  };
  refused(
    await run(errors),
    "This board shows its own chart “Sales”, which has errors. Correct the chart, or take it off the board, then send the board for review again.",
  );
  refused(
    await run((w) => {
      w.own.title = "Sales";
      Object.assign(w.facts.revisions[w.own.headRevisionId], {
        sourceBytes: bytes(`a: ${"[".repeat(300)}${"]".repeat(300)}\n`),
      });
    }),
    "This board shows its own chart “Sales”, which is too large. Make the chart smaller, or take it off the board, then send the board for review again.",
  );
  // `history.read` opens nothing in the Trash, for anyone: no title, and no reason.
  const trashed = await run((w) => {
    w.own.title = "Sales";
    w.own.deletedAt = new Date(NOW).toISOString();
  });
  refused(trashed, OWNED_CHART_REFUSALS["board-chart"]);
  assert.equal(trashed.error.title, undefined);
  assert.equal(trashed.error.reason, undefined);
  // The same broken chart, no longer on the board, is nobody's business here.
  const off = await run((w) => {
    errors(w);
    w.facts.revisions[w.part.headRevisionId].yaml = SMALL_BOARD;
    w.facts.revisions[w.part.headRevisionId].sourceBytes = bytes(SMALL_BOARD);
  });
  assertWent(off.w, off.error);
});

test("the sentence about a board's chart tells a reason only with the title", () => {
  const say = (given) =>
    ownedChartMessage({ refusal: "board-chart", ...given });
  const neutral = OWNED_CHART_REFUSALS["board-chart"];
  assert.equal(say({}), neutral);
  assert.equal(say({ reason: "trashed" }), neutral);
  assert.equal(say({ title: "  ", reason: "invalid" }), neutral);
  assert.equal(say({ title: "a\nb", reason: "invalid" }), neutral);
  assert.match(
    say({ title: "Sales", reason: "trashed" }),
    /“Sales”, which is in the Trash\. Restore the chart,/,
  );
  assert.match(say({ title: "Sales" }), /“Sales”, which cannot be published\./);
  assert.match(
    ownedChartMessage({
      refusal: "board-library-chart",
      title: "Sales",
      reason: "trashed",
    }),
    /^This board shows the library chart “Sales”, which is in the Trash\./,
  );
  assert.equal(
    ownedChartMessage({ refusal: "board-library-chart" }),
    OWNED_CHART_REFUSALS["board-library-chart"],
  );
  // Another refusal never takes a title, and an unknown one has no sentence.
  assert.equal(
    ownedChartMessage({ refusal: "moved-since", title: "Sales" }),
    OWNED_CHART_REFUSALS["moved-since"],
  );
  assert.equal(ownedChartMessage({ refusal: "toString" }), null);
  assert.equal(ownedChartMessage({}), null);
});

test("a library chart drafted in Public is refused when it has or reads a table", async () => {
  const reads = world("head", { isChart: LINKED });
  assertRefused(reads, (await reads.run()).error, { named: true });
  const has = world("head", { isChart: INLINE, ownTable: true });
  assertRefused(has, (await has.run()).error, { named: true });
  const plain = world("head", { isChart: INLINE });
  assertWent(plain, (await plain.run()).error);
});

test("nothing is asked where nothing new would go", async () => {
  // The Public document already holds this head: it was published by itself.
  const held = world("again", {
    chart: { text: LINKED, table: true },
    ownTable: true,
    received: true,
  });
  assertWent(held, (await held.run()).error);
  // The chart is public as it is; only the text around it is new.
  const shown = world("head", { chart: { text: LINKED, published: true } });
  assertWent(shown, (await shown.run()).error);
});

test("for a folder publication the refusal is a plain conflict, which a batch records", async () => {
  for (const given of [
    { chart: { text: LINKED } },
    { chart: { text: INLINE, table: true } },
    { ownTable: true },
  ]) {
    const w = world("again", given);
    const { error } = await w.twin();
    assert.equal(error?.code, "conflict", error?.stack);
    assert.equal(error.reference, undefined);
    for (const write of WRITES)
      assert.ok(!w.calls.includes(write), w.calls.join(", "));
  }
  const w = world("again", { chart: { text: INLINE } });
  assertWent(w, (await w.twin()).error);
});

test("a later folder batch whose document names such a draft in Public records the conflict", async () => {
  for (const chart of [{ text: LINKED }, { text: INLINE, table: true }]) {
    const w = world("head", { chart }),
      batch = laterBatch(w),
      { value, error } = await batch.run();
    assert.equal(
      error,
      undefined,
      `${error?.stack}\n${JSON.stringify(error?.cause)}\n${w.calls.join(", ")}`,
    );
    assert.deepEqual(batch.failures, ["conflict"]);
    assert.equal(value.value.progress.failure.code, "conflict");
    assert.ok(!w.calls.includes("publications.nextNumber"), w.calls.join(", "));
  }
  // Without a table the batch gets to the first publication of the draft and its chart.
  const w = world("head", { chart: { text: INLINE } });
  const { error } = await laterBatch(w).run();
  assert.ok(
    w.calls.includes("publications.nextNumber"),
    `${error?.stack}\n${w.calls.join(", ")}`,
  );
});

test("an approver who may read the part is told which one it is", async () => {
  for (const way of ["first", "again"]) {
    const w = world(way, { ownTable: true, readable: true });
    assertRefused(w, (await w.run()).error, { named: true });
  }
});

// ── DG-593: a chart that reads a table, with the fixed copy of its rows ────

const CHART_CHANGED =
    "The chart has changed since this was sent. Send it again.",
  TABLE_CHANGED =
    "A table behind this request has changed since it was sent. Send it again.",
  GENERAL = answers(new StoreError("conflict"), approvalError)[0].error;
/**
 * The ways a chart goes with an approved request: as the document that was sent, as the chart of a
 * part on each of the three ways a part goes along, and as a library chart that is such a part.
 */
const SENT = [
  ["the chart that was sent", "first", { sends: LINKED }],
  ["a part's first Public copy", "first", { chart: { text: LINKED } }],
  ["a part's newer head", "again", { chart: { text: LINKED } }],
  [
    "a part drafted in Public",
    "first",
    { drafted: true, chart: { text: LINKED } },
  ],
  [
    "a library chart drafted in Public",
    "first",
    { drafted: true, isChart: LINKED },
  ],
];
/** That world with the copy its request was sent with, `over` changing what was taken. */
function sent([, way, given], over = {}) {
  const w = world(way, { ...given, copies: true }),
    chart = w.own ?? (given.sends ? w.whole : w.part);
  const copy = w.copies.add({
    proposalId: w.proposal.id,
    chartId: chart.id,
    chartRevisionId: chart.headRevisionId,
    ...over,
  });
  return { w, chart, copy };
}
const names = ({ copies }) => copies.steps.map(([name]) => name);
const GOES = [
  ...["recheck", "hold", "look"],
  // Once more as it is published, then the guard at the one writer.
  ...["look", "move", "look", "rows", "insert"],
];
/** Refused with `sentence` over HTTP and MCP, no chart or main document published. */
function assertChanged(w, error, sentence, { chart, copy }) {
  assert.equal(error?.code, "conflict", `${error?.stack}\n${w.calls.join()}`);
  assert.ok(!w.calls.includes("publications.insert"), w.calls.join(", "));
  assert.ok(!names(w).includes("drop"), names(w).join());
  // Every copy is still under its request.
  assert.equal(copy.proposalId, w.proposal.id);
  for (const body of answers(error, approvalError)) {
    assert.equal(body.code, "conflict");
    assert.equal(body.error, sentence);
    const all = JSON.stringify(body);
    for (const secret of [
      ...[LIBRARY_TABLE, "Secret table", chart.id, copy.id, w.proposal.id],
      ...[CHART_COPY_CHANGED, TABLE_COPY_CHANGED, String(copy.code)],
      ...COPY_COLUMNS.flatMap(({ key, label }) => [key, label]),
    ])
      assert.ok(!all.includes(secret), `${secret} in ${all}`);
  }
}

for (const way of SENT)
  test(`${way[0]} goes with its rows: asked, held, looked for, moved, then published`, async () => {
    const { w, chart, copy } = sent(way);
    const { value, error } = await w.run();
    assert.deepEqual(
      names(w).slice(0, GOES.length),
      GOES,
      `${error?.stack}\n${w.calls.join(", ")}`,
    );
    const step = (name) => w.copies.steps.find(([found]) => found === name),
      [, published, request] = step("insert");
    assert.deepEqual(step("recheck"), ["recheck", copy.id]);
    assert.deepEqual(step("hold"), ["hold", w.proposal.id]);
    // To the document that is published, under the request its publication names.
    assert.deepEqual(step("move"), ["move", chart.id, published, request]);
    assert.equal(copy.chartId, published);
    assert.equal(copy.proposalId, request);
    if (!way[2].sends) return;
    // What the request took and did not publish goes once, at the very end.
    assert.equal(error, undefined, error?.stack);
    assert.ok(value);
    assert.deepEqual(names(w), [...GOES, "drop"]);
    assert.deepEqual(w.copies.steps.at(-1), ["drop", w.proposal.id]);
    // Nothing about how the copy was taken, or from what, is in the answer.
    const answer = JSON.stringify(value);
    for (const secret of ["taken", LIBRARY_TABLE, "Secret table", copy.id])
      assert.ok(!answer.includes(secret), answer);
  });

test("a table that no longer allows it refuses the approval before anything is written", async () => {
  for (const way of SENT)
    for (const code of [
      ...["copy-missing", "table-gone", "table-in-trash", "table-not-readable"],
      ...["column-internal", "column-gone", "column-whole-table-value"],
      ...["column-changed", "source-left-public"],
      // One this server does not know, and no answer at all.
      ...["something-new", undefined],
    ]) {
      const given = sent(way);
      given.copy.code = code;
      const { error } = await given.w.run();
      assertChanged(
        given.w,
        error,
        code ? TABLE_CHANGED : CHART_CHANGED,
        given,
      );
      for (const write of WRITES)
        assert.ok(!given.w.calls.includes(write), given.w.calls.join(", "));
    }
});

test("a copy of another version of the chart, or without a column it uses, refuses the approval", async () => {
  for (const way of SENT)
    for (const over of [
      { chartRevisionId: LIBRARY_TABLE },
      { columns: COPY_COLUMNS.slice(1) },
      { columns: COPY_COLUMNS.slice(0, 2) },
    ]) {
      const given = sent(way, over);
      const { error } = await given.w.run();
      assertChanged(given.w, error, CHART_CHANGED, given);
      for (const write of WRITES)
        assert.ok(!given.w.calls.includes(write), given.w.calls.join(", "));
    }
});

test("a second copy of the same chart under the request refuses the approval", async () => {
  // Another table or view: all copies of a chart move together, and only one was looked at.
  for (const way of SENT)
    for (const code of [null, "column-internal"]) {
      const given = sent(way);
      given.w.copies.add({
        proposalId: given.w.proposal.id,
        chartId: given.chart.id,
        chartRevisionId: given.chart.headRevisionId,
        code,
      });
      assertChanged(given.w, (await given.w.run()).error, CHART_CHANGED, given);
    }
});

test("what is kept about a copy is missing or not whole: no copy, never an error of the server", async () => {
  for (const taken of [null, {}, "x", [], { chartRevisionId: LIBRARY_TABLE }]) {
    const given = sent(SENT[0]);
    given.copy.taken = taken;
    const { error } = await given.w.run();
    assertChanged(given.w, error, CHART_CHANGED, given);
  }
});

test("a copy that goes or is replaced between the question and the lock refuses the approval", async () => {
  for (const way of SENT) {
    const gone = sent(way);
    gone.w.copies.hooks.hold = () => gone.w.copies.list.splice(0);
    assertChanged(gone.w, (await gone.w.run()).error, CHART_CHANGED, gone);

    const other = sent(way);
    other.w.copies.hooks.hold = () => {
      const [{ id: _id, code: _code, ...copy }] = other.w.copies.list.splice(0);
      other.w.copies.add(copy);
    };
    assertChanged(other.w, (await other.w.run()).error, CHART_CHANGED, other);
  }
});

test("a part whose chart comes to read a table just before the locks needs a copy of that version", async () => {
  for (const [way, given] of [
    ["first", {}],
    ["again", {}],
    ["first", { drafted: true }],
  ]) {
    const w = world(way, {
        ...given,
        // The request took rows for the main document's own chart only.
        shows: [{ text: LINKED }],
        chart: { text: INLINE },
        copies: true,
      }),
      main = w.charts[0].d,
      copy = w.copies.add({
        proposalId: w.proposal.id,
        chartId: main.id,
        chartRevisionId: main.headRevisionId,
      });
    w.hooks.locked = (ids) => {
      if (!ids.includes(w.own.id)) return;
      const r = w.facts.revisions[w.own.headRevisionId];
      Object.assign(r, { yaml: LINKED, sourceBytes: bytes(LINKED) });
    };
    const { error } = await w.run();
    assertChanged(w, error, CHART_CHANGED, { chart: w.own, copy });
  }
});

test("a part with a table of its own is refused as before, whatever the request holds", async () => {
  for (const way of SENT.slice(1)) {
    const { w, chart, copy } = sent(way);
    w.tables.add(chart.id);
    const { error } = await w.run();
    assertRefused(w, error, { named: way[2].drafted === true });
    assert.equal(copy.proposalId, w.proposal.id);
  }
});

test("a request without a copy is refused as before, and nothing is asked or dropped", async () => {
  const w = world("first", { sends: LINKED, copies: true }),
    { error } = await w.run();
  assert.equal(error?.code, "chart-checks-refused", error?.stack);
  assert.deepEqual(
    error.checks.map(({ id }) => id),
    ["reads-table"],
  );
  assert.deepEqual(names(w), ["look"]);
  for (const way of SENT.slice(1)) {
    const part = world(way[1], { ...way[2], copies: true });
    assertRefused(part, (await part.run()).error, {
      named: way[2].drafted === true,
    });
    assert.deepEqual(names(part), []);
  }
});

test("the one writer looks for the copy itself: a move that brought nothing publishes nothing", async () => {
  for (const way of SENT) {
    const { w, copy } = sent(way);
    w.copies.hooks.move = () => {
      copy.proposalId = LIBRARY_TABLE;
    };
    const { error } = await w.run();
    assert.equal(error?.code, "chart-checks-refused", error?.stack);
    assert.deepEqual(
      error.checks.map(({ id }) => id),
      ["reads-table"],
    );
    assert.ok(!w.calls.includes("publications.insert"), w.calls.join(", "));
  }
});

test("the checks read the copied rows; a refusal names no column, and the chart only to who may read it", async () => {
  const title = "Board margins",
    // A number where the chart needs one is a word in every row.
    rows = COPY_ROWS.map(({ cells }) => ({
      cells: { ...cells, on_time: null },
    }));
  for (const way of SENT)
    for (const readable of [false, true]) {
      const { w, chart } = sent([way[0], way[1], { ...way[2], readable }], {
        rows,
      });
      chart.title = title;
      for (const p of Object.values(w.facts.proposals))
        if (p.submittedDocumentId === chart.id)
          p.displayMetadata = { status: "recorded", title };
      const { error } = await w.run();
      assert.equal(error?.code, "chart-checks-refused", error?.stack);
      assert.ok(!w.calls.includes("publications.insert"), w.calls.join(", "));
      // The approver reads what was sent, and a draft in the folder they manage.
      const named = readable || Boolean(way[2].sends ?? way[2].drafted);
      for (const body of answers(error, approvalError)) {
        const all = JSON.stringify(body);
        assert.equal(all.includes(title), named, `${way[0]}: ${all}`);
        for (const secret of [
          ...[LIBRARY_TABLE, "Secret table"],
          ...COPY_COLUMNS.flatMap(({ key, label }) => [key, label]),
        ])
          assert.ok(!all.includes(secret), `${secret} in ${all}`);
      }
    }
});

test("the two sentences: one for each mark, the general one for any other conflict", () => {
  const say = (error) =>
    answers(error, approvalError).map((body) => {
      assert.equal(body.code, "conflict");
      assert.ok(!Object.hasOwn(body, "refusal"), JSON.stringify(body));
      return body.error;
    });
  const marked = (refusal, code = "conflict") =>
    Object.assign(new StoreError(code), { refusal });
  assert.deepEqual(say(marked(CHART_COPY_CHANGED)), [
    CHART_CHANGED,
    CHART_CHANGED,
  ]);
  assert.deepEqual(say(marked(TABLE_COPY_CHANGED)), [
    TABLE_CHANGED,
    TABLE_CHANGED,
  ]);
  for (const error of [
    ...[undefined, null, "", "toString", "column-internal", { a: 1 }].map(
      (mark) => marked(mark),
    ),
    marked(CHART_COPY_CHANGED, "stale-base"),
  ])
    assert.deepEqual(say(error), [GENERAL, GENERAL]);
  assert.notEqual(GENERAL, CHART_CHANGED);
  assert.notEqual(GENERAL, TABLE_CHANGED);
});
