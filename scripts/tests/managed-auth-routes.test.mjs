import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  composeManagedServices,
  identityAdapter,
} from "../../server/managed/composition.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import {
  projectManagedSession,
  validateManagedModel,
} from "../../server/managed/projections.mjs";
import {
  identityHarness,
  configInput,
  tenantId,
} from "./helpers/identity-harness.mjs";
import {
  waitForExit,
  waitForServerStarted,
} from "./helpers/spawned-server.mjs";

const html = "<!doctype html><div>Atlas</div>";

async function distFixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-auth-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"), { recursive: true });
  await writeFile(join(dir, "dist/index.html"), html);
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  return join(dir, "dist");
}

/** Fixture dependencies: real identity adapter over the isolated OIDC/Graph harness. */
function fixtureDependencies(h, reads = []) {
  return {
    identity: identityAdapter(h.identity, h.config),
    policy: { health: async () => true },
    store: { health: async () => true },
    sessions: {
      read: async (actor) => {
        reads.push(actor);
        return projectManagedSession({
          subject: {
            id: actor.id,
            tenantId: actor.tenantId,
            displayName: actor.displayName,
          },
          deploymentRole: "employee",
          capabilities: {
            "session.read": { allowed: true, reason: "allowed" },
          },
        });
      },
    },
  };
}

async function running(t, { dependencies = {}, logs = [] } = {}) {
  const distDir = await distFixture(t);
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir, port: 0 },
    dependencies,
    logger: (entry) => logs.push(entry),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  const error = JSON.parse(response.body);
  assert.deepEqual(Object.keys(error).sort(), ["code", "error", "requestId"]);
  assert.equal(error.code, code);
  assert.equal(error.requestId, response.headers["x-request-id"]);
  assert.equal(response.headers["cache-control"], "no-store");
  return error;
}

/** Parses Set-Cookie into {name: {value, attributes}} and checks transport flags. */
function setCookies(response) {
  const out = {};
  for (const line of response.headers["set-cookie"] ?? []) {
    const [pair, ...attributes] = line.split(";").map((part) => part.trim());
    const [name, value] = pair.split("=");
    assert.match(name, /^__Host-atlas_(session|csrf|login)$/);
    assert(attributes.includes("Path=/"), line);
    assert(attributes.includes("Secure"), line);
    assert(attributes.includes("HttpOnly"), line);
    assert(attributes.includes("SameSite=Lax"), line);
    assert(!attributes.some((a) => /^domain=/i.test(a)), line);
    out[name] = {
      value,
      maxAge: Number(
        attributes.find((a) => a.startsWith("Max-Age="))?.slice(8),
      ),
    };
  }
  return out;
}

const cookieHeader = (values) =>
  Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `__Host-atlas_${name}=${value}`)
    .join("; ");

/** Full browser-shaped sign-in over HTTP. Returns the issued cookies. */
async function signIn(port, h, { returnPath = "/diagram", previous } = {}) {
  const login = await call(
    port,
    `/api/auth/login?returnPath=${encodeURIComponent(returnPath)}`,
  );
  assert.equal(login.status, 302, login.body);
  const loginCookie = setCookies(login)["__Host-atlas_login"];
  const attempt = h.callbackFor({
    authorizationUrl: login.headers.location,
    cookies: [{ value: loginCookie.value }],
  });
  const target = new URL(attempt.callbackUrl);
  const callback = await call(port, target.pathname + target.search, {
    headers: {
      Host: "evil.test",
      Cookie: cookieHeader({ login: loginCookie.value, session: previous }),
    },
  });
  return { login, loginCookie, attempt, target, callback };
}

