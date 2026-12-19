import { timingSafeEqual } from "node:crypto";
import * as oidc from "openid-client";
import { setActingPerson, withActingScope } from "./acting-person.mjs";
import {
  createEntraDirectory,
  persistedEligibilityBasis,
  signInScope,
} from "./directory.mjs";
import {
  objectIdPattern,
  requireIdentityConfig,
  SESSION_EVIDENCE_REUSE,
} from "./identity-config.mjs";
import { IdentityError } from "./identity-errors.mjs";
import { identityParts } from "./identity-port/contract.mjs";
import { createHeldTokenVault } from "./held-token-vault.mjs";
import {
  createSessionIssuance,
  eligibilityRecord,
  opaqueToken as opaque,
  sessionActor,
  sessionCookie as cookie,
  tokenHash as hash,
  validOpaqueToken as validToken,
} from "./session-issue.mjs";
import { StoreError } from "./store-errors.mjs";
import { lru } from "./lru.mjs";
export { IdentityError } from "./identity-errors.mjs";

// Background re-check of session evidence (owner decision 2026-10-22): a
// session whose evidence is due within this lead asks the directory in the
// background while the request is served, so an active person never waits
// for Graph. At most this many run at once per process.
export const BACKGROUND_RECHECK = Object.freeze({
  leadMs: 120000,
  maxInFlight: 256,
});
// The idle expiry is extended only when it would move by more than this
// (bounded to 1% of the idle timeout), so most requests write nothing.
export const IDLE_TOUCH_SLACK_MS = 60000;
/**
 * DG-584: how many sessions one process remembers as checked in full (their
 * CSRF hash, by token hash), the only sessions whose check a service may run
 * in its own transaction (deferSession).
 */
export const DEFERRABLE_SESSIONS = 10000;

const hasControl = (value) =>
  [...value].some(
    (character) =>
      character.codePointAt(0) <= 32 || character.codePointAt(0) === 127,
  );
const sameHash = (value, expected) =>
  validToken(value) &&
  typeof expected === "string" &&
  /^[a-f0-9]{64}$/.test(expected) &&
  timingSafeEqual(
    Buffer.from(hash(value), "hex"),
    Buffer.from(expected, "hex"),
  );
const names = {
  session: "__Host-atlas_session",
  csrf: "__Host-atlas_csrf",
  binding: "__Host-atlas_login",
};
const cleared = () => [
  cookie(names.session, "", 0),
  cookie(names.csrf, "", 0),
  cookie(names.binding, "", 0),
];

export function validateReturnPath(value) {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    hasControl(value)
  )
    throw new IdentityError("authentication-required");
  let decoded = value;
  for (let i = 0; i < 4; i++) {
    if (
      !decoded.startsWith("/") ||
      decoded.startsWith("//") ||
      decoded.includes("\\") ||
      hasControl(decoded)
    )
      throw new IdentityError("authentication-required");
    let next;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      throw new IdentityError("authentication-required");
    }
    if (next === decoded) return value;
    decoded = next;
  }
  throw new IdentityError("authentication-required");
}

// Whole seconds avoid fractional milliseconds when openid-client constructs
// AbortSignal.timeout(seconds * 1000). Validated bounds retain a 30s ceiling.
const oidcTimeoutSeconds = (config) =>
  Math.ceil(config.networkTimeoutMs / 1000);

function metadataCheck(client, config) {
  const metadata = client.serverMetadata();
  if (
    client.clientMetadata().client_id !== config.clientId ||
    client.clientMetadata().id_token_signed_response_alg !== "RS256" ||
    metadata.issuer !== config.issuer
  )
    throw new IdentityError("identity-unavailable");
  const prefix = `/${config.tenantId}/oauth2/v2.0/`;
  for (const [key, path] of [
    ["authorization_endpoint", prefix + "authorize"],
    ["token_endpoint", prefix + "token"],
  ]) {
    const url = new URL(metadata[key]);
    if (
      url.origin !== "https://login.microsoftonline.com" ||
      url.pathname !== path ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    )
      throw new IdentityError("identity-unavailable");
  }
  const jwks = new URL(metadata.jwks_uri);
  if (
    jwks.origin !== "https://login.microsoftonline.com" ||
    ![
      `/${config.tenantId}/discovery/v2.0/keys`,
      "/common/discovery/v2.0/keys",
    ].includes(jwks.pathname) ||
    jwks.search ||
    jwks.hash ||
    jwks.username ||
    jwks.password
  )
    throw new IdentityError("identity-unavailable");
  oidc.enableNonRepudiationChecks(client);
  client.timeout = oidcTimeoutSeconds(config);
  return client;
}

async function discover(config) {
  const transport = async (url, options) => {
    const target = new URL(url);
    if (
      target.origin !== "https://login.microsoftonline.com" ||
      target.username ||
      target.password
    )
      throw new IdentityError("identity-unavailable");
    const response = await fetch(url, { ...options, redirect: "error" });
    // Bound discovery, token and JWKS bytes before the protocol library parses.
    const reader = response.body?.getReader();
    if (!reader) throw new IdentityError("identity-unavailable");
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 1048576) throw new IdentityError("identity-unavailable");
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return new Response(Buffer.concat(chunks), {
      status: response.status,
      headers: response.headers,
    });
  };
  const client = await oidc.discovery(
    new URL(config.issuer),
    config.clientId,
    {
      client_secret: config.clientSecret,
      id_token_signed_response_alg: "RS256",
    },
    oidc.ClientSecretPost(config.clientSecret),
    { timeout: oidcTimeoutSeconds(config), [oidc.customFetch]: transport },
  );
  return metadataCheck(client, config);
}

/**
 * Narrow principal-inspection view of a directory for folder services:
 * exactly the operations they consume, with the directory's own bounds
 * (budget, deadline, page/byte caps) and fail-closed errors. It carries no
 * readiness probe, configuration, token or transport. Any unexpected failure,
 * including a missing operation, rejects as `identity-unavailable`.
 */
