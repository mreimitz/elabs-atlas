// DG-611: the folder design system model: banner words, the Properties choice, move toast and
// the Design home sections, and a design system's trash counts and Undo. Pure logic, run as it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await load("src/managed/folder-design-model.ts");
const home = await load("src/design/design-system-model.ts");
const fixtures = await load("src/design/design-system-fixtures.ts");
const pin = await load("src/story-player/compare/template-pin.ts");
const moved = await load("src/managed/move-design-toast.ts");
const trashed = await load("src/managed/trash-design-toast.ts");

const A = "11111111-1111-4111-8111-111111111111";
const F1 = "22222222-2222-4222-8222-222222222222";
const state = (packageId, folderId, inherited) => ({
  folderId: F1,
  own: null,
  nearest: { packageId, folderId, inherited },
});

test("the banner says own or from the parent, and nothing for an unreadable system", () => {
  const name = (id) => (id === F1 ? "Customers" : null);
  assert.equal(
    model.folderBanner(state(A, F1, false), name).chip,
    "Design system of this folder",
  );
  assert.equal(
    model.folderBanner(state(A, F1, true), name).chip,
    "From Customers",
  );
  assert.equal(model.folderBanner(state(null, F1, true), name), null);
  assert.equal(model.folderBanner(null, name), null);
});

test("the count sentence appears only when the counts are known", () => {
  assert.equal(model.bannerCounts(null), null);
  assert.equal(
    model.bannerCounts({ follow: 3, own: 1 }),
    "3 of 4 assets follow it; 1 keep their own choice.",
  );
});

test("DG-611-d: an unfinished count read says at least, never a total", () => {
  assert.equal(
    model.bannerCounts({ follow: 3, own: 1, complete: false }),
    "At least 3 assets follow it; at least 1 keep their own choice.",
  );
  assert.equal(
    model.bannerCounts({ follow: 3, own: 1, complete: true }),
    "3 of 4 assets follow it; 1 keep their own choice.",
  );
});

test("DG-611-d: a trashed own choice is told once, without a name", () => {
  const trashed = {
    folderId: F1,
    own: { packageId: null, setBy: A, setAt: "x", trashed: true },
    nearest: null,
  };
  assert.equal(model.ownChoiceTrashed(trashed), true);
  assert.equal(model.ownChoiceTrashed(state(A, F1, false)), false);
  assert.equal(
    model.folderBanner(trashed, () => null),
    null,
  );
  assert.match(model.FOLDER_DESIGN_LABELS.banner.trashed, /in the Trash/);
});

test("DG-611-d: list rows show a chip only for inherited or chosen designs", () => {
  const nameOf = (id) => (id === A ? "Acme" : null);
  assert.equal(
    model.folderRowChip({ packageId: A, inherited: true }, nameOf),
    "Acme · from parent",
  );
  assert.equal(
    model.folderRowChip({ packageId: A, inherited: false }, nameOf),
    null,
  );
  assert.equal(
    model.folderRowChip({ packageId: F1, inherited: true }, nameOf),
    null,
  );
  assert.equal(model.folderRowChip(null, nameOf), null);
  assert.equal(
    model.documentRowChip({ name: "Acme", chosen: true }),
    "Acme · chosen",
  );
  assert.equal(model.documentRowChip({ name: "Acme", chosen: false }), null);
  assert.equal(model.documentRowChip({ name: null, chosen: true }), null);
});

test("a subfolder names its inherited system, an own one is left alone", () => {
  assert.equal(
    model.subfolderLabel("Acme", state(A, F1, true)),
    "Acme · from parent",
  );
  assert.equal(model.subfolderLabel("Acme", state(A, F1, false)), "Acme");
  assert.equal(model.subfolderLabel("Acme", null), "Acme");
});

test("follow is no key, `follow` or blank; anything else is an own choice", () => {
  const systems = [{ id: A, name: "acme", official: false }];
  const none = new Map();
  for (const value of [null, "", "follow", "  "])
    assert.deepEqual(model.selectedChoice(value, systems, none), {
      kind: "follow",
    });
  assert.deepEqual(model.selectedChoice("acme", systems, none), {
    kind: "system",
    id: A,
    name: "acme",
  });
  assert.deepEqual(model.selectedChoice("other", systems, none), {
    kind: "system",
    id: null,
    name: "other",
  });
});

