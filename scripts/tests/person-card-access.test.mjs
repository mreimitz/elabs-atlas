// DG-665: the person's card on the access, admin and publishing surfaces. Each face that became a
// button says the line its own surface shows and offers an action only where the row's own
// control does; each face that stays decoration sits in a control, or beside the written name.
// A scripted server; nothing is written.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import {
  CSRF,
  SUBJECT,
  deleted,
  documentBody,
  folder,
  managedSession,
  page,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { grant } from "./helpers/managed-ui-collab-fixtures.mjs";
import { adminUser } from "./helpers/settings-ui-shapes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
for (const name of [
  "Element",
  "Node",
  "MutationObserver",
  "KeyboardEvent",
  "Event",
  "CustomEvent",
  "localStorage",
])
  globalThis[name] = window[name];
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.CSS = { escape: (value) => value };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const files = {
  people: "src/managed/access-people.tsx",
  ownerChange: "src/managed/access-owner.tsx",
  access: "src/managed/access-dialog.tsx",
  trash: "src/managed/trash-view.tsx",
  announcements: "src/settings/announcements-tab.tsx",
  steps: "src/managed/publish-steps.tsx",
  publish: "src/managed/publish-folder-dialog.tsx",
  panel: "src/managed/admin/users-panel.tsx",
  table: "src/managed/admin/users-table.tsx",
  bulk: "src/managed/admin/bulk-dialogs.tsx",
  invite: "src/managed/admin/invite-dialog.tsx",
  handover: "src/managed/admin/handover-tab.tsx",
  picker: "src/managed/people-picker.tsx",
  share: "src/managed/share-dialog.tsx",
  menu: "src/shell/access-section.tsx",
  store: "src/managed/store.ts",
  client: "src/managed/client.ts",
  assets: "src/managed/asset-access.ts",
  gate: "src/shell/sign-in-screen.tsx",
};
const ENTRY = "virtual:person-card-access-test";
const m = (
  await runnerImport(ENTRY, {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
        load: (id) =>
          id === `\0${ENTRY}`
            ? [
                `export { SidebarProvider } from "@elabs-ai/components-ui";`,
                ...Object.entries(files).map(
                  ([as, file]) => `export * as ${as} from "${root}${file}";`,
                ),
              ].join("\n")
            : null,
      },
    ],
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const session = managedSession({
  "folder.manage": { allowed: true, reason: "allowed" },
  "document.owner.manage": { allowed: true, reason: "allowed" },
});

const mounted = new Set();
afterEach(async () => {
  for (const shown of [...mounted]) await shown();
  m.assets.configureAssetAccess(null);
});
after(() => window.close());

const tick = (ms = 0) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));
async function until(find, what) {
  for (let tries = 0; tries < 150; tries += 1) {
    const found = find();
    if (found) return found;
    await tick(10);
  }
  assert.fail(`timed out waiting for ${what}`);
}
async function show(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(m.gate.GateSessionProvider, { value: session }, element),
    ),
  );
  await tick();
  const unmount = async () => {
    mounted.delete(unmount);
    await act(async () => reactRoot.unmount());
    host.remove();
  };
  mounted.add(unmount);
  return host;
}
const click = (element) =>
  act(async () =>
    element.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    ),
  );
const all = (selector, within = document.body) => [
  ...within.querySelectorAll(selector),
];
const buttons = (within) => all('[data-slot="person-button"]', within);

/** The controls around `element`: by tag, by role, or by a click handler of its own. */
function controlsAround(element) {
  const found = [];
  for (
    let node = element.parentElement;
    node && node !== document.body;
    node = node.parentElement
  ) {
    const role = node.getAttribute("role") ?? "";
    const props = Object.keys(node).find((key) =>
      key.startsWith("__reactProps$"),
    );
    if (
      /^(BUTTON|A|LABEL|SUMMARY)$/.test(node.tagName) ||
      /^(button|link|option|tab|radio|checkbox|switch|menuitem.*)$/.test(
        role,
      ) ||
      (props && node[props].onClick)
    )
      found.push(`${node.tagName.toLowerCase()}[role=${role}]`);
  }
  return found;
}

