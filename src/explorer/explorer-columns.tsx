/**
 * DG-153 — the explorer's column view (owner 2026-10-17, macOS Finder's): one column per folder
 * level, from the area root (where the breadcrumb starts) down to the current folder, each
 * listing its folder, so the last column is the current folder's contents. In the Public Catalog
 * folder each catalog folder on the shown path (a vendor, then its folders) adds a column of its
 * contents. Each column scrolls on its own; the row of
 * columns scrolls sideways and shows the newest column as it opens.
 *
 * A click on a folder (or catalog folder) row makes it the current folder, and the columns after it
 * become its contents; a click on a document selects it. A double-click or Enter opens a
 * document (a catalog entry on the Catalog page). Keys are Finder's: Up and Down move in a
 * column, Right goes into the row's folder (its first row), Left back to the parent column;
 * F2, Delete and the menus are the list's. Backspace and Escape stay the browser's.
 *
 * Accessibility: each column is a `listbox` named by its folder and level ("Contents of Diagrams,
 * level 2 of 3"), inside a group named by the whole path. Not a `tree`: the columns sit side by
 * side rather than nested, and a tree's keys (Right expands, Left collapses in place) are not
 * Finder's. Moving between listboxes announces the new column's name, so the path and level are
 * heard as focus moves. The whole view is one tab stop: a roving tabindex across all columns.
 */
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { ChevronRight, Lock } from "lucide-react";
import {
  Badge,
  Button,
  Skeleton,
  StatePanel,
  cn,
} from "@elabs-ai/components-ui";
import { DROP_HIGHLIGHT } from "../managed/folder-drop";
import type { ManagedFolder } from "../managed/guards";
import { managedNavActions, useManagedNav } from "../managed/store";
import { catalogItemHref, useBrowserListing } from "./explorer-catalog";
import {
  ITEM_ATTR,
  ItemIcon,
  ItemSharedMark,
  useCountWhenVisible,
  useItemFacts,
  useItemSharing,
} from "./explorer-item-parts";
import {
  columnFocusId,
  explorerBreadcrumb,
  explorerColumns,
  type CatalogFolderItem,
  type ExplorerColumn,
  type ExplorerItem,
} from "./explorer-items";
import { columnKeyAction, opensColumn } from "./explorer-keys";
import { EXPLORER_LABELS } from "./explorer-labels";
import { explorerActions, selectedIds, useExplorer } from "./explorer-store";
import { batchOffer, itemsOf, selectionClick } from "./explorer-batch";
import { crumbName } from "./explorer-toolbar";
import { useDesignChip } from "./design-names";
import { profilePageOf } from "../managed/profile/profile-folder";
import {
  ItemContextMenu,
  useItemDrag,
  SelectionDragProvider,
  useItemMenuResolver,
} from "./item-context-menu";
import { documentIdOf, ViewCount } from "../stats/view-count";

const COLUMN_ATTR = "data-explorer-column";
/** DG-154: the id prefix of a column section's heading. */
const COLUMN_GROUP_ID = "explorer-column-group-";

/** A row on the path: a muted fill and an inset bar (not colour alone). */
const ROW_PATH =
  "aria-selected:bg-selection-muted aria-selected:shadow-[inset_2px_0_0_var(--foreground)]";
/** The row the keyboard is on (the selection, else the current folder): the stronger fill. */
const ROW_STRONG =
  "aria-selected:bg-selection aria-selected:text-selection-foreground";

export interface ExplorerColumnsProps {
  folder: ManagedFolder;
  known: readonly ManagedFolder[];
  /** The catalog folders from the Public Catalog folder down to the one shown (none: not shown). */
  catalogTrail: readonly CatalogFolderItem[];
  onOpenDocument: (id: string) => void;
  onOpenCatalog: (href: string) => void;
}

