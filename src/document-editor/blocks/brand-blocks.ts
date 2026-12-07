/**
 * DG-162: the brand blocks of a document body as pure models. A `:::hero`, `:::chart`,
 * `:::datatable` or (DG-250) `:::metrics` block carries its data in its own body (`server/managed/document-references.mjs`
 * reads that body as raw lines and checks it); this module turns the block's attributes and body
 * into what the views draw (`brand-block-views.tsx`, `chart-svg.tsx`), the same model for the
 * editor's live drawing, the page preview, the published view and the paged print view.
 *
 * Nothing here draws or reads Atlas state. A block the grammar reports is still modelled as far
 * as it goes: a chart without a valid type or data carries a `problem` the view shows instead of
 * the drawing; values that are not numbers are left out of the drawing; a ragged table row is
 * padded or cut to the header's width.
 */
import {
  BLOCK_CHART_TYPES,
  csvNumber,
  documentBodyStart,
  HEADING_ID_PATTERN,
  IMAGE_SRC,
  parseBlockCsv,
  parseDocumentBody,
  parseHeroBody,
  type BlockChartType,
} from "../../../server/managed/document-references.mjs";
import {
  parseChartHead,
  splitChartBody,
} from "../../../server/managed/chart-head.mjs";
import { decodeValue } from "../../managed/document-embeds";
import { framingOf, type Framing } from "../../managed/figures/framing";
import { readYamlValue } from "../../managed/document-front-matter";
import { readChartHead, type ChartHead } from "./chart-head";

export const BRAND_BLOCK_NAMES = [
  "hero",
  "chart",
  "datatable",
  "metrics",
] as const;
export type BrandBlockName = (typeof BRAND_BLOCK_NAMES)[number];

export function isBrandBlockName(name: unknown): name is BrandBlockName {
  return (
    typeof name === "string" &&
    (BRAND_BLOCK_NAMES as readonly string[]).includes(name)
  );
}

export type ChartType = BlockChartType;
export const CHART_TYPES: readonly ChartType[] = BLOCK_CHART_TYPES;

/** The most series, records, columns and rows a block draws (the grammar's limits). */
export const BRAND_BLOCK_LIMITS = {
  chartSeries: 12,
  chartRecords: 1000,
  tableColumns: 50,
  tableRecords: 10000,
  metricsTiles: 8,
} as const;

/** A data table's page size when `rows` is not written. */
export const DEFAULT_TABLE_PAGE_SIZE = 10;

export interface HeroModel {
  kind: "hero";
  title: string;
  subtitle: string;
  /**
   * The picture line's alt text and source (`asset:<id>` or `ws/<id>`), when valid; else (DG-249)
   * an `::image` leaf's, else the `image` attribute's.
   */
  picture: { alt: string; src: string } | null;
  /** DG-249: the picture an `::image{background=true}` leaf makes the hero's fill. */
  background: { alt: string; src: string } | null;
  /** Lead paragraphs. */
  lead: string[];
  /** `safe` links go somewhere; the others are shown as their label. */
  links: { label: string; url: string; safe: boolean }[];
}

export interface ChartSeries {
  name: string;
  /** One value per record; null where the field is not a number. */
  values: (number | null)[];
}

export interface ChartModel {
  kind: "chart";
  /** Null when `type` is missing or not a chart type. */
  type: ChartType | null;
  title: string;
  caption: string;
  /** The first column's name. */
  label: string;
  /** The first column of every record (a scatter chart's x values as written). */
  categories: string[];
  /** A scatter chart's x values (the first column as numbers); empty for the other types. */
  x: (number | null)[];
  series: ChartSeries[];
  /** Why the chart is not drawn, or null. */
  problem: string | null;
  /** DG-176: the design head (defaults filled) and the CSV as written, for the spec drawing. */
  head: ChartHead;
  /** The CSV header, or empty when the body has none. */
  header: string[];
  /** The CSV records that match the header's width, as written. */
  rows: string[][];
  /** The CSV part of the body (the head cut off). */
  csv: string;
  /** Problems the head's YAML had (messages), empty when the head reads. */
  headProblems: string[];
  /** Owner request 2026-10-21: its width and alignment (`width`, `align`), as a figure's. */
  framing: Pick<Framing, "width" | "align">;
  /** Owner request 2026-10-21: the drawing's height in pixels (`height`); absent: its own. */
  height?: number;
  /** DG-268: the chart's hidden name (`id`), which a comment on it keeps; absent: none. */
  id?: string;
}