export function principalInspection(directory) {
  const call = async (name, args) => {
    try {
      return await directory[name](...args);
    } catch (error) {
      if (error instanceof IdentityError) throw error;
      throw new IdentityError("identity-unavailable", { cause: error });
    }
  };
  const budget = directory?.operationBudget;
  return Object.freeze({
    inspect: (...args) => call("inspect", args),
    inspectGroup: (...args) => call("inspectGroup", args),
    search: (...args) => call("search", args),
    // Administration directory (DG-130 invitations).
    member: (...args) => call("member", args),
    searchMembers: (...args) => call("searchMembers", args),
    // Invitation and sharing email (owner decision 2026-10-11): only a
    // directory that can send from the acting person's mailbox (delegated
    // access) has it.
    ...(typeof directory?.sendMail === "function"
      ? { sendMail: (...args) => call("sendMail", args) }
      : {}),
    // DG-312 announcement email (delegated access only, as sendMail).
    ...(typeof directory?.sendBulkMail === "function"
      ? { sendBulkMail: (...args) => call("sendBulkMail", args) }
      : {}),
    ...(typeof budget === "function"
      ? { operationBudget: () => budget.call(directory) }
      : {}),
    ...(Number.isFinite(directory?.operationTimeoutMs)
      ? { operationTimeoutMs: directory.operationTimeoutMs }
      : {}),
  });
}

// Every identity operation fails closed: anything but an IdentityError
// becomes `identity-unavailable`, with the cause kept for logs only.
const guarded = async (operation) => {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof IdentityError) throw error;
    throw new IdentityError("identity-unavailable", { cause: error });
  }
};

// oidcConfigurationFactory and directoryFetch (the Graph transport of the
// directory built here) are programmatic integration-test seams only. The
// production start/config/image have no way to select a test issuer/transport.
// The Entra identity is the Entra adapter's parts (createEntraIdentityParts)
// assembled with the shared session layer (assembleIdentity).
export function createEntraIdentity({
  config,
  store,
  directory,
  clock = Date.now,
  oidcConfigurationFactory = discover,
  directoryFetch,
  readinessCacheMs = 10000,
  // Parsed ATLAS_CURSOR_KEYS (parseCursorKeyring): with delegated directory
  // access, each person's refresh token is kept sealed in the database
  // under a key derived from them (owner decision 2026-10-21). Absent, or
  // with a directory given here, tokens live in this process only.
  heldTokenKeys,
  // Structured operational log (http.mjs style). Receives one
  // `directory-check` entry per live session check: whether a request waited
  // for it, its outcome and duration, never a person or directory detail.
  logger = () => {},
}) {
  return assembleIdentity({
    kind: "entra",
    config,
    store,
    clock,
    readinessCacheMs,
    logger,
    create: ({ issuance }) =>
      createEntraIdentityParts({
        config,
        store,
        directory,
        clock,
        oidcConfigurationFactory,
        directoryFetch,
        readinessCacheMs,
        heldTokenKeys,
        issuance,
      }),
  });
}

/**
 * The Entra adapter's parts (identity port, contract D1): the OIDC
 * authorization-code proof, the Entra directory with its capabilities, the
 * readiness probe, and the session hooks of delegated access (the held Graph
 * sign-in goes with the session). `issuance` is the shared session issuance
 * the proven object ID is handed to; this adapter never creates a session.
 */
