import { X509Certificate } from "node:crypto";
import { IdentityError } from "./identity-errors.mjs";

export const objectIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validated = new WeakSet();
// DG-521: the Better Auth settings validateDevelopmentBetterAuthIdentityConfig
// passed (the development harness and tests only). Only these may reach a
// loopback single sign-on issuer (isDevelopmentIdentityConfig).
const developmentValidated = new WeakSet();
// G-REVOCATION (decided 2026-10-03): eligibility is re-checked at least every
// 15 minutes; a directory outage after that gives at most one further hour of
// read-only access. These are both the defaults and the hard maxima; a
// deployment may only configure stricter (smaller) values.
export const REVOCATION_LIMITS = Object.freeze({
  recheckWindowMs: 900000,
  outageGraceMs: 3600000,
});
// Owner decision 2026-10-11: a browser session works on its last successful
// directory check for up to 10 minutes before asking again (`reuseMs`, the
// default and maximum; 0 asks on every request). The reused evidence lasts
// `marginMs` longer, so a request that starts just inside it keeps valid
// evidence until it commits, and never beyond the re-check window.
export const SESSION_EVIDENCE_REUSE = Object.freeze({
  reuseMs: 600000,
  marginMs: 60000,
});
const integer = (value, max) =>
  Number.isSafeInteger(value) && value > 0 && value <= max;
// Hosts a development origin may name (URL.hostname spelling).
const LOOPBACK_ORIGIN_HOSTS = Object.freeze([
  "localhost",
  "127.0.0.1",
  "[::1]",
]);

// This module reads no ambient environment (docs/managed-identity.md) and has no
// generic tenant, test issuer, or simulated identity switch.
export function validateIdentityConfig(input) {
  return validate(input, false);
}

/**
 * The development identity provider's validation (server/managed/dev-identity.mjs,
 * loaded only by scripts/dev-managed.mjs and never staged into the runtime image).
 * The rules are identical except for the public origin: it must be a loopback host
 * (localhost, 127.0.0.1 or [::1]) and may use plain http, so the harness can serve
 * http://localhost:6181. Like the rest of this module it reads no environment: the
 * provider, its only caller, refuses NODE_ENV=production itself (when it loads, when
 * it is created and when the composition creates its identity). Nothing in the
 * production composition calls it; scripts/tests/managed-dev-identity.test.mjs checks
 * that only the development provider references it.
 */
export function validateDevelopmentIdentityConfig(input) {
  return validate(input, true);
}

