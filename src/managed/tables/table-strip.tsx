/**
 * DG-587: the tables of one workbook or document as tabs under the table, as a spreadsheet shows
 * its sheets. The first tab is the page of how they connect. Only the shown table's tab carries
 * its menu button; every tab opens the same menu with a right-click, Shift+F10 or the Menu key.
 * Arrow keys move along the tabs, Enter or Space opens one, F2 or a double-click renames.
 */
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
  TooltipProvider,
  cn,
} from "@elabs-ai/components-ui";
import {
  ChevronUp,
  CornerUpRight,
  FileSpreadsheet,
  Pencil,
  Plus,
  Table2,
  Trash2,
  Waypoints,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { openMenuFromKeys } from "../menu-entries";
import { WORKBOOK_LABELS as L } from "./labels";

const MAX_TITLE = 512;

export interface StripTable {
  readonly id: string;
  readonly title: string;
}
export interface StripEditing {
  readonly onRename: (id: string, title: string) => void;
  readonly onStandAlone: (id: string) => void;
  readonly onTrash: (id: string) => void;
  /** Why no table can go to the Trash, or null. */
  readonly keep: string | null;
  readonly onAddBlank: () => Promise<void> | void;
  /** Opens the Create window; left out where it cannot. */
  readonly onAddFrom?: () => void;
}
export interface TableStripProps {
  readonly owner: string;
  readonly tables: readonly StripTable[];
  /** The shown table's id, or "map". */
  readonly shown: string;
  readonly onShow: (id: string) => void;
  readonly editing: StripEditing | null;
  /** What the strip does as it appears: takes the focus, or opens the shown tab's name. */
  readonly arrival?: { readonly rename: boolean } | null;
}

type MenuItem = ComponentType<{
  disabled?: boolean;
  onSelect?: () => void;
  children?: ReactNode;
}>;

export function TableStrip({
  owner,
  tables,
  shown,
  onShow,
  editing,
  arrival = null,
}: TableStripProps) {
  const box = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // A new table is named as its page opens, once it is known that the person may.
  const [toName, setToName] = useState(arrival?.rename ? shown : null);
  if (toName !== null && editing) {
    setToName(null);
    setRenaming(toName);
  }
  const [reached, setReached] = useState(shown);
  const refocus = useRef<string | null>(
    arrival && !arrival.rename ? shown : null,
  );
  // An open menu holds the focus: a name field opens once it has closed.
  const afterMenu = useRef<(() => void) | null>(null);
  const closeAutoFocus = (event: Event) => {
    const then = afterMenu.current;
    afterMenu.current = null;
    if (!then) return;
    event.preventDefault();
    then();
  };
  const tabOf = (id: string) =>
    box.current?.querySelector<HTMLElement>(
      `[role="tab"][data-tab="${CSS.escape(id)}"]`,
    ) ?? null;
  useEffect(() => setReached(shown), [shown]);
  useEffect(() => {
    tabOf(shown)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [shown, tables.length]);
  useLayoutEffect(() => {
    const id = refocus.current;
    if (id === null || renaming !== null) return;
    refocus.current = null;
    tabOf(id)?.focus({ preventScroll: true });
  });

  const ids = ["map", ...tables.map(({ id }) => id)];
  const focusable = ids.includes(reached) ? reached : shown;
  const startRename = (id: string) => {
    if (editing) setRenaming(id);
  };
  const endRename = (table: StripTable, name: string | null) => {
    setRenaming(null);
    refocus.current = table.id;
    if (name !== null) editing?.onRename(table.id, name);
  };
  const keys = (event: KeyboardEvent<HTMLElement>, id: string) => {
    if (id !== "map" && editing) openMenuFromKeys(event);
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const at = ids.indexOf(id);
    const next =
      event.key === "ArrowRight"
        ? ids[(at + 1) % ids.length]
        : event.key === "ArrowLeft"
          ? ids[(at + ids.length - 1) % ids.length]
          : event.key === "Home"
            ? ids[0]
            : event.key === "End"
              ? ids[ids.length - 1]
              : undefined;
    if (next !== undefined) {
      event.preventDefault();
      setReached(next);
      tabOf(next)?.focus();
    } else if (
      editing &&
      id !== "map" &&
      (event.key === "F2" || (event.key === "Enter" && id === shown))
    ) {
      event.preventDefault();
      startRename(id);
    }
  };
  const entries = (table: StripTable, Item: MenuItem) => (
    <>
      <Item
        onSelect={() => {
          afterMenu.current = () => startRename(table.id);
        }}
      >
        <Pencil aria-hidden />
        {L.rename}
      </Item>
      <Item onSelect={() => editing?.onStandAlone(table.id)}>
        <CornerUpRight aria-hidden />
        {L.standAlone}
      </Item>
      <Item
        disabled={editing?.keep != null}
        onSelect={() => editing?.onTrash(table.id)}
      >
        <Trash2 aria-hidden />
        <span className="flex flex-col">
          <span>{L.toTrash}</span>
          {editing?.keep == null ? null : (
            <span className="text-caption">{editing.keep}</span>
          )}
        </span>
      </Item>
    </>
  );

  const tab = (table: StripTable) => {
    const on = table.id === shown;
    if (renaming === table.id)
      return (
        <NameField
          key={table.id}
          title={table.title}
          onDone={(name) => endRename(table, name)}
        />
      );
    const button = (
      <div
        role="presentation"
        data-slot="table-strip-tab"
        data-on={on || undefined}
        className={cn(
          "flex shrink-0 items-center",
          on && "bg-card shadow-[inset_0_2px_var(--primary-text)]",
        )}
      >
        <button
          type="button"
          role="tab"
          aria-selected={on}
          data-tab={table.id}
          tabIndex={focusable === table.id ? 0 : -1}
          title={table.title}
          className={cn(
            "h-full max-w-60 truncate px-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            on && "font-semibold text-foreground",
            on && editing && "pe-1",
          )}
          onClick={() => {
            if (!on) onShow(table.id);
          }}
          onDoubleClick={() => startRename(table.id)}
          onKeyDown={(event) => keys(event, table.id)}
        >
          {table.title}
        </button>
        {on && editing ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={L.actionsFor(table.title)}
                className="me-1.5 grid size-6 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronUp aria-hidden className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="top"
              align="start"
              onCloseAutoFocus={closeAutoFocus}
            >
              {entries(table, DropdownMenuItem as MenuItem)}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    );
    // The same around it for a reader: a tab must not be built anew, and lose the focus, once it
    // is known that the person may edit.
    return (
      <ContextMenu key={table.id}>
        <ContextMenuTrigger asChild disabled={!editing}>
          {button}
        </ContextMenuTrigger>
        {editing ? (
          <ContextMenuContent onCloseAutoFocus={closeAutoFocus}>
            {entries(table, ContextMenuItem as MenuItem)}
          </ContextMenuContent>
        ) : null}
      </ContextMenu>
    );
  };

  return (
    <TooltipProvider>
      <div
        ref={box}
        data-slot="table-strip"
        className="flex h-[37px] shrink-0 items-stretch overflow-x-auto border-t bg-background px-1.5 text-[13px] [scrollbar-width:none]"
      >
        <div
          role="tablist"
          aria-label={L.tablesOf(owner)}
          className="flex items-stretch"
        >
          <button
            type="button"
            role="tab"
            aria-selected={shown === "map"}
            aria-label={L.map}
            title={L.map}
            data-tab="map"
            tabIndex={focusable === "map" ? 0 : -1}
            className={cn(
              "grid w-9 shrink-0 place-items-center text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              shown === "map" &&
                "bg-card text-foreground shadow-[inset_0_2px_var(--primary-text)]",
            )}
            onClick={() => {
              if (shown !== "map") onShow("map");
            }}
            onKeyDown={(event) => keys(event, "map")}
          >
            <Waypoints aria-hidden className="size-4" />
          </button>
          {tables.map(tab)}
        </div>
        {editing ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                label={L.addTable}
                icon={<Plus />}
                variant="ghost"
                type="button"
                data-slot="table-strip-add"
                className="size-8 shrink-0 self-center"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="top"
              align="start"
              onCloseAutoFocus={closeAutoFocus}
            >
              <DropdownMenuItem onSelect={() => void editing.onAddBlank()}>
                <Table2 aria-hidden />
                {L.blankTable}
              </DropdownMenuItem>
              {editing.onAddFrom ? (
                <DropdownMenuItem onSelect={editing.onAddFrom}>
                  <FileSpreadsheet aria-hidden />
                  {L.fromTemplate}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </TooltipProvider>
  );
}

/** Enter or leaving it saves; Escape keeps the name. */
function NameField({
  title,
  onDone,
}: {
  readonly title: string;
  readonly onDone: (name: string | null) => void;
}) {
  const ended = useRef(false);
  const end = (name: string | null) => {
    if (ended.current) return;
    ended.current = true;
    onDone(name);
  };
  return (
    <Input
      autoFocus
      defaultValue={title}
      maxLength={MAX_TITLE}
      aria-label={L.tableName}
      data-slot="table-strip-name"
      className="mx-1 h-7 w-44 self-center"
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => end(event.currentTarget.value)}
      onKeyDown={(event) => {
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
