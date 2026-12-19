/**
 * DG-555: the inspector of the chart editor (`chart-editor.tsx`). It follows the selection:
 * nothing selected shows the chart's settings (form, the columns it draws, parts, panels, what
 * is on the chart, the drawing options of the form, the texts); a selected text shows its
 * field; a reference line its value, label and shade; a panel the emphasis; a series its name
 * and emphasis; an axis its title, scale, grid and date labels; a part its value or text, its width and its place; a step of the walkthrough
 * what the step shows.
 *
 * A key-figure card chart (DG-562) has no panels, marks or emphasis, so those are not shown:
 * its settings are the form, the headline and subheader, the period, the cards and the options
 * of the form, and a selected card shows its measure (`chart-editor-cards.tsx`). Its steps keep
 * a title and a narration only.
 *
 * Every control edits through `chart-edit.mjs`: the edit either gives a chart the format
 * accepts or is refused, and a refused edit is written under the field it came from. Rarely
 * used options sit behind a "More" disclosure per section, and the search field at the top
 * keeps only the settings whose name matches.
 */
import { useId, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, Search, X } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FieldRow,
  IconButton,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import {
  CHART_FORMS,
  EMPHASIS_RULES,
  TREE_RULES,
  FIGURE_VALUES,
  SERIES_FIGURE_VALUES,
  FRAME_TEXTS,
  PANEL_COLUMNS_MAX,
  PART_CHART_FORMS,
  PART_HEIGHTS,
  partRows,
  rowHeight,
  type ChartSize,
  type ColumnType,
  type EmphasisRule,
  type ChartPlaceholder,
  type FigureValue,
  type PartChartForm,
  type PartHeight,
} from "../spec/chart-schema.mjs";
import { FRAME_TEXT_LABELS } from "./chart-frame.mjs";
import {
  BASELINE_NONE,
  baselineChoices,
  firstPanel,
  panelSplitChoices,
  panelSplitPatch,
} from "./chart-panel-choices.mjs";
import { formatSheetX } from "./chart-sheet-model.mjs";
import { isCardChart, type CardPart } from "../spec/chart-card-source.mjs";
import { TREE_FORM } from "../spec/chart-tree.mjs";
import type {
  Chart,
  ChartEmphasis,
  ChartMark,
  ChartPart,
  EmphasisPick,
  StepPeriod,
} from "../spec/chart-source.mjs";
import {
  chartSeries,
  chartXValues,
  computeChartValues,
  fillChartText,
  headlineSuggestions,
  markKinds,
  panelChartValues,
  stepShowsData,
  xRank,
} from "../spec/chart-values.mjs";
import { addRefusal, heightParts } from "./chart-arrange.mjs";
import * as edits from "./chart-edit.mjs";
import type {
  ChartEditResult,
  FrameSwitch,
  PartWidth,
  TextSlot,
} from "./chart-edit.mjs";
import {
  CardChartSections,
  CardFields,
  Refusal,
  cardTextValues,
} from "./chart-editor-cards";
import {
  ActionRow,
  Choices,
  ListRow,
  More,
  SearchContext,
  Section,
  Setting,
  SwitchRow,
  TextField,
  ValueTextField,
  numberEdit,
  type ApplyEdit,
  type TextValue,
} from "./chart-editor-fields";
import {
  SizePartFields,
  SizeState,
  hiddenAt,
  partsAt,
} from "./chart-editor-sizes";
import {
  readValueSelection,
  type ChartSheetSelection,
} from "./chart-sheet-shared";
import { AxisFields, DesignSection } from "./chart-editor-design";
import {
  DESIGN_AXES,
  designAxes,
  type DesignAxis,
} from "./chart-design-options.mjs";
import { ColumnsSection } from "./chart-editor-columns";
import {
  TABLE_KIND_LABELS,
  TableColumnInspector,
  TableRowPick,
  TableSection,
} from "./chart-editor-table";
import { tableColumns } from "./chart-table-model.mjs";
import { MapSection } from "./chart-editor-map";
import { TreeSection } from "./chart-editor-tree";

export type { ApplyEdit };

export interface ChartInspectorProps {
  chart: Chart;
  selection: ChartSheetSelection | null;
  /** The step of the walkthrough the sheet shows; null for the chart as authored. */
  stepId: string | null;
  apply: ApplyEdit;
  onSelect: (selection: ChartSheetSelection | null) => void;
  /**
   * DG-562: the parts are added, moved and sized on the chart (`chart-editor-arrange.tsx`), so
   * the same controls are not here too. Off where the chart has none: a narrow preview, cards.
   */
  arranging?: boolean;
  /**
   * DG-562: the narrow preview chosen for a drawn chart. The settings then arrange that size only
   * (`chart-editor-sizes.tsx`). Null at the full width and for cards.
   */
  size?: ChartSize | null;
}

/** A part of a drawn chart, or a card of a card chart. */
type AnyPart = ChartPart | CardPart;
const partsOf = (chart: Chart) => chart.parts as AnyPart[];

// ---------------------------------------------------------------- words

const FORM_LABELS = new Map(CHART_FORMS.map((form) => [form.id, form.label]));
export const formLabel = (id: string) => FORM_LABELS.get(id) ?? id;

export const FIGURE_LABELS: Record<FigureValue, string> = {
  "below-count": "Count below the reference line",
  "lowest-last": "Lowest last value",
  "highest-last": "Highest last value",
  "average-last": "Average at the last point",
  "largest-gain": "Largest gain",
  latest: "Latest value",
  change: "Change since the first value",
  peak: "Highest value",
  total: "Total",
  low: "Lowest value",
  gap: "Gap to the reference line",
  contributor: "Largest part of the sum",
};
/** The name a series of a part is drawn under: a column's label, or the value itself. */
export const partSeriesName = (chart: Chart, key: string | undefined) =>
  (!isCardChart(chart) &&
    chart.encoding.series === null &&
    chart.data.columns.find((column) => column.key === key)?.label) ||
  (key ?? "");
/** What a key figure shows, with the series it names. */
export const figureDetail = (
  chart: Chart,
  part: Extract<ChartPart, { kind: "figure" }>,
) =>
  [FIGURE_LABELS[part.value], partSeriesName(chart, part.series)]
    .filter(Boolean)
    .join(" · ");
