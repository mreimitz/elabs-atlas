/**
 * The Settings dialog's body (owner requirements of 2026-10-04, DG-56/DG-82/DG-88).
 *
 * Layout: the dialog has one fixed size on every section (see `SETTINGS_DIALOG_CLASS`), so
 * switching sections never resizes it. The section navigation sits outside the scroll
 * container and never moves; only the right-hand content pane scrolls (its own container,
 * overscroll contained). On phones (< `sm`) the navigation becomes a horizontal bar above the
 * content, which therefore stays at the top while only the content scrolls.
 *
 * Navigation: one tablist (one tab stop, arrow keys between sections, Home/End), vertical on
 * wider screens and horizontal on phones. The Administration sections join it for
 * administrators only, under a visual group label that each of them names as its description.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  Activity,
  ChartColumn,
  Download,
  Archive,
  FileClock,
  Globe,
  Info,
  Keyboard,
  Lightbulb,
  LogIn,
  Megaphone,
  Plug,
  ShieldCheck,
  UserCog,
  UserRound,
  Users,
} from "lucide-react";
import {
  DialogBody,
  KeyboardShortcuts,
  DialogSection,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cn,
  useIsMobile,
} from "@elabs-ai/components-ui";
import type { AtlasSession } from "../managed/session-api";
import { AccessPanel, writesPausedByOutage } from "../shell/access-section";
import type { SessionState } from "../shell/access-section";
import { displayKeys, SHORTCUTS } from "../shell/keymap";
import { AdminFeedbackTab } from "../feedback/feedback-lists";
import { AdminAnnouncementsTab } from "./announcements-tab";
import { AdminSignInSettingsTab } from "./sign-in-settings-tab";
import { AdminBrandSettingsTab } from "./brand-settings-tab";
import type { BrandSettingsClient } from "./brand-settings-client";
import type { SignInSettingsClient } from "./sign-in-settings-client";
import { AdminProvisioningTab } from "./provisioning-tab";
import type { ProvisioningClient } from "./provisioning-client";
import { AdminUsersTab } from "../managed/admin/users-tab";
import { AdminAuditTab } from "../managed/admin/audit-tab";
import { PersonalActivityTab } from "../stats/personal-activity";
import { StatisticsTab } from "../stats/statistics-page";
import { AboutTab } from "./about-tab";
import { OperationsTab, useOperationsAvailability } from "./operations-tabs";
import type { OperationsClient } from "./operations-client";
import { McpTab } from "./mcp-tab";
import type { RunningRelease } from "./release-notes";
import { API_KEYS_ANCHOR, PersonalTab } from "./personal-tab";
import {
  GENERAL_TABS,
  adminTabs,
  SETTINGS_TAB_LABELS,
  isAdministratorSession,
  resolveTab,
  type SettingsTabId,
} from "./settings-tabs";

/**
 * The dialog's one size (owner requirement: every section as tall as Access, somewhat wider
 * than before). 56rem is the Access section's natural height; on a shorter viewport the dialog
 * keeps the dialog's usual 1rem margins instead. 60rem wide (was 48rem), never wider than the
 * viewport. `flex-col`: the header on top, the sections below take the rest.
 */
export const SETTINGS_DIALOG_CLASS =
  "flex h-[min(56rem,calc(100dvh-2rem))] max-w-[60rem] flex-col overflow-hidden p-4 sm:p-6";

/**
 * Room for the content pane's scrollbar (owner report of 2026-10-04: on macOS the scrollbar
 * covered the right edge of the MCP code boxes and their copy buttons). `scrollbar-gutter:
 * stable` reserves space only for a classic scrollbar; an overlay scrollbar (macOS, phones)
 * is drawn over the content. So the pane reaches 1rem into the dialog's own right padding and
 * pads its content by the same 1rem: the content keeps its right edge, in line with the dialog
 * header, and the scrollbar runs in that strip, never over a control or a border.
 */
