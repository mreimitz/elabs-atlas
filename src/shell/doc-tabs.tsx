/**
 * Open diagrams above the document toolbar, with the theme control (and, on a phone, the
 * sidebar's opener).
 *
 * P4: library gap — ui `Tabs` is Radix tabs: a trigger is a `<button>`, so a close button
 * cannot sit inside it, one beside it joins neither the roving focus nor the tab semantics,
 * and every trigger wants its own `TabsContent` (here one workspace shows whichever document
 * is open). So the strip uses ui `Button`s in a `role="tablist"`, with compact document
 * surfaces, roving tabindex and arrow keys by hand. Proposed `DocumentTabs` (docs/findings/DG-22-shell-v2.md §1).
 *
 * Keyboard: ←/→/Home/End move between tabs, Enter/Space shows one (manual activation: a tab
 * loads a file), Delete closes the focused tab; ⌘W/⌥W closes the shown one (keymap.ts). The
 * × remains a named sibling button outside the tablist's owned tabs; middle-click closes too.
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ChevronDown, CircleAlert, Home, Menu, X } from "lucide-react";
import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  ThemeSwitcher,
  TooltipProvider,
  useSidebar,
} from "@elabs-ai/components-ui";
import { BROWSER_COLLECTIONS } from "../home/browser-navigation";
import { workspaceCollection } from "./workspace-tree-model";
import { splitCopySuffix } from "../home/templates";
import { useRoute } from "../routes/use-hash";
import { folderOf } from "../workspace/workspace-file";
import type { ManagedFolder } from "../managed/guards";
import { managedNavActions, useKnownFolders } from "../managed/store";
import { allocateTabs, collidingTitles, TAB_PHONE_BELOW } from "./tab-widths";
import { TabPreview } from "./tab-preview";
import { kindListIcon } from "../managed/asset-kinds";
import { uploadQuestion, uploadsLostToo } from "../managed/document-labels"; // DG-536
import { PresenceAvatars } from "../presence/presence-avatars"; // DG-204
import {
  InboxButton,
  registerInboxRevealer,
  useInboxShown,
} from "../managed/inbox-button"; // DG-143: the owner inbox bell
import { FeedbackButton } from "../feedback/feedback-button"; // DG-308: the feedback lightbulb
import { isManagedPath, managedDocumentId } from "../state/managed-path";
import { useExternalDocuments } from "../state/external-documents";
import { setThemeChoice, useThemeChoice } from "./theme-preference";
import {
  docTabId,
  focusAfterClose,
  focusDocTab,
  focusSelectedTab,
  WORKSPACE_ID,
  workspaceElement,
} from "./focus";

/** A phone's sidebar sheet while it is open or fading out. */
const PHONE_SHEET = '[data-slot="sidebar"][data-mobile="true"]';
import {
  modeActions,
  modeStore,
  useMode,
  HOME_TAB,
  routeTabPath,
  useShellTabs,
} from "./mode-store";

/** The strip's strings, in one place (`conventions/i18n-strings`). */
const TAB_LABELS = {
  strip: "Open tabs",
  more: (count: number) => `More open tabs (${count})`,
  // DG-284 (RS-24 §3): the phone switcher's visible label, also its name.
  switcher: (count: number) => `Tabs · ${count}`,
  theme: "Theme",
  pinned: "pinned",
  unsaved: "unsaved changes",
  notSaved: "not saved",
  closeTitle: (title: string) => `Close “${title}”?`,
  close: (title: string) => `Close “${title}”`,
  // 2026-10-06: a managed document's tab.
  closeDescriptionManaged:
    "Its last save did not reach the server, so the saved version is older than what you see. Closing drops the newer text.",
  closeDescriptionManagedConflict:
    "Someone else saved this diagram while this tab had unsaved edits. Closing drops your edits and keeps their version.",
  closeConfirm: "Close without saving",
  keepOpen: "Keep it open",
  // DG-422 (RS-32 v2 target-10/11): a phone's one bar opens the sidebar sheet from "Menu".
  menu: "Menu",
  tools: "Feedback, notifications and theme",
} as const;

