import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { IdentityError } from "../identity-errors.mjs";
import { assembleIdentity } from "../identity.mjs";
import {
  BETTER_AUTH_OWNER_GROUP,
  objectIdPattern,
  validateBetterAuthIdentityConfig,
} from "../identity-config.mjs";
import { eligibilityVersion } from "../directory.mjs";
import { postgresPoolOptions } from "../postgres-options.mjs";
import {
  COOKIE_NAMES,
  managedCookies,
  redirect,
} from "../routes/transport.mjs";

/**
 * The Better Auth adapter of the identity port (DG-397, contract D6;
 * docs/managed-identity.md "Better Auth").
 *
 * Better Auth (pinned exactly in package.json) is the engine that checks an
 * email and password; Atlas keeps its own session. The adapter meets the six
 * needs of contract D6:
 *
 * 1. UUID identifiers: the engine generates UUIDs (`generateId: "uuid"`),
 *    and the engine's user ID is the person's Atlas object ID. A person
 *    whom an invitation or a grant creates is recorded under the same ID,
 *    so `external_subject` stays NULL (one sign-in method per person, no
 *    linking: owner decision).
 * 2. A registered kind: `better-auth` (contract.mjs).
 * 3. The route mount: everything the engine answers is under
 *    `/api/identity/better-auth/`, and only an allowlist of its endpoints
 *    (`ENGINE_ENDPOINTS`) plus the bridge; everything else there is 404.
 * 4. The pool rule: its own small pg pool (ATLAS_IDENTITY_POOL_MAX, 1 to
 *    10, default 3) on the store's database, never the store's pool.
 * 5. Its own table schema: `auth` (migration 105), selected by the pool's
 *    `search_path`; `public` gains no table from it.
 * 6. The sign-out rule: Atlas logout ends the person's engine sessions in
 *    the same transaction (`session.signOut`), and the bridge ends the
 *    engine session it reads, so an engine session never outlives a
 *    sign-in.
 *
 * Sign-in: `beginLogin` creates the usual browser-bound login attempt and
 * sends the browser to the engine's sign-in (deliverable B's page; until it
 * lands, `POST /api/identity/better-auth/sign-in/email`). With an engine
 * session the browser opens `GET /api/identity/better-auth/bridge?state=`,
 * which ends that engine session and answers 303 to `/api/auth/callback`
 * with a short-lived code (HMAC under ATLAS_AUTH_SECRET) naming the state,
 * the login binding cookie and the engine user. `completeLogin` consumes
 * the attempt atomically first, then checks the code, then hands the person
 * to the shared issuance: the standard three cookies.
 *
 * Admission: the owner account (`atlasOwner`), or a person with an active
 * invitation (DG-130). A missing engine user is a definitive loss, so
 * deleting the engine account ends the Atlas session at the next recheck.
 */

export const BETTER_AUTH_BASE_PATH = "/api/identity/better-auth";
const PREFIX = `${BETTER_AUTH_BASE_PATH}/`;
const BRIDGE_PATH = `${PREFIX}bridge`;
// "METHOD path" under the base path the engine may answer; nothing else.
// Not `GET /get-session`: its answer carries the engine session token, and
// the bridge reads the engine session on the server.
const ENGINE_ENDPOINTS = Object.freeze([
  "POST /sign-in/email",
  "POST /sign-out",
]);
const CODE_TTL_MS = 60000;
const MAX_BODY_BYTES = 16384;
const RETURN_PATH = /^\/(?!\/)[\x21-\x5b\x5d-\x7e]{0,1023}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const CODE = /^[A-Za-z0-9_-]{1,512}\.[A-Za-z0-9_-]{43}$/;

const opaque = () => randomBytes(32).toString("base64url");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const validToken = (value) => typeof value === "string" && TOKEN.test(value);
const authenticationRequired = () =>
  new IdentityError("authentication-required");
const unavailable = (cause) =>
  new IdentityError("identity-unavailable", cause ? { cause } : undefined);
const sameText = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.length === b.length &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));

function validateReturnPath(value) {
  if (typeof value !== "string" || !RETURN_PATH.test(value))
    throw new IdentityError("invalid-request");
}

