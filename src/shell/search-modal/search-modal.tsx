/**
 * DG-482: the one search surface (RS-38 contract 4). Cmd/Ctrl+K, the sidebar field and the Home
 * field open it. A question row, kind tabs with counts, the ranked rows with their evidence and
 * the preview of the selected one, all from the answer of one request (`useFindAnswer`); an
 * empty question lists Recent and Actions, `>` lists the actions only. The list is a cmdk
 * combobox with listbox semantics (filtering off: the server ranks). Enter opens the selected
 * row where its evidence is and closes the modal; Cmd/Ctrl+Enter opens for editing.
 *
 * The dialog is the shell's frame variant (`dialog-shell.tsx`); the question row's chips
 * (Tags, In, time) are DG-483, "Open tab" and the marks at the destination DG-484.
 *
 * DG-516 (contract 4 section 7): with `catalog` the insert mode chooses a catalog entry, or an
 * icon from the picture grid, from a local source the browser read (`catalog-source.ts`); it
 * asks the server no search. Enter, a click or Choose answers the entry and closes the modal.
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ArrowDownUp, Braces, SearchX, Type, X } from "lucide-react";
import type { CatalogEntry } from "../../catalog/catalog-entry";
import { useCatalog } from "../../catalog/catalog-service";
import {
  IconGrid,
  IconVendorSelect,
  vendorLabels,
} from "../../catalog/icon-grid";
import { kindIcon } from "../../managed/asset-kinds";
import { iconVendors } from "../../managed/reference-picker/picker-icons";
import { recentIcons } from "../../managed/reference-picker/recent-icons";
import {
  Button,
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandInput,
  DialogClose,
  DialogDescription,
  DialogTitle,
  Kbd,
  Tabs,
  TabsList,
  TabsTrigger,
  Toggle,
  Dialog,
} from "@elabs-ai/components-ui";
import { explorerActions } from "../../explorer/explorer-store";
import type { SearchHit } from "../../managed/guards";
import { useRecent, type RecentItem } from "../../managed/recent-store";
import { useKnownFolders } from "../../managed/store";
import { flushAuthoring } from "../../state/authoring-flush";
import { managedPath } from "../../state/managed-path";
import { DialogShell } from "../dialog-shell";
import {
  activeElement,
  focusDocTab,
  focusSoon,
  focusWorkspace,
  workspaceElement,
} from "../focus";
import { displayKeys } from "../keymap";
import {
  modeActions,
  modeStore,
  openDoc,
  useMode,
  type DocMode,
} from "../mode-store";
import { takePaletteQuery } from "../search-store";
import { useGateSession } from "../sign-in-screen";
import { WithTooltip } from "../with-tooltip";
import { folderTrail } from "../palette-model";
import { SEARCH_LABELS } from "./labels";
import {
  actionQuery,
  actionSections,
  emptyOf,
  isSearching,
  keyHints,
  linkOf,
  nextPart,
  nextSelection,
  noticeOf,
  recentSections,
  rowsOf,
  sectionsOf,
  statusOf,
  tabsOf,
  typedTerms,
  type Area,
  type TabId,
} from "./model";
import { commentThreadLink, openCommentThread } from "./open-thread";
import {
  CatalogRow,
  CommentRow,
  HitRow,
  LocalRow,
  ReferenceRow,
} from "./result-row";
import { ResultPreview, type PreviewActions } from "./result-preview";
import { ScopeChip } from "./scope-chip";
import { TagsChip } from "./tags-chip";
import { TimeChip } from "./time-range-popover";
import { timelineOfTab, useTimeFilter } from "./use-time-filter";
import type { ModalRow, ModalSection, SearchAction } from "./types";
import { useSearchActions } from "./use-search-actions";
import { referenceLine } from "./model";
// DG-485: the insert mode (contract 4 section 7), opened by the reference picker.
import { referenceSections, type ReferenceTabId } from "./model";
import { insertTabs, type ReferenceInsert } from "./reference-insert";
import { useReferenceAnswer } from "./use-reference-answer";
// DG-516: the insert mode's local catalog source (entries, or the icons' picture grid).
import {
  catalogEntrySections,
  catalogIconSections,
  catalogRow,
  iconCount,
  shownIcon,
  type CatalogInsert,
} from "./catalog-source";
import { useCatalogSource } from "./use-catalog-source";
// DG-484: Open lands on the finding (`&find=`); Open tab adds the asset's tab behind the modal.
import {
  afterOpenTab,
  findLinkOf,
  findQuestionWords,
  openPlanOf,
  openTabStatus,
  openWithPlan,
  withOpenTabHint,
  type OpenDeps,
} from "./model";
import { findActions } from "../find-marks/find-store";
import { pendingFindings } from "../pending-finding";
import {
  updateExternalDocument,
  type ExternalDocument,
} from "../../state/external-documents";

const RETRY = "search:retry";
/** After this long without an answer a 2 px progress line shows under the question row. */
const PROGRESS_AFTER_MS = 400;

function useAfter(flag: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!flag) {
      setLate(false);
      return;
    }
    const timer = window.setTimeout(() => setLate(true), ms);
    return () => window.clearTimeout(timer);
  }, [flag, ms]);
  return late;
}

/** DG-516: the context chip's mark on a local catalog source: the catalog entry kind's. */
const CatalogMark = kindIcon("catalog-entry");

const FILTER_TOGGLE =
  "size-7 min-w-7 px-0 text-muted-foreground data-[state=on]:bg-surface-2 data-[state=on]:text-primary-text";

