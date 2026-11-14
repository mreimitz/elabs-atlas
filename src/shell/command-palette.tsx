/**
 * DG-192 — the ⌘K command palette, the workspace's one search: Actions, then Diagrams,
 * Documents, Components, Folders and Catalog, at most five rows each until "Show all", one row
 * per item, the typed words highlighted, and a preview of the selected row. Enter opens,
 * ⌘/Ctrl+Enter opens in edit mode, Escape closes only the palette (DG-186's layer contract).
 *
 * One component for both modes ("One UI"): a hosted (version 2) session lists its hosted
 * documents, folders and the catalog from the sidebar's own sources (recents, loaded listings,
 * the server's full-text search); local mode lists its open tabs and workspace files. DG-29's
 * registry commands (`usePaletteCommands`) keep their own groups after the fixed ones.
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  FilePlus,
  Folder,
  FolderPlus,
  House,
  MessageSquare,
  Settings,
  SunMoon,
  type LucideIcon,
} from "lucide-react";
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Kbd,
} from "@elabs-ai/components-ui";
import { useCatalog } from "../catalog/catalog-service";
import { withComment } from "../comments/deep-link";
import { comments } from "../comments/store";
import { explorerActions } from "../explorer/explorer-store";
import { kindListIcon } from "../managed/asset-kinds";
import {
  useHostedPaletteDocuments,
  type PaletteDocument,
} from "../managed/document-index";
import { useFolderActions, type FocusReturn } from "../managed/folder-actions";
import {
  answersQuery,
  useHostedSearch,
  useHostedTitleSearch,
  type HostedSearchFailure,
} from "../managed/full-text-search";
import type { CommentSearchHit, ManagedFolder } from "../managed/guards";
import {
  hostedCollectionKind,
  searchManaged,
} from "../managed/library-collections";
import { personalRootActions } from "../managed/menu-entries";
import { PersonAvatar } from "../managed/person-avatar";
import { useRecentManaged } from "../managed/recent";
import { formatWhen } from "../managed/session";
import { useKnownFolders, useManagedNav } from "../managed/store";
import { navigate, toHash, type Route } from "../routes/use-hash";
import type { EntryMatch } from "../spec/search-fields";
import {
  isManagedPath,
  managedDocumentId,
  managedPath,
} from "../state/managed-path";
import { flushAuthoring } from "../state/authoring-flush";
import { useWorkspace } from "../workspace/workspace-store";
import {
  activeElement,
  focusDocTab,
  focusSoon,
  focusWorkspace,
  workspaceElement,
} from "./focus";
import {
  displayKeys,
  shortcutText,
  useRegisteredCommands,
  type PaletteCommand,
} from "./keymap";
import {
  modeActions,
  modeStore,
  openDoc,
  useMode,
  useOpenDocs,
  type DocMode,
} from "./mode-store";
import {
  documentGroup,
  entryMatches,
  folderTrail,
  paletteGroups,
  paletteWords,
  type PaletteEntry,
  type PaletteGroupId,
} from "./palette-model";
import { paletteFiles } from "./palette-files";
import { HighlightedText, MatchLine } from "./search-evidence";
import { takePaletteQuery } from "./search-store";
import { useGateSession } from "./sign-in-screen";
import {
  resolveTheme,
  setThemeChoice,
  useThemeChoice,
} from "./theme-preference";
import { DARK_THEME, LIGHT_THEME } from "../themes/app-theme";

/** The palette's strings, in one place (`conventions/i18n-strings`). */
export const PALETTE_LABELS = {
  title: "Command palette",
  description:
    "Search diagrams, documents, components, folders and the catalog, or run an action.",
  search: "Search diagrams, documents and actions…",
  searchLabel: "Search",
  empty: "Nothing matches.",
  /** DG-284: the server's search is still answering. */
  searching: "Searching…",
  /** DG-284: why the server's search has no answer, and the row that asks again. */
  failure: {
    unavailable: "Search is unavailable right now.",
    failed: "Search could not finish.",
  } satisfies Record<HostedSearchFailure, string>,
  retry: "Try again",
  groups: {
    actions: "Actions",
    diagrams: "Diagrams",
    documents: "Documents",
    stories: "Stories",
    projects: "Projects",
    images: "Images",
    components: "Components",
    products: "Products",
    folders: "Folders",
    catalog: "Catalog",
    content: "Matches in content",
    comments: "Comments",
  } satisfies Record<PaletteGroupId, string>,
  comment: (author: string, asset: string) =>
    `Comment by ${author} on ${asset}`,
  commentAuthorUnknown: "someone",
  showAll: "Show all",
  showAllCount: (hidden: number) => `${hidden} more`,
  newDiagram: "New diagram",
  newDocument: "New document",
  newStory: "New story",
  newProject: "New project",
  newProduct: "New product",
  newFolder: "New folder",
  settings: "Settings",
  switchTheme: "Switch theme",
  goHome: "Go to Home",
  goCatalog: "Go to Catalog",
  preview: "Preview",
  open: "Open",
  edit: "Edit",
  edited: (when: string) => `Edited ${when}`,
  hintMove: "move",
  hintOpen: "open",
  hintEdit: "edit",
  hintClose: "close",
} as const;

