/**
 * DG-137 (owner decision 2026-10-15, "ids join your edit"): a save after the person's own change
 * writes the ids it adds into the editor; a save after an undo or redo sends the ids without
 * writing them, and every later check or resend of that text uses exactly the same ids. Drives
 * src/managed/editing/managed-editing.ts through the real managed client over a scripted fetch,
 * a stand-in text store (whose `undone()` says whether the editor's last change was an undo or
 * redo) and manual timers. No network, no server, no DOM.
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
const TWIN = YAML.replace("title: Second", "title: First");
const MARKDOWN = "---\ntitle: Notes\n---\n# Intro\n\nText\n\n## Detail\n";
const REPEATED = "# Top\n\n## Overview\n\na\n\n## Overview\n\nb\n";
const ids = (text, pattern) => [...text.matchAll(pattern)].map((m) => m[1]);
const stepIds = (text) => ids(text, /^ {6}id: (st-[a-z0-9]+)$/gm);
const headingIds = (text) => ids(text, /\{#(s-[a-z0-9]+)\}/g);

/** The editor's text store; `undo(text)` and `redo(text)` show text an undo or redo produced. */
function fakeText() {
  let state = { text: "", path: null };
  let undone = false;
  const listeners = new Set();
  const log = [];
  const emit = () => listeners.forEach((listener) => listener());
  const show = (text, byUndo) => {
    undone = byUndo;
    state = { ...state, text };
    emit();
  };
  return {
    log,
    rewrites: () => log.filter(([kind]) => kind === "rewrite").length,
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load(text, path) {
      undone = false;
      state = { text, path };
      emit();
    },
    markPersisted(text) {
      log.push(["persisted", text]);
    },
    replace(text) {
      state = { ...state, text };
      log.push(["replace", text]);
      emit();
    },
    rewrite(text) {
      state = { ...state, text };
      log.push(["rewrite", text]);
      emit();
    },
    undone: () => undone,
    flush: () => true,
    type: (text) => show(text, false),
    undo: (text) => show(text, true),
    redo: (text) => show(text, true),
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

function setup(kind, initial) {
  const head = revision({ yaml: initial });
  const document = documentBody({
    kind,
    visibility: "shared",
    headRevisionId: head.id,
  });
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
  const theirSave = (yaml) => () => {
    const theirs = revision({
      documentId: document.id,
      parentRevisionId: server.head.id,
      yaml,
    });
    server.head = theirs;
    server.document = { ...server.document, headRevisionId: theirs.id };
    server.etag = '"doc-theirs"';
    return respond(409, errorBody("conflict"));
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
    delayMs: 800,
    timers,
  });
  editing.open({ document, etag: server.etag, head });
  return { editing, text, timers, saves, answers, accept, server, theirSave };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(editing) {
  for (let i = 0; i < 10; i++) await tick();
  await editing.saveNow().catch(() => {});
}
/** Autosave and ⌘S once more: a text that is saved sends nothing and stays saved. */
async function assertSettled(s, count, message) {
  s.timers.fire();
  await settle(s.editing);
  s.text.type(s.text.get().text); // a store report with the same text
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves.length, count, `${message}: no further save`);
  assert.equal(s.timers.size(), 0, `${message}: no autosave pending`);
  assert.equal(s.editing.store.get().status.kind, "saved", message);
  assert.equal(s.editing.dirty(), false, `${message}: not dirty`);
}

test("a forward edit writes the ids into the editor; an undo or redo saves them without", async () => {
  const s = setup("doc", MARKDOWN);
  s.text.type(MARKDOWN + "More\n");
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves.length, 1);
  const [introId, detailId] = headingIds(s.saves[0].yaml);
  assert.ok(introId && detailId);
  assert.equal(s.text.rewrites(), 1, "the forward edit wrote the ids back");
  assert.equal(s.text.get().text, s.saves[0].yaml);

  // Undo takes back "More" together with the ids (one step): the save sends the head's ids.
  s.text.undo(MARKDOWN);
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves.length, 2);
  assert.deepEqual(headingIds(s.saves[1].yaml), [introId, detailId]);
  assert.equal(s.saves[1].yaml.replace(/ \{#s-[a-z0-9]+\}/g, ""), MARKDOWN);
  assert.equal(s.text.rewrites(), 1, "an undo is never written back");
  assert.equal(s.text.get().text, MARKDOWN, "the editor keeps the undone text");
  assert.deepEqual(s.text.log.at(-1), ["persisted", MARKDOWN]);
  await assertSettled(s, 2, "after the undo");

  // Redo brings both back: the text already holds its ids, nothing is written.
  s.text.redo(s.saves[0].yaml);
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves.length, 3);
  assert.equal(s.saves[2].yaml, s.saves[0].yaml);
  assert.equal(s.text.rewrites(), 1);
  await assertSettled(s, 3, "after the redo");

  // Undo again: exactly the text sent for it before.
  s.text.undo(MARKDOWN);
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves.length, 4);
  assert.equal(s.saves[3].yaml, s.saves[1].yaml);
  await assertSettled(s, 4, "after the second undo");

  // The person's next own change: the ids come back into the editor.
  s.text.type(MARKDOWN + "Again\n");
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves.length, 5);
  assert.deepEqual(headingIds(s.saves[4].yaml), [introId, detailId]);
  assert.equal(s.text.rewrites(), 2);
  assert.equal(s.text.get().text, s.saves[4].yaml);
  await assertSettled(s, 5, "after the next change");
});

