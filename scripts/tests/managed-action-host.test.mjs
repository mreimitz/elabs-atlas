/**
 * DG-153 task 1: one action host for the folder and document dialogs. The sidebar tree and the
 * Home folder tiles render no dialog of their own; they ask the host, with the same request for
 * the same folder, and the host keeps every side effect (a deleted shown document leaves its
 * tab and Home shows). Static markup only: dialogs render in a portal, which server markup never
 * contains, so the host's element for a request is read directly (`actionDialog`).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  OTHER,
  SUBJECT,
  documentBody,
  folder,
  managedSession,
  revision,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The shell modules read these at import; the delete test moves the address on purpose.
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
  await runnerImport(
    `${root}/scripts/tests/helpers/managed-action-host-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
// A managed session's gate enables `#m/…` routes before the app mounts.
ui.setManagedRoutes(true);

const DIALOGS = [
  "NameDialog",
  "NewFolderDialog",
  "DeleteFolderDialog",
  "DeleteDocumentDialog",
  "MoveDialog",
  "AccessDialog",
  "ManagedCreateDialog",
  "SubmitProposalDialog",
];

/** Every name a module imports (static and dynamic), and the modules it imports them from. */
function imports(file) {
  const source = readFileSync(`${root}/${file}`, "utf8");
  const names = new Set();
  const modules = new Set();
  for (const match of source.matchAll(
    /import\s+(type\s+)?([^;]*?)\s+from\s+"([^"]+)"/g,
  )) {
    modules.add(match[3]);
    for (const name of match[2].match(/[A-Za-z_$][\w$]*/g) ?? [])
      names.add(name);
  }
  for (const match of source.matchAll(/import\(\s*"([^"]+)"\s*\)/g))
    modules.add(match[1]);
  return { names, modules, source };
}

/** A request as data: the surfaces add their own focus return and exit (`onClosed`, `exit`). */
function plain(request) {
  if (!request) return request;
  const { onClosed: _onClosed, exit: _exit, ...rest } = request;
  return rest;
}

const adminSession = () => ({
  ...managedSession(),
  deploymentRole: "platform-administrator",
});

test("(a) the sidebar tree imports no dialog of its own", () => {
  for (const file of ["src/managed/navigation.tsx"]) {
    const { names, modules, source } = imports(file);
    for (const dialog of DIALOGS)
      assert.equal(names.has(dialog), false, `${file} imports ${dialog}`);
    assert.equal(
      modules.has("./managed-create-dialog"),
      false,
      `${file} loads the Create dialog`,
    );
    assert.doesNotMatch(source, /role="dialog"|<Dialog\b/);
  }
});

test("(b) a rename opened from the tree shows in the host, never in the tree", () => {
  const team = folder({ name: "Team Platform", ownerIds: [SUBJECT] });
  const session = managedSession();
  ui.closeAction();

  // The tree's own actions are the host's: navigation builds them with `useFolderActions`.
  // (Its static markup proves nothing either way: dialogs render in a portal.)
  const { names, modules } = imports("src/managed/navigation.tsx");
  assert.ok(modules.has("./folder-actions"));
  assert.ok(names.has("useFolderActions"));

  const { actions } = ui.folderActionSets(session, null);
  actions.renameFolder(team);
  const request = ui.currentAction();
  assert.equal(request?.kind, "rename-folder");

  const dialog = ui.actionDialog(request);
  assert.equal(dialog.type, ui.NameDialog);
  assert.equal(dialog.props.title, ui.NAV_LABELS.renameFolderTitle);
  assert.equal(dialog.props.initialValue, team.name);
  assert.equal(dialog.props.open, true);
  ui.closeAction();
});