export interface TableModel {
  kind: "datatable";
  caption: string;
  pageSize: number;
  sortable: boolean;
  header: string[];
  /** Every record, each exactly as wide as the header. */
  rows: string[][];
  /** A column whose every filled field is a number (sorted as numbers, aligned at the end). */
  numeric: boolean[];
  /** Why the table is not drawn, or null. */
  problem: string | null;
}

/** DG-250: one stat tile of a metrics block. */
export interface MetricTile {
  value: string;
  label: string;
  note: string;
}

export interface MetricsModel {
  kind: "metrics";
  /** Tiles per row on a wide page (`columns`; absent: the tile count, 2 to 4). */
  columns: 2 | 3 | 4;
  /** `card` (bordered tiles, the default) or `rule` (hairline dividers, value first). */
  tone: "card" | "rule";
  /** At most `metricsTiles`, in written order. */
  tiles: MetricTile[];
  /** Why the block is not drawn, or null. */
  problem: string | null;
}

export type BrandBlockModel =
  HeroModel | ChartModel | TableModel | MetricsModel;

export const BRAND_BLOCK_PROBLEMS = {
  chartType:
    "Choose a chart type (bar, line, area, pie, donut, scatter, kpi or another brand chart type).",
  chartColumns:
    "This chart needs a label column and at least one number column in its data.",
  scatterColumns:
    "This scatter chart needs an x column and at least one y column in its data.",
  noData: "Add the data: a header line, then one line per record.",
  noValues: "This chart has no numbers to draw yet.",
  negativeShares: "Shares cannot be drawn with negative values.",
  tableColumns: "This data table needs a header line naming its columns.",
  metricsData:
    "Add the tiles: a header line value,label,note, then one line per tile.",
} as const;

const text = (value: string | undefined) =>
  value === undefined ? "" : decodeValue(value).trim();

/** DG-249: an `::image` leaf in a hero's body, as the grammar read it. */
export interface HeroLeaf {
  attributes: Record<string, string>;
}

function leafPicture(leaf: HeroLeaf | undefined) {
  const src = leaf?.attributes.src;
  return src && IMAGE_SRC.test(src)
    ? { alt: text(leaf.attributes.alt), src }
    : null;
}

function heroModel(
  attributes: Record<string, string>,
  body: string,
  leaves: readonly HeroLeaf[] = [],
): HeroModel {
  const parsed = parseHeroBody(body);
  const fill = leaves.find((leaf) => leaf.attributes.background === "true");
  const own = attributes.image;
  return {
    kind: "hero",
    title: text(attributes.title),
    subtitle: text(attributes.subtitle),
    picture:
      parsed.picture && parsed.picture.src
        ? { alt: parsed.picture.alt, src: parsed.picture.src }
        : (leafPicture(leaves.find((leaf) => leaf !== fill)) ??
          (own && IMAGE_SRC.test(own) ? { alt: "", src: own } : null)),
    background: leafPicture(fill),
    lead: parsed.lead,
    links: parsed.links.map(({ label, url, safe }) => ({ label, url, safe })),
  };
}

/** The records of a CSV body that have fields, cut to the given count. */
function csvRecords(body: string, limit: number) {
  const csv = parseBlockCsv(body);
  const header = csv.records[0]?.fields ?? null;
  return {
    header,
    rows: csv.records
      .slice(1)
      .map((record) => record.fields)
      .filter((fields): fields is string[] => fields !== null)
      .slice(0, limit),
  };
}

/** The grammar's largest `height` (`out-of-range` above it). */
const MAX_CHART_HEIGHT = 10000;

/** Owner request 2026-10-21: a chart's `width` and `align`, read as a figure's. */
function chartFraming(
  attributes: Record<string, string>,
): ChartModel["framing"] {
  const { width, align } = framingOf({
    width: attributes.width,
    align: attributes.align,
  });
  return width ? { width, align } : { align };
}

