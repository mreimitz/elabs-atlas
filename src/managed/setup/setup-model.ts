/**
 * DG-401: the setup wizard's rules without React, so a test reads them
 * directly. Which steps exist, what each needs before Continue, and how the drafts start from
 * the server's settings.
 */
import type {
  AdmissionPolicy,
  GroupDecision,
  IdentityKind,
  MailAdapter,
  MailDraft,
  OrganizationDraft,
  ProbeResult,
  SetupCapabilities,
  SetupSetting,
  SetupState,
  SignInDraft,
  SignInRequest,
  SignInSettings,
  SsoProtocol,
} from "./setup-fixtures";

export const SETUP_STEPS = [
  { id: "organization", title: "Organization" },
  { id: "sign-in", title: "Sign-in" },
  { id: "email", title: "Email" },
  { id: "administrator", title: "Administrator" },
] as const;

export type SetupStepId = (typeof SETUP_STEPS)[number]["id"];

/** A field the server fixed by an environment key: shown, never editable. */
export const isFixed = (setting: SetupSetting<unknown>): boolean =>
  setting.source.kind === "environment";

/** The environment key that fixes a setting, or `null`. */
export const fixedKey = (setting: SetupSetting<unknown>): string | null =>
  setting.source.kind === "environment" ? setting.source.key : null;

/** The sign-in methods offered, in order. A method whose item has not landed is left out. */
export function offeredProviders(
  capabilities: SetupCapabilities,
): IdentityKind[] {
  return (["entra", "better-auth", "enterprise-sso"] as const).filter(
    (kind) => capabilities.identity[kind],
  );
}

/**
 * DG-399 (lead decision 2026-12-01): an environment that fixes `ATLAS_IDENTITY_PROVIDER` to
 * `better-auth` still lets setup choose personal sign-in or enterprise single sign-on, because
 * both start as `better-auth` (the server shows that key's value as either). Any other fixed
 * method allows only itself.
 */
const SHARED_KIND: readonly string[] = ["better-auth", "enterprise-sso"];
export const providerOpenWhileFixed = (setting: SetupSetting<unknown>) =>
  isFixed(setting) &&
  typeof setting.value === "string" &&
  SHARED_KIND.includes(setting.value);

/** Why a shown method cannot be picked: the key that rules it out. */
export type ProviderLock =
  { by: "method"; key: string } | { by: "single-sign-on"; key: string };

/**
 * The sign-in methods the wizard shows. `open` says the person can pick among them; a `locked`
 * method is shown but cannot be picked. ATLAS_IDENTITY_PROVIDER fixed to `better-auth` locks
 * Microsoft Entra, and any single sign-on key the environment sets locks personal sign-in
 * (Atlas would start with single sign-on; review D4 round 1). Its key is the first single
 * sign-on key in the server's order, as the server's refusal names it.
 */
export function providerChoices(
  signIn: SignInSettings,
  capabilities: SetupCapabilities,
): {
  open: boolean;
  kinds: { kind: IdentityKind; locked: ProviderLock | null }[];
} {
  const setting = signIn.provider;
  const offered = offeredProviders(capabilities);
  const shared = providerOpenWhileFixed(setting);
  const methodKey = fixedKey(setting);
  const ssoKey =
    Object.values(signIn.sso)
      .map(fixedKey)
      .find((key) => key !== null) ?? null;
  const lockOf = (kind: IdentityKind): ProviderLock | null => {
    if (shared && methodKey && !SHARED_KIND.includes(kind))
      return { by: "method", key: methodKey };
    if (kind === "better-auth" && ssoKey)
      return { by: "single-sign-on", key: ssoKey };
    return null;
  };
  return {
    open: !isFixed(setting) || shared,
    kinds: offered.map((kind) => ({ kind, locked: lockOf(kind) })),
  };
}

export function organizationDraft(state: SetupState): OrganizationDraft {
  const { name, shortName } = state.organization;
  return { name: name.value, shortName: shortName.value };
}

const IDENTITY_KINDS: readonly string[] = [
  "entra",
  "better-auth",
  "enterprise-sso",
];
const ADMISSION_POLICIES: readonly string[] = [
  "directory-groups",
  "invitation",
  "domain",
  "open",
];
const MAIL_ADAPTERS: readonly string[] = ["graph-delegated", "smtp", "none"];