// DG-489: Home's folder tile menu went with its Folders band. Its request builder was the shared
// `folderRequests`, so the check is now that the tree sends exactly what those builders make.
test("(c) the tree makes the shared folder builders' request for the same folder", () => {
  const session = managedSession();
  const team = folder({ name: "Team Platform", ownerIds: [SUBJECT] });
  const { actions } = ui.folderActionSets(session, null);
  const same = (treeAction, request, name) => {
    treeAction(team);
    const fromTree = plain(ui.currentAction());
    ui.closeAction();
    assert.deepEqual(fromTree, plain(request), name);
  };
  same(actions.renameFolder, ui.folderRequests.rename(team), "rename");
  same(actions.move, ui.folderRequests.move(team), "move");
  same(actions.deleteFolder, ui.folderRequests.delete(team), "delete");
  same(actions.share, ui.folderRequests.access(team), "share");
  same(actions.access, ui.folderRequests.access(team), "access");
  // The tree names the parent in the New folder dialog; the builder alone leaves it out.
  actions.newFolder(team);
  const { parentLabel, ...fromTree } = plain(ui.currentAction());
  ui.closeAction();
  assert.equal(parentLabel, team.name);
  assert.deepEqual(
    fromTree,
    plain(ui.folderRequests.newFolder(team, false, false)),
  );
});

test("the tree's dialogs hand focus back; a document's row dialogs do not", () => {
  const session = managedSession();
  const team = folder({ ownerIds: [SUBJECT] });
  const document = documentBody({ folderId: team.id });
  const { actions } = ui.folderActionSets(session, null);
  actions.renameFolder(team);
  assert.equal(typeof ui.currentAction().onClosed, "function");
  actions.renameDocument(document);
  assert.equal(ui.currentAction().onClosed, undefined);
  actions.deleteDocument(document);
  assert.equal(ui.currentAction().onClosed, undefined);
  ui.closeAction();
});

test("actionsForFolder resolves Personal, Shared, Public and a Public co-owner as the tree does", () => {
  const personalRoot = folder({ ownerIds: [SUBJECT], name: "Personal" });
  const mine = folder({ parentId: personalRoot.id, ownerIds: [SUBJECT] });
  const shared = folder({ ownerIds: [OTHER] });
  const publicRoot = folder({ slot: "public-root", name: "Public" });
  const diagrams = folder({
    parentId: publicRoot.id,
    slot: "public-assets",
    name: "Assets",
  });
  const team = folder({ parentId: diagrams.id, ownerIds: [SUBJECT] });
  const below = folder({ parentId: team.id, ownerIds: [OTHER] });
  const other = folder({ parentId: diagrams.id, ownerIds: [OTHER] });
  const known = [
    personalRoot,
    mine,
    shared,
    publicRoot,
    diagrams,
    team,
    below,
    other,
  ];

  const sets = ui.folderActionSets(managedSession(), personalRoot.id);
  // A Personal folder resolves through `within` (DG-260/256: New project/product are offered
  // there): the personal actions plus exactly those two.
  const personalHere = ui.actionsForFolder(mine, known, sets);
  assert.deepEqual(
    Object.keys(personalHere).sort(),
    [
      ...Object.keys(sets.personalActions),
      "newProject",
      "newProduct",
      // DG-259: From catalog entry… follows New product… wherever that is offered.
      "newProductFromCatalog",
    ]
      .filter((k, i, all) => all.indexOf(k) === i)
      .sort(),
    "Personal",
  );
  assert.equal(typeof personalHere.newProject, "function");
  assert.equal(typeof personalHere.newProduct, "function");
  assert.equal(personalHere.personal, true);
  assert.equal(personalHere.newFolder, sets.personalActions.newFolder);
  assert.equal(ui.actionsForFolder(shared, known, sets), sets.actions);
  // A reader of Public: Access… only, except where they co-own an ordinary folder.
  const reader = ui.actionsForFolder(other, known, sets);
  assert.equal(reader.renameFolder, undefined);
  assert.equal(typeof reader.access, "function");
  for (const coOwned of [team, below]) {
    const owner = ui.actionsForFolder(coOwned, known, sets);
    assert.equal(owner.owns(coOwned), true);
    assert.equal(typeof owner.renameFolder, "function");
    assert.equal(owner.share, undefined);
  }
  // An administrator owns every Public folder by role.
  const admin = ui.folderActionSets(adminSession(), personalRoot.id);
  assert.equal(ui.actionsForFolder(other, known, admin), admin.publicActions);
  assert.equal(admin.publicActions.owns(other), true);
  // New folder… in Personal waits for the Personal root.
  assert.equal(
    ui.folderActionSets(managedSession(), null).personalActions.newFolder,
    undefined,
  );
  admin.publicActions.newFolder(diagrams);
  assert.deepEqual(plain(ui.currentAction()), {
    kind: "new-folder",
    folder: diagrams,
    personal: false,
    public: true,
    parentLabel: diagrams.name,
  });
  sets.personalActions.newFolder(personalRoot);
  assert.equal(ui.currentAction().parentLabel, ui.NAV_LABELS.personal);
  ui.closeAction();
});

