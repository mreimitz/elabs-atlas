// DG-285 (RS-24 N05): the element edit modal when the diagram can no longer be written. The
// hosted editor records a save the server refused for good (403 access revoked, 404 deleted) in
// the edit-access store; the open modal then says why, keeps what was typed, and its Save and
// Delete do nothing; nothing is written into text that can never be saved. A new read (the
// status no longer read-only) lifts it. It would fail if the modal ignored the store (Save
// enabled, the staged title written) or the hosted mirror never recorded the refusal.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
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
globalThis.localStorage = window.localStorage;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
for (const name of ["Event", "CustomEvent", "EventTarget"])
  globalThis[name] = window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;
window.ResizeObserver = NoResizeObserver;

const m = (
  await runnerImport(
    `${root}scripts/tests/helpers/element-edit-revoked-entry.ts`,
    { server: { fs: { strict: false } } },
  )
).module;
// The active pack's app themes, from the module the app reads them from.
const { appThemes, LIGHT_THEME } = (
  await runnerImport(`${root}src/themes/app-theme.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const { act, createElement: h } = m;

const DOC_ID = "4c1d0f9e-0000-4000-8000-000000000285";
const path = m.managedPath(DOC_ID);
const SOURCE = `diagram: "1"
title: Shop
nodes:
  - id: api
    title: API # keep this comment
  - id: db
    title: Orders DB
flows:
  - api -> db
`;
const REASON = "You can no longer edit this diagram.";

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
const q = (slot) => document.querySelector(`[data-slot="${slot}"]`);
/** Type into a React-controlled input as a person does. */
const type = (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  setter.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
};

test("N05: a refused save stops the modal's Save and Delete and keeps what was typed", async () => {
  window.location.hash = m.toHash({ kind: "doc", path });
  m.lensStore.set({ ...m.lensStore.get(), target: "technical", position: 0 });
  m.modeStore.set({ modes: { ...m.modeStore.get().modes, [path]: "edit" } });
  m.diagramActions.load(SOURCE, path);
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  try {
    await act(async () =>
      view.render(
        h(
          m.ThemeProvider,
          { themes: appThemes, defaultTheme: LIGHT_THEME, storageKey: "t" },
          h(m.TooltipProvider, null, h(m.ElementEditHost)),
        ),
      ),
    );
    m.openElementEdit({ kind: "element", id: "api" });
    await settle();
    assert.ok(q("element-edit"), "the modal is open on the node");
    const title = [
      ...q("element-edit").querySelectorAll(
        'input[type="text"], input:not([type])',
      ),
    ].find((input) => input.value === "API");
    assert.ok(title, "the title field shows the node's title");
    await act(async () => type(title, "Checkout API"));
    await settle();
    const save = () => q("element-edit-save");
    assert.equal(save().disabled, false, "a changed title can be saved");
    assert.equal(q("element-edit-revoked"), null, "no refusal shown yet");

    await act(async () => m.editAccessActions.revoke(path, REASON));
    await settle();
    const alert = q("element-edit-revoked");
    assert.ok(alert, "the modal says the diagram can no longer be written");
    assert.equal(alert.getAttribute("role"), "alert", "announced at once");
    assert.match(alert.textContent, /You can no longer edit this diagram\./);
    assert.match(alert.textContent, /stays in this dialog/);
    assert.equal(save().disabled, true, "Save is disabled");
    assert.equal(q("element-edit-delete").disabled, true, "Delete is disabled");
    assert.equal(title.value, "Checkout API", "what was typed stays");
    await act(async () => save().click());
    await settle();
    assert.equal(m.diagramStore.get().text, SOURCE, "nothing was written");
    assert.ok(q("element-edit"), "the modal stays open with the values");

    await act(async () => m.editAccessActions.restore(path));
    await settle();
    assert.equal(q("element-edit-revoked"), null, "a new read lifts it");
    assert.equal(save().disabled, false, "Save works again");
    await act(async () => view.unmount());
  } finally {
    host.remove();
    m.editAccessActions.restore(path);
  }
});

test("N05: the hosted editor's mirror records a refusal for good and lifts it on a new status", () => {
  const store = m.createStore({
    documentId: DOC_ID,
    loaded: null,
    status: { kind: "saved" },
  });
  m.mirrorIntoShell({ store, saveNow: async () => {}, discard() {} });
  assert.equal(m.editRevokedReason(path), null, "saved: writable");
  store.set({ status: { kind: "read-only", message: REASON } });
  assert.equal(
    m.editRevokedReason(path),
    REASON,
    "403: recorded with its sentence",
  );
  store.set({ status: { kind: "failed", message: "Network" } });
  assert.equal(
    m.editRevokedReason(path),
    null,
    "a retryable failure is not a refusal",
  );
  store.set({ status: { kind: "read-only", message: REASON } });
  store.set({ documentId: null });
  assert.equal(
    m.editRevokedReason(path),
    null,
    "leaving the document forgets it",
  );
});
