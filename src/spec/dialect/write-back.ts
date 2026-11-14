/**
 * DG-14 — write-back. An edit made on the canvas or in the inspector is a TEXT edit (plan
 * D2): every function here parses the text, finds the entry at its DG-09 path and splices
 * new characters in at the source-map offsets, so every line the edit does not touch stays
 * byte-identical. Never a `yaml` Document round trip: `String(doc)` rewrote 29 of 78 lines
 * of the plan sample in hardening (docs/verified-apis.md → yaml). React-free.
 *
 * Every function returns the new text, or `null` when it cannot edit exactly (YAML errors,
 * a path that is not there, a shape it does not write) — the caller then leaves the text
 * alone.
 */
import { parse } from "yaml";
import { parseArchYaml } from "./parse";
import { joinPath, type SourceMap } from "./source-map";
import type { ArchFlowSpec } from "./types";

/** Replace `[from, to)` with `insert`. */
export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

/**
 * What the inspector and the canvas write: a scalar, a list of words, or a position. A position
 * writes the coordinates it has, `x` first (DG-94 P4c: a process step may write one of them).
 */
export type WriteValue =
  | string
  | number
  | boolean
  | readonly string[]
  // DG-286: a `links` list, each item a target or `{ to, title }` (element-links.ts).
  | readonly WriteListItem[]
  | { readonly x?: number; readonly y?: number }
  // Owner decision 2026-10-10: a zone's `size: { width, height }`.
  | { readonly width: number; readonly height: number };

/** DG-286: one item of a written list: a word, or a `{ to, title }` link. */
export type WriteListItem =
  string | { readonly to: string; readonly title?: string };

/** Key → new value; `undefined` removes the key. */
export type EntryPatch = Readonly<Record<string, WriteValue | undefined>>;

/** Applies non-overlapping edits back to front. `null` when two edits overlap. */
export function applyEdits(
  text: string,
  edits: readonly TextEdit[],
): string | null {
  const sorted = [...edits].sort((a, b) => b.from - a.from || b.to - a.to);
  let out = text;
  let floor = Number.POSITIVE_INFINITY;
  for (const edit of sorted) {
    if (edit.to > floor) return null;
    out = out.slice(0, edit.from) + edit.insert + out.slice(edit.to);
    floor = edit.from;
  }
  return out;
}

// ── Values ──────────────────────────────────────────────────────────────────

type Quote = '"' | "'" | "";

function roundTrips(candidate: string, value: string, flow: boolean): boolean {
  try {
    const parsed: unknown = flow
      ? (parse(`[${candidate}]`) as unknown[])[0]
      : parse(candidate);
    return parsed === value;
  } catch {
    return false;
  }
}

/**
 * A scalar as YAML. Strings keep the entry's quote style; a plain string is written plain
 * only when it reads back as the same string in its context (`flow`: inside `{…}` or
 * `[…]`), else double-quoted (JSON's string syntax is valid YAML).
 */
export function yamlScalar(
  value: string | number | boolean,
  flow = false,
  quote: Quote = "",
): string {
  if (typeof value !== "string") return String(value);
  if (quote === "'" && !value.includes("\n"))
    return `'${value.replaceAll("'", "''")}'`;
  if (
    quote === "" &&
    value !== "" &&
    !value.includes("\n") &&
    roundTrips(value, value, flow)
  ) {
    return value;
  }
  return JSON.stringify(value);
}

const isList = (value: WriteValue): value is readonly WriteListItem[] =>
  Array.isArray(value);

/** A list item in flow style; a link with a title is `{ to: …, title: … }`. */
export function yamlListItem(item: WriteListItem): string {
  if (typeof item === "string") return yamlScalar(item, true);
  const parts = [`to: ${yamlScalar(item.to, true)}`];
  if (item.title !== undefined && item.title !== "")
    parts.push(`title: ${yamlScalar(item.title, true)}`);
  return `{ ${parts.join(", ")} }`;
}

