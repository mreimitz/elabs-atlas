/**
 * DG-585: the menu of a column's header (RS-45 prototype): change the column, sort in the words of
 * its values, filter, group, move, hide, mark "Only for us", delete. The grid library puts entries
 * of its own first (sorting, moving, four ways to size); it has no option to leave them out, so
 * `table-sheet.css` hides them in a menu that holds these. Only an editor has the menu.
 */
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  EyeOff,
  Group,
  ListFilter,
  X,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { COLUMN_MENU_LABELS, TABLE_LABELS, sortWords } from "./labels";
import type { TableColumn } from "./table-client";
import { drawnColumn } from "./table-links";
import {
  filterableColumns,
  groupableColumns,
  type ViewSort,
} from "./table-view-state";

/** One entry, in the shape the grid library takes. */
export interface ColumnMenuEntry {
  readonly id: string;
  readonly label: ReactNode;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export interface ColumnMenuParts {
  readonly column: TableColumn;
  /** The columns as drawn, first to last. */
  readonly shown: readonly string[];
  /** The table's first column holds the rows' names: it is never hidden. */
  readonly first: boolean;
  readonly sort: ViewSort | null;
  readonly group: string | null;
  readonly unsortable: boolean;
  readonly filtersFull: boolean;
  /** Edit column, Add column after and Delete, from the column card. */
  readonly card: readonly ColumnMenuEntry[];
  /** "Only for us", or taking that mark off. */
  readonly internal: ColumnMenuEntry | null;
  readonly onSort?: ((sort: ViewSort | null) => void) | undefined;
  readonly onFilter?: ((column: TableColumn) => void) | undefined;
  readonly onGroup?: ((key: string | null) => void) | undefined;
  /** The drawn columns in a new order. */
  readonly onMove?: ((shown: readonly string[]) => void) | undefined;
  readonly onHide?: ((key: string) => void) | undefined;
}

/** Two neighbours trade places. */
function swapped(shown: readonly string[], at: number, step: -1 | 1) {
  const next = [...shown];
  [next[at], next[at + step]] = [next[at + step]!, next[at]!];
  return next;
}

export function columnMenuEntries(parts: ColumnMenuParts): ColumnMenuEntry[] {
  const { column, shown, sort, group, card, internal } = parts;
  const { onSort, onFilter, onGroup, onMove, onHide } = parts;
  const key = column.key;
  const entry = (
    id: string,
    label: string,
    Icon: LucideIcon,
    onSelect: () => void,
    disabled = false,
  ): ColumnMenuEntry => ({
    id,
    label,
    icon: <Icon aria-hidden />,
    onSelect,
    disabled,
  });
  const sections: ColumnMenuEntry[][] = [
    card.filter((e) => e.id !== "delete-column"),
    [],
    [],
    card.filter((e) => e.id === "delete-column"),
  ];
  const [, look, place] = sections as [
    ColumnMenuEntry[],
    ColumnMenuEntry[],
    ColumnMenuEntry[],
  ];
  if (parts.unsortable)
    look.push(
      entry("cannot-sort", TABLE_LABELS.cannotSort, ArrowUp, () => {}, true),
    );
  else if (onSort) {
    const [up, down] = sortWords(drawnColumn(column).type);
    const now = sort?.key === key ? sort : null;
    look.push(
      entry(
        "sort-up",
        up,
        ArrowUp,
        () => onSort({ key, desc: false }),
        now !== null && !now.desc,
      ),
      entry(
        "sort-down",
        down,
        ArrowDown,
        () => onSort({ key, desc: true }),
        now !== null && now.desc,
      ),
    );
    if (now)
      look.push(
        entry("sort-off", COLUMN_MENU_LABELS.stopSorting, X, () =>
          onSort(null),
        ),
      );
  }
  if (onFilter && filterableColumns([column]).length > 0)
    look.push(
      entry(
        "filter",
        TABLE_LABELS.filter,
        ListFilter,
        () => onFilter(column),
        parts.filtersFull,
      ),
    );
  if (onGroup && groupableColumns([column]).length > 0)
    look.push(
      group === key
        ? entry("group", COLUMN_MENU_LABELS.stopGrouping, Group, () =>
            onGroup(null),
          )
        : entry("group", TABLE_LABELS.group, Group, () => onGroup(key)),
    );
  const at = shown.indexOf(key);
  if (onMove && at >= 0)
    place.push(
      entry(
        "move-left",
        COLUMN_MENU_LABELS.moveLeft,
        ArrowLeft,
        () => onMove(swapped(shown, at, -1)),
        at === 0,
      ),
      entry(
        "move-right",
        COLUMN_MENU_LABELS.moveRight,
        ArrowRight,
        () => onMove(swapped(shown, at, 1)),
        at === shown.length - 1,
      ),
    );
  if (onHide)
    place.push(
      entry(
        "hide",
        COLUMN_MENU_LABELS.hide,
        EyeOff,
        () => onHide(key),
        parts.first || group === key,
      ),
    );
  if (internal) place.push(internal);
  return sections
    .filter((section) => section.length > 0)
    .flatMap((section, n) =>
      section.map((e, i) => ({
        ...e,
        // What table-sheet.css knows these entries, and the line above a section, by.
        icon: (
          <span
            data-column-menu={n > 0 && i === 0 ? "section" : "entry"}
            className="inline-flex"
          >
            {e.icon}
          </span>
        ),
      })),
    );
}
