import { createHash } from "node:crypto";
import { BETTER_AUTH_SSO_ENVIRONMENT as SSO_ENV } from "./config.mjs";
import {
  SAML_CERT_MAX,
  SsoSettingError,
  validateSingleSignOn,
} from "./identity-config.mjs";
import { smtpConfigFrom } from "./mail-smtp.mjs";

/**
 * DG-401 slice B: the setup wizard's sign-in and mail settings, without I/O.
 *
 * One table (FIELDS) names each wizard field, the deployment setting that
 * stores it and the environment key that fixes it. An environment key always
 * wins (contract D, D5): the state names it, and a draft may omit such a
 * field or repeat its value, never change it. A secret's value never comes
 * back; a draft's empty secret means "keep the one held" (the environment's,
 * else the stored one).
 *
 * The connection values (who Atlas signs in with, and the SMTP server it
 * sends through) are what a test proves. `signInFrom` and `mailFrom` resolve
 * a draft into those values and a digest of them; the wizard saves sign-in or
 * SMTP settings only when that digest equals the one of the last passed test
 * (owner decision 2026-11-30). Admission, domains, groups and the other
 * choices are not part of the digest, so changing them needs no new test.
 */

/**
 * A plain sentence a person must act on (the route answers 422 with
 * `code`, `validation-failed` unless a caller must tell this refusal apart).
 */
export class ConnectionError extends Error {
  constructor(message, code = "validation-failed") {
    super(message);
    this.name = "ConnectionError";
    this.code = code;
  }
}

/**
 * DG-401 (owner decision 2026-11-29, carried out with the email-and-password
 * slice): personal sign-in needs at least one way to sign in, Google or
 * email and password. The code the route answers when neither is on.
 */
export const NO_SIGN_IN_METHOD = "no-sign-in-method";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GOOGLE_CLIENT = /^[A-Za-z0-9-]{1,200}\.apps\.googleusercontent\.com$/;
const DOMAIN =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const SECRET = /^[\x21-\x7e]{1,1024}$/;
const MAX_LIST = 50;

const bool = Object.freeze({
  fromEnvironment: null,
  toStored: (value) => (value ? "true" : "false"),
  fromStored: (value) => value === "true",
});

/**
 * Every field: its place in the draft and state (`group`, `field`), stored
 * key, environment key (if any), kind, default and, for an environment value
 * that is spelled differently from the wizard's, how to read it.
 */
