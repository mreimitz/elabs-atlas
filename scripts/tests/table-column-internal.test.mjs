/**
 * DG-585 "Only for us" (owner decision 29): a column marked `internal: true` is left out of
 * everything made for a customer. The column menu marks it and takes the mark off; the mark is a
 * one-key change of the table's definition, saved as a new revision through the editor's save
 * (ETag, head as the expected revision), so comments, the column order and every other line stay.
 * The reader keeps the mark, the header shows the eye icon with its words, the menu entry names
 * what it will do. The walk drives the menu, the toast and the header (W25 and up).
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-column-internal.test.mjs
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
const internal = await load("src/managed/tables/table-column-internal.tsx");
const viewState = await load("src/managed/tables/table-view-state.ts");

const BLOCK = `# Orders we track
title: Orders
columns:
  - key: name # the order's name
    label: Order
    type: text
  - key: cost
    label: Cost
    type: number
views:
  - id: all
    name: All
    kind: grid
`;

test("marking a column adds internal: true to that column only and keeps comments and order", () => {
  const out = internal.setColumnInternal(BLOCK, "cost", true);
  assert.equal(
    out,
    BLOCK.replace(
      "    type: number\n",
      "    type: number\n    internal: true\n",
    ),
  );
  const read = client.readTableDefinition(out);
  assert.deepEqual(
    read.columns.map((c) => [c.key, c.internal === true]),
    [
      ["name", false],
      ["cost", true],
    ],
  );
});

test("taking the mark off removes the key, as the server's define does", () => {
  const marked = internal.setColumnInternal(BLOCK, "cost", true);
  assert.equal(internal.setColumnInternal(marked, "cost", false), BLOCK);
});

test("a flow-style column is marked in place", () => {
  const text = "columns:\n  - { key: a, label: A }\n  - { key: b, label: B }\n";
  assert.equal(
    internal.setColumnInternal(text, "b", true),
    "columns:\n  - { key: a, label: A }\n  - { key: b, label: B, internal: true }\n",
  );
});

test("a column already as asked gives the same text back; an unknown column or bad text gives null", () => {
  assert.equal(internal.setColumnInternal(BLOCK, "name", false), BLOCK);
  assert.equal(internal.setColumnInternal(BLOCK, "gone", true), null);
  assert.equal(internal.setColumnInternal("columns: [", "name", true), null);
  assert.equal(internal.setColumnInternal("title: x\n", "name", true), null);
});

test("the reader keeps only a true mark", () => {
  const read = client.readTableDefinition(
    "columns:\n  - { key: a, internal: yes-please }\n  - { key: b, internal: true }\n",
  );
  assert.deepEqual(
    read.columns.map((c) => c.internal),
    [undefined, true],
  );
});

function stubDeps(head, { unsaved = null, documentId = "t-1" } = {}) {
  const calls = { saves: [], opened: [] };
  const loaded = {
    document: { id: "t-1", kind: "table", headRevisionId: head.id },
    etag: '"e1"',
    head,
  };
  const editing = {
    settle: async () => unsaved,
    store: { get: () => ({ documentId, loaded }) },
    reviewBase: () => undefined,
    open: (next) => calls.opened.push(next),
  };
  const api = {
    saveRevision: async (id, input, etag) => {
      calls.saves.push({ id, input, etag });
      return { value: { id: "rev-2", yaml: input.yaml }, etag: '"e2"' };
    },
  };
  return { calls, deps: { client: () => api, editing: () => editing } };
}

test("saving the mark sends the edited text on the held head and opens the saved revision", async () => {
  const { calls, deps } = stubDeps({ id: "rev-1", yaml: BLOCK });
  await internal.saveColumnInternal(
    "t-1",
    { key: "cost", label: "Cost", type: "number" },
    true,
    deps,
  );
  assert.equal(calls.saves.length, 1);
  const [save] = calls.saves;
  assert.equal(save.id, "t-1");
  assert.equal(save.etag, '"e1"');
  assert.equal(save.input.expectedRevisionId, "rev-1");
  assert.equal(save.input.schemaVersion, "1");
  assert.equal(save.input.summary, labels.INTERNAL_LABELS.summary("Cost"));
  assert.match(save.input.yaml, /type: number\n {4}internal: true\n/);
  assert.equal(calls.opened.length, 1);
  assert.equal(calls.opened[0].head.id, "rev-2");
  assert.equal(calls.opened[0].document.headRevisionId, "rev-2");
  assert.equal(calls.opened[0].etag, '"e2"');
});

test("unsaved edits elsewhere stop the save; a column already as asked saves nothing", async () => {
  const blocked = stubDeps({ id: "rev-1", yaml: BLOCK }, { unsaved: {} });
  await assert.rejects(
    internal.saveColumnInternal(
      "t-1",
      { key: "cost", label: "Cost" },
      true,
      blocked.deps,
    ),
    { message: labels.INTERNAL_LABELS.failed },
  );
  assert.equal(blocked.calls.saves.length, 0);
  const same = stubDeps({ id: "rev-1", yaml: BLOCK });
  await internal.saveColumnInternal(
    "t-1",
    { key: "cost", label: "Cost" },
    false,
    same.deps,
  );
  assert.equal(same.calls.saves.length, 0);
});

test("the menu entry names what it will do; the header of a marked column carries the eye icon's words", () => {
  const seen = [];
  const onToggle = (column, on) => seen.push([column.key, on]);
  const plain = internal.internalMenuItem({ key: "a", label: "A" }, onToggle);
  assert.equal(plain.label, "Only for us");
  plain.onSelect();
  const marked = internal.internalMenuItem(
    { key: "b", label: "B", internal: true },
    onToggle,
  );
  assert.equal(marked.label, "Show to customers again");
  // Showing wears the open eye; the crossed-out one stands right above it, on Hide.
  assert.notEqual(marked.icon.type, plain.icon.type);
  marked.onSelect();
  assert.deepEqual(seen, [
    ["a", true],
    ["b", false],
  ]);

  const columns = [
    { key: "a", label: "A" },
    { key: "b", label: "B", internal: true },
  ];
  const def = { id: "a", header: "A", meta: { numeric: false } };
  assert.equal(internal.withHeaderMarks(def, columns), def);
  const markedDef = internal.withHeaderMarks(
    { id: "b", header: "B", meta: { numeric: true } },
    columns,
  );
  assert.deepEqual(markedDef.meta, { numeric: true, label: "B" });
  assert.equal(typeof markedDef.header, "function");
  const header = JSON.stringify(markedDef.header(), (k, v) =>
    k === "_owner" || k === "_store" ? undefined : v,
  );
  assert.match(
    header,
    /Only for us: left out of everything made for customers/,
  );
  assert.match(header, /"aria-label":"Only for us"/);
});

test("the toast says what happened", () => {
  assert.equal(
    labels.internalToast("Cost", true),
    "Cost is left out of everything made for customers",
  );
  assert.equal(
    labels.internalToast("Cost", false),
    "Cost goes to customers again",
  );
});

test("the header's sort sets the view's sort, as the tools bar's does, and clears it", () => {
  const columns = [{ key: "hours", label: "Hours", type: "number" }];
  const base = {
    filters: [],
    sort: null,
    group: null,
    hidden: [],
    rowHeight: 36,
  };
  const sorted = viewState.reduceView(
    base,
    { type: "setSort", sort: { key: "hours", desc: true } },
    columns,
  );
  assert.deepEqual(sorted.sort, { key: "hours", desc: true });
  assert.equal(sorted.filters, base.filters);
  const cleared = viewState.reduceView(
    sorted,
    { type: "setSort", sort: null },
    columns,
  );
  assert.equal(cleared.sort, null);
});

/** A table document the stub's save moves forward, so an Undo saves on the head the mark made. */
function liveDeps(yaml) {
  const calls = { saves: [], restores: [] };
  let loaded = {
    document: { id: "t-1", kind: "table", headRevisionId: "rev-1" },
    etag: '"e1"',
    head: { id: "rev-1", yaml },
  };
  let refuse = null;
  const editing = {
    settle: async () => null,
    store: { get: () => ({ documentId: "t-1", loaded }) },
    reviewBase: () => undefined,
    open: (next) => {
      loaded = next;
    },
  };
  const api = {
    saveRevision: async (id, input, etag) => {
      if (refuse) throw refuse;
      calls.saves.push({ id, input, etag });
      const n = calls.saves.length + 1;
      return { value: { id: `rev-${n}`, yaml: input.yaml }, etag: `"e${n}"` };
    },
    restoreRevision: async (id, input, etag) => {
      if (refuse) throw refuse;
      calls.restores.push({ id, input, etag });
      const n = calls.saves.length + calls.restores.length + 1;
      return { value: { id: `rev-${n}`, yaml: BLOCK }, etag: `"e${n}"` };
    },
  };
  return {
    calls,
    refuseWith: (error) => {
      refuse = error;
    },
    deps: { client: () => api, editing: () => editing },
  };
}