function DocumentIcon({ path }: { path: string }) {
  const external = useExternalDocuments();
  if (path === HOME_TAB)
    return <Home aria-hidden="true" className="size-3.5 shrink-0" />;
  // A managed Markdown document (DG-136) has its own icon, not a diagrams-collection one.
  const managedKind = isManagedPath(path) ? external[path]?.kind : undefined;
  if (
    managedKind === "story" ||
    managedKind === "story-template" ||
    managedKind === "doc" ||
    managedKind === "image" ||
    managedKind === "project" ||
    managedKind === "product" ||
    managedKind === "table" ||
    managedKind === "workbook"
  ) {
    const Icon = kindListIcon(managedKind);
    return <Icon aria-hidden="true" className="size-3.5 shrink-0" />;
  }
  // A managed document (2026-10-06) is a diagram or a component by its own kind.
  const collection = isManagedPath(path)
    ? external[path]?.kind === "component"
      ? "components"
      : "diagrams"
    : workspaceCollection(path);
  const Icon = BROWSER_COLLECTIONS.find(({ id }) => id === collection)!.icon;
  return <Icon aria-hidden="true" className="size-3.5 shrink-0" />;
}

/** Folder names from the top of a managed document's tree down, as far as they are known. */
function folderTrail(
  folders: readonly ManagedFolder[],
  folderId: string | undefined,
): string[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const trail: string[] = [];
  let current = folderId ? byId.get(folderId) : undefined;
  for (let depth = 0; current && depth < 16; depth += 1) {
    trail.unshift(current.name);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return trail;
}

interface StripRoom {
  /** The strip is narrower than `TAB_PHONE_BELOW`: the phone switcher shows. */
  phone: boolean;
  /** Room for tabs with no overflow control in the row. */
  available: number;
  /** The overflow control's width with its gap. */
  overflowPx: number;
}

export function DocTabs() {
  const docs = useShellTabs();
  const route = useRoute();
  const shown = routeTabPath(route);
  const external = useExternalDocuments();
  const knownFolders = useKnownFolders();
  // A managed document's save state comes from the managed editor (2026-10-06).
  const failedAt = (path: string) =>
    isManagedPath(path) && Boolean(external[path]?.failed);
  const pendingClose = useMode((s) => s.pendingClose);
  const pendingUploads = useMode((s) => s.pendingUploads);
  const pendingDiscard = useMode((s) => s.pendingDiscard);
  const themeChoice = useThemeChoice();
  const listRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const overflowRef = useRef<HTMLButtonElement>(null);
  const chosenOverflowPath = useRef<string | null>(null);
  const [room, setRoom] = useState<StripRoom>({
    phone: false,
    available: 0,
    overflowPx: 56,
  });
  const [windowStart, setWindowStart] = useState(0);
  const hasTabs = docs.length > 0;
  const inboxShown = useInboxShown();
  // DG-422: on a phone the strip gives way to the one document bar; its tabs are in the
  // sidebar sheet (`PhoneOpenTabs`), and only the close confirmation stays here.
  const { isMobile } = useSidebar();

  useLayoutEffect(() => {
    const row = rowRef.current;
    const list = listRef.current;
    if (!row || !list) return;
    // DG-284 (RS-24 §3): measure the room the tabs really have — the tablist grows into what
    // the row's other controls leave — and add back the overflow control while it shows, so
    // whether tabs overflow is decided against the room without it.
    const measure = () => {
      const rowWidth = row.getBoundingClientRect().width;
      const listWidth = list.getBoundingClientRect().width;
      const trigger = overflowRef.current;
      const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0;
      const triggerPx = trigger
        ? trigger.getBoundingClientRect().width + gap
        : 0;
      const next: StripRoom = {
        phone: rowWidth < TAB_PHONE_BELOW,
        available: Math.floor(listWidth + triggerPx),
        overflowPx: trigger ? triggerPx : 56,
      };
      setRoom((current) =>
        current.phone === next.phone &&
        current.available === next.available &&
        current.overflowPx === next.overflowPx
          ? current
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(list);
    return () => observer.disconnect();
    // DG-422: the row is only there off a phone, so measure again when the width crosses over.
  }, [hasTabs, inboxShown, isMobile]);

  const activeIndex = docs.findIndex((doc) => doc.path === shown);
  // DG-284 (RS-24 §3, A10), owner 2026-11-19: every document tab one width; all shrink
  // together before overflow; a stable window order. Selecting a visible tab never moves the
  // window; it moves only to reveal a hidden one.
  const allocation = useMemo(
    () =>
      allocateTabs({
        tabs: docs.map((doc) => ({ home: doc.path === HOME_TAB })),
        active: activeIndex,
        available: room.available,
        overflowPx: room.overflowPx,
        previousStart: windowStart,
      }),
    [docs, activeIndex, room, windowStart],
  );
  const start = room.phone ? windowStart : allocation.start;
  // The window is remembered only when the tabs or the shown tab change, never when the room
  // alone does: a passing measurement (the row laid out again while a document opens) must not
  // move it for good, so it comes back where it was once the room does.
  const intent = `${activeIndex}\u0000${docs.map((doc) => doc.path).join("\u0000")}`;
  const committedIntent = useRef(intent);
  useLayoutEffect(() => {
    if (committedIntent.current === intent) return;
    committedIntent.current = intent;
    setWindowStart(start);
  }, [intent, start]);
  if (!hasTabs) return null;
  // On a narrow strip only the shown tab fits; every tab is in the "Tabs · N" switcher.
  const visibleDocs = room.phone
    ? docs.filter((doc) => doc.path === shown)
    : docs.slice(start, start + allocation.widths.length);
  const overflowDocs = room.phone
    ? []
    : docs.filter(
        (_, index) =>
          index < start || index >= start + allocation.widths.length,
      );
  // A title that more than one open tab carries shows its location in the switcher.
  const colliding = collidingTitles(docs.map((doc) => doc.title));
  const locationOf = (path: string): string => {
    if (path === HOME_TAB) return "";
    if (isManagedPath(path))
      return folderTrail(knownFolders, external[path]?.folderId).join(" / ");
    return folderOf(path);
  };
  // Roving tabindex: the shown tab, else the first (from Home, with tabs open).
  const focusable = visibleDocs.some((doc) => doc.path === shown)
    ? shown
    : visibleDocs[0]?.path;
  const pendingTitle =
    docs.find((doc) => doc.path === pendingClose)?.title ?? "";

  const focusTab = (index: number) => {
    const tabs = listRef.current?.querySelectorAll<HTMLElement>("[role=tab]");
    if (!tabs || tabs.length === 0) return;
    tabs[(index + tabs.length) % tabs.length]?.focus();
  };

  const onKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
    path: string,
  ) => {
    const moves: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: visibleDocs.length - 1,
    };
    const to = moves[event.key];
    if (to !== undefined) {
      event.preventDefault();
      focusTab(to);
    } else if (event.key === "Delete") {
      event.preventDefault();
      closeTab(path);
    }
  };

  const closeTab = (path: string) => {
    modeActions.requestClose(path);
    if (modeStore.get().pendingClose === null) focusSelectedTab();
  };

  // Destructive-action rule: closing a tab whose autosave failed drops text; ask. DG-536: so does
  // one with images on their way, which drops only those.
  const closeWords = pendingDiscard
    ? {
        title: TAB_LABELS.closeTitle(pendingTitle),
        description:
          (pendingClose !== null && external[pendingClose]?.conflict
            ? TAB_LABELS.closeDescriptionManagedConflict
            : TAB_LABELS.closeDescriptionManaged) +
          uploadsLostToo(pendingUploads),
        confirm: TAB_LABELS.closeConfirm,
      }
    : uploadQuestion("Close", pendingUploads);
  const closeDialog = (
    <ConfirmDialog
      open={pendingClose !== null}
      // The dialog hands focus to <body> when it closes (focus.ts): "Keep it open" and Esc
      // go back to the kept tab, "Close without saving" to the tab shown next.
      onOpenChange={(open) => {
        if (open || pendingClose === null) return;
        modeActions.cancelClose();
        focusDocTab(pendingClose);
      }}
      tone="destructive"
      title={closeWords.title}
      description={closeWords.description}
      confirmLabel={closeWords.confirm}
      cancelLabel={TAB_LABELS.keepOpen}
      onConfirm={() => {
        if (pendingClose === null) return;
        // SF1: discard the edits in memory first — never write them, and never navigate
        // through a save that could fail and send `closeTab` back onto the wrong tab.
        modeActions.confirmClose();
        focusSelectedTab();
      }}
    />
  );
  if (isMobile) return closeDialog;

  return (
    <TooltipProvider>
      <div
        ref={rowRef}
        data-slot="doc-tabs"
        className="flex h-header min-w-0 shrink-0 items-center gap-2 border-b px-4"
      >
        <div
          ref={listRef}
          className="flex h-full min-w-0 flex-1 items-end pt-1.5"
        >
          {/* Own only the tab buttons: close buttons remain independently named controls,
              without becoming invalid children of the tablist or nested buttons. */}
          <div
            role="tablist"
            aria-label={TAB_LABELS.strip}
            aria-orientation="horizontal"
            aria-owns={visibleDocs.map((doc) => docTabId(doc.path)).join(" ")}
          />
          {visibleDocs.map((doc, index) => {
            const selected = doc.path === shown;
            // DG-88: Home is pinned — no mouse close (×, middle click); Delete and ⌥W remain.
            const pinned = doc.path === HOME_TAB;
            const tabFailed =
              doc.path !== HOME_TAB && selected && failedAt(doc.path);
            // A copy's "(copy N)" marker (`splitCopySuffix`) is its own non-shrinking part so the
            // tab's own truncation never hides it — two copies would otherwise show the same
            // truncated name.
            const { base, marker } = splitCopySuffix(doc.title);
            return (
              <div
                key={doc.path}
                role="presentation"
                data-slot="document-tab"
                data-active={selected}
                // DG-284 (RS-24 §3): the allocated width (`tab-widths.ts`); on a phone the one
                // shown tab takes the room the switcher leaves.
                style={
                  room.phone ? undefined : { width: allocation.widths[index] }
                }
                className={
                  room.phone
                    ? "group/doc-tab relative flex h-8.5 min-w-0 flex-1 items-center pointer-coarse:h-11"
                    : "group/doc-tab relative flex h-8.5 min-w-0 shrink-0 items-center pointer-coarse:h-11"
                }
                onAuxClick={(event) => {
                  if (event.button !== 1 || pinned) return;
                  event.preventDefault();
                  closeTab(doc.path);
                }}
                // Middle-button down would start the browser's autoscroll.
                onMouseDown={(event) => {
                  if (event.button === 1) event.preventDefault();
                }}
              >
                {/* Owner 2026-11-19: hovering (or keyboard focus) shows a preview card with the
                    whole name, every tab being one width (`tab-preview.tsx`). */}
                <TabPreview
                  title={doc.title}
                  // A workspace file is named by its path, as its tooltip did; a managed
                  // document by its folders, as far as they are known.
                  location={
                    isManagedPath(doc.path) ? locationOf(doc.path) : doc.path
                  }
                  documentId={managedDocumentId(doc.path)}
                  kind={
                    isManagedPath(doc.path)
                      ? external[doc.path]?.kind
                      : undefined
                  }
                >
                  <Button
                    id={docTabId(doc.path)}
                    role="tab"
                    variant="ghost"
                    aria-selected={selected}
                    aria-controls={selected ? WORKSPACE_ID : undefined}
                    aria-keyshortcuts="Delete"
                    data-state={selected ? "active" : "inactive"}
                    tabIndex={doc.path === focusable ? 0 : -1}
                    // DG-284: 6 px start, 12 px icon, 4 px gap and the 32 px close beside it
                    // leave a 160 px tab about 100 px of title (`tab-widths.ts`). Issue 1
                    // (owner 2026-11-19): a 34 px tab at the strip's foot, meta-size title,
                    // 12 px icons (the Button's own svg rule drew them at 16 px).
                    className="h-full min-w-0 flex-1 justify-start gap-1 rounded-none ps-1.5 pe-0 text-meta [&_svg]:size-3"
                    onClick={() => modeActions.selectTab(doc.path)}
                    onKeyDown={(event) => onKeyDown(event, index, doc.path)}
                  >
                    <DocumentIcon path={doc.path} />
                    {pinned ? (
                      <span className="sr-only">{`(${TAB_LABELS.pinned}) `}</span>
                    ) : null}
                    <span
                      data-slot="document-tab-title"
                      className="flex min-w-0 items-center gap-1"
                    >
                      <span className="min-w-0 truncate">{base}</span>
                      {marker !== null ? (
                        <span className="shrink-0">{marker}</span>
                      ) : null}
                    </span>
                    {tabFailed ? (
                      <>
                        <CircleAlert
                          aria-hidden="true"
                          className="size-3 text-destructive"
                        />
                        <span className="sr-only">{` (${TAB_LABELS.notSaved})`}</span>
                      </>
                    ) : doc.dirty ? (
                      <>
                        {/* A filled dot: shape, not colour, carries "unsaved". */}
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-full bg-current"
                        />
                        <span className="sr-only">{` (${TAB_LABELS.unsaved})`}</span>
                      </>
                    ) : null}
                  </Button>
                </TabPreview>
                {/* The active tab's flares into the strip divider (index.css). */}
                {selected ? (
                  <span aria-hidden="true" data-slot="document-tab-flare" />
                ) : null}
                {pinned ? null : (
                  // DG-284 (RS-24 A13): a named sibling of the tab, so a pointer or screen-reader
                  // user hears which tab it closes; the keyboard closes a tab with Delete or ⌥W,
                  // so it stays out of the Tab order. RS-24 §3: a 32 px target (44 px on touch)
                  // with a 14 px glyph (issue 1), its width kept while the glyph is hidden so the title
                  // never moves.
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    tabIndex={-1}
                    aria-label={TAB_LABELS.close(doc.title)}
                    data-slot="document-tab-close"
                    className="size-8 shrink-0 opacity-0 group-hover/doc-tab:opacity-100 group-focus-within/doc-tab:opacity-100 group-data-[active=true]/doc-tab:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100 [&_svg]:size-3.5"
                    onClick={() => closeTab(doc.path)}
                  >
                    <X />
                  </Button>
                )}
              </div>
            );
          })}
        </div>
        {overflowDocs.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={overflowRef}
                variant="ghost"
                size="sm"
                // Tabular digits: the control's width is reserved from its measure, so it must
                // not change with the count. Inter's "5" is narrower than its "4"; one more
                // hidden tab could give back the room for one more shown tab, and the strip
                // swapped between the two windows on every frame.
                className="shrink-0 gap-1 text-meta tabular-nums"
                aria-label={TAB_LABELS.more(overflowDocs.length)}
                title={TAB_LABELS.more(overflowDocs.length)}
              >
                <span aria-hidden="true">{overflowDocs.length}</span>
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="max-h-80 max-w-[calc(100vw-2rem)] overflow-y-auto"
              onCloseAutoFocus={(event) => {
                const path = chosenOverflowPath.current;
                chosenOverflowPath.current = null;
                if (path && modeStore.get().pendingOpen === null) {
                  event.preventDefault();
                  focusDocTab(path);
                }
              }}
            >
              {overflowDocs.map((doc) => (
                <DropdownMenuItem
                  key={doc.path}
                  title={doc.path === HOME_TAB ? "Home" : doc.path}
                  onSelect={() => {
                    chosenOverflowPath.current = doc.path;
                    modeActions.selectTab(doc.path);
                  }}
                >
                  <DocumentIcon path={doc.path} />
                  <span className="min-w-0 whitespace-normal break-words">
                    {doc.title}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {room.phone ? (
          // DG-284 (RS-24 §3): below 640 px the strip shows the shown tab and this switcher.
          // Every open tab in its order, Home too; full titles wrap; a title open twice gets its
          // location on a second line; the shown one carries a checkmark, not just a colour.
          <DropdownMenu
            onOpenChange={(open) => {
              // A same-titled tab's folder may sit below the levels the areas list: the
              // readable-folder index (loaded once) supplies its location line.
              if (open && colliding.size > 0)
                void managedNavActions.loadIndex();
            }}
          >
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                data-slot="document-tab-switcher"
                className="shrink-0 gap-1 text-meta"
              >
                {TAB_LABELS.switcher(docs.length)}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              data-slot="document-tab-switcher-menu"
              className="max-h-[min(32rem,calc(100dvh-6rem))] w-[calc(100vw-2rem)] max-w-96 overflow-y-auto"
              onCloseAutoFocus={(event) => {
                const path = chosenOverflowPath.current;
                chosenOverflowPath.current = null;
                if (path && modeStore.get().pendingOpen === null) {
                  event.preventDefault();
                  focusDocTab(path);
                }
              }}
            >
              {docs.map((doc) => {
                const location = colliding.has(doc.title)
                  ? locationOf(doc.path)
                  : "";
                return (
                  <DropdownMenuCheckboxItem
                    key={doc.path}
                    checked={doc.path === shown}
                    className="min-h-11 items-start"
                    onSelect={() => {
                      chosenOverflowPath.current = doc.path;
                      modeActions.selectTab(doc.path);
                    }}
                  >
                    <span className="mt-0.5 flex">
                      <DocumentIcon path={doc.path} />
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="whitespace-normal break-words">
                        {doc.title}
                      </span>
                      {location ? (
                        <span
                          data-slot="document-tab-location"
                          className="text-meta whitespace-normal break-words text-muted-foreground"
                        >
                          {location}
                        </span>
                      ) : null}
                    </span>
                  </DropdownMenuCheckboxItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <PresenceAvatars path={shown} />
        <FeedbackButton />
        <InboxButton />
        <ThemeSwitcher
          variant="ghost"
          size="sm"
          mode="dropdown"
          preference={themeChoice}
          onPreferenceChange={(next) =>
            setThemeChoice(next as Parameters<typeof setThemeChoice>[0])
          }
        />
        {closeDialog}
      </div>
    </TooltipProvider>
  );
}

/**
 * DG-422 (RS-32 v2 target-10, target-11): a phone's document bar starts with this control. It
 * opens the sidebar sheet, which holds what the tab strip and the bar's right end held on a
 * wider window: the open tabs (`PhoneOpenTabs`) and feedback, notifications and theme
 * (`PhoneShellTools`). It replaces the strip's sidebar opener.
 */
export function PhoneMenuButton() {
  const { openMobile, setOpenMobile } = useSidebar();
  return (
    <IconButton
      icon={<Menu aria-hidden="true" />}
      label={TAB_LABELS.menu}
      variant="ghost"
      size="icon-sm"
      data-slot="phone-menu"
      aria-expanded={openMobile}
      className="shrink-0"
      onClick={() => setOpenMobile(!openMobile)}
    />
  );
}

/**
 * DG-422: the open tabs in a phone's sidebar sheet, in their order (Home is the sheet's own
 * first entry). The shown one is the current page (marked by more than colour); choosing one
 * shows it and closes the sheet.
 * A title open twice carries its location on a second line, as the switcher did (DG-284).
 * Closing asks first when the tab's autosave failed (`requestClose`, the strip's dialog).
 */
export function PhoneOpenTabs() {
  const docs = useShellTabs();
  const route = useRoute();
  const shown = routeTabPath(route);
  const external = useExternalDocuments();
  const knownFolders = useKnownFolders();
  const { isMobile, setOpenMobile } = useSidebar();
  const colliding = collidingTitles(docs.map((doc) => doc.title));
  useLayoutEffect(() => {
    // A same-titled tab's folder may sit below the levels the areas list.
    if (isMobile && colliding.size > 0) void managedNavActions.loadIndex();
  }, [isMobile, colliding.size]);
  // Home is the sheet's own first entry already (`RailNav`): one entry per action.
  const open = docs.filter((doc) => doc.path !== HOME_TAB);
  if (!isMobile || open.length === 0) return null;
  const locationOf = (path: string): string => {
    if (path === HOME_TAB) return "";
    if (isManagedPath(path))
      return folderTrail(knownFolders, external[path]?.folderId).join(" / ");
    return folderOf(path);
  };
  return (
    <SidebarGroup
      data-slot="phone-open-tabs"
      className="max-h-[40%] shrink-0 overflow-y-auto border-b border-sidebar-border"
    >
      <SidebarGroupLabel>{TAB_LABELS.strip}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu aria-label={TAB_LABELS.strip}>
          {open.map((doc) => {
            const selected = doc.path === shown;
            const location = colliding.has(doc.title)
              ? locationOf(doc.path)
              : "";
            return (
              <SidebarMenuItem key={doc.path} data-slot="phone-open-tab">
                <SidebarMenuButton
                  isActive={selected}
                  aria-current={selected ? "page" : undefined}
                  className="h-auto min-h-11 items-start py-2"
                  onClick={() => {
                    setOpenMobile(false);
                    if (!selected) modeActions.selectTab(doc.path);
                    // DG-422: no strip on a phone, so the chosen document's workspace takes
                    // the focus once the closing sheet has handed it back to Menu.
                    focusAfterClose(PHONE_SHEET, workspaceElement);
                  }}
                >
                  <span className="mt-0.5 flex">
                    <DocumentIcon path={doc.path} />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="whitespace-normal break-words">
                      {doc.title}
                    </span>
                    {location ? (
                      <span
                        data-slot="document-tab-location"
                        className="text-meta whitespace-normal break-words text-muted-foreground"
                      >
                        {location}
                      </span>
                    ) : null}
                  </span>
                </SidebarMenuButton>
                <SidebarMenuAction
                  aria-label={TAB_LABELS.close(doc.title)}
                  data-slot="document-tab-close"
                  className="top-1.5 size-8"
                  onClick={() => modeActions.requestClose(doc.path)}
                >
                  <X />
                </SidebarMenuAction>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

/**
 * Renders nothing; mounted once inside `SidebarProvider` but outside the sidebar, so it survives
 * the phone's sheet unmounting `PhoneShellTools` on every close. DG-489: Home's inbox links open
 * the bell's popover; on a phone the bell is in the closed sheet, so this opens the sheet and the
 * bell opens as it mounts (`openInbox`). Off a phone it reveals nothing.
 */
export function InboxSidebarBridge() {
  const sidebar = useSidebar();
  const sidebarRef = useRef(sidebar);
  sidebarRef.current = sidebar;
  useEffect(
    () =>
      registerInboxRevealer(() => {
        const { isMobile, setOpenMobile } = sidebarRef.current;
        if (!isMobile) return false;
        setOpenMobile(true);
        return true;
      }),
    [],
  );
  return null;
}

/**
 * DG-422: feedback, notifications and theme in a phone's sidebar sheet, where the tab strip's
 * right end held them on a wider window. Off a phone it draws nothing.
 */
export function PhoneShellTools() {
  const { isMobile } = useSidebar();
  const themeChoice = useThemeChoice();
  if (!isMobile) return null;
  return (
    <TooltipProvider>
      <div
        role="group"
        aria-label={TAB_LABELS.tools}
        data-slot="phone-shell-tools"
        className="flex items-center gap-1"
      >
        <FeedbackButton />
        <InboxButton />
        <ThemeSwitcher
          variant="ghost"
          size="sm"
          mode="dropdown"
          preference={themeChoice}
          onPreferenceChange={(next) =>
            setThemeChoice(next as Parameters<typeof setThemeChoice>[0])
          }
        />
      </div>
    </TooltipProvider>
  );
}