test("login, callback, session, CSRF and logout run the real identity adapter over HTTP", async (t) => {
  const h = identityHarness();
  const logs = [];
  const reads = [];
  const port = await running(t, {
    dependencies: fixtureDependencies(h, reads),
    logs,
  });
  const { login, loginCookie, callback } = await signIn(port, h);
  const location = new URL(login.headers.location);
  assert.equal(location.origin, "https://login.microsoftonline.com");
  assert.equal(location.pathname, `/${tenantId}/oauth2/v2.0/authorize`);
  assert.equal(location.searchParams.get("code_challenge_method"), "S256");
  assert.equal(
    location.searchParams.get("redirect_uri"),
    "https://atlas.example.test/api/auth/callback",
  );
  assert.equal(login.headers["cache-control"], "no-store");
  assert.match(login.headers["x-request-id"], /^[a-f0-9-]{36}$/);
  assert.equal(loginCookie.maxAge, configInput.attemptTtlMs / 1000);

  // Host header is ignored: the callback is rebuilt from the configured origin.
  assert.equal(callback.status, 303, callback.body);
  assert.equal(callback.headers.location, "/diagram");
  assert.equal(callback.headers["cache-control"], "no-store");
  const issued = setCookies(callback);
  assert.equal(issued["__Host-atlas_login"].maxAge, 0);
  const session = issued["__Host-atlas_session"].value;
  const csrf = issued["__Host-atlas_csrf"].value;
  assert.match(session, /^[A-Za-z0-9_-]{43}$/);
  assert.match(csrf, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(session, csrf);

  const current = await call(port, "/api/session", {
    headers: { Cookie: cookieHeader({ session }) },
  });
  assert.equal(current.status, 200, current.body);
  assert.equal(current.headers["cache-control"], "no-store");
  const body = JSON.parse(current.body);
  validateManagedModel("Session", body);
  assert.deepEqual(Object.keys(body).sort(), [
    "capabilities",
    "deploymentRole",
    "mode",
    "subject",
    "userAuthorizationEnforced",
    "version",
  ]);
  assert.equal(body.version, 2);
  assert.equal(body.mode, "managed");
  assert.equal(body.userAuthorizationEnforced, true);
  assert.equal(body.deploymentRole, "employee");
  assert.equal(body.subject.tenantId, tenantId);
  assert.equal(body.subject.displayName, "Test employee");
  for (const hidden of [
    "objectId",
    "groupIds",
    "sessionId",
    "sessionVersion",
    "identityVersion",
    csrf,
  ])
    assert.equal(current.body.includes(hidden), false, hidden);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].eligible, true);

  const head = await call(port, "/api/session", {
    method: "HEAD",
    headers: { Cookie: cookieHeader({ session }) },
  });
  assert.equal(head.status, 200);
  assert.equal(head.body, "");

  const token = await call(port, "/api/auth/csrf", {
    headers: { Cookie: cookieHeader({ session, csrf }) },
  });
  assert.equal(token.status, 200, token.body);
  assert.deepEqual(JSON.parse(token.body), { token: csrf });
  assert.equal(token.headers["cache-control"], "no-store");

  const origin = "https://atlas.example.test";
  assertError(
    await call(port, "/api/auth/logout", {
      method: "POST",
      headers: { Cookie: cookieHeader({ session, csrf }), Origin: origin },
    }),
    403,
    "csrf-invalid",
  );
  assertError(
    await call(port, "/api/auth/logout", {
      method: "POST",
      headers: {
        Cookie: cookieHeader({ session }),
        Origin: "https://evil.test",
        "X-CSRF-Token": csrf,
      },
    }),
    403,
    "csrf-invalid",
  );
  assertError(
    await call(port, "/api/auth/logout", {
      method: "POST",
      headers: { Cookie: cookieHeader({ session }), "X-CSRF-Token": csrf },
    }),
    403,
    "csrf-invalid",
  );
  assertError(
    await call(port, "/api/auth/logout", {
      method: "POST",
      headers: {
        Cookie: cookieHeader({ session }),
        Origin: origin,
        "X-CSRF-Token": [csrf, csrf],
      },
    }),
    400,
    "invalid-request",
  );
  assertError(
    await call(port, "/api/auth/logout", {
      method: "POST",
      headers: { Origin: origin, "X-CSRF-Token": csrf },
    }),
    401,
    "authentication-required",
  );
  // Refused logouts never clear cookies, so a cross-site POST cannot sign a user out locally.
  const out = await call(port, "/api/auth/logout", {
    method: "POST",
    headers: {
      Cookie: cookieHeader({ session, csrf }),
      Origin: origin,
      "X-CSRF-Token": csrf,
    },
  });
  assert.equal(out.status, 204, out.body);
  assert.equal(out.body, "");
  const cleared = setCookies(out);
  for (const name of [
    "__Host-atlas_session",
    "__Host-atlas_csrf",
    "__Host-atlas_login",
  ]) {
    assert.equal(cleared[name].value, "");
    assert.equal(cleared[name].maxAge, 0);
  }
  const after = await call(port, "/api/session", {
    headers: { Cookie: cookieHeader({ session }) },
  });
  assertError(after, 401, "authentication-required");
  assert.equal(setCookies(after)["__Host-atlas_session"].maxAge, 0);
  assertError(
    await call(port, "/api/auth/csrf", {
      headers: { Cookie: cookieHeader({ session, csrf }) },
    }),
    401,
    "authentication-required",
  );
  assertError(
    await call(port, "/api/auth/logout", {
      method: "POST",
      headers: {
        Cookie: cookieHeader({ session, csrf }),
        Origin: origin,
        "X-CSRF-Token": csrf,
      },
    }),
    401,
    "authentication-required",
  );

  const serialized = JSON.stringify(logs);
  for (const secret of [session, csrf, loginCookie.value, "test-only-secret"])
    assert.equal(serialized.includes(secret), false);
  assert(logs.some((entry) => entry.event === "session-established"));
  assert(logs.some((entry) => entry.event === "session-revoked"));
  assert(
    logs.some(
      (entry) => entry.route === "auth-callback" && entry.status === 303,
    ),
  );
});