export function createEntraIdentityParts({
  config,
  store,
  directory,
  clock = Date.now,
  oidcConfigurationFactory = discover,
  directoryFetch,
  readinessCacheMs = 10000,
  heldTokenKeys,
  issuance,
}) {
  requireIdentityConfig(config);
  let clientPromise;
  const getOidcConfiguration = async () => {
    if (!clientPromise)
      clientPromise = Promise.resolve()
        .then(() => oidcConfigurationFactory(config))
        .then((client) => metadataCheck(client, config))
        .catch((error) => {
          clientPromise = undefined;
          throw new IdentityError("identity-unavailable", { cause: error });
        });
    return clientPromise;
  };
  const vault =
    directory === undefined &&
    config.directoryAccess === "delegated" &&
    heldTokenKeys !== undefined
      ? createHeldTokenVault({
          store,
          keys: heldTokenKeys,
          tenantId: config.tenantId,
          clock,
        })
      : null;
  directory ??= createEntraDirectory({
    config,
    getOidcConfiguration,
    clock,
    vault,
    ...(directoryFetch ? { fetch: directoryFetch } : {}),
  });
  // Directory access `delegated` (owner decision 2026-10-11): the sign-in
  // carries the person's own Graph token, which the directory holds.
  const delegated = config.directoryAccess === "delegated";
  if (
    delegated &&
    (typeof directory.hold !== "function" ||
      typeof directory.release !== "function")
  )
    throw new IdentityError("identity-unavailable");
  const release = (objectId) => {
    if (delegated) directory.release(objectId);
  };
  let readiness;
  async function beginLogin({ returnPath = "/", consent } = {}) {
    return guarded(async () => {
      validateReturnPath(returnPath);
      // The consent sign-in (`consent: "mail"`) also asks for delegated
      // Mail.Send; everything after the callback is an ordinary sign-in.
      if (consent !== undefined && consent !== "mail")
        throw new IdentityError("authentication-required");
      const client = await getOidcConfiguration();
      const state = oidc.randomState(),
        nonce = oidc.randomNonce(),
        pkceVerifier = oidc.randomPKCECodeVerifier(),
        bindingToken = opaque();
      const codeChallenge = await oidc.calculatePKCECodeChallenge(pkceVerifier);
      await store.transaction((tx) =>
        // create() also removes a bounded batch of expired attempts in
        // this transaction, so anonymous login traffic cannot grow the table.
        tx.loginAttempts.create({
          now: new Date(clock()),
          stateHash: hash(state),
          bindingHash: hash(bindingToken),
          nonce,
          pkceVerifier,
          returnPath,
          expiresAt: new Date(clock() + config.attemptTtlMs),
        }),
      );
      const url = oidc.buildAuthorizationUrl(client, {
        redirect_uri: config.callbackUrl,
        response_type: "code",
        scope: signInScope(config, { mail: consent === "mail" }),
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });
      return {
        authorizationUrl: url.href,
        cookies: [
          cookie(
            names.binding,
            bindingToken,
            Math.floor(config.attemptTtlMs / 1000),
          ),
        ],
      };
    });
  }
  async function completeLogin({
    callbackUrl,
    bindingToken,
    previousSessionToken,
  } = {}) {
    return guarded(async () => {
      if (!validToken(bindingToken))
        throw new IdentityError("authentication-required");
      let url;
      try {
        url = new URL(callbackUrl);
      } catch {
        throw new IdentityError("authentication-required");
      }
      const canonical = new URL(config.callbackUrl);
      if (
        url.origin !== canonical.origin ||
        url.pathname !== canonical.pathname ||
        url.hash ||
        url.username ||
        url.password ||
        url.href.length > 16384 ||
        url.searchParams.getAll("state").length !== 1
      )
        throw new IdentityError("authentication-required");
      const state = url.searchParams.get("state");
      if (typeof state !== "string" || state.length > 512)
        throw new IdentityError("authentication-required");
      // Atomic delete COMMIT completes before discovery/token/Graph. A failed
      // exchange must never resurrect a consumed browser-bound attempt.
      const attempt = await store.transaction((tx) =>
        tx.loginAttempts.consume({
          stateHash: hash(state),
          bindingHash: hash(bindingToken),
          now: new Date(clock()),
        }),
      );
      if (!attempt) throw new IdentityError("authentication-required");
      validateReturnPath(attempt.returnPath);
      let tokens;
      try {
        tokens = await oidc.authorizationCodeGrant(
          await getOidcConfiguration(),
          url,
          {
            expectedState: state,
            expectedNonce: attempt.nonce,
            pkceCodeVerifier: attempt.pkceVerifier,
            idTokenExpected: true,
          },
        );
      } catch (error) {
        if (error instanceof IdentityError) throw error;
        const denied = [
          "OAUTH_JWT_CLAIM_COMPARISON_FAILED",
          "OAUTH_JWT_TIMESTAMP_CHECK_FAILED",
          "OAUTH_INVALID_RESPONSE",
          "OAUTH_INVALID_REQUEST",
          "OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED",
          "OAUTH_AUTHORIZATION_RESPONSE_ERROR",
        ];
        if (
          denied.includes(error?.code) ||
          (error?.code === "OAUTH_RESPONSE_BODY_ERROR" &&
            error.error === "invalid_grant")
        )
          throw new IdentityError("authentication-required");
        throw new IdentityError("identity-unavailable", { cause: error });
      }
      const claims = tokens.claims();
      if (
        claims?.tid !== config.tenantId ||
        typeof claims.oid !== "string" ||
        !objectIdPattern.test(claims.oid)
      )
        throw new IdentityError("authentication-required");
      // Delegated access: the person's own Graph token answers the
      // directory check below and later re-checks while it is held.
      // With a vault the refresh token is stored before the session is
      // issued, so a release on failure below always follows it.
      if (delegated) await directory.hold(claims.oid, tokens);
      // The provider has proven the subject; the session itself (directory
      // evidence, revocation marker, suspension, rotation, cookies) is the
      // shared issuance every provider uses.
      try {
        return await issuance.issue({
          objectId: claims.oid,
          returnPath: attempt.returnPath,
          previousSessionToken,
        });
      } catch (error) {
        release(claims.oid);
        throw error;
      }
    });
  }
  // Anonymous readiness traffic must not drive Entra/Graph load: concurrent
  // callers share one in-flight probe, and its result (success or failure)
  // is reused for readinessCacheMs after it settles. A failed discovery is
  // already retried by getOidcConfiguration; a good client is kept.
  function ready() {
    const now = clock();
    if (
      readiness &&
      (!readiness.settled ||
        (now >= readiness.settledAt &&
          now - readiness.settledAt < readinessCacheMs))
    )
      return readiness.promise;
    const entry = { settled: false, settledAt: 0 };
    entry.promise = (async () => {
      try {
        await getOidcConfiguration();
        return (
          (await store.ready()) === true && (await directory.ready()) === true
        );
      } catch {
        return false;
      } finally {
        entry.settledAt = clock();
        entry.settled = true;
      }
    })();
    readiness = entry;
    return entry.promise;
  }
  // Group search and group inspection need a declared group read permission
  // on top of enabled search, exactly as the Entra directory decides.
  const capabilities = {
    groups:
      config.search.enabled === true &&
      config.search.groupReadPermission !== null,
    peopleSearch: config.search.enabled === true,
    // No configuration names the company administrator group yet
    // (G-IDENTITY); only Atlas grants make administrators.
    administratorEvidence: false,
    delegatedAccess: delegated,
  };
  return {
    proof: { beginLogin, completeLogin },
    directory,
    capabilities,
    readiness: { ready },
    session: {
      release,
      ...(vault
        ? {
            signOut: (tx, subject) =>
              tx.heldDirectoryTokens.remove({
                tenantId: config.tenantId,
                objectId: subject.objectId,
              }),
          }
        : {}),
    },
  };
}

/**
 * The shared session layer over one adapter's parts (identity port): every
 * adapter's identity is this, so authentication, the G-REVOCATION re-check
 * window and read-only grace, background re-checks, CSRF and logout are one
 * implementation. `create({ config, store, clock, readinessCacheMs, issuance })`
 * is the adapter's part factory; `issuance` is the shared session issuance
 * (session-issue.mjs) over the directory the adapter returns, the only code
 * that creates sessions at sign-in. `kind` names the adapter.
 */
