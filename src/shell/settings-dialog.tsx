import { useEffect, useState } from "react";
import { Dialog, cn } from "@elabs-ai/components-ui";
import { DialogShell } from "./dialog-shell";
import { getSession, type ManagedSession } from "../managed/session-api";
import { type SessionState } from "./access-section";
import { useGateSession } from "./sign-in-screen";
import {
  SETTINGS_DIALOG_CLASS,
  SettingsSheet,
  type SettingsPreviewOptions,
} from "../settings/settings-sheet";
import {
  isAdministratorSession,
  type SettingsTabId,
} from "../settings/settings-tabs";

const SETTINGS_LABELS = {
  title: "Settings",
  description: "Your own settings and how you connect to this Atlas.",
  administratorDescription:
    "Your own settings, how you connect to this Atlas, and its administration.",
  previewDescription:
    "Preview with sample data. Nothing here is saved or sent to a server.",
} as const;

/**
 * DG-188: the dialog is the shell's `xl` (1,024 px) read-only dialog with one Close. It keeps
 * Settings' own fixed height (`SETTINGS_DIALOG_CLASS`) and its height cap, the viewport less
 * the dialog margins; the shell's width replaces the old 60rem cap (`max-w-none`).
 */
const SETTINGS_SHELL_CLASS = cn(
  SETTINGS_DIALOG_CLASS,
  "max-h-[calc(100dvh-2rem)] max-w-none",
  // The header as before: the hairline stripes, room for the close button.
  "[&>[data-slot=dialog-header]]:shrink-0 [&>[data-slot=dialog-header]]:bg-hairline-stripes [&>[data-slot=dialog-header]]:pe-8 [&>[data-slot=dialog-header]]:[--hairline-stripe-reach:12rem]",
);

/**
 * The shell's scrolling body holds the sheet, which scrolls its own content pane: it fills the
 * body, and the body reaches 1rem into the dialog's side padding, as the sheet did when it sat
 * in the dialog itself (the phone navigation bar runs edge to edge, the pane's scrollbar strip
 * sits in the padding, `SETTINGS_PANE_GUTTER`), so nothing is clipped and nothing scrolls sideways.
 */
const SETTINGS_BODY_CLASS = "-mx-4 flex flex-1 flex-col px-4";

/** `#dev/settings-preview`: the sample session shown instead of the server's. */
export interface SettingsPreview extends SettingsPreviewOptions {
  session: ManagedSession;
}

export interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  /**
   * Development builds' Settings preview (`#dev/settings-preview`) only: show this sample
   * session instead of reading `/api/session`. The preview supplies the managed client too.
   */
  preview?: SettingsPreview;
  /**
   * DG-309: `#settings&release=<v>` (a fix notice's link): each opening starts on About, on
   * that release's entry, instead of Personal.
   */
  focusRelease?: string | null;
  /** DG-399 D7b: `#settings&tab=<id>`: each opening starts on that section. */
  focusTab?: SettingsTabId | null;
}

/**
 * Settings (DG-88, reworked for the owner requirements of 2026-10-04): one fixed size on every
 * section, a navigation that never scrolls with the content, and Personal, MCP connection,
 * Access and Shortcuts for everyone plus Administration for administrators. The body is
 * `SettingsSheet`; this owns the dialog, its header and the Access section's session read.
 */
export function SettingsDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
  preview,
  focusRelease = null,
  focusTab = null,
}: SettingsDialogProps) {
  const [fetchedState, setFetchedState] = useState<SessionState>({
    status: "loading",
  });
  const [requestVersion, setRequestVersion] = useState(0);
  // A page loaded on `#settings&tab=<id>` (the sign-in test's return) mounts the dialog
  // already open, so the first opening's section is chosen here too.
  const [tab, setTab] = useState<SettingsTabId>(() =>
    open && !focusRelease && focusTab ? focusTab : "personal",
  );
  const [shownOpen, setShownOpen] = useState(open);
  const gate = useGateSession();
  const sessionState: SessionState = preview
    ? { status: "ready", session: preview.session }
    : fetchedState;
  const gateSession = preview ? preview.session : gate;

  // Each opening starts on Personal (on About for a release link). Adjusted while rendering,
  // not in an effect: the dialog's open auto-focus must already find that tab selected.
  const [shownRelease, setShownRelease] = useState(focusRelease);
  const [shownTab, setShownTab] = useState(focusTab);
  if (
    open !== shownOpen ||
    (open && (focusRelease !== shownRelease || focusTab !== shownTab))
  ) {
    setShownOpen(open);
    setShownRelease(focusRelease);
    setShownTab(focusTab);
    if (open) setTab(focusRelease ? "about" : (focusTab ?? "personal"));
  }

  useEffect(() => {
    if (!open || preview) return;
    const controller = new AbortController();
    setFetchedState({ status: "loading" });
    void getSession(controller.signal).then(
      (session) => {
        if (!controller.signal.aborted)
          setFetchedState({ status: "ready", session });
      },
      () => {
        if (!controller.signal.aborted) setFetchedState({ status: "error" });
      },
    );
    return () => controller.abort();
  }, [open, requestVersion, preview]);

  const known =
    sessionState.status === "ready" ? sessionState.session : gateSession;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell
        size="xl"
        variant="read-only"
        data-slot="settings-dialog"
        className={SETTINGS_SHELL_CLASS}
        bodyClassName={SETTINGS_BODY_CLASS}
        title={SETTINGS_LABELS.title}
        description={
          preview
            ? SETTINGS_LABELS.previewDescription
            : isAdministratorSession(known)
              ? SETTINGS_LABELS.administratorDescription
              : SETTINGS_LABELS.description
        }
        onCloseAutoFocus={onCloseAutoFocus}
        // Focus starts on the selected section's tab, as before the rework, not on the first
        // control inside the content pane.
        onOpenAutoFocus={(event) => {
          const target = event.currentTarget;
          const selected =
            target instanceof HTMLElement
              ? target.querySelector<HTMLElement>(
                  '[role="tab"][data-state="active"]',
                )
              : null;
          if (!selected) return;
          event.preventDefault();
          selected.focus();
        }}
      >
        <SettingsSheet
          tab={tab}
          onTabChange={setTab}
          sessionState={sessionState}
          gateSession={gateSession}
          onRetrySession={() => setRequestVersion((n) => n + 1)}
          preview={preview}
          focusRelease={focusRelease}
        />
      </DialogShell>
    </Dialog>
  );
}
