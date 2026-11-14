/**
 * DG-157 task 7 — a document's Media in the explorer (concept RS-13 §5):
 *
 * - the items built from a listing (kinds, folders first, names ignoring case, one level);
 * - the path of a nested Media folder (library path, document, Media, sub-folders);
 * - each item's menu, for a writer and for a reader;
 * - Delete of a picture the text uses is refused with no request; a free picture is deleted
 *   under the ETag of the listing's row; Rename and Move send theirs;
 * - the move choices leave out the folder itself and everything under it;
 * - `openMedia` opens the explorer on the folder with the item selected, and a library folder
 *   chosen afterwards leaves Media;
 * - the keys: Backspace goes up the Media folders, then back to the document;
 * - the card: a picture's preview, facts and buttons, and a reader's card without changes.
 */
import "./helpers/ssr-client-stores.mjs";
import "./helpers/ssr-client-snapshots.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import * as fx from "./helpers/explorer-menus-fixtures.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/explorer-media-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const DOC = uuid(7100);
const when = "2026-10-17T09:30:00Z";
let n = 7200;
const folderRow = (name, parentId = null) => ({
  id: uuid(n++),
  parentId,
  name,
  createdAt: when,
  etag: `"f${n}"`,
});
const itemRow = (name, folderId = null, extra = {}) => ({
  id: uuid(n++),
  folderId,
  name,
  kind: "picture",
  assetId: uuid(n++),
  contentType: "image/png",
  byteLength: 1536,
  contentHash: "a".repeat(64),
  createdAt: when,
  createdBy: null,
  linkedInHead: false,
  etag: `"i${n}"`,
  ...extra,
});

const diagrams = folderRow("diagrams");
const Arch = folderRow("Arch");
const arch2 = folderRow("arch-2", Arch.id);
const arch3 = folderRow("deep", arch2.id);
const alpha = folderRow("alpha");
const used = itemRow("used.png", null, { linkedInHead: true });
const free = itemRow("Free.png");
const inArch = itemRow("inside.png", Arch.id);
const listing = (canWrite = true) => ({
  documentId: DOC,
  revisionId: "00000000-0000-4000-8000-000000000306",
  canWrite,
  limits: { maxPictureBytes: 1, maxItems: 1000, maxFolders: 100, maxDepth: 4 },
  folders: [diagrams, Arch, arch2, arch3, alpha],
  items: [free, used, inArch],
});

test("items: folders first, then pictures, each by name ignoring case, one level", () => {
  const top = ui.mediaExplorerItems(DOC, listing(), null);
  assert.deepEqual(
    top.map((i) => [i.kind, i.id]),
    [
      ["media-folder", alpha.id],
      ["media-folder", Arch.id],
      ["media-folder", diagrams.id],
      ["media-item", free.id],
      ["media-item", used.id],
    ],
  );
  const nested = ui.mediaExplorerItems(DOC, listing(), Arch.id);
  assert.deepEqual(
    nested.map((i) => i.id),
    [arch2.id, inArch.id],
  );
  assert.equal(top[0].documentId, DOC);
  assert.equal(top[0].canWrite, true);
  // A folder that is gone shows the top level.
  assert.equal(
    ui.mediaExplorerItems(DOC, listing(), uuid(1)).length,
    top.length,
  );
  assert.equal(ui.resolveMediaFolderId(listing(), uuid(1)), null);
});

test("path: library folders, the document, Media, then the sub-folders", () => {
  const mediaPath = ui.mediaFolderPath(listing(), arch3.id);
  assert.deepEqual(
    mediaPath.map((f) => f.name),
    ["Arch", "arch-2", "deep"],
  );
  const crumbs = ui.mediaCrumbs({
    libraryPath: [fx.personalRoot, fx.personalPlain],
    documentId: DOC,
    documentTitle: "Spec",
    mediaPath,
  });
  assert.deepEqual(
    crumbs.map((c) => (c.kind === "library" ? c.folder.name : c.name)),
    ["Personal", "Projects", "Spec", "Media", "Arch", "arch-2", "deep"],
  );
  assert.deepEqual(
    crumbs.map((c) => c.kind),
    [
      "library",
      "library",
      "document",
      "media",
      "media-folder",
      "media-folder",
      "media-folder",
    ],
  );
});

