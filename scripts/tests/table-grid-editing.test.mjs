/**
 * DG-585 (review findings): the editing wiring proved by behaviour, not by source text. The real
 * `useTableEditing` runs under jsdom against a real table transport whose fetch is scripted, so
 * what is asserted is what the person sees (rows, the not-saved mark, toasts) and what the server
 * receives (the requests, in order).
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-grid-editing.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");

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
const grid = await load("src/managed/tables/table-grid.tsx");

const TOKEN = "t".repeat(40);
const COLUMNS = [
  { key: "no", label: "Order", type: "text" },
  { key: "days", label: "Days", type: "number" },
];
const reply = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/**
 * A fake server: reads the CSRF token, answers a PATCH with the next version of every row, a POST
 * with new ids, a DELETE with nothing. `fail` (set by a test) throws from the fetch itself;
 * `answer(method, body)` (set by a test) may answer a request in its place, null to let it pass.
 * `refuse` (set by a test) maps a method to the refusal that method is answered with. A read of
 * rows by id (`GET …/rows?ids=a,b`, gap G1) answers the rows `stored(id)` (set by a test) gives,
 * leaving out an id it answers null for; each call keeps its path. An undelete
 * (`POST …/rows/undelete`, `{ids}`) brings each row back at version 2 with the position `u-<id>`,
 * unless `undelete(ids)` (set by a test) answers in its place.
 */
function fakeServer() {
  const calls = [];
  const state = {
    fail: null,
    made: 0,
    answer: null,
    refuse: {},
    stored: () => null,
    undelete: () => null,
  };
  const fetcher = async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply(200, { token: TOKEN });
    if (state.fail) throw state.fail;
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method: init.method ?? "GET", path, body });
    const byIds = /\/rows\?ids=([^&]*)$/.exec(path);
    if (!init.method && byIds)
      return reply(200, {
        rows: byIds[1]
          .split(",")
          .map((id) => state.stored(decodeURIComponent(id)))
          .filter(Boolean),
        nextCursor: null,
        marked: 0,
      });
    if (init.method === "POST" && path.endsWith("/rows/undelete"))
      return (
        state.undelete(body.ids) ??
        reply(200, {
          rows: body.ids.map((rowId) => ({
            rowId,
            version: 2,
            position: `u-${rowId}`,
          })),
        })
      );
    const scripted = state.answer?.(init.method, body);
    if (scripted) return scripted;
    const refusal = state.refuse[init.method];
    if (refusal) return refusal();
    if (init.method === "PATCH")
      return reply(200, {
        seq: 1,
        marked: 0,
        rows: body.rows.map((r) => ({ id: r.rowId, version: r.version + 1 })),
      });
    if (init.method === "POST")
      return reply(200, {
        seq: 1,
        rows: body.rows.map(() => ({ id: `n-${++state.made}`, version: 1 })),
      });
    return reply(200, {});
  };
  return { calls, state, transport: client.createTableTransport(fetcher) };
}

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

function setOnline(online) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { onLine: online },
  });
}

/** Mounts the hook in a small component; `current()` is its latest return, `rows()` the rows. */
async function mountEditing(initialRows, server, more = {}) {
  const toasts = [];
  const phases = [];
  const counts = [];
  const box = { api: null, rows: initialRows, setRows: null };
  function Harness() {
    const [rows, setRows] = useState(initialRows);
    box.rows = rows;
    box.setRows = setRows;
    box.api = grid.useTableEditing({
      ...more,
      tableId: "t-1",
      columns: more.columns ?? COLUMNS,
      rows,
      setRows,
      canEdit: true,
      onSaving: (phase) => phases.push(phase),
      onRowCount: (delta) => counts.push(delta),
      transport: server.transport,
      notify: (message, undo) => toasts.push({ message, undo }),
    });
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(h(Harness)));
  return {
    api: () => box.api,
    rows: () => box.rows,
    cell: (id, key) => box.rows.find((r) => r.id === id)?.cells[key],
    /** A re-read (a filter, view or group change): the page now holds these rows. */
    reread: (rows) => act(async () => box.setRows(rows)),
    toasts,
    phases,
    counts,
    unmount: () => act(async () => reactRoot.unmount()),
  };
}

const ORDERS = () => [
  { id: "r-1", version: 1, cells: { no: "Old", days: 3 } },
  { id: "r-2", version: 1, cells: { no: "Other", days: 5 } },
];
const typed = (rowId, value, columnId = "no") => [{ rowId, columnId, value }];

test("offline: the typed value is held with the not-saved mark and nothing is sent; back online it goes as its own write and its own undo step", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  setOnline(false);
  try {
    await act(async () => view.api().onCellEdit(typed("r-1", "New")));
    await settle();
    assert.equal(view.cell("r-1", "no"), "New");
    assert.ok(view.api().unsaved.has("r-1:no"));
    assert.equal(server.calls.length, 0);
    assert.ok(
      view.toasts.some((t) => t.message === labels.TABLE_LABELS.offline),
    );

    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new window.Event("online"));
    });
    await settle();
    assert.equal(server.calls.length, 1);
    assert.equal(server.calls[0].method, "PATCH");
    assert.equal(server.calls[0].body.rows[0].cells.no, "New");
    assert.equal(view.api().unsaved.size, 0);
    assert.equal(view.phases.at(-1), "saved");

    // The send is one undo step: one undo puts the old value back, a second has nothing left.
    await act(async () => view.api().undo());
    await settle();
    assert.equal(view.cell("r-1", "no"), "Old");
    assert.equal(server.calls.length, 2);
    await act(async () => view.api().undo());
    await settle();
    assert.equal(server.calls.length, 2);
    assert.ok(
      view.toasts.some((t) => t.message === labels.TABLE_LABELS.nothingToUndo),
    );
  } finally {
    setOnline(true);
    await view.unmount();
  }
});

test("a lost connection while the browser says it is online keeps the typed value, marked as not saved, and says it is offline", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  server.state.fail = new TypeError("Failed to fetch");
  try {
    await act(async () => view.api().onCellEdit(typed("r-1", "New")));
    await settle();
    assert.equal(view.cell("r-1", "no"), "New");
    assert.ok(view.api().unsaved.has("r-1:no"));
    assert.ok(
      view.toasts.some((t) => t.message === labels.TABLE_LABELS.offline),
    );
    assert.equal(view.phases.at(-1), "idle");

    // The connection is back: the next send delivers it.
    server.state.fail = null;
    await act(async () => {
      window.dispatchEvent(new window.Event("online"));
    });
    await settle();
    assert.equal(server.calls.length, 1);
    assert.equal(server.calls[0].body.rows[0].cells.no, "New");
    assert.equal(view.api().unsaved.size, 0);
  } finally {
    await view.unmount();
  }
});

test("a refused write leaves the footer idle, not Saved", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  server.state.fail = new TypeError("Failed to fetch");
  try {
    await act(async () => view.api().onCellEdit(typed("r-1", "New")));
    await settle();
    assert.ok(!view.phases.includes("saved"));
    assert.equal(view.phases.at(-1), "idle");
  } finally {
    await view.unmount();
  }
});

test("Delete or Ctrl+D is one undo entry: the toast's Undo reverses the whole batch, redo does it again", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  try {
    // The key handler sets the gesture, the library hands over one batch for the selection.
    view.api().gesture.current = "clear";
    await act(async () =>
      view.api().onCellEdit([
        { rowId: "r-1", columnId: "no", value: "" },
        { rowId: "r-2", columnId: "no", value: "" },
      ]),
    );
    await settle();
    assert.equal(server.calls.length, 1);
    assert.equal(server.calls[0].body.rows.length, 2);
    assert.equal(view.cell("r-1", "no") ?? null, null);
    assert.equal(view.cell("r-2", "no") ?? null, null);
    const withUndo = view.toasts.find((t) => t.undo);
    assert.ok(withUndo, "the clear says what it did and offers Undo");

    await act(async () => withUndo.undo());
    await settle();
    assert.equal(server.calls.length, 2);
    assert.equal(view.cell("r-1", "no"), "Old");
    assert.equal(view.cell("r-2", "no"), "Other");

    await act(async () => view.api().redo());
    await settle();
    assert.equal(server.calls.length, 3);
    assert.equal(view.cell("r-1", "no") ?? null, null);

    view.api().gesture.current = "fill";
    await act(async () =>
      view.api().onCellEdit([{ rowId: "r-2", columnId: "days", value: "3" }]),
    );
    await settle();
    await act(async () => view.api().undo());
    await settle();
    assert.equal(view.cell("r-2", "days"), 5);
  } finally {
    await view.unmount();
  }
});

test("Backspace (the Mac's delete key) is a clear too: one batch, one undo step, a toast with Undo", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  try {
    const pressed = {
      key: "Backspace",
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    };
    assert.equal(grid.gestureOfKey(pressed), "clear");
    view.api().gesture.current = grid.gestureOfKey(pressed);
    await act(async () =>
      view.api().onCellEdit([
        { rowId: "r-1", columnId: "no", value: "" },
        { rowId: "r-2", columnId: "no", value: "" },
      ]),
    );
    await settle();
    assert.equal(server.calls.length, 1);
    const withUndo = view.toasts.find((t) => t.undo);
    assert.ok(withUndo);
    await act(async () => withUndo.undo());
    await settle();
    assert.equal(view.cell("r-1", "no"), "Old");
    assert.equal(view.cell("r-2", "no"), "Other");
  } finally {
    await view.unmount();
  }
});

