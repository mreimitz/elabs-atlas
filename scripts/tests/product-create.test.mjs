/**
 * DG-256: where "New product…" is offered and what its form checks (`product-create.ts`), and
 * the folder menus that carry it.
 *
 * - offered in any folder of the caller's own Personal tree (the root included) (everyone who may create
 *   folders) and in and below Public › Products to those who create there (an administrator);
 *   inside a product folder (a sub-product), never inside a project folder;
 * - the slug follows the name until the person edits it; a summary over 1000 characters is
 *   named before anything is sent;
 * - the menus keep the definition's order with the new entry;
 * - a product folder's tile shows the product's summary under its name, not on its cover.
 * - DG-315: a new product (and a new project) opens what a click on its item opens under the
 *   one-item rule: its page, the explorer closed, never its folder.
 *
 * Pure: no store is read and no request is made.
 */
// First: the client-only stores evaluate with their client snapshot.
import "./helpers/ssr-client-stores.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import * as fx from "./helpers/explorer-menus-fixtures.mjs";
import { folder, uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const ui = await load("scripts/tests/helpers/shared-action-menus-entry.ts");
const create = await load("src/managed/product/product-create.ts");
const facts = await load("src/managed/profile/profile-facts.ts");
const opening = await load("src/managed/profile/open-created-page.ts");

const me = fx.personalRoot.ownerIds[0];
const personalDocuments = folder({
  name: "Documents",
  parentId: fx.personalRoot.id,
  ownerIds: [me],
});
const personalSub = folder({
  name: "Customer work",
  parentId: personalDocuments.id,
  ownerIds: [me],
});
const projectFolder = {
  ...folder({ name: "Atlas", parentId: personalDocuments.id, ownerIds: [me] }),
  profile: {
    kind: "project",
    documentId: uuid(),
    name: "Atlas",
    slug: "atlas",
    iconDocumentId: null,
    stage: "building",
    type: "software",
  },
};
const insideProject = folder({
  name: "Media",
  parentId: projectFolder.id,
  ownerIds: [me],
});
const publicProducts = folder({
  name: "Products",
  parentId: fx.publicRoot.id,
  slot: "public-products",
});
const publicGroup = folder({ name: "Analytics", parentId: publicProducts.id });
const productId = uuid();
const publicProduct = {
  ...folder({ name: "Acme Sense", parentId: publicGroup.id }),
  profile: {
    kind: "product",
    documentId: productId,
    name: "Acme Sense",
    slug: "acme-sense",
    iconDocumentId: null,
    stage: null,
    type: null,
  },
};
const publicProjects = folder({
  name: "Projects",
  parentId: fx.publicRoot.id,
  slot: "public-projects",
});
const known = [
  ...fx.known,
  personalDocuments,
  personalSub,
  projectFolder,
  insideProject,
  publicProducts,
  publicGroup,
  publicProduct,
  publicProjects,
];

const offeredIn = (session, target) => {
  const sets = ui.folderActionSets(session, fx.personalRoot.id);
  const { items } = ui.folderMenu(session, target, known, sets, "tree");
  return items.includes("new-product");
};

test("New product… is offered where the server accepts a product", () => {
  const places = [
    personalDocuments,
    personalSub,
    projectFolder,
    insideProject,
    fx.personalRoot,
    fx.personalDiagrams,
    fx.personalPlain,
    publicProducts,
    publicGroup,
    publicProduct,
    publicProjects,
    fx.publicRoot,
    fx.publicPlain,
  ];
  const offered = (session) =>
    places.filter((f) => offeredIn(session, f)).map((f) => f.name);
  // The Personal owner (DG-297): any folder of the Personal tree, the root included, never
  // inside a project; no Public.
  assert.deepEqual(offered(fx.sessions.owner), [
    "Documents",
    "Customer work",
    "Personal",
    "Diagrams",
    "Projects",
  ]);
  // An administrator: the same in their Personal tree, plus Public › Products and below it.
  assert.deepEqual(offered(fx.sessions.admin), [
    "Documents",
    "Customer work",
    "Personal",
    "Diagrams",
    "Projects",
    "Products",
    "Analytics",
    "Acme Sense",
  ]);
  // Someone who may not create folders is offered nothing.
  assert.deepEqual(offered(fx.viewer), []);
});

test("the pure gate: any Personal folder, the root included,, or Public › Products and below", () => {
  const here = (target, personal) =>
    create.productCreateHere(target, known, { personal });
  assert.equal(here(personalDocuments, true), true);
  assert.equal(here(personalSub, true), true);
  assert.equal(here(fx.personalDiagrams, true), true);
  assert.equal(here(fx.personalRoot, true), true);
  assert.equal(here(projectFolder, true), false);
  assert.equal(here(insideProject, true), false);
  assert.equal(here(publicProducts, false), true);
  assert.equal(here(publicGroup, false), true);
  // A product inside a product is its sub-product.
  assert.equal(here(publicProduct, false), true);
  assert.equal(here(publicProjects, false), false);
  assert.equal(here(fx.publicPlain, false), false);
  // A Public set never offers it in Personal, and the reverse.
  assert.equal(here(publicProducts, true), false);
  assert.equal(here(personalDocuments, false), false);
  assert.equal(create.inProjectFolder(insideProject.id, known), true);
  assert.equal(create.inProjectFolder(publicProduct.id, known), false);
});

test("the menus show New product… in the New group, after New project…", () => {
  const sets = ui.folderActionSets(fx.sessions.owner, fx.personalRoot.id);
  const { actions, items } = ui.folderMenu(
    fx.sessions.owner,
    personalDocuments,
    known,
    sets,
    "explorer",
  );
  const entries = ui.folderSurfaceEntries(
    "new-menu",
    personalDocuments,
    actions,
    items,
    known,
  );
  const ids = entries.map((entry) => entry.id);
  assert.deepEqual(ui.menuOrderProblems("folder", ids), []);
  assert.deepEqual(
    ids.slice(ids.indexOf("new-folder"), ids.indexOf("new-folder") + 3),
    ["new-folder", "new-project", "new-product"],
  );
  const entry = entries.find((e) => e.id === "new-product");
  assert.equal(entry.label, create.PRODUCT_CREATE_LABELS.menu);
  assert.equal(entry.dialog, true);
});

test('inside Public › Products the Create menu names its folder entry "New folder…", never "Group"', () => {
  // Owner decision 2026-10-31. A product itself offers no New folder… (DG-315, owner 2026-11-05:
  // its row shows only sub-products, so a folder made inside it would not be seen).
  const sets = ui.folderActionSets(fx.sessions.admin, fx.personalRoot.id);
  for (const target of [publicProducts, publicGroup, publicProduct]) {
    const { actions, items } = ui.folderMenu(
      fx.sessions.admin,
      target,
      known,
      sets,
      "explorer",
    );
    const entries = ui.folderSurfaceEntries(
      "new-menu",
      target,
      actions,
      items,
      known,
    );
    const folderEntry = entries.find((e) => e.id === "new-folder");
    assert.equal(
      folderEntry?.label,
      target === publicProduct ? undefined : "New folder…",
      target.name,
    );
    assert.ok(
      entries.every((e) => !/group/i.test(String(e.label))),
      target.name,
    );
    assert.ok(
      entries.some((e) => e.id === "new-product"),
      target.name,
    );
  }
});

test("the slug follows the name until edited; an emptied slug follows again", () => {
  let form = create.EMPTY_PRODUCT_FORM;
  form = create.withProductName(form, "Acme Sense – Café");
  assert.equal(form.slug, "acme-sense-cafe");
  form = create.withProductSlug(form, "sense");
  assert.equal(form.slugEdited, true);
  form = create.withProductName(form, "Acme Sense 2");
  assert.equal(form.slug, "sense");
  form = create.withProductSlug(form, "");
  assert.equal(form.slugEdited, false);
  assert.equal(form.slug, "acme-sense-2");
});

test("the form names what is wrong per field and sends nothing until fixed", () => {
  assert.deepEqual(create.productFormProblems(create.EMPTY_PRODUCT_FORM), {
    name: "Enter a name.",
    slug: "Enter a slug.",
  });
  const named = create.withProductName(create.EMPTY_PRODUCT_FORM, "Acme Sense");
  assert.deepEqual(create.productFormProblems(named), {});
  const bad = create.withProductSlug(named, "Acme Sense");
  assert.deepEqual(Object.keys(create.productFormProblems(bad)), ["slug"]);
  const max = create.PRODUCT_SUMMARY_MAX;
  assert.deepEqual(
    create.productFormProblems({ ...named, summary: "a".repeat(max) }),
    {},
  );
  assert.deepEqual(
    create.productFormProblems({ ...named, summary: "a".repeat(max + 1) }),
    { summary: create.PRODUCT_CREATE_LABELS.summaryLong },
  );
});

test("a product tile shows its one-line summary under the name, never on the cover", () => {
  // Owner decision 2026-10-31: the summary moves from the cover to under the name.
  const withSummary = {
    ...publicProduct,
    product: {
      documentId: productId,
      name: "Acme Sense",
      slug: "acme-sense",
      iconDocumentId: null,
      summary: "  Self-service analytics  ",
    },
  };
  assert.equal(facts.productTileSummary(withSummary), "Self-service analytics");
  assert.equal(facts.profileTileLine(withSummary), null);
  // No summary, or a blank one: nothing under the name.
  for (const summary of [null, "", "   "])
    assert.equal(
      facts.productTileSummary({
        ...withSummary,
        product: { ...withSummary.product, summary },
      }),
      null,
    );
  assert.equal(facts.productTileSummary(publicProduct), null);
  // A project keeps its facts on the cover and has no product summary.
  assert.equal(facts.profileTileLine(projectFolder), "Software · Building");
  assert.equal(facts.productTileSummary(projectFolder), null);
  assert.equal(facts.productTileSummary(publicGroup), null);
});

test("a new product or project opens its page, as a click on its item does, never its folder", () => {
  const page = uuid();
  const made = (kind) => ({
    folder: {
      ...folder({ name: `New ${kind}`, ownerIds: [me] }),
      profile: {
        kind,
        documentId: page,
        name: `New ${kind}`,
        slug: kind,
        iconDocumentId: null,
        stage: null,
        type: null,
      },
    },
    document: { id: page },
  });
  for (const kind of ["product", "project"]) {
    const calls = [];
    opening.openCreatedPage(made(kind), {
      navigate: (route) => calls.push(["navigate", route]),
      closeExplorer: () => calls.push(["close"]),
      focusTab: (path) => calls.push(["focus", path]),
    });
    assert.deepEqual(calls.slice(0, 2), [
      ["navigate", { kind: "managed", view: "document", id: page }],
      ["close"],
    ]);
    assert.equal(calls[2][0], "focus");
    assert.ok(calls[2][1].includes(page), calls[2][1]);
    assert.equal(opening.createdPageId(made(kind)), page);
  }
  // Both create dialogs open the page this way, neither the folder in the explorer.
  for (const dialog of [
    "src/managed/product/create-product-dialog.tsx",
    "src/managed/project/create-project-dialog.tsx",
  ]) {
    const text = readFileSync(`${root}${dialog}`, "utf8");
    assert.match(text, /openCreatedPage\(created\)/, dialog);
    assert.doesNotMatch(text, /explorerActions\.open\(/, dialog);
  }
  // A product made from a catalog entry opens its page the same way.
  const fromCatalog = readFileSync(
    `${root}src/managed/product/create-from-catalog.ts`,
    "utf8",
  );
  assert.match(fromCatalog, /openProfilePage\(created\.documentId\)/);
  assert.doesNotMatch(fromCatalog, /explorerActions\.open\(/);
});