function yamlValue(
  value: WriteValue,
  flow: boolean,
  quote: Quote = "",
): string {
  if (isList(value)) return `[${value.map(yamlListItem).join(", ")}]`;
  if (typeof value === "object") {
    // A flow mapping of numbers: a position (`x`, `y`, either may be absent) or a size.
    const keys =
      "width" in value ? (["width", "height"] as const) : (["x", "y"] as const);
    const record = value as Readonly<Record<string, number | undefined>>;
    const parts = keys.flatMap((key) => {
      const at = record[key];
      return at === undefined ? [] : [`${key}: ${Math.round(at)}`];
    });
    return `{ ${parts.join(", ")} }`;
  }
  return yamlScalar(value, flow, quote);
}

// ── Reading ─────────────────────────────────────────────────────────────────

/** `zones[0].children[1]` → `["zones", 0, "children", 1]`. */
export function pathSegments(path: string): (string | number)[] {
  const out: (string | number)[] = [];
  for (const part of path.match(/[^.[\]]+|\[\d+\]/g) ?? []) {
    out.push(part.startsWith("[") ? Number(part.slice(1, -1)) : part);
  }
  return out;
}

/** The plain value at `path` in a parsed document's `raw`. */
export function valueAt(raw: unknown, path: string): unknown {
  let node = raw;
  for (const segment of pathSegments(path)) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string | number, unknown>)[segment];
  }
  return node;
}

interface KeyInfo {
  key: string;
  keyStart: number;
  keyEnd: number;
  /** `[start, end)` of the value; absent for `key:` with no value. */
  value?: readonly [number, number];
}

interface MapInfo {
  path: string;
  start: number;
  end: number;
  /** `{ … }` rather than one key per line. */
  flow: boolean;
  /** The map's own keys, in text order. */
  keys: KeyInfo[];
}

/** End of `[start, end)` without trailing whitespace (a block value ends on its last character). */
function trimEnd(text: string, start: number, end: number): number {
  let at = end;
  while (at > start && /\s/.test(text[at - 1] ?? "")) at -= 1;
  return at;
}

const lineStart = (text: string, at: number) =>
  text.lastIndexOf("\n", at - 1) + 1;

/** Offset just past the newline that ends the line holding `at` (or the text's end). */
function nextLine(text: string, at: number): number {
  const newline = text.indexOf("\n", at);
  return newline === -1 ? text.length : newline + 1;
}

