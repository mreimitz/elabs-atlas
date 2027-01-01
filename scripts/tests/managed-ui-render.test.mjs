/**
 * DG-56 / DG-77 UI: what the managed sidebar, compare view and managed route render for a
 * given session and store state. Static markup only; the stores are prepared directly with
 * schema-valid fixtures, so no request is made.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  compare,
  documentBody,
  folder,
  managedSession,
  managedValidator,
  SUBJECT,
} from "./helpers/managed-ui-fixtures.mjs";
import { personalArea } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The shell modules read these at import; nothing here navigates or stores anything.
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
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/managed-ui-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

function render(element, session) {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: session },
      h(ui.SidebarProvider, { open: true, onOpenChange() {} }, element),
    ),
  );
}

function prepare() {
  const team = folder({ name: "Team Platform" });
  const child = folder({
    name: "Payments",
    parentId: team.id,
    accessMode: "restricted",
  });
  const shared = documentBody({ folderId: team.id, title: "Landscape" });
  const draft = documentBody({
    folderId: team.id,
    title: "My draft",
    visibility: "private",
  });
  for (const [name, body] of [
    ["Folder", team],
    ["Folder", child],
    ["Document", shared],
    ["Document", draft],
  ])
    assert.equal(managedValidator(name)(body), true);
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: { status: "ready", area: { status: "unavailable" }, error: null },
    shared: {
      status: "ready",
      error: null,
      folders: [team, child],
      cursor: "more",
    },
    expanded: new Set([team.id]),
    documents: {
      [team.id]: {
        status: "ready",
        error: null,
        items: [shared, draft],
        cursors: { mine: null, "shared-drafts": "next" },
      },
    },
  });
  return { team, child, shared, draft };
}

test("the managed sidebar shows Personal as a placeholder and Shared with me as a tree", () => {
  const { child, shared, draft } = prepare();
  const html = render(h(ui.ManagedNavigation), managedSession());
  assert.match(html, />Personal</);
  // Owner decision of 2026-10-04: the Shared area reads "Shared with me" everywhere,
  // including the Move dialog's destination groups (its legends; the dialog itself renders
  // in a portal, so scripts/tests/settings-browser.mjs reads them in a browser).
  assert.match(html, />Shared with me</);
  assert.doesNotMatch(html, />Shared</);
  assert.equal(ui.NAV_LABELS.shared, "Shared with me");
  assert.equal(ui.MOVE_LABELS.shared, ui.NAV_LABELS.shared);
  assert.equal(ui.MOVE_LABELS.personal, ui.NAV_LABELS.personal);
  assert.match(html, /Your Personal area will appear here\./);
  assert.match(html, /Team Platform/);
  // The child folder is nested under its parent, not a second top-level entry.
  assert.match(html, new RegExp(`data-managed-folder="${child.id}"`));
  // Every folder row, nested or not, is a real button (focusable, with its expanded state),
  // never the sub-row's default link without an address (regression of 2026-10-07).
  assert.match(
    html,
    new RegExp(`<button[^>]*data-managed-folder="${child.id}"`),
  );
  assert.doesNotMatch(html, /<a(?![^>]*href=)[^>]*data-managed-folder=/);
  assert.match(html, /aria-label="Restricted folder"/);
  assert.match(html, new RegExp(`href="#m/doc/${shared.id}"`));
  assert.match(html, new RegExp(`href="#m/doc/${draft.id}"`));
  assert.match(html, /aria-label="Private draft"/);
  assert.match(html, /aria-label="Actions for Landscape"/);
  assert.match(html, /aria-label="Actions for folder Team Platform"/);
  assert.match(html, /Load more diagrams/);
  assert.match(html, /Load more folders/);
  assert.match(html, /aria-expanded="true"/);
});

test("a project folder is one row: no expand control, no child rows, it opens the project page (DG-315)", () => {
  const { team } = prepare();
  const profile = {
    kind: "project",
    documentId: documentBody().id,
    name: "Atlas",
    slug: "atlas",
    iconDocumentId: null,
    iconCatalog: null,
    stage: "building",
    type: "software",
  };
  const project = folder({ name: "Atlas", parentId: team.id, profile });
  assert.equal(managedValidator("Folder")(project), true);
  const about = documentBody({ folderId: project.id, title: "About Atlas" });
  const state = ui.managedNavStore.get();
  ui.managedNavStore.set({
    shared: { ...state.shared, folders: [team, project] },
    // Even when expanded (a stored tree, a document revealed inside it), nothing shows below.
    expanded: new Set([team.id, project.id]),
    documents: {
      ...state.documents,
      [project.id]: {
        status: "ready",
        error: null,
        items: [about],
        cursors: { mine: null, "shared-drafts": null },
      },
    },
  });
  const html = render(h(ui.ManagedNavigation), managedSession());
  // Its row: the project's glyph and name, and its own menu.
  const row = html.match(
    new RegExp(`<button[^>]*data-managed-folder="${project.id}"[^>]*>`),
  )?.[0];
  assert.ok(row, "the project's row renders");
  assert.match(row, /data-profile-kind="project"/);
  assert.doesNotMatch(row, /aria-expanded/);
  assert.match(html, /aria-label="Actions for folder Atlas"/);
  // No chevron, and nothing it holds.
  assert.doesNotMatch(
    html,
    new RegExp(`data-managed-folder-toggle="${project.id}"`),
  );
  assert.doesNotMatch(html, /About Atlas/);
  assert.doesNotMatch(html, new RegExp(`href="#m/doc/${about.id}"`));
  // An ordinary folder keeps its chevron.
  assert.match(html, new RegExp(`data-managed-folder-toggle="${team.id}"`));
});

test("a product folder shows only its sub-products: no documents, no other folders, a chevron only with sub-products (DG-315)", () => {
  const { team } = prepare();
  const productProfile = (name) => ({
    kind: "product",
    documentId: documentBody().id,
    name,
    slug: name.toLowerCase(),
    iconDocumentId: null,
    iconCatalog: null,
    stage: null,
    type: null,
  });
  const product = folder({
    name: "Analytics",
    parentId: team.id,
    profile: productProfile("Analytics"),
  });
  const sub = folder({
    name: "Dashboards",
    parentId: product.id,
    profile: productProfile("Dashboards"),
  });
  const pictures = folder({ name: "Pictures", parentId: product.id });
  for (const each of [product, sub])
    assert.equal(managedValidator("Folder")(each), true);
  const about = documentBody({
    folderId: product.id,
    title: "About Analytics",
  });
  const inSub = documentBody({ folderId: sub.id, title: "About Dashboards" });
  const ready = (items) => ({
    status: "ready",
    error: null,
    items,
    cursors: { mine: null, "shared-drafts": null },
  });
  const state = ui.managedNavStore.get();
  ui.managedNavStore.set({
    shared: { ...state.shared, folders: [team, product, sub, pictures] },
    expanded: new Set([team.id, product.id, sub.id, pictures.id]),
    documents: {
      ...state.documents,
      [product.id]: ready([about]),
      [sub.id]: ready([inSub]),
    },
  });
  const html = render(h(ui.ManagedNavigation), managedSession());
  const row = (id) =>
    html.match(
      new RegExp(`<button[^>]*data-managed-folder="${id}"[^>]*>`),
    )?.[0];
  // The product: its glyph, its menu and a chevron, since it has a sub-product.
  assert.match(row(product.id) ?? "", /data-profile-kind="product"/);
  assert.match(html, /aria-label="Actions for folder Analytics"/);
  assert.match(html, new RegExp(`data-managed-folder-toggle="${product.id}"`));
  // Beneath it only the sub-product, itself one item: no chevron, nothing it holds.
  assert.match(row(sub.id) ?? "", /data-profile-kind="product"/);
  assert.doesNotMatch(
    html,
    new RegExp(`data-managed-folder-toggle="${sub.id}"`),
  );
  // Neither product's documents nor its plain folder are listed.
  assert.equal(row(pictures.id), undefined);
  assert.doesNotMatch(html, /About Analytics|About Dashboards/);
  assert.doesNotMatch(html, new RegExp(`href="#m/doc/${about.id}"`));
});

test("actions the session does not grant are not offered", () => {
  const { team } = prepare();
  const denied = { allowed: false, reason: "forbidden" };
  const html = render(
    h(ui.ManagedNavigation),
    managedSession({
      "document.delete": denied,
      "document.create": denied,
      "document.write": denied,
      // Per-resource actions are offered unless the session refuses them.
      "resource.move": denied,
    }),
  );
  // Access… stays: every reader may see where access comes from. DG-315: the row offers what
  // the explorer offers (Suggest changes…, History, Used in); nothing that writes is offered.
  assert.match(
    html,
    /aria-label="Actions for Landscape" data-menu-items="show-in-explorer copy-link pin access submit history used-in"/,
  );
  // DG-300: a Shared with me item also offers its place in the person's own Shared tree, which
  // needs no grant (it changes nobody's access).
  assert.match(
    html,
    /aria-label="Actions for folder Team Platform" data-menu-items="show-in-explorer access shared-move"/,
  );
  // DG-300: the person's own order of Shared with me needs no grant (it changes nobody's
  // access): the area row offers New folder…, each Shared item "Move in Shared with me…" and a
  // drag within that tree. Every other entry stays refused.
  assert.match(
    html,
    /aria-label="Shared with me actions" data-menu-items="show-in-explorer new-folder"/,
  );
  const granted = html
    .replaceAll(' shared-move"', '"')
    .replace(
      'aria-label="Shared with me actions" data-menu-items="show-in-explorer new-folder"',
      "",
    );
  assert.doesNotMatch(
    granted,
    /data-menu-items="[^"]*(move|delete|rename|new-|import-)/,
  );
  // Nothing may be moved, so no row is draggable but the Shared item in that tree, and the
  // documents, which a whiteboard takes and no folder does (DG-537, board-row-drag test).
  const draggable = [...html.matchAll(/<[^>]*draggable="true"[^>]*>/g)]
    .map(([tag]) => tag)
    .filter((tag) => !/^<a [^>]*data-managed-document="/.test(tag));
  assert.equal(draggable.length, 1);
  assert.match(draggable[0], new RegExp(`data-managed-folder="${team.id}"`));
});

test("rows the session may move are draggable; folders are drop targets (the removed local tree's behaviour)", () => {
  const { shared } = prepare();
  const html = render(h(ui.ManagedNavigation), managedSession());
  assert.match(
    html,
    new RegExp(`<a[^>]*href="#m/doc/${shared.id}"[^>]*draggable="true"`),
  );
  assert.match(
    html,
    /aria-label="Actions for Landscape" data-menu-items="show-in-explorer copy-link pin rename access submit move history used-in delete"/,
  );
});

test("folder and diagram menus: Share… for owners, Access… for everyone else", () => {
  const share = () => {};
  const access = () => {};
  const full = {
    newDiagram: share,
    share,
    access,
    move: share,
    documentAccess: access,
    moveDocument: share,
    deleteDocument: share,
  };
  assert.deepEqual(ui.folderMenuItems(full, true), [
    "new-diagram",
    "share",
    "move",
  ]);
  assert.deepEqual(ui.folderMenuItems(full, false), ["new-diagram", "access"]);
  // An owner whose session refuses sharing (outage grace) still sees who has access.
  assert.deepEqual(ui.folderMenuItems({ ...full, share: undefined }, true), [
    "new-diagram",
    "access",
    "move",
  ]);
  assert.deepEqual(ui.documentMenuItems(full), [
    "copy-link",
    "access",
    "move",
    "delete",
  ]);
  // DG-548: a new design has one way to review, into Design; a diagram keeps both.
  const sends = (kind) =>
    ui
      .documentMenuItems({}, "tree", {
        kind,
        draft: true,
        permissions: { submit: true, publish: true },
      })
      .filter((id) => id === "submit" || id === "publish");
  for (const kind of ["theme", "story-template", "document-design"])
    assert.deepEqual(sends(kind), ["publish"], kind);
  assert.deepEqual(sends("diagram"), ["submit", "publish"]);
  // Rename… for a diagram, component or template (owner report 2026-10-07), where the session
  // offers document.write.
  assert.deepEqual(ui.documentMenuItems({ ...full, renameDocument: share }), [
    "copy-link",
    "access",
    "rename",
    "move",
    "delete",
  ]);
  // Owner requirements of 2026-10-04: New folder… and Delete folder… on the folders the
  // person owns; New folder… anywhere in their own Personal tree; never Delete for a root.
  const folders = { ...full, newFolder: share, deleteFolder: share };
  assert.deepEqual(ui.folderMenuItems(folders, true), [
    "new-diagram",
    "new-folder",
    "share",
    "move",
    "delete",
  ]);
  // Rename folder… (owner decision 2026-10-07): owned folders, never a Personal root, and
  // only where the session offers it.
  const renamable = { ...folders, renameFolder: share };
  assert.deepEqual(ui.folderMenuItems(renamable, true), [
    "new-diagram",
    "new-folder",
    "share",
    "rename",
    "move",
    "delete",
  ]);
  assert.ok(!ui.folderMenuItems(renamable, true, true).includes("rename"));
  assert.ok(!ui.folderMenuItems(renamable, false).includes("rename"));
  assert.ok(!ui.folderMenuItems(folders, true).includes("rename"));
  assert.deepEqual(ui.folderMenuItems(folders, false), [
    "new-diagram",
    "access",
  ]);
  assert.deepEqual(ui.folderMenuItems(folders, true, true), [
    "new-diagram",
    "new-folder",
    "share",
    "move",
  ]);
  assert.deepEqual(ui.folderMenuItems({ ...folders, personal: true }, false), [
    "new-diagram",
    "new-folder",
    "access",
  ]);
  assert.deepEqual(ui.documentMenuItems({ documentAccess: access }), [
    "copy-link",
    "access",
  ]);
  // A fixed folder (DG-126 slots; DG-127): no Share…, Rename, Move or Delete, for anyone. Its
  // Access… is read-only.
  assert.deepEqual(ui.folderMenuItems(renamable, true, false, true), [
    "new-diagram",
    "new-folder",
    "access",
  ]);
  assert.deepEqual(ui.folderMenuItems(renamable, false, false, true), [
    "new-diagram",
    "access",
  ]);
});

test("a managed session gets managed navigation and Reviews & Trash in the rail", () => {
  prepare();
  const managed = render(h(ui.RailNav), managedSession());
  assert.match(managed, /data-slot="managed-nav"/);
  assert.match(managed, /href="#m\/reviews-and-trash"/);
  assert.doesNotMatch(
    managed,
    /Search the workspace|data-slot="workspace-search"/,
  );
});

test("the rail has no local workspace tree: without a session it still draws the hosted sidebar", () => {
  // DG-113 slice 5: local mode's workspace tree is gone. A gate that could not read the session
  // (503, network) opens the app without one; the rail then shows the hosted areas with their
  // own loading and error states, never the local tree and its "dev server" error.
  prepare();
  for (const session of [null]) {
    const rail = render(h(ui.RailNav), session);
    assert.match(rail, /data-slot="managed-nav"/);
    assert.doesNotMatch(rail, /Loading the workspace|from the dev server/);
  }
});

test("a managed route without a session renders the fallback unchanged", () => {
  const fallback = h("p", null, "home-fallback");
  for (const session of [null]) {
    const html = render(
      h(ui.ManagedRoute, {
        route: { kind: "managed", view: "trash" },
        fallback,
      }),
      session,
    );
    assert.equal(html.includes("home-fallback"), true);
    assert.doesNotMatch(html, /managed-trash/);
  }
});

test("compare shows structured changes and the exact texts in the diff editor", () => {
  const body = compare({
    changes: [
      { kind: "node", path: "nodes.api", change: "added" },
      { kind: "edge", path: "edges.0", change: "removed" },
    ],
  });
  assert.equal(managedValidator("Compare")(body), true);
  const html = renderToStaticMarkup(h(ui.CompareResult, { compare: body }));
  assert.match(html, /nodes\.api/);
  assert.match(html, />Added</);
  assert.match(html, />Removed</);
  // The whole-file diff opens in the side-by-side editor, which loads with the comparison.
  assert.match(html, /data-slot="managed-diff"/);
  assert.match(html, /Opening the comparison…/);
  assert.doesNotMatch(html, /data-diff=/);

  // A diff that is not one whole-file hunk keeps its raw lines rather than guessing texts.
  const partial = renderToStaticMarkup(
    h(ui.CompareResult, {
      compare: compare({
        exactYamlDiff:
          '--- base\n+++ target\n@@ -3,1 +3,1 @@\n-title: "Old"\n+title: "New"\n',
      }),
    }),
  );
  assert.match(partial, /data-diff="add"[^>]*>\+title: &quot;New&quot;/);
  assert.match(partial, /data-diff="remove"[^>]*>-title: &quot;Old&quot;/);
  assert.match(partial, /data-diff="hunk"/);
  assert.equal(ui.diffKind("+++ target"), "header");
  assert.equal(ui.diffKind(" context"), "context");

  const unavailable = renderToStaticMarkup(
    h(ui.CompareResult, {
      compare: compare({ semanticStatus: "unavailable", changes: [] }),
    }),
  );
  assert.match(unavailable, /Structured changes are not available/);
  const identical = renderToStaticMarkup(
    h(ui.CompareResult, {
      compare: compare({ exactYamlDiff: "", changes: [] }),
    }),
  );
  assert.match(identical, /identical text/);
});

/** A ready Personal area (DG-75) and a colleague's shared Personal folder. */
function preparePersonal() {
  const root = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const sub = folder({
    name: "Drafts",
    parentId: root.id,
    ownerIds: [SUBJECT],
  });
  const deep = folder({ name: "Deep", parentId: sub.id, ownerIds: [SUBJECT] });
  const own = documentBody({
    folderId: root.id,
    title: "Root sketch",
    visibility: "private",
  });
  // A colleague's Personal root as the server provisions it: restricted, named "Personal".
  const colleague = folder({
    name: "Personal",
    accessMode: "restricted",
    ownerDisplay: "Alice Example",
  });
  const nested = folder({
    name: "Designs",
    parentId: uuidOf(colleague),
    ownerDisplay: "Alice Example",
  });
  // A subfolder of Bea's Personal area shared on its own: its parent is not readable, so the
  // Shared list reports it with `parentId: null`, like a root.
  const lone = folder({
    name: "Deployment designs",
    ownerDisplay: "Bea Author",
  });
  const area = personalArea(root, [sub], "more");
  assert.equal(managedValidator("PersonalArea")(area), true);
  assert.equal(managedValidator("Folder")(colleague), true);
  assert.equal(managedValidator("Folder")(lone), true);
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root,
        folders: [sub],
        cursor: "more",
        createFolder: async () => sub,
      },
    },
    shared: {
      status: "ready",
      error: null,
      folders: [colleague, lone],
      cursor: null,
    },
    // The lazy index supplies the subfolder below the area list.
    index: { status: "ready", error: null, folders: [deep, nested] },
    expanded: new Set([sub.id]),
    documents: {
      [root.id]: {
        status: "ready",
        error: null,
        items: [own],
        cursors: { mine: null, "shared-drafts": null },
      },
    },
  });
  return { root, sub, deep, own, colleague, nested, lone };
}

