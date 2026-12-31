/**
 * DG-608 (C2) on DG-611's dialog: "New design system" is one dialog wherever it is offered. From a
 * system's own page (`copyFrom`) it starts at a copy of that system and sends the copy body;
 * elsewhere, or for a page's system that cannot be copied, it starts empty; a name another
 * design uses shows under the field: the dialog stays open, nothing navigates and nothing else
 * is sent. That the server creates nothing for a taken copy name is the DB proof in
 * `scripts/integration/managed-design-starts.test.mjs` (S4, `asNew` named "corporate": 409).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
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
for (const name of ["HTMLElement", "Element", "Node", "Event", "KeyboardEvent"])
  globalThis[name] = window[name];
for (const name of [
  "CustomEvent",
  "MouseEvent",
  "FocusEvent",
  "InputEvent",
  "PointerEvent",
  "MutationObserver",
])
  if (window[name]) globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
window.HTMLElement.prototype.scrollIntoView ??= () => {};
window.HTMLElement.prototype.hasPointerCapture ??= () => false;

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/new-system-dialog-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const SYSTEM = "11111111-1111-4111-8111-111111111111";
const OTHER = "44444444-4444-4444-8444-444444444444";
const UNPUBLISHED = "55555555-5555-4555-8555-555555555555";
const DRAFT = "22222222-2222-4222-8222-222222222222";
const draft = {
  id: DRAFT,
  documentId: DRAFT,
  authorId: "33333333-3333-4333-8333-333333333333",
  lineage: null,
  kind: "design-package",
  basePublicationId: null,
  sourceVersion: null,
  currentVersion: null,
  packageDraftId: null,
};
const SYSTEMS = [
  { id: "base", label: "Base", official: true, publicationId: "p-base" },
  { id: OTHER, label: "Harbour", official: true, publicationId: "p-other" },
  { id: SYSTEM, label: "Corporate", official: true, publicationId: "p-1" },
  { id: UNPUBLISHED, label: "Sketch", official: false, publicationId: null },
];
const TAKEN =
  "Another theme package already uses the name acme. Choose another name.";
const design = { name: "acme", label: "Acme" };

/** Opens the dialog with a client that records each body and answers `answer(body)`. */
async function openDialog({ copyFrom, answer }) {
  const sent = [];
  let closed = 0;
  ui.configureManaged({
    client: {
      getDesignSystems: async () => ({ systems: SYSTEMS }),
      createDesignDraft: async (body) => {
        sent.push(body);
        return answer(body);
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () => {
    tree.render(
      h(ui.NewSystemDialog, {
        open: true,
        onClose: () => {
          closed += 1;
        },
        copyFrom,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return {
    sent,
    closed: () => closed,
    checked: () =>
      document
        .querySelector('[data-start-choice] [role=radio][aria-checked="true"]')
        ?.closest("[data-start-choice]")
        ?.getAttribute("data-start-choice") ?? null,
    copyShown: () =>
      document.querySelector('[data-slot="new-system-copy-of"]')?.textContent ??
      null,
    async type(text) {
      const input = document.querySelector('[data-slot="new-system-name"]');
      assert.ok(input, "the name field is drawn");
      const setValue = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      await act(async () => {
        setValue.call(input, text);
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    },
    async start() {
      const button = document.querySelector('[data-slot="new-system-start"]');
      assert.ok(button, "the dialog's start button is drawn");
      await act(async () => {
        button.closest("form").requestSubmit();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    },
    async close() {
      await act(async () => tree.unmount());
      host.remove();
    },
  };
}

test("DG-608: from a system's page the dialog starts at a copy of that system and sends the copy", async () => {
  const dialog = await openDialog({ copyFrom: SYSTEM, answer: () => draft });
  assert.equal(dialog.checked(), "copy");
  assert.match(dialog.copyShown() ?? "", /Corporate/);
  await dialog.type("Acme");
  await dialog.start();
  assert.deepEqual(dialog.sent, [{ packageId: SYSTEM, asNew: design }]);
  assert.equal(dialog.closed(), 1, "it closes on success");
  await dialog.close();
});

test("DG-608: elsewhere, or for a system that cannot be copied, the dialog starts empty", async () => {
  for (const copyFrom of [null, UNPUBLISHED, "base"]) {
    const dialog = await openDialog({ copyFrom, answer: () => draft });
    assert.equal(dialog.checked(), "empty", String(copyFrom));
    assert.equal(dialog.copyShown(), null, String(copyFrom));
    await dialog.type("Acme");
    await dialog.start();
    assert.deepEqual(dialog.sent, [{ newPackage: design }], String(copyFrom));
    await dialog.close();
  }
});

test("DG-608: a copy under a used name shows the refusal under the field and starts nothing", async () => {
  const dialog = await openDialog({
    copyFrom: SYSTEM,
    answer: () => {
      throw new ui.ManagedApiError(409, "conflict", TAKEN, "req-1");
    },
  });
  const before = window.location.hash;
  await dialog.type("Acme");
  await dialog.start();
  assert.deepEqual(dialog.sent, [{ packageId: SYSTEM, asNew: design }]);
  const refused = document.querySelector('[data-slot="new-system-refused"]');
  assert.ok(refused, "the refusal shows under the name field");
  assert.match(refused.textContent, /Choose another name\./);
  assert.equal(dialog.closed(), 0, "the dialog stays open");
  assert.equal(window.location.hash, before, "nothing opens");
  await dialog.close();
});

const ME = "66666666-6666-4666-8666-666666666666";
const MINE = "77777777-7777-4777-8777-777777777777";
const THEIRS = "88888888-8888-4888-8888-888888888888";
const SESSION = { subject: { id: ME }, capabilities: {} };
const folder = (id, name, ownerIds) => ({
  id,
  parentId: null,
  name,
  accessMode: "restricted",
  ownerIds,
  policyRevision: "1",
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The dialog opened on folder `at` by a signed-in person who owns MINE and not THEIRS; records
 * every folder request and draws the toasts.
 */
async function openInFolder({ at, counts, refuseSet }) {
  const calls = [];
  ui.configureManaged({
    client: {
      getDesignSystems: async () => ({ systems: SYSTEMS }),
      createDesignDraft: async (body) => {
        calls.push(["create", body]);
        return draft;
      },
      getFolderDesignSystem: async (folderId, _signal, withCounts) => {
        calls.push(["read", folderId, withCounts]);
        return { own: null, nearest: null, counts };
      },
      setFolderDesignSystem: async (folderId, packageId) => {
        calls.push(["set", folderId, packageId]);
        if (refuseSet) throw refuseSet;
        return { own: null, nearest: null };
      },
    },
  });
  ui.managedNavStore.set({
    index: {
      status: "ready",
      error: null,
      folders: [folder(MINE, "Mine", [ME]), folder(THEIRS, "Theirs", [DRAFT])],
    },
  });
  ui.explorerActions.setFolder(at);
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () => {
    tree.render(
      h(
        ui.GateSessionProvider,
        { value: SESSION },
        h(ui.Toaster),
        h(ui.NewSystemDialog, { open: true, onClose: () => {} }),
      ),
    );
    await tick();
  });
  const box = () => document.getElementById("new-system-use");
  return {
    calls,
    of: (kind) => calls.filter(([name]) => name === kind),
    box,
    text: () => document.querySelector('[role="dialog"]')?.textContent ?? "",
    async tick() {
      assert.ok(box(), "the tick box is offered");
      await act(async () => {
        box().click();
        await tick();
      });
    },
    async where(name) {
      const trigger = document.querySelector('[data-slot="new-system-where"]');
      const press = (target, key) =>
        target.dispatchEvent(
          new window.KeyboardEvent("keydown", { key, bubbles: true }),
        );
      await act(async () => {
        press(trigger, "ArrowDown");
        await tick();
      });
      const option = [...document.querySelectorAll('[role="option"]')].find(
        (item) => item.textContent.includes(name),
      );
      assert.ok(option, `${name} is a choice of Where`);
      await act(async () => {
        option.focus();
        press(option, "Enter");
        await tick();
      });
    },
    async create() {
      const input = document.querySelector('[data-slot="new-system-name"]');
      const setValue = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      await act(async () => {
        setValue.call(input, "Acme");
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      await act(async () => {
        input.closest("form").requestSubmit();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    },
    async close() {
      await act(async () => {
        ui.toast.dismiss();
        tree.unmount();
      });
      host.remove();
    },
  };
}

test("DG-611: ticked, the new system is set on its folder; unticked, nothing is set or counted", async () => {
  for (const ticked of [false, true]) {
    const dialog = await openInFolder({
      at: MINE,
      counts: { follow: 3, own: 1, complete: true },
    });
    if (ticked) await dialog.tick();
    await dialog.create();
    assert.deepEqual(dialog.of("create"), [
      ["create", { newPackage: design, folderId: MINE }],
    ]);
    assert.deepEqual(dialog.of("set"), ticked ? [["set", MINE, DRAFT]] : []);
    assert.deepEqual(dialog.of("read"), ticked ? [["read", MINE, true]] : []);
    await dialog.close();
  }
});

test("DG-611: the count line shows the folder's counts, and says At least for a partial one", async (t) => {
  for (const [complete, line] of [
    [true, "3 assets in this folder will follow it. The folder uses it"],
    [false, "At least 3 assets in this folder will follow it. The folder"],
  ]) {
    const dialog = await openInFolder({
      at: MINE,
      counts: { follow: 3, own: 1, complete },
    });
    // Closed even when an assertion fails, so no open dialog reaches the next test.
    t.after(() => dialog.close());
    assert.doesNotMatch(dialog.text(), /will follow it/);
    await dialog.tick();
    assert.ok(dialog.text().includes(line), dialog.text());
    assert.equal(dialog.text().includes("At least"), !complete);
    await dialog.close();
  }
});

test("DG-611: a folder the person does not manage is not offered the tick", async (t) => {
  const dialog = await openInFolder({ at: THEIRS });
  t.after(() => dialog.close());
  assert.ok(!dialog.box(), "the tick is not offered");
  await dialog.create();
  assert.deepEqual(dialog.of("create"), [
    ["create", { newPackage: design, folderId: THEIRS }],
  ]);
  assert.deepEqual(dialog.of("set"), []);
});

test("DG-611: choosing a folder the person does not manage clears the tick", async (t) => {
  const dialog = await openInFolder({
    at: MINE,
    counts: { follow: 3, own: 0, complete: true },
  });
  t.after(() => dialog.close());
  await dialog.tick();
  await dialog.where("Theirs");
  assert.ok(!dialog.box(), "the tick is not offered");
  assert.doesNotMatch(dialog.text(), /The folder uses it/);
  // Back on the own folder the tick does not return by itself.
  await dialog.where("Mine");
  assert.equal(dialog.box().getAttribute("aria-checked"), "false");
  await dialog.create();
  assert.deepEqual(dialog.of("set"), []);
});

test("DG-611: a screen reader is told when the tick goes away, and nothing before that", async (t) => {
  const said = () => {
    const region = document.querySelector('[data-slot="new-system-said"]');
    assert.ok(region, "the live region is always there");
    assert.equal(region.getAttribute("role"), "status");
    assert.equal(region.getAttribute("aria-live"), "polite");
    return region.textContent;
  };
  const dialog = await openInFolder({ at: MINE });
  t.after(() => dialog.close());
  assert.ok(dialog.box(), "offered on the own folder");
  assert.equal(said(), "", "nothing on the first render");
  await dialog.where("Theirs");
  assert.ok(!dialog.box(), "the tick is gone");
  assert.equal(said(), ui.NEW_SYSTEM_LABELS.useGone);
  await dialog.where("Mine");
  assert.equal(said(), "", "offered again");
  await dialog.where("Workspace");
  assert.equal(said(), ui.NEW_SYSTEM_LABELS.useGone);
  await dialog.close();
  // Never offered: nothing went away, so nothing is said.
  const theirs = await openInFolder({ at: THEIRS });
  t.after(() => theirs.close());
  assert.ok(!theirs.box());
  assert.equal(said(), "");
});

test("DG-611: a refused set says the system was created and the folder was not changed", async (t) => {
  const dialog = await openInFolder({
    at: MINE,
    refuseSet: new ui.ManagedApiError(404, "not-found", "Not found.", "req-2"),
  });
  t.after(() => dialog.close());
  await dialog.tick();
  await dialog.create();
  assert.deepEqual(dialog.of("set"), [["set", MINE, DRAFT]]);
  const shown = document.querySelector("[data-sonner-toaster]")?.textContent;
  assert.ok(shown?.includes(ui.NEW_SYSTEM_LABELS.folderUnchanged), shown);
  assert.match(shown, /Not found\./);
});
