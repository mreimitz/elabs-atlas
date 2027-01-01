import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { RESTORE_TEST_DAYS_MAX } from "./restore-test-status.mjs";
import { TABLE_LIMIT_SETTINGS, tableLimits } from "./table-rows.mjs";
import { TABLE_CHANGES_DAYS } from "./table-changes-prune.mjs";
import { TABLE_LIVE_SETTINGS } from "./table-live.mjs";
import {
  TABLE_IMPORT_SETTINGS,
  isImportLimit,
} from "./table-import-limits.mjs";

const defaultDist = fileURLToPath(new URL("../../dist/", import.meta.url));

const identityNumbers = Object.freeze({
  absoluteSessionMs: "ATLAS_SESSION_ABSOLUTE_MS",
  idleSessionMs: "ATLAS_SESSION_IDLE_MS",
  evidenceMaxAgeMs: "ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS",
  attemptTtlMs: "ATLAS_LOGIN_ATTEMPT_TTL_MS",
  networkTimeoutMs: "ATLAS_IDENTITY_NETWORK_TIMEOUT_MS",
  maxGraphPages: "ATLAS_GRAPH_MAX_PAGES",
  maxGraphResults: "ATLAS_GRAPH_MAX_RESULTS",
  maxGraphResponseBytes: "ATLAS_GRAPH_MAX_RESPONSE_BYTES",
});
const identityStrings = Object.freeze({
  origin: "ATLAS_PUBLIC_ORIGIN",
  tenantId: "ATLAS_ENTRA_TENANT_ID",
  clientId: "ATLAS_ENTRA_CLIENT_ID",
  clientSecret: "ATLAS_ENTRA_CLIENT_SECRET",
  membershipMode: "ATLAS_ENTRA_MEMBERSHIP_MODE",
  readinessObjectId: "ATLAS_ENTRA_READINESS_OBJECT_ID",
  directoryAccess: "ATLAS_ENTRA_DIRECTORY_ACCESS",
});
const groupVariable = "ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS";
// DG-397: the Better Auth adapter (ATLAS_IDENTITY_PROVIDER=better-auth).
const AUTH_SECRET_ENVIRONMENT = "ATLAS_AUTH_SECRET";
const IDENTITY_POOL_ENVIRONMENT = "ATLAS_IDENTITY_POOL_MAX";
/**
 * The Entra kind's identity variables, which every deployment of that kind
 * passes to the app; see docs/managed-identity.md.
 */
export const IDENTITY_ENVIRONMENT = Object.freeze([
  ...Object.values(identityStrings),
  groupVariable,
  ...Object.values(identityNumbers),
]);
/**
 * The Better Auth kind's own identity variables (DG-397). Read only when
 * ATLAS_IDENTITY_PROVIDER is `better-auth`; deployments of the Entra kind do
 * not pass them. Either one, set, still selects managed identity.
 */
export const BETTER_AUTH_IDENTITY_ENVIRONMENT = Object.freeze([
  AUTH_SECRET_ENVIRONMENT,
  IDENTITY_POOL_ENVIRONMENT,
]);
/**
 * The Better Auth kind's optional Google client (DG-397, owner 2026-11-29):
 * both set turns on sign-in with Google, neither leaves email and password
 * only, and exactly one stops the start naming the missing one
 * (loadManagedConfig). Read only with that kind; they never select identity.
 */
export const BETTER_AUTH_GOOGLE_ENVIRONMENT = Object.freeze({
  clientId: "ATLAS_AUTH_GOOGLE_CLIENT_ID",
  clientSecret: "ATLAS_AUTH_GOOGLE_CLIENT_SECRET",
});
/**
 * DG-509: whether the Better Auth kind offers email and password to
 * everyone (`true`, the default when unset or empty) or only to the owner,
 * the break-glass account (`false`). The setup wizard's stored choice fills
 * it at start when the environment does not set it (setup-apply.mjs). With
 * single sign-on it changes nothing: there email and password are already
 * the owner's alone (localSignInGate). Read only with that kind.
 */
export const BETTER_AUTH_EMAIL_PASSWORD_ENVIRONMENT =
  "ATLAS_AUTH_EMAIL_PASSWORD";
/**
 * The Better Auth kind's optional single sign-on provider (DG-399). Since
 * D1 the setup wizard may store them (SETUP_ENVIRONMENT); each key set here
 * wins over the stored one, key by key, and the merged keys pass the same
 * checks, so a stored key of the other protocol stops the start too.
 * `ATLAS_AUTH_SSO_PROTOCOL` picks OIDC (the default) or SAML (`saml`, B1).
 * The protocol's four required keys turn it on together; with none set the
 * deployment has no single sign-on; any other combination, an unknown
 * protocol or a key of the other protocol stops the start naming the key
 * (loadManagedConfig), never a value. Group lists are comma-separated; in
 * SAML mode the groups claim names the assertion attribute.
 * Read only with that kind; they never select identity.
 */
export const BETTER_AUTH_SSO_ENVIRONMENT = Object.freeze({
  issuer: "ATLAS_AUTH_SSO_ISSUER",
  clientId: "ATLAS_AUTH_SSO_CLIENT_ID",
  clientSecret: "ATLAS_AUTH_SSO_CLIENT_SECRET",
  admissionGroups: "ATLAS_AUTH_SSO_ADMISSION_GROUPS",
  administratorGroups: "ATLAS_AUTH_SSO_ADMIN_GROUPS",
  groupsClaim: "ATLAS_AUTH_SSO_GROUPS_CLAIM",
  protocol: "ATLAS_AUTH_SSO_PROTOCOL",
  samlEntryPoint: "ATLAS_AUTH_SSO_SAML_ENTRY_POINT",
  samlIdpCert: "ATLAS_AUTH_SSO_SAML_IDP_CERT",
  samlIdpEntityId: "ATLAS_AUTH_SSO_SAML_IDP_ENTITY_ID",
});
const SSO_REQUIRED = Object.freeze({
  oidc: Object.freeze([
    "issuer",
    "clientId",
    "clientSecret",
    "admissionGroups",
  ]),
  saml: Object.freeze([
    "samlEntryPoint",
    "samlIdpCert",
    "samlIdpEntityId",
    "admissionGroups",
  ]),
});
// The keys only one protocol reads; the other protocol refuses them.
const SSO_ONLY = Object.freeze({
  oidc: Object.freeze(["issuer", "clientId", "clientSecret"]),
  saml: Object.freeze(["samlEntryPoint", "samlIdpCert", "samlIdpEntityId"]),
});
// The protocol the keys select: `oidc` when ATLAS_AUTH_SSO_PROTOCOL is unset.
const ssoProtocol = (env) => {
  const value = env[BETTER_AUTH_SSO_ENVIRONMENT.protocol];
  return value === undefined || value === "" ? "oidc" : value;
};
const ssoList = (value) =>
  value
    .split(",")
    .map((group) => group.trim())
    .filter(Boolean);