function uuidOf(f) {
  return f.id;
}

test("Personal shows its root's contents with lazy subfolders and its own actions", () => {
  const { root, sub, deep, own } = preparePersonal();
  const html = render(h(ui.ManagedNavigation), managedSession());
  // The root itself is the area heading, not a row.
  assert.doesNotMatch(html, new RegExp(`data-managed-folder="${root.id}"`));
  assert.match(html, new RegExp(`data-managed-folder="${sub.id}"`));
  assert.match(html, new RegExp(`data-managed-folder="${deep.id}"`));
  assert.match(html, new RegExp(`href="#m/doc/${own.id}"`));
  assert.match(html, /aria-label="Actions for your Personal area"/);
  assert.match(html, /aria-label="Actions for folder Drafts"/);
  assert.match(html, /Load more folders/);
  assert.doesNotMatch(html, /Your Personal area will appear here/);
});

test("Shared labels a colleague's Personal area by its owner", () => {
  const { nested, lone } = preparePersonal();
  const html = render(h(ui.ManagedNavigation), managedSession());
  assert.match(html, /title="Alice Example’s Personal"/);
  assert.match(html, /aria-label="Expand Alice Example’s Personal"/);
  // Issue #26 (owner 2026-11-06): every Shared row is one line. The owner's avatar sits at the
  // row's end, outside the row's button and before its "…" button, and opens the owner's card
  // (owner rule: a person is never a bare name).
  const rowOf = (name) => {
    const at = html.indexOf(`title="${name}"`);
    const start = html.lastIndexOf("data-managed-folder=", at);
    const button = html.indexOf("</button>", at);
    const menu = html.indexOf("Actions for folder", button);
    return {
      button: html.slice(start, button),
      end: html.slice(button, menu),
    };
  };
  const alice = rowOf("Alice Example’s Personal");
  assert.doesNotMatch(alice.button, /data-slot="person-avatar"/);
  assert.match(
    alice.end,
    /<button[^>]*aria-label="Owner: Alice Example"[^>]*data-slot="person-button"[^>]*data-place="owner"[^>]*>.*data-slot="person-avatar"/,
  );
  // A separately shared subfolder keeps its own name; where it lives is no second line but
  // stays in its accessible name and its tooltip (wave-2 review of DG-56); it is never
  // mistaken for Bea's whole Personal area.
  const bea = rowOf("Deployment designs (in Bea Author’s Personal)");
  assert.match(
    bea.button,
    /title="Deployment designs \(in Bea Author’s Personal\)">Deployment designs<\/span><span class="sr-only"> \(in Bea Author’s Personal\)<\/span>/,
  );
  assert.doesNotMatch(bea.button, /managed-folder-owner|person-avatar/);
  assert.doesNotMatch(html, /data-slot="managed-folder-owner"/);
  assert.match(
    bea.end,
    /<button[^>]*aria-label="Owner: Bea Author"[^>]*data-slot="person-button"[^>]*data-place="owner"[^>]*>.*data-slot="person-avatar"/,
  );
  // Room for the avatar and the "…" button: the name truncates before both.
  assert.match(
    html,
    new RegExp(
      `<button[^>]*class="[^"]*\\bpe-14\\b[^"]*"[^>]*data-managed-folder="${lone.id}"`,
    ),
  );
  assert.match(
    html,
    /aria-label="Expand Deployment designs \(in Bea Author’s Personal\)"/,
  );
  assert.doesNotMatch(html, /Bea Author’s Personal"/);
  // A team folder names no owner: no avatar.
  assert.equal(html.match(/data-slot="person-button"/g)?.length, 2);
  // A folder the caller does not own offers no sharing or move: without "New diagram",
  // its menu holds only Access…, while the caller's own Personal folders keep theirs.
  const noCreate = render(
    h(ui.ManagedNavigation),
    managedSession({
      "document.create": { allowed: false, reason: "forbidden" },
    }),
  );
  assert.match(
    noCreate,
    /aria-label="Actions for folder Alice Example’s Personal" data-menu-items="show-in-explorer access shared-move"/,
  );
  assert.match(
    noCreate,
    /aria-label="Actions for folder Drafts" data-menu-items="show-in-explorer pin rename move new-folder new-project new-product new-product-from-catalog share publish-folder delete"/,
  );
  // Its subfolder is not shown until the folder is opened.
  assert.doesNotMatch(html, new RegExp(`data-managed-folder="${nested.id}"`));
});

test("the Personal row's right-click menu lists its … menu's entries (DG-187 [04])", () => {
  preparePersonal();
  const html = render(h(ui.ManagedNavigation), managedSession());
  const dots = html.match(
    /aria-label="Actions for your Personal area" data-menu-items="([^"]*)"/,
  )?.[1];
  assert.ok(dots, "the Personal row has a … menu");
  // The right-click trigger is the Personal row itself: the last one before its label.
  const label = html.indexOf('id="managed-area-personal"');
  assert.ok(label > 0);
  const triggers = [
    ...html.slice(0, label).matchAll(/data-context-menu-items="([^"]*)"/g),
  ];
  const right = triggers.at(-1);
  assert.ok(right, "the Personal row opens a right-click menu");
  assert.doesNotMatch(
    html.slice(right.index, label),
    /data-managed-folder=|data-managed-area=/,
    "the trigger found is the Personal row's own",
  );
  assert.equal(right[1], dots);
});

