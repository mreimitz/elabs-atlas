import { createHash } from "node:crypto";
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
    kind: "boolean",
  },
  {
    group: "personal",
    field: "requireVerifiedEmail",
    key: "personal.require-verified-email",
    kind: "boolean",
    initial: true,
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
 * `true` or `false`, the SMTP security `tls` as `implicit`). `stored` maps
 * a stored key to its value, secrets opened. A field without an
 * environment key (admission, domains, the personal sign-in choices) has
 * none here.
 */
export function environmentFromStored(stored) {
  const environment = {};
  for (const field of FIELDS) {
    if (field.env === undefined || !stored.has(field.key)) continue;
    const raw = stored.get(field.key);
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
  return environment;
}
/** The environment key a stored setting stands for, or undefined. */
export function environmentKeyOf(key) {
  return FIELDS.find((field) => field.key === key)?.env;
}

const fieldOf = (group, name) =>
  FIELDS.find((field) => field.group === group && field.field === name);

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
});

/**
 * Reads one field for `sources` (`{ environment, secrets, stored }`, where
 * `stored` is a Map of opened values): `{ value, fixed, envKey, held }`.
 * `value` is the wizard's spelling; a secret's `value` is the real secret
 * (for a test), never sent to the wizard.
 */
function read(field, { environment, secrets, stored }) {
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

/** One field as the wizard's state shows it. */
function settingOf(field, sources) {
  const { value, fixed, envKey, held } = read(field, sources);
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
  const current = read(field, sources);
  const label = LABELS[field.field];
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
  if (typeof draftValue !== "string" || draftValue.length > 4000)
    throw new ConnectionError(`${label} is not valid text.`);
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
 */
export function signInFrom(draft, sources, { full = false } = {}) {
  const top = onlyKeys(
    draft,
    ["provider", "admission", "domains", "entra", "personal"],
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
  if (provider === "enterprise-sso")
    throw new ConnectionError(
      "Enterprise single sign-on is not available in this Atlas yet.",
    );
  if (provider !== "entra" && provider !== "better-auth")
    throw new ConnectionError("Choose Microsoft Entra or personal sign-in.");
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