export function SearchModal({
  onOpenSettings,
  insert,
  catalog,
}: {
  onOpenSettings: () => void;
  /** DG-485: insert mode: open while given, with the picker's target, rules and completion. */
  insert?: ReferenceInsert;
  /** DG-516: insert mode on a local catalog source: open while given. */
  catalog?: CatalogInsert;
}) {
  const paletteOpen = useMode((s) => s.paletteOpen);
  const open = insert !== undefined || catalog !== undefined || paletteOpen;
  const inserting = insert !== undefined || catalog !== undefined;
  const insertRef = useRef(insert);
  insertRef.current = insert;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  // DG-516: the local catalog source's entries, the icons' vendor and the icon moved to.
  const source = useCatalogSource(catalog);
  const icons = catalog?.view === "icons";
  const [vendor, setVendor] = useState("all");
  const [iconPick, setIconPick] = useState<string | null>(null);
  const [recentIconNames, setRecentIconNames] = useState<readonly string[]>([]);
  const { roots, labels } = useCatalog();
  const vendorNames = useMemo(
    () => vendorLabels({ roots, labels }),
    [roots, labels],
  );
  const [refTab, setRefTab] = useState<ReferenceTabId>("all");
  const hosted = useGateSession() !== null;
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<TabId>("all");
  const [titlesOnly, setTitlesOnly] = useState(false);
  const [newestFirst, setNewestFirst] = useState(false);
  const [literal, setLiteral] = useState(false);
  // DG-483: the filters the server applies (RS-38 contract 4, sections 6 to 8).
  const [area, setArea] = useState<Area | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [selected, setSelected] = useState("");
  const [parts, setParts] = useState<Record<string, number>>({});
  const [copied, setCopied] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const [listEl, setListEl] = useState<HTMLElement | null>(null);
  // The selection follows the first row until the person moves it (rows arrive after opening).
  const moved = useRef(false);
  // DG-517: set by ArrowUp/ArrowDown only, so a hover that selects a row never scrolls the list.
  const byKey = useRef(false);
  // DG-484: the assets this modal session opened in a tab, and the status text after Open tab.
  const openPaths = useMode((s) => s.openPaths);
  const [opened, setOpened] = useState<readonly string[]>([]);
  const [tabNote, setTabNote] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    setOpened([]);
    setTabNote(null);
  }, [open]);

  const typed = query.trim();
  const actionWords = inserting ? null : actionQuery(query);
  const asking = typed !== "" && actionWords === null;
  // The time range, its draft and the answer (one hook, shared with the tests).
  const time = useTimeFilter(
    { text: typed, titlesOnly, newestFirst, literal, area, tags },
    hosted && open && asking && !inserting,
    asking,
  );
  const { find, answer, dateField, from, to, preset, draft } = time;
  const { reopen } = time;
  // DG-485: the insert mode's answer: objective `reference` with the picker's rules.
  const refTabs = useMemo(
    () => (insert ? insertTabs(insert.rules) : []),
    [insert],
  );
  const shownRefTab = refTabs.find((t) => t.id === refTab) ?? refTabs[0];
  const reference = useReferenceAnswer(
    {
      text: typed,
      partTypes: shownRefTab?.partTypes,
      target: insert?.rules.target,
      kinds: insert?.rules.kinds ?? [],
      withinFolderId: insert?.rules.withinFolderId,
    },
    hosted && open && asking && insert !== undefined,
  );

  // The modal has no trigger, so it closes onto `<body>` (H-24). Remember what had focus as it
  // opens (a layout effect runs before the dialog moves focus into itself), and hand focus back
  // there, or on to what the chosen row put on screen. It opens with the text the sidebar's or
  // Home's field handed over, if any.
  const returnTo = useRef<HTMLElement | null>(null);
  const handingOff = useRef(false);
  useLayoutEffect(() => {
    if (!open) return;
    returnTo.current = activeElement();
    setQuery(
      insertRef.current
        ? insertRef.current.query
        : catalogRef.current
          ? ""
          : takePaletteQuery(),
    );
    setRefTab("all");
    setVendor("all");
    setIconPick(null);
    setRecentIconNames(
      catalogRef.current?.view === "icons" ? recentIcons() : [],
    );
    setTab("all");
    setTitlesOnly(false);
    setNewestFirst(false);
    setLiteral(false);
    setArea(null);
    setTags([]);
    reopen();
    setSelected("");
    setParts({});
    moved.current = false;
    byKey.current = false;
  }, [open, reopen]);
  const restoreFocus = () => {
    const target = returnTo.current;
    focusSoon(() => (target?.isConnected ? target : workspaceElement()));
  };
  const close = () =>
    catalog
      ? catalog.onClose()
      : insert
        ? insert.onClose()
        : modeActions.setPaletteOpen(false);
  /** DG-516: the chosen catalog entry goes to the chooser, then the modal closes. */
  const chooseEntry = (entry: CatalogEntry) => {
    if (!catalog) return;
    catalog.onChoose(entry);
    catalog.onClose();
    restoreFocus();
  };
  const run = (action: () => void, focusAfter: () => void = restoreFocus) => {
    close();
    action();
    focusAfter();
  };
  /** Another dialog takes over: it opens once the modal has gone and hands focus back itself. */
  const handOff = (action: () => void) => {
    handingOff.current = true;
    close();
    window.setTimeout(() => {
      action();
      handingOff.current = false;
    }, 0);
  };
  /** A document: its tab, unless `openDoc` is asking "Replace your edits?" first. */
  const runOpen = (path: string, mode?: DocMode) =>
    run(
      () => openDoc(path, mode ? { mode } : {}),
      () => {
        if (modeStore.get().pendingOpen === null) focusDocTab(path);
      },
    );

  const filtered =
    titlesOnly ||
    area !== null ||
    tags.length > 0 ||
    from !== null ||
    to !== null;
  /** A tag toggled (the Tags chip, the preview's tags): all chosen tags must match. */
  const toggleTag = (tag: string) => {
    moved.current = false;
    setTags((now) =>
      now.some((t) => t.toLowerCase() === tag.toLowerCase())
        ? now.filter((t) => t.toLowerCase() !== tag.toLowerCase())
        : [...now, tag],
    );
  };
  const clearFilters = () => {
    moved.current = false;
    setTitlesOnly(false);
    setNewestFirst(false);
    setArea(null);
    setTags([]);
    time.clearRange();
  };
  const toField = () => field.current?.focus();
  const folders = useKnownFolders();
  const recent = useRecent();
  const actions = useSearchActions({
    hosted,
    restoreFocus,
    run,
    handOff,
    onOpenSettings,
  });

  const tabs = useMemo(() => tabsOf(answer), [answer]);
  const shownTab: TabId = tabs.find((t) => t.id === tab) ? tab : "all";
  const sections: ModalSection[] = useMemo(() => {
    if (actionWords !== null)
      return actionSections<SearchAction, RecentItem>(actions, actionWords);
    if (catalog)
      return catalog.view === "entries" && source.status === "ready"
        ? (catalogEntrySections(
            source.entries,
            typed,
            vendorNames,
          ) as ModalSection[])
        : [];
    if (insert)
      return typed === ""
        ? []
        : referenceSections<RecentItem, SearchAction>(
            reference.answer?.items,
            insert.lineOf,
            insert.choose,
          );
    if (typed === "") return recentSections(recent, actions);
    return sectionsOf<RecentItem, SearchAction>(answer, shownTab);
  }, [
    actionWords,
    actions,
    typed,
    recent,
    answer,
    shownTab,
    insert,
    reference.answer,
    catalog,
    source,
    vendorNames,
  ]);
  // DG-516: the icons view's picture grid, and the icon the selection is on.
  const iconGrid = useMemo(
    () =>
      icons && source.status === "ready"
        ? catalogIconSections(source.entries, recentIconNames, vendor, typed)
        : [],
    [icons, source, recentIconNames, vendor, typed],
  );
  const iconShown = useMemo(
    () => (icons ? shownIcon(iconGrid, iconPick) : null),
    [icons, iconGrid, iconPick],
  );
  // DG-485: the failure and retry of the answer shown (find, or the insert mode's).
  const failure = catalog ? null : insert ? reference.failure : find.failure;
  const retry = insert ? reference.retry : find.retry;
  const rows: ModalRow[] = useMemo(() => rowsOf(sections), [sections]);
  const keys = useMemo(
    () => [...rows.map((r) => r.key), ...(failure && asking ? [RETRY] : [])],
    [rows, failure, asking],
  );
  // The selection stays on a listed row, else the first (cmdk's own reselect can land on a row
  // the same change removes, which leaves Enter with nothing to open).
  useEffect(() => {
    if (!moved.current || !keys.includes(selected)) setSelected(keys[0] ?? "");
  }, [keys, selected]);
  // The field names the selected row for screen readers (contract 4, section 10): cmdk marks the
  // option `aria-selected` and gives it an id, and leaves the combobox without the pointer.
  useEffect(() => {
    if (!listEl) return;
    const sync = () => {
      const input = field.current;
      const row = document.querySelector<HTMLElement>(
        "[data-search-list] [role=option][aria-selected=true]",
      );
      if (row?.id) input?.setAttribute("aria-activedescendant", row.id);
      else input?.removeAttribute("aria-activedescendant");
    };
    sync();
    const list = listEl;
    const watch = new MutationObserver(sync);
    watch.observe(list, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-selected"],
    });
    return () => watch.disconnect();
  }, [listEl]);
  // DG-517: a key that moves the selection scrolls the list by the least that shows the whole
  // row (nearest edge, no smooth scroll); the pointer's selection leaves the scroll alone.
  useEffect(() => {
    if (!listEl) return;
    const list = listEl;
    const reveal = () => {
      if (!byKey.current) return;
      const row = list.querySelector<HTMLElement>(
        "[role=option][aria-selected=true]",
      );
      if (!row) return;
      byKey.current = false;
      const box = list.getBoundingClientRect();
      // The first row of a group reveals from its heading; the first group, from the list's top.
      const group = row.closest("[cmdk-group]");
      const first =
        group?.querySelector("[role=option]") === row
          ? group.querySelector("[cmdk-group-heading]")
          : null;
      if (first && list.querySelector("[cmdk-group]") === group) {
        list.scrollTop = 0;
        return;
      }
      const at = row.getBoundingClientRect();
      const top = first ? first.getBoundingClientRect().top : at.top;
      if (top < box.top) list.scrollTop -= box.top - top;
      else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom;
    };
    const watch = new MutationObserver(reveal);
    watch.observe(list, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-selected"],
    });
    const pointer = () => {
      byKey.current = false;
    };
    list.addEventListener("pointermove", pointer);
    reveal();
    return () => {
      watch.disconnect();
      list.removeEventListener("pointermove", pointer);
    };
  }, [listEl]);
  const current: ModalRow | undefined = iconShown
    ? catalogRow<RecentItem, SearchAction>(iconShown)
    : rows.find((r) => r.key === selected);
  const part = parts[selected] ?? 0;
  // DG-484: the words the destination marks; a new question or tab ends the Open tab note.
  const findWords = useMemo(
    () => findQuestionWords(typed, answer),
    [typed, answer],
  );
  useEffect(() => setTabNote(null), [typed, shownTab]);
  const hasTab = (id: string) => openPaths.includes(managedPath(id));

  /**
   * DG-484: Open tab. The asset's tab is added behind the modal (as `tabs-persistence.ts`
   * restores one) and keeps its first finding until it is first shown; the modal keeps its
   * question, filters, tab, scroll and selection, and focus returns to the field.
   */
  const openInTab = (row: ModalRow | undefined) => {
    if (
      row?.type !== "hit" &&
      row?.type !== "recent" &&
      row?.type !== "reference" &&
      row?.type !== "comment"
    )
      return;
    // DG-486: a comment thread's tab is its asset's, landing on the thread when first shown.
    const asset =
      row.type === "comment"
        ? {
            id: row.comment.documentId,
            title: row.comment.documentTitle,
            kind: row.comment.documentKind,
            folderId: row.comment.folderId ?? null,
          }
        : row.type === "reference"
          ? {
              id: row.item.id,
              title: row.item.title,
              kind: row.item.kind,
              folderId: row.item.folderId,
            }
          : row.type === "hit"
            ? {
                id: row.hit.id,
                title: row.hit.title,
                kind: row.hit.kind,
                folderId: row.hit.folderId,
              }
            : row.item;
    const path = managedPath(asset.id);
    const hadTab = modeStore.get().openPaths.includes(path);
    if (!hadTab) {
      modeActions.addTab(path);
      updateExternalDocument(path, {
        title: asset.title,
        kind: asset.kind as ExternalDocument["kind"],
        ...(asset.folderId ? { folderId: asset.folderId } : {}),
      });
    }
    if (row.type === "hit") {
      const link = findLinkOf(row.hit, parts[row.key] ?? 0, findWords);
      if (link !== linkOf(row.hit, parts[row.key] ?? 0))
        pendingFindings.set(path, { link, words: findWords });
    }
    if (row.type === "comment")
      pendingFindings.set(path, {
        link: commentThreadLink(row.comment.documentId, row.comment.threadId),
        words: [],
        thread: {
          documentId: row.comment.documentId,
          threadId: row.comment.threadId,
        },
      });
    const next = afterOpenTab({ opened }, asset, hadTab);
    setOpened(next.opened);
    setTabNote(openTabStatus(next.opened.length, hadTab));
    field.current?.focus();
  };
  /** Cmd/Ctrl+click or a middle click on a row: the row under the pointer, in a tab. */
  const rowAt = (target: EventTarget | null): ModalRow | undefined => {
    const item =
      target instanceof Element ? target.closest("[cmdk-item]") : null;
    const value = item?.getAttribute("data-value");
    return value ? rows.find((r) => r.key === value) : undefined;
  };

  const pathOf = (folderId: string | null | undefined) =>
    folderTrail(folderId, folders).join(" / ");
  const rowPath = (row: ModalRow | undefined): string =>
    !row
      ? ""
      : row.type === "hit"
        ? pathOf(row.hit.folderId)
        : row.type === "recent"
          ? row.item.place
          : row.type === "reference"
            ? pathOf(row.item.folderId)
            : row.type === "catalog"
              ? (vendorNames[row.entry.vendor] ?? row.entry.vendor)
              : "";

  // DG-484: an Open that goes drops the asset's pending Open tab finding (`openWithPlan`).
  const openDeps: OpenDeps = {
    forgetPending: (path) => void pendingFindings.take(path),
    openDocument: (path, mode) => {
      runOpen(path, mode);
      return modeStore.get().pendingOpen === null;
    },
    goTo: (path, link, find) => {
      let went = false;
      run(
        () => {
          if (!flushAuthoring()) return;
          went = true;
          // The finding lands where the link goes, even when the route is redirected.
          if (find) findActions.start(path, find);
          window.location.hash = link;
        },
        () => focusDocTab(path),
      );
      return went;
    },
  };
  const openHit = (hit: SearchHit, at: number, edit = false) =>
    openWithPlan(
      openPlanOf(managedPath(hit.id), hit, at, findWords, edit),
      openDeps,
    );
  const openRow = (row: ModalRow | undefined, edit = false) => {
    if (!row) return;
    switch (row.type) {
      case "hit":
        return openHit(row.hit, parts[row.key] ?? 0, edit);
      case "recent":
        return openWithPlan(
          openPlanOf(managedPath(row.item.id), null, 0, findWords, edit),
          openDeps,
        );
      case "comment":
        return run(() => {
          // DG-486: an Open that went decides where the asset lands; a pending one is dropped.
          if (openCommentThread(row.comment.documentId, row.comment.threadId))
            pendingFindings.take(managedPath(row.comment.documentId));
        }, focusWorkspace);
      case "action":
        return row.action.run();
      // DG-485: Insert (a choose-only picker: Choose); the picker completes it.
      case "reference":
        if (row.line === null && !row.choose) return;
        return insert?.onChoose(row.item);
      // DG-516: a catalog entry is chosen (it opens nothing for editing).
      case "catalog":
        if (edit) return;
        return chooseEntry(row.entry);
    }
  };

  const copy = (what: string) => {
    if (current?.type !== "hit") return;
    const text =
      what === "reference"
        ? referenceLine(current.hit)
        : `${window.location.origin}${window.location.pathname}${findLinkOf(current.hit, part, findWords)}`;
    if (!text) return;
    const show = (value: string) => {
      setCopied(value);
      window.setTimeout(() => setCopied(null), 1500);
    };
    // "Copied" only after the clipboard accepted the text; a refusal says so.
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => show(what),
        () => show(`failed-${what}`),
      );
  };
  const previewActions: PreviewActions = {
    open: () => openRow(current),
    edit: () => openRow(current, true),
    showInFolder: () => {
      const id = current?.type === "hit" ? current.hit.folderId : null;
      if (id) handOff(() => explorerActions.open(id));
    },
    copy,
    ...(current?.type === "hit" ||
    current?.type === "recent" ||
    current?.type === "comment"
      ? {
          openTab: {
            run: () => openInTab(current),
            tabbed: hasTab(
              current.type === "hit"
                ? current.hit.id
                : current.type === "comment"
                  ? current.comment.documentId
                  : current.item.id,
            ),
          },
        }
      : {}),
    // DG-485: the insert mode's Insert, and Open tab (the modal and the target stay).
    ...(current?.type === "reference"
      ? {
          insert: () => openRow(current),
          openTab: {
            run: () => openInTab(current),
            tabbed: hasTab(current.item.id),
          },
        }
      : {}),
    // DG-516: the local catalog source's Choose.
    ...(current?.type === "catalog" ? { insert: () => openRow(current) } : {}),
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && !event.altKey && !event.shiftKey && event.code === "KeyK") {
      event.preventDefault();
      field.current?.select();
      return;
    }
    // DG-516: the icons view. The grid keeps its own keys; from the field, Down goes into the
    // grid and Enter chooses the icon the selection is on.
    if (icons) {
      if (event.target !== field.current) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.currentTarget
          .querySelector<HTMLElement>(
            '[data-slot="icon-grid"] [role="option"][tabindex="0"]',
          )
          ?.focus();
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (iconShown && !event.shiftKey && !mod) chooseEntry(iconShown);
      }
      return;
    }
    if (event.key === "Enter" && mod) {
      event.preventDefault();
      openRow(current, true);
      return;
    }
    // DG-484: Shift+Enter is Open tab; the modal stays.
    if (event.key === "Enter" && event.shiftKey && !event.altKey) {
      event.preventDefault();
      openInTab(current);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (event.altKey) {
        if (current?.type === "hit")
          setParts((p) => ({
            ...p,
            [selected]: nextPart(
              current.hit,
              p[selected] ?? 0,
              event.key === "ArrowDown" ? "down" : "up",
            ),
          }));
        return;
      }
      moved.current = true;
      const index = nextSelection(keys, keys.indexOf(selected), event.key);
      byKey.current = (keys[index] ?? "") !== selected;
      setSelected(keys[index] ?? "");
    }
  };

  const hints = icons
    ? [
        { keys: ["←", "→", "↑", "↓"], label: SEARCH_LABELS.hints.move },
        ...(iconShown
          ? [{ keys: ["↵"], label: SEARCH_LABELS.insert.chooseHint }]
          : []),
        { keys: ["Esc"], label: SEARCH_LABELS.hints.close },
      ]
    : withOpenTabHint(
        keyHints({
          list:
            actionWords !== null
              ? "actions"
              : typed === ""
                ? "recent"
                : "answer",
          row: current,
          rows: rows.length,
        }),
        current,
      );
  const progress = useAfter(
    catalog
      ? source.status === "loading"
      : insert
        ? reference.pending
        : find.pending,
    PROGRESS_AFTER_MS,
  );
  const empty = catalog
    ? asking &&
      source.status === "ready" &&
      (icons ? iconCount(iconGrid) === 0 : rows.length === 0)
      ? { typed, filtered: false }
      : null
    : insert
      ? asking &&
        !reference.pending &&
        reference.answer &&
        reference.answer.items.length === 0
        ? { typed, filtered: false }
        : null
      : asking && !find.pending && answer
        ? emptyOf(answer, typed, { filtered })
        : null;
  const notice = asking ? noticeOf(answer, typed) : null;
  const status = catalog
    ? source.status === "loading"
      ? SEARCH_LABELS.catalog.loading
      : source.status === "failed"
        ? SEARCH_LABELS.catalog.failed
        : asking
          ? SEARCH_LABELS.status.results(
              icons ? iconCount(iconGrid) : rows.length,
            )
          : ""
    : insert
      ? asking
        ? isSearching(reference.pending, reference.answer !== null, progress)
          ? SEARCH_LABELS.status.searching
          : reference.failure
            ? SEARCH_LABELS.failure[reference.failure]
            : ""
        : ""
      : asking
        ? isSearching(find.pending, answer !== null, progress)
          ? SEARCH_LABELS.status.searching
          : find.failure
            ? SEARCH_LABELS.failure[find.failure]
            : statusOf(answer, typed, shownTab)
        : "";
  const wide = empty !== null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (catalog) {
          if (!next) catalog.onClose();
        } else if (insert) {
          if (!next) insert.onClose();
        } else modeActions.setPaletteOpen(next);
        if (!next && !handingOff.current) restoreFocus();
      }}
    >
      <DialogShell
        variant="frame"
        size="search"
        data-slot="search-modal"
        data-search-mode={inserting ? "reference" : undefined}
        data-search-source={catalog ? "catalog" : undefined}
        data-search-view={catalog?.view}
        aria-describedby={undefined}
        className="flex flex-col gap-0 overflow-hidden p-0 [&>[data-slot=dialog-close]]:hidden"
        // Escape order (DG-186): a menu first (Radix closes it), then the field, then the modal.
        onEscapeKeyDown={(event) => {
          if (query !== "") {
            event.preventDefault();
            setQuery("");
            field.current?.focus();
          }
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          field.current?.focus();
          // DG-485: the picker's handed-over text goes on being typed, not replaced.
          if (catalog) return;
          if (insert)
            window.requestAnimationFrame(() => {
              const at = field.current?.value.length ?? 0;
              field.current?.setSelectionRange(at, at);
            });
          else field.current?.select();
        }}
      >
        <DialogTitle className="sr-only">
          {catalog
            ? catalog.title
            : insert
              ? SEARCH_LABELS.insert.title
              : SEARCH_LABELS.title}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {catalog
            ? catalog.description
            : insert
              ? SEARCH_LABELS.insert.description
              : SEARCH_LABELS.description}
        </DialogDescription>
        <Command
          shouldFilter={false}
          value={selected}
          onValueChange={setSelected}
          label={SEARCH_LABELS.fieldLabel}
          onKeyDown={onKeyDown}
          className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto] rounded-none"
        >
          <div className="relative flex h-14 items-center border-b border-dashed border-rule pe-3">
            {insert ? (
              // DG-485 (build spec section 2): the context chip, "Insert into <title>".
              <span
                data-search-context=""
                className="ms-[18px] flex h-6 max-w-[45%] shrink-0 items-center sm:max-w-[300px] gap-1.5 rounded-sm bg-surface-muted px-2 text-caption"
              >
                <Braces
                  aria-hidden="true"
                  className="size-[13px] shrink-0 text-muted-foreground"
                />
                <span className="shrink-0 text-muted-foreground">
                  {insert.choose
                    ? SEARCH_LABELS.insert.chooseInto
                    : SEARCH_LABELS.insert.into}
                </span>
                <span className="min-w-0 truncate font-semibold text-foreground">
                  {insert.target.title}
                </span>
              </span>
            ) : catalog ? (
              // DG-516: the chooser's own words in the context chip.
              <span
                data-search-context=""
                className="ms-[18px] flex h-6 max-w-[45%] shrink-0 items-center sm:max-w-[300px] gap-1.5 rounded-sm bg-surface-muted px-2 text-caption"
              >
                <CatalogMark
                  aria-hidden="true"
                  className="size-[13px] shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 truncate font-semibold text-foreground">
                  {catalog.title}
                </span>
              </span>
            ) : null}
            <div className="min-w-0 flex-1 [&_[cmdk-input-wrapper]]:h-14 [&_[cmdk-input-wrapper]]:border-0 [&_[cmdk-input-wrapper]]:ps-[18px] [&_[cmdk-input-wrapper]]:pe-0 [&_[cmdk-input-wrapper]_svg]:me-3.5 [&_[cmdk-input-wrapper]_svg]:size-[18px]">
              <CommandInput
                ref={field}
                data-search-field=""
                placeholder={
                  catalog
                    ? icons
                      ? SEARCH_LABELS.catalog.iconsPlaceholder
                      : SEARCH_LABELS.catalog.entriesPlaceholder
                    : insert
                      ? insert.choose
                        ? SEARCH_LABELS.insert.choosePlaceholder
                        : SEARCH_LABELS.insert.placeholder
                      : SEARCH_LABELS.placeholder
                }
                value={query}
                onValueChange={(next) => {
                  moved.current = false;
                  setIconPick(null);
                  // `kind:story `, `in:public `, `tag:security ` move into the filters.
                  const terms =
                    actionQuery(next) === null
                      ? typedTerms(
                          next,
                          answer?.tagCounts?.map((t) => t.tag),
                        )
                      : null;
                  if (terms && terms.text !== next) {
                    setQuery(terms.text);
                    if (terms.kind) setTab(terms.kind);
                    if (terms.area) setArea(terms.area);
                    if (terms.tags.length)
                      setTags((now) => [
                        ...now,
                        ...terms.tags.filter(
                          (tag) =>
                            !now.some(
                              (t) => t.toLowerCase() === tag.toLowerCase(),
                            ),
                        ),
                      ]);
                  } else setQuery(next);
                  setLiteral(false);
                }}
                className="h-14 text-subtitle font-normal placeholder:text-foreground-3"
              />
            </div>
            <div
              role="group"
              aria-label={SEARCH_LABELS.filters}
              data-search-chips=""
              className={`flex shrink-0 items-center gap-1 pe-1 max-[640px]:hidden ${asking && !inserting ? "" : "invisible"}`}
            >
              <TagsChip
                tags={tags}
                tagCounts={answer?.tagCounts}
                onToggle={toggleTag}
                onClear={() => setTags([])}
                onClosed={toField}
              />
              <ScopeChip
                value={area}
                onChange={(next) => {
                  moved.current = false;
                  setArea(next);
                }}
                onClosed={toField}
              />
            </div>
            <DialogClose asChild>
              <WithTooltip label={SEARCH_LABELS.close} side="bottom">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-7 shrink-0 text-muted-foreground"
                  data-search-close=""
                >
                  <X aria-hidden="true" />
                </Button>
              </WithTooltip>
            </DialogClose>
            {progress ? (
              <span
                aria-hidden="true"
                data-search-progress=""
                className="absolute inset-x-0 -bottom-px h-0.5 bg-primary motion-safe:animate-pulse"
              />
            ) : null}
          </div>

          <div className="flex h-10 items-center border-b border-rule ps-2.5 pe-3">
            {catalog ? (
              // DG-516: the icons view's vendor filter; the entries view has one list, no tabs.
              icons && source.status === "ready" ? (
                <div className="min-w-0 flex-1 ps-2">
                  <IconVendorSelect
                    value={vendor}
                    onChange={(next) => {
                      setIconPick(null);
                      setVendor(next);
                    }}
                    vendors={iconVendors(source.entries)}
                    labels={vendorNames}
                    className="h-7 text-caption"
                  />
                </div>
              ) : (
                <p className="flex-1" />
              )
            ) : insert ? (
              // DG-485: the insert mode's tabs are part types.
              refTabs.length > 1 ? (
                <Tabs
                  value={shownRefTab?.id ?? "all"}
                  onValueChange={(next) => {
                    moved.current = false;
                    setRefTab(next as ReferenceTabId);
                  }}
                  className="min-w-0 flex-1"
                >
                  <TabsList
                    variant="underline"
                    aria-label={SEARCH_LABELS.insert.tabs}
                    className="h-10 w-full overflow-x-auto border-0 p-0"
                  >
                    {refTabs.map((t) => (
                      <TabsTrigger
                        key={t.id}
                        value={t.id}
                        className="h-10 gap-1.5 px-2.5 text-caption"
                        data-search-ref-tab={t.id}
                      >
                        {SEARCH_LABELS.insert.tabNames[t.id]}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
              ) : (
                <p className="flex-1" />
              )
            ) : asking && answer ? (
              <Tabs
                value={shownTab}
                onValueChange={(next) => setTab(next as TabId)}
                className="min-w-0 flex-1"
              >
                <TabsList
                  variant="underline"
                  aria-label={SEARCH_LABELS.tabs}
                  className="h-10 w-full overflow-x-auto border-0 p-0"
                >
                  {tabs.map((t) => (
                    <TabsTrigger
                      key={t.id}
                      value={t.id}
                      className="h-10 gap-1.5 px-2.5 text-caption"
                      data-search-tab={t.id}
                    >
                      {t.label}
                      <span className="text-meta font-medium text-foreground-3 tabular-nums">
                        {t.shown}
                      </span>
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            ) : (
              <p className="flex-1 ps-2 text-caption text-muted-foreground">
                {typed === "" && actionWords === null
                  ? SEARCH_LABELS.jumpBack
                  : ""}
              </p>
            )}
            <div
              role="group"
              aria-label={SEARCH_LABELS.filters}
              className={`flex shrink-0 items-center gap-1 max-[640px]:hidden ${asking && !inserting ? "" : "invisible"}`}
            >
              <TimeChip
                timeline={timelineOfTab(time.timeline, shownTab)}
                dateField={dateField}
                from={from}
                to={to}
                preset={preset}
                draft={draft}
                onDraft={(next) => {
                  moved.current = false;
                  time.setDraft(next);
                }}
                onDateField={time.setDateField}
                onRange={(nextFrom, nextTo, nextPreset) => {
                  moved.current = false;
                  time.setRange(nextFrom, nextTo, nextPreset);
                }}
                onClosed={toField}
              />
              <WithTooltip label={SEARCH_LABELS.titlesOnly} side="bottom">
                <Toggle
                  pressed={titlesOnly}
                  onPressedChange={setTitlesOnly}
                  size="sm"
                  className={FILTER_TOGGLE}
                  data-search-titles-only=""
                >
                  <Type aria-hidden="true" />
                </Toggle>
              </WithTooltip>
              <WithTooltip label={SEARCH_LABELS.newestFirst} side="bottom">
                <Toggle
                  pressed={newestFirst}
                  onPressedChange={setNewestFirst}
                  size="sm"
                  className={FILTER_TOGGLE}
                  data-search-newest=""
                >
                  <ArrowDownUp aria-hidden="true" />
                </Toggle>
              </WithTooltip>
            </div>
          </div>

          <div
            className={`grid min-h-0 ${wide ? "grid-cols-[minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)_412px] max-[900px]:grid-cols-[minmax(0,1fr)]"}`}
          >
            {icons ? (
              // DG-516: the icons view's picture grid, one listbox with its own keys.
              <div
                data-search-icons=""
                className="min-h-0 overflow-y-auto px-[18px] pb-3 pt-3"
              >
                {empty ? (
                  <div
                    data-search-empty=""
                    className="mx-auto flex max-w-md flex-col items-center gap-2 px-6 py-16 text-center"
                  >
                    <SearchX
                      aria-hidden="true"
                      className="size-6 text-foreground-3"
                    />
                    <p className="text-subtitle font-semibold text-foreground">
                      {SEARCH_LABELS.empty.heading(empty.typed)}
                    </p>
                    <p className="text-body text-muted-foreground">
                      {SEARCH_LABELS.catalog.noMatch}
                    </p>
                  </div>
                ) : (
                  <IconGrid
                    label={SEARCH_LABELS.catalog.grid}
                    sections={iconGrid}
                    selected={iconShown?.name ?? null}
                    onSelect={(entry) => setIconPick(entry.name)}
                    onActivate={chooseEntry}
                    named
                    activateOnClick
                  />
                )}
              </div>
            ) : (
              <CommandList
                onPointerMove={() => {
                  moved.current = true;
                }}
                className="max-h-none min-h-0 overflow-y-auto pb-3 pt-1"
                data-search-list=""
                ref={setListEl}
                // DG-484: Cmd/Ctrl+click and a middle click on a row are Open tab.
                onClickCapture={(event) => {
                  if (!(event.metaKey || event.ctrlKey)) return;
                  const row = rowAt(event.target);
                  if (row?.type !== "hit" && row?.type !== "recent") return;
                  event.preventDefault();
                  event.stopPropagation();
                  openInTab(row);
                }}
                onMouseDown={(event) => {
                  if (event.button === 1 && rowAt(event.target))
                    event.preventDefault();
                }}
                onAuxClick={(event) => {
                  if (event.button !== 1) return;
                  const row = rowAt(event.target);
                  if (row?.type !== "hit" && row?.type !== "recent") return;
                  event.preventDefault();
                  openInTab(row);
                }}
              >
                {notice ? (
                  <div
                    role="note"
                    data-search-notice={notice.kind}
                    className="mx-3 mb-1 mt-2 flex flex-wrap items-baseline gap-x-2 rounded-sm bg-surface-muted px-2.5 py-[7px] text-caption text-muted-foreground"
                  >
                    {notice.kind === "corrected" ? (
                      <>
                        <span>
                          {
                            SEARCH_LABELS.notices
                              .corrected(notice.word)
                              .split(notice.word)[0]
                          }
                          <strong className="font-semibold text-foreground-1">
                            {notice.word}
                          </strong>
                          {
                            SEARCH_LABELS.notices
                              .corrected(notice.word)
                              .split(notice.word)[1]
                          }
                        </span>
                        <button
                          type="button"
                          className="text-link underline-offset-2 hover:underline focus-ring"
                          onClick={() => setLiteral(true)}
                        >
                          {SEARCH_LABELS.notices.searchTyped(notice.typed)}
                        </button>
                      </>
                    ) : notice.kind === "any" ? (
                      <span>{SEARCH_LABELS.notices.any}</span>
                    ) : notice.kind === "capped" ? (
                      <span>{SEARCH_LABELS.notices.capped}</span>
                    ) : (
                      <>
                        <span>{SEARCH_LABELS.notices.partial}</span>
                        <button
                          type="button"
                          className="text-link underline-offset-2 hover:underline focus-ring"
                          onClick={find.retry}
                        >
                          {SEARCH_LABELS.notices.tryAgain}
                        </button>
                      </>
                    )}
                  </div>
                ) : null}
                {empty ? (
                  <div
                    data-search-empty=""
                    className="mx-auto flex max-w-md flex-col items-center gap-2 px-6 py-16 text-center"
                  >
                    <SearchX
                      aria-hidden="true"
                      className="size-6 text-foreground-3"
                    />
                    <p className="text-subtitle font-semibold text-foreground">
                      {SEARCH_LABELS.empty.heading(empty.typed)}
                    </p>
                    <p className="text-body text-muted-foreground">
                      {catalog
                        ? SEARCH_LABELS.catalog.noMatch
                        : empty.filtered
                          ? SEARCH_LABELS.empty.filtered
                          : SEARCH_LABELS.empty.text}
                    </p>
                    {empty.filtered ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={clearFilters}
                      >
                        {SEARCH_LABELS.empty.clearFilters}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {sections.map((section) => (
                  <CommandGroup
                    key={section.id}
                    data-search-section={section.id}
                    className="p-0 [&_[cmdk-group-heading]]:flex [&_[cmdk-group-heading]]:h-8 [&_[cmdk-group-heading]]:items-end [&_[cmdk-group-heading]]:gap-2 [&_[cmdk-group-heading]]:px-[18px] [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-eyebrow [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-foreground-3"
                    heading={
                      <>
                        {section.label}
                        <span className="font-medium tabular-nums">
                          {section.count}
                        </span>
                      </>
                    }
                  >
                    {section.rows.map((row) => {
                      const select = () => openRow(row);
                      if (row.type === "catalog")
                        return (
                          <CatalogRow
                            key={row.key}
                            value={row.key}
                            entry={row.entry}
                            onSelect={select}
                          />
                        );
                      if (row.type === "reference")
                        return (
                          <ReferenceRow
                            key={row.key}
                            value={row.key}
                            item={row.item}
                            path={pathOf(row.item.folderId)}
                            onSelect={select}
                            tabbed={hasTab(row.item.id)}
                          />
                        );
                      if (row.type === "hit")
                        return (
                          <HitRow
                            key={row.key}
                            value={row.key}
                            hit={row.hit}
                            part={row.key === selected ? part : 0}
                            dateField={dateField}
                            path={pathOf(row.hit.folderId)}
                            onSelect={select}
                            tabbed={hasTab(row.hit.id)}
                          />
                        );
                      if (row.type === "comment")
                        return (
                          <CommentRow
                            key={row.key}
                            value={row.key}
                            comment={row.comment}
                            dateField={dateField}
                            path={pathOf(row.comment.folderId)}
                            onSelect={select}
                            tabbed={hasTab(row.comment.documentId)}
                          />
                        );
                      return (
                        <LocalRow
                          key={row.key}
                          value={row.key}
                          row={row}
                          path={rowPath(row)}
                          onSelect={select}
                          tabbed={row.type === "recent" && hasTab(row.item.id)}
                        />
                      );
                    })}
                  </CommandGroup>
                ))}
                {asking && failure && (insert ? !reference.answer : !answer) ? (
                  <CommandGroup className="p-0" data-search-section="failure">
                    <CommandItem
                      value={RETRY}
                      data-search-retry={failure}
                      onSelect={retry}
                      className="mx-1.5 gap-3 px-3 py-2 data-[selected=true]:bg-surface-2"
                    >
                      <span className="min-w-0 truncate">
                        {SEARCH_LABELS.failure[failure]}
                      </span>
                      <span className="ms-auto text-meta text-muted-foreground">
                        {SEARCH_LABELS.notices.tryAgain}
                      </span>
                    </CommandItem>
                  </CommandGroup>
                ) : null}
                {asking && find.hasMore && answer ? (
                  <div className="px-3 pt-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={find.loadMore}
                      disabled={find.loadingMore}
                    >
                      {find.loadingMore
                        ? SEARCH_LABELS.loadingMore
                        : SEARCH_LABELS.loadMore}
                    </Button>
                  </div>
                ) : null}
                {typed === "" && actionWords === null && !catalog ? (
                  <p className="px-[18px] pt-5 text-meta leading-5 text-foreground-3">
                    {insert
                      ? insert.choose
                        ? SEARCH_LABELS.insert.chooseEmpty
                        : SEARCH_LABELS.insert.empty
                      : SEARCH_LABELS.hint}
                  </p>
                ) : null}
              </CommandList>
            )}
            {wide ? null : (
              <ResultPreview
                row={current}
                part={part}
                onPart={(index) =>
                  setParts((p) => ({ ...p, [selected]: index }))
                }
                path={rowPath(current)}
                actions={previewActions}
                copied={copied}
                dateField={dateField}
                chosenTags={tags}
                onTag={toggleTag}
              />
            )}
          </div>

          <div
            data-slot="search-hints"
            className="flex h-9 items-center gap-4 border-t border-rule ps-[18px] pe-3.5 text-meta text-muted-foreground max-[640px]:[&_[data-search-hint]]:hidden"
          >
            {hints.map((hint) => (
              <span
                key={hint.label}
                data-search-hint=""
                className="flex items-center gap-1"
              >
                {displayKeys(hint.keys).map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
                <span>{hint.label}</span>
              </span>
            ))}
            <p
              role="status"
              aria-live="polite"
              data-search-status=""
              className="ms-auto tabular-nums"
            >
              {tabNote ?? status}
            </p>
          </div>
        </Command>
      </DialogShell>
    </Dialog>
  );
}