/**
 * Principal (people) search for the sharing dialog (DG-74): exactly `true`
 * turns on Microsoft Graph name search over eligible employees; any other
 * value, or none, leaves it off and the search route answers 503. Read only
 * together with the identity variables above (it never selects identity on
 * its own). Group search stays off: no variable declares a group read
 * permission. Not a secret; the Graph permissions it needs are listed in
 * docs/managed-identity.md (G-IDENTITY).
 */
export const PRINCIPAL_SEARCH_ENVIRONMENT = "ATLAS_ENTRA_PRINCIPAL_SEARCH";
/**
 * Public pagination cursor keyring (`keyId:base64url32[,…]`, current first).
 * A deployment secret; composition parses it and keeps readiness 503 and
 * the domain routes refused when it is absent or invalid.
 */
export const CURSOR_ENVIRONMENT = "ATLAS_CURSOR_KEYS";
/**
 * Personal API key pepper: canonical base64url of at least 32 random bytes,
 * the HMAC key of every stored API key hash (api-keys.mjs). A deployment
 * secret; composition decodes it with `apiKeyPepperFrom` and reports only
 * its status. Absent or invalid, key routes answer 503 and key
 * authentication refuses. Replacing it invalidates every existing key.
 */
export const API_KEY_ENVIRONMENT = "ATLAS_API_KEY_PEPPER";
/**
 * Operator switch of the hosted MCP endpoint (DG-82, owner decision
 * 2026-10-04): exactly `true` turns `/mcp` on; any other value, or none,
 * leaves it off, so a deployment serves MCP only when its operator chose
 * to. Off, composition builds no MCP adapter and `/mcp` answers 503
 * `mcp-disabled` before any credential is read; the personal API key
 * routes are unaffected. Not a secret. It stays off on real deployments
 * until G-HOSTED-MCP is recorded; `pnpm dev:managed` turns it on.
 */
export const MCP_ENVIRONMENT = "ATLAS_MCP_ENABLED";
/**
 * Server setting of the change stream (DG-338, `GET /api/v1/events`):
 * exactly `true` turns it on; any other value, or none, leaves it off.
 * Off, composition builds no stream hub and the route answers 503
 * `events-disabled` before any credential is read. Not a secret. It stays
 * off on real deployments until the DG-339 event-time step closes the
 * pre-grant gap (owner decision 2026-11-12);
 * `pnpm dev:managed` (and so `pnpm dev`) turns it on.
 */
export const EVENT_STREAM_ENVIRONMENT = "ATLAS_EVENT_STREAM_ENABLED";
/**
 * How long one change stream stays open before the server ends it cleanly
 * and the browser reopens it with its resume ID (event-stream.mjs
 * `lifetimeMs`). Unset or empty: 30 minutes. A host that cuts long requests
 * (a serverless container platform's request limit) sets it below that cut,
 * so the stream ends on the server's terms rather than mid-frame. Whole
 * milliseconds from one minute to 30 minutes; any other value stops the
 * server, naming it. Not a secret.
 */
export const EVENT_STREAM_LIFETIME_ENVIRONMENT =
  "ATLAS_EVENT_STREAM_LIFETIME_MS";
export const EVENT_STREAM_LIFETIME_BOUNDS = Object.freeze({
  min: 60_000,
  max: 30 * 60 * 1000,
});
/**
 * DG-308: the GitHub API base URL the feedback filing calls, for tests
 * only. Unset means `https://api.github.com`; composition accepts nothing
 * but that or a loopback `http://` origin (feedback-github.mjs
 * `githubApiBase`) and otherwise disables filing. Not a secret.
 */
export const FEEDBACK_GITHUB_API_ENVIRONMENT = "ATLAS_FEEDBACK_GITHUB_API_URL";
/**
 * DG-64 S3a: whether the setup wizard's and the sign-in settings'
 * connection tests (setup-probes.mjs) may reach private networks (RFC 1918,
 * 100.64.0.0/10, IPv6 fc00::/7; for the email test also loopback). Exactly
 * `allow` or `deny`; unset or empty is `allow`, because self-hosted
 * editions run their identity provider or SMTP relay on an internal
 * network. Any other value stops the server, naming it. Loopback (for
 * single sign-on), link-local and cloud metadata, unspecified, multicast
 * and reserved addresses are refused either way (address-guard.mjs). Not a
 * secret.
 */
export const PROBE_PRIVATE_NETWORKS_ENVIRONMENT =
  "ATLAS_PROBE_PRIVATE_NETWORKS";
export const PROBE_PRIVATE_NETWORKS = Object.freeze(["allow", "deny"]);
/**
 * DG-226 private render service (owner decision 2026-11-06): its base URL
 * (`http(s)://host[:port]`, no path; the service has no public ingress;
 * `https` unless the host is private to the network, DG-226 F6) and
 * the bearer token the web server presents to it (a deployment secret, 32 to
 * 512 visible ASCII characters). Both or neither; composition validates them
 * (render-service-client.mjs). Absent or invalid, every render feature
 * answers 503 `render-unavailable` and grant-authenticated reads are refused;
 * the web server's readiness never depends on them. Render grants are sealed
 * under ATLAS_CURSOR_KEYS with their own subkeys (render-grant.mjs), so they
 * add no key of their own.
 */
export const RENDER_SERVICE_ENVIRONMENT = Object.freeze({
  url: "ATLAS_RENDER_SERVICE_URL",
  token: "ATLAS_RENDER_SERVICE_TOKEN",
});
/**
 * DG-388 convert service (protocol v1, docs/convert-protocol.md): the private
 * service's origin (`http(s)://host[:port]`, no path; it has no public
 * ingress) and the bearer token the web server presents to it (a deployment
 * secret, 32 to 512 visible ASCII characters). Both or neither; composition
 * validates them (convert-service-client.mjs). Absent or invalid, every import
 * feature answers 503 `convert-unavailable`, not retryable; the web server's
 * readiness never depends on them.
 */
export const CONVERT_SERVICE_ENVIRONMENT = Object.freeze({
  url: "ATLAS_CONVERT_SERVICE_URL",
  token: "ATLAS_CONVERT_SERVICE_TOKEN",
});
/**
 * DG-403 scheduler port (contract E2, server/managed/scheduler.mjs): the
 * adapter (`in-process`, the default, or `external`) and, for `external`,
 * the bearer token the platform's schedule presents to
 * `POST /internal/jobs/run-due` (a deployment secret, 32 to 512 visible
 * ASCII characters). Neither set: today's in-process timer. Composition
 * validates them; a setting that is not usable leaves the daily jobs
 * unscheduled and logs `scheduler-unavailable`, and never stops the server.
 */
