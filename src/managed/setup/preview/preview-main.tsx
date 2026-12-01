/**
 * DG-401: the development preview of the setup wizard. Each screen and state
 * opens from the address (`?screen=<name>&scheme=light|dark`), so a screenshot set is one
 * address per state. No product route reaches this file; only `vite.config.mjs` beside it
 * serves it.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TooltipProvider } from "@elabs-ai/components-ui";
import {
  DARK_THEME,
  LIGHT_THEME,
  appThemes,
  installSchemeMarker,
} from "../../../themes/app-theme";
import "../../../index.css";
import {
  FIXTURE_ADMINISTRATOR,
  FIXTURE_FAILURES,
  FIXTURE_TOKEN,
  SETUP_STATE,
  fixtureSetupApi,
  type FixtureScenario,
} from "../setup-fixtures";
import { SetupFlow, type SetupScreen } from "../setup-screens";

const TESTED = {
  kind: "success",
  message:
    "Microsoft signed you in and Atlas read your groups. People in the groups you named can sign in.",
} as const;
const MAIL_SENT = {
  kind: "success",
  message:
    "The mail server accepted a message to sam@example.org. Check that it arrived.",
} as const;

/** Every state the preview can open on. */
export const PREVIEW_SCREENS: Readonly<Record<string, SetupScreen>> = {
  token: { kind: "token" },
  "token-wrong": {
    kind: "token",
    token: "atlas-setup-0000-0000",
    answer: "refused",
  },
  organization: {
    kind: "wizard",
    state: SETUP_STATE,
    start: { step: "organization" },
  },
  "sign-in": { kind: "wizard", state: SETUP_STATE, start: { step: "sign-in" } },
  "sign-in-dialog": {
    kind: "wizard",
    state: SETUP_STATE,
    start: { step: "sign-in", dialogOpen: true },
  },
  "sign-in-dialog-success": {
    kind: "wizard",
    state: SETUP_STATE,
    start: { step: "sign-in", dialogOpen: true, dialogResult: TESTED },
  },
  "sign-in-dialog-error": {
    kind: "wizard",
    state: SETUP_STATE,
    start: {
      step: "sign-in",
      dialogOpen: true,
      dialogResult: FIXTURE_FAILURES.entra,
    },
  },
  "sign-in-personal-dialog": {
    kind: "wizard",
    state: SETUP_STATE,
    start: { step: "sign-in", provider: "better-auth", dialogOpen: true },
  },
  "sign-in-personal-dialog-error": {
    kind: "wizard",
    state: SETUP_STATE,
    start: {
      step: "sign-in",
      provider: "better-auth",
      dialogOpen: true,
      dialogResult: FIXTURE_FAILURES["better-auth"],
    },
  },
  "sign-in-tested": {
    kind: "wizard",
    state: SETUP_STATE,
    start: { step: "sign-in", signInSaved: TESTED },
  },
  email: {
    kind: "wizard",
    state: SETUP_STATE,
    start: {
      step: "email",
      signInSaved: TESTED,
      testRecipient: "sam@example.org",
    },
  },
  "email-success": {
    kind: "wizard",
    state: SETUP_STATE,
    start: {
      step: "email",
      signInSaved: TESTED,
      testRecipient: "sam@example.org",
      mailResult: MAIL_SENT,
    },
  },
  "email-error": {
    kind: "wizard",
    state: SETUP_STATE,
    start: {
      step: "email",
      signInSaved: TESTED,
      testRecipient: "sam@example.org",
      mailResult: FIXTURE_FAILURES.mail,
    },
  },
  administrator: {
    kind: "wizard",
    state: {
      ...SETUP_STATE,
      signInTest: TESTED,
      administrator: FIXTURE_ADMINISTRATOR,
    },
    start: { step: "administrator", signInSaved: TESTED },
  },
  complete: {
    kind: "complete",
    administratorName: FIXTURE_ADMINISTRATOR.name,
  },
};

const params = new URLSearchParams(window.location.search);
const scheme = params.get("scheme") === "dark" ? "dark" : "light";
const screen =
  PREVIEW_SCREENS[params.get("screen") ?? "token"] ?? PREVIEW_SCREENS.token!;
const scenario: FixtureScenario =
  params.get("scenario") === "failure" ? "failure" : "success";
// Screenshots want no waiting; a person clicking through wants to see the pending text.
const api = fixtureSetupApi(scenario, params.has("instant") ? 0 : 700);
// A screen inside the wizard starts with the token already accepted, so its saves answer.
if (screen.kind === "wizard") await api.submitToken(FIXTURE_TOKEN);

installSchemeMarker();
console.info(`[setup-preview] token for this preview: ${FIXTURE_TOKEN}`);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider
      themes={appThemes}
      defaultTheme={scheme === "dark" ? DARK_THEME : LIGHT_THEME}
      storageKey={null}
    >
      <TooltipProvider>
        <SetupFlow api={api} initial={screen} />
      </TooltipProvider>
    </ThemeProvider>
  </StrictMode>,
);
