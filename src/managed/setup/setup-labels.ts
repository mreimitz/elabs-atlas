/** DG-401: every word the setup wizard shows, in one place. */
import type {
  AdmissionPolicy,
  IdentityKind,
  MailAdapter,
  SsoProtocol,
} from "./setup-fixtures";
import { PASSWORD_MIN, type SetupStepId } from "./setup-model";

export const SETUP_LABELS = {
  eyebrow: "Set up Atlas",
  back: "Back",
  continue: "Continue",
  finish: "Finish setup",
  working: "Working…",
  sheet: (number: number, name: string) =>
    `Sheet ${String(number).padStart(2, "0")} · ${name}`,
  fixed: {
    badge: "Set on the server",
    description: (key: string) =>
      `Fixed by the environment key ${key}. Change it there and restart Atlas.`,
  },
  secretHeld: "A secret is saved. Leave this empty to keep it.",
  secretOnce: "Atlas keeps this secret and never shows it again.",
  token: {
    sheet: "Setup",
    title: "Set up this Atlas",
    body: "This Atlas has no administrator yet. To prove you run this server, paste the one-time setup token it printed in its log when it started.",
    label: "Setup token",
    description:
      "Look for the line “Atlas is not set up yet” in the server log; the token is printed with it. It works once.",
    action: "Continue",
    checking: "Checking the token…",
    refused:
      "Atlas did not accept that token. Copy it again from the newest server log, including every dash; once used, it works only after Atlas restarts.",
    ended:
      "The setup session ended. Paste the setup token again; if it was used already, restart Atlas for a new one.",
  },
  steps: {
    organization: {
      title: "Your organization",
      body: "How Atlas names your organization on every page and in every message it sends.",
      panelTitle: "One name, every page.",
      panelBody:
        "The name appears on the sign-in screen, in the menu bar, in published views and in email.",
    },
    "sign-in": {
      title: "How people sign in",
      body: "Choose where people prove who they are, then set it up and test it with your own account.",
      panelTitle: "Atlas keeps its own sessions.",
      panelBody:
        "The provider only answers who someone is. Atlas decides who may come in, and rechecks it while they work.",
    },
    email: {
      title: "Email",
      body: "Atlas sends invitations and share notices. Choose how they leave, then send yourself a test message.",
      panelTitle: "Every message, one design.",
      panelBody:
        "Invitations, share notices and announcements look the same whichever way they are sent.",
    },
    administrator: {
      title: "First administrator",
      body: "The first administrator can invite others, manage groups and change these settings later.",
      panelTitle: "Nobody is an administrator by accident.",
      panelBody:
        "Only the person named here becomes an administrator. Everyone after them is invited or admitted by the rules you chose.",
    },
  } satisfies Record<
    SetupStepId,
    { title: string; body: string; panelTitle: string; panelBody: string }
  >,
  organization: {
    name: "Organization name",
    nameDescription: "As people know it, for example in a page title.",
    shortName: "Short name",
    shortNameDescription:
      "Used where space is tight: the sheet foot, tabs, email subjects.",
    publicOrigin: "Address of this Atlas",
    publicOriginDescription: "Links in email and published views start here.",
  },
  signIn: {
    methodLegend: "Sign-in method",
    /** Personal sign-in under a single sign-on key: the server's own refusal. */
    personalLocked: (key: string) =>
      `Personal sign-in is not available: ${key} is set, so Atlas starts with enterprise single sign-on. Unset every ATLAS_AUTH_SSO_ key for personal sign-in.`,
    /** A method the environment's sign-in kind rules out, beside the ones it allows. */
    providerLocked: (key: string) =>
      `Not available: ${key} on the server sets Atlas’s own sign-in, which runs personal sign-in or enterprise single sign-on.`,
    providers: {
      entra: {
        name: "Microsoft Entra ID",
        description:
          "Your organization’s Microsoft accounts. Atlas can read groups and search people.",
      },
      "better-auth": {
        name: "Personal sign-in",
        description:
          "People sign in with Google, with an email address and a password, or both.",
      },
      "enterprise-sso": {
        name: "Enterprise single sign-on",
        description:
          "Your organization’s identity provider, over OpenID Connect or SAML. Its groups decide who may sign in.",
      },
    } satisfies Record<IdentityKind, { name: string; description: string }>,
    notSetUp: "Not set up yet",
    tested: "Tested",
    saved: "Saved",
    changedSinceTest: "Changed since the last test",
    setUp: "Set up",
    change: "Change",
    dialogTitle: (provider: string) => `Set up ${provider}`,
    dialogDescription: {
      entra:
        "Use the values of the app registration you created for Atlas in the Microsoft Entra admin center.",
      "better-auth":
        "People sign in with Google, with an email address and a password, or both. Atlas keeps the accounts itself, in their own part of the database.",
      "enterprise-sso":
        "Register Atlas at your identity provider with the addresses shown here, then paste what the provider gives you. People in the groups you map sign in through it; passwords stay off for everyone but the first administrator.",
    } satisfies Record<IdentityKind, string>,
    sections: {
      connection: "Connection",
      connectionDescription: "From the app registration’s overview page.",
      admission: "Who may sign in",
      admissionDescription:
        "Everyone else is turned away, even with a valid account.",
      directory: "Directory",
      directoryDescription: "What Atlas may ask Microsoft about people.",
      google: "Google",
      googleDescription:
        "From the OAuth client you created for Atlas in Google Cloud console. Leave both empty to turn Google off. The sign-in test signs you in with Google.",
      accounts: "Email and password",
      accountsDescription: "Needed when Google is off.",
      provider: "Identity provider",
      providerDescription:
        "From the application you registered for Atlas at your identity provider. The sign-in test signs you in through it.",
      ssoAdmissionDescription:
        "People in these groups sign in; everyone else is turned away, even with a valid account.",
      ssoGoogleDescription:
        "Optional, beside single sign-on. From the OAuth client you created for Atlas in Google Cloud console; leave both empty to turn Google off. The sign-in test does not try Google.",
    },
    entra: {
      tenantId: "Directory (tenant) ID",
      clientId: "Application (client) ID",
      clientSecret: "Client secret",
      clientSecretDescription:
        "The secret’s value, shown once when you made it.",
      groups: "Groups that may sign in",
      groupsDescription: "Object IDs of the groups, separated by commas.",
      nestedGroups: "Count members of nested groups",
      directoryAccess: "Directory access",
      directoryAccessOptions: {
        application: {
          name: "As Atlas",
          description:
            "One permission for the whole app. No email from people’s own mailboxes.",
        },
        delegated: {
          name: "As the signed-in person",
          description:
            "Each person grants access once. Allows email from their own mailbox.",
        },
      },
      peopleSearch: "Let people search for colleagues and groups",
      readiness: "Readiness probe account",
      readinessDescription:
        "Optional. An account Atlas looks up to check that the directory answers.",
    },
    personal: {
      googleClientId: "Client ID",
      googleClientSecret: "Client secret",
      googleRedirect: "Authorized redirect URI",
      googleRedirectDescription:
        "Add this address to the OAuth client before you test.",
      emailPassword: "Sign in with email and password",
      requireVerifiedEmail: "Require a verified email address",
      requireVerifiedEmailDescription:
        "Needs email, the next step. Without it, people can sign in right away.",
    },
    sso: {
      protocolLegend: "Protocol",
      protocols: {
        oidc: {
          name: "OpenID Connect",
          description:
            "The provider names its issuer address and gives Atlas a client ID and secret.",
        },
        saml: {
          name: "SAML 2.0",
          description:
            "The provider names its sign-on address and entity ID and signs its answers with a certificate.",
        },
      } satisfies Record<SsoProtocol, { name: string; description: string }>,
      issuer: "Issuer",
      issuerDescription:
        "The provider’s https address, for example https://login.example.org. Atlas reads the rest from it.",
      clientId: "Client ID",
      clientSecret: "Client secret",
      redirect: "Redirect URI",
      redirectDescription:
        "Register this address at the provider before you test.",
      samlEntryPoint: "Sign-on URL",
      samlEntryPointDescription:
        "The provider’s single sign-on address, where Atlas sends people to sign in.",
      samlIdpEntityId: "Identity provider entity ID",
      samlIdpCert: "Signing certificate",
      samlIdpCertDescription:
        "The provider’s X.509 certificate in PEM form, as its metadata gives it.",
      acs: "Assertion consumer service URL",
      acsDescription:
        "Where the provider posts its answer. Register this address before you test.",
      entityId: "Entity ID and metadata URL",
      entityIdDescription:
        "Atlas’s name at the provider. The same address serves Atlas’s metadata.",
      admissionGroups: "Groups that may sign in",
      admissionGroupsDescription:
        "Group names as the provider sends them, separated by commas.",
      administratorGroups: "Administrator groups",
      administratorGroupsDescription:
        "Optional. People in these groups sign in and also become administrators of Atlas.",
      groupsClaim: "Groups claim",
      groupsClaimDescription: {
        oidc: "The ID token claim that lists a person’s groups. Left empty, Atlas reads groups.",
        saml: "The assertion attribute that lists a person’s groups. Left empty, Atlas reads groups.",
      } satisfies Record<SsoProtocol, string>,
      groupsStale:
        "You changed the groups after this test, so what they decide for you is not known yet. Test again to see it.",
      admission: "Members of the mapped groups",
    },
    admission: {
      label: "Sign-in rule",
      options: {
        "directory-groups": "Members of the groups below, and people invited",
        invitation: "Only people an administrator invites",
        domain: "Anyone with an email address in these domains",
        open: "Anyone who can sign in",
      } satisfies Record<AdmissionPolicy, string>,
      openWarning:
        "Anyone on the internet who creates an account gets in. Use this only for a personal or trial Atlas.",
      domains: "Allowed email domains",
      domainsDescription: "For example example.org, separated by commas.",
    },
    test: "Test sign-in",
    testingVia: {
      entra: "Microsoft",
      "better-auth": "Google",
      "enterprise-sso": "your identity provider",
    } satisfies Record<IdentityKind, string>,
    testing: (provider: string) => `Waiting for ${provider}…`,
    popupBlocked:
      "Your browser blocked the sign-in window. Allow pop-ups for this address and test again.",
    popupDone: "Sign-in finished. You can close this window.",
    testFirst:
      "Test sign-in before you save. Atlas only saves a setup that worked.",
    noTest:
      "Email and password needs no test. You name the first administrator at the end.",
    savedUntested:
      "Saved. People sign in with an email address and a password.",
    save: "Save",
    continueHint: "Set up and test a sign-in method to continue.",
  },
  email: {
    modeLegend: "How messages are sent",
    modes: {
      "graph-delegated": {
        name: "From the person’s own mailbox",
        description:
          "Through Microsoft, as whoever invites or shares. Replies land in their inbox.",
      },
      smtp: {
        name: "From one Atlas address",
        description:
          "Through your mail server, from an address such as atlas@your domain.",
      },
      none: {
        name: "Don’t send email",
        description:
          "Invitations become a link to copy and pass on. You can turn email on later.",
      },
    } satisfies Record<MailAdapter, { name: string; description: string }>,
    ownMailboxNeedsDelegated:
      "Needs Microsoft Entra ID with directory access as the signed-in person.",
    smtp: {
      section: "Mail server",
      host: "Server address",
      port: "Port",
      security: "Encryption",
      securityOptions: {
        starttls: "STARTTLS (port 587)",
        tls: "TLS from the start (port 465)",
        none: "None, inside a trusted network only",
      },
      username: "User name",
      usernameDescription: "Leave empty if the server needs no sign-in.",
      password: "Password",
      sender: "Send from",
      senderDescription: "The address people see and reply to.",
    },
    testTo: "Send the test to",
    test: "Send test message",
    testing: "Sending…",
    noneNote:
      "Nothing to test. Atlas will show a link to copy wherever it would send email.",
    ownMailboxNote:
      "Nothing to test now: each message leaves from the mailbox of the person who sends it, once they have granted access.",
    continueHint: "Send a test message that arrives to continue.",
  },
  administrator: {
    name: "Name",
    email: "Email address",
    provider: "Signs in with",
    retest:
      "To make someone else the administrator, go back to sign-in and test it with their account.",
    missing:
      "Test sign-in first: the person who signs in becomes the administrator.",
    choiceLegend: "Who becomes the first administrator",
    choices: {
      tested: {
        name: "The account you tested",
        description: "The person who signed in during the sign-in test.",
      },
      typed: {
        name: "A new account with email and password",
        description: "Signs in with the address and password you enter here.",
      },
    },
    typedEmail: "Email address",
    typedPassword: "Password",
    typedPasswordDescription: `At least ${PASSWORD_MIN} characters. Atlas stores only its hash.`,
    typedName: "Name",
    typedNameDescription:
      "Optional. The email address is used if you leave it empty.",
    summary: "You chose",
    breakGlass:
      "This is the break-glass administrator. With single sign-on on, it is the only account that signs in with a password, for when your identity provider is down. Keep its password somewhere safe.",
  },
  complete: {
    sheet: "Done",
    title: "Atlas is set up",
    body: (name: string) =>
      `Setup is finished and cannot be opened again. Restart Atlas so it uses these settings, then sign in as ${name} to start inviting people.`,
    /** Under enterprise single sign-on: people join by their groups, not by invitation. */
    bodySso: (name: string) =>
      `Setup is finished and cannot be opened again. Restart Atlas so it uses these settings. People in the admission groups then sign in through your identity provider; nobody needs an invitation. ${name} is the break-glass administrator, the one account that signs in with a password when the provider is down.`,
    note: "The setup token no longer works. Settings live under Administration from now on.",
  },
  test: {
    success: "It worked",
    failure: "It did not work",
    providerCode: (code: string) => `Provider’s code: ${code}`,
  },
} as const;

/** The provider-code line of a failed test, or null when no provider answered: Atlas's own address guard refused before connecting. */
export function providerCodeLine(result: {
  kind: string;
  providerCode?: string;
}): string | null {
  if (result.kind !== "failure" || !result.providerCode) return null;
  if (result.providerCode === "address-refused") return null;

  return SETUP_LABELS.test.providerCode(result.providerCode);
}
