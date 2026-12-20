/**
 * DG-585 column card: a column's name becomes its key ("Größe" gives `grosse`, never `gro_e`); a
 * new column takes the bare key and, when the server refuses it because an earlier column had it
 * (`key-removed`), once more with a random tail, and a second refusal says so in words. The card's
 * changes are operations of the one define path (`defineTable`); a dry run on the held text
 * answers what stops working and whether the server would refuse the change, and then the
 * question offers no "anyway". Cancelling the question keeps the card open as the person left it.
 * The walk drives the card in the hosted page (W50 and up).
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-column-card.test.mjs
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
for (const name of [
  "HTMLElement",
  "HTMLInputElement",
  "HTMLButtonElement",
  "HTMLFormElement",
  "Event",
  "KeyboardEvent",
  "MouseEvent",
  "FocusEvent",
  "Element",
  "Node",
  "MutationObserver",
  "DOMRect",
  "NodeFilter",
  "CustomEvent",
])
  globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.CSS = { escape: (value) => value, supports: () => false };
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const labels = await load("src/managed/tables/labels.ts");
const define = await load("src/managed/tables/table-column-define.ts");
const card = await load("src/managed/tables/table-column-card.tsx");
const internal = await load("src/managed/tables/table-column-internal.tsx");
const { ManagedApiError } = await load("src/managed/client.ts");
const React = await import("react");
const { createRoot } = await import("react-dom/client");

const TABLE = `table: 1
title: Orders
one: order
columns:
  - key: name # the order's name
    label: Name
    type: text
  - { key: days, label: Days, type: number }
  - { key: stage, label: Stage, type: choice, options: [Open, Done] }
  - { key: weight, label: Weight, type: formula, formula: "{days} * 2" }
  - { key: size, label: Size, type: text }
views:
  - { id: all, name: All, kind: grid }
  - { id: big, name: Big, kind: grid, filters: [{ key: size, op: is, value: L }] }
`;

const COLUMNS = [
  { key: "name", label: "Name", type: "text" },
  { key: "days", label: "Days", type: "number" },
  { key: "stage", label: "Stage", type: "choice", options: ["Open", "Done"] },
  { key: "weight", label: "Weight", type: "formula", formula: "{days} * 2" },
  { key: "size", label: "Size", type: "text" },
];

test("a column's name becomes its key: letters folded, marks stripped, never a broken letter", () => {
  assert.equal(define.keyStem("Größe"), "grosse");
  assert.equal(define.keyStem("Day rate"), "day_rate");
  assert.equal(define.keyStem("Café crème"), "cafe_creme");
  assert.equal(define.keyStem("Ærø Łódź"), "aero_lodz");
  assert.equal(define.keyStem("  2024 budget! "), "budget");
  assert.equal(define.keyStem("123"), "column");
  assert.equal(define.keyStem("日本"), "column");
  assert.match(define.keyStem("x".repeat(90)), /^x{40}$/);
});

test("a new column takes the bare key while no column has it, else a random tail", () => {
  assert.equal(define.newColumnKey("Größe", ["name"]), "grosse");
  const zero = () => 0;
  assert.equal(
    define.newColumnKey("Größe", ["grosse"], { random: zero }),
    "grosse_aaaa",
  );
  assert.equal(
    define.newColumnKey("Größe", [], { tail: true, random: zero }),
    "grosse_aaaa",
  );
});

test("the card's operations: add after a column, set only what differs, a choice column leaving choice drops its choices", () => {
  const add = define.addOperation(
    "cost",
    { label: " Cost ", type: "choice", options: [" A", "", "A", "B"] },
    "days",
  );
  assert.deepEqual(add, {
    op: "addColumn",
    column: { key: "cost", label: "Cost", type: "choice", options: ["A", "B"] },
    after: "days",
  });
  const added = define.applyOperations(TABLE, [add]);
  const keys = [...added.matchAll(/key: (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(keys.slice(0, 3), ["name", "days", "cost"]);
  assert.match(added, /# the order's name/);

  assert.deepEqual(
    define.setOperations(COLUMNS[2], {
      label: "Stage",
      type: "choice",
      options: ["Open", "Done"],
    }),
    [],
  );
  assert.deepEqual(
    define.setOperations(COLUMNS[2], { label: "Phase", type: "text" }),
    [
      {
        op: "setColumn",
        key: "stage",
        set: { label: "Phase", type: "text", options: null },
      },
    ],
  );
  assert.deepEqual(define.removeOperation("size"), {
    op: "removeColumn",
    key: "size",
  });
});

test("the dry run: a column only a view filters by stops that view; a column a formula reads is blocked", () => {
  const size = define.dryRun(TABLE, [define.removeOperation("size")]);
  assert.deepEqual(
    size.stops.map((s) => `${s.what}:${s.id}:${s.how}`),
    ["view:big:filters by it"],
  );
  assert.deepEqual(size.blocked, []);
  const days = define.dryRun(TABLE, [define.removeOperation("days")]);
  assert.ok(
    days.stops.some((s) => s.what === "column" && s.id === "weight"),
    JSON.stringify(days.stops),
  );
  assert.ok(
    days.blocked.length > 0,
    "removing a column a formula reads is refused",
  );
});

function liveDeps(yaml, refusals = []) {
  const calls = { saves: [] };
  let loaded = {
    document: { id: "t-1", kind: "table", headRevisionId: "rev-1" },
    etag: '"e1"',
    head: { id: "rev-1", yaml },
  };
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
      calls.saves.push({ id, input, etag });
      const refusal = refusals.shift();
      if (refusal) throw refusal;
      const n = calls.saves.length + 1;
      return { value: { id: `rev-${n}`, yaml: input.yaml }, etag: `"e${n}"` };
    },
  };
  return { calls, deps: { client: () => api, editing: () => editing } };
}

const keyRemoved = () =>
  new ManagedApiError(422, "invalid-content", "refused", null, [
    {
      code: "key-removed",
      message: "columns[2].key: …",
      sceneId: null,
      line: null,
    },
  ]);

test("Add saves the bare key; refused as an earlier column's key, it tries once more with a tail; refused again, it says so in words", async () => {
  const draft = { label: "Size", type: "text" };
  const zero = () => 0;
  const first = liveDeps(TABLE.replace(/\n {2}- \{ key: size.*\n/, "\n"));
  await card.addColumn(
    "t-1",
    draft,
    "days",
    ["name", "days"],
    first.deps,
    zero,
  );
  assert.equal(first.calls.saves.length, 1);
  assert.match(first.calls.saves[0].input.yaml, /key: size\b/);

  const retried = liveDeps(TABLE.replace(/\n {2}- \{ key: size.*\n/, "\n"), [
    keyRemoved(),
  ]);
  const saved = await card.addColumn(
    "t-1",
    draft,
    "days",
    ["name", "days"],
    retried.deps,
    zero,
  );
  assert.equal(retried.calls.saves.length, 2);
  assert.match(retried.calls.saves[1].input.yaml, /key: size_aaaa\b/);
  assert.deepEqual(saved, { from: "rev-1", to: "rev-3" });

  const twice = liveDeps(TABLE.replace(/\n {2}- \{ key: size.*\n/, "\n"), [
    keyRemoved(),
    keyRemoved(),
  ]);
  await assert.rejects(
    card.addColumn("t-1", draft, null, ["name"], twice.deps, zero),
    (error) =>
      internal.definitionErrorMessage(error) ===
      labels.INTERNAL_LABELS.keyRemoved,
  );
  assert.equal(twice.calls.saves.length, 2);
});

test("a formula's first-row result and its refusals read as the editor's sample line", () => {
  assert.deepEqual(card.sampleEvaluation(42), { value: 42, display: "42" });
  assert.deepEqual(card.sampleEvaluation(true), {
    value: true,
    display: "Yes",
  });
  assert.deepEqual(card.sampleEvaluation(null), { value: null, display: "" });
  assert.deepEqual(
    card.sampleEvaluation({ error: "#DIV/0!", message: "Divided by 0" }),
    {
      error: "#DIV/0!",
      words: "Divided by 0",
    },
  );
});

// The hook, mounted: the card, the question, and what Cancel leaves.
function mount(deps) {
  const container = document.createElement("div");
  document.body.append(container);
  const node = createRoot(container);
  const said = { done: [], failed: [] };
  const notify = {
    done: (message, undoLabel, undo) =>
      said.done.push({ message, undoLabel, undo }),
    failed: (message) => said.failed.push(message),
  };
  const got = {};
  function Probe() {
    const controls = card.useColumnCard("t-1", true, COLUMNS, {
      onHide: (key) => (got.hidden = key),
      onRowsChanged: () => undefined,
      deps,
      notify,
    });
    got.controls = controls;
    return controls.view;
  }
  React.act(() => node.render(React.createElement(Probe)));
  return {
    got,
    said,
    unmount: () => {
      React.act(() => node.unmount());
      container.remove();
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 4; i++)
    await React.act(() => new Promise((resolve) => setTimeout(resolve, 0)));
};
const slot = (name) => document.querySelector(`[data-slot="${name}"]`);
const buttonNamed = (scope, name) =>
  [...scope.querySelectorAll("button")].find(
    (b) => b.textContent.trim() === name,
  );

test("cancelling the question about a type change keeps the card open with the person's draft", async () => {
  const live = liveDeps(TABLE);
  const page = mount(live.deps);
  try {
    const days = COLUMNS[1];
    const edit = page.got.controls
      .items(days, false)
      .find((i) => i.id === "edit-column");
    React.act(() => edit.onSelect());
    const dialog = slot("table-column-card");
    assert.ok(dialog, "the card opens");
    const text = dialog.querySelector('button[role="radio"][value="text"]');
    React.act(() => text.click());
    React.act(() => dialog.querySelector("form").requestSubmit());
    await settle();
    const ask = slot("table-column-ask");
    assert.ok(ask, "a type change a formula reads asks first");
    React.act(() => buttonNamed(ask, labels.COLUMN_LABELS.cancel).click());
    await settle();
    assert.equal(slot("table-column-ask"), null);
    const still = slot("table-column-card");
    assert.ok(still, "the card is still open after Cancel");
    assert.equal(
      still
        .querySelector('button[role="radio"][value="text"]')
        .getAttribute("aria-checked"),
      "true",
      "the type the person chose is still chosen",
    );
    assert.equal(live.calls.saves.length, 0);
  } finally {
    page.unmount();
  }
});

test("deleting a column a formula reads offers Cancel and Hide it instead, never Delete anyway", async () => {
  const live = liveDeps(TABLE);
  const page = mount(live.deps);
  try {
    const remove = page.got.controls
      .items(COLUMNS[1], false)
      .find((i) => i.id === "delete-column");
    React.act(() => remove.onSelect());
    await settle();
    const ask = slot("table-column-ask");
    assert.ok(ask, "the delete asks first");
    assert.equal(
      buttonNamed(ask, labels.COLUMN_LABELS.anyway("Delete")),
      undefined,
    );
    assert.match(
      ask.textContent,
      new RegExp(labels.COLUMN_LABELS.blocked("Delete").slice(0, 20)),
    );
    const hide = buttonNamed(ask, labels.COLUMN_LABELS.hideInstead);
    assert.ok(hide);
    assert.ok(buttonNamed(ask, labels.COLUMN_LABELS.cancel));
    React.act(() => hide.click());
    await settle();
    assert.equal(page.got.hidden, "days");
    assert.equal(live.calls.saves.length, 0);
  } finally {
    page.unmount();
  }
});

test("deleting a column only a view filters by asks with Delete anyway, and saves the define's text", async () => {
  const live = liveDeps(TABLE);
  const page = mount(live.deps);
  try {
    const remove = page.got.controls
      .items(COLUMNS[4], false)
      .find((i) => i.id === "delete-column");
    React.act(() => remove.onSelect());
    await settle();
    const ask = slot("table-column-ask");
    const anyway = buttonNamed(ask, labels.COLUMN_LABELS.anyway("Delete"));
    assert.ok(anyway);
    React.act(() => anyway.click());
    await settle();
    assert.equal(live.calls.saves.length, 1);
    const yaml = live.calls.saves[0].input.yaml;
    assert.doesNotMatch(yaml, /\bsize\b/);
    assert.match(yaml, /# the order's name/);
    assert.equal(page.said.done.length, 1);
    assert.equal(
      page.said.done[0].message,
      labels.COLUMN_LABELS.removed("Size"),
    );
  } finally {
    page.unmount();
  }
});

// DG-585: a choice renamed in the card. A React input changes through its value setter and an
// input event, as a person typing does.
const typeInto = (input, value) =>
  React.act(() => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });

test("a choice renamed in place is a renameOption; anything else stays the whole list", () => {
  const stage = COLUMNS[2];
  assert.deepEqual(
    define.setOperations(stage, {
      label: "Stage",
      type: "choice",
      options: ["Open", "Finished"],
    }),
    [{ op: "renameOption", key: "stage", from: "Done", to: "Finished" }],
  );
  // A swap is a reorder, an added choice a new list: no rename.
  assert.deepEqual(
    define.setOperations(stage, {
      label: "Stage",
      type: "choice",
      options: ["Done", "Open"],
    }),
    [{ op: "setColumn", key: "stage", set: { options: ["Done", "Open"] } }],
  );
  assert.deepEqual(
    define.renameOperations(stage, {
      label: "Stage",
      type: "choice",
      options: ["Open", "Done", "Later"],
    }),
    [],
  );
  // A renamed column too: the renames first, then its name; the Undo back in reverse.
  const both = define.setOperations(stage, {
    label: "Phase",
    type: "choice",
    options: ["New", "Done"],
  });
  assert.deepEqual(both, [
    { op: "renameOption", key: "stage", from: "Open", to: "New" },
    { op: "setColumn", key: "stage", set: { label: "Phase" } },
  ]);
  assert.deepEqual(define.renameUndo(stage, both), [
    { op: "renameOption", key: "stage", from: "New", to: "Open" },
    { op: "setColumn", key: "stage", set: { label: "Stage" } },
  ]);
});

// Revert note: make setOperations skip renameOperations (src/managed/tables/table-column-define.ts)
// and the save carries no renameOptions (it sends set.options); make the card's save use `report`
// for a rename (table-column-card.tsx) and its Undo restores rev-1 instead of saving the inverse
// rename on rev-2, so the second save never comes.
test("the card sends a renamed choice as renameOption with the save, and its Undo renames it back on the new head", async () => {
  const live = liveDeps(TABLE);
  const page = mount(live.deps);
  try {
    const edit = page.got.controls
      .items(COLUMNS[2], false)
      .find((i) => i.id === "edit-column");
    React.act(() => edit.onSelect());
    const dialog = slot("table-column-card");
    typeInto(
      dialog.querySelector(
        `input[aria-label="${labels.COLUMN_LABELS.choice(1)}"]`,
      ),
      "New",
    );
    React.act(() => dialog.querySelector("form").requestSubmit());
    await settle();
    assert.equal(live.calls.saves.length, 1);
    const [save] = live.calls.saves;
    assert.deepEqual(save.input.renameOptions, [
      { key: "stage", from: "Open", to: "New" },
    ]);
    assert.match(save.input.yaml, /options: \[ ?New, Done ?\]/);
    assert.equal(page.said.done.length, 1);
    assert.equal(
      page.said.done[0].message,
      labels.COLUMN_LABELS.renamed("Open", "New"),
    );
    assert.equal(page.said.done[0].undoLabel, labels.TABLE_LABELS.undo);
    page.said.done[0].undo();
    await settle();
    assert.equal(live.calls.saves.length, 2);
    const back = live.calls.saves[1].input;
    assert.equal(back.expectedRevisionId, "rev-2");
    assert.deepEqual(back.renameOptions, [
      { key: "stage", from: "New", to: "Open" },
    ]);
    assert.match(back.yaml, /options: \[ ?Open, Done ?\]/);
    assert.deepEqual(page.said.failed, []);
  } finally {
    page.unmount();
  }
});

// Pins existing behaviour, not fail-first: `key={...}` on <ColumnCardDialog> in useColumnCard
// (src/managed/tables/table-column-card.tsx) was already there at 4e9a0873f (line 421). Remove it
// and this fails: React keeps the first card's state, so the second column's card shows the name
// typed into the first ("Phase", not "Days").
test("editing a second column does not take over the first form", async () => {
  const live = liveDeps(TABLE);
  const page = mount(live.deps);
  try {
    const editOf = (column) =>
      page.got.controls
        .items(column, false)
        .find((i) => i.id === "edit-column");
    React.act(() => editOf(COLUMNS[2]).onSelect());
    const nameInput = () =>
      slot("table-column-card").querySelector('input[id$="-name"]');
    typeInto(nameInput(), "Phase");
    assert.equal(nameInput().value, "Phase");
    React.act(() => editOf(COLUMNS[1]).onSelect());
    await settle();
    assert.equal(nameInput().value, "Days");
    assert.equal(live.calls.saves.length, 0);
  } finally {
    page.unmount();
  }
});
