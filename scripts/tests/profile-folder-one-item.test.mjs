/**
 * DG-315 — a project or a product is one item (owner decisions 2026-11-05: "In the UI a Project
 * is a Project, one asset item"; for products "Show only sub-products"):
 *
 * - a project shows nothing beneath it: the Explorer opens no column for it and takes no drop
 *   onto it;
 * - a product shows only its sub-products (child folders that are products themselves), never
 *   its documents, pictures or other folders; without sub-products it is one item like a
 *   project, with them it opens a column that lists only them;
 * - an ordinary folder is unchanged.
 *
 * The sidebar tree reads the same rule (`managed-ui-render.test.mjs` draws it). Pure: no store
 * is read and no request is made.
 */
import "./helpers/ssr-client-stores.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import * as fx from "./helpers/explorer-menus-fixtures.mjs";
import { folder } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/profile-folder-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const parent = fx.publicPlain;
const project = folder({
  name: "Atlas",
  parentId: parent.id,
  profile: { kind: "project", documentId: "project-file" },
});
const projectPlain = folder({ name: "Notes", parentId: project.id });
const product = folder({
  name: "Analytics",
  parentId: parent.id,
  profile: { kind: "product", documentId: "product-file" },
});
const subProduct = folder({
  name: "Dashboards",
  parentId: product.id,
  profile: { kind: "product", documentId: "sub-product-file" },
});
const productPlain = folder({ name: "Pictures", parentId: product.id });
const plain = folder({ name: "Reference", parentId: parent.id });
const known = [
  ...fx.known,
  project,
  projectPlain,
  product,
  subProduct,
  productPlain,
  plain,
];

/** A ready page of `folderId`'s documents: one listing of each kind. */
function documents(folderId) {
  return {
    status: "ready",
    error: null,
    items: [
      { ...fx.publishedDraft, folderId, title: "About" },
      { ...fx.library, folderId, title: "Overview" },
    ],
    cursors: { mine: null, "shared-drafts": null, library: null },
  };
}
const items = (of) => ui.explorerItems(of, known, documents(of.id));
const byId = (list, id) => list.find((item) => item.id === id);

test("the rule: a project shows nothing, a product only its sub-products, a folder everything", () => {
  const under = (of) =>
    ui
      .shownChildFolders(
        of,
        known.filter((f) => f.parentId === of.id),
      )
      .map((f) => f.name);
  assert.deepEqual(under(project), []);
  assert.deepEqual(under(product), ["Dashboards"]);
  assert.deepEqual(under(parent).sort(), ["Analytics", "Atlas", "Reference"]);
  assert.equal(ui.isOneItemFolder(project, [projectPlain]), true);
  assert.equal(ui.isOneItemFolder(product, [subProduct, productPlain]), false);
  assert.equal(ui.isOneItemFolder(product, [productPlain]), true);
  assert.equal(ui.isOneItemFolder(subProduct, []), true);
  assert.equal(ui.isOneItemFolder(plain, []), false);
  assert.equal(ui.profilePageOf(project), "project-file");
  assert.equal(ui.profilePageOf(product), "product-file");
  assert.equal(ui.profilePageOf(plain), null);
});

test("the Explorer: a project opens no column, a product with sub-products opens a column of only them", () => {
  const listed = items(parent);
  const projectItem = byId(listed, project.id);
  const productItem = byId(listed, product.id);
  const plainItem = byId(listed, plain.id);
  assert.equal(projectItem.oneItem, true);
  assert.equal(ui.opensColumn(projectItem), false);
  assert.equal(productItem.oneItem, undefined);
  assert.equal(ui.opensColumn(productItem), true);
  assert.equal(ui.opensColumn(plainItem), true);
  // A project is one item even where a list made it without the flag.
  assert.equal(
    ui.opensColumn({ kind: "folder", id: project.id, folder: project }),
    false,
  );

  // A product's column: its sub-product only, no documents and no other folder.
  const inProduct = items(product);
  assert.deepEqual(
    inProduct.map((item) => `${item.kind}:${item.id}`),
    [`folder:${subProduct.id}`],
  );
  // A sub-product without sub-products of its own is one item.
  assert.equal(inProduct[0].oneItem, true);
  assert.equal(ui.opensColumn(inProduct[0]), false);
  // A project's own listing, should it be asked for, is empty.
  assert.deepEqual(items(project), []);
  // An ordinary folder still lists its documents.
  assert.equal(
    items(plain).filter((item) => item.kind === "document").length,
    2,
  );
});

test("nothing is dropped onto a project or a product; an ordinary folder still takes a drop", () => {
  const listed = items(parent);
  assert.equal(ui.explorerDropTarget(byId(listed, project.id)), null);
  assert.equal(ui.explorerDropTarget(byId(listed, product.id)), null);
  assert.equal(ui.explorerDropTarget(byId(listed, plain.id)), plain);
});
