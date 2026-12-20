/**
 * DG-585: the column card's changes to a table's definition, as operations of the one define path
 * (`defineTable`, src/spec/table-define.mjs) that the MCP `table` tool's `define` runs on the
 * server: `addColumn` (with `after`), `setColumn` and `removeColumn`. The card builds the
 * operations; the define edits the YAML through its document model, so comments, the other
 * columns and every other line stay as they were, and a removed column leaves every view and
 * colour rule that names it. A dry run of the same operations on the held text answers what stops
 * working and what the server would refuse, before anything is saved. "At the bottom" is the
 * column's `total`, offered only for the types `totalChoices` names (number, formula, rollup).
 */
import {
  defineDiagnostics,
  defineTable,
  type DefineOperation,
  type DefineStop,
} from "../../spec/table-define.mjs";
import { totalChoices } from "../../spec/table-source.mjs";
import type { TableColumn } from "./table-client";

/** The types the card offers; a worked-out column of another kind (lookup, rollup) keeps its own. */
export const CARD_TYPES = Object.freeze([
  "text",
  "number",
  "choice",
  "person",
  "date",
  "check",
  "formula",
] as const);
export type CardType = (typeof CARD_TYPES)[number];

export const isCardType = (type: string): type is CardType =>
  (CARD_TYPES as readonly string[]).includes(type);

/**
 * The type a new column's name suggests, as the card guesses it until the person picks a type
 * (the RS-45 prototype's guess, without its choice guess: a choice column needs its choices):
 * "Due date", "Startdate", "Deadline" a date (not "Update" or "Candidate"); "Owner", "Assignee" a person; "Is paid", "Done",
 * "Approved?" yes or no; "Price", "Hours", "Count", "# of seats", "Budget €" a number; else text.
 */
export function guessType(name: string): CardType {
  const n = name.trim().toLowerCase();
  if (!n) return "text";
  if (
    /\b(due|deadline|when|start|end|day of)\b/.test(n) ||
    (/date\b/.test(n) && !/\b(candidate|update|validate|mandate)s?\b/.test(n))
  )
    return "date";
  if (/\b(owner|person|who|assignee|contact|reviewer)s?\b/.test(n))
    return "person";
  if (/\?$/.test(n) || /^(is|has|done|approved)\b/.test(n)) return "check";
  if (
    /^#/.test(n) ||
    /[€$%]/.test(n) ||
    /\b(days|(cost|price|amount|number|count|hour|score|budget|qty|quantity|total|size)s?)\b/.test(
      n,
    )
  )
    return "number";
  return "text";
}

/** What the card holds: the column as the person shapes it. */
export interface ColumnDraft {
  readonly label: string;
  readonly type: string;
  /** A choice column's choices, in order. */
  readonly options?: readonly string[];
  /** A formula column's formula as shown (column names in braces); the define stores keys. */
  readonly formula?: string;
  /** "At the bottom": the total the grid shows under the column; null or absent for none. */
  readonly total?: ColumnTotal | null;
}

/** What a column can show at the bottom of the grid. */
export type ColumnTotal = "sum" | "average";

/** The draft's total when its type takes one, else null. */
export const draftTotal = (draft: ColumnDraft): ColumnTotal | null =>
  draft.total && totalChoices(draft.type).includes(draft.total)
    ? draft.total
    : null;