test("an own choice is the member named like the system, else the first by name", () => {
  const system = {
    name: "acme",
    members: [
      { kind: "document-design", name: "b-doc" },
      { kind: "document-design", name: "acme" },
      { kind: "story-template", name: "s" },
    ],
  };
  assert.equal(model.ownChoiceName("document", system), "acme");
  assert.equal(model.ownChoiceName("story", system), "s");
  assert.equal(model.ownChoiceName("diagram", system), null);
});

test("systems are searched by name or label, official first", () => {
  const rows = [
    { name: "zeta", label: "Zeta", official: false },
    { name: "alpha", label: "Alpha", official: false },
    { name: "corp", label: "Corporate", official: true },
  ];
  assert.deepEqual(
    model.searchSystems(rows, "").map((r) => r.name),
    ["corp", "alpha", "zeta"],
  );
  assert.deepEqual(
    model.searchSystems(rows, "ZET").map((r) => r.name),
    ["zeta"],
  );
});

test("the split counts assets that name their own design", () => {
  assert.deepEqual(
    model.followSplit([
      { named: null },
      { named: "follow" },
      { named: "acme" },
    ]),
    { follow: 2, own: 1 },
  );
});

test("a move names the new system only for an asset that follows and whose nearest changed", () => {
  const nameOf = (id) => (id === A ? "Acme" : null);
  const from = state(null, null, false);
  const to = state(A, F1, false);
  assert.equal(
    model.moveToastName({ follows: true, from, to, nameOf }),
    "Acme",
  );
  assert.equal(model.moveToastName({ follows: false, from, to, nameOf }), null);
  assert.equal(
    model.moveToastName({ follows: true, from: to, to, nameOf }),
    null,
  );
  assert.equal(
    model.moveToastName({ follows: true, from: to, to: from, nameOf }),
    null,
  );
});

test("Properties writes follow as no key and an own choice as the key", () => {
  const text = "---\nkind: document\ndesign: acme\n---\n# Hi\n";
  assert.equal(pin.namedDesign(text, "design"), "acme");
  const followed = pin.setDesignName(text, "design", null);
  assert.equal(pin.namedDesign(followed, "design"), null);
  assert.equal(
    pin.namedDesign(pin.setDesignName(followed, "design", "corp"), "design"),
    "corp",
  );
});

test("folder paths walk the known parents", () => {
  const folders = [
    { id: "a", parentId: null, name: "Customers" },
    { id: "b", parentId: "a", name: "Acme" },
  ];
  assert.equal(model.folderPath(folders, "b"), "Customers / Acme");
});

test("Design home lists folder systems under In folders, with where they live and one Used by figure", () => {
  const folderSystem = {
    ...fixtures.FIXTURE_CORPORATE,
    id: "33333333-3333-4333-8333-333333333333",
    official: false,
    isDefault: false,
    lives: { area: "folder", folderId: F1, path: ["Customers", "Acme"] },
    usage: { total: 7, chosen: 2 },
  };
  const sections = home.systemSections([
    fixtures.FIXTURE_CORPORATE,
    fixtures.FIXTURE_BASE,
    folderSystem,
  ]);
  assert.deepEqual(
    sections.inFolders.map((r) => [r.id, r.livesIn]),
    [[folderSystem.id, "Customers / Acme"]],
  );
  // DG-611: one figure per system, as the RS-50 prototype shows; assets that chose it are in it.
  assert.equal(sections.inFolders[0].usage, "Used by 7 assets");
  assert.equal(sections.official.length, 2);
  assert.equal(sections.official.filter((r) => r.isDefault).length, 1);
});

test("an own choice whose member name differs from its system still selects the system", () => {
  const systems = [{ id: A, name: "acme", official: false }];
  const members = new Map([[A, ["acme-slides"]]]);
  assert.deepEqual(model.selectedChoice("acme-slides", systems, members), {
    kind: "system",
    id: A,
    name: "acme-slides",
  });
  // Without the members it selects nothing: the bug the members map fixes.
  assert.equal(
    model.selectedChoice("acme-slides", systems, new Map()).id,
    null,
  );
});

