/**
 * Browser editing of managed diagrams (owner decisions of 2026-10-05): the autosave and
 * conflict rules of src/managed/editing/managed-editing.ts, driven through the real managed
 * client over a scripted fetch, a stand-in text store and manual timers. Every save body is
 * checked against schema/managed-api.v1.json. No network, no server, no DOM.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  errorBody,
  managedValidator,
  respond,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";
import { whiteboardIdChain } from "./helpers/whiteboard-id-chain.mjs";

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
const {
  createManagedEditing,
  declaredVersion,
  managedPath,
  EDITING_LABELS,
  MAX_SOURCE_BYTES,
} = await load("src/managed/editing/managed-editing.ts");

const { attachImage } = await load("src/managed/authoring/images.ts");

const locked = await load(
  "scripts/tests/fixtures/managed-editing-locked-entry.ts",
);

const DELAY = 800;
const V1 =
  'diagram: "1"\ntitle: "Payments"\nnodes:\n  - id: api\n    type: service\n';
const V2 = V1.replace("Payments", "Payments v2");
const V3 = V1.replace("Payments", "Payments v3");
const BROKEN = 'diagram: "1"\ntitle: [unclosed\n';

/** The text store as the editor would drive it. */
function fakeText() {
  let state = { text: "", path: null };
  const listeners = new Set();
  const log = [];
  const emit = () => listeners.forEach((listener) => listener());
  return {
    log,
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load(text, path) {
      state = { text, path };
      log.push(["load", path]);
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
      log.push(["replace", text]);
      emit();
    },
    flush: () => true,
    /** A keystroke burst. */
    type(text) {
      state = { ...state, text };
      emit();
    },
  };
}

/** Timers that fire only when asked. */
function manualTimers() {
  const pending = new Map();
  let next = 0;
  return {
    set(callback, ms) {
      pending.set(++next, { callback, ms });
      return next;
    },
    clear(handle) {
      pending.delete(handle);
    },
    size: () => pending.size,
    delays: () => [...pending.values()].map((t) => t.ms),
    fire() {
      const due = [...pending.values()];
      pending.clear();
      for (const t of due) t.callback();
    },
  };
}

/**
 * A scripted server for one document. `answers` is a queue of functions for the save route,
 * each `(body, headers) => Response`; reads return the current `server` state.
 */
function setup({
  create = createManagedEditing,
  visibility = "shared",
  publicationId = null,
  lineage = null,
  published = null,
  kind = "diagram",
  person = undefined,
} = {}) {
  const head = revision({ yaml: V1 });
  const document = documentBody({
    kind,
    visibility,
    publicationId,
    lineage,
    // DG-128: the Public document an approved folder proposal created from this one.
    ...(published ? { publishedAs: published.document.id } : {}),
    headRevisionId: head.id,
  });
  head.documentId = document.id;
  const server = { document, head, etag: '"doc-1"', published, reads: [] };
  const saves = [];
  const answers = [];
  const pathFor = (p) => p;
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers ?? {});
    const url = pathFor(String(input));
    if (method === "GET" && url === "/api/auth/csrf")
      return respond(200, { token: CSRF });
    if (method === "GET" && url === `/api/v1/documents/${document.id}`)
      return respond(200, server.document, { ETag: server.etag });
    if (
      method === "GET" &&
      server.published &&
      url === `/api/v1/documents/${server.published.document.id}/published`
    ) {
      server.reads.push(url);
      return server.published.gone
        ? respond(404, errorBody("not-found"))
        : respond(200, server.published);
    }
    if (
      method === "GET" &&
      url.startsWith(`/api/v1/documents/${document.id}/revisions/`)
    ) {
      const id = url.split("/").pop();
      if (id === server.head.id) return respond(200, server.head);
      return respond(404, errorBody("not-found"));
    }
    if (
      method === "POST" &&
      url === `/api/v1/documents/${document.id}/revisions`
    ) {
      const body = JSON.parse(init.body);
      saves.push({ body, headers });
      const answer = answers.shift();
      if (answer) return answer(body, headers);
      return accept(body);
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
  /** The server takes the save: new head, new ETag. */
  function accept(body) {
    const saved = revision({
      documentId: document.id,
      parentRevisionId: server.head.id,
      yaml: body.yaml,
      summary: body.summary,
      reviewBasePublicationId: body.reviewBasePublicationId ?? null,
    });
    if (server.ids) {
      server.ids.store(saved.id, saved.yaml, saved.parentRevisionId);
      saved.highestRetiredIds = server.ids.highest(saved.id);
    }
    server.head = saved;
    server.document = { ...server.document, headRevisionId: saved.id };
    server.etag = `"doc-${saves.length + 1}"`;
    return respond(201, saved, { ETag: server.etag });
  }
  /** Someone else saves `yaml` directly on the server. */
  function theirSave(yaml) {
    const saved = revision({
      documentId: document.id,
      parentRevisionId: server.head.id,
      yaml,
    });
    server.head = saved;
    server.document = { ...server.document, headRevisionId: saved.id };
    server.etag = '"doc-theirs"';
    return saved;
  }
  const client = createManagedClient(fetcher);
  const text = fakeText();
  const timers = manualTimers();
  const editing = create({
    client: () => client,
    text,
    delayMs: DELAY,
    timers,
    ...(person === undefined ? {} : { person }),
  });
  editing.open({ document, etag: server.etag, head });
  return {
    editing,
    text,
    timers,
    server,
    saves,
    answers,
    accept,
    theirSave,
    document,
  };
}