/** How long a link's anchor is kept in place while its section's content loads (see `reveal`). */
const SETTLE_MS = 1500;

export const SETTINGS_PANE_GUTTER = "-me-4 pe-4";

export const SETTINGS_SHEET_LABELS = {
  sections: "Settings sections",
  administration: "Administration",
  shortcuts: "Shortcuts",
  shortcutsHint: "Single keys work anywhere outside a text field.",
  groups: {
    navigate: "Navigate",
    diagram: "Diagram",
    edit: "Editing",
    whiteboard: "Whiteboard",
  },
} as const;

const TAB_ICONS: Record<
  SettingsTabId,
  ComponentType<{ className?: string }>
> = {
  personal: UserRound,
  activity: Activity,
  mcp: Plug,
  access: ShieldCheck,
  shortcuts: Keyboard,
  about: Info,
  users: Users,
  statistics: ChartColumn,
  feedback: Lightbulb,
  announcements: Megaphone,
  "sign-in": LogIn,
  public: Globe,
  audit: FileClock,
  provisioning: UserCog,
  updates: Download,
  backup: Archive,
};

/** Which shortcut belongs to which group in the shared list. */
export const SHORTCUT_GROUPS: Record<
  keyof typeof SETTINGS_SHEET_LABELS.groups,
  string[]
> = {
  // DG-153: the explorer's shortcut sits with the sidebar's.
  navigate: [
    "palette",
    "close",
    "next",
    "previous",
    "sidebar",
    "explorer",
    "search",
  ],
  diagram: ["present", "lens", "story", "escape"],
  // DG-94 P4c: the process step nudge and Esc while dragging it.
  edit: ["edit", "undo", "redo", "process-nudge", "process-drag-cancel"],
  // DG-534: the whiteboard editor's keys, bound by its canvas while it has focus.
  whiteboard: [
    "whiteboard-select",
    "whiteboard-hand",
    "whiteboard-sticky",
    "whiteboard-text",
    "whiteboard-shape",
    "whiteboard-connector",
    "whiteboard-frame",
    "whiteboard-layout",
    "whiteboard-pen",
    "whiteboard-eraser",
    "whiteboard-brush",
    "whiteboard-ink-width",
    "whiteboard-pan",
    "whiteboard-place",
    "whiteboard-edit-text",
    "whiteboard-cell",
    "whiteboard-move",
    "whiteboard-resize",
    "whiteboard-snap-bypass",
    "whiteboard-connected-item",
    "whiteboard-tidy",
    "whiteboard-select-all",
    "whiteboard-step",
    "whiteboard-outline-add",
    "whiteboard-escape",
    "whiteboard-duplicate",
    "whiteboard-copy",
    "whiteboard-paste",
    "whiteboard-paste-stickies",
    "whiteboard-delete",
    "whiteboard-group",
    "whiteboard-ungroup",
    "whiteboard-forward",
    "whiteboard-backward",
    "whiteboard-front",
    "whiteboard-back",
    "whiteboard-fit",
    "whiteboard-actual",
    "whiteboard-zoom-in",
    "whiteboard-zoom-out",
    "whiteboard-menu",
  ],
};

function ShortcutsSection() {
  const groups = (
    Object.keys(SHORTCUT_GROUPS) as (keyof typeof SHORTCUT_GROUPS)[]
  ).map((id) => ({
    id,
    label: SETTINGS_SHEET_LABELS.groups[id],
    defaultOpen: true,
    items: SHORTCUT_GROUPS[id].flatMap((shortcutId) => {
      const shortcut = SHORTCUTS.find((s) => s.id === shortcutId);
      if (!shortcut) return [];
      return [
        { action: shortcut.label, keys: displayKeys(shortcut.keys) },
        ...(shortcut.alt
          ? [{ action: shortcut.label, keys: displayKeys(shortcut.alt) }]
          : []),
      ];
    }),
  }));
  return (
    <DialogSection
      title={SETTINGS_SHEET_LABELS.shortcuts}
      description={SETTINGS_SHEET_LABELS.shortcutsHint}
    >
      <KeyboardShortcuts groups={groups} searchable={false} />
    </DialogSection>
  );
}

