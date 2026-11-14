/**
 * DG-82 UI: personal API keys in Settings → Personal (owner decisions of 2026-10-04).
 *
 * Every response fixture is first validated with ajv against the agreed shapes
 * (helpers/settings-ui-shapes.mjs); the strict guards must accept exactly those bodies and
 * refuse what the shapes refuse. The client runs against a scripted fetch: no network. The
 * secret of a new key must come back to the caller once and never land in a store or storage.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  errorBody,
  managedSession,
  respond,
  scriptedFetch,
} from "./helpers/managed-ui-fixtures.mjs";
import {
  SECRET,
  apiKey,
  shapeValidator,
} from "./helpers/settings-ui-shapes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// Storage spies: nothing in this flow may write the secret (or anything) to storage.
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
// A browser DOM (jsdom), so the create dialog, which draws in a portal, can be mounted. Its
// storage is the spies above. Radix picks its layout effect when it is first imported: the DOM
// comes first.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://atlas.example.test/#home",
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
globalThis.window = dom.window;
globalThis.document = dom.window.document;
// Node has its own; React and Radix dispatch jsdom's.
globalThis.Event = dom.window.Event;
globalThis.CustomEvent = dom.window.CustomEvent;
globalThis.KeyboardEvent = dom.window.KeyboardEvent;
globalThis.MouseEvent = dom.window.MouseEvent;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import("react-dom/client");
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/settings-ui-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const guards = ui.apiKeyGuards;

function valid(name, body, guard) {
  const validate = shapeValidator(name);
  assert.equal(
    validate(body),
    true,
    `${name} fixture: ${JSON.stringify(validate.errors)}`,
  );
  return guard(body);
}

function refused(name, body, guard) {
  assert.equal(shapeValidator(name)(body), false, `${name} shape accepts`);
  assert.throws(() => guard(body), /Unexpected managed response/);
}

const keysPath = "/api/v1/me/api-keys";
const csrf = () => respond(200, { token: CSRF });

/** A managed client over a scripted fetch, installed as the one the UI uses. */
function install(routes) {
  const scripted = scriptedFetch({ "GET /api/auth/csrf": csrf, ...routes });
  ui.configureManaged({ client: ui.createManagedClient(scripted.fetcher) });
  ui.apiKeysActions.reset();
  return scripted;
}

test("API key guards accept the agreed shapes unchanged", () => {
  const key = apiKey();
  assert.deepEqual(valid("ApiKey", key, guards.parseApiKey), key);
  const used = apiKey({
    expiresAt: null,
    lastUsedAt: "2026-10-04T07:59:00.120Z",
  });
  assert.deepEqual(valid("ApiKey", used, guards.parseApiKey), used);
  const expired = apiKey({ status: "expired", name: "x" });
  assert.deepEqual(valid("ApiKey", expired, guards.parseApiKey), expired);
  const list = { items: [key, used, expired], limit: 5 };
  assert.deepEqual(valid("ApiKeyList", list, guards.parseApiKeyList), list);
  const empty = { items: [], limit: 5 };
  assert.deepEqual(valid("ApiKeyList", empty, guards.parseApiKeyList), empty);
  const created = { key, secret: SECRET };
  assert.deepEqual(
    valid("CreatedApiKey", created, guards.parseCreatedApiKey),
    created,
  );
  // The validity choices are exactly the agreed ones, shortest first, and each is accepted.
  assert.deepEqual(
    [...guards.API_KEY_VALIDITIES],
    ["7d", "30d", "90d", "180d", "1y", "never"],
  );
  for (const validity of guards.API_KEY_VALIDITIES)
    assert.equal(
      shapeValidator("CreateApiKeyRequest")({ name: "k", validity }),
      true,
    );
  assert.equal(
    shapeValidator("CreateApiKeyRequest")({ name: "k", validity: "2y" }),
    false,
  );
});

