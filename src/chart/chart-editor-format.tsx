/**
 * DG-559: how the chart is written, set in the editor's Data view. `ColumnFormatMenu` stands in
 * the head of a number or date column: the style, the decimals and the unit of a number, how much
 * of a date is written. `ChartLanguageSelect` stands above the table, once for the chart.
 *
 * The menu shows the column's largest number, or first date, as the chart writes it, and each
 * choice is an example. The cells of the grid stay as typed: a format changes the drawing, never
 * the data.
 */
import { ChevronDown } from "lucide-react";
import {
  Button,
  FieldRow,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import {
  CHART_LANGUAGES,
  DATE_FORMATS,
  FORMAT_DECIMALS,
  NUMBER_FORMATS,
  type ChartLanguage,
  type DateFormat,
  type NumberFormat,
} from "../spec/chart-schema.mjs";
import type {
  Chart,
  ChartDiagnostic,
  ColumnFormat,
} from "../spec/chart-source.mjs";
import { formatChartNumber, formatChartX } from "../spec/chart-values.mjs";
import { TextField } from "./chart-editor-fields";

/** No format, no language or no fixed decimals: a Select cannot hold an empty value. */
const AUTO = "auto";

const LANGUAGE_LABELS: Record<ChartLanguage, string> = {
  en: "English",
  de: "German",
  fr: "French",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
  nl: "Dutch",
};
const NUMBER_LABELS: Record<NumberFormat, string> = {
  plain: "Plain",
  grouped: "Grouped",
  short: "Short",
};
const DATE_LABELS: Record<DateFormat, string> = {
  day: "Whole date",
  month: "Month",
  quarter: "Quarter",
  year: "Year",
};

const decimalsIn = (value: number) =>
  Math.min(FORMAT_DECIMALS, String(value).split(".")[1]?.length ?? 0);

/** One value of the column as the chart writes it; empty for a column without values. */
function columnExample(chart: Chart, at: number): string {
  const column = chart.data.columns[at];
  if (!column) return "";
  const writing = { format: column.format, language: chart.language };
  if (column.type !== "number") {
    const first = chart.data.rows.find((row) => row[at] !== null)?.[at];
    return first === undefined ? "" : formatChartX(first, column.type, writing);
  }
  let largest: number | null = null;
  let decimals = 0;
  for (const row of chart.data.rows) {
    const value = row[at];
    if (typeof value !== "number") continue;
    decimals = Math.max(decimals, decimalsIn(value));
    if (largest === null || Math.abs(value) > Math.abs(largest))
      largest = value;
  }
  if (largest === null) return column.unit ?? "";
  const number = formatChartNumber(largest, { ...writing, decimals });
  return column.unit ? `${number} ${column.unit}` : number;
}

export function ColumnFormatMenu({
  chart,
  at,
  onChange,
}: {
  chart: Chart;
  at: number;
  /** Returns why the chart refuses the change; null when it is made. */
  onChange: (
    patch: { format?: ColumnFormat | null; unit?: string | null },
    key?: string,
  ) => ChartDiagnostic[] | null;
}) {
  const column = chart.data.columns[at];
  if (!column || column.type === "text") return null;
  const { format } = column;
  const { language } = chart;
  const number = column.type === "number";
  const example = columnExample(chart, at) || "Format";
  const styles = number
    ? [
        { value: AUTO, label: "Automatic" },
        ...NUMBER_FORMATS.map((style) => ({
          value: style,
          label: `${NUMBER_LABELS[style]} (${formatChartNumber(12345, { format: { style }, language, decimals: 0 })})`,
        })),
      ]
    : DATE_FORMATS.map((style) => ({
        // The whole date is what a column without a format shows.
        value: style === "day" ? AUTO : style,
        label: `${DATE_LABELS[style]} (${formatChartX("2026-06-12", "date", { format: { style }, language })})`,
      }));
  const style = !format || format.style === "day" ? AUTO : format.style;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          aria-label={`Format of ${column.label}: ${example}`}
          data-column-format={at}
          className="h-7 w-full min-w-0 justify-between gap-1 px-2 text-xs font-normal"
        >
          <span className="truncate">{example}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        data-part="chart-column-format"
        className="flex w-64 flex-col gap-3"
      >
        <FieldRow label={number ? "Number style" : "Date style"}>
          <Select
            value={style}
            onValueChange={(next) =>
              onChange({
                format:
                  next === AUTO
                    ? null
                    : { ...format, style: next as ColumnFormat["style"] },
              })
            }
          >
            <SelectTrigger data-format-style={at}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {styles.map((item) => (
                <SelectItem
                  key={item.value}
                  value={item.value}
                  data-format-choice={item.value}
                >
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldRow>
        {number && format ? (
          <FieldRow label="Decimals">
            <Select
              value={
                format.decimals === undefined ? AUTO : String(format.decimals)
              }
              onValueChange={(next) =>
                onChange({
                  format: {
                    style: format.style,
                    ...(next === AUTO ? {} : { decimals: Number(next) }),
                  },
                })
              }
            >
              <SelectTrigger data-format-decimals={at}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>Automatic</SelectItem>
                {Array.from({ length: FORMAT_DECIMALS + 1 }, (_, count) => (
                  <SelectItem key={count} value={String(count)}>
                    {count}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        ) : null}
        {number ? (
          <TextField
            label="Unit"
            value={column.unit ?? ""}
            commit={(unit) => onChange({ unit }, `data.c${at}.unit`)}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

export function ChartLanguageSelect({
  language,
  onChange,
}: {
  language: ChartLanguage | undefined;
  onChange: (language: ChartLanguage | null) => void;
}) {
  return (
    <Select
      value={!language || language === "en" ? AUTO : language}
      onValueChange={(next) =>
        onChange(next === AUTO ? null : (next as ChartLanguage))
      }
    >
      <SelectTrigger
        aria-label="Language of the chart"
        data-chart-language
        className="h-8 w-auto min-w-32 text-xs"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {/* Without a language a chart is written in English, so English is that choice. */}
        {CHART_LANGUAGES.map((item) => (
          <SelectItem key={item} value={item === "en" ? AUTO : item}>
            {LANGUAGE_LABELS[item]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
