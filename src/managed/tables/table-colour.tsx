/**
 * DG-586: colour rules on the table page (RS-45 product calls 2 and 9). The Colour tool holds up to
 * five rules in words, "When [Due] [is before] [today] colour [Needs attention] [the row]"; the
 * first that holds decides. The rules belong to the table, not to the person: everyone sees them,
 * in every view.
 *
 * While the popover is open the rows show the rules as they stand in it; closing it saves them as
 * one change of the definition, with the Undo every definition change has. Someone who may not
 * change the table sees the tool only when there are rules, and reads them there.
 */
import {
  Button,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import type { ColumnDef } from "@elabs-ai/components-data";
import { Palette, Plus, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  colourRuleFor,
  localDay,
  type ColourRule,
  type ColourTone,
} from "../../spec/table-colours.mjs";
import { tableFormulaColumns } from "./table-colour-kinds";
import {
  COLOUR_LABELS,
  CONDITION_WORDS,
  INTERNAL_LABELS,
  TABLE_LABELS,
} from "./labels";
import {
  readTableDefinition,
  type TableColumn,
  type TableRow,
} from "./table-client";
import { applyOperations } from "./table-column-define";
import {
  definitionErrorMessage,
  saveTableText,
  undoBy,
  SAVE_DEPS,
  TOAST_NOTIFY,
  type InternalNotify,
  type InternalSaveDeps,
} from "./table-column-internal";
import { Pick as PickOne, ValueInput } from "./table-filter-menu";
import { PersonFilterValue, type FilterPeople } from "./table-filter-person";
import { drawnColumn } from "./table-links";
import { FILTER_ME, opsFor, type ViewOp } from "./table-view-state";

/** At most this many rules on a table (the format's own limit). */
export const MAX_COLOUR_RULES = 5;

/** The rule that colours a row, or null: what the sheet, a card and the opened row ask. */
export type ColourOf = (row: TableRow) => ColourRule | null;

/** The classes that draw `tone` on a swatch, a card or a value. */
export const tonedPart = (tone: ColourTone): string =>
  `table-toned-part table-tone-${tone}`;

/** What the whole row of `rule` is drawn with, or nothing when it colours its cell only. */
export const rowTone = (rule: ColourRule | null | undefined): string =>
  rule?.scope === "row" ? tonedPart(rule.tone) : "";

/** What the value of column `key` is drawn with when `rule` colours that one cell. */
export const valueTone = (
  rule: ColourRule | null | undefined,
  key: string,
): string =>
  rule?.scope === "cell" && rule.key === key
    ? `rounded-sm px-1 ${tonedPart(rule.tone)}`
    : "";

/** The columns a rule may read, each with the type its values have. */
export const colourableColumns = (
  columns: readonly TableColumn[],
): readonly TableColumn[] =>
  tableFormulaColumns(columns.filter((c) => !c.closed)).map(drawnColumn);

/** The conditions a rule offers for a column: the filter's, without "is not empty". */
export const colourOps = (column: TableColumn): readonly ViewOp[] =>
  opsFor(column).filter((op) => op !== "notEmpty");

const DATE_WORDS: Readonly<Record<string, string>> = {
  today: COLOUR_LABELS.today,
  week: COLOUR_LABELS.week,
};

/** The value a condition on `column` starts with. */
function firstValue(column: TableColumn): string {
  if (column.type === "choice") return column.options?.[0] ?? "";
  if (column.type === "date") return "today";
  if (column.type === "check") return "true";
  if (column.type === "person") return FILTER_ME;
  return "";
}

const withOp = (
  rule: Omit<ColourRule, "op" | "value">,
  op: string,
  value: string,
): ColourRule =>
  op === "empty"
    ? { key: rule.key, op, tone: rule.tone, scope: rule.scope }
    : { key: rule.key, op, value, tone: rule.tone, scope: rule.scope };

/** A rule on `column`, keeping the tone and the scope of the one it replaces. */
export const ruleOn = (
  column: TableColumn,
  { tone, scope }: Pick<ColourRule, "tone" | "scope"> = {
    tone: "attention",
    scope: "row",
  },
): ColourRule =>
  withOp(
    { key: column.key, tone, scope },
    colourOps(column)[0] ?? "is",
    firstValue(column),
  );

/** Narrow pickers, so three of them in a row show their whole words. */
const PICK = "min-w-0 flex-auto gap-1 px-2";

/** The rule "+ Rule" adds: on the first day column, else a choice or person one, else the first. */
export function freshRule(columns: readonly TableColumn[]): ColourRule | null {
  const column =
    columns.find((c) => c.type === "date") ??
    columns.find((c) => c.type === "choice" || c.type === "person") ??
    columns[0];
  return column ? ruleOn(column) : null;
}

/** A rule in words, for people who read them: "Due is before today: Needs attention, the row". */
export function ruleText(
  rule: ColourRule,
  columns: readonly TableColumn[],
  nameOf: (id: string) => string | null = () => null,
): string {
  const column = columns.find((c) => c.key === rule.key);
  const value = rule.value ?? "";
  const shown =
    rule.op === "empty"
      ? ""
      : column?.type === "date"
        ? (DATE_WORDS[value] ?? value)
        : column?.type === "check"
          ? value === "true"
            ? TABLE_LABELS.yes
            : TABLE_LABELS.no
          : column?.type === "person"
            ? value === FILTER_ME
              ? TABLE_LABELS.meInChip
              : (nameOf(value) ?? TABLE_LABELS.unknownPerson)
            : value;
  const condition = [
    column?.label ?? rule.key,
    CONDITION_WORDS[rule.op as ViewOp] ?? rule.op,
    shown,
  ]
    .filter((part) => part !== "")
    .join(" ");
  return `${condition}: ${toneWord(rule.tone)}, ${scopeWord(rule.scope)}`;
}

const toneWord = (tone: string): string =>
  (COLOUR_LABELS.tones as Record<string, string>)[tone] ??
  COLOUR_LABELS.otherTone(tone);
const scopeWord = (scope: ColourRule["scope"]): string =>
  scope === "row" ? COLOUR_LABELS.theRow : COLOUR_LABELS.theCell;

const sameRules = (a: readonly ColourRule[], b: readonly ColourRule[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Saves `rules` as the table's colour rules, unless someone changed them since `base` was read. */
export const saveColours = (
  tableId: string,
  rules: readonly ColourRule[],
  base: readonly ColourRule[],
  deps: InternalSaveDeps,
) =>
  saveTableText(
    tableId,
    (yaml) => {
      if (!sameRules(readTableDefinition(yaml)?.colours ?? [], base))
        throw new Error(INTERNAL_LABELS.changedSince);
      return applyOperations(yaml, [{ op: "setColours", colours: rules }]);
    },
    COLOUR_LABELS.summary,
    deps,
  );

/** The page's colours: which rule colours a row, and the Colour tool for its bar. */
export function useTableColours({
  tableId,
  colours,
  columns,
  me,
  canEdit,
  people,
  deps = SAVE_DEPS,
  notify = TOAST_NOTIFY,
}: {
  readonly tableId: string;
  /** The rules as the table has them. */
  readonly colours: readonly ColourRule[];
  readonly columns: readonly TableColumn[];
  readonly me: string | null;
  readonly canEdit: boolean;
  readonly people?: FilterPeople;
  readonly deps?: InternalSaveDeps;
  readonly notify?: InternalNotify;
}): { readonly colourOf: ColourOf | undefined; readonly tool: ReactNode } {
  const [open, setOpen] = useState(false);
  /** The rules as they stand in the open popover, and until the table has them. */
  const [draft, setDraft] = useState<readonly ColourRule[] | null>(null);
  // The definition is read anew at each drawing: the same rules stay the same list.
  const text = JSON.stringify(draft ?? colours);
  const rules = useMemo(
    () => JSON.parse(text) as readonly ColourRule[],
    [text],
  );
  const today = localDay(new Date());
  const colourOf = useMemo(() => {
    if (rules.length === 0) return undefined;
    // A row object never changes: an edited row is another one.
    const known = new WeakMap<TableRow, ColourRule | null>();
    return (row: TableRow) => {
      let rule = known.get(row);
      if (rule === undefined) {
        rule = colourRuleFor(rules, row.cells, { today, me });
        known.set(row, rule);
      }
      return rule;
    };
  }, [rules, today, me]);

  const base = useRef<readonly ColourRule[]>(colours);
  const pending = useRef<readonly ColourRule[] | null>(null);
  const change = (next: readonly ColourRule[]) => {
    if (pending.current === null) base.current = colours;
    pending.current = next;
    setDraft(next);
  };
  const save = useCallback(() => {
    const next = pending.current;
    pending.current = null;
    if (next === null || sameRules(next, base.current)) {
      setDraft(null);
      return;
    }
    saveColours(tableId, next, base.current, deps).then(
      (saved) => {
        setDraft((now) => (now === next ? null : now));
        if (saved)
          undoBy(
            tableId,
            saved,
            COLOUR_LABELS.saved,
            COLOUR_LABELS.summaryBack,
            deps,
            notify,
          );
      },
      (error: unknown) => {
        setDraft((now) => (now === next ? null : now));
        notify.failed(definitionErrorMessage(error));
      },
    );
  }, [tableId, deps, notify]);
  // Leaving the page with the popover open keeps what was set in it.
  useEffect(() => () => save(), [save]);

  const usable = colourableColumns(columns);
  const tool =
    canEdit || rules.length > 0 ? (
      <ColourTool
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) save();
        }}
        rules={rules}
      >
        {canEdit ? (
          <ColourRules
            rules={rules}
            columns={usable}
            onChange={change}
            {...(people ? { people } : {})}
          />
        ) : (
          <ul className="flex flex-col gap-1.5">
            {rules.map((rule, index) => (
              <li key={index} className="flex items-center gap-2 text-body">
                <Swatch tone={rule.tone} />
                {ruleText(rule, usable, people?.nameOf)}
              </li>
            ))}
          </ul>
        )}
      </ColourTool>
    ) : null;
  return { colourOf, tool };
}