/** The bridge code: `<payload>.<mac>`, both base64url, keyed per secret. */
function bridgeCodes(secret) {
  const key = createHmac("sha256", secret)
    .update("atlas better-auth bridge v1")
    .digest();
  const mac = (payload) =>
    createHmac("sha256", key).update(payload).digest("base64url");
  return {
    sign({ stateHash, bindingHash, userId, expiresAt }) {
      const payload = Buffer.from(
        JSON.stringify([stateHash, bindingHash, userId, expiresAt]),
      ).toString("base64url");
      return `${payload}.${mac(payload)}`;
    },
    /** The code's content when its MAC holds, else null. */
    open(code) {
      if (typeof code !== "string" || !CODE.test(code)) return null;
      const [payload, tag] = code.split(".");
      if (!sameText(mac(payload), tag)) return null;
      try {
        const [stateHash, bindingHash, userId, expiresAt] = JSON.parse(
          Buffer.from(payload, "base64url").toString("utf8"),
        );
        return { stateHash, bindingHash, userId, expiresAt };
      } catch {
        return null;
      }
    },
  };
}

/**
 * The directory of the Better Auth adapter: the engine's own users. No
 * groups, no people search, no administrator evidence, no delegated access.
 */
export function createBetterAuthDirectory({ config, engine, clock }) {
  const member = async (objectId) => {
    if (typeof objectId !== "string" || !objectIdPattern.test(objectId))
      throw unavailable();
    let user;
    try {
      user = await engine.user(objectId.toLowerCase());
    } catch (error) {
      throw unavailable(error);
    }
    if (!user) return { status: "unknown" };
    return {
      status: "member",
      tenantId: config.tenantId,
      objectId: user.id.toLowerCase(),
      displayName: displayNameOf(user),
      mail: typeof user.email === "string" ? user.email : null,
      inGroup: false,
    };
  };
  async function inspect(objectId, _budget, { invited = false } = {}) {
    if (typeof objectId !== "string" || !objectIdPattern.test(objectId))
      throw authenticationRequired();
    let user;
    try {
      user = await engine.user(objectId.toLowerCase());
    } catch (error) {
      throw unavailable(error);
    }
    // No engine account (deleted, or never there): a definitive loss.
    if (!user || user.id?.toLowerCase() !== objectId.toLowerCase())
      throw authenticationRequired();
    const basis = user.atlasOwner === true ? "owner" : "invitation";
    if (basis === "invitation" && invited !== true)
      throw authenticationRequired();
    const verifiedAt = clock();
    // The owner holds the deployment's one eligibility group, so the shared
    // layer can verify persisted owner evidence during an outage.
    const groupIds = basis === "owner" ? [BETTER_AUTH_OWNER_GROUP] : [];
    return {
      tenantId: config.tenantId,
      objectId: objectId.toLowerCase(),
      displayName: displayNameOf(user),
      groupIds,
      eligible: true,
      complete: true,
      identityVersion: eligibilityVersion(
        config,
        objectId.toLowerCase(),
        groupIds,
        basis === "owner" ? "group" : "invitation",
      ),
      ...(basis === "invitation" ? { eligibilityBasis: "invitation" } : {}),
      verifiedAt,
      expiresAt: verifiedAt + config.evidenceMaxAgeMs,
    };
  }
  return Object.freeze({
    inspect,
    member,
    async inspectGroup() {
      throw unavailable();
    },
    async search() {
      throw unavailable();
    },
    async searchMembers() {
      throw unavailable();
    },
    operationBudget() {
      return {
        controller: new AbortController(),
        deadline: clock() + config.networkTimeoutMs,
        bytes: 0,
        maxBytes: config.search.maxAggregateBytes,
        concurrency: config.search.concurrency,
        maxUserInspections: config.search.maxUserInspections,
      };
    },
    operationTimeoutMs: config.networkTimeoutMs,
    async ready() {
      try {
        return (await engine.ready()) === true;
      } catch {
        return false;
      }
    },
  });
}

function displayNameOf(user) {
  const name = typeof user.name === "string" ? user.name.trim() : "";
  const text = name || (typeof user.email === "string" ? user.email : "");
  return text.slice(0, 256) || "Atlas user";
}

/**
 * The adapter's parts (contract D1). `engine` is the narrow engine
 * interface (`createBetterAuthEngine`, or a test's fake):
 * `handle(Request) -> Response`, `currentSession(Headers) ->
 * {token,userId}|null`, `endSession(token)`, `user(id) -> {id,name,email,
 * atlasOwner}|null`, `ready()`, `close()`.
 */