export function assembleIdentity({
  kind,
  config,
  store,
  clock = Date.now,
  readinessCacheMs = 10000,
  logger = () => {},
  create,
  subjectProvider,
}) {
  requireIdentityConfig(config);
  // DG-401 C2: only the development identity, composed by the setup walk of
  // the development harness (scripts/dev-managed.mjs --setup-walk), may
  // record its people under "entra", the provider the setup wizard writes
  // for the first administrator. Every other assembly issues under its kind.
  if (
    subjectProvider !== undefined &&
    (kind !== "development" || subjectProvider !== "entra")
  )
    throw new IdentityError("identity-unavailable");
  if (
    !Number.isSafeInteger(readinessCacheMs) ||
    readinessCacheMs < 0 ||
    readinessCacheMs > 60000 ||
    typeof create !== "function"
  )
    throw new IdentityError("identity-unavailable");
  // The adapter gets the issuance before its directory exists; it is bound
  // to that directory as soon as create() returns.
  let issuance = null;
  const handed = Object.freeze({
    issue: async (input) => {
      if (!issuance) throw new IdentityError("identity-unavailable");
      return issuance.issue(input);
    },
  });
  const parts = identityParts(
    create({ config, store, clock, readinessCacheMs, issuance: handed }),
  );
  const { directory } = parts;
  const { release, signOut } = parts.session;
  // Everything after the adapter has proven the subject: shared with every
  // sign-in provider (session-issue.mjs).
  issuance = createSessionIssuance({
    config,
    store,
    directory,
    provider: subjectProvider ?? kind,
    clock,
  });
  const principals = principalInspection(directory);
  // Directory access `delegated` (owner decision 2026-10-11): a re-check
  // needs the person's own held token, so the window is one absolute
  // session with no grace (persistedEvidence).
  const delegated = config.directoryAccess === "delegated";
  const currentSession = async (sessionToken) => {
    if (!validToken(sessionToken))
      throw new IdentityError("authentication-required");
    const result = await store.read(async (tx) => {
      const session = await tx.sessions.findValid({
        tokenHash: hash(sessionToken),
        now: new Date(clock()),
      });
      if (!session) throw new IdentityError("authentication-required");
      const subject = await tx.subjects.get(session.subjectId);
      // A suspended person cannot authenticate. Suspension already revoked
      // every session (the database checks it at commit); this is a second
      // guard for any session that could survive.
      if (subject.tenantId !== config.tenantId || subject.suspendedAt != null)
        throw new IdentityError("authentication-required");
      return { session, subject };
    });
    return result;
  };
  const csrfSession = async ({ sessionToken, csrfToken }) => {
    const result = await currentSession(sessionToken);
    if (!sameHash(csrfToken, result.session.csrfHash))
      throw new IdentityError("csrf-invalid");
    return result;
  };
  const assertOrigin = (origin) => {
    if (origin !== config.origin) throw new IdentityError("csrf-invalid");
  };
  // A live check may authorize writes for at most the re-check window and
  // never beyond its own evidence lifetime (sessionActor).
  const actorFrom = (subject, session, evidence) =>
    sessionActor(config, subject, session, evidence);
  // G-REVOCATION outage path: evidence from the last SUCCESSFUL check persisted
  // with the shared session. Fresh (< window) keeps full access; grace (up to
  // outageGraceMs more) is read-only via writableUntil; afterwards, or with no
  // persisted check, access is refused until a check succeeds. Delegated
  // access (owner decision 2026-10-11) can re-check only while this process
  // holds the person's token, so its window is one absolute session and it
  // has no grace: the session's own expiry ends it.
  const persistedEvidence = (subject, session, now) => {
    const checkedAt =
      session.eligibilityCheckedAt == null
        ? NaN
        : +new Date(session.eligibilityCheckedAt);
    const groupIds = session.eligibilityGroupIds;
    if (
      !Number.isFinite(checkedAt) ||
      checkedAt > now ||
      typeof session.eligibilityIdentityVersion !== "string" ||
      !Array.isArray(groupIds) ||
      groupIds.some((id) => typeof id !== "string")
    )
      throw new IdentityError("identity-unavailable");
    const writableUntil =
      checkedAt +
      (delegated ? config.absoluteSessionMs : config.recheckWindowMs);
    const expiresAt = writableUntil + (delegated ? 0 : config.outageGraceMs);
    if (now >= expiresAt) throw new IdentityError("identity-unavailable");
    // Configuration is current policy: the stored version must equal the
    // version of the stored groups under the CURRENT eligibility groups and
    // membership mode, so any configuration change (or a tampered row) during
    // an outage fails closed until a live check succeeds. Invitation evidence
    // also needs the invitation to be active now (DG-130).
    const basis = persistedEligibilityBasis(
      config,
      subject.objectId,
      groupIds,
      session.eligibilityIdentityVersion,
      subject.invited === true,
    );
    if (basis === null) throw new IdentityError("identity-unavailable");
    return {
      ...(basis === "invitation" ? { eligibilityBasis: "invitation" } : {}),
      tenantId: config.tenantId,
      objectId: subject.objectId,
      displayName: subject.displayName,
      groupIds: [...groupIds],
      eligible: true,
      complete: true,
      identityVersion: session.eligibilityIdentityVersion,
      verifiedAt: checkedAt,
      expiresAt,
      writableUntil,
    };
  };
  // Stored evidence of a recent live check answers a request without asking
  // the directory (owner decision 2026-10-11: a live check is several Graph
  // round trips, seconds on every request). A session asks again once its
  // last successful check is `sessionEvidenceReuseMs` old, and the reused
  // evidence never outlives the G-REVOCATION re-check window. The shared
  // revocation checks (suspension, revoked sessions) still run on every
  // request (recheckSession).
  const reuseFreshForMs = Math.min(
    config.sessionEvidenceReuseMs,
    config.recheckWindowMs - SESSION_EVIDENCE_REUSE.marginMs,
  );
  const reuseLifetimeMs = reuseFreshForMs + SESSION_EVIDENCE_REUSE.marginMs;
  const freshEvidence = (subject, session, now) => {
    if (reuseFreshForMs <= 0) return null;
    let stored;
    try {
      stored = persistedEvidence(subject, session, now);
    } catch (error) {
      if (error instanceof IdentityError) return null;
      throw error;
    }
    if (!(now - stored.verifiedAt < reuseFreshForMs)) return null;
    const ends = stored.verifiedAt + reuseLifetimeMs;
    return { ...stored, expiresAt: ends, writableUntil: ends };
  };
  // A check that positively reports lost eligibility revokes every active
  // session of the subject at once, on every slot, before the denial returns,
  // and records the time so evidence checked earlier can no longer create or
  // refresh a session (a sign-in racing the revocation).
  const revokeSubject = async (subject) => {
    release(subject.objectId);
    await issuance.revokeSubject(subject.id);
  };
  const logCheck = (mode, outcome, started) => {
    try {
      logger({
        event: "directory-check",
        mode,
        outcome,
        durationMs: Math.round(performance.now() - started),
      });
    } catch {
      /* Telemetry cannot change authentication outcomes. */
    }
  };
  // The idle extension is a write on every request otherwise. It is skipped
  // while the stored idle expiry is already within the slack of what it would
  // become (the absolute expiry caps both), which shortens the idle timeout by
  // at most the slack.
  const touchSlackMs = Math.min(
    IDLE_TOUCH_SLACK_MS,
    Math.floor(config.idleSessionMs / 100),
  );
  const touchDue = (session, now) => {
    const stored = new Date(session.idleExpiresAt ?? NaN).getTime();
    const absolute = new Date(session.absoluteExpiresAt ?? NaN).getTime();
    const target = Math.min(now + config.idleSessionMs, absolute);
    return !(
      Number.isFinite(stored) &&
      Number.isFinite(target) &&
      target - stored <= touchSlackMs
    );
  };
  // Persists a check's outcome with the session: the shared revocation
  // recheck, the idle extension and, for a live successful check, its
  // evidence (monotonic, refused at or before a recorded revocation).
  // Returns the session row as stored, which the caller builds its actor
  // from (storedActor).
  const persistCheck = (actor, session, evidence) =>
    store.transaction(async (tx) => {
      await recheckSession(tx, actor, clock());
      const stored = await tx.sessions.touch({
        id: session.id,
        version: session.version,
        idleExpiresAt: new Date(clock() + config.idleSessionMs),
        now: new Date(clock()),
        ...(evidence ? { eligibility: eligibilityRecord(evidence) } : {}),
      });
      if (!stored) throw new IdentityError("authentication-required");
      return stored;
    });
  // DG-339 (event-time refinements): the actor of a check is built from the
  // evidence the session row holds after the check's own write, never from
  // evidence the row does not hold. Two checks of one session may overlap:
  // the stored evidence is monotonic, so an older check that commits after
  // a newer one stores nothing, and its own (possibly wider) groups were
  // never stored, so no access mark records them (migration 087 marks a
  // person when the stored groups change). Such a check answers with the
  // stored evidence instead: the stored check's groups, identity version and
  // check time. Only its expiry is capped by its own evidence (the earlier
  // of the two); its write access ends with the stored check's re-check
  // window (and its own evidence's, when that names one), never after that
  // expiry. A live check whose evidence is what the row holds keeps its own
  // actor.
  const storedActor = (subject, stored, evidence) => {
    if (
      evidence &&
      Date.parse(stored.eligibilityCheckedAt) === evidence.verifiedAt &&
      stored.eligibilityIdentityVersion === evidence.identityVersion &&
      Array.isArray(stored.eligibilityGroupIds) &&
      stored.eligibilityGroupIds.length === evidence.groupIds.length &&
      stored.eligibilityGroupIds.every((id, i) => id === evidence.groupIds[i])
    )
      return actorFrom(subject, stored, evidence);
    const held = persistedEvidence(subject, stored, clock());
    if (!evidence) return actorFrom(subject, stored, held);
    const expiresAt = Math.min(held.expiresAt, evidence.expiresAt);
    return actorFrom(subject, stored, {
      ...held,
      expiresAt,
      writableUntil: Math.min(
        held.writableUntil,
        evidence.writableUntil ?? Infinity,
        expiresAt,
      ),
    });
  };
  // A live check on the request path: the request waits for the directory.
  // A positive loss revokes before the refusal; any other failure falls back
  // to the persisted evidence (G-REVOCATION outage path).
  const liveCheck = async (subject, session) => {
    const started = performance.now();
    let evidence,
      live = true;
    try {
      evidence = await directory.inspect(subject.objectId, undefined, {
        invited: subject.invited === true,
      });
      // A basic profile never backs a session (delegated access).
      if (evidence?.profileOnly === true)
        throw new IdentityError("identity-unavailable");
      logCheck("blocking", "eligible", started);
    } catch (error) {
      if (error?.code === "authentication-required") {
        logCheck("blocking", "lost", started);
        await revokeSubject(subject);
        throw new IdentityError("authentication-required");
      }
      logCheck("blocking", "unavailable", started);
      evidence = persistedEvidence(subject, session, clock());
      live = false;
    }
    const stored = await persistCheck(
      actorFrom(subject, session, evidence),
      session,
      live ? evidence : null,
    );
    return storedActor(subject, stored, live ? evidence : null);
  };
  // Background re-check (owner decision 2026-10-22). It asks the directory
  // exactly as the request path would: the same inspection, outside any
  // request's acting person (as the request path does before it records the
  // person), so delegated access uses the person's own held token or fails
  // like an outage. Success persists like a live check; a positive loss
  // revokes like a live check; any other failure changes nothing and the
  // next due check runs on the request path as before. One per subject.
  const rechecks = new Map();
  const backgroundLeadMs = Math.min(
    BACKGROUND_RECHECK.leadMs,
    Math.floor(reuseFreshForMs / 2),
  );
  const recheckInBackground = (subject, session) => {
    if (
      rechecks.has(subject.id) ||
      rechecks.size >= BACKGROUND_RECHECK.maxInFlight
    )
      return;
    const job = withActingScope(async () => {
      const started = performance.now();
      let evidence;
      try {
        evidence = await directory.inspect(subject.objectId, undefined, {
          invited: subject.invited === true,
        });
      } catch (error) {
        if (error?.code === "authentication-required") {
          logCheck("background", "lost", started);
          await revokeSubject(subject);
        } else logCheck("background", "unavailable", started);
        return;
      }
      if (evidence?.profileOnly === true) {
        logCheck("background", "unavailable", started);
        return;
      }
      logCheck("background", "eligible", started);
      await persistCheck(
        actorFrom(subject, session, evidence),
        session,
        evidence,
      );
    })
      .catch(() => {})
      .finally(() => rechecks.delete(subject.id));
    rechecks.set(subject.id, job);
  };

  // One transaction answers a request on fresh evidence: the session and
  // subject reads are the shared revocation recheck (valid, unrevoked
  // session; subject in this tenant and not suspended; an invitation basis
  // still active), and the idle extension writes only when it is due. Stale
  // evidence leaves it with nothing written and asks the directory first
  // (liveCheck), as before. `unsafe` (`{ csrfToken }`, the header value) is
  // given for every unsafe request and null for a safe one.
  // DG-584: the sessions this process checked in full, by token hash: the
  // session row's CSRF hash. A refusal forgets the session.
  const checkedTokens = lru(DEFERRABLE_SESSIONS);
  const authenticateSession = async (sessionToken, unsafe) => {
    if (!validToken(sessionToken))
      throw new IdentityError("authentication-required");
    const tokenHash = hash(sessionToken);
    try {
      const actor = await checkSession(sessionToken, unsafe);
      checkedTokens.set(tokenHash, actor.csrfHash);
      return actor.actor;
    } catch (error) {
      checkedTokens.delete(tokenHash);
      throw error;
    }
  };
  const checkSession = async (sessionToken, unsafe) => {
    const read = await store.transaction(async (tx) => {
      const now = clock();
      const session = await tx.sessions.findValid({
        tokenHash: hash(sessionToken),
        now: new Date(now),
      });
      if (!session) throw new IdentityError("authentication-required");
      const subject = await tx.subjects.get(session.subjectId);
      // A suspended person cannot authenticate. Suspension already
      // revoked every session (the database checks it at commit); this
      // is a second guard for any session that could survive.
      if (subject.tenantId !== config.tenantId || subject.suspendedAt != null)
        throw new IdentityError("authentication-required");
      // An unsafe request proves its CSRF token against this same session
      // row, before any evidence, directory check or idle extension: the
      // refusal and its order are assertUnsafe's, without a transaction of
      // its own (DG-342).
      if (unsafe && !sameHash(unsafe.csrfToken, session.csrfHash))
        throw new IdentityError("csrf-invalid");
      const evidence = freshEvidence(subject, session, now);
      if (evidence === null) return { session, subject, actor: null };
      const actor = actorFrom(subject, session, evidence);
      assertSessionActor(actor, now);
      assertSessionRows(actor, session, subject);
      await recheckInvitation(tx, actor);
      if (
        touchDue(session, now) &&
        !(await tx.sessions.touch({
          id: session.id,
          version: session.version,
          idleExpiresAt: new Date(now + config.idleSessionMs),
          now: new Date(now),
        }))
      )
        throw new IdentityError("authentication-required");
      return { session, subject, actor };
    });
    const { session, subject } = read;
    let actor = read.actor;
    if (actor === null) actor = await liveCheck(subject, session);
    else if (clock() - actor.verifiedAt >= reuseFreshForMs - backgroundLeadMs)
      recheckInBackground(subject, session);
    // Directory reads later in this request act as this person.
    setActingPerson(actor.objectId);
    return { actor, csrfHash: session.csrfHash };
  };

  // DG-584: the same check as authenticateSession, run in the caller's own
  // transaction (the service's, after its BEGIN and policy lock) instead of
  // a transaction of its own. It answers only what that transaction can
  // answer without writing: fresh evidence and no idle extension due.
  // Otherwise the request takes the full path (`full-check`). The session
  // and subject rows it read are kept for this transaction's service
  // recheck (takeCheckedSession), which checks them again at its own time.
  const resolveSession = async (tx, sessionToken, unsafe, state, options) => {
    state.outcome = "failed";
    const tokenHash = hash(sessionToken);
    try {
      return await resolveChecked(tx, sessionToken, unsafe, state, options);
    } catch (error) {
      if (state.outcome === "failed") checkedTokens.delete(tokenHash);
      throw error;
    }
  };
  const resolveChecked = async (tx, sessionToken, unsafe, state, options) => {
    const now = clock();
    let session = await tx.sessions.findValid({
      tokenHash: hash(sessionToken),
      now: new Date(now),
    });
    if (!session) throw new IdentityError("authentication-required");
    // The service's combined read (`withSession`): the same session row
    // again with the person's rows, in one statement the service recheck
    // and the policy facts then answer from (read models getWithSession).
    const found =
      typeof options?.withSession === "function"
        ? await options.withSession(session, new Date(now))
        : null;
    if (found) {
      if (!found.session) throw new IdentityError("authentication-required");
      session = found.session;
    }
    const subject = await tx.subjects.get(session.subjectId);
    if (subject.tenantId !== config.tenantId || subject.suspendedAt != null)
      throw new IdentityError("authentication-required");
    if (unsafe && !sameHash(unsafe.csrfToken, session.csrfHash))
      throw new IdentityError("csrf-invalid");
    const evidence = freshEvidence(subject, session, now);
    if (evidence === null || touchDue(session, now)) {
      state.outcome = "full-check";
      throw new IdentityError("authentication-required");
    }
    const actor = actorFrom(subject, session, evidence);
    assertSessionActor(actor, now);
    assertSessionRows(actor, session, subject);
    await recheckInvitation(tx, actor);
    checkedSessions.set(tx, { actor, session, subject, found });
    state.outcome = "authenticated";
    if (clock() - actor.verifiedAt >= reuseFreshForMs - backgroundLeadMs)
      recheckInBackground(subject, session);
    setActingPerson(actor.objectId);
    return actor;
  };

  return {
    ...parts.extras,
    kind,
    capabilities: parts.capabilities,
    beginLogin: parts.proof.beginLogin,
    completeLogin: parts.proof.completeLogin,
    async authenticate({ sessionToken } = {}) {
      return guarded(() => authenticateSession(sessionToken, null));
    },
    // An unsafe request in one identity transaction (DG-342): the exact
    // Origin first, then the session, then the session-bound CSRF token
    // (constant-time), then authentication as above. Same refusals, codes
    // and order as assertUnsafe followed by authenticate.
    async authenticateUnsafe({ origin, sessionToken, csrfToken } = {}) {
      return guarded(async () => {
        assertOrigin(origin);
        return authenticateSession(sessionToken, { csrfToken });
      });
    },
    /**
     * DG-584: a session check the service runs in its own transaction
     * (resolveCredential). `unsafe` is `{ origin, csrfToken }` (the header
     * value) for an unsafe request, null for a safe one. Answers null when
     * the request needs the full check first (a session this process has not
     * checked in full lately, a malformed token, a wrong Origin, a CSRF
     * header that is not that session's): the caller then calls
     * authenticate or authenticateUnsafe, which answer exactly as before
     * and remember the session once it passes. Otherwise
     * `{ credential, outcome }`: `credential` stands for the actor until a
     * service resolves it (every other service refuses it, as an unknown
     * credential), and `outcome()` says what its check came to:
     * `authenticated`, `full-check` (stale evidence or an idle extension
     * due: nothing was answered, run the full check and the service again),
     * `failed` (refused or not completed) or `pending` (never run). Any
     * outcome but `authenticated` means the caller runs the full check
     * before it answers, so a request the full check refuses gets the full
     * check's answer, as before.
     */
    deferSession({ sessionToken, unsafe = null } = {}) {
      if (!validToken(sessionToken)) return null;
      // Only a session this process checked in full, and for an unsafe
      // request only with the exact Origin and that session's CSRF token:
      // every other request is refused by the full check before any
      // service runs, as before.
      const csrfHash = checkedTokens.get(hash(sessionToken));
      if (csrfHash === undefined) return null;
      if (
        unsafe !== null &&
        (unsafe?.origin !== config.origin ||
          typeof unsafe.csrfToken !== "string" ||
          !sameHash(unsafe.csrfToken, csrfHash))
      )
        return null;
      const state = { outcome: "pending" };
      const credential = Object.freeze({ credential: DEFERRED_SESSION });
      deferredSessions.set(credential, (tx, options) =>
        resolveSession(
          tx,
          sessionToken,
          unsafe && { csrfToken: unsafe.csrfToken },
          state,
          options,
        ),
      );
      return Object.freeze({ credential, outcome: () => state.outcome });
    },
    async csrf(input) {
      return guarded(async () => {
        await csrfSession(input);
        return { token: input.csrfToken, cacheControl: "no-store" };
      });
    },
    async assertUnsafe({ origin, ...input }) {
      return guarded(async () => {
        assertOrigin(origin);
        await csrfSession(input);
        return true;
      });
    },
    async logout({ origin, ...input }) {
      return guarded(async () => {
        assertOrigin(origin);
        const { session, subject } = await csrfSession(input);
        // Never clear cookies/claim success if the shared revocation failed.
        await store.transaction(
          async (tx) => {
            const valid = await tx.sessions.getValid({
              id: session.id,
              version: session.version,
              now: new Date(clock()),
            });
            if (!valid) throw new IdentityError("authentication-required");
            await tx.sessions.revoke({
              id: session.id,
              now: new Date(clock()),
            });
            // The adapter's own sign-out step (Entra: the stored Graph
            // sign-in) goes with the session, or neither.
            if (signOut) await signOut(tx, subject);
          },
          { policyMutation: true },
        );
        release(subject.objectId);
        return { cookies: cleared() };
      });
    },
    recheckSession,
    // Settles once every background re-check started so far has finished
    // (tests and shutdown). identityAdapter never exposes it.
    async settleBackgroundRechecks() {
      await Promise.all([...rechecks.values()]);
    },
    // The same directory (Graph token, bounds, fail-closed errors) that
    // decides sign-in eligibility, narrowed for composition to hand to folder
    // services. identityAdapter never exposes it, so routes cannot reach it.
    principals,
    // The signed-in person's own directory photo, for composition to hand to
    // the profile services (null wherever the directory cannot read one).
    ownPhoto: (objectId, maxBytes) =>
      typeof directory.ownPhoto === "function"
        ? directory.ownPhoto(objectId, maxBytes)
        : Promise.resolve(null),
    // The adapter's readiness: whether it can prove and inspect right now.
    ready: parts.readiness.ready,
  };
}