/** Opens one face's card: its line, and its actions. */
async function card(button) {
  assert.deepEqual(controlsAround(button), [], "no control around the face");
  await click(button);
  const pop = await until(
    () => document.querySelector('[data-slot="person-pop"][data-mode="card"]'),
    "the card",
  );
  return {
    place: button.dataset.place,
    name: pop.getAttribute("aria-label"),
    line: pop.querySelector('[data-slot="person-pop-line"]').textContent,
    actions: all('[data-slot="person-pop-actions"] button', pop),
  };
}
const says = (found) => [
  found.place,
  found.name,
  found.line,
  found.actions.map((action) => action.textContent.trim()),
];

/** Decoration: every face under `within` is no button, and `named` says who it is. */
function decoration(within, names, named) {
  const faces = all('[data-slot="person-avatar"]', within);
  assert.equal(faces.length >= names.length, true, "the faces are drawn");
  for (const face of faces) {
    assert.equal(face.closest('[data-slot="person-button"]') === null, true);
    assert.equal(face.querySelectorAll("button").length, 0);
  }
  for (const name of names)
    assert.equal(named(within).includes(name), true, `${name} is written`);
}
const text = (element) => element.textContent;

const person = (displayName, extra = {}) =>
  grant({}, { displayName, ...extra }).principal;

test("the access list: a person's card gives the role, and Change role opens the row's own menu", async () => {
  const principal = person("Bea Author");
  const calls = [];
  const row = (props) =>
    h(m.people.PersonRow, {
      row: { principal, role: "reader", inert: false },
      inPublic: false,
      onRemove: () => calls.push("remove"),
      ...props,
    });
  const host = await show(
    h("ul", null, row({ onRole: (role) => calls.push(role) })),
  );
  const found = await card(buttons(host)[0]);
  assert.deepEqual(says(found), [
    "access",
    "Bea Author",
    "Reader",
    ["Change role"],
  ]);
  assert.equal(all("[role=menu]").length, 0);
  await click(found.actions[0]);
  await until(() => document.querySelector("[role=menu]"), "the role menu");
  assert.equal(all("[role=menuitem]").length > 0, true);
  assert.deepEqual(calls, [], "it changes nothing by itself");
});

test("the access list: an entry without effect says so on the card", async () => {
  const host = await show(
    h(
      "ul",
      null,
      h(m.people.PersonRow, {
        row: { principal: person("Bea Author"), role: "reader", inert: true },
        inPublic: true,
        onRole() {},
      }),
    ),
  );
  const found = await card(buttons(host)[0]);
  assert.match(found.line, /^Reader · No effect in Public/);
  assert.equal(found.actions.length, 0);
});

test("the access list: a person added but not yet shared with says so on the card", async () => {
  const host = await show(
    h(
      "ul",
      null,
      h(m.people.PersonRow, {
        row: {
          principal: person("Bea Author"),
          role: "reader",
          saved: false,
          inert: false,
        },
        inPublic: false,
        onRole() {},
      }),
    ),
  );
  const found = await card(buttons(host)[0]);
  assert.equal(found.line, "Reader · New · not shared until Done");
});

test("the access list: no Change role where the row offers no role control", async () => {
  const principal = person("Bea Author");
  const plain = { principal, role: "reader", inert: false };
  for (const [why, props] of [
    ["the reader may not change it", { row: plain, inPublic: false }],
    [
      "the row is inert",
      { row: { ...plain, inert: true }, inPublic: false, onRole() {} },
    ],
    [
      "Public has one role",
      {
        row: { ...plain, role: "folder-owner" },
        inPublic: true,
        onRole() {},
      },
    ],
  ]) {
    const host = await show(h("ul", null, h(m.people.PersonRow, props)));
    const found = await card(buttons(host)[0]);
    assert.equal(found.actions.length, 0, why);
    for (const unmount of [...mounted]) await unmount();
  }
});

