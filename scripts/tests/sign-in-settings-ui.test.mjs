/**
 * DG-399 D7b (criterion 6, owner decision 2026-12-01): Settings → Administration → Sign-in.
 *
 * - the tab is an Administration tab under its label, for administrators only, and
 *   `#settings&tab=sign-in` (the test sign-in's return) opens it;
 * - the client: request paths, methods, the CSRF header and a body of exactly `{sso}`; the
 *   server's refusals in its own words; a malformed answer refused; a secret never kept;
 * - the model: only fields the administrator can change are sent; a typed secret is a change;
 *   a provider value needs a passed test, the group mapping does not;
 * - the tab: a fixed field read-only with its key, the held-secret hint, Save offered only for
 *   a change and after a provider change only once a test of those values passed, the saved
 *   sentence, and the server's sentence and no form where the settings cannot be changed;
 * - the test's window back from the provider reports to its page and closes; any other visit
 *   to the return path opens Settings on Sign-in.
 */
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
for (const name of [
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLButtonElement",
  // Radix's checkbox dispatches a DOM event on a DOM element.
  "Event",
  "HTMLFormElement",
  "HTMLIFrameElement",
  "HTMLSelectElement",
  "KeyboardEvent",
  "MouseEvent",
  "FocusEvent",
  "Element",
  "Node",
  "MutationObserver",
  "DOMRect",
  "NodeFilter",
  "CustomEvent",
])
  globalThis[name] = window[name];
