/**
 * DG-315 — one menu for a listed document wherever it is listed (owner decisions 2026-11-05):
 *
 * - the sidebar tree's row, the explorer's row, tile and detail card and the Home cards offer
 *   the same items under the same conditions with the same words; the explorer adds only Open
 *   (before, the tree's row offered a draft no Suggest changes, Publish, History or Used in, and
 *   a library entry no menu at all);
 * - the copy entry says "Make a copy" inside the person's own Personal area and "Copy to
 *   Personal" everywhere else; asking for review says "Suggest changes…", "Publish…" where the
 *   person approves their own change; a never-published Personal item offers "Publish to
 *   Public…";
 * - (owner 2026-11-05) a Public item offers no Publish…: saves there publish themselves; a
 *   Personal item offers Publish… only where someone besides its owner reads the folder (a grant
 *   on it or above it, up to its access boundary), otherwise only Publish to Public…;
 * - a project folder's menus offer no New… item (its tree row shows nothing beneath it); a
 *   product folder's only New product… and From catalog entry… (it shows only sub-products);
 * - a reader of a Public item is offered "Suggest changes…", which makes their copy (no dialog);
 *   a library entry outside Public is not;
 * - the File menu says the same words for the copy and the reader's Suggest changes….
 *
 * Pure: the lists are built from the fixtures; no store is read and no request is made.
 */
