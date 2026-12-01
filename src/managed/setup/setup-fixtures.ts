/**
 * DG-401: the setup wizard's shapes, as the setup routes send and take them
 * (`schema/managed-api.v1.json`, `/api/setup/*`), and the stand-in server the design preview
 * (`preview/`) and the model tests use. Nothing here talks to a server: the product uses
 * `setup-api.ts` (slice C2).
 *
 * Every value is invented: no real secret, tenant ID, person or company. IDs use the reserved
 * all-digit UUID pattern, addresses the reserved `example.org` domain.
 */

/** Where a setting's value comes from. An environment key always wins (contract D, D5). */
export type SettingSource =
  { kind: "stored" } | { kind: "environment"; key: string };

/**
 * One wizard field as the server describes it. A secret's value never comes back
 * (`value` is `""`); `secretSet` says whether one is held.
 */
export interface SetupSetting<T> {
  readonly value: T;
  readonly source: SettingSource;
  readonly secret?: boolean;
  readonly secretSet?: boolean;
}

export const stored = <T>(value: T): SetupSetting<T> => ({
  value,
  source: { kind: "stored" },
});

export const fixedBy = <T>(key: string, value: T): SetupSetting<T> => ({
  value,
  source: { kind: "environment", key },
});

/** The identity adapters of contract D (D1 `kind`); `development` is never offered here. */
export type IdentityKind = "entra" | "better-auth" | "enterprise-sso";

/** The admission forms of contract D (D3). */
export type AdmissionPolicy =
  "directory-groups" | "invitation" | "domain" | "open";

/** The mail adapters of contract E (E1). */
export type MailAdapter = "graph-delegated" | "smtp" | "none";

export interface OrganizationSettings {
  /** The organization's name as shown to people. */
  readonly name: SetupSetting<string>;
  /** The short name, shown in the sheet foot and the browser title. */
  readonly shortName: SetupSetting<string>;
  /** `ATLAS_PUBLIC_ORIGIN`, the address of this Atlas. */
  readonly publicOrigin: SetupSetting<string>;
}

export interface EntraSettings {
  readonly tenantId: SetupSetting<string>;
  readonly clientId: SetupSetting<string>;
  readonly clientSecret: SetupSetting<string>;
  readonly eligibilityGroupIds: SetupSetting<string>;
  /** `ATLAS_ENTRA_MEMBERSHIP_MODE`: count members of nested groups too. */
  readonly nestedGroups: SetupSetting<boolean>;
  readonly directoryAccess: SetupSetting<"application" | "delegated">;
  readonly peopleSearch: SetupSetting<boolean>;
  readonly readinessObjectId: SetupSetting<string>;
}

/**
 * Personal sign-in (Better Auth). Sign-in with Google is always on (owner decision 2026-11-29):
 * the form cannot be saved without a Google OAuth client. Email and password is optional.
 */
export interface PersonalSignInSettings {
  /** `ATLAS_AUTH_GOOGLE_CLIENT_ID`, ending in `.apps.googleusercontent.com`. */
  readonly googleClientId: SetupSetting<string>;
  /** `ATLAS_AUTH_GOOGLE_CLIENT_SECRET`. */
  readonly googleClientSecret: SetupSetting<string>;
  /** `ATLAS_AUTH_EMAIL_PASSWORD`. */
  readonly emailPassword: SetupSetting<boolean>;
  /** `ATLAS_AUTH_REQUIRE_EMAIL_VERIFICATION`. */
  readonly requireVerifiedEmail: SetupSetting<boolean>;
}

/** DG-399: the two protocols enterprise single sign-on speaks (`ATLAS_AUTH_SSO_PROTOCOL`). */
export type SsoProtocol = "oidc" | "saml";

/**
 * DG-399: enterprise single sign-on's settings (`ATLAS_AUTH_SSO_*`, an environment key wins key
 * by key). Only the chosen protocol's own fields are read: OpenID Connect's issuer, client ID
 * and secret, or SAML's sign-on address, signing certificate and entity ID. The group lists
 * are comma separated; the groups claim defaults to `groups`.
 */