test("API key guards refuse what the agreed shapes refuse", () => {
  refused("ApiKey", { ...apiKey(), extra: true }, guards.parseApiKey);
  const { lastUsedAt: _drop, ...missing } = apiKey();
  refused("ApiKey", missing, guards.parseApiKey);
  refused("ApiKey", apiKey({ name: "" }), guards.parseApiKey);
  refused("ApiKey", apiKey({ name: "n".repeat(65) }), guards.parseApiKey);
  refused("ApiKey", apiKey({ prefix: "atlas_k1a2b" }), guards.parseApiKey);
  refused("ApiKey", apiKey({ prefix: "atlas k1a2b3" }), guards.parseApiKey);
  refused("ApiKey", apiKey({ status: "revoked" }), guards.parseApiKey);
  refused("ApiKey", apiKey({ createdAt: "yesterday" }), guards.parseApiKey);
  refused("ApiKey", apiKey({ expiresAt: 0 }), guards.parseApiKey);
  refused("ApiKeyList", { items: [], limit: 0 }, guards.parseApiKeyList);
  refused("ApiKeyList", { items: [] }, guards.parseApiKeyList);
  refused(
    "CreatedApiKey",
    { key: apiKey(), secret: "atlas_k1 a2b3c4d5" },
    guards.parseCreatedApiKey,
  );
  refused(
    "CreatedApiKey",
    { key: apiKey(), secret: "short" },
    guards.parseCreatedApiKey,
  );
  refused("CreatedApiKey", { key: apiKey() }, guards.parseCreatedApiKey);
});