test("callback refuses missing binding, forged state, nonce mismatch, replay and ineligible users", async (t) => {
  const h = identityHarness();
  const port = await running(t, { dependencies: fixtureDependencies(h) });
  const sessions = () => h.store.state.sessions.size;

  const begin = async () => {
    const login = await call(port, "/api/auth/login");
    assert.equal(login.status, 302);
    const binding = setCookies(login)["__Host-atlas_login"].value;
    const attempt = h.callbackFor({
      authorizationUrl: login.headers.location,
      cookies: [{ value: binding }],
    });
    const target = new URL(attempt.callbackUrl);
    return { binding, path: target.pathname + target.search };
  };

  let attempt = await begin();
  assertError(await call(port, attempt.path), 401, "authentication-required");
  assertError(
    await call(port, attempt.path.replace("state=", "state=forged"), {
      headers: { Cookie: cookieHeader({ login: attempt.binding }) },
    }),
    401,
    "authentication-required",
  );
  assertError(
    await call(port, "/api/auth/callback", {
      headers: { Cookie: cookieHeader({ login: attempt.binding }) },
    }),
    401,
    "authentication-required",
  );
  assertError(
    await call(port, attempt.path, {
      headers: {
        Cookie: `${cookieHeader({ login: attempt.binding })}; __Host-atlas_login=${attempt.binding}`,
      },
    }),
    400,
    "invalid-request",
  );

  attempt = await begin();
  h.controls.claims.nonce = "wrong-nonce";
  assertError(
    await call(port, attempt.path, {
      headers: { Cookie: cookieHeader({ login: attempt.binding }) },
    }),
    401,
    "authentication-required",
  );
  // The attempt is consumed; a replay cannot reach the provider again.
  delete h.controls.claims.nonce;
  const exchanges = h.controls.exchanges;
  assertError(
    await call(port, attempt.path, {
      headers: { Cookie: cookieHeader({ login: attempt.binding }) },
    }),
    401,
    "authentication-required",
  );
  assert.equal(h.controls.exchanges, exchanges);

  for (const [name, change] of [
    ["guest", () => Object.assign(h.controls.user, { userType: "Guest" })],
    [
      "disabled",
      () => Object.assign(h.controls.user, { accountEnabled: false }),
    ],
    ["ungrouped", () => (h.controls.pages = [{ value: [] }])],
    [
      "wrong tenant",
      () => (h.controls.claims.tid = "55555555-5555-4555-8555-555555555555"),
    ],
  ]) {
    const saved = {
      user: { ...h.controls.user },
      pages: h.controls.pages,
      claims: { ...h.controls.claims },
    };
    attempt = await begin();
    change();
    const response = await call(port, attempt.path, {
      headers: { Cookie: cookieHeader({ login: attempt.binding }) },
    });
    assertError(response, 401, "authentication-required");
    assert.equal(response.headers["set-cookie"], undefined, name);
    Object.assign(h.controls, saved);
  }
  assert.equal(sessions(), 0);
});

test("a browser's sign-in that did not complete lands on the app, never on a JSON page", async (t) => {
  const h = identityHarness();
  const logs = [];
  const port = await running(t, { dependencies: fixtureDependencies(h), logs });
  const failures = () =>
    logs.filter((entry) => entry.event === "request-failed");
  const sessions = () => h.store.state.sessions.size;
  // What a browser sends when the provider redirects it to the callback.
  const browser = {
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Dest": "document",
  };
  const begin = async () => {
    const login = await call(port, "/api/auth/login");
    const binding = setCookies(login)["__Host-atlas_login"].value;
    const attempt = h.callbackFor({
      authorizationUrl: login.headers.location,
      cookies: [{ value: binding }],
    });
    const target = new URL(attempt.callbackUrl);
    return { binding, path: target.pathname + target.search };
  };
  const landed = (response, location, name) => {
    assert.equal(response.status, 303, `${name}: ${response.body}`);
    assert.equal(response.headers.location, location, name);
    assert.equal(response.body, "", name);
    assert.equal(response.headers["set-cookie"], undefined, name);
    assert.equal(response.headers["cache-control"], "no-store", name);
  };
  // Refusals: a refused person (guest, wrong tenant, ungrouped), a missing
  // or replayed attempt and a malformed callback all land on one fragment.
  for (const [name, change] of [
    ["guest", () => Object.assign(h.controls.user, { userType: "Guest" })],
    ["ungrouped", () => (h.controls.pages = [{ value: [] }])],
    [
      "wrong tenant",
      () => (h.controls.claims.tid = "55555555-5555-4555-8555-555555555555"),
    ],
  ]) {
    const saved = {
      user: { ...h.controls.user },
      pages: h.controls.pages,
      claims: { ...h.controls.claims },
    };
    const attempt = await begin();
    change();
    landed(
      await call(port, attempt.path, {
        headers: {
          ...browser,
          Cookie: cookieHeader({ login: attempt.binding }),
        },
      }),
      "/#signin-refused",
      name,
    );
    Object.assign(h.controls, saved);
  }
  const attempt = await begin();
  landed(
    await call(port, attempt.path, { headers: browser }),
    "/#signin-refused",
    "no binding cookie",
  );
  landed(
    await call(port, attempt.path, {
      headers: {
        ...browser,
        Cookie: `${cookieHeader({ login: attempt.binding })}; __Host-atlas_login=${attempt.binding}`,
      },
    }),
    "/#signin-refused",
    "repeated cookie",
  );
  // A refusal is the person's, not an outage: nothing is logged as failed.
  assert.deepEqual(failures(), []);
  // An unavailable provider or directory lands on the other fragment.
  for (const [name, change, undo] of [
    [
      "provider",
      () => (h.controls.networkFailure = true),
      () => (h.controls.networkFailure = false),
    ],
    [
      "directory",
      () => (h.controls.userStatus = 503),
      () => delete h.controls.userStatus,
    ],
  ]) {
    const next = await begin();
    change();
    landed(
      await call(port, next.path, {
        headers: { ...browser, Cookie: cookieHeader({ login: next.binding }) },
      }),
      "/#signin-unavailable",
      name,
    );
    undo();
  }
  assert.equal(sessions(), 0);
  // Each outage behind the redirect is logged with its cause, content free.
  const outages = failures();
  assert.equal(outages.length, 2);
  for (const entry of outages) {
    assert.equal(entry.route, "auth-callback");
    assert.equal(entry.status, 503);
    assert.equal(entry.code, "service-unavailable");
    assert.equal(entry.cause[0].name, "IdentityError");
    assert.equal(entry.cause[0].code, "identity-unavailable");
    for (const link of entry.cause)
      for (const key of Object.keys(link))
        assert(["name", "code", "stage", "site", "frame"].includes(key), key);
  }
  // The provider's network failure is kept as the cause; the directory's
  // refusal is named by where its answer was rejected.
  assert.equal(outages[0].cause.at(-1).name, "TypeError");
  assert.match(outages[1].cause[0].frame, /^server\/managed\/directory\.mjs:/);
  // Without any identity configured, the same.
  const bare = await running(t, { dependencies: {} });
  landed(
    await call(bare, "/api/auth/callback?code=x&state=y", { headers: browser }),
    "/#signin-unavailable",
    "unconfigured",
  );
  // Other clients keep the contract's JSON errors.
  assertError(await call(port, attempt.path), 401, "authentication-required");
  assertError(
    await call(port, attempt.path, {
      headers: {
        ...browser,
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Dest": "empty",
      },
    }),
    401,
    "authentication-required",
  );
  assertError(
    await call(bare, "/api/auth/callback?code=x&state=y"),
    503,
    "service-unavailable",
  );
  // A successful sign-in still lands on its stored return path.
  const good = await begin();
  const signedIn = await call(port, good.path, {
    headers: { ...browser, Cookie: cookieHeader({ login: good.binding }) },
  });
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.location, "/");
  assert.ok(setCookies(signedIn)["__Host-atlas_session"]);
});

