// DG-399 B2 (carry-over from the DG-398 review): the reset screen itself, not only its request
// helper, drops the reset token from the address once the password is set, and keeps it after a
// refused or failed reset so the person can try again. ResetView runs in jsdom, opened from a
// reset link; the server's answer is a stubbed `fetch`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

// The loader wraps `vite` with the pack modules, so `vite` loads after it registered.
const { runnerImport } = await import("vite");

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/sign-in",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const ui = (
  await runnerImport(`${root}scripts/tests/helpers/personal-sign-in-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

after(() => window.close());

const RESET = "R".repeat(31) + "-";
const NEW_PASSWORD = "a new password, long enough";
const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  });

async function type(input, value) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

/**
 * Opens the reset screen from its link, sets the new password twice and submits; the server
 * answers `status`. Reports the request, the address afterwards and the screen shown.
 */
async function reset(status) {
  window.history.replaceState({ kept: true }, "", `/sign-in#reset=${RESET}`);
  assert.equal(window.location.hash, `#reset=${RESET}`);
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), body: init.body });
    return new Response(
      JSON.stringify(status === 200 ? {} : { code: "x", error: "x" }),
      { status, headers: { "Content-Type": "application/json" } },
    );
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () =>
      reactRoot.render(h(ui.ResetView, { token: RESET, onSignIn() {} })),
    );
    await settle();
    const [password, repeated] = document.querySelectorAll(
      'input[type="password"]',
    );
    await type(password, NEW_PASSWORD);
    await type(repeated, NEW_PASSWORD);
    const form = document.querySelector(
      '[data-slot="personal-sign-in-reset-form"]',
    );
    await act(async () =>
      form.dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    await settle();
    return {
      requests,
      address: `${window.location.pathname}${window.location.search}${window.location.hash}`,
      state: window.history.state,
      done: !!document.querySelector(
        '[data-slot="personal-sign-in-reset-done"]',
      ),
      form: !!document.querySelector(
        '[data-slot="personal-sign-in-reset-form"]',
      ),
    };
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
    globalThis.fetch = original;
  }
}

test("reset screen: a 200 drops the token from the address (finishReset); a refused or failed reset keeps it", async () => {
  // Refused (400), unavailable (503) or limited (429): the token stays for another try.
  for (const status of [400, 503, 429]) {
    const after = await reset(status);
    assert.equal(after.requests.length, 1, String(status));
    assert.equal(
      after.requests[0].url,
      "/api/identity/better-auth/reset-password",
    );
    assert.deepEqual(JSON.parse(after.requests[0].body), {
      token: RESET,
      newPassword: NEW_PASSWORD,
    });
    assert.equal(after.address, `/sign-in#reset=${RESET}`, String(status));
    assert.equal(after.done, false, String(status));
    assert.equal(after.form, true, String(status));
  }
  // Set: the current entry is replaced by the address without its fragment, its state kept.
  const after = await reset(200);
  assert.equal(after.requests.length, 1);
  assert.equal(after.address, "/sign-in");
  assert.deepEqual(after.state, { kept: true });
  assert.equal(after.done, true);
  assert.equal(after.form, false);
});