test("Shared: an owned folder offers New folder… and Delete folder…; a Personal root never Delete", () => {
  const { root } = preparePersonal();
  // A team folder the person owns, and (a server without the Personal endpoint) their own
  // Personal root listed among the readable folders.
  const team = folder({ name: "Team Platform", ownerIds: [SUBJECT] });
  const ownRoot = folder({
    name: "Personal",
    accessMode: "restricted",
    ownerIds: [SUBJECT],
  });
  for (const body of [team, ownRoot])
    assert.equal(managedValidator("Folder")(body), true);
  ui.managedNavStore.set((state) => ({
    shared: {
      ...state.shared,
      folders: [team, ownRoot, ...state.shared.folders],
    },
  }));
  const html = render(h(ui.ManagedNavigation), managedSession());
  assert.match(
    html,
    /aria-label="Actions for folder Team Platform" data-menu-items="show-in-explorer rename move new-diagram import-file import-folder new-folder share delete shared-move"/,
  );
  assert.match(
    html,
    /aria-label="Actions for folder Personal" data-menu-items="show-in-explorer move new-diagram import-file import-folder new-folder share"/,
  );
  // An owned folder is draggable; a Personal root never is. On a server without the Personal
  // endpoint the person's own root is listed here but is no Shared item: no place to arrange.
  assert.match(
    html,
    new RegExp(
      `data-managed-folder="${team.id}"[^>]*draggable="true" data-drag-scope="folder"`,
    ),
  );
  assert.doesNotMatch(
    html,
    new RegExp(
      `data-managed-folder="${ownRoot.id}"[^>]*data-drag-scope="folder"`,
    ),
  );
  assert.doesNotMatch(
    html,
    new RegExp(
      `data-managed-folder="${ownRoot.id}"[^>]*data-drag-scope="shared-with-me"`,
    ),
  );
  // The Personal area's own menu: never Move or Delete for the root.
  assert.match(
    html,
    /aria-label="Actions for your Personal area" data-menu-items="show-in-explorer new-diagram import-file import-folder new-folder new-project new-product new-product-from-catalog"/,
  );
  assert.doesNotMatch(html, new RegExp(`data-managed-folder="${root.id}"`));
  // A session that refuses folder management (directory-outage grace) offers no Delete;
  // one that refuses folder creation offers no New folder….
  const grace = render(
    h(ui.ManagedNavigation),
    managedSession({
      "folder.manage": { allowed: false, reason: "unavailable" },
      "folder.create": { allowed: false, reason: "unavailable" },
    }),
  );
  assert.match(
    grace,
    /aria-label="Actions for folder Team Platform" data-menu-items="show-in-explorer move new-diagram import-file import-folder access"/,
  );
  assert.doesNotMatch(
    grace,
    /aria-label="Actions for (?:folder|your)[^"]*" data-menu-items="[^"]*(new-folder|delete|rename)/,
  );
  // DG-300: a read-only session cannot change the Shared with me order either: no Move in
  // Shared with me, no New folder on the area, and no row is draggable.
  assert.doesNotMatch(grace, /shared-move/);
  assert.match(
    grace,
    /aria-label="Shared with me actions" data-menu-items="show-in-explorer"/,
  );
  assert.doesNotMatch(grace, /data-drag-scope="shared-with-me"/);
  assert.match(
    html,
    /aria-label="Shared with me actions" data-menu-items="show-in-explorer new-folder"/,
  );
});