test("the client lists, creates and revokes keys with the session's CSRF token", async () => {
  const key = apiKey();
  const scripted = install({
    [`GET ${keysPath}`]: () => respond(200, { items: [key], limit: 5 }),
    [`POST ${keysPath}`]: () => respond(201, { key, secret: SECRET }),
    [`DELETE ${keysPath}/${key.id}`]: () => respond(204),
  });
  const client = ui.createManagedClient(scripted.fetcher);
  assert.deepEqual(await client.listApiKeys(), { items: [key], limit: 5 });
  const created = await client.createApiKey({
    name: "Laptop",
    validity: "90d",
  });
  assert.equal(created.secret, SECRET);
  await client.revokeApiKey(key.id);

  const post = scripted.calls.find((c) => c.key === `POST ${keysPath}`);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(post.headers.get("Content-Type"), "application/json");
  assert.equal(post.headers.get("If-Match"), null);
  const body = JSON.parse(post.body);
  assert.deepEqual(body, { name: "Laptop", validity: "90d" });
  assert.equal(shapeValidator("CreateApiKeyRequest")(body), true);
  const del = scripted.calls.find((c) => c.key.startsWith("DELETE"));
  assert.equal(del.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(del.body, null);
  const get = scripted.calls.find((c) => c.key === `GET ${keysPath}`);
  assert.equal(get.headers.get("X-CSRF-Token"), null);
  for (const call of scripted.calls) {
    assert.equal(call.init.credentials, "same-origin");
    assert.equal(call.init.cache, "no-store");
  }
  // A key ID that is not a canonical UUID is never sent.
  await assert.rejects(client.revokeApiKey("../admin"), {
    code: "invalid-request",
  });
});

test("the key list loads, and a server without keys reads as not available yet", async () => {
  const key = apiKey();
  install({
    [`GET ${keysPath}`]: () => respond(200, { items: [key], limit: 5 }),
  });
  await ui.apiKeysActions.load();
  assert.equal(ui.apiKeysStore.get().status, "ready");
  assert.deepEqual(ui.apiKeysStore.get().items, [key]);
  assert.equal(ui.apiKeysStore.get().limit, 5);

  for (const [status, code] of [
    [404, "not-found"],
    [401, "authentication-required"],
  ]) {
    install({
      [`GET ${keysPath}`]: () => respond(status, errorBody(code)),
    });
    await ui.apiKeysActions.load();
    assert.equal(ui.apiKeysStore.get().status, "unavailable", `${status}`);
  }

  install({
    [`GET ${keysPath}`]: () =>
      respond(503, errorBody("service-unavailable", "Down.")),
  });
  await ui.apiKeysActions.load();
  assert.equal(ui.apiKeysStore.get().status, "error");
  // The server's own outage sentence, with the request's reference (owner report 2026-10-21).
  assert.equal(ui.apiKeysStore.get().error, "Down. Reference req-1.");

  // A body outside the agreed shape is refused as a whole.
  install({
    [`GET ${keysPath}`]: () =>
      respond(200, { items: [{ ...key, secret: SECRET }], limit: 5 }),
  });
  await ui.apiKeysActions.load();
  assert.equal(ui.apiKeysStore.get().status, "error");
  assert.deepEqual(ui.apiKeysStore.get().items, []);
});

test("a new key's secret goes back to the caller once and is never stored", async () => {
  const before = apiKey({ name: "Old" });
  const key = apiKey({ name: "Laptop" });
  // The server lists the new key once it exists (the list is read again after a create).
  let listed = [before];
  install({
    [`GET ${keysPath}`]: () => respond(200, { items: listed, limit: 5 }),
    [`POST ${keysPath}`]: () => {
      listed = [key, before];
      return respond(201, { key, secret: SECRET });
    },
  });
  await ui.apiKeysActions.load();
  writes.length = 0;
  const created = await ui.apiKeysActions.create({
    name: "Laptop",
    validity: "never",
  });
  assert.equal(created.secret, SECRET);
  assert.deepEqual(
    ui.apiKeysStore.get().items.map((k) => k.name),
    ["Laptop", "Old"],
  );
  assert.doesNotMatch(JSON.stringify(ui.apiKeysStore.get()), /k1a2b3c4d5/);
  assert.deepEqual(writes, []);
});

/** A promise the test settles by hand. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("the create dialog's flow: never dismissed while the create is out; the secret only while shown", async () => {
  const answer = { key: apiKey({ name: "Laptop" }), secret: SECRET };
  assert.equal(shapeValidator("CreatedApiKey")(answer), true);
  const sent = [];
  const gate = deferred();
  const flow = ui.createKeyFlow((input) => {
    sent.push(input);
    return gate.promise;
  });
  flow.open();
  assert.deepEqual(flow.store.get(), { pending: false, created: null });
  assert.equal(flow.mayClose(), true);

  // While the create is out the dialog may not close, and a second submit sends nothing.
  const first = flow.submit({ name: "Laptop", validity: "30d" });
  assert.equal(flow.store.get().pending, true);
  assert.equal(flow.mayClose(), false);
  assert.deepEqual(await flow.submit({ name: "Again", validity: "7d" }), {
    kind: "busy",
  });
  assert.deepEqual(sent, [{ name: "Laptop", validity: "30d" }]);

  // Answered while shown: the secret stays in the flow until the dialog closes.
  gate.resolve(answer);
  assert.deepEqual(await first, { kind: "shown" });
  assert.equal(flow.store.get().created.secret, SECRET);
  assert.equal(flow.mayClose(), true);
  flow.close();
  assert.deepEqual(flow.store.get(), { pending: false, created: null });

  // A refusal while shown is the caller's to explain; nothing is held.
  const refused = ui.createKeyFlow(() =>
    Promise.reject(new ui.ManagedApiError(409, "conflict", "Limit")),
  );
  refused.open();
  const outcome = await refused.submit({ name: "Sixth", validity: "7d" });
  assert.equal(outcome.kind, "failed");
  assert.equal(outcome.error.status, 409);
  assert.deepEqual(refused.store.get(), { pending: false, created: null });
});

test("an answer that lands after the dialog closed is dropped, and reopening shows the form", async () => {
  const key = apiKey({ name: "Laptop" });
  const gate = deferred();
  const flow = ui.createKeyFlow(() => gate.promise);
  flow.open();
  const out = flow.submit({ name: "Laptop", validity: "30d" });
  // Settings closed underneath (browser Back): the dialog unmounts and closes the flow.
  flow.close();
  gate.resolve({ key, secret: SECRET });
  // The caller learns which key exists without its secret having been shown.
  assert.deepEqual(await out, { kind: "dropped", key });
  // Reopened: the empty form, and no secret held anywhere.
  flow.open();
  assert.deepEqual(flow.store.get(), { pending: false, created: null });
  assert.doesNotMatch(JSON.stringify(flow.store.get()), /k1a2b3c4d5/);

  // A failure that lands after the close is dropped too: no stale error for the next form.
  const failing = deferred();
  const late = ui.createKeyFlow(() => failing.promise);
  late.open();
  const lateOut = late.submit({ name: "Laptop", validity: "30d" });
  late.close();
  failing.reject(new ui.ManagedApiError(503, "service-unavailable", "Down"));
  assert.deepEqual(await lateOut, { kind: "dropped", key: null });

  // Reopened and submitted again while the first create is still out: only the second
  // answer is shown; the first one's secret never lands.
  const gates = [deferred(), deferred()];
  const queue = [...gates];
  const twice = ui.createKeyFlow(() => queue.shift().promise);
  twice.open();
  const one = twice.submit({ name: "One", validity: "7d" });
  twice.close();
  twice.open();
  const two = twice.submit({ name: "Two", validity: "7d" });
  const secondSecret = `${SECRET}x`;
  gates[1].resolve({ key: apiKey({ name: "Two" }), secret: secondSecret });
  assert.deepEqual(await two, { kind: "shown" });
  gates[0].resolve({ key: apiKey({ name: "One" }), secret: SECRET });
  assert.equal((await one).kind, "dropped");
  assert.equal(twice.store.get().created.secret, secondSecret);
  assert.equal(twice.store.get().created.key.name, "Two");
});

test("at the limit the server's 409 reads as the five-key rule", async () => {
  install({
    [`POST ${keysPath}`]: () => respond(409, errorBody("conflict")),
  });
  const error = await ui.apiKeysActions
    .create({ name: "Sixth", validity: "7d" })
    .catch((caught) => caught);
  assert.equal(error.status, 409);
  assert.equal(
    ui.createKeyErrorMessage(error, 5),
    "You already have 5 active keys, the most allowed. Revoke one to create another.",
  );
  assert.equal(
    ui.createKeyErrorMessage(
      new ui.ManagedApiError(404, "not-found", "Missing"),
      5,
    ),
    ui.API_KEY_ERRORS.unavailable,
  );
});

test("revoking removes the key; a key already gone is removed too; a refusal keeps it", async () => {
  const a = apiKey({ name: "A" });
  const b = apiKey({ name: "B" });
  const c = apiKey({ name: "C" });
  // The list as shown; B has since been revoked elsewhere (DELETE answers 404, and the
  // server no longer lists it when the list is read again after a revoke).
  let listed = [a, b, c];
  install({
    [`GET ${keysPath}`]: () => respond(200, { items: listed, limit: 5 }),
    [`DELETE ${keysPath}/${a.id}`]: () => {
      listed = [c];
      return respond(204);
    },
    [`DELETE ${keysPath}/${b.id}`]: () => respond(404, errorBody("not-found")),
    [`DELETE ${keysPath}/${c.id}`]: () =>
      respond(503, errorBody("session-read-only")),
  });
  await ui.apiKeysActions.load();
  await ui.apiKeysActions.revoke(a.id);
  await ui.apiKeysActions.revoke(b.id);
  await assert.rejects(ui.apiKeysActions.revoke(c.id), {
    code: "session-read-only",
  });
  await settle();
  assert.deepEqual(
    ui.apiKeysStore.get().items.map((k) => k.name),
    ["C"],
  );
});

/** Let fire-and-forget reads (the re-read after a create or revoke) finish. */
async function settle() {
  for (let n = 0; n < 20; n += 1) await new Promise((r) => setImmediate(r));
}

test("the list is read again after a create and a revoke, so Last used is the server's", async () => {
  const used = apiKey({ name: "Laptop", lastUsedAt: null });
  let listed = [used];
  const scripted = install({
    [`GET ${keysPath}`]: () => respond(200, { items: listed, limit: 5 }),
    [`POST ${keysPath}`]: () => {
      const key = apiKey({ name: "Build" });
      // Meanwhile the laptop's key was used: only a fresh read shows it.
      listed = [key, { ...used, lastUsedAt: "2026-10-04T10:01:00Z" }];
      return respond(201, { key, secret: SECRET });
    },
    [`DELETE ${keysPath}/${used.id}`]: () => {
      listed = listed.filter((k) => k.id !== used.id);
      return respond(204);
    },
  });
  const reads = () =>
    scripted.calls.filter((c) => c.key === `GET ${keysPath}`).length;
  await ui.apiKeysActions.load();
  assert.equal(reads(), 1);
  await ui.apiKeysActions.create({ name: "Build", validity: "7d" });
  await settle();
  assert.equal(reads(), 2, "a create reads the list again");
  const laptop = ui.apiKeysStore.get().items.find((k) => k.id === used.id);
  assert.equal(laptop.lastUsedAt, "2026-10-04T10:01:00Z");
  await ui.apiKeysActions.revoke(used.id);
  await settle();
  assert.equal(reads(), 3, "a revoke reads the list again");
  assert.deepEqual(
    ui.apiKeysStore.get().items.map((k) => k.name),
    ["Build"],
  );
  assert.equal(ui.apiKeysStore.get().status, "ready");
});

test("a focus refresh re-reads a shown list quietly, at most once a second, never before the first read", async () => {
  const key = apiKey({ name: "Laptop", lastUsedAt: null });
  let listed = [key];
  let gate = null;
  const scripted = install({
    [`GET ${keysPath}`]: async () => {
      if (gate) await gate.promise;
      return respond(200, { items: listed, limit: 5 });
    },
  });
  const reads = () =>
    scripted.calls.filter((c) => c.key === `GET ${keysPath}`).length;
  // Settings never showed the keys: a focus reads nothing.
  await ui.apiKeysActions.refresh();
  assert.equal(reads(), 0);
  await ui.apiKeysActions.load();
  assert.equal(reads(), 1);
  // Focus and visibility arrive together on return to the page: one read for both.
  await ui.apiKeysActions.refresh();
  assert.equal(reads(), 1, "within a second of the last read");
  // Later, after the key was used: the shown list stays `ready` while it is read again.
  listed = [{ ...key, lastUsedAt: "2026-10-04T10:05:00Z" }];
  const realNow = Date.now;
  Date.now = () => realNow() + 2000;
  try {
    gate = deferred();
    const pending = ui.apiKeysActions.refresh();
    assert.equal(reads(), 2);
    assert.equal(ui.apiKeysStore.get().status, "ready", "no loading state");
    await ui.apiKeysActions.refresh();
    assert.equal(reads(), 2, "not while a read is out");
    gate.resolve();
    await pending;
  } finally {
    Date.now = realNow;
    gate = null;
  }
  assert.equal(
    ui.apiKeysStore.get().items[0].lastUsedAt,
    "2026-10-04T10:05:00Z",
  );
  // A server without keys is not asked again on every focus.
  const unmounted = install({
    [`GET ${keysPath}`]: () => respond(404, errorBody("not-found")),
  });
  await ui.apiKeysActions.load();
  assert.equal(ui.apiKeysStore.get().status, "unavailable");
  Date.now = () => realNow() + 4000;
  try {
    await ui.apiKeysActions.refresh();
  } finally {
    Date.now = realNow;
  }
  assert.equal(
    unmounted.calls.filter((c) => c.key === `GET ${keysPath}`).length,
    1,
  );
});

test("key names are 1-64 characters of plain text", () => {
  assert.equal(ui.keyNameError("Laptop"), null);
  assert.equal(ui.keyNameError("   "), ui.API_KEY_LABELS.nameRequired);
  assert.equal(ui.keyNameError("a\u0000b"), ui.API_KEY_LABELS.nameRequired);
  assert.equal(ui.keyNameError("n".repeat(64)), null);
  assert.equal(ui.keyNameError("n".repeat(65)), ui.API_KEY_LABELS.nameTooLong);
  // Code points, not UTF-16 units, like the contract counts.
  assert.equal(ui.keyNameError("🔑".repeat(64)), null);
});

function renderSection(state, { paused = false } = {}) {
  ui.apiKeysStore.set({
    status: "ready",
    error: null,
    limit: 5,
    items: [],
    ...state,
  });
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(ui.ApiKeysSection, { id: "settings-api-keys", paused }),
    ),
  );
}