export interface SsoSettings {
  /** `oidc` or `saml`; anything else from the server is read as `oidc`. */
  readonly protocol: SetupSetting<string>;
  readonly issuer: SetupSetting<string>;
  readonly clientId: SetupSetting<string>;
  readonly clientSecret: SetupSetting<string>;
  readonly samlEntryPoint: SetupSetting<string>;
  /** Public: the identity provider's signing certificate is answered, PEM or its body. */
  readonly samlIdpCert: SetupSetting<string>;
  readonly samlIdpEntityId: SetupSetting<string>;
  readonly admissionGroups: SetupSetting<string>;
  readonly administratorGroups: SetupSetting<string>;
  readonly groupsClaim: SetupSetting<string>;
}

export interface SignInSettings {
  /** `ATLAS_IDENTITY_PROVIDER`; `""` until one is chosen (a new database). */
  readonly provider: SetupSetting<IdentityKind | "">;
  /** `ATLAS_ADMISSION_POLICY`; `""` until one is chosen. */
  readonly admission: SetupSetting<AdmissionPolicy | "">;
  /** `ATLAS_ADMISSION_DOMAINS`, comma separated. */
  readonly domains: SetupSetting<string>;
  readonly entra: EntraSettings;
  readonly personal: PersonalSignInSettings;
  readonly sso: SsoSettings;
}

export interface SmtpSettings {
  readonly host: SetupSetting<string>;
  readonly port: SetupSetting<string>;
  readonly security: SetupSetting<"starttls" | "tls" | "none">;
  readonly username: SetupSetting<string>;
  readonly password: SetupSetting<string>;
  readonly sender: SetupSetting<string>;
}

export interface MailSettings {
  /** `ATLAS_MAIL`; `""` until one is chosen (a new database). */
  readonly adapter: SetupSetting<MailAdapter | "">;
  readonly smtp: SmtpSettings;
}

/**
 * Who becomes the first administrator: the person whose test sign-in passed with exactly the
 * settings Atlas would use (read-only; the server never takes it from the wizard). With
 * Atlas's own sign-in and email and password on, Finish may name a new account instead
 * (`SetupTypedAdministrator`).
 */
export interface SetupAdministrator {
  readonly provider: IdentityKind;
  readonly name: string;
  readonly email: string;
}

/**
 * The first administrator named by email and password on Finish (owner decision 2026-12-01).
 * The password is sent once, hashed by the server and never read back; a blank name is left
 * out and the server uses the email address.
 */
export interface SetupTypedAdministrator {
  readonly email: string;
  readonly password: string;
  readonly name?: string;
}

/**
 * Which adapters this server build can offer (D1 registered kinds; E1 adapters), and the
 * choices built but not offered yet (owner decisions 2026-11-30: open admission, the logo).
 */
export interface SetupCapabilities {
  readonly identity: Readonly<Record<IdentityKind, boolean>>;
  readonly admission: { readonly open: boolean };
  readonly logo: boolean;
}

/** What `GET /api/setup/state` returns once the token was accepted. */
export interface SetupState {
  readonly capabilities: SetupCapabilities;
  readonly organization: OrganizationSettings;
  readonly signIn: SignInSettings;
  readonly mail: MailSettings;
  /** The last test sign-in's answer, or `null` before the first. */
  readonly signInTest: ProbeResult | null;
  readonly administrator: SetupAdministrator | null;
}

/** What the mapped groups decide for a single sign-on tester (`groupsDecision` on the server). */
export type GroupDecision = "administrator" | "member" | "refused";

/**
 * The answer of a test sign-in or a test message. A failure carries a plain sentence for
 * people and, optionally, the provider's own code for an administrator to look up.
 */
export type ProbeResult =
  | {
      readonly kind: "success";
      readonly message: string;
      /**
       * Only on a passed enterprise single sign-on test (DG-399, owner decision 2026-12-01,
       * Q2): what the mapped groups decide for the tester. The message ends with the same
       * decision in words.
       */
      readonly groups?: GroupDecision;
    }
  | {
      readonly kind: "failure";
      readonly message: string;
      readonly providerCode?: string;
    };

