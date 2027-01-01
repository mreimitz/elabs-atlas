/**
 * DG-557: who publishes a whiteboard locks it together with its own charts, in ID order
 * (server/managed/board-locks.mjs), as a save of such a chart does. That the two then do not
 * wait for each other is proved on PostgreSQL in scripts/integration/managed-owned-charts.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test <this file>
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { boardIds, lockWithCharts } from "../../server/managed/board-locks.mjs";
import {
  INLINE,
  SMALL_BOARD,
  boardText,
  laterBatch,
  world,
} from "./approval-chart-fixtures.mjs";

/**
 * Records every lock call of `w`, and which board had its chart locked after it. The facts of
 * this world name every document; the real ones not the charts of a board, which nothing pins.
 */
function watched(w) {
  const { factsLoader } = w.config,
    load = factsLoader.load;
  factsLoader.load = async (tx, asked) => {
    const facts = await load(tx, asked);
    for (const [id, d] of Object.entries(facts.documents))
      if (
        id !== asked.resource.id &&
        facts.documents[d.parentDocumentId]?.kind === "whiteboard"
      )
        delete facts.documents[id];
    return facts;
  };
  const held = new Set(),
    calls = [],
    late = [];
  w.hooks.locked = (ids) => {
    calls.push(ids);
    for (const id of ids) {
      const parent = w.facts.documents[id]?.parentDocumentId ?? null;
      if (parent !== null && held.has(parent) && !held.has(id)) late.push(id);
    }
    for (const id of ids) held.add(id);
  };
  return { calls, late };
}
const together = (calls, ...ids) =>
  calls.some((call) => ids.every((id) => call.includes(id)));

test("one call locks the boards, their charts and the rest in ID order", async () => {
  const owned = { b1: ["a1", "z1"], b2: ["c1"] },
    asked = [],
    tx = { documents: { ownedChartIds: async (id) => owned[id] } };
  const answer = await lockWithCharts(
    tx,
    ["b1", "b2", "b1"],
    ["d9", "b2", "b1", "a1"],
    async (ids) => {
      asked.push(ids);
      return ids;
    },
  );
  assert.deepEqual(asked, [["a1", "b1", "b2", "c1", "d9", "z1"]]);
  assert.equal(answer, asked[0]);
  assert.deepEqual(
    boardIds([
      { id: "w", kind: "whiteboard" },
      { id: "d", kind: "doc" },
      { id: "c", kind: "chart" },
    ]),
    ["w"],
  );
});

test("a board that got or lost a chart before it was locked is a conflict", async () => {
  for (const [before, now] of [
    [["c1"], ["c1", "c2"]],
    [["c1", "c2"], ["c1"]],
    [["c1"], ["c2"]],
  ]) {
    let charts = before;
    const tx = { documents: { ownedChartIds: async () => charts } };
    await assert.rejects(
      lockWithCharts(tx, ["b"], ["b"], async () => {
        charts = now;
      }),
      { code: "conflict" },
    );
  }
});

test("an approval locks the board's charts with the board, and stops when there is another", async () => {
  const board = ({ charts }) => boardText(charts[0].id);
  const w = world("first", { shows: [{ text: INLINE }], board }),
    { calls, late } = watched(w);
  await w.run();
  assert.ok(together(calls, w.whole.id, w.charts[0].d.id));
  assert.deepEqual(late, []);

  const changed = world("first", { shows: [{ text: INLINE }], board });
  changed.hooks.locked = () => {
    const id = randomUUID();
    changed.facts.documents[id] = { ...changed.charts[0].d, id };
    changed.hooks.locked = () => {};
  };
  const { error } = await changed.run();
  assert.equal(error?.code, "conflict");
  assert.ok(!changed.calls.includes("proposals.decide"));
  assert.ok(!changed.calls.includes("publications.insert"));
});

test("a board published along is locked with its charts", async () => {
  for (const way of ["head", "first", "again"]) {
    const w = world(way, { isBoard: true, chart: { text: INLINE } }),
      { calls, late } = watched(w);
    await w.run();
    assert.ok(together(calls, w.part.id, w.own.id), way);
    assert.deepEqual(late, [], way);
  }
});

test("a board saved in Public is locked with its charts from the first lock on", async () => {
  const w = world("head", {
      shows: [{ text: INLINE }],
      board: ({ charts }) => boardText(charts[0].id),
    }),
    { calls, late } = watched(w);
  await w.run();
  assert.ok(together(calls, w.whole.id, w.charts[0].d.id));
  assert.deepEqual(late, []);
});

test("a batch of a folder publication locks a board's charts with the board", async () => {
  const w = world("head"),
    batch = laterBatch(w),
    chart = {
      ...w.part,
      id: randomUUID(),
      kind: "chart",
      parentDocumentId: batch.source.id,
    };
  w.facts.documents[chart.id] = chart;
  batch.source.kind = "whiteboard";
  batch.pub.items[0].kind = "whiteboard";
  Object.assign(w.facts.revisions[batch.source.headRevisionId], {
    yaml: SMALL_BOARD,
    dependencies: [],
  });
  const { calls, late } = watched(w);
  await batch.run();
  assert.ok(together(calls, batch.source.id, chart.id));
  assert.deepEqual(late, []);
});
