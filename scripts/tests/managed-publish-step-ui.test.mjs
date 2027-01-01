/**
 * DG-197 milestones 5 and 6 mounted in a browser DOM (jsdom):
 *
 * - Publish to Public opens on the Public folder that mirrors the document's own, also when
 *   the Public folders are already loaded as the dialog opens;
 * - its folder picker's search finds a folder by part of its name, and the proposal goes to
 *   the folder chosen there;
 * - the step names the draft it proposes and its reviewers;
 * - the document's owner is told they may approve their own change, the button reads
 *   Publish now, and it proposes and then approves with one Idempotency-Key;
 * - a refused approval sends no approval and leaves the proposal submitted, said so; a dropped
 *   connection retries the approval once with the same Idempotency-Key;
 * - the named reviewers stop at a restricted folder and leave out co-owners of fixed Public
 *   folders; a private copy or a Public copy says who reviews in general;
 * - the mirror falls back to the deepest Public folder whose path matches.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// Radix positions popovers with a ResizeObserver, which jsdom does not have.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.HTMLElement.prototype.scrollIntoView ??= function scrollIntoView() {};

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/publish-step-ui-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const {
  CSRF,
  OTHER,
  SUBJECT,
  folder,
  managedSession,
  respond,
  scriptedFetch,
  uuid,
} = await import("./helpers/managed-ui-fixtures.mjs");
const { proposalBody, publication, review } =
  await import("./helpers/managed-ui-collab-fixtures.mjs");

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });
async function until(check, what) {
  for (let tries = 0; tries < 60; tries += 1) {
    if (check()) return;
    await settle();
    await act(
      async () => await new Promise((resolve) => setTimeout(resolve, 20)),
    );
  }
  assert.fail(`timed out waiting for ${what}`);
}
async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(element));
  await settle();
  return {
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}
const click = (element) =>
  act(async () =>
    element.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    ),
  );
/** Types into a React-controlled field, as a person does. */
async function type(field, text) {
  // The field's own setter (input or textarea), so React sees the change.
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field),
    "value",
  ).set;
  await act(async () => {
    setter.call(field, text);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await settle();
}
const $ = (selector) => document.querySelector(selector);
const footerButtons = () =>
  [...document.querySelectorAll('[data-slot="dialog-footer"] button')].map(
    (button) => button.textContent.trim(),
  );
/** The destination as the Where step's side panel names it, root first. */
const sidePath = () =>
  [
    ...document.querySelectorAll(
      '[data-slot="publish-side"] [data-slot="publish-path"] li',
    ),
  ]
    .map((item) => item.textContent.replace("↳", "").trim())
    .join(" / ");
/** The Review step's destination fact. */
const reviewPath = () =>
  $('[data-slot="managed-publish-public-path"]')?.textContent ?? "";
/** Next, or Send for review on the last step. */
const primary = () => click($('[data-slot="dialog-shell-primary"]'));
const treeItems = () =>
  [...document.querySelectorAll('[role="treeitem"]')].map((item) =>
    item.textContent.trim(),
  );

after(() => window.close());

/**
 * Bea's Personal area (Diagrams/Quark) and a Public area with Assets/Diagrams/Quark/SaaS
 * (DG-298: the former Diagrams, Documents and Components are ordinary folders under Assets).
 */
function areas() {
  const personalRoot = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const personalDiagrams = folder({
    parentId: personalRoot.id,
    name: "Diagrams",
    ownerIds: [SUBJECT],
  });
  const personalQuark = folder({
    parentId: personalDiagrams.id,
    name: "Quark",
    ownerIds: [],
  });
  const publicRoot = folder({
    name: "Public",
    slot: "public-root",
    ownerIds: [],
  });
  const fixed = (name, slot) =>
    folder({ parentId: publicRoot.id, name, slot, ownerIds: [] });
  const assets = fixed("Assets", "public-assets");
  const templates = fixed("Templates", "public-templates");
  const examples = fixed("Examples", "public-examples");
  const underAssets = (name) =>
    folder({ parentId: assets.id, name, ownerIds: [] });
  const diagrams = underAssets("Diagrams");
  const documents = underAssets("Documents");
  const components = underAssets("Components");
  const quark = folder({
    parentId: diagrams.id,
    name: "Quark",
    ownerIds: [OTHER],
    owner: { id: OTHER, displayName: "Ann Lee" },
  });
  const saas = folder({ parentId: quark.id, name: "SaaS", ownerIds: [] });
  const publicFolders = [
    assets,
    diagrams,
    templates,
    examples,
    documents,
    components,
    quark,
    saas,
  ];
  return {
    personal: {
      status: "ready",
      area: {
        status: "ready",
        root: personalRoot,
        folders: [personalDiagrams, personalQuark],
        cursor: null,
      },
      error: null,
    },
    public: {
      status: "ready",
      area: {
        status: "ready",
        root: publicRoot,
        folders: publicFolders,
        cursor: null,
      },
      error: null,
    },
    index: { status: "ready", error: null, folders: [] },
    personalQuark,
    personalDiagrams,
    publicRoot,
    assets,
    diagrams,
    quark,
    saas,
  };
}

function setUp(routes = {}) {
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    ...routes,
  });
  ui.configureManaged({ client: ui.createManagedClient(scripted.fetcher) });
  const known = areas();
  ui.managedNavStore.set({
    personal: known.personal,
    public: known.public,
    index: known.index,
  });
  return { scripted, known };
}

