// Owner request 2026-12-20: where email and password are the owner's alone (`password: false`,
// DG-509) the personal sign-in page folds the owner's part away. Google and the passkey come
// first, then only a quiet "Owner sign-in" text button; it unfolds the owner wording and the
// form in place and puts focus in the email field. A password error keeps the part open. Where
// the form is everyone's, or under single sign-on, nothing changes. The page runs in jsdom;
// the server's answer is a stubbed `fetch`.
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

const toggleOf = (host) =>
  host.querySelector('[data-slot="personal-sign-in-owner-toggle"]');
const formOf = (host) =>
  host.querySelector('[data-slot="personal-sign-in-form"]');
const emailOf = (host) => host.querySelector('input[name="email"]');

/** The toggle's state as a screen reader reads it, and what its region shows. */
function owner(host) {
  const toggle = toggleOf(host);
  const region = toggle
    ? document.getElementById(toggle.getAttribute("aria-controls"))
    : null;
  return {
    toggle: toggle !== null,
    tag: toggle?.tagName,
    type: toggle?.getAttribute("type"),
    label: toggle?.textContent,
    heading: toggle?.parentElement?.tagName,
    expanded: toggle?.getAttribute("aria-expanded"),
    region: region !== null && host.contains(region),
    hidden: region?.hidden,
    form: formOf(host) !== null && (region?.contains(formOf(host)) ?? false),
    body: host.textContent.includes(labels.ownerBody),
  };
}

test("owner-only password: the owner's part is folded by default, Google and the passkey first", async () => {
  await withPage({ methods: OWNER_ONLY }, async (host) => {
    const google = host.querySelector('[data-method="google"]');
    const passkey = host.querySelector('[data-method="passkey"]');
    assert.ok(google && passkey);
    assert.deepEqual(owner(host), {
      toggle: true,
      tag: "BUTTON",
      type: "button",
      label: labels.ownerHeading,
      heading: "H2",
      expanded: "false",
      region: true,
      hidden: true,
      form: false,
      body: false,
    });
    assert.equal(formOf(host), null);
    assert.equal(emailOf(host), null);
    assert.equal(
      host.querySelector('[data-slot="personal-sign-in-forgot-link"]'),
      null,
    );
    // The toggle comes after Google and the passkey, and nothing has focus in the page.
    const toggle = toggleOf(host);
    assert.ok(
      passkey.compareDocumentPosition(toggle) &
        window.Node.DOCUMENT_POSITION_FOLLOWING,
    );
    assert.ok(!host.contains(document.activeElement));
  });
});

test("owner-only password: the toggle unfolds the owner's form in place, focus in the email field", async () => {
  await withPage({ methods: OWNER_ONLY }, async (host) => {
    await act(async () => toggleOf(host).click());
    await settle();
    assert.deepEqual(owner(host), {
      toggle: true,
      tag: "BUTTON",
      type: "button",
      label: labels.ownerHeading,
      heading: "H2",
      expanded: "true",
      region: true,
      hidden: false,
      form: true,
      body: true,
    });
    assert.equal(document.activeElement, emailOf(host));
    assert.ok(host.querySelector('[data-slot="personal-sign-in-forgot-link"]'));
    // Pressed again it folds back; the button keeps its place and its name.
    await act(async () => toggleOf(host).click());
    await settle();
    assert.equal(owner(host).expanded, "false");
    assert.equal(owner(host).hidden, true);
    assert.equal(formOf(host), null);
  });
});

test("owner-only password: a failed sign-in keeps the owner's part open with its message", async () => {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), body: init.body });
    return new Response(
      JSON.stringify({
        code: "INVALID_EMAIL_OR_PASSWORD",
        message: "Invalid email or password",
      }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    await withPage({ methods: OWNER_ONLY }, async (host) => {
      await act(async () => toggleOf(host).click());
      await settle();
      await type(emailOf(host), "someone@example.org");
      await type(host.querySelector('input[name="password"]'), "not it");
      await act(async () =>
        formOf(host).dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        ),
      );
      await settle();
      assert.equal(requests.length, 1);
      assert.equal(requests[0].url, "/api/identity/better-auth/sign-in/email");
      const alert = host.querySelector('[role="alert"]');
      assert.equal(alert?.getAttribute("data-error"), "wrong-password");
      const after = owner(host);
      assert.equal(after.expanded, "true");
      assert.equal(after.hidden, false);
      assert.equal(after.form, true);
      assert.equal(emailOf(host).value, "someone@example.org");
    });
  } finally {
    globalThis.fetch = original;
  }
  // A password error the page opens with keeps it open too; another error leaves it folded.
  for (const error of ["wrong-password", "missing-fields", "too-many-tries"])
    await withPage(
      { methods: OWNER_ONLY, initialError: error },
      async (host) => {
        assert.equal(owner(host).expanded, "true", error);
        assert.equal(owner(host).form, true, error);
        assert.ok(
          host.querySelector(`[role="alert"][data-error="${error}"]`),
          error,
        );
      },
    );
  await withPage(
    { methods: OWNER_ONLY, initialError: "passkey-cancelled" },
    async (host) => {
      assert.equal(owner(host).expanded, "false");
      assert.ok(host.querySelector('[data-error="passkey-cancelled"]'));
    },
  );
});

test("password offered to everyone, or single sign-on: no toggle, the page as before", async () => {
  for (const methods of [BOTH, { ...BOTH, password: true }])
    await withPage({ methods }, async (host) => {
      const label = JSON.stringify(methods);
      assert.equal(toggleOf(host), null, label);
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
  await withPage({ methods: { ...OWNER_ONLY, sso: "oidc" } }, async (host) => {
    assert.equal(toggleOf(host), null);
    assert.ok(host.querySelector('[data-slot="personal-sign-in-break-glass"]'));
    assert.ok(formOf(host));
    assert.ok(!host.textContent.includes(labels.ownerHeading));
  });
});