/** Let the client's promise chain settle (fetch → json → state). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function flush(editing) {
  for (let i = 0; i < 10; i++) await settle();
  await editing.saveNow().catch(() => {});
}

test("opening shows the head revision under the managed path, saved", () => {
  const { editing, text, document } = setup();
  assert.deepEqual(text.get(), { text: V1, path: managedPath(document.id) });
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(editing.dirty(), false);
});

test("a change autosaves after the delay as a contract-valid revision under If-Match", async () => {
  const { editing, text, timers, saves, server, document } = setup();
  text.type(V2);
  assert.equal(editing.store.get().status.kind, "pending");
  assert.deepEqual(timers.delays(), [DELAY]);
  assert.equal(saves.length, 0, "nothing is sent before the pause");
  timers.fire();
  assert.equal(editing.store.get().status.kind, "saving");
  await flush(editing);
  assert.equal(saves.length, 1);
  const [{ body, headers }] = saves;
  assert.equal(managedValidator("SaveRevision")(body), true);
  assert.equal(headers.get("If-Match"), '"doc-1"');
  assert.equal(headers.get("X-CSRF-Token"), CSRF);
  assert.equal(body.yaml, V2);
  assert.equal(body.schemaVersion, "1");
  assert.equal(body.summary, EDITING_LABELS.summary);
  assert.equal(body.expectedRevisionId, document.headRevisionId);
  // A shared document's edit is reconciled with its (absent) publication.
  assert.equal(Object.hasOwn(body, "reviewBasePublicationId"), true);
  assert.equal(body.reviewBasePublicationId, null);
  const state = editing.store.get();
  assert.deepEqual(state.status, { kind: "saved" });
  assert.equal(state.savedText, V2);
  assert.equal(state.loaded.head.id, server.head.id);
  assert.equal(state.loaded.etag, server.etag);
  assert.equal(state.loaded.document.headRevisionId, server.head.id);
  assert.deepEqual(text.log.at(-1), ["persisted", V2]);
  assert.equal(editing.dirty(), false);
});

test("DG-534: a save keeps the opened whiteboard head's highest retired IDs when the save answers none", async () => {
  const { editing, text, timers, server, document } = setup();
  editing.open({
    document,
    etag: server.etag,
    head: { ...server.head, highestRetiredIds: ["n2", "s7"] },
  });
  text.type(V2);
  timers.fire();
  await flush(editing);
  const state = editing.store.get();
  assert.deepEqual(state.status, { kind: "saved" });
  assert.equal(state.loaded.head.id, server.head.id);
  assert.equal(Object.hasOwn(server.head, "highestRetiredIds"), false);
  assert.deepEqual(state.loaded.head.highestRetiredIds, ["n2", "s7"]);
});

test("DG-534: each way a whiteboard's own save becomes the head takes the highest retired IDs the server answers", async () => {
  const board = (...ids) =>
    `title: B\nwhiteboard: 1\nobjects:\n${ids
      .map(
        (id) =>
          `  - id: ${id}\n    type: sticky\n    box: { x: 0, y: 0, w: 9, h: 9 }\n    text: a\n`,
      )
      .join("")}`;
  const open = (yaml, highestRetiredIds) => {
    const page = setup({
      kind: "whiteboard",
      person: () => page.server.head.actorId,
    });
    page.server.head = { ...page.server.head, yaml };
    page.server.ids = whiteboardIdChain(highestRetiredIds);
    page.server.ids.store(page.server.head.id, yaml);
    page.editing.open({
      document: page.document,
      etag: page.server.etag,
      head: { ...page.server.head, highestRetiredIds },
    });
    return page;
  };
  const highest = ({ editing }) =>
    editing.store.get().loaded.head.highestRetiredIds;

  // Two ordinary saves: each raises what the one before left; a word is no allocated ID.
  const plain = open(board("n1", "n2", "n9", "s4", "word"), ["n3", "s7"]);
  plain.text.type(board("n1", "n2"));
  await plain.editing.saveNow();
  assert.deepEqual(highest(plain), ["n9", "s7"]);
  plain.text.type(board("n1", "n2", "n12"));
  await plain.editing.saveNow();
  assert.deepEqual(highest(plain), ["n9", "s7"]);
  plain.text.type(board("n1"));
  await plain.editing.saveNow();
  assert.deepEqual(highest(plain), ["n12", "s7"]);

  // A lost answer, then more typing: the stored save is read, the newer text goes on top of it.
  const lost = open(board("n1", "n2", "n3"), []);
  lost.answers.push(
    (body) => {
      lost.accept(body);
      assert.deepEqual(lost.server.head.highestRetiredIds, ["n3"]);
      throw new TypeError("Failed to fetch");
    },
    () => respond(412, errorBody("precondition-failed")),
  );
  lost.text.type(board("n1", "n2", "n7"));
  await lost.editing.saveNow();
  lost.text.type(board("n1"));
  await lost.editing.saveNow();
  assert.deepEqual(lost.editing.store.get().status, { kind: "saved" });
  assert.equal(lost.server.head.yaml, board("n1"));
  assert.deepEqual(highest(lost), ["n7"]);

  // Keep mine: their objects the kept text leaves out are retired by that save.
  const conflict = open(board("n1"), []);
  const theirs = conflict.theirSave(board("n1", "n5"));
  conflict.server.ids = whiteboardIdChain(["n4"]);
  conflict.server.ids.store(theirs.id, theirs.yaml);
  conflict.server.head = { ...conflict.server.head, highestRetiredIds: ["n4"] };
  conflict.answers.push(() => respond(412, errorBody("precondition-failed")));
  conflict.text.type(board("n1", "n2"));
  await conflict.editing.saveNow();
  assert.equal(conflict.editing.store.get().status.kind, "conflict");
  await conflict.editing.keepMine();
  assert.deepEqual(conflict.editing.store.get().status, { kind: "saved" });
  assert.deepEqual(highest(conflict), ["n5"]);

  // Another kind gets none.
  const diagram = setup();
  diagram.text.type(V2);
  await diagram.editing.saveNow();
  assert.equal(
    Object.hasOwn(diagram.editing.store.get().loaded.head, "highestRetiredIds"),
    false,
  );
});

test("typing back to the saved text cancels the save", () => {
  const { editing, text, timers, saves } = setup();
  text.type(V2);
  text.type(V1);
  assert.equal(timers.size(), 0);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(saves.length, 0);
});

test("the review base: a published shared document sends its publication, a private draft inherits", async () => {
  const publicationId = uuid();
  const shared = setup({ publicationId });
  shared.text.type(V2);
  await shared.editing.saveNow();
  assert.equal(shared.saves[0].body.reviewBasePublicationId, publicationId);

  const draft = setup({ visibility: "private" });
  draft.text.type(V2);
  await draft.editing.saveNow();
  assert.equal(
    Object.hasOwn(draft.saves[0].body, "reviewBasePublicationId"),
    false,
  );
  assert.equal(managedValidator("SaveRevision")(draft.saves[0].body), true);

  // A copy reviews against its source's publication, never its own: it inherits.
  const copy = setup({
    publicationId: uuid(),
    lineage: {
      sourceDocumentId: uuid(),
      sourcePublicationId: uuid(),
      sourceRevisionId: uuid(),
    },
  });
  copy.text.type(V2);
  await copy.editing.saveNow();
  assert.equal(
    Object.hasOwn(copy.saves[0].body, "reviewBasePublicationId"),
    false,
  );
});

test("DG-128: a document published into Public is based on that Public document's current publication", async () => {
  const published = publishedBody();
  assert.equal(managedValidator("PublishedDocument")(published), true);
  const { editing, text, saves, answers, server } = setup({ published });
  text.type(V2);
  await editing.saveNow();
  assert.equal(saves.length, 1);
  // Its own publicationId is null: that base would be refused as stale (409).
  assert.equal(
    saves[0].body.reviewBasePublicationId,
    published.document.publicationId,
  );
  assert.equal(managedValidator("SaveRevision")(saves[0].body), true);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(server.reads.length, 1);

  // The next save reuses it without asking again.
  text.type(V3);
  await editing.saveNow();
  assert.equal(
    saves[1].body.reviewBasePublicationId,
    published.document.publicationId,
  );
  assert.equal(server.reads.length, 1);

  // A publication landed on the Public document meanwhile: the stale base is refused (409),
  // the editor reads the Public document's current publication again and the retry saves.
  const landed = uuid();
  answers.push(() => {
    server.published = {
      ...server.published,
      document: { ...server.published.document, publicationId: landed },
      publication: { ...server.published.publication, id: landed },
    };
    return respond(409, errorBody("conflict"));
  });
  text.type(V2);
  await editing.saveNow();
  await flush(editing);
  assert.equal(saves.length, 4);
  assert.equal(saves[3].body.reviewBasePublicationId, landed);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });

  // The Public document is gone or unreadable: the parent's base stands (the server decides).
  const gone = setup({ published: { ...publishedBody(), gone: true } });
  gone.text.type(V2);
  await gone.editing.saveNow();
  assert.equal(gone.saves.length, 1);
  assert.equal(
    Object.hasOwn(gone.saves[0].body, "reviewBasePublicationId"),
    false,
  );
  assert.deepEqual(gone.editing.store.get().status, { kind: "saved" });
});

test("broken YAML: a shared diagram is not sent, a private draft is saved with the head's version", async () => {
  const shared = setup();
  shared.text.type(BROKEN);
  await shared.editing.saveNow();
  assert.equal(shared.saves.length, 0);
  assert.deepEqual(shared.editing.store.get().status, {
    kind: "invalid",
    message: EDITING_LABELS.yamlBroken,
  });
  assert.equal(shared.text.get().text, BROKEN, "the text stays");
  // Fixing it saves again after the delay.
  shared.text.type(V2);
  assert.equal(shared.editing.store.get().status.kind, "pending");
  shared.timers.fire();
  await flush(shared.editing);
  assert.equal(shared.saves.length, 1);

  const draft = setup({ visibility: "private" });
  draft.text.type(BROKEN);
  await draft.editing.saveNow();
  assert.equal(draft.saves.length, 1);
  assert.equal(draft.saves[0].body.schemaVersion, "1");
  assert.deepEqual(draft.editing.store.get().status, { kind: "saved" });
});

test("declaredVersion reads the diagram key as the server does", () => {
  assert.equal(declaredVersion(V1), "1");
  assert.equal(declaredVersion('diagram: "2"\nkind: sequence\n'), "2");
  assert.equal(declaredVersion("diagram: 1\n"), "1");
  assert.equal(declaredVersion(BROKEN), null);
  assert.equal(declaredVersion("- a\n- b\n"), null);
  assert.equal(declaredVersion("title: x\n"), null);
});

test("412 after a move or rename (same head) re-reads the document and retries once", async () => {
  const { editing, text, saves, answers, accept, server } = setup();
  answers.push(() => {
    server.etag = '"doc-moved"';
    return respond(412, errorBody("precondition-failed"));
  });
  text.type(V2);
  await editing.saveNow();
  await flush(editing);
  assert.equal(saves.length, 2);
  assert.equal(saves[0].headers.get("If-Match"), '"doc-1"');
  assert.equal(saves[1].headers.get("If-Match"), '"doc-moved"');
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(typeof accept, "function");
});

test("409 locked reports the holder and does not run the conflict reconcile (DG-204)", async () => {
  const { editing, text, saves, answers, server } = setup({
    create: locked.createManagedEditing,
  });
  const sentence = "Dana Reviewer is editing this draft.";
  const reported = [];
  const off = locked.onLockedSave((id, message) =>
    reported.push([id, message]),
  );
  answers.push(() => respond(409, errorBody("locked", sentence)));
  text.type(V2);
  await editing.saveNow();
  for (let i = 0; i < 10; i++) await settle();
  off();
  assert.deepEqual(reported, [[server.document.id, sentence]]);
  assert.equal(saves.length, 1, "no retry");
  assert.equal(server.reads.length, 0, "no reload of the published version");
  assert.notEqual(editing.store.get().status.kind, "conflict");
});

test("409 or 412 with a newer head: conflict keeps my text and pauses autosave", async () => {
  for (const status of [409, 412]) {
    const { editing, text, timers, saves, answers, theirSave } = setup();
    let theirs;
    answers.push(() => {
      theirs = theirSave(V3);
      return respond(
        status,
        errorBody(status === 409 ? "conflict" : "precondition-failed"),
      );
    });
    text.type(V2);
    await editing.saveNow();
    const state = editing.store.get();
    assert.equal(state.status.kind, "conflict", `status after ${status}`);
    assert.equal(state.status.theirs.id, theirs.id);
    assert.equal(state.loaded.head.id, theirs.id, "their head is the new base");
    assert.equal(state.savedText, V3);
    assert.equal(text.get().text, V2, "my text stays");
    text.type(`${V2}# more\n`);
    assert.equal(timers.size(), 0, "no autosave while the conflict is open");
    await editing.saveNow();
    assert.equal(saves.length, 1, "nothing is sent while the conflict is open");
    assert.equal(editing.dirty(), true);
  }
});

test("DG-574: the same text saved again by the server is no conflict: my text goes on top", async () => {
  const { editing, text, saves, answers, theirSave, server } = setup();
  const before = server.head.yaml;
  let again;
  answers.push(() => {
    again = theirSave(before);
    return respond(412, errorBody("precondition-failed"));
  });
  text.type(V2);
  await editing.saveNow();
  assert.notEqual(editing.store.get().status.kind, "conflict");
  assert.equal(saves.length, 2, "sent once more");
  assert.equal(server.head.yaml, V2);
  assert.equal(
    server.head.parentRevisionId,
    again.id,
    "on top of the new head",
  );
  assert.equal(editing.dirty(), false);
});

test("Keep mine saves my text on top of theirs; Use theirs takes their text", async () => {
  const mine = setup();
  mine.answers.push(() => {
    mine.theirSave(V3);
    return respond(412, errorBody("precondition-failed"));
  });
  mine.text.type(V2);
  await mine.editing.saveNow();
  const theirsId = mine.editing.store.get().status.theirs.id;
  await mine.editing.keepMine();
  assert.equal(mine.saves.length, 2);
  assert.equal(mine.saves[1].body.expectedRevisionId, theirsId);
  assert.equal(mine.saves[1].headers.get("If-Match"), '"doc-theirs"');
  assert.equal(mine.saves[1].body.yaml, V2);
  assert.deepEqual(mine.editing.store.get().status, { kind: "saved" });

  const theirs = setup();
  theirs.answers.push(() => {
    theirs.theirSave(V3);
    return respond(412, errorBody("precondition-failed"));
  });
  theirs.text.type(V2);
  await theirs.editing.saveNow();
  theirs.editing.useTheirs();
  assert.equal(theirs.text.get().text, V3);
  assert.deepEqual(theirs.text.log.at(-1), ["replace", V3]);
  assert.deepEqual(theirs.editing.store.get().status, { kind: "saved" });
  assert.equal(theirs.saves.length, 1);
});

test("a conflict whose newer head equals my text counts as saved", async () => {
  const { editing, text, answers, theirSave } = setup();
  answers.push(() => {
    theirSave(V2);
    return respond(412, errorBody("precondition-failed"));
  });
  text.type(V2);
  await editing.saveNow();
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.deepEqual(text.log.at(-1), ["persisted", V2]);
});

test("refusals keep the text: 422 is invalid until the next change, 404 and 403 stop editing", async () => {
  const refused = setup();
  refused.answers.push(() => respond(422, errorBody("validation-failed")));
  refused.text.type(V2);
  await refused.editing.saveNow();
  assert.deepEqual(refused.editing.store.get().status, {
    kind: "invalid",
    message: EDITING_LABELS.refused,
  });
  assert.equal(refused.timers.size(), 0, "no retry loop on the same text");
  refused.text.type(V3);
  assert.equal(refused.timers.size(), 1, "the next change tries again");

  for (const [status, code, message] of [
    [404, "not-found", EDITING_LABELS.gone],
    [403, "forbidden", EDITING_LABELS.forbidden],
  ]) {
    const gone = setup();
    gone.answers.push(() => respond(status, errorBody(code)));
    gone.text.type(V2);
    await gone.editing.saveNow();
    assert.deepEqual(gone.editing.store.get().status, {
      kind: "read-only",
      message,
    });
    gone.text.type(V3);
    assert.equal(gone.timers.size(), 0);
    assert.equal(gone.text.get().text, V3);
  }
});

test("network, paused session and size failures keep the text; Retry saves", async () => {
  const offline = setup();
  offline.answers.push(() => {
    throw new TypeError("Failed to fetch");
  });
  offline.text.type(V2);
  await offline.editing.saveNow();
  const status = offline.editing.store.get().status;
  assert.equal(status.kind, "failed");
  assert.match(status.message, /could not reach the server/);
  assert.equal(offline.text.get().text, V2);
  await offline.editing.saveNow();
  assert.deepEqual(offline.editing.store.get().status, { kind: "saved" });

  const paused = setup();
  paused.answers.push(() => respond(503, errorBody("session-read-only")));
  paused.text.type(V2);
  await paused.editing.saveNow();
  assert.equal(paused.editing.store.get().status.kind, "failed");
  assert.match(paused.editing.store.get().status.message, /paused/);

  const large = setup({ visibility: "private" });
  large.text.type(`${V1}# ${"x".repeat(MAX_SOURCE_BYTES)}\n`);
  await large.editing.saveNow();
  assert.deepEqual(large.editing.store.get().status, {
    kind: "failed",
    message: EDITING_LABELS.tooLarge,
  });
  assert.equal(large.saves.length, 0, "an oversized text is never sent");
});

test("typing during a save saves the newer text afterwards", async () => {
  const { editing, text, timers, saves, answers, accept } = setup();
  let release;
  answers.push(
    (body) =>
      new Promise((resolve) => {
        release = () => resolve(accept(body));
      }),
  );
  text.type(V2);
  const first = editing.saveNow();
  for (let i = 0; i < 10 && !release; i++) await settle();
  text.type(V3);
  assert.equal(editing.store.get().status.kind, "saving");
  release();
  await first;
  assert.equal(editing.store.get().status.kind, "pending");
  assert.equal(timers.size(), 1);
  const firstSaved = editing.store.get().loaded.head.id;
  timers.fire();
  await flush(editing);
  assert.equal(saves.length, 2);
  assert.equal(saves[1].body.yaml, V3);
  assert.equal(saves[1].body.expectedRevisionId, firstSaved);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
});

test("settle saves pending edits, and names the document whose edits could not be saved", async () => {
  const ok = setup();
  ok.text.type(V2);
  assert.equal(await ok.editing.settle(), null);
  assert.equal(ok.saves.length, 1);

  const failing = setup();
  failing.answers.push(() => respond(503, errorBody("service-unavailable")));
  failing.text.type(V2);
  const unsaved = await failing.editing.settle();
  assert.equal(unsaved.documentId, failing.document.id);
  assert.equal(unsaved.title, failing.document.title);
  assert.equal(unsaved.status.kind, "failed");
});

test("a re-read that started before an own save landed never rolls the editor back", async () => {
  const { editing, text, server, document } = setup();
  const since = editing.headId(document.id);
  const stale = {
    document: server.document,
    etag: server.etag,
    head: server.head,
  };
  text.type(V2);
  await editing.saveNow();
  const saved = editing.store.get().loaded.head.id;
  assert.notEqual(saved, since);
  let installed = false;
  assert.equal(
    editing.open(stale, since, () => {
      installed = true;
    }),
    false,
  );
  assert.equal(installed, false, "stale reads cannot replace dependency pins");
  assert.equal(text.get().text, V2, "the newer saved text stays");
  assert.equal(editing.store.get().loaded.head.id, saved);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(
    editing.headId(uuid()),
    null,
    "another document has no head here",
  );
});

test("re-opening the same document keeps unsaved text; a newer head replaces clean text or conflicts", () => {
  const same = setup();
  same.text.type(V2);
  same.editing.open({
    document: same.server.document,
    etag: '"doc-again"',
    head: same.server.head,
  });
  assert.equal(same.text.get().text, V2, "unsaved text survives a re-read");
  assert.equal(same.editing.store.get().loaded.etag, '"doc-again"');

  const restored = setup();
  const head = restored.theirSave(V3);
  restored.editing.open({
    document: restored.server.document,
    etag: restored.server.etag,
    head,
  });
  assert.equal(restored.text.get().text, V3);
  assert.deepEqual(restored.editing.store.get().status, { kind: "saved" });

  const clash = setup();
  clash.text.type(V2);
  const newer = clash.theirSave(V3);
  clash.editing.open({
    document: clash.server.document,
    etag: clash.server.etag,
    head: newer,
  });
  assert.equal(clash.text.get().text, V2);
  assert.equal(clash.editing.store.get().status.kind, "conflict");
});

test("another text store document (local or another managed one) is never saved", async () => {
  const { editing, text, timers, saves } = setup();
  text.load('diagram: "1"\n', "examples/lakehouse-aws.yaml");
  text.type('diagram: "1"\ntitle: other\n');
  assert.equal(timers.size(), 0);
  await editing.saveNow();
  assert.equal(saves.length, 0);
  assert.equal(editing.dirty(), false);
});

test("discard (Close without saving) lets go of the document; nothing is sent", async () => {
  const { editing, text, timers, saves } = setup();
  text.type(V2);
  assert.equal(editing.dirty(), true);
  assert.equal(timers.size(), 1);
  editing.discard();
  assert.equal(timers.size(), 0);
  assert.equal(editing.store.get().documentId, null);
  assert.equal(editing.dirty(), false);
  assert.equal(await editing.settle(), null);
  // Later typing in the same text store belongs to no managed document any more.
  text.type(V3);
  await flush(editing);
  assert.equal(saves.length, 0);
});

test("background refresh waits for an outstanding save and preserves newer typing", async () => {
  const { editing, text, answers, accept, theirSave, server, document } =
    setup();
  let release;
  answers.push(
    (body) =>
      new Promise((resolve) => {
        release = () => resolve(accept(body));
      }),
  );
  text.type(V2);
  const pending = editing.saveNow();
  for (let i = 0; i < 10 && !release; i++) await settle();
  const since = editing.headId(document.id);
  const head = theirSave(V3);
  text.type(`${V2}# still typing\n`);
  assert.equal(
    editing.open({ document: server.document, etag: server.etag, head }, since),
    false,
  );
  assert.equal(text.get().text, `${V2}# still typing\n`);
  release();
  await pending;
  editing.dispose();
});

/** Let the client's promise chain settle without an explicit save (`flush` saves). */
async function drain() {
  for (let i = 0; i < 10; i++) await settle();
}

