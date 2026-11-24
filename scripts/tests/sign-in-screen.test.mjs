import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { runnerImport } from "vite";
import { organizationName } from "../../server/managed/organization.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The active organization pack's name, escaped for a pattern (docs/organization-pack.md, "Wording").
const ORG = organizationName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { loginUrl, isAuthenticationRequired, WorkspaceApiError, getSession } =
  await load("src/workspace/client.ts");
const signIn = await load("scripts/tests/helpers/sign-in-entry.ts");
const {
  SIGN_IN_LABELS,
  SIGN_IN_NOTICE_HASHES,
  SignInScreen,
  clearSignInNotice,
  gateOutcome,
  signInNoticeFrom,
} = signIn;

const at = (pathname, search = "", hash = "") => ({ pathname, search, hash });

test("loginUrl sends the current path, query and hash route as returnPath", () => {
  assert.equal(loginUrl(at("/")), "/api/auth/login?returnPath=%2F");
  // The consent sign-in before an invitation email (owner decision 2026-10-11).
  assert.equal(
    loginUrl(at("/", "", "#settings/admin"), { consent: "mail" }),
    "/api/auth/login?returnPath=%2F%23settings%2Fadmin&consent=mail",
  );
  assert.equal(
    loginUrl(at("//evil.example"), { consent: "mail" }),
    "/api/auth/login?returnPath=%2F&consent=mail",
  );
  assert.equal(
    loginUrl(at("/app", "?a=1&b=2", "#/view/x.yaml")),
    "/api/auth/login?returnPath=%2Fapp%3Fa%3D1%26b%3D2%23%2Fview%2Fx.yaml",
  );
});

test("loginUrl falls back to / for anything the server would refuse", () => {
  const fallback = "/api/auth/login?returnPath=%2F";
  assert.equal(loginUrl(at("//evil.example")), fallback);
  assert.equal(loginUrl(at("/a\\b")), fallback);
  assert.equal(loginUrl(at("/" + "a".repeat(1024))), fallback);
  assert.equal(loginUrl(at("/", "", "#é")), fallback);
  assert.notEqual(loginUrl(at("/" + "a".repeat(1023))), fallback);
});

test("only 401 authentication-required counts as anonymous", () => {
  const err = (status, code) => new WorkspaceApiError(status, "x", code);
  assert.equal(
    isAuthenticationRequired(err(401, "authentication-required")),
    true,
  );
  assert.equal(isAuthenticationRequired(err(401, "other")), false);
  assert.equal(
    isAuthenticationRequired(err(503, "service-unavailable")),
    false,
  );
  assert.equal(
    isAuthenticationRequired(new TypeError("Failed to fetch")),
    false,
  );
  assert.equal(
    isAuthenticationRequired(err(403, "authentication-required")),
    false,
  );
});

test("sign-in screen has a landmark, one heading and an enabled button", () => {
  const html = renderToStaticMarkup(createElement(SignInScreen, {}));
  assert.match(html, /<main[^>]*aria-labelledby="sign-in-title"/);
  assert.match(html, /<h1[^>]*id="sign-in-title"[^>]*>Sign in to Atlas<\/h1>/);
  assert.match(
    html,
    new RegExp(`<button[^>]*>Sign in with your ${ORG} account</button>`),
  );
  assert.doesNotMatch(html, /disabled=""/);
  assert.doesNotMatch(html, /sign-in may be unavailable/);
});

// SessionGate's default probe is getSession: a resolved probe renders the app, and only
// a 401 authentication-required rejection shows the sign-in screen.
test("the gate's probe admits a signed-in managed v2 session and flags only 401", async () => {
  const managed = {
    version: 2,
    mode: "managed",
    subject: {
      id: "60239830-e09e-41cd-9cfa-ad74eca43790",
      tenantId: "11111111-1111-4111-8111-111111111111",
      displayName: "Test employee",
    },
    userAuthorizationEnforced: true,
    deploymentRole: "employee",
    capabilities: { "session.read": { allowed: true, reason: "allowed" } },
  };
  const respond = (status, body) => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify(body), { status });
  };
  respond(200, managed);
  assert.equal((await getSession()).version, 2);
  respond(401, {
    error: "Authentication is required.",
    code: "authentication-required",
  });
  await assert.rejects(getSession(), (error) =>
    isAuthenticationRequired(error),
  );
  respond(200, { ...managed, deploymentRole: "viewer" });
  await assert.rejects(
    getSession(),
    (error) =>
      !isAuthenticationRequired(error) && error.code === "session-invalid",
  );
});

// DG-72 review (wave 2): the sign-in callback sends a refused browser sign-in to
// `/#signin-refused` and an undecidable one to `/#signin-unavailable`.
test("only the exact callback hashes carry a sign-in notice", () => {
  assert.equal(signInNoticeFrom("#signin-refused"), "refused");
  assert.equal(signInNoticeFrom("#signin-unavailable"), "unavailable");
  assert.equal(SIGN_IN_NOTICE_HASHES.refused, "#signin-refused");
  assert.equal(SIGN_IN_NOTICE_HASHES.unavailable, "#signin-unavailable");
  for (const hash of [
    "",
    "#",
    "#home",
    "#signin-refused&x=1",
    "#signin-refusedx",
    "#SIGNIN-REFUSED",
    "#signin",
    "signin-refused",
  ])
    assert.equal(signInNoticeFrom(hash), null, hash);
});

