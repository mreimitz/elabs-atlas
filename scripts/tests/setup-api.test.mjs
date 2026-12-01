// DG-401 slice C2: the setup wizard's client of the setup routes (src/managed/setup/setup-api.ts).
// Every server refusal is one 404, which ends the session (or, for the token, means "wrong"); a
// 422 carries a plain reason. The test sign-in runs in a window of its own: opened inside the
// click, sent to the provider by the server's answer, and back on /setup it tells the wizard over
// a BroadcastChannel. The wizard's own tab must never mistake itself for that window.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createSetupApi, reportSignInReturn } = await load(
  "src/managed/setup/setup-api.ts",
);
const { SETUP_STATE } = await load("src/managed/setup/setup-fixtures.ts");
// Each load is its own module graph, so the error classes are told apart by name.
const SetupEndedError = (error) =>
  error?.constructor?.name === "SetupEndedError";
const SetupRefusedError = (error) =>
  error?.constructor?.name === "SetupRefusedError";
const { SETUP_LABELS } = await load("src/managed/setup/setup-labels.ts");

class MemoryStorage {
  #items = new Map();
  getItem(key) {
    return this.#items.has(key) ? this.#items.get(key) : null;
  }
  setItem(key, value) {
    this.#items.set(key, String(value));
  }
  removeItem(key) {
    this.#items.delete(key);
  }
}

/** One answer per call, in order; records what was asked. */
function server(...answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({
      url,
      method: init.method,
      body: init.body === undefined ? undefined : JSON.parse(init.body),
    });
    const answer = answers.shift();
    assert.ok(answer, `unexpected call ${init.method} ${url}`);
    return typeof answer === "function" ? answer() : answer;
  };
  return { fetch, calls };
}
const json = (body, status = 200) => Response.json(body, { status });
const empty = (status) => new Response(null, { status });

/** A popup that records where it was sent and whether it closed. */
function popupRecorder() {
  const popup = { closed: false, location: { href: "" } };
  popup.close = () => (popup.closed = true);
  return popup;
}

/** The browser of the wizard's tab; `shared` is the origin's localStorage. */
function environment(
  fetch,
  { popup = popupRecorder(), shared, now = 1000 } = {},
) {
  const opened = [];
  let count = 0;
  const channels = [];
  const env = {
    fetch,
    open: (...args) => {
      opened.push(args);
      return popup;
    },
    localStorage: shared ?? new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    channel: (name) => {
      const channel = new BroadcastChannel(name);
      channels.push(channel);
      return channel;
    },
    now: () => now,
    nonce: () => `nonce-${++count}`,
  };
  return { env, opened, popup, channels };
}

const DRAFT = { provider: "entra" };
const SUCCESS = {
  kind: "success",
  message: "Signed in.",
  identity: { name: "Bea Author" },
};

test("the token: 204 is accepted, 404 is refused; the address is the setup route", async () => {
  const { fetch, calls } = server(empty(204), empty(404));
  const api = createSetupApi(environment(fetch).env);
  assert.equal(await api.submitToken("right"), "accepted");
  assert.equal(await api.submitToken("wrong"), "refused");
  assert.deepEqual(calls[0], {
    url: "/api/setup/token",
    method: "POST",
    body: { token: "right" },
  });
});

test("the state: a 404 means no session (null), not an error", async () => {
  const { fetch } = server(json(SETUP_STATE), empty(404));
  const api = createSetupApi(environment(fetch).env);
  assert.deepEqual(await api.state(), SETUP_STATE);
  assert.equal(await api.state(), null);
});

test("a save: 404 ends the session, 422 carries the server's plain reason", async () => {
  const { fetch, calls } = server(
    empty(404),
    json({ error: "The name is too long.", code: "validation-failed" }, 422),
    new Response("not json", { status: 422 }),
    empty(500),
  );
  const api = createSetupApi(environment(fetch).env);
  await assert.rejects(
    api.saveOrganization({ name: "x", shortName: "x" }),
    SetupEndedError,
  );
  await assert.rejects(
    api.saveOrganization({ name: "x", shortName: "x" }),
    (error) =>
      SetupRefusedError(error) && error.message === "The name is too long.",
  );
  await assert.rejects(api.saveMail({ adapter: "none" }), SetupRefusedError);
  await assert.rejects(api.complete(), /Atlas answered 500/);
  assert.deepEqual(
    calls.map(({ method, url }) => `${method} ${url}`),
    [
      "PUT /api/setup/organization",
      "PUT /api/setup/organization",
      "PUT /api/setup/mail",
      "POST /api/setup/complete",
    ],
  );
  assert.deepEqual(calls[2].body, { draft: { adapter: "none" } });
});

// DG-401 (owner decision 2026-12-01): Finish may name the first administrator by email and
// password. The body carries it only then; the server's 409 (a sign-in without passwords) is a
// plain refusal like a 422, never a bare status.
test("finishing: a typed administrator goes in the body, a 409 carries the server's reason", async () => {
  const typed = { email: "ada@example.org", password: "correct horse battery" };
  const { fetch, calls } = server(
    json({ restart: true }),
    json({ restart: true }),
    json(
      {
        error:
          "The first administrator is named by email and password only when people sign in with Atlas's own sign-in and email and password is on.",
        code: "administrator-not-offered",
      },
      409,
    ),
  );
  const api = createSetupApi(environment(fetch).env);
  await api.complete();
  await api.complete(typed);
  await assert.rejects(
    api.complete(typed),
    (error) =>
      SetupRefusedError(error) &&
      /only when people sign in/.test(error.message),
  );
  assert.deepEqual(calls[0].body, {}, "no administrator, no field");
  assert.deepEqual(calls[1].body, { administrator: typed });
});