test("the header badge names the own choice, by the system's label when it is known", () => {
  const story = "---\ntemplate: acme-slides\n---\nbody\n";
  assert.equal(model.chosenBadge(story, "template"), "acme-slides · chosen");
  assert.equal(
    model.chosenBadge(story, "template", (name) =>
      name === "acme-slides" ? "Acme" : null,
    ),
    "Acme · chosen",
  );
  assert.equal(
    model.chosenBadge(story, "template", () => null),
    "acme-slides · chosen",
  );
  for (const text of [
    "---\ntitle: x\n---\nbody\n",
    "---\ntemplate: follow\n---\nbody\n",
    "body only\n",
  ])
    assert.equal(model.chosenBadge(text, "template"), null);
  assert.equal(
    model.chosenBadge("theme: acme\nnodes: []\n", "theme"),
    "acme · chosen",
  );
  assert.equal(model.chosenBadge("nodes: []\n", "theme"), null);
});

test("a diagram's choice is the theme key: written, and removed to follow", () => {
  const text = "version: 1\ntitle: T\n";
  const own = model.choiceWrite(text, "theme", "acme");
  assert.equal(model.choiceNamed(own, "theme"), "acme");
  const back = model.choiceWrite(own, "theme", null);
  assert.equal(model.choiceNamed(back, "theme"), null);
  assert.equal(back, text);
});

const announce = async (yaml, kind, overrides = {}) => {
  const shown = [];
  const errors = [];
  const client = () => ({
    getDocument: async () => ({ value: { kind, headRevisionId: "r1" } }),
    getRevision: async () => ({ yaml }),
    getFolderDesignSystem: async (id) =>
      id === "to" ? state(A, F1, false) : state(null, null, false),
    getDesignSystems: async () => ({ systems: [{ id: A, label: "Acme" }] }),
  });
  await moved.announceDesignChange({
    client,
    documentId: "d1",
    fromFolderId: "from",
    toFolderId: "to",
    undo: async () => true,
    errorMessage: (error) => `server said: ${error.message}`,
    show: (message, options) => shown.push({ message, options }),
    showError: (message) => errors.push(message),
    ...overrides,
  });
  return { shown, errors };
};

test("a move toast: an own choice says nothing, a changed system says so once with Undo", async () => {
  const own = await announce("---\ndesign: acme\n---\nbody\n", "doc");
  assert.equal(own.shown.length, 0);
  const own2 = await announce("theme: acme\nnodes: []\n", "diagram");
  assert.equal(own2.shown.length, 0);
  const follows = await announce("---\ntitle: x\n---\nbody\n", "doc");
  assert.equal(follows.shown.length, 1);
  assert.equal(follows.shown[0].message, "Moved. Now uses Acme");
  assert.equal(follows.shown[0].options.id, moved.MOVE_TOAST_ID);
  assert.equal(follows.shown[0].options.action.label, "Undo");
  const diagram = await announce("nodes: []\n", "diagram");
  assert.equal(diagram.shown.length, 1);
});

test("a refused Undo shows the server's message; one needing confirmation sends to Move", async () => {
  const refused = await announce("title: x\n", "doc", {
    undo: async () => {
      throw new Error("Not allowed");
    },
  });
  refused.shown[0].options.action.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(refused.errors, ["server said: Not allowed"]);
  const confirm = await announce("title: x\n", "doc", {
    undo: async () => false,
  });
  confirm.shown[0].options.action.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(confirm.errors, [moved.MOVE_TOAST_LABELS.needsConfirmation]);
});

test("an Undo that would open the mover's drafts to more people is left to Move", async () => {
  const back = async (flags) => {
    const sent = [];
    const done = await moved.moveDocumentBack(
      () => ({
        previewMove: async () => ({
          id: "p1",
          destinationFolderId: "from",
          destinationEtag: '"d"',
          sourceEtag: '"s"',
          broadensAccess: false,
          blockedRestrictedHistory: false,
          locksOutDiagramUsers: false,
          ...flags,
        }),
        commitMove: async (...args) => sent.push(args),
      }),
      "d1",
      "from",
    );
    return [done, sent.length];
  };
  assert.deepEqual(await back({}), [true, 1]);
  assert.deepEqual(await back({ broadensAccess: true, opensDrafts: true }), [
    false,
    0,
  ]);
});

