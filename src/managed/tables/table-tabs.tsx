/**
 * DG-585: the table's views as tabs. A tab changes which view the page shows. For an editor (not on
 * a phone) the views are changed here too (Views slice, V4 to V8):
 *
 * - "New view", a bare icon button after the tabs, opens a menu: Table, Board (unavailable, with
 *   the reason, when the table has no choice or person column, and both at 50 views), then
 *   "Rename this view" and "Delete this view" for the selected view.
 * - A tab's own menu (right-click, Shift+F10, the Menu key) has the same "Rename this view" and
 *   "Delete this view".
 * - Double-click, F2 or Enter on a tab opens its name field: Enter or leaving it saves, Escape
 *   keeps the name. A new view opens its name field at once.
 * - The last view cannot be deleted.
 *
 * The page saves each change (`useViewActions`, `table-view-save.ts`).
 */
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@elabs-ai/components-ui";
import { Pencil, Plus, SquareKanban, Table2, Trash2 } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { openMenuFromKeys } from "../menu-entries";
import type { TableViewTab } from "./table-client";
import { TABLE_LABELS, VIEW_LABELS } from "./labels";
import { MAX_VIEW_NAME } from "./table-view-save";

export interface TableViewEditing {
  /** Why a new table or board cannot be made, or null when it can (V4, V8). */
  readonly refusal: (kind: "grid" | "board") => string | null;
  /** V5: makes the view; resolves with its id (null when refused). */
  readonly onAdd: (kind: "grid" | "board") => Promise<string | null>;
  /** V6: resolves when the save is over. */
  readonly onRename: (view: TableViewTab, name: string) => Promise<unknown>;
  /** V7: resolves when the save is over. */
  readonly onDelete: (view: TableViewTab) => Promise<unknown> | void;
}

export interface TableTabsProps {
  readonly views: readonly TableViewTab[];
  readonly selected: string;
  readonly onSelect: (id: string) => void;
  /** An editor's changes to the views; absent for a reader and on a phone. */
  readonly editing?: TableViewEditing | null;
}

