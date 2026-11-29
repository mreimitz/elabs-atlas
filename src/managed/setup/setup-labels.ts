/** DG-401 (design prototype): every word the setup wizard shows, in one place. */
import type {
  AdmissionPolicy,
  IdentityKind,
  MailAdapter,
} from "./setup-fixtures";
import type { SetupStepId } from "./setup-model";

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
      "Look for the line that starts with “Atlas setup token” in the server log. It works once.",
    action: "Continue",
    checking: "Checking the token…",
    wrong:
      "That token is not right. Copy it again from the server log, including every dash.",
    used: "That token was already used. Restart Atlas to print a new one, if setup is not finished.",
  },
  steps: {
    organization: {
      title: "Your organization",
      body: "How Atlas names your organization on every page and in every message it sends.",
      panelTitle: "One name, every page.",
      panelBody:
        "The name and logo appear on the sign-in screen, in the menu bar, in published views and in email.",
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
      body: "This person can invite others, manage groups and change these settings later. It can be you.",
      panelTitle: "Nobody is an administrator by accident.",
      panelBody:
        "Only the person named here becomes an administrator on first sign-in. Everyone after them is invited or admitted by the rules you chose.",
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
    logo: "Logo",
    logoBrowse: "Choose image",
    logoDescription:
      "A square SVG or PNG, at least 64 pixels. Without one, Atlas uses its own mark.",
    publicOrigin: "Address of this Atlas",
    publicOriginDescription: "Links in email and published views start here.",
  },
  signIn: {
    methodLegend: "Sign-in method",
    providers: {
      entra: {
        name: "Microsoft Entra ID",
        description:
          "Your organization’s Microsoft accounts. Atlas can read groups and search people.",
      },
      "better-auth": {
        name: "Personal sign-in",
        description:
          "People sign in with their Google account. Email and password can be added.",
      },
      "enterprise-sso": {
        name: "Enterprise single sign-on",
        description: "Any identity provider that speaks OpenID Connect.",
      },
    } satisfies Record<IdentityKind, { name: string; description: string }>,
    notSetUp: "Not set up yet",
    tested: "Tested",
    changedSinceTest: "Changed since the last test",
    setUp: "Set up",
    change: "Change",
    dialogTitle: (provider: string) => `Set up ${provider}`,
    dialogDescription: {
      entra:
        "Use the values of the app registration you created for Atlas in the Microsoft Entra admin center.",
      "better-auth":
        "Everyone can sign in with Google. Atlas keeps the accounts itself, in their own part of the database.",
      "enterprise-sso": "",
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
        "Always on. From the OAuth client you created for Atlas in Google Cloud console.",
      accounts: "Email and password",
      accountsDescription: "Optional, beside Google.",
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
    testFirst:
      "Test sign-in before you save. Atlas only saves a setup that worked.",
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
    continueHint: "Send a test message that arrives to continue.",
  },
  administrator: {
    displayName: "Name",
    email: "Email address",
    emailDescription: (provider: string) =>
      `The address this person signs in with through ${provider}. Atlas makes them administrator on that first sign-in.`,
    summary: "You chose",
  },
  complete: {
    sheet: "Done",
    title: "Atlas is set up",
    body: (name: string) =>
      `Setup is finished and cannot be opened again. Sign in as ${name} to start inviting people.`,
    action: "Sign in",
    note: "The setup token no longer works. Settings live under Administration from now on.",
  },
  test: {
    success: "It worked",
    failure: "It did not work",
    providerCode: (code: string) => `Provider’s code: ${code}`,
  },
} as const;
