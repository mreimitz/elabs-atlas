// DG-585 (row move): a change row may carry `after`, a row id or null, and
// the row then goes right after that row (null: first) in the table's own
// order. These are the pure parts: the change body and the positions
// `movePositions` works out, over a fake connection. The database proof
// (order, versions, the @position change, 409, another table's row, a
// reader, own rows only) is scripts/integration/managed-table-rows-api.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import {
  TableRowsError,
  movePositions,
} from "../../server/managed/table-rows.mjs";
import { BODIES } from "../../server/managed/routes/table-rows.mjs";

const STORE = "00000000-0000-4000-8000-0000000000a1";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = ID(1);
const B = ID(2);
const C = ID(3);
const D = ID(4);

const refusedBody = (error) =>
  (error.status === 400 && error.code === "invalid-request") ||
  (error instanceof TableRowsError && error.code === "invalid-input");

// Revert note: fails without the `after` branch of BODIES.change
// (server/managed/routes/table-rows.mjs): `after` was not an allowed key and
// `cells` was required.
test("the change body takes after: a row id or null, with or without cells", () => {
  assert.deepEqual(
    BODIES.change({ rows: [{ rowId: A, version: 2, after: null }] }),
    {
      dryRun: false,
      confirm: false,
      rows: [{ rowId: A, version: 2, after: null }],
    },
  );
  assert.deepEqual(
    BODIES.change({ rows: [{ rowId: A, version: 2, after: B }] }),
    {
      dryRun: false,
      confirm: false,
      rows: [{ rowId: A, version: 2, after: B }],
    },
  );
  assert.deepEqual(
    BODIES.change({
      rows: [{ rowId: A, version: 2, cells: { name: "Bea" }, after: B }],
      dryRun: true,
    }),
    {
      dryRun: true,
      confirm: false,
      rows: [{ rowId: A, version: 2, cells: { name: "Bea" }, after: B }],
    },
  );
  // A plain cell change is unchanged: no `after` key appears.
  assert.deepEqual(
    BODIES.change({ rows: [{ rowId: A, version: 2, cells: {} }] }),
    {
      dryRun: false,
      confirm: false,
      rows: [{ rowId: A, version: 2, cells: {} }],
    },
  );
});

// Revert note: a guard, not a fail-without-fix test: the base refused every
// `after`, so it passes there too. It fails when BODIES.change
// (routes/table-rows.mjs) takes `after` without its two checks (a row needs
// cells or after; after is never the row itself).
test("the change body refuses a row with neither cells nor after, after itself, and a malformed after", () => {
  for (const body of [
    { rows: [{ rowId: A, version: 2 }] },
    { rows: [{ rowId: A, version: 2, after: A }] },
    { rows: [{ rowId: A, version: 2, after: "not-a-row" }] },
    { rows: [{ rowId: A, version: 2, after: 3 }] },
    { rows: [{ rowId: A, version: 2, after: "" }] },
    { rows: [{ rowId: A, after: B }] },
    { rows: [{ rowId: A, version: 2, position: "1" }] },
  ])
    assert.throws(() => BODIES.change(body), refusedBody, JSON.stringify(body));
});

// Revert note: fails without the lowercasing in the route's rowId
// (server/managed/routes/table-rows.mjs): the ids come back as sent, and one
// row named in two spellings passes the one-row-once check.
test("ids in a change body come back lowercased; one row in two spellings is refused", () => {
  const E = "00000000-0000-4000-8000-0000000000ab";
  const F = "00000000-0000-4000-8000-0000000000cd";
  assert.deepEqual(
    BODIES.change({
      rows: [{ rowId: E.toUpperCase(), version: 2, after: F.toUpperCase() }],
    }),
    {
      dryRun: false,
      confirm: false,
      rows: [{ rowId: E, version: 2, after: F }],
    },
  );
  for (const body of [
    { rows: [{ rowId: E.toUpperCase(), version: 2, after: E }] },
    {
      rows: [
        { rowId: E, version: 2, after: null },
        { rowId: E.toUpperCase(), version: 2, after: F },
      ],
    },
  ])
    assert.throws(() => BODIES.change(body), refusedBody, JSON.stringify(body));
});

/**
 * A fake connection over `rows` [{ id, position, private? }]: the store
 * lock, the moved row's predecessor, the anchors' read and the next-position
 * read, as movePositions sends them. `sent` keeps each statement's text.
 */
