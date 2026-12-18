/**
 * DG-197 part A: one Access dialog body for folders and items. The same component opens for a
 * folder, a diagram and a document; the folders above pass their access down as greyed rows
 * with a Manage link; General access says who else can see it; Done applies the changes and
 * says what it applied in one line. Static markup only: dialogs render in a portal, which server
 * markup never contains, so the host's element for a request is read directly (`actionDialog`).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  OTHER,
  SUBJECT,
  documentBody,
  folder,
  managedSession,
  page,
  respond,
  scriptedFetch,
} from "./helpers/managed-ui-fixtures.mjs";
import { grant } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The shell modules the host reaches read these at import.
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
// Each module as a namespace: one the branch has not changed yet reads a missing part as
// `undefined`, and the test fails on its assertion. The dialog's parts that live in their own
// files are read through `access-dialog.tsx`. Separate loads are separate module graphs, so a
// component is compared by name, not identity.
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const host = await load("src/managed/action-host.tsx");
const actions = await load("src/managed/folder-actions.ts");
const dialog = await load("src/managed/access-dialog.tsx");
const model = await load("src/managed/access-model.ts");
const people = await load("src/managed/access-people.tsx");
const choice = await load("src/managed/access-choice.ts");
const share = await load("src/managed/share-dialog.tsx");
const { createManagedClient } = await load("src/managed/client.ts");

const ETAG = '"etag-1"';
const row = (role, objectId, saved = true) => ({
  key: objectId,
  principal: {
    type: "user",
    tenantId: "t",
    objectId,
    displayName: objectId,
    subjectId: null,
  },
  role,
  saved,
  inert: false,
});

test("The same Access dialog opens for a folder, a diagram and a document", () => {
  const team = folder({ ownerIds: [SUBJECT] });
  const requests = [
    actions.folderRequests.access(team),
    actions.documentRequests.access(documentBody({ kind: "diagram" })),
    actions.documentRequests.access(documentBody({ kind: "doc" })),
  ];
  assert.equal(typeof dialog.AccessDialog, "function");
  for (const request of requests) {
    const element = host.actionDialog(request);
    assert.equal(
      element.type.name,
      dialog.AccessDialog.name,
      request.target.kind,
    );
    assert.equal(element.props.target, request.target);
  }
  // An open diagram's or document's File menu opens the same component, never a copy of it.
  const view = readFileSync(`${root}/src/managed/document-view.tsx`, "utf8");
  assert.match(view, /import \{ AccessDialog \} from "\.\/access-dialog";/);
  assert.equal(view.match(/<AccessDialog\b/g)?.length, 2);
  // The explorer's detail card shows the dialog's own read-only body.
  const explorer = readFileSync(
    `${root}/src/explorer/explorer-panel.tsx`,
    "utf8",
  );
  assert.match(
    explorer,
    /AccessBody, useAccessLoad \} from "\.\.\/managed\/access-dialog"/,
  );
});

test("Done says what it applies in one line", () => {
  const before = [row("folder-owner", "me"), row("reader", "bea")];
  assert.equal(model.changeSummary({ before, after: before }), null);
  assert.equal(
    model.changeSummary({
      before,
      after: [...before, row("contributor", "cat", false)],
    }),
    "+1 contributor",
  );
  assert.equal(
    model.changeSummary({
      before,
      after: [
        before[0],
        row("contributor", "bea"),
        row("reader", "cat", false),
        row("reader", "dan", false),
      ],
    }),
    "+2 readers, 1 role changed",
  );
  assert.equal(
    model.changeSummary({ before, after: [before[0]] }),
    "−1 reader",
  );
  assert.equal(
    model.changeSummary({
      before,
      after: before,
      modeBefore: "inherited",
      modeAfter: "restricted",
    }),
    "Restricted to the people listed",
  );
  assert.equal(
    model.changeSummary({ before, after: before, owner: "Bea Author" }),
    "New owner: Bea Author",
  );
  assert.equal(share.SHARE_LABELS.save, "Done");
  assert.match(share.SHARE_LABELS.description, /when you press Done/);
});

test("Removing a saved row or lowering its role asks first; a new row changes at once", () => {
  assert.equal(model.lowersRole("contributor", "reader"), true);
  assert.equal(model.lowersRole("folder-owner", "contributor"), true);
  assert.equal(model.lowersRole("reader", "contributor"), false);
  const saved = row("contributor", "bea");
  const added = row("contributor", "cat", false);
  assert.equal(model.asksFirst(saved, { kind: "remove" }), true);
  assert.equal(model.asksFirst(saved, { kind: "role", role: "reader" }), true);
  assert.equal(
    model.asksFirst(saved, { kind: "role", role: "folder-owner" }),
    false,
  );
  assert.equal(model.asksFirst(added, { kind: "remove" }), false);
  assert.equal(model.asksFirst(added, { kind: "role", role: "reader" }), false);
});

test("Access reaches a folder from above until a restricted folder; in Public only ordinary folders count", () => {
  const top = folder({ name: "Top" });
  const locked = folder({
    name: "Locked",
    parentId: top.id,
    accessMode: "restricted",
  });
  const team = folder({ name: "Team", parentId: locked.id });
  const sub = folder({ name: "Sub", parentId: team.id });
  const all = [top, locked, team, sub];
  assert.deepEqual(
    model.inheritanceChain(sub, all, false).map((f) => f.name),
    ["Team", "Locked"],
  );
  assert.deepEqual(model.inheritanceChain(locked, all, false), []);

  const publicRoot = folder({ name: "Public", slot: "public-root" });
  const assets = folder({
    name: "Assets",
    parentId: publicRoot.id,
    slot: "public-assets",
  });
  const area = folder({ name: "Area", parentId: assets.id });
  const leaf = folder({ name: "Leaf", parentId: area.id });
  assert.deepEqual(
    model
      .inheritanceChain(leaf, [publicRoot, assets, area, leaf], true)
      .map((f) => f.name),
    ["Area"],
  );
  // Inside Public only a person's Co-owner grant passes down.
  const coOwner = grant({ role: "folder-owner" }, { displayName: "Bea" });
  const reader = grant({ role: "reader" }, { displayName: "Cat" });
  const rows = model.inheritedRows(area.id, [coOwner, reader], true);
  assert.deepEqual(
    rows.map((r) => r.principal.displayName),
    ["Bea"],
  );
  assert.equal(rows[0].key, `inherited:${area.id}:${coOwner.id}`);
  assert.equal(
    model.inheritedRows(area.id, [coOwner, reader], false).length,
    2,
  );
});

test("In Public a hidden folder receives nothing and is the last folder above one inside it, passing its readers down (owner request 2026-11-06)", () => {
  const publicRoot = folder({ name: "Public", slot: "public-root" });
  const assets = folder({
    name: "Assets",
    parentId: publicRoot.id,
    slot: "public-assets",
  });
  const area = folder({ name: "Area", parentId: assets.id });
  const hidden = folder({
    name: "Hidden",
    parentId: area.id,
    accessMode: "restricted",
  });
  const leaf = folder({ name: "Leaf", parentId: hidden.id });
  const all = [publicRoot, assets, area, hidden, leaf];
  assert.deepEqual(model.inheritanceChain(hidden, all, true), []);
  assert.deepEqual(
    model.inheritanceChain(leaf, all, true).map((f) => f.name),
    ["Hidden"],
  );
  const coOwner = grant({ role: "folder-owner" }, { displayName: "Bea" });
  const reader = grant({ role: "reader" }, { displayName: "Dana" });
  const team = grant(
    { role: "reader" },
    { type: "group", displayName: "Team", subjectId: null },
  );
  assert.deepEqual(
    model
      .inheritedRows(hidden.id, [coOwner, reader, team], true, true)
      .map((r) => [r.principal.displayName, r.role]),
    [
      ["Bea", "folder-owner"],
      ["Dana", "reader"],
    ],
  );
  const markup = renderToStaticMarkup(
    h(
      "ul",
      null,
      h(people.InheritedRows, {
        rows: choice
          .inheritedFromSources([
            {
              folder: hidden,
              rows: model.inheritedRows(hidden.id, [reader], true, true),
            },
          ])
          .rows.map((r) => ({ ...r, key: r.principal.objectId })),
      }),
    ),
  );
  assert.match(markup, /Dana/);
  assert.match(markup, />Reader</);
  assert.doesNotMatch(markup, />Co-owner</);
});

test("Inherited rows are muted, say which folder they come through, cannot be changed and link to Manage", () => {
  const team = folder({ name: "Team" });
  const bea = grant({ role: "contributor" }, { displayName: "Bea Author" });
  const hidden = folder({ name: "Division" });
  // DG-506: the walk becomes one list, one row per principal.
  const flat = choice.inheritedFromSources([
    { folder: team, rows: model.inheritedRows(team.id, [bea], false) },
    { folder: hidden, rows: null },
    { folder: folder({ name: "Empty" }), rows: [] },
  ]);
  const markup = renderToStaticMarkup(
    h(
      "ul",
      null,
      h(people.InheritedRows, {
        rows: choice.visibleInherited(flat.rows, []),
        unreadable: flat.unreadable,
        onManage: () => {},
      }),
    ),
  );
  assert.match(markup, /Bea Author/);
  assert.match(markup, /Through “Team”/);
  assert.doesNotMatch(markup, /From “Team”/);
  assert.match(markup, />Contributor</);
  // The Through line is the link to that folder's dialog; its name starts with what it shows.
  assert.match(markup, /aria-label="Through “Team”\. Manage access to “Team”"/);
  assert.match(markup, /People with access to “Division”/);
  assert.match(markup, /Only that folder’s owners can see who they are/);
  assert.doesNotMatch(markup, /Empty/);
  assert.match(markup, /text-muted-foreground/);
  // Nothing in an inherited row edits it.
  assert.doesNotMatch(markup, /role="combobox"/);
  assert.doesNotMatch(markup, /aria-label="Remove /);
  assert.doesNotMatch(markup, /data-slot="access-role-menu"/);
  assert.doesNotMatch(markup, /Remove access/);
  assert.equal(markup.match(/data-slot="managed-grant-inherited"/g).length, 2);
  // A folder above the person may not read is not named, and offers no link.
  const unnamed = renderToStaticMarkup(
    h(
      "ul",
      null,
      h(people.InheritedRows, {
        rows: choice.visibleInherited(
          [
            {
              principal: bea.principal,
              role: "reader",
              through: { folderId: hidden.id, name: null },
            },
          ],
          [],
        ),
        onManage: () => {},
      }),
    ),
  );
  assert.match(unnamed, /Through a folder above/);
  assert.doesNotMatch(unnamed, /Manage access/);
});

test("A listed row's role is a quiet menu, its states one muted line, and it has no bin button", () => {
  const listed = (props) =>
    renderToStaticMarkup(
      h("ul", null, h(people.PersonRow, { inPublic: false, ...props })),
    );
  const editable = listed({
    row: row("contributor", "Bea"),
    owner: true,
    onRole: () => {},
    onRemove: () => {},
    onMakeOwner: () => {},
  });
  // Menus open on demand: the trigger, named with its role (label in name).
  assert.match(
    editable,
    /data-slot="access-role-menu"[^>]*aria-label="Role of Bea: Contributor"|aria-label="Role of Bea: Contributor"[^>]*data-slot="access-role-menu"/,
  );
  assert.match(editable, /aria-haspopup="menu"/);
  assert.doesNotMatch(editable, /role="combobox"/);
  assert.doesNotMatch(editable, /aria-label="Remove /);
  assert.match(editable, /data-slot="access-owner-mark"/);
  assert.doesNotMatch(editable, /data-slot="badge"/);
  const added = listed({
    row: {
      ...row("reader", "Cal", false),
      principal: { ...row("reader", "Cal").principal, type: "group" },
    },
    onRole: () => {},
  });
  assert.match(added, /Group · New · not shared until Done/);
  assert.doesNotMatch(added, /Not saved yet/);
  // Read-only: the role is plain text, no menu.
  const readOnly = listed({ row: row("reader", "Dee") });
  assert.doesNotMatch(readOnly, /access-role-menu/);
  assert.match(readOnly, />Reader</);
});

test("Every role offered says in one line what it allows", () => {
  for (const role of ["reader", "contributor", "folder-owner"])
    assert.match(people.ROLE_HINTS?.[role], /^Can .+\.$/, role);
});

test("A diagram's owner is marked in the list", () => {
  const f = folder({ ownerIds: [SUBJECT] });
  const owner = grant(
    { role: "folder-owner" },
    { displayName: "Dana Example", subjectId: SUBJECT },
  );
  const bea = grant({ role: "reader" }, { displayName: "Bea Author" });
  const doc = documentBody({ folderId: f.id, ownerId: SUBJECT });
  const markup = renderToStaticMarkup(
    h(dialog.AccessBody, {
      target: { kind: "document", document: doc },
      load: {
        kind: "ready",
        folder: f,
        grants: [owner, bea],
        editable: false,
        inPublic: false,
      },
      selfId: SUBJECT,
      onRetry: () => {},
    }),
  );
  assert.equal(markup.match(/data-slot="access-owner-mark"/g)?.length, 1);
  const ownerRow = markup.split('data-slot="managed-grant"')[1];
  assert.match(ownerRow, /Dana Example/);
  assert.match(ownerRow, /access-owner-mark/);
});

test("DG-541 A link to a place on a whiteboard asks who can open it", () => {
  const f = folder({ ownerIds: [SUBJECT] });
  const bea = grant({ role: "reader" }, { displayName: "Bea Author" });
  const document = documentBody({ folderId: f.id, ownerId: SUBJECT });
  const body = (place, grants) =>
    renderToStaticMarkup(
      h(dialog.AccessBody, {
        target: { kind: "document", document, ...(place ? { place } : {}) },
        load: {
          kind: "ready",
          folder: f,
          grants,
          editable: false,
          inPublic: false,
        },
        selfId: SUBJECT,
        onRetry: () => {},
      }),
    );
  const note = /People without access to this whiteboard will not see it\./;
  const shared = body(true, [bea]);
  assert.match(shared, /<h3[^>]*>Who can open this<\/h3>/);
  assert.match(shared, note);
  assert.match(shared, /Bea Author/);
  assert.doesNotMatch(shared, /People with access/);
  // Someone who may not see the list still reads who decides.
  const reader = body(true, null);
  assert.match(reader, /Who can open this/);
  assert.match(reader, note);
  assert.match(reader, /Only the folder.s owners can see who has access/);
  const whole = body(false, [bea]);
  assert.match(whole, /People with access/);
  assert.doesNotMatch(whole, note);
});

test("DG-506 Choosing away from a saved Everyone signed in asks first, as removing its row did", () => {
  assert.equal(dialog.choiceAsksFirst("everyone", "listed", true), true);
  assert.equal(dialog.choiceAsksFirst("everyone", "parent", true), true);
  // Chosen in this edit, not saved: it only changes back.
  assert.equal(dialog.choiceAsksFirst("everyone", "listed", false), false);
  assert.equal(dialog.choiceAsksFirst("listed", "everyone", true), false);
  assert.equal(dialog.choiceAsksFirst("listed", "parent", true), false);
  const asking = renderToStaticMarkup(
    h(dialog.GeneralAccessSection, {
      general: { kind: "listed", publish: null },
      onPublish: () => {},
      choice: {
        value: "everyone",
        options: choice.generalOptions({
          kind: "folder",
          curated: false,
          parent: "Team",
          current: "everyone",
        }),
        onChange: () => {},
        ask: {
          message: people.PEOPLE_LABELS.removeConfirm(
            "Everyone signed in to Atlas",
          ),
          confirm: "Remove",
          keep: "Keep",
          onConfirm: () => {},
          onKeep: () => {},
        },
      },
    }),
  );
  assert.match(asking, /data-slot="access-row-confirm"/);
  assert.match(
    asking,
    /Remove Everyone signed in to Atlas\? They lose this access when you press Done\./,
  );
  assert.match(asking, />Remove</);
  assert.match(asking, />Keep</);
});

/** The General access section's markup for a given state. */
const renderGeneral = (general) =>
  renderToStaticMarkup(
    h(dialog.GeneralAccessSection, { general, onPublish: () => {} }),
  );