test("DG-139: a hold (the reference picker is open) keeps the debounced save from sending", async () => {
  const { editing, text, timers, saves } = setup();
  editing.holdAutosave();
  text.type(V2);
  assert.equal(editing.store.get().status.kind, "pending");
  timers.fire();
  await drain();
  text.type(V3);
  timers.fire();
  await drain();
  assert.equal(saves.length, 0, "nothing is sent while the picker is open");
  assert.deepEqual(editing.store.get().status, { kind: "pending" });
  assert.equal(editing.dirty(), true);
});

test("DG-139: releasing the last hold sends exactly one save of the final text", async () => {
  const { editing, text, timers, saves } = setup();
  const nothing = editing.holdAutosave();
  nothing();
  assert.equal(
    timers.size(),
    0,
    "a release with nothing unsaved schedules nothing",
  );
  const first = editing.holdAutosave();
  const second = editing.holdAutosave();
  text.type(V2);
  text.type(V3);
  timers.fire();
  await drain();
  first();
  first(); // safe twice: the second hold still holds
  timers.fire();
  await drain();
  assert.equal(saves.length, 0, "one hold still holds");
  second();
  assert.deepEqual(timers.delays(), [DELAY], "the normal debounced save");
  second();
  assert.deepEqual(timers.delays(), [DELAY], "scheduled once");
  timers.fire();
  await drain();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].body.yaml, V3);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  timers.fire();
  await drain();
  assert.equal(saves.length, 1, "nothing more after the release");
});