test("the access list: inherited access says the folder it comes through; a group is no button", async () => {
  const through = { folderId: uuid(), name: "Platform" };
  const team = person("Payments team", { type: "group", subjectId: null });
  const host = await show(
    h(
      "ul",
      null,
      h(m.people.InheritedRows, {
        rows: [
          {
            key: "a",
            principal: person("Bea Author"),
            role: "reader",
            through,
          },
          { key: "b", principal: team, role: "reader", through },
        ],
        makeOwner: () => () => assert.fail("no hand-over from the card"),
      }),
      h(m.people.PersonRow, {
        row: { principal: team, role: "reader", inert: false },
        inPublic: false,
        onRole() {},
      }),
    ),
  );
  assert.equal(buttons(host).length, 1, "the person only");
  const found = await card(buttons(host)[0]);
  assert.equal(found.line, "Reader · Through “Platform”");
  assert.equal(found.actions.length, 0);
  for (const row of all("li", host).slice(1))
    decoration(row, ["Payments team"], text);
});

test("the owner's card in the Access dialog says the sentence shown beside it", async () => {
  const team = folder({ name: "Team", ownerIds: [uuid()] });
  const doc = documentBody({ folderId: team.id, ownerId: SUBJECT });
  const fetcher = async (input, init = {}) => {
    const key = `${init.method ?? "GET"} ${input}`;
    if (key === `GET /api/v1/folders/${team.id}`)
      return respond(200, team, { ETag: '"f"' });
    if (key === `GET /api/v1/folders/${team.id}/grants`)
      return respond(200, page([]), { ETag: '"f"' });
    if (key === `GET /api/v1/documents/${doc.id}`)
      return respond(200, doc, { ETag: '"d"' });
    return respond(404, { code: "not-found", error: "Not found." });
  };
  m.store.configureManaged({ client: m.client.createManagedClient(fetcher) });
  m.assets.configureAssetAccess({
    getAccess: () => Promise.reject(new Error("refused")),
  });
  await show(
    h(m.access.AccessDialog, {
      target: { kind: "document", document: doc },
      onOpenChange() {},
    }),
  );
  const fact = await until(
    () => document.querySelector('[data-slot="diagram-owner"]'),
    "the owner line",
  );
  const found = await card(buttons(fact)[0]);
  assert.equal(found.place, "owner");
  assert.equal(found.name, session.subject.displayName);
  assert.match(fact.textContent, /You/);
  assert.equal(fact.textContent.includes(found.line), true, found.line);
  assert.equal(found.actions.length, 0);
});

test("a staged owner's card says the staged line and offers nothing", async () => {
  const host = await show(
    h(m.ownerChange.ChangeOwner, {
      folderId: uuid(),
      staged: person("Carl Colleague"),
      onStage: () => assert.fail("the card stages nothing"),
    }),
  );
  assert.deepEqual(says(await card(buttons(host)[0])), [
    "other",
    "Carl Colleague",
    "New owner",
    [],
  ]);
});

test("Trash: who deleted a folder and who owned a diagram, with the day the row shows", async () => {
  const restore = { allowed: true, reason: "allowed" };
  const deletedAt = "2026-10-02T12:00:00Z";
  const { fetcher } = scriptedFetch({
    [`GET /api/v1/deleted-documents?limit=50`]: () =>
      respond(
        200,
        page([
          deleted({
            title: "Old diagram",
            owner: { id: uuid(), displayName: "Bea Author" },
            deletedAt,
          }),
        ]),
      ),
    [`GET /api/v1/deleted-folders?limit=50`]: () =>
      respond(
        200,
        page([
          {
            id: uuid(),
            name: "Old folder",
            deletedAt,
            deletedBy: { id: uuid(), displayName: "Carl Colleague" },
            restore,
          },
        ]),
      ),
  });
  const read = async (input, init) =>
    String(input).startsWith("/api/v1/deleted-")
      ? fetcher(String(input), init)
      : respond(404, { code: "not-found", error: "Not found." });
  m.store.configureManaged({ client: m.client.createManagedClient(read) });
  const host = await show(h(m.trash.TrashContents));
  await until(() => buttons(host).length === 2, "both rows");
  const found = [];
  for (const button of buttons(host)) {
    const shown = await card(button);
    assert.equal(shown.place, "other");
    assert.equal(shown.actions.length, 0);
    found.push([shown.name, shown.line]);
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape" }),
      ),
    );
  }
  found.sort();
  assert.deepEqual(
    found.map(([name]) => name),
    ["Bea Author", "Carl Colleague"],
  );
  // The card is titled with the name, so its line does not say it again.
  assert.match(found[0][1], /^Owner · Deleted /);
  assert.match(found[1][1], /^Deleted this, /);
});

