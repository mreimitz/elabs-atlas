// DG-594: the pure parts of a row's history and restore: walking the change
// log back to a moment, the plan a restore writes, what a history shows, and
// the routes' input and failure mapping. The database proof is
// scripts/integration/managed-table-history.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  createTableHistoryServices,
  restorePlan,
  rowsThen,
  shownChange,
} from "../../server/managed/table-history.mjs";
// The exports added by the history polish (DG-594) are read through the
// namespace, so this file still loads where they are missing and their tests
// fail on an assertion.
import * as history from "../../server/managed/table-history.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { configInput } from "./helpers/identity-harness.mjs";
import {
  changesQuery,
  restoreBody,
  tableHistoryAdapter,
  tableHistoryError,
  tableHistoryRoutes,
} from "../../server/managed/routes/table-history.mjs";
// The undelete of rows by id is read through the namespace too, so its
// revert fails these tests on an assertion, not the file on an import.
import { createTableLiveServices } from "../../server/managed/table-live-services.mjs";
import * as historyRoutes from "../../server/managed/routes/table-history.mjs";
import {
  TABLE_LIMIT_DEFAULTS,
  TableRowsError,
} from "../../server/managed/table-rows.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const D = "00000000-0000-4000-8000-00000000000d";
const uuidOf = (n) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

test("rowsThen walks the log back: changes, adds and deletes undone", () => {
  const current = new Map([
    [A, { cells: { name: "Bea", size: 3 }, position: "2" }],
    [B, { cells: { name: "new" }, position: "3" }],
  ]);
  // Newest first: B added, C deleted, A's size set, then A renamed and moved.
  const log = [
    { row_id: B, before: null, after: { name: "new", "@position": "3" } },
    {
      row_id: C,
      before: { name: "gone", "@position": "4" },
      after: null,
    },
    { row_id: A, before: { size: null }, after: { size: 3 } },
    {
      row_id: A,
      before: { name: "Ada", "@position": "1" },
      after: { name: "Bea", "@position": "2" },
    },
  ];
  const then = rowsThen(log, current);
  assert.deepEqual(then.get(A), {
    exists: true,
    cells: { name: "Ada", "@position": "1" },
  });
  assert.deepEqual(then.get(B), { exists: false, cells: {} });
  assert.deepEqual(then.get(C), {
    exists: true,
    cells: { name: "gone", "@position": "4" },
  });
});

test("restorePlan changes exactly the rows that differ, never a private answer", () => {
  const current = new Map([
    [A, { cells: { name: "Bea" }, position: "2", version: 4 }],
    [B, { cells: { name: "new" }, position: "3", version: 1 }],
    [C, { cells: { name: "same" }, position: "5", version: 7 }],
    [D, { cells: { secret: "x" }, position: "6", version: 1, private: true }],
  ]);
  const then = new Map([
    [
      A,
      { exists: true, cells: { name: "Ada", old: "kept", "@position": "1" } },
    ],
    [B, { exists: false, cells: {} }],
    // Changed and changed back: nothing to do.
    [C, { exists: true, cells: { name: "same", "@position": "5" } }],
    [D, { exists: false, cells: {} }],
    [
      "00000000-0000-4000-8000-0000000000ee",
      { exists: true, cells: { name: "back", old: "x", "@position": "9" } },
    ],
  ]);
  const plan = restorePlan({
    ids: [A, B, C, D, "00000000-0000-4000-8000-0000000000ee"],
    current,
    then,
    keys: ["name"],
  });
  assert.deepEqual(plan.change, [
    { id: A, version: 4, cells: { name: "Ada" }, position: "1" },
  ]);
  assert.deepEqual(plan.remove, [{ id: B, version: 1 }]);
  // A removed column's cell ("old") never comes back.
  assert.deepEqual(plan.add, [
    {
      id: "00000000-0000-4000-8000-0000000000ee",
      position: "9",
      cells: { name: "back" },
    },
  ]);
  assert.deepEqual(
    plan.list.map((r) => [r.rowId, r.action]),
    [
      [A, "change"],
      [B, "delete"],
      ["00000000-0000-4000-8000-0000000000ee", "add"],
    ],
  );
  assert.deepEqual(plan.list[0].cells, { name: { now: "Bea", then: "Ada" } });
  assert.deepEqual(plan.list[0].position, { now: "2", then: "1" });
});