const nameAfterCopy = (yaml, folderId) =>
  moved.designNameAfter({
    client: () => ({
      getDocument: async () => ({
        value: { kind: "doc", headRevisionId: "r1", folderId },
      }),
      getRevision: async () => ({ yaml }),
      getFolderDesignSystem: async (id) =>
        id === "to" ? state(A, F1, false) : state(null, null, false),
      getDesignSystems: async () => ({ systems: [{ id: A, label: "Acme" }] }),
    }),
    documentId: "copy-1",
    fromFolderId: "from",
  });

test("a copy names the design system it follows in its new folder, and only then", async () => {
  assert.equal(await nameAfterCopy("---\ntitle: x\n---\nbody\n", "to"), "Acme");
  assert.equal(
    await nameAfterCopy("---\ndesign: acme\n---\nbody\n", "to"),
    null,
  );
  assert.equal(await nameAfterCopy("---\ntitle: x\n---\nbody\n", "from"), null);
});

const copyUndo = async (refuse = new Set()) => {
  const deleted = [];
  const shown = [];
  const errors = [];
  const forgotten = [];
  const folders = {
    "copy-1": "P",
    "copy-2": "P",
    "src-1": "F1",
    "src-2": "F1",
  };
  const action = trashed.copyUndoAction({
    client: () => ({
      getDocument: async (id) => ({
        etag: `"e-${id}"`,
        value: { id, folderId: folders[id] },
      }),
      deleteDocument: async (id, etag) => {
        if (refuse.has(id)) throw new Error("Not allowed");
        deleted.push([id, etag]);
      },
    }),
    documentIds: ["copy-1", "copy-2"],
    trashed: (moved) => forgotten.push(...moved),
    show: (message) => shown.push(message),
    showError: (message, description) => errors.push([message, description]),
    errorMessage: (error) => `server said: ${error.message}`,
  });
  assert.equal(action.label, "Undo");
  action.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { deleted, shown, errors, forgotten };
};

test("a copy's Undo moves every new copy to the Trash and leaves the originals", async () => {
  assert.equal(
    trashed.COPY_UNDO_LABELS.made(["Plan (copy)"]),
    "Copy made: Plan (copy)",
  );
  assert.equal(trashed.COPY_UNDO_LABELS.made(["A", "B"]), "2 copies made");
  const two = await copyUndo();
  assert.deepEqual(two.deleted, [
    ["copy-1", '"e-copy-1"'],
    ["copy-2", '"e-copy-2"'],
  ]);
  assert.ok(two.deleted.every(([id]) => !id.startsWith("src-")));
  assert.deepEqual(two.forgotten, [
    { id: "copy-1", folderId: "P" },
    { id: "copy-2", folderId: "P" },
  ]);
  assert.deepEqual(two.shown, ["2 copies are in the Trash."]);
  assert.deepEqual(two.errors, []);
  const partial = await copyUndo(new Set(["copy-2"]));
  assert.deepEqual(partial.forgotten, [{ id: "copy-1", folderId: "P" }]);
  assert.deepEqual(partial.shown, []);
  assert.deepEqual(partial.errors, [
    ["1 of 2 copies moved to the Trash.", "server said: Not allowed"],
  ]);
});

test("setDiagramThemeChoice sets the theme line, clears it, and leaves a text without one alone", () => {
  const text = "version: 1\ntitle: T\n";
  const set = pin.setDiagramThemeChoice(text, "acme");
  assert.match(set, /^theme: acme$/m);
  assert.equal(pin.setDiagramThemeChoice(set, null), text);
  assert.equal(pin.setDiagramThemeChoice(text, null), text);
  assert.equal(pin.setDiagramThemeChoice(set, "acme"), set);
});

test("choiceNamed and choiceWrite read and write each kind's own key", () => {
  const story = "---\ntitle: S\n---\n";
  assert.equal(
    model.choiceNamed(model.choiceWrite(story, "template", "a"), "template"),
    "a",
  );
  assert.equal(
    model.choiceNamed(model.choiceWrite(story, "design", "b"), "design"),
    "b",
  );
  assert.equal(model.choiceNamed(story, "theme"), null);
  assert.equal(
    model.choiceWrite(
      model.choiceWrite(story, "template", "a"),
      "template",
      null,
    ),
    story,
  );
});

