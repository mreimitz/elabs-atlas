/**
 * DG-585 (slice: grid editing): how the grid writes. Each test feeds the raw JSON bodies the rows
 * API of DG-584 answers (a 409 `cell-changed` with each row's current version, values and author;
 * a 403 `forbidden` under `rows.own`; a 503) through the real transport and the write rules, and
 * asserts what the person sees: the cell values, the row versions and the words said.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const labels = await load("src/managed/tables/labels.ts");
const client = await load("src/managed/tables/table-client.ts");
const writes = await load("src/managed/tables/table-writes.ts");
const undo = await load("src/managed/tables/table-undo.ts");
const grid = await load("src/managed/tables/table-grid.tsx");
const footer = await load("src/managed/tables/table-footer.tsx");
const managed = await load("src/managed/client.ts");

const TOKEN = "t".repeat(40);
const COLUMNS = [
  { key: "no", label: "Order", type: "text" },
  {
    key: "status",
    label: "Status",
    type: "choice",
    options: ["Open", "Waiting", "Done"],
  },
  { key: "days", label: "Days", type: "number" },
];
const row = (id, version, cells) => ({ id, version, cells });
const reply = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const REQUEST_ID = "req-1";
const conflict = (...rows) =>
  reply(409, {
    error: "A row changed since it was read. Nothing was saved.",
    code: "cell-changed",
    requestId: REQUEST_ID,
    rows,
  });
const forbidden = () =>
  reply(403, {
    error: "You may not change this row.",
    code: "forbidden",
    requestId: REQUEST_ID,
  });
const written = (...rows) => reply(200, { seq: 9, rows, marked: 0 });

/** A server that answers the CSRF read, then each write with the next scripted answer. */
function server(...answers) {
  const calls = [];
  const fetcher = async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply(200, { token: TOKEN });
    calls.push({
      path,
      method: init.method,
      token: init.headers?.["X-CSRF-Token"],
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    const next = answers.shift();
    assert.ok(next, `unexpected request ${init.method} ${path}`);
    return next();
  };
  const transport = client.createTableTransport(fetcher);
  return { calls, transport };
}

/** One gesture the way the grid performs it: show it, write it, settle on the answer. */
async function gesture(rows, edits, transport) {
  const index = () => new Map(rows.map((r) => [r.id, r]));
  const shown = writes.showEdits(rows, edits, COLUMNS);
  const current = index();
  const outcome = await writes.writeEdits({
    edits,
    rowOf: (id) => current.get(id),
    send: (patches) => client.patchRows("t-1", patches, transport),
  });
  return { shown, outcome, after: writes.settleOutcome(shown, outcome) };
}
const cellsOf = (rows, id) => rows.find((r) => r.id === id).cells;
const edit = (rowId, key, value, previous) => ({
  rowId,
  key,
  value,
  previous,
});

test("a write sends the row's version and the session's CSRF token, and the row takes the new version", async () => {
  const { calls, transport } = server(() => written({ id: "r-1", version: 4 }));
  const rows = [row("r-1", 3, { no: "A" })];
  const { shown, outcome, after } = await gesture(
    rows,
    [edit("r-1", "no", "B", "A")],
    transport,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "PATCH");
  assert.equal(calls[0].path, "/api/v1/tables/t-1/rows");
  assert.equal(calls[0].token, TOKEN);
  assert.deepEqual(calls[0].body, {
    rows: [{ rowId: "r-1", version: 3, cells: { no: "B" } }],
  });
  assert.equal(
    cellsOf(shown, "r-1").no,
    "B",
    "shown at once, before the answer",
  );
  assert.equal(outcome.applied.length, 1);
  assert.equal(after[0].version, 4);
  assert.equal(cellsOf(after, "r-1").no, "B");
});

test("a value that does not fit is sent as typed and shown marked, never dropped", async () => {
  const { calls, transport } = server(() => written({ id: "r-1", version: 4 }));
  const rows = [row("r-1", 3, { days: 5 })];
  const { after } = await gesture(
    rows,
    [edit("r-1", "days", "soon", 5)],
    transport,
  );
  assert.deepEqual(calls[0].body.rows[0].cells, { days: "soon" });
  assert.deepEqual(cellsOf(after, "r-1").days, { v: "soon", bad: true });
});

test("a 409: a cell someone else changed keeps their value and version, and the words name them", async () => {
  const { calls, transport } = server(() =>
    conflict({
      id: "r-1",
      found: true,
      version: 5,
      cells: { status: "Done" },
      authors: { status: { actor: "u-dan", at: "2026-12-19T09:00:00Z" } },
    }),
  );
  const rows = [row("r-1", 3, { no: "A", status: "Open" })];
  const { outcome, after } = await gesture(
    rows,
    [edit("r-1", "status", "Waiting", "Open")],
    transport,
  );
  assert.equal(
    calls.length,
    1,
    "nothing is sent again for a cell that is theirs",
  );
  assert.equal(outcome.applied.length, 0);
  assert.deepEqual(
    outcome.conflicts.map((c) => [c.key, c.current, c.author]),
    [["status", "Done", "u-dan"]],
  );
  assert.equal(cellsOf(after, "r-1").status, "Done");
  assert.equal(after[0].version, 5);
  assert.deepEqual(
    grid.outcomeMessages(outcome, COLUMNS, "edit", (id) =>
      id === "u-dan" ? "Dan" : null,
    ),
    ["1 cell was changed by Dan since and stays theirs."],
  );
  assert.deepEqual(
    grid.outcomeMessages(outcome, COLUMNS, "edit", () => null),
    ["1 cell was changed by someone else since and stays theirs."],
  );
});

test("a 409 about another cell of the row: the cell the person changed is written again under the server's version", async () => {
  const { calls, transport } = server(
    () =>
      conflict({
        id: "r-1",
        found: true,
        version: 6,
        cells: { no: "A" },
        authors: { no: { actor: "u-eva", at: "2026-12-19T09:00:00Z" } },
      }),
    () => written({ id: "r-1", version: 7 }),
  );
  const rows = [row("r-1", 3, { no: "A", status: "Open" })];
  const { outcome, after } = await gesture(
    rows,
    [edit("r-1", "no", "B", "A")],
    transport,
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.rows[0].version, 6);
  assert.equal(outcome.conflicts.length, 0);
  assert.equal(cellsOf(after, "r-1").no, "B");
  assert.equal(after[0].version, 7);
});

test("under rows.own a bulk change is sent row by row: the refused row stays as it was, the person's own rows change", async () => {
  const { calls, transport } = server(
    () => forbidden(),
    () => written({ id: "r-1", version: 2 }),
    () => forbidden(),
    () => written({ id: "r-3", version: 2 }),
  );
  const rows = [
    row("r-1", 1, { status: "Open" }),
    row("r-2", 1, { status: "Open" }),
    row("r-3", 1, { status: "Waiting" }),
  ];
  const edits = rows.map((r) => edit(r.id, "status", "Done", r.cells.status));
  const { outcome, after } = await gesture(rows, edits, transport);
  assert.equal(calls.length, 4);
  assert.deepEqual(
    calls.slice(1).map((c) => c.body.rows.map((r) => r.rowId)),
    [["r-1"], ["r-2"], ["r-3"]],
  );
  assert.equal(cellsOf(after, "r-1").status, "Done");
  assert.equal(
    cellsOf(after, "r-2").status,
    "Open",
    "someone else's row is unchanged",
  );
  assert.equal(cellsOf(after, "r-3").status, "Done");
  assert.equal(after[1].version, 1);
  assert.deepEqual(grid.outcomeMessages(outcome, COLUMNS, "edit"), [
    "1 cell is in a row you did not add, so it was not changed.",
  ]);
});

test("under rows.own a single refused row says so and keeps its cell", async () => {
  const { calls, transport } = server(() => forbidden());
  const rows = [row("r-2", 1, { no: "Theirs" })];
  const { outcome, after } = await gesture(
    rows,
    [edit("r-2", "no", "Mine", "Theirs")],
    transport,
  );
  assert.equal(calls.length, 1);
  assert.equal(cellsOf(after, "r-2").no, "Theirs");
  assert.equal(outcome.forbidden.length, 1);
  assert.deepEqual(grid.outcomeMessages(outcome, COLUMNS, "edit"), [
    labels.forbiddenMessage(1),
  ]);
});

test("undo with a stale version: the cell someone else changed stays theirs, the person's other cell goes back, only that one is kept for redo", async () => {
  const entry = {
    kind: "cells",
    cells: [
      { rowId: "r-1", key: "status", before: "Open", after: "Waiting" },
      { rowId: "r-1", key: "no", before: "A", after: "B" },
    ],
  };
  const stack = undo.createUndoStack();
  stack.record(entry);
  // The server's answer to the undo's first try: the row moved on, status is Dan's now.
  const { calls, transport } = server(
    () =>
      conflict({
        id: "r-1",
        found: true,
        version: 8,
        cells: { status: "Done", no: "B" },
        authors: {
          status: { actor: "u-dan", at: "2026-12-19T09:00:00Z" },
          no: { actor: "u-me", at: "2026-12-19T08:00:00Z" },
        },
      }),
    () => written({ id: "r-1", version: 9 }),
  );
  const rows = [row("r-1", 4, { status: "Waiting", no: "B" })];
  const taken = stack.takeUndo();
  const { outcome, after } = await gesture(
    rows,
    undo.reverseEdits(taken),
    transport,
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].body.rows[0], {
    rowId: "r-1",
    version: 8,
    cells: { no: "A" },
  });
  assert.equal(cellsOf(after, "r-1").status, "Done", "Dan's value stays");
  assert.equal(cellsOf(after, "r-1").no, "A");
  assert.deepEqual(
    grid.outcomeMessages(outcome, COLUMNS, "edit", () => "Dan"),
    ["1 cell was changed by Dan since and stays theirs."],
  );
  const kept = undo.entryOf(outcome.applied);
  assert.deepEqual(
    kept.cells.map((c) => c.key),
    ["no"],
  );
  stack.keepForRedo(kept);
  assert.deepEqual(stack.size, { undo: 0, redo: 1 });
});