/** Calls `onShown` once its panel's content is in the document (see `reveal`). */
function PanelShown({
  value,
  onShown,
}: {
  value: SettingsTabId;
  onShown: (value: SettingsTabId) => void;
}) {
  useLayoutEffect(() => onShown(value), [onShown, value]);
  return null;
}

/** One section's panel. Radix mounts its content only while it is the selected section. */
function SettingsPanel({
  value,
  onShown,
  children,
}: {
  value: SettingsTabId;
  onShown: (value: SettingsTabId) => void;
  children: ReactNode;
}) {
  return (
    <TabsContent value={value} className="mt-0 min-w-0">
      {children}
      <PanelShown value={value} onShown={onShown} />
    </TabsContent>
  );
}

/**
 * `#dev/settings-preview` (development builds only): what the preview's sample data replaces
 * besides the managed client, which the preview swaps for its in-memory server.
 */
export interface SettingsPreviewOptions {
  /** The hosted address the MCP snippets show instead of this page's own. */
  mcpOrigin: string;
  operationsClient?: OperationsClient;
  /** Replaces the Access section's real sign-out. */
  signOut: () => Promise<void>;
  /** The release About Atlas shows instead of reading `GET /api/version`. */
  release?: RunningRelease;
  /** Administration → Sign-in's sample settings (DG-399 D7b). */
  signInClient?: SignInSettingsClient;
  /** Administration → Provisioning's sample tokens (DG-400 S4). */
  provisioningClient?: ProvisioningClient;
  /** Administration → Public's sample settings (DG-610). */
  brandClient?: BrandSettingsClient;
}

export interface SettingsSheetProps {
  tab: SettingsTabId;
  onTabChange: (tab: SettingsTabId) => void;
  /** The dialog's own GET /api/session (the Access section shows it). */
  sessionState: SessionState;
  /** The gate's session: decides what shows before the dialog's own read lands. */
  gateSession: AtlasSession | null;
  onRetrySession: () => void;
  /** Force the phone (horizontal) or wide (vertical) layout; the viewport decides otherwise. */
  compact?: boolean;
  /** The Settings preview with sample data; absent everywhere else. */
  preview?: SettingsPreviewOptions;
  /** DG-309: About shows this release's entry (`#settings&release=<v>`). */
  focusRelease?: string | null;
}

