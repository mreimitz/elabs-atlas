/**
 * DG-591: what every downloaded file of a table or workbook holds. The server's plan and rows
 * (contract, "DG-591 download") read one way for Excel, CSV, the interactive page and the PDF:
 * one text for a cell, the colour of a row or cell, the totals, the "Left out" and facts
 * sentences and the About sheet's words. No React, no DOM.
 */
import {
  colourRuleFor,
  localDay,
  type ColourRule,
  type ColourTone,
} from "../../spec/table-colours.mjs";

export interface DownloadPlan {
  kind: "table" | "workbook";
  id: string;
  title: string;
  format: "html" | "xlsx" | "csv" | "pdf";
  audience: "internal" | "customer";
  columns: "view" | "all";
  /** ISO moment. */
  asOf: string;
  /** With extension. */
  fileName: string;
  /** Workbook order. */
  tables: DownloadTable[];
}

export interface DownloadTable {
  id: string;
  title: string;
  one?: string;
  columns: DownloadColumn[];
  rowCount: number;
  /** Only rules whose column is in the file; others are named in `omitted`. */
  colours: ColourRule[];
  omitted: {
    label: string;
    reason: "owner-only" | "internal" | "worked-out" | "unreadable";
    from?: string[];
  }[];
  /** Labels hidden in the view, when columns = "view". */
  hidden: string[];
  /** Left out for a customer. */
  privateAnswers: number;
  /** Labels of links whose table is not in the file. */
  namesOnly: string[];
}

export interface DownloadColumn {
  key: string;
  label: string;
  /** The authored type. */
  type: string;
  shows: {
    type: "text" | "number" | "date" | "check" | "choice" | "person" | "link";
    many: boolean;
    options?: string[];
    tableId?: string;
  };
  unit?: string;
  total?: "sum" | "average";
  /** With labels, for the About sheet. */
  formula?: string;
  /** Plain words for shown-from and added-up columns. */
  source?: string;
  /** Values fixed at publishing. */
  asOf?: string;
}

export interface DownloadRow {
  id: string;
  cells: Record<string, DownloadCell | DownloadCell[]>;
}

export type DownloadCell =
  null | string | number | boolean | { text: string; rowId?: string };

export type DownloadValue = DownloadCell | DownloadCell[] | undefined;

/** The rows of a plan by table id, as `download-rows` answered them. */
export type DownloadRows = Readonly<Record<string, readonly DownloadRow[]>>;

export const YES = "Yes";
export const NO = "No";

/** A number in digits, never with an exponent. */
export function numberText(value: number): string {
  const text = String(value);
  return /e/i.test(text)
    ? value.toLocaleString("en-US", {
        useGrouping: false,
        maximumFractionDigits: 20,
      })
    : text;
}

/** A cell as plain text, the way every file writes it. Several values are joined with "; ". */
export function cellText(value: DownloadValue): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value))
    return value
      .map(cellText)
      .filter((part) => part !== "")
      .join("; ");
  if (typeof value === "number") return numberText(value);
  if (typeof value === "boolean") return value ? YES : NO;
  return typeof value === "string" ? value : value.text;
}

// ---------------------------------------------------------------- colours

/** The tones of one row: the whole row, or single cells by column key. */
export interface RowTones {
  row?: ColourTone;
  cells: Record<string, ColourTone>;
}

/**
 * The first rule that holds decides, as on the sheet. `me` is the downloader's name, for a rule on
 * "@me" (a file holds names, never ids). Days count from the day the file was made.
 */
export function rowTones(
  plan: Pick<DownloadPlan, "asOf">,
  table: Pick<DownloadTable, "colours">,
  row: DownloadRow,
  me?: string,
): RowTones {
  const tones: RowTones = { cells: {} };
  if (table.colours.length === 0) return tones;
  const rules = me
    ? table.colours.map((r) => (r.value === "@me" ? { ...r, value: me } : r))
    : table.colours;
  // Own keys only, both ways: a column may be keyed "constructor" or "__proto__".
  const cells: Record<string, unknown> = Object.fromEntries(
    rules.map(({ key }) => {
      const value = Object.hasOwn(row.cells, key) ? row.cells[key] : undefined;
      // One linked row is read as a list of one: a lone object means "does not fit" to the rules.
      const lone =
        value !== null && typeof value === "object" && !Array.isArray(value);
      return [key, lone ? [value] : value];
    }),
  );
  const rule = colourRuleFor(rules, cells, {
    today: localDay(new Date(plan.asOf)),
  });
  if (rule?.scope === "row") tones.row = rule.tone;
  else if (rule) tones.cells = { [rule.key]: rule.tone };
  return tones;
}

/**
 * The fills of the tones as the neutral light theme mixes them (table-tones.css into the card).
 * A file has no theme: a caller with the page's resolved colours passes them instead.
 */
export const TONE_FILLS: Readonly<Record<ColourTone, string>> = {
  attention: "#FFE0DC",
  watch: "#F8DFCF",
  good: "#D8E8DF",
  note: "#DCE9F2",
  "chart-1": "#F7FBE9",
  "chart-2": "#E8F1F8",
  "chart-3": "#EFEFF0",
  "chart-4": "#F4F8E5",
  "chart-5": "#F4FBFF",
  "chart-6": "#E9E9EA",
  "chart-7": "#FAFCF1",
  "chart-8": "#E4ECF2",
};

