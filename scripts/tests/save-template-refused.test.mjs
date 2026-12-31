/**
 * DG-591: the template window when the server refuses the example rows (`rows-copy-not-allowed`):
 * it stays open, says why beside that choice, keeps the name, and "Without rows" goes on.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import {
  CSRF,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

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

const TABLE = uuid(7201);
const sent = [];
const calls = scriptedFetch({
  "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
  [`POST /api/v1/documents/${TABLE}/template`]: ({ body }) => {
    const input = JSON.parse(body);
    sent.push(input);
    return input.rows === "examples"
      ? respond(403, {
          code: "rows-copy-not-allowed",
          error: "The server's own words.",
          requestId: uuid(7202),
        })
      : respond(201, { id: uuid(7203) });
  },
});
globalThis.fetch = calls.fetcher;
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/save-template-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
ui.configureManaged({ client: ui.createManagedClient(calls.fetcher) });

test("refused example rows are explained, and the window goes on without rows", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  let closed = 0;
  await act(async () =>
    tree.render(
      h(ui.SaveTemplateDialog, {
        document: {
          id: TABLE,
          title: "Jobs",
          kind: "table",
          parentDocumentId: null,
        },
        open: true,
        onClose: () => (closed += 1),
      }),
    ),
  );
  const reason = () =>
    document.querySelector('[data-slot="template-rows-refused"]');
  const submit = async () => {
    const before = sent.length;
    await act(async () => {
      document.querySelector('[data-slot="save-template-submit"]').click();
      for (let turn = 0; turn < 200 && sent.length === before; turn += 1)
        await new Promise((resolve) => setTimeout(resolve, 5));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  };
  const name = document.querySelector("#template-name");
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(name, "Job list");
    name.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await act(async () =>
    document.querySelector("#template-rows-examples").click(),
  );
  await submit();
  assert.equal(closed, 0);
  assert.match(reason().textContent, /Choose Without rows/);
  assert.equal(reason().getAttribute("role"), "alert");
  // It describes the choice; it is not part of the choice's name.
  assert.equal(reason().closest("label") === null, true);
  assert.equal(
    document
      .querySelector("#template-rows-examples")
      .getAttribute("aria-describedby"),
    reason().id,
  );
  assert.equal(document.body.textContent.includes("The server's own"), false);
  assert.equal(document.querySelector("#template-name").value, "Job list");
  await act(async () => document.querySelector("#template-rows-none").click());
  await submit();
  assert.equal(closed, 1);
  assert.deepEqual(sent, [
    { title: "Job list", rows: "examples" },
    { title: "Job list", rows: "none" },
  ]);
  await act(async () => tree.unmount());
  host.remove();
});
