/**
 * DG-137 D6b: a browser save gives id-less story steps (diagrams, components) and id-less
 * headings (documents) stable ids. Drives src/managed/editing/managed-editing.ts through the
 * real managed client over a scripted fetch, a stand-in text store and manual timers. No
 * network, no server, no DOM.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  errorBody,
  respond,
  revision,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createManagedClient } = await load("src/managed/client.ts");
const { createManagedEditing, saveCodec } = await load(
  "src/managed/editing/managed-editing.ts",
);

const DELAY = 800;
const YAML = `diagram: "1"
title: Payments
nodes:
  - id: api
    type: service
story:
  steps:
    - title: First
      targets: [api]
    - title: Second
      targets: [api]
`;
const MARKDOWN = "---\ntitle: Notes\n---\n# Intro\n\nText\n\n## Detail\n";
const ids = (text, pattern) => [...text.matchAll(pattern)].map((m) => m[1]);
const stepIds = (text) => ids(text, /^ {6}id: (st-[a-z0-9]+)$/gm);
const headingIds = (text) => ids(text, /\{#(s-[a-z0-9]+)\}/g);

function fakeText() {
  let state = { text: "", path: null };
  const listeners = new Set();
  const log = [];
  let saved = "";
  const emit = () => listeners.forEach((listener) => listener());
  return {
    log,
    /** What the store counts as saved (diagram-store's loadedText). */
    saved: () => saved,
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load(text, path) {
      state = { text, path };
      saved = text;
      emit();
    },
    markPersisted(text) {
      saved = text;
      log.push(["persisted", text]);
    },
    replace(text) {
      state = { ...state, text };
      saved = text;
      log.push(["replace", text]);
      emit();
    },
    rewrite(text) {
      state = { ...state, text };
      log.push(["replace", text]);
      emit();
    },
    flush: () => true,
    type(text) {
      state = { ...state, text };
      emit();
    },
  };
}

function manualTimers() {
  const pending = new Map();
  let next = 0;
  return {
    set(callback) {
      pending.set(++next, callback);
      return next;
    },
    clear(handle) {
      pending.delete(handle);
    },
    size: () => pending.size,
    fire() {
      const due = [...pending.values()];
      pending.clear();
      for (const callback of due) callback();
    },
  };
}