const head = {
  id: uuid(),
  reviewBasePublicationId: null,
  createdAt: "2026-10-24T09:30:00Z",
  actorId: SUBJECT,
};
const docIn = (folderId) => ({
  id: uuid(),
  folderId,
  kind: "diagram",
  ownerId: SUBJECT,
  owner: { id: SUBJECT, displayName: "Bea Owner" },
  lineage: null,
  publishedAs: null,
});
const dialogFor = (document, toPublic) =>
  h(
    ui.GateSessionProvider,
    { value: managedSession() },
    h(ui.SubmitProposalDialog, {
      open: true,
      onOpenChange() {},
      document,
      head,
      toPublic,
    }),
  );

test("Publish to Public starts on the mirror of the document's folder, found already loaded", async () => {
  const { known } = setUp();
  const view = await mount(dialogFor(docIn(known.personalQuark.id), true));
  try {
    // Owner request 2026-11-06: Where comes first, with the searchable tree on the right.
    assert.equal(
      $('[data-slot="managed-publish-public"]')?.getAttribute("data-step"),
      "where",
    );
    assert.ok($('[data-slot="publish-folder-chooser"]'), "the folder tree");
    assert.equal(sidePath(), "Public / Assets / Diagrams / Quark");
    assert.equal(
      $('[role="treeitem"][aria-selected="true"]')?.textContent.trim(),
      "Quark",
    );
    assert.deepEqual(footerButtons(), ["Cancel", "Next"]);
    await primary();
    assert.equal(
      $('[data-slot="managed-publish-public"]')?.getAttribute("data-step"),
      "review",
    );
    assert.match(reviewPath(), /Public › Assets › Diagrams › Quark/);
    assert.equal(
      $('[data-slot="managed-publish-reviewers"]')?.textContent,
      "Reviewed by Ann Lee or an administrator.",
    );
    assert.match(
      $('[data-slot="managed-proposal-revision"]')?.textContent ?? "",
      /^Draft saved .+ by you$/,
    );
    // Publish to Public is reviewed in Public: the owner of the draft still sends it.
    assert.deepEqual(footerButtons(), ["Back", "Send for review"]);
  } finally {
    await view.unmount();
  }
});

test("typing part of a folder's name finds it, and the proposal goes there", async () => {
  const proposal = proposalBody({ targetDocumentId: null });
  const { scripted, known } = setUp({
    "POST /api/v1/proposals": () => respond(201, proposal),
  });
  const view = await mount(dialogFor(docIn(known.personalDiagrams.id), true));
  try {
    const search = $('[data-slot="publish-folder-search"]');
    assert.ok(search, "the Where step opens on its search box");
    assert.equal(search.getAttribute("aria-label"), "Search Public folders");
    // A search lists the matching folders flat, each with where it sits.
    await type(search, "aa");
    const hits = treeItems();
    assert.equal(hits.length, 1);
    assert.match(hits[0], /^SaaS.*Assets.*Diagrams.*Quark/);
    await type(search, "zzz");
    assert.equal(treeItems().length, 0);
    assert.equal(
      $('[data-slot="publish-folder-chooser"] [role="status"]')?.textContent,
      "No Public folder is called “zzz”.",
    );
    await type(search, "saa");
    await click($('[role="treeitem"]'));
    await type(search, "");
    assert.equal(sidePath(), "Public / Assets / Diagrams / Quark / SaaS");
    await primary();
    assert.match(reviewPath(), /Diagrams › Quark › SaaS/);
    await type($("#managed-proposal-summary"), "First Public version");
    await click($('[data-slot="dialog-shell-primary"]'));
    await until(
      () =>
        scripted.calls.some((call) => call.key === "POST /api/v1/proposals"),
      "the proposal",
    );
    const sent = JSON.parse(
      scripted.calls.find((call) => call.key === "POST /api/v1/proposals").body,
    );
    assert.equal(sent.targetFolderId, known.saas.id);
    assert.equal(
      scripted.calls.some((call) => call.key.endsWith("/approve")),
      false,
    );
  } finally {
    await view.unmount();
  }
});

