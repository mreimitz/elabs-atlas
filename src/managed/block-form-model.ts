/**
 * DG-165 part 6: the block page's form, as pure functions over the definition's YAML text (no
 * React, no fetch), so the form and the YAML view are one draft and testable without a DOM.
 *
 * - `BLOCK_FORM_FIELDS` describes each kind's form, field by field, in the order of the
 *   definition keys `server/managed/block-kinds.mjs` documents (its schema stays the one check).
 * - `readForm` reads the text as the form's value; text that is not YAML, or not a mapping, is
 *   not shown as a form (the YAML view says what is wrong).
 * - Every edit (`setValue`, `addItem`, `removeItem`, `moveItem`, the CSV and comparison column
 *   edits) takes the text and returns the new text. Each goes through the `yaml` Document API,
 *   so the rest of the text keeps its comments, key order, quoting and flow or block style; a
 *   key the form adds goes where the documented key order puts it.
 * - `placeProblems` puts each problem (`{ path, message }`, a dotted path) at the field the form
 *   draws for that path, or the nearest enclosing one; the rest (an unknown key, the whole
 *   definition) are listed above the form.
 */
import {
  isMap,
  isScalar,
  isSeq,
  parseDocument,
  stringify,
  type Document,
  type Pair,
  type YAMLMap,
  type YAMLSeq,
} from "yaml";
import {
  BLOCK_CHART_TYPES,
  HERO_VARIANTS,
  parseBlockCsv,
} from "../../server/managed/document-references.mjs";
import type { BlockKind, BlockProblem } from "./document-blocks";

export type FormPath = readonly (string | number)[];

export interface FieldOption {
  value: string;
  label: string;
}

interface FieldBase {
  key: string;
  label: string;
  /** A key the kind's schema requires. */
  required?: boolean;
  /** One line under the label. */
  help?: string;
}

export type FormField = FieldBase &
  (
    | { type: "text"; placeholder?: string }
    | { type: "area" }
    | { type: "select"; options: readonly FieldOption[] }
    | { type: "integer"; min: number; max: number }
    /** A number or a text (a pricing plan's price). */
    | { type: "price" }
    /** On or absent (off is written by removing the key). */
    | { type: "switch" }
    /** Absent, true or false (the kind's default when absent). */
    | { type: "tri"; yes: string; no: string }
    | { type: "strings"; itemLabel: string; max: number; newItem: string }
    /** Element ids of the chosen diagram; suggested from it. */
    | { type: "elements"; itemLabel: string; max: number }
    | {
        type: "records";
        itemLabel: string;
        min: number;
        max: number;
        fields: readonly FormField[];
      }
    /** An optional nested mapping (a hero's picture, a plan's call to action). */
    | { type: "record"; fields: readonly FormField[] }
    /** CSV text, edited as a table. */
    | { type: "csv" }
    /** A comparison row's values, one per column. */
    | { type: "values" }
    /** A diagram view's `ws/` diagram or component, chosen with the reference picker. */
    | { type: "ref" }
    /** A diagram view's story step, chosen from the diagram's steps. */
    | { type: "step" }
    /** Kept as it is; edited in the YAML view only (a chart's design head). */
    | { type: "yaml-only" }
  );

const options = (
  values: readonly string[],
  labels: Record<string, string> = {},
) =>
  values.map((value) => ({
    value,
    label: labels[value] ?? value.charAt(0).toUpperCase() + value.slice(1),
  }));

const ALIGN = options(["left", "center", "right", "full"], {
  full: "Full width",
});