test("an announcement's sender: the time and the reach the row shows", async () => {
  const host = await show(
    h(
      "ul",
      null,
      h(m.announcements.AnnouncementRow, {
        item: {
          id: uuid(),
          subject: "Atlas is out",
          releaseVersion: null,
          sender: { id: uuid(), displayName: "Dana Example" },
          mine: false,
          createdAt: "2026-11-03T09:00:00.000Z",
          sentAt: "2026-11-03T09:00:05.000Z",
          recipients: 214,
          status: "sent",
          batches: 1,
          sentPeople: 214,
          failedBatches: 0,
          failedPeople: 0,
          uncertainPeople: 0,
          failureReason: null,
        },
      }),
    ),
  );
  const found = await card(buttons(host)[0]);
  assert.equal(found.place, "other");
  assert.match(found.line, /214/);
  assert.equal(host.textContent.includes(found.line.split(" · ")[1]), true);
  assert.equal(found.actions.length, 0);
});

test("a publication's co-owner: the sentence beside the face, without the name", async () => {
  const host = await show(
    h(m.steps.PublishSide, {
      icon: null,
      name: "Platform",
      path: ["Public", "Assets"],
      coOwner: {
        subjectId: uuid(),
        name: "Bea Author",
        folder: "Assets",
      },
    }),
  );
  const found = await card(buttons(host)[0]);
  assert.equal(found.place, "other");
  assert.equal(found.actions.length, 0);
  assert.equal(found.line, "Owns “Assets” and becomes a co-owner of yours.");
  assert.match(host.textContent, /Bea Author owns “Assets”/);
});

test("publishing a folder again: the people it is limited to, and the review's faces", async () => {
  const source = folder({ name: "Platform", ownerIds: [SUBJECT] });
  const destination = uuid();
  const preview = {
    sourceFolderId: source.id,
    destinationFolderId: destination,
    publicFolderId: uuid(),
    republish: true,
    mode: "direct",
    access: "people",
    people: [
      { subjectId: uuid(), objectId: uuid(), displayName: "Bea Author" },
    ],
    accessChoice: false,
    folders: [
      {
        sourceFolderId: source.id,
        sourceParentId: null,
        name: "Platform",
        depth: 0,
        action: "existing",
        publicFolderId: uuid(),
      },
    ],
    items: [
      {
        sourceDocumentId: uuid(),
        sourceFolderId: source.id,
        title: "A diagram",
        kind: "diagram",
        action: "update",
        publicDocumentId: uuid(),
      },
    ],
    removed: [],
    blockers: [],
  };
  const fetcher = async (input) => {
    const url = String(input);
    if (url === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (url.includes("preview")) return respond(200, preview);
    if (url.startsWith("/api/v1/folder-publications?"))
      return respond(200, {
        items: [
          {
            id: uuid(),
            mode: "direct",
            status: "approved",
            requesterId: SUBJECT,
            sourceFolderId: source.id,
            destinationFolderId: destination,
            publicFolderId: uuid(),
            name: "Platform",
            summary: "",
            itemCount: 1,
            createdAt: "2026-10-20T10:00:00.000Z",
            decisionAt: "2026-10-20T10:00:00.000Z",
          },
        ],
      });
    return respond(404, { code: "not-found", error: "Not found." });
  };
  m.store.configureManaged({ client: m.client.createManagedClient(fetcher) });
  await show(
    h(m.publish.PublishFolderDialog, { folder: source, onOpenChange() {} }),
  );
  const dialog = () =>
    document.querySelector('[data-slot="managed-publish-folder"]');
  await until(() => buttons(dialog()).length === 1, "the kept people");
  const kept = await card(buttons(dialog())[0]);
  assert.deepEqual(says(kept), [
    "other",
    "Bea Author",
    "Chosen to see this folder",
    [],
  ]);
  await act(async () =>
    window.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape" }),
    ),
  );
  const next = await until(() => {
    const button = document.querySelector('[data-slot="dialog-shell-primary"]');
    return button && !button.disabled ? button : null;
  }, "Next");
  await click(next);
  await until(
    () => dialog().dataset.step === "review" && buttons(dialog()).length > 0,
    "the review",
  );
  const lines = [];
  for (const button of buttons(dialog())) {
    const found = await card(button);
    assert.equal(found.actions.length, 0);
    lines.push(`${found.name}: ${found.line}`);
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape" }),
      ),
    );
  }
  assert.equal(
    lines.includes("Bea Author: Chosen to see this folder"),
    true,
    lines.join("; "),
  );
  assert.equal(lines.includes("Dana Example: Owner"), true, lines.join("; "));
});