/**
 * The server answers every refused token alike (wrong, used or expired), so the screen cannot
 * tell them apart either.
 */
export type TokenAnswer = "accepted" | "refused";

/**
 * A save or test the server refused with a plain reason (HTTP 422); the screens show `message`.
 */
export class SetupRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SetupRefusedError";
  }
}

/**
 * The setup session is gone (HTTP 404): setup finished elsewhere, the session expired, or Atlas
 * restarted. The flow returns to the token.
 */
export class SetupEndedError extends Error {
  constructor() {
    super("The setup session ended.");
    this.name = "SetupEndedError";
  }
}

/**
 * The seam the screens call: `setup-api.ts` against the server, `fixtureSetupApi` in the
 * preview. A save returns the state as the server now has it.
 */
export interface SetupApi {
  submitToken(token: string): Promise<TokenAnswer>;
  /** The state, or `null` without a live setup session. */
  state(): Promise<SetupState | null>;
  saveOrganization(draft: OrganizationDraft): Promise<SetupState>;
  testSignIn(draft: SignInRequest): Promise<ProbeResult>;
  saveSignIn(draft: SignInRequest): Promise<SetupState>;
  sendTestMessage(draft: MailDraft, to: string): Promise<ProbeResult>;
  saveMail(draft: MailDraft): Promise<SetupState>;
  /** Finishes setup; `administrator` names a typed first administrator. */
  complete(administrator?: SetupTypedAdministrator): Promise<void>;
}

/** What the person typed, per step. Secrets are sent once and never read back. */
export interface OrganizationDraft {
  readonly name: string;
  readonly shortName: string;
}

export interface SignInDraft {
  readonly provider: IdentityKind;
  readonly admission: AdmissionPolicy;
  readonly domains: string;
  readonly entra: {
    readonly tenantId: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly eligibilityGroupIds: string;
    readonly nestedGroups: boolean;
    readonly directoryAccess: "application" | "delegated";
    readonly peopleSearch: boolean;
    readonly readinessObjectId: string;
  };
  readonly personal: {
    readonly googleClientId: string;
    readonly googleClientSecret: string;
    readonly emailPassword: boolean;
    readonly requireVerifiedEmail: boolean;
  };
  /** DG-399: enterprise single sign-on, as `SsoSettings` names its fields. */
  readonly sso: {
    readonly protocol: SsoProtocol;
    readonly issuer: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly samlEntryPoint: string;
    readonly samlIdpCert: string;
    readonly samlIdpEntityId: string;
    readonly admissionGroups: string;
    readonly administratorGroups: string;
    readonly groupsClaim: string;
  };
}

/**
 * A sign-in draft as the setup routes take it (`SetupSignInDraft`): any field may be left
 * out, and a field an environment key fixes is (`signInRequest` in `setup-model.ts`).
 */
export interface SignInRequest {
  readonly provider?: IdentityKind;
  readonly admission?: AdmissionPolicy;
  readonly domains?: string;
  readonly entra?: Partial<SignInDraft["entra"]>;
  readonly personal?: Partial<SignInDraft["personal"]>;
  readonly sso?: Partial<SignInDraft["sso"]>;
}

export interface MailDraft {
  readonly adapter: MailAdapter;
  readonly smtp: {
    readonly host: string;
    readonly port: string;
    readonly security: "starttls" | "tls" | "none";
    readonly username: string;
    readonly password: string;
    readonly sender: string;
  };
}

