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
 * `refuse` (set by a test) maps a method to the refusal that method is answered with.
 */
function fakeServer() {
  const calls = [];
  const state = { fail: null, made: 0, refuse: {} };
  const fetcher = async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply(200, { token: TOKEN });
    if (state.fail) throw state.fail;
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method: init.method, body });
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
async function mountEditing(initialRows, server) {
  const toasts = [];
  const phases = [];
  const counts = [];
  const box = { api: null, rows: initialRows };
  function Harness() {
    const [rows, setRows] = useState(initialRows);
    box.rows = rows;
    box.api = grid.useTableEditing({
      tableId: "t-1",
      columns: COLUMNS,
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
  const editing = {
    addRowFromText: async (text) => {
      sent.push(text);
      return answers.shift() ?? true;
    },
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
  return {
    sent,
    input,
    type,
    blur,
    enter,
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
    assert.equal(
      view.toasts.at(-1).message,
      labels.TABLE_LABELS.nothingToUndo,
    );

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