/** The folder dialog on its Review step, for one preview of a folder published before. */
function folderReview() {
  const source = folder({ name: "Platform", ownerIds: [SUBJECT] });
  const destination = uuid();
  const old = {
    code: "draft-errors",
    documentId: uuid(),
    title: "Old",
    sourceFolderId: source.id,
    kept: false,
    count: 1,
  };
  const item = {
    sourceDocumentId: uuid(),
    sourceFolderId: source.id,
    title: "A diagram",
    kind: "diagram",
    action: "update",
    publicDocumentId: uuid(),
  };
  // The Review step of a folder published before, for one preview.
  const review = async (blockers, items = [item]) => {
    for (const unmount of [...mounted]) await unmount();
    const preview = {
      sourceFolderId: source.id,
      destinationFolderId: destination,
      publicFolderId: uuid(),
      republish: true,
      mode: "direct",
      access: "everyone",
      people: [],
      accessChoice: false,
      folders: [
        {
          sourceFolderId: source.id,
          sourceParentId: null,
          name: "Platform",
          depth: 0,
          action: "existing",
          publicFolderId: uuid(),
        },
      ],
      items,
      removed: [],
      blockers,
    };
    const fetcher = async (input) => {
      const url = String(input);
      if (url === "/api/auth/csrf") return respond(200, { token: CSRF });
      if (url.includes("preview")) return respond(200, preview);
      if (url.startsWith("/api/v1/folder-publications?"))
        return respond(200, {
          items: [
            {
              id: uuid(),
              mode: "direct",
              status: "approved",
              requesterId: SUBJECT,
              sourceFolderId: source.id,
              destinationFolderId: destination,
              publicFolderId: uuid(),
              name: "Platform",
              summary: "",
              itemCount: 1,
              createdAt: "2026-10-20T10:00:00.000Z",
              decisionAt: "2026-10-20T10:00:00.000Z",
            },
          ],
        });
      return respond(404, { code: "not-found", error: "Not found." });
    };
    m.store.configureManaged({ client: m.client.createManagedClient(fetcher) });
    await show(
      h(m.publish.PublishFolderDialog, { folder: source, onOpenChange() {} }),
    );
    const dialog = document.querySelector(
      '[data-slot="managed-publish-folder"]',
    );
    // The panel beside the Who step, once the check has answered and Next is on.
    const next = await until(() => {
      const button = dialog.querySelector('[data-slot="dialog-shell-primary"]');
      return button && !button.disabled ? button : null;
    }, "Next");
    const side = dialog.querySelector('[data-slot="publish-side"]').textContent;
    await click(next);
    await until(
      () => dialog.querySelector('[data-slot="managed-publish-folder-path"]'),
      "the review",
    );
    const part = (name) =>
      dialog.querySelector(`[data-slot="managed-publish-folder-${name}"]`);
    return { part, side, text: dialog.textContent };
  };

  // `old` has an error in the file; `copy` is an editing copy, which never goes with a folder.
  const copy = { ...old, code: "private-copy", title: "My copy" };
  return { review, old, copy };
}