test("session expiry, rotation, eligibility loss and outages fail closed", async (t) => {
  const h = identityHarness();
  const port = await running(t, { dependencies: fixtureDependencies(h) });
  const first = setCookies((await signIn(port, h)).callback);
  const session = first["__Host-atlas_session"].value;
  const get = (value) =>
    call(port, "/api/session", {
      headers: { Cookie: cookieHeader({ session: value }) },
    });
  assert.equal((await get(session)).status, 200);

  // Only SP/HTAB is cookie whitespace: an NBSP-prefixed look-alike name is
  // not our cookie (anonymous 401, nothing cleared) and is not ambiguous.
  const lookalike = await call(port, "/api/session", {
    headers: { Cookie: `\u00a0__Host-atlas_session=${session}` },
  });
  assertError(lookalike, 401, "authentication-required");
  assert.equal(lookalike.headers["set-cookie"], undefined);
  assert.equal(
    (
      await call(port, "/api/session", {
        headers: {
          Cookie: `__Host-atlas_session=${session};\t\u00a0__Host-atlas_session=${"A".repeat(43)}`,
        },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await call(port, "/api/session", {
        headers: { Cookie: `\t __Host-atlas_session=${session} \t` },
      })
    ).status,
    200,
  );

  // Re-login with the previous cookie rotates and revokes the old session.
  const second = setCookies(
    (await signIn(port, h, { previous: session })).callback,
  );
  const rotated = second["__Host-atlas_session"].value;
  assertError(await get(session), 401, "authentication-required");
  assert.equal((await get(rotated)).status, 200);

  // Group removal is enforced on the next request (fresh directory evidence)
  // and revokes the session at once (G-REVOCATION): restoring the membership
  // does not revive it, a new sign-in is required.
  h.controls.pages = [{ value: [] }];
  assertError(await get(rotated), 401, "authentication-required");
  h.controls.pages = [
    {
      value: [
        {
          id: configInput.eligibilityGroupIds[0],
          "@odata.type": "#microsoft.graph.group",
        },
      ],
    },
  ];
  assertError(await get(rotated), 401, "authentication-required");
  // Evidence must postdate the recorded revocation to create a session.
  h.advance(1);
  const current = setCookies((await signIn(port, h)).callback)[
    "__Host-atlas_session"
  ].value;
  assert.equal((await get(current)).status, 200);

  // Storage outage is 503 and keeps the cookie for a later retry.
  h.store.state.fail = true;
  const outage = await get(current);
  assertError(outage, 503, "service-unavailable");
  assert.equal(outage.headers["set-cookie"], undefined);
  h.store.state.fail = false;

  // Idle expiry.
  h.advance(configInput.idleSessionMs + 1);
  assertError(await get(current), 401, "authentication-required");

  // Forged and ambiguous cookies.
  assertError(await get("A".repeat(43)), 401, "authentication-required");
  assertError(
    await call(port, "/api/session", {
      headers: {
        Cookie: `__Host-atlas_session=${rotated}; __Host-atlas_session=${"A".repeat(43)}`,
      },
    }),
    400,
    "invalid-request",
  );
});

test("consent=mail adds Mail.Send to a delegated sign-in only; the return path is validated as usual", async (t) => {
  const scopeOf = (response) =>
    new URL(response.headers.location).searchParams.get("scope").split(" ");
  const delegated = identityHarness({
    input: {
      directoryAccess: "delegated",
      search: { enabled: true, groupReadPermission: null },
    },
  });
  const port = await running(t, {
    dependencies: fixtureDependencies(delegated),
  });
  const consent = await call(
    port,
    `/api/auth/login?returnPath=${encodeURIComponent("/#settings/admin")}&consent=mail`,
  );
  assert.equal(consent.status, 302, consent.body);
  assert.deepEqual(scopeOf(consent), [
    "openid",
    "profile",
    "offline_access",
    "https://graph.microsoft.com/User.Read",
    "https://graph.microsoft.com/Mail.Send",
  ]);
  const ordinary = await call(port, "/api/auth/login?returnPath=%2F");
  assert.ok(
    !scopeOf(ordinary).includes("https://graph.microsoft.com/Mail.Send"),
  );
  assertError(
    await call(port, "/api/auth/login?returnPath=%2F%2Fevil.test&consent=mail"),
    400,
    "invalid-request",
  );
  // Application access: accepted, nothing more requested.
  const application = identityHarness();
  const plainPort = await running(t, {
    dependencies: fixtureDependencies(application),
  });
  const plain = await call(plainPort, "/api/auth/login?consent=mail");
  assert.equal(plain.status, 302, plain.body);
  assert.deepEqual(scopeOf(plain), ["openid", "profile"]);
});

test("route inputs are bounded and domain routes, MCP and other methods stay refused", async (t) => {
  const h = identityHarness();
  const port = await running(t, { dependencies: fixtureDependencies(h) });
  for (const query of [
    "?returnPath=%2F%2Fevil.test",
    "?returnPath=https%3A%2F%2Fevil.test",
    "?returnPath=%2Fa%5Cb",
    "?returnPath=%2Fok&returnPath=%2Fother",
    "?returnPath=%2Fok&next=%2Fother",
    `?returnPath=%2F${"a".repeat(1100)}`,
    "?returnPath=%2F%0Aheader",
    // The consent sign-in (owner decision 2026-10-11) knows only `mail`.
    "?returnPath=%2Fok&consent=calendar",
    "?returnPath=%2Fok&consent=",
    "?returnPath=%2Fok&consent=mail&consent=mail",
    "?consent=MAIL",
  ])
    assertError(
      await call(port, `/api/auth/login${query}`),
      400,
      "invalid-request",
    );
  assertError(
    await call(port, "/api/auth/login", {
      headers: { "Content-Length": "2" },
      body: "{}",
    }),
    400,
    "body-not-supported",
  );
  assertError(
    await call(port, "/api/auth/logout", {
      method: "POST",
      headers: { "Content-Length": "2", "Content-Type": "application/json" },
      body: "{}",
    }),
    400,
    "body-not-supported",
  );
  assert.equal(h.store.state.attempts.size, 0);

  const { callback } = await signIn(port, h);
  const issued = setCookies(callback);
  const Cookie = cookieHeader({
    session: issued["__Host-atlas_session"].value,
    csrf: issued["__Host-atlas_csrf"].value,
  });
  assertError(
    await call(port, "/api/auth/csrf", {
      headers: { Cookie, Origin: "https://evil.test" },
    }),
    403,
    "csrf-invalid",
  );
  assertError(
    await call(port, "/api/auth/csrf", {
      headers: {
        Cookie: cookieHeader({ session: issued["__Host-atlas_session"].value }),
      },
    }),
    403,
    "csrf-invalid",
  );
  for (const [method, path] of [
    ["POST", "/api/v1/references"],
    ["GET", "/api/v1/catalog"],
    ["GET", "/api/v1/session"],
    ["POST", "/api/session"],
    ["DELETE", "/api/session"],
    ["POST", "/api/auth/login"],
    ["HEAD", "/api/auth/login"],
    ["GET", "/api/auth/logout"],
    ["POST", "/api/auth/csrf"],
    ["GET", "/API/session"],
    ["GET", "/api/session/"],
    ["GET", "/api/workspace/tree"],
  ]) {
    const response = await call(port, path, { method, headers: { Cookie } });
    if (method === "HEAD") assert.equal(response.status, 401);
    else assertError(response, 401, "authentication-required");
  }
  // Hosted MCP never reads cookies: GET is 405 (POST only), and without a
  // composed MCP adapter a POST is 503 mcp-disabled, session cookie or not.
  const get = await call(port, "/mcp", { headers: { Cookie } });
  assert.equal(get.status, 405, get.body);
  assert.equal(get.headers.allow, "POST");
  assert.equal(JSON.parse(get.body).error.data.code, "method-not-allowed");
  const ping = '{"jsonrpc":"2.0","id":1,"method":"ping"}';
  const post = await call(port, "/mcp", {
    method: "POST",
    headers: {
      Cookie,
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(ping)),
    },
    body: ping,
  });
  assert.equal(post.status, 503, post.body);
  assert.equal(JSON.parse(post.body).error.data.code, "mcp-disabled");
});

test("missing services keep readiness 503, refuse sign-in, and keep anonymous session 401", async (t) => {
  for (const dependencies of [
    {},
    composeManagedServices({ services: { store: null, identity: null } })
      .dependencies,
  ]) {
    const port = await running(t, { dependencies });
    assertError(await call(port, "/health/ready"), 503, "service-unavailable");
    assertError(
      await call(port, "/api/auth/login"),
      503,
      "service-unavailable",
    );
    assertError(
      await call(port, "/api/auth/callback?code=x&state=y"),
      503,
      "service-unavailable",
    );
    assertError(await call(port, "/api/auth/csrf"), 503, "service-unavailable");
    assertError(
      await call(port, "/api/auth/logout", { method: "POST" }),
      503,
      "service-unavailable",
    );
    assertError(
      await call(port, "/api/session"),
      401,
      "authentication-required",
    );
    assertError(
      await call(port, "/api/session", {
        headers: { Cookie: cookieHeader({ session: "A".repeat(43) }) },
      }),
      503,
      "service-unavailable",
    );
  }
});

test("composition validates configuration and fails closed without network or filesystem fallback", async (t) => {
  const none = composeManagedServices({});
  assert.deepEqual(none.status, {
    store: "unconfigured",
    identity: "unconfigured",
    cursors: "unconfigured",
    apiKeys: "unconfigured",
    mcp: "disabled",
  });
  assert.deepEqual(Object.keys(none.dependencies), []);
  // The API key pepper is reported as a status only, never its value.
  const pepper = Buffer.alloc(32, 9).toString("base64url");
  const pepperLogs = [];
  for (const [apiKeyPepper, expected] of [
    [pepper, "configured"],
    ["too-short-secret-pepper", "invalid"],
    [`${pepper}=`, "invalid"],
    ["", "unconfigured"],
  ]) {
    const composed = composeManagedServices({
      services: { apiKeyPepper },
      logger: (entry) => pepperLogs.push(entry),
    });
    assert.equal(composed.status.apiKeys, expected, apiKeyPepper);
    // No store, identity or cursors: no key routes and no MCP endpoint.
    assert.deepEqual(Object.keys(composed.dependencies), []);
    await composed.close();
  }
  assert.equal(
    pepperLogs.filter((entry) => entry.event === "managed-services-composed")
      .length,
    4,
  );
  const logged = JSON.stringify(pepperLogs);
  assert.equal(logged.includes(pepper), false);
  assert.equal(logged.includes("too-short-secret-pepper"), false);

  const logs = [];
  for (const [services, expected] of [
    [
      { store: { connectionString: "not-a-url-secret", tls: "verify" } },
      { store: "invalid", identity: "unconfigured" },
    ],
    [
      {
        store: {
          connectionString: "postgresql://u:secret@db.example.test/atlas",
          tls: "disable",
        },
      },
      { store: "invalid", identity: "unconfigured" },
    ],
    [
      {
        store: {
          connectionString: "postgresql://u:secret@db.example.test/atlas?ssl=0",
          tls: "verify",
        },
      },
      { store: "invalid", identity: "unconfigured" },
    ],
    [
      { identity: { ...configInput, clientSecret: "" } },
      { store: "unconfigured", identity: "invalid" },
    ],
    [
      { identity: configInput },
      { store: "unconfigured", identity: "store-required" },
    ],
  ]) {
    const composed = composeManagedServices({
      services,
      logger: (entry) => logs.push(entry),
    });
    assert.deepEqual(composed.status, {
      ...expected,
      cursors: "unconfigured",
      apiKeys: "unconfigured",
      mcp: "disabled",
    });
    assert.equal(composed.dependencies.identity, undefined);
    assert.equal(composed.dependencies.sessions, undefined);
    await composed.close();
  }
  assert.equal(JSON.stringify(logs).includes("secret"), false);

  // Valid shape, unreachable loopback database and a refusing provider seam:
  // every probe reports false quickly and nothing contacts a real tenant.
  let discoveries = 0;
  const composed = composeManagedServices({
    services: {
      store: {
        connectionString: "postgresql://atlas:pw@127.0.0.1:1/atlas",
        tls: "disable",
      },
      identity: configInput,
    },
    seams: {
      oidcConfigurationFactory: async () => {
        discoveries++;
        throw new Error("isolated provider refused");
      },
    },
  });
  t.after(() => composed.close());
  assert.deepEqual(composed.status, {
    store: "configured",
    identity: "configured",
    cursors: "unconfigured",
    apiKeys: "unconfigured",
    mcp: "disabled",
  });
  for (const name of ["identity", "policy", "store"])
    assert.equal(await composed.dependencies[name].health(), false, name);
  assert(discoveries >= 1);
  const port = await running(t, { dependencies: composed.dependencies });
  assertError(await call(port, "/health/ready"), 503, "service-unavailable");
  assertError(await call(port, "/api/auth/login"), 503, "service-unavailable");
  assertError(
    await call(port, "/api/session", {
      headers: { Cookie: cookieHeader({ session: "A".repeat(43) }) },
    }),
    503,
    "service-unavailable",
  );
});

test("environment maps to validated identity input and secrets stay non-enumerable", () => {
  const env = {
    ATLAS_PUBLIC_ORIGIN: configInput.origin,
    ATLAS_ENTRA_TENANT_ID: configInput.tenantId,
    ATLAS_ENTRA_CLIENT_ID: configInput.clientId,
    ATLAS_ENTRA_CLIENT_SECRET: "env-client-secret",
    ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS:
      configInput.eligibilityGroupIds.join(","),
    ATLAS_ENTRA_MEMBERSHIP_MODE: configInput.membershipMode,
    ATLAS_ENTRA_READINESS_OBJECT_ID: configInput.readinessObjectId,
    ATLAS_SESSION_ABSOLUTE_MS: "600000",
    ATLAS_SESSION_IDLE_MS: "60000",
    ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS: "10000",
    ATLAS_LOGIN_ATTEMPT_TTL_MS: "60000",
    ATLAS_IDENTITY_NETWORK_TIMEOUT_MS: "1000",
    ATLAS_GRAPH_MAX_PAGES: "5",
    ATLAS_GRAPH_MAX_RESULTS: "50",
    ATLAS_GRAPH_MAX_RESPONSE_BYTES: "10000",
    ATLAS_DATABASE_URL: "postgresql://atlas:db-secret@db.example.test/atlas",
  };
  const config = loadManagedConfig(env);
  assert.equal(JSON.stringify(config).includes("secret"), false);
  assert.equal(JSON.stringify({ ...config }).includes("secret"), false);
  assert.equal(config.services.store.tls, "verify");
  const identity = validateIdentityConfig(config.services.identity);
  assert.equal(identity.callbackUrl, `${configInput.origin}/api/auth/callback`);
  assert.equal(identity.absoluteSessionMs, 600000);
  for (const broken of [
    { ATLAS_SESSION_IDLE_MS: "60s" },
    { ATLAS_SESSION_IDLE_MS: "" },
    { ATLAS_PUBLIC_ORIGIN: "http://atlas.example.test" },
    { ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS: "" },
  ])
    assert.throws(
      () =>
        validateIdentityConfig(
          loadManagedConfig({ ...env, ...broken }).services.identity,
        ),
      { code: "identity-unavailable" },
    );
  assert.deepEqual(loadManagedConfig({}).services, {
    store: null,
    identity: null,
    cursorKeys: null,
    apiKeyPepper: null,
    mcpEnabled: false,
    eventStreamEnabled: false,
    feedbackGitHubApi: null,
    renderService: null,
    convertService: null,
    // DG-401: the setup wizard reads the deployment environment (no keys
    // set here) and the public origin (unset).
    setup: {
      environment: {},
      publicOrigin: null,
      // DG-64 S3a: the variable is unset here, which means allow (only `deny` refuses).
      probePrivateNetworks: "allow",
      secrets: {},
    },
  });
});

test("executable composes configured-but-invalid services, stays live, and keeps readiness closed", async (t) => {
  const distDir = await distFixture(t);
  const reservation = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir },
    logger: () => {},
  });
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await shutdownManagedServer(reservation);
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../../server/managed/start.mjs", import.meta.url))],
    {
      env: {
        PATH: process.env.PATH,
        ATLAS_HOST: "127.0.0.1",
        PORT: String(port),
        ATLAS_DIST_DIR: distDir,
        ATLAS_DATABASE_URL: "not-a-database-url-secret",
        ATLAS_ENTRA_TENANT_ID: tenantId,
        ATLAS_ENTRA_CLIENT_SECRET: "env-client-secret",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  t.after(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  });
  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs += chunk.toString();
  });
  // A generous bound: the whole suite may be starting processes at once.
  await waitForServerStarted(child, { output: () => logs });
  assert.equal((await call(port, "/health/live")).status, 200);
  assertError(await call(port, "/health/ready"), 503, "service-unavailable");
  assertError(await call(port, "/api/auth/login"), 503, "service-unavailable");
  assertError(await call(port, "/api/session"), 401, "authentication-required");
  const composed = logs
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .find((entry) => entry.event === "managed-services-composed");
  assert.deepEqual(composed, {
    event: "managed-services-composed",
    store: "invalid",
    identity: "invalid",
    cursors: "unconfigured",
    apiKeys: "unconfigured",
    mcp: "disabled",
    events: "disabled",
  });
  const exited = waitForExit(child, { output: () => logs });
  child.kill("SIGTERM");
  assert.deepEqual(await exited, [0, null]);
  assert.equal(logs.includes("secret"), false);
});

