// DG-397 deliverable B2: the personal sign-in page, the owner's passkey settings and the
// sign-in screen's words on a `better-auth` deployment. Every server answer is a stubbed
// `fetch`; the browser's WebAuthn ceremony is a stub too. The CSS loader is registered here, so
// a bare `node --test` of this file runs it like the gate does (B2 review NB4).
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The loader wraps `vite` with the pack modules, so `vite` loads after it registered: a static
// import would be linked before this file's first line runs (B2 review NB4).
const { runnerImport } = await import("vite");

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/personal-sign-in-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const STATE = "A".repeat(42) + "_";
const BRIDGE = `/api/identity/better-auth/bridge?state=${STATE}`;
const BOTH = { google: true, passkey: true };
const NO_GOOGLE = { google: false, passkey: true };

/** A fetch stub that answers in order and records each request. */
function stub(...answers) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    if (!next) throw new Error(`unexpected request ${url}`);
    const [status, body] = next;
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetch, calls };
}

const html = (component, props, methods = null) =>
  renderToStaticMarkup(
    createElement(
      ui.SignInMethodsProvider,
      { value: methods },
      createElement(component, props),
    ),
  );

// --- What the deployment offers ------------------------------------------------------------

test("methods: exactly the contract's 200 body is personal sign-in, anything else is not", async () => {
  // The body alone is not enough: only a 200 answer counts.
  for (const status of [201, 401, 404])
    assert.equal(ui.parseSignInMethods(status, BOTH), null, String(status));
  const { fetch, calls } = stub([200, { google: false, passkey: true }]);
  assert.deepEqual(await ui.loadSignInMethods(fetch), {
    google: false,
    passkey: true,
  });
  assert.equal(calls[0].url, "/api/identity/better-auth/methods");
  assert.equal(calls[0].init.cache, "no-store");
  for (const answer of [
    [404, { error: "Resource was not found.", code: "not-found" }],
    // A deployment without the adapter: the foundation's anonymous answer.
    [401, { error: "x", code: "authentication-required" }],
    [503, { error: "x", code: "service-unavailable" }],
    [200, { google: true }],
    [200, { google: true, passkey: true, password: true }],
    [200, { google: "yes", passkey: true }],
    [200, [true, true]],
    new TypeError("Failed to fetch"),
  ])
    assert.equal(
      await ui.loadSignInMethods(stub(answer).fetch),
      null,
      JSON.stringify(answer),
    );
});

// DG-398 (contract 1.36.0): the answer also says whether "Forgot password" works here. An
// answer without the key (before 1.36.0) still reads; a wrong type or another key does not.
test("methods: the passwordReset key is read when present, and only as a boolean", async () => {
  for (const passwordReset of [true, false])
    assert.deepEqual(
      await ui.loadSignInMethods(
        stub([200, { google: true, passkey: false, passwordReset }]).fetch,
      ),
      { google: true, passkey: false, passwordReset },
    );
  assert.deepEqual(ui.parseSignInMethods(200, BOTH), BOTH);
  for (const body of [
    { ...BOTH, passwordReset: "yes" },
    { ...BOTH, passwordReset: null },
    { ...BOTH, passwordReset: true, password: true },
    { google: true, passwordReset: true },
  ])
    assert.equal(ui.parseSignInMethods(200, body), null, JSON.stringify(body));
});

// Review round 1 of DG-397 B2: a server that never answers cannot hold the
// gate on "Checking your session…"; the question gives up after 5 s.
test("methods: the question is bounded by a five-second timeout, and a timeout is no methods", async () => {
  assert.equal(ui.SIGN_IN_METHODS_TIMEOUT_MS, 5000);
  const realTimeout = AbortSignal.timeout;
  const asked = [];
  AbortSignal.timeout = (ms) => {
    asked.push(ms);
    return realTimeout.call(AbortSignal, 1);
  };
  try {
    const seen = [];
    const hanging = (url, init) => {
      seen.push(init.signal);
      return new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(init.signal.reason)),
      );
    };
    assert.equal(await ui.loadSignInMethods(hanging), null);
    assert.deepEqual(asked, [5000]);
    assert.ok(seen[0] instanceof AbortSignal);
    assert.equal(seen[0].aborted, true);
  } finally {
    AbortSignal.timeout = realTimeout;
  }
});

