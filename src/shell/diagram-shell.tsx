import { wording } from "../pack/wording";
import { ShellToolbarProvider } from "./shell-toolbar";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Dialog,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
  SkipLink,
  useIsMobile,
  useSidebar,
  cn,
} from "@elabs-ai/components-ui";
import { ManagedActionHost } from "../managed/action-host"; // DG-153
import { Explorer, EXPLORER_ID } from "../explorer/explorer"; // DG-153
import { ReviewsModal, useReviewLinks } from "../reviews/reviews-modal"; // DG-215
import { reviewHashSelection } from "../reviews/reviews-link";
import { reviewsActions, useReviews } from "../reviews/reviews-store";
import { EXPLORER_LABELS } from "../explorer/explorer-labels"; // DG-153
import {
  explorerActions,
  useCloseExplorerOnUnmount,
  useExplorer,
} from "../explorer/explorer-store"; // DG-153
import { navigate, toHash, useRoute, type Route } from "../routes/use-hash";
import { flushAuthoring } from "../state/authoring-flush";
import {
  DocTabs,
  InboxSidebarBridge,
  PhoneOpenTabs,
  PhoneShellTools,
} from "./doc-tabs";
import {
  docTabId,
  focusDocTab,
  focusSelectedTab,
  focusAfterClose,
  focusSoon,
  workspaceElement,
  WORKSPACE_ID,
} from "./focus";
import { useShellKeymap } from "./keymap";
import { fileTitle, modeActions, useMode, routeTabPath } from "./mode-store";
import { SessionAccount } from "./access-section";
import { RailNav } from "./rail-nav";
import { SidebarEdge, useSidebarWidth } from "./sidebar-sash"; // DG-153
import { useLibraryAutoRail } from "./use-workspace-layout"; // DG-284
import { BrandMark } from "./brand-mark";
import { WithTooltip } from "./with-tooltip";
import { FindLayer } from "./find-marks/find-bar"; // DG-484
import { DialogShell } from "./dialog-shell";
import { SettingsDialog } from "./settings-dialog";
import type { SettingsTabId } from "../settings/settings-tabs";
import { useGateSession } from "./sign-in-screen";
import { TopBar } from "./top-bar";
import { SearchSidebarBridge } from "./workspace-search";
import { SearchModal } from "./search-modal/search-modal"; // DG-482

export interface DiagramShellProps {
  children: ReactNode;
}

/** Target of the skip link: the workspace (or whichever page replaces it). */
export { WORKSPACE_ID };

function sidebarPreference(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie
    .split("; ")
    .some((part) => part === "sidebar_state=true");
}

/** The shell's strings, in one place (`conventions/i18n-strings`). */
const SHELL_LABELS = {
  skipLink: "Skip to diagram",
  navigation: "Atlas",
  appName: wording("shell.name", "{product}"),
  appSubtitle: wording("shell.subtitle", "architecture-diagrams"),
  openSidebar: "Open sidebar",
  replaceTitle: "Replace your edits?",
  replaceDescription: (title: string) =>
    `The shared diagram you are viewing has edits that are not in the workspace. Opening ${title} replaces them.`,
  replaceConfirm: "Replace my edits",
  // DG-186: Escape in edit mode asks first only when a change could not be saved (owner
  // decisions 2026-10-24).
  escapeTitle: "Leave edit mode?",
  escapeDescription:
    "Some of your changes could not be saved. Leave keeps them as your draft: Edit shows them again.",
  escapeKeep: "Keep editing",
  escapeLeave: "Leave",
} as const;

/**
 * The dashboard app shell frame (plan §3.1) — the Atlas rail (Home, Workspace tree, Catalog,
 * Settings, the local user), the top bar, the open-diagram tabs, and the page `App` renders as
 * `children`. Structure copied from `packages/charts/src/templates-dashboard.stories.tsx`
 * (the canonical dashboard template). It owns the shell keymap, the ⌘K palette and the
 * "replace my edits" confirmation.
 */
export function DiagramShell({ children }: DiagramShellProps) {
  return (
    <ShellToolbarProvider>
      <DiagramShellFrame>{children}</DiagramShellFrame>
    </ShellToolbarProvider>
  );
}

const HowToBuildDialog = lazy(() =>
  import("../how-to-build/guide").then(({ HowToBuildDialog }) => ({
    default: HowToBuildDialog,
  })),
);