test("a private answer deleted since stays deleted: never listed or added back", () => {
  const E = "00000000-0000-4000-8000-0000000000ee";
  // Newest first: the private answer D deleted, A renamed; then the private
  // answer E's add and its rename (it exists now, so it is skipped anyway).
  const log = [
    {
      row_id: D,
      before: { name: "SECRET", "@position": "6", "@private": true },
      after: null,
    },
    { row_id: A, before: { name: "Ada" }, after: { name: "Bea" } },
    { row_id: E, before: null, after: { name: "x", "@private": true } },
  ];
  const current = new Map([
    [A, { cells: { name: "Bea" }, position: "2", version: 2 }],
  ]);
  const then = rowsThen(log, current);
  assert.equal(then.get(D).exists, true);
  // The mark on the deleted row's state then is enough: it never comes back
  // and is never listed.
  const alone = restorePlan({ ids: [D, A], current, then, keys: ["name"] });
  assert.deepEqual(alone.add, [], "a private answer is never added back");
  assert.deepEqual(
    alone.list.map((r) => [r.rowId, r.action]),
    [[A, "change"]],
  );
  // The rows a log marks private, on either side of any change.
  assert.equal(typeof history.privateRows, "function", "privateRows exported");
  assert.equal(history.PRIVATE_KEY, "@private");
  assert.deepEqual([...history.privateRows(log)].sort(), [D, E]);
  // A row marked only on another change (its state then carries no mark):
  // still left alone through privateIds.
  const unmarkedThen = new Map(then);
  unmarkedThen.set(D, { exists: true, cells: { name: "SECRET" } });
  const byIds = restorePlan({
    ids: [D, A],
    current,
    then: unmarkedThen,
    keys: ["name"],
    privateIds: history.privateRows(log),
  });
  assert.deepEqual(byIds.add, []);
  assert.deepEqual(
    byIds.list.map((r) => [r.rowId, r.action]),
    [[A, "change"]],
  );
  // A deleted row without the mark comes back, as before.
  const plainLog = [
    { row_id: C, before: { name: "c", "@position": "4" }, after: null },
  ];
  const back = restorePlan({
    ids: [C],
    current: new Map(),
    then: rowsThen(plainLog, new Map()),
    keys: ["name"],
    privateIds: history.privateRows(plainLog),
  });
  assert.deepEqual(back.add, [{ id: C, position: "4", cells: { name: "c" } }]);
});

test("restorePlan for one cell leaves the position and other cells alone", () => {
  const current = new Map([
    [A, { cells: { name: "Bea", size: 3 }, position: "2", version: 2 }],
  ]);
  const then = new Map([
    [A, { exists: true, cells: { name: "Ada", "@position": "1" } }],
  ]);
  const plan = restorePlan({
    ids: [A],
    current,
    then,
    keys: ["name"],
    position: false,
  });
  assert.deepEqual(plan.change, [
    { id: A, version: 2, cells: { name: "Ada" } },
  ]);
  assert.equal(plan.list[0].position, undefined);
  // A cell empty then is emptied.
  const emptied = restorePlan({
    ids: [A],
    current,
    then,
    keys: ["size"],
    position: false,
  });
  assert.deepEqual(emptied.change, [
    { id: A, version: 2, cells: { size: null } },
  ]);
});

test("shownChange shows only the visible columns, the position apart", () => {
  const row = {
    seq: "7",
    at: "2026-12-18T10:00:00.000Z",
    actor: "u1",
    via: "form",
    before: { name: "Ada", hidden: "secret", "@position": "1" },
    after: { name: "Bea", hidden: null, "@position": "2" },
  };
  assert.deepEqual(shownChange(row, ["name"]), {
    seq: 7,
    at: "2026-12-18T10:00:00.000Z",
    actor: "u1",
    via: "form",
    kind: "change",
    before: { name: "Ada" },
    after: { name: "Bea" },
    position: { before: "1", after: "2" },
  });
  const removed = shownChange(
    { ...row, before: { hidden: "secret" }, after: { hidden: null } },
    ["name"],
  );
  assert.deepEqual([removed.before, removed.after], [{}, {}]);
  const added = shownChange(
    { ...row, before: null, after: { name: "Ada", "@position": "1" } },
    ["name"],
  );
  assert.equal(added.kind, "add");
  assert.equal(added.before, null);
  assert.equal(added.position, undefined);
});