function recordingNotify() {
  const said = { done: [], failed: [] };
  return {
    said,
    notify: {
      done: (message, undoLabel, undo) =>
        said.done.push({ message, undoLabel, undo }),
      failed: (message) => said.failed.push(message),
    },
  };
}

test("the toggle saves the mark and says so; the toast's Undo restores the revision before on the new head (the one Undo of every definition change)", async () => {
  const live = liveDeps(BLOCK);
  const { said, notify } = recordingNotify();
  const cost = { key: "cost", label: "Cost", type: "number" };
  await internal.toggleColumnInternal("t-1", cost, true, live.deps, notify);
  assert.equal(live.calls.saves.length, 1);
  assert.match(live.calls.saves[0].input.yaml, /internal: true/);
  assert.equal(said.done.length, 1);
  assert.equal(said.done[0].message, labels.internalToast("Cost", true));
  assert.equal(said.done[0].undoLabel, labels.TABLE_LABELS.undo);

  said.done[0].undo();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  // Undo is a restore of the revision the mark was made on, not a second save of the mark.
  assert.equal(live.calls.saves.length, 1);
  assert.equal(live.calls.restores.length, 1);
  const back = live.calls.restores[0];
  assert.equal(back.id, "t-1");
  assert.equal(back.input.revisionId, "rev-1");
  assert.equal(back.input.expectedRevisionId, "rev-2");
  assert.equal(back.input.summary, labels.INTERNAL_LABELS.summaryOff("Cost"));
  assert.equal(back.etag, '"e2"');
  assert.equal(said.done.length, 1);
  assert.deepEqual(said.failed, []);
});

