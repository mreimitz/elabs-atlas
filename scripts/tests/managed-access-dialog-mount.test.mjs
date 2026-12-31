// DG-506: the Access dialog mounted as a person opens it, with the gate's session and a scripted
// server. Lead reading 4 (Public, Catalog and Design unchanged): there an editing manager keeps
// the "Find the new owner by name" field, and no row offers Make owner, since adding someone to
// make them owner would grant them the whole folder first. Elsewhere Make owner in a row's role
// menu stages the new owner. DG-511: in every area the corner Close stays until a new owner is
// staged (through the search or a row's menu); while one is staged the dialog hides it.
// DG-512: there a person who reaches the diagram through a folder above may be made owner from
// their inherited row too, which offers nothing else and writes no grant.
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import {
  SUBJECT,
  OTHER,
  documentBody,
  folder,
  managedSession,
  page,
  respond,
} from "./helpers/managed-ui-fixtures.mjs";
import { grant } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
// Every DOM class Node lacks (the role menus' select checks `HTMLFormElement`, the portals
// make a `DocumentFragment`).
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.MutationObserver = window.MutationObserver;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.localStorage = window.localStorage;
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

// One module graph: the dialog, the store whose client it uses and the gate's session context.
const { dialog, store, gate, client, assets, toast } = (
  await runnerImport("virtual:access-dialog-mount-test", {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:access-dialog-mount-test"
            ? "\0access-dialog-mount-test"
            : null,
        load: (id) =>
          id === "\0access-dialog-mount-test"
            ? [
                `export * as dialog from "${root}src/managed/access-dialog.tsx";`,
                `export * as store from "${root}src/managed/store.ts";`,
                `export * as gate from "${root}src/shell/sign-in-screen.tsx";`,
                `export * as client from "${root}src/managed/client.ts";`,
                `export * as assets from "${root}src/managed/asset-access.ts";`,
                `export { toast } from "@elabs-ai/components-ui";`,
              ].join("\n")
            : null,
      },
    ],
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const ETAG = '"etag-1"';
const me = grant(
  { role: "folder-owner" },
  { displayName: "Dana Example", subjectId: SUBJECT },
);
const bea = grant({ role: "reader" }, { displayName: "Bea Author" });

/**
 * The server: each folder, its grants (one ETag, as `loadSharing` checks), the documents, and
 * any further answers by the start of their request (`GET /api/v1/folders/…/principals?`).
 */
function server(entries, documents, byPrefix = {}) {
  const table = {};
  for (const { folder: f, grants, inherited } of entries) {
    table[`GET /api/v1/folders/${f.id}`] = () =>
      respond(200, f, { ETag: ETAG });
    // DG-506: a server from DG-506 on also says who reaches the folder from above.
    table[`GET /api/v1/folders/${f.id}/grants`] = () =>
      respond(
        200,
        { ...page(grants), ...(inherited ? { inherited } : {}) },
        { ETag: ETAG },
      );
  }
  for (const d of documents) {
    table[`GET /api/v1/documents/${d.id}`] = () =>
      respond(200, d, { ETag: '"doc-etag"' });
    table[`GET /api/v1/documents/${d.id}/owner`] = () =>
      respond(
        200,
        { documentId: d.id, ownerId: d.ownerId },
        { ETag: '"owner-etag"' },
      );
  }
  const unexpected = [];
  const fetcher = async (input, init = {}) => {
    const key = `${init.method ?? "GET"} ${input}`;
    if (table[key]) return table[key]();
    for (const [prefix, answer] of Object.entries(byPrefix))
      if (key.startsWith(prefix)) return answer(key);
    unexpected.push(key);
    return respond(404, { code: "not-found", error: "Not found." });
  };
  return { fetcher, unexpected };
}

const session = managedSession({
  "folder.manage": { allowed: true, reason: "allowed" },
  "document.owner.manage": { allowed: true, reason: "allowed" },
});

/** Every render still mounted: a failed assertion leaves its render (and its portal) behind. */
const mounted = new Set();
afterEach(async () => {
  for (const shown of [...mounted]) await shown.unmount();
  assets.configureAssetAccess(null);
});
after(() => window.close());

async function open(fetcher, document, onOpenChange = () => {}, access) {
  store.configureManaged({ client: client.createManagedClient(fetcher) });
  // DG-301: no grants of its own unless given; the folder's list is what is edited.
  assets.configureAssetAccess(
    access ?? { getAccess: () => Promise.reject(new Error("refused")) },
  );
  const host = window.document.createElement("div");
  window.document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(
        gate.GateSessionProvider,
        { value: session },
        h(dialog.AccessDialog, {
          target: { kind: "document", document },
          onOpenChange,
        }),
      ),
    ),
  );
  const shown = {
    unmount: async () => {
      if (!mounted.delete(shown)) return;
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
  mounted.add(shown);
  // The reads settle: the list of people is drawn.
  for (let tick = 0; tick < 50; tick += 1) {
    if (window.document.querySelector("[data-slot=access-role-menu]")) break;
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  const content = window.document.querySelector("[data-slot=managed-access]");
  assert.ok(content, "the Access dialog is open");
  return content;
}

const key = (target, value) =>
  act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: value, bubbles: true }),
    );
  });

