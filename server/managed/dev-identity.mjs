import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { eligibilityVersion } from "./directory.mjs";
import { createGroupAdministratorEvidence } from "./facts.mjs";
import { failure, initializeResponse, logSafely } from "./http.mjs";
import {
  objectIdPattern,
  validateDevelopmentBetterAuthIdentityConfig,
  validateDevelopmentIdentityConfig,
} from "./identity-config.mjs";
import { IdentityError } from "./identity-errors.mjs";
import { assembleIdentity, validateReturnPath } from "./identity.mjs";
import {
  COOKIE_NAMES,
  TransportError,
  managedCookies,
  publicError,
  redirect,
  serializeCookie,
  singleHeader,
} from "./routes/transport.mjs";
import {
  opaqueToken as opaque,
  sessionCookie as cookie,
  tokenHash as hash,
  validOpaqueToken as validToken,
} from "./session-issue.mjs";

/**
 * Development identity provider for `pnpm dev:managed` (scripts/dev-managed.mjs).
 *
 * It lets a developer sign in to the real managed server on their own machine as one
 * of four test employees of a development tenant. Only the proof of who signs in is
 * simulated: the login attempt, the session and CSRF rows, the cookies and every later
 * check use the real store and the real identity code, so routes, services and policy
 * behave exactly as in production.
 *
 * - Sign-in: `GET /api/auth/login` (answered by `handleRequest`, because the reviewed
 *   route only redirects to an https identity provider) records a real login attempt
 *   and redirects to a server-rendered page listing the test users. Choosing one posts
 *   a same-origin form; the provider issues a one-time code bound to the attempt and
 *   redirects to the real `GET /api/auth/callback`, whose `completeLogin` consumes the
 *   attempt and the code and then hands the chosen user to the shared session
 *   issuance (server/managed/session-issue.mjs), the same code the Entra identity
 *   runs after its OIDC checks: directory evidence, the recorded loss of eligibility,
 *   the Atlas suspension refusal, session rotation and cookies. This module never
 *   writes a session itself. A browser that did not keep the `__Host-` binding cookie
 *   (Safari drops Secure cookies on http://localhost) gets a page saying so and naming
 *   Chrome, never the user list.
 * - Sessions: `authenticate`, `csrf`, `assertUnsafe`, `logout`, `recheckSession` and
 *   `principals` are the shared session layer every identity adapter is assembled with
 *   (identity.mjs `assembleIdentity`, the identity port of docs/managed-identity.md),
 *   over the development directory. Nothing here contacts Entra or Graph.
 * - Directory: inspection answers for the test users only; name search finds the test
 *   users (people search is on, as with ATLAS_ENTRA_PRINCIPAL_SEARCH=true); group lookup
 *   fails closed and group search is empty, as in a deployment without group search.
 *
 * Guardrails: this module refuses to load when NODE_ENV is production or
 * ATLAS_DEV_IDENTITY is not "1"; the provider also refuses a non-loopback listen host
 * or public origin. It is activated only through the explicit composition seam
 * `seams.identityProvider`; start.mjs and config.mjs never read a development
 * variable. scripts/build-managed.mjs never stages it into the runtime image.
 *
 * The local Docker stack (infra/local/start-local.mjs, DG-102) runs it in automatic
 * single-user mode and may listen on 0.0.0.0 inside its container with
 * ATLAS_DEV_IDENTITY_CONTAINER=1; the public origin stays loopback.
 */

export const DEVELOPMENT_IDENTITY_FLAG = "ATLAS_DEV_IDENTITY";
/**
 * Container allowance of the local Docker stack (DG-102, infra/local/Dockerfile):
 * exactly "1" lets the provider listen on 0.0.0.0 inside a container whose port
 * Docker publishes on the host's loopback only (compose.yaml binds 127.0.0.1). The
 * public origin must still be loopback and production stays refused.
 */
export const DEVELOPMENT_CONTAINER_FLAG = "ATLAS_DEV_IDENTITY_CONTAINER";
const CONTAINER_LISTEN_HOST = "0.0.0.0";

const REFUSALS = Object.freeze({
  production:
    "The development identity provider never runs with NODE_ENV=production.",
  "flag-missing":
    "The development identity provider needs ATLAS_DEV_IDENTITY=1, which only scripts/dev-managed.mjs and the local Docker image set.",
  "non-loopback-host":
    "The development identity provider serves only a loopback listen host (127.0.0.1, ::1 or localhost), or 0.0.0.0 inside a container with ATLAS_DEV_IDENTITY_CONTAINER=1.",
});

export class DevelopmentIdentityRefusedError extends Error {
  constructor(code) {
    super(REFUSALS[code] ?? "The development identity provider is refused.");
    this.name = "DevelopmentIdentityRefusedError";
    this.code = code;
  }
}

const LOOPBACK_LISTEN_HOSTS = Object.freeze(["127.0.0.1", "::1", "localhost"]);

/** True only for the exact loopback listen hosts the harness may use. */
export function isLoopbackHost(host) {
  return typeof host === "string" && LOOPBACK_LISTEN_HOSTS.includes(host);
}