test("rows made in the new-row line: undo deletes them, redo makes them again", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  try {
    let ok = false;
    await act(async () => {
      ok = await view.api().addRowFromText("Fresh");
    });
    assert.equal(ok, true);
    assert.equal(view.rows().length, 3);
    assert.equal(server.calls.at(-1).method, "POST");
    assert.deepEqual(view.counts, [1]);

    await act(async () => view.api().undo());
    await settle();
    assert.equal(server.calls.at(-1).method, "DELETE");
    assert.equal(view.rows().length, 2);
    assert.deepEqual(view.counts, [1, -1]);

    await act(async () => view.api().redo());
    await settle();
    assert.equal(server.calls.at(-1).method, "POST");
    assert.equal(server.calls.at(-1).body.rows[0].cells.no, "Fresh");
    assert.equal(view.rows().length, 3);
    assert.deepEqual(view.counts, [1, -1, 1]);
  } finally {
    await view.unmount();
  }
});

test("a paste that runs past the last row writes the cells it covers and makes rows for the rest", async () => {
  const server = fakeServer();
  const view = await mountEditing([ORDERS()[0]], server);
  try {
    await act(async () =>
      view.api().onCellSelectionChange([
        {
          anchorRowId: "r-1",
          anchorColumnId: "no",
          focusRowId: "r-1",
          focusColumnId: "no",
        },
      ]),
    );
    view.api().gesture.current = "paste";
    view.api().notePaste("A\nB\nC");
    await act(async () => view.api().onCellEdit(typed("r-1", "A")));
    await settle();
    const methods = server.calls.map((c) => c.method).sort();
    assert.deepEqual(methods, ["PATCH", "POST"]);
    const post = server.calls.find((c) => c.method === "POST");
    assert.deepEqual(
      post.body.rows.map((r) => r.cells.no),
      ["B", "C"],
    );
    assert.equal(view.rows().length, 3);
    assert.equal(view.cell("r-1", "no"), "A");
    assert.deepEqual(view.counts, [2]);
  } finally {
    await view.unmount();
  }
});

/** Mounts the new-row line over a stub that answers `answers` in turn; returns what it was sent. */
async function mountLine(answers) {
  const sent = [];
  const history = [];
  const editing = {
    addRowFromText: async (text) => {
      sent.push(text);
      return answers.shift() ?? true;
    },
    undo: async () => void history.push("undo"),
    redo: async () => void history.push("redo"),
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(h(grid.NewRowLine, { editing })));
  const input = host.querySelector("input");
  const type = async (value) => {
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      set.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  };
  const blur = () =>
    act(async () => {
      input.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
    });
  const enter = () =>
    act(async () => {
      input.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
  /** Presses a key in the line; answers whether the line took it from the browser. */
  const press = async (init) => {
    const event = new window.KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    await act(async () => {
      input.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  return {
    sent,
    history,
    input,
    type,
    blur,
    enter,
    press,
    unmount: () => act(async () => reactRoot.unmount()),
  };
}

test("the new-row line keeps what was typed when the person clicks away: the row is made and the line empties", async () => {
  const line = await mountLine([true]);
  try {
    await line.type("Kept");
    await line.blur();
    assert.deepEqual(line.sent, ["Kept"]);
    assert.equal(line.input.value, "");
  } finally {
    await line.unmount();
  }
});

test("gap 3: in the new-row line the undo and redo keys are the person's only while the line is empty", () => {
  const key = (k, o = {}) => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...o,
  });
  assert.equal(grid.newRowUndoKey(key("z", { ctrlKey: true }), true), "undo");
  assert.equal(grid.newRowUndoKey(key("z", { metaKey: true }), true), "undo");
  assert.equal(
    grid.newRowUndoKey(key("Z", { metaKey: true, shiftKey: true }), true),
    "redo",
  );
  assert.equal(grid.newRowUndoKey(key("y", { ctrlKey: true }), true), "redo");
  // Text in the line: the field's own undo and redo.
  assert.equal(grid.newRowUndoKey(key("z", { ctrlKey: true }), false), null);
  assert.equal(
    grid.newRowUndoKey(key("Z", { ctrlKey: true, shiftKey: true }), false),
    null,
  );
  // The other grid gestures are never the line's: Delete, Backspace, Ctrl+D and Ctrl+X stay the field's.
  for (const pressed of [
    key("Delete"),
    key("Backspace"),
    key("d", { ctrlKey: true }),
    key("x", { ctrlKey: true }),
    key("z"),
  ])
    assert.equal(grid.newRowUndoKey(pressed, true), null, pressed.key);
});

test("gap 3: Ctrl/Cmd+Z in the empty new-row line runs the person's undo and Shift+Z their redo; with text in the line the field keeps its own undo", async () => {
  const line = await mountLine([]);
  try {
    assert.equal(await line.press({ key: "z", ctrlKey: true }), true);
    assert.equal(
      await line.press({ key: "Z", metaKey: true, shiftKey: true }),
      true,
    );
    assert.deepEqual(line.history, ["undo", "redo"]);
    await line.type("Half typed");
    assert.equal(await line.press({ key: "z", ctrlKey: true }), false);
    assert.equal(await line.press({ key: "z", metaKey: true }), false);
    assert.deepEqual(line.history, ["undo", "redo"]);
    assert.equal(line.input.value, "Half typed");
    assert.deepEqual(line.sent, []);
  } finally {
    await line.unmount();
  }
});

test("a refused new row is not sent again, nor its toast repeated, each time the person clicks away; Enter and a changed text still send", async () => {
  const line = await mountLine([false, false, false, true]);
  try {
    await line.type("Later");
    await line.blur();
    await line.blur();
    await line.blur();
    assert.deepEqual(line.sent, ["Later"]);
    assert.equal(line.input.value, "Later", "what was typed stays in the line");
    await line.enter();
    assert.deepEqual(line.sent, ["Later", "Later"]);
    await line.type("Later still");
    await line.blur();
    assert.deepEqual(line.sent, ["Later", "Later", "Later still"]);
  } finally {
    await line.unmount();
  }
});

test("the table page shows its title once, in the asset bar: the view has no heading of its own", () => {
  const view = readFileSync(
    `${root}src/managed/tables/table-asset-view.tsx`,
    "utf8",
  );
  assert.doesNotMatch(view, /<h1/);
  assert.doesNotMatch(view, /table-title/);
});

test("the ticked-row bar and the footer retry are secondary buttons, never ghost", () => {
  for (const file of ["table-grid.tsx", "table-footer.tsx"]) {
    const source = readFileSync(`${root}src/managed/tables/${file}`, "utf8");
    assert.doesNotMatch(source, /variant="ghost"/, file);
  }
});

test("a paste that changes cells and makes rows is one undo entry: one undo deletes the rows and restores the cells, one redo does both again", async () => {
  const server = fakeServer();
  const view = await mountEditing([ORDERS()[0]], server);
  try {
    await act(async () =>
      view.api().onCellSelectionChange([
        {
          anchorRowId: "r-1",
          anchorColumnId: "no",
          focusRowId: "r-1",
          focusColumnId: "no",
        },
      ]),
    );
    view.api().gesture.current = "paste";
    view.api().notePaste("A\nB\nC");
    await act(async () => view.api().onCellEdit(typed("r-1", "A")));
    await settle();
    assert.equal(view.rows().length, 3);
    assert.equal(view.cell("r-1", "no"), "A");
    const withUndo = view.toasts.find((t) => t.undo);
    assert.ok(withUndo, "the paste message offers Undo");

    server.calls.length = 0;
    await act(async () => withUndo.undo());
    await settle();
    const del = server.calls.find((c) => c.method === "DELETE");
    assert.ok(del, "the made rows are deleted");
    assert.deepEqual(
      del.body.rows.map((r) => r.rowId),
      ["n-1", "n-2"],
    );
    assert.equal(view.rows().length, 1);
    assert.equal(view.cell("r-1", "no"), "Old");
    assert.deepEqual(view.counts, [2, -2]);

    // Nothing is left to undo: the paste was one entry.
    await act(async () => view.api().undo());
    await settle();
    assert.ok(
      view.toasts.some((t) => t.message === labels.TABLE_LABELS.nothingToUndo),
    );

    server.calls.length = 0;
    await act(async () => view.api().redo());
    await settle();
    assert.deepEqual(server.calls.map((c) => c.method).sort(), [
      "PATCH",
      "POST",
    ]);
    assert.equal(view.rows().length, 3);
    assert.equal(view.cell("r-1", "no"), "A");

    // And the redone paste undoes as one again.
    await act(async () => view.api().undo());
    await settle();
    assert.equal(view.rows().length, 1);
    assert.equal(view.cell("r-1", "no"), "Old");
  } finally {
    await view.unmount();
  }
});

/** The server's 409 when a row changed since the version sent (a PATCH or a DELETE). */
const changedSince = (rows) =>
  reply(409, { code: "cell-changed", error: "Changed since.", rows });

test("gap 1: undo after a re-read writes under the version this page wrote, so a colleague's newer value stays theirs", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().onCellEdit(typed("r-1", "New")));
    await settle();
    assert.equal(server.calls.at(-1).body.rows[0].version, 1);
    // A colleague changes the same cell (version 3); a re-read shows it.
    await view.reread([
      { id: "r-1", version: 3, cells: { no: "Theirs", days: 3 } },
      ORDERS()[1],
    ]);
    server.state.answer = (method, body) =>
      method === "PATCH" && body.rows[0].version === 2
        ? changedSince([
            {
              id: "r-1",
              found: true,
              version: 3,
              cells: { no: "Theirs" },
              authors: { no: { actor: "u-dan" } },
            },
          ])
        : null;
    server.calls.length = 0;
    await act(async () => view.api().undo());
    await settle();
    // The undo is sent under the version this page wrote (2), never the re-read's 3.
    assert.deepEqual(
      server.calls.map((c) => [c.method, c.body.rows[0].version]),
      [["PATCH", 2]],
    );
    assert.equal(view.cell("r-1", "no"), "Theirs");
    assert.ok(
      view.toasts.some((t) =>
        t.message.includes(labels.conflictMessage(1, null)),
      ),
      "the person is told the cell stays the colleague's",
    );
    // The refused cell drops out: nothing is left to redo.
    await act(async () => view.api().redo());
    await settle();
    assert.ok(
      view.toasts.some((t) => t.message === labels.TABLE_LABELS.nothingToRedo),
    );
  } finally {
    await view.unmount();
  }
});

