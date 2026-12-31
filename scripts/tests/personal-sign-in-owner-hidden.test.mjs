// Owner decision 2026-12-31: where email and password are the owner's alone (`password: false`,
// DG-509) the personal sign-in page shows no trace of the owner's form. The address asks for it
// with `#owner`, on arrival or added later; then the form shows with focus in the email field.
// Where the form is everyone's, or under single sign-on, nothing changes. The page runs in
// jsdom; the server's answer is a stubbed `fetch`.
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

const STATE = "A".repeat(42) + "_";
const BOTH = { google: true, passkey: true, passwordReset: true };
const OWNER_ONLY = { ...BOTH, password: false };
const labels = ui.PERSONAL_SIGN_IN_LABELS;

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

/** Draws the page in a fresh host; `run` reads and drives it, then it is unmounted. */
async function withPage(props, run) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () =>
      reactRoot.render(
        h(ui.PersonalSignInPage, {
          state: STATE,
          supportsPasskey: true,
          link: null,
          navigate() {},
          onStartAgain() {},
          ...props,
        }),
      ),
    );
    await settle();
    return await run(host);
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
}

const formOf = (host) =>
  host.querySelector('[data-slot="personal-sign-in-form"]');
const emailOf = (host) => host.querySelector('input[name="email"]');

/** Sets the address's fragment as a person typing it would, and lets the page follow. */
async function goToHash(hash) {
  await act(async () => {
    window.location.hash = hash;
    await new Promise((r) => setTimeout(r, 20));
  });
  await settle();
}

/** The page of an invited person: Google and the passkey, and nothing about an owner. */
function assertNoOwnerTrace(host, label) {
  assert.ok(host.querySelector('[data-method="google"]'), label);
  assert.ok(host.querySelector('[data-method="passkey"]'), label);
  assert.equal(formOf(host), null, label);
  assert.equal(host.querySelector("input"), null, label);
  assert.equal(
    host.querySelector('[data-slot="personal-sign-in-forgot-link"]'),
    null,
    label,
  );
  assert.doesNotMatch(host.innerHTML, /owner/i, label);
}

function assertOwnerForm(host, label) {
  assert.ok(formOf(host), label);
  assert.equal(
    host.querySelector("h2")?.textContent,
    labels.ownerHeading,
    label,
  );
  assert.ok(host.textContent.includes(labels.ownerBody), label);
  assert.ok(
    host.querySelector('[data-slot="personal-sign-in-forgot-link"]'),
    label,
  );
  assert.equal(document.activeElement, emailOf(host), label);
}

test("owner-only password: without #owner the page shows no trace of an owner sign-in", async () => {
  for (const hash of ["", "#owner2", "#Owner"]) {
    await goToHash(hash);
    await withPage({ methods: OWNER_ONLY }, async (host) => {
      assertNoOwnerTrace(host, hash);
      assert.ok(!host.contains(document.activeElement), hash);
    });
  }
  await goToHash("");
});

test("owner-only password: #owner shows the form, on arrival or added to the open page", async () => {
  await goToHash("#owner");
  await withPage({ methods: OWNER_ONLY }, async (host) =>
    assertOwnerForm(host, "on arrival"),
  );
  await goToHash("");
  await withPage({ methods: OWNER_ONLY }, async (host) => {
    assertNoOwnerTrace(host, "before");
    await goToHash("#owner");
    assertOwnerForm(host, "added later");
    await goToHash("");
    assertNoOwnerTrace(host, "taken away");
  });
});

test("Start again keeps #owner, so a bookmark of /sign-in#owner reaches the form", () => {
  const login = "/api/auth/login?returnPath=%2F";
  assert.equal(ui.startAgainUrl("#owner"), `${login}#owner`);
  assert.equal(ui.startAgainUrl(""), login);
  assert.equal(ui.startAgainUrl("#reset=y"), login);
});

test("owner-only password: a failed sign-in keeps the owner's form with its message", async () => {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    return new Response(
      JSON.stringify({
        code: "INVALID_EMAIL_OR_PASSWORD",
        message: "Invalid email or password",
      }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    );
  };
  await goToHash("#owner");
  try {
    await withPage({ methods: OWNER_ONLY }, async (host) => {
      await type(emailOf(host), "someone@example.org");
      await type(host.querySelector('input[name="password"]'), "not it");
      await act(async () =>
        formOf(host).dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        ),
      );
      await settle();
      assert.deepEqual(requests, ["/api/identity/better-auth/sign-in/email"]);
      assert.equal(
        host.querySelector('[role="alert"]')?.getAttribute("data-error"),
        "wrong-password",
      );
      assert.equal(emailOf(host)?.value, "someone@example.org");
    });
  } finally {
    globalThis.fetch = original;
    await goToHash("");
  }
});

test("password offered to everyone, or single sign-on: #owner changes nothing", async () => {
  for (const hash of ["", "#owner"]) {
    await goToHash(hash);
    for (const methods of [BOTH, { ...BOTH, password: true }])
      await withPage({ methods }, async (host) => {
        const label = `${hash} ${JSON.stringify(methods)}`;
        assert.ok(formOf(host), label);
        assert.ok(!host.textContent.includes(labels.ownerHeading), label);
        // The form leads and its email field has focus, as before.
        assert.equal(document.activeElement, emailOf(host), label);
        assert.ok(
          formOf(host).compareDocumentPosition(
            host.querySelector('[data-method="passkey"]'),
          ) & window.Node.DOCUMENT_POSITION_FOLLOWING,
          label,
        );
      });
    await withPage(
      { methods: { ...OWNER_ONLY, sso: "oidc" } },
      async (host) => {
        assert.ok(
          host.querySelector('[data-slot="personal-sign-in-break-glass"]'),
          hash,
        );
        assert.ok(formOf(host), hash);
        assert.ok(!host.textContent.includes(labels.ownerHeading), hash);
      },
    );
  }
  await goToHash("");
});
