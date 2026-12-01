/**
 * DG-401: the setup wizard's rules without React, so a test reads them
 * directly. Which steps exist, what each needs before Continue, and how the drafts start from
 * the server's settings.
 */
import type {
  AdmissionPolicy,
  IdentityKind,
  MailAdapter,
  MailDraft,
  OrganizationDraft,
  ProbeResult,
  SetupCapabilities,
  SetupSetting,
  SetupState,
  SignInDraft,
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
  const { provider, admission, domains, entra, personal } = state.signIn;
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
 * provider in the draft: Entra's client secret, or Google's for personal sign-in).
 */
export function signInErrors(
  draft: SignInDraft,
  secretHeld: boolean,
): FieldErrors {
  const errors: Record<string, string> = {};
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
 * decision 2026-11-30: not yet).
 */
export function admissionFormsFor(
  provider: IdentityKind,
  capabilities: SetupCapabilities,
): readonly SignInDraft["admission"][] {
  if (provider === "entra") return ["directory-groups", "invitation", "domain"];
  return capabilities.admission.open
    ? ["invitation", "domain", "open"]
    : ["invitation", "domain"];
}

/**
 * Whether personal sign-in in the draft uses Google: a client ID or a secret typed. Both left
 * empty turn Google off, even when the server still holds an older secret (it is not used).
 */
export const googleOn = (draft: SignInDraft): boolean =>
  draft.provider === "better-auth" &&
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
 */
export type AdministratorChoice = "tested" | "typed";

export function administratorChoices(
  signIn: SignInDraft,
): readonly AdministratorChoice[] {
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
  return false;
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

function splitList(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}