test("readiness shares one in-flight outbound identity probe and caches its result for the TTL", async (t) => {
  const baseline = identityHarness();
  assert.equal(await baseline.identity.ready(), true);
  const perProbe = baseline.controls.graphReads;
  assert(perProbe > 0);

  const h = identityHarness();
  const port = await running(t, { dependencies: fixtureDependencies(h) });
  const before = h.controls.graphReads;
  const concurrent = await Promise.all(
    Array.from({ length: 25 }, () => call(port, "/health/ready")),
  );
  for (const response of concurrent) assert.equal(response.status, 200);
  for (let i = 0; i < 5; i++) {
    h.advance(1000);
    assert.equal((await call(port, "/health/ready")).status, 200);
  }
  assert.equal(h.controls.graphReads - before, perProbe);

  // After the TTL exactly one new probe runs; a failure is cached as well.
  h.advance(10000);
  h.controls.user.accountEnabled = false;
  assertError(await call(port, "/health/ready"), 503, "service-unavailable");
  // A disabled probe user stops after the user read, before memberships.
  const afterFailure = h.controls.graphReads;
  assert(afterFailure - before > perProbe);
  h.controls.user.accountEnabled = true;
  await Promise.all(
    Array.from({ length: 10 }, async () =>
      assertError(
        await call(port, "/health/ready"),
        503,
        "service-unavailable",
      ),
    ),
  );
  assert.equal(h.controls.graphReads, afterFailure);
  h.advance(10001);
  assert.equal((await call(port, "/health/ready")).status, 200);
  assert.equal(h.controls.graphReads, afterFailure + perProbe);
});

