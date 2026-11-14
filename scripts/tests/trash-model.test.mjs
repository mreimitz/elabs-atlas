import assert from "node:assert/strict";
import { test } from "node:test";
import { runnerImport } from "vite";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createPager } = await load("src/managed/pager.ts");
const { abortTrashSearch, searchTrashPages, trashItems } = await load(
  "src/managed/trash-model.ts",
);
const { destinationOptions } = await load("src/managed/move-destinations.ts");
const item = (id, title, deletedAt, extra = {}) => ({
  id,
  title,
  kind: "doc",
  folderId: "folder-a",
  deletedAt,
  owner: { id: "owner-a", displayName: "Bea Author" },
  ...extra,
});
const folders = [
  { id: "root", parentId: null, name: "Personal" },
  { id: "folder-a", parentId: "root", name: "Credit check" },
];
const filters = { query: "", owner: "", kind: "all", sort: "newest" };

test("Trash search follows authorized pages beyond the first50 and sorts actual deletion time", async () => {
  const first = Array.from({ length: 50 }, (_, index) =>
    item(`${index}`, `Old ${index}`, "2026-01-01T00:00:00Z"),
  );
  const expected = item(
    "target",
    "Enterprise solution",
    "2026-11-13T12:00:00Z",
  );
  const calls = [];
  const pager = createPager(async (cursor) => {
    calls.push(cursor);
    return cursor === null
      ? { items: first, nextCursor: "next" }
      : { items: [expected], nextCursor: null };
  });
  await pager.load();
  assert.equal(
    await searchTrashPages(pager, new AbortController().signal),
    true,
  );
  assert.deepEqual(calls, [null, "next"]);
  assert.deepEqual(
    trashItems(
      pager.store.get().items,
      { ...filters, query: "Enterprise" },
      folders,
    ),
    [expected],
  );
  assert.equal(
    trashItems(pager.store.get().items, filters, folders)[0].id,
    "target",
  );
});

test("Trash search cap remains incomplete and can continue; cancel never issues another page", async () => {
  let page = 0;
  const pager = createPager(async () => ({
    items: [item(`${page++}`, "Asset", "2026-01-01T00:00:00Z")],
    nextCursor: page < 4 ? `${page}` : null,
  }));
  await pager.load();
  assert.equal(
    await searchTrashPages(pager, new AbortController().signal, 1),
    false,
  );
  assert.equal(page, 2);
  const controller = new AbortController();
  controller.abort();
  assert.equal(await searchTrashPages(pager, controller.signal), false);
  assert.equal(page, 2);
  assert.equal(
    await searchTrashPages(pager, new AbortController().signal),
    true,
  );
  assert.equal(page, 4);
});

test("Trash query matches authorized original location; kind and owner filters combine", () => {
  const doc = item("doc", "Solution", "2026-11-13T12:00:00Z");
  const image = item("image", "Logo", "2026-11-12T12:00:00Z", {
    kind: "image",
  });
  assert.deepEqual(
    trashItems(
      [doc, image],
      { ...filters, query: "Personal / Credit", kind: "doc", owner: "bea" },
      folders,
    ),
    [doc],
  );
  assert.deepEqual(
    trashItems([doc], { ...filters, query: "hidden-parent" }, folders),
    [],
  );
});

test("Move destinations with duplicate names carry distinguishable authorized paths", () => {
  const a = { id: "a", parentId: "root", name: "Customer A" };
  const b = { id: "b", parentId: "root", name: "Customer B" };
  const options = destinationOptions(
    [
      ...folders,
      a,
      b,
      { id: "aa", parentId: "a", name: "Credit check" },
      { id: "bb", parentId: "b", name: "Credit check" },
    ],
    [folders[0]],
    new Set(),
  );
  assert.equal(
    options.find((option) => option.folder.id === "aa").path,
    "Personal / Customer A / Credit check",
  );
  assert.equal(
    options.find((option) => option.folder.id === "bb").path,
    "Personal / Customer B / Credit check",
  );
});

test("clearing a query during a pending page ignores its late answer and releases Load more", async () => {
  let answer;
  let called = 0;
  const first = item("first", "First", "2026-01-01T00:00:00Z");
  const late = item("late", "Old query answer", "2026-01-02T00:00:00Z");
  const next = item("next", "Next query answer", "2026-01-03T00:00:00Z");
  const pager = createPager(async (cursor) => {
    called += 1;
    if (cursor === null) return { items: [first], nextCursor: "page2" };
    if (called === 2)
      return new Promise((resolve) => {
        answer = resolve;
      });
    return { items: [next], nextCursor: null };
  });
  await pager.load();
  const controller = new AbortController();
  const pending = searchTrashPages(pager, controller.signal);
  assert.equal(pager.store.get().status, "loading");
  controller.abort();
  abortTrashSearch(pager);
  assert.equal(
    pager.store.get().status,
    "ready",
    "Load more is usable when query is cleared",
  );
  answer({ items: [late], nextCursor: "page3" });
  assert.equal(await pending, false);
  assert.deepEqual(
    pager.store.get().items.map((entry) => entry.id),
    ["first"],
    "superseded answer is ignored",
  );
  assert.equal(called, 2, "canceled search did not issue another page");
  assert.equal(
    await searchTrashPages(pager, new AbortController().signal),
    true,
  );
  assert.deepEqual(
    pager.store.get().items.map((entry) => entry.id),
    ["first", "next"],
  );
});