test("the gate opens the personal page only on /sign-in of a personal sign-in deployment", () => {
  const at = (pathname, search = "") => ({ pathname, search });
  assert.equal(ui.personalSignInPage(at("/"), BOTH), null);
  assert.equal(
    ui.personalSignInPage(at("/app", `?state=${STATE}`), BOTH),
    null,
  );
  // Not known yet: the gate waits.
  assert.equal(
    ui.personalSignInPage(at("/sign-in", `?state=${STATE}`), undefined),
    undefined,
  );
  // An organization sign-in deployment: /sign-in is just an unknown address.
  assert.equal(
    ui.personalSignInPage(at("/sign-in", `?state=${STATE}`), null),
    null,
  );
  assert.deepEqual(
    ui.personalSignInPage(at("/sign-in", `?state=${STATE}`), BOTH),
    { state: STATE, methods: BOTH },
  );
  for (const search of [
    "",
    "?state=short",
    `?state=${STATE}&returnPath=%2F`,
    `?state=${STATE}&state=${STATE}`,
    `?state=${STATE.slice(1)}!`,
  ])
    assert.deepEqual(
      ui.personalSignInPage(at("/sign-in", search), BOTH),
      { state: null, methods: BOTH },
      search,
    );
});

// --- The sign-in page ----------------------------------------------------------------------

test("the page offers Google only when the server says it is on", () => {
  const page = (methods) =>
    html(ui.PersonalSignInPage, {
      state: STATE,
      methods,
      supportsPasskey: true,
    });
  const withGoogle = page(BOTH);
  assert.match(withGoogle, /<main[^>]*data-slot="personal-sign-in"/);
  assert.match(withGoogle, /<h1[^>]*>Sign in to Atlas<\/h1>/);
  assert.match(
    withGoogle,
    /type="email"[^>]*autoComplete="username"|autoComplete="username"[^>]*type="email"/i,
  );
  assert.match(withGoogle, /autoComplete="current-password"/i);
  assert.match(withGoogle, /data-method="google"[^>]*>Sign in with Google</);
  const withoutGoogle = page(NO_GOOGLE);
  assert.doesNotMatch(withoutGoogle, /Google/);
  assert.doesNotMatch(withoutGoogle, /data-method="google"/);
  // Email and password are always there, with one accent: Sign in.
  assert.match(withoutGoogle, /type="submit"[^>]*>Sign in<\/button>/);
  assert.deepEqual(ui.otherSignInMethods(NO_GOOGLE, true), ["passkey"]);
  assert.deepEqual(ui.otherSignInMethods(BOTH, true), ["passkey", "google"]);
  assert.deepEqual(
    ui.otherSignInMethods({ google: false, passkey: false }, true),
    [],
  );
});

test("the passkey button needs both the deployment and a browser that can use one", () => {
  const page = (supportsPasskey) =>
    html(ui.PersonalSignInPage, {
      state: STATE,
      methods: BOTH,
      supportsPasskey,
    });
  assert.match(
    page(true),
    /data-method="passkey"[^>]*>.*Sign in with a passkey</,
  );
  assert.doesNotMatch(page(false), /passkey/i);
  assert.deepEqual(ui.otherSignInMethods(BOTH, false), ["google"]);
  // Neither other method: no "or" divider.
  const alone = html(ui.PersonalSignInPage, {
    state: STATE,
    methods: { google: false, passkey: true },
    supportsPasskey: false,
  });
  assert.doesNotMatch(alone, /personal-sign-in-others/);
});

test("a page without a valid state offers only to start again", () => {
  const page = html(ui.PersonalSignInPage, {
    state: null,
    methods: BOTH,
    supportsPasskey: true,
  });
  assert.match(page, /data-slot="personal-sign-in-expired"/);
  assert.ok(page.includes(ui.PERSONAL_SIGN_IN_LABELS.expired));
  assert.match(page, /<button[^>]*>Start again<\/button>/);
  assert.doesNotMatch(page, /<form|<input|data-method/);
});

test("errors read in plain words, never the engine's message", () => {
  for (const [error, sentence] of [
    [
      "wrong-password",
      "That email address and password do not match. Check them and try again.",
    ],
    [
      "passkey-cancelled",
      "The passkey sign-in was cancelled. Try again, or sign in another way.",
    ],
    ["too-many-tries", "Too many tries. Wait a few seconds, then try again."],
  ]) {
    assert.equal(ui.PERSONAL_SIGN_IN_ERRORS[error], sentence);
    const page = html(ui.PersonalSignInPage, {
      state: STATE,
      methods: BOTH,
      supportsPasskey: true,
      initialError: error,
    });
    assert.match(page, new RegExp(`role="alert"[^>]*data-error="${error}"`));
    assert.ok(page.includes(sentence), error);
    // Both fields name the error for a screen reader.
    const described = page.match(
      /role="alert"[^>]*id="([^"]+)"|id="([^"]+)"[^>]*role="alert"/,
    );
    const id = described[1] ?? described[2];
    assert.equal(
      page.match(new RegExp(`aria-describedby="${id}"`, "g")).length,
      2,
    );
  }
  for (const sentence of Object.values(ui.PERSONAL_SIGN_IN_ERRORS))
    assert.doesNotMatch(
      sentence,
      /INVALID|CHALLENGE|PASSKEY_|APIError|Unauthorized|BAD_REQUEST|engine|Better Auth/,
    );
});

