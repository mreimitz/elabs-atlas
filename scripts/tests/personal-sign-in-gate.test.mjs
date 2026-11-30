// DG-397, owner decision 2026-11-30: on a personal sign-in (`better-auth`) deployment the gate
// sends a signed-out person straight to the sign-in form, with no screen and no click first.
// Company (Entra) sign-in keeps its screen, and a sign-in notice is read on the screen first.
// SessionGate runs in jsdom with a stubbed session probe, methods answer and login start.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

// The loader wraps `vite` with the pack modules, so `vite` loads after it registered: a static
// import would be linked before this file's first line runs (B2 review NB4).
const { runnerImport } = await import("vite");

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.sessionStorage = window.sessionStorage;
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

const BOTH = { google: true, passkey: true };
const signedOut = () =>
  Promise.reject(new ui.WorkspaceApiError(401, "x", "authentication-required"));

/** Mounts the gate at `hash`, lets the probe and methods settle, and reports what it did. */
async function gate({ methods, hash = "" }) {
  window.history.replaceState(null, "", `/${hash}`);
  let started = 0;
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => {
    reactRoot.render(
      h(
        ui.SessionGate,
        {
          probe: signedOut,
          methods: () => Promise.resolve(methods),
          startSignIn: () => {
            started += 1;
          },
        },
        h("main", { "data-slot": "app" }),
      ),
    );
  });
  await act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  });
  const result = {
    started,
    screen: host.querySelector('[data-slot="sign-in-screen"]') !== null,
    app: host.querySelector('[data-slot="app"]') !== null,
    text: host.textContent,
  };
  await act(async () => reactRoot.unmount());
  host.remove();
  return result;
}

test("personal sign-in: a signed-out person goes straight to the form, no screen and no click", async () => {
  for (const methods of [BOTH, { google: false, passkey: true }]) {
    const seen = await gate({ methods });
    assert.equal(seen.started, 1, JSON.stringify(methods));
    assert.equal(seen.screen, false);
    assert.equal(seen.app, false);
    assert.equal(seen.text, ui.SIGN_IN_LABELS.personal.redirecting);
  }
});

test("company sign-in keeps its screen and its one click", async () => {
  const seen = await gate({ methods: null });
  assert.equal(seen.started, 0);
  assert.equal(seen.screen, true);
  assert.match(seen.text, /Microsoft/);
});

test("personal sign-in: a notice is read on the screen first, with Try again", async () => {
  for (const hash of [
    "#signin-refused",
    "#signin-unavailable",
    "#signin-method-taken",
  ]) {
    const seen = await gate({ methods: BOTH, hash });
    assert.equal(seen.started, 0, hash);
    assert.equal(seen.screen, true, hash);
    assert.match(seen.text, /Try again/, hash);
  }
});

// Review round 1: a bridge that refused a sign-in whose attempt ran out
// (no login cookie) sends the browser to #signin-expired.
test("personal sign-in: an expired sign-in shows its notice and does not start sign-in", async () => {
  const seen = await gate({ methods: BOTH, hash: "#signin-expired" });
  assert.equal(seen.started, 0);
  assert.equal(seen.screen, true);
  assert.match(seen.text, /This sign-in took too long\. Start again\./);
  assert.match(seen.text, /Try again/);
});