const FIELDS = Object.freeze([
  {
    group: "signIn",
    field: "provider",
    key: "sign-in.provider",
    env: "ATLAS_IDENTITY_PROVIDER",
    kind: "text",
  },
  {
    group: "signIn",
    field: "admission",
    key: "sign-in.admission",
    kind: "text",
  },
  { group: "signIn", field: "domains", key: "sign-in.domains", kind: "text" },
  {
    group: "entra",
    field: "tenantId",
    key: "entra.tenant-id",
    env: "ATLAS_ENTRA_TENANT_ID",
    kind: "text",
  },
  {
    group: "entra",
    field: "clientId",
    key: "entra.client-id",
    env: "ATLAS_ENTRA_CLIENT_ID",
    kind: "text",
  },
  {
    group: "entra",
    field: "clientSecret",
    key: "entra.client-secret",
    env: "ATLAS_ENTRA_CLIENT_SECRET",
    kind: "secret",
  },
  {
    group: "entra",
    field: "eligibilityGroupIds",
    key: "entra.eligibility-group-ids",
    env: "ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS",
    kind: "text",
  },
  {
    group: "entra",
    field: "nestedGroups",
    key: "entra.nested-groups",
    env: "ATLAS_ENTRA_MEMBERSHIP_MODE",
    kind: "boolean",
    fromEnvironment: (value) => value === "transitive",
  },
  {
    group: "entra",
    field: "directoryAccess",
    key: "entra.directory-access",
    env: "ATLAS_ENTRA_DIRECTORY_ACCESS",
    kind: "text",
    initial: "application",
  },
  {
    group: "entra",
    field: "peopleSearch",
    key: "entra.people-search",
    env: "ATLAS_ENTRA_PRINCIPAL_SEARCH",
    kind: "boolean",
    fromEnvironment: (value) => value === "true",
  },
  {
    group: "entra",
    field: "readinessObjectId",
    key: "entra.readiness-object-id",
    env: "ATLAS_ENTRA_READINESS_OBJECT_ID",
    kind: "text",
  },
  {
    group: "personal",
    field: "googleClientId",
    key: "google.client-id",
    env: "ATLAS_AUTH_GOOGLE_CLIENT_ID",
    kind: "text",
  },
  {
    group: "personal",
    field: "googleClientSecret",
    key: "google.client-secret",
    env: "ATLAS_AUTH_GOOGLE_CLIENT_SECRET",
    kind: "secret",
  },
  {
    group: "personal",
    field: "emailPassword",
    key: "personal.email-password",
    // DG-509: applied at start like the others; `false` leaves email and
    // password to the owner alone (unset or empty is `true`, config.mjs).
    env: "ATLAS_AUTH_EMAIL_PASSWORD",
    kind: "boolean",
    fromEnvironment: (value) => value !== "false",
  },
  {
    group: "personal",
    field: "requireVerifiedEmail",
    key: "personal.require-verified-email",
    kind: "boolean",
    initial: true,
  },
  // DG-399 D1: enterprise single sign-on (sign-in kind `enterprise-sso`,
  // which runs as ATLAS_IDENTITY_PROVIDER=better-auth). `protocol` marks the
  // fields only one protocol reads; the other protocol's stored fields are
  // never applied (environmentFromStored).
  {
    group: "sso",
    field: "protocol",
    key: "sso.protocol",
    env: SSO_ENV.protocol,
    kind: "text",
    initial: "oidc",
  },
  {
    group: "sso",
    field: "issuer",
    key: "sso.issuer",
    env: SSO_ENV.issuer,
    kind: "text",
    protocol: "oidc",
  },
  {
    group: "sso",
    field: "clientId",
    key: "sso.client-id",
    env: SSO_ENV.clientId,
    kind: "text",
    protocol: "oidc",
  },
  {
    group: "sso",
    field: "clientSecret",
    key: "sso.client-secret",
    env: SSO_ENV.clientSecret,
    kind: "secret",
    protocol: "oidc",
  },
  {
    group: "sso",
    field: "samlEntryPoint",
    key: "sso.saml-entry-point",
    env: SSO_ENV.samlEntryPoint,
    kind: "text",
    protocol: "saml",
  },
  {
    // Public: the identity provider's signing certificate, stored plain.
    group: "sso",
    field: "samlIdpCert",
    key: "sso.saml-idp-cert",
    env: SSO_ENV.samlIdpCert,
    kind: "text",
    protocol: "saml",
    max: SAML_CERT_MAX,
  },
  {
    group: "sso",
    field: "samlIdpEntityId",
    key: "sso.saml-idp-entity-id",
    env: SSO_ENV.samlIdpEntityId,
    kind: "text",
    protocol: "saml",
  },
  {
    group: "sso",
    field: "admissionGroups",
    key: "sso.admission-groups",
    env: SSO_ENV.admissionGroups,
    kind: "text",
  },
  {
    group: "sso",
    field: "administratorGroups",
    key: "sso.admin-groups",
    env: SSO_ENV.administratorGroups,
    kind: "text",
  },
  {
    group: "sso",
    field: "groupsClaim",
    key: "sso.groups-claim",
    env: SSO_ENV.groupsClaim,
    kind: "text",
    initial: "groups",
  },
  {
    group: "mail",
    field: "adapter",
    key: "mail.adapter",
    env: "ATLAS_MAIL",
    kind: "text",
  },
  {
    group: "smtp",
    field: "host",
    key: "mail.smtp-host",
    env: "ATLAS_MAIL_SMTP_HOST",
    kind: "text",
  },
  {
    group: "smtp",
    field: "port",
    key: "mail.smtp-port",
    env: "ATLAS_MAIL_SMTP_PORT",
    kind: "text",
  },
  {
    group: "smtp",
    field: "security",
    key: "mail.smtp-security",
    env: "ATLAS_MAIL_SMTP_TLS",
    kind: "text",
    initial: "starttls",
    // The server's `implicit` is the wizard's `tls`.
    fromEnvironment: (value) => (value === "implicit" ? "tls" : value),
  },
  {
    group: "smtp",
    field: "username",
    key: "mail.smtp-username",
    env: "ATLAS_MAIL_SMTP_USER",
    kind: "text",
  },
  {
    group: "smtp",
    field: "password",
    key: "mail.smtp-password",
    env: "ATLAS_MAIL_SMTP_PASSWORD",
    kind: "secret",
  },
  {
    group: "smtp",
    field: "sender",
    key: "mail.smtp-sender",
    env: "ATLAS_MAIL_SMTP_FROM",
    kind: "text",
  },
]);

/** The stored keys of every sign-in and mail setting. */
export const CONNECTION_SETTING_KEYS = Object.freeze(
  FIELDS.map((field) => field.key),
);

/**
 * DG-401 slice C1: the environment a completed setup's stored settings
 * stand for, `{ [environment key]: value }`, each in the spelling the
 * environment uses (nested groups `transitive` or `direct`, people search
 * and email and password `true` or `false`, the SMTP security `tls` as
 * `implicit`). `stored` maps a stored key to its value, secrets opened. A
 * field without an environment key (admission, domains, verified email)
 * has none here.
 *
 * DG-399 D1: a stored `enterprise-sso` stands for
 * ATLAS_IDENTITY_PROVIDER=better-auth plus the stored single sign-on keys.
 * Those keys stand for nothing under another stored kind (a setup that
 * moved away from single sign-on keeps the rows, which the runtime may not
 * delete), and a key only the other protocol reads stands for nothing
 * either. A stored key the environment also sets is dropped later
 * (storedEnvironment), key by key.
 *
 * A stored `enterprise-sso` always stands for its protocol key
 * (ATLAS_AUTH_SSO_PROTOCOL, the stored protocol or else `oidc`), even
 * when no single sign-on row is stored (every field came from the
 * environment at save, and those keys were later removed): the start then
 * stops on its missing-key check, naming the first missing key, instead
 * of running personal sign-in in silence (review D1 round 1).
 */