// Every other DOM interface Radix and React reach for (DocumentFragment, …), without
// replacing what Node already has.
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.CSS = { escape: (value) => value, supports: () => false };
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
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const si = (
  await runnerImport(
    `${root}/scripts/tests/helpers/sign-in-settings-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;
const { createElement: h, act } = await import("react");
const { managedSession } = await import("./helpers/managed-ui-fixtures.mjs");
const { createRoot } = await import("react-dom/client");

function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() => reactRoot.render(element));
  return {
    host,
    unmount() {
      act(() => reactRoot.unmount());
      host.remove();
    },
  };
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  });

function type(field, value) {
  const proto =
    field.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, "value").set.call(field, value);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

const click = (element) => act(() => element.click());
const action = (host, name) => {
  const found = host.querySelector(`[data-action="${name}"]`);
  assert.ok(found, `no ${name} button`);
  return found;
};

/** The field under a label: its wrapper (with `data-setting-fixed`) and its input. */
function field(host, label) {
  const name = [...host.querySelectorAll("label")].find(
    (element) => element.textContent.trim() === label,
  );
  assert.ok(name, `no field "${label}"`);
  let wrapper = name.parentElement;
  while (wrapper && !wrapper.querySelector("input, textarea"))
    wrapper = wrapper.parentElement;
  const control = wrapper.querySelector("input, textarea");
  return { wrapper, control, text: wrapper.textContent };
}

const TOKEN = "t".repeat(40);
const S = si.SETUP_LABELS.signIn.sso;
const T = si.SIGN_IN_SETTINGS_LABELS;

function sso(overrides = {}) {
  return {
    protocol: si.stored("oidc"),
    issuer: si.stored("https://login.example.org"),
    clientId: si.stored("atlas-sample-client"),
    clientSecret: { ...si.stored(""), secret: true, secretSet: true },
    samlEntryPoint: si.stored(""),
    samlIdpCert: si.stored(""),
    samlIdpEntityId: si.stored(""),
    admissionGroups: si.stored("atlas-people"),
    administratorGroups: si.stored("atlas-admins"),
    groupsClaim: si.stored("groups"),
    ...overrides,
  };
}

function view(overrides = {}) {
  return {
    provider: "enterprise-sso",
    editable: true,
    sso: sso(),
    signInTest: null,
    ...overrides,
  };
}

const PASSED = {
  kind: "success",
  message: "You signed in through your identity provider.",
  groups: "administrator",
};

/** A recording fake of the sign-in settings client. */
function fakeClient(read = view(), overrides = {}) {
  const calls = [];
  const client = {
    read: async () => {
      calls.push({ name: "read" });
      return structuredClone(read);
    },
    test: async (request) => {
      calls.push({ name: "test", request });
      return PASSED;
    },
    cancelTest: () => calls.push({ name: "cancelTest" }),
    save: async (request) => {
      calls.push({ name: "save", request });
      return {
        settings: structuredClone(read),
        restart: true,
        changed: ["sso.x"],
      };
    },
    ...overrides,
  };
  return { client, calls };
}

async function tab(client) {
  const mounted = mount(
    h(si.AdminSignInSettingsTab, {
      client,
      publicOrigin: "https://atlas.example.org",
    }),
  );
  await settle();
  return mounted;
}

const section = (host) =>
  host.querySelector('[data-settings-section="sign-in"]');

// ---------------------------------------------------------------------------------------

test("Sign-in is an Administration tab for administrators only, and #settings&tab=sign-in opens it", () => {
  assert.equal(si.SETTINGS_TAB_LABELS["sign-in"], "Sign-in");
  assert.ok(si.ADMIN_TABS.includes("sign-in"));
  const admin = {
    ...managedSession(),
    deploymentRole: "platform-administrator",
  };
  const employee = managedSession();
  assert.ok(si.visibleTabs(admin).includes("sign-in"));
  assert.ok(!si.visibleTabs(employee).includes("sign-in"));
  assert.ok(!si.visibleTabs(null).includes("sign-in"));
  assert.equal(si.settingsTabOf("sign-in"), "sign-in");
  assert.equal(si.settingsTabOf("nonsense"), null);
  assert.equal(si.settingsTabOf(undefined), null);
  assert.deepEqual(si.parseRoute(si.SIGN_IN_SETTINGS_HASH), {
    kind: "settings",
    tab: "sign-in",
  });
  assert.deepEqual(si.parseRoute("#settings&tab=nonsense"), {
    kind: "settings",
  });
  assert.equal(
    si.toHash({ kind: "settings", tab: "sign-in" }),
    si.SIGN_IN_SETTINGS_HASH,
  );
  assert.equal(si.SIGN_IN_TEST_RETURN_PATH, "/administration/sign-in-test");
});

/** The dialog as the app renders it, inside the app's theme (Personal reads it). */
function dialog(session, client) {
  return mount(
    h(
      si.ThemeProvider,
      { themes: si.appThemes, defaultTheme: si.LIGHT_THEME },
      h(si.SettingsDialog, {
        open: true,
        focusTab: "sign-in",
        onOpenChange: () => undefined,
        preview: {
          session,
          mcpOrigin: "https://atlas.example.org",
          signInClient: client,
          signOut: async () => undefined,
        },
      }),
    ),
  );
}

const selectedTab = () =>
  document.querySelector('[data-settings-tab][aria-selected="true"]')?.dataset
    .settingsTab;

test("a page loaded on #settings&tab=sign-in opens Settings on Sign-in at once (the test's return)", async () => {
  const admin = {
    ...managedSession(),
    deploymentRole: "platform-administrator",
  };
  const { client } = fakeClient();
  const { unmount } = dialog(admin, client);
  try {
    await settle();
    assert.equal(selectedTab(), "sign-in");
    assert.ok(document.querySelector('[data-settings-section="sign-in"]'));
  } finally {
    unmount();
  }
});

test("a member's page loaded on #settings&tab=sign-in opens Settings on Personal, with no sign-in section", async () => {
  const { client, calls } = fakeClient();
  const { unmount } = dialog(managedSession(), client);
  try {
    await settle();
    assert.equal(selectedTab(), "personal");
    assert.equal(document.querySelector('[data-settings-tab="sign-in"]'), null);
    assert.equal(
      document.querySelector('[data-settings-section="sign-in"]'),
      null,
    );
    assert.deepEqual(calls, []);
  } finally {
    unmount();
  }
});

/** A fetch that records each request and answers from `answers` in order. */
function recordingFetch(answers) {
  const requests = [];
  const fetch = async (url, init = {}) => {
    requests.push({ url, ...init });
    // An answer may be a promise, to hold the request open.
    const [status, body] = (await answers.shift()) ?? [500, null];
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetch, requests };
}

test("the client: GET reads, PUT saves {sso} with the CSRF token, a secret is never kept", async () => {
  const wire = view({
    sso: {
      ...sso(),
      clientSecret: {
        value: "leak",
        source: { kind: "stored" },
        secret: true,
        secretSet: true,
      },
    },
  });
  const { fetch, requests } = recordingFetch([
    [200, wire],
    [200, { token: TOKEN }],
    [200, { settings: view(), restart: true, changed: ["sso.client-secret"] }],
  ]);
  const client = si.createSignInSettingsClient({ fetch });
  const read = await client.read();
  assert.equal(requests[0].url, "/api/v1/admin/sign-in");
  assert.equal(requests[0].method, undefined);
  assert.equal(read.sso.clientSecret.value, "");
  assert.equal(read.sso.clientSecret.secretSet, true);
  const saved = await client.save({ clientSecret: "rotated" });
  assert.equal(requests[1].url, "/api/auth/csrf");
  assert.equal(requests[2].url, "/api/v1/admin/sign-in");
  assert.equal(requests[2].method, "PUT");
  assert.equal(requests[2].headers["X-CSRF-Token"], TOKEN);
  assert.deepEqual(JSON.parse(requests[2].body), {
    sso: { clientSecret: "rotated" },
  });
  assert.deepEqual(saved.changed, ["sso.client-secret"]);
  assert.equal(saved.restart, true);
});

test("the client: the server's refusals in its own words, a malformed answer refused", async () => {
  const { fetch } = recordingFetch([
    [404, { error: "Not found", code: "not-found", requestId: "req-1" }],
    [200, { provider: "enterprise-sso", editable: false, sso: null }],
    [200, { token: TOKEN }],
    [
      422,
      {
        error: "Test sign-in with these settings before saving them.",
        code: "validation-failed",
        requestId: "req-2",
      },
    ],
  ]);
  const client = si.createSignInSettingsClient({ fetch });
  await assert.rejects(client.read(), (error) => error.status === 404);
  // Not editable without a reason is not an answer the server gives.
  await assert.rejects(
    client.read(),
    (error) => error.code === "invalid-response",
  );
  await assert.rejects(
    client.save({ issuer: "https://other.example.org" }),
    (error) =>
      error.status === 422 &&
      error.message === "Test sign-in with these settings before saving them.",
  );
});

test("the client: Test sign-in posts {sso} and a direct result comes back without a window left open", async () => {
  const { fetch, requests } = recordingFetch([
    [200, { token: TOKEN }],
    [
      200,
      {
        result: {
          kind: "failure",
          message: "The provider refused the client ID.",
        },
      },
    ],
  ]);
  let closed = 0;
  const storage = () => {
    const map = new Map();
    return {
      map,
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  };
  const local = storage();
  const session = storage();
  const client = si.createSignInSettingsClient({
    fetch,
    open: () => ({ close: () => closed++, location: {} }),
    localStorage: local,
    sessionStorage: session,
    now: () => 0,
    nonce: () => "n-1",
  });
  const result = await client.test({ issuer: "https://login.example.org" });
  assert.equal(requests[1].url, "/api/v1/admin/sign-in/test");
  assert.equal(requests[1].method, "POST");
  assert.equal(requests[1].headers["X-CSRF-Token"], TOKEN);
  assert.deepEqual(JSON.parse(requests[1].body), {
    sso: { issuer: "https://login.example.org" },
  });
  assert.deepEqual(result, {
    kind: "failure",
    message: "The provider refused the client ID.",
  });
  assert.equal(closed, 1);
  assert.equal(local.map.size, 0);
  assert.equal(session.map.size, 0);
});

test("the client: a blocked window is said plainly and nothing is sent", async () => {
  const { fetch, requests } = recordingFetch([]);
  const client = si.createSignInSettingsClient({ fetch, open: () => null });
  const result = await client.test({});
  assert.deepEqual(result, {
    kind: "failure",
    message: si.SIGN_IN_TEST_MESSAGES.popupBlocked,
  });
  assert.equal(requests.length, 0);
});

/**
 * The window's world, faked: storage, a BroadcastChannel bus, the test's window and the
 * wait's timer, run by hand.
 */
function windowWorld(answers) {
  const { fetch, requests } = recordingFetch(answers);
  const storage = () => {
    const map = new Map();
    return {
      map,
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  };
  const local = storage();
  const session = storage();
  const channels = [];
  const popups = [];
  const timers = new Set();
  let nonces = 0;
  const client = si.createSignInSettingsClient({
    fetch,
    open: () => {
      const popup = {
        location: { href: "" },
        closed: 0,
        close() {
          popup.closed++;
        },
      };
      popups.push(popup);
      return popup;
    },
    localStorage: local,
    sessionStorage: session,
    channel: (name) => {
      const channel = {
        name,
        open: true,
        onmessage: null,
        postMessage() {},
        close() {
          channel.open = false;
        },
      };
      channels.push(channel);
      return channel;
    },
    now: () => 0,
    nonce: () => `n-${++nonces}`,
    after: (ms, done) => {
      const timer = { ms, done };
      timers.add(timer);
      return () => timers.delete(timer);
    },
  });
  return {
    client,
    requests,
    local,
    session,
    channels,
    popups,
    timers,
    /** What the test's window says on its return, to every open channel. */
    post(data) {
      for (const channel of channels)
        if (channel.open) channel.onmessage?.({ data });
    },
    /** The wait's time runs out. */
    expire() {
      for (const timer of [...timers]) timer.done();
    },
  };
}

const AUTHORIZE = "https://login.example.org/authorize?state=s-1";
const PENDING = Symbol("pending");
/** The promise's value, or PENDING if it has not settled once the queue is empty. */
const settledValue = (promise) =>
  Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(PENDING), 0)),
  ]);

test("the client: the window goes to the provider; its return with this test's nonce reads the result, another nonce is ignored", async () => {
  const world = windowWorld([
    [200, { token: TOKEN }],
    [200, { authorizationUrl: AUTHORIZE }],
    [200, view({ signInTest: PASSED })],
  ]);
  const result = world.client.test({ issuer: "https://login.example.org" });
  assert.equal(await settledValue(result), PENDING);
  assert.equal(world.popups.length, 1);
  assert.equal(world.popups[0].location.href, AUTHORIZE);
  assert.equal(world.session.map.get("atlas-admin-sign-in-test"), "n-1");
  assert.equal(world.channels.length, 1);
  assert.equal(world.channels[0].name, "atlas-admin-sign-in-test");

  world.post({ type: "sign-in-test-returned", nonce: "n-other" });
  world.post({ type: "something-else", nonce: "n-1" });
  assert.equal(await settledValue(result), PENDING);
  assert.equal(world.requests.length, 2);

  world.post({ type: "sign-in-test-returned", nonce: "n-1" });
  assert.deepEqual(await result, PASSED);
  assert.equal(world.requests[2].url, "/api/v1/admin/sign-in");
  assert.equal(world.requests[2].method, undefined);
  assert.equal(world.channels[0].open, false);
  // The timer stops, and the opener's nonce does not linger.
  assert.equal(world.timers.size, 0);
  assert.equal(world.session.map.size, 0);
  assert.equal(world.local.map.size, 0);
});

test("the client: a second test abandons the first; the first's return is then ignored", async () => {
  const world = windowWorld([
    [200, { token: TOKEN }],
    [200, { authorizationUrl: AUTHORIZE }],
    [200, { authorizationUrl: AUTHORIZE }],
    [200, view({ signInTest: PASSED })],
  ]);
  const first = world.client.test({});
  assert.equal(await settledValue(first), PENDING);
  const second = world.client.test({});
  await assert.rejects(first, (error) => error.name === "AbortError");
  assert.equal(await settledValue(second), PENDING);
  assert.equal(world.channels[0].open, false);
  assert.equal(world.timers.size, 1);
  assert.equal(world.session.map.get("atlas-admin-sign-in-test"), "n-2");

  world.post({ type: "sign-in-test-returned", nonce: "n-1" });
  assert.equal(await settledValue(second), PENDING);
  assert.equal(world.requests.length, 3);

  world.post({ type: "sign-in-test-returned", nonce: "n-2" });
  assert.deepEqual(await second, PASSED);
  assert.equal(world.session.map.size, 0);
  assert.equal(world.timers.size, 0);
});

test("the client: Cancel ends the waiting test as unfinished, and its late return reads nothing", async () => {
  const world = windowWorld([
    [200, { token: TOKEN }],
    [200, { authorizationUrl: AUTHORIZE }],
    [200, view({ signInTest: PASSED })],
  ]);
  const result = world.client.test({});
  assert.equal(await settledValue(result), PENDING);
  world.client.cancelTest();
  assert.deepEqual(await settledValue(result), {
    kind: "failure",
    message: si.SIGN_IN_TEST_MESSAGES.unfinished,
  });
  assert.equal(world.timers.size, 0);
  assert.equal(world.channels[0].open, false);
  assert.equal(world.session.map.size, 0);
  assert.equal(world.local.map.size, 0);
  // A return after that, even one that reaches the handler, reads nothing.
  world.channels[0].onmessage?.({
    data: { type: "sign-in-test-returned", nonce: "n-1" },
  });
  await settledValue(Promise.resolve());
  assert.equal(world.requests.length, 2);
  // Cancelling again, with nothing running, changes nothing.
  world.client.cancelTest();
});

test("the client: Cancel while the server is still answering starts no wait", async () => {
  let answer;
  const requests = [];
  const world = windowWorld([]);
  const client = si.createSignInSettingsClient({
    fetch: async (url) => {
      requests.push(url);
      if (url === "/api/auth/csrf")
        return new Response(JSON.stringify({ token: TOKEN }), { status: 200 });
      await new Promise((resolve) => (answer = resolve));
      return new Response(JSON.stringify({ authorizationUrl: AUTHORIZE }), {
        status: 200,
      });
    },
    open: () => {
      const popup = {
        location: { href: "" },
        closed: 0,
        close: () => popup.closed++,
      };
      world.popups.push(popup);
      return popup;
    },
    localStorage: world.local,
    sessionStorage: world.session,
    channel: () => assert.fail("no channel is opened"),
    now: () => 0,
    nonce: () => "n-1",
    after: () => assert.fail("no wait starts"),
  });
  const result = client.test({});
  assert.equal(await settledValue(result), PENDING);
  client.cancelTest();
  answer();
  assert.deepEqual(await result, {
    kind: "failure",
    message: si.SIGN_IN_TEST_MESSAGES.unfinished,
  });
  assert.equal(world.popups[0].closed, 1);
  assert.equal(world.popups[0].location.href, "");
  assert.equal(world.session.map.size, 0);
  assert.equal(world.local.map.size, 0);
});

test("the client: a test not back within the window's 15 minutes ends as unfinished", async () => {
  const world = windowWorld([
    [200, { token: TOKEN }],
    [200, { authorizationUrl: AUTHORIZE }],
    [200, view({ signInTest: PASSED })],
  ]);
  const result = world.client.test({});
  assert.equal(await settledValue(result), PENDING);
  assert.deepEqual(
    [...world.timers].map((timer) => timer.ms),
    [15 * 60 * 1000],
  );
  world.expire();
  assert.deepEqual(await settledValue(result), {
    kind: "failure",
    message: si.SIGN_IN_TEST_MESSAGES.unfinished,
  });
  assert.equal(world.channels[0].open, false);
  assert.equal(world.session.map.size, 0);
  // Even a return that reaches the handler reads nothing.
  world.channels[0].onmessage?.({
    data: { type: "sign-in-test-returned", nonce: "n-1" },
  });
  await settledValue(Promise.resolve());
  assert.equal(world.requests.length, 2);
});

const KEY = "atlas-admin-sign-in-test";
const openChannels = (world) =>
  world.channels.filter((channel) => channel.open).length;

test("the client: a test cancelled during its request, then a newer test: the old answer leaves the newer test's marks and window alone", async () => {
  let first;
  const world = windowWorld([
    [200, { token: TOKEN }],
    new Promise((resolve) => (first = resolve)),
    [200, { authorizationUrl: AUTHORIZE }],
    [200, view({ signInTest: PASSED })],
  ]);
  const one = world.client.test({});
  assert.equal(await settledValue(one), PENDING);
  world.client.cancelTest();
  const two = world.client.test({});
  assert.equal(await settledValue(two), PENDING);
  first([200, { authorizationUrl: AUTHORIZE }]);
  assert.deepEqual(await one, {
    kind: "failure",
    message: si.SIGN_IN_TEST_MESSAGES.unfinished,
  });
  assert.equal(world.session.map.get(KEY), "n-2");
  assert.equal(JSON.parse(world.local.map.get(KEY)).nonce, "n-2");
  // One named window in a browser: neither handle closed it.
  assert.deepEqual(
    world.popups.map((popup) => popup.closed),
    [0, 0],
  );
  assert.equal(openChannels(world), 1);
  assert.equal(world.timers.size, 1);
  world.post({ type: "sign-in-test-returned", nonce: "n-2" });
  assert.deepEqual(await two, PASSED);
});

test("the client: two overlapping requests leave one wait, and Cancel leaves none", async () => {
  let first;
  const world = windowWorld([
    [200, { token: TOKEN }],
    new Promise((resolve) => (first = resolve)),
    [200, { authorizationUrl: AUTHORIZE }],
  ]);
  const one = world.client.test({});
  assert.equal(await settledValue(one), PENDING);
  const two = world.client.test({});
  assert.equal(await settledValue(two), PENDING);
  first([200, { authorizationUrl: AUTHORIZE }]);
  await assert.rejects(one, (error) => error.name === "AbortError");
  assert.equal(openChannels(world), 1);
  assert.equal(world.timers.size, 1);
  assert.equal(world.session.map.get(KEY), "n-2");
  world.client.cancelTest();
  assert.deepEqual(await two, {
    kind: "failure",
    message: si.SIGN_IN_TEST_MESSAGES.unfinished,
  });
  assert.equal(openChannels(world), 0);
  assert.equal(world.timers.size, 0);
});

test("the tab: leaving it while a test waits stops the wait", async () => {
  const world = windowWorld([
    [200, view()],
    [200, { token: TOKEN }],
    [200, { authorizationUrl: AUTHORIZE }],
  ]);
  const { host, unmount } = await tab(world.client);
  click(action(host, "test-sign-in"));
  await settle();
  assert.ok(host.querySelector('[data-action="cancel-test-sign-in"]'));
  assert.equal(openChannels(world), 1);
  assert.equal(world.timers.size, 1);
  unmount();
  assert.equal(openChannels(world), 0);
  assert.equal(world.timers.size, 0);
  assert.equal(world.session.map.size, 0);
});

test("the model: only what the administrator can change is sent; a provider value needs a test", () => {
  const fixed = sso({
    issuer: si.fixedBy("ATLAS_AUTH_SSO_ISSUER", "https://login.example.org"),
  });
  const initial = si.draftOf(fixed);
  assert.equal(initial.sso.clientSecret, "");
  const request = si.requestOf(initial, fixed);
  assert.ok(!("issuer" in request), "a fixed field is never sent");
  assert.ok(
    !("samlEntryPoint" in request),
    "the other protocol's fields are not sent",
  );
  assert.deepEqual(Object.keys(request).sort(), [
    "administratorGroups",
    "admissionGroups",
    "clientId",
    "clientSecret",
    "groupsClaim",
    "protocol",
  ]);
  assert.equal(si.hasChanges(initial, initial, fixed), false);
  const rotated = {
    ...initial,
    sso: { ...initial.sso, clientSecret: "new-secret" },
  };
  assert.equal(si.hasChanges(rotated, initial, fixed), true);
  assert.equal(si.needsTest(rotated, initial, fixed), true);
  const mapping = {
    ...initial,
    sso: { ...initial.sso, administratorGroups: "atlas-owners" },
  };
  assert.equal(si.hasChanges(mapping, initial, fixed), true);
  assert.equal(si.needsTest(mapping, initial, fixed), false);
  // A fixed field that somehow differs is neither a change nor sent.
  const moved = {
    ...initial,
    sso: { ...initial.sso, issuer: "https://elsewhere.example.org" },
  };
  assert.equal(si.hasChanges(moved, initial, fixed), false);
});

test("the tab: a fixed field shows read-only with its key, the held secret its hint, Save waits for a change", async () => {
  const { client } = fakeClient(
    view({
      sso: sso({
        issuer: si.fixedBy(
          "ATLAS_AUTH_SSO_ISSUER",
          "https://login.example.org",
        ),
      }),
      signInTest: PASSED,
    }),
  );
  const { host, unmount } = await tab(client);
  try {
    assert.equal(section(host).dataset.state, "editable");
    const issuer = field(host, S.issuer);
    assert.equal(issuer.wrapper.dataset.settingFixed, "ATLAS_AUTH_SSO_ISSUER");
    assert.equal(issuer.control.readOnly, true);
    assert.equal(issuer.control.value, "https://login.example.org");
    assert.match(issuer.text, /ATLAS_AUTH_SSO_ISSUER/);
    const secret = field(host, S.clientSecret);
    assert.equal(secret.control.value, "");
    assert.equal(secret.control.readOnly, false);
    assert.match(
      secret.text,
      /A secret is saved\. Leave this empty to keep it\./,
    );
    assert.equal(field(host, S.clientId).control.readOnly, false);
    // No sign-in kind switch, no email and password, no Google here.
    assert.doesNotMatch(host.textContent, /Google|password/i);
    // The last test's result, in plain words.
    assert.match(host.textContent, new RegExp(T.lastTest));
    assert.match(
      host.textContent,
      /You signed in through your identity provider\./,
    );
    assert.equal(action(host, "save-sign-in").disabled, true);
    assert.match(host.textContent, new RegExp(T.noChanges));
    type(field(host, S.administratorGroups).control, "atlas-owners");
    assert.equal(action(host, "save-sign-in").disabled, false);
  } finally {
    unmount();
  }
});

test("the tab: after a provider change Save waits for a passed test of those values, then says when it applies", async () => {
  const { client, calls } = fakeClient();
  const { host, unmount } = await tab(client);
  try {
    type(field(host, S.clientSecret).control, "rotated-secret");
    assert.equal(action(host, "save-sign-in").disabled, true);
    assert.match(host.textContent, new RegExp(T.testFirst));
    click(action(host, "test-sign-in"));
    await settle();
    assert.equal(calls.at(-1).name, "test");
    assert.equal(calls.at(-1).request.clientSecret, "rotated-secret");
    assert.equal(action(host, "save-sign-in").disabled, false);
    click(action(host, "save-sign-in"));
    await settle();
    const saved = calls.at(-1);
    assert.equal(saved.name, "save");
    assert.equal(saved.request.clientSecret, "rotated-secret");
    assert.equal(
      host.querySelector('[data-slot="sign-in-settings-notice"]').textContent,
      "Saved. The new settings apply when Atlas restarts.",
    );
    assert.equal(
      host
        .querySelector('[data-slot="sign-in-settings-notice"]')
        .getAttribute("role"),
      "status",
    );
    // The form starts again from what was saved: the secret is empty, Save waits.
    assert.equal(field(host, S.clientSecret).control.value, "");
    assert.equal(action(host, "save-sign-in").disabled, true);
  } finally {
    unmount();
  }
});

test("the tab: while a test waits, Cancel test stops it, says so plainly and frees Save", async () => {
  let finish;
  const { client, calls } = fakeClient(view({ signInTest: PASSED }), {
    test: (request) => {
      calls.push({ name: "test", request });
      return new Promise((resolve) => (finish = resolve));
    },
  });
  const { host, unmount } = await tab(client);
  try {
    assert.equal(
      host.querySelector('[data-action="cancel-test-sign-in"]'),
      null,
    );
    type(field(host, S.administratorGroups).control, "atlas-owners");
    assert.equal(action(host, "save-sign-in").disabled, false);
    click(action(host, "test-sign-in"));
    await settle();
    assert.equal(action(host, "save-sign-in").disabled, true);
    const cancel = action(host, "cancel-test-sign-in");
    assert.equal(cancel.textContent, T.cancelTest);
    // Quiet: only Save is the accent; Cancel is the gray plate, as Test is.
    assert.match(cancel.className, /\bbg-secondary\b/);
    assert.match(action(host, "save-sign-in").className, /\bbg-primary\b/);
    assert.doesNotMatch(cancel.className, /\bbg-primary\b/);
    click(cancel);
    await settle();
    assert.deepEqual(
      calls.filter((call) => call.name === "cancelTest"),
      [{ name: "cancelTest" }],
    );
    assert.equal(
      host.querySelector('[data-action="cancel-test-sign-in"]'),
      null,
    );
    assert.equal(action(host, "save-sign-in").disabled, false);
    assert.equal(document.activeElement, action(host, "test-sign-in"));
    assert.match(host.textContent, new RegExp(T.testCancelled));
    assert.doesNotMatch(host.textContent, new RegExp(T.testing));
    // The stopped test's late answer changes nothing.
    finish({ kind: "failure", message: "The provider refused the client ID." });
    await settle();
    assert.doesNotMatch(
      host.textContent,
      /The provider refused the client ID\./,
    );
    assert.equal(action(host, "save-sign-in").disabled, false);
  } finally {
    unmount();
  }
});

test("the tab: a refused save shows the server's sentence as an alert", async () => {
  const { client } = fakeClient(view(), {
    save: async () => {
      throw new si.ManagedApiError(
        422,
        "validation-failed",
        "Test sign-in with these settings before saving them.",
      );
    },
  });
  const { host, unmount } = await tab(client);
  try {
    type(field(host, S.groupsClaim).control, "roles");
    click(action(host, "save-sign-in"));
    await settle();
    const alert = host.querySelector('[role="alert"]');
    assert.ok(alert);
    assert.match(
      alert.textContent,
      /Test sign-in with these settings before saving them\./,
    );
  } finally {
    unmount();
  }
});

test("the tab: where the settings cannot be changed, the server's sentence and no form", async () => {
  const message =
    "This deployment's sign-in is set by its environment keys only.";
  const { client } = fakeClient(
    view({
      editable: false,
      reason: "settings-not-stored",
      message,
      sso: null,
    }),
  );
  const { host, unmount } = await tab(client);
  try {
    assert.equal(section(host).dataset.state, "unavailable");
    assert.equal(
      host.querySelector('[data-slot="sign-in-settings-unavailable"]')
        .textContent,
      message,
    );
    assert.equal(host.querySelectorAll("input, textarea").length, 0);
    assert.equal(host.querySelector('[data-action="save-sign-in"]'), null);
    assert.equal(host.querySelector('[data-action="test-sign-in"]'), null);
  } finally {
    unmount();
  }
});

test("the return path: the test's window reports and closes; any other visit opens Settings on Sign-in", () => {
  const storage = () => {
    const map = new Map();
    return {
      map,
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  };
  const posted = [];
  const channel = () => ({
    postMessage: (m) => posted.push(m),
    close() {},
    onmessage: null,
  });
  const local = storage();
  const session = storage();
  const env = {
    localStorage: local,
    sessionStorage: session,
    channel,
    now: () => 1000,
  };
  assert.equal(si.reportSignInTestReturn(env), false, "no marker, no report");
  local.setItem(
    "atlas-admin-sign-in-test",
    JSON.stringify({ nonce: "n-1", at: 900 }),
  );
  session.setItem("atlas-admin-sign-in-test", "n-1");
  assert.equal(
    si.reportSignInTestReturn(env),
    false,
    "the page that started it is not the window",
  );
  session.removeItem("atlas-admin-sign-in-test");
  assert.equal(si.reportSignInTestReturn(env), true);
  assert.deepEqual(posted, [{ type: "sign-in-test-returned", nonce: "n-1" }]);
  assert.equal(local.map.size, 0);

  const root = document.createElement("div");
  let closed = 0;
  const close = window.close;
  window.close = () => closed++;
  try {
    window.history.replaceState(null, "", "/administration/sign-in-test");
    assert.equal(
      si.takeSignInTestReturn(root, () => true),
      true,
    );
    assert.equal(closed, 1);
    assert.equal(
      root.querySelector('[data-slot="sign-in-test-returned"]').textContent,
      si.SIGN_IN_TEST_MESSAGES.done,
    );
    assert.equal(
      si.takeSignInTestReturn(root, () => false),
      false,
    );
    assert.equal(window.location.pathname, "/");
    assert.equal(window.location.hash, si.SIGN_IN_SETTINGS_HASH);
    assert.equal(
      si.takeSignInTestReturn(root, () => true),
      false,
      "elsewhere nothing happens",
    );
  } finally {
    window.close = close;
  }
});