function mapAt(map: SourceMap, path: string): MapInfo | null {
  const range = map.values.get(path);
  if (!range) return null;
  const prefix = path ? `${path}.` : "";
  const keys: KeyInfo[] = [];
  for (const [keyPath, keyRange] of map.keys) {
    if (!keyPath.startsWith(prefix)) continue;
    const key = keyPath.slice(prefix.length);
    if (key === "" || /[.[]/.test(key)) continue;
    keys.push({
      key,
      keyStart: keyRange[0],
      keyEnd: keyRange[1],
      value: map.values.get(keyPath),
    });
  }
  keys.sort((a, b) => a.keyStart - b.keyStart);
  return {
    path,
    start: range[0],
    end: range[1],
    flow: map.text[range[0]] === "{",
    keys,
  };
}

function quoteAt(text: string, at: number): Quote {
  const char = text[at];
  return char === '"' || char === "'" ? char : "";
}

/**
 * The quote style to keep for the scalar at `[start, end)`: the author's, but not double
 * quotes the old value needed anyway (a trailing space typed a keystroke earlier would
 * otherwise quote the value for good).
 */
function styleAt(
  text: string,
  start: number,
  end: number,
  flow: boolean,
): Quote {
  const quote = quoteAt(text, start);
  if (quote !== '"') return quote;
  try {
    const old: unknown = parse(text.slice(start, end));
    return typeof old === "string" && yamlScalar(old, flow) !== old ? "" : '"';
  } catch {
    return '"';
  }
}

// ── Map edits ───────────────────────────────────────────────────────────────

/** Remove `key: value` from its map. */
function removeKey(text: string, info: MapInfo, own: KeyInfo): TextEdit | null {
  // A key with no value (`key:`, or the empty value YAML gives `{ …, key: }`) ends at its colon:
  // take the colon, never what follows it (DG-94 P4c: removing `position:` from
  // `{ …, position: }` ate the space before `}`). The colon is searched for, as `replaceValue`
  // does: a key may be written with spaces before it (`position :`), P4e.
  const valueEnd =
    own.value && own.value[1] > own.value[0]
      ? trimEnd(text, own.value[0], own.value[1])
      : text.indexOf(":", own.keyEnd) + 1;
  if (info.flow) {
    // `{ a: 1, b: 2 }`: take the comma after, else the one before.
    const after = /^\s*,\s*/.exec(text.slice(valueEnd));
    if (after)
      return { from: own.keyStart, to: valueEnd + after[0].length, insert: "" };
    const before = /,\s*$/.exec(text.slice(info.start, own.keyStart));
    const from = before ? info.start + before.index : own.keyStart;
    return { from, to: valueEnd, insert: "" };
  }
  const start = lineStart(text, own.keyStart);
  if (text.slice(start, own.keyStart).trim() === "") {
    return { from: start, to: nextLine(text, valueEnd), insert: "" };
  }
  // The first key of a `- key: value` item: the next key moves up behind the dash.
  const next = info.keys.find((k) => k.keyStart > own.keyStart);
  return next ? { from: own.keyStart, to: next.keyStart, insert: "" } : null;
}

/** Replace the value of an existing key. */
function replaceValue(
  text: string,
  info: MapInfo,
  own: KeyInfo,
  value: WriteValue,
): TextEdit {
  if (!own.value) {
    const colon = text.indexOf(":", own.keyEnd);
    return {
      from: own.keyEnd,
      to: colon + 1,
      insert: `: ${yamlValue(value, info.flow)}`,
    };
  }
  const [start, rawEnd] = own.value;
  const end = trimEnd(text, start, rawEnd);
  // A collapsed empty value (`key:` with nothing at all after it — no space, straight to a
  // newline or a trailing `# comment`) still gets a zero-length range here, sitting wherever
  // the value would start. Every other empty form (`key: `, `key: null`, `key: ""`) already has
  // a real space on at least one side; this one might have none on either side, so the
  // replacement brings its own where the source doesn't.
  const collapsed = start === rawEnd;
  const noLeadGap = collapsed && text[start - 1] === ":";
  const noTrailGap =
    collapsed && text[end] !== undefined && !/\s/.test(text[end] as string);
  const first = text[start];
  const scalar = !isList(value) && typeof value !== "object";
  if (scalar || first === "[" || first === "{") {
    return {
      from: start,
      to: end,
      insert: `${noLeadGap ? " " : ""}${yamlValue(value, info.flow, styleAt(text, start, end, info.flow))}${noTrailGap ? " " : ""}`,
    };
  }
  // A block list or map becomes a flow one on the key's line.
  return {
    from: own.keyEnd,
    to: end,
    insert: `: ${yamlValue(value, info.flow)}`,
  };
}

export interface SetKeysOptions {
  /** Insert new keys after this key's line (default: after the last key but `children`). */
  after?: string;
}

/** The edits that apply `patch` to the map at `info`. `null` when one cannot be exact. */
function setKeysEdits(
  text: string,
  info: MapInfo,
  patch: EntryPatch,
  options: SetKeysOptions = {},
): TextEdit[] | null {
  const edits: TextEdit[] = [];
  const inserts: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    const own = info.keys.find((k) => k.key === key);
    if (value === undefined) {
      if (!own) continue;
      const edit = removeKey(text, info, own);
      if (!edit) return null;
      edits.push(edit);
    } else if (own) {
      edits.push(replaceValue(text, info, own, value));
    } else {
      inserts.push(`${key}: ${yamlValue(value, info.flow)}`);
    }
  }
  if (inserts.length === 0) return edits;
  const kept = info.keys.filter(
    (k) => patch[k.key] !== undefined || !(k.key in patch),
  );
  if (info.flow) {
    const last = kept.at(-1);
    if (!last) {
      return [
        ...edits,
        { from: info.start, to: info.end, insert: `{ ${inserts.join(", ")} }` },
      ];
    }
    const at = last.value
      ? trimEnd(text, last.value[0], last.value[1])
      : last.keyEnd + 1;
    return [...edits, { from: at, to: at, insert: `, ${inserts.join(", ")}` }];
  }
  const first = info.keys[0];
  if (!first) return null;
  const anchor =
    kept.find((k) => k.key === options.after) ??
    kept.filter((k) => k.key !== "children").at(-1);
  if (!anchor) return null;
  const indent = " ".repeat(first.keyStart - lineStart(text, first.keyStart));
  const anchorEnd = anchor.value
    ? trimEnd(text, anchor.value[0], anchor.value[1])
    : anchor.keyEnd + 1;
  const newline = text.indexOf("\n", anchorEnd);
  const crlf = text.includes("\r\n");
  const at =
    newline === -1
      ? text.length
      : newline - (text[newline - 1] === "\r" ? 1 : 0);
  const lines = inserts
    .map((line) => `${crlf ? "\r\n" : "\n"}${indent}${line}`)
    .join("");
  return [...edits, { from: at, to: at, insert: lines }];
}