function ColourTool({
  open,
  onOpenChange,
  rules,
  children,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly rules: readonly ColourRule[];
  readonly children: ReactNode;
}) {
  const on = rules.length > 0 ? COLOUR_LABELS.rulesOn(rules.length) : undefined;
  return (
    <span className="relative inline-flex">
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <IconButton
            label={COLOUR_LABELS.colour}
            icon={<Palette />}
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-description={on}
          />
        </PopoverTrigger>
        <PopoverContent
          align="end"
          data-slot="table-colour-card"
          aria-label={COLOUR_LABELS.title}
          className="flex w-[28rem] max-w-[92vw] flex-col gap-3 p-3"
        >
          <h2 className="text-body font-semibold">{COLOUR_LABELS.title}</h2>
          {children}
        </PopoverContent>
      </Popover>
    </span>
  );
}

function Swatch({ tone }: { readonly tone: ColourTone }) {
  return (
    <span
      aria-hidden="true"
      data-slot="table-colour-swatch"
      className={`size-4 shrink-0 rounded-sm ${tonedPart(tone)}`}
    />
  );
}

export function ColourRules({
  rules,
  columns,
  people,
  onChange,
}: {
  readonly rules: readonly ColourRule[];
  /** The columns a rule may read (`colourableColumns`). */
  readonly columns: readonly TableColumn[];
  readonly people?: FilterPeople;
  readonly onChange: (rules: readonly ColourRule[]) => void;
}) {
  const fresh = freshRule(columns);
  const put = (index: number, rule: ColourRule) =>
    onChange(rules.map((r, i) => (i === index ? rule : r)));
  return (
    <>
      {rules.length === 0 ? (
        <p className="text-[0.8125rem] text-muted-foreground">
          {COLOUR_LABELS.empty}
        </p>
      ) : null}
      {rules.map((rule, index) => {
        const column = columns.find((c) => c.key === rule.key);
        const ops = column ? colourOps(column) : [];
        // A condition written elsewhere that the card does not offer still shows as it is.
        const shownOps = (ops as readonly string[]).includes(rule.op)
          ? ops
          : [...ops, rule.op as ViewOp];
        return (
          <div
            key={index}
            data-slot="table-colour-rule"
            className="grid grid-cols-[4.25rem_minmax(0,1fr)_1.75rem] items-center gap-x-1.5 gap-y-1.5"
          >
            <span className="text-[0.8125rem] text-muted-foreground">
              {index === 0 ? COLOUR_LABELS.when : COLOUR_LABELS.elseWhen}
            </span>
            <div className="flex min-w-0 gap-1.5">
              <PickOne
                label={TABLE_LABELS.columnLabel}
                className={PICK}
                value={rule.key}
                items={columns.map((c) => [c.key, c.label] as const)}
                onChange={(key) => {
                  const next = columns.find((c) => c.key === key);
                  if (next) put(index, ruleOn(next, rule));
                }}
              />
              <PickOne
                label={TABLE_LABELS.conditionLabel}
                className={PICK}
                value={rule.op}
                items={shownOps.map(
                  (op) => [op, CONDITION_WORDS[op] ?? op] as const,
                )}
                onChange={(op) =>
                  put(
                    index,
                    withOp(
                      rule,
                      op,
                      rule.value ?? (column ? firstValue(column) : ""),
                    ),
                  )
                }
              />
              {rule.op === "empty" || !column ? null : (
                <RuleValue
                  column={column}
                  value={rule.value ?? ""}
                  people={people}
                  onChange={(value) => put(index, withOp(rule, rule.op, value))}
                />
              )}
            </div>
            <IconButton
              label={COLOUR_LABELS.remove}
              variant="ghost"
              size="icon-sm"
              type="button"
              className="size-7"
              icon={<X />}
              onClick={() => onChange(rules.filter((_, i) => i !== index))}
            />
            <span className="text-[0.8125rem] text-muted-foreground">
              {COLOUR_LABELS.then}
            </span>
            <div className="flex min-w-0 gap-1.5">
              <TonePick
                tone={rule.tone}
                onChange={(tone) => put(index, { ...rule, tone })}
              />
              <PickOne
                label={COLOUR_LABELS.where}
                className={PICK}
                value={rule.scope}
                items={[
                  ["row", COLOUR_LABELS.theRow],
                  ["cell", COLOUR_LABELS.theCell],
                ]}
                onChange={(scope) =>
                  put(index, { ...rule, scope: scope as ColourRule["scope"] })
                }
              />
            </div>
          </div>
        );
      })}
      <div className="flex items-center justify-between gap-3">
        <p className="text-caption text-muted-foreground">
          {COLOUR_LABELS.forEveryone}
        </p>
        {fresh && rules.length < MAX_COLOUR_RULES ? (
          <Button
            variant="secondary"
            size="sm"
            type="button"
            className="shrink-0"
            onClick={() => onChange([...rules, fresh])}
          >
            <Plus aria-hidden />
            {COLOUR_LABELS.rule}
          </Button>
        ) : null}
      </div>
    </>
  );
}

