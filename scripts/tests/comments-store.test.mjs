import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  module: {
    accessLost,
    createCommentsController,
    drawnThreads,
    listedThreads,
    orphanedList,
    readVisible,
    VISIBLE_KEY,
  },
} = await runnerImport(`${root}/src/comments/store.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});
const {
  module: { composerModes },
} = await runnerImport(`${root}/src/comments/model.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});

const {
  module: { SHARED_POLL_MS, STREAM_FALLBACK_POLL_MS, createPollCadence },
} = await runnerImport(`${root}/src/state/poll-cadence.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});

const DOC = "11111111-1111-4111-8111-111111111111";
const OTHER_DOC = "55555555-5555-4555-8555-555555555555";
const ADA = "33333333-3333-4333-8333-333333333333";
const BEN = "44444444-4444-4444-8444-444444444444";

let nextId = 0;
function summary(extra = {}) {
  const id = extra.id ?? `t${++nextId}`;
  return {
    id,
    documentId: DOC,
    anchor: { kind: "element", elementId: "api" },
    anchorLabel: "API",
    revisionId: DOC,
    publicationId: null,
    publicationNumber: null,
    proposalId: null,
    mode: "comment",
    status: "open",
    createdBy: ADA,
    author: { id: ADA, displayName: "Ada", markerColor: 0 },
    createdAt: `2026-10-25T10:00:0${nextId % 10}.000Z`,
    resolvedBy: null,
    resolvedAt: null,
    resolvedNote: null,
    resolvedRevisionId: null,
    orphaned: false,
    orphanedRevisionId: null,
    firstEntry: entry(id, "First"),
    entryCount: 1,
    lastReadAt: null,
    muted: false,
    ...extra,
  };
}
function entry(threadId, body, extra = {}) {
  return {
    id: `${threadId}-e${body.length}`,
    threadId,
    authorId: ADA,
    author: { id: ADA, displayName: "Ada", markerColor: 0 },
    body,
    mentions: [],
    mentionGroups: [],
    pictureId: null,
    createdAt: "2026-10-25T10:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    ...extra,
  };
}
function viewOf(s, extra = {}) {
  const {
    firstEntry,
    entryCount: _c,
    lastReadAt: _r,
    muted: _m,
    ...thread
  } = s;
  return {
    thread: { ...thread, ...extra },
    entries: [firstEntry],
    truncated: false,
    lastReadAt: null,
    muted: false,
    people: [],
  };
}

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    data,
  };
}

function fakeTimers() {
  const live = new Map();
  let n = 0;
  return {
    setInterval: (run, ms) => {
      live.set(++n, { run, ms });
      return n;
    },
    clearInterval: (handle) => live.delete(handle),
    live,
    fire: async () => {
      for (const { run } of live.values()) await run();
    },
  };
}

/** The page's cadence over fake timers and a visible page. */
function fakeCadence(timers) {
  return createPollCadence({
    timers,
    page: () => ({
      visibilityState: "visible",
      addEventListener() {},
      removeEventListener() {},
    }),
  });
}

/** A fake client over an in-memory thread list; `calls` records what was asked. */
function fakeClient(threads) {
  const calls = [];
  const state = { threads: [...threads], refuse: null };
  const answer = (name, value) => {
    if (state.refuse?.[name]) {
      const error = new Error(state.refuse[name]);
      error.name = "CommentError";
      error.code = state.refuse[name];
      error.status = 409;
      return Promise.reject(error);
    }
    return Promise.resolve(value);
  };
  const find = (id) => state.threads.find((t) => t.id === id);
  const client = {
    list: async (documentId) => {
      calls.push(["list", documentId]);
      return { threads: state.threads, truncated: false, people: [] };
    },
    get: async (id) => {
      calls.push(["get", id]);
      return viewOf(find(id));
    },
    markRead: async (id) => {
      calls.push(["read", id]);
    },
    create: (documentId, input) => {
      calls.push(["create", documentId, input]);
      const s = summary({
        id: "new",
        anchor: input.anchor,
        anchorLabel: input.anchorLabel,
        mode: input.mode,
        createdBy: BEN,
        firstEntry: entry("new", input.body, { authorId: BEN }),
      });
      return answer("create", viewOf(s));
    },
    reply: (id, input) => {
      calls.push(["reply", id, input]);
      return answer("reply", entry(id, input.body));
    },
    resolve: (id, note) => {
      calls.push(["resolve", id, note]);
      return answer("resolve", viewOf(find(id), { status: "resolved" }));
    },
    accept: (id) => {
      calls.push(["accept", id]);
      return answer("accept", viewOf(find(id), { status: "resolved" }));
    },
    reject: (id, note) => {
      calls.push(["reject", id, note]);
      return answer("reject", viewOf(find(id), { status: "resolved" }));
    },
    reopen: (id) => {
      calls.push(["reopen", id]);
      return answer("reopen", viewOf(find(id), { status: "open" }));
    },
    reattach: (id, anchor, label) => {
      calls.push(["reattach", id, anchor, label]);
      return answer(
        "reattach",
        viewOf(find(id), { anchor, anchorLabel: label, orphaned: false }),
      );
    },
    mute: (id, muted) => answer("mute", muted),
    editEntry: (id, input) => answer("edit", entry("x", input.body)),
    deleteEntry: () => answer("delete", undefined),
    people: async () => ({ people: [], groups: [] }),
    uploadPicture: async () => ({
      pictureId: "p",
      contentType: "image/png",
      byteLength: 1,
    }),
    pictureUrl: (id) => `/p/${id}`,
  };
  return { client, calls, state };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(
  threads,
  { storage = memoryStorage(), subjectId = BEN, moderate = false } = {},
) {
  const fake = fakeClient(threads);
  const timers = fakeTimers();
  const controller = createCommentsController({
    client: () => fake.client,
    storage: () => storage,
    cadence: fakeCadence(timers),
  });
  controller.bind({
    documentId: DOC,
    subjectId,
    moderate,
    shownPublication: null,
    assetHash: `#m/doc/${DOC}`,
  });
  return {
    controller,
    timers,
    storage,
    ...fake,
    get: () => controller.store.get(),
  };
}

