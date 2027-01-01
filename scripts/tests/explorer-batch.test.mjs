/**
 * DG-154 milestone 3 (RS-11 §7, criterion 15) — the explorer's multi-selection and its batch
 * actions:
 *
 * - Mod-click toggles an item, Shift-click extends from the anchor in the order drawn, Mod+A
 *   selects every item shown; a selection belongs to its place, and leaving the place (or a
 *   plain click) ends it;
 * - a batch action is offered only when every selected item offers the single one: Move for
 *   movable items, Move to Trash for documents only;
 * - batch Move offers the destinations every item may go to, previews each item, leaves out the
 *   ones that would expose restricted history, and acknowledges only the moves that asked;
 * - batch Move to Trash sends each document with its own ETag and names the ones left;
 * - a drag that starts on a selected item carries the whole selection, and a folder takes it
 *   only when it takes every item;
 * - the browser marks every selected item and the detail panel shows the count and the actions.
 *
 * Static markup and plain functions only; the stores are prepared directly.
 */
import "./helpers/ssr-client-stores.mjs";
import "./helpers/ssr-client-snapshot.mjs";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  folder,
  managedSession,
  OTHER,
  SUBJECT,
} from "./helpers/managed-ui-fixtures.mjs";
import { publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  },
};
globalThis.window = {
  innerWidth: 1440,
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    href: "http://x/#home",
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
globalThis.Element ??= class {};

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/explorer-shell-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const READY = (items = [], cursors = {}) => ({
  status: "ready",
  error: null,
  items,
  cursors: { mine: null, "shared-drafts": null, library: null, ...cursors },
});
const OLA = { id: OTHER, displayName: "Ola Other" };

beforeEach(() => {
  window.innerWidth = 1440;
  ui.setStorageAccount(null);
  storage.clear();
  ui.explorerStore.set({
    open: false,
    folderId: null,
    selection: null,
    catalogPath: null,
    layout: "list",
    detailHidden: false,
    sort: ui.DEFAULT_EXPLORER_SORT,
    group: ui.DEFAULT_EXPLORER_GROUP,
  });
});

/**
 * A shared folder: two subfolders (own, a colleague's), two drafts (own, a colleague's) and a
 * published entry with no owner; `documents` replaces the folder's listing.
 */
function teamFolder(documents) {
  const personal = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const team = folder({ name: "Team Platform", ownerIds: [OTHER], owner: OLA });
  const mine = folder({
    name: "Payments",
    parentId: team.id,
    ownerIds: [SUBJECT],
    owner: { id: SUBJECT, displayName: "Dana Example" },
  });
  const theirs = folder({
    name: "Archive",
    parentId: team.id,
    ownerIds: [OTHER],
    owner: OLA,
  });
  const colleagues = documentBody({
    folderId: team.id,
    title: "Billing",
    ownerId: OTHER,
    owner: OLA,
  });
  const own = documentBody({
    folderId: team.id,
    title: "Accounts",
    ownerId: SUBJECT,
    owner: { id: SUBJECT, displayName: "Dana Example" },
  });
  const library = {
    ...publishedBody({ title: "Payments landscape" }).document,
    folderId: team.id,
  };
  delete library.owner;
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      area: {
        status: "ready",
        root: personal,
        folders: [],
        cursor: null,
        createFolder: async () => personal,
      },
      error: null,
    },
    shared: {
      status: "ready",
      error: null,
      folders: [team, mine, theirs],
      cursor: null,
    },
    public: { status: "ready", area: { status: "absent" }, error: null },
    index: { status: "ready", error: null, folders: [] },
    expanded: new Set([team.id]),
    documents: {
      [personal.id]: READY(),
      [team.id]: documents ?? READY([colleagues, own, library]),
    },
  });
  return { personal, team, mine, theirs, colleagues, own, library };
}

function renderShell() {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(
        ui.ThemeProvider,
        null,
        h(ui.DiagramShell, null, h("p", null, "The workspace page")),
        h(ui.StaticExplorer),
      ),
    ),
  );
}

const browserOf = (html) => {
  const from = html.indexOf('data-slot="explorer-browser"');
  const to = html.indexOf('data-slot="explorer-details"', from);
  return html.slice(from, to < 0 ? undefined : to);
};

const DOCUMENT_ITEM = (draft) => ({
  kind: "document",
  id: draft.id,
  listing: draft,
  draft,
});