test("restoreBody takes exactly one target and the scope's ids", () => {
  assert.deepEqual(restoreBody({ scope: "table", at: "2026-12-18T10:00Z" }), {
    scope: "table",
    at: "2026-12-18T10:00Z",
    dryRun: false,
  });
  assert.deepEqual(
    restoreBody({ scope: "cell", rowId: A, key: "name", seq: 3, dryRun: true }),
    { scope: "cell", rowId: A, key: "name", seq: 3, dryRun: true },
  );
  for (const body of [
    null,
    [],
    { scope: "table" },
    { scope: "table", seq: 1, at: "2026-12-18T10:00Z" },
    { scope: "row", at: "2026-12-18T10:00Z", rowId: A },
    { scope: "row", seq: 1 },
    { scope: "cell", rowId: A, seq: 1 },
    { scope: "table", rowId: A, seq: 1 },
    { scope: "cell", rowId: "x", key: "name", seq: 1 },
    { scope: "cell", rowId: A, key: "1bad", seq: 1 },
    { scope: "table", seq: -1 },
    { scope: "table", seq: 1.5 },
    { scope: "table", seq: 1, basedOn: "2" },
    { scope: "table", seq: 1, dryRun: "yes" },
    { scope: "table", seq: 1, extra: true },
    { scope: "everything", seq: 1 },
  ])
    assert.throws(
      () => restoreBody(body),
      { status: 400 },
      JSON.stringify(body),
    );
});

test("changesQuery pages at most 100 changes", () => {
  assert.deepEqual(changesQuery("/x"), {});
  assert.deepEqual(changesQuery("/x?before=12&limit=100"), {
    before: 12,
    limit: 100,
  });
  for (const target of [
    "/x?limit=101",
    "/x?limit=0",
    "/x?before=-1",
    "/x?before=1&before=2",
    "/x?other=1",
  ])
    assert.throws(() => changesQuery(target), { status: 400 }, target);
});

test("tableHistoryError maps restore refusals to existing contract codes", () => {
  assert.deepEqual(
    pick(tableHistoryError(new TableRowsError("restore-too-old"))),
    [409, "conflict"],
  );
  assert.deepEqual(
    pick(tableHistoryError(new TableRowsError("row-absent-then"))),
    [409, "conflict"],
  );
  const capacity = tableHistoryError(
    new TableRowsError("capacity-exceeded", {
      limit: "rowsPerRestore",
      max: 5000,
    }),
  );
  assert.deepEqual(pick(capacity), [429, "capacity-exceeded"]);
  assert.deepEqual(capacity.details, { limit: "rowsPerRestore", max: 5000 });
  assert.deepEqual(
    pick(tableHistoryError(new TableRowsError("cell-changed", { rows: [] }))),
    [409, "cell-changed"],
  );
  assert.deepEqual(pick(tableHistoryError(new StoreError("forbidden"))), [
    403,
    "forbidden",
  ]);
});