export function environmentFromStored(stored) {
  const environment = {};
  const sso = stored.get(fieldOf("signIn", "provider").key) === SSO_KIND;
  const protocol = stored.get(fieldOf("sso", "protocol").key) || "oidc";
  for (const field of FIELDS) {
    if (field.env === undefined || !stored.has(field.key)) continue;
    if (field.group === "sso" && !sso) continue;
    if (field.protocol !== undefined && field.protocol !== protocol) continue;
    const raw =
      field.field === "provider" && stored.get(field.key) === SSO_KIND
        ? "better-auth"
        : stored.get(field.key);
    // A blank stored value (Google's client ID when Google is off) sets
    // nothing: the key stays unset, as if never stored.
    if (raw === "") continue;
    // Google turned off in the wizard (a blank stored client ID): a secret
    // an earlier Google setup stored is not applied with it.
    if (
      field.field === "googleClientSecret" &&
      stored.get(fieldOf("personal", "googleClientId").key) === ""
    )
      continue;
    environment[field.env] =
      field.field === "nestedGroups"
        ? bool.fromStored(raw)
          ? "transitive"
          : "direct"
        : field.field === "security" && raw === "tls"
          ? "implicit"
          : raw;
  }
  if (sso) environment[SSO_ENV.protocol] ??= protocol;
  return environment;
}
/** The environment key a stored setting stands for, or undefined. */
export function environmentKeyOf(key) {
  return FIELDS.find((field) => field.key === key)?.env;
}

const fieldOf = (group, name) =>
  FIELDS.find((field) => field.group === group && field.field === name);

/** DG-399 D1: the wizard's sign-in kind for enterprise single sign-on. */
const SSO_KIND = "enterprise-sso";
const SSO_FIELDS = FIELDS.filter((field) => field.group === "sso");

const LABELS = Object.freeze({
  provider: "The sign-in kind",
  admission: "Who may sign in",
  domains: "The allowed domains",
  tenantId: "The tenant ID",
  clientId: "The application (client) ID",
  clientSecret: "The client secret",
  eligibilityGroupIds: "The eligible group IDs",
  nestedGroups: "Nested groups",
  directoryAccess: "The directory access",
  peopleSearch: "People search",
  readinessObjectId: "The readiness object ID",
  googleClientId: "The Google client ID",
  googleClientSecret: "The Google client secret",
  emailPassword: "Email and password",
  requireVerifiedEmail: "Verified email",
  adapter: "The mail kind",
  host: "The SMTP server",
  port: "The SMTP port",
  security: "The SMTP security",
  username: "The SMTP username",
  password: "The SMTP password",
  sender: "The sender address",
  // DG-399 D1: by `group.field`, where a field name repeats another group's.
  "sso.protocol": "The single sign-on protocol",
  "sso.issuer": "The single sign-on issuer",
  "sso.clientId": "The single sign-on client ID",
  "sso.clientSecret": "The single sign-on client secret",
  "sso.samlEntryPoint": "The SAML sign-on address",
  "sso.samlIdpCert": "The SAML signing certificate",
  "sso.samlIdpEntityId": "The SAML identity provider entity ID",
  "sso.admissionGroups": "The admission groups",
  "sso.administratorGroups": "The administrator groups",
  "sso.groupsClaim": "The groups claim",
});
const labelOf = (field) =>
  LABELS[`${field.group}.${field.field}`] ?? LABELS[field.field];

/**
 * Reads one field for `sources` (`{ environment, secrets, stored }`, where
 * `stored` is a Map of opened values): `{ value, fixed, envKey, held }`.
 * `value` is the wizard's spelling; a secret's `value` is the real secret
 * (for a test), never sent to the wizard.
 */
function read(field, sources) {
  const result = readRaw(field, sources);
  return field.field === "provider" && field.group === "signIn"
    ? { ...result, value: providerShown(result, sources) }
    : result;
}

/**
 * DG-399 D1: enterprise single sign-on runs as the `better-auth` kind, so a
 * `better-auth` sign-in is shown as `enterprise-sso` when an environment
 * single sign-on key is set (the start turns it on), or when the
 * environment fixes `better-auth` and setup stored `enterprise-sso`.
 */
function providerShown({ value, fixed }, sources) {
  if (value !== "better-auth") return value;
  if (ssoEnvironmentKey(sources) !== undefined) return SSO_KIND;
  return fixed &&
    sources.stored.get(fieldOf("signIn", "provider").key) === SSO_KIND
    ? SSO_KIND
    : value;
}