/** One row the palette can show: what it is, where it is, and what Enter and ⌘Enter do. */
export interface PaletteRowEntry extends PaletteEntry {
  icon: LucideIcon;
  /** The row's second column: the folder an item is in, a file's path, a catalog vendor. */
  detail?: string;
  /** The preview's location: the folder path from the top of its tree. */
  location?: string;
  updatedAt?: string;
  /** A server search hit's evidence: one line per matched field. */
  match?: EntryMatch;
  /** DG-216: a comment hit's text around the match (user data, shown as text). */
  snippet?: string;
  /** DG-284: the person the row is about (a comment's author), shown with their avatar. */
  person?: { id: string | null; name: string };
  shortcut?: readonly string[];
  open: () => void;
  /** Opens it in edit mode (a diagram, document or component). */
  edit?: () => void;
}

const SHOW_ALL = "show-all:";
/** DG-284: the row that asks the server's search again after it failed. */
const RETRY = "search:retry";

/** An entry id's prefix, as the sidebar named its search hits. */
const SEARCH_HIT: Record<string, string | undefined> = {
  doc: "document",
  folder: "folder",
  catalog: "catalog",
  comment: "comment",
};

const registryValue = (group: string, command: PaletteCommand) =>
  `registry:${group}:${command.id}`;

/** The cmdk item value of a row (an entry's id, never an internal path or a title). */
const rowValue = (entry: PaletteRowEntry) => entry.id;