test("binding loads the threads; with no stored choice the toggle is on when a thread is open", async () => {
  const { get, calls } = setup([summary()]);
  await settle();
  assert.equal(get().load, "ready");
  assert.equal(get().threads.length, 1);
  assert.equal(get().visible, true);
  // The panel never opens by itself.
  assert.equal(get().panelOpen, false);
  assert.deepEqual(calls[0], ["list", DOC]);

  const none = setup([summary({ status: "resolved" })]);
  await settle();
  assert.equal(none.get().visible, false);
});

test("the person's choice is stored per person and wins over the default on the next page", async () => {
  const storage = memoryStorage();
  const first = setup([summary()], { storage });
  await settle();
  first.controller.setVisible(false);
  assert.equal(first.get().visible, false);
  assert.equal(readVisible(storage, BEN), false);
  assert.equal(JSON.parse(storage.data.get(VISIBLE_KEY))[BEN], false);

  // A reload: a new controller over the same storage.
  const again = setup([summary()], { storage });
  await settle();
  assert.equal(
    again.get().visible,
    false,
    "the stored off wins over open threads",
  );
  // Another person on the same browser has no choice yet.
  assert.equal(readVisible(storage, ADA), null);
});

test("turning the toggle off hides every mark and closes the panel, thread and composer", async () => {
  const { controller, get } = setup([summary({ id: "a" })]);
  await settle();
  controller.openThread("a");
  await settle();
  assert.equal(drawnThreads(get(), null).length, 1);
  controller.setVisible(false);
  assert.equal(drawnThreads(get(), null).length, 0);
  assert.equal(get().panelOpen, false);
  assert.equal(get().openThreadId, null);
  controller.setVisible(true);
  assert.equal(get().panelOpen, true, "turning it on shows the panel");
});

