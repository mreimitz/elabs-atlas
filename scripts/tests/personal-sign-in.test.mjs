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
    [200, { google: true, passkey: true, secret: true }],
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
    { ...BOTH, passwordReset: true, pass: true },
    { google: true, passwordReset: true },
  ])
    assert.equal(ui.parseSignInMethods(200, body), null, JSON.stringify(body));
});

// DG-399 (contract 1.48.0): the answer also says whether single sign-on is configured; since
// D5 it names the protocol ("oidc" or "saml") or is null. An answer without the key (before
// 1.48.0) still reads, and reads as no single sign-on; another value or another key does not
// read.
test("methods: the sso key is read when present, only as oidc, saml or null, and its absence is no single sign-on", async () => {
  for (const sso of ["oidc", "saml", null])
    assert.deepEqual(
      await ui.loadSignInMethods(
        stub([200, { google: false, passkey: true, passwordReset: false, sso }])
          .fetch,
      ),
      { google: false, passkey: true, passwordReset: false, sso },
    );
  assert.deepEqual(ui.parseSignInMethods(200, { ...BOTH, sso: "saml" }), {
    ...BOTH,
    sso: "saml",
  });
  const older = ui.parseSignInMethods(200, { ...BOTH, passwordReset: true });
  assert.deepEqual(older, { ...BOTH, passwordReset: true });
  assert.equal(older.sso ?? null, null, "an older answer is no single sign-on");
  for (const body of [
    { ...BOTH, sso: true },
    { ...BOTH, sso: false },
    { ...BOTH, sso: "yes" },
    { ...BOTH, sso: "OIDC" },
    { ...BOTH, sso: "" },
    { ...BOTH, sso: 1 },
    { ...BOTH, sso: ["oidc"] },
    { ...BOTH, sso: { protocol: "saml" } },
    { ...BOTH, sso: "saml", saml: true },
    { passkey: true, sso: "oidc" },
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

// DG-509 (contract 1.55.0): the answer may say email and password are the owner's alone. An
// answer without the key (before 1.55.0) reads as offered to everyone.
test("methods: the password key is read when present, only as a boolean", async () => {
  for (const password of [true, false])
    assert.deepEqual(
      await ui.loadSignInMethods(stub([200, { ...BOTH, password }]).fetch),
      { ...BOTH, password },
    );
  for (const body of [
    { ...BOTH, password: "false" },
    { ...BOTH, password: null },
  ])
    assert.equal(ui.parseSignInMethods(200, body), null, JSON.stringify(body));
  assert.equal(ui.ownerOnlyPassword(BOTH), false);
  assert.equal(ui.ownerOnlyPassword({ ...BOTH, password: true }), false);
  assert.equal(ui.ownerOnlyPassword({ ...BOTH, password: false }), true);
});

// DG-509 (owner ruling 2026-12-01, option b): the form stays for the owner, under owner wording
// that names nobody, below Google, which comes first and is the page's one accent; "Forgot
// password?" stays.
test("email and password the owner's alone: Google first as the accent, then the owner's form", () => {
  const labels = ui.PERSONAL_SIGN_IN_LABELS;
  const page = html(ui.PersonalSignInPage, {
    state: STATE,
    methods: { ...BOTH, password: false, passwordReset: true },
    supportsPasskey: true,
    ownerForm: true,
  });
  assert.deepEqual(ui.otherSignInMethods({ ...BOTH, password: false }, true), [
    "google",
    "passkey",
  ]);
  const google = page.indexOf('data-method="google"');
  const passkey = page.indexOf('data-method="passkey"');
  const owner = page.indexOf(labels.ownerHeading);
  const form = page.indexOf('data-slot="personal-sign-in-form"');
  assert.ok(google > 0 && google < passkey && passkey < owner && owner < form);
  assert.ok(page.includes(labels.ownerBody.replace("'", "&#x27;")));
  assert.ok(!page.includes(labels.body));
  assert.match(
    page,
    /data-slot="personal-sign-in-forgot-link"[^>]*>Forgot password\?<\/button>/,
  );
  // One accent: Google; the owner's Sign in is the gray plate.
  const button = (pattern) => page.match(pattern)?.[0] ?? "";
  const googleButton = button(/<button[^>]*data-method="google"[^>]*>/);
  const submit = button(/<button[^>]*type="submit"[^>]*>/);
  assert.notEqual(googleButton, "");
  assert.notEqual(submit, "");
  const classOf = (tag) => /class="([^"]*)"/.exec(tag)?.[1] ?? "";
  assert.notEqual(classOf(googleButton), classOf(submit).replace("mt-4 ", ""));
  // Offered to everyone (the default), nothing changes: the form first, no owner words.
  const everyone = html(ui.PersonalSignInPage, {
    state: STATE,
    methods: BOTH,
    supportsPasskey: true,
  });
  // The two buttons swap kinds: Google takes the accent the default page
  // gives its Sign in, and the owner's Sign in takes Google's gray plate.
  const plain = (tag) => classOf(tag).replace("mt-4 ", "");
  const everyoneGoogle =
    /<button[^>]*data-method="google"[^>]*>/.exec(everyone)?.[0] ?? "";
  const everyoneSubmit =
    /<button[^>]*type="submit"[^>]*>/.exec(everyone)?.[0] ?? "";
  assert.equal(plain(googleButton), plain(everyoneSubmit));
  assert.equal(plain(submit), plain(everyoneGoogle));
  assert.ok(!everyone.includes(labels.ownerHeading));
  assert.ok(everyone.includes(labels.body));
  assert.ok(
    everyone.indexOf('data-slot="personal-sign-in-form"') <
      everyone.indexOf('data-method="passkey"'),
  );
  // Under single sign-on (DG-399) the break-glass section already speaks for
  // the owner: the owner wording never doubles it.
  const sso = html(ui.PersonalSignInPage, {
    state: STATE,
    methods: { ...BOTH, password: false, sso: "oidc" },
    supportsPasskey: true,
  });
  assert.ok(sso.includes('data-slot="personal-sign-in-break-glass"'));
  assert.ok(sso.includes(labels.ssoBody.replace("'", "&#x27;")));
  assert.ok(!sso.includes(labels.ownerHeading));
  assert.ok(!sso.includes('data-slot="personal-sign-in-owner"'));
});

// DG-582 (owner ruling 2026-12-17): where email and password are the owner's alone, invited
// people see only Google and a passkey; the owner opens the form with `#owner`.
test("email and password the owner's alone: the owner form stays hidden until #owner asks for it", () => {
  const labels = ui.PERSONAL_SIGN_IN_LABELS;
  const props = {
    state: STATE,
    methods: { ...BOTH, password: false, passwordReset: true },
    supportsPasskey: true,
  };
  // No window in this test: the address has no fragment, as for every invited person.
  for (const page of [
    html(ui.PersonalSignInPage, props),
    html(ui.PersonalSignInPage, { ...props, ownerForm: false }),
  ]) {
    assert.ok(page.includes('data-method="google"'));
    assert.ok(page.includes('data-method="passkey"'));
    assert.ok(!page.includes(labels.ownerHeading));
    assert.ok(!page.includes('data-slot="personal-sign-in-owner"'));
    assert.ok(!page.includes('data-slot="personal-sign-in-form"'));
    assert.ok(!page.includes('type="password"'));
    assert.ok(!page.includes('data-slot="personal-sign-in-forgot-link"'));
  }
  // Only the exact fragment asks; invitation and reset fragments do not.
  assert.equal(ui.OWNER_FRAGMENT, "#owner");
  assert.equal(ui.asksForOwnerForm("#owner"), true);
  for (const hash of [
    "",
    "#",
    "#owner2",
    "#Owner",
    "#invitation=x",
    "#reset=y",
  ])
    assert.equal(ui.asksForOwnerForm(hash), false, hash);
  // "Start again" keeps #owner, so a bookmark of /sign-in#owner reaches the form.
  assert.equal(
    ui.startAgainUrl("#owner"),
    "/api/auth/login?returnPath=%2F#owner",
  );
  assert.equal(ui.startAgainUrl(""), "/api/auth/login?returnPath=%2F");
  assert.equal(ui.startAgainUrl("#reset=y"), "/api/auth/login?returnPath=%2F");
  // Offered to everyone or under single sign-on, #owner changes nothing.
  for (const methods of [BOTH, { ...BOTH, password: false, sso: "oidc" }])
    assert.equal(
      html(ui.PersonalSignInPage, { ...props, methods, ownerForm: true }),
      html(ui.PersonalSignInPage, { ...props, methods, ownerForm: false }),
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

// --- Single sign-on (DG-399 D5) --------------------------------------------------------------

const SSO_ON = {
  google: false,
  passkey: true,
  passwordReset: true,
  sso: "oidc",
};
const ssoPage = (methods, supportsPasskey = true) =>
  html(ui.PersonalSignInPage, { state: STATE, methods, supportsPasskey });
/** The opening tag of the first button that carries `marker`. */
const buttonTag = (page, marker) =>
  page.match(new RegExp(`<button[^>]*${marker}[^>]*>`))?.[0] ?? "";

test("single sign-on: the page leads with its button, and keeps email and password for the break-glass administrator, quieter and in words", () => {
  const page = ssoPage(SSO_ON);
  assert.match(page, /data-method="sso"[^>]*>Single sign-on<\/button>/);
  // The markup escapes the apostrophe.
  assert.ok(
    page.includes(ui.PERSONAL_SIGN_IN_LABELS.ssoBody.replace("'", "&#x27;")),
  );
  // The single sign-on button comes before the administrator's form.
  assert.ok(
    page.indexOf('data-method="sso"') <
      page.indexOf('data-slot="personal-sign-in-form"'),
  );
  assert.match(page, /<section[^>]*data-slot="personal-sign-in-break-glass"/);
  const section = page.slice(
    page.indexOf('data-slot="personal-sign-in-break-glass"'),
  );
  assert.ok(section.includes(">Administrator access<"));
  assert.ok(
    section.includes(
      "If single sign-on is unavailable, the Atlas administrator signs in here with email and password. Everyone else uses single sign-on.",
    ),
  );
  // Email and password, "Forgot password?" and the passkey sit in that section.
  for (const marker of [
    'autoComplete="current-password"',
    'data-slot="personal-sign-in-forgot-link"',
    'data-method="passkey"',
  ])
    assert.ok(section.includes(marker), marker);
  // One accent: the single sign-on button; the administrator's Sign in is the
  // same gray plate as the passkey button.
  const submit = buttonTag(page, 'type="submit"');
  const passkey = buttonTag(page, 'data-method="passkey"');
  const single = buttonTag(page, 'data-method="sso"');
  const classes = (tag) => tag.match(/class="([^"]*)"/)?.[1] ?? "";
  assert.equal(
    classes(submit).replace("mt-4 ", ""),
    classes(passkey),
    "the administrator's Sign in is a gray plate",
  );
  assert.notEqual(classes(single), classes(passkey));
  // No "or" divider of the ordinary page, and Google only when it is on.
  assert.doesNotMatch(page, /personal-sign-in-others/);
  assert.doesNotMatch(page, /data-method="google"/);
  const withGoogle = ssoPage({ ...SSO_ON, google: true });
  assert.match(withGoogle, /data-method="google"[^>]*>Sign in with Google</);
  assert.ok(
    withGoogle.indexOf('data-method="google"') <
      withGoogle.indexOf('data-slot="personal-sign-in-break-glass"'),
    "Google sits beside single sign-on, above the administrator's form",
  );
});

test("single sign-on: without sso the page is the ordinary one, with no single sign-on words", () => {
  for (const methods of [
    { ...SSO_ON, sso: null },
    { google: true, passkey: true, passwordReset: true },
  ]) {
    const page = ssoPage(methods);
    assert.doesNotMatch(page, /data-method="sso"|break-glass|single sign-on/i);
    assert.ok(page.includes(ui.PERSONAL_SIGN_IN_LABELS.body));
    assert.match(page, /personal-sign-in-others/);
    // Sign in stays the accent: not the passkey's gray plate.
    const classes = (tag) => tag.match(/class="([^"]*)"/)?.[1] ?? "";
    assert.notEqual(
      classes(buttonTag(page, 'type="submit"')).replace("mt-4 ", ""),
      classes(buttonTag(page, 'data-method="passkey"')),
    );
  }
});

test("single sign-on: the start posts exactly the named provider ID and bridge in one request, then opens the provider's address", async () => {
  const idp = "https://login.example.org/authorize?client_id=atlas";
  const sso = "https://idp.example.org/saml/sso?SAMLRequest=x&RelayState=y";
  for (const [providerId, url] of [
    ["oidc", idp],
    ["saml", sso],
  ]) {
    const named = stub([200, { url, redirect: true }]);
    assert.deepEqual(await ui.signInWithSso(STATE, providerId, named.fetch), {
      ok: true,
      next: url,
    });
    assert.equal(named.calls.length, 1, providerId);
    assert.equal(named.calls[0].url, "/api/identity/better-auth/sign-in/sso");
    assert.equal(named.calls[0].init.method, "POST");
    assert.equal(named.calls[0].init.credentials, "same-origin");
    assert.deepEqual(JSON.parse(named.calls[0].init.body), {
      providerId,
      callbackURL: BRIDGE,
    });
  }
  // A 400 for the named protocol is the answer: no second request with the other one.
  const refused = stub(
    [400, { error: "Request is not valid.", code: "invalid-request" }],
    [200, { url: sso, redirect: true }],
  );
  assert.deepEqual(await ui.signInWithSso(STATE, "oidc", refused.fetch), {
    ok: false,
    error: "unavailable",
  });
  assert.equal(refused.calls.length, 1);
  // A value outside the contract is never posted.
  const other = stub([200, { url: idp }]);
  assert.deepEqual(await ui.signInWithSso(STATE, "google", other.fetch), {
    ok: false,
    error: "unavailable",
  });
  assert.equal(other.calls.length, 0);
  // The development command's stand-in provider on plain-http loopback, from a page on
  // loopback too.
  const local = "http://127.0.0.1:9401/authorize?x=1";
  assert.deepEqual(
    await ui.signInWithSso(
      STATE,
      "oidc",
      stub([200, { url: local }]).fetch,
      "localhost",
    ),
    { ok: true, next: local },
  );
});

// DG-399 D5 review round 1: plain http is the development command's stand-in provider only,
// so it is opened only when both the provider address and the page are on this machine's
// loopback. A deployment's page (or no page at all) never opens plain http, not even a
// loopback one; https opens from any page.
test("single sign-on: a plain-http provider address opens only when the page is on loopback too", async () => {
  const start = (url, pageHost) =>
    ui.signInWithSso(STATE, "oidc", stub([200, { url }]).fetch, pageHost);
  for (const url of [
    "http://127.0.0.1:9401/authorize?x=1",
    "http://localhost:9401/authorize",
    "http://[::1]:9401/authorize",
  ]) {
    for (const pageHost of ["localhost", "127.0.0.1", "[::1]"])
      assert.deepEqual(
        await start(url, pageHost),
        { ok: true, next: new URL(url).href },
        `${url} from ${pageHost}`,
      );
    for (const pageHost of ["atlas.example.org", "localhost.example.org", ""])
      assert.deepEqual(
        await start(url, pageHost),
        { ok: false, error: "unavailable" },
        `${url} from ${pageHost || "no page"}`,
      );
  }
  // Without a page host argument, outside a browser there is no page: refused.
  assert.deepEqual(
    await ui.signInWithSso(
      STATE,
      "oidc",
      stub([200, { url: "http://127.0.0.1:9401/authorize" }]).fetch,
    ),
    { ok: false, error: "unavailable" },
  );
  const secure = "https://login.example.org/authorize?client_id=atlas";
  for (const pageHost of ["atlas.example.org", "localhost", ""])
    assert.deepEqual(await start(secure, pageHost), { ok: true, next: secure });
});

test("single sign-on: a SAML deployment's answer leads with the same button as an OIDC one", () => {
  const saml = ssoPage({ ...SSO_ON, sso: "saml" });
  assert.match(saml, /data-method="sso"[^>]*>Single sign-on<\/button>/);
  assert.match(saml, /data-slot="personal-sign-in-break-glass"/);
  assert.equal(saml, ssoPage(SSO_ON));
});

test("single sign-on: a refused start or an address Atlas would not open reads in plain words", async () => {
  for (const [answers, error] of [
    [[[429, { code: "too-many-requests" }]], "too-many-tries"],
    [[[404, { error: "x", code: "not-found" }]], "unavailable"],
    [[[503, { error: "x", code: "service-unavailable" }]], "unavailable"],
    [[[400, { code: "invalid-request" }]], "unavailable"],
    [[[200, { url: "http://idp.example.org/authorize" }]], "unavailable"],
    [[[200, { url: "javascript:alert(1)" }]], "unavailable"],
    [[[200, { redirect: true }]], "unavailable"],
    [[new TypeError("Failed to fetch")], "unavailable"],
  ])
    for (const providerId of ["oidc", "saml"])
      assert.deepEqual(
        await ui.signInWithSso(STATE, providerId, stub(...answers).fetch),
        { ok: false, error },
        `${providerId} ${JSON.stringify(answers)}`,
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

// --- DG-398 B: invitation and reset links, and "Forgot password?" ----------------------------
// The browser walk cannot reach the reset screens (its harness sends no mail and so offers no
// reset); these component and request tests stand in for them.

const INVITATION =
  "0f1e2d3c-4b5a-4697-8899-aabbccddeeff." + "T".repeat(42) + "_";
const RESET = "R".repeat(31) + "-";
const NEW_PASSWORD = "a new password, long enough";

test("links: only the exact invitation and reset fragments open their screens; a malformed one is invalid", () => {
  assert.equal(ui.signInLinkFrom(""), null);
  assert.equal(ui.signInLinkFrom("#signin-refused"), null);
  assert.equal(ui.signInLinkFrom("#m/doc"), null);
  assert.deepEqual(ui.signInLinkFrom(`#invitation=${INVITATION}`), {
    kind: "invitation",
    invitation: INVITATION,
  });
  assert.deepEqual(ui.signInLinkFrom(`#reset=${RESET}`), {
    kind: "reset",
    token: RESET,
  });
  // The reset link's token is URI-encoded by its builder; an encoded safe token reads the same.
  assert.deepEqual(ui.signInLinkFrom(`#reset=${encodeURIComponent(RESET)}`), {
    kind: "reset",
    token: RESET,
  });
  for (const hash of [
    "#invitation=",
    `#invitation=${INVITATION.slice(0, -1)}`,
    `#invitation=${INVITATION}x`,
    `#invitation=${INVITATION.toUpperCase()}`,
    "#invitation=not-an-id.token",
    "#reset=",
    "#reset=short",
    `#reset=${"R".repeat(65)}`,
    "#reset=%E0%A4%A",
    `#reset=${RESET}%20`,
  ])
    assert.equal(ui.signInLinkFrom(hash), "invalid", hash);
});

test("links: a new password needs 12 to 128 characters and the same text twice", () => {
  assert.equal(
    ui.newPasswordError("x".repeat(11), "x".repeat(11)),
    "password-short",
  );
  assert.equal(
    ui.newPasswordError("x".repeat(129), "x".repeat(129)),
    "password-long",
  );
  assert.equal(
    ui.newPasswordError(NEW_PASSWORD, `${NEW_PASSWORD} `),
    "password-mismatch",
  );
  assert.equal(ui.newPasswordError("x".repeat(12), "x".repeat(12)), null);
  assert.equal(ui.newPasswordError("x".repeat(128), "x".repeat(128)), null);
  assert.equal(ui.displayNameOf("  Ada\u0000 Lovelace\n "), "Ada  Lovelace");
});

test("invitation: the token goes only in the one POST body, never in an address", async () => {
  const { fetch, calls } = stub([200, { email: "new@example.org" }]);
  assert.deepEqual(
    await ui.acceptInvitation(
      { invitation: INVITATION, password: NEW_PASSWORD, name: " Ada\tL " },
      fetch,
    ),
    { ok: true, email: "new@example.org" },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/identity/better-auth/invitation/accept");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    invitation: INVITATION,
    password: NEW_PASSWORD,
    name: "Ada L",
  });
  // An empty name is left out: the engine then uses the address.
  const blank = stub([200, { email: "new@example.org" }]);
  await ui.acceptInvitation(
    { invitation: INVITATION, password: NEW_PASSWORD, name: " \n " },
    blank.fetch,
  );
  assert.deepEqual(Object.keys(JSON.parse(blank.calls[0].init.body)), [
    "invitation",
    "password",
  ]);
  // Opened without a login attempt, the page starts one and keeps the invitation in the
  // fragment: the query (which the server sees and logs as a path) holds no part of it.
  const url = ui.invitationLoginUrl(INVITATION);
  assert.equal(url, `/api/auth/login?returnPath=%2F#invitation=${INVITATION}`);
  const token = INVITATION.split(".")[1];
  assert.ok(!url.split("#")[0].includes(token));
  assert.ok(!url.split("#")[0].includes("invitation"));
});

test("invitation: each refusal reads in plain words", async () => {
  for (const [answer, error] of [
    [[400, { code: "invitation-invalid", error: "x" }], "invitation-invalid"],
    [[400, { code: "invalid-request", error: "x" }], "invitation-invalid"],
    [[404, { code: "not-found", error: "x" }], "invitation-invalid"],
    [[409, { code: "conflict", error: "x" }], "address-taken"],
    [[429, { code: "capacity-exceeded", error: "x" }], "too-many-tries"],
    [[503, { code: "service-unavailable", error: "x" }], "account-unavailable"],
    [[200, {}], "account-unavailable"],
    [new TypeError("Failed to fetch"), "account-unavailable"],
  ]) {
    const { fetch } = stub(answer);
    assert.deepEqual(
      await ui.acceptInvitation(
        { invitation: INVITATION, password: NEW_PASSWORD, name: "" },
        fetch,
      ),
      { ok: false, error },
      JSON.stringify(answer),
    );
  }
  assert.equal(
    ui.LINK_ERRORS["invitation-invalid"],
    "This invitation link is not valid any more. Ask the person who invited you for a new one.",
  );
  assert.equal(
    ui.LINK_ERRORS["address-taken"],
    "This email address already has an Atlas account. Sign in instead.",
  );
  for (const sentence of Object.values(ui.LINK_ERRORS))
    assert.doesNotMatch(
      sentence,
      /INVALID|APIError|BAD_REQUEST|conflict|engine|Better Auth|token/i,
    );
});

test("invitation: the page draws the join form from its link, and the account-ready notice", () => {
  const link = { kind: "invitation", invitation: INVITATION };
  const page = html(ui.PersonalSignInPage, {
    state: STATE,
    methods: BOTH,
    supportsPasskey: true,
    link,
  });
  assert.match(page, /data-slot="personal-sign-in-invitation"/);
  assert.match(page, /<h1[^>]*>Join Atlas<\/h1>/);
  assert.match(page, /autoComplete="name"/);
  assert.equal(page.match(/autoComplete="new-password"/g).length, 2);
  assert.match(page, /type="submit"[^>]*>Join Atlas<\/button>/);
  // No token in the markup, and none of the sign-in page's other ways in.
  assert.ok(!page.includes(INVITATION.split(".")[1]));
  assert.doesNotMatch(page, /data-method|current-password|Forgot/);
  // Without a login attempt the page only says it is opening the invitation.
  const opening = html(ui.PersonalSignInPage, {
    state: null,
    methods: BOTH,
    link,
    navigate: () => {},
  });
  assert.ok(opening.includes(ui.SIGN_IN_LINK_LABELS.opening));
  assert.doesNotMatch(opening, /<form|<input|Start again/);
  // A refusal and the account-ready notice.
  const taken = html(ui.InvitationView, {
    invitation: INVITATION,
    state: STATE,
    navigate: () => {},
    onSignIn: () => {},
    initialError: "address-taken",
  });
  assert.match(taken, /role="alert"[^>]*data-error="address-taken"/);
  assert.ok(taken.includes(ui.LINK_ERRORS["address-taken"]));
  const ready = html(ui.InvitationView, {
    invitation: INVITATION,
    state: STATE,
    navigate: () => {},
    onSignIn: () => {},
    initialReady: true,
  });
  assert.match(ready, /data-slot="personal-sign-in-account-ready"/);
  assert.match(ready, /<button[^>]*>Sign in<\/button>/);
  assert.doesNotMatch(ready, /<form/);
});

test("links: a malformed link says so and offers only the ordinary sign-in", () => {
  const page = html(ui.PersonalSignInPage, {
    state: STATE,
    methods: BOTH,
    link: "invalid",
  });
  assert.match(page, /data-slot="personal-sign-in-invalid-link"/);
  assert.ok(page.includes(ui.SIGN_IN_LINK_LABELS.invalid));
  assert.match(page, /<button[^>]*>Sign in<\/button>/);
  assert.doesNotMatch(page, /<form|<input/);
});

test("forgot password: offered only where the deployment sends reset links", () => {
  const page = (methods) =>
    html(ui.PersonalSignInPage, {
      state: STATE,
      methods,
      supportsPasskey: true,
    });
  assert.match(
    page({ ...BOTH, passwordReset: true }),
    /data-slot="personal-sign-in-forgot-link"[^>]*>Forgot password\?<\/button>/,
  );
  for (const methods of [BOTH, { ...BOTH, passwordReset: false }])
    assert.doesNotMatch(page(methods), /Forgot|personal-sign-in-forgot/);
  // Opening the screen without reset links stays on the sign-in form.
  const refused = html(ui.PersonalSignInPage, {
    state: STATE,
    methods: BOTH,
    initialForgot: true,
  });
  assert.match(refused, /<h1[^>]*>Sign in to Atlas<\/h1>/);
  const forgot = html(ui.PersonalSignInPage, {
    state: STATE,
    methods: { ...BOTH, passwordReset: true },
    initialForgot: true,
  });
  assert.match(forgot, /data-slot="personal-sign-in-forgot"/);
  assert.match(forgot, /<h1[^>]*>Reset your password<\/h1>/);
  assert.match(forgot, /type="submit"[^>]*>Send reset link<\/button>/);
  assert.match(forgot, /<button[^>]*>Back to sign in<\/button>/);
  const sent = html(ui.ForgotPasswordView, {
    onBack: () => {},
    initialSent: true,
  });
  assert.match(sent, /data-slot="personal-sign-in-forgot-sent"/);
  assert.ok(sent.includes(ui.SIGN_IN_LINK_LABELS.sent));
  assert.doesNotMatch(sent, /<form|<input/);
});

test("forgot password: every answer, and no answer, ends in the same confirmation", async () => {
  // The page shows `sent` after this resolves; it must resolve the same way whatever happens.
  for (const answer of [
    [200, {}],
    [400, { code: "invalid-request", error: "x" }],
    [404, { code: "not-found", error: "x" }],
    [429, { code: "capacity-exceeded", error: "x" }],
    [503, { code: "service-unavailable", error: "x" }],
    new TypeError("Failed to fetch"),
  ]) {
    const { fetch, calls } = stub(answer);
    assert.equal(
      await ui.requestPasswordReset(" someone@example.org ", fetch),
      undefined,
      JSON.stringify(answer),
    );
    assert.equal(
      calls[0].url,
      "/api/identity/better-auth/request-password-reset",
    );
    assert.equal(calls[0].init.method, "POST");
    assert.deepEqual(JSON.parse(calls[0].init.body), {
      email: "someone@example.org",
    });
  }
  // The confirmation names no address and says nothing about whether one exists.
  assert.doesNotMatch(
    ui.SIGN_IN_LINK_LABELS.sent,
    /@|not found|no account|unknown/i,
  );
});

test("reset: the token goes only in the POST body; refusals read in plain words", async () => {
  const { fetch, calls } = stub([200, {}]);
  assert.deepEqual(
    await ui.resetPassword({ token: RESET, newPassword: NEW_PASSWORD }, fetch),
    { ok: true },
  );
  assert.equal(calls[0].url, "/api/identity/better-auth/reset-password");
  assert.ok(!calls[0].url.includes(RESET));
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    token: RESET,
    newPassword: NEW_PASSWORD,
  });
  for (const [answer, error] of [
    [[400, { code: "invalid-request", error: "x" }], "reset-invalid"],
    [[404, { code: "not-found", error: "x" }], "reset-invalid"],
    [[429, { code: "capacity-exceeded", error: "x" }], "too-many-tries"],
    // The one-unit rollback (DG-398): the password is unchanged, and the page says so.
    [[503, { code: "service-unavailable", error: "x" }], "reset-failed"],
    [new TypeError("Failed to fetch"), "reset-failed"],
  ]) {
    const stubbed = stub(answer);
    assert.deepEqual(
      await ui.resetPassword(
        { token: RESET, newPassword: NEW_PASSWORD },
        stubbed.fetch,
      ),
      { ok: false, error },
      JSON.stringify(answer),
    );
  }
  assert.equal(
    ui.LINK_ERRORS["reset-failed"],
    "Your password was not changed. Try again in a few minutes.",
  );
});

test("reset: the link opens the new-password form, then says the person is signed out everywhere", () => {
  const page = html(ui.PersonalSignInPage, {
    state: null,
    methods: { ...BOTH, passwordReset: true },
    link: { kind: "reset", token: RESET },
  });
  assert.match(page, /data-slot="personal-sign-in-reset"/);
  assert.match(page, /<h1[^>]*>Choose a new password<\/h1>/);
  assert.equal(page.match(/autoComplete="new-password"/g).length, 2);
  assert.match(page, /type="submit"[^>]*>Change password<\/button>/);
  assert.ok(!page.includes(RESET));
  // A reset needs no login attempt: no "start again" in its place.
  assert.doesNotMatch(page, /Start again|data-method|current-password/);
  const failed = html(ui.ResetView, {
    token: RESET,
    onSignIn: () => {},
    initialError: "reset-invalid",
  });
  assert.match(failed, /role="alert"[^>]*data-error="reset-invalid"/);
  assert.ok(failed.includes(ui.LINK_ERRORS["reset-invalid"]));
  const done = html(ui.ResetView, {
    token: RESET,
    onSignIn: () => {},
    initialDone: true,
  });
  assert.match(done, /data-slot="personal-sign-in-reset-done"/);
  assert.match(done, /<h1[^>]*>Password changed<\/h1>/);
  assert.ok(
    done.includes(
      "Your password is changed and you are signed out of Atlas in every browser. Sign in with your new password.",
    ),
  );
  assert.match(done, /<button[^>]*>Sign in<\/button>/);
  assert.doesNotMatch(done, /<form|<input/);
});

test("reset: a set password drops the token from the address, a refused one keeps it (no DOM: a stubbed window)", async () => {
  const entries = [];
  const fakeWindow = {
    location: { pathname: "/sign-in", search: "", hash: `#reset=${RESET}` },
    history: {
      state: { kept: true },
      replaceState: (...args) => entries.push(args),
    },
  };
  assert.equal(globalThis.window, undefined);
  globalThis.window = fakeWindow;
  try {
    // Refused or failed: the token stays, so the person can correct and try again.
    for (const answer of [
      [400, { code: "invalid-request", error: "x" }],
      [503, { code: "service-unavailable", error: "x" }],
    ]) {
      const { fetch } = stub(answer);
      const outcome = await ui.finishReset(
        { token: RESET, newPassword: NEW_PASSWORD },
        { fetchImpl: fetch },
      );
      assert.equal(outcome.ok, false);
      assert.deepEqual(entries, [], JSON.stringify(answer));
    }
    // Set: the current entry is replaced by the address without its fragment.
    const { fetch } = stub([200, {}]);
    assert.deepEqual(
      await ui.finishReset(
        { token: RESET, newPassword: NEW_PASSWORD },
        { fetchImpl: fetch },
      ),
      { ok: true },
    );
    assert.deepEqual(entries, [[{ kept: true }, "", "/sign-in"]]);
    assert.ok(!entries.flat().some((part) => String(part).includes(RESET)));
  } finally {
    delete globalThis.window;
  }
  // Without a browser there is nothing to drop, and nothing throws.
  ui.forgetLink();
});