test("DG-139: an explicit save (Cmd/Ctrl+S, Done, leaving the document) still goes during a hold", async () => {
  const { editing, text, timers, saves } = setup();
  const release = editing.holdAutosave();
  text.type(V2);
  await editing.saveNow();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].body.yaml, V2);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  text.type(V3);
  assert.equal(await editing.settle(), null);
  assert.equal(saves.length, 2);
  assert.equal(saves[1].body.yaml, V3);
  release();
  assert.equal(timers.size(), 0, "nothing left to save after the release");
});

test("DG-139: opening another document drops every hold", async () => {
  const { editing, text, timers, saves, server } = setup();
  const stale = editing.holdAutosave();
  const otherHead = revision({ yaml: V1 });
  const other = documentBody({ headRevisionId: otherHead.id });
  otherHead.documentId = other.id;
  editing.open({ document: other, etag: '"other-1"', head: otherHead });
  editing.open({
    document: server.document,
    etag: server.etag,
    head: server.head,
  });
  text.type(V2);
  timers.fire();
  await drain();
  assert.equal(saves.length, 1, "the hold went with the document");
  assert.equal(saves[0].body.yaml, V2);
  // A dropped hold's release does nothing, not even to a hold taken since.
  const current = editing.holdAutosave();
  stale();
  text.type(V3);
  timers.fire();
  await drain();
  assert.equal(saves.length, 1, "the newer hold still holds");
  current();
  timers.fire();
  await drain();
  assert.equal(saves.length, 2);
  assert.equal(saves[1].body.yaml, V3);
});