/** The stand-in server state: one setting fixed by an environment key (contract D, criterion 8). */
export const SETUP_STATE: SetupState = {
  capabilities: {
    // DG-399 D2/D3: enterprise single sign-on can be tested, as the server says.
    identity: { entra: true, "better-auth": true, "enterprise-sso": true },
    admission: { open: false },
    logo: false,
  },
  organization: {
    name: stored("Example Organization"),
    shortName: stored("Example"),
    publicOrigin: fixedBy("ATLAS_PUBLIC_ORIGIN", "https://atlas.example.org"),
  },
  signIn: {
    provider: stored("entra"),
    admission: stored("directory-groups"),
    domains: stored(""),
    entra: {
      tenantId: fixedBy(
        "ATLAS_ENTRA_TENANT_ID",
        "00000000-0000-4000-8000-000000000001",
      ),
      clientId: stored(""),
      clientSecret: { ...stored(""), secret: true, secretSet: false },
      eligibilityGroupIds: stored(""),
      nestedGroups: stored(true),
      directoryAccess: stored("application"),
      peopleSearch: stored(true),
      readinessObjectId: stored(""),
    },
    personal: {
      googleClientId: stored(""),
      googleClientSecret: { ...stored(""), secret: true, secretSet: false },
      emailPassword: stored(true),
      requireVerifiedEmail: stored(true),
    },
    sso: {
      protocol: stored("oidc"),
      issuer: stored(""),
      clientId: stored(""),
      clientSecret: { ...stored(""), secret: true, secretSet: false },
      samlEntryPoint: stored(""),
      samlIdpCert: stored(""),
      samlIdpEntityId: stored(""),
      admissionGroups: fixedBy(
        "ATLAS_AUTH_SSO_ADMISSION_GROUPS",
        "atlas-people",
      ),
      administratorGroups: stored(""),
      groupsClaim: stored("groups"),
    },
  },
  mail: {
    adapter: stored("smtp"),
    smtp: {
      host: stored("smtp.example.org"),
      port: stored("587"),
      security: stored("starttls"),
      username: stored("atlas"),
      password: { ...stored(""), secret: true, secretSet: false },
      sender: stored("atlas@example.org"),
    },
  },
  signInTest: null,
  administrator: null,
};

/** The stand-in token; the real one is printed once in the server log. */
export const FIXTURE_TOKEN = "atlas-setup-0000-0000-0000";

/** The stand-in person whose test sign-in passes; the preview shows them as administrator. */
export const FIXTURE_ADMINISTRATOR: SetupAdministrator = {
  provider: "entra",
  name: "Sam Example",
  email: "sam@example.org",
};

/** How the stand-in server answers the two tests. */
export type FixtureScenario = "success" | "failure";

/** The provider errors the preview shows, in the words the screens use. */
export const FIXTURE_FAILURES = {
  entra: {
    kind: "failure",
    message:
      "Microsoft did not accept the client secret. It may have expired or been copied incompletely. Create a new secret in the app registration and paste it again.",
    providerCode: "AADSTS7000215",
  },
  "better-auth": {
    kind: "failure",
    message:
      "Google turned the sign-in away because this Atlas’s address is not an authorized redirect URI of the OAuth client. Add the address shown under Google and try again.",
    providerCode: "redirect_uri_mismatch",
  },
  "enterprise-sso": {
    kind: "failure",
    message:
      "The identity provider refused the client ID or secret. Copy both again and test again.",
    providerCode: "invalid_client",
  },
  mail: {
    kind: "failure",
    message:
      "The mail server refused the user name or password. Check both and try again.",
    providerCode: "535 5.7.8",
  },
} as const satisfies Record<IdentityKind | "mail", ProbeResult>;

/**
 * The stand-in pass of a single sign-on test, in the server's words (`setup-probes.mjs`,
 * `groupsSentence`): the tester's groups make them an administrator.
 */
export const FIXTURE_SSO_PASSED =
  "Sign-in works: the identity provider accepted these settings and signed you in. Your groups make you an administrator of Atlas.";

