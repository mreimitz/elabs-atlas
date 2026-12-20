/**
 * DG-400 S4: Settings → Administration → Provisioning.
 *
 * - the tab is an Administration tab under its label, after Audit, for administrators only;
 * - the token rules the screen states (the five-token cap, 1 to 730 days, 365 by default) and the
 *   SCIM base path are the server's own;
 * - the client: request paths, methods, the CSRF header and a body of exactly
 *   `{name, expiresInDays}`; a malformed answer refused; an unknown token's revoke is gone either
 *   way; the cap's 409 reaches the caller as `conflict`;
 * - the model: a name of one line, 1 to 64 characters; whole days within the bounds;
 * - the create flow: the secret is forgotten when the dialog closes, and an answer that lands
 *   after it closed is dropped;
 * - the tab: the SCIM base address with Copy; at five tokens Create is off and the cap's sentence
 *   says why, and the server's 409 says the same; the secret is shown once and is gone from the
 *   page (and was never written to storage) once the dialog closes; Revoke removes the row; a
 *   server without provisioning says so in plain words.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
// Storage spies: nothing on this screen may write the secret (or anything) to storage.
const writes = [];
const storage = (name) => {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      writes.push({ name, key, value });
      map.set(key, value);
    },
    removeItem: (key) => map.delete(key),
  };
};
globalThis.localStorage = storage("localStorage");
globalThis.sessionStorage = storage("sessionStorage");
// A browser DOM (jsdom) first: the dialogs draw in a portal, and Radix picks its layout effect
// when it is first imported.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://atlas.example.org/#settings&tab=provisioning",
});
for (const name of ["localStorage", "sessionStorage"])
  Object.defineProperty(dom.window, name, {
    configurable: true,
    value: globalThis[name],
  });
dom.window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = dom.window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
// Node has its own; React and Radix dispatch jsdom's.
for (const name of [
  "Event",
  "CustomEvent",
  "KeyboardEvent",
  "MouseEvent",
  "FocusEvent",
  "HTMLElement",
  "HTMLInputElement",
  "Element",
  "Node",
])
  globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const pv = (
  await runnerImport(`${root}/scripts/tests/helpers/provisioning-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { managedSession } = await import("./helpers/managed-ui-fixtures.mjs");
const server = await import("../../server/managed/provisioning-tokens.mjs");

const P = pv.PROVISIONING_LABELS;
const ORIGIN = "https://atlas.example.org";
const ROOT = "/api/v1/admin/provisioning-tokens";

let made = 0;
function token(overrides = {}) {
  made += 1;
  const n = String(made).padStart(12, "0");
  return {
    id: `00000000-0000-4000-8000-${n}`,
    name: `Directory ${made}`,
    prefix: `atlas-scim-${String(made).padStart(6, "a")}`,
    createdAt: "2026-12-01T10:00:00.000Z",
    createdBy: "person-1",
    expiresAt: "2027-12-01T10:00:00.000Z",
    lastUsedAt: null,
    ...overrides,
  };
}
const secretOf = (t) => `${t.prefix}${"Q".repeat(37)}`;

/** A recording fake of the provisioning client, over an in-memory list. */
function fakeClient(items = [], overrides = {}) {
  const calls = [];
  let list = [...items];
  const client = {
    list: async () => {
      calls.push({ name: "list" });
      return [...list];
    },
    create: async (input) => {
      calls.push({ name: "create", input });
      const created = token({ name: input.name });
      list = [created, ...list];
      return { token: created, secret: secretOf(created) };
    },
    revoke: async (id) => {
      calls.push({ name: "revoke", id });
      list = list.filter((t) => t.id !== id);
    },
    ...overrides,
  };
  return { client, calls };
}

const until = async (check, what) => {
  for (let tries = 0; tries < 60; tries += 1) {
    if (check()) return;
    await act(async () => await new Promise((done) => setTimeout(done, 20)));
  }
  assert.fail(`timed out waiting for ${what}`);
};
const click = (element) =>
  act(async () =>
    element.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    ),
  );