/**
 * Throws DevelopmentIdentityRefusedError unless NODE_ENV is not production, the
 * harness flag is set, and (when given) the listen host is loopback, or 0.0.0.0 with
 * the container flag.
 */
export function assertDevelopmentIdentityAllowed({
  env = process.env,
  listenHost,
  requireListenHost = false,
} = {}) {
  if (env.NODE_ENV === "production")
    throw new DevelopmentIdentityRefusedError("production");
  if (env[DEVELOPMENT_IDENTITY_FLAG] !== "1")
    throw new DevelopmentIdentityRefusedError("flag-missing");
  if (
    (requireListenHost || listenHost !== undefined) &&
    !isLoopbackHost(listenHost) &&
    !(
      listenHost === CONTAINER_LISTEN_HOST &&
      env[DEVELOPMENT_CONTAINER_FLAG] === "1"
    )
  )
    throw new DevelopmentIdentityRefusedError("non-loopback-host");
}

// Refuse to load at all in production or outside the harness.
assertDevelopmentIdentityAllowed();

// After the refusal: in production the pack accessor refuses a missing content engine, and this
// module must fail with its own refusal first.
// DG-505: the names in effect when the page is drawn (environment, else what setup stored).
const { currentOrganization } = await import("./organization.mjs");

/** Development tenant, groups and test employees. IDs are fixed so data survives restarts. */
export const DEVELOPMENT_TENANT_ID = "de000000-0000-4000-8000-000000000000";
export const DEVELOPMENT_GROUPS = Object.freeze({
  employees: "de000000-0000-4000-8000-00000000e000",
  administrators: "de000000-0000-4000-8000-00000000a000",
});
const user = (
  key,
  number,
  displayName,
  description,
  administrator = false,
  { groups, userType = "Member" } = {},
) =>
  Object.freeze({
    key,
    objectId: `de000000-0000-4000-8000-00000000000${number}`,
    displayName,
    description,
    mail: `${key}@atlas-dev.invalid`,
    userType,
    groupIds: Object.freeze(
      groups ??
        (administrator
          ? [DEVELOPMENT_GROUPS.employees, DEVELOPMENT_GROUPS.administrators]
          : [DEVELOPMENT_GROUPS.employees]),
    ),
  });
export const DEVELOPMENT_USERS = Object.freeze([
  user(
    "alex",
    1,
    "Alex Admin",
    "Administrator: member of the development administrator group",
    true,
  ),
  user("bea", 2, "Bea Author", "Employee"),
  user("chris", 3, "Chris Colleague", "Employee"),
  user("dana", 4, "Dana Reviewer", "Employee"),
  // DG-130: a tenant member outside the employees group, who can sign in only
  // after an administrator invites them, and a guest, who never can.
  user(
    "eve",
    5,
    "Eve Newcomer",
    "Tenant member outside the employees group: signs in only when invited",
    false,
    { groups: [] },
  ),
  // DG-198: a second outsider, so one invitation can name two people.
  user(
    "fay",
    7,
    "Fay Newcomer",
    "Tenant member outside the employees group: signs in only when invited",
    false,
    { groups: [] },
  ),
  user(
    "gus",
    6,
    "Gus Guest",
    "Guest account: always refused, even when chosen here",
    false,
    { groups: [], userType: "Guest" },
  ),
]);

const LOGIN_PATH = "/api/auth/login";
const SIGN_IN_PATH = "/api/auth/dev/sign-in";
// Same rule as server/managed/routes/auth.mjs (schema maxLength 1024, printable ASCII).
const RETURN_PATH = /^\/(?!\/)[\x21-\x5b\x5d-\x7e]{0,1023}$/;
const CODE_TTL_MS = 60000;
const MAX_PENDING = 256;
const MAX_FORM_BYTES = 4096;

/**
 * Raw identity input for the development tenant, validated by
 * validateDevelopmentIdentityConfig. The client secret is a placeholder: the
 * development provider has no OIDC client and never sends it anywhere.
 */
export function developmentIdentityInput(
  origin,
  readinessObjectId = DEVELOPMENT_USERS[0].objectId,
) {
  return {
    origin,
    callbackUrl: `${origin}/api/auth/callback`,
    tenantId: DEVELOPMENT_TENANT_ID,
    clientId: "de000000-0000-4000-8000-00000000c000",
    clientSecret: "development-identity-has-no-client-secret",
    eligibilityGroupIds: [DEVELOPMENT_GROUPS.employees],
    membershipMode: "direct",
    readinessObjectId,
    absoluteSessionMs: 86400000,
    idleSessionMs: 28800000,
    evidenceMaxAgeMs: 300000,
    attemptTtlMs: 600000,
    networkTimeoutMs: 5000,
    maxGraphPages: 1,
    maxGraphResults: 100,
    maxGraphResponseBytes: 65536,
    // People search over the test users (createDevelopmentDirectory); no
    // group search, as in a deployment with ATLAS_ENTRA_PRINCIPAL_SEARCH=true.
    search: { enabled: true, groupReadPermission: null },
  };
}

/** Lowercase, compatibility-normalized text with single spaces. */
const searchText = (value) =>
  value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