const RULE_LABELS: Record<EmphasisRule, string> = {
  "furthest-below-reference": "Furthest below the reference line",
  "highest-last": "Highest last value",
  "largest-change": "Largest change",
  largest: "Largest single value",
  smallest: "Smallest single value",
  latest: "Latest x value",
  "largest-driver": "Largest driver",
};
/** The values a text can name, in menu order: the heading each is listed under, its label. */
const PLACEHOLDER_LABELS: Record<ChartPlaceholder, [string, string]> = {
  "largest.name": ["Single values", "Largest value, name"],
  "largest.value": ["Single values", "Largest value"],
  "largest.at": ["Single values", "Largest value, where"],
  "smallest.name": ["Single values", "Smallest value, name"],
  "smallest.value": ["Single values", "Smallest value"],
  "smallest.at": ["Single values", "Smallest value, where"],
  "values.count": ["Single values", "Number of values"],
  "contributor.name": ["Single values", "Largest part, name"],
  "contributor.value": ["Single values", "Largest part"],
  "contributor.share": ["Single values", "Largest part, percent"],
  "latest.name": ["One series", "Series, name"],
  "latest.value": ["One series", "Latest value"],
  "latest.at": ["One series", "Latest value, where"],
  "change.text": ["One series", "Change, in words"],
  "change.value": ["One series", "Change"],
  "change.percent": ["One series", "Change, percent"],
  "change.from": ["One series", "Change since"],
  "emphasis.name": ["One series", "Emphasised series, name"],
  "emphasis.value": ["One series", "Emphasised value"],
  "emphasis.at": ["One series", "Emphasised value, where"],
  "reference.value": ["Reference line", "Reference line, value"],
  "reference.label": ["Reference line", "Reference line, label"],
  "gap.text": ["Reference line", "Gap to the line, in words"],
  "gap.value": ["Reference line", "Gap to the line"],
  "values.below": ["Reference line", "Values below the line"],
  "below.count": ["Reference line", "Series below the line"],
  "series.count": ["All series", "Number of series"],
  "lowest.name": ["All series", "Lowest last value, name"],
  "lowest.value": ["All series", "Lowest last value"],
  "highest.name": ["All series", "Highest last value, name"],
  "highest.value": ["All series", "Highest last value"],
  "average.last": ["All series", "Average at the last point"],
  "gain.name": ["All series", "Largest gain, name"],
  "gain.value": ["All series", "Largest gain"],
  "driver.name": ["Driver tree", "Largest driver, name"],
  "driver.effect": ["Driver tree", "Largest driver, effect on the top"],
  "driver.top": ["Driver tree", "Top item, name"],
};
export const WIDTH_LABELS: Record<PartWidth, string> = {
  quarter: "Quarter",
  third: "Third",
  half: "Half",
  "two-thirds": "Two thirds",
  "three-quarters": "Three quarters",
  full: "Full",
};
export const HEIGHT_LABELS: Record<PartHeight, string> = {
  short: "Short",
  medium: "Medium",
  tall: "Tall",
};
export const PART_LABELS = {
  figure: "Key figure",
  card: "Key-figure card",
  chart: "Chart",
  text: "Short text",
} as const;
const MARK_LABELS = {
  "reference-line": "Reference line",
  range: "Shaded range",
  note: "Note at a point",
  target: "Target per row",
} as const;
const SLOT_LABELS: Record<TextSlot, string> = {
  headline: FRAME_TEXT_LABELS.headline,
  subheader: FRAME_TEXT_LABELS.subheader,
  note: FRAME_TEXT_LABELS.note,
  source: FRAME_TEXT_LABELS.source,
  byline: FRAME_TEXT_LABELS.byline,
};
/** The written texts taken as written: no placeholders. */
const LITERAL_SLOTS: readonly TextSlot[] = ["source", "byline"];

/** What a mark is, in a list: its label, value or text. */
function markSummary(mark: ChartMark, unit: string | null): string {
  if (mark.kind === "reference-line")
    return [mark.label, mark.value, unit]
      .filter((item) => item !== "" && item !== null)
      .join(" ");
  if (mark.kind === "range") return mark.label || `${mark.from} to ${mark.to}`;
  if (mark.kind === "target") return mark.label || mark.column;
  return mark.text;
}

/** The title of the inspector for a selection. */
export function inspectorTitle(
  chart: Chart,
  selection: ChartSheetSelection | null,
  stepId: string | null,
): string {
  if (!selection) {
    const step = chart.steps.find((item) => item.id === stepId);
    return step
      ? `Step · ${step.title || "Untitled"}`
      : `Chart · ${formLabel(chart.form)}`;
  }
  if (selection.kind === "headline" || selection.kind === "subheader")
    return "Headline and subheader";
  if (selection.kind === "source") return "Source line";
  if (selection.kind === "note") return "Note";
  if (selection.kind === "byline") return "Byline";
  if (selection.kind === "download" || selection.kind === "logo")
    return FRAME_TEXT_LABELS[selection.kind];
  if (selection.kind === "panel") return `${selection.id ?? ""} · Panel`;
  if (selection.kind === "series") {
    const series = isCardChart(chart)
      ? undefined
      : chartSeries(chart).find((item) => item.key === selection.id);
    return `${series?.name ?? selection.id ?? ""} · Series`;
  }
  if (selection.kind === "value") {
    const value = readValueSelection(selection.id);
    const series = isCardChart(chart)
      ? undefined
      : chartSeries(chart).find((item) => item.key === value?.series);
    return `${series?.name ?? value?.series ?? ""} · ${value?.x ?? ""}`;
  }
  if (selection.kind === "table-column") {
    const column = isCardChart(chart)
      ? undefined
      : tableColumns(chart)[Number(selection.id)];
    return column ? `${TABLE_KIND_LABELS[column.kind]} · Column` : "Column";
  }
  if (selection.kind === "axis")
    return DESIGN_AXES[selection.id as DesignAxis] ?? "Axis";
  if (selection.kind === "mark") {
    const mark = chart.marks.find((item) => item.id === selection.id);
    return mark ? MARK_LABELS[mark.kind] : "Mark";
  }
  const part = partsOf(chart).find((item) => item.id === selection.id);
  return part ? `${PART_LABELS[part.kind]} · Part` : "Part";
}

/**
 * The values a panel title can name (DG-563): those of the first panel's own data, and its name.
 */
function panelTextValues(chart: Chart): TextValue[] {
  const panel = firstPanel(chart);
  if (!panel) return [];
  const values = panelChartValues(chart, panel.key, { name: panel.name });
  return [
    {
      name: "panel.name",
      label: "Panel, name",
      group: "Panel",
      shown: panel.name,
    },
    ...Object.entries(PLACEHOLDER_LABELS).map(([name, [group, label]]) => {
      const filled = fillChartText(`{${name}}`, values);
      return {
        name,
        label,
        group,
        shown: filled.unresolved.length > 0 ? "" : filled.text,
      };
    }),
  ];
}

/** The values a text of the chart can name in braces (`partId`: the sentence of that card). */
function textValues(chart: Chart, partId?: string): TextValue[] {
  if (isCardChart(chart)) return cardTextValues(chart, partId);
  const values = computeChartValues(chart);
  return Object.entries(PLACEHOLDER_LABELS).map(([name, [group, label]]) => {
    const filled = fillChartText(`{${name}}`, values);
    return {
      name,
      label,
      group,
      shown: filled.unresolved.length > 0 ? "" : filled.text,
    };
  });
}

// ---------------------------------------------------------------- texts

/**
 * A frame text's switch in its settings entry (DG-562): selecting the text on the chart, or its
 * name in the sheet's "Hidden:" line, opens the entry, so a hidden text is switched on here.
 */
function TextSwitch({
  chart,
  slot,
  apply,
}: Pick<ChartInspectorProps, "chart" | "apply"> & {
  slot: TextSlot | FrameSwitch;
}) {
  return (
    <div className="mb-2">
      <SwitchRow
        label={`Show the ${FRAME_TEXT_LABELS[slot].toLowerCase()}`}
        checked={chart.text[slot].show}
        onChange={(show) => apply((now) => edits.setTextShown(now, slot, show))}
      />
    </div>
  );
}