/**
 * The sign-in draft the step starts from. On a new database the server reports the method and
 * the admission as `""` (not chosen yet); the draft then starts from the first method offered
 * and that method's first admission form, as choosing it on the screen does.
 */
export function signInDraft(state: SetupState): SignInDraft {
  const { provider, admission, domains, entra, personal, sso } = state.signIn;
  const kind = IDENTITY_KINDS.includes(provider.value)
    ? (provider.value as IdentityKind)
    : (offeredProviders(state.capabilities)[0] ?? "entra");
  return {
    provider: kind,
    admission: ADMISSION_POLICIES.includes(admission.value)
      ? (admission.value as AdmissionPolicy)
      : (admissionFormsFor(kind, state.capabilities)[0] ?? "invitation"),
    domains: domains.value,
    entra: {
      tenantId: entra.tenantId.value,
      clientId: entra.clientId.value,
      clientSecret: "",
      eligibilityGroupIds: entra.eligibilityGroupIds.value,
      nestedGroups: entra.nestedGroups.value,
      directoryAccess: entra.directoryAccess.value,
      peopleSearch: entra.peopleSearch.value,
      readinessObjectId: entra.readinessObjectId.value,
    },
    personal: {
      googleClientId: personal.googleClientId.value,
      googleClientSecret: "",
      emailPassword: personal.emailPassword.value,
      requireVerifiedEmail: personal.requireVerifiedEmail.value,
    },
    sso: {
      protocol: sso.protocol.value === "saml" ? "saml" : "oidc",
      issuer: sso.issuer.value,
      clientId: sso.clientId.value,
      clientSecret: "",
      samlEntryPoint: sso.samlEntryPoint.value,
      samlIdpCert: sso.samlIdpCert.value,
      samlIdpEntityId: sso.samlIdpEntityId.value,
      admissionGroups: sso.admissionGroups.value,
      administratorGroups: sso.administratorGroups.value,
      groupsClaim: sso.groupsClaim.value,
    },
  };
}

/**
 * The mail draft the step starts from. On a new database the server reports the adapter as
 * `""` (not chosen yet); the draft then starts from one Atlas address (SMTP), which every
 * sign-in method can use.
 */