/** Owner request 2026-10-21: a chart's `height`, when it is a whole number the grammar takes. */
function chartHeight(value: string | undefined): { height?: number } {
  if (value === undefined || !/^[0-9]{1,9}$/.test(value)) return {};
  const px = Number(value);
  return px >= 1 && px <= MAX_CHART_HEIGHT ? { height: px } : {};
}

function chartModel(
  attributes: Record<string, string>,
  body: string,
): ChartModel {
  const type = (CHART_TYPES as readonly string[]).includes(
    attributes.type ?? "",
  )
    ? (attributes.type as ChartType)
    : null;
  const split = splitChartBody(body);
  const parsedHead = parseChartHead(split.head, { readYaml: readYamlValue });
  const { header, rows } = csvRecords(
    split.csv,
    BRAND_BLOCK_LIMITS.chartRecords,
  );
  const model: ChartModel = {
    kind: "chart",
    type,
    title: text(attributes.title),
    caption: text(attributes.caption),
    label: header?.[0] ?? "",
    categories: [],
    x: [],
    series: [],
    problem: null,
    head: readChartHead(
      (parsedHead.head as Record<string, unknown> | null) ?? null,
    ),
    header: header ?? [],
    rows: header
      ? rows.filter((fields) => fields.length === header.length)
      : [],
    csv: split.csv,
    headProblems: parsedHead.problems.map((p) => p.message),
    framing: chartFraming(attributes),
    ...chartHeight(attributes.height),
    ...(attributes.id !== undefined && HEADING_ID_PATTERN.test(attributes.id)
      ? { id: attributes.id }
      : {}),
  };
  if (!type) return { ...model, problem: BRAND_BLOCK_PROBLEMS.chartType };
  if (!header) return { ...model, problem: BRAND_BLOCK_PROBLEMS.noData };
  if (header.length < 2)
    return {
      ...model,
      problem:
        type === "scatter"
          ? BRAND_BLOCK_PROBLEMS.scatterColumns
          : BRAND_BLOCK_PROBLEMS.chartColumns,
    };
  // A ragged record is left out: its fields cannot be matched to columns.
  const records = rows.filter((fields) => fields.length === header.length);
  if (records.length === 0)
    return { ...model, problem: BRAND_BLOCK_PROBLEMS.noData };
  const names = header.slice(1, 1 + BRAND_BLOCK_LIMITS.chartSeries);
  const series = names.map((name, k) => ({
    name,
    values: records.map((fields) => csvNumber(fields[k + 1])),
  }));
  const drawn: ChartModel = {
    ...model,
    categories: records.map((fields) => fields[0] ?? ""),
    x: type === "scatter" ? records.map((fields) => csvNumber(fields[0])) : [],
    series,
  };
  const any = series.some((s) =>
    s.values.some(
      (v, i) => v !== null && (type !== "scatter" || drawn.x[i] !== null),
    ),
  );
  return any ? drawn : { ...drawn, problem: BRAND_BLOCK_PROBLEMS.noValues };
}

function tableModel(
  attributes: Record<string, string>,
  body: string,
): TableModel {
  const rowsAttribute = attributes.rows ?? "";
  const pageSize =
    /^[0-9]{1,3}$/.test(rowsAttribute) &&
    Number(rowsAttribute) >= 1 &&
    Number(rowsAttribute) <= 100
      ? Number(rowsAttribute)
      : DEFAULT_TABLE_PAGE_SIZE;
  const { header: written, rows: records } = csvRecords(
    body,
    BRAND_BLOCK_LIMITS.tableRecords,
  );
  const header = (written ?? []).slice(0, BRAND_BLOCK_LIMITS.tableColumns);
  const rows = records.map((fields) => header.map((_, k) => fields[k] ?? ""));
  const numeric = header.map((_, k) => {
    const filled = rows.map((row) => row[k]!).filter((field) => field !== "");
    return (
      filled.length > 0 && filled.every((field) => csvNumber(field) !== null)
    );
  });
  return {
    kind: "datatable",
    caption: text(attributes.caption),
    pageSize,
    sortable: attributes.sortable !== "false",
    header,
    rows,
    numeric,
    problem:
      header.length === 0
        ? BRAND_BLOCK_PROBLEMS.tableColumns
        : rows.length === 0
          ? BRAND_BLOCK_PROBLEMS.noData
          : null,
  };
}