function setup(kind, initial, visibility = "shared") {
  const head = revision({ yaml: initial });
  const document = documentBody({ kind, visibility, headRevisionId: head.id });
  head.documentId = document.id;
  const server = { document, head, etag: '"doc-1"' };
  const saves = [];
  const answers = [];
  const accept = (body) => {
    const saved = revision({
      documentId: document.id,
      parentRevisionId: server.head.id,
      yaml: body.yaml,
    });
    server.head = saved;
    server.document = { ...server.document, headRevisionId: saved.id };
    server.etag = `"doc-${saves.length + 1}"`;
    return respond(201, saved, { ETag: server.etag });
  };
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const url = String(input);
    if (url === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (method === "GET" && url === `/api/v1/documents/${document.id}`)
      return respond(200, server.document, { ETag: server.etag });
    if (method === "GET" && url.includes("/revisions/"))
      return respond(200, server.head);
    if (method === "POST" && url.endsWith("/revisions")) {
      const body = JSON.parse(init.body);
      saves.push(body);
      const answer = answers.shift();
      return answer ? answer(body) : accept(body);
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
  const text = fakeText();
  const timers = manualTimers();
  const editing = createManagedEditing({
    client: () => createManagedClient(fetcher),
    text,
    delayMs: DELAY,
    timers,
  });
  editing.open({ document, etag: server.etag, head });
  return { editing, text, timers, saves, answers, accept, server, document };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settleAll(editing) {
  for (let i = 0; i < 10; i++) await tick();
  await editing.saveNow().catch(() => {});
}
/** Holds the next save answer until `release()`. */
function hold(answers, accept) {
  const gate = { release: null };
  answers.push(
    (body) =>
      new Promise((resolve) => {
        gate.release = () => resolve(accept(body));
      }),
  );
  return gate;
}

test("codecs: diagram and component add step ids, a catalog entry stays as today", () => {
  for (const kind of ["diagram", "component"]) {
    const sent = saveCodec(kind).prepare(YAML);
    assert.equal(stepIds(sent).length, 2, kind);
    assert.equal(sent.replace(STEP_ID_LINES, ""), YAML);
    assert.equal(saveCodec(kind).stored(YAML), YAML, "stored stays pure");
  }
  assert.equal(saveCodec("catalog-entry").prepare(YAML), YAML);
  assert.equal(saveCodec("diagram").prepare("a: [unclosed"), "a: [unclosed");
  assert.equal(
    saveCodec("diagram").prepare(YAML.replace("First", "F")).length > 0,
    true,
  );
});
const STEP_ID_LINES = /^ {6}id: st-[a-z0-9]+\n/gm;

test("codecs: a document adds heading ids to the body only; failures leave the text", () => {
  const sent = saveCodec("doc").prepare(MARKDOWN);
  assert.equal(headingIds(sent).length, 2);
  assert.ok(sent.startsWith("---\ntitle: Notes\n---\n# Intro {#s-"));
  assert.equal(sent.replace(/ \{#s-[a-z0-9]+\}/g, ""), MARKDOWN);
  assert.equal(saveCodec("doc").prepare(sent), sent, "ids are never replaced");
  assert.equal(saveCodec("doc").stored(MARKDOWN), MARKDOWN);
});

test("a diagram save sends the ids and the editor holds the sent text first", async () => {
  const { editing, text, timers, saves } = setup("diagram", YAML);
  text.type(YAML.replace("Payments", "Payments 2"));
  timers.fire();
  await settleAll(editing);
  assert.equal(saves.length, 1);
  assert.equal(stepIds(saves[0].yaml).length, 2);
  assert.equal(text.get().text, saves[0].yaml, "buffer equals the sent text");
  assert.equal(text.log.filter(([k]) => k === "replace").length, 1);
  assert.equal(editing.dirty(), false);
  // Autosave again: nothing changes the ids.
  const first = stepIds(saves[0].yaml);
  text.type(text.get().text.replace("Second", "Second step"));
  timers.fire();
  await settleAll(editing);
  assert.equal(saves.length, 2);
  assert.deepEqual(stepIds(saves[1].yaml), first);
});

test("a document save sends heading ids; an unchanged text sends nothing", async () => {
  const { editing, text, timers, saves } = setup("doc", MARKDOWN);
  text.type(MARKDOWN + "More\n");
  timers.fire();
  await settleAll(editing);
  assert.equal(saves.length, 1);
  assert.equal(headingIds(saves[0].yaml).length, 2);
  assert.equal(text.get().text, saves[0].yaml);
  await editing.saveNow();
  assert.equal(saves.length, 1);
});

test("a catalog entry save sends exactly what flowOnSave gave", async () => {
  const { editing, text, timers, saves } = setup("catalog-entry", YAML);
  text.type(YAML.replace("Payments", "Other"));
  timers.fire();
  await settleAll(editing);
  assert.equal(saves[0].yaml, YAML.replace("Payments", "Other"));
  assert.equal(text.log.filter(([k]) => k === "replace").length, 0);
});

test("typing during a save is kept and never rewrites the ids already sent", async () => {
  const { editing, text, timers, saves, answers, accept } = setup(
    "diagram",
    YAML,
  );
  const gate = hold(answers, accept);
  text.type(YAML.replace("Payments", "P1"));
  const first = editing.saveNow();
  for (let i = 0; i < 10 && !gate.release; i++) await tick();
  const sentText = saves[0].yaml;
  assert.equal(stepIds(sentText).length, 2);
  assert.equal(text.get().text, sentText);
  const typed = sentText.replace("P1", "P1 typed");
  text.type(typed);
  gate.release();
  await first;
  assert.equal(text.get().text, typed, "typing was not lost");
  timers.fire();
  await settleAll(editing);
  assert.equal(saves.length, 2);
  assert.equal(saves[1].yaml, typed);
  assert.deepEqual(stepIds(saves[1].yaml), stepIds(sentText));
});

test("a failed save and its retry send the same ids; so does a conflict retry", async () => {
  const { editing, text, timers, saves, answers, server } = setup(
    "diagram",
    YAML,
  );
  answers.push(() => respond(500, errorBody("internal")));
  text.type(YAML.replace("Payments", "P1"));
  timers.fire();
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(editing.store.get().status.kind, "failed");
  const firstIds = stepIds(saves[0].yaml);
  assert.equal(firstIds.length, 2);
  assert.equal(text.get().text, saves[0].yaml);
  await editing.saveNow();
  assert.equal(saves.length, 2);
  assert.deepEqual(stepIds(saves[1].yaml), firstIds);
  // Conflict, then Keep mine: the buffer's ids go out again.
  answers.push(() => respond(409, errorBody("conflict")));
  text.type(text.get().text.replace("P1", "P2"));
  timers.fire();
  await settleAll(editing);
  assert.equal(
    editing.store.get().status.kind,
    "saved",
    "head unchanged: retried once",
  );
  assert.deepEqual(stepIds(server.head.yaml), firstIds);
});

test("a keep-mine after a real conflict sends the ids the buffer holds", async () => {
  const { editing, text, timers, saves, answers, server, document } = setup(
    "diagram",
    YAML,
  );
  // Their save lands first.
  const theirs = revision({
    documentId: document.id,
    parentRevisionId: server.head.id,
    yaml: YAML.replace("Payments", "Theirs"),
  });
  answers.push(() => {
    server.head = theirs;
    server.document = { ...server.document, headRevisionId: theirs.id };
    server.etag = '"doc-theirs"';
    return respond(409, errorBody("conflict"));
  });
  text.type(YAML.replace("Payments", "Mine"));
  timers.fire();
  await settleAll(editing);
  assert.equal(editing.store.get().status.kind, "conflict");
  const sentIds = stepIds(saves[0].yaml);
  assert.equal(sentIds.length, 2);
  await editing.keepMine();
  await settleAll(editing);
  assert.equal(saves.length, 2);
  assert.deepEqual(stepIds(saves[1].yaml), sentIds);
});

test("undoing the id edit then saving sends nothing; a broken YAML sends as typed", async () => {
  const { editing, text, timers, saves } = setup("diagram", YAML, "private");
  text.type(YAML.replace("Payments", "P1"));
  timers.fire();
  await settleAll(editing);
  const first = stepIds(saves[0].yaml);
  text.type(YAML.replace("Payments", "P1")); // undo of the id edit
  timers.fire();
  await settleAll(editing);
  assert.equal(
    saves.length,
    1,
    "the head's ids came back: the text is the head text",
  );
  assert.equal(
    text.get().text,
    YAML.replace("Payments", "P1"),
    "the editor keeps the undone text",
  );
  assert.equal(editing.store.get().status.kind, "saved");
  assert.equal(editing.dirty(), false);
  assert.equal(first.length, 2);
  const broken = "diagram: [unclosed\n";
  text.type(broken);
  timers.fire();
  await settleAll(editing);
  assert.equal(saves[1].yaml, broken);
});

test("undo of the id edit plus more typing keeps the head's ids", async () => {
  const { editing, text, timers, saves } = setup("diagram", YAML);
  text.type(YAML.replace("Payments", "P1"));
  timers.fire();
  await settleAll(editing);
  const first = stepIds(saves[0].yaml);
  text.type(YAML.replace("Payments", "P2")); // undo, then more typing
  timers.fire();
  await settleAll(editing);
  assert.equal(saves.length, 2);
  assert.deepEqual(stepIds(saves[1].yaml), first);
  assert.ok(saves[1].yaml.includes("title: P2"));
});

test("a lost id goes back only to the same step; a new or changed step gets a fresh id", async () => {
  const { editing, text, timers, saves } = setup("diagram", YAML);
  text.type(YAML.replace("Payments", "P1"));
  timers.fire();
  await settleAll(editing);
  const [firstId, secondId] = stepIds(saves[0].yaml);
  // Undo, delete the first step, add a new one, and edit the second: nothing may move.
  const typed = YAML.replace("Payments", "P1")
    .replace(
      "    - title: First\n      targets: [api]\n",
      "    - title: Brand new\n      targets: [api]\n",
    )
    .replace("title: Second", "title: Second changed");
  text.type(typed);
  timers.fire();
  await settleAll(editing);
  const next = stepIds(saves[1].yaml);
  assert.equal(next.length, 2);
  assert.ok(!next.includes(firstId), "the deleted step's id moved nowhere");
  assert.ok(!next.includes(secondId), "a changed step is a new step");
  assert.equal(new Set(next).size, 2);
});

test("a heading gets its id back at the same level and text; a renamed one gets a fresh id", async () => {
  const { editing, text, timers, saves } = setup("doc", MARKDOWN);
  text.type(MARKDOWN + "More\n");
  timers.fire();
  await settleAll(editing);
  const [introId, detailId] = headingIds(saves[0].yaml);
  const body = (s) => s.replace(/ \{#s-[a-z0-9]+\}/g, "");
  // Undo the id edit, rename "Detail" and change "Intro" to level 2.
  text.type(
    body(saves[0].yaml)
      .replace("## Detail", "## Detail 2")
      .replace("# Intro", "## Intro"),
  );
  timers.fire();
  await settleAll(editing);
  const next = headingIds(saves[1].yaml);
  assert.equal(next.length, 2);
  assert.ok(!next.includes(introId) && !next.includes(detailId));
  // Undo with the same headings: exactly the head's ids.
  text.type(body(saves[1].yaml).replace("## Detail 2", "## Detail 3"));
  timers.fire();
  await settleAll(editing);
  const third = headingIds(saves[2].yaml);
  assert.equal(third[0], next[0], "Intro kept its id");
  assert.notEqual(third[1], next[1], "the renamed Detail got a fresh id");
  text.type(body(saves[2].yaml)); // undo of the id edit
  timers.fire();
  await settleAll(editing);
  assert.equal(saves.length, 3, "head text again: nothing sent");
});

test("a save refused with 400 for a stale review base and retried sends the same ids", async () => {
  const { editing, text, timers, saves, answers } = setup("diagram", YAML);
  answers.push(() => respond(400, errorBody("invalid")));
  text.type(YAML.replace("Payments", "P1"));
  timers.fire();
  await settleAll(editing);
  assert.equal(saves.length, 2);
  assert.equal(stepIds(saves[0].yaml).length, 2);
  assert.deepEqual(stepIds(saves[1].yaml), stepIds(saves[0].yaml));
  assert.equal(editing.store.get().status.kind, "saved");
});

test("a document's failed save and its keep-mine conflict retry send the same heading ids", async () => {
  const { editing, text, timers, saves, answers, server, document } = setup(
    "doc",
    MARKDOWN,
  );
  answers.push(() => respond(500, errorBody("internal")));
  text.type(MARKDOWN + "More\n");
  timers.fire();
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(editing.store.get().status.kind, "failed");
  const ids0 = headingIds(saves[0].yaml);
  assert.equal(ids0.length, 2);
  await editing.saveNow();
  assert.deepEqual(headingIds(saves[1].yaml), ids0);
  const theirs = revision({
    documentId: document.id,
    parentRevisionId: server.head.id,
    yaml: MARKDOWN + "Theirs\n",
  });
  answers.push(() => {
    server.head = theirs;
    server.document = { ...server.document, headRevisionId: theirs.id };
    server.etag = '"doc-theirs"';
    return respond(409, errorBody("conflict"));
  });
  text.type(text.get().text + "Mine\n");
  timers.fire();
  await settleAll(editing);
  assert.equal(editing.store.get().status.kind, "conflict");
  await editing.keepMine();
  await settleAll(editing);
  assert.deepEqual(headingIds(saves.at(-1).yaml), ids0);
});

test("undo of the id edit while the save is in flight: the next save sends the head's ids", async () => {
  const { editing, text, timers, saves, answers, accept } = setup(
    "diagram",
    YAML,
  );
  const gate = hold(answers, accept);
  text.type(YAML.replace("Payments", "P1"));
  const first = editing.saveNow();
  for (let i = 0; i < 10 && !gate.release; i++) await tick();
  const sentIds = stepIds(saves[0].yaml);
  text.type(YAML.replace("Payments", "P1")); // undo during the request
  gate.release();
  await first;
  timers.fire();
  await settleAll(editing);
  assert.ok(saves.length <= 2);
  assert.deepEqual(stepIds(saves.at(-1).yaml), sentIds);
  assert.equal(text.get().text, YAML.replace("Payments", "P1"));
  assert.equal(editing.store.get().status.kind, "saved");
  assert.equal(editing.dirty(), false);
  // Typing once more: the head's ids, not new ones.
  text.type(YAML.replace("Payments", "P3"));
  timers.fire();
  await settleAll(editing);
  assert.deepEqual(stepIds(saves.at(-1).yaml), sentIds);
});

test("after an undo that settles, one more edit sends the head's ids, not new ones", async () => {
  const { editing, text, timers, saves } = setup("diagram", YAML);
  text.type(YAML.replace("Payments", "P1"));
  timers.fire();
  await settleAll(editing);
  const headIds = stepIds(saves[0].yaml);
  text.type(YAML.replace("Payments", "P1")); // undo of the id edit
  timers.fire();
  await settleAll(editing);
  assert.equal(saves.length, 1);
  assert.equal(text.get().text, YAML.replace("Payments", "P1"));
  assert.equal(editing.store.get().status.kind, "saved");
  text.type(YAML.replace("Payments", "P1 typed"));
  timers.fire();
  await settleAll(editing);
  assert.equal(saves.length, 2);
  assert.deepEqual(stepIds(saves[1].yaml), headIds);
});

test("a failed save leaves the text unsaved in the store; only the server's answer marks it saved", async () => {
  const { editing, text, timers, saves, answers } = setup("diagram", YAML);
  answers.push(() => respond(500, errorBody("internal")));
  text.type(YAML.replace("Payments", "P1"));
  timers.fire();
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(editing.store.get().status.kind, "failed");
  assert.equal(
    text.saved(),
    YAML,
    "the last saved text is still the saved mark",
  );
  await editing.saveNow();
  assert.equal(text.saved(), saves[1].yaml);
});

test("nothing adds ids on open, re-open, a newer head or a conflict reload", () => {
  const { editing, text, server, document } = setup("diagram", YAML);
  assert.equal(text.get().text, YAML);
  const theirs = revision({
    documentId: document.id,
    parentRevisionId: server.head.id,
    yaml: YAML.replace("Payments", "Theirs"),
  });
  editing.open({
    document: { ...document, headRevisionId: theirs.id },
    etag: '"x"',
    head: theirs,
  });
  assert.equal(text.get().text, theirs.yaml);
  assert.deepEqual(stepIds(text.get().text), []);
  assert.equal(text.log.filter(([k]) => k === "replace").length, 1);
});

test("the diagram store's rewrite takes the text but keeps the saved mark", async () => {
  const { diagramActions, diagramStore, documentActions } = await load(
    "src/state/diagram-store.ts",
  );
  diagramActions.load(YAML, "managed/doc-1.yaml");
  const edited = YAML.replace("Payments", "P1");
  documentActions.rewrite(edited);
  assert.equal(diagramStore.get().text, edited);
  assert.equal(
    diagramStore.get().loadedText,
    YAML,
    "still the last saved text",
  );
  documentActions.markPersisted(edited);
  assert.equal(diagramStore.get().loadedText, edited);
});

test("an undone id edit is not a conflict when a newer head arrives", async () => {
  const { editing, text, timers, saves, document, server } = setup(
    "diagram",
    YAML,
  );
  text.type(YAML.replace("Payments", "P1"));
  timers.fire();
  await settleAll(editing);
  text.type(YAML.replace("Payments", "P1")); // undo of the id edit
  timers.fire();
  await settleAll(editing);
  assert.equal(saves.length, 1);
  const theirs = revision({
    documentId: document.id,
    parentRevisionId: server.head.id,
    yaml: YAML.replace("Payments", "Theirs"),
  });
  const loaded = {
    document: { ...document, headRevisionId: theirs.id },
    etag: '"doc-theirs"',
    head: theirs,
  };
  assert.equal(editing.open(loaded), true);
  assert.equal(editing.store.get().status.kind, "saved");
  assert.equal(text.get().text, theirs.yaml, "the editor takes the new head");
});

test("repeated headings and identical steps never lend an id to another one", async () => {
  const doc = "# Top\n\n## Overview\n\na\n\n## Overview\n\nb\n";
  const d = setup("doc", doc);
  d.text.type(doc + "x\n");
  d.timers.fire();
  await settleAll(d.editing);
  const headIds = headingIds(d.saves[0].yaml);
  assert.equal(headIds.length, 3);
  const strip = (t) => t.replace(/ \{#s-[a-z0-9]+\}/g, "");
  // Undo, then a third "Overview" above the two: no head id may land on a duplicate.
  d.text.type(
    strip(d.saves[0].yaml).replace(
      "## Overview",
      "## Overview\n\nn\n\n## Overview",
    ),
  );
  d.timers.fire();
  await settleAll(d.editing);
  const next = headingIds(d.saves[1].yaml);
  assert.equal(next.length, 4);
  assert.equal(next[0], headIds[0], "the unique Top heading keeps its id");
  for (const id of next.slice(1))
    assert.ok(!headIds.slice(1).includes(id), "duplicates got fresh ids");

  const twin = YAML.replace("title: Second", "title: First");
  const s = setup("diagram", twin);
  s.text.type(twin.replace("Payments", "P1"));
  s.timers.fire();
  await settleAll(s.editing);
  const stepHead = stepIds(s.saves[0].yaml);
  assert.equal(stepHead.length, 2);
  s.text.type(twin.replace("Payments", "P2")); // undo plus an edit
  s.timers.fire();
  await settleAll(s.editing);
  const stepNext = stepIds(s.saves[1].yaml);
  assert.equal(stepNext.length, 2);
  for (const id of stepNext) assert.ok(!stepHead.includes(id));
});

test("a new id is never one the head has, even when the random source draws it again", async (t) => {
  // A random source that keeps drawing the same values: the head's ids come up again for every
  // new step or heading (by chance this happens about once in 10,000 such saves). The editing
  // module is loaded afresh so the heading writer refills its random pool from this source.
  t.mock.method(globalThis.crypto, "getRandomValues", (array) => array.fill(0));
  const { saveCodec: fresh } = await load(
    "src/managed/editing/managed-editing.ts",
  );
  const twin = YAML.replace("title: Second", "title: First");
  const steps = fresh("diagram");
  const stepHead = steps.prepare(twin.replace("Payments", "P1"), twin);
  assert.equal(stepIds(stepHead).length, 2);
  // Undo plus an edit: identical steps cannot tell whose id is whose, so both get new ones.
  const stepNext = stepIds(
    steps.prepare(twin.replace("Payments", "P2"), stepHead),
  );
  assert.equal(stepNext.length, 2);
  for (const id of stepNext) assert.ok(!stepIds(stepHead).includes(id), id);

  const doc = "# Top\n\n## Overview\n\na\n\n## Overview\n\nb\n";
  const headings = fresh("doc");
  const docHead = headings.prepare(doc + "x\n", doc);
  const headHeadingIds = headingIds(docHead);
  assert.equal(headHeadingIds.length, 3);
  const typed = docHead
    .replace(/ \{#s-[a-z0-9]+\}/g, "")
    .replace("## Overview", "## Overview\n\nn\n\n## Overview");
  const next = headingIds(headings.prepare(typed, docHead));
  assert.equal(next.length, 4);
  assert.equal(
    next[0],
    headHeadingIds[0],
    "the unique Top heading keeps its id",
  );
  for (const id of next.slice(1)) assert.ok(!headHeadingIds.includes(id), id);
});