test("menus: a writer changes things, a reader changes nothing", () => {
  const [folder, , , picture] = ui.mediaExplorerItems(DOC, listing(), null);
  assert.deepEqual(ui.mediaMenuItems(folder), [
    "open",
    "rename",
    "move",
    "delete",
  ]);
  assert.deepEqual(ui.mediaMenuItems(picture), [
    "promote",
    "rename",
    "move",
    "delete",
  ]);
  const [rFolder, , , rPicture] = ui.mediaExplorerItems(
    DOC,
    listing(false),
    null,
  );
  assert.deepEqual(ui.mediaMenuItems(rFolder), ["open"]);
  assert.deepEqual(ui.mediaMenuItems(rPicture), []);
  // The explorer's own menu list says the same, and the entries follow it.
  assert.deepEqual(
    ui.explorerMenuItems(null, picture, [], ui.folderActionSets(null, null)),
    ui.mediaMenuItems(picture),
  );
  assert.deepEqual(
    ui.mediaEntries(picture).map((e) => e.id),
    ["promote", "rename", "move", "delete"],
  );
  // A writer uploads pictures (the upload dialog, filing only) and makes folders.
  assert.deepEqual(ui.mediaNewItems(true), [
    "upload-pictures",
    "new-media-folder",
  ]);
  assert.deepEqual(ui.mediaNewItems(false), []);
});

test("move choices leave out the folder and everything under it", () => {
  const names = (options) => options.map((o) => [o.label, o.depth, o.current]);
  const forArch = ui.mediaMoveOptions(listing(), {
    kind: "folder",
    folder: Arch,
  });
  assert.deepEqual(names(forArch), [
    ["Media", 0, true],
    ["alpha", 1, false],
    ["diagrams", 1, false],
  ]);
  const forDeep = ui.mediaMoveOptions(listing(), {
    kind: "folder",
    folder: arch3,
  });
  assert.deepEqual(
    forDeep.map((o) => o.label),
    ["Media", "alpha", "Arch", "arch-2", "diagrams"],
  );
  assert.equal(forDeep.find((o) => o.label === "arch-2").current, true);
  const forPicture = ui.mediaMoveOptions(listing(), {
    kind: "item",
    item: inArch,
  });
  assert.equal(forPicture.length, 6);
  assert.equal(forPicture.find((o) => o.label === "Arch").current, true);
});

test("delete in use is refused with no request; others use the listing's ETag", async () => {
  const sent = [];
  const client = {
    deleteMediaItem: async (...args) => void sent.push(["item", ...args]),
    deleteMediaFolder: async (...args) => void sent.push(["folder", ...args]),
    updateMediaItem: async (...args) =>
      void sent.push(["update-item", ...args]),
    updateMediaFolder: async (...args) =>
      void sent.push(["update-folder", ...args]),
  };
  const items = ui.mediaExplorerItems(DOC, listing(), null);
  const find = (id) => items.find((i) => i.id === id);
  await assert.rejects(
    ui.deleteMediaTarget(find(used.id), client),
    (error) =>
      ui.mediaErrorMessage(error) ===
      "This picture is used in the document. Remove it from the text first.",
  );
  assert.deepEqual(sent, [], "nothing was sent for a picture in use");

  // The listing held now has newer ETags than the row the menu was built from.
  ui.mediaActions.reset();
  const held = {
    ...listing(),
    items: listing().items.map((i) => ({ ...i, etag: `"new-${i.id}"` })),
    folders: listing().folders.map((f) => ({ ...f, etag: `"new-${f.id}"` })),
  };
  ui.mediaStore.set({
    documents: {
      [DOC]: {
        status: "ready",
        error: null,
        stale: false,
        listing: held,
      },
    },
  });
  ui.configureManaged({
    client: { listDocumentMedia: async () => held },
  });
  await ui.deleteMediaTarget(find(free.id), client);
  await ui.renameMediaTarget(find(free.id), "New name", client);
  await ui.moveMediaTarget(find(free.id), Arch.id, client);
  await ui.deleteMediaTarget(find(alpha.id), client);
  await ui.moveMediaTarget(find(Arch.id), null, client);
  assert.deepEqual(sent, [
    ["item", DOC, free.id, `"new-${free.id}"`],
    ["update-item", DOC, free.id, { name: "New name" }, `"new-${free.id}"`],
    ["update-item", DOC, free.id, { folderId: Arch.id }, `"new-${free.id}"`],
    ["folder", DOC, alpha.id, `"new-${alpha.id}"`],
    ["update-folder", DOC, Arch.id, { parentId: null }, `"new-${Arch.id}"`],
  ]);
  ui.mediaActions.reset();
});

test("a server refusal reads as its sentence", () => {
  assert.equal(
    ui.mediaErrorMessage(
      new ui.ManagedApiError(409, "conflict", "The folder is not empty."),
    ),
    "The folder is not empty.",
  );
  assert.equal(ui.mediaErrorMessage(new ui.MediaRefusal("Nope.")), "Nope.");
});

test("sizes read in units", () => {
  assert.equal(ui.formatBytes(1), "1 byte");
  assert.equal(ui.formatBytes(512), "512 bytes");
  assert.equal(ui.formatBytes(1536), "1.5 KB");
  assert.equal(ui.formatBytes(1024), "1 KB");
  assert.equal(ui.formatBytes(12 * 1024 * 1024), "12 MB");
  assert.equal(ui.pictureTypeLabel("image/svg+xml"), "SVG");
});

