/**
 * DG-160: the reference picker's model. The tree groups the person's documents by folder and
 * the catalog as the side bar's catalog tree, leaving images out; a search goes
 * through the completion's candidates with a fake client; every embed form writes the
 * documented directive, quoted as the grammar reads it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const model = (
  await runnerImport(`${root}src/managed/reference-picker/model.ts`, {
    server: { fs: { strict: false } },
  })
).module;

const A = uuid(10);
const B = uuid(11);
const C = uuid(12);
const D = uuid(13);
const F1 = uuid(21);
const F2 = uuid(22);

const folder = (id, name, parentId = null) => ({
  id,
  parentId,
  name,
  accessMode: "inherited",
  ownerIds: [],
  policyRevision: "1",
});
const doc = (id, title, kind, folderId) => ({
  id,
  folderId,
  title,
  kind,
  visibility: "shared",
  ownerId: "me",
  headRevisionId: uuid(50),
  publicationId: null,
  lineage: null,
  deletedAt: null,
  version: "1",
});

test("my documents: folders nest, documents sort, images are left out", () => {
  const tree = model.mineTree(
    [folder(F1, "Deals"), folder(F2, "ACME", F1)],
    [
      doc(A, "Zeta diagram", "diagram", F2),
      doc(B, "Alpha doc", "doc", F2),
      doc(C, "Picture", "image", F2),
      doc(D, "Loose", "component", uuid(99)),
    ],
  );
  assert.equal(tree.length, 2, "one root folder and one loose document");
  const deals = tree[0];
  assert.equal(deals.label, "Deals");
  const acme = deals.children[0];
  assert.equal(acme.label, "ACME");
  assert.deepEqual(
    acme.children.map((n) => n.label),
    ["Alpha doc", "Zeta diagram"],
  );
  assert.equal(acme.children[0].pick.kind, "doc");
  assert.equal(tree[1].label, "Loose");
});

test("my documents: a document both lists hold is shown once", () => {
  // The dialog passes the private and the shared-draft lists together.
  const tree = model.mineTree(
    [folder(F1, "Deals")],
    [
      doc(A, "Halo check", "diagram", F1),
      doc(A, "Halo check", "diagram", F1),
      doc(D, "Loose", "component", uuid(99)),
      doc(D, "Loose", "component", uuid(99)),
    ],
  );
  assert.deepEqual(
    tree.map((n) => n.label),
    ["Deals", "Loose"],
  );
  assert.deepEqual(
    tree[0].children.map((n) => n.label),
    ["Halo check"],
  );
});

test("the dialog lists in pages the server accepts (owner report 2026-10-18)", async () => {
  const { MAX_PAGE_LIMIT } = await import("../../server/managed/cursors.mjs");
  assert.ok(
    Number.isInteger(model.PICKER_PAGE_LIMIT) &&
      model.PICKER_PAGE_LIMIT >= 1 &&
      model.PICKER_PAGE_LIMIT <= MAX_PAGE_LIMIT,
    `${model.PICKER_PAGE_LIMIT} > ${MAX_PAGE_LIMIT}`,
  );
});

test("the catalog groups by vendor and folder, without the icon vendor", () => {
  const catalog = model.catalogTree([
    { name: "aws/lambda", vendor: "aws", slug: "lambda", label: "Lambda" },
    {
      name: "northwind/parts/answers",
      vendor: "northwind",
      slug: "answers",
      label: "Answers",
    },
    { name: "lucide/zap", vendor: "lucide", slug: "zap", label: "Zap" },
  ]);
  assert.deepEqual(
    catalog.map((v) => v.label),
    ["aws", "northwind"],
  );
  assert.equal(catalog[0].children[0].pick.ref, "catalog/aws/lambda");
  assert.equal(catalog[1].children[0].label, "parts");
  assert.equal(
    catalog[1].children[0].children[0].pick.ref,
    "catalog/northwind/parts/answers",
  );
});

test("the catalog follows the side bar's catalog tree: its roots, names and folders", () => {
  // Owner report 2026-11-06: the picker's Catalog is the side bar's (`CatalogFolderTree`).
  const entries = [
    { name: "aws/lambda", vendor: "aws", slug: "lambda", label: "Lambda" },
    {
      name: "northwind/analytics/answers",
      vendor: "northwind",
      slug: "answers",
      label: "Answers",
      folder: "northwind/analytics",
    },
    {
      name: "northwind/analytics/sense",
      vendor: "northwind",
      slug: "sense",
      label: "Sense",
      folder: "northwind/analytics",
    },
    // A folder the layout does not know: the vendor holds the entry.
    {
      name: "northwind/gone/stitch",
      vendor: "northwind",
      slug: "stitch",
      label: "Stitch",
      folder: "northwind/gone",
    },
  ];
  const tree = model.catalogTree(entries, {
    folders: { "northwind/analytics": "Analytics", "northwind/empty": "Empty" },
    roots: [
      { id: "northwind" },
      { id: "third-party", label: "Third party", group: true },
    ],
    labels: { northwind: "Northwind" },
  });
  assert.deepEqual(
    tree.map((row) => [row.id, row.label]),
    [
      ["vendor:northwind", "Northwind"],
      ["catalog-group:third-party", "Third party"],
    ],
  );
  // An empty folder is left out; folders before the entries placed in the vendor itself.
  assert.deepEqual(
    tree[0].children.map((row) => row.id),
    ["catalog-folder:northwind/analytics", "catalog:northwind/gone/stitch"],
  );
  assert.deepEqual(
    tree[0].children[0].children.map((row) => row.pick.ref),
    [
      "catalog/northwind/analytics/answers",
      "catalog/northwind/analytics/sense",
    ],
  );
  assert.deepEqual(
    tree[1].children.map((row) => row.id),
    ["vendor:aws"],
  );
});

test("a search goes through the completion's candidates", async () => {
  const reads = {
    client: {
      searchDocuments: async () => ({
        items: [
          {
            id: A,
            title: "Hit",
            kind: "diagram",
            folderId: null,
            source: "head",
            titleMatch: true,
          },
        ],
        nextCursor: null,
      }),
      listDocuments: async () => ({ items: [], nextCursor: null }),
      listLibrary: async () => ({ items: [], nextCursor: null }),
    },
    catalog: () => [{ name: "aws/lambda", label: "Lambda", vendor: "aws" }],
  };
  const found = await model.searchPicks(
    reads,
    "any",
    "hit",
    new AbortController().signal,
  );
  assert.ok(found.some((p) => p.source === "ws" && p.documentId === A));
  const onlyCatalog = await model.searchPicks(
    reads,
    "catalog",
    "lam",
    new AbortController().signal,
  );
  assert.deepEqual(
    onlyCatalog.map((p) => p.source),
    ["catalog"],
  );
});

test("DG-256: the Products filter offers product files only, never the catalog", async () => {
  const hit = (id, title, kind) => ({
    id,
    title,
    kind,
    folderId: null,
    source: "head",
    titleMatch: true,
  });
  const reads = {
    client: {
      searchDocuments: async () => ({
        items: [hit(A, "Cloud map", "diagram"), hit(B, "Cloud", "product")],
        nextCursor: null,
      }),
      listDocuments: async () => ({ items: [], nextCursor: null }),
      listLibrary: async () => ({ items: [], nextCursor: null }),
    },
    catalog: () => [
      { name: "northwind/cloud", label: "Cloud", vendor: "northwind" },
    ],
  };
  assert.equal(model.wantOf("product"), "product");
  const products = await model.searchPicks(
    reads,
    "product",
    "cloud",
    new AbortController().signal,
  );
  assert.deepEqual(
    products.map((p) => [p.source, p.documentId, p.kind]),
    [["ws", B, "product"]],
  );
});

test("every form writes its directive, quoted as the grammar reads it", () => {
  const diagram = { source: "ws", documentId: A, title: "T", kind: "diagram" };
  const line = (form) => model.directiveLine(model.directiveFor(diagram, form));
  assert.equal(
    line({ form: "figure", lens: "technical" }),
    `::diagram{ref="ws/${A}"}`,
  );
  assert.equal(
    line({ form: "figure", lens: "visual", caption: 'Say "hi"' }),
    `::diagram{ref="ws/${A}" lens="visual" caption="Say &#x22;hi&#x22;"}`,
  );
  assert.equal(line({ form: "story" }), `::story{ref="ws/${A}"}`);
  assert.equal(
    line({ form: "story", step: "st-ab1" }),
    `::story{ref="ws/${A}" step="st-ab1"}`,
  );
  assert.equal(
    line({ form: "element", node: "api" }),
    `::element{ref="ws/${A}" node="api"}`,
  );
  const document = { source: "ws", documentId: B, title: "D", kind: "doc" };
  assert.deepEqual(model.formsFor(document), ["include"]);
  assert.equal(
    model.directiveLine(
      model.directiveFor(document, { form: "include", section: "s-1" }),
    ),
    `::include{ref="ws/${B}" section="s-1"}`,
  );
  const entry = {
    source: "catalog",
    ref: "catalog/aws/lambda",
    title: "Lambda",
    name: "aws/lambda",
  };
  assert.deepEqual(model.formsFor(entry), ["catalog"]);
  assert.equal(
    model.directiveLine(model.directiveFor(entry, { form: "catalog" })),
    '::catalog{ref="catalog/aws/lambda"}',
  );
});

// ---------------------------------------------------------------------------
// Production loading fault (UI/UX review 2026-10-24, [70] and [103]): the dialog stayed on
// "Loading what you have…" while the full lists loaded page by page. Recent items show at
// once; a list the picker reads itself shows as soon as it answers, and one that has not
// finished 8 seconds after the load started fails on its own, with Retry for it. Since the owner
// report 2026-11-06 the picker shows the side bar's areas (`picker-tree.ts`), which load as the
// side bar's do; only a picker locked to a folder (DG-260) still reads its own list.
// ---------------------------------------------------------------------------

/** Timers the test moves by hand: `advance` fires every timer that is due. */
function fakeTimers() {
  let now = 0;
  let next = 1;
  const due = new Map();
  return {
    set(fn, ms) {
      const id = next++;
      due.set(id, { at: now + ms, fn });
      return id;
    },
    clear(id) {
      due.delete(id);
    },
    async advance(ms) {
      now += ms;
      for (const [id, timer] of [...due])
        if (timer.at <= now) {
          due.delete(id);
          timer.fn();
        }
      await settle();
    },
    get pending() {
      return due.size;
    },
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A client whose every read waits until `answer(name)` (or `answer()` for all); the calls (name
 * and signal) are kept. `pages` gives a read more than one page.
 */
function heldReads(answers) {
  const waiting = [];
  const calls = [];
  const held = (name, options = {}) => {
    calls.push({ name, signal: options.signal, cursor: options.cursor });
    return new Promise((resolve) =>
      waiting.push({
        name,
        resolve: () => {
          const answer = answers[name];
          resolve(typeof answer === "function" ? answer(options) : answer);
        },
      }),
    );
  };
  return {
    reads: {
      client: {
        listFolders: (options) => held("folders", options),
        listDocuments: (options) =>
          held(options.view === "mine" ? "mine" : "drafts", options),
      },
      catalog: (signal) => held("catalog", { signal }),
    },
    calls,
    answer(name) {
      for (const item of waiting.filter(
        (one) => name === undefined || one.name === name,
      )) {
        waiting.splice(waiting.indexOf(item), 1);
        item.resolve();
      }
    },
  };
}

const ANSWERS = {
  folders: { items: [folder(F1, "Deals")], nextCursor: null },
  mine: { items: [doc(A, "Halo check", "diagram", F1)], nextCursor: null },
  drafts: { items: [doc(B, "Shared draft", "doc", F1)], nextCursor: null },
};

/** A picker locked to the Deals folder (DG-260), the one that reads its own list. */
const LOCKED = {
  kinds: ["diagram", "doc"],
  scope: { folderId: F1, label: "Project folder" },
};

/** A load whose every list change is applied to `lists`, as the dialog does. */
function startLoad(reads, signal, options = {}) {
  const state = {
    lists: model.pickerListsLoading(options.lists, options.from),
    changes: 0,
  };
  state.done = model.loadPickerLists(
    reads,
    signal,
    (id, list) => {
      state.lists = { ...state.lists, [id]: list };
      state.changes += 1;
    },
    { choose: LOCKED, ...options },
  );
  return state;
}

const ids = (sections) => sections.map((section) => section.id);
const statuses = (lists) =>
  Object.fromEntries(
    Object.entries(lists).map(([id, list]) => [id, list.status]),
  );

const RECENT = [
  { id: C, kind: "diagram", openedAt: 3, title: "Opened last" },
  { id: D, kind: "doc", openedAt: 2, title: "Opened before" },
  { id: uuid(14), kind: "image", openedAt: 1, title: "A picture" },
  { id: uuid(15), kind: "diagram", openedAt: 0 },
];

test("recent items show at once, first; the locked folder's list shows as soon as it answers", async () => {
  const timers = fakeTimers();
  const held = heldReads(ANSWERS);
  const load = startLoad(held.reads, new AbortController().signal, { timers });
  await settle();
  const recent = model.recentSection(RECENT, null);
  assert.deepEqual(statuses(load.lists), { mine: "loading" });
  const loading = model.pickerSections(recent, load.lists);
  assert.deepEqual(ids(loading), ["recent"]);
  assert.deepEqual(
    loading[0].nodes.map((node) => node.label),
    ["Opened last", "Opened before"],
    "newest first; images and recents without a known title are left out",
  );
  assert.deepEqual(loading[0].nodes[0].pick, {
    source: "ws",
    documentId: C,
    title: "Opened last",
    kind: "diagram",
  });
  held.answer("folders");
  await settle();
  held.answer();
  await load.done;
  const shown = model.pickerSections(recent, load.lists);
  assert.deepEqual(ids(shown), ["recent", "mine"]);
  assert.equal(shown[1].label, "Project folder");
  assert.deepEqual(
    shown[1].nodes.map((node) => node.label),
    ["Halo check", "Shared draft"],
  );
  assert.ok(
    !held.calls.some((call) => call.name === "catalog"),
    "a locked picker reads no catalog",
  );
  assert.equal(timers.pending, 0, "the settled load left no timer");
});

test("an unlocked picker reads no list itself: the side bar's areas stand for them", async () => {
  assert.deepEqual([...model.PICKER_LISTS], ["mine"]);
  const held = heldReads(ANSWERS);
  const load = startLoad(held.reads, new AbortController().signal, {
    lists: [],
  });
  await load.done;
  assert.equal(held.calls.length, 0);
  assert.equal(load.changes, 0);
});

test("the recent section leaves out the document being edited, and is absent when empty", () => {
  assert.deepEqual(
    model.recentSection(RECENT, C).nodes.map((node) => node.label),
    ["Opened before"],
  );
  assert.deepEqual(
    ids(
      model.pickerSections(
        model.recentSection([], null),
        model.pickerListsLoading(),
      ),
    ),
    [],
  );
});

test("a list not finished 8 seconds after the load started fails on its own", async () => {
  const timers = fakeTimers();
  // The folders have a second page; it never answers.
  const held = heldReads({
    ...ANSWERS,
    folders: ({ cursor }) =>
      cursor
        ? new Promise(() => {})
        : { items: [folder(F1, "Deals")], nextCursor: "2" },
  });
  const load = startLoad(held.reads, new AbortController().signal, { timers });
  await settle();
  assert.equal(model.PICKER_LOAD_TIMEOUT_MS, 8000);
  await timers.advance(5000);
  // The first folder page answers at 5 seconds; the second is asked and never answers.
  held.answer("folders");
  await settle();
  assert.ok(
    held.calls.some((call) => call.name === "folders" && call.cursor === "2"),
    "the second page was asked",
  );
  await timers.advance(2999);
  assert.deepEqual(statuses(load.lists), { mine: "loading" });
  // 8 seconds from the load's start, not from the second page's request.
  await timers.advance(1);
  assert.deepEqual(statuses(load.lists), { mine: "failed" });
  await load.done;
  assert.deepEqual(model.failedPickerLists(load.lists), ["mine"]);
  assert.deepEqual(
    ids(model.pickerSections(model.recentSection(RECENT, null), load.lists)),
    ["recent"],
    "the recent items stay",
  );
  assert.ok(
    held.calls.every((call) => call.signal?.aborted),
    "the list's reads are aborted",
  );
  assert.equal(timers.pending, 0, "the failed load left no timer");
});

test("the failure names the list that did not answer", () => {
  assert.equal(
    model.pickerFailedDetail(["mine"]),
    "My documents did not answer in time.",
  );
});

test("Retry asks again for the list that failed", async () => {
  const timers = fakeTimers();
  const held = heldReads(ANSWERS);
  const first = startLoad(held.reads, new AbortController().signal, { timers });
  await settle();
  await timers.advance(8000);
  await first.done;
  assert.deepEqual(model.failedPickerLists(first.lists), ["mine"]);
  const before = held.calls.length;
  const again = startLoad(held.reads, new AbortController().signal, {
    timers,
    lists: model.failedPickerLists(first.lists),
    from: first.lists,
  });
  assert.deepEqual(statuses(again.lists), { mine: "loading" });
  await settle();
  assert.deepEqual(
    held.calls.slice(before).map((call) => call.name),
    ["folders"],
    "the list is asked again from its first read",
  );
  held.answer("folders");
  await settle();
  held.answer();
  await again.done;
  assert.deepEqual(statuses(again.lists), { mine: "ready" });
  assert.equal(timers.pending, 0);
});

test("an aborted load clears its timer, aborts every read, and ignores late answers", async () => {
  const timers = fakeTimers();
  const held = heldReads(ANSWERS);
  const controller = new AbortController();
  const load = startLoad(held.reads, controller.signal, { timers });
  await settle();
  assert.equal(timers.pending, 1, "one deadline while the list loads");
  controller.abort();
  await load.done;
  assert.equal(timers.pending, 0, "the aborted load left no timer");
  assert.ok(held.calls.length > 0);
  assert.ok(
    held.calls.every((call) => call.signal?.aborted),
    "every read was given the aborted signal",
  );
  held.answer();
  await timers.advance(8000);
  assert.equal(load.changes, 0, "late answers and the deadline change nothing");
  // A load started on an already aborted signal asks nothing and sets no timer.
  const gone = startLoad(held.reads, controller.signal, { timers });
  await gone.done;
  assert.equal(timers.pending, 0);
  assert.equal(gone.changes, 0);
});

test("repeated retries never pile up timers", async () => {
  const timers = fakeTimers();
  const held = heldReads(ANSWERS);
  let lists = model.pickerListsLoading();
  for (let round = 0; round < 3; round++) {
    const load = startLoad(held.reads, new AbortController().signal, {
      timers,
      lists: model.PICKER_LISTS.filter((id) => lists[id].status !== "ready"),
      from: lists,
    });
    await settle();
    assert.equal(timers.pending, 1);
    await timers.advance(8000);
    await load.done;
    lists = load.lists;
    assert.equal(timers.pending, 0);
  }
  assert.deepEqual(model.failedPickerLists(lists), ["mine"]);
});

test("a recent title is asked once per pickable item, with the dialog's signal; a gone one leaves Recent and is not asked again", async () => {
  // The recent store and the document read are the app's own, over a fake client.
  globalThis.window ??= {
    location: { hash: "", pathname: "/", search: "", origin: "http://x" },
    addEventListener() {},
    removeEventListener() {},
  };
  const ui = (
    await runnerImport(
      `${root}/scripts/tests/helpers/managed-landing-entry.ts`,
      {
        root,
        configFile: false,
        logLevel: "error",
      },
    )
  ).module;
  const gone = uuid(16);
  const kept = uuid(17);
  const picture = uuid(18);
  const self = uuid(19);
  ui.recent.recentManagedStore.set({
    items: [
      { id: gone, kind: "diagram", openedAt: 5 },
      { id: kept, kind: "doc", openedAt: 4 },
      { id: picture, kind: "image", openedAt: 3 },
      { id: self, kind: "diagram", openedAt: 2 },
      { id: C, kind: "diagram", openedAt: 1, title: "Known" },
    ],
  });
  const asked = [];
  const client = {
    async getDocument(id, signal) {
      asked.push({ id, signal });
      if (id === gone) throw new ui.ManagedApiError(404, "not-found", "Gone.");
      return { value: { ...doc(id, "Kept title", "doc", F1) }, etag: '"1"' };
    },
    async getPublishedDocument() {
      throw new ui.ManagedApiError(404, "not-found", "Gone.");
    },
  };
  const read = (id, signal) =>
    ui.pictures.readManagedDocument(id, signal, client);
  const opening = () => {
    const controller = new AbortController();
    const set = new Set();
    model.askRecentTitles(ui.recent.recentManagedStore.get().items, {
      selfId: self,
      asked: set,
      signal: controller.signal,
      read,
    });
    return controller;
  };
  const first = opening();
  await settle();
  assert.deepEqual(
    asked.map((call) => call.id),
    [gone, kept],
    "only untitled pickable recents other than the edited document are asked",
  );
  assert.ok(asked.every((call) => call.signal === first.signal));
  const items = ui.recent.recentManagedStore.get().items;
  assert.equal(
    items.some((item) => item.id === gone),
    false,
    "the gone document left Recent",
  );
  assert.equal(items.find((item) => item.id === kept)?.title, "Kept title");
  // The next opening asks nothing: the gone one is forgotten, the other has its title.
  opening();
  await settle();
  assert.deepEqual(
    asked.map((call) => call.id),
    [gone, kept],
    "a gone recent is asked once",
  );
  ui.recent.recentManagedStore.set({ items: [] });
});

test("Story and Project filters retain the selected kind and omit unrelated candidates", async () => {
  for (const kind of ["story", "project"]) {
    const reads = {
      client: {
        searchDocuments: async () => {
          return {
            items: [
              { id: A, title: "Target", kind },
              { id: B, title: "Other", kind: "diagram" },
            ],
            nextCursor: null,
          };
        },
        listDocuments: async () => ({ items: [], nextCursor: null }),
        listLibrary: async () => ({ items: [], nextCursor: null }),
      },
      catalog: () => [],
    };
    const found = await model.searchPicks(
      reads,
      kind,
      "Target",
      new AbortController().signal,
    );
    assert.deepEqual(
      found.map((item) => item.kind),
      [kind],
    );
  }
});