// DG-584: a deferred session credential (deferSession) by its resolver, and
// the session check each transaction ran (resolveSession), by transaction.
const DEFERRED_SESSION = "deferred-session";
const deferredSessions = new WeakMap();
const checkedSessions = new WeakMap();
/**
 * DG-584: the actor behind `value` for a service transaction `tx`. A
 * deferred session credential (deferSession) is checked here, inside `tx`,
 * once per transaction; any other value is returned unchanged.
 * `options.withSession(session, now)` may read the session again with its
 * person's rows in one statement (`{session, identitySubject, ...}` of read
 * models getWithSession, with the subject row remembered for
 * `tx.subjects.get`), or answer null to read the person separately.
 */
export function resolveCredential(tx, value, options = {}) {
  const resolve =
    value !== null && typeof value === "object"
      ? deferredSessions.get(value)
      : undefined;
  return resolve ? resolve(tx, options) : Promise.resolve(value);
}
/**
 * DG-584: the session and subject rows the session check of `actor` read in
 * this transaction, taken once by its service recheck, else null.
 */
export function takeCheckedSession(tx, actor) {
  const known = tx && typeof tx === "object" ? checkedSessions.get(tx) : null;
  if (!known || known.actor !== actor) return null;
  checkedSessions.delete(tx);
  return { session: known.session, subject: known.subject, found: known.found };
}
/**
 * DG-584: the `sessions.getValid` answer for `args` from a session row read
 * earlier in the same transaction, or null: same id and version, unrevoked,
 * and unexpired (absolute and idle) at `args.now`, as the query asks.
 */