test("gap 1: a row a re-read no longer shows is still undone, not called removed", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().onCellEdit(typed("r-1", "New")));
    await settle();
    // A filter now hides the row.
    await view.reread([ORDERS()[1]]);
    server.calls.length = 0;
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(server.calls.at(-1)?.body.rows, [
      { rowId: "r-1", version: 2, cells: { no: "Old" } },
    ]);
    assert.ok(
      !view.toasts.some((t) => t.message.includes(labels.TABLE_LABELS.rowGone)),
    );
  } finally {
    await view.unmount();
  }
});

/** Pastes three lines on r-1: one cell changed ("Old" to "A") and two rows made, one entry. */
async function pastedGroup(view) {
  await act(async () =>
    view.api().onCellSelectionChange([
      {
        anchorRowId: "r-1",
        anchorColumnId: "no",
        focusRowId: "r-1",
        focusColumnId: "no",
      },
    ]),
  );
  view.api().gesture.current = "paste";
  view.api().notePaste("A\nB\nC");
  await act(async () => view.api().onCellEdit(typed("r-1", "A")));
  await settle();
  assert.equal(view.rows().length, 3);
  assert.equal(view.cell("r-1", "no"), "A");
}

const undoneSaid = (toasts) =>
  toasts.filter((t) => t.message.startsWith(labels.TABLE_LABELS.undone));

test("a group undo whose first step fails changes nothing: the person reads the failure, and the whole change stays to undo again", async () => {
  // DG-585 walk carry-over (3). Undo takes a group's parts newest first: the made rows' delete,
  // then the cell. A refused delete stops it before the cell is written back.
  const server = fakeServer();
  const view = await mountEditing([ORDERS()[0]], server);
  try {
    await pastedGroup(view);
    server.state.refuse.DELETE = () =>
      reply(503, {
        error: "Managed services are unavailable.",
        code: "service-unavailable",
        requestId: "req-1",
      });
    server.calls.length = 0;
    const before = view.toasts.length;
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(
      server.calls.map((c) => c.method),
      ["DELETE"],
      "the cell is not written back once the delete failed",
    );
    assert.equal(view.rows().length, 3, "the made rows stay");
    assert.equal(view.cell("r-1", "no"), "A", "the pasted cell stays");
    const said = view.toasts.slice(before);
    assert.ok(said.length > 0, "the failure is said");
    assert.deepEqual(undoneSaid(said), [], "nothing claims Undone");
    assert.deepEqual(view.counts, [2], "no row is counted away");

    // The whole change is still the newest undo step: once the server answers, one undo does all.
    server.state.refuse = {};
    server.calls.length = 0;
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(server.calls.map((c) => c.method).sort(), [
      "DELETE",
      "PATCH",
    ]);
    assert.equal(view.rows().length, 1);
    assert.equal(view.cell("r-1", "no"), "Old");
    assert.deepEqual(view.counts, [2, -2]);
  } finally {
    await view.unmount();
  }
});

test("gap 2: undo of a new row deletes it under its version; a row someone changed since stays and is named", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().addRowFromText("Fresh"));
    await settle();
    assert.equal(view.rows().length, 3);
    server.state.answer = (method, body) =>
      method === "DELETE" && body.rows.some((r) => r.version === 1)
        ? changedSince([
            {
              id: "n-1",
              found: true,
              version: 2,
              updatedBy: "u-dan",
              updatedAt: "2026-12-20T14:00:00Z",
              cells: {},
              authors: {},
            },
          ])
        : null;
    server.calls.length = 0;
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(server.calls.at(0), {
      method: "DELETE",
      path: "/api/v1/tables/t-1/rows",
      body: { rows: [{ rowId: "n-1", version: 1 }] },
    });
    assert.equal(server.calls.length, 1, "nothing is left to delete");
    assert.equal(view.rows().length, 3, "the colleague's changed row stays");
    assert.deepEqual(view.counts, [1]);
    assert.ok(
      view.toasts.some((t) =>
        t.message.includes(labels.rowConflictMessage(1, null)),
      ),
    );
    await act(async () => view.api().redo());
    await settle();
    assert.ok(
      view.toasts.some((t) => t.message === labels.TABLE_LABELS.nothingToRedo),
    );
  } finally {
    await view.unmount();
  }
});

test("a step that partly fails: the rows nobody changed are deleted and the cells go back, the changed row stays, and redo makes only what was undone", async () => {
  const server = fakeServer();
  const view = await mountEditing([ORDERS()[0]], server, { me: "u-me" });
  try {
    await act(async () =>
      view.api().onCellSelectionChange([
        {
          anchorRowId: "r-1",
          anchorColumnId: "no",
          focusRowId: "r-1",
          focusColumnId: "no",
        },
      ]),
    );
    view.api().gesture.current = "paste";
    view.api().notePaste("A\nB\nC");
    await act(async () => view.api().onCellEdit(typed("r-1", "A")));
    await settle();
    assert.equal(view.rows().length, 3);
    // The person changed row B in another tab since; the delete names it and deletes nothing.
    server.state.answer = (method, body) =>
      method === "DELETE" && body.rows.some((r) => r.rowId === "n-1")
        ? changedSince([
            {
              id: "n-1",
              found: true,
              version: 2,
              updatedBy: "u-me",
              cells: {},
              authors: {},
            },
          ])
        : null;
    server.calls.length = 0;
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(
      server.calls
        .filter((c) => c.method === "DELETE")
        .map((c) => c.body.rows.map((r) => r.rowId)),
      [["n-1", "n-2"], ["n-2"]],
    );
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "n-1"],
    );
    assert.equal(view.cell("r-1", "no"), "Old");
    assert.deepEqual(view.counts, [2, -1]);
    assert.ok(
      view.toasts.some((t) =>
        t.message.includes(labels.ownChangeMessage(1, "row")),
      ),
      "the person's own change elsewhere is said as theirs",
    );

    server.calls.length = 0;
    await act(async () => view.api().redo());
    await settle();
    const made = server.calls.find((c) => c.method === "POST");
    assert.deepEqual(
      made.body.rows.map((r) => r.cells.no),
      ["C"],
    );
    assert.equal(view.cell("r-1", "no"), "A");
  } finally {
    await view.unmount();
  }
});

test("a step whose newest part is refused stays whole as the newest undo step, and the next undo carries it out", async () => {
  const server = fakeServer();
  const view = await mountEditing([ORDERS()[0]], server);
  try {
    await act(async () =>
      view.api().onCellSelectionChange([
        {
          anchorRowId: "r-1",
          anchorColumnId: "no",
          focusRowId: "r-1",
          focusColumnId: "no",
        },
      ]),
    );
    view.api().gesture.current = "paste";
    view.api().notePaste("A\nB");
    await act(async () => view.api().onCellEdit(typed("r-1", "A")));
    await settle();
    let refuse = true;
    server.state.answer = (method) => {
      if (method !== "DELETE" || !refuse) return null;
      refuse = false;
      return reply(503, { code: "service-unavailable", error: "Down." });
    };
    server.calls.length = 0;
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(
      server.calls.map((c) => c.method),
      ["DELETE"],
      "the cells are not touched once the rows are refused",
    );
    assert.equal(view.rows().length, 2);
    assert.equal(view.cell("r-1", "no"), "A");

    await act(async () => view.api().undo());
    await settle();
    assert.equal(view.rows().length, 1);
    assert.equal(view.cell("r-1", "no"), "Old");
  } finally {
    await view.unmount();
  }
});