export function SettingsSheet({
  tab,
  onTabChange,
  sessionState,
  gateSession,
  onRetrySession,
  compact: compactProp,
  preview,
  focusRelease = null,
}: SettingsSheetProps) {
  const phone = useIsMobile(640);
  const compact = compactProp ?? phone;
  const known =
    sessionState.status === "ready" ? sessionState.session : gateSession;
  const managed = known != null;
  const administrator = isAdministratorSession(known);
  const paused = known != null && writesPausedByOutage(known);
  const selfId = known ? known.subject.id : null;
  const operations = useOperationsAvailability(
    administrator,
    preview?.operationsClient,
  );
  const active = resolveTab(tab, known, operations);
  const pane = useRef<HTMLDivElement>(null);
  // Where the section last opened lands: the id of an element in it, or `null` for its top.
  // Kept until the next `open`, so running `reveal` again (React re-runs a new panel's effects
  // in development) lands in the same place instead of jumping back to the top.
  const anchor = useRef<{ tab: SettingsTabId; id: string | null } | null>(null);
  // Ends keeping a link's anchor in place (see `reveal`); null when nothing is kept.
  const settle = useRef<(() => void) | null>(null);
  useEffect(() => () => settle.current?.(), []);
  const adminLabel = "settings-admin-label";

  /**
   * Every section opens at its top; a link into a section ("Manage API keys") lands on its
   * anchor and moves focus there. Radix mounts a panel's content one render after its tab is
   * selected, so this runs from inside the panel (`PanelShown`) once that content exists, not
   * from an effect on `active`, which would look for the anchor too early.
   */
  const reveal = useCallback((shown: SettingsTabId) => {
    settle.current?.();
    const scroller = pane.current;
    if (!scroller) return;
    const to = anchor.current?.tab === shown ? anchor.current.id : null;
    const target = to ? document.getElementById(to) : null;
    if (!target || !scroller.contains(target)) {
      scroller.scrollTop = 0;
      // The link that asked for it unmounted with its section: keep focus in the shown one.
      if (to)
        scroller
          .querySelector<HTMLElement>('[role="tabpanel"][data-state="active"]')
          ?.focus({ preventScroll: true });
      return;
    }
    // Measure the final position, not one mid-way through the panel's entrance slide.
    const panel = target.closest<HTMLElement>('[role="tabpanel"]');
    for (const animation of panel?.getAnimations?.() ?? []) animation.finish();
    const land = () => {
      scroller.scrollTop +=
        target.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top;
    };
    land();
    target.focus({ preventScroll: true });
    // The panel's sections load their data after it opens and change its height, which would
    // leave the anchor short of where it landed. Keep it there while they settle, until the
    // person scrolls or presses a key, or for SETTLE_MS at most.
    if (!panel || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(land);
    observer.observe(panel);
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      for (const type of events) scroller.removeEventListener(type, stop);
      if (settle.current === stop) settle.current = null;
    };
    const timer = window.setTimeout(stop, SETTLE_MS);
    for (const type of events)
      scroller.addEventListener(type, stop, { passive: true });
    settle.current = stop;
  }, []);

  const open = (next: SettingsTabId, to: string | null = null) => {
    anchor.current = { tab: next, id: to };
    // The shown section's content is already there to land on.
    if (next === active) reveal(next);
    else onTabChange(next);
  };

  const trigger = (id: SettingsTabId, admin = false): ReactNode => {
    const Icon = TAB_ICONS[id];
    return (
      <TabsTrigger
        key={id}
        value={id}
        data-settings-tab={id}
        aria-describedby={admin ? adminLabel : undefined}
        className={cn(
          "gap-2 [&>svg]:size-4 [&>svg]:shrink-0",
          compact ? "h-11 px-3" : "w-full",
        )}
      >
        <Icon aria-hidden="true" />
        {SETTINGS_TAB_LABELS[id]}
      </TabsTrigger>
    );
  };

  return (
    <Tabs
      value={active}
      onValueChange={(value) => open(value as SettingsTabId)}
      orientation={compact ? "horizontal" : "vertical"}
      data-slot="settings-sheet"
      data-layout={compact ? "compact" : "wide"}
      className={cn(
        "flex min-h-0 flex-1",
        compact ? "flex-col gap-3" : "flex-row gap-6",
      )}
    >
      <div
        data-slot="settings-nav"
        className={cn(
          "shrink-0",
          compact
            ? "-mx-4 border-b border-rule"
            : "flex w-48 flex-col overflow-y-auto overscroll-contain",
        )}
      >
        <TabsList
          variant={compact ? "underline" : "rail"}
          aria-label={SETTINGS_SHEET_LABELS.sections}
          className={cn(
            compact
              ? "w-full flex-nowrap border-b-0 px-4 scroll-px-4"
              : "items-stretch gap-1 p-1",
          )}
        >
          {GENERAL_TABS.map((id) => trigger(id))}
          {administrator ? (
            <>
              {/* A visual group label; each Administration tab names it as its description. */}
              <div
                id={adminLabel}
                aria-hidden="true"
                data-slot="settings-admin-label"
                className={cn(
                  "shrink-0 text-meta font-medium text-muted-foreground uppercase",
                  compact
                    ? "ms-2 flex items-center border-s border-rule ps-3"
                    : "mt-4 px-3 pb-1",
                )}
              >
                {SETTINGS_SHEET_LABELS.administration}
              </div>
              {adminTabs(operations).map((id) => trigger(id, true))}
            </>
          ) : null}
        </TabsList>
      </div>
      {compact ? null : (
        <span aria-hidden="true" className="hairline-rule-y self-stretch" />
      )}
      {/* The only scroll container: the navigation and the dialog header never move. Its
          panels are focusable, so the keyboard scrolls it without a tab stop of its own. A
          stable scrollbar gutter keeps a short section and a scrolling one equally wide.
          `SETTINGS_PANE_GUTTER` keeps the content clear of an overlay scrollbar too. */}
      <DialogBody
        ref={pane}
        tabIndex={-1}
        data-settings-pane=""
        className={cn(
          "min-w-0 flex-1 [scrollbar-gutter:stable]",
          SETTINGS_PANE_GUTTER,
        )}
      >
        <SettingsPanel value="personal" onShown={reveal}>
          <PersonalTab managed={managed} paused={paused} />
        </SettingsPanel>
        <SettingsPanel value="activity" onShown={reveal}>
          <PersonalActivityTab managed={managed} />
        </SettingsPanel>
        <SettingsPanel value="mcp" onShown={reveal}>
          <McpTab
            managed={managed}
            onManageKeys={() => open("personal", API_KEYS_ANCHOR)}
            origin={preview?.mcpOrigin}
          />
        </SettingsPanel>
        <SettingsPanel value="access" onShown={reveal}>
          <AccessPanel
            state={sessionState}
            gateSession={gateSession}
            onRetry={onRetrySession}
            signOutAction={preview?.signOut}
            onSignedOut={preview ? () => {} : undefined}
          />
        </SettingsPanel>
        <SettingsPanel value="shortcuts" onShown={reveal}>
          <ShortcutsSection />
        </SettingsPanel>
        <SettingsPanel value="about" onShown={reveal}>
          <AboutTab
            release={preview?.release}
            focusRelease={focusRelease}
            administrator={administrator}
          />
        </SettingsPanel>
        {administrator ? (
          <>
            <SettingsPanel value="users" onShown={reveal}>
              <AdminUsersTab
                selfId={selfId}
                paused={paused}
                onSelfChanged={onRetrySession}
              />
            </SettingsPanel>
            <SettingsPanel value="statistics" onShown={reveal}>
              <StatisticsTab />
            </SettingsPanel>
            <SettingsPanel value="feedback" onShown={reveal}>
              <AdminFeedbackTab paused={paused} />
            </SettingsPanel>
            <SettingsPanel value="announcements" onShown={reveal}>
              <AdminAnnouncementsTab paused={paused} selfId={selfId} />
            </SettingsPanel>
            <SettingsPanel value="sign-in" onShown={reveal}>
              <AdminSignInSettingsTab
                paused={paused}
                client={preview?.signInClient}
                publicOrigin={preview?.mcpOrigin}
              />
            </SettingsPanel>
            <SettingsPanel value="audit" onShown={reveal}>
              <AdminAuditTab />
            </SettingsPanel>
            <SettingsPanel value="provisioning" onShown={reveal}>
              <AdminProvisioningTab
                paused={paused}
                client={preview?.provisioningClient}
                publicOrigin={preview?.mcpOrigin}
              />
            </SettingsPanel>
            <SettingsPanel value="public" onShown={reveal}>
              <AdminBrandSettingsTab
                paused={paused}
                client={preview?.brandClient}
              />
            </SettingsPanel>
            {operations === "offered" ? (
              <>
                <SettingsPanel value="updates" onShown={reveal}>
                  <OperationsTab
                    kind="updates"
                    paused={paused}
                    client={preview?.operationsClient}
                  />
                </SettingsPanel>
                <SettingsPanel value="backup" onShown={reveal}>
                  <OperationsTab
                    kind="backup"
                    paused={paused}
                    client={preview?.operationsClient}
                  />
                </SettingsPanel>
              </>
            ) : null}
          </>
        ) : null}
      </DialogBody>
    </Tabs>
  );
}