function validate(input, development) {
  try {
    if (
      !input ||
      !objectIdPattern.test(input.tenantId) ||
      !objectIdPattern.test(input.clientId)
    )
      throw 0;
    const origin = new URL(input.origin);
    const callback = new URL(input.callbackUrl);
    const schemeAllowed = development
      ? ["http:", "https:"].includes(origin.protocol) &&
        LOOPBACK_ORIGIN_HOSTS.includes(origin.hostname)
      : origin.protocol === "https:";
    if (
      !schemeAllowed ||
      origin.origin !== input.origin ||
      origin.username ||
      origin.password ||
      callback.origin !== origin.origin ||
      callback.username ||
      callback.password ||
      callback.search ||
      callback.hash ||
      callback.pathname !== "/api/auth/callback"
    )
      throw 0;
    if (
      typeof input.clientSecret !== "string" ||
      !input.clientSecret.trim() ||
      input.clientSecret.length > 8192
    )
      throw 0;
    if (
      !Array.isArray(input.eligibilityGroupIds) ||
      !input.eligibilityGroupIds.length ||
      input.eligibilityGroupIds.length > 100 ||
      input.eligibilityGroupIds.some(
        (id) => typeof id !== "string" || !objectIdPattern.test(id),
      )
    )
      throw 0;
    if (
      !["direct", "transitive"].includes(input.membershipMode) ||
      !objectIdPattern.test(input.readinessObjectId)
    )
      throw 0;
    // How Atlas reads Microsoft Graph (owner decision 2026-10-11, see
    // docs/managed-identity.md): `application` with its own application
    // permission (User.Read.All), or `delegated` with each signed-in person's
    // own User.Read (plus User.ReadBasic.All for search). Absent means
    // `application`; any explicit value is checked.
    const directoryAccess = input.directoryAccess ?? "application";
    if (!["application", "delegated"].includes(directoryAccess)) throw 0;
    for (const [name, max] of Object.entries({
      absoluteSessionMs: 604800000,
      idleSessionMs: 604800000,
      evidenceMaxAgeMs: 300000,
      attemptTtlMs: 900000,
      networkTimeoutMs: 30000,
      maxGraphPages: 100,
      maxGraphResults: 100000,
      maxGraphResponseBytes: 10485760,
    }))
      if (!integer(input[name], max)) throw 0;
    if (input.idleSessionMs > input.absoluteSessionMs) throw 0;
    // Absent means the decided value; any explicit value (even null) is checked.
    const recheckWindowMs =
      input.recheckWindowMs === undefined
        ? REVOCATION_LIMITS.recheckWindowMs
        : input.recheckWindowMs;
    const outageGraceMs =
      input.outageGraceMs === undefined
        ? REVOCATION_LIMITS.outageGraceMs
        : input.outageGraceMs;
    const sessionEvidenceReuseMs =
      input.sessionEvidenceReuseMs === undefined
        ? SESSION_EVIDENCE_REUSE.reuseMs
        : input.sessionEvidenceReuseMs;
    if (
      !Number.isSafeInteger(sessionEvidenceReuseMs) ||
      sessionEvidenceReuseMs < 0 ||
      sessionEvidenceReuseMs > SESSION_EVIDENCE_REUSE.reuseMs ||
      !integer(recheckWindowMs, REVOCATION_LIMITS.recheckWindowMs) ||
      !Number.isSafeInteger(outageGraceMs) ||
      outageGraceMs < 0 ||
      outageGraceMs > REVOCATION_LIMITS.outageGraceMs ||
      // A live check's evidence must never outlive the re-check window.
      input.evidenceMaxAgeMs > recheckWindowMs
    )
      throw 0;
    // Principal search (people pickers). `enabled` turns on people search;
    // a declared `groupReadPermission` additionally turns on group search
    // and group inspection (only together with `enabled`). Configuration
    // declares a capability; it never proves corporate consent.
    const search = input.search ?? {
      enabled: false,
      groupReadPermission: null,
    };
    if (
      !search ||
      Object.getPrototypeOf(search) !== Object.prototype ||
      Object.keys(search).some(
        (k) =>
          ![
            "enabled",
            "groupReadPermission",
            "queryCodepoints",
            "queryBytes",
            "defaultLimit",
            "maxLimit",
            "maxCandidatePages",
            "maxCandidates",
            "maxUserInspections",
            "concurrency",
            "maxAggregateBytes",
          ].includes(k),
      ) ||
      typeof search.enabled !== "boolean" ||
      ![null, "Group.ReadBasic.All", "GroupMember.Read.All"].includes(
        search.groupReadPermission ?? null,
      )
    )
      throw 0;
    const searchConfig = {
      enabled: search.enabled,
      groupReadPermission: search.groupReadPermission ?? null,
    };
    for (const [k, max] of Object.entries({
      queryCodepoints: 128,
      queryBytes: 512,
      defaultLimit: 20,
      maxLimit: 100,
      maxCandidatePages: 2,
      maxCandidates: 100,
      maxUserInspections: 100,
      concurrency: 4,
      maxAggregateBytes: 16777216,
    })) {
      const value = search[k] ?? max;
      if (!integer(value, max)) throw 0;
      searchConfig[k] = value;
    }
    if (searchConfig.defaultLimit > searchConfig.maxLimit) throw 0;
    // Delegated access reads only basic profiles of other people: it cannot
    // read groups, so group search and group inspection stay off.
    if (
      directoryAccess === "delegated" &&
      searchConfig.groupReadPermission !== null
    )
      throw 0;
    const config = Object.freeze({
      ...input,
      directoryAccess,
      recheckWindowMs,
      outageGraceMs,
      sessionEvidenceReuseMs,
      search: Object.freeze(searchConfig),
      tenantId: input.tenantId.toLowerCase(),
      clientId: input.clientId.toLowerCase(),
      readinessObjectId: input.readinessObjectId.toLowerCase(),
      eligibilityGroupIds: Object.freeze(
        [
          ...new Set(input.eligibilityGroupIds.map((id) => id.toLowerCase())),
        ].sort(),
      ),
      issuer: `https://login.microsoftonline.com/${input.tenantId.toLowerCase()}/v2.0`,
    });
    validated.add(config);
    return config;
  } catch {
    throw new IdentityError("identity-unavailable");
  }
}
/**
 * DG-397: the organization identifier of a Better Auth deployment until the
 * setup wizard (DG-401) records the real one. A named placeholder, never an
 * environment key (owner decision): every Better Auth deployment before
 * DG-401 is the same one organization.
 */