/** The first single sign-on key the environment sets, or undefined. */
function ssoEnvironmentKey({ environment, secrets }) {
  return SSO_FIELDS.find((field) =>
    Object.hasOwn(field.kind === "secret" ? secrets : environment, field.env),
  )?.env;
}

function readRaw(field, { environment, secrets, stored }) {
  const source = field.kind === "secret" ? secrets : environment;
  const fixed = field.env !== undefined && Object.hasOwn(source, field.env);
  if (fixed) {
    const raw = source[field.env];
    const value =
      field.kind === "boolean"
        ? (field.fromEnvironment ?? ((v) => v === "true"))(raw)
        : field.fromEnvironment
          ? field.fromEnvironment(raw)
          : raw;
    return { value, fixed: true, envKey: field.env, held: true };
  }
  const raw = stored.get(field.key);
  if (raw === undefined)
    return {
      value:
        field.initial ??
        (field.kind === "boolean"
          ? false
          : field.kind === "secret"
            ? null
            : ""),
      fixed: false,
      held: false,
    };
  return {
    value: field.kind === "boolean" ? bool.fromStored(raw) : raw,
    fixed: false,
    held: true,
  };
}

/**
 * DG-399 D4: with no sign-in kind in the environment or the store, an
 * environment single sign-on key shows the wizard `enterprise-sso`, so a
 * deployment that sets single sign-on only by its keys opens the wizard on
 * it. Only the wizard's view: a save and the finish still read no kind
 * (review D4 round 1), so the kind is stored before setup can finish.
 */
function suggested(field, { value, fixed }, sources) {
  return field.group === "signIn" &&
    field.field === "provider" &&
    !fixed &&
    !sources.stored.has(field.key) &&
    ssoEnvironmentKey(sources) !== undefined
    ? SSO_KIND
    : value;
}

/** One field as the wizard's state shows it. */
function settingOf(field, sources) {
  const result = read(field, sources);
  const { fixed, envKey, held } = result;
  const value = suggested(field, result, sources);
  return {
    value: field.kind === "secret" ? "" : value,
    source: fixed ? { kind: "environment", key: envKey } : { kind: "stored" },
    ...(field.kind === "secret" ? { secret: true, secretSet: held } : {}),
  };
}

/** The `signIn` and `mail` sections of the wizard's state. */
export function connectionState(sources) {
  const group = (name) =>
    Object.fromEntries(
      FIELDS.filter((field) => field.group === name).map((field) => [
        field.field,
        settingOf(field, sources),
      ]),
    );
  return {
    signIn: {
      ...group("signIn"),
      entra: group("entra"),
      personal: group("personal"),
      sso: group("sso"),
    },
    mail: { ...group("mail"), smtp: group("smtp") },
  };
}

/**
 * The value a draft gives `field`, checked against the environment: a fixed
 * field may be omitted or repeated, never changed. A secret's `""` (or
 * omission) keeps the one held. Returns `{ value, write }`; `write` is the
 * stored text to write, or undefined to leave it.
 */
function take(field, draftValue, sources) {
  if (field.group === "signIn" && field.field === "provider")
    return takeProvider(field, draftValue, sources);
  const current = read(field, sources);
  const label = labelOf(field);
  if (current.fixed) {
    const unchanged =
      draftValue === undefined ||
      (field.kind === "secret"
        ? draftValue === ""
        : draftValue === current.value);
    if (!unchanged)
      throw new ConnectionError(
        `${label} is set by ${current.envKey}; change it there.`,
      );
    return { value: current.value };
  }
  if (field.kind === "secret") {
    if (draftValue === undefined || draftValue === "")
      return { value: current.value };
    if (typeof draftValue !== "string" || !SECRET.test(draftValue))
      throw new ConnectionError(
        `${label} has at most 1024 printable characters and no spaces.`,
      );
    return { value: draftValue, write: draftValue };
  }
  if (field.kind === "boolean") {
    if (draftValue === undefined) return { value: current.value };
    if (typeof draftValue !== "boolean")
      throw new ConnectionError(`${label} is on or off.`);
    return { value: draftValue, write: bool.toStored(draftValue) };
  }
  if (draftValue === undefined) return { value: current.value };
  if (typeof draftValue !== "string" || draftValue.length > (field.max ?? 4000))
    throw new ConnectionError(`${label} is not valid text.`);
  const value = draftValue.trim();
  return { value, write: value };
}

/**
 * DG-399 D1: the sign-in kind. Enterprise single sign-on is the
 * `better-auth` kind at start, so the environment's ATLAS_IDENTITY_PROVIDER
 * fixes it key by key: `better-auth` there still lets setup store
 * `better-auth` or `enterprise-sso` (both start as `better-auth`), and an
 * environment single sign-on key rules out `better-auth` (it would start
 * with single sign-on).
 */