function DiagramShellFrame({ children }: DiagramShellProps) {
  useShellKeymap();
  const route = useRoute();
  const browsing =
    route.kind === "home" ||
    route.kind === "catalog" ||
    route.kind === "settings";
  const [settingsOpen, setSettingsOpen] = useState(false);
  const gateSession = useGateSession();
  const settingsReturnTo = useRef<HTMLElement | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId | null>(null);
  const [guideTrigger, setGuideTrigger] = useState<HTMLElement | null>(null);
  const openSettings = (returnTo?: HTMLElement | null, tab?: SettingsTabId) => {
    settingsReturnTo.current = returnTo ?? workspaceElement();
    setSettingsTab(tab ?? null);
    setSettingsOpen(true);
  };
  // One rail and one persisted open state across collection browsing and documents.
  const [sidebarOpen, setSidebarOpen] = useState(sidebarPreference);
  const openPaths = useMode((s) => s.openPaths);
  // DG-153: the sidebar's width (240 px to half the window, GitHub #33). While the sash is dragged it writes
  // the variable on the frame itself, so this does not render every frame.
  const sidebarWidth = useSidebarWidth();
  // DG-284 (owner decision 2026-10-31, "Auto-collapse to rail"): the library the person has open
  // shows as the rail while the workspace's open panes do not fit beside it, and comes back when
  // they do. Drawn only: the stored open state (the cookie, written by the person's own toggle)
  // and the stored width are never changed by it. The person's own collapse wins and is kept.
  const library = useLibraryAutoRail(sidebarOpen, sidebarWidth);
  // The workspace is the shown tab's panel (the strip's `aria-controls` points here).
  const tabPath = routeTabPath(route);
  // DG-422: a phone draws no strip, so the workspace is no tab's panel there (no label that
  // points at a missing tab); opening a document hands focus to the workspace instead.
  const phone = useIsMobile();
  const tabpanel =
    tabPath !== null && openPaths.includes(tabPath) && !phone
      ? { role: "tabpanel", "aria-labelledby": docTabId(tabPath) }
      : {};
  // DG-153: the file explorer is the design system's modal dialog over the whole app. The top
  // bar and the workspace stay mounted underneath (inert), so the tab is as it was on return;
  // the sidebar's body is inert too and its tree is not drawn (the explorer draws it, and the
  // tree's rows are found by id). It reads the hosted library, so a managed session offers it.
  const managed = gateSession !== null;
  const explorerWanted = useExplorer((s) => s.open);
  const explorerOpen = explorerWanted && managed;
  const sidebarCovered = explorerOpen;
  // Without the hosted library (no session) the shortcut opens nothing.
  useEffect(() => {
    if (explorerWanted && !managed) explorerActions.close();
  }, [explorerWanted, managed]);
  useCloseExplorerOnRoute(toHash(route));
  useCloseExplorerOnUnmount();
  // DG-215: Reviews is a modal over the page, as the explorer is; a route change closes it.
  const reviewsOpen = useReviews((s) => s.open) && managed;
  useReviewLinks(managed);
  useCloseReviewsOnRoute(toHash(route));
  return (
    // Starts on the icon rail (wave-2 review M1): the expanded sidebar costs the canvas 208 px,
    // which the review measured as 0.479 → 0.424 fit zoom on Lakehouse at 1920. The trigger
    // or Ctrl/⌘+B opens it; the rail's tooltips name each entry (rail-nav.tsx).
    <SidebarProvider
      open={sidebarOpen && !library.railed}
      onOpenChange={(next) => {
        // Opening the railed library is the latest request: it stays open (RS-24 pane policy).
        library.keepOpen(next && library.railed);
        setSidebarOpen(next);
      }}
      data-library-rail={library.railed ? "auto" : undefined}
      style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
      // A drag (the sash sets `data-resizing`) moves the edge every frame: no easing then.
      className="data-[resizing=true]:[&_[data-slot=sidebar-container]]:transition-none data-[resizing=true]:[&_[data-slot=sidebar-gap]]:transition-none"
      onClickCapture={(event) => {
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const link =
          event.target instanceof Element
            ? event.target.closest<HTMLAnchorElement>("a[href]")
            : null;
        if (!link || link.target === "_blank" || link.hasAttribute("download"))
          return;
        const destination = new URL(link.href, window.location.href);
        if (
          destination.origin === window.location.origin &&
          destination.pathname === window.location.pathname &&
          destination.hash !== window.location.hash &&
          !flushAuthoring()
        )
          event.preventDefault();
      }}
      onClick={(event) => {
        // DG-153: a tab chosen from the strip leaves the explorer (a different tab changes the
        // route, which closes it too), as does a link to the page already shown.
        if (!explorerOpen || event.defaultPrevented) return;
        const target = event.target instanceof Element ? event.target : null;
        const link = target?.closest<HTMLAnchorElement>("a[href]");
        if (
          target?.closest('[data-slot="doc-tabs"] [role="tab"]') ||
          (link &&
            link.target !== "_blank" &&
            new URL(link.href, window.location.href).href ===
              window.location.href)
        )
          explorerActions.close("route");
      }}
    >
      <CloseBrowserMobileSidebar routeKind={route.kind} />
      {/*
       * The app routes on `location.hash` (`#d/…`, `#settings`, …), so the skip link's own
       * `href="#diagram-workspace"` would navigate away from the current route: focus the
       * target directly instead. P4: library gap — SkipLink assumes hash navigation is free.
       */}
      <SkipLink
        targetId={explorerOpen ? EXPLORER_ID : WORKSPACE_ID}
        onClick={(event) => {
          event.preventDefault();
          document
            .getElementById(explorerOpen ? EXPLORER_ID : WORKSPACE_ID)
            ?.focus();
        }}
      >
        {explorerOpen ? EXPLORER_LABELS.skipLink : SHELL_LABELS.skipLink}
      </SkipLink>
      {/* P4: library gap — Sidebar renders plain divs, no landmark (axe `region`); the
          navigation role goes on its container, which receives the spread props. */}
      <SidebarUnlessPhoneExplorer explorerOpen={explorerOpen}>
        <Sidebar
          collapsible="icon"
          role="navigation"
          aria-label={SHELL_LABELS.navigation}
        >
          {/* `h-header` so the brand row shares the top bar's band (wave-0 review m7). */}
          <SidebarHeader className="h-header justify-center px-3">
            <SidebarBrand />
          </SidebarHeader>
          <SidebarContent
            inert={sidebarCovered || undefined}
            aria-hidden={sidebarCovered || undefined}
            className="overflow-hidden overscroll-none"
          >
            {/* DG-422: a phone's open tabs, which its one bar no longer shows. */}
            {sidebarCovered ? null : <PhoneOpenTabs />}
            {sidebarCovered ? null : (
              <RailNav onHowToBuild={managed ? setGuideTrigger : undefined} />
            )}
          </SidebarContent>
          <SidebarFooter
            inert={sidebarCovered || undefined}
            aria-hidden={sidebarCovered || undefined}
          >
            {/* P4: library gap — NavUser has no signed-out / local state: `user` (name and
              email) is required and "Sign out" always shows (docs/findings/DG-22-shell-v2.md).
              The row reflects the gate's one session probe; it never fetches on its own. */}
            {/* DG-422: feedback, notifications and theme, from a phone's tab strip. */}
            <PhoneShellTools />
            <div data-settings-account>
              <SessionAccount
                session={gateSession}
                onSettings={() =>
                  openSettings(
                    document.querySelector<HTMLElement>(
                      '[data-settings-account] button[aria-haspopup="menu"]',
                    ),
                  )
                }
              />
            </div>
          </SidebarFooter>
          <SidebarEdge />
        </Sidebar>
      </SidebarUnlessPhoneExplorer>
      {/* `overflow-clip`, not `hidden`: a hidden box is still a scroll container, so a block's
          `scrollIntoView` scrolled this `<main>` and pushed the header off-screen (DG-200). Only
          the panes inside scroll. */}
      {/* `h-svh`: a definite height, so the editor/canvas split fills the viewport instead of
          growing the page past it (min-height alone lets content push it 8 px taller). */}
      <SidebarInset
        className={cn(
          "h-svh min-w-0 overflow-clip",
          browsing && "overscroll-none",
        )}
      >
        <DocTabs />
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            inert={explorerOpen || undefined}
            aria-hidden={explorerOpen || undefined}
            className="flex min-h-0 min-w-0 flex-1 flex-col"
          >
            <TopBar />
            <div
              id={WORKSPACE_ID}
              tabIndex={-1}
              className={cn(
                "flex min-h-0 min-w-0 flex-1 focus-ring-inset",
                browsing && "overflow-clip",
              )}
              {...tabpanel}
            >
              {children}
              {/* DG-484: the find bar and the marks of the shown tab's finding. */}
              <FindLayer />
            </div>
          </div>
        </div>
      </SidebarInset>
      {/* Mounted while hosted, so the dialog's closing animation plays. */}
      {managed ? <Explorer open={explorerOpen} /> : null}
      {managed ? <ReviewsModal open={reviewsOpen} /> : null}
      {managed && guideTrigger && (
        <Suspense fallback={null}>
          <HowToBuildDialog
            close={() => {
              setGuideTrigger(null);
              focusSoon(() =>
                guideTrigger.getClientRects().length
                  ? guideTrigger
                  : (document.querySelector<HTMLElement>(
                      '[data-slot="phone-menu"]',
                    ) ?? workspaceElement()),
              );
            }}
            connect={() => {
              setGuideTrigger(null);
              openSettings(guideTrigger, "mcp");
            }}
          />
        </Suspense>
      )}
      <SearchModal onOpenSettings={() => openSettings()} />
      <SettingsDialog
        open={settingsOpen || route.kind === "settings"}
        focusRelease={
          route.kind === "settings" ? (route.release ?? null) : null
        }
        focusTab={route.kind === "settings" ? (route.tab ?? null) : settingsTab}
        onOpenChange={(next) => {
          if (!next && route.kind === "settings")
            navigate({ kind: "home" }, { replace: true });
          setSettingsOpen(next);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusSoon(() =>
            settingsReturnTo.current?.isConnected
              ? settingsReturnTo.current
              : workspaceElement(),
          );
        }}
      />
      <ReplaceEditsDialog />
      <LeaveEditDialog />
      {gateSession ? <ManagedActionHost /> : null}
      <SearchSidebarBridge />
      <InboxSidebarBridge />
    </SidebarProvider>
  );
}