/** The theme's chart colours, by name: as many as the theme has, at most eight. */
const chartTones = (): readonly ColourTone[] => {
  const theme =
    typeof document === "undefined"
      ? null
      : getComputedStyle(document.documentElement);
  return Array.from(
    { length: 8 },
    (_, i) => `chart-${i + 1}` as ColourTone,
  ).filter((tone) => theme?.getPropertyValue(`--${tone}`).trim());
};

/** The four meanings, then the theme's chart colours, each with its swatch. */
export const tonesFor = (
  tone: ColourTone,
  charts: readonly ColourTone[] = chartTones(),
): readonly ColourTone[] => {
  const tones = [
    ...(Object.keys(COLOUR_LABELS.tones) as ColourTone[]),
    ...charts,
  ];
  // A tone this theme lacks still shows when a rule has it.
  return tones.includes(tone) ? tones : [...tones, tone];
};

function TonePick({
  tone,
  onChange,
}: {
  readonly tone: ColourTone;
  readonly onChange: (tone: ColourTone) => void;
}) {
  return (
    <Select value={tone} onValueChange={(next) => onChange(next as ColourTone)}>
      <SelectTrigger aria-label={COLOUR_LABELS.tone} className={PICK}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {tonesFor(tone).map((item) => (
          <SelectItem key={item} value={item}>
            <span className="flex items-center gap-2">
              <Swatch tone={item} />
              {toneWord(item)}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function RuleValue({
  column,
  value,
  people,
  onChange,
}: {
  readonly column: TableColumn;
  readonly value: string;
  readonly people: FilterPeople | undefined;
  readonly onChange: (value: string) => void;
}) {
  const pick = (items: readonly (readonly [string, string])[]) => (
    <PickOne
      label={TABLE_LABELS.valueLabel}
      className={PICK}
      value={value}
      // A date or an option written elsewhere still shows.
      items={
        value === "" || items.some(([id]) => id === value)
          ? items
          : [...items, [value, value]]
      }
      onChange={onChange}
    />
  );
  switch (column.type) {
    case "choice":
      return pick((column.options ?? []).map((o) => [o, o] as const));
    case "date":
      return pick(Object.entries(DATE_WORDS));
    case "check":
      return pick([
        ["true", TABLE_LABELS.yes],
        ["false", TABLE_LABELS.no],
      ]);
    case "person":
      return people ? (
        <PersonFilterValue
          key={column.key}
          value={value}
          people={people}
          onPick={onChange}
        />
      ) : null;
    default:
      return (
        <ValueInput
          numeric={column.type === "number"}
          value={value}
          delay={0}
          onCommit={onChange}
        />
      );
  }
}

/** The column with its cell filled where a rule colours that cell (not the whole row). */
export function withCellTone(
  def: ColumnDef<TableRow, unknown>,
  colourOf: ColourOf | undefined,
): ColumnDef<TableRow, unknown> {
  if (!colourOf || def.id === undefined || def.id === "select") return def;
  const draw = def.cell;
  if (typeof draw !== "function") return def;
  return {
    ...def,
    cell: (context) => {
      const shown = draw(context) as ReactNode;
      const rule = context.row.getIsGrouped()
        ? null
        : colourOf(context.row.original);
      return rule?.scope === "cell" && rule.key === def.id ? (
        <span className={`table-toned-cell table-tone-${rule.tone}`}>
          <span>{shown}</span>
        </span>
      ) : (
        shown
      );
    },
  };
}