function takeProvider(field, draftValue, sources) {
  const current = read(field, sources);
  const ssoKey = ssoEnvironmentKey(sources);
  if (draftValue === undefined) return { value: current.value };
  // Personal sign-in would start as single sign-on.
  if (ssoKey !== undefined && draftValue === "better-auth")
    throw new ConnectionError(
      `Personal sign-in is not available: ${ssoKey} is set, so Atlas starts with enterprise single sign-on. Unset every ATLAS_AUTH_SSO_ key for personal sign-in.`,
    );
  if (
    current.fixed &&
    current.envKey !== undefined &&
    readRaw(field, sources).value === "better-auth" &&
    (draftValue === "better-auth" || draftValue === SSO_KIND)
  )
    return { value: draftValue, write: draftValue };
  if (current.fixed) {
    if (draftValue !== current.value)
      throw new ConnectionError(
        `${labelOf(field)} is set by ${current.envKey}; change it there.`,
      );
    return { value: current.value };
  }
  if (typeof draftValue !== "string" || draftValue.length > 4000)
    throw new ConnectionError(`${labelOf(field)} is not valid text.`);
  const value = draftValue.trim();
  return { value, write: value };
}

const list = (text) =>
  text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const digestOf = (tag, values) =>
  createHash("sha256")
    .update(`atlas-setup-${tag}-v1\0${JSON.stringify(values)}`, "utf8")
    .digest();

const onlyKeys = (object, allowed, where) => {
  if (object === undefined) return {};
  if (!object || typeof object !== "object" || Array.isArray(object))
    throw new ConnectionError(`${where} is not valid.`);
  const extra = Object.keys(object).find((key) => !allowed.includes(key));
  if (extra)
    throw new ConnectionError(
      `${where} has no setting ${JSON.stringify(extra.slice(0, 32))}.`,
    );
  return object;
};

/**
 * A sign-in draft resolved: `{ connection, digest, entries }`.
 * `connection` holds what a test sign-in uses (`provider`, `clientId`,
 * `clientSecret`, and `tenantId` for Entra); `digest` the SHA-256 of exactly
 * those values; `entries` the settings a save writes (only with `full`, which
 * also checks the admission choices). Throws a ConnectionError.
 * `allowLoopbackIssuer` (off by default) is for enterprise single sign-on
 * only: see ssoSignInFrom.
 */