test("polling runs every 30 s (the shared cadence) while marks show or the panel is open, and stops otherwise", async () => {
  const { controller, timers, calls } = setup([summary({ id: "a" })]);
  await settle();
  assert.equal(timers.live.size, 1);
  assert.equal([...timers.live.values()][0].ms, SHARED_POLL_MS);
  controller.openThread("a");
  await settle();
  const before = calls.length;
  await timers.fire();
  await settle();
  assert.deepEqual(
    calls.slice(before).map((c) => c[0]),
    ["list", "get"],
    "a poll reads the list and the open thread",
  );
  controller.setVisible(false);
  assert.equal(timers.live.size, 0);
  controller.unbind(DOC);
  assert.equal(timers.live.size, 0);
});

for (const type of ["comment.changed", "document.changed"])
  test(`DG-339, DG-541: while the stream is up a ${type} event for the bound document reads the comments; another document's does not`, async () => {
    const fake = fakeClient([summary({ id: "a" })]);
    const waits = [];
    const timers = {
      ...fakeTimers(),
      setTimeout: (run) => (waits.push(run), waits.length),
      clearTimeout() {},
    };
    const cadence = fakeCadence(timers);
    const status = new Set();
    const listeners = new Set();
    cadence.follow({
      up: () => true,
      onStatus: (l) => (status.add(l), () => status.delete(l)),
      on: (heard, l) => {
        assert.ok(["comment.changed", "document.changed"].includes(heard));
        if (heard !== type) return () => {};
        listeners.add(l);
        return () => listeners.delete(l);
      },
    });
    const emit = (resourceId) => {
      for (const l of [...listeners])
        l({
          type,
          resourceId,
          id: "",
          occurredAt: "",
          requestId: "",
        });
    };
    const controller = createCommentsController({
      client: () => fake.client,
      storage: () => memoryStorage(),
      cadence,
    });
    controller.bind({
      documentId: DOC,
      subjectId: BEN,
      moderate: false,
      shownPublication: null,
      assetHash: `#m/doc/${DOC}`,
    });
    await settle();
    assert.equal(controller.store.get().load, "ready");
    assert.equal(listeners.size, 1, "the comments listen while they poll");
    assert.equal(
      [...timers.live.values()][0].ms,
      STREAM_FALLBACK_POLL_MS,
      "the stream is up: the timer is the 60 s fallback",
    );
    const before = fake.calls.length;
    emit(OTHER_DOC);
    assert.equal(waits.length, 0, "another document's comments wake nothing");
    emit(DOC);
    assert.equal(waits.length, 1);
    waits.shift()();
    await settle();
    assert.deepEqual(
      fake.calls.slice(before).map((c) => c[0]),
      ["list"],
      "one read of this document's comments",
    );
    controller.unbind(DOC);
    assert.equal(listeners.size, 0, "unbinding stops listening");
  });

test("opening a resolved thread under the Open filter switches the filter to it", async () => {
  const { controller, get, calls } = setup([
    summary({ id: "a" }),
    summary({ id: "b", status: "resolved" }),
  ]);
  await settle();
  controller.openThread("b");
  await settle();
  assert.equal(get().filter.status, "resolved");
  assert.equal(get().view.status, "ready");
  assert.equal(get().view.data.thread.id, "b");
  assert.ok(calls.some((c) => c[0] === "read" && c[1] === "b"));
});