test("publishing a folder: an answer the server cut short says nothing untrue", async () => {
  const { review, old } = folderReview();

  // The control: files alone are in the way, so the rest can go now and is counted.
  const whole = await review([old]);
  assert.match(
    whole.part("left-out").textContent,
    /publish the other one now/i,
  );
  assert.match(whole.part("counts").textContent, /1 of 2 files/);
  assert.match(whole.part("tree").textContent, /1 to fix/);
  assert.match(whole.side, /changed since/);

  // Another blocker of the whole folder: the button is off, so nothing is offered "now".
  const held = await review([
    { code: "folder-moved", folderId: uuid(), title: "Sub" },
    old,
  ]);
  assert.match(held.part("left-out").textContent, /Open each file/);
  assert.doesNotMatch(held.text, /the other one now/i);

  // Past the file or folder limit the server sends no files.
  for (const code of ["too-many-documents", "too-many-folders"]) {
    const over = await review([{ code }, old], []);
    assert.ok(over.part("blockers"), code);
    for (const name of ["preview", "tree", "counts", "left-out"])
      assert.ok(!over.part(name), `${code}: ${name}`);
    assert.doesNotMatch(over.side, /document|changed since/, code);
  }

  // Past the blocker limit the list is cut off: the rows stay, nothing counts them.
  const cut = await review([old, { code: "too-many-blockers" }]);
  assert.match(cut.part("tree").textContent, /A diagram/);
  assert.match(cut.part("tree").textContent, /Old/);
  assert.ok(!cut.part("counts"), "no count of a cut list");
  assert.ok(!cut.part("left-out"), "no alert of a cut list");
  assert.doesNotMatch(cut.part("tree").textContent, /to fix|left out/);
  assert.match(cut.text, /Fix the problems above to send\./);
});

test("publishing a folder: a file that stays out offers no publish while the folder is held", async () => {
  const { review, copy } = folderReview();

  // The control: the editing copy alone stays out, and the rest can go now.
  const free = await review([copy]);
  assert.match(free.part("left-out").textContent, /Publish the other one now/);

  const held = await review([
    { code: "folder-moved", folderId: uuid(), title: "Sub" },
    copy,
  ]);
  assert.equal(held.part("left-out").getAttribute("data-tone"), "stays-out");
  assert.match(held.part("left-out").textContent, /what to do with the file/);
  assert.doesNotMatch(held.text, /the other one now/i);
});

test("publishing a folder: a cut list says nothing about the files that stay out", async () => {
  const { review, copy } = folderReview();

  const cut = await review([copy, { code: "too-many-blockers" }]);
  assert.match(cut.part("tree").textContent, /My copy/);
  assert.ok(!cut.part("left-out"), "no alert of a cut list");
  assert.doesNotMatch(cut.text, /does not go with this folder/);
});

test("Users: the details panel's face says the email; an invited one keeps its mark; a table row's face is a picture", async () => {
  const panel = (user) =>
    h(m.panel.UserPanel, {
      user,
      self: false,
      paused: false,
      onAction: () => assert.fail("the card acts on nobody"),
      onClose() {},
    });
  const host = await show(
    panel(adminUser({ email: "priya@example.com", displayName: "Priya" })),
  );
  assert.deepEqual(says(await card(buttons(host)[0])), [
    "other",
    "Priya",
    "priya@example.com",
    [],
  ]);
  for (const unmount of [...mounted]) await unmount();
  const invited = await show(
    panel(
      adminUser({
        displayName: "Ida Invited",
        lastSignInAt: null,
        invitation: {
          invitedBy: { id: uuid(), displayName: "Dana Example" },
          invitedAt: "2026-10-20T10:00:00Z",
        },
        status: "invited",
      }),
    ),
  );
  // The face keeps its mark in the page and in the card.
  const ida = buttons(invited)[0];
  assert.equal(
    ida.getAttribute("aria-label"),
    "Ida Invited, invited, not joined yet",
  );
  assert.deepEqual(says(await card(ida)), [
    "other",
    "Ida Invited",
    "Invited",
    [],
  ]);
  assert.equal(
    document.querySelector(
      '[data-slot="person-pop-face"] [data-slot="person-avatar"]',
    ).dataset.kind,
    "invited",
  );
  for (const unmount of [...mounted]) await unmount();

  // In the table the face is part of the button that opens the person.
  const table = await show(
    h(
      "table",
      null,
      h(
        "tbody",
        null,
        h(m.table.UserTableRow, {
          user: adminUser({ displayName: "Priya Raman" }),
          self: false,
          paused: false,
          selecting: false,
          selected: false,
          onSelect() {},
          current: false,
          onOpen() {},
        }),
      ),
    ),
  );
  assert.equal(buttons(table).length, 0);
  decoration(table.querySelector("[data-user-open]"), ["Priya Raman"], text);
});

