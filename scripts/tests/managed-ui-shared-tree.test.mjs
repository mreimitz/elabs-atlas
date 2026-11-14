// DG-300: Shared with me as each person's own folder tree, in the browser. The pure tree
// builder, the Move and drag rules, the guards for `sharedPlacement` and the person's folders,
// and the store actions over a scripted client. The server side is in
// scripts/tests/managed-mcp-shared-arrangement.test.mjs and the PostgreSQL suites; the hosted
// walk step is `sharedWithMeTreeWalk` in scripts/tests/managed-e2e-browser.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const tree = await load("src/managed/shared-tree.ts");
const guards = await load("src/managed/guards.ts");
const items = await load("src/explorer/explorer-items.ts");
const keys = await load("src/explorer/explorer-keys.ts");

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const AT = "2026-11-01T10:00:00.000Z";
const own = (n, name, parentId = null) => ({
  id: id(n),
  parentId: parentId === null ? null : id(parentId),
  name,
  createdAt: AT,
  updatedAt: AT,
  etag: `"e${n}"`,
});
const item = (n, name, sharedPlacement) => ({
  id: id(100 + n),
  parentId: null,
  name,
  accessMode: "inherited",
  ownerIds: [id(900)],
  policyRevision: "1",
  ...(sharedPlacement ? { sharedPlacement } : {}),
});
const TOP = { area: "top", sharedWithEveryone: false };
const names = (list) => list.map((entry) => entry.name);

test("the tree: the group first, then own folders with their items, then loose items", () => {
  const arrangement = [
    own(2, "Zeta"),
    own(1, "alpha"),
    own(3, "Inner", 1),
    // A folder whose parent is unknown is drawn at the top, not lost.
    own(4, "Orphan", 77),
  ];
  const items = [
    item(1, "New share", undefined),
    item(2, "Loose", TOP),
    item(3, "Everyone", { area: "everyone", sharedWithEveryone: true }),
    item(4, "Sorted", {
      area: "folder",
      folderId: id(3),
      sharedWithEveryone: false,
    }),
    // A placement in a folder the person no longer has: back at the top (criterion 5).
    item(5, "Gone folder", {
      area: "folder",
      folderId: id(55),
      sharedWithEveryone: false,
    }),
    // In the group but no longer shared with everyone: at the top.
    item(6, "Was everyone", { area: "everyone", sharedWithEveryone: false }),
  ];
  const built = tree.buildSharedTree(items, arrangement);
  assert.deepEqual(names(built.everyone), ["Everyone"]);
  assert.deepEqual(
    built.folders.map((node) => node.folder.name),
    ["alpha", "Orphan", "Zeta"],
  );
  assert.deepEqual(
    built.folders[0].children.map((node) => node.folder.name),
    ["Inner"],
  );
  assert.deepEqual(names(built.folders[0].children[0].items), ["Sorted"]);
  // New shares sit loose at the top, in listing order (criterion 2).
  assert.deepEqual(names(built.top), [
    "New share",
    "Loose",
    "Gone folder",
    "Was everyone",
  ]);
  // An item whose access ended is simply not in the listing, so not in the tree (criterion 6).
  const after = tree.buildSharedTree(
    items.filter((entry) => entry.name !== "Sorted"),
    arrangement,
  );
  assert.deepEqual(after.folders[0].children[0].items, []);
});

test("deleting an own folder returns everything below it to the top", () => {
  const arrangement = [own(1, "A"), own(2, "B", 1), own(3, "C")];
  const items = [
    item(1, "In B", {
      area: "folder",
      folderId: id(2),
      sharedWithEveryone: true,
    }),
    item(2, "In C", {
      area: "folder",
      folderId: id(3),
      sharedWithEveryone: false,
    }),
  ];
  const next = tree.afterArrangementDelete(items, arrangement, id(1));
  assert.deepEqual(names(next.arrangement), ["C"]);
  assert.deepEqual(next.items[0].sharedPlacement, {
    area: "top",
    sharedWithEveryone: true,
  });
  assert.deepEqual(next.items[1].sharedPlacement, items[1].sharedPlacement);
});