test("DG-593: the message of a change that made names ordinary text says what that means, with its Undo", async () => {
  const live = liveDeps(BLOCK);
  const save = live.deps.client().saveRevision;
  for (const namesWritten of [true, undefined]) {
    const { said, notify } = recordingNotify();
    live.deps.client().saveRevision = async (...args) => {
      const saved = await save(...args);
      return { ...saved, value: { ...saved.value, namesWritten } };
    };
    const saved = await internal.saveTableText(
      "t-1",
      (yaml) => `${yaml}# ${namesWritten}\n`,
      "Column Owner changed",
      live.deps,
    );
    internal.undoBy(
      "t-1",
      saved,
      labels.COLUMN_LABELS.changed("Owner"),
      "Column Owner changed back",
      live.deps,
      notify,
    );
    assert.deepEqual(
      said.done.map(({ message, undoLabel }) => [message, undoLabel]),
      [
        [
          namesWritten
            ? "Owner changed. Names are now ordinary text. Erasing a person will not remove them."
            : "Owner changed",
          labels.TABLE_LABELS.undo,
        ],
      ],
    );
  }
});

test("an Undo after the table changed since says so in the table's words and restores nothing", async () => {
  const live = liveDeps(BLOCK);
  const { said, notify } = recordingNotify();
  const cost = { key: "cost", label: "Cost", type: "number" };
  await internal.toggleColumnInternal("t-1", cost, true, live.deps, notify);
  // Someone saved the table after the mark: the held head moved on.
  await internal.saveTableText(
    "t-1",
    (yaml) => yaml.replace("title: Orders", "title: Orders 2"),
    "renamed",
    live.deps,
  );
  said.done[0].undo();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(live.calls.restores.length, 0);
  assert.deepEqual(said.failed, [labels.INTERNAL_LABELS.changedSince]);
});

