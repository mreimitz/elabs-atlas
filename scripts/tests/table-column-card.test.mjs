/**
 * DG-585 column card: a column's name becomes its key ("Größe" gives `grosse`, never `gro_e`); a
 * new column takes the bare key and, when the server refuses it because an earlier column had it
 * (`key-removed`), once more with a random tail, and a second refusal says so in words. The card's
 * changes are operations of the one define path (`defineTable`); a dry run on the held text
 * answers what stops working and whether the server would refuse the change, and then the
 * question offers no "anyway". Cancelling the question keeps the card open as the person left it.
 * "At the bottom" (the column's total) is offered for number, formula and rollup columns only,
 * starts from the column's total, and is set or cleared through the same define.
 * Adding a column, the name guesses the type (`guessType`) until the person picks one, and Add
 * hands the new key on so the page can put the focus in its first cell.
 * The walk drives the card in the hosted page (W50 and up; At the bottom W64 to W69; the guess
 * W57a).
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
// The card together with the page cache it reads: a module loaded by itself has a cache of its own.
const ENTRY = "\0card-and-cache";
const card = (
  await runnerImport("card-and-cache", {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "card-and-cache",
        enforce: "pre",
        resolveId: (id) => (id === "card-and-cache" ? ENTRY : null),
        load: (id) =>
          id === ENTRY
            ? `export * from ${JSON.stringify(`${root}src/managed/tables/table-column-card.tsx`)};
export { pageCache } from ${JSON.stringify(`${root}src/managed/page-cache.ts`)};`
            : null,
      },
    ],
  })
).module;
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

test("At the bottom: the draft starts from the column's total, adds and sets it only for types that take one, clears it with null", () => {
  const days = { ...COLUMNS[1], total: "sum" };
  const draft = card.startDraft({ mode: "edit", column: days });
  assert.equal(draft.total, "sum");
  assert.equal(
    card.startDraft({ mode: "edit", column: COLUMNS[1] }).total,
    undefined,
  );

  assert.deepEqual(
    define.addOperation(
      "cost",
      { label: "Cost", type: "number", total: "average" },
      null,
    ).column,
    { key: "cost", label: "Cost", type: "number", total: "average" },
  );
  assert.deepEqual(
    define.addOperation(
      "note",
      { label: "Note", type: "text", total: "sum" },
      null,
    ).column,
    { key: "note", label: "Note", type: "text" },
    "a text column takes no total",
  );

  assert.deepEqual(define.setOperations(days, draft), []);
  assert.deepEqual(define.setOperations(days, { ...draft, total: "average" }), [
    { op: "setColumn", key: "days", set: { total: "average" } },
  ]);
  assert.deepEqual(define.setOperations(days, { ...draft, total: null }), [
    { op: "setColumn", key: "days", set: { total: null } },
  ]);
  assert.deepEqual(
    define.setOperations(COLUMNS[1], {
      label: "Days",
      type: "number",
      total: "sum",
    }),
    [{ op: "setColumn", key: "days", set: { total: "sum" } }],
  );
  // A type that takes no total leaves it to the define, which drops it.
  const toText = define.setOperations(days, { ...draft, type: "text" });
  assert.deepEqual(toText, [
    { op: "setColumn", key: "days", set: { type: "text" } },
  ]);

  const withTotal = define.applyOperations(TABLE, [
    { op: "setColumn", key: "days", set: { total: "average" } },
  ]);
  assert.match(withTotal, /key: days.*total: average/);
  assert.doesNotMatch(
    define.applyOperations(withTotal, toText),
    /total:/,
    "a change to text drops the total",
  );
  assert.doesNotMatch(
    define.applyOperations(withTotal, [
      { op: "setColumn", key: "days", set: { total: null } },
    ]),
    /total:/,
  );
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
  assert.deepEqual(saved, {
    key: "size_aaaa",
    saved: { from: "rev-1", to: "rev-3" },
  });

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

test("the name guesses the type: dates, numbers, ticks and people by their usual words; anything else is text", () => {
  const guesses = {
    "Due date": "date",
    Startdate: "date",
    Deadline: "date",
    Update: "text",
    Candidate: "text",
    // Reviewer 17 (N1, N2): whole words, in the order the guess reads them.
    Start: "text",
    "Update date": "date",
    "Last update date": "date",
    "Approved on": "date",
    Birthday: "date",
    "When?": "date",
    "End user": "text",
    "Front end": "text",
    "Day of week": "text",
    "Approved by": "person",
    "Done by": "person",
    "Price?": "number",
    "How many?": "number",
    "Can edit?": "check",
    "Should ship": "check",
    "Number of persons": "number",
    "Person days": "number",
    "Contact email": "text",
    "Contact phone": "text",
    Contact: "person",
    "T-shirt size": "text",
    "Opening hours": "text",
    // Reviewer 17 (F2): a number that names something is text: leading zeros, "+49" and "INV-001".
    "Phone number": "text",
    "Invoice number": "text",
    "Order number": "text",
    "Account number": "text",
    "Serial number": "text",
    "Customer ID": "text",
    Reference: "text",
    "ZIP code": "text",
    "Postal code": "text",
    Number: "number",
    Price: "number",
    Hours: "number",
    Count: "number",
    "# of seats": "number",
    "Budget €": "number",
    Days: "number",
    Done: "check",
    "Is paid": "check",
    "Approved?": "check",
    Owner: "person",
    Assignee: "person",
    Reviewers: "person",
    // The orchestrator's calls on reviewer 17's notes on 7c2e3a27c.
    // N1: an identifier only with an identifier mark; a figure of the thing is a number.
    "Invoice no": "text",
    "Order nr": "text",
    "Order #": "text",
    "Order total": "number",
    "Invoice amount": "number",
    "Order count": "number",
    "Code coverage %": "number",
    // N2: a number word wins over "due".
    "Amount due": "number",
    "Balance due": "number",
    "Total due": "number",
    Due: "date",
    "Date due": "date",
    // N3: "… on" is a date only after a past participle.
    "Created on": "date",
    "Updated on": "date",
    "Modified on": "date",
    "Completed on": "date",
    "Closed on": "date",
    "Opened on": "date",
    "Signed on": "date",
    "Started on": "date",
    "Ended on": "date",
    "Paid on": "date",
    "Delivered on": "date",
    "Shipped on": "date",
    "Published on": "date",
    "Sent on": "date",
    "Received on": "date",
    "Submitted on": "date",
    "Reviewed on": "date",
    "Born on": "date",
    "Expires on": "date",
    "Depends on": "text",
    "Based on": "text",
    "Turned on": "text",
    // N4: a trailing "?" is a tick when nothing else matched.
    "Paid?": "check",
    "Active?": "check",
    "Billable?": "check",
    "Who?": "person",
    // Reviewer 17 on 2a1814151: "id" is an identifier on its own; "number of" counts.
    "ID number": "text",
    "Number of customers": "number",
    "Number of orders": "number",
    "Number of invoices": "number",
    "No. of accounts": "number",
    // Reviewer 17 on 5d2ee935d: a count of something is a number, whatever it counts.
    "Nr of orders": "number",
    "Number of IDs": "number",
    "# of IDs": "number",
    Notes: "text",
    "": "text",
  };
  for (const [name, type] of Object.entries(guesses))
    assert.equal(define.guessType(name), type, name);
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
function mount(deps, { columns = COLUMNS, ...extra } = {}) {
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
    const controls = card.useColumnCard("t-1", true, columns, {
      onHide: (key) => (got.hidden = key),
      onRowsChanged: () => undefined,
      deps,
      notify,
      ...extra,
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

test("the card shows At the bottom for a number or formula column, never for text", async () => {
  const live = liveDeps(TABLE);
  const page = mount(live.deps);
  const open = (column) => {
    const edit = page.got.controls
      .items(column, false)
      .find((i) => i.id === "edit-column");
    React.act(() => edit.onSelect());
    const dialog = slot("table-column-card");
    assert.ok(dialog, "the card opens");
    return dialog;
  };
  const close = (dialog) =>
    React.act(() => buttonNamed(dialog, labels.COLUMN_LABELS.cancel).click());
  try {
    let dialog = open(COLUMNS[1]);
    const field = dialog.querySelector('[data-slot="table-column-total"]');
    assert.ok(field, "a number column has At the bottom");
    assert.match(field.textContent, /At the bottom/);
    assert.match(field.textContent, new RegExp(labels.COLUMN_LABELS.totalNone));
    close(dialog);
    dialog = open(COLUMNS[3]);
    assert.ok(
      dialog.querySelector('[data-slot="table-column-total"]'),
      "a formula column has it",
    );
    close(dialog);
    dialog = open(COLUMNS[4]);
    assert.equal(
      dialog.querySelector('[data-slot="table-column-total"]'),
      null,
      "a text column has none",
    );
    // Choosing Number in the card brings it.
    React.act(() =>
      dialog.querySelector('button[role="radio"][value="number"]').click(),
    );
    assert.ok(slot("table-column-total"));
    close(dialog);
  } finally {
    page.unmount();
  }
});

test("adding, the type follows the name until the person picks one; Add hands on the new key", async () => {
  const live = liveDeps(TABLE);
  const added = [];
  const page = mount(live.deps, { onAdded: (key) => added.push(key) });
  const typeName = (dialog, value) => {
    const input = dialog.querySelector("input");
    React.act(() => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  };
  const checked = (dialog) =>
    dialog.querySelector('button[role="radio"][aria-checked="true"]')?.value;
  try {
    const add = page.got.controls
      .items(COLUMNS[1], false)
      .find((i) => i.id === "add-column-after");
    React.act(() => add.onSelect());
    const dialog = slot("table-column-card");
    assert.equal(checked(dialog), "text", "a new column starts as text");
    typeName(dialog, "Due date");
    assert.equal(checked(dialog), "date", "Due date guesses a date");
    typeName(dialog, "Hours");
    assert.equal(checked(dialog), "number", "the guess follows the name");
    React.act(() =>
      dialog.querySelector('button[role="radio"][value="text"]').click(),
    );
    typeName(dialog, "Due date");
    assert.equal(checked(dialog), "text", "a picked type stays");
    await React.act(async () =>
      buttonNamed(dialog, labels.COLUMN_LABELS.add).click(),
    );
    await settle();
    assert.deepEqual(added, ["due_date"]);
    // The saved column is the picked type: its key's line and the two after it say text.
    const lines = live.calls.saves.at(-1).input.yaml.split("\n");
    const at = lines.findIndex((line) => line.includes("due_date"));
    const own = lines.slice(at, at + 3).join("\n");
    assert.ok(at >= 0 && own.includes("type: text"), own);
  } finally {
    page.unmount();
  }
});

test("editing a second column while the card is open shows that column's own form, not the first one's draft (breakit)", async () => {
  const live = liveDeps(TABLE);
  const page = mount(live.deps);
  const editOf = (column) =>
    page.got.controls.items(column, false).find((i) => i.id === "edit-column");
  const nameField = () => slot("table-column-card").querySelector("input");
  try {
    React.act(() => editOf(COLUMNS[1]).onSelect());
    const input = nameField();
    assert.equal(input.value, "Days");
    React.act(() => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(input, "Hours");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    assert.equal(nameField().value, "Hours");
    // Edit column on Weight while the Days card still holds "Hours": the card is Weight's.
    React.act(() => editOf(COLUMNS[3]).onSelect());
    assert.equal(nameField().value, "Weight", "the second column's own name");
    assert.equal(
      slot("table-column-card").querySelector(
        'button[role="radio"][aria-checked="true"]',
      )?.value,
      "formula",
      "the second column's own type",
    );
    // Days, opened again, starts from what is saved: the unsaved "Hours" is gone, nothing saved.
    React.act(() => editOf(COLUMNS[1]).onSelect());
    assert.equal(nameField().value, "Days");
    assert.equal(live.calls.saves.length, 0);
  } finally {
    page.unmount();
  }
});

test("deleting a column another table adds up asks first, naming both; Delete anyway deletes it", async () => {
  const LINKED = [
    { key: "name", label: "Name", type: "text" },
    { key: "supplier", label: "Supplier", type: "link", table: "ws/t-2" },
    { key: "amount", label: "Amount", type: "number" },
    { key: "note", label: "Note", type: "text" },
  ];
  const live = liveDeps(`table: 1
title: Orders
one: order
columns:
  - { key: name, label: Name, type: text }
  - { key: supplier, label: Supplier, type: link, table: ws/t-2 }
  - { key: amount, label: Amount, type: number }
  - { key: note, label: Note, type: text }
views:
  - { id: all, name: All, kind: grid }
`);
  const SUPPLIERS = `table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: sum, label: Total, type: rollup, table: ws/t-1, link: supplier, column: amount, agg: sum }
  - { key: other, label: Other, type: rollup, table: ws/t-9, link: supplier, column: note, agg: count }
views:
  - { id: all, name: All, kind: grid }
`;
  const own = live.deps.client();
  const deps = {
    ...live.deps,
    client: () => ({
      ...own,
      getDocument: async (id) => ({
        value: { id, kind: "table", headRevisionId: "r" },
        etag: '"x"',
      }),
      getRevision: async (id) => {
        assert.equal(id, "t-2");
        return { id: "r", yaml: SUPPLIERS };
      },
    }),
  };
  const page = mount(deps, { columns: LINKED });
  const remove = async (column) => {
    const item = page.got.controls
      .items(column, false)
      .find((i) => i.id === "delete-column");
    React.act(() => item.onSelect());
    await settle();
  };
  try {
    await remove(LINKED[2]);
    const ask = slot("table-column-ask");
    assert.ok(ask, "the delete asks first");
    assert.match(ask.textContent, /Total in Suppliers adds it up/);
    assert.doesNotMatch(ask.textContent, /Other/);
    assert.equal(live.calls.saves.length, 0);
    React.act(() =>
      buttonNamed(ask, labels.COLUMN_LABELS.anyway("Delete")).click(),
    );
    await settle();
    assert.equal(live.calls.saves.length, 1);
    // Nothing over there reads this one: it goes without a question.
    await remove(LINKED[3]);
    assert.equal(slot("table-column-ask"), null);
    assert.equal(live.calls.saves.length, 2);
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

// Revert note: make `sharedChoicesOf` answer null (src/managed/tables/table-shared-choices.ts) and
// the card saves the table itself, not the workbook.
test("shared choices are saved in the workbook, then the table's own change; the Undo takes both back", async () => {
  card.pageCache().setQueryData(["table-family", "book"], {
    value: {
      parent: { id: "book", title: "Work", kind: "workbook", folderId: "f" },
      tables: [{ id: "t-1", title: "Tasks", columns: [], links: [] }],
    },
  });
  const heads = new Map([
    [
      "book",
      {
        id: "b-1",
        yaml: "workbook: 1\ntitle: Work\nlists:\n  stages: { options: [Open, Done] }\n",
      },
    ],
    ["t-1", { id: "t-1a", yaml: TABLE }],
  ]);
  const saves = [];
  let open = { documentId: "t-1", loaded: null };
  const loadedOf = (id) => ({
    document: { id, headRevisionId: heads.get(id).id },
    etag: `"${heads.get(id).id}"`,
    head: heads.get(id),
  });
  open.loaded = loadedOf("t-1");
  const editing = {
    settle: async () => null,
    store: { get: () => open },
    reviewBase: () => undefined,
    open: (loaded) => {
      open = { documentId: loaded.document.id, loaded };
    },
  };
  const api = {
    getDocument: async (id) => ({
      value: loadedOf(id).document,
      etag: loadedOf(id).etag,
    }),
    getRevision: async (id) => heads.get(id),
    saveRevision: async (id, input, etag) => {
      assert.equal(etag, `"${heads.get(id).id}"`, "saved on the newest head");
      saves.push({ id, ...input });
      const head = { id: `${id}-${saves.length}`, yaml: input.yaml };
      heads.set(id, head);
      // The server writes the workbook's choices into the table.
      if (id === "book")
        heads.set("t-1", {
          id: `t-1-with-${saves.length}`,
          yaml: heads.get("t-1").yaml,
        });
      return { value: head, etag: `"${head.id}"` };
    },
  };
  const page = mount(
    { client: () => api, editing: () => editing },
    { columns: COLUMNS },
  );
  try {
    const shared = { ...COLUMNS[2], list: "stages" };
    const edit = page.got.controls
      .items(shared, false)
      .find((i) => i.id === "edit-column");
    React.act(() => edit.onSelect());
    const dialog = slot("table-column-card");
    assert.ok(dialog.querySelector('[data-slot="table-choices-shared"]'));
    typeInto(
      dialog.querySelector(
        `input[aria-label="${labels.COLUMN_LABELS.choice(1)}"]`,
      ),
      "New",
    );
    typeInto(dialog.querySelector("input"), "Phase");
    React.act(() => dialog.querySelector("form").requestSubmit());
    await settle();
    await settle();
    assert.deepEqual(page.said.failed, []);
    assert.deepEqual(
      saves.map(({ id }) => id),
      ["book", "t-1"],
    );
    assert.match(saves[0].yaml, /options: \[ ?New, Done ?\]/);
    assert.deepEqual(saves[0].renameOptions, [
      { key: "stages", from: "Open", to: "New" },
    ]);
    assert.match(saves[1].yaml, /Phase/);
    assert.equal(open.loaded.head.id, heads.get("t-1").id);
    page.said.done.at(-1).undo();
    await settle();
    await settle();
    assert.deepEqual(page.said.failed, []);
    assert.deepEqual(
      saves.slice(2).map(({ id }) => id),
      ["book", "t-1"],
    );
    assert.deepEqual(saves[2].renameOptions, [
      { key: "stages", from: "New", to: "Open" },
    ]);
    assert.ok(!saves[3].yaml.includes("Phase"));
  } finally {
    page.unmount();
  }
});