/**
 * DG-250: a metrics block's tiles. Fields are read by the header's names (`value`, `label`,
 * `note`), by position when the header names none of them; a missing field is empty.
 */
function metricsModel(
  attributes: Record<string, string>,
  body: string,
): MetricsModel {
  const { header, rows } = csvRecords(body, BRAND_BLOCK_LIMITS.metricsTiles);
  const names = (header ?? []).map((name) => name.trim().toLowerCase());
  const named = ["value", "label", "note"].some((key) => names.includes(key));
  const at = (key: string, position: number) =>
    named ? names.indexOf(key) : position;
  const field = (row: string[], index: number) =>
    index < 0 ? "" : (row[index] ?? "").trim();
  const tiles = rows
    .map((row) => ({
      value: field(row, at("value", 0)),
      label: field(row, at("label", 1)),
      note: field(row, at("note", 2)),
    }))
    .filter((tile) => tile.value || tile.label || tile.note);
  const written = Number(attributes.columns);
  const columns = (
    written === 2 || written === 3 || written === 4
      ? written
      : Math.min(4, Math.max(2, tiles.length))
  ) as MetricsModel["columns"];
  return {
    kind: "metrics",
    columns,
    tone: attributes.tone === "rule" ? "rule" : "card",
    tiles,
    problem:
      header === null || tiles.length === 0
        ? BRAND_BLOCK_PROBLEMS.metricsData
        : null,
  };
}

/** The model of one brand block from its attributes (as written) and its body. */
export function brandBlockModel(
  name: BrandBlockName,
  attributes: Record<string, string>,
  body: string,
  /** A hero's `::image` leaves (DG-249). */
  leaves?: readonly HeroLeaf[],
): BrandBlockModel {
  if (name === "hero") return heroModel(attributes, body, leaves);
  if (name === "chart") return chartModel(attributes, body);
  if (name === "metrics") return metricsModel(attributes, body);
  return tableModel(attributes, body);
}

/**
 * Every brand block of a document text (its front matter skipped), keyed by its first colon in
 * the whole text, as the preview matches Markdown nodes to the grammar's directives.
 */
export function brandBlocksOf(text: string): Map<number, BrandBlockModel> {
  const out = new Map<number, BrandBlockModel>();
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  parsed.directives.forEach((directive, index) => {
    if (!directive.container || !directive.bodyRange) return;
    if (!isBrandBlockName(directive.name)) return;
    const [from, to] = directive.bodyRange;
    out.set(
      directive.range[0],
      brandBlockModel(
        directive.name,
        directive.attributes,
        text.slice(from, to),
        parsed.directives.filter(
          (d) => d.parent === index && d.name === "image",
        ),
      ),
    );
  });
  return out;
}

/** What a new block starts with: attributes in written order and a body. */
export interface BrandBlockStarter {
  attributes: Record<string, string>;
  body: string;
}

export const BRAND_BLOCK_STARTERS: Record<BrandBlockName, BrandBlockStarter> = {
  hero: {
    attributes: { title: "Title", subtitle: "A line that says what this is" },
    body: "One or two sentences that open the document.\n\n[Read more](#)",
  },
  chart: {
    attributes: { type: "bar", title: "Revenue by region" },
    body: "Region,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85",
  },
  datatable: {
    attributes: { caption: "Regions", rows: "10" },
    body: "Region,Owner,Revenue\nNorth,Ana,140\nSouth,Ben,110\nWest,Cleo,85",
  },
  metrics: {
    attributes: { columns: "3" },
    body: "value,label,note\n150,Customers,In production\n90%,Renewal rate,Last four quarters\n3x,Faster answers,Median after rollout",
  },
};

/** A directive attribute value as the grammar reads it back (always quoted). */
function quoted(value: string): string {
  return `"${value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`;
}

/** The Markdown source of a new block of `name` (no trailing line end). */
export function brandBlockSource(name: BrandBlockName): string {
  const { attributes, body } = BRAND_BLOCK_STARTERS[name];
  const written = Object.entries(attributes)
    .map(([key, value]) => `${key}=${quoted(value)}`)
    .join(" ");
  return `:::${name}${written ? `{${written}}` : ""}\n${body}\n:::`;
}
