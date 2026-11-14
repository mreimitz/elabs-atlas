/**
 * DG-196: the chart editor's draft and what it writes. The editor edits a draft of the block's
 * attributes (`type`, `title`, `caption`, its size), its design head and its CSV; `valueOf`
 * hands back `{ attributes, body }` with the head written above a `---` line
 * (`writeChartBody`). React free, so every step and the fixture test read the same rules.
 */
import {
  BRAND_BLOCK_STARTERS,
  brandBlockModel,
  type ChartModel,
  type ChartType,
} from "../../blocks/brand-blocks";
import {
  CHART_CHOICES,
  CHART_RECIPES,
  sampleCsv,
} from "../../blocks/chart-catalog";
import {
  writeChartBody,
  writeChartCsv,
  type ChartHead,
} from "../../blocks/chart-head";
import { parseBlockCsv } from "../../../../server/managed/document-references.mjs";
import { withAttribute } from "../brand-block-editor-view";

export interface ChartEditorValue {
  attributes: Record<string, string>;
  body: string;
}

export interface ChartEditorDialogProps {
  open: boolean;
  /** `insert` for a block that was just inserted, `edit` for an existing one. */
  mode: "insert" | "edit";
  value: ChartEditorValue;
  /** DG-194: `caption` opens on Annotate with the Caption field focused (Caption on). */
  start?: "caption";
  onClose: () => void;
  /**
   * The block as the editor writes it. `keepOpen` is Apply (the editor stays open); without it
   * the editor is done (Insert chart, Save chart) and the caller closes it.
   */
  onApply: (value: ChartEditorValue, keepOpen?: boolean) => void;
}

/** A datapoint the preview selected (a bar, a slice, a point). */
export interface ChartPoint {
  category: string;
  series: string;
  value: number | undefined;
}

export type ChartAlign = "left" | "center" | "right";
export const CHART_ALIGNS: readonly ChartAlign[] = ["left", "center", "right"];

export interface Draft {
  type: ChartType | null;
  choice: string | null;
  title: string;
  caption: string;
  /** Owner request 2026-10-21: `width` as written (`60%`), `height` digits and `align`. */
  width: string;
  height: string;
  align: ChartAlign;
  head: ChartHead;
  header: string[];
  rows: string[][];
  /**
   * The data is sample data (the starter's, a recipe's or a chart's own sample), so picking
   * another chart swaps in that chart's sample; a person's own rows are never replaced.
   */
  sample: boolean;
}

export type Width = "full" | "half" | "card";

/** What every step is handed: the draft, the chart it draws, and how to change them. */
export interface ChartStepProps {
  /** The editor's id, the prefix of every field's id. */
  id: string;
  draft: Draft;
  model: ChartModel;
  update: (patch: (d: Draft) => Draft) => void;
  setHead: (patch: (h: ChartHead) => void) => void;
}
export type Theme = "light" | "dark" | "print";

/** Owner request 2026-10-21: the sizes the editor writes (the grammar takes more). */
export const CHART_SIZE_LIMITS = {
  width: [10, 100],
  height: [80, 2000],
} as const;

const clampDigits = (value: string, [low, high]: readonly [number, number]) =>
  /^[0-9]+$/.test(value)
    ? String(Math.min(high, Math.max(low, Number(value))))
    : "";

/** A chart's `width` as the editor writes it: a percentage kept in range, anything else as is. */
function chartWidthValue(width: string): string {
  const percent = /^([0-9]+)%$/.exec(width);
  if (!percent) return width;
  const digits = clampDigits(percent[1] ?? "", CHART_SIZE_LIMITS.width);
  return digits === "100" ? "" : `${digits}%`;
}

/** The chart's size attributes from a draft (`width`, `align` with a width, `height`). */
export function chartSizeAttributes(
  attributes: Record<string, string>,
  size: { width: string; height: string; align: ChartAlign },
): Record<string, string> {
  const width = chartWidthValue(size.width);
  let next = withAttribute(attributes, "width", width, true);
  next = withAttribute(
    next,
    "align",
    width && size.align !== "left" ? size.align : "",
    true,
  );
  return withAttribute(
    next,
    "height",
    clampDigits(size.height, CHART_SIZE_LIMITS.height),
    true,
  );
}

export function cloneHead(head: ChartHead): ChartHead {
  return {
    ...head,
    direction: { ...head.direction },
    series: head.series.map((s) => ({ ...s })),
    legend: { ...head.legend },
    axes: { x: { ...head.axes.x }, y: { ...head.axes.y } },
    reference: head.reference.map((r) => ({ ...r })),
    notes: head.notes.map((n) => ({ ...n, at: { ...n.at } })),
    markers: head.markers?.map((m) => ({ ...m })),
    ticks: head.ticks?.map((t) => ({ ...t })),
    bracket: head.bracket ? { ...head.bracket } : undefined,
    stop: head.stop ? { ...head.stop } : undefined,
    break: head.break ? { ...head.break } : undefined,
  };
}