/** Opens a row's role menu from the keyboard; its items' texts, and the items themselves. */
async function roleMenu(trigger) {
  await key(trigger, "Enter");
  const items = [...window.document.querySelectorAll("[role=menuitem]")];
  return { texts: items.map((item) => item.textContent.trim()), items };
}

const hidesCornerClose = (content) =>
  content.className.split(/\s+/).includes(dialog.NO_CORNER_CLOSE);

/** Types into a field as a person does (React reads the native value setter's change). */
async function type(input, text) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

/** Waits (past the search's pause) until `find` returns something. */
async function waitFor(find) {
  for (let tick = 0; tick < 100; tick += 1) {
    const found = find();
    if (found) return found;
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
  return find();
}

test("DG-506 In Public an editing manager hands a diagram over through the owner search, and no row offers Make owner", async () => {
  const publicRoot = folder({
    name: "Public",
    slot: "public-root",
    ownerIds: [OTHER],
  });
  const area = folder({
    name: "Assets",
    parentId: publicRoot.id,
    slot: "public-assets",
    ownerIds: [OTHER],
  });
  const team = folder({
    name: "Team",
    parentId: area.id,
    ownerIds: [SUBJECT],
  });
  const coOwner = grant(
    { role: "folder-owner" },
    { displayName: "Bea Author" },
  );
  const doc = documentBody({ folderId: team.id, ownerId: OTHER });
  const carl = grant({}, { displayName: "Carl Colleague" }).principal;
  const { fetcher } = server(
    [
      { folder: publicRoot, grants: [] },
      { folder: area, grants: [] },
      { folder: team, grants: [me, coOwner] },
    ],
    [doc],
    {
      [`GET /api/v1/folders/${team.id}/principals?`]: () =>
        respond(200, page([carl])),
    },
  );
  const content = await open(fetcher, doc);
  const triggers = [
    ...content.querySelectorAll("[data-slot=access-role-menu]"),
  ];
  assert.ok(triggers.length > 0, "the Co-owners can be edited");
  // The owner search is there, as before DG-506: no Co-owner grant on the way.
  assert.equal(
    content.querySelector("[data-slot=owner-search]") !== null,
    true,
    "the owner search field is shown",
  );
  assert.match(content.textContent, /Find the new owner by name/);
  // DG-511: the search alone is not a choice; the corner Close stays until someone is staged.
  assert.equal(hidesCornerClose(content), false, content.className);
  // One entry per screen: no row's role menu offers Make owner.
  for (const trigger of triggers) {
    const menu = await roleMenu(trigger);
    assert.ok(
      menu.texts.includes("Remove access"),
      `the role menu opened: ${menu.texts.join(", ")}`,
    );
    assert.equal(
      menu.texts.includes("Make owner"),
      false,
      `menu: ${menu.texts.join(", ")}`,
    );
    await key(window.document.activeElement ?? window.document.body, "Escape");
  }
  // Choosing a person from the search stages them, and then Cancel is the one way out.
  await type(content.querySelector("[data-slot=owner-search]"), "Carl");
  const option = await waitFor(() =>
    [
      ...window.document.querySelectorAll("[data-slot=share-search-result]"),
    ].find((item) => item.textContent.includes("Carl Colleague")),
  );
  assert.ok(option, "the search offers Carl Colleague");
  await act(async () => option.click());
  const staged = window.document.querySelector("[data-slot=managed-access]");
  assert.match(staged.textContent, /New owner: Carl Colleague/);
  assert.equal(hidesCornerClose(staged), true, staged.className);
});

test("DG-506 Outside Public, Make owner in a row's menu stages the owner and the dialog hides its corner Close", async () => {
  const division = folder({ name: "Division", ownerIds: [] });
  const team = folder({
    name: "Team",
    parentId: division.id,
    accessMode: "restricted",
    ownerIds: [SUBJECT],
  });
  const doc = documentBody({ folderId: team.id, ownerId: OTHER });
  const { fetcher } = server(
    [
      { folder: division, grants: [] },
      { folder: team, grants: [me, bea] },
    ],
    [doc],
  );
  const content = await open(fetcher, doc);
  assert.equal(dialog.NO_CORNER_CLOSE, "[&>[data-slot=dialog-close]]:hidden");
  // The list can be edited: no owner search, and the corner Close stays until one is staged.
  assert.equal(
    content.querySelector("[data-slot=owner-search]") !== null,
    false,
    "no owner search where the list can be edited",
  );
  assert.equal(hidesCornerClose(content), false, content.className);
  const row = [...content.querySelectorAll("[data-slot=access-role-menu]")]
    .map((trigger) => ({ trigger, li: trigger.closest("li") }))
    .find(({ li }) => li?.textContent.includes("Bea Author"));
  assert.ok(row, "Bea Author is listed with a role menu");
  const menu = await roleMenu(row.trigger);
  const make = menu.items.find(
    (item) => item.textContent.trim() === "Make owner",
  );
  assert.ok(make, `menu: ${menu.texts.join(", ")}`);
  await act(async () => make.click());
  const staged = window.document.querySelector("[data-slot=managed-access]");
  assert.match(staged.textContent, /New owner: Bea Author/);
  assert.equal(hidesCornerClose(staged), true, staged.className);
});

test("DG-512 Outside Public, an inherited person's row offers Make owner alone and staging writes nothing", async () => {
  const division = folder({ name: "Division", ownerIds: [] });
  const team = folder({
    name: "Team",
    parentId: division.id,
    ownerIds: [SUBJECT],
  });
  const doc = documentBody({ folderId: team.id, ownerId: OTHER });
  const through = { folderId: division.id, name: "Division" };
  const carl = grant(
    { role: "contributor" },
    { displayName: "Carl Colleague" },
  ).principal;
  const designers = grant(
    {},
    { type: "group", displayName: "Design Team", subjectId: null },
  ).principal;
  const { fetcher, unexpected } = server(
    [
      { folder: division, grants: [] },
      {
        folder: team,
        grants: [me, bea],
        inherited: [
          { principal: carl, role: "contributor", through },
          { principal: designers, role: "reader", through },
        ],
      },
    ],
    [doc],
  );
  const content = await open(fetcher, doc);
  const inheritedRow = (name) =>
    [...content.querySelectorAll("[data-slot=managed-grant-inherited]")].find(
      (li) => li.textContent.includes(name),
    );
  assert.ok(inheritedRow("Carl Colleague"), "Carl is listed through Division");
  assert.ok(
    inheritedRow("Design Team"),
    "the group is listed through Division",
  );
  // A group never becomes owner: its row keeps its role as plain text.
  assert.equal(
    inheritedRow("Design Team").querySelector(
      "[data-slot=access-inherited-menu]",
    ),
    null,
    "no menu on the group's inherited row",
  );
  const trigger = inheritedRow("Carl Colleague").querySelector(
    "[data-slot=access-inherited-menu]",
  );
  assert.ok(trigger, "Carl's inherited row has a role menu");
  assert.match(trigger.getAttribute("aria-label"), /Contributor/);
  // Make owner alone: the inherited row is never removed or re-roled from here.
  const menu = await roleMenu(trigger);
  assert.deepEqual(menu.texts, ["Make owner"]);
  await act(async () => menu.items[0].click());
  const staged = window.document.querySelector("[data-slot=managed-access]");
  assert.match(staged.textContent, /New owner: Carl Colleague/);
  assert.equal(hidesCornerClose(staged), true, staged.className);
  // Staged, not offered again; and nothing was written to stage it.
  assert.equal(
    inheritedRow("Carl Colleague").querySelector(
      "[data-slot=access-inherited-menu]",
    ),
    null,
    "the staged person's row no longer offers Make owner",
  );
  assert.deepEqual(
    unexpected.filter((request) => !request.startsWith("GET ")),
    [],
  );
});

/** DG-591: a table of the library with the owner's download switch; `write` answers the save. */
async function switchCase(write) {
  const team = folder({ name: "Team", ownerIds: [SUBJECT] });
  const doc = documentBody({ folderId: team.id, kind: "table" });
  const writes = [];
  let allowed = true;
  const setting = `/api/v1/documents/${doc.id}/download-setting`;
  const answer = (tag) =>
    respond(
      200,
      {
        documentId: doc.id,
        downloadAllowed: allowed,
        mayDownload: true,
        mayChange: true,
      },
      { ETag: tag },
    );
  const { fetcher } = server([{ folder: team, grants: [me, bea] }], [doc], {
    [`GET ${setting}`]: () => answer('"s1"'),
    "GET /api/auth/csrf": () => respond(200, { token: "t".repeat(40) }),
  });
  const closed = [];
  const content = await open(
    async (input, init = {}) => {
      if (input !== setting || init.method !== "PUT")
        return fetcher(input, init);
      writes.push({
        body: JSON.parse(init.body),
        ifMatch: new Headers(init.headers).get("If-Match"),
      });
      if (write === "clash")
        return respond(412, { code: "version-conflict", error: "Changed." });
      allowed = false;
      return answer('"s2"');
    },
    doc,
    (next) => closed.push(next),
  );
  const toggle = await waitFor(() =>
    content.querySelector("[data-slot=download-setting] [role=switch]"),
  );
  assert.ok(toggle, "the download switch is shown");
  await act(async () => toggle.click());
  assert.equal(writes.length, 0, "nothing is written before Done");
  const doneButton = [...window.document.querySelectorAll("button")].find(
    (button) => button.textContent.trim() === "Done",
  );
  assert.ok(doneButton, "Done is offered");
  await act(async () => doneButton.click());
  await waitFor(() => writes.length > 0);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return { writes, closed };
}

test("DG-591 Done writes the staged download switch under its tag, then closes", async () => {
  const { writes, closed } = await switchCase("ok");
  assert.deepEqual(writes, [
    { body: { downloadAllowed: false }, ifMatch: '"s1"' },
  ]);
  assert.deepEqual(closed, [false]);
});

test("DG-591 A switch changed meanwhile keeps the window open and says so", async () => {
  const { writes, closed } = await switchCase("clash");
  assert.equal(writes.length, 1);
  assert.deepEqual(closed, []);
  assert.match(
    window.document.querySelector("[data-slot=managed-access]").textContent,
    /Someone changed the sharing meanwhile, so nothing was saved/,
  );
});

/**
 * DG-591: a table with its own people list and the download switch, which share one version on
 * the server, and the writes it saw with the tag each sent. `asset: false`: the folder's list is
 * what is edited instead. `lateOther`: someone else changes the version after the people list was
 * read and before the switch is.
 */
async function sharedCase({ asset = true, lateOther = false } = {}) {
  const team = folder({ name: "Team", ownerIds: [SUBJECT] });
  const doc = documentBody({
    folderId: team.id,
    kind: "table",
    ownerId: OTHER,
  });
  const state = { version: 1, allowed: true, failAccessOnce: false };
  const tag = () => `"v${state.version}"`;
  const log = [];
  const closed = [];
  let listRead;
  const list = new Promise((resolve) => (listRead = resolve));
  const setting = `/api/v1/documents/${doc.id}/download-setting`;
  const answer = () =>
    respond(
      200,
      {
        documentId: doc.id,
        downloadAllowed: state.allowed,
        mayDownload: true,
        mayChange: true,
      },
      { ETag: tag() },
    );
  const { fetcher } = server([{ folder: team, grants: [me, bea] }], [doc], {
    "GET /api/auth/csrf": () => respond(200, { token: "t".repeat(40) }),
  });
  const content = await open(
    async (input, init = {}) => {
      const method = init.method ?? "GET";
      const ifMatch = new Headers(init.headers).get("If-Match");
      if (input === setting) {
        if (method === "GET") {
          if (lateOther) await list;
          return answer();
        }
        log.push(["switch", ifMatch]);
        if (ifMatch !== tag())
          return respond(412, { code: "version-conflict", error: "Changed." });
        state.version += 1;
        state.allowed = JSON.parse(init.body).downloadAllowed;
        return answer();
      }
      if (method === "POST" && input.endsWith("/grants/preview"))
        return respond(200, { locksOutDiagramUsers: false });
      if (method === "PUT" && input.endsWith("/grants")) {
        log.push(["grants"]);
        return respond(200, team, { ETag: ETAG });
      }
      if (method === "PUT" && input.endsWith("/owner")) {
        log.push(["owner"]);
        return respond(200, doc, { ETag: '"doc-etag-2"' });
      }
      return fetcher(input, init);
    },
    doc,
    (next) => closed.push(next),
    asset
      ? {
          getAccess: async () => {
            const etag = tag();
            if (lateOther) {
              state.version += 1;
              lateOther = false;
              listRead();
            }
            return { grants: [me, bea], etag };
          },
          setAccess: async (_id, _rows, etag) => {
            log.push(["access", etag]);
            if (state.failAccessOnce) {
              state.failAccessOnce = false;
              throw new client.ManagedApiError(
                503,
                "service-unavailable",
                "Down for a moment.",
              );
            }
            if (etag !== tag())
              throw new client.ManagedApiError(
                412,
                "precondition-failed",
                "Someone else changed the people.",
              );
            state.version += 1;
            return { grants: [me, bea], etag: tag() };
          },
          unreadableParts: async () => [],
        }
      : undefined,
  );
  const dialogNow = () =>
    window.document.querySelector("[data-slot=managed-access]");
  const toggle = () =>
    dialogNow().querySelector("[data-slot=download-setting] [role=switch]");
  assert.ok(await waitFor(toggle), "the download switch is shown");
  const beaMenu = () =>
    roleMenu(
      [...content.querySelectorAll("[data-slot=access-role-menu]")].find(
        (trigger) => trigger.closest("li")?.textContent.includes("Bea Author"),
      ),
    );
  const choose = async (pattern) => {
    await beaMenu();
    const items = [...window.document.querySelectorAll("[role^=menuitem]")];
    const item = items.find((i) => pattern.test(i.textContent.trim()));
    assert.ok(item, items.map((i) => i.textContent.trim()).join(", "));
    await act(async () => item.click());
  };
  const press = async (label) => {
    const found = [...window.document.querySelectorAll("button")].find(
      (button) => button.textContent.trim() === label,
    );
    assert.ok(found, `the ${label} button is shown`);
    await act(async () => found.click());
    await act(() => new Promise((resolve) => setTimeout(resolve, 40)));
  };
  return {
    state,
    log,
    closed,
    pressDone: () => press("Done"),
    reload: async () => {
      await press("Reload");
      assert.ok(await waitFor(toggle), "the switch is shown again");
    },
    text: () => dialogNow().textContent,
    switchOff: () => act(async () => toggle().click()),
    switchChecked: () => toggle().getAttribute("aria-checked"),
    upgradeBea: () => choose(/^Contributor/),
    makeBeaOwner: () => choose(/^Make owner$/),
  };
}

test("DG-591 One Done saves the switch, then the people list under the new version", async () => {
  const shown = await sharedCase();
  const said = [];
  const { success, error } = toast;
  toast.success = (text) => said.push(["success", text]);
  toast.error = (text) => said.push(["error", text]);
  try {
    await shown.upgradeBea();
    await shown.switchOff();
    await shown.pressDone();
  } finally {
    Object.assign(toast, { success, error });
  }
  assert.deepEqual(shown.log, [
    ["switch", '"v1"'],
    ["access", '"v2"'],
  ]);
  assert.equal(shown.state.allowed, false);
  assert.deepEqual(shown.closed, [false]);
  assert.deepEqual(said, [
    ["success", "Downloads not allowed."],
    ["success", "1 role changed"],
  ]);
});

test("DG-591 A switch refused because of someone else's change writes nothing else", async () => {
  const shown = await sharedCase();
  await shown.upgradeBea();
  await shown.switchOff();
  shown.state.version += 1;
  await shown.pressDone();
  assert.deepEqual(shown.log, [["switch", '"v1"']]);
  assert.equal(shown.state.allowed, true);
  assert.deepEqual(shown.closed, []);
  assert.match(shown.text(), /nothing was saved/);
});

test("DG-591 A people list someone else changed still clashes after the switch is saved", async () => {
  const shown = await sharedCase({ lateOther: true });
  await shown.upgradeBea();
  await shown.switchOff();
  await shown.pressDone();
  assert.deepEqual(shown.log, [
    ["switch", '"v2"'],
    ["access", '"v1"'],
  ]);
  assert.deepEqual(shown.closed, []);
  assert.match(shown.text(), /Someone else changed|changed/);
});

test("DG-591 A people save that fails once succeeds at the next Done, with the switch already saved", async () => {
  const shown = await sharedCase();
  await shown.upgradeBea();
  await shown.switchOff();
  shown.state.failAccessOnce = true;
  await shown.pressDone();
  assert.deepEqual(shown.closed, []);
  await shown.pressDone();
  assert.deepEqual(shown.log, [
    ["switch", '"v1"'],
    ["access", '"v2"'],
    ["access", '"v2"'],
  ]);
  assert.deepEqual(shown.closed, [false]);
});

test("DG-591 With a new owner the switch is written first, then the list, then the owner", async () => {
  const shown = await sharedCase();
  await shown.makeBeaOwner();
  await shown.upgradeBea();
  await shown.switchOff();
  await shown.pressDone();
  assert.deepEqual(
    shown.log.map(([what]) => what),
    ["switch", "access", "owner"],
  );
});

test("DG-591 A new owner alone: the switch is still written first", async () => {
  const shown = await sharedCase();
  await shown.makeBeaOwner();
  await shown.switchOff();
  await shown.pressDone();
  assert.deepEqual(
    shown.log.map(([what]) => what),
    ["switch", "owner"],
  );
});

test("DG-591 With the folder's list, the switch is written before the list and the owner", async () => {
  const shown = await sharedCase({ asset: false });
  await shown.makeBeaOwner();
  await shown.upgradeBea();
  await shown.switchOff();
  await shown.pressDone();
  assert.deepEqual(
    shown.log.map(([what]) => what),
    ["switch", "grants", "owner"],
  );
});

test("DG-591 With the folder's list, a refused switch writes neither list nor owner", async () => {
  const shown = await sharedCase({ asset: false });
  await shown.makeBeaOwner();
  await shown.upgradeBea();
  await shown.switchOff();
  shown.state.version += 1;
  await shown.pressDone();
  assert.deepEqual(
    shown.log.map(([what]) => what),
    ["switch"],
  );
  assert.deepEqual(shown.closed, []);
});

test("DG-591 Reload reads the switch again, so the next Done does not clash", async () => {
  const shown = await sharedCase();
  await shown.upgradeBea();
  shown.state.version += 1;
  await shown.pressDone();
  await shown.reload();
  await shown.switchOff();
  await shown.pressDone();
  assert.deepEqual(shown.log, [
    ["access", '"v1"'],
    ["switch", '"v2"'],
  ]);
  assert.equal(shown.state.allowed, false);
  assert.deepEqual(shown.closed, [false]);
});

test("DG-591 Reload drops a staged download choice, and the next Done does not write it", async () => {
  const shown = await sharedCase();
  await shown.upgradeBea();
  shown.state.version += 1;
  await shown.pressDone();
  await shown.switchOff();
  assert.equal(shown.switchChecked(), "false");
  await shown.reload();
  assert.equal(shown.switchChecked(), "true");
  await shown.upgradeBea();
  await shown.pressDone();
  assert.deepEqual(shown.log, [
    ["access", '"v1"'],
    ["access", '"v2"'],
  ]);
  assert.equal(shown.state.allowed, true);
  assert.deepEqual(shown.closed, [false]);
});
