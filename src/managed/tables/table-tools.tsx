/**
 * DG-585: the tools of the table page, in the bar's order: Find, a slot for colour (DG-586),
 * Filter, Sort, Group (only when the table has a column to group by), Show columns, Row height. Each
 * is a bare icon button with a tooltip; a tool that is on shows its state beside it as chips. The
 * state is the person's own and read-only people have every tool (they change what they see only).
 * The state itself and its rules are in table-view-state.ts.
 *
 * On a board (V11) Group reads "Board columns": it offers the choice and person columns only, and a
 * board always has one, so the chip has no remove and choosing the current column keeps it.
 */
import {
  Button,
  IconButton,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
} from "@elabs-ai/components-ui";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Columns3,
  Group,
  ListFilter,
  Rows3,
  RotateCcw,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  ROW_HEIGHT_CHOICES,
  TABLE_LABELS,
  VIEW_LABELS,
  foundInFirstRows,
  groupChipLabel,
  GROUPED_COLUMN_REASON,
  hiddenChipLabel,
} from "./labels";
import type { TableColumn } from "./table-client";
import { TableFilterMenu } from "./table-filter-menu";
import type { FilterPeople } from "./table-filter-person";
import {
  boardColumns,
  boardGroupFor,
  filterChipText,
  groupableColumns,
  isDirty,
  type ViewAction,
  type ViewState,
} from "./table-view-state";

type ToolName = "filter" | "sort" | "group" | "columns" | "height";

export interface TableToolsProps {
  readonly columns: readonly TableColumn[];
  readonly state: ViewState;
  /** The saved view's state: what "Back to the saved view" restores. */
  readonly saved: ViewState;
  readonly dispatch: (action: ViewAction) => void;
  /** Columns the server said it cannot sort by (an absent list means none). */
  readonly unsortable?: readonly string[];
  readonly find: string;
  readonly onFind: (text: string) => void;
  /** How many rows are loaded, and whether more pages wait: Find only sees the loaded ones. */
  readonly loaded: number;
  readonly hasMore: boolean;
  readonly onLoadMore: () => void;
  /** DG-586 puts "Colour rows that need it" here. */
  readonly colourSlot?: ReactNode;
  /** Row height is offered in a grid view on a screen that is not narrow (as the prototype). */
  readonly showRowHeight?: boolean;
  /**
   * DG-585 (L27): where a row the person worked in went when they left it ("Moved out of …"),
   * with Show, which drops the person's conditions and Find, so the row shows again.
   */
  readonly movedOut?: {
    readonly text: string;
    readonly onShow: () => void;
  } | null;
  /**
   * DG-585 (V1): "Save for everyone" (gray plate), offered to an editor (not on a phone) while the look differs
   * from the saved view in filter, sort, group or hidden columns; row height alone never offers it.
   */
  readonly onSaveForEveryone?: (() => void) | null;
  /** V11: the view is a board; Group picks its lanes' column. */
  readonly board?: boolean;
  /** The people a person condition picks from, and the names its chip shows. */
  readonly people?: FilterPeople;
}

function Chip({
  children,
  onOpen,
  title,
  remove,
  onRemove,
}: {
  readonly children: ReactNode;
  readonly onOpen: () => void;
  readonly title?: string;
  readonly remove?: string;
  readonly onRemove?: () => void;
}) {
  return (
    <span data-slot="table-chip" className="inline-flex items-center gap-0.5">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        title={title}
        onClick={onOpen}
      >
        {children}
      </Button>
      {remove && onRemove ? (
        <IconButton
          label={remove}
          variant="ghost"
          size="icon-sm"
          icon={<X />}
          onClick={onRemove}
        />
      ) : null}
    </span>
  );
}

function Option({
  icon: Icon,
  children,
  on,
  disabled,
  title,
  onClick,
  trailing,
}: {
  readonly icon?: LucideIcon;
  readonly children: ReactNode;
  readonly on?: boolean;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly onClick: () => void;
  readonly trailing?: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="w-full justify-start"
      data-on={on ? "true" : undefined}
      aria-pressed={on === undefined ? undefined : on}
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      {Icon ? <Icon aria-hidden /> : null}
      {children}
      {trailing ? <span className="ms-auto">{trailing}</span> : null}
    </Button>
  );
}

