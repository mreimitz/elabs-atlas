// DG-506 (owner decision 2026-12-01: the Change owner button goes): a new owner is chosen with
// Make owner in a listed person's role menu, a person just added and not saved yet too, and only
// where changing the diagram's owner is offered. The role menu is opened from the keyboard, as a
// person would; it portals to the page's body.
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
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
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

// Each module as a namespace: a part the tree does not have reads as `undefined`, and the test
// fails on its assertion.
const { dialog, people } = (
  await runnerImport("virtual:access-make-owner-test", {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:access-make-owner-test"
            ? "\0access-make-owner-test"
            : null,
        load: (id) =>
          id === "\0access-make-owner-test"
            ? `export * as dialog from "${root}src/managed/access-dialog.tsx";\n` +
              `export * as people from "${root}src/managed/access-people.tsx";`
            : null,
      },
    ],
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const TENANT = "00000000-0000-4000-8000-000000000001";
const OWNER = "00000000-0000-4000-8000-0000000000a2";
const person = (objectId, displayName, subjectId = null, type = "user") => ({
  type,
  tenantId: TENANT,
  objectId,
  displayName,
  subjectId,
});
const BEA = person("00000000-0000-4000-8000-0000000000b1", "Bea Author");
const DANA = person(
  "00000000-0000-4000-8000-0000000000a1",
  "Dana Owner",
  OWNER,
);
const TEAM = person(
  "00000000-0000-4000-8000-0000000000d1",
  "Team",
  null,
  "group",
);
/** A row as the dialog holds it; `saved: false` is a person just added, not shared until Done. */
const row = (principal, saved) => ({
  key: principal.objectId,
  principal,
  role: "reader",
  saved,
  inert: false,
});

/** Every render still mounted: a failed assertion leaves its render (and an open menu) behind. */
const mounted = new Set();

async function render(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(element));
  const shown = {
    host,
    unmount: async () => {
      if (!mounted.delete(shown)) return;
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
  mounted.add(shown);
  return shown;
}

// What a failed test left mounted is taken down, and the page closed, so the run ends with its
// failures instead of waiting on the page's timers.
after(async () => {
  for (const shown of [...mounted]) await shown.unmount();
  window.close();
});

const key = (target, value) =>
  act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: value, bubbles: true }),
    );
  });

/** Opens the row's role menu from the keyboard; its items' texts, and the items themselves. */
async function roleMenu(host) {
  const trigger = host.querySelector("[data-slot=access-role-menu]");
  assert.ok(trigger, "the row has a role menu");
  await key(trigger, "Enter");
  const items = [...document.querySelectorAll("[role=menuitem]")];
  return { texts: items.map((item) => item.textContent.trim()), items };
}

/** The row as the dialog draws it, with Make owner where `makeOwnerOffered` allows it. */
function personRow(listed, offered, onMakeOwner, staged = null) {
  const allowed = dialog.makeOwnerOffered?.({
    offered,
    row: listed,
    ownerSubjectId: OWNER,
    staged,
  });
  return h(
    "ul",
    null,
    h(people.PersonRow, {
      row: listed,
      inPublic: false,
      onRole: () => {},
      onRemove: () => {},
      onMakeOwner: allowed ? onMakeOwner : undefined,
    }),
  );
}

test("DG-506 The owner change has no Change owner… button; with a person staged it says so and offers Keep the current owner", async () => {
  const none = await render(
    h(dialog.ChangeOwner, {
      folderId: "f",
      staged: null,
      onStage: () => {},
    }),
  );
  // A boolean, not the node: a JSDOM node in a failed assertion's `actual` hangs the run.
  assert.equal(
    none.host.querySelector('[aria-label="Change owner…"]') !== null,
    false,
    "no Change owner… button",
  );
  assert.doesNotMatch(none.host.textContent, /Change owner/);
  assert.equal(none.host.querySelectorAll("button").length, 0);
  await none.unmount();

  const staged = await render(
    h(dialog.ChangeOwner, {
      folderId: "f",
      staged: BEA,
      onStage: () => {},
    }),
  );
  const text = staged.host.textContent;
  assert.match(text, /New owner: Bea Author/);
  // One wording for everything staged, as on the rows.
  assert.match(text, /New · not shared until Done/);
  assert.doesNotMatch(text, /Not saved yet/);
  assert.doesNotMatch(text, /Change owner…/);
  assert.deepEqual(
    [...staged.host.querySelectorAll("button")].map((b) =>
      // DG-665: the staged person's face opens their card; it is named, not lettered.
      b.dataset.slot === "person-button"
        ? b.getAttribute("aria-label")
        : b.textContent.trim(),
    ),
    ["Bea Author", "Keep the current owner"],
  );
  await staged.unmount();
});

test("DG-506 A person just added, not saved yet, offers Make owner in their role menu, and choosing it stages them", async () => {
  const picked = [];
  const added = row(BEA, false);
  const shown = await render(personRow(added, true, () => picked.push(BEA)));
  assert.match(shown.host.textContent, /New · not shared until Done/);
  const menu = await roleMenu(shown.host);
  assert.ok(
    menu.texts.includes("Make owner"),
    `menu: ${menu.texts.join(", ")}`,
  );
  assert.ok(menu.texts.includes("Remove access"));
  const make = menu.items.find(
    (item) => item.textContent.trim() === "Make owner",
  );
  await act(async () => make.click());
  assert.deepEqual(picked, [BEA]);
  await shown.unmount();
  // A saved person is offered it as well.
  const saved = await render(personRow(row(BEA, true), true, () => {}));
  assert.ok((await roleMenu(saved.host)).texts.includes("Make owner"));
  await key(document.activeElement ?? document.body, "Escape");
  await saved.unmount();
});

test("DG-506 Make owner is withheld where changing the owner is not offered, and for a group, the owner and the person already staged", async () => {
  assert.equal(typeof dialog.makeOwnerOffered, "function");
  const offeredFor = (listed, offered, staged = null) =>
    dialog.makeOwnerOffered({
      offered,
      row: listed,
      ownerSubjectId: OWNER,
      staged,
    });
  assert.equal(offeredFor(row(BEA, false), true), true);
  assert.equal(offeredFor(row(BEA, false), false), false);
  assert.equal(offeredFor(row(BEA, true), false), false);
  assert.equal(offeredFor(row(TEAM, true), true), false);
  assert.equal(offeredFor(row(DANA, true), true), false);
  assert.equal(offeredFor(row(BEA, false), true, BEA), false);
  // Rendered: without the offer the menu holds the roles and Remove access only.
  const shown = await render(personRow(row(BEA, false), false, () => {}));
  const menu = await roleMenu(shown.host);
  assert.ok(menu.texts.includes("Remove access"));
  assert.equal(menu.texts.includes("Make owner"), false);
  await key(document.activeElement ?? document.body, "Escape");
  await shown.unmount();
});