/**
 * Set or remove keys of the mapping at `path` (a zone, a node, an object-form flow, or `""`
 * for the top level). Existing keys change in place; new keys go on new lines after the
 * last key (before `children:`) at the entry's indent, or inside `{ … }` for a flow map.
 */
export function setEntryKeys(
  text: string,
  path: string,
  patch: EntryPatch,
  options?: SetKeysOptions,
): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const info = mapAt(sourceMap, path);
  if (!info) return null;
  const edits = setKeysEdits(text, info, patch, options);
  return edits && applyEdits(text, edits);
}

/**
 * DG-26 — rename one key of the map at `path` and set its value in ONE splice from the key's
 * start to the value's end (trimEnd), so the key keeps its line and position and a trailing
 * comment stays. Block and flow maps. `null` when `from` is missing or has no value, or `to`
 * already exists.
 */
export function renameEntryKey(
  text: string,
  path: string,
  from: string,
  to: string,
  value: WriteValue,
): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const info = mapAt(sourceMap, path);
  if (!info) return null;
  const own = info.keys.find((k) => k.key === from);
  if (!own || !own.value) return null;
  if (info.keys.some((k) => k.key === to)) return null;
  const end = trimEnd(text, own.value[0], own.value[1]);
  const insert = `${to}: ${yamlValue(value, info.flow)}`;
  return applyEdits(text, [{ from: own.keyStart, to: end, insert }]);
}

/** `{ label: …, kind: … }` for a flow written as `a -> b: …`, label first. */
function flowMap(record: Readonly<Record<string, WriteValue>>): string {
  const keys = Object.keys(record).sort(
    (a, b) => Number(b === "label") - Number(a === "label"),
  );
  return `{ ${keys.map((key) => `${key}: ${yamlValue(record[key] as WriteValue, true)}`).join(", ")} }`;
}

function withPatch(
  base: Readonly<Record<string, WriteValue>>,
  patch: EntryPatch,
): Record<string, WriteValue> {
  const out: Record<string, WriteValue> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete out[key];
    else out[key] = value;
  }
  return out;
}

/**
 * Set or remove keys of a flow in any of DG-09's three forms. A flow written as a string
 * (`- a -> b`) or with a label (`- a -> b: Label`) becomes `- a -> b: { … }` only when a key
 * other than `label` is set; a label alone stays `a -> b: Label`; a shorthand whose last key
 * is removed goes back to `- a -> b`. `from`, `to` and `direction` are the arrow's: never here.
 * `scalar` is the key a shorthand's plain value stands for: `label`, or an ERD relation's
 * `cardinality` (`- a.x -> b.y: one-many`).
 */