export const BETTER_AUTH_ORGANIZATION_PLACEHOLDER =
  "a7a50000-0000-4000-8000-000000000001";
/**
 * DG-397: the one eligibility "group" of a Better Auth deployment, which only
 * the owner account holds. The engine has no groups; this fixed ID lets the
 * shared session layer verify persisted owner evidence during an outage
 * exactly as it verifies group evidence (directory.mjs
 * `persistedEligibilityBasis`). Never offered to people search or grants
 * (the adapter has neither groups nor search).
 */
export const BETTER_AUTH_OWNER_GROUP = "a7a50000-0000-4000-8000-0000000000a0";
/**
 * DG-399: the eligibility "group" every person admitted through single
 * sign-on holds (a mapped directory group admitted them at their last
 * sign-in). Fixed for the same reason as the owner group: the shared layer
 * verifies persisted evidence against the configured eligibility groups.
 * Never offered to people search or grants.
 */
export const BETTER_AUTH_SSO_MEMBER_GROUP =
  "a7a50000-0000-4000-8000-0000000000a1";
// DG-399: an identity provider's group value (ATLAS_AUTH_SSO_*_GROUPS) and
// its claim name: printable, no space or comma, bounded.
const SSO_GROUP = /^[^\s,\p{Cc}]{1,256}$/u;
const SSO_CLAIM = /^[A-Za-z0-9_.:/-]{1,128}$/;
const SSO_MAX_GROUPS = 100;
// ATLAS_AUTH_SECRET: the engine's secret and the bridge-code key.
const AUTH_SECRET_MIN = 32;
const AUTH_SECRET_MAX = 1024;

/**
 * The Better Auth adapter's validation (identity-port/better-auth.mjs). The
 * session rules are the same as Entra's (the four session numbers, the
 * revocation limits and the evidence reuse); there is no client, group or
 * Graph setting, the organization is the placeholder, and `secret`
 * (ATLAS_AUTH_SECRET, 32 to 1024 characters) and `poolMax`
 * (ATLAS_IDENTITY_POOL_MAX, 1 to 10, absent 3) are its own, as is the
 * optional `google` client ({clientId, clientSecret}; null without) and,
 * DG-399, the optional `sso` single sign-on provider over OIDC ({issuer,
 * clientId, clientSecret, admissionGroups, administratorGroups, groupsClaim}
 * from the ATLAS_AUTH_SSO_* keys; null without): an https issuer (loopback
 * http only in development), at least one admission group, and the groups
 * claim (default `groups`); or over SAML (B1, `protocol: "saml"`, with
 * `entryPoint`, `idpCert` and `idpEntityId` instead of the client). An Entra
 * setting given beside it (tenant, client, groups) is refused, so a mixed
 * configuration never starts.
 */
export function validateBetterAuthIdentityConfig(input) {
  return validateBetterAuth(input, false);
}

/**
 * The Better Auth validation for the development harness only
 * (`pnpm dev:managed --identity better-auth --ephemeral`, through
 * server/managed/dev-identity.mjs, which is never staged into the runtime
 * image). Every rule is the same except the public origin, which, as for the
 * development identity provider, must be a loopback host and may use plain
 * http (http://localhost:<port>). Nothing in the production composition calls
 * it; scripts/tests/managed-dev-identity.test.mjs checks that only the
 * development module references it.
 */
export function validateDevelopmentBetterAuthIdentityConfig(input) {
  return validateBetterAuth(input, true);
}