test("the adapter needs every service and the routes are the contract's", () => {
  assert.throws(() => tableHistoryAdapter({ tableHistory: { changes() {} } }));
  // DG-585: the deleted rows and the undelete are services of their own.
  // Revert: without deletedRows or undelete in ADAPTER_METHODS the adapter
  // missing it is built and its line fails.
  assert.throws(() =>
    tableHistoryAdapter({
      tableHistory: {
        changes: async (x) => x,
        restore: async (x) => x,
        undelete: async (x) => x,
      },
    }),
  );
  assert.throws(() =>
    tableHistoryAdapter({
      tableHistory: {
        changes: async (x) => x,
        restore: async (x) => x,
        deletedRows: async (x) => x,
      },
    }),
  );
  const adapter = tableHistoryAdapter({
    tableHistory: {
      changes: async (x) => x,
      restore: async (x) => x,
      deletedRows: async (x) => x,
      undelete: async (x) => x,
    },
  });
  assert.deepEqual(Object.keys(adapter), [
    "changes",
    "restore",
    "deletedRows",
    "undelete",
  ]);
  assert.deepEqual(
    tableHistoryRoutes.map((r) => [r.name, r.method, r.path]),
    [
      [
        "table-row-changes",
        "GET",
        "/api/v1/tables/{tableId}/rows/{rowId}/changes",
      ],
      ["table-deleted-rows", "GET", "/api/v1/tables/{tableId}/rows/deleted"],
      ["table-restore", "POST", "/api/v1/tables/{tableId}/restore"],
      ["table-rows-undelete", "POST", "/api/v1/tables/{tableId}/rows/undelete"],
    ],
  );
});

// DG-585: `GET /tables/{id}/rows/deleted` is its own route among all the
// managed routes (no `{rowId}` template takes it), takes the changes route's
// query and maps the service's refusals as a history does (a deleted row
// someone else added, under rows.own, 403). The answer, rights and no-store
// over HTTP: scripts/integration/managed-table-history.test.mjs.
test("the deleted rows route is matched, parsed and mapped as the changes route", () => {
  const table = "00000000-0000-4000-8000-0000000000f1";
  const found = managedRoute(`/api/v1/tables/${table}/rows/deleted`, "GET");
  assert.equal(found?.name, "table-deleted-rows");
  assert.equal(
    managedRoute(`/api/v1/tables/${table}/rows/deleted`, "POST"),
    undefined,
  );
  // The query is the changes route's: before and limit, at most 100.
  assert.deepEqual(changesQuery("/x?before=7&limit=2"), {
    before: 7,
    limit: 2,
  });
  assert.throws(() => changesQuery("/x?limit=101"), { status: 400 });
  assert.deepEqual(pick(tableHistoryError(new StoreError("not-found"))), [
    404,
    "not-found",
  ]);
  assert.deepEqual(
    pick(tableHistoryError(new TableRowsError("not-own-row", { rows: 1 }))),
    [403, "forbidden"],
  );
});

// The undelete of rows by id. Revert notes: each test below fails on its
// first assertion when its export is removed (they are read through the
// namespaces); undeleteRefusal's cases fail one by one when a branch is
// dropped (a private live row answering "live" tells a private answer apart
// from a missing row; an unplaced or private delete answering null would
// bring it back). The database proof (same ids, a comment kept, rights
// before limits and reasons) is scripts/integration/managed-table-history.test.mjs.
test("undeleteRefusal: live, expired, unknown, and a private answer never told apart", () => {
  const refusal = history.undeleteRefusal;
  assert.equal(typeof refusal, "function", "undeleteRefusal exported");
  const kept = { deleted: true, private: false, placed: true, kept: true };
  assert.equal(refusal({ live: null, last: kept }), null, "a kept delete");
  assert.equal(refusal({ live: { id: A }, last: kept }), "live");
  // A private answer reads as a row that is not there, live or deleted.
  assert.equal(
    refusal({ live: { id: A, private: true }, last: kept }),
    "unknown",
  );
  assert.equal(
    refusal({ live: null, last: { ...kept, private: true } }),
    "unknown",
  );
  assert.equal(refusal({ live: null, last: null }), "unknown", "never here");
  assert.equal(
    refusal({ live: null, last: { ...kept, deleted: false } }),
    "unknown",
    "its last change is no delete",
  );
  assert.equal(
    refusal({ live: null, last: { ...kept, placed: false } }),
    "unknown",
    "a delete without a recorded place cannot put the row back",
  );
  assert.equal(
    refusal({ live: null, last: { ...kept, kept: false } }),
    "expired",
  );
  // Unknown wins over expired: an old private delete says nothing more.
  assert.equal(
    refusal({ live: null, last: { ...kept, kept: false, private: true } }),
    "unknown",
  );
});