test("a server conflict on a definition save or restore shows the table's changed-since words, not the page's generic conflict", async () => {
  const { ManagedApiError } = await load("src/managed/client.ts");
  for (const [status, code] of [
    [409, "conflict"],
    [412, "precondition-failed"],
  ]) {
    const live = liveDeps(BLOCK);
    const { said, notify } = recordingNotify();
    live.refuseWith(new ManagedApiError(status, code, "changed"));
    await internal.toggleColumnInternal(
      "t-1",
      { key: "cost", label: "Cost", type: "number" },
      true,
      live.deps,
      notify,
    );
    assert.deepEqual(said.failed, [labels.INTERNAL_LABELS.changedSince]);
  }
  const keyRemoved = new ManagedApiError(
    422,
    "invalid-content",
    "refused",
    null,
    [
      {
        code: "key-removed",
        message: "columns[2].key: …",
        sceneId: null,
        line: null,
      },
    ],
  );
  assert.equal(internal.isKeyRemoved(keyRemoved), true);
  assert.equal(
    internal.definitionErrorMessage(keyRemoved),
    labels.INTERNAL_LABELS.keyRemoved,
  );
  assert.equal(
    internal.isKeyRemoved(new ManagedApiError(422, "invalid-content", "x")),
    false,
  );
});

test("a refused toggle says why; a save cut off short gets the toggle's own words", async () => {
  const live = liveDeps(BLOCK);
  const { said, notify } = recordingNotify();
  const cost = { key: "cost", label: "Cost", type: "number" };
  live.refuseWith(new Error("The table changed since you opened it"));
  await internal.toggleColumnInternal("t-1", cost, true, live.deps, notify);
  live.refuseWith(new DOMException("cut off", "AbortError"));
  await internal.toggleColumnInternal("t-1", cost, true, live.deps, notify);
  assert.deepEqual(said.done, []);
  assert.equal(said.failed.length, 2);
  assert.match(said.failed[0], /The table changed since you opened it/);
  assert.equal(said.failed[1], labels.INTERNAL_LABELS.failed);
});

test("the hook gives no toggle to someone who may not change the table", async () => {
  const { createElement: h } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const live = liveDeps(BLOCK);
  const { said, notify } = recordingNotify();
  const got = {};
  function Probe({ canEdit }) {
    got[canEdit] = internal.useInternalToggle(
      "t-1",
      canEdit,
      live.deps,
      notify,
    );
    return null;
  }
  renderToStaticMarkup(h(Probe, { canEdit: false }));
  renderToStaticMarkup(h(Probe, { canEdit: true }));
  assert.equal(got[false], undefined);
  assert.equal(typeof got[true], "function");
  got[true]({ key: "cost", label: "Cost", type: "number" }, true);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(live.calls.saves.length, 1);
  assert.equal(said.done.length, 1);
});

test("DG-586: a definition refused as a circle shows the way round the server names", async () => {
  const { ManagedApiError } = await load("src/managed/client.ts");
  const message =
    "The column Days would work itself out: Days, then another table, then Days.";
  const problem = (code, text) => ({
    code,
    message: text,
    sceneId: null,
    line: null,
  });
  const refused = new ManagedApiError(422, "invalid-content", "refused", null, [
    problem("other", "first"),
    problem("circle", message),
  ]);
  assert.equal(internal.definitionErrorMessage(refused), message);
});