export function createBetterAuthIdentityParts({
  config,
  store,
  clock = Date.now,
  issuance,
  engine,
}) {
  if (
    typeof issuance?.issue !== "function" ||
    ["handle", "currentSession", "endSession", "user", "ready"].some(
      (name) => typeof engine?.[name] !== "function",
    )
  )
    throw unavailable();
  const codes = bridgeCodes(config.secret);
  const directory = createBetterAuthDirectory({ config, engine, clock });
  const guarded = async (operation) => {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof IdentityError) throw error;
      throw unavailable(error);
    }
  };

  async function beginLogin({ returnPath = "/" } = {}) {
    return guarded(async () => {
      validateReturnPath(returnPath);
      const state = opaque(),
        bindingToken = opaque(),
        now = clock();
      await store.transaction((tx) =>
        tx.loginAttempts.create({
          now: new Date(now),
          stateHash: hash(state),
          bindingHash: hash(bindingToken),
          // Unused without an OIDC provider; the table requires values.
          nonce: opaque(),
          pkceVerifier: opaque(),
          returnPath,
          expiresAt: new Date(now + config.attemptTtlMs),
        }),
      );
      const url = new URL(`${PREFIX}sign-in`, config.origin);
      url.searchParams.set("state", state);
      return {
        authorizationUrl: url.href,
        cookies: [
          {
            name: COOKIE_NAMES.login,
            value: bindingToken,
            path: "/",
            secure: true,
            httpOnly: true,
            sameSite: "Lax",
            maxAge: Math.floor(config.attemptTtlMs / 1000),
          },
        ],
      };
    });
  }

  /**
   * The bridge: the engine has proven the person (its session cookie). The
   * engine session is ended here, whatever follows, and a code bound to
   * this browser's login attempt names the engine user for the callback.
   */
  async function bridge({ state, bindingToken, headers }) {
    return guarded(async () => {
      if (!validToken(state) || !validToken(bindingToken))
        throw authenticationRequired();
      const session = await engine.currentSession(headers);
      if (!session || typeof session.token !== "string")
        throw authenticationRequired();
      await engine.endSession(session.token);
      if (
        typeof session.userId !== "string" ||
        !objectIdPattern.test(session.userId)
      )
        throw authenticationRequired();
      const code = codes.sign({
        stateHash: hash(state),
        bindingHash: hash(bindingToken),
        userId: session.userId.toLowerCase(),
        expiresAt: clock() + CODE_TTL_MS,
      });
      const url = new URL(config.callbackUrl);
      url.searchParams.set("code", code);
      url.searchParams.set("state", state);
      return url.href;
    });
  }

  async function completeLogin({
    callbackUrl,
    bindingToken,
    previousSessionToken,
  } = {}) {
    return guarded(async () => {
      if (!validToken(bindingToken)) throw authenticationRequired();
      let url;
      try {
        url = new URL(callbackUrl);
      } catch {
        throw authenticationRequired();
      }
      const canonical = new URL(config.callbackUrl);
      if (
        url.origin !== canonical.origin ||
        url.pathname !== canonical.pathname ||
        url.hash ||
        url.username ||
        url.password ||
        url.href.length > 4096 ||
        [...url.searchParams.keys()].sort().join(",") !== "code,state"
      )
        throw authenticationRequired();
      const state = url.searchParams.get("state"),
        code = url.searchParams.get("code");
      if (!validToken(state)) throw authenticationRequired();
      // Atomic delete COMMIT before anything else, as in every adapter: a
      // failed sign-in never resurrects a consumed browser-bound attempt,
      // and a replayed code finds no attempt.
      const attempt = await store.transaction((tx) =>
        tx.loginAttempts.consume({
          stateHash: hash(state),
          bindingHash: hash(bindingToken),
          now: new Date(clock()),
        }),
      );
      if (!attempt) throw authenticationRequired();
      validateReturnPath(attempt.returnPath);
      const grant = codes.open(code);
      if (
        !grant ||
        !Number.isSafeInteger(grant.expiresAt) ||
        grant.expiresAt <= clock() ||
        !sameText(grant.stateHash, hash(state)) ||
        !sameText(grant.bindingHash, hash(bindingToken)) ||
        typeof grant.userId !== "string" ||
        !objectIdPattern.test(grant.userId)
      )
        throw authenticationRequired();
      return issuance.issue({
        objectId: grant.userId,
        returnPath: attempt.returnPath,
        previousSessionToken,
      });
    });
  }

  return {
    proof: { beginLogin, completeLogin },
    directory,
    capabilities: {
      groups: false,
      peopleSearch: false,
      administratorEvidence: false,
      delegatedAccess: false,
    },
    readiness: {
      async ready() {
        try {
          return (
            (await store.ready()) === true && (await directory.ready()) === true
          );
        } catch {
          return false;
        }
      },
    },
    session: {
      // Contract D6 sign-out rule: inside the Atlas logout transaction.
      async signOut(tx, subject) {
        if (
          typeof subject?.objectId === "string" &&
          objectIdPattern.test(subject.objectId)
        )
          await tx.identityEngine.endSessions(subject.objectId.toLowerCase());
      },
    },
    extras: {
      betterAuth: Object.freeze({ bridge, engine }),
    },
  };
}