/**
 * The brand row: the Q mark and app name, with the collapse control at its end. On the
 * collapsed icon rail only the Q mark remains, and it becomes the control that reopens the
 * sidebar. A phone's sheet keeps the plain mark; the bar's Menu opens it there (DG-422).
 */
function SidebarBrand() {
  const { state, isMobile, setOpen } = useSidebar();
  const collapsed = !isMobile && state === "collapsed";
  const triggerRef = useRef<HTMLButtonElement>(null);
  const logoRef = useRef<HTMLButtonElement>(null);
  // The control just used disappears with the change: keep keyboard focus on its replacement
  // (a pointer user would only get a stray tooltip from it).
  const handFocus = useRef(false);
  useLayoutEffect(() => {
    if (!handFocus.current) return;
    handFocus.current = false;
    (collapsed ? logoRef : triggerRef).current?.focus();
  }, [collapsed]);
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      {collapsed ? (
        <WithTooltip label={SHELL_LABELS.openSidebar} side="right">
          <button
            ref={logoRef}
            type="button"
            aria-expanded={false}
            className="-m-1 flex shrink-0 rounded-sm p-1 hover:bg-sidebar-accent focus-ring"
            onClick={(event) => {
              handFocus.current = event.currentTarget.matches(":focus-visible");
              setOpen(true);
            }}
          >
            <BrandMark />
          </button>
        </WithTooltip>
      ) : (
        <BrandMark />
      )}
      {/* Keep both lines at their full width while the sidebar animates. */}
      <div
        className={cn(
          "shrink-0 whitespace-nowrap leading-tight",
          "transition-opacity duration-100 delay-150 motion-reduce:transition-none",
          "group-data-[collapsible=icon]:pointer-events-none group-data-[collapsible=icon]:opacity-0 group-data-[collapsible=icon]:delay-0",
        )}
      >
        <div className="font-semibold">{SHELL_LABELS.appName}</div>
        <div className="text-xs text-muted-foreground">
          {SHELL_LABELS.appSubtitle}
        </div>
      </div>
      <SidebarTrigger
        ref={triggerRef}
        className="-me-1 ms-auto shrink-0 group-data-[collapsible=icon]:hidden"
        onClick={(event) => {
          handFocus.current =
            !isMobile && event.currentTarget.matches(":focus-visible");
        }}
      />
    </div>
  );
}