test("a face in the bulk dialog says its person is affected by the change", async () => {
  await show(
    h(m.bulk.BulkSuspendDialog, {
      people: [adminUser({ displayName: "Priya Raman" })],
      onOpenChange() {},
      onDone() {},
    }),
  );
  await until(() => buttons().length === 1, "the list");
  assert.deepEqual(says(await card(buttons()[0])), [
    "other",
    "Priya Raman",
    "Affected by this change",
    [],
  ]);
});

test("Invite: a chip's face says its person will be invited; the faces in a result, the account menu and a pile are pictures", async () => {
  const eve = {
    type: "user",
    tenantId: uuid(9002),
    objectId: uuid(),
    displayName: "Eve Newcomer",
    mail: "eve@example.com",
    subjectId: null,
    access: "none",
  };
  const { fetcher } = scriptedFetch({
    "GET /api/v1/admin/directory?query=Newcomer&limit=25": () =>
      respond(200, { items: [eve] }),
  });
  m.store.configureManaged({ client: m.client.createManagedClient(fetcher) });
  await show(
    h(m.invite.InviteDialog, {
      open: true,
      onOpenChange() {},
      onInvited() {},
    }),
  );
  const search = document.querySelector('[data-slot="admin-invite-search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(search, "Newcomer");
    search.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const add = await until(
    () => document.querySelector('[aria-label="Add Eve Newcomer"]'),
    "the result",
  );
  for (const face of all('[data-slot="person-avatar"]'))
    assert.equal(face.closest('[data-slot="person-button"]') === null, true);
  await click(add);
  const chip = await until(
    () => document.querySelector('[data-slot="admin-invite-chip"]'),
    "the chip",
  );
  assert.deepEqual(says(await card(buttons(chip)[0])), [
    "other",
    "Eve Newcomer",
    "Will be invited",
    [],
  ]);
  for (const unmount of [...mounted]) await unmount();

  // The picker, the account menu and the former owners' pile keep pictures.
  const picker = await show(
    h(m.picker.PeoplePicker, {
      label: "Find a person",
      value: "be",
      onValueChange() {},
      options: m.share.colleagueOptions(
        [person("Bea Author")],
        () => null,
        (name) => `Add ${name}`,
      ),
      listLabel: "People",
      status: "",
      autoFocus: true,
      onPick() {},
    }),
  );
  await act(async () => picker.querySelector("input").focus());
  const option = await until(
    () => document.querySelector("[role=option]"),
    "the option",
  );
  assert.equal(buttons(option).length, 0);
  decoration(option, ["Bea Author"], text);

  const menu = await show(
    h(
      m.SidebarProvider,
      null,
      h(m.menu.SessionAccount, {
        session,
        onSettings() {},
        signOutAction: async () => {},
        onSignedOut() {},
      }),
    ),
  );
  assert.equal(buttons(menu).length, 0);
  const trigger = menu.querySelector("button[aria-label]");
  decoration(trigger, ["Dana Example"], (b) => b.getAttribute("aria-label"));

  const handover = await show(
    h(m.handover.HandoverFolderList, {
      folders: [
        {
          id: uuid(),
          name: "Payments",
          formerOwners: [{ displayName: "Jonas Berg" }],
          etag: '"f"',
        },
      ],
    }),
  );
  assert.equal(buttons(handover).length, 0);
  assert.equal(handover.textContent.includes("Jonas Berg"), true);
});