test("the rail offers Reviews & Trash when either capability is available", () => {
  preparePersonal();
  const refused = { allowed: false, reason: "unavailable" };
  for (const action of ["proposal.read", "document.deleted.read"]) {
    assert.match(
      render(h(ui.RailNav), managedSession({ [action]: refused })),
      /href="#m\/reviews-and-trash"/,
    );
  }
  assert.doesNotMatch(
    render(
      h(ui.RailNav),
      managedSession({
        "proposal.read": refused,
        "document.deleted.read": refused,
      }),
    ),
    /href="#m\/reviews-and-trash"/,
  );
});

// ── DG-127: the three areas ─────────────────────────────────────────────────────────────────

const administrator = (capabilities) => ({
  ...managedSession(capabilities),
  deploymentRole: "platform-administrator",
});

/** `coOwner`: the person co-owns Public/Assets/Diagrams/Architecture (DG-134), which has a
 * subfolder and a sibling, and is still recorded on the fixed Public/Assets itself, which counts
 * for nothing. DG-298: Public's sections are Assets, Templates, Examples; DG-299: Catalog is its
 * own area (root slot `catalog-root`, outside the Public tree); the former Diagrams, Components and Documents are ordinary folders under Assets. */
function prepareAreas({ coOwner = false } = {}) {
  const mine = (name, more = {}) =>
    folder({ name, ownerIds: [SUBJECT], ...more });
  const personalRoot = mine("Personal", { accessMode: "restricted" });
  const drafts = mine("Drafts", { parentId: personalRoot.id });
  // DG-297: Personal has no fixed folders; these are ordinary folders named like the former
  // fixed ones (what migration 059 leaves for an existing person).
  const personalDiagrams = mine("Diagrams", { parentId: personalRoot.id });
  const personalComponents = mine("Components", { parentId: personalRoot.id });
  const personalDocuments = mine("Documents", { parentId: personalRoot.id });
  const publicRoot = folder({ name: "Public", slot: "public-root" });
  const fixed = (name, slot) =>
    folder({
      name,
      parentId: publicRoot.id,
      slot,
      ...(coOwner && slot === "public-assets" ? { ownerIds: [SUBJECT] } : {}),
    });
  const publicChildren = [
    fixed("Assets", "public-assets"),
    fixed("Templates", "public-templates"),
    fixed("Examples", "public-examples"),
  ];
  const catalogRoot = folder({ name: "Catalog", slot: "catalog-root" });
  // DG-299: an ordinary Catalog folder, and one the person co-owns (when `coOwner`).
  const catalogOthers = folder({ name: "Others", parentId: catalogRoot.id });
  const catalogMine = folder({
    name: "Mine",
    parentId: catalogRoot.id,
    ...(coOwner ? { ownerIds: [SUBJECT] } : {}),
  });
  const catalogChildren = [catalogOthers, catalogMine];
  const assets = publicChildren[0];
  const underAssets = (name) => folder({ name, parentId: assets.id });
  const publicDiagrams = underAssets("Diagrams");
  const publicComponents = underAssets("Components");
  const publicDocuments = underAssets("Documents");
  const formerPublic = [publicDiagrams, publicComponents, publicDocuments];
  const architecture = folder({
    name: "Architecture",
    parentId: publicDiagrams.id,
    ...(coOwner ? { ownerIds: [SUBJECT] } : {}),
  });
  const coOwned = coOwner
    ? [
        folder({ name: "Deeper", parentId: architecture.id }),
        folder({ name: "Integration", parentId: publicDiagrams.id }),
      ]
    : [];
  // A shared folder merely named like a fixed one is an ordinary folder (no name matching).
  const decoy = mine("Examples");
  const all = [
    personalRoot,
    drafts,
    personalDiagrams,
    personalComponents,
    personalDocuments,
    publicRoot,
    ...publicChildren,
    ...formerPublic,
    architecture,
    ...coOwned,
    catalogRoot,
    ...catalogChildren,
    decoy,
  ];
  for (const body of all)
    assert.equal(managedValidator("Folder")(body), true, body.name);
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: personalRoot,
        // The server's order (by id); the sidebar sorts them by name (GitHub #18, DG-297).
        folders: [
          drafts,
          personalComponents,
          personalDocuments,
          personalDiagrams,
        ],
        cursor: null,
        createFolder: async () => drafts,
      },
    },
    shared: { status: "ready", error: null, folders: [decoy], cursor: null },
    public: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: publicRoot,
        folders: [...publicChildren]
          .reverse()
          .concat(formerPublic, architecture, coOwned),
        cursor: null,
      },
    },
    catalog: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: catalogRoot,
        folders: catalogChildren,
        cursor: null,
      },
    },
    index: { status: "ready", error: null, folders: [] },
    expanded: new Set([assets.id, publicDiagrams.id, architecture.id]),
    documents: {},
  });
  return {
    personalRoot,
    drafts,
    personalDiagrams,
    personalComponents,
    personalDocuments,
    publicRoot,
    publicChildren,
    catalogRoot,
    catalogChildren,
    assets,
    publicDiagrams,
    publicComponents,
    publicDocuments,
    formerPublic,
    architecture,
    coOwned,
    decoy,
  };
}