test("undeleteIds: 1 to the call's rows, lower-case UUIDs, no duplicate", () => {
  const ids = history.undeleteIds;
  assert.equal(typeof ids, "function", "undeleteIds exported");
  assert.deepEqual(ids([A, B]), [A, B]);
  for (const bad of [[], "x", [A, A], [A.toUpperCase()], ["not-a-uuid"], null])
    assert.throws(
      () => ids(bad),
      (error) =>
        error instanceof TableRowsError && error.code === "invalid-input",
      JSON.stringify(bad),
    );
  assert.throws(() => ids(Array.from({ length: 501 }, (_, i) => uuidOf(i))));
  assert.equal(
    ids(Array.from({ length: 500 }, (_, i) => uuidOf(i))).length,
    500,
  );
});

test("undeleteBody takes ids and dryRun only", () => {
  const body = historyRoutes.undeleteBody;
  assert.equal(typeof body, "function", "undeleteBody exported");
  assert.deepEqual(body({ ids: [B] }), {
    ids: [B],
    dryRun: false,
  });
  assert.deepEqual(body({ ids: [A], dryRun: true }), {
    ids: [A],
    dryRun: true,
  });
  for (const bad of [
    null,
    [],
    {},
    { ids: [] },
    { ids: [A, A] },
    { ids: ["x"] },
    { ids: [A.toUpperCase()] },
    { ids: [A], dryRun: "yes" },
    { ids: [A], rows: [] },
    { ids: Array.from({ length: 501 }, (_, i) => uuidOf(i)) },
  ])
    assert.throws(
      () => body(bad),
      (error) => error?.status === 400 && error?.code === "invalid-request",
      JSON.stringify(bad),
    );
});

test("tableHistoryError: not-deleted is 409 with each refused row's reason only", () => {
  const error = tableHistoryError(
    new TableRowsError("not-deleted", {
      rows: [
        { rowId: A, reason: "live", cells: { secret: 1 } },
        { rowId: B, reason: "expired" },
      ],
    }),
  );
  assert.deepEqual(pick(error), [409, "not-deleted"]);
  assert.deepEqual(error.details, {
    rows: [
      { rowId: A, reason: "live" },
      { rowId: B, reason: "expired" },
    ],
  });
});

// The restore limits are operator settings read as the other table limits:
// environment, then configuration, then composition, then the history
// services. None set keeps the defaults (50,000 changes, 5,000 rows,
// 100,000,000 bytes).
test("ATLAS_TABLE_*_PER_RESTORE reach the history services through config and composition", async () => {
  assert.equal(TABLE_LIMIT_DEFAULTS.changesPerRestore, 50_000);
  assert.equal(TABLE_LIMIT_DEFAULTS.rowsPerRestore, 5_000);
  assert.equal(TABLE_LIMIT_DEFAULTS.bytesPerRestore, 100_000_000);
  const composedWith = async (env) => {
    const { tableLimits } = loadManagedConfig(env, {
      requireDist: false,
    }).services;
    let given = null;
    const composed = composeManagedServices({
      services: {
        identity: configInput,
        cursorKeys: `k1:${"A".repeat(43)}`,
        ...(tableLimits ? { tableLimits } : {}),
      },
      clock: () => Date.parse("2026-12-19T12:00:00Z"),
      logger: () => {},
      seams: {
        store: {
          ready: async () => true,
          read: async () => ({ rows: [] }),
          transaction: async () => ({ rows: [] }),
          close: async () => {},
        },
        createTableHistoryServices: (config) => {
          given = config;
          return createTableHistoryServices(config);
        },
      },
    });
    await composed.close();
    assert.ok(given, "composition built the history services");
    return given.tableLimits;
  };
  const set = await composedWith({
    ATLAS_TABLE_CHANGES_PER_RESTORE: "7",
    ATLAS_TABLE_ROWS_PER_RESTORE: "8",
    ATLAS_TABLE_BYTES_PER_RESTORE: "9",
  });
  assert.equal(set.changesPerRestore, 7);
  assert.equal(set.rowsPerRestore, 8);
  assert.equal(set.bytesPerRestore, 9);
  assert.equal(set.rowsPerTable, TABLE_LIMIT_DEFAULTS.rowsPerTable);
  assert.deepEqual(history.RESTORE_LIMIT_NAMES, [
    "changesPerRestore",
    "rowsPerRestore",
    "bytesPerRestore",
  ]);
  // None set: composition passes none, the services keep the defaults.
  assert.equal(await composedWith({}), undefined);
  // A malformed one stops the start; a set without a restore limit is refused.
  assert.throws(
    () =>
      loadManagedConfig(
        { ATLAS_TABLE_BYTES_PER_RESTORE: "1e6" },
        { requireDist: false },
      ),
    /ATLAS_TABLE_BYTES_PER_RESTORE/,
  );
  const { bytesPerRestore: _dropped, ...partial } = TABLE_LIMIT_DEFAULTS;
  assert.throws(
    () =>
      createTableHistoryServices({
        context: { settings: { tenantId: A } },
        tableLimits: partial,
      }),
    /bytesPerRestore/,
  );
});

