/**
 * DG-487: the recent list the server keeps (`GET /me/recent`). The strict guard of one row and
 * of a page, the client call (query, cursor envelope, malformed answers refused), the store
 * (rows mapped, a failed read keeps the list, an older answer dropped, an account change starts
 * over) and what must invalidate it: a rename, a delete and a visit. React runs in jsdom; no
 * browser, no server.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import {
  CSRF,
  SUBJECT,
  documentBody,
  errorBody,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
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

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/managed-recent-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const row = (over = {}) => ({
  documentId: uuid(),
  kind: "diagram",
  title: "Payments platform",
  folderId: uuid(),
  place: "Personal",
  lastAction: "opened",
  at: "2026-11-30T10:00:00.000Z",
  unseen: false,
  unpublishedChanges: false,
  changedSinceVisit: false,
  ...over,
});
const page = (items, nextCursor = null) => ({ items, nextCursor });
const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0));
  });

// ── The guard ───────────────────────────────────────────────────────────────────────────

test("a recent row is read strictly: the contract's fields, nothing else, owner only when present", () => {
  const owner = { id: uuid(), displayName: "Bea Author" };
  const good = row({ lastAction: "assistant-edited", unseen: true, owner });
  assert.deepEqual(ui.parseRecentWorkItem(good), good);
  const mine = row();
  assert.equal("owner" in ui.parseRecentWorkItem(mine), false);
  // The server's own forms: a folder the person may not read, a place that reads as empty.
  const hidden = row({
    folderId: null,
    place: "",
    title: "Published document",
  });
  assert.deepEqual(ui.parseRecentWorkItem(hidden), hidden);

  const bad = [
    { ...row(), extra: 1 },
    { ...row(), documentId: "not-a-uuid" },
    { ...row(), kind: "spreadsheet" },
    { ...row(), title: "" },
    { ...row(), lastAction: "viewed" },
    { ...row(), folderId: "not-a-uuid" },
    { ...row(), at: "yesterday" },
    { ...row(), unseen: "yes" },
    { ...row(), unpublishedChanges: 0 },
    { ...row(), changedSinceVisit: null },
    { ...row(), place: 7 },
    { ...row(), owner: { id: uuid() } },
    null,
    "row",
  ];
  for (const value of bad)
    assert.throws(() => ui.parseRecentWorkItem(value), JSON.stringify(value));
  for (const key of Object.keys(row())) {
    const { [key]: _gone, ...without } = row();
    assert.throws(() => ui.parseRecentWorkItem(without), `missing ${key}`);
  }
});

test("a recent page is {items, nextCursor}: a malformed row, cursor or envelope refuses the whole page", () => {
  const ok = page([row(), row()], "next");
  assert.deepEqual(ui.parseRecentWork(ok), ok);
  assert.deepEqual(ui.parseRecentWork(page([])), page([]));
  for (const value of [
    { items: [row()] },
    { ...page([row()]), more: true },
    page("rows"),
    page([row(), { ...row(), kind: "x" }]),
    page([row()], 5),
    page([row()], ""),
    page(Array.from({ length: 51 }, () => row())),
    [],
  ])
    assert.throws(() => ui.parseRecentWork(value), JSON.stringify(value));
});

// ── The client call ─────────────────────────────────────────────────────────────────────

test("listRecent sends limit, kind, by and cursor, and refuses a malformed answer", async () => {
  const answers = [
    respond(200, page([row()], "c2")),
    respond(200, page([row()])),
    respond(200, { items: [{ ...row(), kind: "nope" }], nextCursor: null }),
    respond(401, errorBody("unauthenticated")),
  ];
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/me/recent?limit=9": () => answers.shift(),
    "GET /api/v1/me/recent?kind=doc&by=assistant&cursor=c2&limit=5": () =>
      answers.shift(),
    "GET /api/v1/me/recent": () => answers.shift(),
  });
  const client = ui.createManagedClient(fetcher);
  const first = await client.listRecent({ limit: 9 });
  assert.equal(first.items.length, 1);
  assert.equal(first.nextCursor, "c2");
  await client.listRecent({
    kind: "doc",
    by: "assistant",
    cursor: "c2",
    limit: 5,
  });
  await assert.rejects(client.listRecent(), { code: "invalid-response" });
  await assert.rejects(client.listRecent(), { status: 401 });
  assert.deepEqual(
    calls.filter((c) => c.key.startsWith("GET /api/v1")).map((c) => c.key),
    [
      "GET /api/v1/me/recent?limit=9",
      "GET /api/v1/me/recent?kind=doc&by=assistant&cursor=c2&limit=5",
      "GET /api/v1/me/recent",
      "GET /api/v1/me/recent",
    ],
  );
});

// ── The store ───────────────────────────────────────────────────────────────────────────

/** A client whose recent read answers from a queue and counts its calls. */
function fakeRecent(answers) {
  const calls = [];
  return {
    calls,
    async listRecent(options) {
      calls.push(options);
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next() : next;
    },
  };
}