test("General access outside Public, Catalog and Design is one labelled choice", () => {
  const options = choice.generalOptions({
    kind: "folder",
    curated: false,
    parent: { name: "Team" },
  });
  const markup = renderToStaticMarkup(
    h(dialog.GeneralAccessSection, {
      general: {
        kind: "listed",
        publish: { kind: "publish", document: documentBody() },
      },
      onPublish: () => {},
      choice: { value: "parent", options, onChange: () => {} },
    }),
  );
  assert.match(markup, /data-slot="access-general-choice"/);
  assert.match(markup, /role="combobox"/);
  // Labelled by the section title and the value shown.
  const title = markup.match(/<h3 id="([^"]+)"[^>]*>General access</)?.[1];
  assert.ok(title, "the title has an id");
  assert.match(markup, new RegExp(`aria-labelledby="${title} `));
  assert.match(markup, /Same as “Team”/);
  assert.match(markup, /Who has access to “Team” has access here/);
  assert.match(markup, /data-choice="parent"/);
  // Publish to Public… stays where it was; the old wording is gone with the choice.
  assert.match(markup, /data-slot="access-publish-to-public"/);
  assert.doesNotMatch(markup, /Only people listed above/);
  // Without onChange the choice only shows it.
  const shown = renderToStaticMarkup(
    h(dialog.GeneralAccessSection, {
      general: { kind: "listed", publish: null },
      onPublish: () => {},
      choice: { value: "everyone", options },
    }),
  );
  assert.match(shown, /Everyone signed in to Atlas/);
  assert.match(shown, /disabled=""/);
});

