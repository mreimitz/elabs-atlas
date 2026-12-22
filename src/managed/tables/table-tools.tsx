/**
 * DG-585: the tools of the table page, in the asset bar's order: Find, a slot for colour (DG-586),
 * Filter, then View options, one popover with Sort, Group (only when the table has a column to
 * group by), Show columns and Row height. Each is a bare icon button with a tooltip.
 *
 * The bar keeps its size whatever is on: what the person changed is said in the sheet's last line
 * (`TableLookLine`, in the footer): each condition in words with its own remove, "Only you see
 * this", where a row went, and what Find covers. A sort shows on its column's header, a grouping in
 * the group headings, hidden columns in View options.
 *
 * The state is the person's own and read-only people have every tool (they change what they see
 * only). The state itself and its rules are in table-view-state.ts.
 *
 * On a board (V11) Group reads "Board columns": it offers the choice and person columns only, and a
 * board always has one, so choosing the current column keeps it.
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
  ChevronLeft,
  ChevronRight,
  Columns3,
  Group,
  ListFilter,
  RotateCcw,
  Rows3,
  Search,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ROW_HEIGHT_CHOICES,
  TABLE_LABELS,
  VIEW_LABELS,
  filterOnLabel,
  foundInFirstRows,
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

/** What the bar's tools and the footer's line both read. */
interface TableLookProps {
  readonly columns: readonly TableColumn[];
  readonly state: ViewState;
  readonly dispatch: (action: ViewAction) => void;
  /** The people a person condition picks from, and the names its chip shows. */
  readonly people?: FilterPeople;
  readonly find: string;
}

export interface TableToolsProps extends TableLookProps {
  /** Columns the server said it cannot sort by (an absent list means none). */
  readonly unsortable?: readonly string[];
  readonly onFind: (text: string) => void;
  /** DG-586 puts "Colour rows that need it" here. */
  readonly colourSlot?: ReactNode;
  /** Row height is offered in a grid view on a screen that is not narrow (as the prototype). */
  readonly showRowHeight?: boolean;
  /** V11: the view is a board; Group picks its lanes' column. */
  readonly board?: boolean;
  /** Counts the times a column's menu asked for its Filter: each one opens the conditions here. */
  readonly filterAsked?: number;
}

export interface TableLookLineProps extends TableLookProps {
  /** The saved view's state: what "Back to the saved view" restores. */
  readonly saved: ViewState;
  /** How many rows are loaded, and whether more pages wait: Find only sees the loaded ones. */
  readonly loaded: number;
  readonly hasMore: boolean;
  readonly onLoadMore: () => void;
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
}

