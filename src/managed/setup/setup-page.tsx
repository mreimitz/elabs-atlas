/**
 * DG-401 slice C2: the page at `/setup`. It renders before the session gate (nobody can sign
 * in yet) and loads apart from the app. A page that is the test sign-in's window back from
 * the provider reports to the wizard and closes itself (`reportSignInReturn`).
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { Text, TooltipProvider } from "@elabs-ai/components-ui";
import {
  LIGHT_THEME,
  THEME_STORAGE_KEY,
  appThemes,
} from "../../themes/app-theme";
import { createSetupApi, reportSignInReturn } from "./setup-api";
import { SETUP_LABELS } from "./setup-labels";
import { SetupFlow } from "./setup-screens";

export function renderSetupPage(container: HTMLElement): void {
  const returned = reportSignInReturn();
  createRoot(container).render(
    <StrictMode>
      <ThemeProvider
        themes={appThemes}
        defaultTheme={LIGHT_THEME}
        storageKey={THEME_STORAGE_KEY}
      >
        <TooltipProvider>
          {returned ? (
            <main className="grid min-h-dvh place-items-center p-8">
              <Text as="p" tone="muted" data-slot="setup-sign-in-returned">
                {SETUP_LABELS.signIn.popupDone}
              </Text>
            </main>
          ) : (
            <SetupFlow api={createSetupApi()} />
          )}
        </TooltipProvider>
      </ThemeProvider>
    </StrictMode>,
  );
  if (returned) window.close();
}