test("DG-151: a save hold (an image uploading) makes an explicit save wait, then go once", async () => {
  const { editing, text, timers, saves } = setup();
  const release = editing.holdSaves();
  text.type(V2);
  let done = false;
  const explicit = editing.saveNow().then(() => (done = true));
  const again = editing.saveNow(); // a second Cmd/Ctrl+S joins the first
  await drain();
  assert.equal(saves.length, 0, "nothing is sent while the image uploads");
  assert.equal(done, false, "the explicit save waits");
  assert.deepEqual(editing.store.get().status, { kind: "saving" });
  text.type(V3); // typing meanwhile: the waiting save sends the newer text
  assert.deepEqual(editing.store.get().status, { kind: "saving" });
  timers.fire();
  await drain();
  assert.equal(saves.length, 0, "autosave holds too");
  release();
  await explicit;
  await again;
  assert.equal(saves.length, 1, "one save after the release");
  assert.equal(saves[0].body.yaml, V3);
  assert.deepEqual(editing.store.get().status, { kind: "saved" });
  assert.equal(timers.size(), 0, "the release's debounced save was cancelled");
  release(); // safe twice
  timers.fire();
  await drain();
  assert.equal(saves.length, 1);
});

test("DG-151: settle (leaving the document) waits for the save hold too", async () => {
  const { editing, text, saves } = setup();
  const release = editing.holdSaves();
  text.type(V2);
  let left = false;
  const leaving = editing.settle().then((rest) => {
    left = true;
    return rest;
  });
  await drain();
  assert.equal(left, false);
  assert.equal(saves.length, 0);
  release();
  assert.equal(await leaving, null, "nothing left unsaved");
  assert.equal(saves.length, 1);
  assert.equal(saves[0].body.yaml, V2);
});