/** The choices as the card leaves them: trimmed, none empty, each once. */
export function cleanOptions(options: readonly string[]): string[] {
  const out: string[] = [];
  for (const option of options) {
    const trimmed = option.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/** Letters a decomposition does not split into a base letter and a mark. */
const FOLDS: Readonly<Record<string, string>> = Object.freeze({
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  ł: "l",
  đ: "d",
  þ: "th",
  ð: "d",
});

/**
 * A column's name as a key: lower-case letters, digits and underscores, starting with a letter
 * ("Größe" gives `grosse`, "Day rate" gives `day_rate`); `column` when no letter is left.
 */
export function keyStem(label: string): string {
  const folded = label
    .toLowerCase()
    .replace(/[ßæœøłđþð]/g, (letter) => FOLDS[letter] ?? letter)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .slice(0, 40)
    .replace(/_+$/, "");
  return folded || "column";
}

/**
 * A key for a new column: its name as a key (`keyStem`) when no column has it and no `tail` is
 * asked, else with four random letters after it. A removed column's key never comes back (the
 * server refuses it, server/managed/table-keys.mjs) and this page cannot see earlier revisions,
 * so the card asks for a tail only after the server refused the bare name.
 */
export function newColumnKey(
  label: string,
  taken: readonly string[],
  {
    tail = false,
    random = Math.random,
  }: { readonly tail?: boolean; readonly random?: () => number } = {},
): string {
  const stem = keyStem(label);
  if (!tail && !taken.includes(stem)) return stem;
  for (;;) {
    let letters = "";
    for (let i = 0; i < 4; i++)
      letters += String.fromCharCode(97 + Math.floor(random() * 26));
    const key = `${stem}_${letters}`;
    if (!taken.includes(key)) return key;
  }
}

/** The operation that adds the draft as the column `key`, right after `after` (last when null). */
export function addOperation(
  key: string,
  draft: ColumnDraft,
  after: string | null,
): DefineOperation {
  return {
    op: "addColumn",
    column: {
      key,
      label: draft.label.trim(),
      type: draft.type,
      ...(draft.type === "choice"
        ? { options: cleanOptions(draft.options ?? []) }
        : {}),
      ...(draft.type === "formula" ? { formula: draft.formula ?? "" } : {}),
      ...(draftTotal(draft) ? { total: draftTotal(draft) } : {}),
    },
    ...(after ? { after } : {}),
  };
}

/**
 * The operations that make `column` what the draft says: only the fields that differ (a column
 * leaving choice drops its choices; one leaving formula drops its formula, and one leaving the
 * types that take a total drops its total, by the define's rules).
 * `shownFormula` is the column's formula as the card first showed it. None when nothing differs.
 */
export function setOperations(
  column: TableColumn,
  draft: ColumnDraft,
  shownFormula = "",
): DefineOperation[] {
  const set: Record<string, unknown> = {};
  const label = draft.label.trim();
  if (label !== column.label) set.label = label;
  if (draft.type !== column.type) set.type = draft.type;
  // DG-585: choices renamed in place are renameOption operations (the rows follow), never a
  // new list (which would leave the rows on the old words, marked).
  const renames = renameOperations(column, draft);
  if (renames.length) {
    return Object.keys(set).length
      ? [...renames, { op: "setColumn", key: column.key, set }]
      : renames;
  }
  if (draft.type === "choice") {
    const options = cleanOptions(draft.options ?? []);
    const before = column.options ?? [];
    if (
      options.length !== before.length ||
      options.some((option, i) => option !== before[i])
    )
      set.options = options;
  } else if (column.type === "choice") set.options = null;
  if (
    draft.type === "formula" &&
    (draft.type !== column.type || (draft.formula ?? "") !== shownFormula)
  )
    set.formula = draft.formula ?? "";
  if (totalChoices(draft.type).length) {
    const total = draftTotal(draft);
    if (total !== (column.total ?? null)) set.total = total;
  }
  return Object.keys(set).length
    ? [{ op: "setColumn", key: column.key, set }]
    : [];
}

/**
 * DG-585 (lead call 2026-12-20): the choices of `column` the card renames, as renameOption
 * operations, in order. A pure rename only: the column is a choice and stays one, the list keeps
 * its length, and each place whose word changed holds a word the column did not have (a word
 * moved to another place is a reorder, not a rename). Anything else (a choice added, removed or
 * moved) is no rename: the card sends the whole list (`set.options`) as before.
 */
export function renameOperations(
  column: TableColumn,
  draft: ColumnDraft,
): Extract<DefineOperation, { op: "renameOption" }>[] {
  if (column.type !== "choice" || draft.type !== "choice") return [];
  const options = cleanOptions(draft.options ?? []);
  const before = column.options ?? [];
  if (options.length !== before.length) return [];
  const renames: Extract<DefineOperation, { op: "renameOption" }>[] = [];
  for (const [i, word] of options.entries()) {
    if (word === before[i]) continue;
    if (before.includes(word)) return [];
    renames.push({
      op: "renameOption",
      key: column.key,
      from: before[i],
      to: word,
    });
  }
  return renames;
}

/** DG-585: the renames `operations` make, as the save carries them to the rows. */
export const renamesOf = (operations: readonly DefineOperation[]) =>
  operations.flatMap((operation) =>
    operation.op === "renameOption"
      ? [{ key: operation.key, from: operation.from, to: operation.to }]
      : [],
  );

/**
 * DG-585: the Undo of a card change that renamed choices: each rename back, last first, and the
 * name back when the change also renamed the column. Made on the head the change saved, so the
 * rows follow back too (a restore of the revision before would leave them on the new words).
 */
export function renameUndo(
  column: TableColumn,
  operations: readonly DefineOperation[],
): DefineOperation[] {
  const back: DefineOperation[] = renamesOf(operations)
    .reverse()
    .map(({ key, from, to }) => ({
      op: "renameOption",
      key,
      from: to,
      to: from,
    }));
  const label = operations.some(
    (operation) =>
      operation.op === "setColumn" && "label" in operation.set,
  );
  return label
    ? [
        ...back,
        { op: "setColumn", key: column.key, set: { label: column.label } },
      ]
    : back;
}

/** The operation that deletes the column `key`. */
export const removeOperation = (key: string): DefineOperation => ({
  op: "removeColumn",
  key,
});

/** The table text after `operations` (the define refuses in words: a DefineError). */
export const applyOperations = (
  yaml: string,
  operations: readonly DefineOperation[],
): string => defineTable(yaml, operations).yaml;

/** What a change would do, worked out on the held text before anything is saved. */
export interface DryRun {
  /** What stops working ("Weight reads it", "View “Open” filters by it"). */
  readonly stops: readonly DefineStop[];
  /** What the server would refuse that the text did not have before (a formula left reading nothing). */
  readonly blocked: readonly string[];
}

const problemOf = (d: Record<string, unknown>) =>
  `${String(d.column ?? "")}\u0000${String(d.code ?? "")}\u0000${String(d.message ?? "")}`;

/** The dry run of `operations` on `yaml`: the define's stops and the problems the change adds. */
export function dryRun(
  yaml: string,
  operations: readonly DefineOperation[],
): DryRun {
  const before = defineTable(yaml, []);
  const after = defineTable(yaml, operations);
  const had = new Set(
    defineDiagnostics(before.yaml, before.columns)
      .filter((d) => d.severity !== "warning")
      .map(problemOf),
  );
  const blocked = defineDiagnostics(after.yaml, after.columns)
    .filter((d) => d.severity !== "warning" && !had.has(problemOf(d)))
    .map((d) => String(d.message ?? ""));
  return { stops: after.stops, blocked };
}