/** The settings entry of the data download or the logo: a switch only. */
function SwitchInspector({
  chart,
  slot,
  apply,
}: Pick<ChartInspectorProps, "chart" | "apply"> & { slot: FrameSwitch }) {
  return (
    <Setting name={FRAME_TEXT_LABELS[slot]}>
      <TextSwitch chart={chart} slot={slot} apply={apply} />
    </Setting>
  );
}

function TextsInspector({
  chart,
  slots,
  apply,
}: Pick<ChartInspectorProps, "chart" | "apply"> & { slots: TextSlot[] }) {
  return (
    <>
      {slots.map((slot) => {
        const commit = (text: string) =>
          apply((now) => edits.setTextSlot(now, slot, text), `text.${slot}`);
        return (
          <Setting key={slot} name={SLOT_LABELS[slot]}>
            <TextSwitch chart={chart} slot={slot} apply={apply} />
            {LITERAL_SLOTS.includes(slot) ? (
              <TextField
                label={SLOT_LABELS[slot]}
                value={chart.text[slot].text}
                multiline
                commit={commit}
              />
            ) : (
              <ValueTextField
                values={textValues(chart)}
                suggestions={
                  slot === "headline" ? headlineSuggestions(chart) : undefined
                }
                label={SLOT_LABELS[slot]}
                value={chart.text[slot].text}
                commit={commit}
              />
            )}
          </Setting>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- emphasis

type EmphasisChoice = "rule" | "pick" | "off";

function EmphasisFields({
  chart,
  emphasis,
  onChange,
  pickLabel = "One series",
  pick,
}: {
  chart: Chart;
  emphasis: ChartEmphasis;
  onChange: (emphasis: Partial<ChartEmphasis>) => void;
  pickLabel?: string;
  /** The series "pick" names; absent, a list offers every series. */
  pick?: string;
}) {
  const series = chartSeries(chart);
  const hasLine = chart.marks.some((mark) => mark.kind === "reference-line");
  // DG-565: a driver tree is set apart by the rules that read a tree, every other form by the rest.
  const tree = chart.form === TREE_FORM;
  const rules = EMPHASIS_RULES.filter(
    (rule) =>
      TREE_RULES.includes(rule) === tree &&
      (hasLine || rule !== "furthest-below-reference"),
  );
  const now = computeChartValues(chart).emphasis;
  // DG-563: the values the toolbar set apart, listed here to be taken out again.
  const picks = pick === undefined ? (emphasis.picks ?? []) : [];
  return (
    <>
      <Setting name="Emphasis">
        <Choices<EmphasisChoice>
          label="Emphasis"
          value={emphasis.mode}
          options={[
            { value: "rule", label: "By rule" },
            { value: "pick", label: picks.length ? "Picked" : pickLabel },
            { value: "off", label: "Off" },
          ]}
          onChange={(mode) =>
            onChange(
              mode === "rule"
                ? { mode, rule: emphasis.rule ?? rules[0] ?? "highest-last" }
                : mode === "pick"
                  ? {
                      mode,
                      pick: pick ?? emphasis.pick ?? series[0]?.key ?? "",
                    }
                  : { mode },
            )
          }
        />
      </Setting>
      {emphasis.mode === "rule" ? (
        <Setting name="Rule">
          <FieldRow
            label="Rule"
            description={
              now?.name
                ? `Now ${now.name}. It moves when the data or the line moves.`
                : undefined
            }
          >
            <Select
              value={emphasis.rule ?? undefined}
              onValueChange={(rule) =>
                onChange({ mode: "rule", rule: rule as EmphasisRule })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {rules.map((rule) => (
                  <SelectItem key={rule} value={rule}>
                    {RULE_LABELS[rule]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
      ) : null}
      {emphasis.mode === "pick" && picks.length ? (
        <Setting name="Picked">
          <FieldRow
            label="Picked"
            description="Each stays in colour. Select a value on the chart to add one."
          >
            <ul className="flex flex-col" data-emphasis-picks="">
              {picks.map((item, index) => (
                <li
                  key={`${item.series ?? ""}|${String(item.x ?? "")}`}
                  className="flex items-center justify-between gap-2 text-sm"
                >
                  <span className="truncate">{pickName(chart, item)}</span>
                  <IconButton
                    label="Take out of the story"
                    icon={<X aria-hidden="true" />}
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => {
                      const rest = picks.filter((_, at) => at !== index);
                      onChange(
                        rest.length
                          ? { mode: "pick", picks: rest }
                          : { mode: "off" },
                      );
                    }}
                  />
                </li>
              ))}
            </ul>
          </FieldRow>
        </Setting>
      ) : null}
      {emphasis.mode === "pick" && pick === undefined && !picks.length ? (
        <Setting name="Series">
          <FieldRow
            label="Series"
            description="It stays in colour, whatever the data says."
          >
            <Select
              value={emphasis.pick ?? undefined}
              onValueChange={(key) => onChange({ mode: "pick", pick: key })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {series.map((item) => (
                  <SelectItem key={item.key} value={item.key}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
      ) : null}
    </>
  );
}

/** One picked thing as the inspector names it: the series, the x value, or both. */
function pickName(chart: Chart, item: EmphasisPick): string {
  const series = item.series
    ? (chartSeries(chart).find((one) => one.key === item.series)?.name ??
      item.series)
    : null;
  return [
    series,
    item.x === null || item.x === undefined ? null : String(item.x),
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

/** The emphasis of what is shown (the step, or the chart), with one series to pick: the selected. */
function OneEmphasisFields({
  chart,
  stepId,
  pick,
  apply,
}: Pick<ChartInspectorProps, "chart" | "stepId" | "apply"> & { pick: string }) {
  const { emphasis } = edits.shownState(chart, stepId);
  return (
    <EmphasisFields
      chart={chart}
      emphasis={
        emphasis.mode === "pick" && emphasis.pick !== pick
          ? { ...emphasis, mode: "off" }
          : emphasis
      }
      pickLabel="This one"
      pick={pick}
      onChange={(next) =>
        apply((now) => edits.showEmphasis(now, stepId ?? null, next))
      }
    />
  );
}

// ---------------------------------------------------------------- one selected thing

function MarkInspector({
  chart,
  mark,
  apply,
  onSelect,
}: Pick<ChartInspectorProps, "chart" | "apply" | "onSelect"> & {
  mark: ChartMark;
}) {
  const set = (patch: edits.MarkPatch, field: string) =>
    apply(
      (now) => edits.setMark(now, mark.id, patch),
      `mark.${mark.id}.${field}`,
    );
  const unit = computeChartValues(chart).unit;
  return (
    <>
      {mark.kind === "note" ? (
        <Setting name="Text">
          <TextField
            label="Text"
            value={mark.text}
            multiline
            commit={(text) => set({ text }, "text")}
          />
        </Setting>
      ) : (
        <Setting name="Label">
          <TextField
            label="Label"
            value={mark.label}
            commit={(label) => set({ label }, "label")}
          />
        </Setting>
      )}
      {mark.kind === "reference-line" ? (
        <>
          <Setting name="Value">
            <TextField
              label={unit ? `Value, in ${unit}` : "Value"}
              value={String(mark.value)}
              numeric
              description="Or drag the line on the chart."
              commit={numberEdit((value) => set({ value }, "value"))}
            />
          </Setting>
          <Setting name="Shade">
            <Choices
              label="Shade"
              value={mark.shade}
              options={[
                { value: "off", label: "Off" },
                { value: "below", label: "Below" },
                { value: "above", label: "Above" },
                { value: "good-above", label: "Good above" },
                { value: "good-below", label: "Good below" },
              ]}
              onChange={(shade) => set({ shade }, "shade")}
            />
            {mark.shade.startsWith("good-") ? (
              <p className="text-xs text-muted-foreground">
                Fills between the line and this value: the good side in the
                story colour, the other in red. With several lines, it follows
                the emphasised one.
              </p>
            ) : null}
          </Setting>
        </>
      ) : null}
      {mark.kind === "target" ? (
        <Setting name="Column">
          <Choices
            label="Column"
            value={mark.column}
            options={edits.targetColumns(chart).map((column) => ({
              value: column.key,
              label: column.label || column.key,
            }))}
            onChange={(column) => set({ column }, "column")}
          />
          <p className="text-xs text-muted-foreground">
            {chart.encoding.series === null
              ? "Each row's value in this column is drawn as a tick at its bar or point. Drag a tick, or type the values in the Data view."
              : "Each row's value in this column is drawn as a tick, for the one series a panel draws, else for the emphasised series; with several series and none emphasised, none is drawn. Drag a tick, or type the values in the Data view."}
          </p>
        </Setting>
      ) : null}
      {mark.kind === "range" && mark.axis === "y" ? (
        <>
          <Setting name="From">
            <TextField
              label="From"
              value={String(mark.from)}
              numeric
              commit={numberEdit((from) => set({ from }, "from"))}
            />
          </Setting>
          <Setting name="To">
            <TextField
              label="To"
              value={String(mark.to)}
              numeric
              commit={numberEdit((to) => set({ to }, "to"))}
            />
          </Setting>
        </>
      ) : null}
      <ActionRow
        onRemove={() => {
          if (!apply((now) => edits.removeMark(now, mark.id))) onSelect(null);
        }}
      />
    </>
  );
}

/**
 * A selected series: its name (a value column's name; a series named by the data is renamed in
 * the data), the emphasis on it, and taking a value column off the chart.
 */
function SeriesInspector({
  chart,
  seriesKey,
  stepId,
  apply,
  onSelect,
}: Pick<ChartInspectorProps, "chart" | "stepId" | "apply" | "onSelect"> & {
  seriesKey: string;
}) {
  const byColumn = chart.encoding.series === null;
  const column = byColumn
    ? chart.data.columns.findIndex((item) => item.key === seriesKey)
    : -1;
  const from = chart.data.columns.find(
    (item) => item.key === chart.encoding.series,
  );
  return (
    <>
      <Setting name="Name">
        {column >= 0 ? (
          <TextField
            label="Name"
            value={chart.data.columns[column]?.label ?? ""}
            description="The name of its value column, everywhere the chart shows it."
            commit={(label) =>
              apply(
                (now) => edits.renameColumn(now, column, label),
                `series.${seriesKey}.name`,
              )
            }
          />
        ) : (
          <FieldRow
            label="Name"
            description={`Named by the data, in the column ${from?.label ?? ""}. Change it in the Data view.`}
          >
            <span data-series-name="">{seriesKey}</span>
          </FieldRow>
        )}
      </Setting>
      <OneEmphasisFields
        chart={chart}
        stepId={stepId}
        pick={seriesKey}
        apply={apply}
      />
      {column >= 0 && chart.encoding.y.length > 1 ? (
        <ActionRow
          onRemove={() => {
            const y = chart.encoding.y.filter((key) => key !== seriesKey);
            if (!apply((now) => edits.setEncoding(now, { y }))) onSelect(null);
          }}
        />
      ) : null}
    </>
  );
}

function PartInspector({
  chart,
  part,
  apply,
  onSelect,
  arranging,
  size,
}: Pick<
  ChartInspectorProps,
  "chart" | "apply" | "onSelect" | "arranging" | "size"
> & {
  part: AnyPart;
}) {
  const set = (patch: edits.PartPatch, field: string) =>
    apply(
      (now) => edits.setPart(now, part.id, patch),
      `part.${part.id}.${field}`,
    );
  const index = chart.parts.findIndex((item) => item.id === part.id);
  const content = (
    <>
      {part.kind === "card" && isCardChart(chart) ? (
        <CardFields chart={chart} part={part} apply={apply} />
      ) : null}
      {part.kind === "figure" && !isCardChart(chart) ? (
        <FigurePartFields chart={chart} part={part} set={set} />
      ) : null}
      {part.kind === "chart" && !isCardChart(chart) ? (
        <ChartPartFields chart={chart} part={part} set={set} />
      ) : null}
      {part.kind === "text" ? (
        <Setting name="Text">
          <ValueTextField
            values={textValues(chart)}
            label="Text"
            value={part.text}
            commit={(text) => set({ text }, "text")}
          />
        </Setting>
      ) : null}
    </>
  );
  if (size && part.kind !== "card" && !isCardChart(chart))
    return (
      <>
        {content}
        <SizePartFields chart={chart} part={part} size={size} apply={apply} />
      </>
    );
  return (
    <>
      {content}
      <Setting name="Width on a wide page">
        <Choices<PartWidth>
          label="Width on a wide page"
          value={part.width}
          options={edits
            .partWidths(part.kind)
            .map((value) => ({ value, label: WIDTH_LABELS[value] }))}
          onChange={(width) => set({ width }, "width")}
        />
      </Setting>
      {part.kind === "chart" && !isCardChart(chart) && !arranging ? (
        <Setting name="Row height">
          <Choices<PartHeight>
            label="Row height"
            value={
              rowHeight(
                partRows(chart.parts).find((row) =>
                  row.some((item) => item.id === part.id),
                ) ?? [],
              ) ?? "medium"
            }
            options={PART_HEIGHTS.map((value) => ({
              value,
              label: HEIGHT_LABELS[value],
            }))}
            onChange={(height) =>
              apply((now) =>
                edits.setParts(now, heightParts(now.parts, part.id, height)),
              )
            }
          />
        </Setting>
      ) : null}
      {part.kind !== "chart" && isCardChart(chart) ? (
        <Setting name="On a phone">
          <Choices
            label="On a phone"
            value={part.phone}
            options={[
              { value: "show", label: "Show" },
              { value: "hide", label: "Hide" },
            ]}
            onChange={(phone) => set({ phone }, "phone")}
          />
        </Setting>
      ) : null}
      <ActionRow
        onRemove={
          part.kind === "chart" &&
          chart.parts.filter((item) => item.kind === "chart").length === 1
            ? undefined
            : () => {
                if (!apply((now) => edits.removePart(now, part.id)))
                  onSelect(null);
              }
        }
      >
        {arranging ? null : (
          <>
            <IconButton
              label="Move earlier"
              icon={<ArrowUp aria-hidden="true" />}
              variant="ghost"
              size="icon-sm"
              disabled={index <= 0}
              data-move="earlier"
              onClick={() => apply((now) => edits.movePart(now, part.id, -1))}
            />
            <IconButton
              label="Move later"
              icon={<ArrowDown aria-hidden="true" />}
              variant="ghost"
              size="icon-sm"
              disabled={index >= chart.parts.length - 1}
              data-move="later"
              onClick={() => apply((now) => edits.movePart(now, part.id, 1))}
            />
          </>
        )}
      </ActionRow>
    </>
  );
}

/** The one series a part is about; nothing to choose in a chart of one series (DG-562). */
function PartSeriesField({
  chart,
  none,
  value,
  onChange,
}: {
  chart: Chart;
  /** What no series means, when that is a choice of its own. */
  none?: string;
  value: string | undefined;
  onChange: (series: string | null) => unknown;
}) {
  const series = chartSeries(chart);
  if (series.length < 2) return null;
  return (
    <Setting name="Series">
      <FieldRow label="Series">
        <Select
          value={value ?? (none ? SAME : series[0]?.key)}
          onValueChange={(next) => onChange(next === SAME ? null : next)}
        >
          <SelectTrigger data-part-series="">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {none ? <SelectItem value={SAME}>{none}</SelectItem> : null}
            {series.map((item) => (
              <SelectItem key={item.key} value={item.key}>
                {item.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FieldRow>
    </Setting>
  );
}

/** Of a key figure: what it shows, and the series where it is about one. */
function FigurePartFields({
  chart,
  part,
  set,
}: {
  chart: Chart;
  part: Extract<ChartPart, { kind: "figure" }>;
  set: (patch: edits.PartPatch, field: string) => unknown;
}) {
  return (
    <>
      <Setting name="Value">
        <FieldRow label="Value">
          <Select
            value={part.value}
            onValueChange={(value) =>
              set({ value: value as FigureValue }, "value")
            }
          >
            <SelectTrigger data-figure-value="">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FIGURE_VALUES.map((value) => (
                <SelectItem key={value} value={value}>
                  {FIGURE_LABELS[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldRow>
      </Setting>
      {(SERIES_FIGURE_VALUES as readonly string[]).includes(part.value) ? (
        <PartSeriesField
          chart={chart}
          value={part.series}
          onChange={(series) => set({ series }, "series")}
        />
      ) : null}
    </>
  );
}

const CHART_PART_FORM_LABELS: Record<PartChartForm, string> = {
  line: "Line",
  columns: "Columns",
  bars: "Bars",
  "table-with-small-charts": "Table",
};
const SAME = "__chart__";

/**
 * Of a chart part (DG-562): the form it draws (the chart's own, or a line, columns or bars) and
 * the series (all, or one: a small chart).
 */
function ChartPartFields({
  chart,
  part,
  set,
}: {
  chart: Chart;
  part: Extract<ChartPart, { kind: "chart" }>;
  set: (patch: edits.PartPatch, field: string) => unknown;
}) {
  return (
    <>
      <Setting name="Draws as">
        <FieldRow label="Draws as">
          <Select
            value={part.form ?? SAME}
            onValueChange={(value) =>
              set(
                { form: value === SAME ? null : (value as PartChartForm) },
                "form",
              )
            }
          >
            <SelectTrigger data-part-form="">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={SAME}>
                {`The chart's form (${formLabel(chart.form)})`}
              </SelectItem>
              {PART_CHART_FORMS.map((form) => (
                <SelectItem key={form} value={form}>
                  {CHART_PART_FORM_LABELS[form]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldRow>
      </Setting>
      <PartSeriesField
        chart={chart}
        none="All series"
        value={part.series}
        onChange={(series) => set({ series }, "series")}
      />
    </>
  );
}

/** What tells a part from the others of its kind: its value, text, title, width, form or series. */
const partDetail = (chart: Chart, part: AnyPart, width = true) =>
  part.kind === "figure"
    ? figureDetail(chart, part)
    : part.kind === "text"
      ? part.text
      : part.kind === "card"
        ? part.title ||
          (isCardChart(chart) &&
            chart.measures.find((item) => item.id === part.measure)?.label) ||
          part.measure
        : [
            width ? WIDTH_LABELS[part.width] : "",
            part.form ? CHART_PART_FORM_LABELS[part.form] : "",
            partSeriesName(chart, part.series),
          ]
            .filter(Boolean)
            .join(" · ");
/** A part in a list to choose from: its kind and what tells it apart, a long text cut. */
const partName = (chart: Chart, part: AnyPart) => {
  const detail = partDetail(chart, part);
  return `${PART_LABELS[part.kind]} · ${
    detail.length > 40 ? `${detail.slice(0, 39).trimEnd()}…` : detail
  }`;
};
/** The choice of no part; a part ID starts with a letter. */
const NO_FOCUS = "__none__";

/** The open end of a step's period. */
const OPEN_END = "__open__";
const PERIOD_ENDS = [
  ["from", "From", "Start of the data"],
  ["to", "To", "End of the data"],
] as const;

/**
 * What a step can leave out of the data (DG-558): the series, when a chart part draws several of
 * them, and the x values. Nothing where no chart part has a value axis that can stay still.
 */
export function stepData(chart: Chart): {
  series: ReturnType<typeof chartSeries>;
  x: (string | number)[];
  type: ColumnType | null;
} {
  if (isCardChart(chart)) return { series: [], x: [], type: null };
  const charts = chart.parts.filter(
    (part) => part.kind === "chart" && stepShowsData(part.form ?? chart.form),
  );
  const type = chart.data.columns.find(
    (column) => column.key === chart.encoding.x,
  )?.type;
  if (charts.length === 0 || !type) return { series: [], x: [], type: null };
  const series = chartSeries(chart);
  const x = chartXValues(chart);
  const rank = xRank(type, x);
  const order = new Map(x.map((value) => [value, rank(value) ?? 0]));
  const before = (a: string | number, b: string | number) => {
    const [left, right] = [order.get(a) ?? 0, order.get(b) ?? 0];
    return left < right ? -1 : left > right ? 1 : 0;
  };
  return {
    series:
      series.length > 1 &&
      charts.some((part) => part.kind === "chart" && !part.series)
        ? series
        : [],
    x: x.length > 1 ? x.sort(before) : [],
    type,
  };
}

/** The series a step shows, each with a switch, and the two ends of its period (DG-558). */
function StepDataFields({
  data: { series, x, type },
  shown,
  onChange,
}: {
  data: ReturnType<typeof stepData>;
  shown: edits.StepShown;
  onChange: (state: Partial<edits.StepShown>) => unknown;
}) {
  const listed = shown.series ?? series.map((item) => item.key);
  const period: StepPeriod = shown.period ?? { from: null, to: null };
  const placeOf = (end: string | number | null, open: number) =>
    end === null ? open : x.indexOf(end);
  // Only the ends that keep the period running forward can be chosen.
  const choices = {
    from: x.slice(0, placeOf(period.to, x.length - 1) + 1),
    to: x.slice(placeOf(period.from, 0)),
  };
  return (
    <>
      {series.map((item) => (
        <Setting key={item.key} name={item.name}>
          <SwitchRow
            label={`Series: ${item.name}`}
            checked={listed.includes(item.key)}
            // A step shows at least one series.
            disabled={listed.length === 1 && listed.includes(item.key)}
            onChange={(on) =>
              onChange({
                series: on
                  ? [...listed, item.key]
                  : listed.filter((key) => key !== item.key),
              })
            }
          />
        </Setting>
      ))}
      {x.length > 0 && type
        ? PERIOD_ENDS.map(([end, label, open]) => (
            <Setting key={end} name={label}>
              <FieldRow label={label}>
                <Select
                  value={period[end] === null ? OPEN_END : String(period[end])}
                  onValueChange={(value) =>
                    onChange({
                      period: {
                        ...period,
                        [end]: x.find((item) => String(item) === value) ?? null,
                      },
                    })
                  }
                >
                  <SelectTrigger data-step-period={end}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={OPEN_END}>{open}</SelectItem>
                    {choices[end].map((item) => (
                      <SelectItem key={String(item)} value={String(item)}>
                        {formatSheetX(item, type)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldRow>
            </Setting>
          ))
        : null}
    </>
  );
}

/** What a step of the walkthrough says and shows. */
function StepInspector({
  chart,
  stepId,
  apply,
}: Pick<ChartInspectorProps, "chart" | "apply"> & { stepId: string }) {
  const step = chart.steps.find((item) => item.id === stepId);
  if (!step) return null;
  const cards = isCardChart(chart);
  const parts: AnyPart[] = partsOf(chart);
  const shown = edits.shownState(chart, stepId);
  const unit = computeChartValues(chart).unit;
  const data = stepData(chart);
  return (
    <>
      <Setting name="Title">
        <TextField
          label="Title"
          value={step.title}
          commit={(title) =>
            apply(
              (now) => edits.renameStep(now, stepId, title),
              `step.${stepId}.title`,
            )
          }
        />
      </Setting>
      <Setting name="Narration">
        <TextField
          label="Narration"
          value={step.narration}
          multiline
          commit={(text) =>
            apply(
              (now) => edits.setStepNarration(now, stepId, text),
              `step.${stepId}.narration`,
            )
          }
        />
      </Setting>
      {chart.marks.length > 0 ||
      parts.length > 1 ||
      data.series.length > 0 ||
      data.x.length > 0 ? (
        <Section
          title="This step shows"
          names={[
            ...(parts.length > 1 ? ["In focus"] : []),
            ...data.series.map((item) => item.name),
            ...(data.x.length > 0 ? PERIOD_ENDS.map(([, label]) => label) : []),
            ...chart.marks.map((m) => markSummary(m, unit)),
          ]}
        >
          {parts.length > 1 ? (
            <Setting name="In focus">
              <FieldRow
                label="In focus"
                description={
                  shown.focus ? "The other parts are dimmed." : undefined
                }
              >
                <Select
                  value={shown.focus ?? NO_FOCUS}
                  onValueChange={(id) =>
                    apply((now) =>
                      edits.setStepState(now, stepId, {
                        focus: id === NO_FOCUS ? null : id,
                      }),
                    )
                  }
                >
                  <SelectTrigger data-step-focus="">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_FOCUS}>The whole chart</SelectItem>
                    {parts.map((part) => (
                      <SelectItem key={part.id} value={part.id}>
                        {partName(chart, part)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldRow>
            </Setting>
          ) : null}
          <StepDataFields
            data={data}
            shown={shown}
            onChange={(state) =>
              apply((now) => edits.setStepState(now, stepId, state))
            }
          />
          {chart.marks.map((mark) => (
            <Setting key={mark.id} name={markSummary(mark, unit)}>
              <SwitchRow
                label={`${MARK_LABELS[mark.kind]}: ${markSummary(mark, unit)}`}
                checked={shown.marks.includes(mark.id)}
                onChange={(on) =>
                  apply((now) =>
                    edits.setStepState(now, stepId, {
                      marks: on
                        ? [...shown.marks, mark.id]
                        : shown.marks.filter((id) => id !== mark.id),
                    }),
                  )
                }
              />
            </Setting>
          ))}
        </Section>
      ) : null}
      {cards ? null : (
        <TableRowPick
          chart={chart}
          stepId={stepId}
          apply={apply}
          emphasis={shown.emphasis}
        />
      )}
      {cards ? null : (
        <EmphasisFields
          chart={chart}
          emphasis={shown.emphasis}
          onChange={(emphasis) =>
            apply((now) => edits.showEmphasis(now, stepId, emphasis))
          }
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- the chart's settings

/** The panel columns choice for as many as the width holds. */
const COLUMNS_AUTO = "auto";
export const ADD_PARTS = [
  ["figure", "Key figure", "One number from the data, with its label"],
  ["text", "Short text", "A few sentences beside or under the chart"],
  ["chart", "Second chart", "The same data again, beside the first"],
  ["small-chart", "Small chart", "One series, drawn small, beside the others"],
] as const;
const ADD_CARD_PARTS = [
  ["card", "Key-figure card", "A measure that has no card yet"],
  ["text", "Short text", "A few sentences beside the cards"],
] as const;
type AddPartKind =
  (typeof ADD_PARTS)[number][0] | (typeof ADD_CARD_PARTS)[number][0];

/**
 * The edit that adds a part from the Add menu. A small chart (DG-562) is a third-wide chart part
 * that draws the first series no chart part draws alone yet.
 */
function addPartEdit(kind: AddPartKind) {
  if (kind !== "small-chart") return (now: Chart) => edits.addPart(now, kind);
  return (now: Chart) => {
    return edits.addPart(now, "chart", {
      width: "third",
      series: edits.smallChartSeries(now),
    });
  };
}
const ADD_MARKS = [
  ["reference-line", "A target, limit or average to read against"],
  ["range", "A period or a band of values"],
  ["note", "One sentence where it happened"],
  ["target", "A goal for every row, read against its bar or point"],
] as const;

function ChartSettings({
  chart,
  apply,
  onSelect,
  arranging,
  size,
}: Pick<
  ChartInspectorProps,
  "chart" | "apply" | "onSelect" | "arranging" | "size"
>) {
  const values = computeChartValues(chart);
  // Only what the form draws: a pie has no axis for a line, a note points at a line's value.
  const kinds = markKinds(chart.form);
  const addMarks = ADD_MARKS.filter(([kind]) => kinds.includes(kind));
  const cards = isCardChart(chart) ? chart : null;
  const narrow = cards ? null : (size ?? null);
  const parts: AnyPart[] = narrow ? partsAt(chart, narrow) : partsOf(chart);
  const drawnSeries = cards ? [] : chartSeries(chart);
  const split = cards ? null : panelSplitChoices(chart);
  const baselines = cards ? [] : baselineChoices(chart);
  const chartAxes = cards ? [] : designAxes(chart);
  const [formRefusal, setFormRefusal] = useState<string | null>(null);
  const rowDetail = (part: AnyPart) => {
    const detail = partDetail(chart, part, !narrow);
    return narrow && hiddenAt(part, narrow)
      ? ["Hidden", detail].filter(Boolean).join(" · ")
      : detail;
  };
  /** Makes an edit that adds a thing, and selects the thing it added. */
  const addAndSelect = (
    edit: (chart: Chart) => ChartEditResult,
    kind: "part" | "mark",
  ) => {
    const list = (from: Chart): { id: string }[] =>
      kind === "part" ? from.parts : from.marks;
    const before = new Set(list(chart).map((item) => item.id));
    let added: string | undefined;
    const refused = apply((now) => {
      const result = edit(now);
      if (result.chart)
        added = list(result.chart).find((item) => !before.has(item.id))?.id;
      return result;
    });
    if (!refused && added) onSelect({ kind, id: added });
    return refused ? (refused[0]?.message ?? "This cannot be added.") : null;
  };
  const [partRefusal, setPartRefusal] = useState<string | null>(null);
  return (
    <>
      <Section title="Form" names={["Form", "Change form", "Name"]}>
        <Setting name="Change form">
          <div className="flex items-center justify-between gap-3">
            <span data-form-name="">{formLabel(chart.form)}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary" size="sm" data-change-form="">
                  Change form
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="max-h-80 overflow-y-auto"
              >
                {CHART_FORMS.filter(
                  (form) => form.buildable && Boolean(form.card) === !!cards,
                ).map((form) => (
                  <DropdownMenuItem
                    key={form.id}
                    data-form={form.id}
                    onSelect={() => {
                      const refused = apply((now) =>
                        edits.setForm(now, form.id),
                      );
                      setFormRefusal(
                        refused
                          ? `${form.label}: ${refused[0]?.message ?? "this form does not fit the chart."}`
                          : null,
                      );
                    }}
                  >
                    {form.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Refusal message={formRefusal} />
        </Setting>
        <More>
          <Setting name="Name">
            <TextField
              label="Name"
              value={chart.title}
              description="What the chart is called in lists. The reader sees the headline."
              commit={(title) =>
                apply((now) => edits.setTitle(now, title), "title")
              }
            />
          </Setting>
        </More>
      </Section>

      {cards ? null : <ColumnsSection chart={chart} apply={apply} />}
      {cards ? null : (
        <TableSection chart={chart} apply={apply} onSelect={onSelect} />
      )}
      {cards ? null : <MapSection chart={chart} apply={apply} />}
      {cards ? null : <TreeSection chart={chart} apply={apply} />}

      {cards ? (
        <Section
          title="Headline and subheader"
          names={["Headline and subheader", "Headline", "Subheader"]}
        >
          <TextsInspector
            chart={chart}
            apply={apply}
            slots={["headline", "subheader"]}
          />
        </Section>
      ) : null}
      {cards ? <CardChartSections chart={cards} apply={apply} /> : null}

      <Section
        title={cards ? "Cards" : "Parts"}
        names={[
          cards ? "Cards" : "Parts",
          ...parts.map((part) => PART_LABELS[part.kind]),
        ]}
        end={
          arranging || narrow ? null : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={cards ? "Add a card" : "Add a part"}
                  data-add="part"
                >
                  <Plus aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {(cards ? ADD_CARD_PARTS : ADD_PARTS).map(
                  ([kind, label, detail]) => (
                    <DropdownMenuItem
                      key={kind}
                      data-add-part={kind}
                      className="flex-col items-start gap-0.5"
                      onSelect={() =>
                        setPartRefusal(addAndSelect(addPartEdit(kind), "part"))
                      }
                    >
                      <span>{label}</span>
                      <span className="text-xs text-muted-foreground">
                        {detail}
                      </span>
                    </DropdownMenuItem>
                  ),
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      >
        <div className="flex flex-col">
          {parts.map((part) => (
            <Setting key={part.id} name={PART_LABELS[part.kind]}>
              <ListRow
                kind={PART_LABELS[part.kind]}
                detail={rowDetail(part)}
                row={part.id}
                onClick={() => onSelect({ kind: "part", id: part.id })}
              />
            </Setting>
          ))}
        </div>
        <Refusal message={partRefusal} />
        {narrow ? (
          <SizeState chart={chart} size={narrow} apply={apply} />
        ) : null}
        {arranging ? (
          <p data-parts-hint="" className="m-0 text-xs text-muted-foreground">
            {addRefusal(chart) ??
              "Add, move and size the parts on the chart itself."}
          </p>
        ) : null}
      </Section>

      {cards ? null : (
        <>
          <Section
            title="Panels"
            names={[
              "Panels",
              "One small chart per",
              "Order",
              "Same scale in every panel",
              "Columns",
              "Baseline",
              "Panel title",
            ]}
          >
            <Setting name="One small chart per">
              <FieldRow label="One small chart per">
                <Select
                  value={split?.value}
                  onValueChange={(value) =>
                    apply((now) => edits.setPanels(now, panelSplitPatch(value)))
                  }
                >
                  <SelectTrigger data-panels-by="">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {split?.choices.map((choice) => (
                      <SelectItem key={choice.value} value={choice.value}>
                        {choice.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldRow>
            </Setting>
            {chart.panels ? (
              <>
                <Setting name="Order">
                  <FieldRow label="Order">
                    <Select
                      value={chart.panels.order}
                      onValueChange={(order) =>
                        apply((now) =>
                          edits.setPanels(now, {
                            order: order as NonNullable<
                              Chart["panels"]
                            >["order"],
                          }),
                        )
                      }
                    >
                      <SelectTrigger data-panels-order="">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="data">As in the data</SelectItem>
                        <SelectItem value="lowest-last-first">
                          Lowest last value first
                        </SelectItem>
                        <SelectItem value="highest-last-first">
                          Highest last value first
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </FieldRow>
                </Setting>
                <More>
                  <Setting name="Same scale in every panel">
                    <SwitchRow
                      label="Same scale in every panel"
                      checked={chart.panels.sharedScale}
                      onChange={(sharedScale) =>
                        apply((now) => edits.setPanels(now, { sharedScale }))
                      }
                    />
                  </Setting>
                  <Setting name="Columns">
                    <FieldRow label="Columns">
                      <Select
                        value={String(chart.panels.columns ?? COLUMNS_AUTO)}
                        onValueChange={(value) =>
                          apply((now) =>
                            edits.setPanels(now, {
                              columns:
                                value === COLUMNS_AUTO ? null : Number(value),
                            }),
                          )
                        }
                      >
                        <SelectTrigger data-panels-columns="">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={COLUMNS_AUTO}>
                            As the width holds
                          </SelectItem>
                          {Array.from(
                            { length: PANEL_COLUMNS_MAX },
                            (_, index) => String(index + 1),
                          ).map((count) => (
                            <SelectItem key={count} value={count}>
                              {count}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FieldRow>
                  </Setting>
                  {baselines.length > 0 ? (
                    <Setting name="Baseline">
                      <FieldRow
                        label="Baseline"
                        description="A series drawn in grey behind every panel."
                      >
                        <Select
                          value={chart.panels.baseline ?? BASELINE_NONE}
                          onValueChange={(value) =>
                            apply((now) =>
                              edits.setPanels(now, {
                                baseline:
                                  value === BASELINE_NONE ? null : value,
                              }),
                            )
                          }
                        >
                          <SelectTrigger data-panels-baseline="">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={BASELINE_NONE}>None</SelectItem>
                            {baselines.map((choice) => (
                              <SelectItem
                                key={choice.value}
                                value={choice.value}
                              >
                                {choice.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldRow>
                    </Setting>
                  ) : null}
                  <Setting name="Panel title">
                    <ValueTextField
                      values={panelTextValues(chart)}
                      label="Panel title"
                      value={chart.panels.title ?? ""}
                      placeholder="The panel's name"
                      commit={(text) =>
                        apply(
                          (now) =>
                            edits.setPanels(now, { title: text || null }),
                          "panels.title",
                        )
                      }
                    />
                  </Setting>
                </More>
              </>
            ) : null}
          </Section>

          <Section
            title="On the chart"
            names={[
              "On the chart",
              "Emphasis",
              "Rule",
              "Series",
              "Axis",
              ...chartAxes.map((axis) => DESIGN_AXES[axis]),
              ...chart.marks.map((mark) => MARK_LABELS[mark.kind]),
            ]}
            end={
              addMarks.length === 0 ? null : (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Add to the chart"
                      data-add="mark"
                    >
                      <Plus aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {addMarks.map(([kind, detail]) => (
                      <DropdownMenuItem
                        key={kind}
                        data-add-mark={kind}
                        className="flex-col items-start gap-0.5"
                        onSelect={() =>
                          addAndSelect(
                            (now) => edits.addMark(now, kind),
                            "mark",
                          )
                        }
                      >
                        <span>{MARK_LABELS[kind]}</span>
                        <span className="text-xs text-muted-foreground">
                          {detail}
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )
            }
          >
            <div className="flex flex-col">
              {chartAxes.map((axis) => (
                <Setting key={`axis-${axis}`} name="Axis">
                  <ListRow
                    kind="Axis"
                    detail={DESIGN_AXES[axis]}
                    row={`axis:${axis}`}
                    onClick={() => onSelect({ kind: "axis", id: axis })}
                  />
                </Setting>
              ))}
              {drawnSeries.map((item) => (
                <Setting key={`series-${item.key}`} name="Series">
                  <ListRow
                    kind="Series"
                    detail={item.name}
                    row={`series:${item.key}`}
                    onClick={() => onSelect({ kind: "series", id: item.key })}
                  />
                </Setting>
              ))}
            </div>
            {chart.marks.length > 0 ? (
              <div className="flex flex-col">
                {chart.marks.map((mark) => (
                  <Setting key={mark.id} name={MARK_LABELS[mark.kind]}>
                    <ListRow
                      kind={MARK_LABELS[mark.kind]}
                      detail={markSummary(mark, values.unit)}
                      row={mark.id}
                      onClick={() => onSelect({ kind: "mark", id: mark.id })}
                    />
                  </Setting>
                ))}
              </div>
            ) : null}
            <EmphasisFields
              chart={chart}
              emphasis={chart.emphasis}
              onChange={(emphasis) =>
                apply((now) => edits.setEmphasis(now, emphasis))
              }
            />
          </Section>
        </>
      )}

      <DesignSection chart={chart} apply={apply} />

      <Section
        title="Texts"
        names={["Texts", ...Object.values(FRAME_TEXT_LABELS)]}
      >
        {FRAME_TEXTS.map((slot) => (
          <Setting key={slot} name={FRAME_TEXT_LABELS[slot]}>
            <SwitchRow
              // A card chart has the headline's field on the same screen: the switch says "show".
              label={
                cards
                  ? `Show the ${FRAME_TEXT_LABELS[slot].toLowerCase()}`
                  : FRAME_TEXT_LABELS[slot]
              }
              checked={chart.text[slot].show}
              onChange={(show) =>
                apply((now) => edits.setTextShown(now, slot, show))
              }
            />
          </Setting>
        ))}
      </Section>

      {/* DG-561: read out, never drawn, so it has no switch and no place on the sheet. */}
      <Section
        title="Screen readers"
        names={["Screen readers", "Description for screen readers"]}
      >
        <Setting name="Description for screen readers">
          <ValueTextField
            values={textValues(chart)}
            label="Description"
            value={chart.text.description.text}
            placeholder="What a person who cannot see the chart should know"
            commit={(text) =>
              apply(
                (now) => edits.setTextSlot(now, "description", text),
                "text.description",
              )
            }
          />
        </Setting>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- the inspector's body

/** The body of the inspector: the search field, then what the selection edits. */
export function ChartInspector(props: ChartInspectorProps) {
  const { chart, selection, stepId, apply, onSelect, arranging, size } = props;
  const [query, setQuery] = useState("");
  const searchId = useId();
  const mark =
    selection?.kind === "mark"
      ? chart.marks.find((item) => item.id === selection.id)
      : undefined;
  const part =
    selection?.kind === "part"
      ? partsOf(chart).find((item) => item.id === selection.id)
      : undefined;
  const panelKey = selection?.kind === "panel" ? selection.id : undefined;
  // DG-563: one value is edited as its series is; its toolbar sets it apart.
  const seriesKey =
    selection?.kind === "series"
      ? selection.id
      : selection?.kind === "value"
        ? readValueSelection(selection.id)?.series
        : undefined;
  const axis =
    selection?.kind === "axis" &&
    designAxes(chart).includes(selection.id as DesignAxis)
      ? (selection.id as DesignAxis)
      : undefined;
  let body: ReactNode = null;
  if (!selection)
    body = stepId ? (
      <StepInspector chart={chart} stepId={stepId} apply={apply} />
    ) : (
      <ChartSettings
        chart={chart}
        apply={apply}
        onSelect={onSelect}
        arranging={arranging}
        size={size}
      />
    );
  else if (selection.kind === "headline" || selection.kind === "subheader")
    body = (
      <TextsInspector
        key={selection.kind}
        chart={chart}
        apply={apply}
        slots={
          selection.kind === "headline"
            ? ["headline", "subheader"]
            : ["subheader", "headline"]
        }
      />
    );
  else if (selection.kind === "source")
    body = <TextsInspector chart={chart} apply={apply} slots={["source"]} />;
  else if (selection.kind === "note" || selection.kind === "byline")
    body = (
      <TextsInspector
        key={selection.kind}
        chart={chart}
        apply={apply}
        slots={[selection.kind]}
      />
    );
  else if (selection.kind === "download" || selection.kind === "logo")
    body = (
      <SwitchInspector
        key={selection.kind}
        chart={chart}
        apply={apply}
        slot={selection.kind}
      />
    );
  else if (mark)
    body = (
      <MarkInspector
        key={mark.id}
        chart={chart}
        mark={mark}
        apply={apply}
        onSelect={onSelect}
      />
    );
  else if (part)
    body = (
      <PartInspector
        key={part.id}
        chart={chart}
        part={part}
        apply={apply}
        onSelect={onSelect}
        arranging={arranging}
        size={size}
      />
    );
  else if (seriesKey !== undefined)
    body = (
      <SeriesInspector
        key={seriesKey}
        chart={chart}
        seriesKey={seriesKey}
        stepId={stepId}
        apply={apply}
        onSelect={onSelect}
      />
    );
  else if (selection.kind === "table-column" && !isCardChart(chart))
    body = (
      <TableColumnInspector
        key={selection.id}
        chart={chart}
        index={Number(selection.id)}
        apply={apply}
        onSelect={onSelect}
      />
    );
  else if (axis)
    body = <AxisFields key={axis} chart={chart} axis={axis} apply={apply} />;
  else if (panelKey !== undefined)
    body = (
      <OneEmphasisFields
        chart={chart}
        stepId={stepId}
        pick={panelKey}
        apply={apply}
      />
    );
  return (
    <SearchContext.Provider value={query.trim().toLowerCase()}>
      <div
        data-part="chart-inspector"
        data-selection={selection?.kind ?? (stepId ? "step" : "chart")}
        className="flex flex-col gap-5"
      >
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Label htmlFor={searchId} className="sr-only">
            Find a setting
          </Label>
          <Input
            id={searchId}
            type="search"
            placeholder="Find a setting"
            value={query}
            className="ps-8"
            data-setting-search=""
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </div>
        {body}
      </div>
    </SearchContext.Provider>
  );
}