test("any other refusal lands nothing: the cells go back and the failure is named", async () => {
  const { transport } = server(() =>
    reply(503, {
      error: "Managed services are unavailable.",
      code: "service-unavailable",
      requestId: REQUEST_ID,
    }),
  );
  const rows = [row("r-1", 3, { no: "A" })];
  const { outcome, after } = await gesture(
    rows,
    [edit("r-1", "no", "B", "A")],
    transport,
  );
  assert.equal(outcome.applied.length, 0);
  assert.equal(outcome.failed.length, 1);
  assert.equal(cellsOf(after, "r-1").no, "A");
  assert.deepEqual(grid.outcomeMessages(outcome, COLUMNS, "edit"), [
    managed.managedErrorMessage(outcome.error),
  ]);
});

test("a stale CSRF token is fetched again once; a lost connection is named, not generic", async () => {
  let tokens = 0;
  const seen = [];
  const answers = [
    () =>
      reply(403, {
        error: "x",
        code: "csrf-invalid",
        requestId: REQUEST_ID,
      }),
    () => written({ id: "r-1", version: 2 }),
  ];
  const transport = client.createTableTransport(async (path, init = {}) => {
    if (path === "/api/auth/csrf")
      return reply(200, { token: `${++tokens}`.padStart(40, "t") });
    seen.push(init.headers["X-CSRF-Token"]);
    return answers.shift()();
  });
  const versions = await client.patchRows(
    "t-1",
    [{ rowId: "r-1", version: 1, cells: { no: "x" } }],
    transport,
  );
  assert.equal(versions.get("r-1"), 2);
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0], seen[1]);

  const offline = client.createTableTransport(async () => {
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(
    client.patchRows("t-1", [], offline),
    (error) =>
      error.code === "network" &&
      error.message === managed.managedCodeMessage("network"),
  );
});