test("the person's own change made elsewhere is said as theirs, a colleague's by name", () => {
  const outcome = {
    applied: [],
    versions: new Map(),
    conflicts: [
      { rowId: "r-1", key: "no", current: "X", author: "u-me" },
      { rowId: "r-2", key: "no", current: "Y", author: "u-dan" },
    ],
    serverVersions: new Map(),
    forbidden: [],
    gone: [],
    failed: [],
    error: null,
  };
  assert.deepEqual(
    grid.outcomeMessages(
      outcome,
      COLUMNS,
      "edit",
      (id) => (id === "u-dan" ? "Dan" : null),
      null,
      "u-me",
    ),
    [labels.ownChangeMessage(1, "cell"), labels.conflictMessage(1, "Dan")],
  );
});

test("redo with nothing undone says so", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().redo());
    assert.deepEqual(
      view.toasts.map((t) => t.message),
      [labels.TABLE_LABELS.nothingToRedo],
    );
    assert.equal(server.calls.length, 0);
  } finally {
    await view.unmount();
  }
});

test("a group undo whose later step is refused keeps what landed: the rows go, the refused cell stays and is named, redo brings back only the rows", async () => {
  // DG-585 walk carry-over (3): the delete lands, then the cell's write-back is refused (403, a
  // row the person did not add). What landed is undone and kept for redo; the refused cell is
  // neither undone nor kept, and the message names it.
  const server = fakeServer();
  const view = await mountEditing([ORDERS()[0]], server);
  try {
    await pastedGroup(view);
    server.state.refuse.PATCH = () =>
      reply(403, {
        error: "You may not change this row.",
        code: "forbidden",
        requestId: "req-1",
      });
    server.calls.length = 0;
    const before = view.toasts.length;
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(
      server.calls.map((c) => c.method),
      ["DELETE", "PATCH"],
    );
    assert.equal(view.rows().length, 1, "the made rows are gone");
    assert.equal(view.cell("r-1", "no"), "A", "the refused cell stays");
    assert.deepEqual(view.counts, [2, -2]);
    const said = undoneSaid(view.toasts.slice(before));
    assert.equal(said.length, 1, "one Undone message");
    assert.match(said[0].message, /1 cell is in a row you did not add/);

    // Nothing is left to undo: the refused cell is not kept for another try.
    await act(async () => view.api().undo());
    await settle();
    assert.equal(view.toasts.at(-1).message, labels.TABLE_LABELS.nothingToUndo);

    // Redo brings back what was undone, the rows, and writes no cell.
    server.state.refuse = {};
    server.calls.length = 0;
    await act(async () => view.api().redo());
    await settle();
    assert.deepEqual(
      server.calls.map((c) => c.method),
      ["POST"],
    );
    assert.equal(view.rows().length, 3);
    assert.equal(view.cell("r-1", "no"), "A");
  } finally {
    await view.unmount();
  }
});

const PLACED = () => [
  { id: "r-1", version: 1, position: "1", cells: { no: "Old", days: 3 } },
  { id: "r-2", version: 1, position: "2", cells: { no: "Other", days: 5 } },
];

test("Shift+Enter's new row goes right below its row: the server gets a position between the two, the page shows it there, and undo deletes it", async () => {
  const server = fakeServer();
  const view = await mountEditing(PLACED(), server);
  try {
    let id = null;
    await act(async () => {
      id = await view.api().addRowBelow("r-1");
    });
    assert.equal(id, "n-1");
    const post = server.calls.find((c) => c.method === "POST");
    assert.deepEqual(post.body.rows, [{ cells: {}, position: "1.5" }]);
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "n-1", "r-2"],
    );
    assert.equal(view.rows()[1].position, "1.5");
    assert.deepEqual(view.counts, [1]);

    await act(async () => view.api().undo());
    await settle();
    assert.equal(server.calls.at(-1).method, "DELETE");
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "r-2"],
    );

    // Redo puts it back in the same place.
    await act(async () => view.api().redo());
    await settle();
    assert.equal(server.calls.at(-1).method, "POST");
    assert.equal(server.calls.at(-1).body.rows[0].position, "1.5");
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "n-2", "r-2"],
    );
  } finally {
    await view.unmount();
  }
});

test("Shift+Enter in a grouped view: the new row takes the group's value so it stays under the same heading", async () => {
  const server = fakeServer();
  const view = await mountEditing(PLACED(), server);
  try {
    await act(async () => {
      await view.api().addRowBelow("r-2", "no");
    });
    const post = server.calls.find((c) => c.method === "POST");
    assert.deepEqual(post.body.rows[0].cells, { no: "Other" });
    // The last loaded row: halfway to the next whole step, never past it.
    assert.equal(post.body.rows[0].position, "2.5");
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "r-2", "n-1"],
    );
  } finally {
    await view.unmount();
  }
});

test("Duplicate: a copy of each ticked row right below it, one undo step, the toast says how many and the ticks clear", async () => {
  const server = fakeServer();
  const view = await mountEditing(PLACED(), server);
  try {
    await act(async () =>
      view.api().setRowSelection({ "r-1": true, "r-2": true }),
    );
    await act(async () => view.api().duplicateTicked());
    await settle();
    const posts = server.calls.filter((c) => c.method === "POST");
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0].body.rows, [
      { cells: { no: "Old", days: 3 }, position: "1.5" },
      { cells: { no: "Other", days: 5 }, position: "2.5" },
    ]);
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "n-1", "r-2", "n-2"],
    );
    assert.deepEqual(view.rows()[1].cells, { no: "Old", days: 3 });
    assert.equal(view.api().ticked.size, 0);
    const toast = view.toasts.at(-1);
    assert.equal(toast.message, labels.rowsDuplicated(2));
    assert.equal(toast.message, "2 rows duplicated");
    assert.equal(typeof toast.undo, "function");

    await act(async () => toast.undo());
    await settle();
    const deletes = server.calls.filter((c) => c.method === "DELETE");
    assert.equal(deletes.length, 1);
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "r-2"],
    );
  } finally {
    await view.unmount();
  }
});

test("a paste past the last column says how many values had no column to go to", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () =>
      view.api().onCellSelectionChange([
        {
          anchorRowId: "r-1",
          anchorColumnId: "days",
          focusRowId: "r-1",
          focusColumnId: "days",
        },
      ]),
    );
    view.api().gesture.current = "paste";
    view.api().notePaste("4\textra");
    await settle();
    assert.deepEqual(
      view.toasts.map((t) => t.message),
      ["1 value had no column to go to"],
    );
  } finally {
    await view.unmount();
  }
});

test("a paste onto a computed column, or onto a column the view hides, says the value had no column to go to", async () => {
  const server = fakeServer();
  const columns = [
    ...COLUMNS,
    { key: "weight", label: "Weight", type: "formula", formula: "days * 2" },
  ];
  const view = await mountEditing(ORDERS(), server, { columns });
  try {
    await act(async () =>
      view.api().onCellSelectionChange([
        {
          anchorRowId: "r-1",
          anchorColumnId: "weight",
          focusRowId: "r-1",
          focusColumnId: "weight",
        },
      ]),
    );
    view.api().gesture.current = "paste";
    view.api().notePaste("99", columns);
    await settle();
    assert.deepEqual(
      view.toasts.map((t) => t.message),
      ["1 value had no column to go to"],
    );
  } finally {
    await view.unmount();
  }
});

// --- DG-585 (row move) ------------------------------------------------------------------------------

const THREE = () => [
  { id: "r-1", version: 1, cells: { no: "A", days: 1 } },
  { id: "r-2", version: 1, cells: { no: "B", days: 2 } },
  { id: "r-3", version: 1, cells: { no: "C", days: 3 } },
];
const ids = (view) => view.rows().map((r) => r.id);

// Revert note: make `moveRow` send `cells` too, or drop `after` from the patch (table-grid.tsx,
// `sendMove`), and the first assertion on the request fails; drop the `stack.current.record` of the
// move and the undo half fails (nothing to undo).
test("a moved row changes place at once and is sent as one change with `after` and no cells; undo puts it after its old neighbour, redo moves it again, each under the version this page wrote", async () => {
  const server = fakeServer();
  const view = await mountEditing(THREE(), server);
  try {
    let landed;
    await act(async () => {
      landed = await view.api().moveRow("r-1", "r-2");
    });
    await settle();
    assert.equal(landed, true);
    assert.deepEqual(ids(view), ["r-2", "r-1", "r-3"]);
    assert.equal(server.calls.length, 1);
    assert.equal(server.calls[0].method, "PATCH");
    assert.deepEqual(server.calls[0].body, {
      rows: [{ rowId: "r-1", version: 1, after: "r-2" }],
    });
    assert.equal(view.rows().find((r) => r.id === "r-1").version, 2);
    assert.equal(view.phases.at(-1), "saved");

    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(ids(view), ["r-1", "r-2", "r-3"]);
    assert.deepEqual(server.calls[1].body, {
      rows: [{ rowId: "r-1", version: 2, after: null }],
    });
    assert.ok(
      view.toasts.some((t) => t.message === labels.TABLE_LABELS.undone),
    );

    await act(async () => view.api().redo());
    await settle();
    assert.deepEqual(ids(view), ["r-2", "r-1", "r-3"]);
    assert.deepEqual(server.calls[2].body, {
      rows: [{ rowId: "r-1", version: 3, after: "r-2" }],
    });
    // One move is one step: one undo, then nothing more.
    await act(async () => view.api().undo());
    await settle();
    await act(async () => view.api().undo());
    await settle();
    assert.equal(server.calls.length, 4);
    assert.ok(
      view.toasts.some((t) => t.message === labels.TABLE_LABELS.nothingToUndo),
    );
  } finally {
    await view.unmount();
  }
});