/** Reads at most `limit` bytes of a request body; more is refused. */
async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new IdentityError("invalid-request");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// The managed error shape (contract Error): the request's ID as app.mjs
// assigned it (also its X-Request-Id header).
const jsonAnswer = (res, status, code, message, requestId) => {
  const body = JSON.stringify({
    error: message,
    code,
    ...(typeof requestId === "string" ? { requestId } : {}),
  });
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
};

/**
 * The adapter's route mount (contract D1 `routes`): `handle({req,res,
 * identity,requestId})` answers every path under `/api/identity/better-auth/`.
 * `endpoints` is every "METHOD path" it answers other than 404, the set
 * schema/managed-api.v1.json lists (scripts/tests/managed-contract.test.mjs).
 */
export const betterAuthRoutes = Object.freeze({
  prefix: PREFIX,
  endpoints: Object.freeze([
    ...ENGINE_ENDPOINTS.map((endpoint) => endpoint.replace(" /", ` ${PREFIX}`)),
    `GET ${BRIDGE_PATH}`,
  ]),
  async handle({ req, res, identity, requestId }) {
    const extras = identity?.betterAuth;
    if (!extras) {
      jsonAnswer(
        res,
        503,
        "service-unavailable",
        "Managed services are unavailable.",
        requestId,
      );
      return true;
    }
    const url = new URL(req.url, "http://atlas.invalid");
    try {
      if (url.pathname === BRIDGE_PATH && req.method === "GET") {
        if ([...url.searchParams.keys()].join(",") !== "state")
          throw authenticationRequired();
        const location = await extras.bridge({
          state: url.searchParams.get("state"),
          bindingToken: managedCookies(req).login,
          headers: headersOf(req),
        });
        redirect(req, res, 303, location);
        return true;
      }
      const endpoint = `${req.method} ${url.pathname.slice(BETTER_AUTH_BASE_PATH.length)}`;
      if (!ENGINE_ENDPOINTS.includes(endpoint)) {
        jsonAnswer(res, 404, "not-found", "Resource was not found.", requestId);
        return true;
      }
      const origin = identity.origin;
      // Same-origin posts only (the development sign-in's rule): exactly one
      // Origin, the configured origin, and Sec-Fetch-Site same-origin when
      // the browser sends it. The engine checks an origin only when the
      // request carries a cookie, so without this a cross-site form could
      // sign a browser into another person's engine account (login CSRF)
      // before the bridge turns that into an Atlas session.
      if (req.method === "POST") {
        const origins = req.headersDistinct?.origin ?? [];
        const sites = req.headersDistinct?.["sec-fetch-site"] ?? [];
        if (
          origins.length !== 1 ||
          origins[0] !== origin ||
          sites.length > 1 ||
          (sites.length === 1 && sites[0] !== "same-origin")
        )
          throw new IdentityError("csrf-invalid");
      }
      const body =
        req.method === "POST" ? await readBody(req, MAX_BODY_BYTES) : undefined;
      // The canonical configured origin, never the Host header.
      const answer = await extras.engine.handle(
        new Request(new URL(url.pathname + url.search, origin), {
          method: req.method,
          headers: headersOf(req),
          ...(body ? { body } : {}),
        }),
      );
      const headers = { "Cache-Control": "no-store" };
      const type = answer.headers.get("content-type");
      if (type) headers["Content-Type"] = type;
      const cookies = answer.headers.getSetCookie?.() ?? [];
      if (cookies.length) headers["Set-Cookie"] = cookies;
      const text = Buffer.from(await answer.arrayBuffer());
      headers["Content-Length"] = text.length;
      res.writeHead(answer.status, headers);
      res.end(req.method === "HEAD" ? undefined : text);
      return true;
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return true;
      }
      if (error?.code === "authentication-required")
        jsonAnswer(
          res,
          401,
          error.code,
          "Authentication is required.",
          requestId,
        );
      else if (error?.code === "csrf-invalid")
        jsonAnswer(
          res,
          403,
          error.code,
          "Request verification failed.",
          requestId,
        );
      else if (error?.code === "invalid-request")
        jsonAnswer(res, 400, error.code, "Invalid request.", requestId);
      else
        jsonAnswer(
          res,
          503,
          "service-unavailable",
          "Managed services are unavailable.",
          requestId,
        );
      return true;
    }
  },
});