test("openMedia opens the explorer on the folder with the item selected", () => {
  ui.explorerStore.set({
    open: false,
    folderId: null,
    selection: "x",
    media: null,
  });
  ui.explorerActions.openMedia(DOC, Arch.id, inArch.id);
  const state = ui.explorerStore.get();
  assert.equal(state.open, true);
  assert.deepEqual(state.media, { documentId: DOC, folderId: Arch.id });
  assert.equal(state.selection, inArch.id);
  ui.explorerActions.openMedia(DOC);
  assert.deepEqual(ui.explorerStore.get().media, {
    documentId: DOC,
    folderId: null,
  });
  assert.equal(ui.explorerStore.get().selection, null);
  ui.explorerActions.setMediaFolder(alpha.id, free.id);
  assert.equal(ui.explorerStore.get().media.folderId, alpha.id);
  assert.equal(ui.explorerStore.get().selection, free.id);
  // Choosing a library folder leaves Media, also the folder already shown.
  const shown = ui.explorerStore.get().folderId ?? fx.personalPlain.id;
  ui.explorerStore.set({ folderId: shown });
  ui.explorerActions.setFolder(shown);
  assert.equal(ui.explorerStore.get().media, null);
});

test("keys: Backspace goes up the Media folders, then back to the document", () => {
  const key = (media) =>
    ui.browserKeyAction(
      {
        key: "Backspace",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
      },
      {
        items: [],
        index: -1,
        fromControl: false,
        layout: "grid",
        columns: () => 1,
        folder: fx.personalPlain,
        known: fx.known,
        media,
      },
    );
  assert.deepEqual(key({ folderId: arch2.id, parentId: Arch.id }), {
    kind: "media-parent",
    parentId: Arch.id,
    from: arch2.id,
  });
  assert.deepEqual(key({ folderId: Arch.id, parentId: null }), {
    kind: "media-parent",
    parentId: null,
    from: Arch.id,
  });
  assert.deepEqual(key({ folderId: null, parentId: null }), {
    kind: "leave-media",
  });
  // F2 and Delete reach the item's own entries.
  const items = ui.mediaExplorerItems(DOC, listing(), null);
  const ctx = {
    items,
    index: 3,
    fromControl: false,
    layout: "list",
    columns: () => 1,
    folder: fx.personalPlain,
    known: fx.known,
    media: { folderId: null, parentId: null },
  };
  const press = (k) =>
    ui.browserKeyAction(
      {
        key: k,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
      },
      ctx,
    );
  assert.equal(press("F2").kind, "rename");
  assert.equal(press("Delete").kind, "trash");
  assert.equal(press("Enter").kind, "open");
});

// ── The card ────────────────────────────────────────────────────────────────────────────

function card(selection, canWrite = true, folderId = null) {
  ui.mediaActions.reset();
  ui.configureManaged({});
  ui.mediaStore.set({
    documents: {
      [DOC]: {
        status: "ready",
        error: null,
        stale: false,
        listing: listing(canWrite),
      },
    },
  });
  ui.explorerStore.set({
    open: true,
    media: { documentId: DOC, folderId },
    selection,
  });
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: fx.sessions.owner },
      h(ui.ExplorerPanel, { folder: null }),
    ),
  );
}

const fact = (html, term) => {
  const match = html.match(
    new RegExp(`<dt[^>]*>${term}</dt><dd[^>]*>(.*?)</dd>`),
  );
  return match ? match[1].replace(/<[^>]+>/g, "") : null;
};
/** The card's actions: its main button (none here), then its "…" menu's entries. */
const actions = (html) => [
  ...[...html.matchAll(/data-detail-action="([^"]+)"/g)].map((m) => m[1]),
  ...[...html.matchAll(/data-menu-items="([^"]*)"/g)].flatMap((m) =>
    m[1].split(" ").filter(Boolean),
  ),
];

test("a picture's card previews it and offers Promote, Rename, Move and Delete", () => {
  const html = card(used.id);
  assert.match(html, /data-detail-kind="media-item"/);
  // A picture the listing's revision links is shown through that revision
  // (so a reader of the published revision sees it); one no revision links
  // yet without a revision (only a writer gets it).
  assert.ok(
    html.includes(
      `src="/api/v1/assets/${used.assetId}/content?revisionId=${listing().revisionId}"`,
    ),
  );
  assert.ok(
    card(free.id).includes(`src="/api/v1/assets/${free.assetId}/content"`),
  );
  assert.equal(fact(html, "Type"), "PNG");
  assert.equal(fact(html, "Size"), "1.5 KB");
  assert.equal(fact(html, "Used in the document"), "Yes");
  assert.ok(fact(html, "Added"));
  assert.deepEqual(actions(html), ["promote", "rename", "move", "delete"]);
  assert.equal(fact(card(free.id), "Used in the document"), "No");
  // Only the selected picture is previewed.
  assert.equal(card(null).includes("<img"), false);
});