test("General access: only the people listed, with Publish to Public… when offered; or everyone via Public", () => {
  const listed = renderGeneral({
    kind: "listed",
    publish: { kind: "publish", document: documentBody() },
  });
  assert.match(listed, /General access/);
  assert.match(listed, /Only people listed above/);
  assert.match(listed, /data-slot="access-publish-to-public"/);
  assert.match(listed, /Publish to Public…/);
  const notOffered = renderGeneral({ kind: "listed", publish: null });
  assert.doesNotMatch(notOffered, /Publish to Public/);
  const viaPublic = renderGeneral({
    kind: "public",
    via: "copy",
    location: "Public / Diagrams / Team",
  });
  assert.match(viaPublic, /Everyone signed in, via Public/);
  assert.match(viaPublic, /Public \/ Diagrams \/ Team/);
  assert.doesNotMatch(viaPublic, /Publish to Public/);
});

/**
 * Folders and documents as the server answers them, under one ETag. A folder's grants of
 * `null` are refused, as for a person who does not manage it.
 */
function routes(entries, documents = []) {
  const table = { "GET /api/auth/csrf": () => respond(200, { token: CSRF }) };
  for (const { folder: f, grants } of entries) {
    table[`GET /api/v1/folders/${f.id}`] = () =>
      respond(200, f, { ETag: ETAG });
    table[`GET /api/v1/folders/${f.id}/grants`] =
      grants === null
        ? () => respond(403, { code: "forbidden", error: "Refused." })
        : () => respond(200, page(grants), { ETag: ETAG });
  }
  for (const d of documents)
    table[`GET /api/v1/documents/${d.id}`] = () =>
      respond(200, d, { ETag: ETAG });
  return scriptedFetch(table);
}