test("(d) moving the shown document to Trash closes its tab and shows Home", async () => {
  const shown = documentBody();
  const path = ui.managedPath(shown.id);
  ui.modeActions.addTab(path);
  window.location.hash = ui.toHash({ kind: "doc", path });
  const results = [];
  ui.openAction({
    kind: "delete-document",
    target: { id: shown.id, title: shown.title, folderId: shown.folderId },
    onClosed: (done) => results.push(done),
  });
  const dialog = ui.actionDialog(ui.currentAction());
  assert.equal(dialog.type, ui.DeleteDocumentDialog);
  // The dialog's own order on success: it closes, then reports the delete.
  dialog.props.onOpenChange(false);
  dialog.props.onDeleted();
  await Promise.resolve();
  assert.equal(ui.currentAction(), null);
  assert.equal(ui.modeStore.get().openPaths.includes(path), false);
  assert.equal(window.location.hash, ui.toHash({ kind: "home" }));
  assert.deepEqual(results, [true]);
});

test("(d) moving another document to Trash closes its tab and leaves the shown one", async () => {
  const shown = documentBody();
  const other = documentBody();
  const shownPath = ui.managedPath(shown.id);
  const otherPath = ui.managedPath(other.id);
  ui.modeActions.addTab(shownPath);
  ui.modeActions.addTab(otherPath);
  const here = ui.toHash({ kind: "doc", path: shownPath });
  window.location.hash = here;
  ui.openAction({
    kind: "delete-document",
    target: { id: other.id, title: other.title, folderId: other.folderId },
  });
  const dialog = ui.actionDialog(ui.currentAction());
  dialog.props.onOpenChange(false);
  dialog.props.onDeleted();
  await Promise.resolve();
  assert.equal(ui.modeStore.get().openPaths.includes(otherPath), false);
  assert.equal(ui.modeStore.get().openPaths.includes(shownPath), true);
  assert.equal(window.location.hash, here);
});

test("a cancelled dialog reports nothing done, once", () => {
  const team = folder({ ownerIds: [SUBJECT] });
  const results = [];
  ui.openAction({
    kind: "rename-folder",
    folder: team,
    onClosed: (done) => results.push(done),
  });
  const dialog = ui.actionDialog(ui.currentAction());
  dialog.props.onOpenChange(false);
  dialog.props.onOpenChange(false);
  assert.equal(ui.currentAction(), null);
  assert.deepEqual(results, [false]);
});

/** Let a closed dialog's exit animation time run out. */
const exitTime = () => new Promise((resolve) => setTimeout(resolve, 450));

/** Count `managedNavActions.refreshAll` calls while `run` runs (no request is made). */
async function countingRefresh(run) {
  const original = ui.managedNavActions.refreshAll;
  let refreshed = 0;
  ui.managedNavActions.refreshAll = async () => {
    refreshed += 1;
  };
  try {
    await run();
  } finally {
    ui.managedNavActions.refreshAll = original;
  }
  return refreshed;
}