export function rememberedValidSession(row, args) {
  const at = args?.now instanceof Date ? args.now.getTime() : NaN;
  if (
    !row ||
    !Number.isFinite(at) ||
    row.id !== args.id ||
    String(row.version) !== args.version ||
    row.revokedAt != null ||
    !(Date.parse(row.absoluteExpiresAt) > at) ||
    !(Date.parse(row.idleExpiresAt) > at)
  )
    return null;
  return { ...row };
}

export async function recheckSession(tx, actor, now = Date.now()) {
  assertSessionActor(actor, now);
  const session = await tx.sessions.getValid({
    id: actor.sessionId,
    version: actor.sessionVersion,
    now: new Date(now),
  });
  if (!session || session.subjectId !== actor.id)
    throw new IdentityError("authentication-required");
  assertSessionRows(actor, session, await tx.subjects.get(actor.id));
  await recheckInvitation(tx, actor);
  return session;
}
// The actor's own bounds: complete eligible evidence, current at `now`, with
// a server-built writableUntil.
function assertSessionActor(actor, now) {
  if (
    !actor ||
    !Number.isFinite(now) ||
    actor.eligible !== true ||
    actor.complete !== true ||
    !Number.isFinite(actor.verifiedAt) ||
    actor.verifiedAt > now ||
    !Number.isFinite(actor.expiresAt) ||
    actor.expiresAt <= now ||
    typeof actor.sessionVersion !== "string" ||
    typeof actor.identityVersion !== "string" ||
    !Number.isFinite(actor.writableUntil) ||
    actor.writableUntil > actor.expiresAt
  )
    throw new IdentityError("authentication-required");
}
// The actor against its session and subject rows, both read as valid in the
// caller's transaction (the session by the actor's id and version, or the
// session the actor was built from): the session belongs to the actor's
// subject, in the same tenant and directory object, not suspended.
function assertSessionRows(actor, session, subject) {
  if (!session || session.subjectId !== actor.id)
    throw new IdentityError("authentication-required");
  // `suspendedAt` is present on the identity subject row (schema 9) and
  // absent from the bounded service subject read. Either way the session read
  // above already fails for a suspended person: suspension revokes every
  // session and the database refuses new ones while suspended.
  if (
    subject.tenantId !== actor.tenantId ||
    subject.objectId !== actor.objectId ||
    subject.suspendedAt != null
  )
    throw new IdentityError("authentication-required");
}
/**
 * Evidence on the invitation basis (DG-130) holds only while the invitation
 * is active, read inside the caller's transaction: a cancelled invitation
 * ends access at the next request even within the re-check window. Group
 * evidence needs no read.
 */