test("The dialog reads the access folders above pass down, and General access", async () => {
  const session = managedSession({
    "folder.manage": { allowed: true, reason: "allowed" },
    "proposal.submit": { allowed: true, reason: "allowed" },
  });
  const me = grant(
    { role: "folder-owner" },
    { displayName: "Dana Example", subjectId: SUBJECT },
  );
  const bea = grant({ role: "reader" }, { displayName: "Bea Author" });
  const division = folder({ name: "Division", ownerIds: [] });
  const team = folder({
    name: "Team",
    parentId: division.id,
    ownerIds: [SUBJECT],
  });
  const sub = folder({ name: "Sub", parentId: team.id, ownerIds: [SUBJECT] });
  const { fetcher } = routes([
    { folder: division, grants: null },
    { folder: team, grants: [me, bea] },
    { folder: sub, grants: [me] },
  ]);
  const client = createManagedClient(fetcher);
  const signal = new AbortController().signal;
  const known = [division, team, sub];
  const read = await dialog.readAccess(
    client,
    session,
    sub.id,
    known,
    null,
    signal,
    { inherited: true, general: { inPersonal: true } },
  );
  assert.equal(read.editable, true);
  assert.deepEqual(
    read.inherited.map((source) => [
      source.folder.name,
      source.rows?.map((r) => r.principal.displayName) ?? null,
    ]),
    [
      ["Team", ["Dana Example", "Bea Author"]],
      ["Division", null],
    ],
  );
  assert.deepEqual(read.general, {
    kind: "listed",
    publish: { kind: "publish-folder", folder: read.folder },
  });
  // Outside the person's Personal tree the folder is not theirs to publish.
  const elsewhere = await dialog.readAccess(
    client,
    session,
    sub.id,
    known,
    null,
    signal,
    { inherited: true, general: { inPersonal: false } },
  );
  assert.deepEqual(elsewhere.general, { kind: "listed", publish: null });
  // DG-506, against a server that reports neither: General access is derived (an inherited
  // folder is Same as its parent) and the walk becomes one list, the owner listed here hidden.
  assert.deepEqual(read.choice, {
    value: "parent",
    reported: false,
    kind: "folder",
    parent: { name: "Team" },
  });
  assert.deepEqual(
    read.through.rows.map((r) => [r.principal.displayName, r.through.name]),
    [
      ["Dana Example", "Team"],
      ["Bea Author", "Team"],
    ],
  );
  assert.deepEqual(
    read.through.unreadable.map((f) => f.name),
    ["Division"],
  );
  assert.deepEqual(
    choice
      .visibleInherited(read.through.rows, [me])
      .map((r) => r.principal.displayName),
    ["Bea Author"],
  );
  // The explorer's card reads what it always did, and nothing more.
  const card = await dialog.readAccess(
    client,
    session,
    sub.id,
    known,
    null,
    signal,
  );
  assert.equal("inherited" in card, false);
  assert.equal("general" in card, false);
  assert.equal("choice" in card, false);
  assert.equal("through" in card, false);
});