test("the saving state goes Saving then Saved around real writes, one write after the other", async () => {
  const phases = [];
  const queue = writes.createWriteQueue((p) => phases.push(p));
  const order = [];
  const a = queue.run(async () => {
    order.push("a-start");
    await new Promise((r) => setTimeout(r, 5));
    order.push("a-end");
  });
  const b = queue.run(async () => order.push("b"));
  await Promise.all([a, b]);
  assert.deepEqual(order, ["a-start", "a-end", "b"]);
  assert.deepEqual(phases, ["saving", "saving", "saved"]);
  await assert.rejects(queue.run(() => Promise.reject(new Error("x"))));
  // Spec change (review finding 1): a job that threw is not "Saved".
  assert.equal(phases.at(-1), "idle");
});

test("the saving state is not Saved when the write was refused or failed", async () => {
  const empty = {
    applied: [],
    versions: new Map(),
    conflicts: [],
    serverVersions: new Map(),
    forbidden: [],
    gone: [],
    failed: [],
    error: null,
  };
  const bad = edit("r-1", "status", "Done", "Open");
  for (const refused of [
    { ...empty, failed: [bad], error: { code: "unavailable" } },
    { ...empty, forbidden: [bad] },
    { ...empty, conflicts: [{ rowId: "r-1", key: "status", current: "X" }] },
    // A row someone else deleted: the change never landed.
    { ...empty, gone: ["r-1"] },
  ]) {
    const phases = [];
    const queue = writes.createWriteQueue((p) => phases.push(p));
    await queue.run(async () => refused);
    assert.equal(phases.at(-1), "idle");
  }
  const phases = [];
  const queue = writes.createWriteQueue((p) => phases.push(p));
  await queue.run(async () => empty);
  assert.equal(phases.at(-1), "saved");
});