test("(1) leaving a document's page closes a Submit, Publish or design preview dialog for it, and only that", () => {
  const a = documentBody();
  const b = documentBody();
  for (const kind of ["submit", "publish", "design-preview"]) {
    ui.openAction({ kind, document: a, head: revision({ documentId: a.id }) });
    ui.leaveManagedDocument(ui.managedPath(a.id));
    assert.equal(ui.currentAction(), null, kind);
    assert.equal(ui.actionHostState().request, null, `${kind}: nothing left`);
  }
  // A proposal for another document stays (the explorer opens them for documents not shown).
  const forB = { kind: "submit", document: b, head: revision() };
  ui.openAction(forB);
  ui.leaveManagedDocument(ui.managedPath(a.id));
  assert.equal(ui.currentAction(), forB);
  // So does any other dialog.
  const rename = { kind: "rename-document", document: a };
  ui.openAction(rename);
  ui.leaveManagedDocument(ui.managedPath(a.id));
  assert.equal(ui.currentAction(), rename);
  ui.closeAction();
});

test("(2) a tree or File menu dialog stays rendered closed while it fades out", async () => {
  const team = folder({ ownerIds: [SUBJECT] });
  const { actions } = ui.folderActionSets(managedSession(), null);
  actions.renameFolder(team);
  const request = ui.currentAction();
  const { serial } = ui.actionHostState();
  ui.actionDialog(request).props.onOpenChange(false);
  assert.equal(ui.currentAction(), null);
  // Same request, same key, rendered closed: Radix plays the exit animation.
  assert.equal(ui.actionHostState().request, request);
  assert.equal(ui.actionHostState().open, false);
  assert.equal(ui.actionHostState().serial, serial);
  const closing = ui.actionDialog(request, false);
  assert.equal(closing.type, ui.NameDialog);
  assert.equal(closing.props.open, false);
  // Dialogs that close on a null target get one; Submit gets `open: false`.
  const access = { kind: "access", target: { kind: "folder", folder: team } };
  assert.equal(ui.actionDialog(access, false).props.target, null);
  const submit = { kind: "submit", document: documentBody(), head: revision() };
  assert.equal(ui.actionDialog(submit, false).props.open, false);
  await exitTime();
  assert.equal(ui.actionHostState().request, null, "gone after its exit");
});

test("(2) a new request replaces a dialog still fading out, with nothing of it left", () => {
  const team = folder({ ownerIds: [SUBJECT] });
  const first = { kind: "rename-folder", folder: team };
  ui.openAction(first);
  ui.actionDialog(first).props.onOpenChange(false);
  const fading = ui.actionHostState();
  assert.equal(fading.request, first);
  const second = { kind: "access", target: { kind: "folder", folder: team } };
  ui.openAction(second);
  const state = ui.actionHostState();
  assert.equal(state.request, second);
  assert.equal(state.open, true);
  // A new key: the fading dialog unmounts, and the new one mounts fresh (no state carried over).
  assert.notEqual(state.serial, fading.serial);
  // A closing render of the first request can no longer close the second.
  ui.actionDialog(first).props.onOpenChange(false);
  assert.equal(ui.currentAction(), second);
  ui.closeAction();
});

test("(4) a move refreshes the listings and reports done", async () => {
  const team = folder({ ownerIds: [SUBJECT] });
  const results = [];
  const refreshed = await countingRefresh(() => {
    ui.openAction({
      kind: "move",
      target: {
        kind: "folder",
        id: team.id,
        name: team.name,
        currentFolderId: null,
      },
      onClosed: (done) => results.push(done),
    });
    const dialog = ui.actionDialog(ui.currentAction());
    assert.equal(dialog.type, ui.MoveDialog);
    // The dialog's own order: it reports the move, then closes.
    dialog.props.onMoved();
    dialog.props.onOpenChange(false);
  });
  assert.equal(refreshed, 1);
  assert.deepEqual(results, [true]);
});