export const SCHEDULER_ENVIRONMENT = Object.freeze({
  adapter: "ATLAS_SCHEDULER",
  token: "ATLAS_SCHEDULER_TOKEN",
});
/**
 * DG-572: within how many days a restore test of each kind (documents,
 * database) must have passed (a whole number, at most 3650). Older than that,
 * the daily restore test line says `overdue` and the alert fires
 * (server/managed/restore-test-status.mjs).
 * Unset, empty or 0: nothing is ever overdue, and a failed test is still
 * reported. Any other value stops the server: a typo must not switch the
 * reminder off.
 */
export const RESTORE_TEST_DAYS_ENVIRONMENT = "ATLAS_RESTORE_TEST_DAYS";
/**
 * DG-557: whether the server converts the older charts in documents and
 * stories itself, as a daily job (`chart-conversion`, at every start and once
 * a day). `on` turns it on; unset or empty leaves it off, the default, until
 * the operator has reviewed the conversion on copies of their documents. Any
 * other value stops the server, naming it. The operator command
 * (scripts/convert-charts-managed.mjs) converts by hand either way. Not a
 * secret.
 */
export const CHART_CONVERSION_ENVIRONMENT = "ATLAS_CHART_CONVERSION";
export const CHART_CONVERSION_VALUES = Object.freeze(["on", "off"]);
/**
 * DG-615: whether a table's rows may be erased for good (RS-45 contract,
 * section 4.4: the row, its private answer, its changes and its links go;
 * a receipt without content stays). Built and switched off (owner decision
 * 2026-12-19): `on` turns it on; unset, empty or `off` leaves it off, the
 * default, until the owner approves the retention rules (G-RETENTION). Any
 * other value stops the server, naming it. Not a secret.
 */
export const TABLE_ERASURE_ENVIRONMENT = "ATLAS_TABLE_ERASURE";
export const TABLE_ERASURE_VALUES = Object.freeze(["on", "off"]);
/**
 * DG-589: whether an open table shows others' changes over a stream (`on`),
 * or asks for them every 10 seconds (unset, empty or `off`, the default).
 * Any other value stops the server, naming it. The two numbers of
 * TABLE_LIVE_SETTINGS (table-live.mjs) bound the open streams of one process
 * and of one person in it. None is a secret.
 */
export const TABLE_LIVE_ENVIRONMENT = "ATLAS_TABLE_LIVE";
export const TABLE_LIVE_VALUES = Object.freeze(["on", "off"]);
/**
 * DG-594: how many days a table's changes are kept before the daily job
 * "table-changes" deletes them (server/managed/table-changes-prune.mjs), a
 * whole number from 90 (the contract's floor: a row's changes and a table's
 * restore reach back 90 days) to 3650. Unset or empty: 90. Any other value
 * stops the server: a typo must never shorten the history.
 */
export const TABLE_CHANGES_DAYS_ENVIRONMENT = "ATLAS_TABLE_CHANGES_DAYS";
/**
 * DG-403 storage port (contract E3, server/managed/byte-store.mjs): where
 * uploaded image bytes live. Only `database` exists (owner decision
 * 2026-11-21); unset means the same. Storage is the one port whose bad
 * setting stops the server: any other value fails `loadManagedConfig`.
 */
export const STORAGE_ENVIRONMENT = "ATLAS_STORAGE";
/**
 * DG-403 mail port (contract E1, server/managed/mail.mjs): `ATLAS_MAIL`
 * picks the adapter (`graph-delegated`, the default with Entra sign-in;
 * `smtp`; `none`, the default otherwise) and the `ATLAS_MAIL_SMTP_*` keys
 * configure the system sender: host, port (default by TLS mode: 587, 465,
 * 25), TLS (`starttls`, the default; `implicit`; `none`, with credentials
 * only on a loopback host), user and password (both or neither; the
 * password is a deployment secret) and the sender address. With Entra
 * sign-in, usable SMTP settings only add the system sender: a message a
 * person triggers still goes from their own mailbox or not at all. None set:
 * today's behaviour. An `ATLAS_MAIL` that names no adapter stops the
 * server, naming the value (owner 2026-11-30: a typo must not turn email
 * off); SMTP settings that are not usable send nothing, log
 * `mail-unavailable` with a reason, and never stop the server.
 */
export const MAIL_ENVIRONMENT = Object.freeze({
  adapter: "ATLAS_MAIL",
  host: "ATLAS_MAIL_SMTP_HOST",
  port: "ATLAS_MAIL_SMTP_PORT",
  tls: "ATLAS_MAIL_SMTP_TLS",
  user: "ATLAS_MAIL_SMTP_USER",
  password: "ATLAS_MAIL_SMTP_PASSWORD",
  from: "ATLAS_MAIL_SMTP_FROM",
});
/**
 * DG-401 (owner decision 2026-11-30): the organization's name and short name
 * (at most 24 characters), which override the organization pack's. The setup
 * wizard may store them; a key set here always wins and the wizard shows the
 * field as fixed (contract D, D5).
 */
export const ORGANIZATION_ENVIRONMENT = Object.freeze({
  name: "ATLAS_ORGANIZATION_NAME",
  shortName: "ATLAS_ORGANIZATION_SHORT_NAME",
});
/**
 * DG-401: the environment keys the setup wizard shows as fixed. `plain`
 * values reach the wizard's state; a `secret` one never does (the state says
 * only that one is held), and the setup service reads it only to run a test
 * sign-in or a test message with the values Atlas will use.
 */
export const SETUP_ENVIRONMENT = Object.freeze({
  plain: Object.freeze([
    ...Object.values(ORGANIZATION_ENVIRONMENT),
    "ATLAS_IDENTITY_PROVIDER",
    identityStrings.tenantId,
    identityStrings.clientId,
    identityStrings.membershipMode,
    identityStrings.readinessObjectId,
    identityStrings.directoryAccess,
    groupVariable,
    "ATLAS_ENTRA_PRINCIPAL_SEARCH",
    BETTER_AUTH_GOOGLE_ENVIRONMENT.clientId,
    BETTER_AUTH_EMAIL_PASSWORD_ENVIRONMENT,
    // DG-399 D1: single sign-on; the SAML signing certificate is public.
    BETTER_AUTH_SSO_ENVIRONMENT.protocol,
    BETTER_AUTH_SSO_ENVIRONMENT.issuer,
    BETTER_AUTH_SSO_ENVIRONMENT.clientId,
    BETTER_AUTH_SSO_ENVIRONMENT.admissionGroups,
    BETTER_AUTH_SSO_ENVIRONMENT.administratorGroups,
    BETTER_AUTH_SSO_ENVIRONMENT.groupsClaim,
    BETTER_AUTH_SSO_ENVIRONMENT.samlEntryPoint,
    BETTER_AUTH_SSO_ENVIRONMENT.samlIdpCert,
    BETTER_AUTH_SSO_ENVIRONMENT.samlIdpEntityId,
    MAIL_ENVIRONMENT.adapter,
    MAIL_ENVIRONMENT.host,
    MAIL_ENVIRONMENT.port,
    MAIL_ENVIRONMENT.tls,
    MAIL_ENVIRONMENT.user,
    MAIL_ENVIRONMENT.from,
  ]),
  secret: Object.freeze([
    identityStrings.clientSecret,
    BETTER_AUTH_GOOGLE_ENVIRONMENT.clientSecret,
    BETTER_AUTH_SSO_ENVIRONMENT.clientSecret,
    MAIL_ENVIRONMENT.password,
  ]),
});
/** The mail adapters `ATLAS_MAIL` may name (mail.mjs re-exports this list). */
export const MAIL_ADAPTERS = Object.freeze(["graph-delegated", "smtp", "none"]);
export const STORAGE_ADAPTERS = Object.freeze(["database"]);
/** Every variable that selects the managed PostgreSQL store. */
export const STORE_ENVIRONMENT = Object.freeze([
  "ATLAS_DATABASE_URL",
  "ATLAS_DATABASE_TLS",
  "ATLAS_DATABASE_POOL_MAX",
]);