test("a reader sees the card and the preview but no change", () => {
  const html = card(free.id, false);
  assert.ok(html.includes("<img"));
  assert.deepEqual(actions(html), []);
  assert.ok(html.includes("You can view this Media but not change it."));
  const folderCard = card(Arch.id, false);
  assert.deepEqual(actions(folderCard), []);
});

test("a folder's card offers Rename, Move and Delete (Open is the browser's)", () => {
  const html = card(Arch.id);
  assert.match(html, /data-detail-kind="media-folder"/);
  assert.deepEqual(actions(html), ["rename", "move", "delete"]);
  // Nothing selected inside a folder: the card describes the folder shown.
  assert.match(card(null, true, Arch.id), /data-detail-kind="media-folder"/);
});

// ── Review round 1 ──────────────────────────────────────────────────────────────────────

const seed = (documentId, listingValue) =>
  ui.mediaStore.set({
    documents: {
      [documentId]: {
        status: "ready",
        error: null,
        stale: false,
        listing: listingValue,
      },
    },
  });

test("entering Media reads the listing again, also when one is held", async () => {
  ui.mediaActions.reset();
  let reads = 0;
  ui.configureManaged({
    client: {
      listDocumentMedia: async () => {
        reads += 1;
        return listing();
      },
    },
  });
  seed(DOC, listing());
  ui.explorerActions.openMedia(DOC);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(reads, 1, "a held ready listing is not trusted on entry");
  ui.mediaActions.reset();
});

test("another account does not see the previous account's Media or dialog", () => {
  ui.setStorageAccount({ tenantId: "t", id: "first" });
  seed(DOC, listing());
  ui.mediaRequests.open({
    kind: "delete",
    target: ui.mediaExplorerItems(DOC, listing(), null)[3],
    trigger: null,
  });
  assert.ok(ui.mediaRequests.current());
  ui.setStorageAccount({ tenantId: "t", id: "second" });
  assert.deepEqual(ui.mediaStore.get().documents, {});
  assert.equal(ui.mediaRequests.current(), null);
  ui.setStorageAccount(null);
});

test("a picture in use gets a Close-only dialog, any other a confirmation", () => {
  const items = ui.mediaExplorerItems(DOC, listing(), null);
  const get = (id) => items.find((i) => i.id === id);
  assert.equal(ui.mediaDeleteDialogMode(get(used.id)), "refused");
  assert.equal(ui.mediaDeleteDialogMode(get(free.id)), "confirm");
  assert.equal(ui.mediaDeleteDialogMode(get(Arch.id)), "confirm");
});

test("the Media list follows the explorer's sort: folders first, then by the chosen column", () => {
  ui.mediaActions.reset();
  const early = itemRow("b-early.png", null, {
    createdAt: "2026-10-01T08:00:00Z",
  });
  const late = itemRow("a-late.png", null, {
    createdAt: "2026-10-16T08:00:00Z",
  });
  seed(DOC, { ...listing(), folders: [alpha], items: [late, early] });
  const names = (sort) => {
    ui.explorerActions.setSort(sort);
    let seen = null;
    function Probe() {
      seen = ui
        .useMediaBrowserListing({ documentId: DOC, folderId: null })
        .items.map((i) =>
          i.kind === "media-folder" ? i.folder.name : i.item.name,
        );
      return null;
    }
    renderToStaticMarkup(h(Probe));
    return seen;
  };
  assert.deepEqual(names({ key: "name", direction: "ascending" }), [
    "alpha",
    "a-late.png",
    "b-early.png",
  ]);
  assert.deepEqual(names({ key: "name", direction: "descending" }), [
    "alpha",
    "b-early.png",
    "a-late.png",
  ]);
  assert.deepEqual(names({ key: "created", direction: "ascending" }), [
    "alpha",
    "b-early.png",
    "a-late.png",
  ]);
  assert.deepEqual(names({ key: "created", direction: "descending" }), [
    "alpha",
    "a-late.png",
    "b-early.png",
  ]);
  ui.explorerActions.setSort({ key: "name", direction: "ascending" });
  ui.mediaActions.reset();
});

test("leaving Media always lands in a library folder", () => {
  assert.deepEqual(
    ui.mediaLeaveTarget(
      { id: DOC, title: "Spec", folderId: fx.personalPlain.id },
      fx.personalRoot.id,
    ),
    { folderId: fx.personalPlain.id, select: DOC },
  );
  // The document could not be read: the library folder already shown is used.
  assert.deepEqual(ui.mediaLeaveTarget(null, fx.personalRoot.id), {
    folderId: fx.personalRoot.id,
    select: null,
  });
});