test("(4) renaming a document updates what shows it and refreshes the listings", async () => {
  const document = documentBody({ title: "Old name" });
  const renamed = { ...document, title: "New name", version: "5" };
  const calls = [];
  ui.configureManaged({
    client: {
      getDocument: async (id) => {
        calls.push(["get", id]);
        return { value: document, etag: '"e1"' };
      },
      renameDocument: async (id, etag, title) => {
        calls.push(["rename", id, etag, title]);
        return { value: renamed, etag: '"e2"' };
      },
    },
  });
  const heard = [];
  const stop = ui.onManagedDocumentRenamed((value, etag) =>
    heard.push([value.title, etag]),
  );
  try {
    const request = { kind: "rename-document", document };
    const refreshed = await countingRefresh(async () => {
      ui.openAction(request);
      const dialog = ui.actionDialog(request);
      assert.equal(dialog.props.title, ui.NAV_LABELS.renameDocumentTitle);
      await dialog.props.onSubmit("Old name");
      assert.equal(calls.length, 0, "an unchanged name sends nothing");
      await dialog.props.onSubmit("New name");
    });
    assert.deepEqual(calls, [
      ["get", document.id],
      ["rename", document.id, '"e1"', "New name"],
    ]);
    assert.deepEqual(heard, [["New name", '"e2"']]);
    assert.equal(refreshed, 1);
  } finally {
    stop();
    ui.closeAction();
    ui.configureManaged({});
  }
});

/**
 * A stub client whose document now has `current` as its head, and the toasts the host shows.
 * The explorer's listing may name an older head: the server's answer is the one proposed.
 */
function currentHeadClient(document, current, reads) {
  return {
    getDocument: async (id) => {
      reads.push(["document", id]);
      return {
        value: { ...document, headRevisionId: current.id },
        etag: '"e1"',
      };
    },
    getRevision: async (documentId, revisionId) => {
      reads.push(["revision", documentId, revisionId]);
      return revisionId === current.id
        ? current
        : revision({ id: revisionId, documentId });
    },
  };
}

function watchToasts() {
  const shown = [];
  const original = ui.toast.error;
  ui.toast.error = (message) => {
    shown.push(message);
  };
  return { shown, restore: () => (ui.toast.error = original) };
}

test("(4) Submit reads the head it proposes when the request names none", async () => {
  const document = documentBody();
  const head = revision({ documentId: document.id });
  const reads = [];
  ui.configureManaged({ client: currentHeadClient(document, head, reads) });
  try {
    const given = revision();
    assert.equal(
      await ui.proposalHead({ kind: "submit", document, head: given }),
      given,
    );
    assert.equal(reads.length, 0, "a request with a head reads nothing");
    const request = { kind: "publish", document };
    ui.openAction(request);
    assert.equal(await ui.proposalHead(request), head);
    assert.deepEqual(reads, [
      ["document", document.id],
      ["revision", document.id, head.id],
    ]);
    assert.equal(ui.currentAction(), request, "still open");
  } finally {
    ui.closeAction();
    ui.configureManaged({});
  }
});

test("(4) a listing's older head is not proposed: the current head is", async () => {
  // An autosave moved the head on; the folder listing the explorer shows still names the old one.
  const listed = documentBody();
  const current = revision({ documentId: listed.id });
  assert.notEqual(listed.headRevisionId, current.id);
  const reads = [];
  ui.configureManaged({ client: currentHeadClient(listed, current, reads) });
  try {
    for (const kind of ["submit", "publish"]) {
      const request = { kind, document: listed };
      ui.openAction(request);
      const proposed = await ui.proposalHead(request);
      assert.equal(proposed, current, `${kind} proposes the current head`);
      assert.ok(
        !reads.some((read) => read[2] === listed.headRevisionId),
        `${kind} never reads the listing's head`,
      );
      ui.closeAction();
    }
  } finally {
    ui.closeAction();
    ui.configureManaged({});
  }
});

