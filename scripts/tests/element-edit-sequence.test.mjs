/**
 * DG-286 M3 — the element edit modal on a sequence diagram (`src/state/element-edit.ts` with
 * `src/spec/dialect/sequence-element-edit.ts`), against the real diagram store and undo
 * history: a participant, message, fragment and note open in the modal; a Save writes only the
 * changed keys and keeps comments; a short-form message's kind is its arrow; a message's ends
 * are never written; a delete takes what goes with it and keeps every message reference on the
 * message it named; Save and delete are one undo step each.
 */
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
globalThis.Element = class Element {};
const head = { appendChild() {}, insertBefore() {}, firstChild: null };
globalThis.document = {
  head,
  documentElement: {
    getAttribute: () => null,
    setAttribute() {},
    dataset: {},
    style: {},
    classList: { add() {}, remove() {}, contains: () => false },
  },
  hidden: false,
  getElementsByTagName: () => [head],
  createElement: () => ({ appendChild() {} }),
  createTextNode: () => ({}),
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  getElementById: () => null,
};
const server = await ssrTestServer(root);
after(() => server.close());
const api = {
  ...(await server.ssrLoadModule("/src/state/history.ts")),
  ...(await server.ssrLoadModule("/src/state/diagram-store.ts")),
  ...(await server.ssrLoadModule("/src/state/compile-text.ts")),
  ...(await server.ssrLoadModule("/src/state/element-edit.ts")),
  ...(await server.ssrLoadModule("/src/routes/use-hash.ts")),
};
const { modeStore } = await server.ssrLoadModule("/src/shell/mode-store.ts");
const { lensStore } = await server.ssrLoadModule("/src/shell/lens-store.ts");

const path = "sequence/edit-modal.yaml";
const SOURCE = `# Checkout, as drawn for the edit modal tests.
diagram: "2"
kind: sequence
title: Checkout
participants:
  - id: shopper
    title: Shopper # the person
    type: actor
  - { id: shop, title: Shop }
  - id: pay
    title: Payments
messages:
  - shopper -> shop: add to cart # first
  - shop ->> pay:
      label: charge
      protocol: HTTPS
  - pay --> shop: paid
  - id: confirm
    from: shop
    to: shopper
    label: confirmation # kept
  - shop -> shop: log order
fragments:
  - type: opt
    title: card on file
    from: 2
    to: 3
  - type: loop
    from: confirm
    to: 5
    fragments:
      - type: critical
        from: 5
notes:
  - at: pay
    side: right
    text: Third party
    after: 3
  - at: [shopper, shop]
    text: Both see the total
`;

const compiled = (text = api.diagramStore.get().text) => api.compileText(text);
/** The canvas id of the message at `index` (0-based) in `c`. */
const messageId = (c, index) => {
  const at = Object.entries(c.origin).find(
    ([key, value]) =>
      key.startsWith("edges[") && value === `messages[${index}]`,
  );
  assert.ok(at, `message ${index} is drawn`);
  return c.spec.edges[Number(/\d+/.exec(at[0])[0])].id;
};
/** The canvas id of the node drawn for the dialect path `p`. */
const nodeAt = (c, p) => {
  const at = Object.entries(c.origin).find(
    ([key, value]) => key.startsWith("nodes[") && value === p,
  );
  assert.ok(at, `${p} is drawn`);
  return c.spec.nodes[Number(/\d+/.exec(at[0])[0])].id;
};

function changedLines(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) out.push([a[i], b[i]]);
  }
  return out;
}

const open = (id, text = SOURCE) =>
  api.openEditSession(text, compiled(text), { kind: "element", id });
const staged = (session, values, text = SOURCE) =>
  api.stagedText(text, compiled(text), session, {
    ...session.values,
    ...values,
  });

beforeEach(() => {
  window.location.hash = api.toHash({ kind: "doc", path });
  lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
  api.diagramActions.load(SOURCE, path);
});

api.installHistory();

test("the source compiles clean", () => {
  const c = compiled(SOURCE);
  assert.deepEqual(
    c.issues.filter((issue) => issue.severity === "error"),
    [],
  );
  assert.equal(api.diagramEditable(c), true);
});

