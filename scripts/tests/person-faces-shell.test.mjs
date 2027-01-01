/**
 * DG-664: the faces of the shell, mounted in jsdom. The sidebar's account row keeps all that the
 * library's `NavUser` gave it, with the person's face; the tab strip stacks who has the document
 * open and rings only the person editing; a face that stands alone says whose it is.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import {
  CSRF,
  OTHER,
  SUBJECT,
  deleted,
  folder,
  managedSession,
  page,
  respond,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { grant } from "./helpers/managed-ui-collab-fixtures.mjs";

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
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// Radix dispatches events on the document: jsdom's, not Node's own.
for (const key of ["Event", "CustomEvent", "KeyboardEvent"])
  globalThis[key] = window[key];
globalThis.ResizeObserver = window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.HTMLElement.prototype.scrollIntoView ??= function () {};
window.HTMLElement.prototype.hasPointerCapture ??= () => false;
window.matchMedia = globalThis.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
// A picture loads at once, so the design system's avatar draws its image.
window.Image = globalThis.Image = class extends window.EventTarget {
  complete = true;
  naturalWidth = 1;
  src = "";
};
// The banner's lock client asks the server on mount; an answer that never comes keeps the
// scripted lock in place.
globalThis.fetch = () => new Promise(() => {});

const { runnerImport } = await import("vite");
const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/person-faces-shell-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
const { act, createElement: h, createRoot } = ui;

after(() => window.close());

async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(element));
  return {
    host,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}
const count = (scope, selector) => scope.querySelectorAll(selector).length;
const press = (element, key) =>
  act(async () => {
    element.dispatchEvent(
      new window.KeyboardEvent("keydown", { key, bubbles: true }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

test("the sidebar account row keeps NavUser's behaviour, with the person's face", async () => {
  const session = managedSession();
  ui.profileStore.set({
    status: "ready",
    profile: {
      displayName: "Dana Chosen",
      directoryName: "Dana Example",
      nameEditable: true,
      avatarUrl: "/api/avatars/dana",
    },
  });
  const calls = [];
  const account = (props, sidebar = {}) =>
    h(
      ui.GateSessionProvider,
      { value: props.session },
      h(
        ui.SidebarProvider,
        sidebar,
        h(ui.SessionAccount, {
          onSettings: () => calls.push("settings"),
          signOutAction: async () => calls.push("signOut"),
          onSignedOut: () => calls.push("signedOut"),
          ...props,
        }),
      ),
    );
  const menu = () => document.body.querySelector('[data-slot="nav-user-menu"]');
  const item = (name) =>
    [...menu().querySelectorAll('[role="menuitem"]')].find(
      (entry) => entry.textContent === name,
    );
  const open = async (view) => {
    const button = view.host.querySelector('button[aria-haspopup="menu"]');
    await press(button, "Enter");
    return button;
  };

  const view = await mount(account({ session }));
  try {
    const button = view.host.querySelector('button[aria-haspopup="menu"]');
    const workspace = button.querySelector(".text-meta").textContent;
    assert.match(workspace, / workspace$/);
    assert.match(button.textContent, /Dana Chosen/);
    assert.equal(button.getAttribute("aria-label"), `Dana Chosen ${workspace}`);
    // A 32 px face with the profile's picture; the name is written beside it: decoration.
    const face = button.querySelector('[data-slot="person-avatar"]');
    assert.equal(face.getAttribute("data-face-size"), "md");
    assert.equal(face.getAttribute("aria-hidden"), "true");
    assert.ok(face.getAttribute("data-ink"));
    assert.equal(
      face.querySelector('[data-slot="avatar-image"]').getAttribute("src"),
      "/api/avatars/dana",
    );
    assert.equal(button.dataset.size, "lg");
    assert.equal(button.dataset.state, "closed");
    assert.match(button.className, /data-\[state=open\]:bg-sidebar-accent/);

    await open(view);
    assert.equal(button.dataset.state, "open");
    assert.equal(menu().getAttribute("data-side"), "right");
    assert.equal(menu().getAttribute("data-align"), "end");
    assert.match(menu().textContent, /^Account/);
    await act(async () => item("Settings").click());
    assert.deepEqual(calls, ["settings"]);
    assert.equal(count(document.body, '[data-slot="nav-user-menu"]'), 0);
    await open(view);
    await act(async () => item("Sign out").click());
    assert.deepEqual(calls, ["settings", "signOut", "signedOut"]);
  } finally {
    await view.unmount();
  }

  // Collapsed, the face is all there is to see: its name comes as a tooltip.
  const rail = await mount(account({ session }, { defaultOpen: false }));
  try {
    const button = rail.host.querySelector('button[aria-haspopup="menu"]');
    await act(async () => button.focus());
    assert.match(
      document.body.querySelector('[role="tooltip"]').textContent,
      /Dana Chosen/,
    );
  } finally {
    await rail.unmount();
  }

  // On a phone the menu opens below the row.
  const wide = window.innerWidth;
  window.innerWidth = 390;
  const phone = await mount(account({ session }));
  try {
    await open(phone);
    assert.equal(menu().getAttribute("data-side"), "bottom");
  } finally {
    await phone.unmount();
    window.innerWidth = wide;
  }

  // No session: an honest grey row, and "Sign out" has nothing to end.
  calls.length = 0;
  const unknown = await mount(account({ session: null }));
  try {
    const button = await open(unknown);
    assert.equal(
      button.getAttribute("aria-label"),
      "Atlas workspace Account details unavailable",
    );
    assert.equal(count(button, '[data-slot="person-avatar"][data-ink]'), 0);
    await act(async () => item("Sign out").click());
    assert.deepEqual(calls, []);
  } finally {
    await unknown.unmount();
  }
});

const person = (id, displayName) => ({ id, displayName, markerColor: 0 });

test("tab strip and banner: the strip rings only the person editing, the banner says it in words", async () => {
  const id = "00000000-0000-4000-8000-000000000007";
  ui.presenceStore.set({
    locks: {
      [id]: {
        documentId: id,
        holder: person("dana", "Dana Reviewer"),
        mine: false,
        expiresAt: "2026-10-28T10:00:00Z",
        takeoverRequest: null,
        viewers: ["Omar Owner", "Bea Author", "Chris Reader", "Ada One"].map(
          (name) => person(name, name),
        ),
        heartbeatSeconds: 10,
        expirySeconds: 120,
      },
    },
    asking: {},
    notice: {},
  });
  const strip = await mount(
    h(
      ui.TooltipProvider,
      null,
      h(ui.PresenceAvatars, { path: ui.managedPath(id) }),
    ),
  );
  const banner = await mount(h(ui.EditingBanner, { documentId: id }));
  try {
    const button = strip.host.querySelector(
      'button[data-slot="presence-avatars"]',
    );
    // One button says who is there; the faces in it are decoration (people-list.test.mjs).
    assert.equal(
      button.getAttribute("aria-label"),
      "People with this open: Dana Reviewer, editing; Omar Owner; Bea Author; Chris Reader; 1 more",
    );
    const faces = [...button.querySelectorAll('[data-slot="person-avatar"]')];
    assert.deepEqual(
      faces.map((face) => [
        face.querySelector('[data-slot="avatar-image"]').getAttribute("src"),
        face.getAttribute("data-state"),
        face.getAttribute("data-face-size"),
        face.closest('[aria-hidden="true"]') !== null,
      ]),
      [
        ["/api/avatars/dana", "editing", "sm", true],
        ["/api/avatars/Omar%20Owner", null, "xs", true],
        ["/api/avatars/Bea%20Author", null, "xs", true],
        ["/api/avatars/Chris%20Reader", null, "xs", true],
      ],
    );
    assert.equal(count(button, '[data-slot="person-face-ring"]'), 1);
    assert.equal(
      button.querySelector('[data-slot="face-stack-more"]').textContent,
      "+1 more",
    );
    const holder = banner.host.querySelector('[data-slot="person-avatar"]');
    // The banner's words say who is editing: no second ring. The face is a button with the name.
    assert.match(banner.host.textContent, /Dana Reviewer is editing/);
    assert.equal(holder.getAttribute("data-state"), null);
    assert.equal(count(banner.host, '[data-slot="person-face-ring"]'), 0);
    assert.equal(holder.getAttribute("aria-hidden"), "true");
    assert.equal(
      holder
        .closest('button[data-slot="person-button"]')
        .getAttribute("aria-label"),
      "Dana Reviewer",
    );
  } finally {
    await strip.unmount();
    await banner.unmount();
    ui.presenceStore.set({ locks: {}, asking: {}, notice: {} });
  }
});

test("a search row's owner face stands alone: it carries the owner's name", async () => {
  const view = await mount(
    h(
      ui.TooltipProvider,
      null,
      h(
        ui.Command,
        null,
        h(
          ui.CommandList,
          null,
          h(ui.HitRow, {
            hit: {
              id: "doc-1",
              title: "Hybrid architecture",
              kind: "doc",
              source: "publication",
              titleRanges: [],
              matches: [],
              parts: [],
              owner: { id: "bea", displayName: "Bea Author" },
            },
            part: 0,
            path: "Shared",
            value: "doc-1",
            onSelect: () => {},
          }),
        ),
      ),
    ),
  );
  try {
    const face = view.host.querySelector(
      '[data-search-owner] [data-slot="person-avatar"]',
    );
    assert.equal(face.getAttribute("role"), "img");
    assert.equal(face.getAttribute("aria-label"), "Bea Author");
    assert.equal(face.getAttribute("data-face-size"), "xs");
  } finally {
    await view.unmount();
  }
});

/** The managed client over `answer(method, url)`, with these folders already known. */
function serve(folders, answer) {
  ui.configureManaged({
    client: ui.createManagedClient(async (url, init = {}) =>
      url === "/api/auth/csrf"
        ? respond(200, { token: CSRF })
        : answer(init.method ?? "GET", String(url)),
    ),
  });
  const state = ui.managedNavStore.get();
  ui.managedNavStore.set({
    index: { ...state.index, status: "ready", folders },
    public: { status: "ready", area: { status: "absent" }, error: null },
  });
}
const signedIn = (element) =>
  h(
    ui.TooltipProvider,
    null,
    h(ui.GateSessionProvider, { value: managedSession() }, element),
  );