function validateBetterAuth(input, development) {
  try {
    if (!input) throw 0;
    for (const name of [
      "tenantId",
      "clientId",
      "clientSecret",
      "membershipMode",
      "readinessObjectId",
      "directoryAccess",
    ])
      if (input[name] !== undefined && input[name] !== "") throw 0;
    if (Array.isArray(input.eligibilityGroupIds)) {
      if (input.eligibilityGroupIds.length) throw 0;
    } else if (input.eligibilityGroupIds !== undefined) throw 0;
    const origin = new URL(input.origin);
    const callback = new URL(input.callbackUrl);
    const schemeAllowed = development
      ? ["http:", "https:"].includes(origin.protocol) &&
        LOOPBACK_ORIGIN_HOSTS.includes(origin.hostname)
      : origin.protocol === "https:";
    if (
      !schemeAllowed ||
      origin.origin !== input.origin ||
      origin.username ||
      origin.password ||
      callback.href !== `${origin.origin}/api/auth/callback`
    )
      throw 0;
    if (
      typeof input.secret !== "string" ||
      input.secret.length < AUTH_SECRET_MIN ||
      input.secret.length > AUTH_SECRET_MAX ||
      /[\s\p{Cc}]/u.test(input.secret)
    )
      throw 0;
    const poolMax = input.poolMax ?? 3;
    if (!integer(poolMax, 10)) throw 0;
    // Optional Google sign-in (owner 2026-11-29): both values or neither
    // (config.mjs refuses to start with one); bounded, printable, no space.
    let google = null;
    if (input.google !== undefined && input.google !== null) {
      const { clientId, clientSecret, ...rest } = input.google;
      if (
        Object.keys(rest).length ||
        ![clientId, clientSecret].every(
          (value) =>
            typeof value === "string" &&
            value.length >= 1 &&
            value.length <= 1024 &&
            !/[\s\p{Cc}]/u.test(value),
        )
      )
        throw 0;
      google = Object.freeze({ clientId, clientSecret });
    }
    const sso = validateSso(input.sso, development);
    // DG-509: email and password for everyone (`true`, the default) or the
    // owner alone (`false`). Off without single sign-on needs Google, or
    // nobody but the owner could sign in (config.mjs says so in words).
    const emailPassword = input.emailPassword ?? true;
    if (typeof emailPassword !== "boolean") throw 0;
    if (!emailPassword && !sso && !google) throw 0;
    // DG-398 (owner 2026-11-21): the one admission form this configuration
    // enforces; absent is that form, any other value is refused.
    const admissionPolicy = sso ? "directory-groups" : "invitation";
    if (
      input.admissionPolicy !== undefined &&
      input.admissionPolicy !== admissionPolicy
    )
      throw 0;
    for (const [name, max] of Object.entries({
      absoluteSessionMs: 604800000,
      idleSessionMs: 604800000,
      evidenceMaxAgeMs: 300000,
      attemptTtlMs: 900000,
    }))
      if (!integer(input[name], max)) throw 0;
    const networkTimeoutMs = input.networkTimeoutMs ?? 10000;
    if (!integer(networkTimeoutMs, 30000)) throw 0;
    if (input.idleSessionMs > input.absoluteSessionMs) throw 0;
    const recheckWindowMs =
      input.recheckWindowMs ?? REVOCATION_LIMITS.recheckWindowMs;
    const outageGraceMs =
      input.outageGraceMs ?? REVOCATION_LIMITS.outageGraceMs;
    const sessionEvidenceReuseMs =
      input.sessionEvidenceReuseMs ?? SESSION_EVIDENCE_REUSE.reuseMs;
    if (
      !Number.isSafeInteger(sessionEvidenceReuseMs) ||
      sessionEvidenceReuseMs < 0 ||
      sessionEvidenceReuseMs > SESSION_EVIDENCE_REUSE.reuseMs ||
      !integer(recheckWindowMs, REVOCATION_LIMITS.recheckWindowMs) ||
      !Number.isSafeInteger(outageGraceMs) ||
      outageGraceMs < 0 ||
      outageGraceMs > REVOCATION_LIMITS.outageGraceMs ||
      input.evidenceMaxAgeMs > recheckWindowMs
    )
      throw 0;
    const config = Object.freeze({
      origin: input.origin,
      callbackUrl: input.callbackUrl,
      secret: input.secret,
      poolMax,
      google,
      sso,
      emailPassword,
      admissionPolicy,
      tenantId: BETTER_AUTH_ORGANIZATION_PLACEHOLDER,
      absoluteSessionMs: input.absoluteSessionMs,
      idleSessionMs: input.idleSessionMs,
      evidenceMaxAgeMs: input.evidenceMaxAgeMs,
      attemptTtlMs: input.attemptTtlMs,
      networkTimeoutMs,
      recheckWindowMs,
      outageGraceMs,
      sessionEvidenceReuseMs,
      directoryAccess: "application",
      // With single sign-on, the people its mapped groups admitted hold the
      // second fixed group (DG-399).
      eligibilityGroupIds: Object.freeze(
        sso
          ? [BETTER_AUTH_OWNER_GROUP, BETTER_AUTH_SSO_MEMBER_GROUP]
          : [BETTER_AUTH_OWNER_GROUP],
      ),
      // No people search: the engine has no directory to search.
      search: Object.freeze({
        enabled: false,
        groupReadPermission: null,
        queryCodepoints: 128,
        queryBytes: 512,
        defaultLimit: 20,
        maxLimit: 100,
        maxCandidatePages: 2,
        maxCandidates: 100,
        maxUserInspections: 100,
        concurrency: 4,
        maxAggregateBytes: 16777216,
      }),
    });
    validated.add(config);
    if (development === true) developmentValidated.add(config);
    return config;
  } catch {
    throw new IdentityError("identity-unavailable");
  }
}