test("diagram story step ids follow the same rule", async () => {
  const s = setup("diagram", YAML);
  s.text.type(YAML.replace("Payments", "P1"));
  s.timers.fire();
  await settle(s.editing);
  const first = stepIds(s.saves[0].yaml);
  assert.equal(first.length, 2);
  assert.equal(s.text.rewrites(), 1);
  s.text.undo(YAML);
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves.length, 2);
  assert.deepEqual(stepIds(s.saves[1].yaml), first, "the head's ids");
  assert.equal(s.text.get().text, YAML);
  assert.equal(s.text.rewrites(), 1);
  await assertSettled(s, 2, "after the undo");
  s.text.type(YAML.replace("Payments", "P2"));
  s.timers.fire();
  await settle(s.editing);
  assert.deepEqual(stepIds(s.saves[2].yaml), first);
  assert.equal(s.text.get().text, s.saves[2].yaml, "written back again");
});

test("a zone-direction conversion is written back after typing, not after an undo", async () => {
  const typed = `diagram: "1"
title: Flow
nodes:
  - id: a
    type: service
zones:
  - id: z
    direction: TB
    children: [a]
`;
  const s = setup("diagram", typed.replace("Flow", "Start"));
  const converted = saveCodec("diagram").prepare(typed);
  assert.notEqual(converted, typed, "the fixture converts on save");
  s.text.type(typed);
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves[0].yaml, converted);
  assert.equal(s.text.get().text, converted);
  assert.equal(s.text.rewrites(), 1);
  // Undo of the edit that converted: no write-back; the store's text stays as undone.
  s.text.undo(typed.replace("Flow", "Start"));
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.text.rewrites(), 1);
  assert.equal(s.text.get().text, typed.replace("Flow", "Start"));
  await assertSettled(s, s.saves.length, "after the undo");
});

for (const [kind, initial, change, idsOf] of [
  ["doc", REPEATED, (t) => t + "x\n", headingIds],
  ["diagram", TWIN, (t) => t.replace("Payments", "P1"), stepIds],
]) {
  test(`${kind}: after an undo, a retry and a stale-base retry resend exactly the same ids`, async () => {
    const s = setup(kind, initial);
    s.text.type(change(initial));
    s.timers.fire();
    await settle(s.editing);
    assert.equal(s.saves.length, 1);
    s.text.undo(initial);
    s.answers.push(() => respond(500, errorBody("internal")));
    s.timers.fire();
    for (let i = 0; i < 10; i++) await tick();
    assert.equal(s.editing.store.get().status.kind, "failed");
    const sent = s.saves[1].yaml;
    assert.ok(idsOf(sent).length >= 2);
    assert.equal(s.editing.dirty(), true, "failed: still unsaved");
    // Retry (⌘S or the Retry button), refused once for a stale review base.
    s.answers.push(() => respond(400, errorBody("invalid")));
    await s.editing.saveNow();
    await settle(s.editing);
    assert.equal(s.saves.length, 4);
    for (const save of s.saves.slice(2)) assert.equal(save.yaml, sent);
    assert.equal(s.text.get().text, initial, "never written into the editor");
    assert.equal(s.text.rewrites(), 1);
    await assertSettled(s, 4, "after the retries");
  });

  test(`${kind}: after an undo, "Keep mine" resends exactly the same ids`, async () => {
    const s = setup(kind, initial);
    s.text.type(change(initial));
    s.timers.fire();
    await settle(s.editing);
    s.text.undo(initial);
    s.answers.push(s.theirSave(change(initial) + "\n"));
    s.timers.fire();
    await settle(s.editing);
    assert.equal(s.editing.store.get().status.kind, "conflict");
    const sent = s.saves[1].yaml;
    assert.equal(s.editing.dirty(), true);
    await s.editing.keepMine();
    await settle(s.editing);
    assert.equal(s.saves.length, 3);
    assert.equal(s.saves[2].yaml, sent);
    assert.equal(s.text.get().text, initial);
    assert.equal(s.text.rewrites(), 1);
    await assertSettled(s, 3, "after Keep mine");
  });

  test(`${kind}: an undo during a save in flight saves the head's ids without writing them`, async () => {
    const s = setup(kind, initial);
    let release = null;
    s.answers.push(
      (body) =>
        new Promise((resolve) => {
          release = () => resolve(s.accept(body));
        }),
    );
    s.text.type(change(initial));
    const first = s.editing.saveNow();
    for (let i = 0; i < 10 && !release; i++) await tick();
    assert.equal(s.text.rewrites(), 1, "the typing's save wrote its ids back");
    s.text.undo(initial); // takes back the typing and its ids while the save is out
    release();
    await first;
    s.timers.fire();
    await settle(s.editing);
    assert.equal(s.saves.length, 2, "the undone text is saved once");
    if (kind === "doc")
      assert.equal(
        idsOf(s.saves[1].yaml)[0],
        idsOf(s.saves[0].yaml)[0],
        "the unique heading keeps the head's id",
      );
    assert.ok(idsOf(s.saves[1].yaml).length >= 2, "with ids");
    assert.equal(s.text.get().text, initial, "never written into the editor");
    assert.equal(s.text.rewrites(), 1);
    await assertSettled(s, 2, "after the undo in flight");
  });
}