function Option({
  icon: Icon,
  children,
  on,
  disabled,
  title,
  onClick,
  trailing,
  option,
}: {
  readonly icon?: LucideIcon;
  readonly children: ReactNode;
  readonly on?: boolean;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly onClick: () => void;
  readonly trailing?: ReactNode;
  /** The entry's name in View options, which takes the focus back from its page. */
  readonly option?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="w-full justify-start"
      data-option={option}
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

type OptionsPage = "sort" | "group" | "columns";

/**
 * View options: a short list, each entry with what is on now, opening its own page in the same
 * popover. Going in moves the focus to the page's heading (not to the back button, whose tooltip
 * would open and take the first Escape), going back to the entry it came from.
 */
function ViewOptions({
  columns,
  state,
  dispatch,
  unsortable,
  showRowHeight,
  board,
}: {
  readonly columns: readonly TableColumn[];
  readonly state: ViewState;
  readonly dispatch: (action: ViewAction) => void;
  readonly unsortable: readonly string[];
  readonly showRowHeight: boolean;
  readonly board: boolean;
}) {
  const [page, setPage] = useState<OptionsPage | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef<OptionsPage | null>(null);
  const heightId = useId();
  useLayoutEffect(() => {
    const from = shown.current;
    if (from === page) return;
    shown.current = page;
    box.current
      ?.querySelector<HTMLElement>(
        page === null ? `[data-option="${from}"]` : "[data-option-title]",
      )
      ?.focus();
  }, [page]);

  const groupable = board ? boardColumns(columns) : groupableColumns(columns);
  const group = board ? boardGroupFor(state.group, columns) : state.group;
  const labelOf = (key: string) => columns.find((c) => c.key === key)?.label;
  const sortLabel = state.sort ? labelOf(state.sort.key) : undefined;
  const titles: Record<OptionsPage, string> = {
    sort: TABLE_LABELS.sort,
    group: board ? VIEW_LABELS.boardColumns : TABLE_LABELS.group,
    columns: TABLE_LABELS.showColumns,
  };

  const entry = (name: OptionsPage, icon: LucideIcon, now: ReactNode) => (
    <Option
      icon={icon}
      option={name}
      onClick={() => setPage(name)}
      trailing={
        <span
          data-slot="table-look-now"
          className="inline-flex max-w-32 items-center gap-1 text-caption text-muted-foreground"
        >
          {now}
          <ChevronRight aria-hidden />
        </span>
      }
    >
      {titles[name]}
    </Option>
  );

  if (page === null)
    return (
      <div ref={box} data-slot="table-options">
        {entry(
          "sort",
          ArrowUpDown,
          state.sort && sortLabel ? (
            <>
              <span className="truncate">{sortLabel}</span>
              {state.sort.desc ? (
                <ArrowDown aria-label="descending" />
              ) : (
                <ArrowUp aria-label="ascending" />
              )}
            </>
          ) : null,
        )}
        {groupable.length > 0
          ? entry(
              "group",
              Group,
              group ? <span className="truncate">{labelOf(group)}</span> : null,
            )
          : null}
        {entry(
          "columns",
          Columns3,
          state.hidden.length > 0 ? hiddenChipLabel(state.hidden.length) : null,
        )}
        {showRowHeight ? (
          <div className="mt-1 border-t border-border px-3 pt-2 pb-1">
            <p
              id={heightId}
              className="flex items-center gap-2 pb-1 text-body [&_svg]:size-4"
            >
              <Rows3 aria-hidden />
              {TABLE_LABELS.rowHeight}
            </p>
            <div role="group" aria-labelledby={heightId} className="flex gap-1">
              {ROW_HEIGHT_CHOICES.map((choice) => {
                const on = state.rowHeight === choice.height;
                return (
                  <Button
                    key={choice.height}
                    type="button"
                    size="sm"
                    variant={on ? "secondary" : "ghost"}
                    aria-pressed={on}
                    className="flex-1"
                    onClick={() =>
                      dispatch({ type: "setRowHeight", height: choice.height })
                    }
                  >
                    {choice.label}
                  </Button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    );

  return (
    <div ref={box} data-slot="table-options" data-page={page}>
      <div className="flex items-center gap-1 pb-1">
        <IconButton
          label={TABLE_LABELS.backToOptions}
          icon={<ChevronLeft />}
          variant="ghost"
          size="icon-sm"
          type="button"
          onClick={() => setPage(null)}
        />
        <h2
          tabIndex={-1}
          data-option-title=""
          className="text-body font-medium outline-none"
        >
          {titles[page]}
        </h2>
      </div>
      <div className="max-h-[min(24rem,60dvh)] overflow-y-auto">
        {page === "sort"
          ? columns.map((column) => {
              const on = state.sort?.key === column.key;
              const blocked = unsortable.includes(column.key);
              return (
                <Option
                  key={column.key}
                  disabled={blocked}
                  title={blocked ? TABLE_LABELS.cannotSort : undefined}
                  onClick={() =>
                    dispatch({ type: "cycleSort", key: column.key })
                  }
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
            })
          : null}
        {page === "group"
          ? groupable.map((column) => {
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
                  }}
                >
                  {column.label}
                </Option>
              );
            })
          : null}
        {page === "columns"
          ? columns.map((column, index) => (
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
                  onCheckedChange={(on) =>
                    dispatch({
                      type: "setHidden",
                      key: column.key,
                      hidden: !on,
                    })
                  }
                />
              </label>
            ))
          : null}
      </div>
    </div>
  );
}

/** The dot of a tool that is on, as the diagram's View options has it; the words are its description. */
function OnDot() {
  return (
    <span
      aria-hidden="true"
      data-slot="table-tool-dot"
      className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-foreground"
    />
  );
}

export function TableTools({
  columns,
  state,
  dispatch,
  unsortable = [],
  find,
  onFind,
  colourSlot,
  showRowHeight = true,
  board = false,
  people,
  filterAsked = 0,
}: TableToolsProps) {
  const [open, setOpen] = useState<"filter" | "options" | null>(null);
  useEffect(() => {
    if (filterAsked === 0) return;
    // Once the column menu has closed and given its focus back, or that would close this again.
    const timer = window.setTimeout(() => setOpen("filter"), MENU_CLOSES_MS);
    return () => window.clearTimeout(timer);
  }, [filterAsked]);
  const [finding, setFinding] = useState(find !== "");
  const tool = (
    name: "filter" | "options",
    label: string,
    icon: ReactNode,
    content: ReactNode,
    width: string,
    /** What is on, in words; null while nothing is. */
    on: string | null,
  ) => (
    <span
      key={name}
      data-slot={`table-tool-${name}`}
      className="relative inline-flex"
    >
      <Popover
        open={open === name}
        onOpenChange={(next) => setOpen(next ? name : null)}
      >
        <PopoverTrigger asChild>
          <IconButton
            label={label}
            icon={icon}
            variant="ghost"
            size="icon-sm"
            type="button"
            data-on={on === null ? undefined : "true"}
            // The library keeps aria-describedby for a disabled button's reason.
            aria-description={on ?? undefined}
          />
        </PopoverTrigger>
        <PopoverContent align="end" className={width}>
          {content}
        </PopoverContent>
      </Popover>
      {on === null ? null : <OnDot />}
    </span>
  );

  return (
    <>
      {finding ? (
        <Input
          autoFocus
          value={find}
          placeholder={TABLE_LABELS.findPlaceholder}
          aria-label={TABLE_LABELS.findPlaceholder}
          className="h-8 w-44"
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
          size="icon-sm"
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
        FILTER_POPOVER,
        state.filters.length > 0 ? filterOnLabel(state.filters.length) : null,
      )}
      {tool(
        "options",
        TABLE_LABELS.viewOptions,
        <SlidersHorizontal />,
        <ViewOptions
          columns={columns}
          state={state}
          dispatch={dispatch}
          unsortable={unsortable}
          showRowHeight={showRowHeight}
          board={board}
        />,
        "w-64 p-1",
        // A sort and a grouping show in the sheet; hidden columns show nowhere else.
        state.hidden.length > 0 ? hiddenChipLabel(state.hidden.length) : null,
      )}
    </>
  );
}

/** How long a column menu takes to fade and hand its focus back to the header. */
const MENU_CLOSES_MS = 200;

const FILTER_POPOVER = "w-[28rem] max-w-[92vw] p-2";

/**
 * The person's own look in the sheet's last line: each condition in words (a press opens the
 * conditions, the cross takes it off), "Only you see this" with its ways out, where a row went, and
 * what Find covers. Draws nothing while the look is the saved view's without conditions.
 */
export function TableLookLine({
  columns,
  state,
  saved,
  dispatch,
  find,
  loaded,
  hasMore,
  onLoadMore,
  movedOut = null,
  onSaveForEveryone = null,
  people,
}: TableLookLineProps) {
  const [open, setOpen] = useState<number | null>(null);
  // The condition whose list was open is gone: the next one added does not open a list by itself.
  if (open !== null && open >= state.filters.length) setOpen(null);
  const words = {
    yes: TABLE_LABELS.yes,
    no: TABLE_LABELS.no,
    unknownPerson: TABLE_LABELS.unknownPerson,
    me: TABLE_LABELS.meInChip,
  };
  return (
    <>
      {state.filters.map((filter, index) => {
        const text = filterChipText(filter, columns, words, people?.nameOf);
        // While its list is open a condition keeps its place, though it is not whole yet.
        return text === null && open !== index ? null : (
          <span
            key={index}
            data-slot="table-chip"
            className="inline-flex max-w-full items-center rounded-md bg-secondary text-secondary-foreground"
          >
            <Popover
              open={open === index}
              onOpenChange={(next) => setOpen(next ? index : null)}
            >
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 min-w-0 px-2"
                >
                  <span className="truncate">
                    {text ??
                      columns.find((c) => c.key === filter.key)?.label ??
                      TABLE_LABELS.addCondition}
                  </span>
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                side="top"
                className={FILTER_POPOVER}
              >
                <TableFilterMenu
                  columns={columns}
                  state={state}
                  dispatch={dispatch}
                  people={people}
                />
              </PopoverContent>
            </Popover>
            <IconButton
              label={TABLE_LABELS.removeFilter}
              variant="ghost"
              size="icon-sm"
              className="size-7"
              type="button"
              icon={<X />}
              onClick={() => dispatch({ type: "removeFilter", index })}
            />
          </span>
        );
      })}
      {isDirty(state, saved) ? (
        <span
          data-slot="table-only-you"
          className="inline-flex items-center gap-1 text-caption text-muted-foreground"
        >
          {TABLE_LABELS.onlyYou}
          {onSaveForEveryone ? (
            <Button
              size="sm"
              variant="secondary"
              className="ms-1 h-7"
              onClick={onSaveForEveryone}
            >
              {TABLE_LABELS.saveForEveryone}
            </Button>
          ) : null}
          <IconButton
            label={TABLE_LABELS.backToSaved}
            variant="ghost"
            size="icon-sm"
            className="size-7"
            type="button"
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
          <Button
            size="sm"
            variant="secondary"
            className="h-7"
            onClick={movedOut.onShow}
          >
            {TABLE_LABELS.showMoved}
          </Button>
        </span>
      ) : null}
      {find.trim() !== "" && hasMore ? (
        <span
          data-slot="table-find-note"
          role="status"
          className="inline-flex items-center gap-2 text-caption text-muted-foreground"
        >
          {foundInFirstRows(loaded)}
          <Button
            size="sm"
            variant="secondary"
            className="h-7"
            onClick={onLoadMore}
          >
            {TABLE_LABELS.loadMore}
          </Button>
        </span>
      ) : null}
    </>
  );
}
