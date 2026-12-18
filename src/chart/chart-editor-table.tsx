/**
 * DG-564: the inspector of a table chart. With nothing selected the chart's settings hold a
 * "Table" section: its columns (each row selects one), the sort, what a phone shows and the row
 * the story sets apart. A selected column (a heading on the sheet, or a row of that list) shows
 * what the column draws: its kind, the data it reads, its name, width, target and where it is
 * left out. Every control edits through `chart-edit.mjs`.
 */
import { useState } from "react";
import { ArrowLeft, ArrowRight, Plus } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FieldRow,
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { chartForm } from "../spec/chart-schema.mjs";
import type { Chart, ChartEmphasis } from "../spec/chart-source.mjs";
import {
  TABLE_COLUMN_KINDS,
  TABLE_LIMITS,
  type ChartTableColumn,
  type TableColumnKind,
  type TableGood,
  type TableNarrow,
  type TableSortOrder,
  type TableWidth,
} from "../spec/chart-table.mjs";
import { chartXValues } from "../spec/chart-values.mjs";
import * as edits from "./chart-edit.mjs";
import {
  ActionRow,
  Choices,
  ListRow,
  More,
  Section,
  Setting,
  SwitchRow,
  TextField,
  numberEdit,
  optionalNumberEdit,
  type ApplyEdit,
} from "./chart-editor-fields";
import { Refusal } from "./chart-editor-cards";
import type { ChartSheetSelection } from "./chart-sheet-shared";
import { tableColumnLabel, tableColumns } from "./chart-table-model.mjs";

export const TABLE_KIND_LABELS: Record<TableColumnKind, string> = {
  text: "Text",
  number: "Number",
  change: "Change",
  bar: "Bar",
  line: "Small line",
  target: "Against a target",
  status: "Status",
};

const KIND_DETAILS: Record<TableColumnKind, string> = {
  text: "Words from the data, such as a region or an owner.",
  number: "A value, written as the chart writes numbers.",
  change: "A change, signed, with an arrow.",
  bar: "A value with a bar; the bars of a column share one scale.",
  line: "The course of a row through several columns.",
  target: "A bar with a tick where its target is.",
  status: "Met, near or missed, against a target.",
};

const WIDTH_LABELS: Record<TableWidth, string> = {
  narrow: "Narrow",
  medium: "Medium",
  wide: "Wide",
};

/** The value of a select that stands for "nothing": a select item cannot hold an empty value. */
const NONE = "-";

/** Whether the chart's form draws a table. */
export const isTableChart = (chart: Chart) =>
  chartForm(chart.form)?.draws === "table";

/** The data columns that hold numbers, the x column not counted. */
const numberColumns = (chart: Chart) =>
  chart.data.columns.filter(
    (column) => column.type === "number" && column.key !== chart.encoding.x,
  );