// The change at a moment is looked for only among the last
// `changesPerRestore` + 1 changes: a range of change numbers on the log's
// primary key, never the store's whole log.
test("a restore to a moment reads only change numbers changeSeq - changesPerRestore to changeSeq", async () => {
  assert.equal(
    typeof history.restoreTarget,
    "function",
    "restoreTarget exported",
  );
  const asked = [];
  const tx = {
    query: async (text, values) => {
      asked.push({ text, values });
      return { rows: [{ too_old: false, future: false, next: "9950" }] };
    },
  };
  const at = "2026-12-18T12:00:00Z";
  const seq = await history.restoreTarget(tx, {
    store: A,
    changeSeq: 10_000,
    to: { at },
    changesPerRestore: 100,
  });
  assert.equal(seq, 9949, "the state right before the first change after it");
  assert.equal(asked.length, 1);
  const { text, values } = asked[0];
  const bound = text.match(
    /\bseq >= \$(\d+)::bigint AND seq <= \$(\d+)::bigint\b/,
  );
  assert.ok(bound, `the moment query bounds the change number: ${text}`);
  assert.match(text, /WHERE store_id=\$1::uuid AND seq >= /);
  assert.match(text, /ORDER BY seq LIMIT 1/);
  assert.equal(values[0], A);
  assert.equal(values[Number(bound[1]) - 1], 9_900);
  assert.equal(values[Number(bound[2]) - 1], 10_000);
  // A short log: the range starts at the first change.
  asked.length = 0;
  await history.restoreTarget(tx, {
    store: A,
    changeSeq: 40,
    to: { at },
    changesPerRestore: 100,
  });
  assert.equal(asked[0].values[Number(bound[1]) - 1], 1);
  assert.equal(asked[0].values[Number(bound[2]) - 1], 40);
  // No change after the moment among them: the state now.
  const none = {
    query: async () => ({
      rows: [{ too_old: false, future: false, next: null }],
    }),
  };
  assert.equal(
    await history.restoreTarget(none, {
      store: A,
      changeSeq: 40,
      to: { at },
      changesPerRestore: 100,
    }),
    40,
  );
});

// DG-585: a row restore of a present private answer and of a row never seen
// end the same way, after the same reads, so neither its answer nor its path
// tells them apart.
test("a row restore of a present private answer reads as much as one of a row never seen", async () => {
  assert.equal(typeof history.restoreRow, "function", "restoreRow exported");
  const run = async (scope, row, seen = { since: 0, private: false }) => {
    const asked = [];
    const tx = {
      query: async (text) => {
        asked.push(text);
        return { rows: [seen] };
      },
    };
    let error = null;
    let answer = null;
    try {
      answer = await history.restoreRow(tx, {
        store: A,
        rowId: B,
        seq: 5,
        scope,
        row,
      });
    } catch (e) {
      error = e;
    }
    return { asked, error, answer };
  };
  const secret = { cells: {}, position: "1000", version: 1, private: true };
  for (const scope of ["row", "cell"]) {
    const unknown = await run(scope, undefined);
    // A private answer whose own log has changes since, none marked.
    const present = await run(scope, secret, { since: 3, private: false });
    for (const r of [unknown, present]) {
      assert.ok(r.error instanceof StoreError, `${scope}: ${r.error}`);
      assert.equal(r.error.code, "not-found");
    }
    assert.deepEqual(present.asked, unknown.asked, `${scope}: the same reads`);
    assert.equal(unknown.asked.length, scope === "row" ? 1 : 0);
  }
  // A present row a restore may read needs no read; a deleted row with
  // changes since, none private, is brought back.
  const plain = await run("row", { ...secret, private: false });
  assert.deepEqual(plain, {
    asked: [],
    error: null,
    answer: { absent: false },
  });
  const gone = await run("row", undefined, { since: 2, private: false });
  assert.deepEqual(gone.answer, { absent: true });
  assert.equal(gone.asked.length, 1);
  assert.match(
    gone.asked[0],
    /FROM table_row_changes WHERE store_id=\$1::uuid AND row_id=\$2::uuid/,
  );
  const marked = await run("row", undefined, { since: 2, private: true });
  assert.equal(marked.error?.code, "not-found");
});