test("Move destinations and drag targets", () => {
  const arrangement = [own(1, "A"), own(2, "B", 1), own(3, "C")];
  assert.deepEqual(
    tree
      .arrangementDestinations(arrangement)
      .map(({ folder, depth }) => [folder.name, depth]),
    [
      ["A", 0],
      ["B", 1],
      ["C", 0],
    ],
  );
  // A folder never moves into itself or below.
  assert.deepEqual(
    tree.arrangementDestinations(arrangement, id(1)).map((d) => d.folder.name),
    ["C"],
  );
  assert.equal(tree.placementValue(undefined), "top");
  assert.equal(
    tree.placementValue({
      area: "folder",
      folderId: id(2),
      sharedWithEveryone: false,
    }),
    id(2),
  );
  assert.deepEqual(tree.placementFor("everyone"), { area: "everyone" });
  assert.deepEqual(tree.placementFor(id(3)), {
    area: "folder",
    folderId: id(3),
  });

  const items = [
    item(1, "Private share", TOP),
    item(2, "Everyone share", { area: "top", sharedWithEveryone: true }),
  ];
  const accepts = (target, drag) =>
    tree.sharedDropAccepts(target, drag, items, arrangement);
  // No in-page drag: nothing is taken (a payload alone is never trusted).
  assert.equal(accepts(id(1), null), false);
  assert.equal(accepts(id(1), { kind: "item", id: id(101) }), true);
  assert.equal(accepts("top", { kind: "item", id: id(101) }), false);
  // Only an item shared with everyone signed in goes into the group.
  assert.equal(accepts("everyone", { kind: "item", id: id(101) }), false);
  assert.equal(accepts("everyone", { kind: "item", id: id(102) }), true);
  assert.equal(accepts(id(1), { kind: "item", id: id(999) }), false);
  // Folders: into another folder, never into themselves, below, or into the group.
  assert.equal(accepts(id(3), { kind: "folder", id: id(1) }), true);
  assert.equal(accepts(id(2), { kind: "folder", id: id(1) }), false);
  assert.equal(accepts(id(1), { kind: "folder", id: id(1) }), false);
  assert.equal(accepts("everyone", { kind: "folder", id: id(3) }), false);
  assert.equal(accepts("top", { kind: "folder", id: id(2) }), true);
  assert.equal(accepts("top", { kind: "folder", id: id(3) }), false);
});

test("no remove, delete or hide action for a shared item anywhere in the tree (criterion 4)", () => {
  assert.deepEqual([...tree.SHARED_ITEM_MENU], ["shared-move"]);
  assert.deepEqual([...tree.SHARED_AREA_MENU], ["new-folder"]);
  // The only delete is the person's own folder, and it returns its items to the top.
  assert.deepEqual(
    [...tree.ARRANGEMENT_FOLDER_MENU],
    ["new-folder", "rename", "move", "delete"],
  );
  const words = Object.values(tree.SHARED_TREE_LABELS)
    .map((value) => (typeof value === "function" ? value("X") : value))
    .join("\n");
  assert.doesNotMatch(words, /\b(remove|hide|unshare|leave)\b/i);
});

test("guards: sharedPlacement is parsed and kept; the person's folders are strict", () => {
  const folder = guards.parseFolder(
    item(1, "Sorted", {
      area: "folder",
      folderId: id(3),
      sharedWithEveryone: false,
    }),
  );
  assert.deepEqual(folder.sharedPlacement, {
    area: "folder",
    folderId: id(3),
    sharedWithEveryone: false,
  });
  assert.deepEqual(
    guards.parseFolder(item(2, "Top", TOP)).sharedPlacement,
    TOP,
  );
  // folderId only with area folder, and always with it.
  assert.throws(() =>
    guards.parseFolder(item(3, "Bad", { ...TOP, folderId: id(3) })),
  );
  assert.throws(() =>
    guards.parseFolder(
      item(4, "Bad", { area: "folder", sharedWithEveryone: false }),
    ),
  );
  assert.throws(() =>
    guards.parseFolder(
      item(5, "Bad", { area: "hidden", sharedWithEveryone: false }),
    ),
  );
  assert.deepEqual(
    guards.parseSharedArrangementFolderList({ items: [own(1, "A")] }),
    [own(1, "A")],
  );
  assert.throws(() =>
    guards.parseSharedArrangementFolderList({
      items: [{ ...own(1, "A"), ownerId: id(9) }],
    }),
  );
  assert.throws(() =>
    guards.parseSharedArrangementFolderList({
      items: [{ ...own(1, "A"), name: "x".repeat(101) }],
    }),
  );
});