test("composed store and policy probes are shared and cached; failed composition closes its own store", async () => {
  let now = 0;
  let readyCalls = 0;
  let readCalls = 0;
  let closed = 0;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const fake = {
    ready: async () => {
      readyCalls++;
      await gate;
      return true;
    },
    read: async (fn) => {
      readCalls++;
      return fn({ policyEpoch: "1" });
    },
    transaction: async () => {
      throw new Error("not used");
    },
    close: async () => {
      closed++;
    },
  };
  const composed = composeManagedServices({
    services: {
      store: { connectionString: "unused", tls: "verify" },
      cursorKeys: `k1:${"A".repeat(43)}`,
    },
    clock: () => now,
    seams: { createStore: () => fake },
  });
  const pending = Array.from({ length: 10 }, () =>
    composed.dependencies.store.health(),
  );
  release();
  assert.deepEqual(await Promise.all(pending), Array(10).fill(true));
  await Promise.all(
    Array.from({ length: 10 }, () => composed.dependencies.policy.health()),
  );
  now += 9999;
  assert.equal(await composed.dependencies.store.health(), true);
  assert.equal(await composed.dependencies.policy.health(), true);
  assert.equal(readyCalls, 1);
  assert.equal(readCalls, 1);
  now += 10000;
  assert.equal(await composed.dependencies.store.health(), true);
  assert.equal(readyCalls, 2);
  await composed.close();
  await composed.close();
  assert.equal(closed, 1);

  // Construction failure after the store exists closes it and rethrows.
  closed = 0;
  assert.throws(
    () =>
      composeManagedServices({
        services: {
          store: { connectionString: "unused", tls: "verify" },
          identity: configInput,
        },
        seams: {
          createStore: () => fake,
          createReadServices: () => {
            throw new Error("read services failed");
          },
        },
      }),
    /read services failed/,
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, 1);

  // A caller-owned prebuilt store is never closed by the composition.
  closed = 0;
  assert.throws(() =>
    composeManagedServices({
      services: { identity: configInput },
      seams: {
        store: fake,
        createReadServices: () => {
          throw new Error("read services failed");
        },
      },
    }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, 0);
});

test("DG-397: login redirects over http only to the identity's own origin", async (t) => {
  // Better Auth's sign-in page is on the deployment's origin; the development
  // harness serves it on loopback http. Any other http target stays refused.
  const identityFor = (origin, authorizationUrl) => ({
    origin,
    beginLogin: async () => ({
      authorizationUrl,
      cookies: [],
    }),
  });
  const own = "http://localhost:43123/sign-in?state=abc";
  const port = await running(t, {
    dependencies: { identity: identityFor("http://localhost:43123", own) },
  });
  const accepted = await call(port, "/api/auth/login?returnPath=%2Fdiagram");
  assert.equal(accepted.status, 302, accepted.body);
  assert.equal(accepted.headers.location, own);

  for (const [origin, target] of [
    ["http://localhost:43123", "http://localhost:43124/sign-in?state=abc"],
    ["http://localhost:43123", "http://evil.test/sign-in?state=abc"],
    ["https://atlas.example.test", "http://atlas.example.test/sign-in"],
    [undefined, "http://localhost:43123/sign-in?state=abc"],
  ]) {
    const refused = await running(t, {
      dependencies: { identity: identityFor(origin, target) },
    });
    const response = await call(refused, "/api/auth/login");
    assertError(response, 503, "service-unavailable");
    assert.equal(response.headers.location, undefined);
  }
});