/**
 * DG-521: whether `config` came from the development harness's Better Auth
 * validation (validateDevelopmentBetterAuthIdentityConfig), never from the
 * production one. The sign-in engine lets its single sign-on requests reach
 * a loopback address (the stand-in provider on 127.0.0.1) only then.
 */
export const isDevelopmentIdentityConfig = (config) =>
  developmentValidated.has(config);

/**
 * DG-399 D1: a single sign-on setting that fails its check. `setting` names
 * the input field (`protocol`, `issuer`, `clientId`, `clientSecret`,
 * `entryPoint`, `idpCert`, `idpEntityId`, `admissionGroups`,
 * `administratorGroups`, `groupsClaim`, or `unknown` for a field the
 * provider has not); never a value. The Better Auth validation turns it into
 * identity-unavailable, as every other refusal.
 */
export class SsoSettingError extends Error {
  constructor(setting) {
    super(`The single sign-on setting ${setting} is not valid.`);
    this.name = "SsoSettingError";
    this.setting = setting;
  }
}
const ssoInvalid = (setting) => new SsoSettingError(setting);

/**
 * DG-399 D1: the one check of a single sign-on provider, for the start
 * (through the Better Auth validation) and the setup wizard's stored
 * settings alike: the validated provider (frozen, as the adapter receives
 * it), or an SsoSettingError naming the first setting that fails. Input as
 * `sso` below; `development` allows a plain-http loopback issuer or entry
 * point (the development harness only).
 */
export function validateSingleSignOn(input, { development = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw ssoInvalid("protocol");
  try {
    return validateSso(input, development);
  } catch (error) {
    if (error instanceof SsoSettingError) throw error;
    throw ssoInvalid("unknown");
  }
}

// An https URL setting (a loopback http URL in development) without
// credentials, query or fragment, at most 1024 characters, as written.
function ssoUrl(value, development, setting) {
  if (typeof value !== "string" || value.length > 1024)
    throw ssoInvalid(setting);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw ssoInvalid(setting);
  }
  const loopback =
    development &&
    url.protocol === "http:" &&
    LOOPBACK_ORIGIN_HOSTS.includes(url.hostname);
  if (
    (url.protocol !== "https:" && !loopback) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href.replace(/\/$/, "") !== value.replace(/\/$/, "")
  )
    throw ssoInvalid(setting);
  return value;
}

// A client ID, client secret or entity ID: 1 to 1024 characters without a
// space or control character.
function ssoToken(value, setting) {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 1024 ||
    /[\s\p{Cc}]/u.test(value)
  )
    throw ssoInvalid(setting);
  return value;
}

function ssoClaim(value) {
  if (typeof value !== "string" || !SSO_CLAIM.test(value))
    throw ssoInvalid("groupsClaim");
  return value;
}