/** Each kind's form, in its definition's documented key order. */
export const BLOCK_FORM_FIELDS: Record<BlockKind, readonly FormField[]> = {
  chart: [
    {
      key: "type",
      label: "Chart type",
      type: "select",
      required: true,
      options: options(BLOCK_CHART_TYPES, { kpi: "KPI" }),
    },
    { key: "title", label: "Title", type: "text" },
    { key: "caption", label: "Caption", type: "text" },
    {
      key: "width",
      label: "Width",
      type: "text",
      placeholder: "60%",
      help: "A width such as 60% or 480px; empty for the column's width.",
    },
    { key: "align", label: "Alignment", type: "select", options: ALIGN },
    {
      key: "height",
      label: "Height (pixels)",
      type: "integer",
      min: 1,
      max: 10000,
    },
    {
      key: "design",
      label: "Design",
      type: "yaml-only",
      help: "The chart's design settings are edited in the YAML view.",
    },
    {
      key: "data",
      label: "Data",
      type: "csv",
      required: true,
      help: "The first row names the columns.",
    },
  ],
  datatable: [
    { key: "caption", label: "Caption", type: "text" },
    {
      key: "rows",
      label: "Rows shown at once",
      type: "integer",
      min: 1,
      max: 100,
    },
    {
      key: "sortable",
      label: "Sorting",
      type: "tri",
      yes: "Readers can sort",
      no: "Readers cannot sort",
    },
    {
      key: "data",
      label: "Data",
      type: "csv",
      required: true,
      help: "The first row names the columns.",
    },
  ],
  hero: [
    { key: "title", label: "Title", type: "text", required: true },
    { key: "subtitle", label: "Subtitle", type: "text" },
    {
      key: "variant",
      label: "Variant",
      type: "select",
      options: options(HERO_VARIANTS),
    },
    {
      key: "image",
      label: "Background image",
      type: "text",
      placeholder: "asset:<picture id>",
      help: "asset:<picture id> (a picture in Media) or ws/<document id> (an Image asset).",
    },
    {
      key: "tone",
      label: "Tone",
      type: "select",
      options: options(["light", "dark", "teal"]),
    },
    {
      key: "align",
      label: "Alignment",
      type: "select",
      options: options(["left", "right"]),
    },
    {
      key: "picture",
      label: "Picture",
      type: "record",
      fields: [
        {
          key: "src",
          label: "Picture source",
          type: "text",
          required: true,
          placeholder: "asset:<picture id>",
        },
        { key: "alt", label: "Picture description", type: "text" },
      ],
    },
    { key: "lead", label: "Lead text", type: "area" },
    {
      key: "links",
      label: "Links",
      type: "records",
      itemLabel: "Link",
      min: 0,
      max: 8,
      fields: [
        { key: "label", label: "Label", type: "text", required: true },
        {
          key: "href",
          label: "Address",
          type: "text",
          required: true,
          placeholder: "https://",
        },
      ],
    },
  ],
  comparison: [
    { key: "title", label: "Title", type: "text" },
    { key: "caption", label: "Caption", type: "text" },
    {
      key: "columns",
      label: "Columns",
      type: "records",
      itemLabel: "Column",
      required: true,
      min: 1,
      max: 8,
      fields: [
        { key: "name", label: "Name", type: "text", required: true },
        { key: "highlight", label: "Recommended", type: "switch" },
      ],
    },
    {
      key: "rows",
      label: "Rows",
      type: "records",
      itemLabel: "Row",
      required: true,
      min: 1,
      max: 200,
      fields: [
        { key: "feature", label: "Feature", type: "text", required: true },
        { key: "values", label: "Values", type: "values", required: true },
      ],
    },
  ],
  pricing: [
    { key: "title", label: "Title", type: "text" },
    { key: "caption", label: "Caption", type: "text" },
    {
      key: "plans",
      label: "Plans",
      type: "records",
      itemLabel: "Plan",
      required: true,
      min: 1,
      max: 6,
      fields: [
        { key: "name", label: "Name", type: "text", required: true },
        {
          key: "price",
          label: "Price",
          type: "price",
          required: true,
          help: "A number, or a text such as On request.",
        },
        { key: "period", label: "Period", type: "text" },
        { key: "summary", label: "Summary", type: "text" },
        {
          key: "features",
          label: "Features",
          type: "strings",
          itemLabel: "Feature",
          max: 40,
          newItem: "A feature",
        },
        {
          key: "cta",
          label: "Call to action",
          type: "record",
          fields: [
            { key: "label", label: "Label", type: "text", required: true },
            {
              key: "href",
              label: "Address",
              type: "text",
              required: true,
              placeholder: "https://",
            },
          ],
        },
        {
          key: "highlight",
          label: "Highlighted",
          type: "switch",
          help: "At most one plan is highlighted.",
        },
      ],
    },
  ],
  "diagram-view": [
    { key: "ref", label: "Diagram", type: "ref", required: true },
    {
      key: "lens",
      label: "Lens",
      type: "select",
      options: options(["technical", "visual"]),
    },
    { key: "step", label: "Story step", type: "step" },
    { key: "title", label: "Title", type: "text" },
    { key: "description", label: "Description", type: "text" },
    { key: "caption", label: "Caption", type: "text" },
    {
      key: "height",
      label: "Height (pixels)",
      type: "integer",
      min: 1,
      max: 10000,
    },
    {
      key: "crop",
      label: "Crop",
      type: "text",
      placeholder: "0,0,1,1",
      help: "x,y,w,h: four fractions from 0 to 1.",
    },
    {
      key: "hide",
      label: "Hidden elements",
      type: "elements",
      itemLabel: "Element",
      max: 200,
    },
    {
      key: "highlight",
      label: "Highlighted elements",
      type: "elements",
      itemLabel: "Element",
      max: 200,
    },
  ],
};

