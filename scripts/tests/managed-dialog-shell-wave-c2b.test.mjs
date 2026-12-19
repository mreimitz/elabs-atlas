/**
 * DG-188 wave C2b — the publishing, API key, invite and admin dialogs mounted through the
 * dialog shell in a browser DOM (jsdom):
 *
 * - the declared size reaches the open dialog (`data-dialog-size`);
 * - a form dialog focuses its first input;
 * - Invite's search shows a single Cancel, never Close (the one-time secret's single Done is
 *   driven through the real create flow in managed-api-keys-ui.test.mjs);
 * - the import review's footer is Cancel then Import and Cancel reports back;
 * - a dialog opened from a menu item returns focus to the opener it is given
 *   (`onCloseAutoFocus`), which a menu-opened dialog needs because its menu is gone by then;
 * - the action host hands Propose changes' focus back to the menu's trigger when the
 *   request names no `onClosed` (the document File menu), and Suspend, opened from a person's
 *   details panel (DG-507), returns focus to that panel's action, or to the person's row when
 *   the panel is gone.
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
// Radix positions menus with a ResizeObserver, which jsdom does not have.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Dialog } = await import("@elabs-ai/components-ui");

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { InviteDialog } = await load("src/managed/admin/invite-dialog.tsx");
const { ImportReviewBody } = await load("src/managed/import-review.tsx");
const { SubmitProposalDialog } = await load("src/managed/proposals.tsx");
const host = await load("scripts/tests/helpers/managed-action-host-entry.ts");
const settings = await load("scripts/tests/helpers/settings-ui-entry.ts");
const { CSRF, page, respond, scriptedFetch } =
  await import("./helpers/managed-ui-fixtures.mjs");
const { adminUser } = await import("./helpers/settings-ui-shapes.mjs");

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });

async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(element));
  await settle();
  return {
    rerender: async (next) => {
      await act(async () => reactRoot.render(next));
      await settle();
    },
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}
const dialog = () => document.querySelector("[data-dialog-size]");
const footerButtons = () =>
  [...document.querySelectorAll('[data-slot="dialog-footer"] button')].map(
    (button) => button.textContent.trim(),
  );

after(() => window.close());

test("Invite's search dialog says Cancel, not Close, and focuses its search field", async () => {
  const view = await mount(
    h(InviteDialog, {
      open: true,
      onOpenChange() {},
      onInvited() {},
    }),
  );
  try {
    assert.equal(dialog().getAttribute("data-dialog-size"), "md");
    // Cancel, and the primary action (it names how many people it invites; none yet).
    assert.deepEqual(footerButtons(), ["Cancel", "Invite"]);
    assert.equal(
      document.activeElement?.getAttribute("data-slot"),
      "admin-invite-search",
    );
  } finally {
    await view.unmount();
  }
});

test("the import review shows Cancel then Import at the md size; Cancel reports back", async () => {
  let cancelled = 0;
  const view = await mount(
    h(
      Dialog,
      { open: true },
      h(ImportReviewBody, {
        context: {
          scan: { rows: [], files: [] },
          picks: new Map(),
          catalog: [],
          published: { status: "ready", items: [] },
        },
        onPick() {},
        onCancel: () => {
          cancelled += 1;
        },
        onImport() {},
      }),
    ),
  );
  try {
    assert.equal(dialog().getAttribute("data-dialog-size"), "md");
    assert.deepEqual(footerButtons(), ["Cancel", "Import"]);
    await act(async () =>
      document
        .querySelector('[data-slot="dialog-shell-secondary"]')
        .dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
    );
    assert.equal(cancelled, 1);
  } finally {
    await view.unmount();
  }
});

test("Propose changes focuses its note field and, opened from a menu, returns focus to the opener it is given", async () => {
  const opener = document.createElement("button");
  opener.id = "menu-opener";
  document.body.append(opener);
  const props = {
    document: {
      id: "doc-1",
      kind: "diagram",
      lineage: null,
      publishedAs: null,
    },
    head: { id: "rev-1", reviewBasePublicationId: null },
    onOpenChange() {},
    onCloseAutoFocus: (event) => {
      event.preventDefault();
      opener.focus();
    },
  };
  const view = await mount(h(SubmitProposalDialog, { ...props, open: true }));
  try {
    assert.equal(dialog().getAttribute("data-dialog-size"), "md");
    assert.equal(document.activeElement?.id, "managed-proposal-summary");
    assert.deepEqual(footerButtons(), ["Cancel", "Submit"]);
    await view.rerender(h(SubmitProposalDialog, { ...props, open: false }));
    assert.equal(dialog(), null, "closed");
    assert.equal(document.activeElement?.id, "menu-opener");
  } finally {
    await view.unmount();
    opener.remove();
  }
});

const click = (element) =>
  act(async () =>
    element.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    ),
  );
/** Waits until `check` holds (a dialog's exit, a fetch answering), within a second. */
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