test("a participant, message, fragment and note each open with their own fields", () => {
  const c = compiled(SOURCE);
  const participant = open("shopper");
  assert.equal(participant.kind, "participant");
  assert.equal(participant.values.title, "Shopper");
  assert.equal(participant.values.type, "actor");

  const message = open(messageId(c, 1));
  assert.equal(message.kind, "message");
  assert.equal(message.values.label, "charge");
  assert.equal(message.values.kind, "async", "the arrow `->>` is the kind");
  assert.equal(message.values.protocol, "HTTPS");
  assert.deepEqual([message.written.from, message.written.to], ["shop", "pay"]);
  assert.equal(open(messageId(c, 2)).values.kind, "return");

  const fragment = open(nodeAt(c, "fragments[0]"));
  assert.equal(fragment.kind, "fragment");
  assert.equal(fragment.values.type, "opt");
  assert.equal(fragment.values.title, "card on file");
  assert.equal(
    "fragments" in open(nodeAt(c, "fragments[1]")).written,
    false,
    "nested fragments are not the fragment's own fields",
  );

  const note = open(nodeAt(c, "notes[0]"));
  assert.equal(note.kind, "seqNote");
  assert.equal(note.values.text, "Third party");
  assert.equal(note.values.side, "right");
  assert.deepEqual(api.visibleTabs("participant", participant.values), [
    "content",
    "appearance",
    "reference",
    "technical",
  ]);
  assert.equal(
    api.visibleTabs("message", message.values).includes("reference"),
    false,
  );
});

test("a participant only a message names has no entry to edit", () => {
  const text = `diagram: "2"
kind: sequence
messages:
  - a -> b: hello
`;
  const c = compiled(text);
  assert.equal(api.editableEntry(c, "a"), null);
  assert.equal(api.editableEntry(c, messageId(c, 0))?.kind, "message");
});

test("a Save writes only the changed key; comments, quotes and flow maps stay", () => {
  const shopper = open("shopper");
  assert.deepEqual(
    changedLines(SOURCE, staged(shopper, { title: "Customer" })),
    [["    title: Shopper # the person", "    title: Customer # the person"]],
  );
  const shop = open("shop");
  assert.deepEqual(changedLines(SOURCE, staged(shop, { title: "Store" })), [
    ["  - { id: shop, title: Shop }", "  - { id: shop, title: Store }"],
  ]);
  const note = open(nodeAt(compiled(SOURCE), "notes[0]"));
  assert.deepEqual(changedLines(SOURCE, staged(note, { side: "left" })), [
    ["    side: right", "    side: left"],
  ]);
  const fragment = open(nodeAt(compiled(SOURCE), "fragments[0]"));
  const next = staged(fragment, { type: "alt", title: "card valid" });
  assert.deepEqual(changedLines(SOURCE, next), [
    ["  - type: opt", "  - type: alt"],
    ["    title: card on file", "    title: card valid"],
  ]);
  assert.equal(api.compileText(next).ok, true);
});

test("a short-form message keeps its form: the label in place, the kind as its arrow", () => {
  const c = compiled(SOURCE);
  const first = open(messageId(c, 0));
  assert.deepEqual(changedLines(SOURCE, staged(first, { label: "add item" })), [
    [
      "  - shopper -> shop: add to cart # first",
      "  - shopper -> shop: add item # first",
    ],
  ]);
  assert.deepEqual(changedLines(SOURCE, staged(first, { kind: "async" })), [
    [
      "  - shopper -> shop: add to cart # first",
      "  - shopper ->> shop: add to cart # first",
    ],
  ]);
  assert.deepEqual(changedLines(SOURCE, staged(first, { kind: "return" })), [
    [
      "  - shopper -> shop: add to cart # first",
      "  - shopper --> shop: add to cart # first",
    ],
  ]);
  const charge = open(messageId(c, 1));
  const sync = staged(charge, { kind: "sync" });
  assert.deepEqual(changedLines(SOURCE, sync), [
    ["  - shop ->> pay:", "  - shop -> pay:"],
  ]);
  assert.equal(api.compileText(sync).ok, true);
  const created = staged(charge, { kind: "create" });
  assert.match(
    created,
    /- shop -> pay:\n {6}label: charge\n {6}protocol: HTTPS\n {6}kind: create\n/,
  );
  const reparsed = api.compileText(created);
  assert.equal(reparsed.ok, true);
  assert.equal(reparsed.ast.sequence.messages[1].kind, "create");
  // Back from create to the arrow: `kind:` goes, `->>` comes back.
  const back = api.stagedText(
    created,
    reparsed,
    open(messageId(reparsed, 1), created),
    { ...open(messageId(reparsed, 1), created).values, kind: "async" },
  );
  assert.equal(back, SOURCE);
});

test("a message's ends are never written, whatever is staged", () => {
  const c = compiled(SOURCE);
  const confirm = open(messageId(c, 3));
  assert.deepEqual(
    api.elementPatch(confirm, { ...confirm.values, from: "pay", to: "pay" }),
    {},
  );
  const next = staged(confirm, { label: "receipt", from: "pay" });
  assert.deepEqual(changedLines(SOURCE, next), [
    ["    label: confirmation # kept", "    label: receipt # kept"],
  ]);
});

