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

/** The types the card offers; a shown column (lookup) keeps its own. */
export const CARD_TYPES = Object.freeze([
  "text",
  "number",
  "choice",
  "person",
  "date",
  "check",
  "formula",
  "link",
  "rollup",
] as const);
export type CardType = (typeof CARD_TYPES)[number];

export const isCardType = (type: string): type is CardType =>
  (CARD_TYPES as readonly string[]).includes(type);

/** Words ending in "date" that are no date ("Update", "Candidate"). */
const NOT_DATES = new Set(["candidate", "update", "validate", "mandate"]);
/**
 * Words naming a thing an identifier belongs to; with an identifier mark ("number", "no", "nr",
 * "id", "code", "#") the name is the identifier, text: "Order number", "Invoice no". Without one it
 * is a figure of that thing: "Order total", "Invoice amount" are numbers.
 */
const IDENTIFIED =
  /\b(phone|invoice|order|account|serial|reference|zip|postal|customer)s?\b/;
const IDENTIFIER_MARK = /\b(number|no|nr|id|code)s?\b|#/;
/** A word that is an identifier on its own: "ID number" is text. */
const IDENTIFIER_WORD = /\bids?\b/;
/**
 * A count of something, never an identifier, whatever it counts: "Number of customers", "No. of
 * accounts", "Nr of orders", "Number of IDs", "# of seats" are numbers.
 */
const COUNT_OF = /(\b(number|no|nr)\.?|#)\s*of\b/;
/** Words naming a way to reach someone: "Contact email" is text, not a person. */
const REACH = /\b(email|e-mail|mail|phone|address)s?\b/;
/** Past participles that make a name ending in "on" a date: "Approved on", not "Depends on". */
const DATED = new Set([
  "created",
  "updated",
  "modified",
  "approved",
  "completed",
  "closed",
  "opened",
  "signed",
  "started",
  "ended",
  "paid",
  "delivered",
  "shipped",
  "published",
  "sent",
  "received",
  "submitted",
  "reviewed",
  "born",
  "expires",
]);
/** Words naming a figure ("Price", "Hours", "Number of persons", "How many"). */
const FIGURE =
  /\b(days|how many|number of|(no|nr)\.? of|(cost|price|amount|balance|number|count|hour|score|budget|qty|quantity|total)s?)\b/;

/**
 * The type a new column's name suggests, as the card guesses it until the person picks a type
 * (the RS-45 prototype's guess, without its choice guess: a choice column needs its choices). Words
 * are matched whole, in this order:
 * - a date: "date" as a word or a word's end ("Due date", "Date due", "Startdate", "Last update
 *   date"; not "Update" or "Candidate"), "deadline", "birthday", "when", a name ending in "on"
 *   after a past participle ("Approved on", "Created on"; not "Depends on" or "Based on"), or
 *   "due" unless a number word is there too ("Due" is a date, "Amount due" a number); "Start",
 *   "End user" and "Day of week" are not;
 * - a person: a name ending in "by" ("Approved by", "Done by");
 * - yes or no: a name starting with is, has, can, done, should or approved ("Is paid", "Done",
 *   "Approved?");
 * - a number: "#" first, a currency or percent sign, or a figure word: price, cost, amount,
 *   balance, count, hours, days, score, budget, quantity, total, number, "number of", "how many"
 *   ("Number of persons", "No. of accounts", "Nr of orders", "Number of IDs", "Person days",
 *   "How many?"), but never for an identifier ("Phone number", "Order number", "Serial number",
 *   "ID number" are text; "Order total" and "Number of customers" are numbers) and not "Opening
 *   hours"; "T-shirt size" is text;
 * - a person: owner, person, who, assignee, contact, reviewer, unless it names a way to reach them
 *   ("Contact email", "Contact phone" are text);
 * - yes or no: a name ending in "?" that nothing above matched ("Paid?", "Active?");
 * - else text.
 */
export function guessType(name: string): CardType {
  const n = name.trim().toLowerCase();
  if (!n) return "text";
  const words = n.split(/[^a-z0-9]+/).filter(Boolean);
  const lastWord = words.at(-1) ?? "";
  const dateWord = words.some((w) => {
    const one = w.endsWith("dates") ? w.slice(0, -1) : w;
    return one === "date" || (one.endsWith("date") && !NOT_DATES.has(one));
  });
  const identifier =
    !COUNT_OF.test(n) &&
    (IDENTIFIER_WORD.test(n) ||
      (IDENTIFIED.test(n) && IDENTIFIER_MARK.test(n)));
  const figure =
    !identifier &&
    !/\bopening hours\b/.test(n) &&
    (/^#/.test(n) || /[€$%]/.test(n) || FIGURE.test(n));
  if (
    dateWord ||
    /\b(deadline|birthday|when)\b/.test(n) ||
    (words.length > 1 && lastWord === "on" && DATED.has(words.at(-2) ?? "")) ||
    (/\bdue\b/.test(n) && !figure)
  )
    return "date";
  if (words.length > 1 && lastWord === "by") return "person";
  if (/^(is|has|can|done|should|approved)\b/.test(n)) return "check";
  if (figure) return "number";
  if (
    /\b(owner|person|who|assignee|contact|reviewer)s?\b/.test(n) &&
    !REACH.test(n)
  )
    return "person";
  if (n.endsWith("?")) return "check";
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
  /** DG-586: the other table (`ws/<id>`) a link points to or a rollup adds up. */
  readonly table?: string;
  /** A link that holds several rows in one cell. */
  readonly many?: boolean;
  /** A lookup, from a suggested name: the link here and the column there. */
  readonly via?: string;
  /** What a lookup shows, or a rollup adds up (none when it counts). */
  readonly column?: string;
  /** A rollup: that table's column that links here, what it does, and which rows. */
  readonly link?: string;
  readonly agg?: string;
  readonly where?: { readonly key: string; readonly value: string } | null;
}

/** DG-586: what a link, a lookup and a rollup say beyond name and type. */
function linkFields(draft: ColumnDraft): Record<string, unknown> {
  if (draft.type === "link")
    return { table: draft.table, ...(draft.many ? { many: true } : {}) };
  if (draft.type === "lookup") return { via: draft.via, column: draft.column };
  if (draft.type !== "rollup") return {};
  return {
    table: draft.table,
    link: draft.link,
    ...(draft.agg === "count" ? {} : { column: draft.column }),
    agg: draft.agg,
    ...(draft.where ? { where: draft.where } : {}),
  };
}
const LINK_FIELDS = [
  "table",
  "many",
  "via",
  "column",
  "link",
  "agg",
  "where",
] as const;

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
      ...linkFields(draft),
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
  // DG-586: only what differs; a field the draft no longer has is cleared (a type's own fields go
  // with the type, by the define's rules).
  if (["link", "lookup", "rollup"].includes(draft.type)) {
    const fields = linkFields(draft);
    for (const field of LINK_FIELDS) {
      const before = draft.type === column.type ? column[field] : undefined;
      if (JSON.stringify(fields[field]) !== JSON.stringify(before))
        set[field] = fields[field] ?? null;
    }
  }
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
      from: before[i]!,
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
    (operation) => operation.op === "setColumn" && "label" in operation.set,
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