test("a refused Move to Trash shows the server's own sentence; a plain conflict still says reload", async () => {
  const sentence = "A published version came from this document, so it stays.";
  const shown = [];
  const original = ui.toast.error;
  ui.toast.error = (message, options) => {
    shown.push([message, options?.description]);
  };
  const target = {
    id: documentBody().id,
    title: "A draft",
    folderId: folder().id,
    etag: '"e1"',
  };
  const refusing = (message) => ({
    deleteDocument: async () => {
      throw new ui.ManagedApiError(409, "conflict", message);
    },
  });
  try {
    ui.configureManaged({ client: refusing(sentence) });
    assert.equal(await ui.deleteManagedDocument(target), false);
    ui.configureManaged({
      client: refusing("Request conflicts with current state."),
    });
    assert.equal(await ui.deleteManagedDocument(target), false);
    assert.deepEqual(shown, [
      [ui.DELETE_DOCUMENT_LABELS.failed, sentence],
      [
        ui.DELETE_DOCUMENT_LABELS.failed,
        "This changed while you were working. Reload and try again.",
      ],
    ]);
  } finally {
    ui.toast.error = original;
    ui.configureManaged({});
  }
});

test("(4) an invalid current head refuses with the File menu's reason", async () => {
  const document = documentBody();
  const invalid = revision({ documentId: document.id, valid: false });
  const toasts = watchToasts();
  ui.configureManaged({ client: currentHeadClient(document, invalid, []) });
  try {
    const results = [];
    const request = {
      kind: "submit",
      document,
      onClosed: (done) => results.push(done),
    };
    ui.openAction(request);
    assert.equal(await ui.proposalHead(request), null);
    assert.equal(ui.currentAction(), null, "the request closes");
    assert.deepEqual(results, [false]);
    assert.deepEqual(toasts.shown, [ui.PROPOSAL_LABELS.invalidDraft]);
  } finally {
    toasts.restore();
    ui.closeAction();
    ui.configureManaged({});
  }
});

test("(4) an open document proposes its page's head, and refuses while unsaved", async () => {
  const listed = documentBody();
  const pageHead = revision({ documentId: listed.id });
  const path = ui.managedPath(listed.id);
  const reads = [];
  const toasts = watchToasts();
  ui.configureManaged({
    client: currentHeadClient(
      listed,
      revision({ documentId: listed.id }),
      reads,
    ),
  });
  const show = (settled) =>
    ui.managedDocumentActions.show({
      path,
      document: { ...listed, headRevisionId: pageHead.id },
      head: pageHead,
      permissions: {},
      settled,
    });
  try {
    show(true);
    const request = { kind: "submit", document: listed };
    ui.openAction(request);
    assert.equal(await ui.proposalHead(request), pageHead);
    assert.equal(reads.length, 0, "the open page's head is current");
    assert.equal(ui.currentAction(), request);

    show(false);
    const results = [];
    const unsaved = {
      kind: "publish",
      document: listed,
      onClosed: (done) => results.push(done),
    };
    ui.openAction(unsaved);
    assert.equal(await ui.proposalHead(unsaved), null);
    assert.equal(ui.currentAction(), null, "the request closes");
    assert.deepEqual(results, [false]);
    assert.deepEqual(toasts.shown, [ui.MANAGED_FILE_LABELS.unsavedFirst]);
    assert.equal(reads.length, 0);
  } finally {
    toasts.restore();
    ui.managedDocumentActions.clear(path);
    ui.closeAction();
    ui.configureManaged({});
  }
});

test("(4) a failed head read closes the Submit request", async () => {
  const document = documentBody();
  ui.configureManaged({
    client: {
      getDocument: async () => {
        throw new Error("offline");
      },
    },
  });
  try {
    const results = [];
    const request = {
      kind: "submit",
      document,
      onClosed: (done) => results.push(done),
    };
    ui.openAction(request);
    assert.equal(await ui.proposalHead(request), null);
    assert.equal(ui.currentAction(), null);
    assert.deepEqual(results, [false]);
    // An aborted read (the dialog went away) closes nothing.
    const again = { kind: "submit", document };
    ui.openAction(again);
    const controller = new AbortController();
    controller.abort();
    assert.equal(await ui.proposalHead(again, controller.signal), null);
    assert.equal(ui.currentAction(), again);
  } finally {
    ui.closeAction();
    ui.configureManaged({});
  }
});