test("the owner's Publish says they may approve it, and Publish now proposes then approves", async () => {
  const r = review();
  const proposal = proposalBody({
    id: r.proposal.id,
    submittedRevisionId: r.proposal.submittedRevisionId,
  });
  const keys = [];
  const { scripted, known } = setUp({
    "POST /api/v1/proposals": () => respond(201, proposal),
    [`GET /api/v1/proposals/${r.proposal.id}/review`]: () =>
      respond(200, r, { ETag: '"p-1"' }),
    [`POST /api/v1/proposals/${r.proposal.id}/approve`]: ({ headers }) => {
      keys.push(headers.get("Idempotency-Key"));
      return respond(201, publication({ number: 3 }), { ETag: '"p-2"' });
    },
  });
  const view = await mount(dialogFor(docIn(known.personalQuark.id), false));
  try {
    assert.deepEqual(footerButtons(), ["Cancel", "Publish now"]);
    assert.match(
      document.querySelector("[role=dialog]").textContent,
      /You may approve your own change, so Publish now publishes this draft straight away\./,
    );
    assert.match(
      $('[data-slot="managed-proposal-revision"]')?.textContent ?? "",
      /by you$/,
    );
    await type($("#managed-proposal-summary"), "Tidy the labels");
    await click($('[data-slot="dialog-shell-primary"]'));
    await until(() => keys.length > 0, "the approval");
    assert.equal(keys.length, 1);
    assert.match(keys[0], /^[0-9a-f-]{36}$/);
    const order = scripted.calls
      .map((call) => call.key)
      .filter((key) => key !== "GET /api/auth/csrf");
    assert.deepEqual(order, [
      "POST /api/v1/proposals",
      `GET /api/v1/proposals/${r.proposal.id}/review`,
      `POST /api/v1/proposals/${r.proposal.id}/approve`,
    ]);
  } finally {
    await view.unmount();
  }
});

test("someone who is not a reviewer submits, told who reviews", async () => {
  const { known } = setUp();
  const other = {
    ...docIn(known.personalQuark.id),
    ownerId: OTHER,
    owner: { id: OTHER, displayName: "Ann Lee" },
  };
  // Bea's Personal folders are hers; a colleague's document in a folder Bea does not own.
  const team = folder({
    name: "Team",
    ownerIds: [OTHER],
    owner: { id: OTHER, displayName: "Ann Lee" },
  });
  ui.managedNavStore.set({
    index: { status: "ready", error: null, folders: [team] },
  });
  const view = await mount(dialogFor({ ...other, folderId: team.id }, false));
  try {
    assert.deepEqual(footerButtons(), ["Cancel", "Submit"]);
    assert.equal(
      $('[data-slot="managed-proposal-reviewers"]')?.textContent,
      "Reviewed by Ann Lee.",
    );
  } finally {
    await view.unmount();
  }
});

/** The toasts the dialog shows, as [message, description] pairs per kind. */
function watchToasts() {
  const shown = { success: [], error: [] };
  const original = { success: ui.toast.success, error: ui.toast.error };
  for (const kind of ["success", "error"])
    ui.toast[kind] = (message, options) => {
      shown[kind].push([message, options?.description ?? null]);
    };
  return {
    shown,
    any: () => shown.success.length + shown.error.length > 0,
    restore: () => Object.assign(ui.toast, original),
  };
}

/** Bea's own draft, proposed with Publish now; `approveRoute` answers the approval. */
async function publishNow(reviewBody, approveRoute) {
  const proposal = proposalBody({
    id: reviewBody.proposal.id,
    submittedRevisionId: reviewBody.proposal.submittedRevisionId,
  });
  const approvals = [];
  const { scripted, known } = setUp({
    "POST /api/v1/proposals": () => respond(201, proposal),
    [`GET /api/v1/proposals/${proposal.id}/review`]: () =>
      respond(200, reviewBody, { ETag: '"p-1"' }),
    [`POST /api/v1/proposals/${proposal.id}/approve`]: (request) => {
      approvals.push(request.headers.get("Idempotency-Key"));
      return approveRoute(approvals.length);
    },
  });
  const toasts = watchToasts();
  const view = await mount(dialogFor(docIn(known.personalQuark.id), false));
  try {
    await type($("#managed-proposal-summary"), "Tidy the labels");
    await click($('[data-slot="dialog-shell-primary"]'));
    await until(toasts.any, "the outcome toast");
    await settle();
  } finally {
    await view.unmount();
    toasts.restore();
  }
  return { proposal, approvals, scripted, toasts: toasts.shown };
}

test("a refused approval sends no approval and leaves the proposal submitted, said so", async () => {
  const refused = review();
  refused.access = {
    ...refused.access,
    capabilities: {
      ...refused.access.capabilities,
      "publication.approve": { allowed: false, reason: "forbidden" },
    },
  };
  const { proposal, approvals, scripted, toasts } = await publishNow(
    refused,
    () => respond(201, publication({ number: 3 })),
  );
  assert.ok(
    scripted.calls.some((call) => call.key.endsWith("/review")),
    "the review is read to learn whether approval is allowed",
  );
  assert.deepEqual(approvals, [], "no approval is sent");
  assert.deepEqual(toasts.success, []);
  assert.deepEqual(toasts.error, [
    [
      "Your change is proposed but not published yet.",
      "It is waiting in Reviews.",
    ],
  ]);
  assert.deepEqual(
    ui.reviewsStore.get(),
    {
      ...ui.reviewsStore.get(),
      open: true,
      selection: { kind: "proposal", id: proposal.id },
    },
    "the proposal opens in the Reviews modal",
  );
});

test("DG-593: Publish now says that names became ordinary text", async () => {
  const { toasts } = await publishNow(review(), () =>
    respond(
      201,
      { ...publication({ number: 3 }), namesWritten: true },
      { ETag: '"p-2"' },
    ),
  );
  assert.deepEqual(toasts.success, [
    [
      "Published as version 3. Names are now ordinary text. Erasing a person will not remove them.",
      null,
    ],
  ]);
});