function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() => reactRoot.render(element));
  return () => {
    act(() => reactRoot.unmount());
    host.remove();
  };
}

/** A screen that shows the list, as Home does. */
function Probe() {
  const { items, status } = ui.useRecentState();
  return h(
    "ul",
    { "data-status": status },
    items.map((item) => h("li", { key: item.id }, item.title)),
  );
}
/** Run something that changes the store inside act, as the browser's event would. */
const inAct = async (fn) => {
  let result;
  await act(async () => {
    result = await fn();
    for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0));
  });
  return result;
};
const invalidate = async () => {
  await act(async () => {
    ui.invalidateRecent();
  });
  await settle();
};
const shownTitles = () =>
  [...document.querySelectorAll("li")].map((li) => li.textContent);

test("a screen showing the list reads it from the server, newest first, as items with a time", async () => {
  ui.resetRecent();
  const [a, b] = [row({ title: "A" }), row({ title: "B", kind: "doc" })];
  const client = fakeRecent([page([a, b])]);
  ui.configureManaged({ client });
  const unmount = mount(h(Probe));
  await settle();
  assert.deepEqual(shownTitles(), ["A", "B"]);
  assert.deepEqual(client.calls, [{ limit: ui.RECENT_LIMIT }]);
  const [first] = ui.recentStore.get().items;
  assert.equal(first.id, a.documentId);
  assert.equal(first.openedAt, Date.parse(a.at));
  assert.equal(first.place, "Personal");
  assert.equal(document.querySelector("ul").dataset.status, "ready");
  unmount();
});

test("a failed read keeps the list it had and the next screen reads again", async () => {
  ui.resetRecent();
  const client = fakeRecent([
    page([row({ title: "Kept" })]),
    new ui.ManagedApiError(503, "service-unavailable", "Later."),
    page([row({ title: "Back" })]),
  ]);
  ui.configureManaged({ client });
  const unmount = mount(h(Probe));
  await settle();
  assert.deepEqual(shownTitles(), ["Kept"]);
  await invalidate();
  assert.deepEqual(shownTitles(), ["Kept"], "the outage keeps the list");
  assert.equal(ui.recentStore.get().status, "error");
  assert.equal(ui.recentStore.get().stale, true);
  unmount();
  const again = mount(h(Probe));
  await settle();
  assert.deepEqual(shownTitles(), ["Back"]);
  assert.equal(client.calls.length, 3);
  again();
});

test("a malformed answer from the server is a failed read: nothing of it is shown", async () => {
  ui.resetRecent();
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`GET /api/v1/me/recent?limit=${ui.RECENT_LIMIT}`]: () =>
      respond(200, page([{ ...row(), kind: "nope" }])),
  });
  await ui.loadRecent(ui.createManagedClient(fetcher));
  assert.equal(ui.recentStore.get().status, "error");
  assert.deepEqual(ui.recentStore.get().items, []);
});

test("an answer to an older read never replaces a newer one", async () => {
  ui.resetRecent();
  let release;
  const slow = new Promise((resolve) => (release = resolve));
  const client = fakeRecent([() => slow, page([row({ title: "Newer" })])]);
  ui.configureManaged({ client });
  const unmount = mount(h(Probe));
  await settle();
  await invalidate();
  assert.deepEqual(shownTitles(), ["Newer"]);
  await inAct(() => release(page([row({ title: "Older" })])));
  await settle();
  assert.deepEqual(shownTitles(), ["Newer"]);
  unmount();
});

test("with no screen showing the list, an invalidation reads nothing; the next screen does", async () => {
  ui.resetRecent();
  const client = fakeRecent([page([row({ title: "Fresh" })])]);
  ui.configureManaged({ client });
  await invalidate();
  assert.equal(client.calls.length, 0);
  const unmount = mount(h(Probe));
  await settle();
  assert.deepEqual(shownTitles(), ["Fresh"]);
  unmount();
});