export function ExplorerColumns({
  folder,
  known,
  catalogTrail,
  onOpenDocument,
  onOpenCatalog,
}: ExplorerColumnsProps) {
  const selection = useExplorer((s) => s.selection);
  // DG-154: a multi-selection is made in the current folder's column only.
  const multi = useExplorer(selectedIds);
  const personalRootId = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area.root.id : null,
  );
  const menuOf = useItemMenuResolver();
  const columns = explorerColumns(
    explorerBreadcrumb(folder, known),
    catalogTrail.map((step) => step.id),
    selection,
  );
  const focusId = columnFocusId(columns, selection);
  // The column holding the tab stop: the one whose selected row is the strongest; the first
  // column when nothing is chosen yet.
  const tabColumn = Math.max(
    0,
    columns.findIndex((column) => column.selected === focusId),
  );
  const names = columns.map((column, index) =>
    column.catalogPath
      ? (catalogTrail.find((step) => step.id === column.catalogPath)?.name ??
        column.catalogPath)
      : crumbName(column.folder, index, personalRootId),
  );
  const areaRef = useRef<HTMLDivElement>(null);
  // Each column's items, as it last drew them (the keys need the item objects).
  const drawn = useRef<ExplorerItem[][]>([]);
  // Right or Enter went into a folder: that column's first row takes focus once it is listed.
  const [into, setInto] = useState<number | null>(null);

  const columnKey = columns
    .map((column) => `${column.folder.id}:${column.catalogPath ?? ""}`)
    .join("/");
  useEffect(() => {
    drawn.current.length = columns.length;
    // The newest column comes into view (at once, so reduced motion needs nothing more).
    const area = areaRef.current;
    if (area) area.scrollLeft = area.scrollWidth;
  }, [columnKey, columns.length]);

  const row = (index: number, id: string): HTMLElement | null =>
    areaRef.current?.querySelector<HTMLElement>(
      `[${COLUMN_ATTR}="${index}"] [${ITEM_ATTR}="${CSS.escape(id)}"]`,
    ) ?? null;

  /** Whether column `index` lists the current folder (where a multi-selection is made). */
  const current = (index: number) => {
    const column = columns[index];
    return (
      column !== undefined &&
      column.folder.id === folder.id &&
      column.catalogPath === null &&
      catalogTrail.length === 0
    );
  };

  /**
   * DG-154: a Mod-click or Shift-click in the current folder's column changes the
   * multi-selection, a folder there included (it is not entered); anywhere else it is a click.
   */
  const click = (index: number, item: ExplorerItem, event: MouseEvent) => {
    const how = selectionClick(event);
    if (how === "single" || !current(index)) return choose(index, item);
    if (how === "toggle") explorerActions.toggleSelect(item.id);
    else
      explorerActions.rangeSelect(
        item.id,
        (drawn.current[index] ?? []).map((entry) => entry.id),
      );
  };

  /** What a click on a row does: a folder or catalog folder becomes current, a document is selected. */
  const choose = (index: number, item: ExplorerItem) => {
    const column = columns[index];
    if (!column) return;
    if (item.kind === "folder" && opensColumn(item)) {
      explorerActions.setFolder(item.id);
      explorerActions.select(null);
    } else if (item.kind === "catalog-folder") {
      explorerActions.setFolder(column.folder.id);
      explorerActions.enterCatalog(item.id);
    } else if (item.kind === "document" || item.kind === "folder") {
      // DG-315: a project, or a product without sub-products, is one item, selected as a
      // document is.
      explorerActions.setFolder(column.folder.id);
      explorerActions.select(item.id);
    } else explorerActions.select(item.id);
  };

  /**
   * Enter or a double-click: into a folder (its first row), else open the item. A project or
   * product folder opens its page (DG-260, DG-256); a click shows a product's sub-products in
   * the next column, or selects it when it has none, and selects a project (DG-315).
   */
  const activate = (index: number, item: ExplorerItem) => {
    const page = item.kind === "folder" ? profilePageOf(item.folder) : null;
    if (page) onOpenDocument(page);
    else if (opensColumn(item)) {
      choose(index, item);
      setInto(index + 1);
    } else if (item.kind === "document") onOpenDocument(item.id);
    else if (item.kind === "catalog-entry")
      onOpenCatalog(catalogItemHref(item));
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const element = target.closest<HTMLElement>(`[${ITEM_ATTR}]`);
    const columnElement = element?.closest<HTMLElement>(`[${COLUMN_ATTR}]`);
    if (!element || !columnElement) return;
    const index = Number(columnElement.getAttribute(COLUMN_ATTR));
    const items = drawn.current[index] ?? [];
    const at = items.findIndex(
      (item) => item.id === element.getAttribute(ITEM_ATTR),
    );
    const action = columnKeyAction(event, { items, index: at, column: index });
    if (!action) return;
    if (action.kind === "rename" || action.kind === "trash") {
      const entry = menuOf(action.item).entries.find(
        (e) => e.id === (action.kind === "rename" ? "rename" : "delete"),
      );
      if (!entry) return;
      event.preventDefault();
      entry.run(element);
      return;
    }
    event.preventDefault();
    if (action.kind === "move") {
      const item = items[action.index];
      if (!item) return;
      choose(index, item);
      row(index, item.id)?.focus();
    } else if (action.kind === "into") activate(index, action.item);
    else if (action.kind === "open") activate(index, action.item);
    else {
      // Left: the parent column's row on the path.
      const id = columns[index - 1]?.selected;
      const item = drawn.current[index - 1]?.find((i) => i.id === id);
      if (!item) return;
      choose(index - 1, item);
      row(index - 1, item.id)?.focus();
    }
  };

  // DG-154: a drag that starts on a selected item carries the whole selection, when all may move.
  const selectionDrag = (id: string) => {
    if (!multi?.includes(id)) return null;
    const shown = drawn.current[columns.findIndex((_, i) => current(i))] ?? [];
    return batchOffer(itemsOf(shown, multi), (item, entry) =>
      menuOf(item).entries.some((e) => e.id === entry),
    ).move;
  };
  return (
    <SelectionDragProvider value={selectionDrag}>
      <div
        ref={areaRef}
        role="group"
        aria-label={EXPLORER_LABELS.columnsPath(names)}
        data-slot="explorer-columns"
        className="flex min-h-0 flex-1 overflow-x-auto"
        onKeyDown={keyDown}
      >
        {columns.map((column, index) => (
          <Column
            key={`${column.folder.id}:${column.catalogPath ?? ""}`}
            column={column}
            index={index}
            label={EXPLORER_LABELS.column(
              names[index] ?? column.folder.name,
              index + 1,
              columns.length,
            )}
            known={known}
            focusId={focusId}
            holdsTabStop={index === tabColumn}
            takeFocus={into === index}
            onTookFocus={() => setInto(null)}
            onDraw={(items) => {
              drawn.current[index] = items;
            }}
            multi={current(index) ? multi : null}
            onChoose={(item) => choose(index, item)}
            onClick={(item, event) => click(index, item, event)}
            onActivate={(item) => activate(index, item)}
          />
        ))}
      </div>
    </SelectionDragProvider>
  );
}