// Review F1. Revert note: read the row's version at the call again (before `queue.current.run` in
// `sendMove`, table-grid.tsx) and the second request carries version 1, the version the first
// move had already used (a real server refuses it as changed since): the request assertion fails.
// Review round 2: with a guard that sends a move only while the row still stands where that move
// put it (be6aaffff's `placed()`), the first move is never sent and the same assertion fails.
test("two quick moves of one row, the second sent before the first answered: the second goes under the version the first wrote, and both land", async () => {
  const server = fakeServer();
  const view = await mountEditing(THREE(), server);
  try {
    let first;
    let second;
    await act(async () => {
      const one = view.api().moveRow("r-1", "r-2");
      const two = view.api().moveRow("r-1", "r-3");
      [first, second] = await Promise.all([one, two]);
    });
    await settle();
    assert.equal(first, true);
    assert.equal(second, true);
    assert.deepEqual(
      server.calls.map((c) => c.body),
      [
        { rows: [{ rowId: "r-1", version: 1, after: "r-2" }] },
        { rows: [{ rowId: "r-1", version: 2, after: "r-3" }] },
      ],
    );
    assert.deepEqual(ids(view), ["r-2", "r-3", "r-1"]);
    assert.equal(view.rows().find((r) => r.id === "r-1").version, 3);
    // Each move is its own step: undo puts the row after the row it followed before the second.
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(ids(view), ["r-2", "r-1", "r-3"]);
    assert.deepEqual(server.calls[2].body, {
      rows: [{ rowId: "r-1", version: 3, after: "r-2" }],
    });
  } finally {
    await view.unmount();
  }
});

// Review round 2. Revert note: put a refused row back after the row it followed at its own call
// (no settled place per row, be6aaffff) and the first refusal leaves it after r-3 unsent, the
// second move is sent and refused and puts it after r-2: the order ends [r-2, r-1, r-3] while
// the server keeps r-1 first, and the order and request-count assertions fail.
test("two quick moves of one row, the first refused: the row goes back where the server has it, the second is not sent, one refusal is said and no undo step is kept", async () => {
  const server = fakeServer();
  const view = await mountEditing(THREE(), server);
  let patches = 0;
  server.state.answer = (method) => {
    if (method !== "PATCH") return null;
    patches += 1;
    return patches === 1
      ? changedSince([
          {
            id: "r-1",
            found: true,
            version: 5,
            cells: { no: "A2", days: 1 },
            updatedBy: null,
          },
        ])
      : null;
  };
  try {
    let first;
    let second;
    await act(async () => {
      const one = view.api().moveRow("r-1", "r-2");
      const two = view.api().moveRow("r-1", "r-3");
      [first, second] = await Promise.all([one, two]);
    });
    await settle();
    assert.equal(first, false);
    assert.equal(second, false);
    assert.deepEqual(ids(view), ["r-1", "r-2", "r-3"]);
    assert.deepEqual(
      server.calls.filter((c) => c.method === "PATCH").map((c) => c.body),
      [{ rows: [{ rowId: "r-1", version: 1, after: "r-2" }] }],
    );
    assert.equal(
      view.toasts.filter(
        (t) => t.message === labels.rowConflictMessage(1, null),
      ).length,
      1,
    );
    await act(async () => view.api().undo());
    await settle();
    assert.ok(
      view.toasts.some((t) => t.message === labels.TABLE_LABELS.nothingToUndo),
    );
    assert.equal(server.calls.filter((c) => c.method === "PATCH").length, 1);
  } finally {
    await view.unmount();
  }
});

// Review N1. Revert note: keep the row's entry after a refusal (no `moving.current.delete` in
// `sendMove`'s catch, table-grid.tsx) and the move made after the refusal joins the refused entry,
// is not sent and leaves the row unmoved: the request and order assertions fail.
test("a move made after a refusal, while other writes are still on their way, is sent; the moves queued before the refusal are not", async () => {
  const server = fakeServer();
  const view = await mountEditing(THREE(), server);
  let patches = 0;
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  server.state.answer = (method, body) => {
    if (method !== "PATCH") return null;
    patches += 1;
    if (patches === 1)
      return changedSince([
        {
          id: "r-1",
          found: true,
          version: 5,
          cells: { no: "A2", days: 1 },
          updatedBy: null,
        },
      ]);
    if (patches === 2)
      return held.then(() =>
        reply(200, {
          seq: 1,
          marked: 0,
          rows: body.rows.map((r) => ({ id: r.rowId, version: r.version + 1 })),
        }),
      );
    return null;
  };
  try {
    let first;
    let queued;
    let later;
    // A (refused), a cell edit of another row (held on its way), B (queued behind it).
    await act(async () => {
      first = view.api().moveRow("r-1", "r-2");
      view.api().onCellEdit(typed("r-2", "B2"));
      queued = view.api().moveRow("r-1", "r-3");
    });
    await settle();
    assert.equal(await first, false);
    assert.deepEqual(ids(view), ["r-1", "r-2", "r-3"]);
    assert.equal(
      view.toasts.filter(
        (t) => t.message === labels.rowConflictMessage(1, null),
      ).length,
      1,
    );
    // After the refusal the person moves the row again, from where it went back to.
    await act(async () => {
      later = view.api().moveRow("r-1", "r-3");
    });
    await act(async () => {
      release();
    });
    await settle();
    assert.equal(await queued, false);
    assert.equal(await later, true);
    const moves = server.calls
      .filter((c) => c.method === "PATCH" && "after" in c.body.rows[0])
      .map((c) => [c.body.rows[0].rowId, c.body.rows[0].after]);
    assert.deepEqual(moves, [
      ["r-1", "r-2"],
      ["r-1", "r-3"],
    ]);
    assert.deepEqual(ids(view), ["r-2", "r-3", "r-1"]);
  } finally {
    await view.unmount();
  }
});

// Revert note: drop the put-back in `sendMove`'s catch (table-grid.tsx) and the order assertions
// fail (the row stays where it was dropped though nothing was saved).
test("a refused move puts the row back where it was and says why; it is not an undo step", async () => {
  const server = fakeServer();
  const view = await mountEditing(THREE(), server);
  server.state.answer = (method) =>
    method === "PATCH"
      ? reply(403, { code: "forbidden", error: "Not yours." })
      : null;
  try {
    let landed;
    await act(async () => {
      landed = await view.api().moveRow("r-3", null);
    });
    await settle();
    assert.equal(landed, false);
    assert.deepEqual(ids(view), ["r-1", "r-2", "r-3"]);
    assert.ok(
      view.toasts.some((t) => t.message === labels.ROW_MOVE_LABELS.forbidden),
    );

    // Someone changed the row since: put back, and named as a change made since.
    server.state.answer = (method) =>
      method === "PATCH"
        ? changedSince([
            {
              id: "r-2",
              found: true,
              version: 5,
              cells: { no: "B2", days: 2 },
              updatedBy: null,
            },
          ])
        : null;
    await act(async () => {
      landed = await view.api().moveRow("r-2", null);
    });
    await settle();
    assert.equal(landed, false);
    assert.deepEqual(ids(view), ["r-1", "r-2", "r-3"]);
    assert.ok(
      view.toasts.some((t) => t.message === labels.rowConflictMessage(1, null)),
    );

    await act(async () => view.api().undo());
    await settle();
    assert.ok(
      view.toasts.some((t) => t.message === labels.TABLE_LABELS.nothingToUndo),
    );
    assert.equal(server.calls.length, 2, "nothing more was sent");
  } finally {
    await view.unmount();
  }
});

// Revert note: sort the anchor by `columnList` again instead of `drawnKeys` (table-grid.tsx,
// `useTableEditing`, onCellSelectionChange) and the new row reads { no: "5" }: the paste starts
// at Order, the authored first column, not at Days, the drawn first one.
test("a paste past the last row and its anchor follow the person's own column order", async () => {
  const server = fakeServer();
  // The person moved Days before Order: the grid draws Days first.
  const view = await mountEditing([THREE()[0]], server, {
    order: ["days", "no"],
  });
  try {
    // The range runs from Order to Days; its left edge as drawn is Days.
    await act(async () =>
      view.api().onCellSelectionChange([
        {
          anchorRowId: "r-1",
          anchorColumnId: "no",
          focusRowId: "r-1",
          focusColumnId: "days",
        },
      ]),
    );
    view.api().gesture.current = "paste";
    // The grid hands over its drawn columns (`shownInOrder`): Days, then Order.
    view.api().notePaste("4\tX\n5\tb", [COLUMNS[1], COLUMNS[0]]);
    await act(async () =>
      view.api().onCellEdit([
        { rowId: "r-1", columnId: "days", value: 4 },
        { rowId: "r-1", columnId: "no", value: "X" },
      ]),
    );
    await settle();
    const post = server.calls.find((c) => c.method === "POST");
    assert.ok(post, "the line past the last row makes a row");
    assert.deepEqual(post.body.rows, [{ cells: { days: 5, no: "b" } }]);
  } finally {
    await view.unmount();
  }
});