export function setFlowKeys(
  text: string,
  flow: Pick<ArchFlowSpec, "path" | "form">,
  patch: EntryPatch,
  scalar = "label",
): string | null {
  if (flow.form === "object") return setEntryKeys(text, flow.path, patch);
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const item = valueAt(raw, flow.path);
  const outer = sourceMap.values.get(flow.path);
  if (!outer) return null;
  const outerEnd = trimEnd(text, outer[0], outer[1]);
  const rewrite = (
    arrow: string,
    record: Readonly<Record<string, WriteValue>>,
  ) => {
    const keys = Object.keys(record);
    const label = record[scalar];
    const body =
      keys.length === 0
        ? arrow
        : keys.length === 1 && typeof label === "string"
          ? `${arrow}: ${yamlScalar(label)}`
          : `${arrow}: ${flowMap(record)}`;
    return applyEdits(text, [{ from: outer[0], to: outerEnd, insert: body }]);
  };
  if (typeof item === "string") return rewrite(item, withPatch({}, patch));
  if (item === null || typeof item !== "object") return null;
  const arrow = Object.keys(item)[0];
  if (arrow === undefined) return null;
  const value = (item as Record<string, unknown>)[arrow];
  if (value !== null && typeof value === "object") {
    const inner = mapAt(sourceMap, joinPath(flow.path, arrow));
    if (!inner) return null;
    const left = inner.keys.filter(
      (k) => !(k.key in patch) || patch[k.key] !== undefined,
    );
    const added = Object.entries(patch).some(
      ([key, v]) => v !== undefined && !inner.keys.some((k) => k.key === key),
    );
    if (left.length === 0 && !added) return rewrite(arrow, {});
    const edits = setKeysEdits(text, inner, patch);
    return edits && applyEdits(text, edits);
  }
  const base: Record<string, WriteValue> =
    value === null || value === undefined ? {} : { [scalar]: String(value) };
  const next = withPatch(base, patch);
  const labelRange = sourceMap.values.get(joinPath(flow.path, arrow));
  if (
    labelRange &&
    Object.keys(next).length === 1 &&
    typeof next[scalar] === "string"
  ) {
    const end = trimEnd(text, labelRange[0], labelRange[1]);
    const quote = styleAt(text, labelRange[0], end, false);
    return applyEdits(text, [
      {
        from: labelRange[0],
        to: end,
        insert: yamlScalar(next[scalar] as string, false, quote),
      },
    ]);
  }
  return rewrite(arrow, next);
}

// ── Entries ─────────────────────────────────────────────────────────────────

const PARENT_SEQ = /^(.*)\[(\d+)\]$/;

/**
 * Remove whole list entries (zones, nodes, flows, notes) by path. An entry nested in another
 * removed one goes with it; a list left empty loses its key too (`children:` with no items
 * is not a list). Each entry must start on its own `- ` line.
 */
export function removeEntries(
  text: string,
  paths: readonly string[],
): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const unique = [...new Set(paths)].filter(
    (path) =>
      !paths.some((other) => other !== path && path.startsWith(`${other}.`)),
  );
  const bySeq = new Map<string, string[]>();
  for (const path of unique) {
    const match = PARENT_SEQ.exec(path);
    if (!match) return null;
    const seq = match[1] ?? "";
    bySeq.set(seq, [...(bySeq.get(seq) ?? []), path]);
  }
  const edits: TextEdit[] = [];
  for (const [seq, items] of bySeq) {
    const list = valueAt(raw, seq);
    if (!Array.isArray(list)) return null;
    if (items.length === list.length) {
      // Every item goes: remove `seq:` itself from the map that holds it.
      const holder = seq.replace(/\.[^.[\]]+$/, "");
      const info = mapAt(sourceMap, holder === seq ? "" : holder);
      const own = info?.keys.find((k) => joinPath(info.path, k.key) === seq);
      const edit = info && own ? removeKey(text, info, own) : null;
      if (!edit) return null;
      edits.push(edit);
      continue;
    }
    for (const path of items) {
      const range = sourceMap.values.get(path);
      if (!range) return null;
      const start = lineStart(text, range[0]);
      if (!/^\s*-\s+$/.test(text.slice(start, range[0]))) return null;
      edits.push({
        from: start,
        to: nextLine(text, trimEnd(text, range[0], range[1])),
        insert: "",
      });
    }
  }
  return applyEdits(text, edits);
}