// ── Reading ─────────────────────────────────────────────────────────────────────────────

export type FormRead =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; reason: "yaml" | "not-mapping" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The text of an edited document. The `yaml` library keeps no flow collection's inner spacing,
 * so a definition written `[a, b]` (the starters, and most written by hand) stays so unless it
 * already spaces one `[ a, b ]`; no line is folded.
 */
function textOf(doc: Document, source: string): string {
  return doc.toString({
    lineWidth: 0,
    flowCollectionPadding: /(?:^|[:\-,] *)[[{] \S/m.test(source),
  });
}

function documentOf(text: string): Document | null {
  try {
    const doc = parseDocument(text, { prettyErrors: false, uniqueKeys: true });
    return doc.errors.length ? null : doc;
  } catch {
    return null;
  }
}

/** The text as the form's value: a mapping (empty text is an empty one). */
export function readForm(text: string): FormRead {
  const doc = documentOf(text);
  if (!doc) return { ok: false, reason: "yaml" };
  if (doc.contents === null) return { ok: true, value: {} };
  if (!isMap(doc.contents)) return { ok: false, reason: "not-mapping" };
  let value: unknown;
  try {
    value = doc.toJS({ maxAliasCount: 0 });
  } catch {
    return { ok: false, reason: "yaml" };
  }
  return isRecord(value)
    ? { ok: true, value }
    : { ok: false, reason: "not-mapping" };
}

/** The value at `path` in a read value, or undefined. */
export function valueAt(value: unknown, path: FormPath): unknown {
  let at: unknown = value;
  for (const part of path) {
    if (Array.isArray(at) && typeof part === "number") at = at[part];
    else if (isRecord(at) && typeof part === "string") at = at[part];
    else return undefined;
  }
  return at;
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────

/** A form edit the text cannot take (it is not a mapping, or no longer reads as YAML). */
export class FormEditError extends Error {}

function editable(text: string): Document {
  const doc = documentOf(text);
  if (!doc) throw new FormEditError("The definition does not read as YAML.");
  if (doc.contents === null) doc.contents = doc.createNode({}) as never;
  if (!isMap(doc.contents))
    throw new FormEditError("The definition is not a mapping.");
  return doc;
}

const keyOf = (pair: Pair): unknown =>
  isScalar(pair.key) ? pair.key.value : pair.key;

const isScalarValue = (value: unknown) =>
  value === null || ["string", "number", "boolean"].includes(typeof value);

/** The documented key order of the mapping at `path` (dotted, list indices dropped). */
function keyOrder(kind: BlockKind | null, path: FormPath): string[] {
  if (!kind) return [];
  let fields: readonly FormField[] = BLOCK_FORM_FIELDS[kind];
  for (const part of path) {
    if (typeof part === "number") continue;
    const field = fields.find((one) => one.key === part);
    if (!field || !("fields" in field)) return [];
    fields = field.fields;
  }
  return fields.map((field) => field.key);
}

/** The node at `path` (the root for an empty path). */
function nodeAt(doc: Document, path: FormPath): unknown {
  return path.length === 0 ? doc.contents : doc.getIn(path, true);
}

function putInMap(
  doc: Document,
  map: YAMLMap,
  key: string,
  value: unknown,
  order: readonly string[],
) {
  const pair = (map.items as Pair[]).find((item) => keyOf(item) === key);
  if (pair) {
    if (isScalar(pair.value) && isScalarValue(value)) pair.value.value = value;
    else pair.value = doc.createNode(value);
    return;
  }
  const created = doc.createPair(key, value);
  const rank = order.indexOf(key);
  let at = map.items.length;
  if (rank >= 0) {
    const later = (map.items as Pair[]).findIndex((item) => {
      const other = order.indexOf(String(keyOf(item)));
      return other > rank;
    });
    if (later >= 0) at = later;
  }
  map.items.splice(at, 0, created as never);
}

function putInSeq(doc: Document, seq: YAMLSeq, index: number, value: unknown) {
  const prev = seq.items[index];
  if (isScalar(prev) && isScalarValue(value)) prev.value = value;
  else seq.items[index] = doc.createNode(value) as never;
}

/** Creates the missing mappings on the way to `path`'s parent. */
function parentOf(
  doc: Document,
  path: FormPath,
  kind: BlockKind | null,
): YAMLMap | YAMLSeq {
  const parentPath = path.slice(0, -1);
  const parent = nodeAt(doc, parentPath);
  if (isMap(parent) || isSeq(parent)) return parent;
  if (parentPath.length === 0)
    throw new FormEditError("The definition is not a mapping.");
  const grand = parentOf(doc, parentPath, kind);
  const key = parentPath[parentPath.length - 1]!;
  if (isMap(grand) && typeof key === "string")
    putInMap(doc, grand, key, {}, keyOrder(kind, parentPath.slice(0, -1)));
  else if (isSeq(grand) && typeof key === "number")
    putInSeq(doc, grand, key, {});
  else throw new FormEditError("The definition has another shape here.");
  return nodeAt(doc, parentPath) as YAMLMap;
}

/**
 * Sets the value at `path` (`undefined` removes the key, and a nested mapping it leaves empty)
 * and returns the new text. `kind` places a new key in its documented order.
 */
export function setValue(
  text: string,
  path: FormPath,
  value: unknown,
  kind: BlockKind | null = null,
): string {
  const doc = editable(text);
  const key = path[path.length - 1];
  if (key === undefined) throw new FormEditError("No field is named.");
  if (value === undefined) {
    if (doc.hasIn(path)) doc.deleteIn(path);
    // A nested mapping (a picture, a call to action) left empty goes too.
    for (let up = path.length - 1; up > 0; up--) {
      const at = path.slice(0, up);
      const node = nodeAt(doc, at);
      if (
        isMap(node) &&
        node.items.length === 0 &&
        typeof at[at.length - 1] === "string"
      )
        doc.deleteIn(at);
      else break;
    }
    return textOf(doc, text);
  }
  const parent = parentOf(doc, path, kind);
  if (isMap(parent) && typeof key === "string")
    putInMap(doc, parent, key, value, keyOrder(kind, path.slice(0, -1)));
  else if (isSeq(parent) && typeof key === "number")
    putInSeq(doc, parent, key, value);
  else throw new FormEditError("The definition has another shape here.");
  return textOf(doc, text);
}

function seqAt(doc: Document, path: FormPath): YAMLSeq | null {
  const node = nodeAt(doc, path);
  return isSeq(node) ? node : null;
}

/** Appends `item` to the list at `path` (made when absent) and returns the new text. */
export function addItem(
  text: string,
  path: FormPath,
  item: unknown,
  kind: BlockKind | null = null,
): string {
  const doc = editable(text);
  const seq = seqAt(doc, path);
  if (!seq) {
    if (doc.hasIn(path) && doc.getIn(path) !== null)
      throw new FormEditError("This is not a list.");
    return setValue(textOf(doc, text), path, [item], kind);
  }
  seq.items.push(doc.createNode(item) as never);
  return textOf(doc, text);
}

/** Removes item `index` of the list at `path`. */
export function removeItem(
  text: string,
  path: FormPath,
  index: number,
): string {
  const doc = editable(text);
  const seq = seqAt(doc, path);
  if (!seq || index < 0 || index >= seq.items.length)
    throw new FormEditError("There is no such item.");
  seq.items.splice(index, 1);
  return textOf(doc, text);
}

function move<T>(items: T[], from: number, to: number) {
  const [item] = items.splice(from, 1);
  items.splice(to, 0, item!);
}

/** Moves item `from` of the list at `path` to `to` (its comments move with it). */
export function moveItem(
  text: string,
  path: FormPath,
  from: number,
  to: number,
): string {
  const doc = editable(text);
  const seq = seqAt(doc, path);
  if (
    !seq ||
    from < 0 ||
    to < 0 ||
    from >= seq.items.length ||
    to >= seq.items.length
  )
    throw new FormEditError("There is no such item.");
  move(seq.items, from, to);
  return textOf(doc, text);
}

// ── Comparison columns: a column's values move with it ─────────────────────────────────

function eachRowValues(doc: Document, run: (values: YAMLSeq) => void) {
  const rows = seqAt(doc, ["rows"]);
  for (const row of rows?.items ?? []) {
    if (!isMap(row)) continue;
    const values = row.get("values", true);
    if (isSeq(values)) run(values);
  }
}

/** Adds a column named `name`; each row gets an empty (null) value for it. */
export function addComparisonColumn(text: string, name: string): string {
  const doc = editable(text);
  const columns = seqAt(doc, ["columns"]);
  if (columns) columns.items.push(doc.createNode({ name }) as never);
  else
    putInMap(
      doc,
      doc.contents as YAMLMap,
      "columns",
      [{ name }],
      keyOrder("comparison", []),
    );
  eachRowValues(doc, (values) =>
    values.items.push(doc.createNode(null) as never),
  );
  return textOf(doc, text);
}

/** Removes column `index` and each row's value for it. */
export function removeComparisonColumn(text: string, index: number): string {
  const doc = editable(text);
  const columns = seqAt(doc, ["columns"]);
  if (!columns || index < 0 || index >= columns.items.length)
    throw new FormEditError("There is no such column.");
  columns.items.splice(index, 1);
  eachRowValues(doc, (values) => {
    if (index < values.items.length) values.items.splice(index, 1);
  });
  return textOf(doc, text);
}

/** Moves column `from` to `to`, and each row's value with it. */
export function moveComparisonColumn(
  text: string,
  from: number,
  to: number,
): string {
  const doc = editable(text);
  const columns = seqAt(doc, ["columns"]);
  const count = columns?.items.length ?? 0;
  if (!columns || from < 0 || to < 0 || from >= count || to >= count)
    throw new FormEditError("There is no such column.");
  move(columns.items, from, to);
  eachRowValues(doc, (values) => {
    if (from < values.items.length && to < values.items.length)
      move(values.items, from, to);
  });
  return textOf(doc, text);
}

/** A new comparison row: one empty value per column, written as a flow list. */
export function addComparisonRow(text: string, feature: string): string {
  const doc = editable(text);
  const columns = seqAt(doc, ["columns"])?.items.length ?? 1;
  const values = doc.createNode(Array.from({ length: columns }, () => null));
  (values as YAMLSeq).flow = true;
  const row = doc.createNode({ feature });
  (row as YAMLMap).set("values", values);
  if (!seqAt(doc, ["rows"]))
    putInMap(
      doc,
      doc.contents as YAMLMap,
      "rows",
      [],
      keyOrder("comparison", []),
    );
  seqAt(doc, ["rows"])!.items.push(row as never);
  return textOf(doc, text);
}

/** A comparison cell: yes, no, not stated, or a text. */
export type ComparisonCell = true | false | null | string;

export function comparisonCellOf(value: unknown): ComparisonCell {
  if (value === true || value === false || value === null) return value;
  if (typeof value === "string") return value;
  if (value === undefined) return null;
  return String(value);
}

// ── CSV data, edited as a table ─────────────────────────────────────────────────────────

/** At most this many data rows are drawn as fields; the rest stay as they are. */
export const CSV_FORM_ROWS = 200;

export type CsvTable =
  { ok: true; header: string[]; rows: string[][] } | { ok: false };

/** The CSV text as a header and rows; a broken record keeps it to the YAML view. */
export function csvTable(data: unknown): CsvTable {
  if (data === undefined || data === null || data === "")
    return { ok: true, header: [], rows: [] };
  if (typeof data !== "string") return { ok: false };
  const parsed = parseBlockCsv(data);
  if (parsed.problems.length > 0) return { ok: false };
  const width = Math.max(
    parsed.header.length,
    ...parsed.rows.map((row) => row.length),
  );
  const pad = (row: string[]) => [
    ...row,
    ...Array.from({ length: Math.max(0, width - row.length) }, () => ""),
  ];
  return { ok: true, header: pad(parsed.header), rows: parsed.rows.map(pad) };
}

/** One CSV field: quoted when it holds a comma, a quote, a line break or edge spaces. */
export function csvField(value: string): string {
  return /[",\r\n]|^\s|\s$/.test(value)
    ? `"${value.replace(/"/g, '""')}"`
    : value;
}

/** The CSV text of a header and rows, one record per line, ending in a line break. */
export function csvText(
  header: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const lines = [header, ...rows].map((row) => row.map(csvField).join(","));
  return lines.length ? `${lines.join("\n")}\n` : "";
}

export type CsvEdit =
  | { op: "header"; column: number; value: string }
  | { op: "cell"; row: number; column: number; value: string }
  | { op: "add-row" }
  | { op: "remove-row"; row: number }
  | { op: "move-row"; from: number; to: number }
  | { op: "add-column"; name: string }
  | { op: "remove-column"; column: number }
  | { op: "move-column"; from: number; to: number };

/** The table after `edit` (a new array; the old is untouched). */
export function editCsv(
  table: { header: readonly string[]; rows: readonly (readonly string[])[] },
  edit: CsvEdit,
): { header: string[]; rows: string[][] } {
  const header = [...table.header];
  const rows = table.rows.map((row) => [...row]);
  switch (edit.op) {
    case "header":
      header[edit.column] = edit.value;
      break;
    case "cell":
      rows[edit.row]![edit.column] = edit.value;
      break;
    case "add-row":
      rows.push(header.map(() => ""));
      break;
    case "remove-row":
      rows.splice(edit.row, 1);
      break;
    case "move-row":
      move(rows, edit.from, edit.to);
      break;
    case "add-column":
      header.push(edit.name);
      for (const row of rows) row.push("");
      break;
    case "remove-column":
      header.splice(edit.column, 1);
      for (const row of rows) row.splice(edit.column, 1);
      break;
    case "move-column":
      move(header, edit.from, edit.to);
      for (const row of rows) move(row, edit.from, edit.to);
      break;
  }
  return { header, rows };
}

// ── Field values from what is typed ────────────────────────────────────────────────────

/** What a number field writes: nothing when empty, a number when it reads as one, else the text. */
export function integerInput(raw: string): number | string | undefined {
  const text = raw.trim();
  if (text === "") return undefined;
  return /^-?\d+$/.test(text) ? Number(text) : text;
}

/** What a price field writes: a number when it reads as one, else the text as typed. */
export function priceInput(raw: string): number | string {
  const text = raw.trim();
  return /^-?\d+(?:\.\d+)?$/.test(text) && Number.isFinite(Number(text))
    ? Number(text)
    : raw;
}

/** What a text field writes: an optional field left empty is removed. */
export function textInput(raw: string, required = false): string | undefined {
  return raw === "" && !required ? undefined : raw;
}

/**
 * How a reader's (read-only) text inputs look: the brand-ui select and switch already fade when
 * disabled (opacity and the plain border), so a read-only input and textarea take the same two
 * classes and every field of the form reads alike. Set on the form's root, which reaches each
 * one, nested lists and tables included.
 */
export const READ_ONLY_FIELDS =
  "[&_input[readonly]]:border-border [&_input[readonly]]:opacity-50 [&_textarea[readonly]]:border-border [&_textarea[readonly]]:opacity-50";

// ── Problems at their fields ────────────────────────────────────────────────────────────

export const dotted = (path: FormPath): string => path.map(String).join(".");

function collectPaths(
  fields: readonly FormField[],
  base: FormPath,
  value: unknown,
  into: Set<string>,
) {
  for (const field of fields) {
    const path = [...base, field.key];
    into.add(dotted(path));
    const at = valueAt(value, path);
    if (field.type === "records" && Array.isArray(at))
      at.forEach((_, index) => {
        into.add(dotted([...path, index]));
        collectPaths(field.fields, [...path, index], value, into);
      });
    else if (field.type === "record")
      collectPaths(field.fields, path, value, into);
    else if (
      (field.type === "strings" ||
        field.type === "elements" ||
        field.type === "values") &&
      Array.isArray(at)
    )
      at.forEach((_, index) => into.add(dotted([...path, index])));
  }
}

/** The dotted paths of every field the form draws for `value`. */
export function formPaths(kind: BlockKind, value: unknown): Set<string> {
  const paths = new Set<string>();
  collectPaths(BLOCK_FORM_FIELDS[kind], [], value, paths);
  return paths;
}

export interface PlacedFormProblems {
  /** By the dotted path of the field that shows them. */
  at: Map<string, BlockProblem[]>;
  /** The whole definition's, and those no field draws (an unknown key). */
  rest: BlockProblem[];
}

/**
 * Places each problem at the field the form draws for its path, or the nearest enclosing field
 * (`plans.0.cta.label` without a call to action shows at `plans.0.cta`).
 */
export function placeProblems(
  kind: BlockKind,
  value: unknown,
  problems: readonly BlockProblem[],
): PlacedFormProblems {
  const paths = formPaths(kind, value);
  const at = new Map<string, BlockProblem[]>();
  const rest: BlockProblem[] = [];
  for (const problem of problems) {
    let path = problem.path;
    // An unknown key is no field's: it is listed above the form, not at its parent.
    const unknown = problem.message.startsWith("This key is not part");
    while (path !== "" && !paths.has(path)) {
      if (unknown) {
        path = "";
        break;
      }
      const cut = path.lastIndexOf(".");
      path = cut < 0 ? "" : path.slice(0, cut);
    }
    if (path === "") rest.push(problem);
    else at.set(path, [...(at.get(path) ?? []), problem]);
  }
  return { at, rest };
}

/** The problems at `path` and in the items below it (a list's own and its items'). */
export function problemsWithin(
  placed: PlacedFormProblems,
  path: FormPath,
): BlockProblem[] {
  const key = dotted(path);
  const found: BlockProblem[] = [];
  for (const [at, list] of placed.at)
    if (at === key || at.startsWith(`${key}.`)) found.push(...list);
  return found;
}

// ── New items and a new diagram view ───────────────────────────────────────────────────

/** The item a list's Add writes: each record list starts its entry from a valid example. */
export function newRecord(
  kind: BlockKind,
  listKey: string,
  count: number,
): unknown {
  const n = count + 1;
  if (kind === "comparison" && listKey === "columns")
    return { name: `Option ${n}` };
  if (kind === "pricing" && listKey === "plans")
    return { name: `Plan ${n}`, price: 0 };
  if (kind === "hero" && listKey === "links")
    return { label: `Link ${n}`, href: "https://" };
  return {};
}

/** What a new diagram view starts from: the chosen diagram, its lens and step, and its title. */
export function diagramViewDefinition({
  documentId,
  title,
  lens,
  step,
}: {
  documentId: string;
  title?: string;
  lens?: "technical" | "visual";
  step?: string;
}): string {
  const definition: Record<string, unknown> = { ref: `ws/${documentId}` };
  if (lens) definition.lens = lens;
  if (step) definition.step = step;
  if (title) definition.title = title;
  return stringify(definition, { lineWidth: 0 });
}

/** The document id a diagram view's `ref` names, or null. */
export function refDocumentId(ref: unknown): string | null {
  if (typeof ref !== "string" || !ref.startsWith("ws/")) return null;
  const id = ref.slice(3);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
    id,
  )
    ? id
    : null;
}