test("posting creates the thread on the composer's anchor and opens it in the panel", async () => {
  const { controller, get, calls } = setup([]);
  await settle();
  controller.startComposer(
    { kind: "rect", x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    "Area",
  );
  assert.equal(get().panelOpen, true);
  assert.equal(get().visible, true);
  const view = await controller.post({
    body: "Is this the prod endpoint? @Owner",
    mode: "question",
    mentions: [ADA],
  });
  assert.equal(view.thread.id, "new");
  const [, documentId, input] = calls.find((c) => c[0] === "create");
  assert.equal(documentId, DOC);
  assert.deepEqual(input.anchor, {
    kind: "rect",
    x: 0.1,
    y: 0.1,
    w: 0.2,
    h: 0.2,
  });
  assert.equal(input.anchorLabel, "Area");
  assert.equal(input.mode, "question");
  assert.equal(get().composer, null);
  assert.equal(get().openThreadId, "new");
  assert.equal(listedThreads(get()).length, 1);
  assert.equal(drawnThreads(get(), null)[0].id, "new");
});

test("DG-229: a thread just posted is marked as posted here; opening a thread from the list clears the mark", async () => {
  const { controller, get } = setup([]);
  await settle();
  controller.startComposer({ kind: "slide", slideId: "s-open" }, "Slide");
  await controller.post({ body: "Too much text here.", mode: "comment" });
  assert.equal(get().openThreadId, "new");
  // The story editor leaves its view where the person posted (`useThreadPlace`).
  assert.equal(get().postedThreadId, "new");
  controller.closeThread();
  controller.openThread("new");
  assert.equal(get().openThreadId, "new");
  assert.equal(get().postedThreadId ?? null, null);
});

test("DG-208: a thread on an embedded figure is posted on the figure's asset and kept out of this asset's list", async () => {
  const { controller, get, calls } = setup([]);
  await settle();
  controller.startComposer(
    { kind: "rect", x: 0, y: 0, w: 1, h: 1 },
    "Diagram · Figure",
    { documentId: OTHER_DOC },
  );
  assert.equal(get().composer.documentId, OTHER_DOC);
  const view = await controller.post({
    body: "On the figure",
    mode: "comment",
  });
  assert.equal(view.thread.id, "new");
  const [, documentId] = calls.find((c) => c[0] === "create");
  assert.equal(documentId, OTHER_DOC);
  assert.equal(get().composer, null);
  // As a thread posted here: the panel opens it (numbered as on the figure's asset).
  assert.equal(get().openThreadId, "new", "the panel opens the new thread");
  assert.equal(get().view.status, "ready");
  assert.equal(get().view.data.thread.id, "new");
  assert.equal(get().focusedThreadId, "new");
  assert.deepEqual(get().elsewhere.new, { documentId: OTHER_DOC, number: 1 });
  assert.equal(listedThreads(get()).length, 0);
  assert.equal(drawnThreads(get(), null).length, 0);
  // A reply on it, and the poll's re-read, keep it out of this asset's list.
  assert.equal(await controller.reply({ body: "And more" }), true);
  await controller.refresh();
  await settle();
  assert.equal(get().threads.length, 0, "never joins this asset's list");
  assert.equal(get().openThreadId, "new");
  // The asset's own id, passed as a figure's, is this asset's composer.
  controller.startComposer({ kind: "rect", x: 0, y: 0, w: 1, h: 1 }, "Area", {
    documentId: DOC,
  });
  assert.equal(get().composer.documentId, undefined);
});

test("DG-208: a comment on unsaved text saves first, then posts; a failed save posts nothing", async () => {
  const { controller, get, calls } = setup([]);
  await settle();
  const order = [];
  let saves = true;
  const release = controller.beforePost(async () => {
    order.push("save");
    return saves;
  });
  const anchor = { kind: "text", blockId: "plan", quote: "two steps" };
  controller.startComposer(anchor, "Plan");
  const wrapped = calls.length;
  const view = await controller.post({ body: "Why two?", mode: "comment" });
  assert.equal(view.thread.id, "new");
  order.push(...calls.slice(wrapped).map((c) => c[0]));
  assert.deepEqual(order, ["save", "create"], "saved before it was sent");
  assert.equal(get().notice, null);
  // The save fails: nothing is sent, the composer stays, a sentence says why.
  saves = false;
  controller.startComposer(anchor, "Plan");
  const before = calls.filter((c) => c[0] === "create").length;
  assert.equal(await controller.post({ body: "Again", mode: "comment" }), null);
  assert.equal(calls.filter((c) => c[0] === "create").length, before);
  assert.notEqual(get().composer, null);
  assert.match(get().notice, /could not be saved/);
  assert.equal(get().busy, false);
  // A figure's thread (another asset) does not wait for this document's save.
  controller.startComposer({ kind: "rect", x: 0, y: 0, w: 1, h: 1 }, "Figure", {
    documentId: OTHER_DOC,
  });
  assert.notEqual(
    await controller.post({ body: "Fig", mode: "comment" }),
    null,
  );
  // Released: posting no longer saves.
  release();
  saves = false;
  controller.startComposer(anchor, "Plan");
  assert.notEqual(
    await controller.post({ body: "Free", mode: "comment" }),
    null,
  );
});

test("reply, resolve and reopen update the open thread and the list", async () => {
  const { controller, get } = setup([summary({ id: "a" })]);
  await settle();
  controller.openThread("a");
  await settle();
  assert.equal(await controller.reply({ body: "Yes, prod." }), true);
  assert.equal(get().view.data.entries.length, 2);
  assert.equal(get().threads[0].entryCount, 2);
  assert.equal(await controller.resolve(), true);
  assert.equal(get().view.data.thread.status, "resolved");
  // Resolved: off the Open list, under Resolved; its mark only shows under that filter.
  assert.equal(listedThreads(get()).length, 0);
  assert.equal(drawnThreads(get(), null).length, 0);
  controller.setFilter({ status: "resolved" });
  assert.equal(listedThreads(get()).length, 1);
  assert.equal(drawnThreads(get(), null)[0].status, "resolved");
  assert.equal(await controller.reopen(), true);
  assert.equal(get().threads[0].status, "open");
});

test("a refused command keeps the cache and shows the reason; a conflict reloads", async () => {
  const { controller, get, state, calls } = setup([summary({ id: "a" })]);
  await settle();
  controller.openThread("a");
  await settle();
  state.refuse = { resolve: "conflict" };
  const before = calls.length;
  assert.equal(await controller.resolve(), false);
  assert.equal(get().threads[0].status, "open");
  assert.match(get().notice, /changed this thread/);
  await settle();
  assert.ok(calls.slice(before).some((c) => c[0] === "list"));
  controller.dismissNotice();
  assert.equal(get().notice, null);
});

test("an orphaned thread is listed apart and re-attached to the element picked", async () => {
  const { controller, get, calls } = setup(
    [
      summary({
        id: "o",
        orphaned: true,
        anchor: { kind: "element", elementId: "gone" },
      }),
    ],
    { moderate: true },
  );
  await settle();
  assert.equal(orphanedList(get()).length, 1);
  assert.equal(listedThreads(get()).length, 0);
  assert.equal(drawnThreads(get(), null).length, 0);
  controller.startReattach("o");
  assert.equal(get().reattaching, "o");
  assert.equal(
    await controller.reattach({ kind: "element", elementId: "db" }, "Database"),
    true,
  );
  assert.equal(get().reattaching, null);
  assert.deepEqual(calls.find((c) => c[0] === "reattach").slice(1), [
    "o",
    { kind: "element", elementId: "db" },
    "Database",
  ]);
  assert.equal(orphanedList(get()).length, 0);
  assert.equal(listedThreads(get()).length, 1);
});

test("an answer for an earlier asset is dropped after the page moves on", async () => {
  const { controller, get } = setup([summary({ id: "a" })]);
  controller.bind({
    documentId: OTHER_DOC,
    subjectId: BEN,
    moderate: false,
    shownPublication: null,
    assetHash: `#m/doc/${OTHER_DOC}`,
  });
  await settle();
  assert.equal(get().host.documentId, OTHER_DOC);
  // The fake answers the same list for any id; the generation guard still keeps one answer.
  assert.equal(get().threads.length, 1);
  controller.unbind(DOC);
  assert.equal(
    get().host.documentId,
    OTHER_DOC,
    "unbinding another asset changes nothing",
  );
  controller.unbind(OTHER_DOC);
  assert.equal(get().host, null);
});

test("hover focus is one thread at a time", async () => {
  const { controller, get } = setup([summary({ id: "a" })]);
  await settle();
  controller.focus("a");
  assert.equal(get().focusedThreadId, "a");
  controller.focus(null);
  assert.equal(get().focusedThreadId, null);
});

test("a change of filter ends a hover's focus and keeps an open thread's", async () => {
  const { controller, get } = setup([
    summary({ id: "a" }),
    summary({ id: "b", status: "resolved" }),
  ]);
  await settle();
  controller.focus("a");
  controller.setFilter({ status: "resolved" });
  assert.equal(get().filter.status, "resolved");
  assert.equal(get().focusedThreadId, null);
  controller.openThread("b");
  await settle();
  controller.setFilter({ status: "all" });
  assert.equal(get().focusedThreadId, "b");
});

test("a cluster opens the list limited to its threads until Show all", async () => {
  const { controller, get } = setup([
    summary({ id: "a" }),
    summary({ id: "b" }),
    summary({ id: "c" }),
    summary({ id: "far" }),
  ]);
  await settle();
  controller.openThreads(["a", "b", "c"]);
  assert.equal(get().panelOpen, true);
  assert.equal(get().openThreadId, null);
  assert.deepEqual(
    listedThreads(get())
      .map((t) => t.id)
      .sort(),
    ["a", "b", "c"],
  );
  // A thread opened from the limited list goes back to it.
  controller.openThread("b");
  controller.closeThread();
  assert.equal(listedThreads(get()).length, 3);
  controller.showAll();
  assert.equal(listedThreads(get()).length, 4);
  // Closing the panel drops the limit too; one thread opens that thread.
  controller.openThreads(["a", "b"]);
  controller.closePanel();
  assert.equal(get().only, null);
  controller.openThreads(["c"]);
  assert.equal(get().openThreadId, "c");
  assert.equal(get().only, null);
});

test("DG-218: a catalog entry's host lists only that entry's threads and rebinds per entry", async () => {
  const onLambda = summary({
    id: "l",
    anchor: { kind: "entry", key: "lambda" },
    anchorLabel: "Lambda",
  });
  const onS3 = summary({
    id: "s",
    anchor: { kind: "entry", key: "s3" },
    anchorLabel: "S3",
    status: "resolved",
  });
  const fake = fakeClient([onLambda, onS3]);
  const controller = createCommentsController({
    client: () => fake.client,
    storage: () => memoryStorage(),
    cadence: fakeCadence(fakeTimers()),
  });
  const host = {
    documentId: DOC,
    subjectId: BEN,
    moderate: false,
    shownPublication: 1,
    assetHash: `#m/doc/${DOC}`,
  };
  controller.bind({ ...host, entryKey: "lambda" });
  await settle();
  const get = () => controller.store.get();
  assert.deepEqual(
    get().threads.map((t) => t.id),
    ["l"],
  );
  assert.equal(get().visible, true, "its entry has an open thread");
  controller.openThread("l");
  // Another entry of the same file: a fresh list of its own threads.
  controller.bind({ ...host, entryKey: "s3" });
  await settle();
  assert.deepEqual(
    get().threads.map((t) => t.id),
    ["s"],
  );
  assert.equal(
    get().openThreadId,
    null,
    "the open thread was the other entry's",
  );
  assert.equal(get().visible, false, "no open thread on this entry");
  assert.equal(
    fake.calls.filter(([name]) => name === "list").length,
    2,
    "read again for the new entry",
  );
  // A host without an entry key keeps every thread (a diagram's page).
  controller.bind({ ...host, documentId: OTHER_DOC });
  await settle();
  assert.deepEqual(
    get().threads.map((t) => t.id),
    ["l", "s"],
  );
});

const SUGGEST_SOURCE = [
  "# Regions {#regions}",
  "",
  "We serve four regions from one hub. The *main* office stays.",
  "",
].join("\n");

test("DG-209: Suggest is offered on plain words of the page's text only; a selection crossing markup offers Comment and Question", async () => {
  const { controller, get } = setup([]);
  await settle();
  // No text named by the page: no Suggest.
  controller.startComposer(
    { kind: "text", blockId: "regions", quote: "four regions" },
    "Regions",
  );
  assert.equal(get().composer.suggestable, undefined);

  const release = controller.suggestSource(() => SUGGEST_SOURCE);
  controller.startComposer(
    { kind: "text", blockId: "regions", quote: "four regions" },
    "Regions",
    { mode: "suggestion" },
  );
  assert.equal(get().composer.suggestable, true);
  assert.equal(get().composer.mode, "suggestion");

  // "The main office" crosses the italic markup: no Suggest, and a Suggest start is dropped.
  controller.startComposer(
    { kind: "text", blockId: "regions", quote: "The main office" },
    "Regions",
    { mode: "suggestion" },
  );
  assert.equal(get().composer.suggestable, undefined);
  assert.equal(get().composer.mode, undefined);
  assert.deepEqual(composerModes(get().composer.suggestable === true), [
    "comment",
    "question",
  ]);
  assert.deepEqual(composerModes(true), ["comment", "question", "suggestion"]);

  // An element anchor is never a suggestion.
  controller.startComposer({ kind: "element", elementId: "api" }, "API");
  assert.equal(get().composer.suggestable, undefined);

  release();
  controller.startComposer(
    { kind: "text", blockId: "regions", quote: "four regions" },
    "Regions",
  );
  assert.equal(get().composer.suggestable, undefined);
});

test("DG-209: Accept saves pending edits first, then tells the page; Reject sends its note", async () => {
  const patch = {
    blockId: "regions",
    quote: "four regions",
    replacement: "five regions",
  };
  const { controller, get, calls } = setup([
    summary({ id: "s", mode: "suggestion", patch }),
    summary({ id: "c" }),
  ]);
  await settle();
  const order = [];
  controller.beforePost(async () => {
    order.push("save");
    return true;
  });
  controller.onAccepted(() => order.push("accepted"));

  // A plain comment has no Accept.
  controller.openThread("c");
  await settle();
  assert.equal(await controller.accept(), false);
  assert.equal(await controller.reject(), false);

  controller.openThread("s");
  await settle();
  assert.equal(await controller.accept(), true);
  assert.deepEqual(order, ["save", "accepted"]);
  assert.ok(calls.some((c) => c[0] === "accept" && c[1] === "s"));
  assert.equal(get().view.data.thread.status, "resolved");

  // A failed save stops the Accept: nothing is sent.
  const failing = setup([summary({ id: "s", mode: "suggestion", patch })]);
  await settle();
  failing.controller.beforePost(async () => false);
  failing.controller.openThread("s");
  await settle();
  assert.equal(await failing.controller.accept(), false);
  assert.ok(!failing.calls.some((c) => c[0] === "accept"));
  assert.ok(failing.get().notice);

  const rejecting = setup([summary({ id: "s", mode: "suggestion", patch })]);
  await settle();
  rejecting.controller.openThread("s");
  await settle();
  assert.equal(await rejecting.controller.reject("Not now."), true);
  assert.deepEqual(
    rejecting.calls.find((c) => c[0] === "reject"),
    ["reject", "s", "Not now."],
  );
  assert.equal(rejecting.get().view.data.thread.status, "resolved");
});

test("DG-541: a new comment on an asset that may not be read any more says so and keeps the composer", async () => {
  const { controller, client, get } = setup([summary()]);
  await settle();
  const denied = "You no longer have access to this whiteboard.";
  controller.bind({ ...get().host, denied });
  const refuse = (code) => {
    client.create = async () => {
      throw Object.assign(new Error(code), { name: "CommentError", code });
    };
  };
  const anchor = { kind: "whiteboard", object: "n1" };
  controller.startComposer(anchor, "Latency budget");
  refuse("not-found");
  assert.equal(await controller.post({ body: "Why?", mode: "comment" }), null);
  assert.equal(get().notice, denied);
  assert.deepEqual(get().composer?.anchor, anchor);
  assert.equal(get().busy, false);
  // The craft review: the panel shows it as an alert and the composer posts nothing.
  assert.equal(accessLost(get()), true);
  // Any other refusal keeps its own sentence, and is no alert.
  refuse("session-read-only");
  assert.equal(await controller.post({ body: "Why?", mode: "comment" }), null);
  assert.match(get().notice, /read-only for a moment/);
  assert.equal(accessLost(get()), false);
  // A host without the sentence never reads as lost.
  assert.equal(
    accessLost({ notice: denied, host: { ...get().host, denied: undefined } }),
    false,
  );
});