const CHOICE_COLUMNS = [
  { key: "no", label: "Order", type: "text" },
  { key: "status", label: "Status", type: "choice", options: ["Open", "Done"] },
  { key: "days", label: "Days", type: "number" },
];
const CHOICE_ROWS = () => [
  { id: "r-1", version: 1, cells: { no: "A", status: "Open", days: 1 } },
  { id: "r-2", version: 1, cells: { no: "B", days: 2 } },
  { id: "r-3", version: 1, cells: { no: "C", status: "Open", days: 3 } },
  { id: "r-4", version: 1, cells: { no: "D", status: "Open", days: 4 } },
];
/** The grid's order as drawn: the tick boxes, then the columns as authored. */
const DRAWN = () => ({
  rows: ["r-1", "r-2", "r-3", "r-4"],
  columns: ["select", "no", "status", "days"],
});
const select = (anchorRowId, anchorColumnId, focusRowId, focusColumnId) => [
  { anchorRowId, anchorColumnId, focusRowId, focusColumnId },
];

test("pick once for a range: one write sets every choice cell of the picker's column in the range, the ticked rows outside it stay, the toast counts the cells left alone, and one undo takes it all back", async () => {
  const server = fakeServer();
  const view = await mountEditing(CHOICE_ROWS(), server, {
    columns: CHOICE_COLUMNS,
  });
  try {
    // Ticked: r-1, r-3 and r-4. A one-cell pick on r-1 would spread to r-3 and r-4.
    await act(async () =>
      view.api().setRowSelection({ "r-1": true, "r-3": true, "r-4": true }),
    );
    // Rows 1..2, Status..Days: 2 status cells, 2 days cells.
    await act(async () =>
      view.api().onCellSelectionChange(select("r-1", "status", "r-2", "days")),
    );
    await act(async () => view.api().pickCell("r-1", "status", "Done", DRAWN));
    await settle();
    const patches = server.calls.filter((c) => c.method === "PATCH");
    assert.equal(patches.length, 1, "one write");
    const sent = patches[0].body.rows.map((r) => [r.rowId, r.cells]);
    assert.deepEqual(sent, [
      ["r-1", { status: "Done" }],
      ["r-2", { status: "Done" }],
    ]);
    assert.equal(view.cell("r-1", "status"), "Done");
    assert.equal(view.cell("r-2", "status"), "Done");
    assert.equal(view.cell("r-3", "status"), "Open", "a ticked row stays");
    assert.equal(view.cell("r-4", "status"), "Open", "a ticked row stays");
    assert.equal(view.cell("r-1", "days"), 1, "another column stays");
    const toast = view.toasts.at(-1);
    assert.equal(toast.message, labels.rangePickMessage(2, 2));
    assert.equal(toast.message, "Set 2 cells; 2 skipped: not a choice column");
    assert.equal(typeof toast.undo, "function");

    // One undo step: one write puts both cells back; nothing is left to undo after it.
    await act(async () => view.api().undo());
    await settle();
    const after = server.calls.filter((c) => c.method === "PATCH");
    assert.equal(after.length, 2);
    const back = after[1].body.rows.map((r) => [r.rowId, r.cells]);
    assert.deepEqual(back, [
      ["r-1", { status: "Open" }],
      ["r-2", { status: null }],
    ]);
    assert.equal(view.cell("r-1", "status"), "Open");
    assert.equal(view.cell("r-2", "status") ?? null, null);
    await act(async () => view.api().undo());
    assert.equal(view.toasts.at(-1).message, labels.TABLE_LABELS.nothingToUndo);
  } finally {
    await view.unmount();
  }
});

test("pick once for a range: a range whose cells all hold the word already writes nothing and says so; a one-cell selection still spreads to the ticked rows", async () => {
  const server = fakeServer();
  const view = await mountEditing(CHOICE_ROWS(), server, {
    columns: CHOICE_COLUMNS,
  });
  try {
    const both = select("r-3", "status", "r-4", "status");
    await act(async () => view.api().onCellSelectionChange(both));
    await act(async () => view.api().pickCell("r-3", "status", "Open", DRAWN));
    await settle();
    assert.equal(server.calls.filter((c) => c.method === "PATCH").length, 0);
    assert.equal(view.toasts.at(-1).message, "Set 2 cells");

    // One cell selected: the pick is a one-cell pick, spread to the ticked rows as before.
    await act(async () =>
      view.api().setRowSelection({ "r-1": true, "r-4": true }),
    );
    const one = select("r-1", "status", "r-1", "status");
    await act(async () => view.api().onCellSelectionChange(one));
    await act(async () => view.api().pickCell("r-1", "status", "Done", DRAWN));
    await settle();
    const patches = server.calls.filter((c) => c.method === "PATCH");
    assert.equal(patches.length, 1);
    assert.deepEqual(
      patches[0].body.rows.map((r) => r.rowId),
      ["r-1", "r-4"],
    );
  } finally {
    await view.unmount();
  }
});

// DG-585 (gap G1): a formula cell follows an edit. A write answers only `{id, version}`, so the
// hook reads the written rows again by id when a formula reads what was written.
const TWICE_COLUMNS = [
  ...COLUMNS,
  { key: "twice", label: "Twice", type: "formula", formula: "{days} * 2" },
];
const TWICE_ROWS = () => [
  { id: "r-1", version: 1, cells: { no: "Old", days: 3, twice: 6 } },
  { id: "r-2", version: 1, cells: { no: "Other", days: 5, twice: 10 } },
];
/** The server's rows after the writes: each row's version and cells, `twice` worked out. */
function storedRows(server, rows) {
  const held = new Map(rows.map((r) => [r.id, r]));
  server.state.stored = (id) => held.get(id) ?? null;
  return (id, version, cells) =>
    held.set(id, {
      id,
      version,
      cells: { ...cells, twice: cells.days * 2 },
    });
}
const gets = (server) => server.calls.filter((c) => c.method === "GET");

// Revert note: without the re-read in `perform` (table-grid.tsx `reread`), no GET is sent after
// the PATCH and "twice" keeps 6 after days becomes 7, so `gets(server)` is empty and the cell
// assertion (14) fails; without `ids` in the client (`fetchRowsByIds`) the path assertion fails.
test("gap G1: an edit a formula reads is followed by one read of that row by id; the formula cell shows the server's value without a reload; an edit no formula reads reads nothing", async () => {
  const server = fakeServer();
  const store = storedRows(server, TWICE_ROWS());
  const view = await mountEditing(TWICE_ROWS(), server, {
    columns: TWICE_COLUMNS,
  });
  try {
    store("r-1", 2, { no: "Old", days: 7 });
    await act(async () => view.api().onCellEdit(typed("r-1", 7, "days")));
    await settle();
    assert.deepEqual(
      server.calls.map((c) => c.method),
      ["PATCH", "GET"],
    );
    assert.equal(gets(server)[0].path, "/api/v1/tables/t-1/rows?ids=r-1");
    assert.equal(view.cell("r-1", "days"), 7);
    assert.equal(view.cell("r-1", "twice"), 14);
    assert.equal(view.cell("r-2", "twice"), 10);

    // The order's text is read by no formula: the write alone.
    server.calls.length = 0;
    await act(async () => view.api().onCellEdit(typed("r-1", "New")));
    await settle();
    assert.deepEqual(
      server.calls.map((c) => c.method),
      ["PATCH"],
    );
  } finally {
    await view.unmount();
  }
});

// Revert note: without the re-read, the batch over two ticked rows and its undo send no GET (the
// counts of one GET each fail) and "twice" keeps its old values; a re-read per row instead of per
// batch would send two GETs for the ticked write.
test("gap G1: one read per write batch: a change across ticked rows reads both rows in one GET, and its undo reads them again once", async () => {
  const server = fakeServer();
  const store = storedRows(server, TWICE_ROWS());
  const view = await mountEditing(TWICE_ROWS(), server, {
    columns: TWICE_COLUMNS,
  });
  try {
    await act(async () =>
      view.api().setRowSelection({ "r-1": true, "r-2": true }),
    );
    store("r-1", 2, { no: "Old", days: 4 });
    store("r-2", 2, { no: "Other", days: 4 });
    await act(async () => view.api().onCellEdit(typed("r-1", 4, "days")));
    await settle();
    assert.equal(server.calls.filter((c) => c.method === "PATCH").length, 1);
    assert.deepEqual(
      gets(server).map((c) => c.path),
      ["/api/v1/tables/t-1/rows?ids=r-1,r-2"],
    );
    assert.equal(view.cell("r-1", "twice"), 8);
    assert.equal(view.cell("r-2", "twice"), 8);

    server.calls.length = 0;
    store("r-1", 3, { no: "Old", days: 3 });
    store("r-2", 3, { no: "Other", days: 5 });
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(
      server.calls.map((c) => c.method),
      ["PATCH", "GET"],
    );
    assert.equal(view.cell("r-1", "twice"), 6);
    assert.equal(view.cell("r-2", "twice"), 10);
  } finally {
    await view.unmount();
  }
});