test("DG-151: opening another document drops the save hold; the waiting save sends nothing", async () => {
  const { editing, text, saves, server } = setup();
  const stale = editing.holdSaves();
  text.type(V2);
  const explicit = editing.saveNow();
  const otherHead = revision({ yaml: V1 });
  const other = documentBody({ headRevisionId: otherHead.id });
  otherHead.documentId = other.id;
  editing.open({ document: other, etag: '"other-1"', head: otherHead });
  await explicit;
  assert.equal(saves.length, 0, "the waiting save went with its document");
  editing.open({
    document: server.document,
    etag: server.etag,
    head: server.head,
  });
  text.type(V3);
  await editing.saveNow();
  assert.equal(saves.length, 1, "no hold left: the explicit save goes at once");
  assert.equal(saves[0].body.yaml, V3);
  // A dropped hold's release does nothing, not even to a hold taken since.
  const current = editing.holdSaves();
  stale();
  text.type(V2);
  const held = editing.saveNow();
  await drain();
  assert.equal(saves.length, 1, "the newer hold still holds");
  current();
  await held;
  assert.equal(saves.length, 2);
});

test("DG-151: a Cmd/Ctrl+S during an image upload goes out only after the upload resolves", async () => {
  const { editing, text, saves } = setup({ visibility: "private" });
  let finish;
  const uploaded = new Promise((resolve) => (finish = resolve));
  const events = [];
  const attached = attachImage({
    file: { name: "Shot.png", type: "image/png", size: 4 },
    host: {
      mark: () => 0,
      place: (_mark, markdown) => {
        text.type(`${text.get().text}\n${markdown}`);
        return true;
      },
      release: () => {},
    },
    editing,
    upload: async () => {
      await uploaded;
      events.push("uploaded");
      return { id: "11111111-1111-4111-8111-111111111111" };
    },
    stillCurrent: () => true,
    fail: (error) => assert.fail(String(error)),
  });
  text.type(V2);
  const explicit = editing.saveNow().then(() => events.push("saved"));
  await drain();
  assert.equal(saves.length, 0, "the save waits for the upload");
  finish();
  assert.equal(await attached, "inserted");
  await explicit;
  assert.deepEqual(events, ["uploaded", "saved"]);
  assert.equal(saves.length, 1, "one save, the image's Markdown included");
  assert.match(
    saves[0].body.yaml,
    /!\[Shot\]\(asset:11111111-1111-4111-8111-111111111111\)$/,
  );
});