test("Mod-click toggles, Shift-click extends from the anchor, Mod+A selects every item", () => {
  const fixture = teamFolder();
  const { mine, theirs, own, colleagues } = fixture;
  ui.explorerStore.set({ open: true, folderId: fixture.team.id });
  const order = [mine.id, theirs.id, own.id, colleagues.id];
  ui.explorerActions.select(theirs.id);
  assert.equal(ui.selectedIds(ui.explorerStore.get()), null, "one item");
  ui.explorerActions.toggleSelect(colleagues.id);
  assert.deepEqual(ui.selectedIds(ui.explorerStore.get()), [
    theirs.id,
    colleagues.id,
  ]);
  assert.equal(ui.explorerStore.get().selection, colleagues.id, "anchor");
  assert.ok(ui.isSelected(ui.explorerStore.get(), theirs.id));
  assert.ok(!ui.isSelected(ui.explorerStore.get(), own.id));
  // Toggling one off again leaves a single selection.
  ui.explorerActions.toggleSelect(colleagues.id);
  assert.equal(ui.selectedIds(ui.explorerStore.get()), null);
  assert.equal(ui.explorerStore.get().selection, theirs.id);
  // Shift-click: from the anchor to the item, in the order drawn, either way round.
  ui.explorerActions.rangeSelect(own.id, order);
  assert.deepEqual(ui.selectedIds(ui.explorerStore.get()), [theirs.id, own.id]);
  ui.explorerActions.rangeSelect(mine.id, order);
  assert.deepEqual(ui.selectedIds(ui.explorerStore.get()), [
    mine.id,
    theirs.id,
  ]);
  assert.equal(ui.explorerStore.get().selection, theirs.id, "anchor stays");
  // Mod+A: everything shown, the anchor kept.
  ui.explorerActions.selectAll(order);
  assert.deepEqual(ui.selectedIds(ui.explorerStore.get()), order);
  assert.equal(ui.explorerStore.get().selection, theirs.id);
  // A plain click ends it.
  ui.explorerActions.select(own.id);
  assert.equal(ui.selectedIds(ui.explorerStore.get()), null);
  assert.equal(ui.explorerStore.get().selection, own.id);
});

test("a multi-selection belongs to its place: another folder ends it", () => {
  const fixture = teamFolder();
  ui.explorerStore.set({ open: true, folderId: fixture.team.id });
  ui.explorerActions.selectAll([fixture.own.id, fixture.colleagues.id]);
  assert.ok(ui.selectedIds(ui.explorerStore.get()));
  ui.explorerStore.set({ folderId: fixture.mine.id });
  assert.equal(ui.selectedIds(ui.explorerStore.get()), null);
  // Navigation that clears the selection (the anchor) ends it too.
  ui.explorerStore.set({ folderId: fixture.team.id });
  ui.explorerActions.selectAll([fixture.own.id, fixture.colleagues.id]);
  ui.explorerStore.set({ selection: null });
  assert.equal(ui.selectedIds(ui.explorerStore.get()), null);
});

test("which click or key changes the selection", () => {
  const keys = {
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
  };
  assert.equal(ui.selectionClick(keys), "single");
  assert.equal(ui.selectionClick({ ...keys, metaKey: true }), "toggle");
  assert.equal(ui.selectionClick({ ...keys, ctrlKey: true }), "toggle");
  assert.equal(ui.selectionClick({ ...keys, shiftKey: true }), "range");
  assert.equal(
    ui.selectionClick({ ...keys, altKey: true, metaKey: true }),
    "single",
  );
  assert.ok(ui.isSelectAllKey({ ...keys, metaKey: true, key: "a" }));
  assert.ok(ui.isSelectAllKey({ ...keys, ctrlKey: true, key: "A" }));
  assert.ok(!ui.isSelectAllKey({ ...keys, key: "a" }));
  assert.ok(
    !ui.isSelectAllKey({ ...keys, metaKey: true, shiftKey: true, key: "a" }),
  );
});