// Revert note: without `mergeReread`'s version check, the late answer of version 1 lays 99 over
// the loaded row of version 2 (the "twice" assertion fails); without its formula-only rule the
// stale days 1 of the re-read replaces the typed 7 (the "days" assertion fails).
test("gap G1: a re-read never lays an older row over a newer one, and never touches a typed cell", async () => {
  const server = fakeServer();
  const view = await mountEditing(TWICE_ROWS(), server, {
    columns: TWICE_COLUMNS,
  });
  try {
    // The read answers a row older than the one the write left loaded.
    server.state.stored = (id) =>
      id === "r-1"
        ? { id, version: 1, cells: { no: "Old", days: 3, twice: 99 } }
        : null;
    await act(async () => view.api().onCellEdit(typed("r-1", 7, "days")));
    await settle();
    assert.equal(gets(server).length, 1);
    assert.equal(view.rows()[0].version, 2);
    assert.equal(view.cell("r-1", "twice"), 6);
    assert.equal(view.cell("r-1", "days"), 7);

    // The same version: only the formula cell is taken, never the typed one.
    server.state.stored = (id) =>
      id === "r-1"
        ? { id, version: 3, cells: { no: "Old", days: 1, twice: 16 } }
        : null;
    await act(async () => view.api().onCellEdit(typed("r-1", 8, "days")));
    await settle();
    assert.equal(view.rows()[0].version, 3);
    assert.equal(view.cell("r-1", "days"), 8);
    assert.equal(view.cell("r-1", "twice"), 16);
  } finally {
    await view.unmount();
  }
});

// Revert note: without the wholeTable branch (every loaded row's id), the GET names only r-1 and
// r-2's share keeps its old value; without the re-read of made rows in `makeRows`, the new row's
// formula cell stays empty and no GET follows the POST.
test("gap G1: a formula over every row (ALLROWS) re-reads every loaded row in one GET; a new row reads its formula cells too", async () => {
  const server = fakeServer();
  const columns = [
    ...COLUMNS,
    {
      key: "share",
      label: "Share",
      type: "formula",
      formula: "{days} / SUM(ALLROWS({days}))",
    },
  ];
  const rows = () => [
    { id: "r-1", version: 1, cells: { no: "Old", days: 3, share: 0.375 } },
    { id: "r-2", version: 1, cells: { no: "Other", days: 5, share: 0.625 } },
  ];
  const held = new Map(rows().map((r) => [r.id, r]));
  server.state.stored = (id) => held.get(id) ?? null;
  const view = await mountEditing(rows(), server, { columns });
  try {
    held.set("r-1", {
      id: "r-1",
      version: 2,
      cells: { no: "Old", days: 5, share: 0.5 },
    });
    held.set("r-2", {
      id: "r-2",
      version: 1,
      cells: { no: "Other", days: 5, share: 0.5 },
    });
    await act(async () => view.api().onCellEdit(typed("r-1", 5, "days")));
    await settle();
    assert.deepEqual(
      gets(server).map((c) => c.path),
      ["/api/v1/tables/t-1/rows?ids=r-1,r-2"],
    );
    assert.equal(view.cell("r-1", "share"), 0.5);
    assert.equal(view.cell("r-2", "share"), 0.5);

    server.calls.length = 0;
    held.set("n-1", {
      id: "n-1",
      version: 1,
      cells: { no: "Fresh", share: 0 },
    });
    await act(async () => view.api().addRowFromText("Fresh"));
    await settle();
    assert.deepEqual(
      server.calls.map((c) => c.method),
      ["POST", "GET"],
    );
    assert.equal(
      gets(server)[0].path,
      "/api/v1/tables/t-1/rows?ids=r-1,r-2,n-1",
    );
    assert.equal(view.cell("n-1", "share"), 0);
  } finally {
    await view.unmount();
  }
});

// DG-585 (review note on the G1 re-read). Revert note: with the chunks read one after another
// (fetchRowsByIds before this change) `ROWS_BY_ID_PARALLEL` is undefined and at most one read is
// open, so the in-flight assertion (4) fails; the order and failure assertions hold either way.
test("gap G1: a re-read of many rows by id keeps up to four chunk reads open at once, joins the answers in chunk order, and a failed chunk fails the call with no chunk started after it", async () => {
  const ids = Array.from({ length: 950 }, (_, i) => `r-${i}`);
  const chunkOf = (path) =>
    Math.floor(Number(/ids=r-(\d+)/.exec(path)[1]) / client.ROWS_BY_ID_MAX);
  const reader = (fails) => {
    const seen = { open: 0, most: 0, paths: [] };
    const transport = {
      read: async (path) => {
        seen.paths.push(path);
        seen.open += 1;
        seen.most = Math.max(seen.most, seen.open);
        const chunk = chunkOf(path);
        try {
          if (chunk === fails) throw new Error("chunk-failed");
          // Later chunks answer first, so the join order cannot come from the answer order.
          await new Promise((r) => setTimeout(r, (10 - chunk) * 3));
          const list = decodeURIComponent(/ids=([^&]*)$/.exec(path)[1]);
          return {
            rows: list.split(",").map((id) => ({ id, version: 2, cells: {} })),
            nextCursor: null,
            marked: chunk,
          };
        } finally {
          seen.open -= 1;
        }
      },
    };
    return { seen, transport };
  };

  const ok = reader(null);
  const page = await client.fetchRowsByIds("t-1", ids, {
    transport: ok.transport,
  });
  assert.equal(client.ROWS_BY_ID_PARALLEL, 4);
  assert.equal(ok.seen.paths.length, 10);
  assert.equal(ok.seen.most, 4);
  assert.deepEqual(
    page.rows.map((r) => r.id),
    ids,
  );
  assert.equal(page.marked, 9);

  const bad = reader(1);
  await assert.rejects(
    client.fetchRowsByIds("t-1", ids, { transport: bad.transport }),
    /chunk-failed/,
  );
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(
    bad.seen.paths.map(chunkOf),
    [0, 1, 2, 3],
    "no chunk starts after a failed one",
  );
});

/** The server refuses to bring any of these rows back: each was deleted too long ago. */
const expiredUndelete = (ids) =>
  reply(409, {
    code: "not-deleted",
    error: "Some of these rows cannot be brought back. Nothing was saved.",
    rows: ids.map((rowId) => ({ rowId, reason: "expired" })),
  });

// Review A2 (the undelete refused as expired, so the row is made anew). Revert note: on e30710d9c
// the undo of the delete makes the row again as n-1 but the older cells entry still names r-1,
// which is no longer loaded and no longer written: the second undo sends no PATCH and says the
// row is gone (both the PATCH and the toast assertions fail).
test("review A2: edit a row, delete it, undo (it comes back under a new id), undo again: the edit is undone on the row that came back", async () => {
  const server = fakeServer();
  server.state.undelete = expiredUndelete;
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().onCellEdit(typed("r-1", "New")));
    await settle();
    await act(async () => view.api().deleteRows(["r-1"]));
    await settle();
    assert.equal(server.calls.at(-1).method, "DELETE");
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-2"],
    );
    await act(async () => view.api().undo());
    await settle();
    assert.equal(server.calls.at(-1).method, "POST");
    assert.equal(view.cell("n-1", "no"), "New");

    view.toasts.length = 0;
    await act(async () => view.api().undo());
    await settle();
    const last = server.calls.at(-1);
    assert.equal(last.method, "PATCH");
    assert.deepEqual(last.body.rows, [
      { rowId: "n-1", version: 1, cells: { no: "Old" } },
    ]);
    assert.equal(view.cell("n-1", "no"), "Old");
    assert.ok(
      !view.toasts.some((t) => t.message.includes(labels.TABLE_LABELS.rowGone)),
    );
  } finally {
    await view.unmount();
  }
});

// Review A2 (the undelete refused as expired). Revert note: on e30710d9c the made-rows entry
// still names n-1 after the undo of the delete made the row again as n-2, so the second undo
// sends DELETE for n-1 (the rowId assertion fails) and n-2 stays on the page (the rows assertion
// fails).
test("review A2: add a row, delete it, undo, undo again: the row that came back is the one deleted", async () => {
  const server = fakeServer();
  server.state.undelete = expiredUndelete;
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().addRowFromText("Fresh"));
    await act(async () => view.api().deleteRows(["n-1"]));
    await settle();
    await act(async () => view.api().undo());
    await settle();
    assert.equal(server.calls.at(-1).method, "POST");
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "r-2", "n-2"],
    );
    await act(async () => view.api().undo());
    await settle();
    const last = server.calls.at(-1);
    assert.equal(last.method, "DELETE");
    assert.deepEqual(last.body.rows, [{ rowId: "n-2", version: 1 }]);
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "r-2"],
    );
  } finally {
    await view.unmount();
  }
});

