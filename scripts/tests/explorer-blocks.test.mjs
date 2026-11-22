/**
 * DG-165 part 7 — a document's Blocks in the explorer (the twin of the Media location):
 *
 * - the items built from a listing (live blocks only, by title ignoring case, with the listing's
 *   write hint), and a block's facts (kind, created, last changed);
 * - the deep link a selected block opens (`#m/doc/<documentId>/block/<blockId>`);
 * - the path (library path, document, Blocks) and the empty-title rule;
 * - `openBlocks` opens the explorer on the location, and a library folder, Media or the catalog
 *   chosen afterwards leaves it;
 * - the keys: Backspace leaves Blocks for the document;
 * - a block's menu: Open for all, Rename… and Delete… for a writer.
 */
import "./helpers/ssr-client-stores.mjs";
import "./helpers/ssr-client-snapshots.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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
  await runnerImport(`${root}/scripts/tests/helpers/explorer-blocks-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const DOC = uuid(8100);
const when = "2026-11-20T09:30:00Z";
const later = "2026-11-21T10:00:00Z";
let n = 8200;
const block = (title, kind, extra = {}) => {
  const id = uuid(n++);
  return {
    id,
    ref: `blk/${id}`,
    kind,
    title,
    deleted: false,
    createdAt: when,
    createdBy: null,
    revision: {
      id: uuid(n++),
      number: 3,
      contentHash: `sha256:${"a".repeat(64)}`,
      createdAt: later,
      createdBy: null,
    },
    pinnedInHead: true,
    ...extra,
  };
};
const pricing = block("pricing plans", "pricing");
const Chart = block("Chart of sales", "chart");
const table = block("Data", "datatable");
const gone = block("Removed", "hero", { deleted: true });
const listing = (canWrite = true) => ({
  documentId: DOC,
  revisionId: uuid(8001),
  canWrite,
  limits: { maxBlocks: 500, titleCharacters: 80, definitionBytes: {} },
  blocks: [table, pricing, gone, Chart],
});

test("items: live blocks only, by title ignoring case, one kind of row", () => {
  const items = ui.blocksExplorerItems(DOC, listing());
  assert.deepEqual(
    items.map((i) => [i.kind, i.id]),
    [
      ["block-item", Chart.id],
      ["block-item", table.id],
      ["block-item", pricing.id],
    ],
  );
  assert.equal(items[0].documentId, DOC);
  assert.equal(items[0].canWrite, true);
  assert.equal(ui.blocksExplorerItems(DOC, listing(false))[0].canWrite, false);
  assert.deepEqual(
    ui.blocksExplorerItems(DOC, { ...listing(), blocks: [gone] }),
    [],
  );
});

test("facts: the title, the kind's name, created and last-changed times", () => {
  const [first] = ui.blocksExplorerItems(DOC, listing());
  const facts = ui.itemFacts(first, null);
  assert.equal(facts.name, "Chart of sales");
  assert.equal(facts.kind, "Chart");
  assert.equal(facts.createdAt, when);
  assert.equal(facts.updatedAt, later);
  assert.equal(facts.owner, null);
  // The list shows the version in its Status cell.
  assert.equal(facts.status, "v3");
  assert.equal(ui.blockKindLabel(pricing), "Pricing table");
});

test("a selected block opens by its deep link", () => {
  assert.equal(
    ui.blockItemHref({ documentId: DOC, id: Chart.id }),
    `#m/doc/${DOC}/block/${Chart.id}`,
  );
});

test("path: library folders, the document, Blocks; the glyph is the kind's", () => {
  const crumbs = ui.blocksCrumbs({
    libraryPath: [fx.personalPlain],
    documentId: DOC,
    documentTitle: "Plan",
  });
  assert.deepEqual(
    crumbs.map((c) => [c.kind, c.name ?? c.folder.id]),
    [
      ["library", fx.personalPlain.id],
      ["document", "Plan"],
      ["blocks", "Blocks"],
    ],
  );
  const [first] = ui.blocksExplorerItems(DOC, listing());
  assert.equal(typeof ui.itemGlyph(first), "object");
  assert.equal(ui.BLOCKS_EXPLORER_LABELS.empty, "No blocks yet");
});

test("openBlocks opens the explorer on the location; other places leave it", () => {
  ui.explorerStore.set({
    open: false,
    folderId: null,
    selection: "x",
    media: { documentId: DOC, folderId: null },
    blocks: null,
  });
  ui.explorerActions.openBlocks(DOC, Chart.id);
  let state = ui.explorerStore.get();
  assert.equal(state.open, true);
  assert.deepEqual(state.blocks, { documentId: DOC });
  assert.equal(state.media, null);
  assert.equal(state.selection, Chart.id);
  assert.equal(ui.explorerPlace(state, "f"), `blocks:${DOC}`);
  // Media replaces Blocks, and a library folder (also the one shown) leaves it.
  ui.explorerActions.openMedia(DOC);
  assert.equal(ui.explorerStore.get().blocks, null);
  ui.explorerActions.openBlocks(DOC);
  assert.equal(ui.explorerStore.get().selection, null);
  const shown = ui.explorerStore.get().folderId ?? fx.personalPlain.id;
  ui.explorerStore.set({ folderId: shown });
  ui.explorerActions.setFolder(shown);
  state = ui.explorerStore.get();
  assert.equal(state.blocks, null);
  ui.explorerActions.openBlocks(DOC);
  ui.explorerActions.enterCatalog("generic");
  assert.equal(ui.explorerStore.get().blocks, null);
});

test("keys: Backspace in Blocks leaves for the document", () => {
  const key = (blocks) =>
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
        blocks,
      },
    );
  assert.deepEqual(key(true), { kind: "leave-blocks" });
  // Without the location the library's own Backspace applies.
  assert.notEqual(key(undefined)?.kind, "leave-blocks");
});

test("the explorer's menu for a block is Open, plus Rename… and Delete… for a writer", () => {
  const menu = (canWrite) => {
    const [item] = ui.blocksExplorerItems(DOC, listing(canWrite));
    return ui.explorerMenuItems(null, item, fx.known, ui.folderActionSets);
  };
  assert.deepEqual(menu(true), ["open", "rename", "delete"]);
  assert.deepEqual(menu(false), ["open"]);
});

test("menu: Open for everyone; Rename… and Delete… only for a writer", () => {
  assert.deepEqual(ui.blockMenuItems({ canWrite: true }), [
    "open",
    "rename",
    "delete",
  ]);
  assert.deepEqual(ui.blockMenuItems({ canWrite: false }), ["open"]);
  assert.equal(ui.BLOCKS_EXPLORER_LABELS.versionColumn, "Version");
});