test("a batch action is offered only when every item offers the single one", () => {
  const fixture = teamFolder();
  const own = DOCUMENT_ITEM(fixture.own);
  const theirs = DOCUMENT_ITEM(fixture.colleagues);
  const folderItem = {
    kind: "folder",
    id: fixture.mine.id,
    folder: fixture.mine,
  };
  const all = () => true;
  // One item is no batch.
  assert.deepEqual(ui.batchOffer([own], all), { move: null, trash: null });
  const docs = ui.batchOffer([own, theirs], all);
  assert.deepEqual(
    docs.move.map((target) => [target.kind, target.id, target.currentFolderId]),
    [
      ["document", own.id, fixture.team.id],
      ["document", theirs.id, fixture.team.id],
    ],
  );
  assert.deepEqual(
    docs.trash.map((target) => target.id),
    [own.id, theirs.id],
  );
  // A folder moves, but its Delete is not a Trash move: no batch Trash.
  const mixed = ui.batchOffer([own, folderItem], all);
  assert.equal(mixed.move.length, 2);
  assert.equal(mixed.move[1].kind, "folder");
  assert.equal(mixed.move[1].currentFolderId, fixture.team.id);
  assert.equal(mixed.trash, null);
  // One item without Move (or without Move to Trash) and the batch has none.
  const partly = ui.batchOffer(
    [own, theirs],
    (item, id) => !(item.id === theirs.id && id === "move"),
  );
  assert.equal(partly.move, null);
  assert.equal(partly.trash.length, 2);
  assert.equal(
    ui.batchOffer([own, theirs], (item, id) => id === "move").trash,
    null,
  );
  // A library entry the person only reads moves nowhere.
  const read = { ...own, draft: null };
  assert.equal(ui.batchOffer([own, read], all).move, null);
  // Nor does a colleague's draft the person only reads (DG-537: a drag carries who may move).
  const reading = DOCUMENT_ITEM({ ...fixture.colleagues, canEdit: false });
  assert.equal(ui.batchOffer([own, reading], all).move, null);
});

test("batch Move offers only the destinations every item may go to", () => {
  const fixture = teamFolder();
  const { team, mine, theirs, personal } = fixture;
  const known = [personal, team, mine, theirs];
  const input = {
    folders: known,
    manages: () => true,
    personalRoot: personal,
    sharedList: [team, mine, theirs],
  };
  const ids = (groups) =>
    groups.flatMap((group) => group.options.map((option) => option.folder.id));
  const doc = {
    kind: "document",
    id: fixture.own.id,
    name: "Accounts",
    currentFolderId: team.id,
  };
  const moving = {
    kind: "folder",
    id: mine.id,
    name: "Payments",
    currentFolderId: team.id,
  };
  const alone = ids(ui.batchDestinationGroups({ ...input, targets: [doc] }));
  assert.ok(alone.includes(mine.id), "a document alone may go into Payments");
  const both = ids(
    ui.batchDestinationGroups({ ...input, targets: [doc, moving] }),
  );
  assert.ok(!both.includes(mine.id), "never into a selected folder");
  assert.ok(both.includes(theirs.id));
  assert.deepEqual(ui.batchDestinationGroups({ ...input, targets: [] }), []);
  assert.equal(ui.sharedCurrentFolder([doc, moving]), team.id);
  assert.equal(
    ui.sharedCurrentFolder([doc, { ...moving, currentFolderId: null }]),
    null,
  );
});

const PREVIEW = (overrides = {}) => ({
  id: `preview-${Math.random()}`,
  destinationFolderId: "dest",
  destinationEtag: '"d"',
  sourceEtag: '"s"',
  broadensAccess: false,
  locksOutDiagramUsers: false,
  blockedRestrictedHistory: false,
  expiresAt: "2026-11-23T12:00:00.000Z",
  ...overrides,
});

