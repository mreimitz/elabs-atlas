/**
 * DG-585: the column card's changes to a table's definition, as edits of the table text. They
 * make the same text the MCP `table` tool's `define` makes for `addColumn`, `setColumn` and
 * `removeColumn` (server/managed/table-define.mjs): the YAML is edited through its document
 * model, so comments, the other columns and every other line stay as they were; a removed column
 * leaves every view and colour rule that names it (`dropColumnMentions`, shared with the server).
 * Each answers null when the text is not a table definition or has no such column.
 */
import { isMap, isSeq, parseDocument, type YAMLMap } from "yaml";
import {
  columnUses,
  dropColumnMentions,
  parseTable,
  type ColumnUse,
} from "../../spec/table-source.mjs";

/** The types the card offers; a worked-out column (formula and the like) keeps its own. */
export const CARD_TYPES = Object.freeze([
  "text",
  "number",
  "choice",
  "person",
  "date",
  "check",
] as const);
export type CardType = (typeof CARD_TYPES)[number];

export const isCardType = (type: string): type is CardType =>
  (CARD_TYPES as readonly string[]).includes(type);

/** What the card holds: the column as the person shapes it. */
export interface ColumnDraft {
  readonly label: string;
  readonly type: string;
  /** A choice column's choices, in order. */
  readonly options?: readonly string[];
  /** A number column's line at the bottom. */
  readonly total?: "sum" | "average" | null;
}

type Columns = { doc: ReturnType<typeof parseDocument>; seq: ColumnsSeq };
type ColumnsSeq = { items: unknown[] };

function columnsOf(text: string): Columns | null {
  const doc = parseDocument(text, { maxAliasCount: 0 });
  if (doc.errors.length) return null;
  const seq = doc.get("columns", true);
  if (!isSeq(seq)) return null;
  return { doc, seq };
}

const itemKey = (item: unknown) =>
  isMap(item) ? (item as YAMLMap<unknown, unknown>).get("key") : undefined;

/** The choices as the card leaves them: trimmed, none empty, each once. */
export function cleanOptions(options: readonly string[]): string[] {
  const out: string[] = [];
  for (const option of options) {
    const trimmed = option.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/**
 * A key for a new column: its name in letters, digits and underscores, with four random letters
 * after it. A key never comes back (a key removed by an earlier save is refused,
 * server/managed/table-keys.mjs), and this page cannot see the keys of earlier revisions, so a new
 * column never takes a bare name: deleting "Cost" and adding "Cost" again just works.
 */
export function newColumnKey(
  label: string,
  taken: readonly string[],
  random: () => number = Math.random,
): string {
  const stem =
    label
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^[^A-Za-z]+|_+$/g, "")
      .toLowerCase()
      .slice(0, 40) || "column";
  for (;;) {
    let tail = "";
    for (let i = 0; i < 4; i += 1)
      tail += "abcdefghijklmnopqrstuvwxyz"[Math.floor(random() * 26) % 26];
    const key = `${stem}_${tail}`;
    if (!taken.includes(key)) return key;
  }
}

/** The fields of `draft` a column holds, for its type: choices only on a choice column, a total only on a number. */
function fieldsOf(draft: ColumnDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {
    label: draft.label.trim(),
    type: draft.type,
  };
  if (draft.type === "choice") out.options = cleanOptions(draft.options ?? []);
  if (draft.type === "number" && draft.total) out.total = draft.total;
  return out;
}

/** The table text with a new column `key` after the column `afterKey` (last when null or unknown). */
export function addColumnText(
  text: string,
  key: string,
  draft: ColumnDraft,
  afterKey: string | null,
): string | null {
  const found = columnsOf(text);
  if (!found) return null;
  const { doc, seq } = found;
  if (seq.items.some((item) => itemKey(item) === key)) return null;
  const node = doc.createNode({ key, ...fieldsOf(draft) });
  const maps = seq.items.filter((item) => isMap(item));
  if (maps.at(-1) && (maps.at(-1) as { flow?: boolean }).flow)
    (node as { flow?: boolean }).flow = true;
  const at =
    afterKey === null
      ? -1
      : seq.items.findIndex((item) => itemKey(item) === afterKey);
  if (at < 0) seq.items.push(node);
  else seq.items.splice(at + 1, 0, node);
  return String(doc);
}

/**
 * The table text with the column `key` shaped as `draft`: its name and type, a choice column's
 * choices, a number column's total. A type the column leaves takes its own fields with it
 * (choices, total, a formula), as define's setColumn drops a formula. The same text back when
 * nothing changes.
 */
export function setColumnText(
  text: string,
  key: string,
  draft: ColumnDraft,
): string | null {
  const found = columnsOf(text);
  if (!found) return null;
  const { doc, seq } = found;
  const item = seq.items.find((each) => itemKey(each) === key) as
    | YAMLMap<unknown, unknown>
    | undefined;
  if (!item) return null;
  const was = item.get("type");
  const fields = fieldsOf(draft);
  for (const [field, value] of Object.entries(fields)) {
    const now = item.get(field, true) as { toJSON?: () => unknown } | unknown;
    const plain =
      now && typeof now === "object" && "toJSON" in now
        ? (now as { toJSON: () => unknown }).toJSON()
        : now;
    if (JSON.stringify(plain) !== JSON.stringify(value))
      item.set(field, doc.createNode(value));
  }
  if (draft.type !== "choice") item.delete("options");
  if (draft.type !== "number" || !draft.total) item.delete("total");
  if (was !== draft.type) item.delete("formula");
  const out = String(doc);
  return out === String(parseDocument(text, { maxAliasCount: 0 }))
    ? text
    : out;
}

/** The table text without the column `key`, and without it in any view or colour rule. */
export function removeColumnText(text: string, key: string): string | null {
  const found = columnsOf(text);
  if (!found) return null;
  const { doc, seq } = found;
  if (!seq.items.some((item) => itemKey(item) === key)) return null;
  seq.items = seq.items.filter((item) => itemKey(item) !== key);
  dropColumnMentions(doc, key);
  return String(doc);
}

/** What stops working when the column `key` goes or takes another type (the server's `stops`). */
export function columnStops(text: string, key: string): ColumnUse[] {
  return columnUses(parseTable(text).value, key);
}