test("a Move dialog a drop opened hands focus to the folder it was dropped on", async () => {
  const team = folder({ ownerIds: [SUBJECT] });
  const target = folder({ ownerIds: [SUBJECT], name: "Shared out" });
  const preview = {
    id: "preview-1",
    destinationFolderId: target.id,
    destinationEtag: "d",
    sourceEtag: "s",
    blockedRestrictedHistory: false,
    broadensAccess: true,
    locksOutDiagramUsers: false,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  ui.configureManaged({ client: { previewMove: async () => preview } });
  const focused = [];
  // A drag moves no focus: the dialog would hand it back to the page body. A tree row's drop
  // area holds its expand chevron first, then its folder button (the one to focus).
  const button = { isConnected: true, focus: () => focused.push("folder") };
  const chevron = { isConnected: true, focus: () => focused.push("chevron") };
  const row = {
    isConnected: true,
    matches: () => false,
    querySelector: (selector) =>
      selector === "[data-managed-folder]" ? button : chevron,
  };
  try {
    const { actions } = ui.folderActionSets(managedSession(), null);
    const item = {
      kind: "document",
      id: team.id,
      name: "Doc one",
      currentFolderId: null,
    };
    actions.drop(item, target, row);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const request = ui.currentAction();
    assert.equal(request?.kind, "move");
    assert.equal(request.target.preview, preview);
    request.onClosed(false);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(focused, ["folder"]);
  } finally {
    ui.closeAction();
    ui.configureManaged({});
  }
});

test("DG-315: Publish to Public… on a project or product publishes its folder; other kinds and Propose changes do not", () => {
  const name = (request) => ui.actionDialog(request)?.type?.name;
  for (const kind of ["project", "product"]) {
    const document = documentBody({ kind });
    const head = revision({ documentId: document.id });
    assert.equal(
      name({ kind: "publish", document, head }),
      "PublishProfileFolder",
      kind,
    );
    assert.equal(
      name({ kind: "submit", document, head }),
      "ProposeAction",
      `${kind}: Propose changes`,
    );
  }
  for (const kind of ["diagram", "doc"]) {
    const document = documentBody({ kind });
    assert.equal(
      name({ kind: "publish", document, head: revision() }),
      "ProposeAction",
      kind,
    );
  }
});

test("named creation preserves Document or Story intent through Personal actions and the shared dialog host", () => {
  const rootFolder = folder({ ownerIds: [SUBJECT], name: "Personal" });
  const { personalActions } = ui.folderActionSets(
    managedSession(),
    rootFolder.id,
  );
  const actions = ui.personalRootActions(personalActions, rootFolder, [
    rootFolder,
  ]);
  for (const kind of ["doc", "story"]) {
    actions.newDiagram(rootFolder, kind);
    const request = ui.currentAction();
    assert.equal(request.kind, "create");
    assert.deepEqual(request.initial, { folder: rootFolder.id, kind });
    const dialog = ui.actionDialog(request);
    // Suspense wraps the shared lazily loaded Create dialog.
    assert.deepEqual(dialog.props.children.props.initial, {
      folder: rootFolder.id,
      kind,
    });
    ui.closeAction();
  }
});

// DG-592: Create closes itself before the import window opens, so the window lives in the host
// that is always mounted. The window it draws is tested in create-window.test.mjs.
test("the host mounts the import window's host beside its dialogs", () => {
  const { modules, source } = imports("src/managed/action-host.tsx");
  assert.ok(modules.has("./workbook-import-host"));
  assert.match(source, /<WorkbookImportHost \/>/);
});