test("a dropped connection retries the approval once with the same Idempotency-Key", async () => {
  const { approvals, toasts } = await publishNow(review(), (attempt) => {
    if (attempt === 1) throw new TypeError("Failed to fetch");
    return respond(201, publication({ number: 3 }), { ETag: '"p-2"' });
  });
  assert.equal(approvals.length, 2, "one retry, no more");
  assert.match(approvals[0], /^[0-9a-f-]{36}$/);
  assert.equal(approvals[1], approvals[0], "the retry reuses the key");
  assert.deepEqual(toasts.error, []);
  assert.deepEqual(toasts.success, [["Published as version 3", null]]);
});

test("a connection that drops twice stops after one retry, the proposal kept", async () => {
  const { proposal, approvals, toasts } = await publishNow(review(), () => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal(approvals.length, 2, "one retry, no more");
  assert.equal(approvals[1], approvals[0]);
  assert.deepEqual(toasts.success, []);
  assert.equal(
    toasts.error[0]?.[0],
    "Your change is proposed but not published yet.",
  );
  assert.deepEqual(
    ui.reviewsStore.get(),
    {
      ...ui.reviewsStore.get(),
      open: true,
      selection: { kind: "proposal", id: proposal.id },
    },
    "the proposal opens in the Reviews modal",
  );
});

test("the named reviewers stop at a restricted folder", async () => {
  setUp();
  const person = (displayName) => ({ id: uuid(), displayName });
  const rita = person("Rita Root");
  const cy = person("Cy Cole");
  const team = folder({ name: "Team", ownerIds: [rita.id], owner: rita });
  const locked = folder({
    parentId: team.id,
    name: "Locked",
    accessMode: "restricted",
    ownerIds: [cy.id],
    owner: cy,
  });
  const inner = folder({ parentId: locked.id, name: "Inner", ownerIds: [] });
  ui.managedNavStore.set({
    index: { status: "ready", error: null, folders: [team, locked, inner] },
  });
  const theirs = {
    ...docIn(inner.id),
    ownerId: OTHER,
    owner: { id: OTHER, displayName: "Ann Lee" },
  };
  const view = await mount(dialogFor(theirs, false));
  try {
    assert.deepEqual(footerButtons(), ["Cancel", "Submit"]);
    // Rita owns the folder above the restricted one: she does not review inside it.
    assert.equal(
      $('[data-slot="managed-proposal-reviewers"]')?.textContent,
      "Reviewed by Ann Lee or Cy Cole.",
    );
  } finally {
    await view.unmount();
  }
});

test("co-owners of fixed Public folders are not named as reviewers", async () => {
  const { known } = setUp();
  const fred = { id: uuid(), displayName: "Fred Fixed" };
  const fixedOwned = (f) => ({ ...f, ownerIds: [fred.id], owner: fred });
  const area = ui.managedNavStore.get().public.area;
  ui.managedNavStore.set({
    public: {
      status: "ready",
      error: null,
      area: {
        ...area,
        root: fixedOwned(known.publicRoot),
        folders: area.folders.map((f) =>
          f.id === known.assets.id ? fixedOwned(f) : f,
        ),
      },
    },
  });
  const view = await mount(dialogFor(docIn(known.personalQuark.id), true));
  try {
    assert.equal(sidePath(), "Public / Assets / Diagrams / Quark");
    await primary();
    assert.equal(
      $('[data-slot="managed-publish-reviewers"]')?.textContent,
      "Reviewed by Ann Lee or an administrator.",
    );
  } finally {
    await view.unmount();
  }
});

test("the mirror falls back to the deepest Public folder whose path matches", async () => {
  const proposal = proposalBody({ targetDocumentId: null });
  const { scripted, known } = setUp({
    "POST /api/v1/proposals": () => respond(201, proposal),
  });
  // Personal/Diagrams/Quark/saas/Edge: Public has Assets/Diagrams/Quark/SaaS but no Edge.
  const saas = folder({
    parentId: known.personalQuark.id,
    name: "saas",
    ownerIds: [],
  });
  const edge = folder({ parentId: saas.id, name: "Edge", ownerIds: [] });
  const personal = ui.managedNavStore.get().personal;
  ui.managedNavStore.set({
    personal: {
      ...personal,
      area: {
        ...personal.area,
        folders: [...personal.area.folders, saas, edge],
      },
    },
  });
  const view = await mount(dialogFor(docIn(edge.id), true));
  try {
    assert.equal(sidePath(), "Public / Assets / Diagrams / Quark / SaaS");
    await primary();
    assert.doesNotMatch(reviewPath(), /Edge/);
    await type($("#managed-proposal-summary"), "First Public version");
    await click($('[data-slot="dialog-shell-primary"]'));
    await until(
      () =>
        scripted.calls.some((call) => call.key === "POST /api/v1/proposals"),
      "the proposal",
    );
    const sent = JSON.parse(
      scripted.calls.find((call) => call.key === "POST /api/v1/proposals").body,
    );
    assert.equal(sent.targetFolderId, known.saas.id);
  } finally {
    await view.unmount();
  }
});

test("a private copy and a Public copy say who reviews, though not by name", async () => {
  const { known } = setUp();
  const mine = docIn(known.personalQuark.id);
  const copy = { ...mine, lineage: { sourceDocumentId: uuid() } };
  let view = await mount(dialogFor(copy, false));
  try {
    assert.deepEqual(footerButtons(), ["Cancel", "Submit"]);
    assert.equal(
      $('[data-slot="managed-proposal-reviewers"]')?.textContent,
      "Reviewed by an owner of the original or of its folder.",
    );
  } finally {
    await view.unmount();
  }
  view = await mount(dialogFor({ ...mine, publishedAs: uuid() }, false));
  try {
    assert.equal(
      $('[data-slot="managed-proposal-reviewers"]')?.textContent,
      "Reviewed by an administrator or a co-owner of the Public folder.",
    );
  } finally {
    await view.unmount();
  }
});

// Owner request 2026-11-06: a new step's heading takes focus when the person moves between
// steps, but not as the dialog opens, which focuses the dialog itself or its first input.
test("a step heading takes focus from a control in the dialog, never from the dialog itself", async () => {
  const shell = document.createElement("div");
  shell.setAttribute("role", "dialog");
  shell.tabIndex = -1;
  const button = document.createElement("button");
  const slot = document.createElement("div");
  shell.append(button, slot);
  document.body.append(shell);
  const heading = () => slot.querySelector("h3");
  let view = createRoot(slot);
  try {
    shell.focus();
    await act(async () => view.render(h(ui.StepHeading, { title: "Where" })));
    assert.equal(
      document.activeElement,
      shell,
      "the dialog keeps focus as it opens",
    );
    await act(async () => view.unmount());
    view = createRoot(slot);
    button.focus();
    await act(async () => view.render(h(ui.StepHeading, { title: "Who" })));
    assert.equal(
      document.activeElement,
      heading(),
      "Next moves focus to the heading",
    );
  } finally {
    await act(async () => view.unmount());
    shell.remove();
  }
});

// ---- DG-588: a table ----

const SUPPLIERS = uuid();
// The table client reads through the page's own fetch, not through the scripted document client.
let tableFetch = null;
globalThis.fetch = window.fetch = (...args) => tableFetch(...args);
/** `setUp` whose routes answer the table client too. */
function setUpTable(routes) {
  const { scripted, known } = setUp(routes);
  tableFetch = scripted.fetcher;
  return { scripted, known };
}
const tableHead = {
  ...head,
  yaml: `table: 1
title: Orders
one: Order
columns:
  - { key: name, label: Order, type: text }
`,
};
const source = (extra = {}) => ({
  documentId: SUPPLIERS,
  title: "Suppliers",
  mine: true,
  kind: "rows",
  columns: ["Supplier", "Phone"],
  usedRows: 2,
  rowCount: 40,
  sourceColumns: ["Name", "Phone", "Notes"],
  shownColumns: ["Name", "Phone"],
  answers: ["show", "leave-out", "publish"],
  before: null,
  ...extra,
});
const planFor = (document, extra = {}) => ({
  documentId: document.id,
  title: "Orders",
  rowCount: 7,
  privateAnswers: 0,
  way: "move",
  ways: ["move", "copy"],
  sources: [source()],
  ...extra,
});
/** The dialog for a table, on its Review step. */
async function tableStep(extra, kind = "table") {
  const document = { ...docIn(null), kind, title: "Orders" };
  const { known } = setUpTable({
    [`GET /api/v1/tables/${document.id}/publish-plan`]: () =>
      respond(200, planFor(document, extra)),
  });
  const view = await mount(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(ui.SubmitProposalDialog, {
        open: true,
        onOpenChange() {},
        document: { ...document, folderId: known.personalQuark.id },
        head:
          kind === "table"
            ? tableHead
            : { ...tableHead, yaml: "workbook: 1\ntitle: Orders\n" },
        toPublic: true,
      }),
    ),
  );
  await until(() => $('[role="treeitem"]'), "the Public folders");
  await click($('[role="treeitem"]'));
  await primary();
  await until(() => $('[data-slot="publish-table"]'), "the table part");
  return view;
}
const sendButton = () => $('[data-slot="dialog-shell-primary"]');