const at = (html, needle) => {
  const index = html.indexOf(needle);
  assert.notEqual(index, -1, `${needle} is rendered`);
  return index;
};
/** A tree row's menu items after Show in Explorer, which every one starts with (DG-153). */
const withoutShow = (items) => {
  if (items === undefined) return undefined;
  assert.match(items, /^show-in-explorer(?: |$)/);
  return items.replace(/^show-in-explorer ?/, "");
};
const menuOf = (html, name) =>
  withoutShow(
    html.match(
      new RegExp(
        `aria-label="Actions for folder ${name}" data-menu-items="([^"]*)"`,
      ),
    )?.[1],
  );
const folderOrder = (html, folders) =>
  folders
    .map((f) => [f.name, html.indexOf(`data-managed-folder="${f.id}"`)])
    .sort((a, b) => a[1] - b[1])
    .map(([name]) => name);

test("the rail reads Home, search, Personal, Shared, Public, Catalog, then one Reviews & Trash entry", () => {
  prepareAreas();
  const html = render(h(ui.RailNav), managedSession());
  const order = [
    at(html, 'href="#home"'),
    at(html, 'id="managed-area-personal"'),
    at(html, 'id="managed-area-shared"'),
    at(html, 'id="managed-area-public"'),
    at(html, 'id="managed-area-catalog"'),
    at(html, 'data-slot="nav-final"'),
    at(html, 'href="#m/reviews-and-trash"'),
  ];
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  assert.ok(at(html, 'data-slot="nav-tree-scroll"') < order[4]);
  // The account footer follows this entry in the shell.
  assert.equal(html.indexOf("<a", order[6] + 1), -1);
  assert.doesNotMatch(html, /href="#m\/(reviews|trash)"/);
  // No Recent row (DG-127); Home keeps "Recently opened".
  assert.doesNotMatch(html, />Recent</);
  assert.doesNotMatch(html, /collection=recent/);
});

test("areas list their fixed folders first, in slot order; Personal comes by name; a decoy Examples stays ordinary", () => {
  const f = prepareAreas();
  const html = render(h(ui.ManagedNavigation), managedSession());
  assert.deepEqual(folderOrder(html, f.publicChildren), [
    "Assets",
    "Templates",
    "Examples",
  ]);
  // DG-299: Catalog is its own area after Public, never a Public child; its root is the area
  // row, and its folders are listed under it.
  assert.doesNotMatch(
    html,
    new RegExp(`data-managed-folder="${f.catalogRoot.id}"`),
  );
  for (const child of f.catalogChildren)
    assert.ok(
      at(html, `data-managed-folder="${child.id}"`) >
        at(html, 'id="managed-area-catalog"'),
      child.name,
    );
  assert.ok(
    at(html, 'id="managed-area-catalog"') >
      at(html, `data-managed-folder="${f.publicChildren[2].id}"`),
  );
  // DG-298: the former Diagrams, Components and Documents are listed inside Assets.
  for (const former of f.formerPublic) {
    const formerAt = at(html, `data-managed-folder="${former.id}"`);
    assert.ok(
      formerAt > at(html, `data-managed-folder="${f.assets.id}"`),
      former.name,
    );
    assert.ok(
      formerAt < at(html, `data-managed-folder="${f.publicChildren[1].id}"`),
      former.name,
    );
  }
  assert.deepEqual(
    folderOrder(html, [
      f.drafts,
      f.personalComponents,
      f.personalDocuments,
      f.personalDiagrams,
    ]),
    // DG-297: nothing in Personal is fixed, so nothing is sorted by kind (before: Diagrams,
    // Documents, Components, then Drafts). GitHub #18: by name, never the server's id order.
    ["Components", "Diagrams", "Documents", "Drafts"],
  );
  // The roots are the area rows, never folder rows of their own.
  assert.doesNotMatch(
    html,
    new RegExp(`data-managed-folder="${f.publicRoot.id}"`),
  );
  assert.doesNotMatch(
    html,
    new RegExp(`data-managed-folder="${f.personalRoot.id}"`),
  );
  // The decoy is listed under Shared with an owner's full menu, not as a library folder.
  const decoyAt = at(html, `data-managed-folder="${f.decoy.id}"`);
  assert.ok(decoyAt > at(html, 'id="managed-area-shared"'));
  assert.ok(decoyAt < at(html, 'id="managed-area-public"'));
  assert.equal(
    menuOf(html, "Examples"),
    "rename move new-diagram import-file import-folder new-folder share delete shared-move",
  );
  // No obsolete "Create Templates/Components folder…" actions.
  assert.doesNotMatch(html, /Create (?:Templates|Components) folder/);
});