export function TableTabs({
  views,
  selected,
  onSelect,
  editing = null,
}: TableTabsProps) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // After a name is saved or kept, the focus goes back to its tab.
  const refocus = useRef<string | null>(null);
  // A view deleted from a tab's menu took the menu's own focus target with it: once its tab is
  // gone (or the delete is over and it stayed), the focus goes to the selected tab, else the first.
  const deleting = useRef<{ id: string; over: boolean } | null>(null);
  const [, setDeleteOver] = useState(0);
  // An open menu holds the focus inside itself, so what a menu's choice does with the focus waits
  // until the menu has closed: Rename opens the name field then (and the menu must not take the
  // focus back from it), and a Delete that is over before the menu closes moves the focus then.
  const afterMenu = useRef<(() => void) | null>(null);
  const menuClosed = useRef<(() => void) | null>(null);
  const closeAutoFocus = (event: Event) => {
    const closed = menuClosed.current;
    menuClosed.current = null;
    closed?.();
    const then = afterMenu.current;
    if (!then) return;
    afterMenu.current = null;
    event.preventDefault();
    then();
  };
  useLayoutEffect(() => {
    const box = list.current;
    const tabOf = (id: string) =>
      box?.querySelector<HTMLElement>(`[data-view-tab="${CSS.escape(id)}"]`) ??
      null;
    const gone = deleting.current;
    if (gone !== null && (gone.over || tabOf(gone.id) === null)) {
      deleting.current = null;
      const target =
        tabOf(gone.id) ??
        tabOf(selected) ??
        box?.querySelector<HTMLElement>("[data-view-tab]") ??
        null;
      target?.focus();
      return;
    }
    const id = refocus.current;
    if (id === null || renaming !== null) return;
    const tab = tabOf(id);
    if (tab) {
      refocus.current = null;
      tab.focus();
    }
  });
  if (views.length === 0) return null;
  const current = views.find((v) => v.id === selected) ?? views[0];
  const lastOne = views.length <= 1;

  const endRename = (view: TableViewTab, name: string | null) => {
    setRenaming(null);
    refocus.current = view.id;
    if (editing && name !== null && name.trim() !== view.name)
      void editing.onRename(view, name);
  };
  const add = (kind: "grid" | "board") => {
    if (!editing) return;
    // The menu gives the focus back to New view as it closes: the new view's name field opens
    // once the view is saved and the menu has closed, whichever comes last, or a save quicker
    // than the menu's closing loses the field its focus and it closes at once.
    const closed = new Promise<void>((resolve) => {
      menuClosed.current = resolve;
    });
    void Promise.all([editing.onAdd(kind), closed]).then(([id]) => {
      if (id === null) return;
      onSelect(id);
      setRenaming(id);
    });
  };
  const renameFromMenu = (id: string) => {
    afterMenu.current = () => setRenaming(id);
  };
  const removeFromMenu = (view: TableViewTab) => {
    if (!editing) return;
    // The menu gives the focus back to the tab while the delete saves; the layout effect moves it
    // on once the tab is gone.
    deleting.current = { id: view.id, over: false };
    const closed = new Promise<void>((resolve) => {
      menuClosed.current = resolve;
    });
    const saved = Promise.resolve(editing.onDelete(view)).then(
      () => {},
      () => {},
    );
    void Promise.all([saved, closed]).then(() => {
      if (deleting.current?.id !== view.id) return;
      deleting.current = { id: view.id, over: true };
      setDeleteOver((n) => n + 1);
    });
  };
  const tabKeys = (event: KeyboardEvent<HTMLElement>, view: TableViewTab) => {
    openMenuFromKeys(event);
    if (event.defaultPrevented || !editing) return;
    if (
      event.key === "F2" ||
      (event.key === "Enter" && !event.altKey && !event.ctrlKey)
    ) {
      event.preventDefault();
      setRenaming(view.id);
    }
  };

  const tab = (view: TableViewTab) => {
    if (editing && renaming === view.id)
      return <NameField key={view.id} view={view} onDone={endRename} />;
    const trigger = (
      <TabsTrigger
        key={view.id}
        value={view.id}
        data-view-tab={view.id}
        onDoubleClick={editing ? () => setRenaming(view.id) : undefined}
        onKeyDown={editing ? (event) => tabKeys(event, view) : undefined}
      >
        {view.kind === "board" ? (
          <SquareKanban aria-hidden className="me-1.5 size-4 shrink-0" />
        ) : (
          <Table2 aria-hidden className="me-1.5 size-4 shrink-0" />
        )}
        {view.name}
      </TabsTrigger>
    );
    if (!editing) return trigger;
    return (
      <ContextMenu key={view.id}>
        <ContextMenuTrigger asChild>
          <span data-slot="table-tab" className="inline-flex">
            {trigger}
          </span>
        </ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={closeAutoFocus}>
          <ContextMenuItem onSelect={() => renameFromMenu(view.id)}>
            <Pencil aria-hidden />
            {VIEW_LABELS.renameView}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={lastOne}
            onSelect={() => removeFromMenu(view)}
          >
            <Trash2 aria-hidden />
            <Reasoned reason={lastOne ? VIEW_LABELS.lastView : null}>
              {VIEW_LABELS.deleteView}
            </Reasoned>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  };

  const tableRefusal = editing?.refusal("grid") ?? null;
  const boardRefusal = editing?.refusal("board") ?? null;
  return (
    <div
      ref={list}
      data-slot="table-views"
      className="inline-flex min-w-0 items-center gap-1"
    >
      <Tabs value={selected} onValueChange={onSelect} data-slot="table-tabs">
        <TabsList aria-label={TABLE_LABELS.viewsLabel}>
          {views.map(tab)}
        </TabsList>
      </Tabs>
      {editing && current ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              label={VIEW_LABELS.newView}
              icon={<Plus />}
              variant="ghost"
              type="button"
              data-slot="table-new-view"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" onCloseAutoFocus={closeAutoFocus}>
            <DropdownMenuItem
              disabled={tableRefusal !== null}
              onSelect={() => add("grid")}
            >
              <Table2 aria-hidden />
              <Reasoned reason={tableRefusal}>{VIEW_LABELS.table}</Reasoned>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={boardRefusal !== null}
              onSelect={() => add("board")}
            >
              <SquareKanban aria-hidden />
              <Reasoned reason={boardRefusal}>{VIEW_LABELS.board}</Reasoned>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => renameFromMenu(current.id)}>
              <Pencil aria-hidden />
              {VIEW_LABELS.renameView}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={lastOne}
              onSelect={() => removeFromMenu(current)}
            >
              <Trash2 aria-hidden />
              <Reasoned reason={lastOne ? VIEW_LABELS.lastView : null}>
                {VIEW_LABELS.deleteView}
              </Reasoned>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

/** A menu entry's words, with the reason under them when it cannot be chosen. */
function Reasoned({
  reason,
  children,
}: {
  readonly reason: string | null;
  readonly children: ReactNode;
}) {
  if (reason === null) return <>{children}</>;
  return (
    <span className="flex flex-col">
      <span>{children}</span>
      <span data-slot="table-view-reason" className="text-caption">
        {reason}
      </span>
    </span>
  );
}

/** V6: the tab's name field. Enter or leaving it saves; Escape keeps the name. */
function NameField({
  view,
  onDone,
}: {
  readonly view: TableViewTab;
  readonly onDone: (view: TableViewTab, name: string | null) => void;
}) {
  const ended = useRef(false);
  const end = (name: string | null) => {
    if (ended.current) return;
    ended.current = true;
    onDone(view, name);
  };
  return (
    <Input
      autoFocus
      defaultValue={view.name}
      maxLength={MAX_VIEW_NAME}
      aria-label={VIEW_LABELS.viewName}
      data-slot="table-view-name"
      className="h-8 w-40"
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => end(event.currentTarget.value)}
      onKeyDown={(event) => {
        // The tabs' own keys (arrows, Home, End) stay in the field.
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          end(event.currentTarget.value);
        } else if (event.key === "Escape") {
          event.preventDefault();
          end(null);
        }
      }}
    />
  );
}