test("a table asks about each table it shows, answers nothing itself, and is sent only when answered", async () => {
  const view = await tableStep();
  try {
    const question = $(`[data-source="${SUPPLIERS}"]`);
    assert.equal(
      question.querySelectorAll('[data-state="checked"]').length,
      0,
      "no answer is chosen beforehand",
    );
    assert.deepEqual(
      [...question.querySelectorAll("[data-choice]")].map((one) =>
        one.getAttribute("data-choice"),
      ),
      ["show", "leave-out", "publish"],
    );
    assert.equal(sendButton().disabled, true);
    assert.match(document.body.textContent, /Choose for Suppliers first/);
    await click(
      question.querySelector('[data-choice="leave-out"] [role="radio"]'),
    );
    await until(() => !sendButton().disabled, "the request can be sent");
    assert.doesNotMatch(document.body.textContent, /Choose for Suppliers/);
  } finally {
    await view.unmount();
  }
});

test("the answer of the version published now is kept, where it may still be given", async () => {
  const view = await tableStep({ sources: [source({ before: "show" })] });
  try {
    assert.equal(
      $('[data-choice="show"] [role="radio"]').getAttribute("data-state"),
      "checked",
    );
    assert.equal(sendButton().disabled, false);
  } finally {
    await view.unmount();
  }
});