export function mailDraft(state: SetupState): MailDraft {
  const { adapter, smtp } = state.mail;
  return {
    adapter: MAIL_ADAPTERS.includes(adapter.value)
      ? (adapter.value as MailAdapter)
      : "smtp",
    smtp: {
      host: smtp.host.value,
      port: smtp.port.value,
      security: smtp.security.value,
      username: smtp.username.value,
      password: "",
      sender: smtp.sender.value,
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GOOGLE_CLIENT_ID = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i;
const DOMAIN = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/** Field errors in plain words, keyed by field; an empty object means the step is complete. */
export type FieldErrors = Readonly<Record<string, string>>;

export function organizationErrors(draft: OrganizationDraft): FieldErrors {
  const errors: Record<string, string> = {};
  if (!draft.name.trim()) errors.name = "Enter the organization’s name.";
  if (!draft.shortName.trim())
    errors.shortName = "Enter a short name, for example the first word.";
  else if (draft.shortName.trim().length > 24)
    errors.shortName = "Keep the short name to 24 characters or fewer.";
  return errors;
}

/**
 * The provider form's errors. A secret already held by the server counts as given, so a
 * person who reopens the form need not paste it again (`secretHeld` is the secret of the
 * provider in the draft: Entra's client secret, Google's for personal sign-in, or the single
 * sign-on client secret). For enterprise single sign-on `settings` says which fields an
 * environment key fixes (those are the server's to check, never the person's) and whether
 * Google's secret is held.
 */
export function signInErrors(
  draft: SignInDraft,
  secretHeld: boolean,
  settings?: SignInSettings,
): FieldErrors {
  const errors: Record<string, string> = {};
  if (draft.provider === "enterprise-sso")
    return ssoErrors(draft, secretHeld, settings);
  if (draft.provider === "entra") {
    const { entra } = draft;
    if (!UUID.test(entra.tenantId.trim()))
      errors.tenantId =
        "Paste the directory (tenant) ID from the app registration’s overview.";
    if (!UUID.test(entra.clientId.trim()))
      errors.clientId =
        "Paste the application (client) ID from the app registration’s overview.";
    if (!entra.clientSecret && !secretHeld)
      errors.clientSecret = "Paste the client secret’s value, not its ID.";
    if (draft.admission === "directory-groups") {
      const ids = splitList(entra.eligibilityGroupIds);
      if (ids.length === 0)
        errors.eligibilityGroupIds =
          "Name at least one group by its object ID.";
      else if (!ids.every((id) => UUID.test(id)))
        errors.eligibilityGroupIds =
          "Each group is an object ID, separated by commas.";
    }
  }
  if (draft.provider === "better-auth") {
    // Google is optional while email and password is on (owner decision 2026-11-29,
    // carried out 2026-12-01); one of the two must stay on. The server refuses the same.
    const { personal } = draft;
    if (!googleOn(draft)) {
      if (!personal.emailPassword)
        errors.googleClientId =
          "Set up Google or turn on email and password: people need a way to sign in.";
    } else {
      if (!GOOGLE_CLIENT_ID.test(personal.googleClientId.trim()))
        errors.googleClientId =
          "Paste the client ID of the OAuth client, ending in .apps.googleusercontent.com.";
      if (!personal.googleClientSecret && !secretHeld)
        errors.googleClientSecret = "Paste the OAuth client’s secret.";
    }
  }
  if (draft.admission === "domain") {
    const domains = splitList(draft.domains);
    if (domains.length === 0)
      errors.domains = "Name at least one email domain.";
    else if (!domains.every((domain) => DOMAIN.test(domain)))
      errors.domains = "Write domains like example.org, separated by commas.";
  }
  return errors;
}

export function mailErrors(draft: MailDraft, secretHeld: boolean): FieldErrors {
  const errors: Record<string, string> = {};
  if (draft.adapter !== "smtp") return errors;
  const { smtp } = draft;
  if (!smtp.host.trim()) errors.host = "Enter the mail server’s address.";
  const port = Number(smtp.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    errors.port = "Enter a port between 1 and 65535, usually 587.";
  if (!EMAIL.test(smtp.sender.trim()))
    errors.sender = "Enter the address messages are sent from.";
  if (smtp.username.trim() && !smtp.password && !secretHeld)
    errors.password = "Enter the password for this user name.";
  return errors;
}

/**
 * The admission forms a provider can use (D3: groups need complete group evidence). Open
 * admission is offered only where the server says so (`capabilities.admission.open`; owner
 * decision 2026-11-30: not yet). Enterprise single sign-on admits by its mapped groups only
 * (DG-399, owner decision 2026-11-21).
 */
export function admissionFormsFor(
  provider: IdentityKind,
  capabilities: SetupCapabilities,
): readonly SignInDraft["admission"][] {
  if (provider === "entra") return ["directory-groups", "invitation", "domain"];
  if (provider === "enterprise-sso") return ["directory-groups"];
  return capabilities.admission.open
    ? ["invitation", "domain", "open"]
    : ["invitation", "domain"];
}

/**
 * Whether the draft uses Google (personal sign-in, or beside enterprise single sign-on): a
 * client ID or a secret typed. Both left empty turn Google off, even when the server still
 * holds an older secret (it is not used).
 */
export const googleOn = (draft: SignInDraft): boolean =>
  draft.provider !== "entra" &&
  (draft.personal.googleClientId.trim() !== "" ||
    draft.personal.googleClientSecret !== "");

/**
 * Whether saving the draft needs a passed test sign-in first. Email and password alone has
 * nothing a test proves, so it saves without one (the server checks the same).
 */
export const signInNeedsTest = (draft: SignInDraft): boolean =>
  draft.provider !== "better-auth" || googleOn(draft);

/**
 * How the first administrator can be named (owner decision 2026-12-01): the account whose test
 * sign-in passed, wherever a test runs, and a new account with an email address and a
 * password whenever Atlas's own sign-in has email and password on. First is the default.
 * Under enterprise single sign-on it is always the typed account, never the tested identity:
 * the break-glass administrator, who signs in with a password when the identity provider is
 * down (DG-399, owner decision 2026-12-01, Q1).
 */
export type AdministratorChoice = "tested" | "typed";

export function administratorChoices(
  signIn: SignInDraft,
): readonly AdministratorChoice[] {
  if (signIn.provider === "enterprise-sso") return ["typed"];
  const choices: AdministratorChoice[] = [];
  if (signInNeedsTest(signIn)) choices.push("tested");
  if (signIn.provider === "better-auth" && signIn.personal.emailPassword)
    choices.push("typed");
  return choices;
}

/** The typed first administrator, as the person enters them. */
export interface TypedAdministratorDraft {
  readonly email: string;
  readonly password: string;
  readonly name: string;
}

/**
 * The identity engine's password bounds (`server/managed/identity-port/engine-password.mjs`,
 * the same as sign-up); a test keeps the two equal.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
/** The server's limit for the typed administrator's name (server/managed/setup.mjs). */
const ADMINISTRATOR_NAME_MAX = 120;

export function administratorErrors(
  draft: TypedAdministratorDraft,
): FieldErrors {
  const errors: Record<string, string> = {};
  const email = draft.email.trim();
  if (!EMAIL.test(email) || email.length > 254)
    errors.email = "Enter the administrator’s email address.";
  if (draft.password.length < PASSWORD_MIN)
    errors.password = `Use at least ${PASSWORD_MIN} characters.`;
  else if (draft.password.length > PASSWORD_MAX)
    errors.password = `Use at most ${PASSWORD_MAX} characters.`;
  if ([...draft.name.trim()].length > ADMINISTRATOR_NAME_MAX)
    errors.name = `Keep the name to ${ADMINISTRATOR_NAME_MAX} characters or fewer.`;
  return errors;
}

/** Whether the provider in the draft already has its secret on the server. */
export function providerSecretHeld(
  draft: SignInDraft,
  settings: SetupState["signIn"],
): boolean {
  if (draft.provider === "entra")
    return settings.entra.clientSecret.secretSet === true;
  if (draft.provider === "better-auth")
    return settings.personal.googleClientSecret.secretSet === true;
  return settings.sso.clientSecret.secretSet === true;
}

/** Google's redirect address for this Atlas (the Better Auth adapter's `GOOGLE_CALLBACK_PATH`). */
export const googleRedirectUri = (publicOrigin: string): string =>
  `${publicOrigin.replace(/\/+$/, "")}/api/identity/better-auth/callback/google`;

/** Whether the person's own mailbox is a choice: only through Entra's delegated access (E1). */
export const ownMailboxOffered = (draft: SignInDraft): boolean =>
  draft.provider === "entra" && draft.entra.directoryAccess === "delegated";

/**
 * Whether Continue is offered on a step. Sign-in needs its saved answer (a passed test, or a
 * save that needed none); email needs a passed test only for an SMTP server (the other choices
 * have nothing to test); the administrator step needs the person a passed test sign-in
 * recorded, or a complete typed administrator.
 */
export function canContinue(
  step: SetupStepId,
  input: {
    organization: OrganizationDraft;
    signInTested: ProbeResult | null;
    mail: MailDraft;
    mailErrors: FieldErrors;
    mailTested: ProbeResult | null;
    administrator: SetupState["administrator"];
    administratorChoice: AdministratorChoice | null;
    typedAdministrator: TypedAdministratorDraft;
  },
): boolean {
  switch (step) {
    case "organization":
      return Object.keys(organizationErrors(input.organization)).length === 0;
    case "sign-in":
      return input.signInTested?.kind === "success";
    case "email":
      return (
        input.mail.adapter !== "smtp" ||
        (Object.keys(input.mailErrors).length === 0 &&
          input.mailTested?.kind === "success")
      );
    case "administrator":
      return input.administratorChoice === "typed"
        ? Object.keys(administratorErrors(input.typedAdministrator)).length ===
            0
        : input.administratorChoice === "tested" &&
            input.administrator !== null;
  }
}

// DG-399: enterprise single sign-on. The server checks every value with the start's own check
// (`validateSingleSignOn`, server/managed/identity-config.mjs) and stays authoritative; these
// checks mirror it, in the server's words (`SSO_MESSAGES`, server/managed/setup-connections.mjs),
// so most mistakes show at the field before a test is started.

type SsoField = keyof SignInDraft["sso"];

/** Each protocol's own fields, in the server's order; the other protocol's are never sent. */
const SSO_PROTOCOL_FIELDS = {
  oidc: ["issuer", "clientId", "clientSecret"],
  saml: ["samlEntryPoint", "samlIdpCert", "samlIdpEntityId"],
} as const satisfies Record<SsoProtocol, readonly SsoField[]>;
/** The group mapping: a test's pass does not depend on it (the server's digest leaves it out). */
const SSO_MAPPING_FIELDS = [
  "admissionGroups",
  "administratorGroups",
  "groupsClaim",
] as const satisfies readonly SsoField[];

const SSO_PROTOCOL_NAMES: Readonly<Record<SsoProtocol, string>> = {
  oidc: "OpenID Connect",
  saml: "SAML",
};

/** The server's sentences for a refused single sign-on value. */
export const SSO_MESSAGES = {
  issuer:
    "The single sign-on issuer is an https address without a query, fragment or credentials, such as https://login.example.org.",
  clientId:
    "The single sign-on client ID is required: 1 to 1024 characters without spaces.",
  clientSecret:
    "The single sign-on client secret is required: 1 to 1024 characters without spaces.",
  clientSecretText:
    "The single sign-on client secret has at most 1024 printable characters and no spaces.",
  samlEntryPoint:
    "The SAML sign-on address is an https address without a query, fragment or credentials.",
  samlIdpCert:
    "The SAML signing certificate is one X.509 certificate in PEM form (or its base64 body).",
  samlIdpEntityId:
    "The SAML identity provider entity ID is required: 1 to 1024 characters without spaces.",
  admissionGroups:
    "The admission groups are 1 to 100 group names separated by commas; a name has no spaces.",
  administratorGroups:
    "The administrator groups are up to 100 group names separated by commas; a name has no spaces.",
  groupsClaim:
    "The groups claim is 1 to 128 letters, digits or the characters . _ : / -.",
} as const;

/** The SAML signing certificate's limit (the server's `SAML_CERT_MAX`). */
export const SAML_CERT_MAX = 16384;
/** The server's limit for any other text setting, before it reads the value. */
const TEXT_MAX = 4000;
/** The server's names of the single sign-on fields, for its "is not valid text" sentence. */
const SSO_LABELS: Readonly<Record<SsoField, string>> = {
  protocol: "The single sign-on protocol",
  issuer: "The single sign-on issuer",
  clientId: "The single sign-on client ID",
  clientSecret: "The single sign-on client secret",
  samlEntryPoint: "The SAML sign-on address",
  samlIdpCert: "The SAML signing certificate",
  samlIdpEntityId: "The SAML identity provider entity ID",
  admissionGroups: "The admission groups",
  administratorGroups: "The administrator groups",
  groupsClaim: "The groups claim",
};
const SSO_TOKEN_MAX = 1024;
const SSO_MAX_GROUPS = 100;
const SSO_GROUP = /^[^\s,\p{Cc}]{1,256}$/u;
const SSO_CLAIM = /^[A-Za-z0-9_.:/-]{1,128}$/;
const SSO_SECRET = /^[\x21-\x7e]{1,1024}$/;
const LOOPBACK_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

/**
 * An https address without credentials, query or fragment, at most 1024 characters, written
 * as the browser would write it. Plain http on a loopback host passes here too: only the
 * development server accepts it, and the server says so when it does not.
 */
function ssoAddressValid(value: string): boolean {
  if (value.length > SSO_TOKEN_MAX) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const loopback =
    url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname);
  return (
    (url.protocol === "https:" || loopback) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    url.href.replace(/\/$/, "") === value.replace(/\/$/, "")
  );
}

/** A client ID or entity ID: 1 to 1024 characters without a space or control character. */
const ssoTokenValid = (value: string): boolean =>
  value.length >= 1 &&
  value.length <= SSO_TOKEN_MAX &&
  !/[\s\p{Cc}]/u.test(value);

/** The certificate's shape: a PEM block or its bare base64 body (the server parses it). */
function ssoCertificateValid(value: string): boolean {
  if (value.length > SAML_CERT_MAX) return false;
  const body = value
    .replace(/-----BEGIN CERTIFICATE-----/, "")
    .replace(/-----END CERTIFICATE-----/, "")
    .replace(/\s+/g, "");
  return /^[A-Za-z0-9+/]+={0,2}$/.test(body);
}

function ssoGroupsValid(text: string, min: number): boolean {
  const groups = splitList(text);
  return (
    groups.length >= min &&
    groups.length <= SSO_MAX_GROUPS &&
    groups.every((group) => SSO_GROUP.test(group))
  );
}

function ssoErrors(
  draft: SignInDraft,
  secretHeld: boolean,
  settings: SignInSettings | undefined,
): FieldErrors {
  const errors: Record<string, string> = {};
  const fixed = (field: SsoField): boolean =>
    settings !== undefined && isFixed(settings.sso[field]);
  const { sso } = draft;
  const protocol = sso.protocol;
  const other: SsoProtocol = protocol === "saml" ? "oidc" : "saml";
  // The other protocol's key fixed by the environment: the start would refuse it.
  const foreign = SSO_PROTOCOL_FIELDS[other].find(fixed);
  if (foreign && settings) {
    const key = fixedKey(settings.sso[foreign]);
    errors.protocol = `${key} is a ${SSO_PROTOCOL_NAMES[other]} key and the single sign-on protocol is ${SSO_PROTOCOL_NAMES[protocol]}. Unset ${key}, or choose ${SSO_PROTOCOL_NAMES[other]}.`;
  }
  const check = (field: SsoField, valid: (value: string) => boolean) => {
    if (fixed(field)) return;
    // Longer than the server reads at all: its own sentence for any text field.
    if (
      sso[field].length > (field === "samlIdpCert" ? SAML_CERT_MAX : TEXT_MAX)
    )
      errors[field] = `${SSO_LABELS[field]} is not valid text.`;
    else if (!valid(sso[field].trim()))
      errors[field] = SSO_MESSAGES[field as keyof typeof SSO_MESSAGES];
  };
  if (protocol === "oidc") {
    check("issuer", ssoAddressValid);
    check("clientId", ssoTokenValid);
    if (!fixed("clientSecret")) {
      if (sso.clientSecret === "") {
        if (!secretHeld) errors.clientSecret = SSO_MESSAGES.clientSecret;
      } else if (!SSO_SECRET.test(sso.clientSecret))
        errors.clientSecret = SSO_MESSAGES.clientSecretText;
    }
  } else {
    check("samlEntryPoint", ssoAddressValid);
    check("samlIdpCert", ssoCertificateValid);
    check("samlIdpEntityId", ssoTokenValid);
  }
  check("admissionGroups", (text) => ssoGroupsValid(text, 1));
  check("administratorGroups", (text) => ssoGroupsValid(text, 0));
  // Left empty, the server reads the claim `groups`.
  check("groupsClaim", (text) => text === "" || SSO_CLAIM.test(text));

  // Google beside single sign-on (owner decision 2026-12-01, Q5): optional, never half set up.
  const google = settings?.personal;
  const googleFixed = (field: "googleClientId" | "googleClientSecret") =>
    google !== undefined && isFixed(google[field]);
  if (googleOn(draft)) {
    if (
      !googleFixed("googleClientId") &&
      !GOOGLE_CLIENT_ID.test(draft.personal.googleClientId.trim())
    )
      errors.googleClientId =
        "Paste the client ID of the OAuth client, ending in .apps.googleusercontent.com.";
    if (
      !googleFixed("googleClientSecret") &&
      !draft.personal.googleClientSecret &&
      google?.googleClientSecret.secretSet !== true
    )
      errors.googleClientSecret = "Paste the OAuth client’s secret.";
  } else if (google && googleFixed("googleClientSecret")) {
    const key = fixedKey(google.googleClientSecret);
    errors.googleClientId = `Sign-in with Google needs a client ID: ${key} is set without one. Set the client ID, or unset ${key} for single sign-on only.`;
  }
  return errors;
}

/**
 * The draft as the setup routes take it. Under enterprise single sign-on it holds only what
 * the person can change: a field an environment key fixes is left out (the server then uses
 * the key's value), and so are the other protocol's fields, Entra's and personal sign-in's
 * own options. Every other method sends the draft as before, without the single sign-on group.
 */
export function signInRequest(
  draft: SignInDraft,
  settings: SignInSettings,
): SignInRequest {
  if (draft.provider !== "enterprise-sso") {
    const { sso: _sso, ...rest } = draft;
    return rest;
  }
  const editable = <T extends object, K extends keyof T & string>(
    values: T,
    fields: readonly K[],
    group: Readonly<Record<K, SetupSetting<unknown>>>,
  ): Partial<Pick<T, K>> =>
    Object.fromEntries(
      fields
        .filter((field) => !isFixed(group[field]))
        .map((field) => [field, values[field]]),
    ) as Partial<Pick<T, K>>;
  return {
    ...(isFixed(settings.provider) && !providerOpenWhileFixed(settings.provider)
      ? {}
      : { provider: draft.provider }),
    ...(isFixed(settings.admission)
      ? {}
      : { admission: "directory-groups" as const }),
    personal: editable(
      draft.personal,
      ["googleClientId", "googleClientSecret"],
      settings.personal,
    ),
    sso: editable(
      draft.sso,
      [
        "protocol",
        ...SSO_PROTOCOL_FIELDS[draft.sso.protocol],
        ...SSO_MAPPING_FIELDS,
      ],
      settings.sso,
    ),
  };
}

const originOf = (publicOrigin: string) => publicOrigin.replace(/\/+$/, "");
const SSO_BASE = "/api/identity/better-auth/sso";

/** The OpenID Connect redirect URI to register at the provider (`SSO_CALLBACK_PATH`). */
export const ssoRedirectUri = (publicOrigin: string): string =>
  `${originOf(publicOrigin)}${SSO_BASE}/callback/oidc`;

/** The SAML assertion consumer service the provider posts to (`SAML_ACS_PATH`). */
export const samlAcsUrl = (publicOrigin: string): string =>
  `${originOf(publicOrigin)}${SSO_BASE}/saml2/sp/acs/saml`;

/** Atlas's SAML entity ID, which is also its metadata address (`samlEntityId`). */
export const samlEntityId = (publicOrigin: string): string =>
  `${originOf(publicOrigin)}${SSO_BASE}/saml2/sp/metadata?providerId=saml`;

/**
 * What the mapped groups decide for the tester, in the server's words (`groupsSentence`,
 * server/managed/setup-probes.mjs); a passed single sign-on test's message ends with the one
 * its `groups` names.
 */
export const GROUP_SENTENCES = {
  administrator: "Your groups make you an administrator of Atlas.",
  member: "Your groups admit you to Atlas as a member.",
  refused:
    "You are in none of the mapped groups, so Atlas would refuse you. Add yourself to an admission or administrator group, or check the groups claim, before others sign in.",
} as const satisfies Record<GroupDecision, string>;
export type { GroupDecision };

/**
 * The decision a passed single sign-on test reports (its `groups`), or `null` for any other
 * answer. The message's wording plays no part.
 */
export function groupDecisionOf(result: ProbeResult): GroupDecision | null {
  if (result.kind !== "success") return null;
  return result.groups && Object.hasOwn(GROUP_SENTENCES, result.groups)
    ? result.groups
    : null;
}

/**
 * How a test answer stands for the draft as it is now: `current` (nothing it proved changed),
 * `stale` (a new test is needed), or, for enterprise single sign-on only, `groups-changed`:
 * the pass for the provider's values stays (the server's digest leaves the group mapping
 * out, so a save needs no new test), but what the groups decided for the tester is out of date.
 */
export type TestStanding = "current" | "groups-changed" | "stale";

export function testStanding(
  tested: SignInDraft,
  draft: SignInDraft,
): TestStanding {
  if (tested === draft) return "current";
  if (
    tested.provider !== "enterprise-sso" ||
    draft.provider !== "enterprise-sso" ||
    tested.sso.protocol !== draft.sso.protocol ||
    SSO_PROTOCOL_FIELDS[draft.sso.protocol].some(
      (field) => tested.sso[field] !== draft.sso[field],
    )
  )
    return "stale";
  return SSO_MAPPING_FIELDS.some(
    (field) => tested.sso[field] !== draft.sso[field],
  )
    ? "groups-changed"
    : "current";
}

/**
 * The answer as the form shows it. With the group mapping changed since a passed single
 * sign-on test, the groups' sentence is replaced by `staleNote` until the next test.
 */
export function shownTestResult(
  answer: ProbeResult,
  standing: TestStanding,
  staleNote: string,
): ProbeResult {
  if (standing !== "groups-changed" || answer.kind !== "success") return answer;
  const decision = groupDecisionOf(answer);
  const sentence = decision ? GROUP_SENTENCES[decision] : null;
  const kept =
    sentence && answer.message.endsWith(sentence)
      ? answer.message.slice(0, -sentence.length).trimEnd()
      : answer.message;
  // The groups' answer is out of date: the shown result carries none.
  return { kind: "success", message: `${kept} ${staleNote}` };
}

function splitList(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}