test("batch Move previews each item, leaves the blocked ones and acknowledges only where asked", async () => {
  const targets = ["A", "B", "C", "D"].map((name) => ({
    kind: "document",
    id: name,
    name,
    currentFolderId: "here",
  }));
  const previews = {
    A: PREVIEW({ broadensAccess: true, expiresAt: "2026-11-23T12:05:00.000Z" }),
    B: PREVIEW(),
    C: PREVIEW({ blockedRestrictedHistory: true }),
  };
  const asked = [];
  const entries = await ui.previewBatchMove(
    {
      async previewMove(kind, id, destination) {
        asked.push([kind, id, destination]);
        if (!previews[id]) throw new Error("gone");
        return previews[id];
      },
    },
    targets,
    "dest",
    (error) => error.message,
  );
  assert.deepEqual(
    asked.map(([, id]) => id),
    ["A", "B", "C", "D"],
    "one after the other",
  );
  const summary = ui.summarizeBatchPreview(entries);
  assert.deepEqual(
    summary.ready.map((entry) => entry.target.name),
    ["A", "B"],
  );
  assert.deepEqual(summary.blocked, ["C"]);
  assert.deepEqual(summary.refused, [{ names: ["D"], reason: "gone" }]);
  assert.equal(summary.broadens, true);
  assert.equal(summary.locksOut, false);
  assert.equal(summary.expiresAt, "2026-11-23T12:00:00.000Z", "the earliest");

  const sent = [];
  const result = await ui.commitBatchMove(
    {
      async previewMove(kind, id) {
        return previews[id];
      },
      async commitMove(kind, id, body, etag) {
        sent.push({ id, body, etag });
        if (id === "B") throw new Error("Changed meanwhile.");
      },
    },
    summary.ready,
    { exposure: true, drafts: false, lockout: true },
    (error) => error.message,
  );
  assert.deepEqual(result.done, ["A"]);
  assert.deepEqual(result.failed, [
    { name: "B", message: "Changed meanwhile." },
  ]);
  assert.equal(sent[0].body.acknowledgeExposure, true, "A widened access");
  assert.equal(
    sent[0].body.acknowledgeLockout,
    false,
    "A asked no lockout tick",
  );
  assert.equal(sent[1].body.acknowledgeExposure, false, "B asked nothing");
  assert.equal(sent[0].body.previewId, previews.A.id);
  assert.equal(sent[0].etag, previews.A.sourceEtag);
  assert.equal(
    ui.nameList(["A", "B", "C", "D", "E"]),
    "“A”, “B”, “C” and 2 more",
  );
});

test("batch Move says why each refused item stays, once for items with the same reason", () => {
  const entry = (name, error) => ({ target: { name }, error });
  const { ready, refused } = ui.summarizeBatchPreview([
    entry("A", "It may not go to Public."),
    entry("B", "You cannot move this."),
    entry("C", "It may not go to Public."),
  ]);
  assert.deepEqual(ready, []);
  const html = renderToStaticMarkup(h(ui.RefusedItems, { refused }));
  const lines = html
    .split(/<\/[a-z]+>/)
    .map((line) => line.replace(/<[^>]*>/g, ""))
    .filter(Boolean);
  assert.deepEqual(lines, [
    "“A”, “C”: It may not go to Public.",
    "“B”: You cannot move this.",
  ]);
});

test("batch Move checks each item again after a move changed the destination folder", async () => {
  // A fake server: every move bumps the destination's version, and a commit with an older
  // destination ETag is refused, as `move-services.mjs` does (409 stale-base).
  let version = 1;
  const exposure = { A: false, B: false, C: false };
  const server = {
    async previewMove(kind, id, destination) {
      return PREVIEW({
        id: `${id}-${version}`,
        destinationFolderId: destination,
        destinationEtag: `"dest-${version}"`,
        sourceEtag: `"${id}"`,
        broadensAccess: exposure[id],
      });
    },
    async commitMove(kind, id, body) {
      if (body.expectedDestinationEtag !== `"dest-${version}"`)
        throw new Error("Stale destination.");
      version += 1;
    },
  };
  const targets = ["A", "B", "C"].map((name) => ({
    kind: "document",
    id: name,
    name,
    currentFolderId: "here",
  }));
  const ready = ui.summarizeBatchPreview(
    await ui.previewBatchMove(server, targets, "dest", (e) => e.message),
  ).ready;
  const result = await ui.commitBatchMove(
    server,
    ready,
    { exposure: false, drafts: false, lockout: false },
    (error) => error.message,
  );
  assert.deepEqual(result.done, ["A", "B", "C"], "all three move");
  assert.deepEqual(result.failed, []);

  // A fresh check that now widens access, with no tick given, keeps the item where it is.
  version = 1;
  const again = ui.summarizeBatchPreview(
    await ui.previewBatchMove(server, targets, "dest", (e) => e.message),
  ).ready;
  exposure.B = true;
  const widened = await ui.commitBatchMove(
    server,
    again,
    { exposure: false, drafts: false, lockout: false },
    (error) => error.message,
  );
  assert.deepEqual(widened.done, ["A", "C"]);
  assert.deepEqual(widened.failed, [
    { name: "B", message: ui.BATCH_LABELS.changedSinceCheck },
  ]);
});