function headersOf(req) {
  const headers = new Headers();
  for (const name of ["cookie", "content-type", "origin", "user-agent"]) {
    const values = req.headersDistinct?.[name];
    if (values) for (const value of values) headers.append(name, value);
  }
  return headers;
}

/**
 * The real engine (Better Auth on its own pg pool, schema `auth`). The
 * module and the pool are created on first use, so an Entra deployment
 * never loads Better Auth. `database` is the store's validated settings
 * (`connectionString`, `ssl`).
 */
/**
 * The engine's own telemetry switches. better-auth 1.7.29 reads them from
 * `process.env` when it starts, and a true `BETTER_AUTH_TELEMETRY` overrides
 * the `telemetry: { enabled: false }` option; with an endpoint set it would
 * post the deployment's configuration and system details. Atlas sends no
 * telemetry: the engine never sees them (docs/managed-identity.md "Better
 * Auth").
 */
export const ENGINE_TELEMETRY_VARIABLES = Object.freeze([
  "BETTER_AUTH_TELEMETRY",
  "BETTER_AUTH_TELEMETRY_ENDPOINT",
  "BETTER_AUTH_TELEMETRY_DEBUG",
  "BETTER_AUTH_TELEMETRY_ID",
]);

/** Removes the engine's telemetry switches from `env` (the process's). */
export function withoutEngineTelemetry(env = process.env) {
  for (const name of ENGINE_TELEMETRY_VARIABLES) delete env[name];
  return env;
}

/**
 * Variables better-auth 1.7.29 reads from `process.env` that would change
 * what Atlas configured: `BETTER_AUTH_SECRETS` replaces the secret Atlas
 * passes (ATLAS_AUTH_SECRET) when set, `BETTER_AUTH_SECRET` and
 * `AUTH_SECRET` stand in for it, and `BETTER_AUTH_TRUSTED_ORIGINS` adds
 * origins to the one canonical origin. Atlas refuses to start the engine
 * while any is set (even empty), naming it, rather than run with a secret or
 * origin nobody configured through Atlas.
 */
export const ENGINE_REFUSED_VARIABLES = Object.freeze([
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_SECRETS",
  "AUTH_SECRET",
  "BETTER_AUTH_TRUSTED_ORIGINS",
]);

/** Throws, naming the first refused engine variable `env` holds. */
export function assertNoEngineOverrides(env = process.env) {
  const found = ENGINE_REFUSED_VARIABLES.find(
    (name) => env[name] !== undefined,
  );
  if (found)
    throw new Error(
      `${found} is set. The Better Auth identity engine would read it in place of Atlas's own setting (ATLAS_AUTH_SECRET, ATLAS_PUBLIC_ORIGIN); unset it.`,
    );
}