test("a write that lands after one that was held does not say Saved over it; the next clean burst does", async () => {
  const empty = {
    applied: [],
    versions: new Map(),
    conflicts: [],
    serverVersions: new Map(),
    forbidden: [],
    gone: [],
    failed: [],
    error: null,
  };
  const phases = [];
  const queue = writes.createWriteQueue((p) => phases.push(p));
  // A: the connection dropped, its edits are held (failed moved out, the network error kept).
  const a = queue.run(async () => {
    await new Promise((r) => setTimeout(r, 5));
    return { ...empty, error: { code: "network" } };
  });
  // B: queued behind A, lands.
  const b = queue.run(async () => empty);
  await Promise.all([a, b]);
  assert.ok(!phases.includes("saved"), phases.join());
  assert.equal(phases.at(-1), "idle");
  await queue.run(async () => empty);
  assert.equal(phases.at(-1), "saved");
});

test("ticked rows: one changed cell becomes the same cell in every ticked row; a range or an unticked row stays alone", () => {
  const rows = [
    row("r-1", 1, { status: "Open" }),
    row("r-2", 1, { status: "Waiting" }),
    row("r-3", 1, { status: "Open" }),
  ];
  const ticked = new Set(["r-1", "r-2"]);
  const spread = writes.spreadToTicked(
    [edit("r-1", "status", "Done", "Open")],
    ticked,
    rows,
  );
  assert.deepEqual(
    spread.map((e) => [e.rowId, e.key, e.value, e.previous]),
    [
      ["r-1", "status", "Done", "Open"],
      ["r-2", "status", "Done", "Waiting"],
    ],
  );
  const alone = writes.spreadToTicked(
    [edit("r-3", "status", "Done", "Open")],
    ticked,
    rows,
  );
  assert.equal(alone.length, 1);
  const range = [
    edit("r-1", "status", "Done", "Open"),
    edit("r-3", "status", "Done", "Open"),
  ];
  assert.equal(writes.spreadToTicked(range, ticked, rows).length, 2);
});

test("every keystroke a person uses is named: undo, redo, fill, clear; typing and arrows are the library's", () => {
  const key = (k, o = {}) => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...o,
  });
  assert.equal(grid.gestureOfKey(key("z", { ctrlKey: true })), "undo");
  assert.equal(grid.gestureOfKey(key("z", { metaKey: true })), "undo");
  assert.equal(grid.gestureOfKey(key("y", { ctrlKey: true })), "redo");
  assert.equal(
    grid.gestureOfKey(key("Z", { ctrlKey: true, shiftKey: true })),
    "redo",
  );
  assert.equal(grid.gestureOfKey(key("d", { ctrlKey: true })), "fill");
  assert.equal(grid.gestureOfKey(key("Delete")), "clear");
  assert.equal(grid.gestureOfKey(key("Backspace")), "clear");
  // With Alt the grid clears nothing, so the next batch is not labelled a clear.
  assert.equal(grid.gestureOfKey(key("Backspace", { altKey: true })), null);
  assert.equal(grid.gestureOfKey(key("Delete", { altKey: true })), null);
  assert.equal(grid.gestureOfKey(key("x", { ctrlKey: true })), "clear");
  for (const k of ["a", "Enter", "Tab", "ArrowDown", "Escape"])
    assert.equal(grid.gestureOfKey(key(k)), null, k);
});