async function until(check, what) {
  for (let tries = 0; tries < 100; tries += 1) {
    if (check()) return;
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  }
  assert.fail(`timed out waiting for ${what}`);
}
const sizes = (selector) =>
  [...document.querySelectorAll(selector)].map((face) => face.dataset.faceSize);

test("a folder a group owns shows the team face in the details", async () => {
  const team = folder({ name: "Team", ownerIds: [SUBJECT] });
  const owners = grant(
    { role: "folder-owner" },
    { type: "group", displayName: "Platform Team", subjectId: null },
  );
  serve([team], (method, url) => {
    if (url === `/api/v1/folders/${team.id}`)
      return respond(200, team, { ETag: '"p"' });
    if (url === `/api/v1/folders/${team.id}/grants`)
      return respond(200, page([owners]), { ETag: '"p"' });
    return respond(200, page([]));
  });
  const view = await mount(signedIn(h(ui.ExplorerPanel, { folder: team })));
  try {
    await until(
      () => view.host.querySelector('[data-kind="team"]'),
      "the group's face",
    );
    const face = view.host.querySelector('[data-kind="team"]');
    assert.equal(face.dataset.slot, "person-avatar");
    assert.equal(face.dataset.faceSize, "xs");
  } finally {
    await view.unmount();
  }
});

