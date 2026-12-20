import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as delay } from "node:timers/promises";
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { IdentityError } from "../identity-errors.mjs";
import { assembleIdentity } from "../identity.mjs";
import {
  BETTER_AUTH_OWNER_GROUP,
  BETTER_AUTH_SSO_MEMBER_GROUP,
  isDevelopmentIdentityConfig,
  objectIdPattern,
  validateBetterAuthIdentityConfig,
} from "../identity-config.mjs";
import {
  installSsoFetch,
  ssoNetwork as createSsoNetwork,
  withSsoNetwork,
} from "../sso-network.mjs";
import { eligibilityVersion } from "../directory.mjs";
import { postgresPoolOptions } from "../postgres-options.mjs";
import { isNavigation } from "../http.mjs";
import { normaliseInvitationEmail } from "../repositories/administration.mjs";
import { StoreError } from "../store-errors.mjs";
import {
  createProvisioningTokenLookup,
  createScimUse,
} from "../provisioning-tokens.mjs";
// The engine's password bounds and hasher, shared with setup (DG-401).
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  passwordText,
} from "./engine-password.mjs";
import { canSendMail, sendThroughMail } from "../mail.mjs";
import { passwordResetEmail, verifyAddressEmail } from "../atlas-email.mjs";
import {
  COOKIE_NAMES,
  managedCookies,
  redirect,
  singleHeader,
} from "../routes/transport.mjs";
import {
  createScimMount,
  refuseScimNotFound,
  refuseScimUnavailable,
  SCIM_BASE_PATH,
  SCIM_ENDPOINTS,
  scimRequestContext,
} from "./scim.mjs";
import {
  createScimIdentityHooks,
  recordAssertedEmail,
} from "./scim-deactivation.mjs";
import { createScimAdmissionProjection } from "./scim-admission.mjs";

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
 * sends the browser to the sign-in page `/sign-in?state=` (the frontend's
 * own route; it asks `GET methods` which methods to offer, then posts to
 * the engine's `sign-in/email`, `sign-in/social` or passkey sign-in; the
 * password and passkey sign-ins answer a fixed `{}` on success, B2). With
 * an engine session the browser opens
 * `GET /api/identity/better-auth/bridge?state=`,
 * which ends that engine session and answers 303 to `/api/auth/callback`
 * with a short-lived code (HMAC under ATLAS_AUTH_SECRET) naming the state,
 * the login binding cookie and the engine user. `completeLogin` consumes
 * the attempt atomically first, then checks the code, then hands the person
 * to the shared issuance: the standard three cookies.
 *
 * Admission: the owner account (`atlasOwner`), or a person with an active
 * invitation (DG-130). A missing engine user is a definitive loss, so
 * deleting the engine account ends the Atlas session at the next recheck.
 * The owner is an administrator through the shared administrator group seam
 * (its one eligibility group, `administratorGroupId`); everyone else is one
 * only through Atlas's own administrator grants (owner decision 2026-11-21).
 *
 * Google (DG-397 B1, owner 2026-11-29): with both ATLAS_AUTH_GOOGLE_CLIENT_ID
 * and ATLAS_AUTH_GOOGLE_CLIENT_SECRET set (config `google`), the engine also
 * signs in with Google: `POST sign-in/social` (Atlas writes the engine's
 * body), Google returns to `GET callback/google` (GOOGLE_CALLBACK_PATH, the
 * redirect URI to register), and the engine session goes through the same
 * bridge. No account linking: a Google sign-in whose email already belongs
 * to an engine user is refused: `GET error` answers 303 to the start page
 * with `#signin-method-taken` (any other engine error `#signin-refused`).
 * Without Google both paths answer 404.
 *
 * Passkey (DG-397 B1b, owner 2026-11-30: optional for the owner account):
 * the Better Auth passkey plugin, always on with this kind; "optional"
 * means the owner may register none. Sign-in: `GET
 * passkey/generate-authenticate-options` and `POST
 * passkey/verify-authentication` reach the engine, whose session goes
 * through the same bridge. Registration never goes through an engine
 * session: Atlas's own `POST passkey/registration/options` and `POST
 * passkey/registration` check the Atlas session, its CSRF token and the
 * owner flag, then call the plugin's server API for that engine user
 * (`passkeyRegistrationOptions`, `verifyPasskeyRegistration`). The
 * plugin's own registration and management paths are disabled. The
 * WebAuthn challenge is a row in `auth.verification` named by a signed
 * cookie under the base path (five minutes).
 */

export const BETTER_AUTH_BASE_PATH = "/api/identity/better-auth";
const PREFIX = `${BETTER_AUTH_BASE_PATH}/`;
const BRIDGE_PATH = `${PREFIX}bridge`;
// Atlas's own answer to an engine sign-in that ended in an error redirect.
const ERROR_PATH = `${PREFIX}error`;
// The sign-in page's question (DG-397 B2): which sign-in methods this
// deployment offers. Only this kind mounts it; with another kind the path
// is no Atlas route and the foundation answers its 401, which the page reads
// as no personal sign-in methods. A query string is ignored.
const METHODS_PATH = `${PREFIX}methods`;
// The sign-in page (the frontend's own route, served by the static
// fallback): beginLogin sends the browser there with the attempt's state.
const SIGN_IN_PAGE_PATH = "/sign-in";
// Where a failed Google sign-in lands: the start page, with a fixed
// fragment the page turns into its own sentence. Never the engine's text.
const ERROR_LOCATIONS = Object.freeze({
  methodTaken: "/#signin-method-taken",
  refused: "/#signin-refused",
});
// A refused bridge navigation (the browser arrives from the engine): back to
// the start page with a fixed notice, never a JSON body on screen. The same
// three fragments the sign-in screen reads (src/shell/sign-in-screen.tsx).
const BRIDGE_REFUSAL_LOCATIONS = Object.freeze({
  expired: "/#signin-expired",
  unavailable: "/#signin-unavailable",
  refused: "/#signin-refused",
});
/**
 * The Google redirect URI's path (the engine's callback route), under the
 * deployment's public origin: `${ATLAS_PUBLIC_ORIGIN}${GOOGLE_CALLBACK_PATH}`
 * is the URI to register with the Google OAuth client. Part of the identity
 * contract (docs/managed-identity.md "Better Auth"), so setup can show it.
 */
export const GOOGLE_CALLBACK_PATH = `${PREFIX}callback/google`;
// "METHOD path" under the base path the engine may answer; nothing else.
// Not `GET /get-session`: its answer carries the engine session token, and
// the bridge reads the engine session on the server.
const ENGINE_ENDPOINTS = Object.freeze([
  "POST /sign-in/email",
  "POST /sign-out",
  // Passkey sign-in (always on): the engine session goes to the bridge.
  "GET /passkey/generate-authenticate-options",
  "POST /passkey/verify-authentication",
]);
// DG-398 (owner decision 2026-11-30): the self-service password reset,
// forwarded only while the deployment has a usable system sender; otherwise
// both answer 404 and nothing is sent. The request always answers the same
// fixed `{}`, whether or not the address has a password account.
const PASSWORD_RESET_ENDPOINTS = Object.freeze([
  "POST /request-password-reset",
  "POST /reset-password",
]);
// A reset link works once, for 30 minutes (the engine's token in
// auth.verification).
export const PASSWORD_RESET_TTL_SECONDS = 1800;
// DG-398 B: a reset request answers no sooner than this after it arrived,
// whatever the address. The engine's work differs by address (an unknown one
// is one lookup; a password account adds the token write, the gate's lookups
// and the email), so without a floor the answer time would tell which
// addresses have an account. The floor is well above that work.
export const PASSWORD_RESET_REQUEST_ANSWER_MS = 500;
// The engine's limiter per client address: three reset emails asked (the
// engine's own default for that path, pinned here) and five reset attempts
// a minute (Atlas's setting).
const PASSWORD_RESET_RATE_LIMIT = Object.freeze({
  "/request-password-reset": Object.freeze({ window: 60, max: 3 }),
  "/reset-password": Object.freeze({ window: 60, max: 5 }),
});
// DG-398: the invitation accept route (Atlas's own, not the engine's), only
// while the deployment admits by invitation.
const INVITATION_ACCEPT_PATH = `${PREFIX}invitation/accept`;
// `<invitation id>.<token>`: the link fragment the invitation carries.
const INVITATION_LINK =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
// The reset token the engine generated (24 characters) as the page sends it.
const RESET_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
// Atlas's own passkey registration (owner only, Atlas session and CSRF).
const PASSKEY_REGISTRATION_OPTIONS_PATH = `${PREFIX}passkey/registration/options`;
const PASSKEY_REGISTRATION_PATH = `${PREFIX}passkey/registration`;
// The plugin's paths that act on a signed-in engine user: never reachable
// over HTTP (the engine's `disabledPaths`, on top of the allowlist). Atlas
// calls the two registration endpoints through the server API only.
const PASSKEY_DISABLED_PATHS = Object.freeze([
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/list-user-passkeys",
  "/passkey/delete-passkey",
  "/passkey/update-passkey",
]);
// The engine's limiter for the passkey sign-in, as strict as its own rule
// for `/sign-in/*` (3 in 10 seconds per client address).
export const PASSKEY_RATE_LIMIT = Object.freeze({ window: 10, max: 3 });
// The registration context (`passkeyContexts`) lives as long as the
// plugin's challenge (five minutes).
const PASSKEY_CONTEXT_TTL_MS = 300000;
const PASSKEY_CHALLENGE_COOKIE = "__Secure-atlas-engine.better-auth-passkey";
/**
 * DG-399 B2: the engine's SAML relay-state cookie (`cookiePrefix`
 * atlas-engine, secure cookies). The assertion consumer service needs it to
 * bind the provider's post to the browser that started the sign-in.
 */