test("the words of a batch: cleared, pasted with its marked count, filled", () => {
  const messages = (kind, changed, marked) => {
    const outcome = {
      applied: Array.from({ length: changed }, (_, i) => ({
        rowId: `r-${i}`,
        key: "days",
        value: i < marked ? "soon" : 1,
        previous: null,
      })),
      conflicts: [],
      forbidden: [],
      gone: [],
      error: null,
    };
    return grid.outcomeMessages(outcome, COLUMNS, kind);
  };
  assert.deepEqual(messages("clear", 4, 0), ["4 cells cleared"]);
  assert.deepEqual(messages("paste", 12, 1), ["12 cells pasted, 1 marked"]);
  assert.deepEqual(messages("fill", 3, 0), ["3 cells filled"]);
  assert.deepEqual(messages("edit", 1, 0), []);
});

test("the footer carries the server's count, says so when it is only rows so far, and keeps the rows when a later page fails", async () => {
  assert.equal(labels.rowCountLabel(100, 2400, true), "100 of 2,400 rows");
  assert.equal(labels.rowCountLabel(100, null, true), "100 rows so far");
  assert.equal(labels.rowCountLabel(12, 12, false), "12 rows");

  const { calls, transport } = server(() =>
    reply(200, { documentId: "t-1", count: 2400, marked: 0 }),
  );
  const count = await client.fetchRowCount("t-1", {
    view: "open",
    transport,
  });
  assert.equal(count, 2400);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].path, "/api/v1/tables/t-1/rows/query");
  assert.deepEqual(calls[0].body, { view: "open" });

  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement: h } = await import("react");
  const failed = renderToStaticMarkup(
    h(footer.TableFooter, {
      loaded: 100,
      total: null,
      hasMore: true,
      moreFailed: true,
      onRetryMore() {},
    }),
  );
  assert.match(failed, /100 rows so far/);
  assert.match(failed, /More rows could not be loaded\./);
  assert.match(failed, /Try again/);
  const fine = renderToStaticMarkup(
    h(footer.TableFooter, { loaded: 100, total: 2400, hasMore: true }),
  );
  assert.doesNotMatch(fine, /could not be loaded/);
});

test("a read goes through the managed error mapping: its refusal carries the server's code, not one generic failure", async () => {
  await assert.rejects(
    client.fetchRowsPage("t-1", {
      view: null,
      after: null,
      fetcher: async () =>
        reply(429, {
          error: "Request limit was exceeded.",
          code: "capacity-exceeded",
          requestId: REQUEST_ID,
        }),
    }),
    (error) =>
      error.name === "TableApiError" &&
      error instanceof Error &&
      error.status === 429 &&
      error.code === "capacity-exceeded" &&
      error.retryable === true,
  );
});

test("the view falls back to the first one when the picked view is gone", () => {
  const views = [
    { id: "all", name: "All", kind: "grid" },
    { id: "open", name: "Open", kind: "grid" },
  ];
  assert.equal(client.resolveView(views, "open"), "open");
  assert.equal(client.resolveView(views, "deleted"), "all");
  assert.equal(client.resolveView([], "deleted"), null);
});

test("a refused later chunk keeps the rows the earlier chunks made and returns the error", async () => {
  const asked = [];
  const refusal = new Error("refused");
  const { made, error } = await writes.createInChunks(
    [1, 2, 3, 4, 5],
    async (chunk) => {
      asked.push(chunk.length);
      if (asked.length === 3) throw refusal;
      return chunk.map((n) => ({ id: `row-${n}` }));
    },
    2,
  );
  assert.deepEqual(asked, [2, 2, 1]);
  assert.deepEqual(
    made.map((r) => r.id),
    ["row-1", "row-2", "row-3", "row-4"],
  );
  assert.equal(error, refusal);
  const clean = await writes.createInChunks([1, 2, 3], async (c) => c, 500);
  assert.deepEqual(clean, { made: [1, 2, 3], error: null });
});