test("email and password: the exact JSON request, then the bridge with this page's state", async () => {
  const { fetch, calls } = stub([
    200,
    { redirect: false, token: "t", user: {} },
  ]);
  const outcome = await ui.signInWithPassword(
    { email: "  owner@example.org ", password: "pw", state: STATE },
    fetch,
  );
  assert.deepEqual(outcome, { ok: true, next: BRIDGE });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/identity/better-auth/sign-in/email");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    email: "owner@example.org",
    password: "pw",
  });
});

test("email and password: each refusal becomes its plain-word error", async () => {
  const cases = [
    [
      [
        401,
        {
          code: "INVALID_EMAIL_OR_PASSWORD",
          message: "Invalid email or password",
        },
      ],
      "wrong-password",
    ],
    [
      [400, { code: "INVALID_EMAIL", message: "Invalid email" }],
      "wrong-password",
    ],
    [[429, { message: "Too many requests" }], "too-many-tries"],
    [
      [403, { error: "Request verification failed.", code: "csrf-invalid" }],
      "unavailable",
    ],
    [[503, { error: "x", code: "service-unavailable" }], "unavailable"],
    [new TypeError("Failed to fetch"), "unavailable"],
  ];
  for (const [answer, error] of cases)
    assert.deepEqual(
      await ui.signInWithPassword(
        { email: "a@example.org", password: "pw", state: STATE },
        stub(answer).fetch,
      ),
      { ok: false, error },
      JSON.stringify(answer),
    );
  // Nothing typed: no request at all.
  const empty = stub();
  for (const fields of [
    { email: "", password: "pw" },
    { email: "  ", password: "pw" },
    { email: "a@example.org", password: "" },
  ])
    assert.deepEqual(
      await ui.signInWithPassword({ ...fields, state: STATE }, empty.fetch),
      { ok: false, error: "missing-fields" },
    );
  assert.equal(empty.calls.length, 0);
});

test("Google: exactly provider and bridge in the body, then Google's https address", async () => {
  const google = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x";
  const { fetch, calls } = stub([200, { url: google, redirect: true }]);
  assert.deepEqual(await ui.signInWithGoogle(STATE, fetch), {
    ok: true,
    next: google,
  });
  assert.equal(calls[0].url, "/api/identity/better-auth/sign-in/social");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    provider: "google",
    callbackURL: BRIDGE,
  });
  for (const answer of [
    [200, { url: "http://accounts.google.com/x", redirect: true }],
    [200, { url: "javascript:alert(1)", redirect: true }],
    [200, { redirect: true }],
    [404, { error: "Resource was not found.", code: "not-found" }],
  ])
    assert.deepEqual(
      await ui.signInWithGoogle(STATE, stub(answer).fetch),
      { ok: false, error: "unavailable" },
      JSON.stringify(answer),
    );
});

test("passkey: the engine's challenge goes to the ceremony, its answer to the check, then the bridge", async () => {
  const options = { challenge: "c", rpId: "atlas.example.org" };
  const { fetch, calls } = stub(
    [200, options],
    [200, { session: {}, user: {} }],
  );
  const seen = [];
  const outcome = await ui.signInWithPasskey(
    STATE,
    async (input) => {
      seen.push(input);
      return {
        id: "k",
        rawId: "k",
        type: "public-key",
        response: {},
        clientExtensionResults: {},
      };
    },
    fetch,
  );
  assert.deepEqual(outcome, { ok: true, next: BRIDGE });
  assert.deepEqual(seen, [{ optionsJSON: options }]);
  assert.equal(
    calls[0].url,
    "/api/identity/better-auth/passkey/generate-authenticate-options",
  );
  assert.equal(calls[0].init.method, undefined);
  assert.equal(
    calls[1].url,
    "/api/identity/better-auth/passkey/verify-authentication",
  );
  assert.equal(calls[1].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    response: { id: "k", rawId: "k", type: "public-key", response: {} },
  });
});

