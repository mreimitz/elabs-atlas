/**
 * DG-56 folder access UI: restricted-child creation, ownership hand-over wording, owner display
 * and a folder's menu per role (DG-489: the Explorer's item menu; the Home folder tile menu that
 * these checks first covered went with Home's Folders band, and offered the same items). Fixtures are validated against schema/managed-api.v1.json; the
 * request bodies the client sends are validated against the contract's request schemas.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  SUBJECT,
  TENANT,
  documentBody,
  folder,
  managedValidator,
  page,
  respond,
  scriptedFetch,
} from "./helpers/managed-ui-fixtures.mjs";
import { grant } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createManagedClient } = await load("src/managed/client.ts");
const commands = await load("src/managed/folder-commands.ts");
const access = await load("src/managed/access-dialog.tsx");
const explorer = await load("src/explorer/item-context-menu.tsx");
const folderActions = await load("src/managed/folder-actions.ts");
const share = await load("src/managed/share-dialog.tsx");

const ETAG = '"etag-1"';
const session = (capabilities = {}) => ({
  version: 2,
  subject: { id: SUBJECT, tenantId: TENANT },
  capabilities,
});
/** The Explorer's item menu for `folder`, as the session and the loaded folders make it. */
const explorerItems = (s, folder, known = [], personalRootId = null) =>
  explorer.folderMenu(
    s,
    folder,
    known,
    folderActions.folderActionSets(s, personalRootId),
  ).items;

test("New folder: a restricted child is sent as a restricted CreateFolder with the person as owner", async () => {
  const parent = folder({ ownerIds: [SUBJECT] });
  const me = grant(
    { role: "folder-owner" },
    { subjectId: SUBJECT, displayName: "Dana Example" },
  );
  const created = folder({
    parentId: parent.id,
    accessMode: "restricted",
    ownerIds: [SUBJECT],
  });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`GET /api/v1/folders/${parent.id}/grants`]: () =>
      respond(200, page([me]), { ETag: ETAG }),
    "POST /api/v1/folders": () => respond(201, created),
  });
  const result = await commands.createOwnedFolder(
    createManagedClient(fetcher),
    { id: SUBJECT, tenantId: TENANT },
    parent.id,
    "Finance",
    "restricted",
  );
  assert.equal(result.accessMode, "restricted");
  const body = JSON.parse(calls.at(-1).body);
  const validate = managedValidator("CreateFolder");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  assert.equal(body.accessMode, "restricted");
  // A restricted child inherits nothing, so the creator must be an explicit owner.
  assert.deepEqual(body.owners, [
    { type: "user", tenantId: TENANT, objectId: me.principal.objectId },
  ]);
  assert.equal(body.grants[0].role, "folder-owner");
});

