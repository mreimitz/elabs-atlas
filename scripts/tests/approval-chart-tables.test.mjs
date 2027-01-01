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
import { loadChartDefinition } from "../../src/spec/chart-source.mjs";
import { NOW } from "./managed-policy-fixtures.mjs";
import { answers, bytes } from "./brand-public-fixtures.mjs";
import {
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