test("the key list shows name, prefix, dates, status and a named revoke action", () => {
  const items = [
    apiKey({ name: "Laptop" }),
    apiKey({ name: "CI <script>", expiresAt: null, lastUsedAt: null }),
    apiKey({ name: "Old", status: "expired" }),
  ];
  for (const key of items) assert.equal(shapeValidator("ApiKey")(key), true);
  const html = renderSection({ items });
  assert.match(html, /id="settings-api-keys"/);
  assert.match(html, /2 of 5 active keys/);
  assert.match(html, /atlas_k1a2b3…/);
  assert.match(html, />No expiry</);
  assert.match(html, />Never</);
  assert.match(html, />Active</);
  assert.match(html, />Expired</);
  assert.match(html, /aria-label="Revoke Laptop"/);
  assert.match(html, /aria-label="Remove Old"/);
  // Text is escaped, never markup.
  assert.match(html, /CI &lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  // Create is offered below the limit.
  assert.match(html, /<button[^>]*aria-haspopup="dialog"[^>]*>.*?Create key…/);
  assert.doesNotMatch(html, /the most allowed/);
  // No secret is ever part of the list.
  assert.doesNotMatch(html, /k1a2b3c4d5/);
});

test("at five active keys Create is disabled and says why", () => {
  const items = Array.from({ length: 5 }, (_, n) =>
    apiKey({ name: `Key ${n}` }),
  );
  const html = renderSection({ items });
  assert.match(html, /5 of 5 active keys/);
  assert.match(
    html,
    /You have 5 active keys, the most allowed\. Revoke one to create another\./,
  );
  assert.match(html, /<button[^>]*disabled=""[^>]*>.*?Create key…/);
  // An expired key does not count against the limit.
  const html2 = renderSection({
    items: [...items.slice(0, 4), apiKey({ status: "expired" })],
  });
  assert.match(html2, /4 of 5 active keys/);
  assert.doesNotMatch(html2, /the most allowed/);
});

test("not available, loading, failure and paused states", () => {
  const unavailable = renderSection({ status: "unavailable" });
  assert.match(unavailable, /API keys are not available on this server yet\./);
  assert.doesNotMatch(unavailable, /Create key/);
  const loading = renderSection({ status: "loading" });
  assert.match(loading, /Loading your API keys…/);
  const failed = renderSection({ status: "error", error: "Down." });
  assert.match(failed, /Your API keys could not be loaded/);
  assert.match(failed, /Try again/);
  const paused = renderSection({ items: [apiKey()] }, { paused: true });
  assert.match(paused, /Creating and revoking keys is paused/);
  assert.match(paused, /<button[^>]*disabled=""[^>]*>.*?Create key…/);
  assert.match(paused, /<button[^>]*disabled=""[^>]*aria-label="Revoke/);
});

test("the one-time secret view shows the key once, with copy and a clear warning", async () => {
  // The real flow: Create key… in the section, a name, Create key, and the secret replaces the
  // form in the same dialog (`CreateApiKeyDialog`).
  const key = apiKey({ name: "Laptop" });
  let listed = [];
  install({
    [`GET ${keysPath}`]: () => respond(200, { items: listed, limit: 5 }),
    [`POST ${keysPath}`]: () => {
      listed = [key];
      return respond(201, { key, secret: SECRET });
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const dialog = () => document.querySelector('[data-slot="api-key-create"]');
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
  try {
    await act(async () =>
      reactRoot.render(
        h(
          ui.GateSessionProvider,
          { value: managedSession() },
          h(ui.ApiKeysSection, { id: "settings-api-keys" }),
        ),
      ),
    );
    const open = () =>
      [...document.querySelectorAll("button")].find(
        (button) => button.textContent.trim() === "Create key…",
      );
    await until(() => open() && !open().disabled, "Create key…");
    await click(open());
    await until(() => dialog() !== null, "the create dialog");
    const name = dialog().querySelector('input[name="name"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(name, "Laptop");
      name.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    writes.length = 0;
    await click(dialog().querySelector('[data-slot="dialog-shell-primary"]'));
    await until(
      () => dialog()?.querySelector('[data-slot="api-key-secret"]'),
      "the secret",
    );

    assert.equal(
      dialog().querySelector('[data-slot="dialog-title"]').textContent,
      "Copy your new API key",
    );
    assert.equal(dialog().getAttribute("data-dialog-size"), "md");
    assert.equal(dialog().getAttribute("data-dialog-variant"), "read-only");
    assert.deepEqual(
      [...dialog().querySelectorAll('[data-slot="dialog-footer"] button')].map(
        (button) => button.textContent.trim(),
      ),
      ["Done"],
    );
    const html = dialog().outerHTML;
    assert.match(html, /You won’t see this key again\./);
    assert.match(html, /Your new key “Laptop”/);
    const value = dialog().querySelector('[data-slot="api-key-secret-value"]');
    assert.equal(value.value, SECRET);
    assert.equal(value.readOnly, true);
    assert.ok(
      [...dialog().querySelectorAll("button")].some(
        (button) => button.textContent.trim() === "Copy key",
      ),
    );
    assert.deepEqual(writes, []);

    // Done closes it, and the secret leaves the page with it.
    await click(dialog().querySelector('[data-slot="dialog-shell-close"]'));
    await until(() => dialog() === null, "the dialog to close");
    assert.doesNotMatch(document.body.innerHTML, new RegExp(SECRET));
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});