test("batch Move says once that people will read the mover's drafts, and holds the tick to that", async () => {
  const previews = {
    A: PREVIEW({ broadensAccess: true, opensDrafts: true }),
    B: PREVIEW({ broadensAccess: true, opensDrafts: true }),
    C: PREVIEW({ broadensAccess: true }),
  };
  const sent = [];
  const server = {
    previewMove: async (kind, id) => previews[id],
    commitMove: async (kind, id, body) =>
      sent.push([id, body.acknowledgeExposure]),
  };
  const summaryOf = async (names) =>
    ui.summarizeBatchPreview(
      await ui.previewBatchMove(
        server,
        names.map((name) => ({
          kind: "document",
          id: name,
          name,
          currentFolderId: "here",
        })),
        "dest",
        (e) => e.message,
      ),
    );
  assert.equal((await summaryOf(["C"])).opensDrafts, false);
  const { ready, opensDrafts, broadens } = await summaryOf(["A", "B", "C"]);
  assert.equal(opensDrafts, true);
  assert.equal(broadens, true);
  const commit = (drafts) =>
    ui.commitBatchMove(
      server,
      ready,
      { exposure: true, drafts, lockout: false },
      (error) => error.message,
    );
  assert.deepEqual((await commit(true)).done, ["A", "B", "C"]);
  assert.deepEqual(sent, [
    ["A", true],
    ["B", true],
    ["C", true],
  ]);
  // Ticked for the wider access alone, as when only a fresh check finds the drafts.
  sent.length = 0;
  const result = await commit(false);
  assert.deepEqual(result.done, ["C"]);
  assert.deepEqual(result.failed, [
    { name: "A", message: ui.BATCH_LABELS.changedSinceCheck },
    { name: "B", message: ui.BATCH_LABELS.changedSinceCheck },
  ]);
  assert.deepEqual(sent, [["C", true]]);
});

test("the one confirmation of a move names the drafts when they open, and only then", () => {
  const texts = (drafts) => {
    const html = renderToStaticMarkup(
      h(ui.ExposureWarning, {
        drafts,
        acknowledged: false,
        onAcknowledgedChange() {},
      }),
    );
    assert.equal(html.match(/role="checkbox"/g)?.length, 1, "one checkbox");
    return html
      .split(/<[^>]*>/)
      .map((text) => text.trim())
      .filter(Boolean);
  };
  const people =
    "After this move, at least one person or group may be able to see or do more than today. The new folder can be the reason, or sharing set on an item itself. This can include published diagrams, and new reviewers may also see earlier proposals for diagrams.";
  assert.deepEqual(texts(false), [
    "This move may give more access",
    people,
    "I understand that this move may give more access.",
  ]);
  assert.deepEqual(texts(true), [
    "More people may be able to read your drafts",
    people,
    "After this move, more people may be able to read your unpublished drafts, not only what you published.",
    "I understand that more people may be able to read my drafts.",
  ]);
});

// The server says only whether access widens: no name, no cause, and losing access is not ruled out.
test("the Move windows promise no names, and a move that widens nothing does not say nothing changes", () => {
  assert.equal(
    ui.BATCH_LABELS.moveDescription,
    "Choose where they go. Atlas checks each move first and tells you if anyone may get more access.",
  );
  assert.equal(
    ui.MOVE_LABELS.description,
    "Choose where it goes. Atlas checks the move first and tells you if anyone may get more access.",
  );
  assert.equal(
    ui.MOVE_LABELS.stays,
    "Atlas found nobody who gets more access from this move. People who have access only through the current place may lose it.",
  );
});

test("batch Move to Trash sends each document with its own ETag and names the ones left", async () => {
  const deleted = [];
  const result = await ui.trashBatch(
    {
      async getDocument(id) {
        if (id === "gone") throw new Error("Not found.");
        return { etag: `"etag-${id}"` };
      },
      async deleteDocument(id, etag) {
        deleted.push([id, etag]);
      },
    },
    [
      { id: "one", title: "One", folderId: "f" },
      { id: "gone", title: "Gone", folderId: "f" },
      { id: "two", title: "Two", folderId: "f" },
    ],
    (error) => error.message,
  );
  assert.deepEqual(deleted, [
    ["one", '"etag-one"'],
    ["two", '"etag-two"'],
  ]);
  assert.deepEqual(result.trashedIds, ["one", "two"]);
  assert.deepEqual(result.failed, [{ name: "Gone", message: "Not found." }]);
  assert.equal(ui.BATCH_LABELS.trashTitle(3), "Move 3 items to Trash?");
});

