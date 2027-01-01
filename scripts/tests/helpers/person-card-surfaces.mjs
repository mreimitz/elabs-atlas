/**
 * DG-665: a page in jsdom for the tests of the surfaces whose faces open into a person's card, and
 * what those tests ask of every such face.
 */
import "../../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
export const { window } = dom;
window.matchMedia = (query) => ({
  media: query,
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.HTMLElement.prototype.scrollIntoView ??= function scrollIntoView() {};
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
for (const key of ["Event", "CustomEvent", "KeyboardEvent", "MouseEvent"])
  globalThis[key] = window[key];
globalThis.CSS ??= { escape: (value) => value };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.fetch = () => new Promise(() => {});

const { runnerImport } = await import("vite");
const { act, createElement } = await import("react");
export { act };
const { createRoot } = await import("react-dom/client");
export const h = createElement;
const root = fileURLToPath(new URL("../../../", import.meta.url));
export const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/person-card-surfaces-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

export const settle = (ms = 20) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));
export const ME = { id: "subject-me", displayName: "Mia Self" };
export const signedIn = (element) =>
  h(
    ui.GateSessionProvider,
    {
      value: {
        version: 2,
        mode: "managed",
        subject: { ...ME, tenantId: "t" },
        userAuthorizationEnforced: true,
        deploymentRole: "test",
        capabilities: {},
      },
    },
    element,
  );

/** Mounts as the signed-in person, looks, and always takes it down again. */
export async function shown(element, look) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () => reactRoot.render(signedIn(element)));
    await settle();
    return await look(host);
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
}
export const click = (target) => act(async () => target.click());
export const key = (target, name, more = {}) =>
  act(async () =>
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
        ...more,
      }),
    ),
  );

export const faces = (host) => [
  ...host.querySelectorAll('[data-slot="person-button"]'),
];
/** Faces that only show a person. */
export const marks = (host) =>
  [...host.querySelectorAll('[data-slot="person-avatar"]')].filter(
    (face) => face.closest('[data-slot="person-button"]') === null,
  );
const pop = () => document.querySelector('[data-slot="person-pop"]');
export const popOpen = () =>
  document.querySelectorAll('[data-slot="person-pop"]').length > 0;
const CONTROL = [
  "button",
  "a[href]",
  "label",
  ...["button", "link", "option", "tab", "menuitem", "treeitem"].map(
    (role) => `[role="${role}"]`,
  ),
].join(",");

/** Opens a face's card, checks what every card has, and answers its words and its actions. */
export async function openCard(face, { resolved = false } = {}) {
  const around = face.parentElement.closest(CONTROL);
  assert.equal(around?.outerHTML.slice(0, 80), undefined, "in no control");
  await click(face);
  const card = pop();
  assert.equal(card?.dataset.mode, "card");
  // The face says what its look says too; the card has the words for it.
  const name = card.getAttribute("aria-label");
  assert.equal(
    face.getAttribute("aria-label"),
    resolved ? `${name}, resolved` : name,
  );
  return {
    name,
    place: face.dataset.place,
    ink: card.style.getPropertyValue("--pop-ink"),
    line: card.querySelector('[data-slot="person-pop-line"]').textContent,
    actions: [...card.querySelectorAll("button")].map(
      (button) =>
        button.textContent.trim() || button.getAttribute("aria-label"),
    ),
    press: (n) => click(card.querySelectorAll("button")[n]),
    close: () => key(document.activeElement, "Escape"),
  };
}
/** What a card says, without opening it twice. */
export async function cardOf(face, options) {
  const { name, place, line, actions, close } = await openCard(face, options);
  await close();
  assert.equal(popOpen(), false);
  return { name, place, line, actions };
}