// ── DG-15 ─────────────────────────────────────────────────────────────────────
// Manual layout: many entries' keys in one edit (positions, `layout`), and moving an entry
// to another zone. Appended by DG-15; nothing above changes.

export interface EntryKeysPatch {
  /** A zone, a node, or `""` for the top level. */
  path: string;
  patch: EntryPatch;
  options?: SetKeysOptions;
}

/** `setEntryKeys` for many entries on one parse; one text edit (one undo step). */
export function setEntriesKeys(
  text: string,
  patches: readonly EntryKeysPatch[],
): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const edits: TextEdit[] = [];
  for (const { path, patch, options } of patches) {
    const info = mapAt(sourceMap, path);
    if (!info) return null;
    const own = setKeysEdits(text, info, patch, options);
    if (!own) return null;
    edits.push(...own);
  }
  return applyEdits(text, edits);
}

/** The `- ` line an entry starts on, through the end of its last line. */
function entryBlock(text: string, range: readonly [number, number]) {
  const start = lineStart(text, range[0]);
  const dash = text.slice(start, range[0]);
  if (!/^\s*-\s+$/.test(dash)) return null;
  return {
    start,
    end: nextLine(text, trimEnd(text, range[0], range[1])),
    indent: dash.indexOf("-"),
  };
}

/** Every line of `block` moved by `by` columns (blank lines stay blank). */
function reindent(block: string, by: number): string {
  if (by === 0) return block;
  return block
    .split("\n")
    .map((line) => {
      if (line.trim() === "") return line;
      return by > 0
        ? " ".repeat(by) + line
        : line.slice(Math.min(-by, line.search(/\S/)));
    })
    .join("\n");
}

/**
 * Move the entry at `path` (a zone's `children` item, or a top-level `nodes` item) to the end
 * of zone `into`'s `children:` list, or to the top-level `nodes:` list when `into` is `null`.
 * The entry's own lines move whole, re-indented; a list left empty loses its key; a missing
 * list is created. Flat entries (`nodes[i]` with `parent:`) are not moved here — the caller
 * sets `parent:` instead.
 */
export function moveEntry(
  text: string,
  path: string,
  into: string | null,
): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const range = sourceMap.values.get(path);
  const block = range && entryBlock(text, range);
  if (!block) return null;
  const listPath = into === null ? "nodes" : joinPath(into, "children");
  if (
    path.startsWith(`${listPath}[`) &&
    !path.slice(listPath.length + 1).includes(".")
  ) {
    return text; // already there
  }
  // Where the entry lands: after the target list's last item, at that item's indent.
  const list = valueAt(raw, listPath);
  let at: number;
  let indent: number;
  let header = "";
  if (Array.isArray(list) && list.length > 0) {
    const lastRange = sourceMap.values.get(`${listPath}[${list.length - 1}]`);
    const last = lastRange && entryBlock(text, lastRange);
    if (!last) return null;
    at = last.end;
    indent = last.indent;
  } else {
    const holder = mapAt(sourceMap, into ?? "");
    const first = holder?.keys[0];
    if (!holder || !first) return null;
    const keyIndent = first.keyStart - lineStart(text, first.keyStart);
    const anchor = holder.keys.at(-1);
    if (!anchor) return null;
    const anchorEnd = anchor.value
      ? trimEnd(text, anchor.value[0], anchor.value[1])
      : anchor.keyEnd + 1;
    at = nextLine(text, anchorEnd);
    indent = into === null ? 2 : keyIndent + 2;
    header = `${" ".repeat(keyIndent)}${into === null ? "nodes" : "children"}:\n`;
  }
  const moved = reindent(
    text.slice(block.start, block.end),
    indent - block.indent,
  );
  const lead = at === text.length && !text.endsWith("\n") ? "\n" : "";
  // Remove the entry (or its whole list, when it was the only item).
  const match = PARENT_SEQ.exec(path);
  const seq = match?.[1] ?? "";
  const siblings = valueAt(raw, seq);
  let removal: TextEdit | null = {
    from: block.start,
    to: block.end,
    insert: "",
  };
  if (Array.isArray(siblings) && siblings.length === 1) {
    const holderPath = seq.replace(/\.[^.[\]]+$/, "");
    const info = mapAt(sourceMap, holderPath === seq ? "" : holderPath);
    const own = info?.keys.find((k) => joinPath(info.path, k.key) === seq);
    removal = info && own ? removeKey(text, info, own) : null;
  }
  if (!removal) return null;
  return applyEdits(text, [
    removal,
    { from: at, to: at, insert: lead + header + moved },
  ]);
}