/**
 * A setting that stops the server. `setting` names the variable and
 * `value`, only for a setting that is never a secret, the text that was
 * set; start.mjs logs both with `startup-failed` so the operator sees what
 * to fix.
 */
export class ManagedConfigError extends Error {
  constructor(message, { setting, value, reason } = {}) {
    super(message);
    this.name = "ManagedConfigError";
    this.setting = setting;
    if (value !== undefined) this.value = value;
    // DG-401 slice C1: a refusal of a completed setup's stored settings
    // (setup-apply.mjs) names its own reason; its message names only
    // setting keys, never a value, and start.mjs logs it.
    if (reason !== undefined) this.reason = reason;
  }
}

const present = (value) => typeof value === "string" && value !== "";
// Strict decimal parsing. Anything else becomes NaN so validation fails closed.
const integer = (value) =>
  typeof value === "string" && /^[1-9][0-9]{0,15}$/.test(value)
    ? Number(value)
    : Number.NaN;

/**
 * Raw, unvalidated service inputs. Composition validates them and keeps
 * readiness and protected routes closed when they are absent or invalid.
 * Parsing never throws, so bad identity or database settings cannot stop
 * liveness, and no setting selects a test issuer or local filesystem access.
 */
function servicesFrom(env) {
  const store = STORE_ENVIRONMENT.some((name) => present(env[name]))
    ? {
        connectionString: env.ATLAS_DATABASE_URL ?? "",
        tls: env.ATLAS_DATABASE_TLS ?? "verify",
        poolMax: present(env.ATLAS_DATABASE_POOL_MAX)
          ? integer(env.ATLAS_DATABASE_POOL_MAX)
          : undefined,
        // DG-584: `on` (unset) or `off`; validated by the composition.
        ...(present(env.ATLAS_DATABASE_NAMED_STATEMENTS)
          ? { namedStatements: env.ATLAS_DATABASE_NAMED_STATEMENTS }
          : {}),
      }
    : null;
  let identity = null;
  if (
    [...IDENTITY_ENVIRONMENT, ...BETTER_AUTH_IDENTITY_ENVIRONMENT].some(
      (name) => present(env[name]),
    )
  ) {
    identity = {};
    for (const [key, name] of Object.entries(identityStrings))
      identity[key] = env[name];
    // Unset or empty directory access means the default (`application`).
    if (!present(identity.directoryAccess)) delete identity.directoryAccess;
    identity.callbackUrl = present(env.ATLAS_PUBLIC_ORIGIN)
      ? `${env.ATLAS_PUBLIC_ORIGIN}/api/auth/callback`
      : undefined;
    identity.eligibilityGroupIds = present(env[groupVariable])
      ? env[groupVariable].split(",").map((id) => id.trim())
      : [];
    for (const [key, name] of Object.entries(identityNumbers))
      identity[key] = integer(env[name]);
    // DG-397: the Better Auth adapter's own settings. Its secret is read only
    // with that kind; its pool size, absent, is the adapter's default (3).
    if (env.ATLAS_IDENTITY_PROVIDER === "better-auth") {
      identity.secret = env[AUTH_SECRET_ENVIRONMENT];
      // DG-398: the admission form (loadManagedConfig already refused a
      // value it does not enforce).
      identity.admissionPolicy = admissionPolicyFor(env);
      if (present(env[IDENTITY_POOL_ENVIRONMENT]))
        identity.poolMax = integer(env[IDENTITY_POOL_ENVIRONMENT]);
      if (
        Object.values(BETTER_AUTH_GOOGLE_ENVIRONMENT).every((name) =>
          present(env[name]),
        )
      )
        identity.google = {
          clientId: env[BETTER_AUTH_GOOGLE_ENVIRONMENT.clientId],
          clientSecret: env[BETTER_AUTH_GOOGLE_ENVIRONMENT.clientSecret],
        };
      // DG-509: email and password for everyone unless set to `false`
      // (loadManagedConfig already refused any other value).
      identity.emailPassword =
        env[BETTER_AUTH_EMAIL_PASSWORD_ENVIRONMENT] !== "false";
      // DG-399: single sign-on, when the protocol's four required keys are
      // set (a partial set already stopped the start in loadManagedConfig).
      const protocol = ssoProtocol(env);
      if (
        SSO_REQUIRED[protocol]?.every((key) =>
          present(env[BETTER_AUTH_SSO_ENVIRONMENT[key]]),
        )
      ) {
        const sso = BETTER_AUTH_SSO_ENVIRONMENT;
        identity.sso = {
          ...(protocol === "saml"
            ? {
                protocol,
                entryPoint: env[sso.samlEntryPoint],
                idpCert: env[sso.samlIdpCert],
                idpEntityId: env[sso.samlIdpEntityId],
              }
            : {
                issuer: env[sso.issuer],
                clientId: env[sso.clientId],
                clientSecret: env[sso.clientSecret],
              }),
          admissionGroups: ssoList(env[sso.admissionGroups]),
          administratorGroups: present(env[sso.administratorGroups])
            ? ssoList(env[sso.administratorGroups])
            : [],
          ...(present(env[sso.groupsClaim])
            ? { groupsClaim: env[sso.groupsClaim] }
            : {}),
        };
      }
      // Optional for this kind: absent means the adapter's default.
      if (!present(env[identityNumbers.networkTimeoutMs]))
        delete identity.networkTimeoutMs;
      for (const key of [
        "maxGraphPages",
        "maxGraphResults",
        "maxGraphResponseBytes",
      ])
        if (!present(env[identityNumbers[key]])) delete identity[key];
      for (const key of Object.keys(identityStrings))
        if (key !== "origin" && !present(identity[key])) delete identity[key];
    }
    // Exactly "true"; anything else fails closed to no search.
    if (env[PRINCIPAL_SEARCH_ENVIRONMENT] === "true")
      identity.search = { enabled: true, groupReadPermission: null };
  }
  const cursorKeys = present(env[CURSOR_ENVIRONMENT])
    ? env[CURSOR_ENVIRONMENT]
    : null;
  const apiKeyPepper = present(env[API_KEY_ENVIRONMENT])
    ? env[API_KEY_ENVIRONMENT]
    : null;
  // Exactly "true"; anything else fails closed to off.
  const mcpEnabled = env[MCP_ENVIRONMENT] === "true";
  const eventStreamEnabled = env[EVENT_STREAM_ENVIRONMENT] === "true";
  // Validated in loadManagedConfig; absent means the stream's own default.
  const eventStreamLifetimeMs = present(env[EVENT_STREAM_LIFETIME_ENVIRONMENT])
    ? integer(env[EVENT_STREAM_LIFETIME_ENVIRONMENT])
    : null;
  const feedbackGitHubApi = present(env[FEEDBACK_GITHUB_API_ENVIRONMENT])
    ? env[FEEDBACK_GITHUB_API_ENVIRONMENT]
    : null;
  const renderService = Object.values(RENDER_SERVICE_ENVIRONMENT).some((name) =>
    present(env[name]),
  )
    ? {
        url: env[RENDER_SERVICE_ENVIRONMENT.url] ?? "",
        token: env[RENDER_SERVICE_ENVIRONMENT.token] ?? "",
      }
    : null;
  const convertService = Object.values(CONVERT_SERVICE_ENVIRONMENT).some(
    (name) => present(env[name]),
  )
    ? {
        url: env[CONVERT_SERVICE_ENVIRONMENT.url] ?? "",
        token: env[CONVERT_SERVICE_ENVIRONMENT.token] ?? "",
      }
    : null;
  // DG-403: present only when one of their keys is set, so a deployment
  // that sets none composes exactly as before.
  const scheduler = Object.values(SCHEDULER_ENVIRONMENT).some((name) =>
    present(env[name]),
  )
    ? {
        adapter: env[SCHEDULER_ENVIRONMENT.adapter] ?? "",
        token: env[SCHEDULER_ENVIRONMENT.token] ?? "",
      }
    : null;
  const restoreTestDays = restoreTestDaysFrom(env);
  const tableChangesDays = tableChangesDaysFrom(env);
  const storage = present(env[STORAGE_ENVIRONMENT])
    ? { adapter: env[STORAGE_ENVIRONMENT] }
    : null;
  const mail = Object.values(MAIL_ENVIRONMENT).some((name) =>
    present(env[name]),
  )
    ? mailSettingsFrom(env)
    : null;
  // DG-401: what the setup wizard shows as fixed by the environment. Raw
  // values, not checked yet (slice C checks them where Atlas applies them).
  // The secret ones are non-enumerable, as `services`, so they never reach a
  // log or a serialized configuration.
  const setupSecrets = {};
  for (const name of SETUP_ENVIRONMENT.secret)
    if (present(env[name]))
      Object.defineProperty(setupSecrets, name, {
        value: env[name],
        enumerable: false,
      });
  const setup = Object.freeze({
    publicOrigin: present(env.ATLAS_PUBLIC_ORIGIN)
      ? env.ATLAS_PUBLIC_ORIGIN
      : null,
    // DG-64 S3a: the connection tests' private-network policy (validated
    // by loadManagedConfig; only `deny` refuses).
    probePrivateNetworks:
      env[PROBE_PRIVATE_NETWORKS_ENVIRONMENT] === "deny" ? "deny" : "allow",
    environment: Object.freeze(
      Object.fromEntries(
        SETUP_ENVIRONMENT.plain
          .filter((name) => present(env[name]))
          .map((name) => [name, env[name]]),
      ),
    ),
    secrets: Object.freeze(setupSecrets),
  });
  // DG-584: the table limits of RS-45 contract section 4.5, each an operator
  // setting (ATLAS_TABLE_*); none set leaves the row store's defaults.
  const tables = tableLimitsFrom(env);
  // DG-592: what one import of an Excel or CSV file may take (ATLAS_TABLE_IMPORT_*).
  const tableImports = tableImportLimitsFrom(env);
  return Object.freeze({
    ...(scheduler ? { scheduler } : {}),
    ...(restoreTestDays ? { restoreTestDays } : {}),
    ...(env[CHART_CONVERSION_ENVIRONMENT] === "on"
      ? { chartConversion: true }
      : {}),
    // DG-615: present only when switched on; erasure stays off otherwise.
    ...(env[TABLE_ERASURE_ENVIRONMENT] === "on" ? { tableErasure: true } : {}),
    // DG-589: present only when switched on; tables poll otherwise.
    ...(env[TABLE_LIVE_ENVIRONMENT] === "on"
      ? { tableLive: tableLiveLimitsFrom(env) }
      : {}),
    // DG-594: present only when set; composition keeps 90 days otherwise.
    ...(tableChangesDays ? { tableChangesDays } : {}),
    ...(tables ? { tableLimits: tables } : {}),
    // DG-592: present only when one is set; the import's defaults otherwise.
    ...(tableImports ? { tableImportLimits: tableImports } : {}),
    ...(mail ? { mail } : {}),
    ...(storage ? { storage } : {}),
    store,
    identity,
    // DG-395: the identity adapter kind (ATLAS_IDENTITY_PROVIDER); unset, blank
    // or whitespace-only means none, today's configuration. Composition
    // refuses a kind it does not register, naming it.
    ...(typeof env.ATLAS_IDENTITY_PROVIDER === "string" &&
    env.ATLAS_IDENTITY_PROVIDER.trim() !== ""
      ? { identityProvider: env.ATLAS_IDENTITY_PROVIDER }
      : {}),
    setup,
    cursorKeys,
    apiKeyPepper,
    mcpEnabled,
    eventStreamEnabled,
    ...(eventStreamLifetimeMs !== null ? { eventStreamLifetimeMs } : {}),
    feedbackGitHubApi,
    renderService,
    convertService,
  });
}