export function signInFrom(
  draft,
  sources,
  { full = false, allowLoopbackIssuer = false } = {},
) {
  const top = onlyKeys(
    draft,
    ["provider", "admission", "domains", "entra", "personal", "sso"],
    "The sign-in",
  );
  const taken = new Map();
  const takeField = (group, name, value) => {
    const field = fieldOf(group, name);
    const result = take(field, value, sources);
    taken.set(field, result);
    return result.value;
  };
  const provider = takeField("signIn", "provider", top.provider);
  if (provider === SSO_KIND)
    return ssoSignInFrom(top, sources, {
      full,
      taken,
      takeField,
      allowLoopbackIssuer: allowLoopbackIssuer === true,
    });
  if (provider !== "entra" && provider !== "better-auth")
    throw new ConnectionError(
      "Choose Microsoft Entra, personal sign-in or enterprise single sign-on.",
    );
  let connection;
  if (provider === "entra") {
    const entra = onlyKeys(
      top.entra,
      FIELDS.filter((f) => f.group === "entra").map((f) => f.field),
      "The Microsoft Entra settings",
    );
    const tenantId = takeField("entra", "tenantId", entra.tenantId);
    const clientId = takeField("entra", "clientId", entra.clientId);
    const clientSecret = takeField("entra", "clientSecret", entra.clientSecret);
    if (!GUID.test(tenantId))
      throw new ConnectionError(
        "The tenant ID is a GUID such as 00000000-0000-0000-0000-000000000000.",
      );
    if (!GUID.test(clientId))
      throw new ConnectionError(
        "The application (client) ID is a GUID such as 00000000-0000-0000-0000-000000000000.",
      );
    if (!clientSecret)
      throw new ConnectionError("The client secret is required.");
    connection = {
      provider,
      tenantId: tenantId.toLowerCase(),
      clientId: clientId.toLowerCase(),
      clientSecret,
    };
    if (full) {
      const groups = takeField(
        "entra",
        "eligibilityGroupIds",
        entra.eligibilityGroupIds,
      );
      if (
        list(groups).length > MAX_LIST ||
        !list(groups).every((g) => GUID.test(g))
      )
        throw new ConnectionError(
          `The eligible group IDs are up to ${MAX_LIST} GUIDs, separated by commas.`,
        );
      takeField("entra", "nestedGroups", entra.nestedGroups);
      const access = takeField(
        "entra",
        "directoryAccess",
        entra.directoryAccess,
      );
      if (access !== "application" && access !== "delegated")
        throw new ConnectionError(
          "The directory access is application or delegated.",
        );
      takeField("entra", "peopleSearch", entra.peopleSearch);
      const readiness = takeField(
        "entra",
        "readinessObjectId",
        entra.readinessObjectId,
      );
      if (readiness && !GUID.test(readiness))
        throw new ConnectionError("The readiness object ID is a GUID.");
    }
  } else {
    const personal = onlyKeys(
      top.personal,
      FIELDS.filter((f) => f.group === "personal").map((f) => f.field),
      "The personal sign-in settings",
    );
    const clientId = takeField(
      "personal",
      "googleClientId",
      personal.googleClientId,
    );
    const secretField = fieldOf("personal", "googleClientSecret");
    const clientSecret = takeField(
      "personal",
      "googleClientSecret",
      personal.googleClientSecret,
    );
    const emailPassword = takeField(
      "personal",
      "emailPassword",
      personal.emailPassword,
    );
    // Sign-in with Google is optional (owner decision 2026-11-29): a blank
    // client ID turns it off. A secret given or fixed without the ID is a
    // half-done setup, as at start (config.mjs).
    const google = clientId !== "";
    if (!google) {
      const secret = taken.get(secretField);
      const fixed = read(secretField, sources).fixed;
      if (secret.write !== undefined || fixed)
        throw new ConnectionError(
          fixed
            ? `Sign-in with Google needs a client ID: ${secretField.env} is set without one. Set the client ID, or unset ${secretField.env} for email and password only.`
            : "Sign-in with Google needs a client ID with its secret. Enter the client ID, or clear the secret for email and password only.",
        );
      if (!emailPassword)
        throw new ConnectionError(
          "Personal sign-in needs at least one way to sign in: turn on email and password, or set up sign-in with Google.",
          NO_SIGN_IN_METHOD,
        );
      // A secret stored by an earlier Google setup stays stored (the
      // runtime may not delete a setting) but counts for nothing: a blank
      // stored client ID drops it at start (environmentFromStored).
    } else {
      if (!GOOGLE_CLIENT.test(clientId))
        throw new ConnectionError(
          "The Google client ID ends in .apps.googleusercontent.com.",
        );
      if (!clientSecret)
        throw new ConnectionError("The Google client secret is required.");
    }
    connection = google
      ? { provider, clientId, clientSecret, emailPassword }
      : { provider, clientId: "", clientSecret: "", emailPassword };
    if (full) {
      takeField(
        "personal",
        "requireVerifiedEmail",
        personal.requireVerifiedEmail,
      );
    }
  }
  if (full) {
    const admission = takeField("signIn", "admission", top.admission);
    const allowed =
      provider === "entra"
        ? ["directory-groups", "invitation", "domain"]
        : ["invitation", "domain"];
    if (admission === "open")
      throw new ConnectionError("Open sign-up is not offered yet.");
    if (!allowed.includes(admission))
      throw new ConnectionError(
        provider === "entra"
          ? "Choose who may sign in: directory groups, invitation or domain."
          : "Choose who may sign in: invitation or domain.",
      );
    if (
      admission === "directory-groups" &&
      list(read(fieldOf("entra", "eligibilityGroupIds"), sources).value)
        .length === 0 &&
      list(taken.get(fieldOf("entra", "eligibilityGroupIds"))?.value ?? "")
        .length === 0
    )
      throw new ConnectionError(
        "Admission by directory groups needs at least one eligible group ID.",
      );
    const domains = list(
      takeField("signIn", "domains", top.domains).toLowerCase(),
    );
    if (domains.length > MAX_LIST || !domains.every((d) => DOMAIN.test(d)))
      throw new ConnectionError(
        `The allowed domains are up to ${MAX_LIST} names such as example.org, separated by commas.`,
      );
    if (admission === "domain" && domains.length === 0)
      throw new ConnectionError(
        "Admission by domain needs at least one domain.",
      );
    // Stored as checked: lower case, one ", " between names.
    const domainsTaken = taken.get(fieldOf("signIn", "domains"));
    if (domainsTaken.write !== undefined)
      domainsTaken.write = domains.join(", ");
  }
  // The digest names the provider's connection only: email and password has
  // nothing a test proves.
  const digest = digestOf("sign-in", [
    connection.provider,
    connection.tenantId ?? "",
    connection.clientId,
    connection.clientSecret,
  ]);
  const entries = full ? writes(taken) : [];
  return { connection, digest, entries };
}

// DG-399 D1: what the wizard says when the single sign-on check
// (validateSingleSignOn, the one the start runs) refuses a setting.
const SSO_MESSAGES = Object.freeze({
  protocol:
    "The single sign-on protocol is OpenID Connect (oidc) or SAML (saml).",
  issuer:
    "The single sign-on issuer is an https address without a query, fragment or credentials, such as https://login.example.org.",
  clientId:
    "The single sign-on client ID is required: 1 to 1024 characters without spaces.",
  clientSecret:
    "The single sign-on client secret is required: 1 to 1024 characters without spaces.",
  entryPoint:
    "The SAML sign-on address is an https address without a query, fragment or credentials.",
  idpCert:
    "The SAML signing certificate is one X.509 certificate in PEM form (or its base64 body).",
  idpEntityId:
    "The SAML identity provider entity ID is required: 1 to 1024 characters without spaces.",
  admissionGroups:
    "The admission groups are 1 to 100 group names separated by commas; a name has no spaces.",
  administratorGroups:
    "The administrator groups are up to 100 group names separated by commas; a name has no spaces.",
  groupsClaim:
    "The groups claim is 1 to 128 letters, digits or the characters . _ : / -.",
});
const PROTOCOL_NAMES = Object.freeze({ oidc: "OpenID Connect", saml: "SAML" });