export function TableTools({
  columns,
  state,
  saved,
  dispatch,
  unsortable = [],
  find,
  onFind,
  loaded,
  hasMore,
  onLoadMore,
  colourSlot,
  showRowHeight = true,
  movedOut = null,
  onSaveForEveryone = null,
  board = false,
  people,
}: TableToolsProps) {
  const [open, setOpen] = useState<ToolName | null>(null);
  const [finding, setFinding] = useState(find !== "");
  const groupable = board ? boardColumns(columns) : groupableColumns(columns);
  const group = board ? boardGroupFor(state.group, columns) : state.group;
  const labelOf = (key: string) => columns.find((c) => c.key === key)?.label;
  const words = {
    yes: TABLE_LABELS.yes,
    no: TABLE_LABELS.no,
    unknownPerson: TABLE_LABELS.unknownPerson,
    me: TABLE_LABELS.meInChip,
  };
  const tool = (
    name: ToolName,
    label: string,
    icon: ReactNode,
    content: ReactNode,
    chips: ReactNode,
    wide = false,
  ) => (
    <span
      key={name}
      data-slot={`table-tool-${name}`}
      className="inline-flex flex-wrap items-center gap-1"
    >
      <Popover
        open={open === name}
        onOpenChange={(next) => setOpen(next ? name : null)}
      >
        <PopoverTrigger asChild>
          <IconButton label={label} icon={icon} variant="ghost" type="button" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className={wide ? "w-[28rem] max-w-[92vw] p-2" : "w-60 p-1"}
        >
          {content}
        </PopoverContent>
      </Popover>
      {chips}
    </span>
  );
  const close = () => setOpen(null);

  const filterChips = state.filters.map((filter, index) => {
    const text = filterChipText(filter, columns, words, people?.nameOf);
    return text === null ? null : (
      <Chip
        key={`${filter.key}-${index}`}
        onOpen={() => setOpen("filter")}
        remove={TABLE_LABELS.removeFilter}
        onRemove={() => dispatch({ type: "removeFilter", index })}
      >
        {text}
      </Chip>
    );
  });
  const sortLabel = state.sort ? labelOf(state.sort.key) : undefined;
  const sortChip =
    state.sort && sortLabel ? (
      <Chip
        title={TABLE_LABELS.turnAround}
        onOpen={() => dispatch({ type: "turnSort" })}
        remove={TABLE_LABELS.removeSorting}
        onRemove={() => dispatch({ type: "clearSort" })}
      >
        {state.sort.desc ? (
          <ArrowDown aria-hidden data-direction="descending" />
        ) : (
          <ArrowUp aria-hidden data-direction="ascending" />
        )}
        {sortLabel}
      </Chip>
    ) : null;
  const groupLabel = group ? labelOf(group) : undefined;
  const groupChip = groupLabel ? (
    <Chip
      onOpen={() => setOpen("group")}
      {...(board
        ? {}
        : {
            remove: TABLE_LABELS.removeGrouping,
            onRemove: () => dispatch({ type: "setGroup", key: null }),
          })}
    >
      {board ? groupLabel : groupChipLabel(groupLabel)}
    </Chip>
  ) : null;
  const hiddenChip =
    state.hidden.length > 0 ? (
      <Chip onOpen={() => setOpen("columns")}>
        {hiddenChipLabel(state.hidden.length)}
      </Chip>
    ) : null;

  return (
    <>
      {finding ? (
        <Input
          autoFocus
          value={find}
          placeholder={TABLE_LABELS.findPlaceholder}
          aria-label={TABLE_LABELS.findPlaceholder}
          className="w-52"
          onChange={(e) => onFind(e.target.value)}
          onBlur={() => {
            if (find === "") setFinding(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              onFind("");
              setFinding(false);
            }
          }}
        />
      ) : (
        <IconButton
          label={TABLE_LABELS.find}
          icon={<Search />}
          variant="ghost"
          type="button"
          onClick={() => setFinding(true)}
        />
      )}
      {colourSlot ? (
        <span data-slot="table-tool-colour">{colourSlot}</span>
      ) : null}
      {tool(
        "filter",
        TABLE_LABELS.filter,
        <ListFilter />,
        <TableFilterMenu
          columns={columns}
          state={state}
          dispatch={dispatch}
          people={people}
        />,
        filterChips,
        true,
      )}
      {tool(
        "sort",
        TABLE_LABELS.sort,
        <ArrowUpDown />,
        <>
          {columns.map((column) => {
            const on = state.sort?.key === column.key;
            const blocked = unsortable.includes(column.key);
            return (
              <Option
                key={column.key}
                disabled={blocked}
                title={blocked ? TABLE_LABELS.cannotSort : undefined}
                onClick={() => dispatch({ type: "cycleSort", key: column.key })}
                trailing={
                  on ? (
                    state.sort?.desc ? (
                      <ArrowDown aria-label="descending" />
                    ) : (
                      <ArrowUp aria-label="ascending" />
                    )
                  ) : null
                }
              >
                {column.label}
              </Option>
            );
          })}
        </>,
        sortChip,
      )}
      {groupable.length > 0
        ? tool(
            "group",
            board ? VIEW_LABELS.boardColumns : TABLE_LABELS.group,
            <Group />,
            <>
              {groupable.map((column) => {
                const on = group === column.key;
                return (
                  <Option
                    key={column.key}
                    on={on}
                    trailing={on ? <Check aria-hidden /> : null}
                    onClick={() => {
                      if (!(board && on))
                        dispatch({
                          type: "setGroup",
                          key: on ? null : column.key,
                        });
                      close();
                    }}
                  >
                    {column.label}
                  </Option>
                );
              })}
            </>,
            groupChip,
          )
        : null}
      {tool(
        "columns",
        TABLE_LABELS.showColumns,
        <Columns3 />,
        <>
          {columns.map((column, index) => (
            <label
              key={column.key}
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-body"
            >
              {column.label}
              <Switch
                className="ms-auto"
                disabled={index === 0 || group === column.key}
                {...(group === column.key
                  ? {
                      "aria-description": GROUPED_COLUMN_REASON,
                      title: GROUPED_COLUMN_REASON,
                    }
                  : {})}
                checked={
                  index === 0 ||
                  group === column.key ||
                  !state.hidden.includes(column.key)
                }
                onCheckedChange={(shown) =>
                  dispatch({
                    type: "setHidden",
                    key: column.key,
                    hidden: !shown,
                  })
                }
              />
            </label>
          ))}
        </>,
        hiddenChip,
      )}
      {showRowHeight
        ? tool(
            "height",
            TABLE_LABELS.rowHeight,
            <Rows3 />,
            <>
              {ROW_HEIGHT_CHOICES.map((choice) => (
                <Option
                  key={choice.height}
                  on={state.rowHeight === choice.height}
                  trailing={
                    state.rowHeight === choice.height ? (
                      <Check aria-hidden />
                    ) : null
                  }
                  onClick={() => {
                    dispatch({ type: "setRowHeight", height: choice.height });
                    close();
                  }}
                >
                  {choice.label}
                </Option>
              ))}
            </>,
            null,
          )
        : null}
      {isDirty(state, saved) ? (
        <span
          data-slot="table-only-you"
          className="inline-flex items-center gap-0.5 text-caption text-muted-foreground"
        >
          {TABLE_LABELS.onlyYou}
          {onSaveForEveryone ? (
            <Button
              size="sm"
              variant="secondary"
              className="ml-1.5"
              onClick={onSaveForEveryone}
            >
              {TABLE_LABELS.saveForEveryone}
            </Button>
          ) : null}
          <IconButton
            label={TABLE_LABELS.backToSaved}
            variant="ghost"
            size="icon-sm"
            icon={<RotateCcw />}
            onClick={() => dispatch({ type: "reset", to: saved })}
          />
        </span>
      ) : null}
      {movedOut ? (
        <span
          data-slot="table-moved-out"
          role="status"
          className="inline-flex items-center gap-2 text-caption text-muted-foreground"
        >
          {movedOut.text}
          <Button size="sm" variant="secondary" onClick={movedOut.onShow}>
            {TABLE_LABELS.showMoved}
          </Button>
        </span>
      ) : null}
      {find.trim() !== "" && hasMore ? (
        <span
          data-slot="table-find-note"
          role="status"
          className="inline-flex basis-full items-center gap-2 text-caption text-muted-foreground"
        >
          {foundInFirstRows(loaded)}
          <Button size="sm" variant="secondary" onClick={onLoadMore}>
            {TABLE_LABELS.loadMore}
          </Button>
        </span>
      ) : null}
    </>
  );
}