test("a private document's save refused with its problems: reason and line shown, text kept, not sent again until the next change", async () => {
  const message =
    "This chart comes from an earlier version of this document. Restore that version to get it back, or remove this line.";
  const { editing, text, timers, saves, answers } = setup({
    kind: "doc",
    visibility: "private",
  });
  const problems = [{ message, sceneId: null, line: 3 }];
  const refuse = () =>
    respond(422, {
      ...errorBody(
        "validation-failed",
        `Content failed validation: ${message}`,
      ),
      problems,
    });
  answers.push(refuse, refuse);
  const typed = "Plan\n\n::chart{ref=ws/gone}\n";
  text.type(typed);
  await editing.saveNow();
  assert.deepEqual(editing.store.get().status, {
    kind: "invalid",
    message: `${message} It saves again once that is fixed.`,
    problems,
  });
  assert.equal(text.get().text, typed);
  assert.equal(timers.size(), 0, "autosave does not repeat the refused text");
  assert.equal(saves.length, 1);
  assert.equal(editing.dirty(), true, "closing or reloading the tab asks");
  // Leaving the document tries once more and names it as unsaved.
  assert.equal((await editing.settle()).status.kind, "invalid");
  assert.equal(saves.length, 2);
  assert.equal(text.get().text, typed);
  text.type("Plan\n");
  assert.equal(timers.size(), 1, "the next change tries again");
});