test("a shown notice leaves the address without a navigation", () => {
  const calls = [];
  const history = {
    state: { kept: true },
    replaceState: (...args) => calls.push(args),
  };
  clearSignInNotice(
    { pathname: "/app", search: "?a=1", hash: "#signin-refused" },
    history,
  );
  assert.deepEqual(calls, [[{ kept: true }, "", "/app?a=1"]]);
  // Any other hash is left exactly as it is.
  clearSignInNotice({ pathname: "/", search: "", hash: "#home" }, history);
  clearSignInNotice({ pathname: "/", search: "", hash: "" }, history);
  assert.equal(calls.length, 1);
});

test("the removed local mode shows its notice and no sign-in button (DG-113)", () => {
  const notice = "local-mode-removed";
  const html = renderToStaticMarkup(createElement(SignInScreen, { notice }));
  assert.match(html, /data-notice="local-mode-removed"/);
  assert.match(html, /data-slot="sign-in-notice"/);
  assert.ok(html.includes(SIGN_IN_LABELS.notices[notice]));
  assert.match(SIGN_IN_LABELS.notices[notice], /local mode[^.]*removed/);
  assert.match(SIGN_IN_LABELS.notices[notice], /pnpm dev\b/);
  // Nothing to sign in to: no button, no redirect hint.
  assert.doesNotMatch(html, /<button/);
  assert.ok(!html.includes(SIGN_IN_LABELS.hint));
  // Only the callback hashes carry a notice; this one never comes from the address.
  assert.equal(signInNoticeFrom("#local-mode-removed"), null);
  assert.ok(!Object.keys(SIGN_IN_NOTICE_HASHES).includes(notice));
});

test("a refused or unavailable sign-in reads calmly, without a reason, with Try again", () => {
  for (const [notice, sentence] of [
    [
      "refused",
      "Your account can’t use Atlas right now. Contact your Atlas administrator.",
    ],
    [
      "unavailable",
      "Sign-in is temporarily unavailable. Try again in a few minutes.",
    ],
  ]) {
    assert.equal(SIGN_IN_LABELS.notices[notice], sentence);
    const html = renderToStaticMarkup(createElement(SignInScreen, { notice }));
    assert.match(html, new RegExp(`data-notice="${notice}"`));
    assert.match(
      html,
      /<h1[^>]*id="sign-in-title"[^>]*>Sign in to Atlas<\/h1>/,
    );
    assert.ok(html.includes(sentence), notice);
    // The one button is Try again, described by the notice it answers.
    const button = html.match(/<button[^>]*>([^<]*)<\/button>/);
    assert.equal(button?.[1], "Try again");
    const described = button[0].match(/aria-describedby="([^"]+)"/)?.[1];
    assert.ok(described, "the button names the notice");
    assert.match(
      html,
      new RegExp(
        `id="${described}"[^>]*data-slot="sign-in-notice"|data-slot="sign-in-notice"[^>]*id="${described}"`,
      ),
    );
    assert.equal(html.match(/<button/g).length, 1);
    // No reason details: nothing about suspension, eligibility, groups or directories.
    assert.doesNotMatch(html, /suspend|eligib|directory|group|reason/i);
    assert.doesNotMatch(html, /disabled=""/);
  }
  // Without a notice the screen is unchanged.
  const plain = renderToStaticMarkup(createElement(SignInScreen, {}));
  assert.doesNotMatch(
    plain,
    /data-notice|sign-in-notice|aria-describedby|Try again/,
  );
});

test("the gate shows a notice only on the sign-in screen and refuses the removed local mode", () => {
  // The gate's own error class: one module graph with sign-in-screen.tsx.
  const { WorkspaceApiError: GateError } = signIn;
  const anonymous = new GateError(
    401,
    "Authentication is required.",
    "authentication-required",
  );
  const managed = { version: 2, mode: "managed" };
  const localMode = new GateError(
    410,
    "This server runs the removed file-based local mode.",
    "local-mode-removed",
  );
  // Managed anonymous: the sign-in screen, with the notice (it clears the hash once shown).
  assert.deepEqual(gateOutcome({ error: anonymous }, "refused"), {
    state: { kind: "sign-in", notice: "refused" },
    dropNotice: false,
  });
  assert.deepEqual(gateOutcome({ error: anonymous }, null), {
    state: { kind: "sign-in", notice: null },
    dropNotice: false,
  });
  // Signed in to a managed server: the app; a stale notice is dropped unshown.
  assert.deepEqual(gateOutcome({ session: managed }, "unavailable"), {
    state: { kind: "app", session: managed },
    dropNotice: true,
  });
  assert.deepEqual(gateOutcome({ session: managed }, null), {
    state: { kind: "app", session: managed },
    dropNotice: false,
  });
  // DG-113: the removed local mode's session is the sign-in screen with its own notice,
  // whatever the address carried; the app never opens.
  for (const notice of [null, "refused"])
    assert.deepEqual(gateOutcome({ error: localMode }, notice), {
      state: { kind: "sign-in", notice: "local-mode-removed" },
      dropNotice: false,
    });
  // A failed probe: the app as before, the hash left alone.
  for (const error of [
    new GateError(503, "Unavailable.", "service-unavailable"),
    new TypeError("Failed to fetch"),
  ])
    assert.deepEqual(gateOutcome({ error }, "unavailable"), {
      state: { kind: "app", session: null },
      dropNotice: false,
    });
});
