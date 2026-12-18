import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import {
  LIGHT_THEME,
  THEME_STORAGE_KEY,
  appThemes,
  installSchemeMarker,
} from "./themes/app-theme";
// Monaco's web workers for Vite (editor README); without it Monaco falls back to the main thread.
import "./compat/monaco-environment";
import "./index.css";
import "./illustration/runtime/illustration-runtime.css"; // DG-173
import "./illustration/runtime/illustration-motion.css"; // DG-183
import { App } from "./app";
import { SessionGate } from "./shell/sign-in-screen";
import { ThemePreferenceSync } from "./shell/theme-preference";
// DG-04: registers every vendored icon (public/icons/index.json) as a ServiceLogo mark.
import { registerIconPacks } from "./icons/register-packs";
import { AtlasAwareLink } from "./links";
import { provideLinkLayer } from "./interaction/surface-link";
import { provideFrameView } from "./nodes/frame-slot";
import { provideWhiteboardSheet } from "./managed/figures/whiteboard-sheet-slot"; // DG-540
// DG-16: the text history, the unload guard and share links.
import { guardUnload } from "./io/files";
import { managedEditsUnsaved } from "./managed/editing/use-managed-editing";
import { signInMoveKept } from "./managed/session-end";
import { PageCacheProvider } from "./managed/page-cache";
import { loadSharedDoc } from "./io/share-url";
import { isSetupPath } from "./managed/setup/setup-path";
import { takeSignInTestReturn } from "./settings/sign-in-settings-client";
import { diagramStore } from "./state/diagram-store";
import { installHistory, onHistoryKeyDown } from "./state/history";

registerIconPacks();
// The neutral `data-color-scheme` marker core CSS keys light and dark on follows the applied theme.
installSchemeMarker();
// DG-283: the Atlas surfaces draw the shared link layer (the published view hands in nothing).
provideLinkLayer(AtlasAwareLink);
// DG-116: frames drawing another kind's diagram (the hosts may not import their renderer).
provideFrameView(() => import("./nodes/frame-view"));
// DG-540: a board placed in a document (its tiles draw figures, so the figure may not import it).
provideWhiteboardSheet(
  () => import("./managed/figures/whiteboard-figure-sheet"),
);

// DG-579: the gate asks once whether this is the account's first workspace visit.
const claimGuideVisit = (signal: AbortSignal) =>
  import("./managed/store").then(({ managedClient }) =>
    signal.aborted ? false : managedClient().claimGuideVisit(signal),
  );

function render() {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ThemeProvider
        themes={appThemes}
        defaultTheme={LIGHT_THEME}
        storageKey={THEME_STORAGE_KEY}
      >
        <ThemePreferenceSync />
        <PageCacheProvider>
          <SessionGate claimGuideVisit={claimGuideVisit}>
            <App />
          </SessionGate>
        </PageCacheProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}

// DG-401 slice C2: `/setup` (or `/setup/`) is the setup wizard, before any session exists; it
// loads apart.
if (isSetupPath(window.location.pathname))
  void import("./managed/setup/setup-page").then(({ renderSetupPage }) =>
    renderSetupPage(document.getElementById("root")!),
  );
// DG-399 D7b: an administrator's test sign-in back from the provider: its window reports to
// Settings and closes; any other visit opens Settings on Sign-in (the URL becomes its route).
// DG-16: a share link (`#doc=…`) replaces the seed before the first render; the history
// starts after it, so the shared document is where Undo stops.
else if (!takeSignInTestReturn(document.getElementById("root")))
  void loadSharedDoc().then(() => {
    installHistory();
    window.addEventListener("keydown", onHistoryKeyDown);
    guardUnload(() => {
      // A standalone picture is clean, but opening one must not discard retained unsaved text.
      const { text, loadedText } = diagramStore.get();
      // A managed document whose edits could not be saved holds them in memory only, even
      // while another document is shown.
      // A Markdown document's edits are not in this store: its session status says if they are
      // pending, in flight or failed (`managedEditsUnsaved`).
      return text !== loadedText || managedEditsUnsaved();
      // DG-278: the sign-in after a session ended, every unsaved text kept in this tab.
    }, signInMoveKept);
    render();
  });
