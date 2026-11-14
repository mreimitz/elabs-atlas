/**
 * DG-286 M3 — the element edit modal on a process diagram (`src/state/element-edit.ts` with
 * `src/spec/dialect/process-element-edit.ts`), against the real diagram store and undo
 * history: a lane, phase, step and next edge open in the modal; a Save writes only the changed
 * keys and keeps comments; a save that would rename a derived id writes the current id instead
 * (concept §89); a type change drops the keys only the old type reads; a next edge's ends are
 * never written; a delete takes what goes with it; Save and delete are one undo step each.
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

const path = "process/edit-modal.yaml";
const SOURCE = `# Refund, as drawn for the edit modal tests.
diagram: "2"
kind: process
title: Refund
lanes:
  - id: desk
    title: Service desk # front line
  - title: Finance
phases:
  - id: intake
    title: Intake
  - title: Settle
steps:
  - id: ask
    type: start
    lane: desk
    phase: intake
  - title: Check claim # derived id
    lane: desk
    phase: intake
  - id: ok
    type: gateway
    title: Valid?
    lane: desk
    phase: intake
  - id: pay
    title: Pay out
    lane: finance
    phase: settle
    description: Money back
  - id: done
    type: end
    lane: finance
    phase: settle
  - id: why
    type: annotation
    title: Two checks
    lane: desk
    phase: intake
    at: [check-claim, pay]
  - id: gate
    type: annotation
    title: Strict
    lane: desk
    phase: intake
    at: ok
next:
  - ask -> check-claim
  - check-claim -> ok: checked # kept
  - ok -> pay: { label: "Yes", condition: amount ok }
  - from: ok
    to: done
    label: "No"
    default: true
  - pay -> done
`;

const compiled = (text = api.diagramStore.get().text) => api.compileText(text);
/** The canvas id of the edge drawn for the dialect path `p`. */
const edgeAt = (c, p) => {
  const at = Object.entries(c.origin).find(
    ([key, value]) => key.startsWith("edges[") && value === p,
  );
  assert.ok(at, `${p} is drawn`);
  return c.spec.edges[Number(/\d+/.exec(at[0])[0])].id;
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
const errors = (text) =>
  compiled(text).issues.filter((issue) => issue.severity === "error");

beforeEach(() => {
  window.location.hash = api.toHash({ kind: "doc", path });
  lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
  api.diagramActions.load(SOURCE, path);
});

api.installHistory();

test("the source compiles clean as a process", () => {
  const c = compiled(SOURCE);
  assert.deepEqual(errors(SOURCE), []);
  assert.equal(api.drawnKind(c), "process");
  assert.equal(api.diagramEditable(c), true);
});

test("a lane, phase, step and next edge each open with their own fields", () => {
  const c = compiled(SOURCE);
  const lane = open("desk");
  assert.equal(lane.kind, "lane");
  assert.equal(lane.values.title, "Service desk");
  assert.equal(open("finance").kind, "lane", "a derived lane id opens");

  const phase = open("intake");
  assert.equal(phase.kind, "phase");
  assert.equal(phase.values.title, "Intake");

  const step = open("pay");
  assert.equal(step.kind, "step");
  assert.equal(step.values.title, "Pay out");
  assert.equal(step.values.type, "task", "no type reads as the default");
  assert.equal(step.values.description, "Money back");
  assert.equal(open("ok").values.gateway, "exclusive");
  assert.equal(open("check-claim").kind, "step");
  assert.equal(api.kindLabel(open("why")), "Annotation");

  const next = open(edgeAt(c, "next[2]"));
  assert.equal(next.kind, "next");
  assert.equal(next.values.label, "Yes");
  assert.equal(next.values.condition, "amount ok");
  assert.deepEqual([next.written.from, next.written.to], ["ok", "pay"]);
  assert.equal(open(edgeAt(c, "next[3]")).values.default, true);

  assert.equal(
    api.editableEntry(c, edgeAt(c, "steps[5].at[0]")),
    null,
    "an annotation's dotted line is its annotation's, not an element of its own",
  );
});

test("the tabs: a gateway's kind only on a gateway; an annotation's type is fixed", () => {
  const visible = (id, values = {}) => {
    const session = open(id);
    return api
      .tabFields("step", "content", { ...session.values, ...values })
      .map((field) => field.key);
  };
  assert.deepEqual(visible("pay"), ["title", "type", "description"]);
  assert.deepEqual(visible("ok"), ["title", "type", "description", "gateway"]);
  assert.deepEqual(visible("why"), [
    "title",
    "description",
    "protocol",
    "secure",
  ]);
  const type = api.EDIT_FIELDS.step.find((field) => field.key === "type");
  assert.deepEqual(
    type.options
      .filter((option) => option.disabled)
      .map((option) => option.value),
    ["annotation"],
    "a step does not become an annotation here: next edges may not end at one",
  );
  assert.deepEqual(api.visibleTabs("lane", open("desk").values), [
    "content",
    "appearance",
    "reference",
    "technical",
  ]);
  assert.deepEqual(api.visibleTabs("phase", open("intake").values), [
    "content",
    "technical",
  ]);
});

test("Save writes only the changed key, in place, comments kept", () => {
  const lane = open("desk");
  const text = staged(lane, { title: "Help desk" });
  assert.deepEqual(changedLines(SOURCE, text), [
    [
      "    title: Service desk # front line",
      "    title: Help desk # front line",
    ],
  ]);
  const step = open("pay");
  assert.deepEqual(
    changedLines(SOURCE, staged(step, { description: "Refund sent" })),
    [["    description: Money back", "    description: Refund sent"]],
  );
});

test("a save that would rename a derived id writes the current id", () => {
  const step = open("check-claim");
  const text = staged(step, { title: "Review claim" });
  assert.match(
    text,
    /title: Review claim # derived id\n {4}lane: desk\n {4}phase: intake\n {4}id: check-claim\n/,
  );
  assert.deepEqual(errors(text), [], "every reference still resolves");
  assert.ok(
    compiled(text).ast.process.steps.some((s) => s.id === "check-claim"),
  );

  const lane = open("finance");
  const renamed = staged(lane, { title: "Accounts" });
  assert.match(renamed, /- title: Accounts\n {4}id: finance\n/);
  assert.deepEqual(errors(renamed), []);

  const phase = open("settle");
  assert.match(
    staged(phase, { title: "Close" }),
    /- title: Close\n {4}id: settle\n/,
  );

  // A written id, or a change that keeps the derived one, adds nothing.
  assert.deepEqual(
    changedLines(SOURCE, staged(open("pay"), { title: "Pay" })),
    [["    title: Pay out", "    title: Pay"]],
  );
  assert.doesNotMatch(
    staged(step, { description: "Look closely" }),
    /id: check-claim/,
  );
});

test("a type change drops the keys only the old type reads", () => {
  const gateway = open("ok");
  const text = staged(gateway, { type: "decision", gateway: "parallel" });
  assert.match(text, /- id: ok\n {4}type: decision\n {4}title: Valid\?\n/);
  assert.doesNotMatch(text, /gateway:/);
  assert.deepEqual(errors(text), []);
  const withKind = SOURCE.replace(
    "    title: Valid?\n",
    "    title: Valid?\n    gateway: parallel\n",
  );
  const again = staged(open("ok", withKind), { type: "task" }, withKind);
  assert.doesNotMatch(again, /gateway: parallel/);
  assert.deepEqual(errors(again), []);
});

test("a next edge: a label stays the short form; its ends are never written", () => {
  const c = compiled(SOURCE);
  const short = open(edgeAt(c, "next[1]"));
  assert.equal(short.values.label, "checked");
  assert.deepEqual(
    changedLines(SOURCE, staged(short, { label: "looked at" })),
    [
      [
        "  - check-claim -> ok: checked # kept",
        "  - check-claim -> ok: looked at # kept",
      ],
    ],
  );
  const plain = open(edgeAt(c, "next[0]"));
  assert.deepEqual(changedLines(SOURCE, staged(plain, { label: "asked" })), [
    ["  - ask -> check-claim", "  - ask -> check-claim: asked"],
  ]);
  const map = open(edgeAt(c, "next[3]"));
  const text = staged(map, { default: false, condition: "otherwise" });
  assert.match(text, /from: ok\n {4}to: done\n {4}label: "No"\n/);
  assert.doesNotMatch(text, /default: true/);
  assert.match(text, /condition: otherwise/);
  assert.deepEqual(errors(text), []);
});

test("Save on a step is one undo step", () => {
  const session = open("pay");
  assert.deepEqual(
    api.saveEditSession(session, { ...session.values, title: "Refund" }),
    { kind: "saved" },
  );
  assert.match(api.diagramStore.get().text, /title: Refund\n/);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a lane takes its steps, their next edges and annotations left with nothing", () => {
  const c = compiled(SOURCE);
  const consequences = api.deleteConsequences(c, "finance", SOURCE);
  assert.deepEqual(consequences, {
    nested: 2,
    connections: 3,
    notes: 0,
  });
  assert.equal(
    api.deleteDescription(consequences),
    "2 elements inside it and 3 connections to it are deleted too. You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, "finance"), true);
  const text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /Finance|Pay out|id: done|ok -> pay|pay -> done/);
  // `why` explained check-claim and pay: only pay's name goes.
  assert.match(text, /at: \[check-claim\]/);
  assert.match(text, /title: Service desk # front line/);
  assert.match(text, /check-claim -> ok: checked # kept/);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("an annotation's block list loses only the deleted step's line", () => {
  const block = SOURCE.replace(
    "    at: [check-claim, pay]\n",
    "    at:\n      - check-claim # first\n      - pay\n",
  );
  api.diagramActions.load(block, path);
  assert.equal(api.deleteEditTarget(compiled(block), "pay"), true);
  const text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.match(text, / {4}at:\n {6}- check-claim # first\n {2}- id: gate\n/);
});

test("deleting a step takes its next edges and an annotation that explained only it", () => {
  const c = compiled(SOURCE);
  const consequences = api.deleteConsequences(c, "ok", SOURCE);
  assert.deepEqual(consequences, {
    nested: 0,
    connections: 3,
    notes: 0,
    annotations: 1,
  });
  assert.equal(
    api.deleteDescription(consequences),
    "3 connections to it and 1 annotation on it are deleted too. You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, "ok"), true);
  const text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /Valid\?|Strict|-> ok|ok ->|from: ok/);
  assert.match(text, /at: \[check-claim, pay\]/);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a phase, a next edge, an annotation", () => {
  const c = compiled(SOURCE);
  assert.equal(api.deleteConsequences(c, "settle", SOURCE).nested, 2);
  const edge = edgeAt(c, "next[4]");
  assert.equal(
    api.deleteDescription(api.deleteConsequences(c, edge, SOURCE)),
    "You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, edge), true);
  let text = api.diagramStore.get().text;
  assert.doesNotMatch(text, /pay -> done/);
  assert.deepEqual(errors(text), []);
  api.historyActions.undo();
  assert.equal(api.deleteEditTarget(compiled(), "why"), true);
  text = api.diagramStore.get().text;
  assert.doesNotMatch(text, /Two checks/);
  assert.match(text, /Pay out/);
  assert.deepEqual(errors(text), []);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("the previews compile: a lane in its process, a step alone, a next edge between its two ends", () => {
  const c = compiled(SOURCE);
  for (const id of [
    "desk",
    "intake",
    "pay",
    "ok",
    "why",
    edgeAt(c, "next[2]"),
  ]) {
    const session = open(id);
    const source = api.previewText(SOURCE, c, session, {
      ...session.values,
      title: "Changed",
    });
    assert.ok(source, `${id} has a preview`);
    const drawn = api.compileText(source);
    assert.ok(drawn.ast && drawn.spec, source);
    assert.equal(api.drawnKind(drawn), "process", source);
    assert.deepEqual(
      drawn.issues.filter((issue) => issue.severity === "error"),
      [],
      source,
    );
  }
});
