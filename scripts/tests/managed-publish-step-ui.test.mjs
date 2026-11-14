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