/**
 * DG-399: the optional single sign-on provider of the Better Auth kind (OIDC):
 * `issuer` (an https URL without query, fragment or credentials; the
 * development harness also accepts a plain-http loopback issuer for its test
 * provider), `clientId`, `clientSecret`, `admissionGroups` (at least one),
 * `administratorGroups` (may be empty) and `groupsClaim` (the ID token claim
 * that lists the person's groups, default `groups`). Null without. Its
 * values come from the ATLAS_AUTH_SSO_* keys, each filled from the setup
 * wizard's stored settings where the environment leaves it unset (D1).
 */
function validateSso(input, development) {
  if (input === undefined || input === null) return null;
  if (input?.protocol === "saml") return validateSamlSso(input, development);
  if (input?.protocol === "oidc") {
    const { protocol: _oidc, ...oidc } = input;
    return validateSso(oidc, development);
  }
  const {
    issuer,
    clientId,
    clientSecret,
    admissionGroups,
    administratorGroups = [],
    groupsClaim = "groups",
    ...rest
  } = input;
  if (Object.hasOwn(rest, "protocol")) throw ssoInvalid("protocol");
  if (Object.keys(rest).length) throw ssoInvalid("unknown");
  return Object.freeze({
    protocol: "oidc",
    issuer: ssoUrl(issuer, development, "issuer"),
    clientId: ssoToken(clientId, "clientId"),
    clientSecret: ssoToken(clientSecret, "clientSecret"),
    admissionGroups: ssoGroups(admissionGroups, 1, "admissionGroups"),
    administratorGroups: ssoGroups(
      administratorGroups,
      0,
      "administratorGroups",
    ),
    groupsClaim: ssoClaim(groupsClaim),
  });
}

// A directory group list: `min` to SSO_MAX_GROUPS values, duplicates dropped.
function ssoGroups(list, min, setting) {
  if (
    !Array.isArray(list) ||
    list.length < min ||
    list.length > SSO_MAX_GROUPS ||
    !list.every((group) => typeof group === "string" && SSO_GROUP.test(group))
  )
    throw ssoInvalid(setting);
  return Object.freeze([...new Set(list)]);
}

// The IdP signing certificate as PEM: a PEM block or its bare base64 body
// (one environment line), a parseable X.509 certificate, at most
// SAML_CERT_MAX characters.
export const SAML_CERT_MAX = 16384;
function samlCertificate(value) {
  if (typeof value !== "string" || value.length > SAML_CERT_MAX)
    throw ssoInvalid("idpCert");
  const body = value
    .replace(/-----BEGIN CERTIFICATE-----/, "")
    .replace(/-----END CERTIFICATE-----/, "")
    .replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) throw ssoInvalid("idpCert");
  const pem = `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`;
  try {
    new X509Certificate(pem);
  } catch {
    throw ssoInvalid("idpCert");
  }
  return pem;
}

/**
 * DG-399 B1: single sign-on over SAML (service-provider initiated only):
 * `entryPoint` (the identity provider's single sign-on URL: https without
 * credentials, query or fragment; a loopback http URL only in development),
 * `idpCert` (its signing certificate), `idpEntityId` (its entity ID, 1 to
 * 1024 characters without space or control character), the same group lists
 * as OIDC and `groupsClaim`, here the assertion attribute that lists the
 * person's groups (default `groups`).
 */
function validateSamlSso(input, development) {
  const {
    protocol,
    entryPoint,
    idpCert,
    idpEntityId,
    admissionGroups,
    administratorGroups = [],
    groupsClaim = "groups",
    ...rest
  } = input;
  if (protocol !== "saml") throw ssoInvalid("protocol");
  if (Object.keys(rest).length) throw ssoInvalid("unknown");
  return Object.freeze({
    protocol: "saml",
    entryPoint: ssoUrl(entryPoint, development, "entryPoint"),
    idpCert: samlCertificate(idpCert),
    idpEntityId: ssoToken(idpEntityId, "idpEntityId"),
    admissionGroups: ssoGroups(admissionGroups, 1, "admissionGroups"),
    administratorGroups: ssoGroups(
      administratorGroups,
      0,
      "administratorGroups",
    ),
    groupsClaim: ssoClaim(groupsClaim),
  });
}

export function requireIdentityConfig(config) {
  if (!validated.has(config)) throw new IdentityError("identity-unavailable");
  return config;
}