test("fixed folders offer no Share, Rename, Move or Delete; inside Public only administrators create", () => {
  const f = prepareAreas();
  const html = render(h(ui.ManagedNavigation), managedSession());
  // DG-297: Personal has no fixed children; folders named like the former fixed ones get the
  // owner's full menu, like any other Personal folder (before: only create and Access).
  const ownerMenu =
    "pin rename move new-diagram import-file import-folder new-folder new-project new-product new-product-from-catalog share publish-folder delete";
  const personalMenus = [
    ...html
      .slice(0, at(html, 'id="managed-area-shared"'))
      .matchAll(
        /aria-label="Actions for folder (Diagrams|Components|Documents)" data-menu-items="([^"]*)"/g,
      ),
  ].map((m) => [m[1], withoutShow(m[2])]);
  assert.deepEqual(personalMenus.sort(), [
    ["Components", ownerMenu],
    ["Diagrams", ownerMenu],
    ["Documents", ownerMenu],
  ]);
  // DG-181: a Personal folder may be published to Public.
  assert.equal(menuOf(html, "Drafts"), ownerMenu);
  // Everyone else reads Public: Access only, nothing draggable, nothing to create.
  for (const child of [...f.publicChildren, ...f.formerPublic, f.architecture])
    assert.doesNotMatch(
      html,
      new RegExp(`data-managed-folder="${child.id}"[^>]*draggable="true"`),
    );
  assert.equal(menuOf(html, "Templates"), "pin access");
  // DG-299: a Catalog folder nobody here owns reads like a Public one.
  assert.equal(menuOf(html, "Others"), "access");
  assert.equal(menuOf(html, "Architecture"), "pin access");
  assert.doesNotMatch(
    html.slice(at(html, 'id="managed-area-public"')),
    /data-menu-items="[^"]*(?:new-|import-|share|rename|move|publish-|delete)/,
  );
  // An administrator creates inside Public and manages its ordinary folders, but never shares
  // them, and the fixed children stay fixed.
  const admin = render(h(ui.ManagedNavigation), administrator());
  assert.equal(
    menuOf(admin, "Templates"),
    "pin new-diagram import-file import-folder new-folder access",
  );
  assert.equal(
    menuOf(admin, "Architecture"),
    "pin rename move new-diagram import-file import-folder new-folder access delete",
  );
  assert.match(
    admin,
    new RegExp(
      `data-managed-folder="${f.architecture.id}"[^>]*draggable="true"`,
    ),
  );
  assert.doesNotMatch(
    admin,
    new RegExp(
      `data-managed-folder="${f.publicChildren[1].id}"[^>]*draggable="true"`,
    ),
  );
  // A session that refuses folder creation offers no New folder… there either.
  const refused = render(
    h(ui.ManagedNavigation),
    administrator({ "folder.create": { allowed: false, reason: "forbidden" } }),
  );
  assert.equal(
    menuOf(refused, "Templates"),
    "pin new-diagram import-file import-folder access",
  );
});

test("inside Public a co-owner manages their folder and below it, and reads everywhere else", () => {
  const f = prepareAreas({ coOwner: true });
  const html = render(h(ui.ManagedNavigation), managedSession());
  const managed =
    "pin rename move new-diagram import-file import-folder new-folder access delete";
  assert.equal(menuOf(html, "Architecture"), managed);
  assert.equal(menuOf(html, "Deeper"), managed);
  assert.equal(menuOf(html, "Integration"), "pin access");
  // DG-299: the same holds in the Catalog area: its co-owned folder is theirs, the rest reads.
  assert.equal(menuOf(html, "Mine"), "rename move new-folder access delete");
  assert.equal(menuOf(html, "Others"), "access");
  // The owner recorded on the fixed Assets folder counts for nothing, there or below it.
  assert.equal(menuOf(html, "Assets"), "pin access");
  assert.equal(menuOf(html, "Templates"), "pin access");
  assert.equal(
    html.match(
      /aria-label="Actions for folder Diagrams" data-menu-items="([^"]*)"/g,
    ).length,
    2,
  );
  assert.match(
    html.slice(at(html, 'id="managed-area-public"')),
    /aria-label="Actions for folder Diagrams" data-menu-items="show-in-explorer pin access"/,
  );
  for (const [child, draggable] of [
    [f.architecture, true],
    [f.coOwned[0], true],
    [f.coOwned[1], false],
    [f.publicChildren[0], false],
    [f.publicDiagrams, false],
  ])
    assert.equal(
      new RegExp(`data-managed-folder="${child.id}"[^>]*draggable="true"`).test(
        html,
      ),
      draggable,
      child.name,
    );
});

test("Import file… from a folder menu: each picked file becomes a document there; a refusal does not stop the rest", async () => {
  const f = prepareAreas();
  const state = ui.managedNavStore.get();
  const sent = [];
  ui.configureManaged({
    client: {
      createDocument: async (input) => {
        sent.push(input);
        if (input.title === "refused")
          throw new Error("You may not create documents here.");
        return { id: `doc-${sent.length}` };
      },
    },
  });
  ui.managedNavStore.set(state);
  const text = 'diagram: "1"\ntitle: Gateway # kept as written\n';
  const files = [
    new File([text], "gateway.yaml"),
    new File([text], "refused.yml"),
    // Not UTF-8: refused before anything is sent.
    new File([new Uint8Array([0xff, 0xfe, 0xfd])], "binary.yaml"),
    new File([text], "edge.YML"),
  ];
  // DG-297: Personal has no Components folder any more. DG-298: neither has Public; the former
  // Public › Components is an ordinary folder under Assets, and no folder makes components
  // (before: imports there became components).
  const componentsFolder = f.publicComponents;
  assert.equal(componentsFolder.slot, undefined);
  const components = await ui.importYamlFilesIntoFolder(
    files,
    componentsFolder.id,
  );
  assert.deepEqual(components.imported, ["doc-1", "doc-3"]);
  assert.deepEqual(
    components.failed.map((file) => file.name),
    ["refused.yml", "binary.yaml"],
  );
  assert.equal(
    components.failed[0].message,
    "You may not create documents here.",
  );
  assert.deepEqual(
    sent.map((input) => [input.folderId, input.title, input.kind]),
    [
      [componentsFolder.id, "gateway", "diagram"],
      [componentsFolder.id, "refused", "diagram"],
      [componentsFolder.id, "edge", "diagram"],
    ],
  );
  assert.equal(sent[0].yaml, text);
  // Anywhere else the file becomes a diagram as well.
  const drafts = await ui.importYamlFilesIntoFolder(
    [new File([text], "landscape.yaml")],
    f.drafts.id,
  );
  assert.deepEqual(drafts.imported, ["doc-4"]);
  assert.deepEqual(
    [sent[3].folderId, sent[3].title, sent[3].kind],
    [f.drafts.id, "landscape", "diagram"],
  );
});