// ---------------------------------------------------------------- totals

/**
 * The totals line over the rows in the file, by column key. Over no numbers it says what the
 * table's footer says (`loadedTotal`, ../tables/table-totals.ts): a sum is 0, an average null.
 */
export function totalsOf(
  table: Pick<DownloadTable, "columns">,
  rows: readonly DownloadRow[],
): Map<string, number | null> {
  const totals = new Map<string, number | null>();
  for (const column of table.columns) {
    if (!column.total) continue;
    let sum = 0;
    let count = 0;
    for (const row of rows) {
      // Own keys only: a column may be keyed "constructor".
      const value = Object.hasOwn(row.cells, column.key)
        ? row.cells[column.key]
        : undefined;
      for (const one of Array.isArray(value) ? value : [value])
        if (typeof one === "number" && Number.isFinite(one)) {
          sum += one;
          count += 1;
        }
    }
    const total = column.total === "average" ? sum / count : sum;
    // 0.1 + 0.2 is 0.3 in a file.
    const nothing = column.total === "average" && count === 0;
    totals.set(column.key, nothing ? null : Number(total.toPrecision(15)));
  }
  return totals;
}

// ---------------------------------------------------------------- words

const list = (parts: readonly string[]): string =>
  parts.length > 1
    ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
    : (parts[0] ?? "");

/** "1 row", "2,000 answers", "3 companies". */
export function countOf(n: number, word: string): string {
  const many =
    word.endsWith("y") && word !== "day"
      ? `${word.slice(0, -1)}ies`
      : `${word}s`;
  return `${new Intl.NumberFormat("en").format(n)} ${n === 1 ? word : many}`;
}

/** "18 December 2026, 01:52", in the reader's time zone unless one is named. */
export function asOfText(asOf: string, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(asOf));
}

/** The first line of a file. */
export const stampSentence = (asOf: string, timeZone?: string): string =>
  `Values as of ${asOfText(asOf, timeZone)}; the file is never updated.`;

/** What the window says about the file before the download. */
export function factsSentence(plan: DownloadPlan, timeZone?: string): string {
  const tables = plan.tables.map(
    (t) =>
      `${t.title}: ${countOf(t.rowCount, t.one || "row")}, ${countOf(t.columns.length, "column")}`,
  );
  return `${[plan.fileName, ...tables].join(" · ")}. ${stampSentence(plan.asOf, timeZone)}`;
}

/**
 * What stays out and why, or null. For the Download window only: it names what a customer must
 * not get, so no writer puts it in a file.
 */
export function leftOutSentence(plan: DownloadPlan): string | null {
  const parts = plan.tables.flatMap((table) =>
    table.omitted.map((o) => {
      const why =
        o.reason === "owner-only"
          ? "only its owner sees it"
          : o.reason === "unreadable"
            ? "its table could not be read"
            : o.reason === "internal"
              ? "marked “Only for us”"
              : o.from?.length
                ? `worked out from ${list(o.from)}`
                : "worked out from a column left out";
      return `${o.label} (${why})`;
    }),
  );
  const answers = plan.tables.reduce((n, t) => n + t.privateAnswers, 0);
  // Everyone who reads the table's draft sees them, not only its owner.
  if (answers)
    parts.push(
      `${countOf(answers, "private answer")} from ${answers === 1 ? "a form" : "forms"}`,
    );
  return parts.length ? `Left out: ${list(parts)}.` : null;
}

/** Which links show names without their table, or null. */
export function namesOnlySentence(plan: DownloadPlan): string | null {
  const labels = [...new Set(plan.tables.flatMap((t) => t.namesOnly))];
  if (labels.length === 0) return null;
  return labels.length === 1
    ? `${labels[0]} shows names only; its table is not in this file.`
    : `${list(labels)} show names only; their tables are not in this file.`;
}

const HOLDS: Readonly<Record<string, string>> = {
  text: "Text",
  number: "Number",
  date: "Date",
  check: "Yes or no",
  choice: "One of a list",
  person: "Person",
  link: "Names from a connected table",
  lookup: "Shown from a connected table",
  rollup: "Added up from a connected table",
};

/** What a column holds or how it is calculated. */
export function columnHolds(column: DownloadColumn, timeZone?: string): string {
  let holds = column.formula
    ? `Calculated: ${column.formula}`
    : column.source ||
      (HOLDS[column.type] ?? HOLDS[column.shows.type] ?? column.type);
  if (column.unit) holds += `, in ${column.unit}`;
  if (column.total)
    holds += `. The line under the table holds the ${column.total}`;
  if (column.asOf)
    holds += `. Values fixed on ${asOfText(column.asOf, timeZone)}`;
  return holds;
}

/** The About sheet's lines: table, column, what it holds. */
export function aboutRows(
  plan: DownloadPlan,
  timeZone?: string,
): [string, string, string][] {
  return plan.tables.flatMap((table) =>
    table.columns.map((column): [string, string, string] => [
      table.title,
      column.label,
      columnHolds(column, timeZone),
    ]),
  );
}
