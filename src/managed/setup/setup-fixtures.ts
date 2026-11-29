/**
 * DG-401 (design prototype, owner decision 2026-11-29): the stand-in data and the stand-in
 * server for the setup wizard's screens. Nothing here talks to a server. The shapes follow
 * contract drafts D (identity port) and E (mail port) of RS-35, which are proposals until
 * DG-401, DG-397 and DG-403 make them current; the wiring swaps this module for a client of the
 * real setup routes and keeps every screen as it is.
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
  /** An uploaded logo's file name, or `null` for the pack's own logo. */
  readonly logo: SetupSetting<string | null>;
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

export interface SignInSettings {
  /** `ATLAS_IDENTITY_PROVIDER`. */
  readonly provider: SetupSetting<IdentityKind>;
  /** `ATLAS_ADMISSION_POLICY`. */
  readonly admission: SetupSetting<AdmissionPolicy>;
  /** `ATLAS_ADMISSION_DOMAINS`, comma separated. */
  readonly domains: SetupSetting<string>;
  readonly entra: EntraSettings;
  readonly personal: PersonalSignInSettings;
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
  readonly adapter: SetupSetting<MailAdapter>;
  readonly smtp: SmtpSettings;
}

export interface AdministratorDraft {
  readonly displayName: string;
  readonly email: string;
}

/** Which adapters this server build can offer (D1 registered kinds; E1 adapters). */
export interface SetupCapabilities {
  readonly identity: Readonly<Record<IdentityKind, boolean>>;
}

/** What `GET` of the setup state returns once the token was accepted. */
export interface SetupState {
  readonly capabilities: SetupCapabilities;
  readonly organization: OrganizationSettings;
  readonly signIn: SignInSettings;
  readonly mail: MailSettings;
}

/**
 * The answer of a test sign-in or a test message. A failure carries a plain sentence for
 * people and, optionally, the provider's own code for an administrator to look up.
 */
export type ProbeResult =
  | { readonly kind: "success"; readonly message: string }
  | {
      readonly kind: "failure";
      readonly message: string;
      readonly providerCode?: string;
    };

export type TokenAnswer = "accepted" | "wrong" | "used";

/** The seam the screens call; the DG-401 build implements it against the server. */
export interface SetupApi {
  submitToken(token: string): Promise<TokenAnswer>;
  state(): Promise<SetupState>;
  testSignIn(draft: SignInDraft): Promise<ProbeResult>;
  sendTestMessage(draft: MailDraft, to: string): Promise<ProbeResult>;
  complete(draft: SetupDraft): Promise<{ readonly signInUrl: string }>;
}

/** What the person typed, per step. Secrets are sent once and never read back. */
export interface OrganizationDraft {
  readonly name: string;
  readonly shortName: string;
  readonly logo: string | null;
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

export interface SetupDraft {
  readonly organization: OrganizationDraft;
  readonly signIn: SignInDraft;
  readonly mail: MailDraft;
  readonly administrator: AdministratorDraft;
}

/** The stand-in server state: one setting fixed by an environment key (contract D, criterion 8). */
export const SETUP_STATE: SetupState = {
  capabilities: {
    // DG-399 (Enterprise single sign-on) has not landed: its form stays hidden.
    identity: { entra: true, "better-auth": true, "enterprise-sso": false },
  },
  organization: {
    name: stored("Example Organization"),
    shortName: stored("Example"),
    publicOrigin: fixedBy("ATLAS_PUBLIC_ORIGIN", "https://atlas.example.org"),
    logo: stored(null),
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
};

/** The stand-in token; the real one is printed once in the server log. */
export const FIXTURE_TOKEN = "atlas-setup-0000-0000-0000";

/** The stand-in administrator, prefilled in the preview. */
export const FIXTURE_ADMINISTRATOR: AdministratorDraft = {
  displayName: "Sam Example",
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
    message: "Enterprise single sign-on is not available on this server yet.",
  },
  mail: {
    kind: "failure",
    message:
      "The mail server refused the user name or password. Check both and try again.",
    providerCode: "535 5.7.8",
  },
} as const satisfies Record<IdentityKind | "mail", ProbeResult>;

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The stand-in server. `delayMs` is 0 in tests and for screenshots. */
export function fixtureSetupApi(
  scenario: FixtureScenario = "success",
  delayMs = 600,
): SetupApi {
  return {
    async submitToken(token) {
      await pause(delayMs);
      return token.trim() === FIXTURE_TOKEN ? "accepted" : "wrong";
    },
    async state() {
      return SETUP_STATE;
    },
    async testSignIn(draft) {
      await pause(delayMs);
      if (scenario === "failure") return FIXTURE_FAILURES[draft.provider];
      return {
        kind: "success",
        message:
          draft.provider === "entra"
            ? "Microsoft signed you in and Atlas read your groups. People in the groups you named can sign in."
            : "Google signed you in and Atlas read your email address. Nothing was stored.",
      };
    },
    async sendTestMessage(draft, to) {
      await pause(delayMs);
      if (scenario === "failure") return FIXTURE_FAILURES.mail;
      return {
        kind: "success",
        message:
          draft.adapter === "graph-delegated"
            ? `Sent from your own mailbox to ${to}. Check that it arrived.`
            : `The mail server accepted a message to ${to}. Check that it arrived.`,
      };
    },
    async complete() {
      await pause(delayMs);
      return { signInUrl: "/api/auth/login?returnPath=%2F" };
    },
  };
}