export async function recheckInvitation(tx, actor) {
  if (actor.eligibilityBasis === undefined) return;
  if (
    actor.eligibilityBasis !== "invitation" ||
    typeof tx.subjects?.invited !== "function" ||
    (await tx.subjects.invited(actor.id)) !== true
  )
    throw new IdentityError("authentication-required");
}

const CREDENTIAL_KIND = /^[a-z][a-z0-9-]{0,63}$/;
const credentialCount = (value) => {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new StoreError("unavailable");
  return value;
};
/**
 * Credential revocation hooks (owner decision 2026-10-04). Credentials other
 * than browser sessions, such as the personal API keys (api-keys.mjs, which
 * composition registers), register one hook per kind:
 *
 *   revocations.register("api-key", {
 *     revokeAll: async (tx, { subjectId, now, reason }) => revokedCount,
 *     countActive: async (tx, { subjectIds, now }) => counts, // aligned array
 *   });
 *
 * Suspension and forced sign-out call `revokeAll` for the person inside their
 * own exclusive policy transaction, before they write anything else, so a hook
 * failure rolls back the whole administrative change. Administration listings
 * call `countActive` for `activeApiKeys`. With nothing registered both report
 * 0. Hooks run with the caller's transaction and must use only it. Every
 * count must be a non-negative safe integer; anything else fails closed.
 * A credential module must still refuse use by a suspended or ineligible
 * person at every request; revocation here is not its only defense.
 */