function Column({
  column,
  index,
  label,
  known,
  focusId,
  holdsTabStop,
  takeFocus,
  onTookFocus,
  onDraw,
  multi,
  onChoose,
  onClick,
  onActivate,
}: {
  column: ExplorerColumn;
  index: number;
  label: string;
  known: readonly ManagedFolder[];
  focusId: string | null;
  holdsTabStop: boolean;
  takeFocus: boolean;
  onTookFocus: () => void;
  onDraw: (items: ExplorerItem[]) => void;
  /** DG-154: the multi-selection, in the current folder's column. */
  multi: readonly string[] | null;
  onChoose: (item: ExplorerItem) => void;
  onClick: (item: ExplorerItem, event: MouseEvent) => void;
  onActivate: (item: ExplorerItem) => void;
}) {
  const { folder, catalogPath } = column;
  const listing = useBrowserListing(folder, known, catalogPath);
  const { items, loading, failed } = listing;
  const docs = useManagedNav((s) => s.documents[folder.id]);
  const ref = useRef<HTMLDivElement>(null);

  // The current folder's documents load with the explorer; a parent column's load here.
  useEffect(() => {
    if (!catalogPath && !docs) void managedNavActions.loadDocuments(folder.id);
  }, [folder.id, catalogPath, docs]);

  // In the order drawn: by section when grouped (DG-154), so the keys follow the rows.
  const sections = listing.groups ?? [{ key: null, label: null, items }];
  useEffect(() => onDraw(sections.flatMap((section) => section.items)));

  useEffect(() => {
    if (!takeFocus || (items.length === 0 && loading)) return;
    onTookFocus();
    const first = items[0];
    if (!first) return;
    onChoose(first);
    ref.current
      ?.querySelector<HTMLElement>(`[${ITEM_ATTR}="${CSS.escape(first.id)}"]`)
      ?.focus();
  }, [takeFocus, items, loading, onChoose, onTookFocus]);

  const tabbable = holdsTabStop
    ? ((items.find((item) => item.id === focusId) ?? items[0])?.id ?? null)
    : null;
  const retry = listing.retry ? (
    <Button
      variant="outline"
      size="sm"
      onClick={() => managedNavActions.retryDocuments(folder.id)}
    >
      {EXPLORER_LABELS.retry}
    </Button>
  ) : undefined;

  let body: ReactNode;
  if (items.length > 0)
    body = (
      <div
        role="listbox"
        aria-label={label}
        aria-multiselectable={multi ? true : undefined}
        className="flex flex-col gap-px"
      >
        {sections.map((section, sectionIndex) => {
          const rows = section.items.map((item) => (
            <ColumnRow
              key={item.id}
              item={item}
              selected={
                multi ? multi.includes(item.id) : item.id === column.selected
              }
              strong={holdsTabStop && item.id === focusId}
              tabbable={item.id === tabbable}
              onChoose={() => onChoose(item)}
              onClick={(event) => onClick(item, event)}
              onActivate={() => onActivate(item)}
            />
          ));
          if (section.label === null) return <Fragment key="">{rows}</Fragment>;
          // DG-154: a section of the person's grouping, named for screen readers by its heading.
          // An owner's name may hold spaces, so the id counts sections instead.
          const headingId = `${COLUMN_GROUP_ID}${index}-${sectionIndex}`;
          return (
            <div
              key={section.key}
              role="group"
              aria-labelledby={headingId}
              data-explorer-group={`by:${section.key}`}
              className="flex flex-col gap-px"
            >
              <div
                id={headingId}
                role="presentation"
                className="px-2 pt-2 pb-1 text-meta font-medium text-muted-foreground"
              >
                {section.label}
              </div>
              {rows}
            </div>
          );
        })}
      </div>
    );
  else if (loading)
    // Hidden from screen readers: the browser's live region says the folder is loading.
    body = (
      <div
        role="group"
        aria-label={label}
        aria-busy="true"
        className="flex flex-col gap-1"
      >
        {Array.from({ length: 4 }, (_, row) => (
          <Skeleton key={row} aria-hidden="true" className="h-7 w-full" />
        ))}
      </div>
    );
  else
    body = (
      <div role="group" aria-label={label}>
        {failed ? (
          <StatePanel
            kind="error"
            size="sm"
            title={listing.error ?? undefined}
            actions={retry}
          />
        ) : (
          <StatePanel kind="empty" size="sm" title={EXPLORER_LABELS.empty} />
        )}
      </div>
    );

  return (
    <div
      ref={ref}
      {...{ [COLUMN_ATTR]: index }}
      data-slot="explorer-column"
      className="flex w-60 shrink-0 flex-col gap-2 overflow-y-auto border-e border-border p-1"
    >
      {body}
      {items.length > 0 && failed && retry ? (
        <StatePanel
          kind="error"
          size="sm"
          title={listing.error ?? undefined}
          actions={retry}
        />
      ) : null}
      {listing.capped && !failed ? (
        // DG-154: as the browser's, past the folder's cap of fully loaded pages.
        <div
          data-slot="explorer-capped"
          className="flex flex-col items-center gap-2 px-2"
        >
          <p className="text-meta text-muted-foreground">
            {EXPLORER_LABELS.capped(listing.loadedDocuments ?? 0)}
          </p>
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={() =>
              void managedNavActions.loadDocuments(folder.id, true)
            }
          >
            {loading ? EXPLORER_LABELS.loading : EXPLORER_LABELS.moreDocuments}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ColumnRow({
  item,
  selected,
  strong,
  tabbable,
  onChoose,
  onClick,
  onActivate,
}: {
  item: ExplorerItem;
  selected: boolean;
  strong: boolean;
  tabbable: boolean;
  onChoose: () => void;
  onClick: (event: MouseEvent) => void;
  onActivate: () => void;
}) {
  const facts = useItemFacts(item);
  const sharing = useItemSharing(item);
  const designChip = useDesignChip(item);
  // A folder row in view loads its contents as a card or list row does, so the detail panel
  // and the next column have them at hand (the row itself shows no count).
  const countRef = useCountWhenVisible<HTMLDivElement>(item);
  const { dragProps, dropping, dropProps } = useItemDrag(item);
  return (
    <ItemContextMenu item={item}>
      <div
        ref={countRef}
        role="option"
        {...{ [ITEM_ATTR]: item.id }}
        data-explorer-kind={item.kind}
        aria-selected={selected}
        tabIndex={tabbable ? 0 : -1}
        className={cn(
          "flex min-w-0 cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 outline-none transition-colors motion-reduce:transition-none hover:bg-selection-muted focus-ring-inset",
          ROW_PATH,
          strong && ROW_STRONG,
          dropping && DROP_HIGHLIGHT,
        )}
        onClick={onClick}
        onDoubleClick={onActivate}
        // A right-click chooses the row first, as a click does; its menu then selects it.
        onContextMenu={onChoose}
        {...dragProps}
        {...dropProps}
      >
        <ItemIcon item={item} />
        <span className="min-w-0 flex-1 truncate" title={facts.name}>
          <span className="sr-only">{`${facts.kind}, `}</span>
          {facts.name}
        </span>
        {designChip ? (
          <Badge variant="secondary" data-design-chip="">
            {designChip}
          </Badge>
        ) : null}
        <span className="shrink-0 text-xs text-muted-foreground">
          <ViewCount documentId={documentIdOf(item)} />
        </span>
        {facts.restricted && !sharing.personal ? (
          <Lock
            aria-label={EXPLORER_LABELS.restricted}
            className="size-3.5 shrink-0"
          />
        ) : null}
        <ItemSharedMark item={item} mark={sharing.mark} />
        {opensColumn(item) ? (
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
        ) : null}
      </div>
    </ItemContextMenu>
  );
}