async function type(field, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(field, value);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

/** The tab, mounted, after its first read. */
async function tab(client, props = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(pv.AdminProvisioningTab, { client, publicOrigin: ORIGIN, ...props }),
    ),
  );
  await until(
    () =>
      host.querySelector('[data-settings-section="provisioning"]')?.dataset
        .state !== "loading",
    "the first read",
  );
  return {
    host,
    section: () => host.querySelector('[data-settings-section="provisioning"]'),
    async unmount() {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

const createDialog = () =>
  document.querySelector('[data-slot="provisioning-token-create"]');
const revokeDialog = () =>
  document.querySelector('[data-slot="provisioning-token-revoke"]');
const createButton = (host) =>
  host.querySelector('[data-action="create-provisioning-token"]');

/** Create… → a name → Create token; resolves once the dialog shows the secret or an error. */
async function createThroughDialog(host, name) {
  await click(createButton(host));
  await until(() => createDialog() !== null, "the create dialog");
  await type(createDialog().querySelector('input[name="name"]'), name);
  await click(
    createDialog().querySelector('[data-slot="dialog-shell-primary"]'),
  );
  await until(
    () =>
      createDialog()?.querySelector(
        '[data-slot="provisioning-token-secret"], [data-slot="provisioning-token-create-error"]',
      ),
    "the secret or an error",
  );
}

// ---------------------------------------------------------------------------------------

test("Provisioning is an Administration tab after Audit, for administrators only", () => {
  assert.equal(pv.SETTINGS_TAB_LABELS.provisioning, "Provisioning");
  const at = pv.ADMIN_TABS.indexOf("provisioning");
  assert.ok(at > 0);
  assert.equal(pv.ADMIN_TABS[at - 1], "audit");
  const admin = {
    ...managedSession(),
    deploymentRole: "platform-administrator",
  };
  assert.ok(pv.visibleTabs(admin).includes("provisioning"));
  assert.ok(!pv.visibleTabs(managedSession()).includes("provisioning"));
  assert.ok(!pv.visibleTabs(null).includes("provisioning"));
  assert.equal(pv.settingsTabOf("provisioning"), "provisioning");
});

test("the screen's token rules and SCIM path are the server's own", () => {
  assert.equal(
    pv.PROVISIONING_TOKEN_RULES.limit,
    server.PROVISIONING_TOKEN_LIMIT,
  );
  assert.deepEqual(
    { ...pv.PROVISIONING_TOKEN_RULES.days },
    { ...server.PROVISIONING_TOKEN_DAYS },
  );
  // The SCIM module loads the identity provider's plugin; its constant is read as text.
  const scim = readFileSync(
    `${root}/server/managed/identity-port/scim.mjs`,
    "utf8",
  );
  const path = /export const SCIM_BASE_PATH = "([^"]+)";/.exec(scim)?.[1];
  assert.equal(pv.SCIM_BASE_PATH, path);
  assert.equal(
    pv.scimBaseAddress(`${ORIGIN}/`),
    `${ORIGIN}/api/identity/better-auth/scim/v2`,
  );
  // The sentences quote the rules, not numbers of their own.
  const { limit, days } = pv.PROVISIONING_TOKEN_RULES;
  assert.equal(
    P.atLimit,
    `${limit} tokens are active, the most allowed. Revoke one to create another.`,
  );
  assert.equal(P.count(2), `2 of ${limit} active tokens`);
  assert.equal(P.daysHint, `From ${days.min} to ${days.max} days.`);
});

/** A fetch that records each request and answers from `answers` in order. */
function recordingFetch(answers) {
  const requests = [];
  const fetch = async (url, init = {}) => {
    requests.push({ url, ...init });
    const [status, body] = answers.shift() ?? [500, null];
    return status === 204
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        });
  };
  return { fetch, requests };
}
const CSRF = "c".repeat(40);

test("the client lists, creates with the CSRF token and revokes; an unknown token is gone either way", async () => {
  const one = token({ name: "Company directory" });
  const { fetch, requests } = recordingFetch([
    [200, { items: [one] }],
    [200, { token: CSRF }],
    [201, { token: one, secret: secretOf(one) }],
    [204],
    [404, { error: "No such token.", code: "not-found", requestId: "req-2" }],
  ]);
  const client = pv.createProvisioningClient(fetch);
  assert.deepEqual(await client.list(), [one]);
  const created = await client.create({
    name: "Company directory",
    expiresInDays: 30,
  });
  assert.deepEqual(created, { token: one, secret: secretOf(one) });
  await client.revoke(one.id);
  await client.revoke(one.id);
  assert.deepEqual(
    requests.map(({ url, method }) => `${method ?? "GET"} ${url}`),
    [
      `GET ${ROOT}`,
      "GET /api/auth/csrf",
      `POST ${ROOT}`,
      `DELETE ${ROOT}/${one.id}`,
      `DELETE ${ROOT}/${one.id}`,
    ],
  );
  const post = requests[2];
  assert.equal(post.headers["X-CSRF-Token"], CSRF);
  assert.deepEqual(JSON.parse(post.body), {
    name: "Company directory",
    expiresInDays: 30,
  });
  assert.equal(requests[3].headers["X-CSRF-Token"], CSRF);
  assert.equal(requests[3].body, undefined);
  for (const request of requests) {
    assert.equal(request.credentials, "same-origin");
    assert.equal(request.redirect, "error");
  }
});