test("an undone text is not a conflict when a newer head arrives", async () => {
  const s = setup("doc", REPEATED);
  s.text.type(REPEATED + "x\n");
  s.timers.fire();
  await settle(s.editing);
  s.text.undo(REPEATED);
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves.length, 2);
  const theirs = revision({
    documentId: s.server.document.id,
    parentRevisionId: s.server.head.id,
    yaml: REPEATED + "Theirs\n",
  });
  const loaded = {
    document: { ...s.server.document, headRevisionId: theirs.id },
    etag: '"doc-theirs"',
    head: theirs,
  };
  assert.equal(s.editing.open(loaded), true);
  assert.equal(s.editing.store.get().status.kind, "saved");
  assert.equal(s.text.get().text, theirs.yaml);
});

/** A newer server text whose unique heading has its own id. */
const THEIRS =
  "# Top {#s-top9}\n\n## Overview {#s-ov1}\n\na\n\n## Overview {#s-ov2}\n\nb\nTheirs\n";

/** A doc saved once after typing, then once after undoing it: the sent ids are kept. */
async function undoneSave(s) {
  s.text.type(REPEATED + "x\n");
  s.timers.fire();
  await settle(s.editing);
  s.text.undo(REPEATED);
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves.length, 2);
  assert.equal(s.text.get().text, REPEATED, "sent without being written");
  return s.saves[1].yaml;
}

/** The editor shows the old undone text again; its save is prepared against THEIRS. */
async function assertPreparedAgainstTheirs(s, kept) {
  assert.equal(s.text.get().text, THEIRS, "the editor takes the server's text");
  s.text.undo(REPEATED);
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.saves.length, 3);
  assert.notEqual(
    s.saves[2].yaml,
    kept,
    "never the text kept for an older head",
  );
  assert.equal(
    headingIds(s.saves[2].yaml)[0],
    "s-top9",
    "the unique heading takes the newer text's id",
  );
}

test("a newer head that replaces the editor's text drops the ids kept for an undone text", async () => {
  const s = setup("doc", REPEATED);
  const kept = await undoneSave(s);
  const theirs = revision({
    documentId: s.server.document.id,
    parentRevisionId: s.server.head.id,
    yaml: THEIRS,
  });
  s.server.head = theirs;
  s.server.document = { ...s.server.document, headRevisionId: theirs.id };
  s.server.etag = '"doc-theirs"';
  assert.equal(
    s.editing.open({
      document: s.server.document,
      etag: s.server.etag,
      head: theirs,
    }),
    true,
  );
  assert.equal(s.editing.store.get().status.kind, "saved");
  await assertPreparedAgainstTheirs(s, kept);
});

test("taking their text after a conflict drops the ids kept for an undone text", async () => {
  const s = setup("doc", REPEATED);
  s.text.type(REPEATED + "x\n");
  s.timers.fire();
  await settle(s.editing);
  s.text.undo(REPEATED);
  s.answers.push(s.theirSave(THEIRS));
  s.timers.fire();
  await settle(s.editing);
  assert.equal(s.editing.store.get().status.kind, "conflict");
  const kept = s.saves[1].yaml;
  s.editing.useTheirs();
  await assertPreparedAgainstTheirs(s, kept);
});