export function createCredentialRevocations() {
  const hooks = new Map();
  return Object.freeze({
    register(kind, { revokeAll, countActive } = {}) {
      if (
        typeof kind !== "string" ||
        !CREDENTIAL_KIND.test(kind) ||
        hooks.has(kind) ||
        typeof revokeAll !== "function" ||
        typeof countActive !== "function"
      )
        throw new Error("Invalid credential revocation hook.");
      hooks.set(kind, Object.freeze({ revokeAll, countActive }));
    },
    kinds: () => [...hooks.keys()],
    /** Revokes every registered credential of the subject; returns the count. */
    async revokeAll(tx, { subjectId, now, reason }) {
      let total = 0;
      for (const hook of hooks.values())
        total += credentialCount(
          await hook.revokeAll(tx, { subjectId, now, reason }),
        );
      return credentialCount(total);
    },
    /** Active registered credentials per subject, aligned with `subjectIds`. */
    async countActive(tx, { subjectIds, now }) {
      const totals = subjectIds.map(() => 0);
      for (const hook of hooks.values()) {
        const counts = await hook.countActive(tx, {
          subjectIds: [...subjectIds],
          now,
        });
        if (!Array.isArray(counts) || counts.length !== subjectIds.length)
          throw new StoreError("unavailable");
        for (let i = 0; i < counts.length; i++)
          totals[i] = credentialCount(totals[i] + credentialCount(counts[i]));
      }
      return totals;
    },
  });
}

/**
 * G-REVOCATION access level of a rechecked actor at `now`: "full" while the
 * last successful eligibility check is inside the re-check window, otherwise
 * "read-only" (directory outage grace). Identity always sets writableUntil;
 * an actor without a finite value fails closed to read-only (and
 * recheckSession refuses it outright).
 */
export function sessionAccess(actor, now) {
  return Number.isFinite(actor?.writableUntil) &&
    Number.isFinite(now) &&
    now < actor.writableUntil
    ? "full"
    : "read-only";
}