export function CommandPalette({
  onOpenSettings,
}: {
  onOpenSettings: () => void;
}) {
  const open = useMode((s) => s.paletteOpen);
  const hosted = useGateSession()?.version === 2;
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<PaletteGroupId>>(
    () => new Set(),
  );
  const [selected, setSelected] = useState("");
  /** A row to select once it is on screen ("Show all" moves to the first row it reveals). */
  const pendingSelect = useRef<string | null>(null);

  // The palette has no trigger, so it closes onto `<body>` (H-24). Remember what had focus as
  // it opens (a layout effect runs before the dialog moves focus into itself), and hand focus
  // back there, or on to what the chosen item put on screen. It opens with the text the
  // sidebar's search field handed over, if any.
  const returnTo = useRef<HTMLElement | null>(null);
  const handingOff = useRef(false);
  useLayoutEffect(() => {
    if (!open) return;
    returnTo.current = activeElement();
    setQuery(takePaletteQuery());
    setExpanded(new Set());
    setSelected("");
  }, [open]);
  const restoreFocus = () => {
    const target = returnTo.current;
    focusSoon(() => (target?.isConnected ? target : workspaceElement()));
  };

  const close = () => modeActions.setPaletteOpen(false);
  const run = (action: () => void, focusAfter: () => void = restoreFocus) => {
    close();
    action();
    focusAfter();
  };
  /** Another dialog takes over: it opens once the palette has gone and hands focus back itself. */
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

  const actions = usePaletteActions({
    hosted,
    restoreFocus,
    run,
    handOff,
    onOpenSettings,
  });
  const items = usePaletteItems({ hosted, open, query, runOpen, handOff, run });
  const search = usePaletteSearchStatus(hosted && open, query);
  const entries = useMemo(() => [...actions, ...items], [actions, items]);
  const groups = useMemo(
    () => paletteGroups(entries, query, expanded),
    [entries, query, expanded],
  );
  const commands = useRegisteredCommands();
  const commandGroups = useMemo(() => {
    const words = paletteWords(query);
    const byGroup = new Map<string, PaletteCommand[]>();
    for (const command of commands)
      if (
        entryMatches(
          {
            id: command.id,
            group: "actions",
            title: command.label,
            keywords: command.keywords,
          },
          words,
        )
      )
        byGroup.set(command.group, [
          ...(byGroup.get(command.group) ?? []),
          command,
        ]);
    return [...byGroup];
  }, [commands, query]);

  const rows = useMemo(
    () =>
      new Map(
        groups.flatMap((group) =>
          group.rows.map((row) => [rowValue(row.entry), row.entry] as const),
        ),
      ),
    [groups],
  );
  // Every row value on screen, in order: the fixed groups (with their Show all rows), then the
  // registry's commands.
  const values = useMemo(
    () => [
      ...groups.flatMap((group) => [
        ...group.rows.map((row) => rowValue(row.entry)),
        ...(group.hidden > 0 ? [`${SHOW_ALL}${group.id}`] : []),
      ]),
      ...(search.failure ? [RETRY] : []),
      ...commandGroups.flatMap(([group, items]) =>
        items.map((command) => registryValue(group, command)),
      ),
    ],
    [groups, commandGroups, search.failure],
  );
  // The selection stays on a listed row: the row "Show all" revealed, else the current one while
  // it is still listed, else the first (cmdk's own reselect can land on a row the same change
  // removes, which leaves Enter with nothing to open).
  useEffect(() => {
    const next = pendingSelect.current;
    if (next !== null && values.includes(next)) {
      pendingSelect.current = null;
      setSelected(next);
    } else if (!values.includes(selected)) setSelected(values[0] ?? "");
  }, [values, selected]);
  const current = rows.get(selected);

  const showAll = (group: PaletteGroupId) => {
    const shown = groups.find((g) => g.id === group)?.rows.length ?? 0;
    const all = paletteGroups(entries, query, new Set([group])).find(
      (g) => g.id === group,
    );
    const first = all?.rows[shown]?.entry;
    pendingSelect.current = first ? rowValue(first) : null;
    setExpanded((previous) => new Set([...previous, group]));
  };

  // ⌘/Ctrl+Enter: the selected row in edit mode. cmdk skips its own Enter once this has
  // prevented the default.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    current?.edit?.();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        modeActions.setPaletteOpen(next);
        if (!next && !handingOff.current) restoreFocus();
      }}
    >
      <DialogContent
        size="xl"
        data-slot="command-palette"
        className="gap-0 overflow-hidden p-0"
      >
        <DialogTitle className="sr-only">{PALETTE_LABELS.title}</DialogTitle>
        <DialogDescription className="sr-only">
          {PALETTE_LABELS.description}
        </DialogDescription>
        <div className="flex min-h-0 min-w-0">
          <Command
            shouldFilter={false}
            value={selected}
            onValueChange={setSelected}
            label={PALETTE_LABELS.searchLabel}
            onKeyDown={onKeyDown}
            className="min-w-0 flex-1 rounded-none [&_[cmdk-input-wrapper]_svg]:size-5 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-2"
          >
            <CommandInput
              placeholder={PALETTE_LABELS.search}
              value={query}
              onValueChange={(next) => {
                setQuery(next);
                setExpanded(new Set());
              }}
            />
            <CommandList className="max-h-[min(60dvh,420px)]">
              <CommandEmpty data-palette-empty>
                {search.pending
                  ? PALETTE_LABELS.searching
                  : PALETTE_LABELS.empty}
              </CommandEmpty>
              {groups.map((group) => (
                <CommandGroup
                  key={group.id}
                  heading={PALETTE_LABELS.groups[group.id]}
                  data-palette-group={group.id}
                >
                  {group.rows.map(({ entry, ranges }) => (
                    <PaletteItem key={entry.id} entry={entry} ranges={ranges} />
                  ))}
                  {group.hidden > 0 ? (
                    <CommandItem
                      value={`${SHOW_ALL}${group.id}`}
                      data-palette-show-all={group.id}
                      onSelect={() => showAll(group.id)}
                    >
                      <span className="min-w-0 truncate">
                        {PALETTE_LABELS.showAll}
                      </span>
                      <span className="ms-auto text-meta text-muted-foreground">
                        {PALETTE_LABELS.showAllCount(group.hidden)}
                      </span>
                    </CommandItem>
                  ) : null}
                </CommandGroup>
              ))}
              {search.failure ? (
                <CommandGroup data-palette-group="search-failure">
                  <CommandItem
                    value={RETRY}
                    data-palette-retry={search.failure}
                    onSelect={search.retry}
                  >
                    <span className="min-w-0 truncate">
                      {PALETTE_LABELS.failure[search.failure]}
                    </span>
                    <span className="ms-auto text-meta text-muted-foreground">
                      {PALETTE_LABELS.retry}
                    </span>
                  </CommandItem>
                </CommandGroup>
              ) : null}
              {commandGroups.map(([group, items]) => (
                <CommandGroup key={`registry:${group}`} heading={group}>
                  {items.map((command) => (
                    <CommandItem
                      key={command.id}
                      value={registryValue(group, command)}
                      onSelect={() => run(command.run)}
                    >
                      {command.label}
                      {command.shortcut ? (
                        <CommandShortcut>
                          {shortcutText(command.shortcut)}
                        </CommandShortcut>
                      ) : null}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
          <p role="status" className="sr-only" data-palette-search-status>
            {search.pending
              ? PALETTE_LABELS.searching
              : search.failure
                ? PALETTE_LABELS.failure[search.failure]
                : ""}
          </p>
          <PalettePreview entry={current} />
        </div>
        <PaletteKeyHints />
      </DialogContent>
    </Dialog>
  );
}

export function PaletteItem({
  entry,
  ranges,
}: {
  entry: PaletteRowEntry;
  ranges: readonly { start: number; end: number }[];
}) {
  const Icon = entry.icon;
  const reasons = entry.match?.titleMatch ? [] : (entry.match?.reasons ?? []);
  return (
    <CommandItem
      value={rowValue(entry)}
      data-palette-row={entry.group}
      // The sidebar's hit kinds (DG-111 step 6), kept for its checks.
      data-search-hit={SEARCH_HIT[entry.id.slice(0, entry.id.indexOf(":"))]}
      onSelect={entry.open}
    >
      {entry.person ? (
        <PersonAvatar
          subjectId={entry.person.id}
          name={entry.person.name}
          className="size-5 shrink-0"
        />
      ) : (
        <Icon aria-hidden="true" className="size-4 shrink-0" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate" data-palette-title>
          <HighlightedText text={entry.title} ranges={ranges} ink="popover" />
        </span>
        {reasons.map((reason) => (
          <MatchLine
            key={`${reason.field}:${reason.text}`}
            reason={reason}
            ink="popover"
          />
        ))}
        {entry.snippet ? (
          <span
            className="truncate text-meta text-muted-foreground"
            data-palette-snippet
          >
            {entry.snippet}
          </span>
        ) : null}
      </span>
      {entry.detail ? (
        <span className="ms-auto max-w-[40%] shrink-0 truncate text-meta text-muted-foreground">
          {entry.detail}
        </span>
      ) : null}
      {entry.shortcut ? (
        <CommandShortcut>{shortcutText(entry.shortcut)}</CommandShortcut>
      ) : null}
    </CommandItem>
  );
}

/**
 * The selected row: its kind's icon (or the person's avatar and name), title, location, the text
 * the search matched, last edit, and Open / Edit. DG-284 (Q9b): a compact identity line and an
 * excerpt in place of a large placeholder picture.
 */
function PalettePreview({ entry }: { entry: PaletteRowEntry | undefined }) {
  const Icon = entry?.icon;
  const opens = entry !== undefined && entry.group !== "actions";
  const excerpt = entry?.match?.titleMatch
    ? undefined
    : entry?.match?.reasons?.[0];
  return (
    <aside
      aria-label={PALETTE_LABELS.preview}
      data-slot="palette-preview"
      className="hidden w-64 shrink-0 flex-col gap-3 border-s px-4 pb-4 pt-12 md:flex"
    >
      {entry && Icon ? (
        <>
          <div
            className="flex min-w-0 items-center gap-2 text-meta text-muted-foreground"
            data-palette-preview-identity
          >
            {entry.person ? (
              <>
                <PersonAvatar
                  subjectId={entry.person.id}
                  name={entry.person.name}
                />
                <span className="min-w-0 truncate">{entry.person.name}</span>
              </>
            ) : (
              <Icon aria-hidden="true" className="size-5 shrink-0" />
            )}
          </div>
          <p
            className="text-body font-medium break-words"
            data-palette-preview-title
          >
            {entry.title}
          </p>
          {entry.location ? (
            <p
              className="text-meta text-muted-foreground break-words"
              data-palette-preview-location
            >
              {entry.location}
            </p>
          ) : null}
          {entry.snippet ? (
            <p
              className="text-meta text-muted-foreground break-words"
              data-palette-preview-snippet
            >
              {entry.snippet}
            </p>
          ) : excerpt ? (
            <p
              className="flex min-w-0 flex-col break-words"
              data-palette-preview-excerpt
            >
              <MatchLine reason={excerpt} ink="popover" />
            </p>
          ) : null}
          {entry.updatedAt ? (
            <p className="text-meta text-muted-foreground">
              {PALETTE_LABELS.edited(formatWhen(entry.updatedAt))}
            </p>
          ) : null}
          {opens ? (
            <div className="mt-auto flex gap-2">
              <Button size="sm" onClick={entry.open}>
                {PALETTE_LABELS.open}
              </Button>
              {entry.edit ? (
                <Button size="sm" variant="outline" onClick={entry.edit}>
                  {PALETTE_LABELS.edit}
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </aside>
  );
}

function PaletteKeyHints() {
  const hint = (keys: readonly string[], label: string) => (
    <span className="flex items-center gap-1">
      {displayKeys(keys).map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
      <span>{label}</span>
    </span>
  );
  return (
    <div
      data-slot="palette-hints"
      className="flex flex-wrap gap-x-4 gap-y-1 border-t px-3 py-2 text-meta text-muted-foreground"
    >
      {hint(["↑", "↓"], PALETTE_LABELS.hintMove)}
      {hint(["Enter"], PALETTE_LABELS.hintOpen)}
      {hint(["Mod", "Enter"], PALETTE_LABELS.hintEdit)}
      {hint(["Esc"], PALETTE_LABELS.hintClose)}
    </div>
  );
}

// ── The rows ─────────────────────────────────────────────────────────────────────────────

/** The fixed actions: create, Settings, the theme, and the two pages (Home, Catalog). */
function usePaletteActions({
  hosted,
  restoreFocus,
  run,
  handOff,
  onOpenSettings,
}: {
  hosted: boolean;
  restoreFocus: () => void;
  run: (action: () => void, focusAfter?: () => void) => void;
  handOff: (action: () => void) => void;
  onOpenSettings: () => void;
}): PaletteRowEntry[] {
  // A dialog the palette opened hands focus back to where it was before the palette; a
  // created diagram opens and its tab takes focus instead.
  const focus: FocusReturn = (request) =>
    request.kind === "create"
      ? (done) => {
          if (!done) restoreFocus();
        }
      : () => restoreFocus();
  const { personalActions } = useFolderActions(focus);
  const root = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area.root : null,
  );
  const known = useKnownFolders();
  const theme = resolveTheme(useThemeChoice());
  const own =
    hosted && root ? personalRootActions(personalActions, root, known) : null;
  const action = (
    id: string,
    title: string,
    icon: LucideIcon,
    open: () => void,
    keywords: readonly string[] = [],
  ): PaletteRowEntry => ({
    id: `action:${id}`,
    group: "actions",
    title,
    keywords,
    icon,
    open,
  });
  const go = (route: Route) => () => run(() => navigate(route), focusWorkspace);
  const newDiagram = own?.newDiagram;
  const newFolder = own?.newFolder;
  return [
    ...(newDiagram && root
      ? [
          action(
            "new-diagram",
            PALETTE_LABELS.newDiagram,
            FilePlus,
            () => handOff(() => newDiagram(root)),
            ["create"],
          ),
          action(
            "new-document",
            PALETTE_LABELS.newDocument,
            kindListIcon("doc"),
            () => handOff(() => newDiagram(root, "doc")),
            ["create", "markdown"],
          ),
          action(
            "new-story",
            PALETTE_LABELS.newStory,
            kindListIcon("story"),
            () => handOff(() => newDiagram(root, "story")),
            ["create", "slides", "presentation"],
          ),
        ]
      : []),
    ...(own?.newProject && root
      ? [
          action(
            "new-project",
            PALETTE_LABELS.newProject,
            kindListIcon("project"),
            () => handOff(() => own.newProject?.(root)),
            ["create"],
          ),
        ]
      : []),
    ...(own?.newProduct && root
      ? [
          action(
            "new-product",
            PALETTE_LABELS.newProduct,
            kindListIcon("product"),
            () => handOff(() => own.newProduct?.(root)),
            ["create"],
          ),
        ]
      : []),
    ...(newFolder && root
      ? [
          action(
            "new-folder",
            PALETTE_LABELS.newFolder,
            FolderPlus,
            () => handOff(() => newFolder(root)),
            ["create"],
          ),
        ]
      : []),
    action(
      "settings",
      PALETTE_LABELS.settings,
      Settings,
      () => handOff(onOpenSettings),
      ["preferences"],
    ),
    action(
      "theme",
      PALETTE_LABELS.switchTheme,
      SunMoon,
      () =>
        run(() =>
          setThemeChoice(theme === DARK_THEME ? LIGHT_THEME : DARK_THEME),
        ),
      ["dark", "light"],
    ),
    action("home", PALETTE_LABELS.goHome, House, go({ kind: "home" })),
    action(
      "catalog",
      PALETTE_LABELS.goCatalog,
      kindListIcon("catalog-entry"),
      go({ kind: "catalog" }),
    ),
  ];
}

/**
 * The items: the open tabs first, then the recents, then (for a query) every listed document,
 * folder and catalog entry the sidebar's sources hold. An empty query lists the tabs and the
 * recents only.
 */
function usePaletteItems({
  hosted,
  open,
  query,
  runOpen,
  handOff,
  run,
}: {
  hosted: boolean;
  open: boolean;
  query: string;
  runOpen: (path: string, mode?: DocMode) => void;
  handOff: (action: () => void) => void;
  run: (action: () => void, focusAfter?: () => void) => void;
}): PaletteRowEntry[] {
  const tabs = useOpenDocs();
  const files = useWorkspace((s) => s.tree?.files);
  const recent = useRecentManaged();
  const known = useKnownFolders();
  const catalog = useCatalog();
  const hostedDocs = useHostedPaletteDocuments({
    enabled: hosted,
    open,
    query,
    exclude: NOTHING,
  });
  const searching = paletteWords(query).length > 0;
  // The same shared request as the documents' (one per query), for its comment hits.
  const commentSearch = useHostedSearch(query, hosted && open);
  const commentHits = commentSearch.comments;
  // DG-284: the threads an older query's answer still holds are not matches of this one.
  const commentsAnswer = answersQuery(commentSearch, query);
  return useMemo(() => {
    if (!open) return [];
    const byId = new Map(hostedDocs.map((doc) => [doc.id, doc]));
    const location = (folderId: string | null | undefined) =>
      folderTrail(folderId, known).join(" / ");
    const document = (
      path: string,
      title: string,
      doc = byId.get(managedDocumentId(path) ?? ""),
    ) => documentEntry({ path, title, doc, folders: known, runOpen });
    const out = tabs.map((tab) => document(tab.path, tab.title));
    if (hosted) {
      const recentIds = new Set(recent.map((item) => item.id));
      for (const doc of hostedDocs)
        if (searching || recentIds.has(doc.id))
          out.push(document(doc.path, doc.title, doc));
    } else if (searching)
      for (const file of paletteFiles({
        files,
        open: new Set(tabs.map((tab) => tab.path)),
      }))
        out.push(document(file.path, file.title));
    if (searching)
      for (const hit of searchManaged(query, {
        folders: hosted ? known : [],
        documents: [],
        catalog: [...catalog.entries.values()],
        serverHits: [],
      }))
        if (hit.kind === "folder") {
          const folder = known.find((f) => f.id === hit.id);
          out.push({
            id: `folder:${hit.id}`,
            group: "folders",
            title: hit.label,
            // DG-256: a product folder shows the product icon, as its sidebar row does.
            icon: hit.product ? kindListIcon("product") : Folder,
            location: location(folder?.parentId),
            open: () => handOff(() => explorerActions.open(hit.id)),
          });
        } else if (hit.kind === "catalog")
          out.push({
            id: `catalog:${hit.detail}/${hit.id}`,
            group: "catalog",
            title: hit.label,
            icon: kindListIcon("catalog-entry"),
            detail: hit.detail,
            location: hit.detail,
            open: () =>
              run(
                () =>
                  navigate({
                    kind: "catalog",
                    vendor: hit.detail,
                    entry: hit.id,
                  }),
                focusWorkspace,
              ),
          });
    if (searching)
      for (const hit of commentHits)
        out.push(
          commentEntry(
            hit,
            (open) => run(open, focusWorkspace),
            commentsAnswer,
          ),
        );
    return out;
    // `runOpen`, `handOff` and `run` read only refs and stores: a new closure each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    hosted,
    tabs,
    files,
    recent,
    known,
    catalog.entries,
    hostedDocs,
    commentHits,
    commentsAnswer,
    query,
    searching,
  ]);
}

/**
 * DG-216: a comment thread the server's search found, as "Comment by <name> on <asset>" with its
 * text around the match. It is listed whatever the palette's own filter says (`matched`): the
 * server matched its text and checked that the person may read the thread. Opening it opens the
 * thread: at once when its asset is the one showing, else through the thread's link (DG-207),
 * which opens the asset, the Comments panel and the thread. DG-284: a thread from an older
 * query's answer (`answered` false) is listed only where the palette's own filter finds it.
 */
export function commentEntry(
  hit: CommentSearchHit,
  run: (open: () => void) => void,
  answered = true,
): PaletteRowEntry {
  const where = hit.anchorLabel
    ? `${hit.documentTitle} · ${hit.anchorLabel}`
    : hit.documentTitle;
  return {
    id: `comment:${hit.threadId}`,
    group: "comments",
    title: PALETTE_LABELS.comment(
      hit.author?.displayName || PALETTE_LABELS.commentAuthorUnknown,
      hit.documentTitle,
    ),
    keywords: [hit.snippet],
    matched: answered,
    icon: MessageSquare,
    ...(hit.author
      ? { person: { id: hit.author.id, name: hit.author.displayName } }
      : {}),
    detail: hit.anchorLabel ?? "",
    location: where,
    snippet: hit.snippet,
    open: () => run(() => openCommentThread(hit.documentId, hit.threadId)),
  };
}

/** The thread on its asset: directly when that asset's comments are bound, else by its link. */
export function openCommentThread(documentId: string, threadId: string): void {
  if (comments.store.get().host?.documentId === documentId) {
    comments.openThread(threadId);
    return;
  }
  const hash = withComment(
    toHash({ kind: "doc", path: managedPath(documentId) }),
    threadId,
  );
  if (!flushAuthoring()) return;
  window.location.hash = hash;
}

const NOTHING: ReadonlySet<string> = new Set();

/**
 * DG-284: where the server's search stands for the typed query (the same shared requests the
 * rows come from, so no request of its own): still answering, or failed and how, and the retry
 * that asks both searches again.
 */
function usePaletteSearchStatus(
  enabled: boolean,
  query: string,
): {
  pending: boolean;
  failure: HostedSearchFailure | undefined;
  retry: () => void;
} {
  const all = useHostedSearch(query, enabled);
  const titles = useHostedTitleSearch(query, enabled);
  const failed = all.error ? all : titles.error ? titles : undefined;
  return {
    pending: all.pending || titles.pending,
    failure: failed ? (failed.failure ?? "failed") : undefined,
    retry: () => {
      if (all.error) all.retry();
      if (titles.error) titles.retry();
    },
  };
}

/**
 * A document's row (a local file: its path is its id, detail and location). A hosted one's: its group by kind (a component by kind, DG-298),
 * its folder path, its last edit and the server's evidence when it is a search hit. Its id is the
 * document's id, so a tab, a recent and a hit of the same document are one row; the internal
 * `atlas:managed:` path shows nowhere.
 */
export function documentEntry({
  path,
  title,
  doc,
  folders,
  runOpen,
}: {
  path: string;
  title: string;
  doc: PaletteDocument | undefined;
  folders: readonly ManagedFolder[];
  runOpen: (path: string, mode?: DocMode) => void;
}): PaletteRowEntry {
  const id = managedDocumentId(path) ?? path;
  const kind = doc?.kind;
  const folderId = doc?.folderId;
  const group = documentGroup(
    kind,
    kind !== undefined &&
      typeof folderId === "string" &&
      hostedCollectionKind({ kind, folderId }, folders) === "component",
  );
  return {
    id: `doc:${id}`,
    group,
    title,
    keywords: doc?.matched ?? [],
    matched: doc?.match !== undefined,
    icon: kindListIcon(kind ?? "diagram"),
    // A local file shows its path; a hosted one its folder, never its internal path.
    detail: doc?.detail ?? (isManagedPath(path) ? "" : path),
    location: isManagedPath(path)
      ? folderTrail(folderId, folders).join(" / ")
      : path,
    ...(doc?.updatedAt ? { updatedAt: doc.updatedAt } : {}),
    ...(doc?.match ? { match: doc.match } : {}),
    open: () => runOpen(path),
    ...(group === "catalog" ? {} : { edit: () => runOpen(path, "edit") }),
  };
}