test("passkey: cancelled, unknown, expired and throttled read in plain words", async () => {
  const options = [200, { challenge: "c" }];
  const answer = async () => ({
    id: "k",
    response: {},
    clientExtensionResults: {},
  });
  const cancelled = stub(options);
  assert.deepEqual(
    await ui.signInWithPasskey(
      STATE,
      async () => {
        throw new DOMException(
          "The operation either timed out or was not allowed.",
          "NotAllowedError",
        );
      },
      cancelled.fetch,
    ),
    { ok: false, error: "passkey-cancelled" },
  );
  assert.equal(
    cancelled.calls.length,
    1,
    "no check after a cancelled ceremony",
  );
  for (const [verify, error] of [
    [
      [401, { code: "PASSKEY_NOT_FOUND", message: "Passkey not found" }],
      "passkey-unknown",
    ],
    [
      [
        400,
        { code: "AUTHENTICATION_FAILED", message: "Authentication failed" },
      ],
      "passkey-unknown",
    ],
    [
      [400, { code: "CHALLENGE_NOT_FOUND", message: "Challenge not found" }],
      "expired",
    ],
    [[429, { message: "Too many requests" }], "too-many-tries"],
  ])
    assert.deepEqual(
      await ui.signInWithPasskey(STATE, answer, stub(options, verify).fetch),
      { ok: false, error },
      JSON.stringify(verify),
    );
  assert.deepEqual(
    await ui.signInWithPasskey(STATE, answer, stub([429, {}]).fetch),
    { ok: false, error: "too-many-tries" },
  );
});

// --- The owner's passkey settings ----------------------------------------------------------

test("passkey settings show only on a personal sign-in deployment that offers passkeys", () => {
  const section = (methods, supportsPasskey = true) =>
    html(ui.PasskeySection, { paused: false, supportsPasskey }, methods);
  assert.equal(section(null), "");
  assert.equal(section({ google: true, passkey: false }), "");
  assert.equal(section(BOTH, false), "");
  const shown = section(NO_GOOGLE);
  assert.match(shown, /data-settings-section="passkey"/);
  assert.match(shown, /<button[^>]*>.*Add passkey<\/button>/);
  assert.doesNotMatch(shown, /disabled=""/);
  assert.doesNotMatch(shown, /Remove|Delete/);
  // Paused: offered but not usable, and says why.
  const paused = html(
    ui.PasskeySection,
    { paused: true, supportsPasskey: true },
    BOTH,
  );
  assert.match(paused, /disabled=""/);
  assert.ok(paused.includes(ui.PASSKEY_LABELS.paused));
});

test("adding a passkey: CSRF token, options without a body, the ceremony, then the answer", async () => {
  const options = { challenge: "c", user: { id: "u" } };
  const { fetch, calls } = stub(
    [200, { token: "t".repeat(43) }],
    [200, options],
    [200, { id: "p", name: null, createdAt: "2026-11-30T00:00:00Z" }],
  );
  const seen = [];
  const result = await ui.addPasskey(async (input) => {
    seen.push(input);
    return { id: "k", response: {}, clientExtensionResults: { credProps: {} } };
  }, fetch);
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(seen, [{ optionsJSON: options }]);
  assert.equal(calls[0].url, "/api/auth/csrf");
  assert.equal(
    calls[1].url,
    "/api/identity/better-auth/passkey/registration/options",
  );
  assert.equal(calls[1].init.method, "POST");
  assert.equal(calls[1].init.body, undefined);
  assert.deepEqual(calls[1].init.headers, { "X-CSRF-Token": "t".repeat(43) });
  assert.equal(calls[2].url, "/api/identity/better-auth/passkey/registration");
  assert.equal(calls[2].init.headers["X-CSRF-Token"], "t".repeat(43));
  assert.deepEqual(JSON.parse(calls[2].init.body), {
    response: { id: "k", response: {} },
  });
});