function fakeStore(rows) {
  const sent = [];
  const cmp = (a, b) => Number(a) - Number(b);
  const ordered = () =>
    [...rows].sort(
      (x, y) => cmp(x.position, y.position) || x.id.localeCompare(y.id),
    );
  return {
    sent,
    query: async (text, values) => {
      sent.push(text);
      if (/FOR NO KEY UPDATE/.test(text)) return { rows: [{ id: values[0] }] };
      if (/AS before/.test(text)) {
        const all = ordered();
        const at = all.findIndex((r) => r.id === values[1]);
        if (at < 0 || all[at].private) return { rows: [] };
        return { rows: [{ before: at === 0 ? null : all[at - 1].id }] };
      }
      if (/r\.position::text AS position .*NOT r\.private_answer/.test(text))
        return {
          rows: rows
            .filter((r) => values[1].includes(r.id) && !r.private)
            .map((r) => ({ id: r.id, position: r.position })),
        };
      if (/LIMIT 1/.test(text)) {
        const skip = values[1];
        const low = values[2];
        const next = ordered().find(
          (r) =>
            !skip.includes(r.id) &&
            (low === undefined || cmp(r.position, low) > 0),
        );
        return { rows: next ? [{ position: next.position }] : [] };
      }
      throw new Error(`unexpected statement: ${text}`);
    },
  };
}

// Revert note: fails without movePositions (server/managed/table-rows.mjs).
test("a moved row goes right after its anchor, or first; the store is locked before any position is read", async () => {
  const rows = [
    { id: A, position: "1" },
    { id: B, position: "2" },
    { id: C, position: "3" },
  ];
  const db = fakeStore(rows);
  const first = await movePositions(db, {
    storeId: STORE,
    moves: [{ id: C, after: null }],
  });
  assert.equal(first.get(C), "0");
  assert.match(db.sent[0], /FROM table_stores .*FOR NO KEY UPDATE/);
  const between = await movePositions(fakeStore(rows), {
    storeId: STORE,
    moves: [{ id: C, after: A }],
  });
  assert.equal(between.get(C), "1.5");
  const last = await movePositions(fakeStore(rows), {
    storeId: STORE,
    moves: [{ id: A, after: C }],
  });
  assert.equal(last.get(A), "4");
  // A private form answer counts as a neighbour: the moved row stays
  // before it, never jumps over it.
  const hidden = await movePositions(
    fakeStore([...rows, { id: D, position: "1.2", private: true }]),
    { storeId: STORE, moves: [{ id: C, after: A }] },
  );
  assert.equal(hidden.get(C), "1.1");
});

// Revert note: fails without the `moved` bookkeeping in movePositions
// (table-rows.mjs): a later move would read an earlier moved row's old
// position.
test("moves of one call apply in order, each seeing the ones before it", async () => {
  const db = fakeStore([
    { id: A, position: "1" },
    { id: B, position: "2" },
    { id: C, position: "3" },
  ]);
  // C to the top (0), then A right after C: between 0 and B's 2.
  const moved = await movePositions(db, {
    storeId: STORE,
    moves: [
      { id: C, after: null },
      { id: A, after: C },
    ],
  });
  assert.equal(moved.get(C), "0");
  assert.equal(moved.get(A), "1");
});

// Revert note: fails without the anchor checks in movePositions
// (table-rows.mjs): a missing or private anchor would place the row first.
test("an anchor that is the row itself, missing, or a private form answer is invalid-input, the same for hidden and missing", async () => {
  const rows = [
    { id: A, position: "1" },
    { id: B, position: "2", private: true },
  ];
  const reasons = [];
  for (const moves of [
    [{ id: A, after: A }],
    [{ id: A, after: B }],
    [{ id: A, after: C }],
  ])
    await assert.rejects(
      movePositions(fakeStore(rows), { storeId: STORE, moves }),
      (error) => {
        assert.ok(error instanceof TableRowsError);
        assert.equal(error.code, "invalid-input");
        reasons.push(error.details.reason);
        return true;
      },
    );
  assert.deepEqual(reasons, ["after", "after", "after"]);
});

// Revert note: fails without the in-place check in movePositions
// (server/managed/table-rows.mjs): a row already right after its anchor, or
// already first, would get a new position and so a new version.
test("a move onto the row's own spot maps to null; a private answer in between makes it a real move", async () => {
  const rows = [
    { id: A, position: "1" },
    { id: B, position: "2" },
    { id: C, position: "3" },
  ];
  const after = await movePositions(fakeStore(rows), {
    storeId: STORE,
    moves: [{ id: B, after: A }],
  });
  assert.deepEqual([...after], [[B, null]]);
  const first = await movePositions(fakeStore(rows), {
    storeId: STORE,
    moves: [{ id: A, after: null }],
  });
  assert.deepEqual([...first], [[A, null]]);
  // A row that stays does not hold back the next move of the call.
  const both = await movePositions(fakeStore(rows), {
    storeId: STORE,
    moves: [
      { id: B, after: A },
      { id: C, after: null },
    ],
  });
  assert.equal(both.get(B), null);
  assert.equal(both.get(C), "0");
  // Every row counts as the predecessor, a private form answer too: the row
  // goes before the answer, as any move after A does.
  const answered = await movePositions(
    fakeStore([...rows, { id: D, position: "1.5", private: true }]),
    { storeId: STORE, moves: [{ id: B, after: A }] },
  );
  assert.equal(answered.get(B), "1.25");
});