test("New folder inside Public: an administrator without a grant of their own is found by the principal search", async () => {
  // DG-126: administrators own every Public folder by role, so the parent's grants need not
  // list them. DG-127: their directory identity then comes from the folder's principal search.
  const parent = folder({ name: "Assets", slot: "public-assets" });
  const someone = grant({ role: "folder-owner" }, { displayName: "Bea" });
  const namesake = grant({}, { displayName: "Dana Example" }).principal;
  const me = grant(
    {},
    { subjectId: SUBJECT, displayName: "Dana Example" },
  ).principal;
  const created = folder({ parentId: parent.id, name: "Architecture" });
  const calls = [];
  const fetcher = async (input, init = {}) => {
    const url = new URL(String(input), "http://x");
    calls.push({ method: init.method ?? "GET", url, body: init.body ?? null });
    if (url.pathname === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (url.pathname === `/api/v1/folders/${parent.id}/grants`)
      return respond(200, page([someone]), { ETag: ETAG });
    if (url.pathname === `/api/v1/folders/${parent.id}/principals`)
      return respond(200, page([namesake, me]));
    if (url.pathname === "/api/v1/folders" && init.method === "POST")
      return respond(201, created);
    throw new Error(`unexpected request ${url}`);
  };
  const client = createManagedClient(fetcher);
  await commands.createOwnedFolder(
    client,
    { id: SUBJECT, tenantId: TENANT, displayName: "Dana Example" },
    parent.id,
    "Architecture",
  );
  const search = calls.find((c) => c.url.pathname.endsWith("/principals"));
  assert.equal(search.url.searchParams.get("query"), "Dana Example");
  assert.equal(search.url.searchParams.get("type"), "user");
  const body = JSON.parse(calls.at(-1).body);
  const validate = managedValidator("CreateFolder");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  assert.equal(body.accessMode, "inherited");
  // The search row whose subject is the caller's, never a namesake.
  assert.deepEqual(body.owners, [
    { type: "user", tenantId: TENANT, objectId: me.objectId },
  ]);
  assert.equal(body.grants[0].role, "folder-owner");
  // Without a name to search for, the person cannot be named as owner.
  await assert.rejects(
    commands.createOwnedFolder(
      client,
      { id: SUBJECT, tenantId: TENANT },
      parent.id,
      "Architecture",
    ),
    commands.NoOwnerIdentityError,
  );
});

test("New folder defaults to inherited when nothing is asked", () => {
  const owner = { type: "user", tenantId: TENANT, objectId: "o" };
  assert.equal(
    commands.ownedFolderInput("p", "n", owner).accessMode,
    "inherited",
  );
});

test("Ownership hand-over is flagged only when the person stops being an owner", () => {
  const me = grant(
    { role: "folder-owner" },
    { subjectId: SUBJECT, displayName: "Dana" },
  );
  const bea = grant({ role: "folder-owner" }, { displayName: "Bea" });
  const reader = grant({ role: "reader" }, { displayName: "Chris" });
  const before = [me, bea];
  assert.deepEqual(commands.ownershipChange(SUBJECT, before, [me, bea]), {
    leaving: false,
    remaining: ["Dana", "Bea"],
  });
  assert.deepEqual(commands.ownershipChange(SUBJECT, before, [bea, reader]), {
    leaving: true,
    remaining: ["Bea"],
  });
  // Demoting oneself to reader leaves too.
  assert.equal(
    commands.ownershipChange(SUBJECT, before, [{ ...me, role: "reader" }, bea])
      .leaving,
    true,
  );
  // Not an owner before: never "leaving".
  assert.equal(
    commands.ownershipChange(SUBJECT, [reader], [reader]).leaving,
    false,
  );
  assert.match(
    share.SHARE_LABELS.confirmLeave("Bea"),
    /no longer manage this folder; Bea will own it/,
  );
});

test("Saving sharing keeps a changed access mode in the SetGrants body", async () => {
  const f = folder({ ownerIds: [SUBJECT] });
  const me = grant({ role: "folder-owner" }, { subjectId: SUBJECT });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`PUT /api/v1/folders/${f.id}/grants`]: () =>
      respond(200, { ...f, accessMode: "restricted" }, { ETag: '"etag-2"' }),
  });
  await share.saveSharing(
    createManagedClient(fetcher),
    f.id,
    { accessMode: "restricted", etag: ETAG },
    [{ principal: me.principal, role: "folder-owner" }],
  );
  const put = calls.at(-1);
  const body = JSON.parse(put.body);
  const validate = managedValidator("SetGrants");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  assert.equal(body.accessMode, "restricted");
  assert.equal(put.headers.get("If-Match"), ETAG);
});

test("a folder's Explorer menu follows the sidebar's rules", () => {
  const mine = folder({ ownerIds: [SUBJECT], parentId: "parent" });
  const theirs = folder({ parentId: "parent" });
  const s = session();
  assert.deepEqual(explorerItems(s, mine), [
    "open",
    "new-diagram",
    "import-file",
    "import-folder",
    "new-folder",
    "share",
    "rename",
    "move",
    "delete",
  ]);
  // A folder the person does not own offers Access only, never an edit path.
  assert.deepEqual(explorerItems(s, theirs), [
    "open",
    "new-diagram",
    "import-file",
    "import-folder",
    "access",
  ]);
  // The session can refuse actions: they vanish from the menu.
  const refused = session({
    "folder.manage": { allowed: false },
    "folder.create": { allowed: false },
    "resource.move": { allowed: false },
  });
  assert.deepEqual(explorerItems(refused, mine), [
    "open",
    "new-diagram",
    "import-file",
    "import-folder",
    "access",
  ]);
  // Without a session (the probe failed) nothing but read-only access information.
  assert.deepEqual(explorerItems(null, mine), ["open", "access"]);
});