// First: the client-only stores evaluate with their client snapshot.
import "./helpers/ssr-client-stores.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import * as fx from "./helpers/explorer-menus-fixtures.mjs";
import {
  folder,
  OTHER,
  SUBJECT,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/consistent-menus-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const known = [...fx.known, fx.sharedFolder];
const publicDraft = { ...fx.publishedDraft, folderId: fx.publicPlain.id };
const sharedLibrary = { ...fx.library, folderId: fx.sharedFolder.id };
/** [listing, its draft or `null` for a library entry]. */
const DOCS = {
  personalDraft: [fx.draft, fx.draft],
  personalPublished: [fx.publishedDraft, fx.publishedDraft],
  publicDraft: [publicDraft, publicDraft],
  publicLibrary: [fx.library, null],
  sharedLibrary: [sharedLibrary, null],
};

/** A surface's entries for `name`'s document, as `id=label`, in the person's words. */
function entries(session, name, surface) {
  const [listing, draft] = DOCS[name];
  const sets = ui.folderActionSets(session, fx.personalRoot.id);
  const { actions, items } = ui.documentMenu(
    session,
    listing,
    draft,
    known,
    sets,
    surface === "tree-row" ? "tree" : "explorer",
  );
  const approve =
    draft !== null && ui.approvesOwnProposal(session, draft, known);
  return ui
    .withProposeLabel(
      ui.documentSurfaceEntries(surface, listing, draft, actions, items),
      approve,
    )
    .map((entry) => `${entry.id}=${entry.label}`);
}

const LIBRARY_IN_PUBLIC = [
  "copy-link=Copy link",
  "pin=Pin to Home",
  "copy=Copy to Personal",
  "submit=Suggest changes…",
  "used-in=Used in",
];
const LIBRARY_ELSEWHERE = [
  "copy-link=Copy link",
  "pin=Pin to Home",
  "copy=Copy to Personal",
  "used-in=Used in",
];

/** The tree's row menus per role and area (the explorer's, without Open). */
const TREE = {
  owner: {
    // Never published: Publish to Public…. Only its owner reads the folder: no Publish… in place.
    personalDraft: [
      "copy-link=Copy link",
      "pin=Pin to Home",
      "rename=Rename…",
      "access=Access…",
      "publish=Publish to Public…",
      "move=Move to…",
      "history=Saved versions",
      "used-in=Used in",
      "delete=Move to Trash…",
    ],
    // Inside Personal the copy stays "Make a copy".
    personalPublished: [
      "copy-link=Copy link",
      "pin=Pin to Home",
      "rename=Rename…",
      "copy=Make a copy",
      "access=Access…",
      "publish=Publish to Public…",
      "move=Move to…",
      "history=Saved versions",
      "used-in=Used in",
      "delete=Move to Trash…",
    ],
    // Their own Public item: Copy to Personal; saves there publish themselves, so no Publish….
    publicDraft: [
      "copy-link=Copy link",
      "pin=Pin to Home",
      "copy=Copy to Personal",
      "access=Access…",
      "history=Saved versions",
      "used-in=Used in",
    ],
    publicLibrary: LIBRARY_IN_PUBLIC,
    sharedLibrary: LIBRARY_ELSEWHERE,
  },
  // Someone else's Public item, as its reader: Suggest changes…, never Publish….
  reader: {
    publicDraft: [
      "copy-link=Copy link",
      "pin=Pin to Home",
      "copy=Copy to Personal",
      "access=Access…",
      "submit=Suggest changes…",
      "history=Saved versions",
      "used-in=Used in",
    ],
    publicLibrary: LIBRARY_IN_PUBLIC,
    sharedLibrary: LIBRARY_ELSEWHERE,
  },
  // The administrator also organises Public.
  admin: {
    publicDraft: [
      "copy-link=Copy link",
      "pin=Pin to Home",
      "rename=Rename…",
      "copy=Copy to Personal",
      "access=Access…",
      "move=Move to…",
      "history=Saved versions",
      "used-in=Used in",
      "delete=Move to Trash…",
    ],
    publicLibrary: LIBRARY_IN_PUBLIC,
    sharedLibrary: LIBRARY_ELSEWHERE,
  },
};

test("the tree's row menu per role and area: Copy to Personal, Suggest changes…, Publish…, Publish to Public…", () => {
  for (const [role, lists] of Object.entries(TREE))
    for (const [name, list] of Object.entries(lists))
      assert.deepEqual(
        entries(fx.sessions[role], name, "tree-row"),
        list,
        `${role} ${name}`,
      );
});

test("the explorer, its detail card and the Home cards offer the tree's items with Open first, nothing else", () => {
  for (const [role, session] of Object.entries(fx.sessions))
    for (const name of Object.keys(DOCS)) {
      const label = `${role} ${name}`;
      const tree = entries(session, name, "tree-row");
      // The Home cards and the detail card draw the explorer's own list (`useItemEntries`).
      const explorer = entries(session, name, "explorer");
      assert.equal(explorer[0], "open=Open", label);
      assert.deepEqual(explorer.slice(1), tree, label);
      assert.deepEqual(entries(session, name, "home-card"), explorer, label);
    }
});

test("Suggest changes… on a library entry makes the reader's copy, without a dialog", () => {
  const reader = fx.sessions.reader;
  const sets = ui.folderActionSets(reader, fx.personalRoot.id);
  const { actions, items } = ui.documentMenu(
    reader,
    fx.library,
    null,
    known,
    sets,
  );
  const submit = ui
    .documentSurfaceEntries("explorer", fx.library, null, actions, items)
    .find((entry) => entry.id === "submit");
  assert.equal(submit.label, "Suggest changes…");
  assert.equal(submit.dialog, false);
  // In Public only: a draft, a library entry elsewhere or one that may not be copied is not.
  const folders = known;
  assert.equal(ui.readerSuggests(fx.library, false, true, folders), true);
  assert.equal(ui.readerSuggests(fx.library, true, true, folders), false);
  assert.equal(ui.readerSuggests(fx.library, false, false, folders), false);
  assert.equal(ui.readerSuggests(sharedLibrary, false, true, folders), false);
});

test("one in-Personal check: a folder below the person's Personal root, at any depth", () => {
  const root = fx.personalRoot.id;
  assert.equal(ui.inPersonalFolder(root, root, known), true);
  assert.equal(ui.inPersonalFolder(fx.personalPlain.id, root, known), true);
  assert.equal(ui.inPersonalFolder(fx.publicPlain.id, root, known), false);
  assert.equal(ui.inPersonalFolder(fx.sharedFolder.id, root, known), false);
  assert.equal(ui.inPersonalFolder(fx.personalPlain.id, null, known), false);
  assert.equal(ui.copyMenuLabel(true), "Make a copy");
  assert.equal(ui.copyMenuLabel(false), "Copy to Personal");
  assert.equal(ui.PUBLISH_COPY.propose, "Suggest changes…");
});

test("the File menu says the same words: Copy to Personal outside Personal, a reader's Suggest changes…", () => {
  const reader = fx.sessions.reader;
  const published = ui.documentPermissions(
    reader,
    { kind: "diagram", publicationId: fx.library.publicationId },
    "published",
  );
  const fileMenu = (place) =>
    Object.fromEntries(
      ui
        .managedFileMenuEntries(
          {
            document: fx.library,
            head: { valid: true },
            settled: true,
            permissions: published,
          },
          true,
          false,
          null,
          place,
        )
        .map((entry) => [entry.id, entry.label]),
    );
  const reading = fileMenu({ inPersonal: false, suggest: true });
  assert.equal(reading.copy, "Copy to Personal");
  assert.equal(reading.submit, "Suggest changes…");
  // Not in Public: no Suggest changes… for a reader.
  assert.equal(
    fileMenu({ inPersonal: false, suggest: false }).submit,
    undefined,
  );
  // An own Personal document: Make a copy.
  const own = ui.documentPermissions(
    fx.sessions.owner,
    fx.publishedDraft,
    "head",
    true,
  );
  const personal = Object.fromEntries(
    ui
      .managedFileMenuEntries(
        {
          document: fx.publishedDraft,
          head: { valid: true },
          settled: true,
          permissions: own,
        },
        true,
        false,
        null,
        { inPersonal: true, suggest: false },
      )
      .map((entry) => [entry.id, entry.label]),
  );
  assert.equal(personal.copy, "Make a copy");
  assert.equal(personal.submit, "Suggest changes…");
  assert.equal(personal.publish, "Publish to Public…");
});

test("Publish… in place: never in Public, in Personal only where someone else reads the folder; Suggest changes… stays", () => {
  assert.equal(
    ui.publishesInPlace({
      approves: true,
      inPublic: true,
      inPersonal: false,
      readByOthers: true,
    }),
    false,
  );
  assert.equal(
    ui.publishesInPlace({
      approves: true,
      inPublic: false,
      inPersonal: true,
      readByOthers: false,
    }),
    false,
  );
  assert.equal(
    ui.publishesInPlace({
      approves: true,
      inPublic: false,
      inPersonal: true,
      readByOthers: true,
    }),
    true,
  );
  // Someone else reviews it (a reader's change, a copy's to its source): offered everywhere.
  for (const inPublic of [true, false])
    assert.equal(
      ui.publishesInPlace({
        approves: false,
        inPublic,
        inPersonal: !inPublic,
        readByOthers: false,
      }),
      true,
    );
  // A shared folder outside Personal: its readers see the publication.
  assert.equal(
    ui.publishesInPlace({
      approves: true,
      inPublic: false,
      inPersonal: false,
      readByOthers: false,
    }),
    true,
  );
  // The owner's Personal draft in a folder a colleague reads: Publish… and Publish to Public….
  const session = fx.sessions.owner;
  const sets = ui.folderActionSets(session, fx.personalRoot.id);
  const ids = (audience) =>
    ui
      .documentMenu(
        session,
        fx.draft,
        fx.draft,
        known,
        sets,
        "tree",
        null,
        audience,
      )
      .items.filter((item) => item === "submit" || item === "publish");
  assert.deepEqual(
    ids(() => false),
    ["publish"],
  );
  assert.deepEqual(
    ids((id) => id === fx.personalPlain.id),
    ["submit", "publish"],
  );
  // A private copy proposes to its source: Suggest changes… without anyone reading the folder.
  const copy = {
    ...fx.draft,
    lineage: { sourceDocumentId: uuid(), sourceRevisionId: uuid() },
  };
  assert.deepEqual(
    ui
      .documentMenu(session, copy, copy, known, sets, "tree", null, () => false)
      .items.filter((item) => item === "submit"),
    ["submit"],
  );
  // In Public: no Publish…, whoever reads the folder.
  assert.deepEqual(
    ui
      .documentMenu(
        session,
        publicDraft,
        publicDraft,
        known,
        sets,
        "tree",
        null,
        () => true,
      )
      .items.filter((item) => item === "submit"),
    [],
  );
});

test("who reads a Personal folder: the grants on it and above it, up to its access boundary", () => {
  const me = { principal: { type: "user", subjectId: SUBJECT } };
  const colleague = { principal: { type: "user", subjectId: OTHER } };
  const group = { principal: { type: "group", subjectId: null } };
  assert.equal(ui.grantsReachOthers([], SUBJECT), false);
  assert.equal(ui.grantsReachOthers([me], SUBJECT), false);
  assert.equal(ui.grantsReachOthers([me, colleague], SUBJECT), true);
  assert.equal(ui.grantsReachOthers([group], SUBJECT), true);
  // The person unknown: any grant may name someone else.
  assert.equal(ui.grantsReachOthers([me], null), true);

  const top = folder({ name: "Org", ownerIds: [SUBJECT] });
  const restricted = folder({
    name: "Personal",
    parentId: top.id,
    ownerIds: [SUBJECT],
    accessMode: "restricted",
  });
  const team = folder({
    name: "Team",
    parentId: restricted.id,
    ownerIds: [SUBJECT],
  });
  const below = folder({
    name: "Below",
    parentId: team.id,
    ownerIds: [SUBJECT],
  });
  const all = [top, restricted, team, below];
  // The walk stops at the restricted folder: what is granted above it reads nothing below.
  assert.deepEqual(
    ui.accessWalk(below.id, all).map((f) => f.name),
    ["Below", "Team", "Personal"],
  );
  assert.equal(ui.accessWalk(below.id, [below, restricted]), null);
  const key = (f) => `${f.id}:${f.policyRevision}`;
  assert.equal(ui.readByOthers(below.id, all, { [key(top)]: true }), false);
  assert.equal(ui.readByOthers(below.id, all, { [key(team)]: true }), true);
  assert.equal(ui.readByOthers(team.id, all, { [key(below)]: true }), false);
  // A changed policy revision is a new question: the old answer is not reused.
  assert.equal(
    ui.readByOthers(team.id, all, { [`${team.id}:2`]: true }),
    false,
  );
  // A folder on the walk not loaded yet: no one else, so Publish… stays hidden.
  assert.equal(
    ui.readByOthers(below.id, [below, team], { [key(team)]: true }),
    false,
  );
});

test("an item shared on its own offers Publish…: its own grants, read when its menu opens, count as someone else reading it", async () => {
  ui.resetAudience();
  const me = { principal: { type: "user", subjectId: SUBJECT } };
  const colleague = { principal: { type: "user", subjectId: OTHER } };
  const group = { principal: { type: "group", subjectId: null } };
  const everyone = {
    principal: { type: "everyone-signed-in", subjectId: null },
  };
  const shared = { ...fx.draft, id: uuid(), visibility: "shared" };
  const folderId = shared.folderId;
  const state = (grants) => ({
    others: {},
    documents: { [shared.id]: { etag: '"1"', grants } },
  });
  const reads = (s) =>
    ui.documentReadByOthers(folderId, shared.id, known, s, SUBJECT);
  // No folder on the walk names anyone else; only the item's own grants decide.
  assert.equal(reads({ others: {}, documents: {} }), false);
  assert.equal(reads(state([])), false);
  assert.equal(reads(state([me])), false);
  assert.equal(reads(state([colleague])), true);
  assert.equal(reads(state([group])), true);
  assert.equal(reads(state([everyone])), true);

  // Read once with the Access dialog's call; a refusal is kept as no own grants, any other
  // failure is forgotten and asked again.
  const asked = [];
  const answering = (answer) => () => ({
    getAccess: async (id) => {
      asked.push(id);
      return answer();
    },
  });
  await ui.loadDocumentGrants(
    shared.id,
    answering(() => ({ grants: [colleague], etag: '"7"' })),
  );
  await ui.loadDocumentGrants(
    shared.id,
    answering(() => ({ grants: [], etag: '"8"' })),
  );
  assert.deepEqual(asked, [shared.id]);
  assert.equal(ui.audienceState().documents[shared.id].etag, '"7"');
  const refused = uuid();
  await ui.loadDocumentGrants(
    refused,
    answering(() => {
      throw new ui.ManagedApiError(403, "forbidden", "No.");
    }),
  );
  assert.deepEqual(ui.audienceState().documents[refused].grants, []);
  const failed = uuid();
  await ui.loadDocumentGrants(
    failed,
    answering(() => {
      throw new Error("network");
    }),
  );
  assert.equal(failed in ui.audienceState().documents, false);
  await ui.loadDocumentGrants(
    failed,
    answering(() => ({ grants: [], etag: '"1"' })),
  );
  assert.equal(asked.filter((id) => id === failed).length, 2);

  // The menus: Publish… beside Publish to Public… once the item's own grants name a colleague.
  const session = fx.sessions.owner;
  const sets = ui.folderActionSets(session, fx.personalRoot.id);
  const publishes = () =>
    ui
      .documentMenu(
        session,
        shared,
        shared,
        known,
        sets,
        "tree",
        null,
        (folder, documentId) =>
          documentId === undefined
            ? false
            : ui.documentReadByOthers(
                folder,
                documentId,
                known,
                ui.audienceState(),
                SUBJECT,
              ),
      )
      .items.filter((item) => item === "submit" || item === "publish");
  assert.deepEqual(publishes(), ["submit", "publish"]);
  // The Access dialog's save writes the item's grants: taken back, Publish… goes.
  ui.noteDocumentGrants(shared.id, [me], '"9"');
  assert.deepEqual(publishes(), ["publish"]);
  ui.resetAudience();
});

test("a project folder offers no New… item, a product folder only New product… and From catalog entry…", () => {
  const profile = (kind) => ({
    ...folder({ name: kind, ownerIds: [SUBJECT] }),
    profile: {
      kind,
      documentId: uuid(),
      name: kind,
      slug: kind,
      iconDocumentId: null,
      stage: null,
      type: null,
    },
  });
  const everything = {
    personal: true,
    newDiagram: true,
    importFile: true,
    importFolder: true,
    newFolder: true,
    newProject: true,
    newProduct: true,
    newProductFromCatalog: true,
    share: true,
    renameFolder: true,
    move: true,
  };
  const CREATES = [
    "new-diagram",
    "import-file",
    "import-folder",
    "new-folder",
    "new-project",
    "new-product",
    "new-product-from-catalog",
  ];
  const creates = (target) =>
    ui
      .folderMenuItems(everything, true, false, false, "tree", target)
      .filter((item) => CREATES.includes(item));
  assert.deepEqual(creates(folder({ ownerIds: [SUBJECT] })), CREATES);
  assert.deepEqual(creates(profile("project")), []);
  assert.deepEqual(creates(profile("product")), [
    "new-product",
    "new-product-from-catalog",
  ]);
  // The rest of the menu stays: share, rename, move.
  const rest = ui.folderMenuItems(
    everything,
    true,
    false,
    false,
    "tree",
    profile("project"),
  );
  for (const item of ["share", "rename", "move"])
    assert.ok(rest.includes(item), item);
  assert.equal(ui.offeredOnProfileFolder(profile("project"), "share"), true);
});

test("DG-326: a design's owner says Suggest changes…, for Publish now would step around the report", () => {
  const session = { subject: { id: "me" } };
  const of = (kind) => ({
    kind,
    ownerId: "me",
    folderId: "folder",
    lineage: null,
    publishedAs: null,
  });
  for (const kind of ["theme", "story-template", "document-design"])
    assert.equal(ui.approvesOwnProposal(session, of(kind), []), false, kind);
  for (const kind of ["diagram", "doc", "story"])
    assert.equal(ui.approvesOwnProposal(session, of(kind), []), true, kind);
});