test("the client refuses a malformed answer and hands the cap's 409 on as conflict", async () => {
  const one = token();
  const malformed = [
    { items: [{ ...one, prefix: "nope" }] },
    { items: [{ ...one, id: "1" }] },
    { items: "x" },
  ];
  for (const body of malformed)
    await assert.rejects(
      pv.createProvisioningClient(recordingFetch([[200, body]]).fetch).list(),
      (error) => error.code === "invalid-response",
    );
  // A secret that is not the token's own is refused, never shown.
  await assert.rejects(
    pv
      .createProvisioningClient(
        recordingFetch([
          [200, { token: CSRF }],
          [201, { token: one, secret: `atlas-scim-zzzzzz${"Q".repeat(37)}` }],
        ]).fetch,
      )
      .create({ name: "x", expiresInDays: 1 }),
    (error) => error.code === "invalid-response",
  );
  const refused = pv.createProvisioningClient(
    recordingFetch([
      [200, { token: CSRF }],
      [
        409,
        {
          error: "Five tokens are active.",
          code: "conflict",
          requestId: "req-1",
        },
      ],
    ]).fetch,
  );
  await assert.rejects(
    refused.create({ name: "x", expiresInDays: 1 }),
    (error) => {
      assert.equal(pv.createTokenErrorMessage(error), P.atLimit);
      return error.status === 409;
    },
  );
});

test("names are one line of 1 to 64 characters; days are whole and within the bounds", () => {
  assert.equal(pv.tokenNameProblem("Company directory"), null);
  assert.equal(pv.tokenNameProblem("   "), "required");
  assert.equal(pv.tokenNameProblem("two\nlines"), "required");
  assert.equal(pv.tokenNameProblem("x".repeat(64)), null);
  assert.equal(pv.tokenNameProblem("x".repeat(65)), "too-long");
  const { min, max } = pv.PROVISIONING_TOKEN_RULES.days;
  assert.equal(pv.tokenDays(String(min)), min);
  assert.equal(pv.tokenDays(String(max)), max);
  assert.equal(pv.tokenDays(String(min - 1)), null);
  assert.equal(pv.tokenDays(String(max + 1)), null);
  assert.equal(pv.tokenDays("1.5"), null);
  assert.equal(pv.tokenDays(""), null);
  const five = Array.from({ length: pv.PROVISIONING_TOKEN_RULES.limit }, () =>
    token(),
  );
  assert.equal(pv.atTokenLimit(five.slice(1)), false);
  assert.equal(pv.atTokenLimit(five), true);
});