test("a folder's Explorer menu: fixed folders and Public follow the sidebar's rules", () => {
  const publicRoot = folder({ name: "Public", slot: "public-root" });
  const diagrams = folder({
    name: "Assets",
    parentId: publicRoot.id,
    slot: "public-assets",
  });
  const plain = folder({ name: "Architecture", parentId: diagrams.id });
  const personal = folder({
    name: "Personal",
    ownerIds: [SUBJECT],
    accessMode: "restricted",
  });
  const mine = folder({
    name: "Diagrams",
    parentId: personal.id,
    ownerIds: [SUBJECT],
  });
  const known = [publicRoot, diagrams, plain, personal, mine];
  const s = session();
  const admin = { ...session(), deploymentRole: "platform-administrator" };
  const items = (who, f) => explorerItems(who, f, known, personal.id);
  // DG-297: a Personal folder named like a former fixed one is ordinary: the owner manages it.
  assert.deepEqual(items(s, mine), [
    "open",
    "new-diagram",
    "import-file",
    "import-folder",
    "new-folder",
    "new-project",
    "new-product",
    "new-product-from-catalog",
    "share",
    "rename",
    "move",
    "publish-folder",
    "delete",
  ]);
  // A fixed Public folder is never shared, renamed, moved or deleted; its Access… is read-only.
  assert.deepEqual(items(admin, diagrams), [
    "open",
    "new-diagram",
    "import-file",
    "import-folder",
    "new-folder",
    "access",
  ]);
  // Inside Public an administrator manages folders by role, but never shares them.
  assert.deepEqual(items(admin, plain), [
    "open",
    "new-diagram",
    "import-file",
    "import-folder",
    "new-folder",
    "access",
    "rename",
    "move",
    "delete",
  ]);
  // Everyone else reads Public: Access only.
  assert.deepEqual(items(s, diagrams), ["open", "access"]);
  assert.deepEqual(items(s, plain), ["open", "access"]);
});

test("a folder's Explorer menu: a Public co-owner manages that folder and below it only", () => {
  const publicRoot = folder({ name: "Public", slot: "public-root" });
  const diagrams = folder({
    name: "Assets",
    parentId: publicRoot.id,
    // The administrator who set the server up stays recorded here; it counts for nobody.
    ownerIds: [SUBJECT],
    slot: "public-assets",
  });
  const team = folder({
    name: "Team",
    parentId: diagrams.id,
    ownerIds: [SUBJECT],
  });
  const below = folder({ name: "Below", parentId: team.id });
  const sibling = folder({ name: "Sibling", parentId: diagrams.id });
  const known = [publicRoot, diagrams, team, below, sibling];
  const s = session();
  const managed = [
    "open",
    "new-diagram",
    "import-file",
    "import-folder",
    "new-folder",
    "access",
    "rename",
    "move",
    "delete",
  ];
  const readOnly = ["open", "access"];
  assert.deepEqual(explorerItems(s, team, known), managed);
  assert.deepEqual(explorerItems(s, below, known), managed);
  assert.deepEqual(explorerItems(s, sibling, known), readOnly);
  assert.deepEqual(explorerItems(s, diagrams, known), readOnly);
  assert.deepEqual(explorerItems(s, publicRoot, known), readOnly);
});

const renderAccess = (props) =>
  renderToStaticMarkup(
    h(access.AccessBody, { selfId: SUBJECT, onRetry: () => {}, ...props }),
  );