/** Public / Assets / Team (DG-298: Assets is a fixed section), owned by someone else, as the server answers them. */
function publicTeam() {
  const publicRoot = folder({
    name: "Public",
    slot: "public-root",
    ownerIds: [OTHER],
  });
  const assets = folder({
    name: "Assets",
    parentId: publicRoot.id,
    slot: "public-assets",
    ownerIds: [OTHER],
  });
  const team = folder({
    name: "Team",
    parentId: assets.id,
    ownerIds: [OTHER],
  });
  return { publicRoot, assets, team };
}

test("Inside Public General access names where everyone signed in can read it", async () => {
  const session = managedSession();
  const { publicRoot, assets, team } = publicTeam();
  const { fetcher } = routes([
    { folder: publicRoot, grants: [] },
    { folder: assets, grants: [] },
    { folder: team, grants: [] },
  ]);
  const read = await dialog.readAccess(
    createManagedClient(fetcher),
    session,
    team.id,
    [publicRoot, assets, team],
    null,
    new AbortController().signal,
    { inherited: true, general: { inPersonal: false } },
  );
  assert.equal(read.inPublic, true);
  assert.deepEqual(read.general, {
    kind: "public",
    via: "here",
    location: "Public / Assets / Team",
  });
});

test("DG-276 In Public a diagram's own owner, only a reader there, is offered Change owner", async () => {
  const session = managedSession({
    "document.owner.manage": { allowed: true, reason: "allowed" },
  });
  const { publicRoot, assets, team } = publicTeam();
  const doc = documentBody({ folderId: assets.id, ownerId: SUBJECT });
  const entries = [
    { folder: publicRoot, grants: null },
    { folder: assets, grants: null },
    { folder: team, grants: null },
  ];
  const { fetcher, calls } = routes(entries);
  const table = {
    // A reader of Public cannot read the diagram itself, only who owns it.
    [`GET /api/v1/documents/${doc.id}`]: () =>
      respond(404, { code: "not-found", error: "Not found." }),
    [`GET /api/v1/documents/${doc.id}/owner`]: () =>
      respond(
        200,
        { documentId: doc.id, ownerId: SUBJECT },
        { ETag: '"owner-etag"' },
      ),
  };
  const fetch = (input, init) => {
    const key = `${init?.method ?? "GET"} ${input}`;
    if (!table[key]) return fetcher(input, init);
    calls.push({ key });
    return table[key]();
  };
  const read = (document) =>
    dialog.readAccess(
      createManagedClient(fetch),
      session,
      assets.id,
      [publicRoot, assets, team],
      document,
      new AbortController().signal,
    );
  const own = await read({
    id: doc.id,
    visibility: "shared",
    ownerId: SUBJECT,
  });
  assert.equal(own.editable, false, "still only a reader of the folder");
  assert.deepEqual(own.owner, { ownerId: SUBJECT, etag: '"owner-etag"' });
  // Someone else's diagram: a reader is offered nothing, and nothing is asked.
  const before = calls.length;
  const theirs = await read({
    id: doc.id,
    visibility: "shared",
    ownerId: OTHER,
  });
  assert.equal(theirs.owner, null);
  assert.ok(
    !calls.slice(before).some((c) => c.key.includes("/documents/")),
    "no document read for a plain reader",
  );
  // A private draft is never offered, even to its owner.
  const draft = await read({
    id: doc.id,
    visibility: "private",
    ownerId: SUBJECT,
  });
  assert.equal(draft.owner, null);
});