test("a row in the Trash names its person beside a 16 px face", async () => {
  serve([], (method, url) =>
    respond(
      200,
      page(
        url.startsWith("/api/v1/deleted-documents")
          ? [deleted()]
          : [
              {
                id: uuid(),
                name: "Old folder",
                deletedAt: "2026-10-02T12:00:00Z",
                deletedBy: { id: OTHER, displayName: "Omar Owner" },
                restore: { allowed: true, reason: "allowed" },
              },
            ],
      ),
    ),
  );
  const view = await mount(signedIn(h(ui.TrashContents)));
  try {
    const faces = '[data-slot="managed-trash"] [data-slot="person-avatar"]';
    await until(() => sizes(faces).length === 2, "both rows' faces");
    assert.deepEqual(sizes(faces), ["2xs", "2xs"]);
  } finally {
    await view.unmount();
  }
});

test("the publish-folder dialog shows its people as decoration at their sizes", async () => {
  const source = folder({ name: "Platform", ownerIds: [SUBJECT] });
  const destination = folder({
    name: "Guides",
    owner: { id: OTHER, displayName: "Olga Owner" },
  });
  const earlier = {
    id: uuid(),
    mode: "direct",
    status: "approved",
    requesterId: SUBJECT,
    sourceFolderId: source.id,
    destinationFolderId: destination.id,
    publicFolderId: uuid(),
    name: "Platform",
    summary: "",
    itemCount: 1,
    createdAt: "2026-10-01T09:30:00.000Z",
    decisionAt: "2026-10-01T09:30:00.000Z",
  };
  const preview = {
    sourceFolderId: source.id,
    destinationFolderId: destination.id,
    publicFolderId: earlier.publicFolderId,
    republish: true,
    mode: "direct",
    access: "people",
    people: [{ subjectId: uuid(), objectId: "bea", displayName: "Bea Author" }],
    accessChoice: true,
    folders: [
      {
        sourceFolderId: source.id,
        sourceParentId: null,
        name: "Platform",
        depth: 0,
        action: "existing",
        publicFolderId: earlier.publicFolderId,
      },
    ],
    items: [
      {
        sourceDocumentId: uuid(),
        sourceFolderId: source.id,
        title: "A diagram",
        kind: "diagram",
        action: "create",
        publicDocumentId: null,
      },
    ],
    removed: [],
    blockers: [],
  };
  serve([source, destination], (method, url) => {
    if (method === "POST") return respond(200, preview);
    if (url.startsWith("/api/v1/folder-publications"))
      return respond(200, { items: [earlier] });
    return respond(200, page([]));
  });
  const view = await mount(
    signedIn(h(ui.PublishFolderDialog, { folder: source, onOpenChange() {} })),
  );
  const dialog = () =>
    document.querySelector('[data-slot="managed-publish-folder"]');
  const faces =
    '[data-slot="managed-publish-folder"] [data-slot="person-avatar"]';
  const decoration = () => {
    for (const face of document.querySelectorAll(faces)) {
      assert.equal(face.getAttribute("aria-hidden"), "true");
      assert.equal(face.dataset.kind, "person");
    }
  };
  try {
    // Who: the co-owner beside the destination (16 to 20 px) and the person who keeps reading.
    await until(() => sizes(faces).length === 2, "the Who step's faces");
    assert.deepEqual(sizes(faces), ["xs", "sm"]);
    decoration();
    const next = dialog().querySelector('[data-slot="dialog-shell-primary"]');
    await until(() => !next.disabled, "the next step");
    await act(async () => next.click());
    // Review: who sees it, then you and the co-owner.
    await until(
      () =>
        dialog().textContent.includes("Olga Owner") && sizes(faces).length >= 3,
      "the review's faces",
    );
    assert.deepEqual(
      sizes(faces).filter((size) => size !== "xs"),
      [],
    );
    decoration();
  } finally {
    await view.unmount();
  }
});