const SAML_RELAY_STATE_COOKIE = "__Secure-atlas-engine.relay_state";
// The server-set engine request header naming the Atlas subject of a
// registration; HTTP never reaches the registration endpoint.
const PASSKEY_SUBJECT_HEADER = "x-atlas-passkey-subject";
// A passkey label: 1 to 100 characters, no control character.
const passkeyName = (value) =>
  typeof value === "string" &&
  value.length >= 1 &&
  value.length <= 100 &&
  ![...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
// Only with Google configured (config `google`); otherwise 404.
const GOOGLE_ENDPOINTS = Object.freeze([
  "POST /sign-in/social",
  "GET /callback/google",
]);
/**
 * DG-399: the one single sign-on provider of a deployment (OIDC, from the
 * ATLAS_AUTH_SSO_* keys) has this fixed engine provider ID. Its redirect URI
 * is `${ATLAS_PUBLIC_ORIGIN}${SSO_CALLBACK_PATH}`, the URI to register with
 * the identity provider's client (docs/managed-identity.md).
 */
export const SSO_PROVIDER_ID = "oidc";
export const SSO_CALLBACK_PATH = `${PREFIX}sso/callback/${SSO_PROVIDER_ID}`;
// Only with single sign-on configured (config `sso`); otherwise 404. The
// plugin's provider management, domain verification, shared callback and
// SAML routes are never reachable (and the management ones are also the
// engine's `disabledPaths`).
const SSO_ENDPOINTS = Object.freeze([
  "POST /sign-in/sso",
  `GET /sso/callback/${SSO_PROVIDER_ID}`,
]);
/**
 * DG-399 B1: single sign-on over SAML (ATLAS_AUTH_SSO_PROTOCOL=saml) has
 * this fixed engine provider ID. The identity provider posts its response to
 * the assertion consumer service `${ATLAS_PUBLIC_ORIGIN}${SAML_ACS_PATH}`
 * (HTTP-POST binding) and knows Atlas by the entity ID `samlEntityId(origin)`,
 * the address of Atlas's service provider metadata (docs/managed-identity.md
 * "Single sign-on over SAML").
 */
export const SAML_PROVIDER_ID = "saml";
export const SAML_ACS_PATH = `${PREFIX}sso/saml2/sp/acs/${SAML_PROVIDER_ID}`;
export const SAML_METADATA_PATH = `${PREFIX}sso/saml2/sp/metadata`;
export const samlEntityId = (origin) =>
  `${origin}${SAML_METADATA_PATH}?providerId=${SAML_PROVIDER_ID}`;
// In SAML mode instead of SSO_ENDPOINTS. The plugin's single logout,
// IdP-initiated callbacks and every other provider's ACS stay 404.
const SAML_ENDPOINTS = Object.freeze([
  "POST /sign-in/sso",
  `POST /sso/saml2/sp/acs/${SAML_PROVIDER_ID}`,
  "GET /sso/saml2/sp/metadata",
]);
const SAML_ACS_ENDPOINT = `POST /sso/saml2/sp/acs/${SAML_PROVIDER_ID}`;
const SAML_METADATA_ENDPOINT = "GET /sso/saml2/sp/metadata";
// The plugin refuses a SAMLResponse over 262144 bytes; the form encoding of
// base64 (`+`, `/`, `=` as %XX) at most triples it, plus the RelayState.
const SAML_MAX_BODY_BYTES = 3 * 262144 + 1024;
// The engine's relay state (generateRandomString(32)) and a base64 response
// (an identity provider may wrap its lines).
const SAML_RELAY_STATE = /^[A-Za-z0-9_-]{1,128}$/;
const SAML_RESPONSE = /^[A-Za-z0-9+/=\r\n]+$/;
/**
 * DG-521: an engine request of the single sign-on plugin, the ones that
 * fetch from the provider (the sign-in start's discovery; the callback's
 * discovery, token, keys and user info). Every other /sso/ path is disabled.
 */
const isSsoRequest = (request) => {
  const path = new URL(request.url).pathname;
  return path === `${PREFIX}sign-in/sso` || path.startsWith(`${PREFIX}sso/`);
};
const SSO_DISABLED_PATHS = Object.freeze([
  "/sso/providers",
  "/sso/get-provider",
  "/sso/update-provider",
  "/sso/delete-provider",
  "/sso/register",
  "/sso/request-domain-verification",
  "/sso/verify-domain",
  "/sso/callback",
]);
/**
 * DG-399: Atlas's own engine table (schema 113, `auth."atlasSsoMember"`):
 * one row per person a mapped group admitted at their last single sign-on,
 * with whether an administrator group was among their groups. The directory
 * reads it on every recheck; a refused sign-in deletes it.
 */
const SSO_MEMBER_MODEL = "atlasSsoMember";
/**
 * DG-400 S1: Atlas's asserted-email marker (migration 161), one row per
 * engine user whose address an identity provider asserted (single sign-on's
 * signed answer, or SCIM's primary email). Declared to the engine as a
 * plugin schema, like SSO_MEMBER_MODEL; linking (slice S3) writes and reads
 * it. Nothing writes it in S1.
 */
const ASSERTED_EMAIL_MODEL = "atlasAssertedEmail";
/**
 * DG-400 S1: the engine route the SCIM plugin creates its users on (the hook
 * context names the route pattern, as for ENGINE_CALLBACK_ROUTE).
 */
const SCIM_USERS_ROUTE = "/scim/v2/Users";
/**
 * DG-399: the audit action of a break-glass sign-in, the owner's password or
 * passkey sign-in while single sign-on is on. Actor and resource are the
 * owner's subject; details name the method, never a credential.
 */
export const BREAK_GLASS_AUDIT_ACTION = "auth.break-glass.sign-in";
// The engine sign-ins single sign-on switches off for everyone but the
// owner (engine route path: method).
const LOCAL_SIGN_IN_METHODS = Object.freeze({
  "/sign-in/email": "password",
  "/passkey/verify-authentication": "passkey",
});
/**
 * The header that carries the client address to the engine's rate limiter
 * (`advanced.ipAddress.ipAddressHeaders`). Atlas sets it from the TCP peer
 * address of the request and never forwards a client's own value, so a
 * client cannot pick its bucket. Each client has its own bucket only when
 * clients connect directly: behind the edition compose proxy or the Azure
 * ingress the TCP peer is the proxy, and every client shares one bucket
 * (a trusted-proxy setting is an open owner decision).
 */
export const ENGINE_CLIENT_ADDRESS_HEADER = "x-atlas-client-address";
const SOCIAL_CALLBACK =
  /^\/api\/identity\/better-auth\/bridge\?state=([A-Za-z0-9_-]{43})$/;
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
 * The registration context the plugin carries from its options to its
 * verification (`registration.resolveUser`, `registration.afterVerification`):
 * the engine user and an expiry, under an HMAC of ATLAS_AUTH_SECRET. Only
 * Atlas's server calls issue one, so the plugin registers a passkey only for
 * the user an Atlas owner session named.
 */
export function passkeyContexts(secret) {
  const key = createHmac("sha256", secret)
    .update("atlas better-auth passkey registration v1")
    .digest();
  const mac = (payload) =>
    createHmac("sha256", key).update(payload).digest("base64url");
  return {
    issue(userId, now) {
      const payload = Buffer.from(
        JSON.stringify([userId, now + PASSKEY_CONTEXT_TTL_MS]),
      ).toString("base64url");
      return `${payload}.${mac(payload)}`;
    },
    /** The engine user the context names, while it holds; else null. */
    open(context, now) {
      if (typeof context !== "string" || !CODE.test(context)) return null;
      const [payload, tag] = context.split(".");
      if (!sameText(mac(payload), tag)) return null;
      try {
        const [userId, expiresAt] = JSON.parse(
          Buffer.from(payload, "base64url").toString("utf8"),
        );
        return typeof userId === "string" &&
          Number.isSafeInteger(expiresAt) &&
          now < expiresAt
          ? userId
          : null;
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
    // DG-399: a person a mapped group admitted at their last single sign-on
    // (only while single sign-on is configured) holds the member group, and
    // an administrator group's member also the administrator group.
    const basis =
      user.atlasOwner === true
        ? "owner"
        : config.sso && user.ssoMember
          ? "sso"
          : "invitation";
    if (basis === "invitation" && invited !== true)
      throw authenticationRequired();
    const verifiedAt = clock();
    // The owner holds the deployment's administrator group (its one group
    // without single sign-on), so the shared layer can verify persisted
    // owner evidence during an outage. Sorted, as every directory's evidence
    // is: the session and API key stores persist only a sorted, unique list
    // (repositories `eligibilityValues`), so an administrator's two groups
    // in any other order would fail the sign-in.
    const groupIds = (
      basis === "owner"
        ? [BETTER_AUTH_OWNER_GROUP]
        : basis === "sso"
          ? [
              BETTER_AUTH_SSO_MEMBER_GROUP,
              ...(user.ssoMember.administrator === true
                ? [BETTER_AUTH_OWNER_GROUP]
                : []),
            ]
          : []
    ).sort();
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
        basis === "invitation" ? "invitation" : "group",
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
      const url = new URL(SIGN_IN_PAGE_PATH, config.origin);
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
   * engine session is ended first, whatever follows (a refusal included),
   * and a code bound to this browser's login attempt names the engine user
   * for the callback. No login cookie (it lasts as long as the attempt) is
   * an expired attempt: the refusal carries `attemptExpired`.
   */
  async function bridge({ state, bindingToken, headers }) {
    return guarded(async () => {
      const session = await engine.currentSession(headers);
      if (session && typeof session.token === "string")
        await engine.endSession(session.token);
      if (!validToken(bindingToken))
        throw Object.assign(authenticationRequired(), {
          attemptExpired: true,
        });
      if (!validToken(state) || !session || typeof session.token !== "string")
        throw authenticationRequired();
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
      // The owner's eligibility group is the administrator group
      // (`extras.administratorGroupId`; composition builds the seam).
      administratorEvidence: true,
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
      betterAuth: Object.freeze({
        bridge,
        engine,
        google: !!config.google,
        sso: !!config.sso,
        // DG-509: whether email and password are offered to everyone (the
        // methods answer's `password`); false only without single sign-on.
        password: !passwordOffForOthers(config),
        // DG-398: the invitation accept route is mounted only while the
        // deployment admits by invitation, and (DG-509) while the invited
        // person could sign in with the password it sets.
        invitations:
          config.admissionPolicy === "invitation" &&
          !passwordOffForOthers(config),
        // DG-399 B1: which single sign-on routes answer (oidc or saml).
        ssoProtocol: config.sso?.protocol ?? null,
      }),
      // Owner decision 2026-11-21: the first account (the owner) is the
      // administrator. Composition makes this the administrator group seam
      // (administratorEvidenceFrom), the same seam the company group uses.
      administratorGroupId: BETTER_AUTH_OWNER_GROUP,
    },
  };
}

/**
 * Reads at most `limit` bytes of a request body; more (declared or sent) is
 * 413 request-too-large, as the development sign-in answers.
 */
async function readBody(req, limit) {
  const declared = req.headers?.["content-length"];
  if (declared !== undefined && Number(declared) > limit)
    throw new IdentityError("request-too-large");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new IdentityError("request-too-large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** A JSON object with exactly `keys` (`optional` may be absent), or 400. */
function exactBody(raw, keys, optional = []) {
  let input;
  try {
    input = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new IdentityError("invalid-request");
  }
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    keys.some((key) => !Object.hasOwn(input, key)) ||
    Object.keys(input).some(
      (key) => !keys.includes(key) && !optional.includes(key),
    )
  )
    throw new IdentityError("invalid-request");
  return input;
}

/**
 * DG-398: the reset request body, exactly `{email}`; the engine gets that
 * and nothing else (no `redirectTo`).
 */
function resetRequestBody(raw) {
  const { email } = exactBody(raw, ["email"]);
  if (typeof email !== "string" || email.length < 3 || email.length > 254)
    throw new IdentityError("invalid-request");
  return JSON.stringify({ email });
}

/** DG-398: the reset body, exactly `{token, newPassword}`. */
function resetBody(raw) {
  const { token, newPassword } = exactBody(raw, ["token", "newPassword"]);
  if (
    typeof token !== "string" ||
    !RESET_TOKEN.test(token) ||
    !passwordText(newPassword)
  )
    throw new IdentityError("invalid-request");
  return JSON.stringify({ token, newPassword });
}

/**
 * DG-398: the invitation accept body, exactly `{invitation, password}` plus
 * an optional display `name`; `invitation` is the link's
 * `<invitation id>.<token>`.
 */
function invitationAcceptBody(raw) {
  const input = exactBody(raw, ["invitation", "password"], ["name"]);
  const link =
    typeof input.invitation === "string"
      ? INVITATION_LINK.exec(input.invitation)
      : null;
  if (
    !link ||
    !passwordText(input.password) ||
    (input.name !== undefined && !engineName(input.name))
  )
    throw new IdentityError("invalid-request");
  return {
    invitationId: link[1],
    token: link[2],
    password: input.password,
    name: input.name,
  };
}

const engineName = (value) =>
  typeof value === "string" &&
  value.trim().length >= 1 &&
  value.length <= 256 &&
  ![...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

/**
 * The engine body of a Google sign-in, written by Atlas: the page sends
 * exactly `{provider:"google", callbackURL:"<bridge path>?state=<state>"}`
 * and the engine gets that plus Atlas's error page, nothing else (no ID
 * token sign-in, no extra scopes, no sign-up request flags).
 */
function socialBody(raw) {
  let input;
  try {
    input = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new IdentityError("invalid-request");
  }
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).sort().join(",") !== "callbackURL,provider" ||
    input.provider !== "google" ||
    typeof input.callbackURL !== "string" ||
    !SOCIAL_CALLBACK.test(input.callbackURL)
  )
    throw new IdentityError("invalid-request");
  return Buffer.from(
    JSON.stringify({
      provider: "google",
      callbackURL: input.callbackURL,
      errorCallbackURL: ERROR_PATH,
    }),
  );
}

/**
 * DG-399: the engine body of a single sign-on, written by Atlas: the page
 * sends exactly `{providerId:"oidc", callbackURL:"<bridge path>?state=<state>"}`
 * and the engine gets that plus Atlas's error page, nothing else (no login
 * hint, no scopes, no sign-up request, no other provider or domain lookup).
 */
function ssoBody(raw, providerId = SSO_PROVIDER_ID) {
  let input;
  try {
    input = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new IdentityError("invalid-request");
  }
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).sort().join(",") !== "callbackURL,providerId" ||
    input.providerId !== providerId ||
    typeof input.callbackURL !== "string" ||
    !SOCIAL_CALLBACK.test(input.callbackURL)
  )
    throw new IdentityError("invalid-request");
  return Buffer.from(
    JSON.stringify({
      providerId,
      callbackURL: input.callbackURL,
      errorCallbackURL: ERROR_PATH,
    }),
  );
}

/**
 * DG-399 B1: the identity provider's post to the assertion consumer service,
 * re-encoded for the engine: a form (`application/x-www-form-urlencoded`)
 * with exactly one SAMLResponse (base64) and one RelayState (the engine's
 * state of the sign-in this browser started), nothing else. Without a
 * RelayState there is no sign-in this browser started: refused before the
 * engine (an IdP-initiated response is off in any case).
 */
function samlAcsBody(raw, contentType) {
  const type = String(contentType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (type !== "application/x-www-form-urlencoded")
    throw new IdentityError("invalid-request");
  const form = new URLSearchParams(raw.toString("utf8"));
  const keys = [...form.keys()].sort().join(",");
  const response = form.get("SAMLResponse");
  const relayState = form.get("RelayState");
  if (
    keys !== "RelayState,SAMLResponse" ||
    !SAML_RESPONSE.test(response) ||
    !SAML_RELAY_STATE.test(relayState)
  )
    throw new IdentityError("invalid-request");
  return Buffer.from(
    new URLSearchParams({
      SAMLResponse: response,
      RelayState: relayState,
    }).toString(),
  );
}

/**
 * DG-399 D3: the identity provider's post to the assertion consumer service
 * as samlAcsBody re-encodes it, read with the ACS's own size bound. The
 * setup wizard's SAML test sign-in (setup.mjs setupCallback) reads its
 * return with it. An IdentityError (`request-too-large`, `invalid-request`)
 * before any engine is reached.
 */
export async function readSamlAcsForm(req) {
  return samlAcsBody(
    await readBody(req, SAML_MAX_BODY_BYTES),
    singleHeader(req, "content-type"),
  );
}

/**
 * Atlas's passkey registration body: exactly `{response}` or
 * `{response, name}`, the browser's WebAuthn answer and an optional label.
 * Never `createSession`: a registration starts no engine session.
 */
function passkeyRegistrationBody(raw) {
  let input;
  try {
    input = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new IdentityError("invalid-request");
  }
  const keys =
    input && typeof input === "object" && !Array.isArray(input)
      ? Object.keys(input).sort().join(",")
      : "";
  if (
    (keys !== "response" && keys !== "name,response") ||
    !input.response ||
    typeof input.response !== "object" ||
    Array.isArray(input.response) ||
    (keys === "name,response" && !passkeyName(input.name))
  )
    throw new IdentityError("invalid-request");
  return keys === "name,response"
    ? { response: input.response, name: input.name }
    : { response: input.response };
}

/** Whether the request carries a non-empty cookie named `name`. */
function hasCookie(req, name) {
  for (const header of req.headersDistinct?.cookie ?? [])
    for (const pair of header.split(";")) {
      const at = pair.indexOf("=");
      if (
        at > 0 &&
        pair.slice(0, at).trim() === name &&
        pair.slice(at + 1).trim()
      )
        return true;
    }
  return false;
}

/** Only the plugin's challenge cookie of a request, for the engine. */
function challengeCookie(req) {
  for (const header of req.headersDistinct?.cookie ?? [])
    for (const pair of header.split(";")) {
      const at = pair.indexOf("=");
      if (at > 0 && pair.slice(0, at).trim() === PASSKEY_CHALLENGE_COOKIE)
        return pair.trim();
    }
  return null;
}

/**
 * Same-origin posts only (the development sign-in's rule): exactly one
 * Origin, the configured origin, and Sec-Fetch-Site same-origin when the
 * browser sends it.
 */
function assertSameOriginPost(req, origin) {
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

/**
 * Atlas's passkey registration (owner only): the Atlas session with its
 * CSRF token, then the owner flag of the session's engine user, then the
 * plugin's server API for that user. The options answer carries the
 * challenge cookie; the registration answer is Atlas's own summary.
 */
async function passkeyRegistration({ req, res, identity, extras, url }) {
  const engine = extras.engine;
  if (
    typeof identity.authenticateUnsafe !== "function" ||
    typeof engine?.passkeyRegistrationOptions !== "function" ||
    typeof engine?.verifyPasskeyRegistration !== "function"
  )
    throw unavailable();
  assertSameOriginPost(req, identity.origin);
  const sessionToken = managedCookies(req).session;
  if (!sessionToken) throw authenticationRequired();
  const actor = await identity.authenticateUnsafe({
    origin: singleHeader(req, "origin"),
    sessionToken,
    csrfToken: singleHeader(req, "x-csrf-token"),
  });
  const owner = await engine.user(actor.objectId);
  if (owner?.atlasOwner !== true) throw new IdentityError("forbidden");
  if (url.search) throw new IdentityError("invalid-request");
  const raw = await readBody(req, MAX_BODY_BYTES);
  if (url.pathname === PASSKEY_REGISTRATION_OPTIONS_PATH) {
    if (raw.length) throw new IdentityError("invalid-request");
    const answer = await engine.passkeyRegistrationOptions({
      userId: owner.id,
    });
    if (answer.status !== 200) throw new Error("passkey options failed");
    await sendEngineAnswer(req, res, answer, identity.origin);
    return;
  }
  const body = passkeyRegistrationBody(raw);
  const answer = await engine.verifyPasskeyRegistration({
    userId: owner.id,
    challengeCookie: challengeCookie(req),
    body,
  });
  // A challenge that is missing, expired or used, or a WebAuthn answer
  // that does not verify: the person starts again.
  if (answer.status === 400) throw new IdentityError("invalid-request");
  // The check after verification refused it (registration context expired
  // or naming another user, or the server-set subject differs): nothing was
  // stored. A refusal, not a fault.
  if (answer.status === 403) throw new IdentityError("passkey-refused");
  if (answer.status !== 200) throw new Error("passkey registration failed");
  const created = await answer.json();
  const text = JSON.stringify({
    id: created.id,
    name: created.name ?? null,
    createdAt: created.createdAt,
  });
  res.writeHead(200, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
    // The challenge is used: the cookie goes too.
    "Set-Cookie": `${PASSKEY_CHALLENGE_COOKIE}=; Max-Age=0; Path=${PREFIX}; HttpOnly; Secure; SameSite=Lax`,
  });
  res.end(text);
}

/**
 * The engine's sign-ins (DG-397 B2). Their success body names the engine's
 * session token and user record (password: `{redirect, token, user}`;
 * passkey: `{session, user}`, the whole session row); the page needs only
 * the status and the engine's session cookie, which the bridge reads and
 * ends. Atlas answers a fixed `{}` instead. A refusal keeps the engine's
 * error body (IdentityEngineError).
 */
const SIGN_IN_ENDPOINTS = Object.freeze([
  "POST /sign-in/email",
  "POST /passkey/verify-authentication",
]);

/**
 * The engine's answer to the browser: status, type, cookies, no-store. A
 * redirect has no body; a successful sign-in (`signIn`) has the fixed `{}`.
 */
async function sendEngineAnswer(
  req,
  res,
  answer,
  origin,
  { signIn, fixed, requestId } = {},
) {
  // DG-398: the reset endpoints answer only Atlas's own bodies: the fixed
  // `{}`, the limiter's 429, or one 400 for any refused token or password,
  // never the engine's text.
  if (fixed === true) {
    const cookies = answer.headers.getSetCookie?.() ?? [];
    if (answer.status === 200) {
      const text = "{}";
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": text.length,
        "Cache-Control": "no-store",
        ...(cookies.length ? { "Set-Cookie": cookies } : {}),
      });
      res.end(text);
    } else if (answer.status === 429)
      jsonAnswer(
        res,
        429,
        "capacity-exceeded",
        "Too many requests. Try again later.",
        requestId,
      );
    else if (answer.status >= 400 && answer.status < 500)
      jsonAnswer(res, 400, "invalid-request", "Invalid request.", requestId);
    else throw new Error("engine answer refused");
    return;
  }
  const headers = { "Cache-Control": "no-store" };
  const type = answer.headers.get("content-type");
  if (type) headers["Content-Type"] = type;
  const cookies = answer.headers.getSetCookie?.() ?? [];
  if (cookies.length) headers["Set-Cookie"] = cookies;
  const redirected = answer.status >= 300 && answer.status < 400;
  // The engine's redirects (the Google callback) go only to the bridge
  // or Atlas's error answer on this origin, never elsewhere.
  if (redirected) {
    headers.Location = engineRedirect(answer.headers.get("location"), origin);
    if (!headers.Location) throw new Error("engine redirect refused");
  }
  let text = Buffer.from(await answer.arrayBuffer());
  if (redirected) {
    text = Buffer.alloc(0);
    delete headers["Content-Type"];
  } else if (signIn === true && answer.status === 200) {
    text = Buffer.from("{}");
    headers["Content-Type"] = "application/json; charset=utf-8";
  }
  headers["Content-Length"] = text.length;
  res.writeHead(answer.status, headers);
  res.end(req.method === "HEAD" ? undefined : text);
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
 * DG-398: `POST /api/identity/better-auth/invitation/accept`. Same-origin,
 * body `{invitation, password, name?}`. 200 `{email}` (the address to sign
 * in with, the invitation's own) once the engine user, its password account
 * and the Atlas admission exist; 400 `invitation-invalid` for a link that is
 * unknown, used, cancelled or wrong (one answer for all); 409 `conflict`
 * when the address already has an account. The token is never logged.
 */
async function invitationAccept({ req, res, identity, extras, requestId }) {
  assertSameOriginPost(req, identity.origin);
  const input = invitationAcceptBody(await readBody(req, MAX_BODY_BYTES));
  const outcome = await extras.engine.acceptInvitation(input);
  if (outcome?.status === "accepted") {
    const text = JSON.stringify({ email: outcome.email });
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(text),
      "Cache-Control": "no-store",
    });
    res.end(text);
  } else if (outcome?.status === "exists")
    jsonAnswer(
      res,
      409,
      "conflict",
      "This address already has an account. Sign in instead.",
      requestId,
    );
  else
    jsonAnswer(
      res,
      400,
      "invitation-invalid",
      "This invitation link is not valid any more. Ask for a new invitation.",
      requestId,
    );
}

/**
 * The adapter's route mount (contract D1 `routes`): `handle({req,res,
 * identity,requestId})` answers every path under `/api/identity/better-auth/`.
 * `endpoints` is every "METHOD path" it answers other than 404, the set
 * schema/managed-api.v1.json lists (scripts/tests/managed-contract.test.mjs).
 */
export const betterAuthRoutes = Object.freeze({
  prefix: PREFIX,
  endpoints: Object.freeze([
    ...[
      ...new Set([
        ...ENGINE_ENDPOINTS,
        ...GOOGLE_ENDPOINTS,
        ...SSO_ENDPOINTS,
        ...SAML_ENDPOINTS,
      ]),
    ].map((endpoint) => endpoint.replace(" /", ` ${PREFIX}`)),
    `GET ${BRIDGE_PATH}`,
    `GET ${ERROR_PATH}`,
    `GET ${METHODS_PATH}`,
    `POST ${PASSKEY_REGISTRATION_OPTIONS_PATH}`,
    `POST ${PASSKEY_REGISTRATION_PATH}`,
    ...PASSWORD_RESET_ENDPOINTS.map((endpoint) =>
      endpoint.replace(" /", ` ${PREFIX}`),
    ),
    `POST ${INVITATION_ACCEPT_PATH}`,
    // DG-400 S1: SCIM, mounted only with single sign-on and a database
    // adapter with native transactions (the mount's guard).
    ...SCIM_ENDPOINTS.map((endpoint) =>
      endpoint.replace(" /", ` ${SCIM_BASE_PATH}/`),
    ),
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
    // DG-400 S1: everything under the SCIM base belongs to the SCIM adapter
    // (scim.mjs), with its own refusals and error body, before any engine
    // route check (no Origin rule: the identity provider calls server to
    // server). Without single sign-on every SCIM path is 404 with the SCIM
    // error body.
    if (
      url.pathname === SCIM_BASE_PATH ||
      url.pathname.startsWith(`${SCIM_BASE_PATH}/`)
    ) {
      if (
        extras.sso !== true ||
        typeof extras.engine?.scim !== "function" ||
        !(await extras.engine.scim({ req, res }))
      )
        refuseScimNotFound(res);
      return true;
    }
    try {
      if (url.pathname === BRIDGE_PATH && req.method === "GET") {
        // Any other query is refused, after bridge() has ended the engine
        // session the request carries (state undefined fails its check).
        const onlyState = [...url.searchParams.keys()].join(",") === "state";
        // A duplicated managed cookie is ambiguous (400). It is read apart,
        // so the refusal still runs bridge(), which ends the engine session
        // first (DG-397 B2 carry-over NB1): the request then reaches
        // bridge() with no state and no binding token, which it refuses.
        let bindingToken,
          ambiguous = null;
        try {
          bindingToken = managedCookies(req).login;
        } catch (error) {
          ambiguous = error;
        }
        let location;
        try {
          location = await extras.bridge({
            state:
              onlyState && ambiguous === null
                ? url.searchParams.get("state")
                : undefined,
            bindingToken,
            headers: headersOf(req),
          });
        } catch (thrown) {
          // Ending the engine session failed (503) outranks the ambiguity.
          const error =
            ambiguous !== null &&
            !(thrown instanceof IdentityError && thrown.status === 503)
              ? ambiguous
              : thrown;
          // A navigation gets a notice on the start page, the way
          // routes/auth.mjs finishLogin answers one; a fetch keeps JSON.
          if (!isNavigation(req, url.pathname)) throw error;
          res.writeHead(303, {
            Location:
              error?.attemptExpired === true
                ? BRIDGE_REFUSAL_LOCATIONS.expired
                : error === ambiguous ||
                    (error instanceof IdentityError && error.status !== 503)
                  ? BRIDGE_REFUSAL_LOCATIONS.refused
                  : BRIDGE_REFUSAL_LOCATIONS.unavailable,
            "Cache-Control": "no-store",
            "Content-Length": 0,
          });
          res.end();
          return true;
        }
        redirect(req, res, 303, location);
        return true;
      }
      // An engine sign-in that ended in an error redirect (the Google
      // callback's `errorCallbackURL`): back to the start page with one of
      // two fixed fragments, never linked and never the engine's text.
      if (url.pathname === ERROR_PATH && req.method === "GET") {
        res.writeHead(303, {
          Location:
            url.searchParams.get("error") === "account_not_linked"
              ? ERROR_LOCATIONS.methodTaken
              : ERROR_LOCATIONS.refused,
          "Cache-Control": "no-store",
          "Content-Length": 0,
        });
        res.end();
        return true;
      }
      if (url.pathname === METHODS_PATH && req.method === "GET") {
        const text = JSON.stringify({
          google: extras.google === true,
          passkey: true,
          // DG-509 (contract 1.55.0): false when email and password are the
          // owner's alone; the page then words its form for the owner.
          password: extras.password !== false,
          // DG-398: whether the page offers "Forgot password" (a usable
          // system sender; owner decision 2026-11-30).
          passwordReset: extras.engine.passwordReset?.() === true,
          // DG-399: the single sign-on protocol ("oidc" or "saml"), or null
          // without single sign-on. While set, directory groups decide
          // admission, not invitations, and the sign-in page posts exactly
          // this providerId to sign-in/sso. OIDC's normalized config carries
          // no protocol key, so anything but "saml" is OIDC.
          sso:
            extras.sso !== true
              ? null
              : extras.ssoProtocol === "saml"
                ? "saml"
                : "oidc",
        });
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": Buffer.byteLength(text),
          "Cache-Control": "no-store",
        });
        res.end(text);
        return true;
      }
      if (
        req.method === "POST" &&
        (url.pathname === PASSKEY_REGISTRATION_OPTIONS_PATH ||
          url.pathname === PASSKEY_REGISTRATION_PATH)
      ) {
        await passkeyRegistration({ req, res, identity, extras, url });
        return true;
      }
      if (
        url.pathname === INVITATION_ACCEPT_PATH &&
        req.method === "POST" &&
        extras.invitations === true
      ) {
        await invitationAccept({ req, res, identity, extras, requestId });
        return true;
      }
      const endpoint = `${req.method} ${url.pathname.slice(BETTER_AUTH_BASE_PATH.length)}`;
      const reset = PASSWORD_RESET_ENDPOINTS.includes(endpoint);
      // Single sign-on answers its protocol's routes only: OIDC's, or SAML's
      // (DG-399 B1); the other protocol's are 404.
      const saml = extras.sso === true && extras.ssoProtocol === "saml";
      const ssoEndpoints =
        extras.sso !== true ? [] : saml ? SAML_ENDPOINTS : SSO_ENDPOINTS;
      if (
        (!ENGINE_ENDPOINTS.includes(endpoint) &&
          !(extras.google === true && GOOGLE_ENDPOINTS.includes(endpoint)) &&
          !ssoEndpoints.includes(endpoint) &&
          !(reset && extras.engine.passwordReset?.() === true)) ||
        // The service provider metadata of the one provider only: any
        // other provider ID would reach the plugin's provider table.
        (endpoint === SAML_METADATA_ENDPOINT &&
          url.search !== `?providerId=${SAML_PROVIDER_ID}`)
      ) {
        jsonAnswer(res, 404, "not-found", "Resource was not found.", requestId);
        return true;
      }
      const origin = identity.origin;
      // Same-origin posts only. Defence in depth: the engine's own form
      // check compares a forwarded Origin only on a request that carries a
      // cookie and lets an Origin-less POST through; this also refuses that,
      // before the engine sees the request, so a cross-site form cannot sign
      // a browser into another person's engine account (login CSRF).
      // The one exception is the SAML assertion consumer service (DG-399
      // B1): the identity provider's page posts it cross-site by design (the
      // HTTP-POST binding). Its form is checked instead (samlAcsBody), and
      // the engine binds it to this browser's sign-in: the encrypted relay
      // state cookie must match the RelayState, and the response must answer
      // the request ID that sign-in stored (InResponseTo), signed by the
      // configured certificate.
      const acs = saml && endpoint === SAML_ACS_ENDPOINT;
      if (req.method === "POST" && !acs) assertSameOriginPost(req, origin);
      // Each passkey sign-in starts with a challenge row: expired ones go
      // first (at most once a minute), so abandoned ceremonies do not pile up.
      if (endpoint === "GET /passkey/generate-authenticate-options")
        await extras.engine.sweepChallenges?.();
      let body =
        req.method === "POST"
          ? await readBody(req, acs ? SAML_MAX_BODY_BYTES : MAX_BODY_BYTES)
          : undefined;
      if (endpoint === "POST /sign-in/social") body = socialBody(body);
      if (endpoint === "POST /sign-in/sso")
        body = ssoBody(body, saml ? SAML_PROVIDER_ID : SSO_PROVIDER_ID);
      if (acs) {
        body = samlAcsBody(body, singleHeader(req, "content-type"));
        // DG-399 B2: without the relay-state cookie the post did not come
        // back to the browser that started this sign-in; the engine would
        // refuse it anyway, so it never sees the request.
        if (!hasCookie(req, SAML_RELAY_STATE_COOKIE))
          throw new IdentityError("invalid-request");
      }
      if (endpoint === "POST /request-password-reset")
        body = resetRequestBody(body);
      if (endpoint === "POST /reset-password") body = resetBody(body);
      // The canonical configured origin, never the Host header.
      const forwarded = headersOf(req, { clientAddress: true });
      // The identity provider's origin means nothing to the engine (its
      // origin check skips the ACS); the form is Atlas's re-encoding.
      if (acs) {
        forwarded.delete("origin");
        forwarded.set("content-type", "application/x-www-form-urlencoded");
      }
      if (
        endpoint === "POST /sign-in/social" ||
        endpoint === "POST /sign-in/sso" ||
        reset
      )
        forwarded.set("content-type", "application/json");
      // The reset request's floor starts before the engine looks anything up.
      const floor =
        endpoint === "POST /request-password-reset"
          ? delay(PASSWORD_RESET_REQUEST_ANSWER_MS)
          : null;
      let answer;
      try {
        answer = await extras.engine.handle(
          new Request(new URL(url.pathname + url.search, origin), {
            method: req.method,
            headers: forwarded,
            ...(body ? { body } : {}),
          }),
        );
      } finally {
        await floor;
      }
      await sendEngineAnswer(req, res, answer, origin, {
        signIn: SIGN_IN_ENDPOINTS.includes(endpoint),
        fixed: reset,
        requestId,
      });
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
      else if (error?.code === "forbidden")
        jsonAnswer(
          res,
          403,
          error.code,
          "Only the owner account can register a passkey.",
          requestId,
        );
      else if (error?.code === "passkey-refused")
        jsonAnswer(
          res,
          403,
          error.code,
          "The passkey was not added. Try again.",
          requestId,
        );
      else if (error?.code === "invalid-request")
        jsonAnswer(res, 400, error.code, "Invalid request.", requestId);
      else if (error?.code === "request-too-large") {
        res.setHeader?.("Connection", "close");
        jsonAnswer(
          res,
          413,
          error.code,
          "Request body is too large.",
          requestId,
        );
      } else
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

/** The engine's redirect target as a path, when it is the bridge or the error answer. */
function engineRedirect(location, origin) {
  if (typeof location !== "string" || !location) return null;
  let target;
  try {
    target = new URL(location, origin);
  } catch {
    return null;
  }
  if (target.origin !== origin) return null;
  if (target.pathname !== BRIDGE_PATH && target.pathname !== ERROR_PATH)
    return null;
  return target.pathname + target.search;
}

function headersOf(req, { clientAddress = false } = {}) {
  const headers = new Headers();
  for (const name of ["cookie", "content-type", "origin", "user-agent"]) {
    const values = req.headersDistinct?.[name];
    if (values) for (const value of values) headers.append(name, value);
  }
  // The TCP peer, never a header the client sent (see the constant).
  const address = req.socket?.remoteAddress;
  if (clientAddress && typeof address === "string" && address)
    headers.set(ENGINE_CLIENT_ADDRESS_HEADER, address);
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

/**
 * DG-398 (owner decision 2026-11-30): the engine's two messages, the
 * password reset and the address confirmation, as the engine's callbacks
 * call them (`{user, url, token}`). Only the system sender of the mail port
 * `mail()` sends them, in the Atlas design, to the engine user's address
 * (the directory resolves `user.id`). The link is Atlas's sign-in page with
 * the token in its fragment (never the engine's URL). Fire and forget, so
 * the answer and its timing never tell whether the address has a password
 * account; a failure is dropped (the person asks again). The token reaches
 * only the email, never a log. `available()`: whether a message can go.
 */
export function createEngineMessages({ config, mail }) {
  const systemMail = () => {
    const port = mail();
    return port?.triggered?.kind === "system" && canSendMail(port)
      ? port
      : null;
  };
  const deliver = (user, design) => {
    const port = systemMail();
    if (!port || typeof user?.id !== "string" || !objectIdPattern.test(user.id))
      return;
    let message;
    try {
      message = design();
    } catch {
      return;
    }
    sendThroughMail(port, {
      from: { kind: "system" },
      to: { objectId: user.id.toLowerCase() },
      message,
    }).catch(() => {});
  };
  const link = (key, token) =>
    `${config.origin}${SIGN_IN_PAGE_PATH}#${key}=${encodeURIComponent(token)}`;
  return Object.freeze({
    available: () => systemMail() !== null,
    passwordReset: ({ user, token }) =>
      deliver(user, () =>
        passwordResetEmail({
          origin: config.origin,
          link: link("reset", token),
        }),
      ),
    verifyAddress: ({ user, token }) =>
      deliver(user, () =>
        verifyAddressEmail({
          origin: config.origin,
          link: link("verify", token),
        }),
      ),
  });
}

export function createBetterAuthEngine({
  config,
  database,
  load,
  admission,
  breakGlass,
  signOut,
  privateNetworks = "allow",
  ssoNetwork: networkSeams = {},
  scim: scimSeam = null,
} = {}) {
  // At composition, before the server listens: a refused variable stops
  // the start, not the first sign-in.
  assertNoEngineOverrides();
  // DG-521: over OIDC single sign-on the engine's single sign-on requests
  // (isSsoRequest: the sign-in start and everything under /sso/) run with
  // the guarded network (sso-network.mjs): the plugin's discovery, token,
  // keys and user info requests reach only an address the policy allows
  // (ATLAS_PROBE_PRIVATE_NETWORKS, `privateNetworks`), over a connection
  // pinned to it, never redirected. Loopback only for the development
  // harness (its stand-in provider on 127.0.0.1). Every other request
  // (Google's sign-in among them) keeps the plain fetch. `networkSeams`
  // ({resolve, request}) are tests only. SAML fetches nothing.
  const ssoNetwork =
    config?.sso && config.sso.protocol !== "saml"
      ? createSsoNetwork({
          privateNetworks,
          loopback: isDevelopmentIdentityConfig(config),
          resolve: networkSeams.resolve,
          request: networkSeams.request,
        })
      : null;
  // DG-400 S3: whether SCIM is in use, only with the SCIM plugin mounted
  // (single sign-on and native transactions) and a seam that can tell.
  const scimInUse = (scimMount) =>
    scimMount?.mounted === true && typeof scimSeam?.inUse === "function"
      ? scimSeam.inUse
      : null;
  let pending = null;
  // DG-398: the mail port, attached after composition built it (it needs
  // the identity's directory, so it comes later).
  let mail = null;
  const messages = createEngineMessages({ config, mail: () => mail });
  // The challenge sweep runs at most once per CHALLENGE_SWEEP_INTERVAL_MS in
  // this process, not on every ceremony start. A failed sweep is retried by
  // the next ceremony.
  let lastSweep = -Infinity;
  const sweepExpired = async (context) => {
    const now = Date.now();
    if (now - lastSweep < CHALLENGE_SWEEP_INTERVAL_MS) return;
    const previous = lastSweep;
    lastSweep = now;
    try {
      await sweep(context);
    } catch (error) {
      lastSweep = previous;
      throw error;
    }
  };
  // Once closed, the engine never starts again: a request still in flight
  // while the server stops would otherwise open a fresh pool nobody ends.
  let closed = false;
  const engine = () =>
    (pending ??= (async () => {
      if (closed) throw unavailable();
      const { betterAuth } = await (
        load?.betterAuth ?? (() => import("better-auth"))
      )();
      const { passkey } = await (
        load?.passkey ?? (() => import("@better-auth/passkey"))
      )();
      // DG-399: the single sign-on plugin only when it is configured.
      const { sso } = config.sso
        ? await (load?.sso ?? (() => import("@better-auth/sso")))()
        : {};
      // `load.adapter` (tests only): a Better Auth database adapter in place
      // of the pool, so the real engine runs without PostgreSQL.
      let pool = null,
        store = load?.adapter ? await load.adapter() : null;
      if (!store) {
        const pg = await (load?.pg ?? (() => import("pg")))();
        const options = postgresPoolOptions({
          connectionString: database?.connectionString,
          ssl: database?.ssl,
          poolMax: config.poolMax,
        });
        if (!options) throw unavailable();
        pool = new (pg.default ?? pg).Pool({
          ...options,
          // Contract D6: the engine's tables are in schema `auth` only.
          options: "-c search_path=auth",
        });
        // An idle connection the database drops (a restart, a failover, the
        // database stopping first) emits "error" on the pool; without a
        // listener that ends the whole process. The next query reconnects.
        // Pool errors carry infrastructure details: never logged.
        pool.on("error", () => {});
        store = pool;
      }
      // Before the engine starts: it reads these when it starts.
      withoutEngineTelemetry();
      // DG-521: the scoped fetch is in place before the plugin is built.
      if (ssoNetwork) installSsoFetch();
      const pluginSet = {
        passkey,
        sso,
        admission,
        breakGlass,
        signOut,
        messages,
      };
      // DG-400 S1: SCIM only with single sign-on and a token lookup. The
      // engine's adapter is resolved first, from the same options, so the
      // native-transaction guard (createScimMount) decides before the plugin
      // exists: without native transactions the engine is built without it
      // and every SCIM path answers 503 (scim-unavailable, logged once).
      let scimMount = null;
      let auth = null;
      if (config.sso && typeof scimSeam?.lookupToken === "function") {
        const { getAdapter } = await (
          load?.dbAdapter ?? (() => import("better-auth/db/adapter"))
        )();
        scimMount = createScimMount({
          adapter: await getAdapter(
            betterAuthOptions(config, store, pluginSet),
          ),
          lookupToken: scimSeam.lookupToken,
          engineHandle: (request) => auth.handler(request),
          origin: config.origin,
          log: scimSeam.log,
          ...(scimSeam.now ? { now: scimSeam.now } : {}),
          ...(scimSeam.identity ? { identity: scimSeam.identity } : {}),
          ...(scimSeam.projection ? { projection: scimSeam.projection } : {}),
          ...(scimSeam.recordWrite
            ? { recordWrite: scimSeam.recordWrite }
            : {}),
        });
      }
      auth = betterAuth(
        betterAuthOptions(config, store, {
          ...pluginSet,
          scimPlugin: scimMount?.plugin ?? null,
          scimInUse: scimInUse(scimMount),
        }),
      );
      return { auth, pool, scimMount, context: await auth.$context };
    })());
  return Object.freeze({
    /**
     * DG-400 S1: answers a request under the SCIM base through the SCIM
     * mount (true), or false when SCIM is not configured (the route then
     * answers 404). An engine that cannot start is the mount's 503.
     */
    async scim({ req, res }) {
      if (!config.sso || typeof scimSeam?.lookupToken !== "function")
        return false;
      let scimMount;
      try {
        ({ scimMount } = await engine());
      } catch {
        refuseScimUnavailable(res);
        return true;
      }
      return scimMount ? scimMount.handle({ req, res }) : false;
    },
    async handle(request) {
      const { auth, context } = await engine();
      // DG-399: a single sign-on the mapped groups refused for a person
      // Atlas admitted before ends that admission once the engine's
      // transaction (which the refusal rolls back) is over: the next
      // recheck finds no member row and ends the person's sessions and keys.
      const outcome = {};
      const answer = await ssoOutcome.run(outcome, () =>
        ssoNetwork && isSsoRequest(request)
          ? withSsoNetwork(ssoNetwork, () => auth.handler(request))
          : auth.handler(request),
      );
      if (outcome.refusedUserId)
        await context.adapter.deleteMany({
          model: SSO_MEMBER_MODEL,
          where: [{ field: "userId", value: outcome.refusedUserId }],
        });
      return answer;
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
      const { context, scimMount } = await engine();
      const user = await context.internalAdapter.findUserById(id);
      if (!user) return null;
      // DG-399: the single sign-on admission, read only while configured.
      let member = config.sso
        ? await context.adapter.findOne({
            model: SSO_MEMBER_MODEL,
            where: [{ field: "userId", value: user.id }],
          })
        : null;
      // DG-400 S3: while SCIM is in use a decision counts only with an
      // active SCIM user, so a decision an earlier claim wrote admits no one.
      const inUse = scimInUse(scimMount);
      if (member && inUse && (await inUse())) {
        const active = await context.adapter.findOne({
          model: "scimUser",
          where: [
            { field: "userId", value: user.id },
            { field: "active", value: true },
          ],
        });
        if (!active) member = null;
      }
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        atlasOwner: user.atlasOwner === true,
        ssoMember: member
          ? { administrator: member.administrator === true }
          : null,
      };
    },
    /**
     * The plugin's registration options for an engine user an Atlas owner
     * session named (passkeyRegistration): a Response whose Set-Cookie is
     * the challenge cookie. No engine session is read or created.
     */
    async passkeyRegistrationOptions({ userId }) {
      const { auth, context } = await engine();
      await sweepExpired(context);
      return auth.api.generatePasskeyRegistrationOptions({
        query: {
          context: passkeyContexts(config.secret).issue(userId, Date.now()),
        },
        headers: new Headers(),
        asResponse: true,
      });
    },
    /**
     * The plugin's registration check for the same engine user: only the
     * challenge cookie and the server-set subject reach it, and the body is
     * the one passkeyRegistrationBody wrote (never `createSession`).
     */
    async verifyPasskeyRegistration({ userId, challengeCookie, body }) {
      const { auth } = await engine();
      const headers = new Headers({ [PASSKEY_SUBJECT_HEADER]: userId });
      if (challengeCookie) headers.set("cookie", challengeCookie);
      return auth.api.verifyPasskeyRegistration({
        body,
        headers,
        asResponse: true,
      });
    },
    /**
     * Deletes expired WebAuthn challenges (abandoned ceremonies), at most
     * once per CHALLENGE_SWEEP_INTERVAL_MS.
     */
    async sweepChallenges() {
      await sweepExpired((await engine()).context);
    },
    async ready() {
      const { pool } = await engine();
      if (pool) await pool.query('SELECT 1 FROM "auth"."user" LIMIT 0');
      return true;
    },
    /**
     * Test-only: creates the one owner account (email and password). No
     * route reaches it, and the setup wizard (DG-401) does not use it: it
     * writes its Google owner with `createGoogleOwner`
     * (repositories/setup.mjs) inside its completion transaction. Schema
     * 105's `user_one_owner` index refuses a second owner.
     */
    async createOwnerAccount({ email, password, name }) {
      const { context } = await engine();
      const hashed = await context.password.hash(password);
      // The owner claim: the one creation the user hook admits without an
      // email invitation (DG-397 B3).
      const user = await ownerClaim.run(true, () =>
        context.internalAdapter.createUser({
          email,
          name,
          emailVerified: true,
          atlasOwner: true,
        }),
      );
      if (!user) throw unavailable();
      // DG-398: the account hook admits a password account only under a
      // claim.
      await ownerClaim.run(true, () =>
        context.internalAdapter.linkAccount({
          userId: user.id,
          providerId: "credential",
          accountId: user.id,
          password: hashed,
        }),
      );
      return { id: user.id };
    },
    /**
     * DG-398: attaches the mail port (composition, after createMail). The
     * password reset and the engine's address confirmation send through it.
     */
    attachMail(port) {
      mail = port ?? null;
    },
    /**
     * DG-398 (owner decision 2026-11-30): whether "Forgot password" is
     * offered, that is whether the system sender can send one message.
     */
    passwordReset() {
      return messages.available();
    },
    /**
     * DG-398: accepts the email invitation `invitationId` whose link token
     * is `token`, creating the engine user (address verified, owner decision
     * 2026-11-30) and its password account. `{status:"accepted", email}`,
     * `{status:"exists"}` when the address has an engine user, or
     * `{status:"invalid"}` for anything else (unknown, used, cancelled,
     * wrong token, not the invitation form).
     */
    async acceptInvitation({ invitationId, token, password, name }) {
      if (
        config.admissionPolicy !== "invitation" ||
        typeof admission?.lookup !== "function" ||
        typeof token !== "string" ||
        !passwordText(password)
      )
        return { status: "invalid" };
      const tokenHash = invitationTokenHashOf(token);
      const invitation = await admission.lookup({ invitationId, tokenHash });
      if (!invitation) return { status: "invalid" };
      const { context } = await engine();
      if (await context.internalAdapter.findUserByEmail(invitation.email))
        return { status: "exists" };
      const hashed = await context.password.hash(password);
      const id = randomUUID();
      const displayName = name?.trim() || invitation.email.split("@")[0];
      // One engine transaction: the user, the password account and, last,
      // the Atlas admission (which checks the link again under its lock and
      // consumes it). A failed write or a refused admission rolls the
      // engine rows back, and a failed engine write leaves the link usable.
      // Written with the engine's adapter directly, so no engine hook (they
      // refuse every other creation) is involved.
      const refused = new Error("invitation refused");
      const duplicate = new Error("address taken");
      try {
        await context.adapter.transaction(async (trx) => {
          const now = new Date();
          await trx
            .create({
              model: "user",
              data: {
                id,
                email: invitation.email,
                name: displayName,
                emailVerified: true,
                atlasOwner: false,
                createdAt: now,
                updatedAt: now,
              },
              forceAllowId: true,
            })
            .catch((error) => {
              // A racing acceptance of the same address inserted first.
              throw uniqueViolation(error) ? duplicate : error;
            });
          await trx.create({
            model: "account",
            data: {
              userId: id,
              providerId: "credential",
              accountId: id,
              password: hashed,
              createdAt: now,
              updatedAt: now,
            },
          });
          const admitted = await admission.admit({
            id,
            email: invitation.email,
            name: displayName,
            invitationId,
            tokenHash,
          });
          if (admitted !== true) throw refused;
        });
      } catch (error) {
        if (error === refused) return { status: "invalid" };
        if (error === duplicate) return { status: "exists" };
        throw error;
      }
      return { status: "accepted", email: invitation.email };
    },
    async close() {
      closed = true;
      if (!pending) return;
      const started = pending;
      pending = null;
      try {
        await (await started).pool?.end();
      } catch {
        // Never started: nothing to close.
      }
    },
  });
}

// Expired rows of auth.verification: the plugin's abandoned challenges.
// Swept at most once a minute per process (DG-397 B2): every ceremony start
// used to run a DELETE, and the per-address rate limit does not bound the
// total, so many clients meant a DELETE per request. A challenge lives five
// minutes and only expired rows are deleted, so the throttle keeps an
// expired row at most about a minute longer; the table never grows faster
// than ceremonies start.
const CHALLENGE_SWEEP_INTERVAL_MS = 60000;
const sweep = (context) =>
  context.adapter.deleteMany({
    model: "verification",
    where: [{ field: "expiresAt", operator: "lt", value: new Date() }],
  });

/**
 * The passkey plugin's options (`passkey` is the plugin factory). The
 * relying party is the configured origin. A passkey replaces the password,
 * so it must be discoverable (the sign-in options name no credential) and
 * verify the person (`userVerification: "required"`). Registration needs no
 * engine session: Atlas's server names the user in a signed context
 * (passkeyContexts), the resolver admits only the owner, and the check after
 * verification holds the passkey to that user and the server-set subject.
 */
function passkeyPlugin(config, passkey) {
  const contexts = passkeyContexts(config.secret);
  return passkey({
    rpID: new URL(config.origin).hostname,
    rpName: "Atlas",
    origin: config.origin,
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
    registration: {
      requireSession: false,
      async resolveUser({ ctx, context }) {
        const userId = contexts.open(context, Date.now());
        if (!userId) return null;
        const user = await ctx.context.internalAdapter.findUserById(userId);
        if (!user || user.atlasOwner !== true) return null;
        return {
          id: user.id,
          name: user.email,
          displayName: user.name || user.email,
        };
      },
      async afterVerification({ ctx, user, context }) {
        const userId = contexts.open(context, Date.now());
        const subject = ctx.headers?.get?.(PASSKEY_SUBJECT_HEADER);
        // A refusal before anything is stored. The engine's own APIError
        // (the plugin passes it through), so the answer is its 403 and
        // Atlas answers 403 forbidden; any other throw is the plugin's 500,
        // which stays Atlas's 503. The engine is loaded by now: this import
        // reads the module cache, and an Entra deployment never gets here.
        if (!userId || userId !== user.id || subject !== userId) {
          const { APIError } = await import("better-auth");
          throw new APIError("FORBIDDEN", {
            message: "Passkey registration refused.",
          });
        }
        return { userId };
      },
    },
  });
}

// Set only while `createOwnerAccount` creates the owner (tests only; the
// setup wizard, DG-401, writes its owner through repositories/setup.mjs):
// the owner claim of the user hook.
const ownerClaim = new AsyncLocalStorage();

/**
 * DG-398: PostgreSQL's unique_violation (23505), as the engine's adapter
 * passes it on (the driver's error or its cause).
 */
const uniqueViolation = (error) =>
  error?.code === "23505" || error?.cause?.code === "23505";

/** DG-398: an invitation link token's stored form (SHA-256, hex). */
const invitationTokenHashOf = (token) =>
  createHash("sha256").update(token, "utf8").digest("hex");

/** DG-398: two token hashes compared in constant time. */
function sameTokenHash(stored, presented) {
  if (
    typeof stored !== "string" ||
    typeof presented !== "string" ||
    !/^[0-9a-f]{64}$/.test(stored) ||
    !/^[0-9a-f]{64}$/.test(presented)
  )
    return false;
  return timingSafeEqual(
    Buffer.from(stored, "hex"),
    Buffer.from(presented, "hex"),
  );
}
// DG-399: one engine request's single sign-on outcome (`refusedUserId`, an
// admitted person the mapped groups now refuse), read after the engine's
// transaction ends (createBetterAuthEngine `handle`).
const ssoOutcome = new AsyncLocalStorage();

/**
 * DG-399: what the mapped groups decide for one sign-in, from the groups
 * claim (OIDC, a list) or attribute (`saml`: one value or several);
 * anything else is no groups. `administrator`: in an administrator group;
 * `admitted`: in an admission or administrator group. The sign-in
 * (resolveSsoUser) and the setup wizard's test sign-in (setup-probes.mjs)
 * decide with this one function.
 */
export function ssoGroupDecision(sso, claim, { saml = false } = {}) {
  const values = saml && typeof claim === "string" ? [claim] : claim;
  const groups = Array.isArray(values)
    ? values.filter((group) => typeof group === "string")
    : [];
  const administrator = groups.some((group) =>
    sso.administratorGroups.includes(group),
  );
  const admitted =
    administrator ||
    groups.some((group) => sso.admissionGroups.includes(group));
  return { administrator, admitted };
}

/**
 * DG-400 S3: whether the engine user has a SCIM decision that admits them:
 * the admission decision (SSO_MEMBER_MODEL) and an active SCIM user. With
 * SCIM in use only the projection (scim-admission.mjs) writes the decision.
 */
async function scimAdmitted(database, userId) {
  const member = await database.findOne({
    model: SSO_MEMBER_MODEL,
    where: [{ field: "userId", value: userId }],
  });
  if (!member) return false;
  const active = await database.findOne({
    model: "scimUser",
    where: [
      { field: "userId", value: userId },
      { field: "active", value: true },
    ],
  });
  return Boolean(active);
}

/**
 * DG-400 S3: the address the identity provider signed in this sign-in, or
 * "": over OIDC the verified ID token's `email` claim (never the user info
 * answer), over SAML the signed assertion's address.
 */
function signedSsoEmail(input, samlMode) {
  const value = samlMode
    ? input?.providerUser?.email
    : input?.verifiedIdTokenClaims?.email;
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * DG-399: the single sign-on plugin's `resolveUser`, called with the
 * verified ID token's claims inside the engine's sign-in transaction before
 * the engine writes anything. Groups come only from the signed ID token's
 * `groupsClaim` (an array of strings; anything else is no groups).
 *
 * - In no admission or administrator group: refused (`access_denied`,
 *   Atlas's refused notice). A person admitted before loses the admission
 *   after the transaction (ssoOutcome). A new person leaves no engine row.
 * - A known single sign-on account: its member row records the groups'
 *   decision (administrator or not); the engine signs the person in.
 * - A new person whose address an engine user already has (the owner, an
 *   invited Google person): refused as `account_not_linked`, one person one
 *   sign-in method (owner decision 2026-11-21).
 * - A new admitted person: Atlas creates the engine user and its member row
 *   here (the user hook refuses every other creation) and the engine links
 *   the provider account to that user.
 *
 * DG-400 S3: an admitted sign-in records the asserted-email marker when the
 * signed address (signedSsoEmail) equals the engine user's address. While
 * SCIM is in use (`scimInUse()`, from the identity provider's first
 * successful SCIM write on, DG-617) the
 * claim no longer decides and the sign-in writes no decision: only a person
 * with a SCIM decision and an active SCIM user is admitted (scimAdmitted),
 * and a new account whose signed address equals the address of a
 * directory-provisioned engine user without any account (not the owner)
 * links to that user, keeping the directory's name and email (`preserve`);
 * every other new account is refused. The break-glass owner signs in with a
 * password and is not affected.
 */
export function resolveSsoUser(config, clock = Date.now, { scimInUse } = {}) {
  const refuse = (code) => ({ action: "reject", code });
  return async (input, { database }) => {
    const sso = config.sso;
    const samlMode = sso.protocol === "saml";
    // The engine resolves only the configured protocol's provider.
    if ((input?.protocol === "saml") !== samlMode)
      return refuse("access_denied");
    const accountId = input?.accountKey?.accountId;
    if (typeof accountId !== "string" || !accountId)
      return refuse("access_denied");
    const account = await database.findOne({
      model: "account",
      where: [
        {
          field: "providerId",
          value: samlMode ? SAML_PROVIDER_ID : SSO_PROVIDER_ID,
        },
        { field: "accountId", value: accountId },
      ],
    });
    const decidedAt = new Date(clock());
    const signed = signedSsoEmail(input, samlMode);
    const email =
      typeof input?.providerUser?.email === "string"
        ? input.providerUser.email.trim().toLowerCase()
        : "";
    // The marker, for an admitted sign-in whose signed address equals the
    // engine user's stored one.
    const assert = async (user) => {
      if (signed && signed === String(user?.email ?? "").toLowerCase())
        await recordAssertedEmail(database, {
          userId: user.id,
          email: signed,
          source: "sso",
          at: decidedAt,
        });
    };
    if (typeof scimInUse === "function" && (await scimInUse())) {
      if (account) {
        if (!(await scimAdmitted(database, account.userId)))
          return refuse("access_denied");
        await assert(
          await database.findOne({
            model: "user",
            where: [{ field: "id", value: account.userId }],
          }),
        );
        return { action: "continue" };
      }
      if (!email) return refuse("access_denied");
      const provisioned = await database.findOne({
        model: "user",
        where: [{ field: "email", value: email }],
      });
      if (!provisioned) return refuse("access_denied");
      const [other, scimUser] = await Promise.all([
        database.findOne({
          model: "account",
          where: [{ field: "userId", value: provisioned.id }],
        }),
        database.findOne({
          model: "scimUser",
          where: [{ field: "userId", value: provisioned.id }],
        }),
      ]);
      if (
        provisioned.atlasOwner === true ||
        other ||
        !scimUser ||
        signed !== email
      )
        return refuse("account_not_linked");
      if (!(await scimAdmitted(database, provisioned.id)))
        return refuse("access_denied");
      await assert(provisioned);
      return { action: "link", userId: provisioned.id, profile: "preserve" };
    }
    // OIDC: the signed ID token's claim (a list). SAML (B1): the signed
    // assertion's attribute, one value or several.
    const { administrator, admitted } = ssoGroupDecision(
      sso,
      samlMode
        ? input?.providerAttributes?.[sso.groupsClaim]
        : input?.verifiedIdTokenClaims?.[sso.groupsClaim],
      { saml: samlMode },
    );
    if (!admitted) {
      const outcome = ssoOutcome.getStore();
      if (account && outcome) outcome.refusedUserId = account.userId;
      return refuse("access_denied");
    }
    if (account) {
      const member = await database.findOne({
        model: SSO_MEMBER_MODEL,
        where: [{ field: "userId", value: account.userId }],
      });
      if (!member)
        await database.create({
          model: SSO_MEMBER_MODEL,
          data: { userId: account.userId, administrator, decidedAt },
        });
      else if (member.administrator !== administrator)
        await database.update({
          model: SSO_MEMBER_MODEL,
          where: [{ field: "id", value: member.id }],
          update: { administrator, decidedAt },
        });
      await assert(
        await database.findOne({
          model: "user",
          where: [{ field: "id", value: account.userId }],
        }),
      );
      return { action: "continue" };
    }
    if (!email) return refuse("access_denied");
    const taken = await database.findOne({
      model: "user",
      where: [{ field: "email", value: email }],
    });
    if (taken) return refuse("account_not_linked");
    const name =
      typeof input.providerUser.name === "string" &&
      input.providerUser.name.trim()
        ? input.providerUser.name.trim()
        : email;
    const user = await database.create({
      model: "user",
      data: {
        name,
        email,
        emailVerified: false,
        atlasOwner: false,
        createdAt: decidedAt,
        updatedAt: decidedAt,
      },
    });
    await database.create({
      model: SSO_MEMBER_MODEL,
      data: { userId: user.id, administrator, decidedAt },
    });
    await assert(user);
    return { action: "link", userId: user.id, profile: "preserve" };
  };
}

/**
 * DG-398 (owner decision 2026-11-30): the verification hook. A reset token
 * is created only for a person who has a password account (with single
 * sign-on on, only the owner); for anyone else the engine drops it silently
 * and answers the same, and no email goes. Other rows pass.
 */
export function passwordResetGate(config) {
  return async (verification, context) => {
    if (
      typeof verification?.identifier !== "string" ||
      !verification.identifier.startsWith("reset-password:")
    )
      return;
    const adapter = context?.context?.internalAdapter;
    if (!adapter || typeof verification.value !== "string") return false;
    try {
      if (!(await adapter.findCredentialAccount(verification.value)))
        return false;
      if (config.sso) {
        const user = await adapter.findUserById(verification.value);
        if (user?.atlasOwner !== true) return false;
      }
    } catch {
      return false;
    }
  };
}

/**
 * DG-398 carry-over of deliverable A: the password change and the Atlas
 * sign-out are one unit. The engine's reset (`POST /reset-password`) runs one
 * transaction: it consumes the reset token, ends the engine sessions and
 * writes the new password. Consuming the token fires this verification
 * `delete.before` hook inside that transaction, with the token row (its
 * `value` is the person's engine user ID); here Atlas ends every Atlas
 * session of the person (`signOut.endSessions`, its own store transaction).
 * A sign-out that throws aborts the engine transaction, so the token, the
 * engine sessions and the old password stay as they were, and the route
 * answers its plain 503. Should the engine's later writes fail after the
 * sign-out committed, the person is signed out with the old password kept:
 * the safe side. Only the reset path's own reset token counts; an expired
 * one ends nothing (the engine refuses it right after this hook).
 */
export function passwordResetSignOutHook(signOut) {
  return async (verification, context) => {
    if (
      context?.path !== "/reset-password" ||
      typeof verification?.identifier !== "string" ||
      !verification.identifier.startsWith("reset-password:")
    )
      return;
    const expiresAt = new Date(verification.expiresAt).getTime();
    if (!(expiresAt >= Date.now())) return;
    await signOut?.endSessions(verification.value);
  };
}

/**
 * DG-509: whether email and password are off for everyone but the owner
 * (`ATLAS_AUTH_EMAIL_PASSWORD=false`, or the setup wizard's stored choice)
 * on a deployment without single sign-on. With single sign-on nothing
 * changes: the gate below already keeps them to the owner.
 */
export const passwordOffForOthers = (config) =>
  config.emailPassword === false && !config.sso;

/**
 * DG-399: the engine's session hook for the local sign-ins. With single
 * sign-on on, a password or passkey sign-in starts an engine session only
 * for the owner account (the break-glass administrator), and only after
 * `breakGlass.record` wrote its audit record; an audit failure refuses the
 * sign-in. DG-509: the same rule holds for a password sign-in with email
 * and password off for everyone but the owner (passwordOffForOthers); a
 * passkey sign-in is then everyone's as before. Otherwise it changes
 * nothing.
 */
export function localSignInGate(config, breakGlass) {
  return async (session, context) => {
    const method = LOCAL_SIGN_IN_METHODS[context?.path];
    if (!method) return;
    // Without single sign-on only email and password can be the owner's
    // alone (DG-509); a passkey stays everyone's.
    if (!config.sso && !(method === "password" && passwordOffForOthers(config)))
      return;
    const user = await context.context.internalAdapter.findUserById(
      session?.userId,
    );
    if (user?.atlasOwner !== true) return false;
    if (typeof breakGlass?.record !== "function") return false;
    try {
      await breakGlass.record({
        id: user.id,
        name: displayNameOf(user),
        method,
      });
    } catch {
      return false;
    }
  };
}

/**
 * DG-398 (owner decision 2026-11-30, password reset sessions): a completed
 * password reset signs the person out of Atlas in every browser. In one Atlas
 * store transaction it finds the person's subject and ends every Atlas
 * session with the forced sign-out's `sessions.revokeAll` (no loss of
 * eligibility is recorded); personal API keys are left alone. A person Atlas
 * never admitted has no subject and nothing to end.
 */
export function createPasswordResetSignOut({
  store,
  tenantId,
  clock = Date.now,
}) {
  return Object.freeze({
    async endSessions(userId) {
      if (typeof userId !== "string" || !objectIdPattern.test(userId))
        throw unavailable();
      return store.transaction(
        async (tx) => {
          const subject = await tx.subjects.find({
            tenantId,
            objectId: userId.toLowerCase(),
          });
          return subject
            ? tx.sessions.revokeAll({
                subjectId: subject.id,
                now: new Date(clock()),
              })
            : 0;
        },
        { policyMutation: true },
      );
    },
  });
}

/**
 * DG-399: the break-glass audit. In one Atlas store transaction it records
 * the owner as a subject (as the first sign-in would) and appends
 * BREAK_GLASS_AUDIT_ACTION with the sign-in method.
 */
export function createBreakGlassAudit({ store, tenantId }) {
  return Object.freeze({
    async record({ id, name, method }) {
      if (!objectIdPattern.test(id)) throw unavailable();
      await store.transaction(
        async (tx) => {
          const subject = await tx.subjects.upsert({
            tenantId,
            objectId: id.toLowerCase(),
            displayName: name,
            identityProvider: "better-auth",
          });
          await tx.audit.append({
            actorId: subject.id,
            action: BREAK_GLASS_AUDIT_ACTION,
            requestId: randomUUID(),
            resourceId: subject.id,
            details: { method },
          });
        },
        { policyMutation: true },
      );
    },
  });
}

/**
 * DG-399: Atlas's own engine table (SSO_MEMBER_MODEL) as an engine plugin's
 * schema, so every engine adapter knows it. Migration 113 creates it.
 */
function ssoMemberPlugin() {
  return {
    id: "atlas-sso-member",
    schema: {
      [SSO_MEMBER_MODEL]: {
        fields: {
          userId: {
            type: "string",
            required: true,
            unique: true,
            references: { model: "user", field: "id", onDelete: "cascade" },
          },
          administrator: { type: "boolean", required: true },
          decidedAt: { type: "date", required: true },
        },
      },
    },
  };
}

/**
 * DG-400 S1: declares ASSERTED_EMAIL_MODEL to the engine (schema only).
 */
function assertedEmailPlugin() {
  return {
    id: "atlas-asserted-email",
    schema: {
      [ASSERTED_EMAIL_MODEL]: {
        fields: {
          userId: {
            type: "string",
            required: true,
            unique: true,
            references: { model: "user", field: "id", onDelete: "cascade" },
          },
          email: { type: "string", required: true },
          source: { type: "string", required: true },
          assertedAt: { type: "date", required: true },
        },
      },
    },
  };
}

/**
 * DG-399: the single sign-on plugin's options. One provider from the
 * environment (`defaultSSO`, never the plugin's provider table), discovered
 * from `<issuer>/.well-known/openid-configuration`, with PKCE, the
 * authorization code flow and only the openid, email and profile scopes.
 * Atlas trusts no `email_verified` claim and keeps no token.
 *
 * The plugin declares its provider table (`ssoProvider`), which Atlas never
 * creates: the engine's schema check on PostgreSQL refuses to start without
 * it (SCHEMA_MISMATCH, every route 503). Atlas reads only `defaultSSO`, and
 * the routes that would reach that table are disabled (SSO_DISABLED_PATHS)
 * or 404 at the adapter, so the declaration is dropped.
 */
function ssoPlugin(config, sso, clock, resolveUser) {
  const plugin = ssoProtocolPlugin(config, sso, clock, resolveUser);
  const { ssoProvider: _unused, ...schema } = plugin.schema ?? {};
  return { ...plugin, schema };
}

function ssoProtocolPlugin(config, sso, clock, resolveUser) {
  if (config.sso.protocol === "saml")
    return samlPlugin(config, sso, clock, resolveUser);
  const issuer = config.sso.issuer.replace(/\/$/, "");
  return sso({
    defaultSSO: [
      {
        providerId: SSO_PROVIDER_ID,
        domain: new URL(issuer).hostname,
        oidcConfig: {
          issuer: config.sso.issuer,
          clientId: config.sso.clientId,
          clientSecret: config.sso.clientSecret,
          discoveryEndpoint: `${issuer}/.well-known/openid-configuration`,
          pkce: true,
          scopes: ["openid", "email", "profile"],
        },
      },
    ],
    trustEmailVerified: false,
    resolveUser: resolveUser ?? resolveSsoUser(config, clock),
  });
}
/**
 * DG-399 B1: the plugin over SAML. One provider from the environment
 * (`defaultSSO`), service-provider initiated only: the sign-in stores its
 * request ID and the response must answer it (InResponseTo), an unsolicited
 * (IdP-initiated) response is refused, the assertion must be signed by the
 * configured certificate and carry its timestamps, and an assertion ID is
 * used once (auth.verification). Atlas signs no request (its metadata names
 * no key), asks for no encryption and offers no single logout. Without
 * relay state an error lands on Atlas's error answer.
 */
function samlPlugin(
  config,
  sso,
  clock,
  resolveUser = resolveSsoUser(config, clock),
) {
  const entityId = samlEntityId(config.origin);
  return sso({
    defaultSSO: [
      {
        providerId: SAML_PROVIDER_ID,
        domain: new URL(config.sso.entryPoint).hostname,
        samlConfig: {
          issuer: entityId,
          entryPoint: config.sso.entryPoint,
          cert: config.sso.idpCert,
          callbackUrl: `${config.origin}${ERROR_PATH}`,
          audience: entityId,
          wantAssertionsSigned: true,
          authnRequestsSigned: false,
          idpMetadata: { entityID: config.sso.idpEntityId },
          spMetadata: {},
        },
      },
    ],
    saml: {
      enableInResponseToValidation: true,
      allowIdpInitiated: false,
      requireTimestamps: true,
    },
    trustEmailVerified: false,
    resolveUser,
  });
}
/**
 * DG-399 D3 (owner decision 2026-12-01, Q6): the setup wizard's SAML test
 * sign-in is validated by a probe instance of the sign-in engine, never by a
 * second SAML validator. `draft` is a SAML single sign-on setting in the
 * shape identity-config.mjs validates (`protocol: "saml"`, `entryPoint`,
 * `idpCert`, `idpEntityId`, the group lists and `groupsClaim`); `origin` is
 * Atlas's public origin, so the request names the same entity ID and
 * assertion consumer service a real sign-in does.
 *
 * Each step runs a fresh Better Auth instance on the in-memory adapter with
 * only this one provider, through the very plugin options production uses
 * (samlPlugin: InResponseTo checked, unsolicited answers refused, the
 * assertion signed by the configured certificate, timestamps required, an
 * assertion ID used once). Its `resolveUser` records the identity the
 * engine verified and always rejects, so the probe never creates an engine
 * user, account or session, and nothing reaches Atlas's database.
 *
 * `begin()` answers `{ authorizationUrl, relayState, held }`. `held` is the
 * probe engine's whole state between the two steps (its own random secret,
 * its encrypted relay-state cookie and its verification rows, which hold the
 * request ID an answer must name); the caller seals it, so the provider's
 * answer may land on any replica. `complete({ held, body })` takes the form
 * samlAcsBody re-encoded and answers `{ verified: { issuer, subject, email,
 * name, decision } }` or `{ refused: code, unknownRequest? }`, the
 * engine's reason (`unknownRequest` when the answer names no request this
 * probe sent: InResponseTo).
 */
export function createSsoProbe({ origin, draft, load } = {}) {
  if (draft?.protocol !== "saml")
    throw new TypeError("createSsoProbe takes a SAML single sign-on draft.");
  const config = Object.freeze({ origin, sso: draft });
  const revive = (row) => ({
    ...row,
    expiresAt: new Date(row.expiresAt),
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
  });
  async function engineWith({ secret, verification = [] }) {
    const [{ betterAuth }, { memoryAdapter }, { sso }] = await Promise.all([
      (load?.betterAuth ?? (() => import("better-auth")))(),
      (load?.memory ?? (() => import("better-auth/adapters/memory")))(),
      (load?.sso ?? (() => import("@better-auth/sso")))(),
    ]);
    const db = {
      user: [],
      session: [],
      account: [],
      verification: verification.map(revive),
    };
    const seen = { verified: null };
    // Records what the engine verified, then refuses: no engine row.
    const resolveUser = async (input) => {
      const attributes = input?.providerAttributes ?? {};
      seen.verified = {
        issuer: input?.accountKey?.issuer ?? "",
        subject: input?.accountKey?.accountId ?? "",
        email: input?.providerUser?.email ?? "",
        name: input?.providerUser?.name ?? "",
        decision: ssoGroupDecision(draft, attributes[draft.groupsClaim], {
          saml: true,
        }),
      };
      return { action: "reject", code: "access_denied" };
    };
    withoutEngineTelemetry();
    const auth = betterAuth({
      appName: "Atlas",
      baseURL: origin,
      basePath: BETTER_AUTH_BASE_PATH,
      secret,
      database: memoryAdapter(db),
      emailAndPassword: { enabled: false },
      trustedOrigins: [origin],
      telemetry: { enabled: false },
      logger: { disabled: true },
      rateLimit: { enabled: false },
      account: {
        accountLinking: { enabled: false },
        storeStateStrategy: "cookie",
      },
      // Belt and braces: the probe never creates anyone.
      databaseHooks: {
        user: { create: { before: async () => false } },
        session: { create: { before: async () => false } },
      },
      plugins: [ssoPlugin(config, sso, Date.now, resolveUser)],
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
    });
    return { auth, db, seen };
  }
  return Object.freeze({
    async begin() {
      const secret = randomBytes(32).toString("base64url");
      const { auth, db } = await engineWith({ secret });
      const answer = await auth.handler(
        new Request(`${origin}${PREFIX}sign-in/sso`, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({
            providerId: SAML_PROVIDER_ID,
            callbackURL: "/setup",
            errorCallbackURL: "/setup",
          }),
        }),
      );
      if (answer.status !== 200) throw unavailable();
      const { url } = await answer.json();
      const relayCookie = answer.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .find((pair) => pair.startsWith(`${SAML_RELAY_STATE_COOKIE}=`));
      const relayState = new URL(url).searchParams.get("RelayState");
      if (!relayCookie || !relayState || !SAML_RELAY_STATE.test(relayState))
        throw unavailable();
      return {
        authorizationUrl: url,
        relayState,
        held: {
          secret,
          relayCookie,
          verification: JSON.parse(JSON.stringify(db.verification)),
        },
      };
    },
    async complete({ held, body }) {
      const { auth, seen } = await engineWith({
        secret: held.secret,
        verification: held.verification,
      });
      const answer = await auth.handler(
        new Request(`${origin}${SAML_ACS_PATH}`, {
          method: "POST",
          headers: {
            cookie: held.relayCookie,
            "content-type": "application/x-www-form-urlencoded",
          },
          body,
        }),
      );
      if (seen.verified) return { verified: seen.verified };
      const location = answer.headers.get("location");
      const query = location ? new URL(location, origin).searchParams : null;
      const reason = query?.get("error");
      const refused =
        reason && /^[a-z_]{1,64}$/.test(reason)
          ? reason
          : "invalid_saml_response";
      // The engine names an answer to no request it sent only in words.
      return query?.get("error_description") === "Unknown or expired request ID"
        ? { refused, unknownRequest: true }
        : { refused };
    },
  });
}

// The engine's OAuth callback route as its endpoint context names it
// (`path`, with the provider in `params.id`), relative to the base path.
const ENGINE_CALLBACK_ROUTE = "/callback/:id";

/**
 * DG-397 B3 (owner decision 2026-11-30): the engine's `user.create.before`
 * hook, present whether or not Google is configured. The engine creates a
 * user only for
 *  - the owner claim (`createOwnerAccount`, outside any endpoint), and only
 *    the owner (`atlasOwner`, which no request can set: `input: false`), or
 *  - a Google sign-in (the one social provider; email sign-up is disabled)
 *    whose address Google marks verified and that matches an open email
 *    invitation, case-insensitively; `admission.admit` consumes it.
 * Anything else returns false before any engine row is written: the engine
 * answers "unable to create user", its error redirect, which Atlas turns
 * into `/#signin-refused`. A failing admission refuses too (fails closed).
 *
 * The admitted user's ID is chosen here and given to the engine (it keeps a
 * hook's `id`), so the admission records the subject invitation for the
 * subject the engine user becomes. The two writes are separate
 * transactions (the engine's pool and Atlas's store): the admission commits
 * first. If the engine's insert then fails, the consumed invitation and an
 * invited subject remain for an ID no engine user has; nobody can sign in as
 * it, and the administrator invites the address again.
 */
export function engineUserCreation(config, admission) {
  return async (user, context) => {
    if (ownerClaim.getStore() === true) return user?.atlasOwner === true;
    if (user?.atlasOwner === true) return false;
    // DG-400 S1: the SCIM plugin creates the engine user of a person the
    // directory provisions, on its create route, only inside a request the
    // SCIM adapter verified (its token ID in scimRequestContext) and only
    // with single sign-on. The Atlas subject comes at the first sign-in.
    if (context?.path === SCIM_USERS_ROUTE)
      return (
        !!config.sso &&
        typeof scimRequestContext.getStore()?.tokenId === "string"
      );
    if (!config.google || typeof admission?.admit !== "function") return false;
    // Only the engine's Google callback creates anyone else. The engine's
    // hook context names the route pattern and its parameter, not the URL.
    if (
      context?.path !== ENGINE_CALLBACK_ROUTE ||
      context?.params?.id !== "google"
    )
      return false;
    if (user.emailVerified !== true || typeof user.email !== "string")
      return false;
    const id = randomUUID();
    let admitted = false;
    try {
      admitted =
        (await admission.admit({
          id,
          email: user.email,
          name: displayNameOf(user),
        })) === true;
    } catch {
      admitted = false;
    }
    return admitted ? { data: { ...user, id } } : false;
  };
}

/**
 * DG-397 B3: the admission the user hook asks. In one Atlas store
 * transaction it locks the open email invitation of the address, records
 * the person (`identity_provider` better-auth, object ID = the engine user's
 * ID), records the DG-130 subject invitation by the inviting administrator,
 * consumes the email invitation and audits `admin.email-invitation.accept`
 * (actor: the inviter). False when no open invitation matches. When the
 * recorded subject cannot be locked it throws, so the transaction rolls back
 * the subject row and the hook refuses.
 */
export function createEmailInvitationAdmission({ store, tenantId }) {
  return Object.freeze({
    /**
     * DG-398: the open invitation `invitationId` when `tokenHash` matches
     * its stored hash (constant time): `{id, email}`, else null. An
     * invitation stored before schema 116 has no hash and never matches.
     */
    async lookup({ invitationId, tokenHash }) {
      if (
        typeof invitationId !== "string" ||
        !objectIdPattern.test(invitationId)
      )
        return null;
      const found = await store.read((tx) =>
        tx.administration.openEmailInvitation({ tenantId, id: invitationId }),
      );
      return found && sameTokenHash(found.tokenHash, tokenHash)
        ? { id: found.id, email: found.email }
        : null;
    },
    async admit({ id, email, name, invitationId, tokenHash }) {
      const address = normaliseInvitationEmail(email);
      if (address === null || !objectIdPattern.test(id)) return false;
      return store.transaction(
        async (tx) => {
          const invitation = await tx.administration.lockOpenEmailInvitation({
            tenantId,
            email: address,
          });
          if (!invitation) return false;
          // DG-398: a link acceptance admits only through that invitation
          // and its token, checked again under the lock.
          if (
            invitationId !== undefined &&
            (invitation.id !== invitationId ||
              !sameTokenHash(invitation.tokenHash, tokenHash))
          )
            return false;
          const subject = await tx.subjects.upsert({
            tenantId,
            objectId: id,
            displayName: name,
            identityProvider: "better-auth",
          });
          const locked = await tx.administration.lock({
            tenantId,
            id: subject.id,
          });
          // The subject row is already written: throw so the transaction
          // rolls back and the refusal leaves no Atlas record behind.
          if (!locked) throw new StoreError("conflict");
          const { version } = await tx.administration.invite({
            tenantId,
            id: subject.id,
            expectedVersion: locked.adminVersion,
            invitedBy: invitation.invitedBy,
          });
          await tx.administration.consumeEmailInvitation({
            tenantId,
            id: invitation.id,
            consumedBy: subject.id,
          });
          await tx.audit.append({
            actorId: invitation.invitedBy,
            action: "admin.email-invitation.accept",
            requestId: randomUUID(),
            resourceId: subject.id,
            resourceVersion: version,
            details: { invitationId: invitation.id },
          });
          return true;
        },
        { policyMutation: true },
      );
    },
  });
}

/**
 * The engine options; exported so a DB test can compare its migrations.
 * `passkey` is the passkey plugin's factory (`@better-auth/passkey`);
 * `admission` the email invitation admission (`createEmailInvitationAdmission`).
 */
export function betterAuthOptions(
  config,
  database,
  {
    passkey,
    sso,
    admission,
    breakGlass,
    signOut,
    messages,
    clock = Date.now,
    scimPlugin = null,
    scimInUse = null,
  } = {},
) {
  if (typeof passkey !== "function")
    throw new TypeError("betterAuthOptions needs the passkey plugin.");
  if (config.sso && typeof sso !== "function")
    throw new TypeError("betterAuthOptions needs the single sign-on plugin.");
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
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
      // DG-398 (owner decision 2026-11-30): the self-service reset. The link
      // works once, for 30 minutes; a reset ends the person's engine
      // sessions and (owner decision 2026-11-30, password reset sessions)
      // every Atlas session. The Atlas sign-out runs inside the engine's
      // reset transaction (the verification `delete.before` hook below,
      // passwordResetSignOutHook), so a failed sign-out rolls the new
      // password back. Personal API keys keep working. The message goes
      // through the mail port (fire and forget, so the answer is the same
      // whether or not it was sent).
      resetPasswordTokenExpiresIn: PASSWORD_RESET_TTL_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async (data) => {
        // DG-509: with email and password off for everyone but the owner,
        // only the owner gets a reset link. The answer is the same either
        // way (the engine's), so it tells no one who the owner is.
        if (passwordOffForOthers(config) && data?.user?.atlasOwner !== true)
          return;
        messages?.passwordReset(data);
      },
    },
    // DG-398 (owner decision 2026-11-30): accepting an invitation marks the
    // address verified, so no flow asks for a confirmation; if the engine
    // ever sends one it goes through the mail port and the Atlas design.
    // Atlas forwards no verification route (the allowlist).
    emailVerification: {
      sendOnSignUp: false,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      sendVerificationEmail: async (data) => {
        messages?.verifyAddress(data);
      },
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
    // DG-399: the identity provider's origin, so the plugin may fetch its
    // discovery document, token, keys and user info (loopback and private
    // hosts need it). Atlas's own checks (same-origin posts, the redirect
    // allowlist) never read this list.
    // Over SAML (B1) the engine fetches nothing: the public origin is the
    // only trusted origin, so every redirect the plugin computes from relay
    // state or configuration stays on Atlas (and Atlas's redirect allowlist
    // keeps only the bridge and the error answer anyway).
    trustedOrigins:
      config.sso && config.sso.protocol !== "saml"
        ? [config.origin, new URL(config.sso.issuer).origin]
        : [config.origin],
    telemetry: { enabled: false },
    // One person, one sign-in method (owner decision 2026-11-21): a Google
    // sign-in never joins an existing engine user; it is refused instead.
    // The engine updates an account row only for a password reset (the
    // runtime's one UPDATE on auth.account is password and updatedAt, DG-398;
    // on auth.user a user's emailVerified and updatedAt,
    // infra/azure/sql/20-runtime-grants.sql) and keeps no Google token
    // (`databaseHooks`).
    account: {
      accountLinking: { enabled: false },
      updateAccountOnSignIn: false,
      // The OAuth state lives in an encrypted cookie under the base path,
      // never in auth.verification. That table holds the passkey plugin's
      // WebAuthn challenges, (DG-398) the password reset tokens and, over
      // SAML (DG-399 B1), the request IDs a sign-in waits for and the
      // assertion IDs already used (the runtime may select, insert and
      // delete its rows,
      // infra/azure/sql/20-runtime-grants.sql).
      storeStateStrategy: "cookie",
    },
    ...(config.google
      ? {
          socialProviders: {
            google: {
              clientId: config.google.clientId,
              clientSecret: config.google.clientSecret,
              redirectURI: `${config.origin}${GOOGLE_CALLBACK_PATH}`,
            },
          },
        }
      : {}),
    databaseHooks: {
      user: { create: { before: engineUserCreation(config, admission) } },
      session: { create: { before: localSignInGate(config, breakGlass) } },
      account: {
        create: {
          // DG-398: a password account only for the owner (an accepted
          // invitation writes its own through the adapter, no hook); never
          // by a reset for a Google or single sign-on
          // person (the engine would otherwise create one). Atlas calls no
          // Google or identity provider API: the tokens are never stored.
          before: async (account) => {
            if (
              account?.providerId === "credential" &&
              ownerClaim.getStore() !== true
            )
              return false;
            return {
              data: {
                ...account,
                accessToken: null,
                refreshToken: null,
                idToken: null,
                accessTokenExpiresAt: null,
                refreshTokenExpiresAt: null,
              },
            };
          },
        },
      },
      verification: {
        create: { before: passwordResetGate(config) },
        delete: { before: passwordResetSignOutHook(signOut) },
      },
    },
    // An engine error redirect lands on Atlas's own plain answer.
    onAPIError: { errorURL: `${config.origin}${ERROR_PATH}` },
    // The engine's own limiter, on in every environment, per client address:
    // Atlas passes the TCP peer in ENGINE_CLIENT_ADDRESS_HEADER (carry-over
    // of deliverable A: without it every client shared one bucket per path,
    // so anyone could keep the owner's sign-in throttled). That holds only
    // without a proxy: behind the edition compose proxy or the Azure ingress
    // the peer is the proxy and all clients share its one bucket.
    rateLimit: {
      enabled: true,
      storage: "memory",
      customRules: {
        "/passkey/generate-authenticate-options": PASSKEY_RATE_LIMIT,
        "/passkey/verify-authentication": PASSKEY_RATE_LIMIT,
        ...PASSWORD_RESET_RATE_LIMIT,
        // DG-400 S1: SCIM has its own per-replica limit in the SCIM adapter
        // (1200 a minute); the per-address sign-in limit never applies.
        ...(scimPlugin ? { "/scim/v2/**": false } : {}),
      },
    },
    plugins: [
      passkeyPlugin(config, passkey),
      ...(config.sso
        ? [
            // DG-400 S3: while SCIM is in use the groups decide, not the
            // claim; only with the SCIM plugin mounted.
            ssoPlugin(
              config,
              sso,
              clock,
              resolveSsoUser(
                config,
                clock,
                scimPlugin && scimInUse ? { scimInUse } : {},
              ),
            ),
            ssoMemberPlugin(),
            assertedEmailPlugin(),
          ]
        : []),
      // DG-400 S1: only when the SCIM mount built it (single sign-on, native
      // transactions).
      ...(scimPlugin ? [scimPlugin] : []),
    ],
    disabledPaths: [
      ...PASSKEY_DISABLED_PATHS,
      ...(config.sso ? SSO_DISABLED_PATHS : []),
    ],
    advanced: {
      ipAddress: { ipAddressHeaders: [ENGINE_CLIENT_ADDRESS_HEADER] },
      database: { generateId: "uuid" },
      useSecureCookies: true,
      cookiePrefix: "atlas-engine",
      defaultCookieAttributes: {
        path: PREFIX,
        sameSite: "lax",
        httpOnly: true,
        secure: true,
      },
      // DG-399 B1: the SAML sign-in's encrypted relay state rides a cookie
      // that must come back on the identity provider's cross-site POST to
      // the ACS, which a Lax cookie does not. Only this cookie, only over
      // SAML; still Secure, HttpOnly, under the base path, ten minutes, and
      // useless without the identity provider's signed answer to this
      // sign-in's request ID.
      ...(config.sso?.protocol === "saml"
        ? { cookies: { relay_state: { attributes: { sameSite: "none" } } } }
        : {}),
    },
  };
}

/**
 * DG-400: the engine's SCIM seam (`createBetterAuthEngine`'s `scim`), or
 * null without single sign-on. S1: the token lookup over the Atlas store
 * (schema public) and the SCIM log; S2: the deactivation hook with the
 * composition's credential revocation registry; S3: whether SCIM is in use
 * and the groups' admission projection; DG-617: the record of the first
 * successful SCIM write, from which SCIM is in use. The adapter and the development
 * engine (`scripts/dev-managed.mjs`) both build it here, so the two cannot
 * drift apart.
 */
export function createBetterAuthScimSeam({
  config,
  store,
  clock = Date.now,
  log,
  credentialRevocations,
}) {
  if (!config?.sso) return null;
  const use = createScimUse({
    store,
    tenantId: config.tenantId,
    clock: () => new Date(clock()),
  });
  return {
    lookupToken: createProvisioningTokenLookup({
      store,
      tenantId: config.tenantId,
      clock,
    }),
    log,
    now: clock,
    identity: createScimIdentityHooks({
      store,
      tenantId: config.tenantId,
      clock,
      credentialRevocations,
      ssoProviderId:
        config.sso.protocol === "saml" ? SAML_PROVIDER_ID : SSO_PROVIDER_ID,
    }),
    // S3: the groups decide admission while SCIM is in use; DG-617: in use
    // from the first successful SCIM write, which the mount records.
    inUse: use.inUse,
    recordWrite: use.recordWrite,
    projection: createScimAdmissionProjection({
      sso: config.sso,
      store,
      tenantId: config.tenantId,
      clock,
      log,
    }),
  };
}

/**
 * `createBetterAuthIdentity({config,store,clock,readinessCacheMs,logger,
 * engine?,database?,engineFactory?,privateNetworks?})`: the adapter assembled
 * with the shared session layer. `privateNetworks` (DG-521) is
 * ATLAS_PROBE_PRIVATE_NETWORKS for the engine's single sign-on network. `engineFactory` is for tests only (default
 * `createBetterAuthEngine`): it receives the engine options this function
 * builds, so a test can give the engine an in-memory database and still
 * exercise the default wiring. Composition never passes it, and nothing
 * reads it from the environment.
 */
export function createBetterAuthIdentity({
  config,
  store,
  clock = Date.now,
  readinessCacheMs = 10000,
  logger,
  engine,
  database,
  engineFactory = createBetterAuthEngine,
  privateNetworks = "allow",
  scimLog,
  credentialRevocations,
}) {
  const used =
    engine ??
    engineFactory({
      config,
      database,
      // DG-521: ATLAS_PROBE_PRIVATE_NETWORKS, for the single sign-on network.
      privateNetworks,
      admission: createEmailInvitationAdmission({
        store,
        tenantId: config.tenantId,
      }),
      breakGlass: createBreakGlassAudit({ store, tenantId: config.tenantId }),
      signOut: createPasswordResetSignOut({
        store,
        tenantId: config.tenantId,
        clock,
      }),
      // DG-400 S1: SCIM's token lookup (the Atlas store, schema public) and
      // its log, only with single sign-on. S2: the deactivation hook, with
      // the composition's credential revocation registry.
      ...(config.sso
        ? {
            scim: createBetterAuthScimSeam({
              config,
              store,
              clock,
              log: scimLog,
              credentialRevocations,
            }),
          }
        : {}),
    });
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
    // DG-398: composition attaches the mail port once it exists.
    attachMail: (port) => used.attachMail?.(port),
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