test("a dragged selection drops only where every item may go", () => {
  const fixture = teamFolder();
  const { team, mine, theirs } = fixture;
  const known = [team, mine, theirs];
  const doc = {
    kind: "document",
    id: fixture.own.id,
    name: "Accounts",
    currentFolderId: team.id,
    movable: true,
  };
  const moving = {
    kind: "folder",
    id: mine.id,
    name: "Payments",
    currentFolderId: team.id,
    movable: true,
  };
  ui.setDragging(doc, [doc, moving]);
  assert.deepEqual(ui.currentDragGroup(), [doc, moving]);
  // The document alone may go into Payments; with Payments selected, it may not.
  assert.ok(ui.folderDropAccepts(mine, doc, known));
  assert.ok(!ui.folderDropAccepts(mine, doc, known, ui.currentDragGroup()));
  assert.ok(ui.folderDropAccepts(theirs, doc, known, ui.currentDragGroup()));
  assert.ok(
    !ui.groupDropAllowed([doc, moving], team.id, known),
    "already there",
  );
  // A group of one is no group; the drag's end clears it.
  ui.setDragging(doc, [doc]);
  assert.equal(ui.currentDragGroup(), null);
  ui.setDragging(doc, [doc, moving]);
  ui.setDragging(null);
  assert.equal(ui.currentDragGroup(), null);
  assert.equal(ui.currentDrag(), null);
});

test("the browser marks every selected item and the panel shows the count and the batch actions", () => {
  const fixture = teamFolder();
  const { own, colleagues, mine } = fixture;
  for (const layout of ["list", "grid", "columns"]) {
    ui.explorerStore.set({
      open: true,
      folderId: fixture.team.id,
      layout,
      selection: null,
      multi: null,
    });
    ui.explorerActions.select(own.id);
    ui.explorerActions.toggleSelect(colleagues.id);
    const html = renderShell();
    const browser = browserOf(html);
    assert.match(browser, /aria-multiselectable="true"/, layout);
    for (const id of [own.id, colleagues.id])
      assert.match(
        browser,
        new RegExp(
          `data-explorer-item="${id}"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-explorer-item="${id}"`,
        ),
        `${layout}: ${id} is selected`,
      );
    assert.equal(
      [...browser.matchAll(/aria-selected="true"/g)].length,
      2,
      `${layout}: only the selected items`,
    );
    const panel = html.slice(html.indexOf('data-slot="details-panel"'));
    assert.match(panel, />2 items selected</, layout);
    assert.match(panel, /data-batch-action="move"/, layout);
    assert.match(panel, /data-batch-action="trash"/, layout);
  }
  // With a folder in the selection the panel offers Move only.
  ui.explorerStore.set({ layout: "list", selection: null, multi: null });
  ui.explorerActions.select(own.id);
  ui.explorerActions.toggleSelect(mine.id);
  const panel = renderShell().split('data-slot="details-panel"')[1] ?? "";
  assert.match(panel, /data-batch-action="move"/);
  assert.doesNotMatch(panel, /data-batch-action="trash"/);
});

test("the explorer remembers how far each place was scrolled, for the page's life", () => {
  ui.forgetScrolls();
  assert.equal(
    ui.rememberedScroll("folder:a:"),
    0,
    "a new place starts at the top",
  );
  ui.rememberScroll("folder:a:", 420.4);
  ui.rememberScroll("folder:b:", 80);
  assert.equal(ui.rememberedScroll("folder:a:"), 420);
  assert.equal(ui.rememberedScroll("folder:b:"), 80);
  // Back at the top: nothing to keep.
  ui.rememberScroll("folder:b:", 0);
  assert.equal(ui.rememberedScroll("folder:b:"), 0);
  // The oldest places go first once the memory is full; a place used again is kept.
  for (let n = 0; n < ui.SCROLL_MEMORY_SIZE; n += 1)
    ui.rememberScroll(`folder:${n}:`, 10 + n);
  assert.equal(ui.rememberedScroll("folder:a:"), 0, "the oldest is dropped");
  assert.equal(
    ui.rememberedScroll(`folder:${ui.SCROLL_MEMORY_SIZE - 1}:`),
    109,
  );
  // Another account signed in: nothing of the previous one's is kept.
  ui.setStorageAccount("someone-else");
  assert.equal(ui.rememberedScroll("folder:5:"), 0);
});