test("the action host returns Propose changes' focus to the trigger of the menu it was chosen in", async () => {
  // The document File menu's Propose changes: a request with no `onClosed`, chosen from a
  // menu item that is gone once its menu closes.
  const trigger = document.createElement("button");
  trigger.id = "file-menu-trigger";
  trigger.textContent = "File";
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-labelledby", trigger.id);
  const item = document.createElement("div");
  item.setAttribute("role", "menuitem");
  item.tabIndex = -1;
  item.textContent = "Propose changes…";
  menu.append(item);
  document.body.append(trigger, menu);
  item.focus();
  const view = await mount(h(host.ManagedActionHost));
  try {
    await act(async () =>
      host.openAction({
        kind: "submit",
        document: {
          id: "doc-1",
          kind: "diagram",
          lineage: null,
          publishedAs: null,
        },
        head: { id: "rev-1", reviewBasePublicationId: null },
      }),
    );
    menu.remove();
    await settle();
    assert.equal(document.activeElement?.id, "managed-proposal-summary");
    await click(document.querySelector('[data-slot="dialog-shell-secondary"]'));
    await until(() => dialog() === null, "the dialog to close");
    // Radix hands focus on once the closed dialog has unmounted, a task later.
    await settle();
    assert.equal(document.activeElement?.id, "file-menu-trigger");
  } finally {
    host.closeAction();
    await view.unmount();
    trigger.remove();
  }
});

test("Suspend, chosen in a person's details panel, returns focus to that Suspend button", async () => {
  const person = adminUser({ displayName: "Priya Raman" });
  const scripted = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/admin/users?limit=50&status=all": () =>
      respond(200, page([person])),
    "GET /api/v1/admin/orphaned-folders?limit=50": () => respond(200, page([])),
    [`GET /api/v1/admin/users/${person.id}`]: () =>
      respond(200, person, { ETag: '"user-7"' }),
    [`POST /api/v1/admin/users/${person.id}/suspension`]: () =>
      respond(
        200,
        { ...person, status: "suspended", suspendedAt: "2026-10-24T10:00:00Z" },
        { ETag: '"user-8"' },
      ),
  });
  settings.configureManaged({
    client: settings.createManagedClient(scripted.fetcher),
  });
  const view = await mount(
    h(settings.AdminUsersTab, { selfId: null, paused: false }),
  );
  const opener = () =>
    document.querySelector('[data-slot="admin-user"] [data-user-open]');
  const suspend = () =>
    document.querySelector(
      '[data-slot="admin-user-panel"] [data-user-action="suspend"]',
    );
  try {
    await until(() => opener() !== null, "the person's row");
    await click(opener());
    await until(() => suspend() !== null, "the details panel");
    // A pointer click focuses the button in a browser; jsdom needs it said.
    suspend().focus();
    await click(suspend());
    await until(
      () => document.querySelector('[data-slot="admin-suspend"]') !== null,
      "the Suspend dialog",
    );
    assert.notEqual(
      document.activeElement,
      suspend(),
      "focus is in the dialog",
    );
    await click(document.querySelector('[data-slot="dialog-shell-secondary"]'));
    await until(
      () => document.querySelector('[data-slot="admin-suspend"]') === null,
      "the Suspend dialog to close",
    );
    await settle();
    assert.equal(document.activeElement, suspend());
    // Once suspended, Suspend… has become Reactivate…: focus goes to the person's row instead.
    await click(suspend());
    await until(
      () => document.querySelector('[data-slot="admin-suspend"] input'),
      "the Suspend dialog again",
    );
    await act(async () => {
      const input = document.querySelector('[data-slot="admin-suspend"] input');
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(input, "Left the team");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await until(
      () =>
        // Busy (the fresh read) is announced, not disabled (DG-614).
        !document
          .querySelector('[data-slot="dialog-shell-primary"]')
          ?.matches(":disabled, [aria-busy]"),
      "the fresh read",
    );
    await click(document.querySelector('[data-slot="dialog-shell-primary"]'));
    await until(
      () => document.querySelector('[data-slot="admin-suspend"]') === null,
      "the Suspend dialog to close after suspending",
    );
    await settle();
    assert.equal(suspend(), null);
    assert.ok(
      document.querySelector(
        '[data-slot="admin-user-panel"] [data-user-action="reactivate"]',
      ),
    );
    assert.equal(document.activeElement, opener());
  } finally {
    await view.unmount();
  }
});
