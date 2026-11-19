/**
 * DG-260: where "New project…" is offered and what its form sends (`project-create.ts`), the
 * folder menus that carry it, the facts a project tile shows (`profile-facts.ts`) and the bar a
 * project page gets (`bar-controls.ts`).
 *
 * - offered in any folder of the caller's own Personal tree (the root included) (everyone who may create
 *   folders) and in Public › Projects to administrators only; never inside a project folder;
 * - the slug follows the name until the person edits it; an emptied slug follows again;
 * - the menus keep the definition's order with the new entry.
 *
 * Pure: no store is read and no request is made.
 */
// First: the client-only stores evaluate with their client snapshot.
import "./helpers/ssr-client-stores.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import * as fx from "./helpers/explorer-menus-fixtures.mjs";
import { folder } from "./helpers/managed-ui-fixtures.mjs";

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
const create = await load("src/managed/project/project-create.ts");
const facts = await load("src/managed/profile/profile-facts.ts");
const bar = await load("src/shell/bar-controls.ts");

const personalDocuments = folder({
  name: "Documents",
  parentId: fx.personalRoot.id,
  ownerIds: [fx.personalRoot.ownerIds[0]],
});
const personalSub = folder({
  name: "Customer work",
  parentId: personalDocuments.id,
  ownerIds: [fx.personalRoot.ownerIds[0]],
});
const projectFolder = {
  ...folder({
    name: "Atlas",
    parentId: personalDocuments.id,
    ownerIds: [fx.personalRoot.ownerIds[0]],
  }),
  profile: {
    kind: "project",
    documentId: "0b8e2c1a-4f5d-4b6e-8a7c-1d2e3f4a5b6c",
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
  ownerIds: [fx.personalRoot.ownerIds[0]],
});
const publicProjects = folder({
  name: "Projects",
  parentId: fx.publicRoot.id,
  slot: "public-projects",
});
const publicProjectsSub = folder({
  name: "Archive",
  parentId: publicProjects.id,
});
const known = [
  ...fx.known,
  personalDocuments,
  personalSub,
  projectFolder,
  insideProject,
  publicProjects,
  publicProjectsSub,
];

const offeredIn = (session, target) => {
  const sets = ui.folderActionSets(session, fx.personalRoot.id);
  const { items } = ui.folderMenu(session, target, known, sets, "tree");
  return items.includes("new-project");
};

test("New project… is offered where the server accepts a project", () => {
  const places = [
    personalDocuments,
    personalSub,
    projectFolder,
    insideProject,
    fx.personalRoot,
    fx.personalDiagrams,
    fx.personalPlain,
    publicProjects,
    publicProjectsSub,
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
  // An administrator: the same in their Personal tree, plus Public › Projects itself.
  assert.deepEqual(offered(fx.sessions.admin), [
    "Documents",
    "Customer work",
    "Personal",
    "Diagrams",
    "Projects",
    "Projects",
  ]);
  // Someone who may not create folders is offered nothing.
  assert.deepEqual(offered(fx.viewer), []);
});

test("the pure gate: any Personal folder, the root included, for everyone, Public › Projects for administrators", () => {
  const here = (target, where) =>
    create.projectCreateHere(target, known, where);
  const person = { personal: true, administrator: false };
  assert.equal(here(personalDocuments, person), true);
  assert.equal(here(personalSub, person), true);
  assert.equal(here(fx.personalDiagrams, person), true);
  assert.equal(here(fx.personalRoot, person), true);
  // A Public folder is never a Personal place, whatever set asks.
  assert.equal(here(fx.publicPlain, person), false);
  assert.equal(here(projectFolder, person), false);
  assert.equal(here(insideProject, person), false);
  const reader = { personal: false, administrator: false };
  const admin = { personal: false, administrator: true };
  assert.equal(here(publicProjects, reader), false);
  assert.equal(here(publicProjects, admin), true);
  assert.equal(here(publicProjectsSub, admin), false);
  assert.equal(here(fx.publicPlain, admin), false);
  assert.equal(create.inProfileFolder(insideProject.id, known), true);
  assert.equal(create.inProfileFolder(personalSub.id, known), false);
});

test("the menus show New project… in the New group, after New folder…", () => {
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
    ids.slice(ids.indexOf("new-folder"), ids.indexOf("new-folder") + 2),
    ["new-folder", "new-project"],
  );
  const entry = entries.find((e) => e.id === "new-project");
  assert.equal(entry.label, create.PROJECT_CREATE_LABELS.menu);
  assert.equal(entry.dialog, true);
});

test("the slug follows the name until edited; an emptied slug follows again", () => {
  let form = create.EMPTY_PROJECT_FORM;
  form = create.withName(form, "Acme Answers – Café Demo");
  assert.equal(form.slug, "acme-answers-cafe-demo");
  form = create.withSlug(form, "answers-demo");
  assert.equal(form.slugEdited, true);
  form = create.withName(form, "Acme Answers Demo 2");
  assert.equal(form.slug, "answers-demo");
  form = create.withSlug(form, "");
  assert.equal(form.slugEdited, false);
  assert.equal(form.slug, "acme-answers-demo-2");
  form = create.withName(form, "Other");
  assert.equal(form.slug, "other");
});

test("the form names what is wrong per field and sends nothing until fixed", () => {
  assert.deepEqual(create.projectFormProblems(create.EMPTY_PROJECT_FORM), {
    name: "Enter a name.",
    slug: "Enter a slug.",
  });
  const named = create.withName(create.EMPTY_PROJECT_FORM, "Atlas");
  assert.deepEqual(create.projectFormProblems(named), {});
  const bad = create.withSlug(named, "Atlas Space");
  assert.deepEqual(Object.keys(create.projectFormProblems(bad)), ["slug"]);
  // A name of symbols has no slug of its own: the person must type one.
  const symbols = create.withName(create.EMPTY_PROJECT_FORM, "!!!");
  assert.deepEqual(Object.keys(create.projectFormProblems(symbols)), ["slug"]);
});

test("a project tile shows its type and stage; a project page gets document controls", () => {
  assert.equal(
    facts.profileFacts({
      kind: "project",
      type: "software",
      stage: "building",
    }),
    "Software · Building",
  );
  assert.deepEqual(
    { ...bar.barControls("project") },
    {
      diagram: false,
      export: false,
      history: false,
      canvasView: false,
      sidePanels: false,
    },
  );
  assert.equal(bar.documentExports("project"), false);
});