/**
 * DG-399 D1: an `enterprise-sso` draft resolved (signInFrom's answer).
 * The `sso` group holds the provider; values are checked by the start's own
 * check (validateSingleSignOn). Only the chosen protocol's fields are
 * taken; one of the other protocol fixed by the environment is refused,
 * naming the key, as the start refuses it (owner decision 2026-12-01, Q4).
 * Sign-in with Google stays offered beside it (Q5): optional, with the same
 * rules as personal sign-in. Email and password is not a choice here: it
 * stays on for the break-glass administrator only (Q1; the engine refuses
 * everyone else), so the draft's personal options other than Google are
 * neither taken nor stored. Admission is by
 * directory groups (the admission groups), stored as such.
 *
 * `connection`: exactly `{ provider: "enterprise-sso", sso }`, where `sso`
 * is the object validateSingleSignOn returns (protocol, then issuer,
 * clientId and clientSecret, or entryPoint, idpCert and idpEntityId, then
 * admissionGroups, administratorGroups and groupsClaim), as the setup test
 * probes read it. Google is validated and stored but is no part of it. The
 * digest covers the protocol and the values a test proves; it leaves the
 * group mapping (the groups and the groups claim) out, so editing groups
 * keeps a passed test.
 *
 * `allowLoopbackIssuer` (signInFrom's option, off by default; never read
 * from the environment) also accepts a plain-http loopback issuer or SAML
 * address, as createSetupProbes({ allowLoopbackIssuer }) does for the test.
 * Only the development command passes it (`pnpm dev:managed --ephemeral
 * --setup-walk --sso`, setupWalkSeams in scripts/dev-managed.mjs, through the
 * setup service); the managed server's start never does.
 */
function ssoSignInFrom(
  top,
  sources,
  { full, taken, takeField, allowLoopbackIssuer },
) {
  const draft = onlyKeys(
    top.sso,
    SSO_FIELDS.map((field) => field.field),
    "The single sign-on settings",
  );
  const protocol = takeField("sso", "protocol", draft.protocol);
  if (!Object.hasOwn(PROTOCOL_NAMES, protocol))
    throw new ConnectionError(SSO_MESSAGES.protocol);
  const foreign = SSO_FIELDS.find(
    (field) =>
      field.protocol !== undefined &&
      field.protocol !== protocol &&
      read(field, sources).fixed,
  );
  if (foreign)
    throw new ConnectionError(
      `${foreign.env} is a ${PROTOCOL_NAMES[foreign.protocol]} key and the single sign-on protocol is ${PROTOCOL_NAMES[protocol]}. Unset ${foreign.env}, or choose ${PROTOCOL_NAMES[foreign.protocol]}.`,
    );
  const value = (name) => takeField("sso", name, draft[name]);
  const groupsClaim = value("groupsClaim");
  const input = {
    protocol,
    ...(protocol === "saml"
      ? {
          entryPoint: value("samlEntryPoint"),
          idpCert: value("samlIdpCert"),
          idpEntityId: value("samlIdpEntityId"),
        }
      : {
          issuer: value("issuer"),
          clientId: value("clientId"),
          clientSecret: value("clientSecret") ?? "",
        }),
    admissionGroups: list(value("admissionGroups")),
    administratorGroups: list(value("administratorGroups")),
    ...(groupsClaim ? { groupsClaim } : {}),
  };
  let sso;
  try {
    sso = validateSingleSignOn(input, { development: allowLoopbackIssuer });
  } catch (error) {
    if (!(error instanceof SsoSettingError)) throw error;
    throw new ConnectionError(
      SSO_MESSAGES[error.setting] ??
        "The single sign-on settings are not valid.",
    );
  }

  // Google beside single sign-on: the personal sign-in rules, repeated here
  // so that branch stays its own.
  const personal = onlyKeys(
    top.personal,
    FIELDS.filter((f) => f.group === "personal").map((f) => f.field),
    "The personal sign-in settings",
  );
  const googleId = takeField(
    "personal",
    "googleClientId",
    personal.googleClientId,
  );
  const secretField = fieldOf("personal", "googleClientSecret");
  const googleSecret = takeField(
    "personal",
    "googleClientSecret",
    personal.googleClientSecret,
  );
  if (googleId === "") {
    const fixed = read(secretField, sources).fixed;
    if (taken.get(secretField).write !== undefined || fixed)
      throw new ConnectionError(
        fixed
          ? `Sign-in with Google needs a client ID: ${secretField.env} is set without one. Set the client ID, or unset ${secretField.env} for single sign-on only.`
          : "Sign-in with Google needs a client ID with its secret. Enter the client ID, or clear the secret for single sign-on only.",
      );
  } else {
    if (!GOOGLE_CLIENT.test(googleId))
      throw new ConnectionError(
        "The Google client ID ends in .apps.googleusercontent.com.",
      );
    if (!googleSecret)
      throw new ConnectionError("The Google client secret is required.");
  }

  if (full) {
    const admission = takeField("signIn", "admission", top.admission);
    if (admission === "")
      taken.get(fieldOf("signIn", "admission")).write = "directory-groups";
    else if (admission !== "directory-groups")
      throw new ConnectionError(
        "With enterprise single sign-on, directory groups decide who may sign in: choose directory groups.",
      );
  }
  // The connection a test signs in with (the D2/D3 interface, lead note
  // 2026-12-01): exactly `{ provider, sso }`, `sso` being the validator's
  // own object. Google is stored beside it but never tested here, and
  // email and password needs no choice: the break-glass first
  // administrator keeps it under single sign-on (owner Q1). The digest
  // covers the values a test proves and leaves the group mapping out
  // (groups and groups claim), so editing groups keeps a passed test.
  const connection = { provider: SSO_KIND, sso };
  const digest = digestOf("sign-in", [
    SSO_KIND,
    protocol,
    ...(protocol === "saml"
      ? [sso.entryPoint, sso.idpCert, sso.idpEntityId]
      : [sso.issuer, sso.clientId, sso.clientSecret]),
  ]);
  return { connection, digest, entries: full ? writes(taken) : [] };
}