// The table limits when any ATLAS_TABLE_* setting is present, else null; a
// value that is not a positive whole number stops the start, naming it.
function tableLimitsFrom(env) {
  const names = Object.values(TABLE_LIMIT_SETTINGS);
  if (!names.some((name) => present(env[name]))) return null;
  try {
    return tableLimits(
      Object.fromEntries(
        names.filter((name) => present(env[name])).map((n) => [n, env[n]]),
      ),
    );
  } catch {
    const setting = names.find(
      (name) =>
        present(env[name]) &&
        !(
          /^[1-9]\d{0,15}$/.test(env[name]) &&
          Number.isSafeInteger(Number(env[name]))
        ),
    );
    throw new ManagedConfigError(
      `${setting} must be a positive whole number. Set it to the limit, or unset it for the default.`,
      { setting },
    );
  }
}

// DG-592: the import limits the operator set, or null when none is.
function tableImportLimitsFrom(env) {
  const limits = {};
  for (const [key, setting] of Object.entries(TABLE_IMPORT_SETTINGS)) {
    if (!present(env[setting])) continue;
    if (!isImportLimit(key, env[setting]))
      throw new ManagedConfigError(
        `${setting} must be a positive whole number within what Atlas supports. Set it to the limit, or unset it for the default.`,
        { setting },
      );
    limits[key] = Number(env[setting]);
  }
  return Object.keys(limits).length ? Object.freeze(limits) : null;
}