/**
 * DG-153: on a phone the explorer takes the whole screen below the tab strip, and the sidebar
 * sheet it was opened from gives way until it closes. On a wider window the sidebar stays.
 */
function SidebarUnlessPhoneExplorer({
  explorerOpen,
  children,
}: {
  explorerOpen: boolean;
  children: ReactNode;
}) {
  const { isMobile } = useSidebar();
  return explorerOpen && isMobile ? null : children;
}

/** DG-153: going to another page (a tab, a link, the palette, Back) closes the explorer. */
function useCloseExplorerOnRoute(hash: string): void {
  const previous = useRef(hash);
  useEffect(() => {
    if (previous.current === hash) return;
    previous.current = hash;
    explorerActions.routeChanged(window.location.hash);
  }, [hash]);
}

/** DG-215: going to another page closes the Reviews modal (unless it opened on that page). */
function useCloseReviewsOnRoute(hash: string): void {
  const previous = useRef(hash);
  useEffect(() => {
    // An old review address gives way to the page shown before it (`ReviewsRedirect`).
    if (reviewHashSelection(hash) === undefined) reviewsActions.pageShown(hash);
    if (previous.current === hash) return;
    previous.current = hash;
    reviewsActions.routeChanged(window.location.hash);
  }, [hash]);
  // The shell leaves (signing out): nothing stays open for the next session.
  useEffect(() => () => reviewsActions.close("route"), []);
}