test("DG-593 the window says beside the choice which columns stay empty, and it can still be sent", async () => {
  const message =
    "Lead in Suppliers uses a person in a way that cannot be published yet, so it is left empty.";
  const view = await tableStep({
    sources: [source({ notes: [{ key: "lead", label: "Lead", message }] })],
  });
  try {
    const show = $('[data-choice="show"]');
    const notes = show.querySelector('[data-slot="publish-table-notes"]');
    assert.equal(notes.textContent, message);
    // Read out with the choice it belongs to, before anything is chosen.
    const radio = show.querySelector('[role="radio"]');
    assert.ok(
      radio.getAttribute("aria-describedby").split(" ").includes(notes.id),
    );
    assert.equal(
      document.querySelectorAll('[data-slot="publish-table-notes"]').length,
      1,
    );
    await click(radio);
    await until(() => !sendButton().disabled, "the request can be sent");
  } finally {
    await view.unmount();
  }
});

test("DG-593 a table that leaves nothing empty says nothing about it", async () => {
  const view = await tableStep();
  try {
    assert.ok($('[data-choice="show"]'));
    assert.equal($('[data-slot="publish-table-notes"]'), null);
  } finally {
    await view.unmount();
  }
});

// DG-593: a source that is itself only a fixed copy is shown with that copy's values.
const FIXED = "2020-01-02T12:00:00.000Z";
const showText = () => $('[data-choice="show"]').textContent;

test("the question names the day of a fixed copy, and says today only for today's values", async () => {
  for (const [extra, words] of [
    [{}, /Show them as they are today/],
    [{ asOf: null }, /Show them as they are today/],
    [{ asOf: FIXED }, /Show them as in the fixed copy of .*2020/],
    [{ kind: "numbers", shownColumns: [] }, /Show the numbers of today/],
    [
      { kind: "numbers", shownColumns: [], asOf: FIXED },
      /Show the numbers of the fixed copy of .*2020/,
    ],
  ]) {
    const view = await tableStep({ sources: [source(extra)] });
    try {
      assert.match(showText(), words);
      if (extra.asOf) assert.doesNotMatch(showText(), /today/);
    } finally {
      await view.unmount();
    }
  }
});

test("a table whose values are of different days says why it cannot be shown, and the ways out", async () => {
  const notShown =
    "Orders shows Phone from Suppliers, and those values are of different days. Leave them out, or publish Suppliers itself.";
  for (const why of [notShown, undefined]) {
    const view = await tableStep({
      sources: [
        source({
          answers: ["leave-out", "publish"],
          ...(why ? { notShown: why } : {}),
        }),
      ],
    });
    try {
      const said = $('[data-slot="publish-table-not-shown"]');
      const group = $(`[data-source="${SUPPLIERS}"] [role="radiogroup"]`);
      assert.equal(said?.textContent, why);
      assert.equal(group.getAttribute("aria-describedby"), said?.id ?? null);
    } finally {
      await view.unmount();
    }
  }
});

test("a day that cannot be read is an error, never today", async () => {
  for (const asOf of ["soon", "", 5]) {
    const id = uuid();
    setUpTable({
      [`GET /api/v1/tables/${id}/publish-plan`]: () =>
        respond(200, planFor({ id }, { sources: [source({ asOf })] })),
      [`GET /api/v1/proposals/${id}/table`]: () =>
        respond(200, {
          proposalId: id,
          table: {
            rows: "move",
            rowCount: 7,
            rowsChanged: 0,
            sources: [{ ...shownSource, asOf }],
          },
        }),
    });
    await assert.rejects(ui.fetchPublishPlan(id), /invalid-publish-plan/);
    await assert.rejects(ui.fetchProposalTable(id), /invalid-proposal-table/);
  }
});

const shownSource = {
  documentId: SUPPLIERS,
  title: "Suppliers",
  answer: "show",
  rowCount: 2,
  columns: ["Supplier", "Phone"],
};
test("the reviewer reads the day of an older fixed copy, else the day it was sent", async () => {
  for (const [extra, words] of [
    [{}, /from Suppliers, as on the day it was sent/],
    [{ asOf: FIXED }, /from Suppliers, as in the fixed copy of .*2020/],
  ]) {
    const id = uuid();
    setUpTable({
      [`GET /api/v1/proposals/${id}/table`]: () =>
        respond(200, {
          proposalId: id,
          table: {
            rows: "move",
            rowCount: 7,
            rowsChanged: 0,
            sources: [{ ...shownSource, ...extra }],
          },
        }),
    });
    const view = await mount(h(ui.ReviewTableRows, { proposalId: id }));
    try {
      await until(() => $('[data-slot="review-table-rows"]'), "the rows part");
      const { textContent } = $('[data-slot="review-table-rows"]');
      assert.match(textContent, words);
      if (extra.asOf) assert.doesNotMatch(textContent, /day it was sent/);
    } finally {
      await view.unmount();
    }
  }
});

