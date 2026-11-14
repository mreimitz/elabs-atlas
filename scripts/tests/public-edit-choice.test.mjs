/**
 * DG-315 — starting to edit a Public item (owner decisions 2026-11-05):
 *
 * - its owner, a co-owner or an administrator is asked every time: a copy in Personal (the
 *   default) or live in Public; "live" holds for that open document only, until its tab closes,
 *   and the page says it is live for everyone while they edit it;
 * - a reader's Edit makes their own copy instead of refusing;
 * - outside Public nothing changes;
 * - fail safe: while it is not known whether the item is in Public (the document, or a folder
 *   above it, not read yet) edit mode waits; an item with nothing published is still asked; a
 *   page opened straight into edit mode keeps it only when the same decision says "proceed";
 * - `setMode("edit")`, the one way into edit mode (the Edit button, E, a section's edit), asks
 *   the page's gate first, so a gate that takes the request over keeps the page in view mode.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = { getItem: () => null, setItem() {} };
const ID = "22222222-2222-4222-8222-222222222222";
const PATH = `atlas:managed:${ID}`;
globalThis.window = {
  location: { hash: `#m/doc/${ID}`, replace() {} },
  addEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/public-edit-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const author = {
  inPublic: true,
  published: false,
  canEdit: true,
  canCopy: true,
  live: false,
};

test("an author of a Public item is asked each time; a reader gets a copy; elsewhere edit starts", () => {
  assert.equal(ui.publicEditStart(author), "ask");
  // Chosen live for this open document: edit starts, no second question.
  assert.equal(ui.publicEditStart({ ...author, live: true }), "proceed");
  // Nothing published to copy yet: still asked (fail safe); live needs the explicit choice.
  assert.equal(ui.publicEditStart({ ...author, canCopy: false }), "ask");
  assert.equal(
    ui.publicEditStart({ ...author, canCopy: false, live: true }),
    "proceed",
  );
  // A reader (shown the published version, or no edit right): their own copy.
  assert.equal(ui.publicEditStart({ ...author, published: true }), "copy");
  assert.equal(ui.publicEditStart({ ...author, canEdit: false }), "copy");
  assert.equal(
    ui.publicEditStart({ ...author, published: true, canCopy: false }),
    "proceed",
  );
  // Outside Public: unchanged.
  for (const published of [false, true])
    assert.equal(
      ui.publicEditStart({ ...author, inPublic: false, published }),
      "proceed",
    );
});

test("the live strip shows only while an author edits a Public item", () => {
  const editing = { inPublic: true, published: false, canEdit: true };
  assert.equal(ui.editsLive({ ...editing, editing: true }), true);
  assert.equal(ui.editsLive({ ...editing, editing: false }), false);
  assert.equal(
    ui.editsLive({ ...editing, inPublic: false, editing: true }),
    false,
  );
  assert.equal(
    ui.editsLive({ ...editing, published: true, editing: true }),
    false,
  );
  assert.equal(
    ui.editsLive({ ...editing, canEdit: false, editing: true }),
    false,
  );
});

test("the live choice holds for the open document only, until its tab closes", () => {
  const actions = ui.publicEditActions;
  actions.ask(ID);
  assert.equal(ui.publicEditStore.get().asking, ID);
  actions.chooseLive(ID);
  assert.equal(ui.publicEditStore.get().asking, null);
  assert.equal(actions.isLive(ID), true);
  assert.equal(actions.isLive("other"), false);
  actions.keepOpen([ID, "other"]);
  assert.equal(actions.isLive(ID), true);
  // The tab closed: the next edit asks again.
  actions.keepOpen(["other"]);
  assert.equal(actions.isLive(ID), false);
  assert.equal(
    ui.publicEditStart({ ...author, live: actions.isLive(ID) }),
    "ask",
  );
  actions.ask(ID);
  actions.close();
  assert.equal(ui.publicEditStore.get().asking, null);
});

test("the dialog's words: the copy is the default, live warns that every reader sees each save", () => {
  const L = ui.PUBLIC_EDIT_LABELS;
  assert.equal(L.copy, "Edit a copy in Personal");
  assert.equal(L.copyHint, "Work privately, then publish back when ready");
  assert.equal(L.live, "Edit live in Public");
  assert.equal(L.liveHint, "Every reader sees each save immediately");
});

test("Edit asks the page's gate before edit mode starts; a gate that takes it over keeps view mode", () => {
  ui.diagramStore.set({ path: PATH });
  const asked = [];
  let take = true;
  const release = ui.provideEditGate(ID, () => (asked.push(ID), take));
  ui.modeActions.setMode("edit");
  assert.deepEqual(asked, [ID]);
  assert.notEqual(ui.modeStore.get().modes[PATH], "edit");
  // "Edit live in Public" chosen: the gate lets it through.
  take = false;
  ui.modeActions.setMode("edit");
  assert.equal(ui.modeStore.get().modes[PATH], "edit");
  // Already editing: the gate is not asked again.
  ui.modeActions.setMode("edit");
  assert.equal(asked.length, 2);
  release();
  // Released: another page's gate for the same id is untouched by an old release.
  const second = ui.provideEditGate(ID, () => true);
  release();
  ui.modeActions.setMode("view", { confirmed: true });
  ui.modeActions.setMode("edit");
  assert.notEqual(ui.modeStore.get().modes[PATH], "edit");
  second();
  ui.modeActions.setMode("edit");
  assert.equal(ui.modeStore.get().modes[PATH], "edit");
});

test("fail safe: nothing goes live in Public without the explicit choice", () => {
  // Not known yet whether it is in Public (Public not loaded, the document not read): it waits.
  for (const published of [false, true])
    assert.equal(
      ui.publicEditStart({ ...author, inPublic: null, published }),
      "wait",
    );
  // Opened straight into edit mode (`openDoc` skips the gate): only "proceed" keeps edit mode.
  assert.equal(ui.openedInEdit("proceed"), "stay");
  assert.equal(ui.openedInEdit("ask"), "ask");
  assert.equal(ui.openedInEdit("wait"), "wait");
  // A reader is never copied on opening: back to view; their own Edit makes the copy.
  assert.equal(ui.openedInEdit("copy"), "view");
  // Every author state in Public that has not chosen live leaves edit mode.
  for (const canCopy of [true, false])
    assert.notEqual(
      ui.openedInEdit(ui.publicEditStart({ ...author, canCopy })),
      "stay",
    );
});

test("where a folder sits: never guessed outside Public while a folder above is not read", () => {
  const folders = [
    { id: "pub", parentId: null, slot: "public-root" },
    { id: "examples", parentId: "pub", slot: "public-examples" },
    { id: "deep", parentId: "examples" },
    { id: "personal", parentId: null },
    { id: "mine", parentId: "personal" },
  ];
  assert.equal(ui.folderPlace("deep", folders), "public");
  assert.equal(ui.folderPlace("pub", folders), "public");
  assert.equal(ui.folderPlace("mine", folders), "elsewhere");
  // A deep Public folder whose parents are not loaded yet: unknown, never "elsewhere".
  const partial = [{ id: "deeper", parentId: "deep" }];
  assert.equal(ui.folderPlace("deeper", partial), "unknown");
  assert.equal(ui.folderPlace("nothing", []), "unknown");
  // The folder to read next on the way up, then none once the chain is read.
  assert.equal(ui.missingFolderAbove("deeper", partial), "deep");
  assert.equal(ui.missingFolderAbove("nothing", []), "nothing");
  assert.equal(ui.missingFolderAbove("deeper", [...partial, ...folders]), null);
  // A folder the person may not read ends the walk (read as a top folder): outside Public.
  assert.equal(
    ui.folderPlace("deeper", [...partial, { id: "deep", parentId: null }]),
    "elsewhere",
  );
});

test("a page opened in edit mode goes back to view at once, without the leave question", () => {
  ui.diagramStore.set({ path: PATH });
  ui.modeStore.set({ modes: { ...ui.modeStore.get().modes, [PATH]: "edit" } });
  ui.modeActions.dropEdit(PATH);
  assert.equal(ui.modeStore.get().modes[PATH], "view");
  assert.equal(ui.modeStore.get().pendingLeave, null);
  // Already in view: nothing changes.
  const before = ui.modeStore.get();
  ui.modeActions.dropEdit(PATH);
  assert.equal(ui.modeStore.get(), before);
});