const isFixedSetting = (setting: SetupSetting<unknown>): boolean =>
  setting.source.kind === "environment";

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The stand-in server. `delayMs` is 0 in tests and for screenshots. */
export function fixtureSetupApi(
  scenario: FixtureScenario = "success",
  delayMs = 600,
): SetupApi {
  let state: SetupState = SETUP_STATE;
  let admitted = false;
  const live = () => {
    if (!admitted) throw new SetupEndedError();
    return state;
  };
  return {
    async submitToken(token) {
      await pause(delayMs);
      if (token.trim() !== FIXTURE_TOKEN) return "refused";
      admitted = true;
      return "accepted";
    },
    async state() {
      return admitted ? state : null;
    },
    async saveOrganization(draft) {
      await pause(delayMs);
      const { organization } = live();
      state = {
        ...state,
        organization: {
          ...organization,
          name: stored(draft.name),
          shortName: stored(draft.shortName),
        },
      };
      return state;
    },
    async testSignIn(draft) {
      await pause(delayMs);
      live();
      const provider = draft.provider ?? "entra";
      if (provider === "better-auth" && !draft.personal?.googleClientId?.trim())
        throw new SetupRefusedError(
          "Sign-in with Google is off, so there is nothing to test: email and password needs no test. Save the settings.",
        );
      const answer: ProbeResult =
        scenario === "failure"
          ? FIXTURE_FAILURES[provider]
          : {
              kind: "success",
              message:
                provider === "entra"
                  ? "Sign-in works: Microsoft Entra accepted these settings and signed you in."
                  : provider === "enterprise-sso"
                    ? FIXTURE_SSO_PASSED
                    : "Sign-in works: Google accepted these settings and signed you in.",
              ...(provider === "enterprise-sso"
                ? { groups: "administrator" as const }
                : {}),
            };
      state = {
        ...state,
        signInTest: answer,
        // Under enterprise single sign-on the tester never becomes the administrator: the
        // break-glass administrator is typed at the end (owner decision 2026-12-01, Q1).
        administrator:
          answer.kind === "success" && provider !== "enterprise-sso"
            ? { ...FIXTURE_ADMINISTRATOR, provider }
            : null,
      };
      return answer;
    },
    async saveSignIn(draft) {
      await pause(delayMs);
      const { signIn } = live();
      const keep = <T>(setting: SetupSetting<T>, value: T | undefined) =>
        value === undefined || isFixedSetting(setting)
          ? setting
          : { ...setting, value };
      state = {
        ...state,
        signIn: {
          ...signIn,
          provider: keep(signIn.provider, draft.provider),
          admission: keep(signIn.admission, draft.admission),
          personal: {
            ...signIn.personal,
            googleClientId: keep(
              signIn.personal.googleClientId,
              draft.personal?.googleClientId?.trim(),
            ),
            emailPassword: keep(
              signIn.personal.emailPassword,
              draft.personal?.emailPassword,
            ),
          },
          sso: {
            ...signIn.sso,
            protocol: keep(signIn.sso.protocol, draft.sso?.protocol),
            admissionGroups: keep(
              signIn.sso.admissionGroups,
              draft.sso?.admissionGroups,
            ),
          },
        },
      };
      return state;
    },
    async sendTestMessage(_draft, to) {
      await pause(delayMs);
      live();
      if (scenario === "failure") return FIXTURE_FAILURES.mail;
      return {
        kind: "success",
        message: `Atlas sent a test email to ${to}. Check that it arrived.`,
      };
    },
    async saveMail(draft) {
      await pause(delayMs);
      const { mail } = live();
      state = { ...state, mail: { ...mail, adapter: stored(draft.adapter) } };
      return state;
    },
    async complete(administrator) {
      await pause(delayMs);
      const { signIn } = live();
      // DG-399 (owner decision 2026-12-01, Q1): under enterprise single sign-on the first
      // administrator is always typed, the break-glass account.
      const typedOffered =
        signIn.provider.value === "enterprise-sso" ||
        (signIn.provider.value === "better-auth" &&
          signIn.personal.emailPassword.value);
      if (administrator && !typedOffered)
        throw new SetupRefusedError(
          "The first administrator is named by email and password only when people sign in with Atlas's own sign-in and email and password is on, or with enterprise single sign-on.",
        );
      if (!administrator && signIn.provider.value === "enterprise-sso")
        throw new SetupRefusedError(
          "Name the first administrator by email and password: with enterprise single sign-on it is the break-glass account.",
        );
      admitted = false;
    },
  };
}