test("Save on a message is one undo step", () => {
  const c = compiled();
  const session = api.openEditSession(api.diagramStore.get().text, c, {
    kind: "element",
    id: messageId(c, 2),
  });
  assert.deepEqual(
    api.saveEditSession(session, { ...session.values, label: "settled" }),
    { kind: "saved" },
  );
  assert.match(api.diagramStore.get().text, /- pay --> shop: settled\n/);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a participant takes its messages and notes; references stay on their message", () => {
  const c = compiled();
  const consequences = api.deleteConsequences(c, "pay", SOURCE);
  assert.deepEqual(consequences, {
    nested: 0,
    connections: 0,
    notes: 1,
    messages: 2,
    fragments: 1,
  });
  assert.equal(
    api.deleteDescription(consequences),
    "2 messages to or from it, 1 note on it and 1 fragment with no message left are deleted too. You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, "pay"), true);
  const text = api.diagramStore.get().text;
  const after = api.compileText(text);
  assert.deepEqual(
    after.issues.filter((issue) => issue.severity === "error"),
    [],
  );
  assert.doesNotMatch(text, /id: pay|pay|card on file|Third party/);
  // Messages 2 and 3 went: 5 is now 3; `confirm` is an id and stays.
  assert.match(text, /from: confirm\n {4}to: 3\n/);
  assert.match(text, /- type: critical\n {8}from: 3\n/);
  assert.match(text, /title: Shopper # the person/);
  assert.match(text, /label: confirmation # kept/);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a message moves references to it onto the nearest message that stays", () => {
  const c = compiled();
  assert.equal(
    api.deleteDescription(api.deleteConsequences(c, messageId(c, 1), SOURCE)),
    "You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, messageId(c, 1)), true);
  const text = api.diagramStore.get().text;
  const after = api.compileText(text);
  assert.deepEqual(
    after.issues.filter((issue) => issue.severity === "error"),
    [],
  );
  // The opt fragment ran 2..3; 2 went, so it is message 2 (was 3) alone.
  assert.match(text, /title: card on file\n {4}from: 2\n {4}to: 2\n/);
  assert.match(text, /from: confirm\n {4}to: 4\n/);
  assert.match(text, /- type: critical\n {8}from: 4\n/);
  assert.match(text, /text: Third party\n {4}after: 2\n/);
  assert.doesNotMatch(text, /charge/);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a fragment takes the fragments inside it; deleting a note takes only the note", () => {
  const c = compiled();
  const loop = nodeAt(c, "fragments[1]");
  const consequences = api.deleteConsequences(c, loop, SOURCE);
  assert.deepEqual(consequences, { nested: 1, connections: 0, notes: 0 });
  assert.equal(
    api.deleteDescription(consequences),
    "1 element inside it is deleted too. You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, loop), true);
  let text = api.diagramStore.get().text;
  assert.doesNotMatch(text, /loop|critical/);
  assert.match(text, /title: card on file/);
  assert.match(text, /label: confirmation # kept/);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);

  const c2 = compiled();
  assert.equal(api.deleteEditTarget(c2, nodeAt(c2, "notes[1]")), true);
  text = api.diagramStore.get().text;
  assert.doesNotMatch(text, /Both see the total/);
  assert.match(text, /text: Third party\n {4}after: 3\n/);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("the previews compile: a participant alone, a message between its two ends", () => {
  const c = compiled(SOURCE);
  for (const id of ["shopper", messageId(c, 1), messageId(c, 4)]) {
    const session = open(id);
    const source = api.previewText(SOURCE, c, session, {
      ...session.values,
      title: session.kind === "participant" ? "Customer" : session.values.title,
    });
    assert.ok(source, `${id} has a preview`);
    const drawn = api.compileText(source);
    assert.ok(drawn.ast && drawn.graph && drawn.spec && drawn.view, source);
    assert.deepEqual(
      drawn.issues.filter((issue) => issue.severity === "error"),
      [],
      source,
    );
  }
});

test("Edit diagram… offers no root key the drawn kind rejects (sequence: direction, nodeStyle; process: nodeStyle)", () => {
  const PROCESS = `diagram: "2"
kind: process
title: Claims
lanes:
  - id: desk
steps:
  - id: ask
    lane: desk
`;
  for (const [text, rejected, kept] of [
    [SOURCE, ["direction", "nodeStyle"], ["title", "description"]],
    [PROCESS, ["nodeStyle"], ["title", "direction"]],
  ]) {
    const c = compiled(text);
    const session = api.openEditSession(text, c, { kind: "diagram" });
    assert.ok(session, "Edit diagram… opens");
    const keys = api
      .visibleTabs("diagram", session.values, session.omit)
      .flatMap((tab) =>
        api
          .tabFields("diagram", tab, session.values, session.omit)
          .map((field) => field.key),
      );
    for (const key of rejected) {
      assert.ok(!keys.includes(key), `${key} is not offered: ${keys}`);
      assert.equal(session.values[key], undefined, `${key} is not staged`);
    }
    for (const key of kept) assert.ok(keys.includes(key), `${key} is offered`);
  }
});