test("the create flow forgets the secret on close and drops an answer that lands after it", async () => {
  const one = token();
  const flow = pv.createTokenFlow(async () => ({
    token: one,
    secret: secretOf(one),
  }));
  flow.open();
  assert.deepEqual(await flow.submit({ name: "a", expiresInDays: 1 }), {
    kind: "shown",
    token: one,
  });
  assert.equal(flow.store.get().created.secret, secretOf(one));
  flow.close();
  assert.equal(flow.store.get().created, null);

  let release;
  const late = pv.createTokenFlow(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  late.open();
  const answer = late.submit({ name: "a", expiresInDays: 1 });
  assert.equal(late.mayClose(), false);
  assert.deepEqual(await late.submit({ name: "b", expiresInDays: 1 }), {
    kind: "busy",
  });
  late.close();
  release({ token: one, secret: secretOf(one) });
  assert.deepEqual(await answer, { kind: "dropped", token: one });
  assert.deepEqual(late.store.get(), { pending: false, created: null });
});

test("the tab shows the SCIM base address and the tokens, each with a named Revoke", async () => {
  const one = token({ name: "Company directory" });
  const view = await tab(fakeClient([one]).client);
  try {
    assert.equal(view.section().dataset.state, "ready");
    const address = view.host.querySelector('[data-slot="scim-base-address"]');
    assert.equal(address.value, `${ORIGIN}/api/identity/better-auth/scim/v2`);
    assert.equal(address.readOnly, true);
    assert.ok(
      view.host.querySelector('[data-action="copy-scim-base-address"]'),
    );
    const rows = view.host.querySelectorAll('[data-slot="provisioning-token"]');
    assert.equal(rows.length, 1);
    assert.match(rows[0].textContent, /Company directory/);
    assert.match(rows[0].textContent, new RegExp(`${one.prefix}…`));
    assert.match(rows[0].textContent, /Never/);
    assert.equal(
      rows[0]
        .querySelector('[data-action="revoke-provisioning-token"]')
        .getAttribute("aria-label"),
      "Revoke Company directory",
    );
    assert.equal(
      view.host.querySelector('[data-slot="provisioning-count"]').textContent,
      P.count(1),
    );
    assert.equal(createButton(view.host).disabled, false);
    // Booleans, never elements: a failing comparison would print the whole jsdom window.
    assert.ok(
      !view.host.querySelector('[data-slot="provisioning-at-limit"]'),
      "no cap sentence below the cap",
    );
  } finally {
    await view.unmount();
  }
});

test("at five tokens Create is off and the cap's sentence says why", async () => {
  const five = Array.from({ length: pv.PROVISIONING_TOKEN_RULES.limit }, () =>
    token(),
  );
  const view = await tab(fakeClient(five).client);
  try {
    assert.equal(createButton(view.host).disabled, true);
    assert.equal(
      view.host.querySelector('[data-slot="provisioning-at-limit"]')
        .textContent,
      P.atLimit,
    );
  } finally {
    await view.unmount();
  }
});

test("the server's 409 at the cap shows the cap's sentence in the dialog", async () => {
  const { client } = fakeClient([], {
    create: async () => {
      throw new pv.ManagedApiError(409, "conflict", "Too many.");
    },
  });
  const view = await tab(client);
  try {
    await createThroughDialog(view.host, "Company directory");
    const error = createDialog().querySelector(
      '[data-slot="provisioning-token-create-error"]',
    );
    assert.equal(error.textContent, P.atLimit);
  } finally {
    await view.unmount();
  }
});

test("the secret shows once, is never stored, and is gone from the page once the dialog closes", async () => {
  const { client, calls } = fakeClient();
  const view = await tab(client);
  try {
    writes.length = 0;
    await createThroughDialog(view.host, "  Company directory ");
    assert.deepEqual(calls.at(-1), {
      name: "create",
      input: {
        name: "Company directory",
        expiresInDays: pv.PROVISIONING_TOKEN_RULES.days.default,
      },
    });
    const created = view.host.querySelector('[data-slot="provisioning-token"]');
    assert.ok(created, "the new token is listed");
    const secret = secretOf(
      (await client.list()).find((t) => t.name === "Company directory"),
    );
    const value = createDialog().querySelector(
      '[data-slot="provisioning-token-secret-value"]',
    );
    assert.equal(value.value, secret);
    assert.equal(value.readOnly, true);
    assert.ok(
      createDialog().querySelector(
        '[data-action="copy-provisioning-token-secret-value"]',
      ),
    );
    assert.equal(
      createDialog().querySelector('[data-slot="dialog-title"]').textContent,
      P.secretTitle,
    );
    // The list never carries it.
    assert.doesNotMatch(view.host.innerHTML, new RegExp(secret));

    await click(
      createDialog().querySelector('[data-slot="dialog-shell-close"]'),
    );
    await until(() => createDialog() === null, "the dialog to close");
    assert.doesNotMatch(document.body.innerHTML, new RegExp(secret));

    // Reopened: the empty form, no secret.
    await click(createButton(view.host));
    await until(() => createDialog() !== null, "the create dialog again");
    assert.ok(
      !createDialog().querySelector('[data-slot="provisioning-token-secret"]'),
      "no secret on reopening",
    );
    assert.equal(createDialog().querySelector('input[name="name"]').value, "");
    assert.doesNotMatch(document.body.innerHTML, new RegExp(secret));
    assert.deepEqual(writes, []);
  } finally {
    await view.unmount();
  }
});

test("a session may end while the create dialog is open (DG-617: from the first SCIM write on, groups decide): the form says so, and sign-in waits until the secret's dialog closes", async () => {
  pv.resetSessionEndForTests();
  let signIn = 0;
  pv.onSessionEnded(() => signIn++);
  pv.armSessionEnd();
  // The creator's own session ends while the create is out (the provider wrote with another
  // token, so groups now decide admission).
  const { client } = fakeClient();
  const create = client.create;
  client.create = async (input) => {
    pv.noteAuthRefusal(401, "authentication-required");
    return create(input);
  };
  const view = await tab(client);
  try {
    await click(createButton(view.host));
    await until(() => createDialog() !== null, "the create dialog");
    assert.equal(
      createDialog().querySelector(
        '[data-slot="provisioning-token-admission-warning"]',
      )?.textContent,
      P.admissionWarning,
    );
    await type(createDialog().querySelector('input[name="name"]'), "Directory");
    await click(
      createDialog().querySelector('[data-slot="dialog-shell-primary"]'),
    );
    await until(
      () =>
        createDialog()?.querySelector(
          '[data-slot="provisioning-token-secret"]',
        ),
      "the secret",
    );
    // And again while the secret shows (a background request refused).
    pv.noteAuthRefusal(401, "authentication-required");
    assert.equal(signIn, 0, "no sign-in screen while the secret shows");
    assert.equal(pv.sessionEnded(), false);
    await click(
      createDialog().querySelector('[data-slot="dialog-shell-close"]'),
    );
    await until(() => createDialog() === null, "the dialog to close");
    assert.equal(signIn, 1, "the sign-in screen shows once the dialog closed");
  } finally {
    await view.unmount();
    pv.resetSessionEndForTests();
  }
});

test("a refused create lets a session end show at once", async () => {
  pv.resetSessionEndForTests();
  let signIn = 0;
  pv.onSessionEnded(() => signIn++);
  pv.armSessionEnd();
  const { client } = fakeClient([], {
    create: async () => {
      throw new pv.ManagedApiError(503, "service-unavailable", "Try again.");
    },
  });
  const view = await tab(client);
  try {
    await createThroughDialog(view.host, "Directory");
    assert.ok(
      createDialog()?.querySelector(
        '[data-slot="provisioning-token-create-error"]',
      ),
      "the error shows",
    );
    pv.noteAuthRefusal(401, "authentication-required");
    assert.equal(signIn, 1, "no secret on screen, nothing to wait for");
  } finally {
    await view.unmount();
    pv.resetSessionEndForTests();
  }
});

test("Revoke asks first, then removes the token", async () => {
  const one = token({ name: "Company directory" });
  const { client, calls } = fakeClient([one, token()]);
  const view = await tab(client);
  try {
    const row = () => view.host.querySelector(`[data-token-id="${one.id}"]`);
    await click(
      row().querySelector('[data-action="revoke-provisioning-token"]'),
    );
    await until(() => revokeDialog() !== null, "the revoke dialog");
    assert.equal(
      revokeDialog().querySelector('[data-slot="dialog-title"]').textContent,
      P.revokeTitle("Company directory"),
    );
    assert.equal(calls.filter((c) => c.name === "revoke").length, 0);
    await click(
      revokeDialog().querySelector('[data-slot="dialog-shell-primary"]'),
    );
    await until(() => row() === null, "the row to go");
    assert.deepEqual(calls.at(-1), { name: "revoke", id: one.id });
    assert.equal(
      view.host.querySelectorAll('[data-slot="provisioning-token"]').length,
      1,
    );
  } finally {
    await view.unmount();
  }
});

test("a server without provisioning says so in plain words and offers nothing", async () => {
  const { client } = fakeClient([], {
    list: async () => {
      throw new pv.ManagedApiError(404, "not-found", "Not found.");
    },
  });
  const view = await tab(client);
  try {
    assert.equal(view.section().dataset.state, "unavailable");
    assert.equal(
      view.host.querySelector('[data-slot="provisioning-unavailable"]')
        .textContent,
      P.unavailable,
    );
    assert.ok(!createButton(view.host), "no Create");
    assert.ok(
      !view.host.querySelector('[data-slot="scim-base-address"]'),
      "no SCIM address",
    );
  } finally {
    await view.unmount();
  }
});

test("paused: Create and Revoke wait", async () => {
  const view = await tab(fakeClient([token()]).client, { paused: true });
  try {
    assert.equal(createButton(view.host).disabled, true);
    assert.equal(
      view.host.querySelector('[data-action="revoke-provisioning-token"]')
        .disabled,
      true,
    );
  } finally {
    await view.unmount();
  }
});