test("DG-301 A Co-owner of one item who may not read its folder still shares it on its own", async () => {
  const session = managedSession();
  const team = folder({ name: "Team", ownerIds: [OTHER] });
  const doc = documentBody({ folderId: team.id, ownerId: OTHER });
  const me = grant(
    { role: "folder-owner" },
    { displayName: "Dana Example", subjectId: SUBJECT },
  );
  const bea = grant({ role: "reader" }, { displayName: "Bea Author" });
  // The folder is not the person's to read: 404, as the server answers a stranger.
  const { fetcher } = scriptedFetch({
    [`GET /api/v1/folders/${team.id}`]: () =>
      respond(404, { code: "not-found", error: "Not found." }),
  });
  // The item's own grants are read through the asset access seam, over the global fetch.
  const assetRoutes = scriptedFetch({
    [`GET /api/v1/documents/${doc.id}/access`]: () =>
      respond(200, page([me, bea]), { ETag: '"asset-1"' }),
  });
  const before = globalThis.fetch;
  globalThis.fetch = assetRoutes.fetcher;
  let read;
  try {
    read = await dialog.readAccess(
      createManagedClient(fetcher),
      session,
      team.id,
      [],
      { id: doc.id, visibility: "shared", ownerId: OTHER },
      new AbortController().signal,
      { inherited: true, general: { inPersonal: false }, asset: true },
    );
  } finally {
    globalThis.fetch = before;
  }
  assert.equal(read.editable, true, "the editable asset view");
  assert.deepEqual(read.asset, { etag: '"asset-1"' });
  assert.equal(read.sharing, null, "no folder management");
  assert.equal(read.inPublic, false);
  assert.equal(read.owner, null);
  assert.equal(read.folder.id, team.id, "the search still names its folder");
  assert.deepEqual(read.inherited, [], "no folder rows");
  assert.deepEqual(
    read.grants.map((g) => g.principal.displayName),
    ["Dana Example", "Bea Author"],
  );
  const markup = renderToStaticMarkup(
    h(dialog.AccessBody, {
      target: { kind: "document", document: doc },
      load: read,
      selfId: SUBJECT,
      onRetry: () => {},
    }),
  );
  assert.doesNotMatch(markup, /This diagram is in/);
  assert.match(markup, /Bea Author/);
  // Every person shown keeps the shared avatar.
  assert.equal(markup.match(/data-slot="person-avatar"/g)?.length, 2);
  // Without the item's own grants either, the folder's refusal is the failure.
  globalThis.fetch = scriptedFetch({
    [`GET /api/v1/documents/${doc.id}/access`]: () =>
      respond(403, { code: "forbidden", error: "Refused." }),
  }).fetcher;
  try {
    await assert.rejects(
      dialog.readAccess(
        createManagedClient(fetcher),
        session,
        team.id,
        [],
        { id: doc.id, visibility: "shared", ownerId: OTHER },
        new AbortController().signal,
        { asset: true },
      ),
      (error) => error.status === 404,
    );
  } finally {
    globalThis.fetch = before;
  }
});