/** The "Table" section of the chart's settings; nothing when the form draws no table. */
export function TableSection({
  chart,
  apply,
  onSelect,
}: {
  chart: Chart;
  apply: ApplyEdit;
  onSelect: (selection: ChartSheetSelection | null) => void;
}) {
  const [refusal, setRefusal] = useState<string | null>(null);
  if (!isTableChart(chart)) return null;
  const bySeries =
    chart.encoding.series !== null && chart.encoding.series !== undefined;
  const columns = tableColumns(chart);
  const sort = chart.table?.sort ?? null;
  const narrow = chart.table?.narrow ?? "drop";
  const numbers = numberColumns(chart);
  const seriesLabel = chart.data.columns.find(
    (column) => column.key === chart.encoding.series,
  )?.label;
  const full = columns.length >= TABLE_LIMITS.columns;
  const add = (kind: TableColumnKind) => {
    const refused = apply((now) => edits.addTableColumn(now, kind));
    setRefusal(
      refused ? (refused[0]?.message ?? "This cannot be added.") : null,
    );
    if (!refused)
      onSelect({ kind: "table-column", id: String(columns.length) });
  };
  return (
    <Section
      title="Table"
      names={["Table", "Table column", "Sort", "On a phone", "Set apart"]}
      end={
        bySeries || full ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Add a table column"
                data-add="table-column"
              >
                <Plus aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {TABLE_COLUMN_KINDS.map((kind) => (
                <DropdownMenuItem
                  key={kind}
                  data-add-table-column={kind}
                  className="flex-col items-start gap-0.5"
                  onSelect={() => add(kind)}
                >
                  <span>{TABLE_KIND_LABELS[kind]}</span>
                  <span className="text-xs text-muted-foreground">
                    {KIND_DETAILS[kind]}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }
    >
      {bySeries ? (
        <p
          className="m-0 text-sm text-muted-foreground"
          data-table-by-series=""
        >
          One column per value of {seriesLabel ?? "the series column"}. Take the
          series column away to choose the columns yourself.
        </p>
      ) : (
        <div className="flex flex-col">
          {columns.map((column, index) => (
            <Setting key={`${index}-${column.kind}`} name="Table column">
              <ListRow
                kind={TABLE_KIND_LABELS[column.kind]}
                detail={tableColumnLabel(chart, column)}
                row={`table-column:${index}`}
                onClick={() =>
                  onSelect({ kind: "table-column", id: String(index) })
                }
              />
            </Setting>
          ))}
        </div>
      )}
      <Refusal message={refusal} />
      {bySeries ? null : (
        <Setting name="Sort">
          <FieldRow
            label="Sort"
            description="The rows keep the order of the data unless a column sorts them."
          >
            <Select
              value={sort?.key ?? NONE}
              onValueChange={(key) =>
                apply((now) =>
                  edits.setTableSort(
                    now,
                    key === NONE ? null : { key, order: sort?.order },
                  ),
                )
              }
            >
              <SelectTrigger data-table-sort="">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Order of the data</SelectItem>
                {numbers.map((column) => (
                  <SelectItem key={column.key} value={column.key}>
                    {column.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
          {sort ? (
            <Choices<TableSortOrder>
              label="Order"
              value={sort.order}
              options={[
                { value: "highest-first", label: "Highest first" },
                { value: "lowest-first", label: "Lowest first" },
              ]}
              onChange={(order) =>
                apply((now) =>
                  edits.setTableSort(now, { key: sort.key, order }),
                )
              }
            />
          ) : null}
        </Setting>
      )}
      <Setting name="On a phone">
        <Choices<TableNarrow>
          label="On a phone"
          value={narrow}
          options={[
            { value: "drop", label: "Fewer columns" },
            { value: "cards", label: "A card per row" },
          ]}
          onChange={(next) => apply((now) => edits.setTableNarrow(now, next))}
        />
      </Setting>
      <TableRowPick chart={chart} stepId={null} apply={apply} />
    </Section>
  );
}

/**
 * The row the chart, or a step of its walkthrough, sets apart: one row picked, the others kept
 * as they are. Picking none turns the emphasis off.
 */
export function TableRowPick({
  chart,
  stepId,
  apply,
  emphasis = chart.emphasis,
}: {
  chart: Chart;
  stepId: string | null;
  apply: ApplyEdit;
  /** What is set apart now (a step's own emphasis). */
  emphasis?: ChartEmphasis;
}) {
  if (!isTableChart(chart)) return null;
  const xs = chartXValues(chart);
  const picks = emphasis.mode === "pick" ? (emphasis.picks ?? []) : [];
  const row =
    picks.length === 1 && picks[0]?.series === null ? picks[0].x : null;
  const at = row === null ? -1 : xs.findIndex((x) => x === row);
  return (
    <Setting name="Set apart">
      <FieldRow
        label="Set apart"
        description="The row the reader's eye goes to. A heading on the table sets apart a column."
      >
        <Select
          value={at < 0 ? NONE : String(at)}
          onValueChange={(value) => {
            const x = value === NONE ? undefined : xs[Number(value)];
            apply((now) =>
              edits.showEmphasis(
                now,
                stepId,
                x === undefined || x === null
                  ? { mode: "off" }
                  : { mode: "pick", pick: null, picks: [{ series: null, x }] },
              ),
            );
          }}
        >
          <SelectTrigger data-table-row-pick="">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>No row</SelectItem>
            {xs.map((x, index) => (
              <SelectItem key={String(x)} value={String(index)}>
                {String(x)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FieldRow>
    </Setting>
  );
}

/** A selected table column: what it draws and from which data. */
export function TableColumnInspector({
  chart,
  index,
  apply,
  onSelect,
}: {
  chart: Chart;
  index: number;
  apply: ApplyEdit;
  onSelect: (selection: ChartSheetSelection | null) => void;
}) {
  const columns = tableColumns(chart);
  const column = columns[index];
  if (!column) return null;
  if (column.series)
    return (
      <p className="m-0 text-sm text-muted-foreground">
        One value of the series column. Its name comes from the data.
      </p>
    );
  const numbers = numberColumns(chart);
  const key = `table.${index}`;
  const set = (patch: Partial<Record<keyof ChartTableColumn, unknown>>) =>
    apply((now) => edits.setTableColumn(now, index, patch), key);
  const keys =
    column.kind === "text"
      ? chart.data.columns.filter((item) => item.type !== "number")
      : numbers;
  const targetColumn = typeof column.target === "string" ? column.target : null;
  return (
    <>
      <Setting name="Kind">
        <FieldRow label="Kind" description={KIND_DETAILS[column.kind]}>
          <Select
            value={column.kind}
            onValueChange={(kind) =>
              apply(
                (now) =>
                  edits.setTableColumnKind(now, index, kind as TableColumnKind),
                key,
              )
            }
          >
            <SelectTrigger data-table-column-kind="">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TABLE_COLUMN_KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {TABLE_KIND_LABELS[kind]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldRow>
      </Setting>
      {column.kind === "line" ? (
        <Setting name="Values">
          <FieldRow
            label="Values"
            description="The columns the line runs through, in order. At least two."
          >
            <div className="flex flex-col gap-2" data-table-line-values="">
              {numbers.map((item) => (
                <SwitchRow
                  key={item.key}
                  label={item.label}
                  checked={Boolean(column.values?.includes(item.key))}
                  onChange={(on) =>
                    set({
                      values: numbers
                        .map((one) => one.key)
                        .filter((one) =>
                          one === item.key
                            ? on
                            : Boolean(column.values?.includes(one)),
                        ),
                      compare: undefined,
                    })
                  }
                />
              ))}
            </div>
          </FieldRow>
        </Setting>
      ) : (
        <Setting name="Column">
          <FieldRow label="Column" description="The data the cells show.">
            <Select
              value={column.key ?? NONE}
              onValueChange={(next) => set({ key: next })}
            >
              <SelectTrigger data-table-column-key="">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {keys.map((item) => (
                  <SelectItem key={item.key} value={item.key}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
      )}
      <Setting name="Name">
        <TextField
          label="Name"
          value={column.label ?? ""}
          placeholder={tableColumnLabel(chart, { ...column, label: null })}
          description="Empty: the name of the data column."
          commit={(label) => set({ label: label === "" ? null : label })}
        />
      </Setting>
      {column.kind === "target" || column.kind === "status" ? (
        <Setting name="Target">
          <FieldRow
            label="Target"
            description="A number, or a column that holds each row's own target."
          >
            <Select
              value={targetColumn ?? NONE}
              onValueChange={(next) =>
                set({ target: next === NONE ? 0 : next })
              }
            >
              <SelectTrigger data-table-target="">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>One number</SelectItem>
                {numbers.map((item) => (
                  <SelectItem key={item.key} value={item.key}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
          {targetColumn === null ? (
            <TextField
              label="Target value"
              numeric
              value={String(column.target ?? 0)}
              commit={numberEdit((target) => set({ target }))}
            />
          ) : null}
        </Setting>
      ) : null}
      {column.kind === "change" || column.kind === "status" ? (
        <Setting name="Good">
          <Choices<TableGood | "none">
            label="Good"
            value={column.good ?? "none"}
            options={[
              { value: "up", label: "Higher" },
              { value: "down", label: "Lower" },
              ...(column.kind === "change"
                ? [{ value: "none" as const, label: "Neither" }]
                : []),
            ]}
            onChange={(good) => set({ good: good === "none" ? null : good })}
          />
        </Setting>
      ) : null}
      <More
        holds={["Width", "Near", "On a phone", "In a text column", "Compare"]}
      >
        <Setting name="Width">
          <Choices<TableWidth>
            label="Width"
            value={column.width}
            options={(["narrow", "medium", "wide"] as const).map((value) => ({
              value,
              label: WIDTH_LABELS[value],
            }))}
            onChange={(width) => set({ width })}
          />
        </Setting>
        {column.kind === "status" ? (
          <Setting name="Near">
            <TextField
              label="Near"
              numeric
              value={String(column.near ?? 0)}
              description="How far a value may miss its target and still be near."
              commit={optionalNumberEdit((near) =>
                set({ near: near ?? undefined }),
              )}
            />
          </Setting>
        ) : null}
        {column.kind === "line" ? (
          <Setting name="Compare">
            <SwitchRow
              label="A grey line to compare with"
              checked={Boolean(column.compare)}
              disabled={(column.values?.length ?? 0) * 2 > numbers.length}
              onChange={(on) => {
                const free = numbers
                  .map((item) => item.key)
                  .filter((one) => !column.values?.includes(one));
                set({
                  compare: on
                    ? free.slice(0, column.values?.length ?? 0)
                    : undefined,
                });
              }}
            />
          </Setting>
        ) : null}
        <Setting name="On a phone">
          <SwitchRow
            label="Shown on a phone"
            checked={column.phone !== "hide"}
            onChange={(on) => set({ phone: on ? undefined : "hide" })}
          />
        </Setting>
        <Setting name="In a text column">
          <SwitchRow
            label="Shown in a text column"
            checked={column.column !== "hide"}
            onChange={(on) => set({ column: on ? undefined : "hide" })}
          />
        </Setting>
      </More>
      <ActionRow
        onRemove={() => {
          if (!apply((now) => edits.removeTableColumn(now, index)))
            onSelect(null);
        }}
      >
        <IconButton
          label="Move left"
          icon={<ArrowLeft aria-hidden="true" />}
          variant="ghost"
          size="icon-sm"
          disabled={index === 0}
          data-move="-1"
          onClick={() => {
            if (!apply((now) => edits.moveTableColumn(now, index, -1)))
              onSelect({ kind: "table-column", id: String(index - 1) });
          }}
        />
        <IconButton
          label="Move right"
          icon={<ArrowRight aria-hidden="true" />}
          variant="ghost"
          size="icon-sm"
          disabled={index === columns.length - 1}
          data-move="1"
          onClick={() => {
            if (!apply((now) => edits.moveTableColumn(now, index, 1)))
              onSelect({ kind: "table-column", id: String(index + 1) });
          }}
        />
      </ActionRow>
    </>
  );
}