test("a table holding private answers can only go as a fixed copy", async () => {
  const view = await tableStep({ privateAnswers: 3, sources: [] });
  try {
    const radio = (way) => $(`[data-choice="${way}"] [role="radio"]`);
    assert.equal(radio("move").disabled, true);
    assert.equal(radio("copy").getAttribute("data-state"), "checked");
    assert.equal(
      $('[data-slot="publish-table-rights"]'),
      null,
      "nobody changes the rows of a fixed copy",
    );
    assert.equal(sendButton().disabled, false);
  } finally {
    await view.unmount();
  }
});

test("a workbook goes as one: its tables and rows, those that leave, and no question about row rights", async () => {
  const view = await tableStep(
    { tables: 3, gone: 1, rowCount: 1200, sources: [source()] },
    "workbook",
  );
  try {
    const text = $('[data-slot="publish-table"]').textContent;
    assert.match(text, /3 tables with 1,200 rows, everything in it/);
    assert.match(text, /The workbook itself/);
    assert.doesNotMatch(text, /The table itself/);
    assert.match(
      $('[data-slot="publish-table-gone"]').textContent,
      /1 table you deleted here leaves Public/,
    );
    assert.equal($('[data-slot="publish-table-rights"]'), null);
    // Only a table outside it is asked about, with nothing chosen.
    assert.equal(
      document.querySelectorAll('[data-slot="publish-table-source"]').length,
      1,
    );
    assert.equal(sendButton().disabled, true);
  } finally {
    await view.unmount();
  }
});

test("a table published alone still says who may change its rows", async () => {
  const view = await tableStep({ sources: [] });
  try {
    assert.ok($('[data-slot="publish-table-rights"]'));
    assert.equal($('[data-slot="publish-table-gone"]'), null);
    assert.match(
      $('[data-slot="publish-table"]').textContent,
      /The table itself/,
    );
  } finally {
    await view.unmount();
  }
});

test("a table that goes along brings its own questions, each table asked about once", () => {
  const cities = uuid();
  const orders = planFor({ id: uuid() });
  const along = {
    ...planFor({ id: SUPPLIERS }),
    title: "Suppliers",
    sources: [
      source({ documentId: cities, title: "Cities" }),
      source({ documentId: orders.documentId, title: "Orders" }),
    ],
  };
  const asked = (answers, more) => {
    const { questions, waiting } = ui.openQuestions(orders, answers, more);
    return [questions.map((one) => [one.source.title, one.shownBy]), waiting];
  };
  assert.deepEqual(asked({}, {}), [[["Suppliers", "Orders"]], []]);
  assert.deepEqual(asked({ [SUPPLIERS]: "publish" }, {}), [
    [["Suppliers", "Orders"]],
    [SUPPLIERS],
  ]);
  assert.deepEqual(asked({ [SUPPLIERS]: "publish" }, { [SUPPLIERS]: along }), [
    [
      ["Suppliers", "Orders"],
      ["Cities", "Suppliers"],
    ],
    [],
  ]);
  // No longer going along: its questions are gone again.
  assert.deepEqual(asked({ [SUPPLIERS]: "show" }, { [SUPPLIERS]: along }), [
    [["Suppliers", "Orders"]],
    [],
  ]);
});

test("who may change the rows is read from the table's text, and only when it says so", () => {
  assert.equal(ui.rowRightsOf("table: 1\n"), null);
  assert.equal(ui.rowRightsOf("rows: { change: anyone }\n"), null);
  assert.equal(ui.rowRightsOf("rows: [\n"), null);
  assert.deepEqual(ui.rowRightsOf("rows: { change: readers }\n"), {
    rows: "readers",
    people: [],
  });
  assert.deepEqual(
    ui.rowRightsOf("rows: { change: chosen, people: [a, 4, b] }\n"),
    {
      rows: "chosen",
      people: [
        { id: "a", name: null },
        { id: "b", name: null },
      ],
    },
  );
});

test("the reviewer reads how many rows changed since and which columns are left out", async () => {
  const id = uuid();
  setUpTable({
    [`GET /api/v1/proposals/${id}/table`]: () =>
      respond(200, {
        proposalId: id,
        table: {
          rows: "move",
          rowCount: 7,
          rowsChanged: 2,
          sources: [
            {
              documentId: SUPPLIERS,
              title: "Suppliers",
              answer: "leave-out",
              rowCount: null,
              columns: ["Supplier", "Phone"],
            },
          ],
        },
      }),
  });
  const view = await mount(h(ui.ReviewTableRows, { proposalId: id }));
  try {
    await until(() => $('[data-slot="review-table-rows"]'), "the rows part");
    const text = $('[data-slot="review-table-rows"]').textContent;
    assert.match(text, /with its 7 rows/);
    assert.match($('[data-slot="review-table-changed"]').textContent, /2 rows/);
    assert.match(
      text,
      /Leaves out what comes from Suppliers: Supplier and Phone/,
    );
  } finally {
    await view.unmount();
  }
});