test("a blocked sign-in window is a plain failure and nothing is sent", async () => {
  const { fetch, calls } = server();
  const { env } = environment(fetch);
  const api = createSetupApi({ ...env, open: () => null });
  assert.deepEqual(await api.testSignIn(DRAFT), {
    kind: "failure",
    message: SETUP_LABELS.signIn.popupBlocked,
  });
  assert.equal(calls.length, 0);
});

test("an answer without a sign-in (Google checked at once) closes the window", async () => {
  const failure = { kind: "failure", message: "Check the client ID." };
  const { fetch, calls } = server(json({ result: failure }), empty(404));
  const { env, opened, popup } = environment(fetch);
  const api = createSetupApi(env);
  assert.deepEqual(await api.testSignIn(DRAFT), failure);
  assert.equal(popup.closed, true);
  assert.deepEqual(opened[0].slice(0, 2), ["", "atlas-setup-sign-in"]);
  assert.deepEqual(calls[0].body, { draft: DRAFT });
  // No window will return, so no marker is left: another tab opening /setup
  // is not taken for the sign-in window.
  const marker = "atlas-setup-sign-in";
  assert.equal(env.localStorage.getItem(marker), null);
  assert.equal(env.sessionStorage.getItem(marker), null);
  const otherTab = environment(fetch, { shared: env.localStorage }).env;
  assert.equal(reportSignInReturn(otherTab), false);
  // A session that ended while testing: the window closes and the wizard hears of it.
  const second = popupRecorder();
  const api2 = createSetupApi({ ...env, open: () => second });
  await assert.rejects(api2.testSignIn(DRAFT), SetupEndedError);
  assert.equal(second.closed, true);
  assert.equal(env.localStorage.getItem(marker), null);
  assert.equal(reportSignInReturn(otherTab), false);
});

test("a sign-in round trip: the returned window reports, the wizard reads the state", async () => {
  const shared = new MemoryStorage();
  const authorizationUrl =
    "https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize?state=s";
  const { fetch } = server(
    json({ authorizationUrl }),
    json({ ...SETUP_STATE, signInTest: SUCCESS }),
  );
  const wizard = environment(fetch, { shared });
  const api = createSetupApi(wizard.env);
  const answer = api.testSignIn(DRAFT);
  // The wizard's tab holds the nonce: it is not the returned window.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(wizard.popup.location.href, authorizationUrl);
  assert.equal(reportSignInReturn(wizard.env), false);
  // The returned window: same origin storage, its own session storage.
  const returned = environment(server().fetch, { shared }).env;
  assert.equal(reportSignInReturn(returned), true);
  assert.deepEqual(await answer, SUCCESS);
  // The marker is gone: a reload of the returned window is the wizard page again.
  assert.equal(reportSignInReturn(returned), false);
});

test("a returned window without an answer in the state asks to test again", async () => {
  const shared = new MemoryStorage();
  const { fetch } = server(
    json({ authorizationUrl: "https://login.microsoftonline.com/t" }),
    json({ ...SETUP_STATE, signInTest: null }),
  );
  const api = createSetupApi(environment(fetch, { shared }).env);
  const answer = api.testSignIn(DRAFT);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    reportSignInReturn(environment(server().fetch, { shared }).env),
    true,
  );
  const result = await answer;
  assert.equal(result.kind, "failure");
  assert.match(result.message, /Start the test again/);
});

test("a marker older than fifteen minutes, or a broken one, is not a returned window", () => {
  const shared = new MemoryStorage();
  shared.setItem(
    "atlas-setup-sign-in",
    JSON.stringify({ nonce: "n", at: 1000 }),
  );
  const late = environment(server().fetch, {
    shared,
    now: 1000 + 15 * 60 * 1000 + 1,
  }).env;
  assert.equal(reportSignInReturn(late), false);
  shared.setItem("atlas-setup-sign-in", "{not json");
  assert.equal(
    reportSignInReturn(environment(server().fetch, { shared }).env),
    false,
  );
  shared.removeItem("atlas-setup-sign-in");
  assert.equal(
    reportSignInReturn(environment(server().fetch, { shared }).env),
    false,
  );
});

test("a new test abandons the one before it; the old window's return is ignored", async () => {
  const shared = new MemoryStorage();
  const { fetch } = server(
    json({ authorizationUrl: "https://login.microsoftonline.com/a" }),
    json({ result: { kind: "failure", message: "Second." } }),
  );
  const api = createSetupApi(environment(fetch, { shared }).env);
  const first = api.testSignIn(DRAFT);
  await new Promise((resolve) => setImmediate(resolve));
  const firstSettled = assert.rejects(first, { name: "AbortError" });
  assert.deepEqual(await api.testSignIn(DRAFT), {
    kind: "failure",
    message: "Second.",
  });
  await firstSettled;
});