test("a refused registration reads: only the owner can add a passkey", async () => {
  const csrf = [200, { token: "t".repeat(43) }];
  const refusal = [
    403,
    {
      error: "Only the owner account can register a passkey.",
      code: "forbidden",
    },
  ];
  assert.deepEqual(
    await ui.addPasskey(async () => ({}), stub(csrf, refusal).fetch),
    { ok: false, error: "owner-only" },
  );
  assert.equal(
    ui.ADD_PASSKEY_ERRORS["owner-only"],
    "Only the owner account can add a passkey.",
  );
  const shown = html(
    ui.PasskeySection,
    { paused: false, supportsPasskey: true, initial: "owner-only" },
    BOTH,
  );
  assert.match(shown, /role="alert"[^>]*data-error="owner-only"/);
  assert.ok(shown.includes("Only the owner account can add a passkey."));
  // A verified registration the plugin refused (403 passkey-refused, DG-397
  // B2) is "not added, try again", never the owner-only sentence.
  assert.deepEqual(
    await ui.addPasskey(
      async () => ({ id: "k", response: {}, clientExtensionResults: {} }),
      stub(
        csrf,
        [200, { challenge: "c" }],
        [
          403,
          {
            error: "The passkey was not added. Try again.",
            code: "passkey-refused",
          },
        ],
      ).fetch,
    ),
    { ok: false, error: "failed" },
  );
  assert.equal(
    ui.ADD_PASSKEY_ERRORS.failed,
    "The passkey was not added. Try again.",
  );
  // A cancelled ceremony and a failed check are their own sentences.
  assert.deepEqual(
    await ui.addPasskey(
      async () => {
        throw new DOMException("x", "NotAllowedError");
      },
      stub(csrf, [200, { challenge: "c" }]).fetch,
    ),
    { ok: false, error: "cancelled" },
  );
  assert.deepEqual(
    await ui.addPasskey(
      async () => ({ id: "k", response: {}, clientExtensionResults: {} }),
      stub(
        csrf,
        [200, { challenge: "c" }],
        [400, { error: "Invalid request.", code: "invalid-request" }],
      ).fetch,
    ),
    { ok: false, error: "failed" },
  );
});

// --- The sign-in screen on a personal sign-in deployment -----------------------------------

test("the sign-in screen names no organization provider on a personal sign-in deployment", () => {
  const personal = renderToStaticMarkup(
    createElement(ui.SignInScreen, { methods: NO_GOOGLE }),
  );
  assert.doesNotMatch(personal, /Microsoft/);
  assert.ok(personal.includes(ui.SIGN_IN_LABELS.personal.body));
  assert.match(personal, /<button[^>]*>Sign in<\/button>/);
  // Without the methods answer the organization sign-in is unchanged.
  const organization = renderToStaticMarkup(createElement(ui.SignInScreen, {}));
  assert.ok(organization.includes(ui.SIGN_IN_LABELS.body));
  assert.ok(ui.SIGN_IN_LABELS.body.includes("Microsoft"));
});

test("a Google sign-in refused for its email address comes back as a plain notice", () => {
  assert.equal(ui.signInNoticeFrom("#signin-method-taken"), "method-taken");
  assert.equal(
    ui.SIGN_IN_NOTICE_HASHES["method-taken"],
    "#signin-method-taken",
  );
  for (const notice of ["method-taken", "refused"]) {
    const screen = renderToStaticMarkup(
      createElement(ui.SignInScreen, { notice, methods: BOTH }),
    );
    assert.match(screen, new RegExp(`data-notice="${notice}"`));
    assert.ok(screen.includes(ui.SIGN_IN_LABELS.notices[notice]), notice);
    assert.match(screen, /<button[^>]*>Try again<\/button>/);
  }
  assert.equal(
    ui.SIGN_IN_LABELS.notices["method-taken"],
    "This email address already signs in to Atlas another way. Sign in with that method.",
  );
});

test("a signed-out person on a personal sign-in deployment goes straight to the sign-in form", () => {
  const signedOut = { kind: "sign-in", notice: null };
  // Owner decision 2026-11-30: no screen and no click before the form.
  assert.equal(ui.opensPersonalSignIn(signedOut, BOTH), true);
  assert.equal(ui.opensPersonalSignIn(signedOut, NO_GOOGLE), true);
  // Company (Entra) sign-in keeps its screen; unknown methods wait for the answer.
  assert.equal(ui.opensPersonalSignIn(signedOut, null), false);
  assert.equal(ui.opensPersonalSignIn(signedOut, undefined), false);
  // A notice is read on the screen first, with Try again.
  for (const notice of [
    "refused",
    "unavailable",
    "method-taken",
    "local-mode-removed",
  ])
    assert.equal(
      ui.opensPersonalSignIn({ kind: "sign-in", notice }, BOTH),
      false,
      notice,
    );
  // Never while the session is checked or once the app is open.
  assert.equal(ui.opensPersonalSignIn({ kind: "checking" }, BOTH), false);
  assert.equal(
    ui.opensPersonalSignIn({ kind: "app", session: null }, BOTH),
    false,
  );
});