// DG-589: the stream limits the operator set (an empty object: the defaults).
function tableLiveLimitsFrom(env) {
  const limits = {};
  for (const [key, setting] of Object.entries(TABLE_LIVE_SETTINGS)) {
    if (!present(env[setting])) continue;
    if (!/^[1-9]\d{0,5}$/.test(env[setting]))
      throw new ManagedConfigError(
        `${setting} must be a whole number from 1 to 999999. Set it to the limit, or unset it for the default.`,
        { setting },
      );
    limits[key] = Number(env[setting]);
  }
  return Object.freeze(limits);
}

// The restore test limit in days: null when there is none, undefined when the
// setting is not one Atlas accepts (loadManagedConfig refuses it).
function restoreTestDaysFrom(env) {
  const value = env[RESTORE_TEST_DAYS_ENVIRONMENT];
  if (!present(value) || value === "0") return null;
  return /^[1-9][0-9]{0,3}$/.test(value) && +value <= RESTORE_TEST_DAYS_MAX
    ? +value
    : undefined;
}

// The days a table's changes are kept: null when unset (the default),
// undefined when the setting is not one Atlas accepts (loadManagedConfig
// refuses it).
function tableChangesDaysFrom(env) {
  const value = env[TABLE_CHANGES_DAYS_ENVIRONMENT];
  if (!present(value)) return null;
  return /^[1-9][0-9]{0,3}$/.test(value) &&
    +value >= TABLE_CHANGES_DAYS.min &&
    +value <= TABLE_CHANGES_DAYS.max
    ? +value
    : undefined;
}

// The mail settings; the SMTP password is non-enumerable, as `services`.
function mailSettingsFrom(env) {
  const value = (key) => env[MAIL_ENVIRONMENT[key]] ?? "";
  const smtpKeys = ["host", "port", "tls", "user", "password", "from"];
  const smtp = smtpKeys.some((key) => present(env[MAIL_ENVIRONMENT[key]]))
    ? Object.fromEntries(
        smtpKeys
          .filter((key) => key !== "password")
          .map((key) => [key, value(key)]),
      )
    : null;
  if (smtp)
    Object.defineProperty(smtp, "password", { value: value("password") });
  return Object.freeze({
    adapter: value("adapter"),
    ...(smtp ? { smtp } : {}),
  });
}

/** The server's rule for one release metadata value (shared with the About tab's parser). */
const RELEASE_METADATA = /^[a-zA-Z0-9._+-]{1,128}$/;

function releaseMetadata(env, name) {
  const value = env[name];
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || !RELEASE_METADATA.test(value))
    throw new Error("Invalid release metadata configuration.");
  return value;
}

/**
 * DG-389 (contract A2): the release `GET /api/version` names, each member a string or null.
 * The image build bakes ATLAS_VERSION (semantic version), ATLAS_BUILD (date name
 * `1.<yymmdd>.<hhmmss>`) and ATLAS_COMMIT (40 hex) from scripts/release/version.mjs.
 * The deploy-time ATLAS_RELEASE_VERSION and ATLAS_RELEASE_COMMIT win over the baked build
 * and commit when set: production names a revision when it rolls it out, and announcements
 * and feedback already key on that name. An empty value counts as unset.
 * @returns {{version: string|null, build: string|null, commit: string|null}}
 */
export function releaseFromEnv(env = process.env) {
  return Object.freeze({
    version: releaseMetadata(env, "ATLAS_VERSION"),
    build:
      releaseMetadata(env, "ATLAS_RELEASE_VERSION") ??
      releaseMetadata(env, "ATLAS_BUILD"),
    commit:
      releaseMetadata(env, "ATLAS_RELEASE_COMMIT") ??
      releaseMetadata(env, "ATLAS_COMMIT"),
  });
}

/**
 * DG-522 (API contract 1.62.0): the edition `GET /api/version` names beside the Atlas release,
 * each member a string or null. An edition image (edition-template/Dockerfile) bakes
 * ATLAS_EDITION (the edition's id, its `org.atlas.edition` label) and ATLAS_EDITION_VERSION
 * (the edition's own version, its `org.atlas.edition.version` label); Atlas's own image sets
 * neither, so both are null. An empty value counts as unset.
 * @returns {{name: string|null, version: string|null}}
 */
export function editionFromEnv(env = process.env) {
  return Object.freeze({
    name: releaseMetadata(env, "ATLAS_EDITION"),
    version: releaseMetadata(env, "ATLAS_EDITION_VERSION"),
  });
}

/** DG-398: the setting that names how people are admitted. */
export const ADMISSION_POLICY_ENVIRONMENT = "ATLAS_ADMISSION_POLICY";
/**
 * DG-398 (owner decision 2026-11-21): the admission forms Atlas builds.
 * `invitation` (an administrator invites an address; the invited person
 * accepts a link or signs in with Google under that address) for Better Auth
 * without single sign-on; `directory-groups` (membership of an approved
 * directory group) for Entra, the development identity and Better Auth with
 * single sign-on. `domain` and `open` are not built, and no setting admits
 * everyone.
 */
export const ADMISSION_POLICIES = Object.freeze([
  "directory-groups",
  "invitation",
]);

/**
 * DG-398: the deployment's admission form. Unset, empty or blank means the
 * form its sign-in method has; a set value must name that same form, so a
 * deployment never starts with no form, with an unbuilt one (`domain`,
 * `open`), or with one its sign-in method cannot enforce. Throws a
 * ManagedConfigError naming the setting; the value (not a secret) is named
 * up to 64 characters.
 */
export function admissionPolicyFor(env = process.env) {
  const sso =
    env.ATLAS_IDENTITY_PROVIDER === "better-auth" &&
    Object.values(BETTER_AUTH_SSO_ENVIRONMENT).some((name) =>
      present(env[name]),
    );
  const expected =
    env.ATLAS_IDENTITY_PROVIDER === "better-auth" && !sso
      ? "invitation"
      : "directory-groups";
  const set = env[ADMISSION_POLICY_ENVIRONMENT];
  if (typeof set !== "string" || set.trim() === "") return expected;
  const value = set.trim();
  if (value === expected) return expected;
  const shown = JSON.stringify(value.slice(0, 64));
  throw new ManagedConfigError(
    ADMISSION_POLICIES.includes(value)
      ? `ATLAS_ADMISSION_POLICY is set to ${shown}, which this sign-in method does not enforce. Set it to ${expected}, or unset it for the default.`
      : `ATLAS_ADMISSION_POLICY is set to ${shown}, which is not an admission form Atlas builds. Set it to ${expected}, or unset it for the default.`,
    { setting: ADMISSION_POLICY_ENVIRONMENT, value: value.slice(0, 64) },
  );
}