test("a folder's own system with no first version yet shows a waiting banner", () => {
  const waiting = {
    folderId: F1,
    own: { packageId: A, setBy: F1, setAt: "2026-12-20T00:00:00Z" },
    nearest: null,
  };
  const banner = model.folderBanner(waiting, () => null);
  assert.equal(banner.waiting, true);
  assert.equal(banner.packageId, A);
  assert.equal(
    model.folderBanner(state(A, F1, false), () => null).waiting,
    false,
  );
});

test("a design system's trash dialog counts who follows it and who chose it first", () => {
  const counts = model.trashDesignCounts({
    usage: { total: 12, chosen: 3 },
    health: [],
  });
  assert.deepEqual(counts, { follow: 9, chosen: 3, partial: false });
  assert.equal(
    model.trashDesignSentence(counts),
    "9 assets follow it; 3 chose it. Until it is restored, they draw with the next folder up or the workspace default. Design home lists the ones that chose it.",
  );
  const one = model.trashDesignCounts({ usage: { total: 1 }, health: [] });
  assert.deepEqual(one, { follow: 1, chosen: 0, partial: false });
  assert.equal(
    model.trashDesignSentence(one),
    "1 asset follows it; 0 chose it. Until it is restored, they draw with the next folder up or the workspace default.",
  );
  const partial = model.trashDesignCounts({
    usage: { total: 5, chosen: 2 },
    health: [
      { id: "usage-partial", status: "warning", text: "", action: null },
    ],
  });
  assert.match(
    model.trashDesignSentence(partial),
    /^At least 3 assets follow it; at least 2 chose it\. /,
  );
  assert.equal(
    model.trashDesignCounts({ usage: { total: 0, chosen: 0 }, health: [] }),
    null,
  );
  assert.equal(model.trashDesignSentence(null), "");
});

test("DG-625: a count that stopped early with no use found does not read as no use", () => {
  const counts = model.trashDesignCounts({
    usage: { total: 0, chosen: 0 },
    health: [
      { id: "usage-partial", status: "warning", text: "", action: null },
    ],
  });
  assert.match(
    model.trashDesignSentence(counts),
    /^Atlas could not count what uses it\. /,
  );
});

test("a design system's trash counts read once; a failed read says so (DG-625)", async () => {
  const read = await trashed.readTrashDesignCounts(
    () => ({
      getDesignSystem: async (id) => {
        assert.equal(id, A);
        return { usage: { total: 4, chosen: 1 }, health: [] };
      },
    }),
    A,
  );
  assert.deepEqual(read, { follow: 3, chosen: 1, partial: false });
  const failed = await trashed.readTrashDesignCounts(
    () => ({
      getDesignSystem: async () => {
        throw new Error("gone");
      },
    }),
    A,
  );
  // Not null: null is a design system that nothing uses.
  assert.equal(failed, "failed");
  assert.equal(
    model.trashDesignSentence(failed),
    "Atlas could not count what uses it. Stories, documents and diagrams may draw with it. Until it is restored, they draw with the next folder up or the workspace default.",
  );
});

test("a design system's trash toast Undo restores it with the tombstone's ETag", async () => {
  const calls = [];
  const shown = [];
  const errors = [];
  const refreshed = [];
  const client = (fail) => () => ({
    getDeleted: async (id) => {
      calls.push(["getDeleted", id]);
      return { etag: '"t1"' };
    },
    restoreDeleted: async (id, etag) => {
      calls.push(["restoreDeleted", id, etag]);
      if (fail) throw new Error("Not allowed");
      return { id, folderId: F1, title: "Acme" };
    },
  });
  const action = (fail) =>
    trashed.trashUndoAction({
      client: client(fail),
      documentId: A,
      restored: (folderId) => refreshed.push(folderId),
      show: (message) => shown.push(message),
      showError: (message, description) => errors.push([message, description]),
      errorMessage: (error) => `server said: ${error.message}`,
    });
  const ok = action(false);
  assert.equal(ok.label, "Undo");
  ok.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls, [
    ["getDeleted", A],
    ["restoreDeleted", A, '"t1"'],
  ]);
  assert.deepEqual(refreshed, [F1]);
  assert.deepEqual(shown, ["“Acme” restored"]);
  action(true).onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(errors, [
    [trashed.TRASH_UNDO_LABELS.failed, "server said: Not allowed"],
  ]);
  assert.equal(refreshed.length, 1);
});