// Review minor. Revert note: on e30710d9c `deleteNow` clears the ticks before the DELETE, so a
// refused delete leaves r-1 on the page without its tick (`ticked.size` is 0, not 1).
test("review: a refused delete keeps the rows and their ticks", async () => {
  const server = fakeServer();
  server.state.refuse.DELETE = () =>
    reply(403, { code: "forbidden", error: "Not yours" });
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().setRowSelection({ "r-1": true }));
    await act(async () => view.api().deleteRows(["r-1"]));
    await settle();
    assert.equal(server.calls.at(-1).method, "DELETE");
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "r-2"],
    );
    assert.deepEqual([...view.api().ticked], ["r-1"]);
  } finally {
    await view.unmount();
  }
});

// --- The undo of a delete: the same rows back by id (tables follow-up "undelete rows by id") -----
//
// Revert notes (each test fails without the logic it names):
// - (a) send the old undo of a delete (`reversePart` of the made rows, a POST of new rows) in place
//   of `bringBack`: no undelete is asked, the rows come back as n-1, and redo deletes n-1;
// - (b) drop `stack.current.remap(renamed)` (or the `recreate` fallback) from the refused undo: the
//   second undo sends no PATCH for the row made anew;
// - (c) let a 403 fall back (`undeleteFallsBack` true for 403): a POST of new rows is sent and the
//   row shows again;
// - (d) let a failure that is not an answer fall back: a POST of new rows is sent (only the
//   undelete throws in that test) and the row shows again as n-1;
// - (e) in `undeleteAndRead`, rethrow `invalid-undelete` instead of reading the rows back: nothing
//   is read by id and the row stays off the page.

/** POSTs of new rows (`…/rows`), never the undelete (`…/rows/undelete`). */
const madeRows = (calls) =>
  calls.filter((c) => c.method === "POST" && c.path.endsWith("/rows"));
const undeletes = (calls) =>
  calls.filter((c) => c.method === "POST" && c.path.endsWith("/rows/undelete"));

test("undelete (a): the undo of a delete asks for the same ids, shows them as the server answers, says nothing of new rows, and redo deletes them again", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().deleteRows(["r-1"]));
    await settle();
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-2"],
    );
    view.toasts.length = 0;
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(
      undeletes(server.calls).map((c) => c.body),
      [{ ids: ["r-1"] }],
    );
    assert.equal(madeRows(server.calls).length, 0);
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "r-2"],
    );
    const back = view.rows().find((r) => r.id === "r-1");
    assert.equal(back.version, 2);
    assert.equal(back.position, "u-r-1");
    assert.equal(back.cells.no, "Old");
    assert.ok(
      !view.toasts.some((t) => /new rows?\b/.test(t.message)),
      JSON.stringify(view.toasts),
    );

    await act(async () => view.api().redo());
    await settle();
    const again = server.calls.at(-1);
    assert.equal(again.method, "DELETE");
    assert.deepEqual(again.body.rows, [{ rowId: "r-1", version: 2 }]);
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-2"],
    );
  } finally {
    await view.unmount();
  }
});

test("undelete (b): a 409 expired makes the row anew under a new id with the expired words, and the stack names the new id", async () => {
  const server = fakeServer();
  server.state.undelete = expiredUndelete;
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().onCellEdit(typed("r-1", "New")));
    await settle();
    await act(async () => view.api().deleteRows(["r-1"]));
    await settle();
    view.toasts.length = 0;
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(
      undeletes(server.calls).map((c) => c.body),
      [{ ids: ["r-1"] }],
    );
    assert.equal(madeRows(server.calls).length, 1);
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["n-1", "r-2"],
    );
    assert.ok(
      // One undo toast: "Undone", then why the row came back as a new one.
      view.toasts.some(
        (t) =>
          t.message ===
          `${labels.TABLE_LABELS.undone} ${labels.rowsExpiredMessage(1)}`,
      ),
      JSON.stringify(view.toasts),
    );

    await act(async () => view.api().undo());
    await settle();
    const last = server.calls.at(-1);
    assert.equal(last.method, "PATCH");
    assert.deepEqual(last.body.rows, [
      { rowId: "n-1", version: 1, cells: { no: "Old" } },
    ]);
  } finally {
    await view.unmount();
  }
});

test("undelete (c): a 403 makes nothing and says the rows may not come back", async () => {
  const server = fakeServer();
  server.state.undelete = () =>
    reply(403, { code: "forbidden", error: "Not yours" });
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().deleteRows(["r-1"]));
    await settle();
    view.toasts.length = 0;
    await act(async () => view.api().undo());
    await settle();
    assert.equal(undeletes(server.calls).length, 1);
    assert.equal(madeRows(server.calls).length, 0);
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-2"],
    );
    assert.ok(
      view.toasts.some((t) => t.message === labels.undeleteForbiddenMessage),
      JSON.stringify(view.toasts),
    );
  } finally {
    await view.unmount();
  }
});

test("undelete (d): a fetch that throws makes nothing; the failure is said", async () => {
  const server = fakeServer();
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().deleteRows(["r-1"]));
    await settle();
    view.toasts.length = 0;
    // Only the undelete throws: were it to fall back, the POST of new rows would go through.
    server.state.undelete = () => {
      throw new TypeError("fetch failed");
    };
    await act(async () => view.api().undo());
    await settle();
    assert.equal(undeletes(server.calls).length, 1);
    assert.equal(madeRows(server.calls).length, 0);
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-2"],
    );
    assert.ok(view.toasts.length > 0);
    assert.ok(!view.toasts.some((t) => /new rows?\b/.test(t.message)));
  } finally {
    await view.unmount();
  }
});

test("undelete (e): a yes whose answer cannot be read reads the rows back by id and shows them, with no POST of rows", async () => {
  const server = fakeServer();
  server.state.undelete = () => reply(200, { done: true });
  server.state.stored = (id) =>
    id === "r-1"
      ? { id: "r-1", version: 5, cells: { no: "Old", days: 3 } }
      : null;
  const view = await mountEditing(ORDERS(), server);
  try {
    await act(async () => view.api().deleteRows(["r-1"]));
    await settle();
    await act(async () => view.api().undo());
    await settle();
    assert.equal(undeletes(server.calls).length, 1);
    assert.ok(
      server.calls.some(
        (c) => c.method === "GET" && c.path.endsWith("/rows?ids=r-1"),
      ),
    );
    assert.equal(madeRows(server.calls).length, 0);
    assert.deepEqual(
      view.rows().map((r) => r.id),
      ["r-1", "r-2"],
    );
    assert.equal(view.rows().find((r) => r.id === "r-1").version, 5);

    await act(async () => view.api().redo());
    await settle();
    const again = server.calls.at(-1);
    assert.equal(again.method, "DELETE");
    assert.deepEqual(again.body.rows, [{ rowId: "r-1", version: 5 }]);
  } finally {
    await view.unmount();
  }
});

test("DG-587: undo and redo reach the change made in the table beside this one, and say where", async () => {
  const family = [
    { id: "t-1", title: "Suppliers" },
    { id: "t-2", title: "Orders" },
  ];
  const server = fakeServer();
  const toasts = [];
  const box = {};
  const rowsOf = { "t-1": ORDERS(), "t-2": [] };
  function Page({ id }) {
    const [rows, setRows] = useState(rowsOf[id]);
    const page = {
      me: null,
      onSaving: () => {},
      transport: server.transport,
      notify: (message) => toasts.push(message),
    };
    const api = grid.useTableEditing({
      ...page,
      tableId: id,
      columns: COLUMNS,
      rows,
      setRows,
      canEdit: true,
      beside: () => family,
    });
    box.api = api;
    return h(grid.UndoBeside, {
      ...page,
      steps: api.awaySteps,
      onDone: api.awayDone,
    });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const show = (id) =>
    act(async () => reactRoot.render(h(Page, { key: id, id })));
  const sent = () => {
    const { path, body } = server.calls
      .filter((c) => c.method === "PATCH")
      .at(-1);
    return [path.includes("t-1"), body.rows];
  };
  try {
    await show("t-1");
    await act(async () => box.api.onCellEdit(typed("r-1", "New")));
    await settle();
    await show("t-2");
    await act(async () => box.api.undo());
    await settle();
    assert.deepEqual(sent(), [
      true,
      [{ rowId: "r-1", version: 2, cells: { no: "Old" } }],
    ]);
    assert.equal(toasts.at(-1), "Undone in Suppliers");
    await act(async () => box.api.redo());
    await settle();
    assert.deepEqual(sent()[1], [
      { rowId: "r-1", version: 3, cells: { no: "New" } },
    ]);
    assert.equal(toasts.at(-1), "Done again in Suppliers");
    // Back where the change was made, it is said as any other.
    await show("t-1");
    await act(async () => box.api.undo());
    await settle();
    assert.equal(toasts.at(-1), labels.TABLE_LABELS.undone);
    await act(async () => box.api.undo());
    assert.equal(toasts.at(-1), labels.TABLE_LABELS.nothingToUndo);
  } finally {
    await act(async () => reactRoot.unmount());
  }
});
