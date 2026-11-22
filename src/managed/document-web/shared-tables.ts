/**
 * DG-377 (RS-33 contract 4 section 2, "Other tables"): tables of one document whose header cells
 * are equal share one column template, computed from the widest content of each column across
 * them, so their columns line up down the page. A directory table has its own template
 * (`DIRECTORY_COLUMNS`) and takes no part. A table with no partner keeps its own widths.
 */
import { readWebBody, readWebTables, type WebBlock } from "./web-blocks";

export interface SharedTableTemplate {
  /** The header cells the tables share. */
  header: string[];
  /** The tables' ids (`table#0`), in document order. */
  tables: string[];
  /** Where each starts in the text. */
  offsets: number[];
  /** Each column's widest content, in characters (at least 1). */
  widest: number[];
  /** Each column's share of the table's width, in percent (two decimals). */
  widths: number[];
  /** The same shares as a grid template (`minmax(0, 12fr) minmax(0, 30fr)`). */
  columns: string;
}

const tableBlocks = (blocks: readonly WebBlock[]): WebBlock[] =>
  blocks.flatMap((block) => [
    ...(block.role === "table" && !block.marks.includes("directory")
      ? [block]
      : []),
    ...tableBlocks(block.children),
  ]);

/** The shared templates of `text` (a whole document, front matter included). */
export function sharedTableTemplates(text: string): SharedTableTemplate[] {
  const cells = readWebTables(text);
  const groups = new Map<string, { block: WebBlock; rows: string[][] }[]>();
  for (const block of tableBlocks(readWebBody(text).blocks)) {
    const rows = cells.get(block.offset);
    if (!rows?.length) continue;
    const key = JSON.stringify(rows[0]);
    const list = groups.get(key) ?? [];
    list.push({ block, rows });
    groups.set(key, list);
  }
  const out: SharedTableTemplate[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const header = list[0]!.rows[0]!;
    const widest = header.map((_, c) =>
      Math.max(
        1,
        ...list.flatMap(({ rows }) => rows.map((row) => (row[c] ?? "").length)),
      ),
    );
    const total = widest.reduce((sum, n) => sum + n, 0);
    out.push({
      header,
      tables: list.map(({ block }) => block.id),
      offsets: list.map(({ block }) => block.offset),
      widest,
      widths: widest.map((n) => Math.round((n / total) * 10000) / 100),
      columns: widest.map((n) => `minmax(0, ${n}fr)`).join(" "),
    });
  }
  return out;
}

/** The shared template each table of `text` is drawn with, by where it starts. */
export function sharedTableAt(
  text: string,
): ReadonlyMap<number, SharedTableTemplate> {
  const at = new Map<number, SharedTableTemplate>();
  for (const template of sharedTableTemplates(text))
    for (const offset of template.offsets) at.set(offset, template);
  return at;
}