test("DG-593 the reviewer reads the same sentences on columns that stay empty, and none of an old request", async () => {
  const message =
    "Lead in Suppliers uses a person in a way that cannot be published yet, so it is left empty.";
  for (const [notes, said] of [
    [[{ key: "lead", label: "Lead", message }], [message]],
    [[{ message }], [message]],
    [undefined, []],
  ]) {
    const id = uuid();
    setUpTable({
      [`GET /api/v1/proposals/${id}/table`]: () =>
        respond(200, {
          proposalId: id,
          table: {
            rows: "copy",
            rowCount: 7,
            rowsChanged: 0,
            sources: [
              {
                documentId: SUPPLIERS,
                title: "Suppliers",
                answer: "show",
                rowCount: 2,
                columns: ["Name", "Lead"],
                ...(notes ? { notes } : {}),
              },
            ],
          },
        }),
    });
    const view = await mount(h(ui.ReviewTableRows, { proposalId: id }));
    try {
      await until(() => $('[data-slot="review-table-rows"]'), "the rows part");
      assert.deepEqual(
        [
          ...document.querySelectorAll('[data-slot="review-table-notes"] li'),
        ].map((one) => one.textContent),
        said,
      );
    } finally {
      await view.unmount();
    }
  }
});

test("the reviewer reads how many tables a workbook brings", async () => {
  const id = uuid();
  setUpTable({
    [`GET /api/v1/proposals/${id}/table`]: () =>
      respond(200, {
        proposalId: id,
        table: {
          rows: "copy",
          tables: 2,
          rowCount: 7,
          rowsChanged: 0,
          sources: [],
        },
      }),
  });
  const view = await mount(h(ui.ReviewTableRows, { proposalId: id }));
  try {
    await until(() => $('[data-slot="review-table-rows"]'), "the rows part");
    assert.match(
      $('[data-slot="review-table-rows"]').textContent,
      /A fixed copy with 2 tables and 7 rows/,
    );
  } finally {
    await view.unmount();
  }
});

test("taking a workbook back says that all its tables come back", async () => {
  const document = { ...docIn(null), kind: "workbook", title: "Orders" };
  setUpTable({
    [`GET /api/v1/tables/${document.id}/publish-plan`]: () =>
      respond(
        200,
        planFor(document, {
          tables: 2,
          inPublic: {
            documentId: uuid(),
            etag: '"v7"',
            shows: [],
            stays: [],
            usedBy: [],
          },
        }),
      ),
  });
  const view = await mount(
    h(ui.TakeBackDialog, {
      target: document,
      open: true,
      onClose() {},
      onTakenBack: () => assert.fail("nothing was confirmed"),
    }),
  );
  try {
    await until(() => $('[data-slot="take-back"] p'), "what it says first");
    assert.match(
      $('[data-slot="take-back"]').textContent,
      /All its tables and rows.*your own workbook again/,
    );
  } finally {
    await view.unmount();
  }
});

test("taking a table back names what leaves, what stays and who uses it, then deletes only the published one", async () => {
  const document = { ...docIn(null), kind: "table", title: "Orders" };
  const shown = uuid();
  let sent = null;
  setUpTable({
    [`GET /api/v1/tables/${document.id}/publish-plan`]: () =>
      respond(
        200,
        planFor(document, {
          inPublic: {
            documentId: shown,
            etag: '"v7"',
            shows: [null],
            stays: ["Suppliers"],
            usedBy: [{ documentId: uuid(), title: "Deliveries" }],
          },
        }),
      ),
    [`DELETE /api/v1/documents/${shown}`]: (request) => {
      sent = request;
      return respond(204);
    },
  });
  let taken = 0;
  const view = await mount(
    h(ui.TakeBackDialog, {
      target: document,
      open: true,
      onClose() {},
      onTakenBack: () => (taken += 1),
    }),
  );
  try {
    await until(() => $('[data-slot="take-back"] p'), "what it says first");
    const text = $('[data-slot="take-back"]').textContent;
    assert.match(text, /shows of another table leave Public with it/);
    assert.match(text, /Suppliers was published with it and stays/);
    assert.match(text, /Deliveries uses it/);
    assert.equal(sent, null);
    await click(sendButton());
    await until(() => taken === 1, "the table taken back");
    assert.ok(sent);
  } finally {
    await view.unmount();
  }
});

test("a table no longer in Public is said to be in the Trash, and nothing is deleted", async () => {
  const document = { ...docIn(null), kind: "table", title: "Orders" };
  setUpTable({
    [`GET /api/v1/tables/${document.id}/publish-plan`]: () =>
      respond(200, planFor(document, { inPublic: null })),
  });
  const view = await mount(
    h(ui.TakeBackDialog, {
      target: document,
      open: true,
      onClose() {},
      onTakenBack: () => assert.fail("nothing to take back"),
    }),
  );
  try {
    await until(
      () => /is not in Public now/.test(window.document.body.textContent),
      "where it is",
    );
    assert.equal(sendButton().textContent, "Open Trash");
  } finally {
    await view.unmount();
  }
});