function validateUsers(users) {
  if (
    !Array.isArray(users) ||
    !users.length ||
    users.length > 32 ||
    users.some(
      (u) =>
        !u ||
        typeof u.key !== "string" ||
        !/^[a-z]{1,32}$/.test(u.key) ||
        typeof u.objectId !== "string" ||
        !objectIdPattern.test(u.objectId) ||
        u.objectId !== u.objectId.toLowerCase() ||
        typeof u.displayName !== "string" ||
        !u.displayName.trim() ||
        u.displayName.length > 128 ||
        (u.mail !== undefined &&
          (typeof u.mail !== "string" || u.mail.length > 320)) ||
        (u.userType !== undefined &&
          !["Member", "Guest"].includes(u.userType)) ||
        (u.accountEnabled !== undefined &&
          typeof u.accountEnabled !== "boolean") ||
        !Array.isArray(u.groupIds) ||
        u.groupIds.some((id) => !objectIdPattern.test(id)),
    ) ||
    new Set(users.map((u) => u.objectId)).size !== users.length
  )
    throw new Error("Invalid development users.");
  return users;
}

/**
 * Directory for the development tenant. `inspect` returns the same evidence shape as
 * the Entra directory (eligibility version, freshness bounded by evidenceMaxAgeMs) for
 * the test users and definitively refuses anyone else. `search` finds test users by
 * name the way Graph `$search` matches a display name (a word starting with the query;
 * several words as a phrase), case-insensitively, returns only users `inspect` accepts
 * and continues by offset. Group lookup fails closed and group search is empty, as in
 * a deployment without a group read permission. Search follows `config.search.enabled`
 * and its bounds, like the Entra directory.
 */