/**
 * DG-35 — append list items to the block list at `listPath`: `"flows"`, `"nodes"`, or a
 * zone's `"<zone path>.children"`. Each item is a YAML block-sequence item written at
 * column 0 (`- id: x\n  title: X\n`); it lands after the list's last item at that item's
 * indent, as `moveEntry` places a moved entry. A missing list is created after its
 * holder's last key. An empty inline sequence becomes a block list, preserving its comment.
 * `null` when a populated list is written inline or the holder is
 * not there — the caller then says so instead of guessing.
 */
export function appendEntries(
  text: string,
  listPath: string,
  items: readonly string[],
): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined || items.length === 0) return null;
  const dot = listPath.lastIndexOf(".");
  const holderPath = dot === -1 ? "" : listPath.slice(0, dot);
  const key = listPath.slice(dot + 1);
  const list = valueAt(raw, listPath);
  let at: number;
  let indent: number;
  let header = "";
  if (Array.isArray(list) && list.length > 0) {
    const lastRange = sourceMap.values.get(`${listPath}[${list.length - 1}]`);
    const last = lastRange && entryBlock(text, lastRange);
    if (!last) return null;
    at = last.end;
    indent = last.indent;
  } else if (Array.isArray(list) && list.length === 0) {
    const holder = mapAt(sourceMap, holderPath);
    const own = holder?.keys.find((entry) => entry.key === key);
    if (!holder || holder.flow || !own?.value) return null;
    const [from, to] = own.value;
    // An anchor or alias may be shared elsewhere; expanding it would change another field.
    if (
      !/^[ \t]*$/.test(text.slice(own.keyEnd + 1, from)) ||
      !/^\[[ \t]*\]$/.test(text.slice(from, to))
    )
      return null;
    const keyIndent = own.keyStart - lineStart(text, own.keyStart);
    const end = nextLine(text, to);
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const block = items
      .map((item) =>
        reindent(item.endsWith("\n") ? item : `${item}\n`, keyIndent + 2),
      )
      .join("")
      .replace(/\r?\n/g, eol);
    const lead = end === text.length && !text.endsWith("\n") ? eol : "";
    return applyEdits(text, [
      { from, to, insert: "" },
      { from: end, to: end, insert: lead + block },
    ]);
  } else if (list === undefined || list === null) {
    const holder = mapAt(sourceMap, holderPath);
    const first = holder?.keys[0];
    const anchor = holder?.keys.at(-1);
    if (!holder || holder.flow || !first || !anchor) return null;
    const keyIndent = first.keyStart - lineStart(text, first.keyStart);
    const anchorEnd = anchor.value
      ? trimEnd(text, anchor.value[0], anchor.value[1])
      : anchor.keyEnd + 1;
    at = nextLine(text, anchorEnd);
    indent = keyIndent + 2;
    header = `${" ".repeat(keyIndent)}${key}:\n`;
  } else {
    return null;
  }
  const block = items
    .map((item) => reindent(item.endsWith("\n") ? item : `${item}\n`, indent))
    .join("");
  const lead = at === text.length && !text.endsWith("\n") ? "\n" : "";
  return applyEdits(text, [
    { from: at, to: at, insert: lead + header + block },
  ]);
}