test("a folder import reports what it created and names every file it could not import", () => {
  assert.deepEqual(
    ui.folderImportReport({ imported: ["a", "b"], failed: [] }, "Components"),
    { success: "Imported 2 files into “Components”", failure: null },
  );
  assert.deepEqual(
    ui.folderImportReport(
      { imported: ["a"], failed: [{ name: "b.yaml", message: "Too big." }] },
      "Drafts",
    ),
    {
      success: "Imported 1 file into “Drafts”",
      failure: { title: "Could not import “b.yaml”", description: "Too big." },
    },
  );
  assert.deepEqual(
    ui.folderImportReport(
      {
        imported: [],
        failed: [
          { name: "a.yaml", message: "Too big." },
          { name: "b.yaml", message: "Refused." },
        ],
      },
      "Drafts",
    ),
    {
      success: null,
      failure: {
        title: "2 files could not be imported",
        description: "a.yaml: Too big.; b.yaml: Refused.",
      },
    },
  );
});

test("a Public area that is not provisioned yet says so", () => {
  prepareAreas();
  ui.managedNavStore.set({
    public: { status: "ready", error: null, area: { status: "absent" } },
  });
  const html = render(h(ui.ManagedNavigation), managedSession());
  assert.match(html, /Nothing is public yet\./);
});

test("a proposal's status reads as words, not only colour", () => {
  for (const [status, words] of [
    ["submitted", "Waiting for approval"],
    ["approved", "Approved"],
    ["rejected", "Rejected"],
  ])
    assert.match(
      renderToStaticMarkup(h(ui.StatusBadge, { status })),
      new RegExp(`>${words}<`),
    );
});

test("today's server session (only session.read) still offers per-resource actions", () => {
  prepare();
  // Outside directory-outage grace the server omits write and per-resource actions
  // (server/managed/read-services.mjs); the UI offers them and the server decides.
  const session = {
    ...managedSession(),
    capabilities: { "session.read": { allowed: true, reason: "allowed" } },
  };
  const nav = render(h(ui.ManagedNavigation), session);
  assert.match(nav, /aria-label="Actions for Landscape"/);
  assert.match(nav, /aria-label="Actions for folder Team Platform"/);
  const rail = render(h(ui.RailNav), session);
  assert.match(rail, /href="#m\/reviews-and-trash"/);
});

test("the managed editor's save status reads as words, with Retry and Download when not saved", () => {
  const { store } = ui.managedEditing();
  const line = (status) => {
    store.set({ status });
    return renderToStaticMarkup(h(ui.SaveStatusLine, { title: "Landscape" }));
  };
  const saved = line({ kind: "saved" });
  assert.match(saved, /role="status"/);
  assert.match(saved, /aria-live="polite"/);
  assert.match(saved, new RegExp(ui.SAVE_LABELS.saved));
  assert.doesNotMatch(saved, new RegExp(ui.SAVE_LABELS.retry));
  assert.match(line({ kind: "pending" }), new RegExp(ui.SAVE_LABELS.pending));
  assert.match(line({ kind: "saving" }), /Saving…/);
  const failed = line({
    kind: "failed",
    message: "Atlas could not reach the server.",
  });
  assert.match(failed, /Not saved\. Atlas could not reach the server\./);
  assert.match(failed, new RegExp(ui.SAVE_LABELS.retry));
  assert.match(failed, new RegExp(ui.SAVE_LABELS.download));
  const invalid = line({ kind: "invalid", message: "Fix the YAML errors." });
  assert.doesNotMatch(invalid, new RegExp(ui.SAVE_LABELS.retry));
  assert.match(invalid, new RegExp(ui.SAVE_LABELS.download));
  const stopped = line({ kind: "read-only", message: "It is gone." });
  assert.match(stopped, /Editing stopped\. It is gone\./);
  assert.match(stopped, /data-status="read-only"/);
  store.set({ status: { kind: "saved" } });
});

test("the conflict banner appears only during a conflict and offers both choices", () => {
  const { store } = ui.managedEditing();
  store.set({ status: { kind: "saved" } });
  assert.equal(renderToStaticMarkup(h(ui.ConflictBanner)), "");
  store.set({
    status: { kind: "conflict", theirs: { yaml: 'diagram: "1"\n' } },
  });
  const banner = renderToStaticMarkup(h(ui.ConflictBanner));
  assert.match(banner, /role="alert"/);
  assert.match(banner, new RegExp(ui.SAVE_LABELS.conflictTitle));
  for (const label of [
    ui.SAVE_LABELS.compare,
    ui.SAVE_LABELS.keepMine,
    ui.SAVE_LABELS.useTheirs,
  ])
    assert.match(banner, new RegExp(label));
  store.set({ status: { kind: "saved" } });
});

test("a chart's save messages name a chart, not an image", () => {
  const { store } = ui.managedEditing();
  const before = store.get();
  const id = "chart-being-edited";
  store.set({
    documentId: id,
    loaded: { document: { id, kind: "chart", title: "Visits" } },
    status: { kind: "invalid", message: "Fix the problems." },
  });
  try {
    const note = renderToStaticMarkup(
      h(ui.InvalidSaveNote, { documentId: id, title: "Visits" }),
    );
    assert.match(note, /A chart is saved only while it has no problems/);
    store.set({
      status: { kind: "conflict", theirs: { yaml: "chart: 1\n" } },
    });
    assert.match(
      renderToStaticMarkup(h(ui.ConflictBanner)),
      /Someone else saved this chart while you were editing/,
    );
  } finally {
    store.set(before);
  }
});

// DG-557: a private draft is refused too, so its note may not speak of shared documents.
test("the note of a refused save speaks of a shared document only where that is the reason", () => {
  const { store } = ui.managedEditing();
  const before = store.get();
  const id = "document-being-edited";
  const noteFor = (kind, visibility, problems) => {
    store.set({
      documentId: id,
      loaded: { document: { id, kind, visibility, title: "Report" } },
      status: { kind: "invalid", message: "Refused.", problems },
    });
    return renderToStaticMarkup(
      h(ui.InvalidSaveNote, { documentId: id, title: "Report" }),
    );
  };
  const listed = /Not saved\. Fix the problems in this list/;
  const problems = [{ message: "Remove this line.", sceneId: null, line: 3 }];
  try {
    for (const kind of ["doc", "story", "diagram"]) {
      assert.match(noteFor(kind, "private", problems), listed, kind);
      assert.doesNotMatch(noteFor(kind, "private", problems), /shared/, kind);
    }
    // With nothing named there is no list to point at; a diagram's list is the browser's own.
    for (const kind of ["doc", "story"]) {
      const note = noteFor(kind, "private", undefined);
      assert.match(note, /Not saved\. The server refused this version\./, kind);
      assert.doesNotMatch(note, /shared|in this list/, kind);
    }
    assert.match(noteFor("diagram", "private", undefined), listed);
    // A shared document refused for named lines is not told about its front matter.
    assert.match(noteFor("doc", "shared", problems), listed);
    assert.match(noteFor("doc", "shared", undefined), /front matter/);
    assert.match(noteFor("story", "shared", problems), /A shared story/);
    // A note that never spoke of sharing stays.
    assert.match(noteFor("chart", "private", undefined), /A chart is saved/);
  } finally {
    store.set(before);
  }
});