// DG-590: the log of an answer with a hidden name says its form added it, so
// its person is found by the deleted answer's entry, and nobody else is.
test("someone limited to their own rows may bring back their own answer with a hidden name", async () => {
  assert.equal(typeof history.foreignAdds, "function", "foreignAdds exported");
  const me = uuidOf(1);
  const form = uuidOf(99);
  const counted = async (creators, answered) => {
    const asked = [];
    const tx = {
      query: async (text, values) => {
        asked.push({ text, values });
        return { rows: [{ answered }] };
      },
    };
    const by = new Map(creators);
    const foreign = await history.foreignAdds(tx, A, [B, C, D], by, me);
    return { foreign, asked };
  };
  // B was added by them, C by the form, and nothing says who added D.
  const mixed = [
    [B, me],
    [C, form],
  ];
  const { foreign, asked } = await counted(mixed, 1);
  assert.equal(foreign, 1);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].values, [A, [C, D], me]);
  assert.match(
    asked[0].text,
    /FROM form_answers WHERE store_id=\$1::uuid AND row_id = ANY\(\$2::uuid\[\]\) AND respondent=\$3::uuid AND gone_at IS NOT NULL/,
  );
  assert.equal((await counted(mixed, 0)).foreign, 2);
  assert.equal((await counted(mixed, 2)).foreign, 0);
  // All plainly theirs: no read.
  const all = [B, C, D].map((id) => [id, me]);
  const own = await counted(all, 0);
  assert.deepEqual([own.foreign, own.asked.length], [0, 0]);
});