export function createDevelopmentDirectory({
  config,
  users = DEVELOPMENT_USERS,
  clock = Date.now,
}) {
  const byId = new Map(validateUsers(users).map((u) => [u.objectId, u]));
  // An enabled member of the tenant (the default for a test user).
  const memberOfTenant = (u) =>
    (u.userType ?? "Member") === "Member" && u.accountEnabled !== false;
  const groupsOf = (u) => [...u.groupIds].map((id) => id.toLowerCase()).sort();
  const inGroup = (u) =>
    groupsOf(u).some((id) => config.eligibilityGroupIds.includes(id));
  // Same rule as the Entra directory: an enabled member in an eligibility
  // group, or one holding an active invitation (`invited`, read by the
  // caller from the database; DG-130). Anyone else is definitively refused.
  async function inspect(objectId, _budget, { invited = false } = {}) {
    if (typeof objectId !== "string" || !objectIdPattern.test(objectId))
      throw new IdentityError("authentication-required");
    const found = byId.get(objectId.toLowerCase());
    if (!found || !memberOfTenant(found))
      throw new IdentityError("authentication-required");
    const basis = inGroup(found) ? "group" : "invitation";
    if (basis === "invitation" && invited !== true)
      throw new IdentityError("authentication-required");
    const verifiedAt = clock();
    const groupIds = groupsOf(found);
    return {
      tenantId: config.tenantId,
      objectId: found.objectId,
      displayName: found.displayName,
      groupIds,
      eligible: true,
      complete: true,
      identityVersion: eligibilityVersion(
        config,
        found.objectId,
        groupIds,
        basis,
      ),
      ...(basis === "invitation" ? { eligibilityBasis: "invitation" } : {}),
      verifiedAt,
      expiresAt: verifiedAt + config.evidenceMaxAgeMs,
    };
  }
  const memberEntry = (u) => ({
    tenantId: config.tenantId,
    objectId: u.objectId,
    displayName: u.displayName,
    mail: u.mail ?? null,
    inGroup: inGroup(u),
  });
  // Administration directory (DG-130), as the Entra directory answers it.
  async function member(objectId) {
    if (typeof objectId !== "string" || !objectIdPattern.test(objectId))
      throw unavailable();
    const found = byId.get(objectId.toLowerCase());
    if (!found) return { status: "unknown" };
    if (!memberOfTenant(found)) return { status: "ineligible" };
    return { status: "member", ...memberEntry(found) };
  }
  async function searchMembers({
    query,
    limit = config.search.defaultLimit,
  } = {}) {
    if (
      !config.search.enabled ||
      typeof query !== "string" ||
      !query.isWellFormed() ||
      ![...query].length ||
      [...query].length > config.search.queryCodepoints ||
      [...query].some(
        (ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127,
      ) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > config.search.maxLimit
    )
      throw unavailable();
    const needle = searchText(query);
    if (!needle) return [];
    return [...byId.values()]
      .filter(
        (u) =>
          memberOfTenant(u) &&
          (` ${searchText(u.displayName)}`.includes(` ${needle}`) ||
            (u.mail ?? "").toLowerCase().startsWith(needle)),
      )
      .slice(0, limit)
      .map(memberEntry);
  }
  const unavailable = () => new IdentityError("identity-unavailable");
  async function search({
    query,
    type,
    position = null,
    limit = config.search.defaultLimit,
    invitedAmong,
  } = {}) {
    if (
      !config.search.enabled ||
      typeof query !== "string" ||
      !query.isWellFormed() ||
      ![...query].length ||
      [...query].length > config.search.queryCodepoints ||
      Buffer.byteLength(query) > config.search.queryBytes ||
      [...query].some(
        (ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127,
      ) ||
      (type !== undefined && !["user", "group"].includes(type)) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > config.search.maxLimit
    )
      throw unavailable();
    if (
      position !== null &&
      (!position ||
        Object.getPrototypeOf(position) !== Object.prototype ||
        Object.keys(position).join() !== "offset" ||
        !Number.isSafeInteger(position.offset) ||
        position.offset < 1)
    )
      throw unavailable();
    const needle = searchText(query);
    // No group directory here: a group search finds nothing.
    if (type === "group" || !needle) {
      if (position !== null) throw unavailable();
      return { items: [], exhausted: true, nextPosition: null };
    }
    const matches = [...byId.values()].filter((u) =>
      ` ${searchText(u.displayName)}`.includes(` ${needle}`),
    );
    const offset = position?.offset ?? 0;
    if (offset > matches.length) throw unavailable();
    const page = matches.slice(offset, offset + limit),
      items = [];
    let invited = new Set();
    if (invitedAmong !== undefined && page.length) {
      invited = await invitedAmong(page.map((u) => u.objectId));
      if (!(invited instanceof Set)) throw unavailable();
    }
    for (const u of page) {
      let evidence;
      try {
        evidence = await inspect(u.objectId, undefined, {
          invited: invited.has(u.objectId),
        });
      } catch (error) {
        if (
          error instanceof IdentityError &&
          error.code === "authentication-required"
        )
          continue;
        throw error;
      }
      items.push({
        type: "user",
        tenantId: evidence.tenantId,
        objectId: evidence.objectId,
        displayName: evidence.displayName,
        subjectId: null,
      });
    }
    const end = offset + page.length;
    return end >= matches.length
      ? { items, exhausted: true, nextPosition: null }
      : { items, exhausted: false, nextPosition: { offset: end } };
  }
  return Object.freeze({
    inspect,
    async inspectGroup() {
      throw unavailable();
    },
    search,
    member,
    searchMembers,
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
      return true;
    },
  });
}

const sameHex = (value, expected) =>
  typeof value === "string" &&
  typeof expected === "string" &&
  /^[a-f0-9]{64}$/.test(value) &&
  /^[a-f0-9]{64}$/.test(expected) &&
  timingSafeEqual(Buffer.from(value, "hex"), Buffer.from(expected, "hex"));
const authenticationRequired = () =>
  new IdentityError("authentication-required");

/** Bounded single-use maps: expired entries go first, then the oldest. */
function boundedMap(clock) {
  const entries = new Map();
  const prune = () => {
    const now = clock();
    for (const [key, value] of entries)
      if (value.expiresAt <= now) entries.delete(key);
  };
  return {
    set(key, value) {
      prune();
      if (entries.size >= MAX_PENDING)
        entries.delete(entries.keys().next().value);
      entries.set(key, value);
    },
    take(key) {
      prune();
      const value = entries.get(key);
      entries.delete(key);
      return value;
    },
    peek(key) {
      prune();
      return entries.get(key);
    },
  };
}

/**
 * The identity object the composition uses: the development adapter's parts assembled
 * with the shared session layer (identity.mjs `assembleIdentity`), exactly as the Entra
 * identity is. Sign-in (`beginLogin`, `completeLogin`) and readiness are the development
 * flow; everything after sign-in is the shared session code over the development
 * directory. `development.authorize` turns a pending attempt plus a chosen test user
 * into the callback URL; only the provider calls it.
 */
export function createDevelopmentIdentity({
  config,
  store,
  clock = Date.now,
  readinessCacheMs = 10000,
  users = DEVELOPMENT_USERS,
  subjectProvider,
}) {
  assertDevelopmentIdentityAllowed();
  return Object.freeze(
    assembleIdentity({
      kind: "development",
      ...(subjectProvider === undefined ? {} : { subjectProvider }),
      config,
      store,
      clock,
      readinessCacheMs,
      create: ({ issuance }) =>
        createDevelopmentIdentityParts({
          config,
          store,
          clock,
          issuance,
          users,
        }),
    }),
  );
}

/**
 * The development adapter's parts (identity port, contract D1): the one-time-code proof
 * bound to the browser's login attempt, the development directory and its capabilities,
 * and readiness. `issuance` is the shared session issuance the chosen test user is
 * handed to; this module never creates a session.
 */
export function createDevelopmentIdentityParts({
  config,
  store,
  clock = Date.now,
  issuance,
  users = DEVELOPMENT_USERS,
}) {
  assertDevelopmentIdentityAllowed();
  if (typeof issuance?.issue !== "function")
    throw new IdentityError("identity-unavailable");
  const directory = createDevelopmentDirectory({ config, users, clock });
  const pending = boundedMap(clock);
  const codes = boundedMap(clock);
  const guarded = async (operation) => {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof IdentityError) throw error;
      throw new IdentityError("identity-unavailable", { cause: error });
    }
  };

  async function beginLogin({ returnPath = "/" } = {}) {
    return guarded(async () => {
      validateReturnPath(returnPath);
      const state = opaque(),
        bindingToken = opaque(),
        now = clock(),
        expiresAt = now + config.attemptTtlMs;
      await store.transaction((tx) =>
        tx.loginAttempts.create({
          now: new Date(now),
          stateHash: hash(state),
          bindingHash: hash(bindingToken),
          // Unused without an OIDC provider; the table requires values.
          nonce: opaque(),
          pkceVerifier: opaque(),
          returnPath,
          expiresAt: new Date(expiresAt),
        }),
      );
      pending.set(hash(state), { bindingHash: hash(bindingToken), expiresAt });
      const url = new URL(SIGN_IN_PATH, config.origin);
      url.searchParams.set("state", state);
      return {
        authorizationUrl: url.href,
        cookies: [
          cookie(
            COOKIE_NAMES.login,
            bindingToken,
            Math.floor(config.attemptTtlMs / 1000),
          ),
        ],
      };
    });
  }

  /** True while the attempt for `state` can still be authorized. */
  function attemptPending(state) {
    return validToken(state) && pending.peek(hash(state)) !== undefined;
  }

  /**
   * Binds a chosen test user to a pending attempt. The browser must present the
   * attempt's binding cookie; the attempt is then spent and a one-time code (60 s)
   * names the user for the callback.
   */
  function authorize({ state, bindingToken, objectId }) {
    if (!validToken(state) || !validToken(bindingToken))
      throw authenticationRequired();
    const chosen = users.find((u) => u.objectId === objectId);
    if (!chosen) throw new IdentityError("invalid-request");
    const entry = pending.peek(hash(state));
    if (!entry || !sameHex(hash(bindingToken), entry.bindingHash))
      throw authenticationRequired();
    pending.take(hash(state));
    const code = opaque();
    codes.set(hash(code), {
      stateHash: hash(state),
      objectId: chosen.objectId,
      expiresAt: Math.min(clock() + CODE_TTL_MS, entry.expiresAt),
    });
    const url = new URL(config.callbackUrl);
    url.searchParams.set("code", code);
    url.searchParams.set("state", state);
    return { callbackUrl: url.href, user: chosen };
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
      if (!validToken(state) || !validToken(code))
        throw authenticationRequired();
      // The code is single use, whatever happens next.
      const grant = codes.take(hash(code));
      // Atomic delete COMMIT before anything else, as in the Entra identity: a
      // failed sign-in never resurrects a consumed browser-bound attempt.
      const attempt = await store.transaction((tx) =>
        tx.loginAttempts.consume({
          stateHash: hash(state),
          bindingHash: hash(bindingToken),
          now: new Date(clock()),
        }),
      );
      if (!attempt) throw authenticationRequired();
      validateReturnPath(attempt.returnPath);
      if (
        !grant ||
        grant.expiresAt <= clock() ||
        !sameHex(hash(state), grant.stateHash)
      )
        throw authenticationRequired();
      // The chosen test user is proven; everything else is the shared issuance.
      return issuance.issue({
        objectId: grant.objectId,
        returnPath: attempt.returnPath,
        previousSessionToken,
      });
    });
  }

  return {
    proof: { beginLogin, completeLogin },
    directory,
    capabilities: {
      // Group lookup fails closed and group search is empty.
      groups: false,
      peopleSearch: config.search.enabled === true,
      // The provider's development administrator group decides administrators.
      administratorEvidence: true,
      delegatedAccess: false,
    },
    readiness: {
      // Store schema and the development directory; there is no provider to discover.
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
    extras: {
      development: Object.freeze({ authorize, attemptPending, users }),
    },
  };
}