/** A Personal folder of the signed-in person, with only them listed. */
function personalFolder() {
  const mine = folder({ name: "Mine", ownerIds: [SUBJECT] });
  const me = grant(
    { role: "folder-owner" },
    { displayName: "Dana Example", subjectId: SUBJECT },
  );
  return { mine, me };
}

test("A Personal document with a Public copy is read by everyone signed in, via Public, where the copy is", async () => {
  const session = managedSession({
    "proposal.submit": { allowed: true, reason: "allowed" },
  });
  const { mine, me } = personalFolder();
  const { publicRoot, assets, team } = publicTeam();
  const copy = documentBody({ folderId: team.id, ownerId: OTHER });
  const doc = documentBody({
    folderId: mine.id,
    visibility: "private",
    publishedAs: copy.id,
  });
  const { fetcher } = routes(
    [
      { folder: mine, grants: [me] },
      { folder: publicRoot, grants: [] },
      { folder: assets, grants: [] },
      { folder: team, grants: [] },
    ],
    [doc, copy],
  );
  // Only the Personal folder is loaded: the copy's place in Public is read from the server.
  const read = await dialog.readAccess(
    createManagedClient(fetcher),
    session,
    mine.id,
    [mine],
    { id: doc.id, visibility: doc.visibility },
    new AbortController().signal,
    { inherited: true, general: { inPersonal: true } },
  );
  assert.equal(read.inPublic, false);
  assert.deepEqual(read.general, {
    kind: "public",
    via: "copy",
    location: "Public / Assets / Team",
  });
  const markup = renderGeneral(read.general);
  assert.match(markup, /Everyone signed in, via Public/);
  assert.match(markup, /Its Public copy is in Public \/ Assets \/ Team/);
  // Already in Public: nothing more to publish from here.
  assert.doesNotMatch(markup, /Publish to Public/);
});

test("Without the right to propose, General access offers no Publish to Public…", async () => {
  const { mine, me } = personalFolder();
  const doc = documentBody({ folderId: mine.id, visibility: "private" });
  const { fetcher } = routes([{ folder: mine, grants: [me] }], [doc]);
  const readFor = (session) =>
    dialog.readAccess(
      createManagedClient(fetcher),
      session,
      mine.id,
      [mine],
      { id: doc.id, visibility: doc.visibility },
      new AbortController().signal,
      { inherited: true, general: { inPersonal: true } },
    );
  // The same document, for a person who may propose it: offered.
  const allowed = await readFor(
    managedSession({ "proposal.submit": { allowed: true, reason: "allowed" } }),
  );
  assert.equal(allowed.general?.kind, "listed");
  assert.equal(allowed.general.publish?.kind, "publish");
  assert.equal(allowed.general.publish.document.id, doc.id);
  const denied = await readFor(
    managedSession({
      "proposal.submit": { allowed: false, reason: "forbidden" },
    }),
  );
  assert.deepEqual(denied.general, { kind: "listed", publish: null });
  assert.doesNotMatch(renderGeneral(denied.general), /Publish to Public/);
});