/**
 * A mail draft resolved: `{ adapter, smtp, digest, entries }`. `smtp` is
 * `smtpConfigFrom`'s configured settings (adapter `smtp` only) and `digest`
 * the SHA-256 of those values (null for another adapter, which has nothing
 * to test). Throws a ConnectionError.
 */
export function mailFrom(draft, sources) {
  const top = onlyKeys(draft, ["adapter", "smtp"], "The mail settings");
  const taken = new Map();
  const takeField = (group, name, value) => {
    const field = fieldOf(group, name);
    const result = take(field, value, sources);
    taken.set(field, result);
    return result.value;
  };
  const adapter = takeField("mail", "adapter", top.adapter);
  if (!["graph-delegated", "smtp", "none"].includes(adapter))
    throw new ConnectionError(
      "Choose how Atlas sends email: from each person's mailbox, through an SMTP server, or not at all.",
    );
  if (adapter !== "smtp")
    return { adapter, smtp: null, digest: null, entries: writes(taken) };
  const smtpDraft = onlyKeys(
    top.smtp,
    FIELDS.filter((f) => f.group === "smtp").map((f) => f.field),
    "The SMTP settings",
  );
  const values = {};
  for (const name of [
    "host",
    "port",
    "security",
    "username",
    "password",
    "sender",
  ])
    values[name] = takeField("smtp", name, smtpDraft[name]);
  if (!["starttls", "tls", "none"].includes(values.security))
    throw new ConnectionError("The SMTP security is STARTTLS, TLS or none.");
  const smtp = smtpConfigFrom({
    host: values.host,
    port: values.port,
    tls: values.security === "tls" ? "implicit" : values.security,
    from: values.sender,
    user: values.username,
    password: values.password ?? "",
  });
  if (smtp.status !== "configured")
    throw new ConnectionError(
      SMTP_REASONS[smtp.reason] ?? "The SMTP settings are not valid.",
    );
  const digest = digestOf("mail", [
    smtp.host,
    smtp.port,
    smtp.tls,
    smtp.from,
    smtp.user ?? "",
    smtp.password ?? "",
  ]);
  return { adapter, smtp, digest, entries: writes(taken) };
}

const SMTP_REASONS = Object.freeze({
  "smtp-no-host": "The SMTP server is required.",
  "smtp-invalid-host":
    "The SMTP server is a host name or an IP address in brackets.",
  "smtp-invalid-tls": "The SMTP security is STARTTLS, TLS or none.",
  "smtp-invalid-port": "The SMTP port is a number from 1 to 65535.",
  "smtp-no-sender": "The sender address is required.",
  "smtp-invalid-sender":
    "The sender address is one plain address such as atlas@example.org.",
  "smtp-partial-credentials":
    "Give both the SMTP username and password, or neither.",
  "smtp-invalid-credentials":
    "The SMTP username and password are printable characters only.",
  "smtp-credentials-without-tls":
    "Atlas sends a password only over an encrypted connection: choose STARTTLS or TLS.",
});

// The settings a save writes: each field the draft set (environment-fixed
// fields never), secrets marked to be sealed.
function writes(taken) {
  const entries = [];
  for (const [field, result] of taken)
    if (result.write !== undefined)
      entries.push({
        key: field.key,
        value: result.write,
        ...(field.kind === "secret" ? { secret: true } : {}),
      });
  return entries;
}