// DG-590: a clash of `setRows` or `deleteRows` carries who wrote the row, by
// id, and nothing in the history service takes a hidden name out of it. No
// clash can arise there while the store is locked before the versions are read
// and the guarded writes share that lock. This reads the source: it does not
// list every writer of rows, and is no proof with two connections. Revert
// notes: drop `FOR NO KEY UPDATE` from `lockStore`, or read the rows before the
// lock: fails.
test("a restore reads the rows' versions under the store's lock, so no clash names a hidden author", () => {
  const text = (name) =>
    readFileSync(
      new URL(`../../server/managed/${name}`, import.meta.url),
      "utf8",
    );
  const source = text("table-history.mjs");
  const lockStore = source.indexOf("async function lockStore(");
  assert.match(
    source.slice(lockStore, source.indexOf("async function rowsNow(")),
    /"SELECT change_seq FROM table_stores WHERE id=\$1::uuid FOR NO KEY UPDATE"/,
  );
  for (const [from, to, writes] of [
    [
      "async restore(input)",
      "async undelete(input)",
      ["await removeAll(", "await setRows(", "await restoreRows("],
    ],
    ["async undelete(input)", null, ["await restoreRows("]],
  ]) {
    const start = source.indexOf(from);
    assert.ok(start > 0, from);
    const body = source.slice(start, to ? source.indexOf(to) : undefined);
    const lock = body.indexOf("await lockStore(tx, store)");
    assert.ok(lock > 0, `${from} locks the store`);
    assert.equal(body.match(/await lockStore\(/g).length, 1);
    const reads = [...body.matchAll(/\browsNow\(/g)];
    assert.ok(reads.length, `${from} reads the rows now`);
    for (const { index } of reads)
      assert.ok(index > lock, `${from}: no version is read before the lock`);
    for (const write of writes)
      assert.ok(body.indexOf(write) > reads.at(-1).index, `${from}: ${write}`);
  }
  // The guarded writes (`guardSql`) take the same lock.
  assert.match(
    text("table-rows.mjs"),
    /`s AS MATERIALIZED \(SELECT [^`]* FROM table_stores st WHERE [^`]* FOR NO KEY UPDATE OF st\)`/,
  );
  // The versions a restore sends are the ones read under that lock.
  const plan = restorePlan({
    ids: [A, B],
    current: new Map([
      [A, { cells: { t: "now" }, position: "1", version: 7, private: false }],
      [B, { cells: {}, position: "2", version: 3, private: false }],
    ]),
    then: new Map([
      [A, { exists: true, cells: { t: "then" } }],
      [B, { exists: false, cells: {} }],
    ]),
    keys: ["t"],
  });
  assert.deepEqual([plan.change[0].version, plan.remove[0].version], [7, 3]);
});

// A table copy's rows count against the operator's workspace row limit
// (`ATLAS_TABLE_ROWS_PER_WORKSPACE`), not the default one.
test("a table copy through composition uses the operator's table limits", async () => {
  const S = "00000000-0000-4000-8000-0000000000f1";
  const copied = async (env) => {
    const { tableLimits } = loadManagedConfig(env, {
      requireDist: false,
    }).services;
    let copyTableRows = null;
    const composed = composeManagedServices({
      services: {
        identity: configInput,
        cursorKeys: `k1:${"A".repeat(43)}`,
        ...(tableLimits ? { tableLimits } : {}),
      },
      clock: () => Date.parse("2026-12-19T12:00:00Z"),
      logger: () => {},
      seams: {
        store: {
          ready: async () => true,
          read: async () => ({ rows: [] }),
          transaction: async () => ({ rows: [] }),
          close: async () => {},
        },
        createContentServices: (config) => {
          copyTableRows = config.copyTableRows;
          return createContentServices(config);
        },
      },
    });
    await composed.close();
    assert.equal(typeof copyTableRows, "function", "composition wires copies");
    let copy = null;
    const tx = {
      query: async (text, values) => {
        if (/row_count > 0/.test(text)) return { rows: [{ id: S }] };
        if (/^INSERT INTO table_stores/.test(text))
          return { rows: [{ id: values[0] }] };
        // DG-593: the copy's own definition, for its changes' mark of people.
        if (/^SELECT r\.id, r\.source_bytes FROM documents/.test(text))
          return { rows: [] };
        if (/^WITH t AS/.test(text)) {
          copy = values;
          return { rows: [{ empty_target: 1, applied: 1, rows: 0 }] };
        }
        throw new Error(`unexpected query: ${text.slice(0, 60)}`);
      },
    };
    await copyTableRows({
      tx,
      actor: { id: B, credential: "session" },
      fromDocumentId: C,
      toDocumentId: D,
      rows: "with",
    });
    assert.ok(copy, "the rows were copied");
    // copyRows' fifth parameter: the workspace row limit.
    return copy[4];
  };
  assert.equal(await copied({ ATLAS_TABLE_ROWS_PER_WORKSPACE: "7" }), 7);
  assert.equal(await copied({}), TABLE_LIMIT_DEFAULTS.rowsPerWorkspace);
});

function pick(error) {
  return [error.status, error.code];
}

// Revert: without `visibleKeys` in the history's `live`, the two services
// cannot be built together and the server does not start.
test("DG-586: the live services stand on the access rules the history services give", () => {
  const context = { settings: { tenantId: A } };
  const { live } = createTableHistoryServices({ context });
  assert.deepEqual(live.visibleKeys([{ key: "name" }, { key: "days" }]), [
    "name",
    "days",
  ]);
  assert.equal(typeof createTableLiveServices({ context, live }), "object");
  assert.throws(
    () =>
      createTableLiveServices({
        context,
        live: { ...live, visibleKeys: undefined },
      }),
    /access rules/,
  );
});