/** Environment config is deployment metadata, never identity or readiness proof. */
export function loadManagedConfig(
  env = process.env,
  { storedSetupFollows = false } = {},
) {
  const host = env.ATLAS_HOST ?? "127.0.0.1";
  const portText = env.PORT ?? "6181";
  if (!/^[a-zA-Z0-9.:-]{1,253}$/.test(host))
    throw new Error("Invalid ATLAS_HOST configuration.");
  if (!/^\d{1,5}$/.test(portText) || +portText < 1 || +portText > 65535)
    throw new Error("Invalid PORT configuration.");
  const distDir = env.ATLAS_DIST_DIR ?? defaultDist;
  if (typeof distDir !== "string" || !distDir || distDir.includes("\0"))
    throw new Error("Invalid ATLAS_DIST_DIR configuration.");
  const config = {
    host,
    port: +portText,
    distDir: resolve(distDir),
    releaseVersion: releaseMetadata(env, "ATLAS_RELEASE_VERSION"),
    releaseCommit: releaseMetadata(env, "ATLAS_RELEASE_COMMIT"),
    release: releaseFromEnv(env),
    edition: editionFromEnv(env),
  };
  // DG-403: storage is the one port whose bad setting stops the server.
  if (
    env[STORAGE_ENVIRONMENT] !== undefined &&
    env[STORAGE_ENVIRONMENT] !== "" &&
    !STORAGE_ADAPTERS.includes(env[STORAGE_ENVIRONMENT])
  )
    throw new Error("ATLAS_STORAGE accepts only database.");
  // DG-403 (owner 2026-11-30): an `ATLAS_MAIL` that names no adapter stops
  // the server, naming the value, instead of quietly composing `none`. Unset,
  // empty or blank keeps the default; surrounding spaces are ignored, as
  // mail.mjs's mailConfigFrom does.
  // The value is not a secret; at most its first 64 characters are named.
  const mailAdapter = env[MAIL_ENVIRONMENT.adapter];
  if (
    typeof mailAdapter === "string" &&
    mailAdapter.trim() !== "" &&
    !MAIL_ADAPTERS.includes(mailAdapter.trim())
  ) {
    const value = mailAdapter.trim().slice(0, 64);
    throw new ManagedConfigError(
      `ATLAS_MAIL is set to ${JSON.stringify(value)}, which is not a mail adapter. Set it to graph-delegated, smtp or none, or unset it for the default.`,
      { setting: MAIL_ENVIRONMENT.adapter, value },
    );
  }
  // DG-64 S3a: the connection tests' private-network policy is exactly
  // `allow` or `deny` (unset or empty: `allow`); anything else stops the
  // server, naming at most the value's first 64 characters (not a secret).
  const probePrivate = env[PROBE_PRIVATE_NETWORKS_ENVIRONMENT];
  if (present(probePrivate) && !PROBE_PRIVATE_NETWORKS.includes(probePrivate)) {
    const value = probePrivate.slice(0, 64);
    throw new ManagedConfigError(
      `${PROBE_PRIVATE_NETWORKS_ENVIRONMENT} is set to ${JSON.stringify(value)}, which Atlas does not know. Set it to allow or deny, or unset it for the default (allow).`,
      { setting: PROBE_PRIVATE_NETWORKS_ENVIRONMENT, value },
    );
  }
  // DG-557: the conversion job's switch is exactly `on` or `off` (unset or
  // empty: off); a typo must not leave the operator believing it runs.
  const chartConversion = env[CHART_CONVERSION_ENVIRONMENT];
  if (
    present(chartConversion) &&
    !CHART_CONVERSION_VALUES.includes(chartConversion)
  ) {
    const value = chartConversion.slice(0, 64);
    throw new ManagedConfigError(
      `${CHART_CONVERSION_ENVIRONMENT} is set to ${JSON.stringify(value)}, which Atlas does not know. Set it to on or off, or unset it for the default (off).`,
      { setting: CHART_CONVERSION_ENVIRONMENT, value },
    );
  }
  // DG-615: the erasure switch is exactly `on` or `off` (unset or empty:
  // off); a typo must not leave the operator believing either way.
  const tableErasure = env[TABLE_ERASURE_ENVIRONMENT];
  if (present(tableErasure) && !TABLE_ERASURE_VALUES.includes(tableErasure)) {
    const value = tableErasure.slice(0, 64);
    throw new ManagedConfigError(
      `${TABLE_ERASURE_ENVIRONMENT} is set to ${JSON.stringify(value)}, which Atlas does not know. Set it to on or off, or unset it for the default (off).`,
      { setting: TABLE_ERASURE_ENVIRONMENT, value },
    );
  }
  // DG-589: the live table switch, by the same rule; its limits are checked
  // even while it is off, so switching it on never meets a hidden typo.
  const tableLive = env[TABLE_LIVE_ENVIRONMENT];
  if (present(tableLive) && !TABLE_LIVE_VALUES.includes(tableLive)) {
    const value = tableLive.slice(0, 64);
    throw new ManagedConfigError(
      `${TABLE_LIVE_ENVIRONMENT} is set to ${JSON.stringify(value)}, which Atlas does not know. Set it to on or off, or unset it for the default (off).`,
      { setting: TABLE_LIVE_ENVIRONMENT, value },
    );
  }
  tableLiveLimitsFrom(env);
  if (restoreTestDaysFrom(env) === undefined) {
    const value = String(env[RESTORE_TEST_DAYS_ENVIRONMENT]).slice(0, 64);
    throw new ManagedConfigError(
      `${RESTORE_TEST_DAYS_ENVIRONMENT} is set to ${JSON.stringify(value)}. Set it to a whole number of days from 1 to ${RESTORE_TEST_DAYS_MAX}, or to 0 for no reminder.`,
      { setting: RESTORE_TEST_DAYS_ENVIRONMENT, value },
    );
  }
  if (tableChangesDaysFrom(env) === undefined) {
    const value = String(env[TABLE_CHANGES_DAYS_ENVIRONMENT]).slice(0, 64);
    throw new ManagedConfigError(
      `${TABLE_CHANGES_DAYS_ENVIRONMENT} is set to ${JSON.stringify(value)}. Set it to a whole number of days from ${TABLE_CHANGES_DAYS.min} to ${TABLE_CHANGES_DAYS.max}, or unset it for ${TABLE_CHANGES_DAYS.default}.`,
      { setting: TABLE_CHANGES_DAYS_ENVIRONMENT, value },
    );
  }
  // The change stream's lifetime: whole milliseconds within the bounds, or
  // unset; anything else stops the server, naming the value (not a secret).
  const lifetimeText = env[EVENT_STREAM_LIFETIME_ENVIRONMENT];
  if (present(lifetimeText)) {
    const lifetime = integer(lifetimeText);
    const { min, max } = EVENT_STREAM_LIFETIME_BOUNDS;
    if (!(lifetime >= min && lifetime <= max)) {
      const value = lifetimeText.slice(0, 64);
      throw new ManagedConfigError(
        `${EVENT_STREAM_LIFETIME_ENVIRONMENT} is set to ${JSON.stringify(value)}. Set it to whole milliseconds from ${min} to ${max}, or unset it for the default (${max}).`,
        { setting: EVENT_STREAM_LIFETIME_ENVIRONMENT, value },
      );
    }
  }
  // DG-397 (owner 2026-11-29): Google sign-in needs both of its keys; one
  // alone is a half-done setup, so the server does not start, naming the
  // missing key (the value of the other is never named).
  if (env.ATLAS_IDENTITY_PROVIDER === "better-auth") {
    const set = Object.values(BETTER_AUTH_GOOGLE_ENVIRONMENT).filter((name) =>
      present(env[name]),
    );
    if (set.length === 1) {
      const missing = Object.values(BETTER_AUTH_GOOGLE_ENVIRONMENT).find(
        (name) => !set.includes(name),
      );
      throw new Error(
        `${missing} is not set. Sign-in with Google needs both ATLAS_AUTH_GOOGLE_CLIENT_ID and ATLAS_AUTH_GOOGLE_CLIENT_SECRET; set ${missing}, or unset ${set[0]} for email and password only.`,
      );
    }
    // DG-509: `true` or `false` (unset or empty is `true`); and email and
    // password off for everyone but the owner needs another way for them
    // to sign in, Google or single sign-on, as the setup wizard requires.
    const passwordKey = BETTER_AUTH_EMAIL_PASSWORD_ENVIRONMENT;
    const passwordValue = env[passwordKey];
    if (
      present(passwordValue) &&
      passwordValue !== "true" &&
      passwordValue !== "false"
    )
      throw new ManagedConfigError(
        `${passwordKey} is set to ${JSON.stringify(passwordValue)}. Set it to true or false, or unset it for email and password for everyone.`,
        { setting: passwordKey, value: passwordValue },
      );
    // Checked on the environment the server runs with: a start that still
    // reads the stored setup (`storedSetupFollows`, setup-apply.mjs) checks
    // it after the stored Google or single sign-on settings are in.
    if (
      !storedSetupFollows &&
      passwordValue === "false" &&
      set.length === 0 &&
      !Object.values(BETTER_AUTH_SSO_ENVIRONMENT).some((name) =>
        present(env[name]),
      )
    )
      throw new ManagedConfigError(
        `${passwordKey} is false, but neither sign-in with Google nor single sign-on is set up, so only the owner could sign in. Set up sign-in with Google (ATLAS_AUTH_GOOGLE_CLIENT_ID and ATLAS_AUTH_GOOGLE_CLIENT_SECRET), or unset ${passwordKey}.`,
        { setting: passwordKey, value: passwordValue },
      );
    // DG-399: single sign-on needs its protocol's four required keys
    // together; an optional key alone is a half-done setup too. Names the
    // first missing required key, never a value.
    const ssoSet = Object.values(BETTER_AUTH_SSO_ENVIRONMENT).filter((name) =>
      present(env[name]),
    );
    const protocol = ssoProtocol(env);
    const protocolKey = BETTER_AUTH_SSO_ENVIRONMENT.protocol;
    if (protocol !== "oidc" && protocol !== "saml")
      throw new Error(
        `${protocolKey} must be oidc or saml. Set it to saml for single sign-on over SAML, or unset it for OpenID Connect.`,
      );
    const other = protocol === "saml" ? "oidc" : "saml";
    const foreign = SSO_ONLY[other]
      .map((key) => BETTER_AUTH_SSO_ENVIRONMENT[key])
      .find((name) => present(env[name]));
    if (foreign && protocol === "oidc")
      throw new Error(
        `${protocolKey} is not set to saml. ${foreign} is a SAML key; set ${protocolKey}=saml for single sign-on over SAML, or unset every ATLAS_AUTH_SSO_SAML_ key.`,
      );
    if (foreign)
      throw new Error(
        `${foreign} is an OpenID Connect key and ${protocolKey} is saml; unset ${foreign}, or unset ${protocolKey} for OpenID Connect.`,
      );
    const ssoMissing = SSO_REQUIRED[protocol]
      .map((key) => BETTER_AUTH_SSO_ENVIRONMENT[key])
      .find((name) => !present(env[name]));
    if (ssoSet.length && ssoMissing)
      throw new Error(
        protocol === "saml"
          ? `${ssoMissing} is not set. Single sign-on over SAML needs ATLAS_AUTH_SSO_SAML_ENTRY_POINT, ATLAS_AUTH_SSO_SAML_IDP_CERT, ATLAS_AUTH_SSO_SAML_IDP_ENTITY_ID and ATLAS_AUTH_SSO_ADMISSION_GROUPS; set ${ssoMissing}, or unset every ATLAS_AUTH_SSO_ key for no single sign-on.`
          : `${ssoMissing} is not set. Single sign-on needs ATLAS_AUTH_SSO_ISSUER, ATLAS_AUTH_SSO_CLIENT_ID, ATLAS_AUTH_SSO_CLIENT_SECRET and ATLAS_AUTH_SSO_ADMISSION_GROUPS; set ${ssoMissing}, or unset every ATLAS_AUTH_SSO_ key for no single sign-on.`,
      );
  }
  // DG-398 (owner 2026-11-21): every deployment admits by exactly one form,
  // and a value Atlas does not build stops the start, naming the key.
  admissionPolicyFor(env);
  // Non-enumerable: service inputs carry secrets and must never be serialized,
  // spread into logs, or copied by accident.
  Object.defineProperty(config, "services", {
    value: servicesFrom(env),
    enumerable: false,
  });
  // DG-401 slice C1: the organization names that override the pack's
  // (organizationOverride); non-enumerable, as `services`.
  Object.defineProperty(config, "organization", {
    value: Object.freeze({
      name: plainName(env[ORGANIZATION_ENVIRONMENT.name]),
      shortName: plainName(env[ORGANIZATION_ENVIRONMENT.shortName]),
    }),
    enumerable: false,
  });
  return Object.freeze(config);
}

// One line of plain text: control and format characters (CR and LF among
// them) become spaces; blank is none.
export function plainName(value) {
  if (!present(value)) return null;
  const text = value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").trim();
  return text && text.isWellFormed() ? text : null;
}

/**
 * DG-401 slice C1 (owner decision 2026-11-30): the organization's name and
 * short name that override the organization pack's, each null when not
 * set. They come from ATLAS_ORGANIZATION_NAME and
 * ATLAS_ORGANIZATION_SHORT_NAME, which the stored setup values fill when the
 * environment does not set them (setup-apply.mjs). Plain text on one line,
 * never HTML: whoever shows it escapes it.
 */
export function organizationOverride(config) {
  return Object.freeze({
    name: config?.organization?.name ?? null,
    shortName: config?.organization?.shortName ?? null,
  });
}