const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ],
  );

const PAGE_STYLE = `
body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f5f7;color:#1d2433}
main{max-width:40rem;margin:3rem auto;padding:0 1rem}
h1{font-size:1.4rem;margin:0 0 .5rem}
p{margin:.5rem 0 1rem;color:#4b5565}
ul{list-style:none;margin:0;padding:0;display:grid;gap:.5rem}
button{width:100%;text-align:left;padding:.75rem 1rem;border:1px solid #c9ced8;border-radius:6px;background:#fff;font:inherit;cursor:pointer;display:grid;gap:.1rem}
button:hover,button:focus-visible{border-color:#006580;outline:2px solid #006580;outline-offset:1px}
.name{font-weight:600}.note{color:#4b5565}.id{font:12px ui-monospace,Menlo,monospace;color:#4b5565}
.banner{border-left:4px solid #b35c00;background:#fff4e5;padding:.5rem .75rem;border-radius:4px}
a{color:#006580}`;

function sendPage(req, res, status, title, body) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html),
    // A same-origin form post must carry the real Origin header; with the managed
    // default (no-referrer) browsers send `Origin: null` for form navigations.
    "Referrer-Policy": "same-origin",
  });
  res.end(req.method === "HEAD" ? undefined : html);
}

function sendProblemPage(req, res, status, message) {
  sendPage(
    req,
    res,
    status,
    "Atlas development sign-in",
    `<h1>Development sign-in</h1>
<p>${escapeHtml(message)}</p>
<p><a href="/">Start again</a></p>`,
  );
}