test("Access in Public lists who has access without being listed, then the co-owners", () => {
  const f = folder({ ownerIds: [] });
  const bea = grant({ role: "folder-owner" }, { displayName: "Bea Author" });
  const team = grant(
    { role: "reader" },
    { type: "group", displayName: "Team", subjectId: null },
  );
  const target = { kind: "folder", folder: f };
  const listed = renderAccess({
    target,
    load: {
      kind: "ready",
      folder: f,
      grants: [bea, team],
      editable: false,
      inPublic: true,
    },
  });
  assert.match(listed, /Everyone signed in/);
  assert.match(listed, /Administrators/);
  assert.match(listed, /Bea Author/);
  assert.match(listed, />Co-owner</);
  // A grant other than a person's Co-owner grant counts for nothing in Public, and says so.
  assert.match(listed, /Team/);
  assert.match(listed, /No effect in Public/);
  assert.doesNotMatch(listed, /Folder owners:/);
  const hidden = renderAccess({
    target,
    load: {
      kind: "ready",
      folder: f,
      grants: null,
      editable: false,
      inPublic: true,
    },
  });
  assert.match(hidden, /Everyone signed in/);
  assert.match(hidden, /Only the folder.s owners can see who has access/);
  assert.doesNotMatch(hidden, /Bea Author/);
});

test("Access on a hidden Public folder lists its readers with effect and not everyone signed in (owner request 2026-11-06)", () => {
  const f = folder({ ownerIds: [], accessMode: "restricted" });
  const bea = grant({ role: "folder-owner" }, { displayName: "Bea Author" });
  const dana = grant({ role: "reader" }, { displayName: "Dana Reviewer" });
  const target = { kind: "folder", folder: f };
  const here = renderAccess({
    target,
    load: {
      kind: "ready",
      folder: f,
      grants: [bea, dana],
      editable: false,
      inPublic: true,
      hidden: "here",
    },
  });
  assert.doesNotMatch(here, /Everyone signed in/);
  assert.match(here, /Administrators/);
  assert.match(here, /Dana Reviewer/);
  assert.doesNotMatch(here, /No effect in Public/);
  const inside = renderAccess({
    target: { kind: "folder", folder: folder({ ownerIds: [] }) },
    load: {
      kind: "ready",
      folder: folder({ ownerIds: [] }),
      grants: [bea],
      editable: false,
      inPublic: true,
      hidden: "inside",
    },
  });
  assert.doesNotMatch(inside, /Everyone signed in/);
  assert.match(inside, /Bea Author/);
});

test("Access shows folder owners to owners and the diagram owner to its owner", () => {
  const f = folder({ ownerIds: [SUBJECT] });
  const dana = grant(
    { role: "folder-owner" },
    { subjectId: SUBJECT, displayName: "Dana Example" },
  );
  const bea = grant({ role: "folder-owner" }, { displayName: "Bea Author" });
  const reader = grant({ role: "reader" }, { displayName: "Chris" });
  const doc = documentBody({ folderId: f.id, ownerId: SUBJECT });
  const own = renderAccess({
    target: { kind: "document", document: doc },
    load: { kind: "ready", folder: f, grants: [dana, bea, reader] },
  });
  assert.match(own, /Folder owners: Dana Example, Bea Author/);
  assert.match(own, /You are this diagram.s owner/);
  const other = renderAccess({
    target: {
      kind: "document",
      document: { ...doc, ownerId: bea.principal.subjectId },
    },
    load: { kind: "ready", folder: f, grants: null },
  });
  assert.match(other, /owned by someone else/);
  assert.doesNotMatch(other, /does not give their name/);
  assert.doesNotMatch(other, /Folder owners:/);
});

test("Access names the diagram's owner to everyone who can open it (DG-56)", () => {
  const f = folder({ ownerIds: [SUBJECT] });
  const owner = { id: "subject-bea", displayName: "Bea Author" };
  const named = renderAccess({
    target: {
      kind: "document",
      document: documentBody({ folderId: f.id, ownerId: owner.id, owner }),
    },
    load: { kind: "ready", folder: f, grants: null },
  });
  assert.match(named, /This diagram.s owner is Bea Author\./);
  assert.doesNotMatch(named, /owned by someone else/);
  // A name that belongs to an earlier owner is never shown as the current one.
  const stale = renderAccess({
    target: {
      kind: "document",
      document: documentBody({
        folderId: f.id,
        ownerId: "subject-chris",
        owner,
      }),
    },
    load: { kind: "ready", folder: f, grants: null },
  });
  assert.doesNotMatch(stale, /Bea Author/);
  assert.match(stale, /owned by someone else/);
});