export function createBetterAuthEngine({ config, database, load } = {}) {
  // At composition, before the server listens: a refused variable stops
  // the start, not the first sign-in.
  assertNoEngineOverrides();
  let pending = null;
  const engine = () =>
    (pending ??= (async () => {
      const [{ betterAuth }, pg] = await Promise.all([
        (load?.betterAuth ?? (() => import("better-auth")))(),
        (load?.pg ?? (() => import("pg")))(),
      ]);
      const options = postgresPoolOptions({
        connectionString: database?.connectionString,
        ssl: database?.ssl,
        poolMax: config.poolMax,
      });
      if (!options) throw unavailable();
      const pool = new (pg.default ?? pg).Pool({
        ...options,
        // Contract D6: the engine's tables are in schema `auth` only.
        options: "-c search_path=auth",
      });
      // Before the engine starts: it reads these when it starts.
      withoutEngineTelemetry();
      const auth = betterAuth(betterAuthOptions(config, pool));
      return { auth, pool, context: await auth.$context };
    })());
  return Object.freeze({
    async handle(request) {
      return (await engine()).auth.handler(request);
    },
    async currentSession(headers) {
      const { auth } = await engine();
      const found = await auth.api.getSession({
        headers,
        query: { disableCookieCache: true },
      });
      return found?.session
        ? { token: found.session.token, userId: found.user.id }
        : null;
    },
    async endSession(token) {
      await (await engine()).context.internalAdapter.deleteSession(token);
    },
    async user(id) {
      const user = await (
        await engine()
      ).context.internalAdapter.findUserById(id);
      return user
        ? {
            id: user.id,
            name: user.name,
            email: user.email,
            atlasOwner: user.atlasOwner === true,
          }
        : null;
    },
    async ready() {
      const { pool } = await engine();
      await pool.query('SELECT 1 FROM "auth"."user" LIMIT 0');
      return true;
    },
    /**
     * Test-only until the setup wizard (DG-401): creates the one owner
     * account (email and password). No route reaches it; schema 105's
     * `user_one_owner` index refuses a second owner.
     */
    async createOwnerAccount({ email, password, name }) {
      const { context } = await engine();
      const hashed = await context.password.hash(password);
      const user = await context.internalAdapter.createUser({
        email,
        name,
        emailVerified: true,
        atlasOwner: true,
      });
      await context.internalAdapter.linkAccount({
        userId: user.id,
        providerId: "credential",
        accountId: user.id,
        password: hashed,
      });
      return { id: user.id };
    },
    async close() {
      if (!pending) return;
      const started = pending;
      pending = null;
      try {
        await (await started).pool.end();
      } catch {
        // Never started: nothing to close.
      }
    },
  });
}

/** The engine options; exported so a DB test can compare its migrations. */
export function betterAuthOptions(config, database) {
  return {
    appName: "Atlas",
    baseURL: config.origin,
    basePath: BETTER_AUTH_BASE_PATH,
    secret: config.secret,
    database,
    emailAndPassword: {
      enabled: true,
      // No public sign-up: the owner account comes from setup (DG-401;
      // tests create it directly), everyone else by invitation.
      disableSignUp: true,
      minPasswordLength: 12,
    },
    user: {
      additionalFields: {
        atlasOwner: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
        },
      },
    },
    session: {
      // The engine session lives only until the bridge ends it.
      expiresIn: Math.max(60, Math.floor(config.attemptTtlMs / 1000)),
      disableSessionRefresh: true,
    },
    trustedOrigins: [config.origin],
    telemetry: { enabled: false },
    advanced: {
      database: { generateId: "uuid" },
      useSecureCookies: true,
      cookiePrefix: "atlas-engine",
      defaultCookieAttributes: {
        path: PREFIX,
        sameSite: "lax",
        httpOnly: true,
        secure: true,
      },
    },
  };
}

/**
 * `createBetterAuthIdentity({config,store,clock,readinessCacheMs,logger,
 * engine?,database?})`: the adapter assembled with the shared session layer.
 */
export function createBetterAuthIdentity({
  config,
  store,
  clock = Date.now,
  readinessCacheMs = 10000,
  logger,
  engine,
  database,
}) {
  const used = engine ?? createBetterAuthEngine({ config, database });
  const identity = assembleIdentity({
    kind: "better-auth",
    config,
    store,
    clock,
    readinessCacheMs,
    ...(logger ? { logger } : {}),
    create: ({ issuance }) =>
      createBetterAuthIdentityParts({
        config,
        store,
        clock,
        issuance,
        engine: used,
      }),
  });
  return Object.freeze({
    ...identity,
    origin: config.origin,
    close: () => used.close?.(),
  });
}

export const betterAuthIdentityAdapter = Object.freeze({
  kind: "better-auth",
  validateConfig: (input) => validateBetterAuthIdentityConfig(input),
  create: (options) => createBetterAuthIdentityParts(options),
  createIdentity: (options) => createBetterAuthIdentity(options),
  routes: betterAuthRoutes,
});