/** Entering the browser closes a phone's navigation sheet without changing desktop state. */
function CloseBrowserMobileSidebar({
  routeKind,
}: {
  routeKind: Route["kind"];
}) {
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const previousKind = useRef(routeKind);
  useLayoutEffect(() => {
    const enteringBrowser =
      (routeKind === "home" || routeKind === "catalog") &&
      previousKind.current !== "home" &&
      previousKind.current !== "catalog";
    const enteringHome =
      routeKind === "home" && previousKind.current !== "home";
    if ((enteringBrowser || enteringHome) && isMobile && openMobile)
      setOpenMobile(false);
    previousKind.current = routeKind;
  }, [routeKind, isMobile, openMobile, setOpenMobile]);
  return null;
}

/**
 * DG-186 — Escape in edit mode with a change that could not be saved: "Keep editing" stays (focus
 * goes back where it was), "Leave" returns to view mode and keeps the change as the draft (focus
 * goes to the workspace once the dialog has gone).
 */
const LEAVE_DIALOG = '[data-slot="confirm-dialog"]';

export function LeaveEditDialog() {
  const pendingEscape = useMode((s) => s.pendingEscape);
  const returnTo = useRef<HTMLElement | null>(null);
  const open = pendingEscape !== null;
  // Before the dialog's focus scope moves focus in (its effect runs after this layout effect).
  useLayoutEffect(() => {
    if (!open) return;
    returnTo.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }, [open]);
  // After the dialog has gone (it restores focus itself as it unmounts): where focus was, or,
  // once edit mode ended, the workspace.
  const settle = (left: boolean) => {
    const target = left ? null : returnTo.current;
    returnTo.current = null;
    focusAfterClose(LEAVE_DIALOG, () =>
      target?.isConnected ? target : workspaceElement(),
    );
  };
  return (
    <Dialog
      open={open}
      // Keep editing and Escape close through onOpenChange.
      onOpenChange={(next) => {
        if (next) return;
        modeActions.keepEditing();
        settle(false);
      }}
    >
      <DialogShell
        size="sm"
        // The slot the focus hand-over above waits on to see the dialog gone.
        data-slot="confirm-dialog"
        // A question, as brand-ui's confirm dialog it replaces: an alert dialog that ignores a
        // click outside it. Not destructive: Leave keeps the change as the draft.
        role="alertdialog"
        onInteractOutside={(event) => event.preventDefault()}
        title={SHELL_LABELS.escapeTitle}
        description={SHELL_LABELS.escapeDescription}
        // Opened by Escape, not from a control: `settle` hands focus on once it has gone.
        onCloseAutoFocus={(event) => event.preventDefault()}
        secondary={{ label: SHELL_LABELS.escapeKeep }}
        // Leave that could not end edit mode (a lock) closes the question like Keep editing.
        primary={{
          label: SHELL_LABELS.escapeLeave,
          onClick: () => settle(modeActions.leaveKeepingDraft()),
        }}
      />
    </Dialog>
  );
}

/** `openDoc` from a share-link document with edits: those edits are no file, so ask first. */
function ReplaceEditsDialog() {
  const pendingOpen = useMode((s) => s.pendingOpen);
  const title = pendingOpen ? fileTitle(pendingOpen) : "";
  return (
    <Dialog
      open={pendingOpen !== null}
      // The dialog hands focus to <body> when it closes (focus.ts): cancelling goes back to
      // the document still on screen, replacing to the opened file's tab.
      onOpenChange={(open) => {
        if (open) return;
        modeActions.cancelOpen();
        focusSelectedTab();
      }}
    >
      <DialogShell
        variant="destructive"
        size="sm"
        data-slot="confirm-dialog"
        title={SHELL_LABELS.replaceTitle}
        description={SHELL_LABELS.replaceDescription(title)}
        onCloseAutoFocus={(event) => event.preventDefault()}
        primary={{
          label: SHELL_LABELS.replaceConfirm,
          onClick: () => {
            if (pendingOpen === null) return;
            modeActions.confirmOpen();
            focusDocTab(pendingOpen);
          },
        }}
      />
    </Dialog>
  );
}