async function readForm(req) {
  const type = singleHeader(req, "content-type") ?? "";
  if (!/^application\/x-www-form-urlencoded\s*(?:;.*)?$/i.test(type))
    throw new TransportError(400, "invalid-request", "Invalid request.");
  const declared = req.headers["content-length"];
  if (declared !== undefined && Number(declared) > MAX_FORM_BYTES)
    throw new TransportError(
      413,
      "request-too-large",
      "Request body is too large.",
    );
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_FORM_BYTES)
      throw new TransportError(
        413,
        "request-too-large",
        "Request body is too large.",
      );
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Raw Better Auth identity input of `pnpm dev:managed --identity better-auth
 * --ephemeral` (DG-397), validated by validateDevelopmentBetterAuthIdentityConfig:
 * the loopback origin, the per-run `secret` (ATLAS_AUTH_SECRET's value) and
 * short re-check numbers, so a deleted engine account ends its Atlas session
 * within a minute (`recheckWindowMs` 60 s, a directory check at most every
 * 10 s, `sessionEvidenceReuseMs`), not the deployment defaults of 15 and 10
 * minutes. A check here is one engine database read.
 */
export function developmentBetterAuthInput(origin, secret) {
  return {
    origin,
    callbackUrl: `${origin}/api/auth/callback`,
    secret,
    absoluteSessionMs: 86400000,
    idleSessionMs: 28800000,
    evidenceMaxAgeMs: 30000,
    attemptTtlMs: 600000,
    recheckWindowMs: 60000,
    sessionEvidenceReuseMs: 10000,
  };
}

/**
 * The Better Auth adapter for `pnpm dev:managed --identity better-auth
 * --ephemeral` (DG-397), handed to composeManagedServices as
 * `seams.identityProvider` beside `services.identityProvider: "better-auth"`
 * (selectIdentityAdapter takes it only with that kind). It is the real adapter
 * (identity-port/better-auth.mjs: the engine, its routes and the bridge) with
 * one difference: its validation admits a loopback http origin
 * (validateDevelopmentBetterAuthIdentityConfig), because the harness serves
 * http://localhost:<port>. The same guards as the development provider
 * apply, except the container allowance: a loopback listen host only.
 * Resolves to `{adapter, identityInput}`.
 */
export async function createDevelopmentBetterAuthAdapter({
  env = process.env,
  listenHost,
  origin,
  secret,
  overrides = {},
} = {}) {
  assertDevelopmentIdentityAllowed({
    env,
    listenHost,
    requireListenHost: true,
  });
  if (!isLoopbackHost(listenHost))
    throw new DevelopmentIdentityRefusedError("non-loopback-host");
  // `overrides` (DG-509, `--owner-only-password`): further identity settings, validated
  // below like the rest.
  const identityInput = Object.freeze({
    ...developmentBetterAuthInput(origin, secret),
    ...overrides,
  });
  // Throws for an origin that is not a loopback http(s) origin, or a short secret.
  validateDevelopmentBetterAuthIdentityConfig(identityInput);
  const { betterAuthIdentityAdapter } =
    await import("./identity-port/better-auth.mjs");
  const adapter = Object.freeze({
    ...betterAuthIdentityAdapter,
    development: true,
    validateConfig: (input) =>
      validateDevelopmentBetterAuthIdentityConfig(input),
    createIdentity: (options) => {
      assertDevelopmentIdentityAllowed({ env });
      return betterAuthIdentityAdapter.createIdentity(options);
    },
  });
  return { adapter, identityInput };
}

/**
 * The provider handed to composeManagedServices as `seams.identityProvider`. It
 * checks the guardrails, validates the development configuration, creates the
 * identity once, answers the development sign-in requests and signs a test user in
 * for seeding. `listenHost` is the managed server's listen host and `origin` the
 * browser origin of the harness (http://localhost:<port>). With `automatic: true`
 * and exactly one user (the local Docker stack), sign-in skips the picker.
 */
export function createDevelopmentIdentityProvider({
  env = process.env,
  listenHost,
  origin,
  users = DEVELOPMENT_USERS,
  automatic = false,
  clock = Date.now,
  logger = () => {},
  // DG-401 C2: the setup walk (scripts/dev-managed.mjs --setup-walk) alone
  // passes "entra", so the test people sign in as the administrator the
  // setup wizard recorded under "entra". Not read from the environment or
  // any configuration.
  subjectProvider,
} = {}) {
  assertDevelopmentIdentityAllowed({
    env,
    listenHost,
    requireListenHost: true,
  });
  validateUsers(users);
  if (subjectProvider !== undefined && subjectProvider !== "entra")
    throw new Error(
      'The development identity records its people under "development", or "entra" for the setup walk.',
    );
  // Automatic sign-in (the local Docker stack): one user, so there is no choice to make.
  if (automatic !== false && (automatic !== true || users.length !== 1))
    throw new Error("Automatic development sign-in needs exactly one user.");
  const identityInput = Object.freeze(
    developmentIdentityInput(origin, users[0].objectId),
  );
  // Throws for an origin that is not a loopback http(s) origin.
  const expected = validateDevelopmentIdentityConfig(identityInput);
  const host = new URL(expected.origin).host;
  // Safari (WebKit) drops every Secure cookie set over http://localhost, so the
  // attempt's binding cookie never comes back; say so instead of "expired".
  const cookieMissing = () =>
    new TransportError(
      400,
      "cookie-missing",
      `Your browser did not keep the sign-in cookie. Safari does not keep secure cookies on http://localhost, so the development sign-in needs Chrome: open ${expected.origin} in Chrome and sign in there.`,
    );
  const formKey = randomBytes(32);
  const formToken = (state) =>
    createHmac("sha256", formKey)
      .update(`sign-in:${state}`)
      .digest("base64url");
  let identity = null;
  const composed = () => {
    if (!identity) throw new IdentityError("identity-unavailable");
    return identity;
  };

  async function startLogin(req, res) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      throw new TransportError(
        405,
        "method-not-allowed",
        "Method is not allowed.",
      );
    }
    const index = req.url.indexOf("?");
    const params = new URLSearchParams(
      index < 0 ? "" : req.url.slice(index + 1),
    );
    // `consent=mail` (the consent sign-in of the invitation email) is accepted
    // like the real route; the development sign-in has no mailbox to consent to.
    if (
      [...params.keys()].some((key) => !["returnPath", "consent"].includes(key))
    )
      throw new TransportError(400, "invalid-request", "Invalid request.");
    const values = params.getAll("returnPath"),
      consent = params.getAll("consent");
    if (
      values.length > 1 ||
      consent.length > 1 ||
      (consent.length && consent[0] !== "mail")
    )
      throw new TransportError(400, "invalid-request", "Invalid request.");
    const returnPath = values[0] ?? "/";
    if (!RETURN_PATH.test(returnPath))
      throw new TransportError(400, "invalid-request", "Invalid request.");
    const login = await composed().beginLogin({ returnPath });
    if (automatic) {
      // The attempt is authorized for the only user at once; the real callback still
      // checks the binding cookie set on this redirect and consumes the attempt.
      const state = new URL(login.authorizationUrl).searchParams.get("state");
      const bindingToken = login.cookies.find(
        (c) => c.name === COOKIE_NAMES.login,
      ).value;
      const { callbackUrl, user: chosen } = composed().development.authorize({
        state,
        bindingToken,
        objectId: users[0].objectId,
      });
      logSafely(logger, { event: "dev-sign-in-automatic", user: chosen.key });
      redirect(req, res, 302, callbackUrl, login.cookies.map(serializeCookie));
      return;
    }
    logSafely(logger, { event: "dev-sign-in-started" });
    redirect(
      req,
      res,
      302,
      login.authorizationUrl,
      login.cookies.map(serializeCookie),
    );
  }

  function renderSignIn(req, res) {
    const index = req.url.indexOf("?");
    const params = new URLSearchParams(
      index < 0 ? "" : req.url.slice(index + 1),
    );
    const states = params.getAll("state");
    if (
      [...params.keys()].some((key) => key !== "state") ||
      states.length !== 1
    )
      return sendProblemPage(req, res, 400, "This sign-in link is not valid.");
    const state = states[0];
    if (!composed().development.attemptPending(state))
      return sendProblemPage(
        req,
        res,
        400,
        "This sign-in has expired or was already used.",
      );
    // The redirect that led here set the binding cookie; without it no choice can work.
    if (!managedCookies(req).login) throw cookieMissing();
    const choices = users
      .map(
        (
          u,
        ) => `<li><button type="submit" name="user" value="${escapeHtml(u.objectId)}">
<span class="name">${escapeHtml(u.displayName)}</span>
<span class="note">${escapeHtml(u.description ?? "Employee")}</span>
<span class="id">Directory object ID ${escapeHtml(u.objectId)}</span>
</button></li>`,
      )
      .join("\n");
    sendPage(
      req,
      res,
      200,
      "Atlas development sign-in",
      `<h1>Development sign-in</h1>
<p class="banner">Local hosted mode for development. These are test users of a development tenant, not ${escapeHtml(currentOrganization().name)} accounts.</p>
<p>Choose who you want to be. To share a folder with a test user, find them by name or use their directory object ID.</p>
<form method="post" action="${SIGN_IN_PATH}">
<input type="hidden" name="state" value="${escapeHtml(state)}">
<input type="hidden" name="token" value="${escapeHtml(formToken(state))}">
<ul>
${choices}
</ul>
</form>`,
    );
  }

  async function submitSignIn(req, res) {
    // Same-origin form post only: exact Origin, and Sec-Fetch-Site when present.
    if (singleHeader(req, "origin") !== expected.origin)
      throw new IdentityError("csrf-invalid");
    const site = singleHeader(req, "sec-fetch-site");
    if (site !== undefined && site !== "same-origin")
      throw new IdentityError("csrf-invalid");
    const form = await readForm(req);
    const keys = [...form.keys()];
    if (
      keys.length !== 3 ||
      ["state", "token", "user"].some((key) => form.getAll(key).length !== 1)
    )
      throw new TransportError(400, "invalid-request", "Invalid request.");
    const state = form.get("state");
    const token = Buffer.from(form.get("token"));
    if (
      !validToken(state) ||
      token.length !== 43 ||
      !timingSafeEqual(token, Buffer.from(formToken(state)))
    )
      throw new IdentityError("csrf-invalid");
    const bindingToken = managedCookies(req).login;
    if (!bindingToken) throw cookieMissing();
    const { callbackUrl, user: chosen } = composed().development.authorize({
      state,
      bindingToken,
      objectId: form.get("user"),
    });
    logSafely(logger, { event: "dev-sign-in-authorized", user: chosen.key });
    redirect(req, res, 303, callbackUrl);
  }

  /**
   * Answers `GET /api/auth/login` and the development sign-in page; returns false for
   * anything else. Requests must name the configured host (DNS rebinding).
   */
  async function handleRequest(req, res) {
    const path = (req.url ?? "").split("?")[0];
    // Automatic mode has no picker page: only the login start is answered here.
    if (path !== LOGIN_PATH && (automatic || path !== SIGN_IN_PATH))
      return false;
    const requestId = initializeResponse(req, res);
    try {
      if (req.headers.host !== host)
        throw new TransportError(
          403,
          "forbidden",
          "Use the configured origin.",
        );
      if (path === LOGIN_PATH) await startLogin(req, res);
      else if (req.method === "GET" || req.method === "HEAD")
        renderSignIn(req, res);
      else if (req.method === "POST") await submitSignIn(req, res);
      else {
        res.setHeader("Allow", "GET, HEAD, POST");
        throw new TransportError(
          405,
          "method-not-allowed",
          "Method is not allowed.",
        );
      }
    } catch (error) {
      if (res.headersSent) res.destroy();
      else {
        const mapped = publicError(error);
        if (mapped.status === 413) res.setHeader("Connection", "close");
        if (path === SIGN_IN_PATH)
          sendProblemPage(
            req,
            res,
            mapped.status,
            mapped.status === 403
              ? "The sign-in request was refused. Open the app from its own address and try again."
              : mapped.status === 401
                ? "This sign-in has expired or was already used."
                : mapped.message,
          );
        else
          failure(
            req,
            res,
            mapped.status,
            mapped.code,
            mapped.message,
            requestId,
          );
      }
    }
    return true;
  }

  /**
   * Signs a test user in through the same attempt, authorization and callback steps
   * as the browser (for seeding). Returns the authenticated actor factory and a
   * sign-out that revokes the session through the real logout.
   */
  async function signIn(objectId) {
    const current = composed();
    const login = await current.beginLogin({ returnPath: "/" });
    const state = new URL(login.authorizationUrl).searchParams.get("state");
    const bindingToken = login.cookies.find(
      (c) => c.name === COOKIE_NAMES.login,
    ).value;
    const { callbackUrl } = current.development.authorize({
      state,
      bindingToken,
      objectId,
    });
    const result = await current.completeLogin({ callbackUrl, bindingToken });
    const value = (name) => result.cookies.find((c) => c.name === name).value;
    const sessionToken = value(COOKIE_NAMES.session),
      csrfToken = value(COOKIE_NAMES.csrf);
    return Object.freeze({
      actor: () => current.authenticate({ sessionToken }),
      signOut: () =>
        current.logout({ origin: expected.origin, sessionToken, csrfToken }),
    });
  }

  /**
   * True when the token names a live session, false when the identity answers
   * authentication-required. Any other failure (store or directory unavailable) is
   * thrown, so a caller never mistakes an outage for a signed-out browser.
   */
  async function hasSession(sessionToken) {
    if (!sessionToken) return false;
    try {
      await composed().authenticate({ sessionToken });
      return true;
    } catch (error) {
      if (
        error instanceof IdentityError &&
        error.code === "authentication-required"
      )
        return false;
      throw error;
    }
  }

  return Object.freeze({
    kind: "development",
    identityInput,
    origin: expected.origin,
    tenantId: expected.tenantId,
    users,
    // Administrator status comes from the development administrator group only.
    administratorEvidence: createGroupAdministratorEvidence({
      tenantId: expected.tenantId,
      groupObjectId: DEVELOPMENT_GROUPS.administrators,
    }),
    validateConfig: (input) => validateDevelopmentIdentityConfig(input),
    // Contract D1: the adapter's parts alone, under the same guards as createIdentity.
    create({ config, store, clock: identityClock = clock, issuance }) {
      assertDevelopmentIdentityAllowed({
        env,
        listenHost,
        requireListenHost: true,
      });
      if (
        config?.origin !== expected.origin ||
        config?.tenantId !== expected.tenantId
      )
        throw new IdentityError("identity-unavailable");
      return createDevelopmentIdentityParts({
        config,
        store,
        clock: identityClock,
        issuance,
        users,
      });
    },
    createIdentity({
      config,
      store,
      clock: identityClock = clock,
      readinessCacheMs,
    }) {
      assertDevelopmentIdentityAllowed({
        env,
        listenHost,
        requireListenHost: true,
      });
      if (identity)
        throw new Error(
          "The development identity provider is already composed.",
        );
      if (
        config?.origin !== expected.origin ||
        config?.tenantId !== expected.tenantId
      )
        throw new IdentityError("identity-unavailable");
      identity = createDevelopmentIdentity({
        config,
        store,
        clock: identityClock,
        readinessCacheMs,
        users,
        ...(subjectProvider === undefined ? {} : { subjectProvider }),
      });
      return identity;
    },
    handleRequest,
    hasSession,
    signIn,
    /** The composed identity's principal inspection, for seeding folder services. */
    principals: () => composed().principals,
  });
}