/** The picker choice a stored block maps to (the first choice of its type). */
function choiceOfType(type: ChartType | null): string | null {
  return CHART_CHOICES.find((c) => c.type === type)?.id ?? null;
}

/** A CSV text as the grid holds it: the header and rows padded or cut to its width. */
export function gridOf(text: string): { header: string[]; rows: string[][] } {
  const csv = parseBlockCsv(text);
  const header = csv.records[0]?.fields ?? [];
  const rows = csv.records
    .slice(1)
    .map((r) => r.fields)
    .filter((f): f is string[] => f !== null)
    .map((f) => header.map((_, k) => f[k] ?? ""));
  return { header, rows };
}

export function draftOf(value: ChartEditorValue): Draft {
  const model = brandBlockModel(
    "chart",
    value.attributes,
    value.body,
  ) as ChartModel;
  const { header, rows } = gridOf(model.csv);
  const known = [
    BRAND_BLOCK_STARTERS.chart.body,
    ...CHART_RECIPES.map((r) => r.csv),
    ...CHART_CHOICES.map((c) => sampleCsv(c)),
  ];
  return {
    type: model.type,
    choice: choiceOfType(model.type),
    title: value.attributes.title ?? "",
    caption: value.attributes.caption ?? "",
    width: value.attributes.width ?? "",
    height: value.attributes.height ?? "",
    align: CHART_ALIGNS.includes(value.attributes.align as ChartAlign)
      ? (value.attributes.align as ChartAlign)
      : "left",
    head: cloneHead(model.head),
    header,
    rows,
    sample: header.length === 0 || known.includes(model.csv.trim()),
  };
}

export function valueOf(
  draft: Draft,
  previous: ChartEditorValue,
): ChartEditorValue {
  let attributes = withAttribute(
    previous.attributes,
    "type",
    draft.type ?? "",
    false,
  );
  attributes = withAttribute(attributes, "title", draft.title, true);
  attributes = withAttribute(attributes, "caption", draft.caption, true);
  attributes = chartSizeAttributes(attributes, draft);
  const csv = writeChartCsv(draft.header, draft.rows);
  return { attributes, body: writeChartBody(draft.head, csv) };
}

/**
 * Two values are the same block (the unsaved-changes check). DG-268: the chart's hidden name
 * (`id`), which the block adds on its first Apply, is no change of the editor's.
 */
export const sameValue = (a: ChartEditorValue, b: ChartEditorValue) =>
  a.body === b.body &&
  JSON.stringify(Object.entries(a.attributes).filter(([k]) => k !== "id")) ===
    JSON.stringify(Object.entries(b.attributes).filter(([k]) => k !== "id"));

/** The grid with its rows and columns swapped: the header row becomes the first column. */
export function transposed(
  header: string[],
  rows: string[][],
): { header: string[]; rows: string[][] } {
  const table = [header, ...rows];
  const width = table.length;
  const turned = header.map((_, k) =>
    Array.from({ length: width }, (_, r) => table[r]?.[k] ?? ""),
  );
  return { header: turned[0] ?? [], rows: turned.slice(1) };
}

const NUMBER = /^[-+]?[0-9][0-9 .,']*%?$/;

/** The cells of pasted text: tab-separated (a spreadsheet's copy) or comma-separated lines. */
export function pastedCells(text: string): string[][] {
  if (text.includes("\t"))
    return text
      .replace(/\r/g, "")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => line.split("\t").map((cell) => cell.trim()));
  return parseBlockCsv(text)
    .records.map((r) => r.fields)
    .filter((f): f is string[] => f !== null);
}

const YEAR = /^(18|19|20|21)[0-9]{2}$/;

/**
 * Whether the first pasted row names the columns: it does unless its values after the first
 * read as numbers (a row of data). Years only (2024, 2025) are names, as is a row whose first
 * cell is empty (a spreadsheet's corner).
 */
export function firstRowNamesColumns(cells: string[][]): boolean {
  const first = cells[0] ?? [];
  if (first.length > 1 && first[0] === "") return true;
  const values = first.slice(1).filter((cell) => cell !== "");
  if (values.length === 0 || values.every((cell) => YEAR.test(cell)))
    return true;
  return !values.every((cell) => NUMBER.test(cell));
}

/** Pasted cells as the grid holds them; without a header row the columns get plain names. */
export function gridOfPasted(
  cells: string[][],
  hasHeader: boolean,
  category: string,
): { header: string[]; rows: string[][] } {
  const width = Math.max(0, ...cells.map((row) => row.length));
  const header = hasHeader
    ? Array.from({ length: width }, (_, k) => cells[0]?.[k] ?? "")
    : Array.from({ length: width }, (_, k) =>
        k === 0 ? category : `Series ${k}`,
      );
  const rows = (hasHeader ? cells.slice(1) : cells).map((row) =>
    header.map((_, k) => row[k] ?? ""),
  );
  return { header, rows };
}