// Owner decision of 2026-10-06: a managed document has the local top bar; the server's actions
// sit in the File menu on its name, and its save state shows like a workspace file's.
test("the File menu offers the server's actions the session allows, in a fixed order", () => {
  const head = { valid: true };
  const entries = (session, document, options = {}) =>
    ui
      .managedFileMenuEntries({
        document,
        head: { ...head, ...options.head },
        settled: options.settled ?? true,
        permissions: ui.documentPermissions(session, document),
      })
      .map((entry) =>
        entry.disabledReason
          ? `${entry.id} (${entry.disabledReason})`
          : entry.id,
      );
  const diagram = { kind: "diagram", publicationId: null };
  const full = managedSession({
    "document.write": { allowed: true, reason: "allowed" },
    "proposal.submit": { allowed: true, reason: "allowed" },
    "resource.move": { allowed: true, reason: "allowed" },
  });
  // The shared item menu's order (DG-187): Properties… (DG-329: a diagram's Theme) follows
  // Rename, Replace content… follows Export; Move and History sit between Published versions
  // and Used in.
  assert.deepEqual(entries(full, diagram), [
    "copy-link",
    "rename",
    "properties",
    "export",
    "replace-content",
    "access",
    "submit",
    "publications",
    "move",
    "history",
    "used-in",
    "delete",
  ]);
  // Submitting waits for every edit to be saved, and for a draft without problems.
  assert.ok(
    entries(full, diagram, { settled: false }).includes(
      `submit (${ui.MANAGED_FILE_LABELS.unsavedFirst})`,
    ),
  );
  assert.ok(
    entries(full, diagram, { head: { valid: false } }).some((entry) =>
      entry.startsWith("submit (Fix the problems"),
    ),
  );
  // A published document can be copied where the session may copy.
  const copier = managedSession({
    "copy.create": { allowed: true, reason: "allowed" },
  });
  assert.ok(
    entries(copier, { kind: "diagram", publicationId: "p" }).includes("copy"),
  );
  // Refused actions are not offered.
  const refused = managedSession({
    "history.read": { allowed: false, reason: "denied" },
    "document.delete": { allowed: false, reason: "denied" },
    "proposal.submit": { allowed: false, reason: "denied" },
    "resource.move": { allowed: false, reason: "denied" },
  });
  assert.deepEqual(entries(refused, diagram), [
    "copy-link",
    "rename",
    "properties",
    "export",
    "replace-content",
    "access",
    "publications",
    "used-in",
  ]);
});

// DG-128: Publish to Public… sits after Propose changes… on an own Personal document.
test("the File menu offers Publish to Public on an own Personal document only", () => {
  const session = managedSession({
    "proposal.submit": { allowed: true, reason: "allowed" },
  });
  const personal = {
    kind: "diagram",
    publicationId: null,
    lineage: null,
    publishedAs: null,
  };
  const ids = (document, inPersonal, settled = true) =>
    ui
      .managedFileMenuEntries({
        document,
        head: { valid: true },
        settled,
        permissions: ui.documentPermissions(
          session,
          document,
          "head",
          inPersonal,
        ),
      })
      .map((entry) =>
        entry.disabledReason
          ? `${entry.id} (${entry.disabledReason})`
          : entry.id,
      );
  const offered = ids(personal, true);
  assert.equal(offered.indexOf("publish"), offered.indexOf("submit") + 1);
  assert.ok(
    ids(personal, true, false).includes(
      `publish (${ui.MANAGED_FILE_LABELS.unsavedFirst})`,
    ),
  );
  // Outside Personal, once published into Public, or for a reader of the publication: not offered.
  assert.equal(ids(personal, false).includes("publish"), false);
  assert.equal(
    ids({ ...personal, publishedAs: "p" }, true).includes("publish"),
    false,
  );
  assert.equal(
    ui.documentPermissions(session, personal, "published", true).publish,
    false,
  );
  assert.equal(
    ui.documentPermissions(
      managedSession({
        "proposal.submit": { allowed: false, reason: "denied" },
      }),
      personal,
      "head",
      true,
    ).publish,
    false,
  );
});

test("a document that is not edited here is view only, with the reason", () => {
  const session = managedSession();
  const entry = ui.documentPermissions(session, {
    kind: "catalog-entry",
    publicationId: null,
  });
  assert.equal(entry.edit, false);
  assert.equal(entry.readOnlyReason, ui.MANAGED_FILE_LABELS.readOnlyKind);
  const paused = ui.documentPermissions(
    managedSession({
      "document.write": { allowed: false, reason: "unavailable" },
    }),
    { kind: "diagram", publicationId: null },
  );
  assert.equal(paused.edit, false);
  assert.equal(paused.readOnlyReason, ui.MANAGED_FILE_LABELS.paused);
  assert.equal(
    ui.documentPermissions(session, { kind: "diagram", publicationId: null })
      .edit,
    true,
  );
});

test("the bar omits successful save labels; a failed save adds a banner with Retry and Download", () => {
  const { store } = ui.managedEditing();
  const document = documentBody({ title: "Landscape" });
  const path = `atlas:managed:${document.id}`;
  ui.managedDocumentActions.show({
    path,
    document,
    head: { valid: true },
    permissions: ui.documentPermissions(managedSession(), document),
    settled: true,
  });
  for (const kind of ["saved", "pending", "saving"]) {
    store.set({ documentId: document.id, status: { kind } });
    assert.equal(renderToStaticMarkup(h(ui.ManagedSaveState, { path })), "");
  }
  store.set({
    status: { kind: "failed", message: "Atlas could not reach the server." },
  });
  const failed = renderToStaticMarkup(h(ui.ManagedSaveState, { path }));
  assert.match(failed, />Not saved</);
  assert.match(failed, /Not saved\. Atlas could not reach the server\./);
  const banner = renderToStaticMarkup(
    h(ui.SaveProblemBanner, { documentId: document.id, title: "Landscape" }),
  );
  assert.match(banner, /role="alert"/);
  assert.match(banner, new RegExp(ui.SAVE_LABELS.retry));
  assert.match(banner, new RegExp(ui.SAVE_LABELS.download));
  // Another document's failure is not this one's banner.
  assert.equal(
    renderToStaticMarkup(
      h(ui.SaveProblemBanner, { documentId: uuidOther(), title: "Other" }),
    ),
    "",
  );
  // Text with errors moves nothing on the page: no banner, a note in the problem list instead.
  store.set({ status: { kind: "invalid", message: "Fix the errors." } });
  assert.equal(
    renderToStaticMarkup(
      h(ui.SaveProblemBanner, { documentId: document.id, title: "Landscape" }),
    ),
    "",
  );
  const note = renderToStaticMarkup(
    h(ui.InvalidSaveNote, { documentId: document.id, title: "Landscape" }),
  );
  assert.match(note, new RegExp(ui.SAVE_LABELS.download));
  assert.equal(
    renderToStaticMarkup(
      h(ui.InvalidSaveNote, { documentId: uuidOther(), title: "Other" }),
    ),
    "",
  );
  store.set({ documentId: null, status: { kind: "saved" } });
  ui.managedDocumentActions.clear(path);
});

function uuidOther() {
  return "00000000-0000-4000-8000-0000000fffff";
}