test("another account signing in starts over: nothing of the previous list stays", async () => {
  ui.resetRecent();
  const client = fakeRecent([
    page([row({ title: "Mine" })]),
    page([row({ title: "Theirs" })]),
  ]);
  ui.configureManaged({ client });
  const unmount = mount(h(Probe));
  await settle();
  await inAct(() => ui.setStorageAccount({ tenantId: uuid(), id: uuid() }));
  await settle();
  assert.deepEqual(shownTitles(), ["Theirs"]);
  await inAct(() => ui.setStorageAccount(null));
  await settle();
  assert.deepEqual(ui.recentStore.get().items, []);
  unmount();
});

// ── What invalidates it ─────────────────────────────────────────────────────────────────

test("a rename reads the list again, so the new title shows without a local patch", async () => {
  ui.resetRecent();
  const doc = documentBody({ title: "Old name" });
  const client = fakeRecent([
    page([row({ documentId: doc.id, title: "Old name" })]),
    page([row({ documentId: doc.id, title: "New name" })]),
  ]);
  ui.configureManaged({ client });
  const unmount = mount(h(Probe));
  await settle();
  assert.deepEqual(shownTitles(), ["Old name"]);
  await act(async () => {
    ui.applyManagedDocumentRename({ ...doc, title: "New name" }, '"2"');
  });
  await settle();
  assert.deepEqual(shownTitles(), ["New name"]);
  assert.equal(client.calls.length, 2);
  unmount();
});

test("a delete drops the document from the shown list at once and reads the list again", async () => {
  ui.resetRecent();
  const [keep, gone] = [uuid(), uuid()];
  const folderId = uuid();
  const client = {
    ...fakeRecent([
      page([
        row({ documentId: keep, title: "Keep" }),
        row({ documentId: gone, title: "Gone" }),
      ]),
      page([row({ documentId: keep, title: "Keep" })]),
    ]),
    deleteDocument: async () => {},
  };
  ui.configureManaged({ client });
  const unmount = mount(h(Probe));
  await settle();
  assert.deepEqual(shownTitles(), ["Keep", "Gone"]);
  const deleted = await inAct(() =>
    ui.deleteManagedDocument({
      id: gone,
      title: "Gone",
      folderId,
      etag: '"1"',
    }),
  );
  assert.equal(deleted, true);
  assert.deepEqual(
    ui.recentStore.get().items.map((item) => item.id),
    [keep],
    "gone before the read answers",
  );
  await settle();
  assert.equal(client.calls.length, 2, "the list was read again");
  unmount();
});

test("a refused delete leaves the list and reads nothing", async () => {
  ui.resetRecent();
  const id = uuid();
  const client = {
    ...fakeRecent([page([row({ documentId: id })])]),
    deleteDocument: async () => {
      throw new ui.ManagedApiError(412, "precondition-failed", "Changed.");
    },
  };
  ui.configureManaged({ client });
  const unmount = mount(h(Probe));
  await settle();
  assert.equal(
    await ui.deleteManagedDocument({
      id,
      title: "T",
      folderId: uuid(),
      etag: '"1"',
    }),
    false,
  );
  await settle();
  assert.equal(ui.recentStore.get().items.length, 1);
  assert.equal(client.calls.length, 1);
  unmount();
});

test("a recorded visit reads the list again; a failed visit does not", async () => {
  ui.resetRecent();
  let doc = uuid();
  const visits = [
    { first: false, changes: [] },
    new ui.ManagedApiError(500, "internal", "Failed."),
  ];
  const visitClient = {
    visitDocument: async () => {
      const next = visits.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const client = fakeRecent([
    page([]),
    page([row({ documentId: doc, title: "Just opened" })]),
  ]);
  ui.configureManaged({ client });
  const unmount = mount(h(Probe));
  await settle();
  assert.deepEqual(shownTitles(), []);
  const controller = ui.createReaderVisits(() => visitClient);
  const visit = (revisionId) => ({
    documentId: doc,
    revisionId,
    publicationId: null,
  });
  await inAct(() => controller.show(visit(uuid())));
  await settle();
  assert.deepEqual(shownTitles(), ["Just opened"]);
  assert.equal(client.calls.length, 2);
  controller.leave();
  doc = uuid();
  await inAct(() => controller.show(visit(uuid())));
  await settle();
  assert.equal(client.calls.length, 2, "the failed visit read nothing");
  unmount();
});

test("the browser's own recent value is gone at the next sign-in", () => {
  const key = `atlas.managed.recent.v1:${uuid()}:${SUBJECT}`;
  localStorage.setItem(key, JSON.stringify([{ id: uuid() }]));
  ui.setStorageAccount(null);
  ui.setStorageAccount({ tenantId: uuid(), id: SUBJECT });
  assert.equal(localStorage.getItem(key), null);
  ui.setStorageAccount(null);
});