// The Explorer lists the same arrangement the sidebar draws, in its own item kinds.
{
  const arrangement = [own(1, "Work"), own(2, "Old", 1)];
  const loose = item(1, "Plans");
  const grouped = item(2, "Town hall", {
    area: "everyone",
    sharedWithEveryone: true,
  });
  const inWork = item(3, "Specs", {
    area: "folder",
    folderId: id(1),
    sharedWithEveryone: false,
  });
  const built = tree.buildSharedTree([loose, grouped, inWork], arrangement);
  const ids = (list) => list.map((entry) => `${entry.kind}:${entry.id}`);

  test("Explorer top: the group, the person's own folders, then the loose items", () => {
    assert.deepEqual(ids(items.sharedExplorerItems(built, null)), [
      `shared-folder:${items.SHARED_EVERYONE_ID}`,
      `shared-folder:${id(1)}`,
      `folder:${loose.id}`,
    ]);
    const [group, work, plans] = items.sharedExplorerItems(built, null);
    assert.equal(group.folder, null);
    assert.equal(work.folder.name, "Work");
    assert.equal(plans.sharedTop, true);
  });

  test("Explorer: an own folder lists its subfolders and items, the group its items", () => {
    assert.deepEqual(ids(items.sharedExplorerItems(built, id(1))), [
      `shared-folder:${id(2)}`,
      `folder:${inWork.id}`,
    ]);
    assert.deepEqual(ids(items.sharedExplorerItems(built, "everyone")), [
      `folder:${grouped.id}`,
    ]);
    assert.deepEqual(items.sharedExplorerItems(built, id(2)), []);
    assert.equal(items.sharedExplorerItems(built, id(77)), undefined);
  });

  test("Explorer: the group is not listed while nothing is shared with everyone", () => {
    const bare = tree.buildSharedTree([loose], arrangement);
    assert.deepEqual(ids(items.sharedExplorerItems(bare, null)), [
      `shared-folder:${id(1)}`,
      `folder:${loose.id}`,
    ]);
  });

  test("Explorer: the level's name and the level above it", () => {
    const level = (id) =>
      items.sharedLevelOf(built, arrangement, id, "Shared with me");
    assert.deepEqual(level(null), { name: "Shared with me", parent: null });
    assert.deepEqual(level("everyone"), {
      name: "Shared with everyone",
      parent: null,
    });
    assert.deepEqual(level(id(2)), { name: "Old", parent: id(1) });
    assert.equal(level(id(77)), undefined);
  });

  test("Explorer facts: an own folder is yours, the group has no owner; sorted group first", () => {
    const [group, work] = items.sharedExplorerItems(built, null);
    assert.equal(items.itemFacts(work, id(900)).owner, "You");
    assert.equal(items.itemFacts(work, id(900)).ownerId, id(900));
    assert.equal(items.itemFacts(group, id(900)).owner, null);
    const sorted = items.sortExplorerItems(
      [...items.sharedExplorerItems(built, null)].reverse(),
      { key: "name", direction: "ascending" },
      id(900),
    );
    assert.deepEqual(ids(sorted), ids(items.sharedExplorerItems(built, null)));
  });

  test("Backspace goes up a level in Shared with me and nowhere at its top", () => {
    const base = {
      items: [],
      index: -1,
      fromControl: false,
      layout: "grid",
      columns: () => 1,
      folder: { id: id(500), parentId: null },
      known: [],
    };
    const press = (shared) =>
      keys.browserKeyAction(
        {
          key: "Backspace",
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          shiftKey: false,
        },
        { ...base, shared },
      );
    assert.deepEqual(press({ folderId: id(2), parent: id(1) }), {
      kind: "shared-parent",
      parentId: id(1),
      from: id(2),
    });
    assert.equal(press({ folderId: null, parent: null }), null);
  });
}
