import type { ProtocolFields } from "./protocol";
/**
 * Helpers the kind vocabularies share (DG-92 sequence, DG-93 marketecture, DG-94 process): the
 * record readers, the checker context `normalizeArch` hands each kind, the id and ref checks,
 * derived ids, and the `a -> b` edge-sugar reader (string, shorthand key with a label or a
 * mapping, or the map form). The architecture vocabulary keeps its own copies in `normalize.ts`,
 * so v0/v1 behaviour never depends on this file. React-free.
 */
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import type { validateProps } from "../../compat/definition";
import { ID_RE, catalogNameOf, refFileOf } from "./ids";
import { issue, type ArchIssue, type ArchIssueCode } from "./issues";
import { aliasPaths, indexPath, joinPath, type SourceMap } from "./source-map";

export type Rec = Record<string, unknown>;
export type Def = Parameters<typeof validateProps>[0];

export const isRecord = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The value at `key`, unless the key is bad (reported), absent or YAML null. */
export function pick<T>(
  rec: Rec,
  key: string,
  bad: Set<string>,
): T | undefined {
  return bad.has(key) || rec[key] === undefined || rec[key] === null
    ? undefined
    : (rec[key] as T);
}

/** A key with a value (YAML null, `title:`, counts as not written, as for SUPPLIED_KEYS). */
export const written = (rec: Rec, key: string) =>
  key in rec && rec[key] !== null;

/** What `normalizeArch` hands a kind's normalizer, so issues and bad keys are handled alike. */
export interface KindContext {
  /** `normalizeArch`'s checker: validates `rec` at `path`, records issues, returns the bad keys. */
  check(def: Def, rec: unknown, path: string): Set<string>;
  issues: ArchIssue[];
  map: SourceMap;
  /** `normalizeArch`'s `ref:` grammar check (null when the ref is a reference path). */
  badRef(ref: string): { message: string; suggestion?: string } | null;
}

/** `bad-id` on `path` unless `id` follows the id grammar. */
export function checkId(issues: ArchIssue[], id: string, path: string): void {
  if (!ID_RE.test(id))
    issues.push(
      issue(
        "bad-id",
        path,
        `"${id}" is not a valid id: use letters, digits, "_" and "-", starting with a letter or "_".`,
      ),
    );
}

/**
 * The `ref` of `rec` as written (kept, as on a node), with `bad-ref` (and its quick fix) when the
 * grammar is wrong. `adjust` may rewrite that problem for a holder that takes only some refs.
 */
export function readRef(
  ctx: KindContext,
  rec: Rec,
  found: Set<string>,
  path: string,
  adjust?: (
    ref: string,
    problem: { message: string; suggestion?: string },
  ) => { message: string; suggestion?: string },
): string | undefined {
  const ref = pick<string>(rec, "ref", found);
  const raw = ref !== undefined ? ctx.badRef(ref) : null;
  const problem = raw && adjust ? adjust(ref!, raw) : raw;
  if (problem) {
    const at = issue("bad-ref", joinPath(path, "ref"), problem.message);
    ctx.issues.push(
      problem.suggestion ? { ...at, suggestion: problem.suggestion } : at,
    );
  }
  return ref;
}

/** DG-116: `expand` as written (a boolean), as a spread; validate.ts reports it off a `ws/` ref. */
export function readExpand(rec: Rec, found: Set<string>): { expand?: boolean } {
  const expand = pick<boolean>(rec, "expand", found);
  return expand !== undefined ? { expand } : {};
}

/**
 * A readable id from text: lower-case ASCII words joined by "-", at most 48 characters; empty
 * when nothing usable is left.
 */
export function slugId(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
}

/** The last path segment of a ref (`catalog/aws/lambda` → `lambda`). */
export const refTail = (ref: string) =>
  ref
    .split("/")
    .at(-1)
    ?.replace(/\.ya?ml$/i, "") ?? "";

/**
 * A derived id's base from `text`: its slug; `empty` when the slug is empty; `<prefix>-<slug>`
 * when the slug starts with a digit (an id never does).
 */
export function slugBase(text: string, empty: string, prefix: string): string {
  const slug = slugId(text);
  if (!slug) return empty;
  return /^[0-9]/.test(slug) ? `${prefix}-${slug}` : slug;
}

/**
 * `start` if no id in `taken` is that, else `<start><sep>2`, `<start><sep>3`, …; the id returned
 * is added to `taken`. The one stepping rule behind derived entry ids (`-`), derived edge ids and
 * a process's association ids (`#`).
 */
export function uniqueId(
  start: string,
  taken: Set<string>,
  sep: "-" | "#",
): string {
  let id = start;
  for (let n = 2; taken.has(id); n++) id = `${start}${sep}${n}`;
  taken.add(id);
  return id;
}

/** What `deriveIds` reads and writes on an item: its id and whether it was authored. */
export interface IdHolder {
  id: string;
  idWritten: boolean;
}

/**
 * Every item whose holder has no authored id gets `base(item)`, else `<base>-2`, `-3`, … in list
 * order, never an authored id (of these items or in `also`) or an earlier derived one.
 * Deterministic for a given text. Returns every id taken (authored, derived and `also`).
 */
export function deriveIds<T>(
  items: readonly T[],
  holder: (item: T) => IdHolder,
  base: (item: T) => string,
  also: Iterable<string> = [],
): Set<string> {
  const taken = new Set([
    ...items
      .map(holder)
      .filter((h) => h.idWritten)
      .map((h) => h.id),
    ...also,
  ]);
  for (const item of items) {
    const h = holder(item);
    if (!h.idWritten) h.id = uniqueId(base(item), taken, "-");
  }
  return taken;
}

/**
 * Every edge without an authored id gets `<from>-><to>`, then `#2`, `#3`, never an id in
 * `taken` (which it extends). A valid id has no ">", so only an id already reported bad-id could
 * match; it is stepped around all the same.
 */
export function deriveEdgeIds(
  edges: readonly (IdHolder & { from: string; to: string })[],
  taken: Set<string>,
): void {
  for (const edge of edges)
    if (!edge.idWritten)
      edge.id = uniqueId(`${edge.from}->${edge.to}`, taken, "#");
}

/** One entry of an edge list, read from its sugar: the keys to check and how it was written. */
export interface SugarEntry {
  path: string;
  form: "string" | "shorthand" | "object";
  /** The map form's keys; for the sugar, `from`/`to` plus the label or the mapping's keys. */
  rec: Rec;
  /** The arrow the sugar used (`->`, `->>`, …); absent for the map form. */
  arrow?: string;
}

export interface SugarOptions {
  /** `^…(from)…(arrow)…(to)…$` with the `d` flag; groups 1 from, 2 arrow, 3 to. */
  pattern: RegExp;
  /** The map form's fields: a single key that is one of them is the map form, not the sugar. */
  fields: Readonly<Record<string, unknown>>;
  /** The issue for an entry that is not an edge. */
  code: ArchIssueCode;
  /** The message for a string or key that is not the sugar. */
  notSugar(text: string): string;
  /** What the edge is called in messages: `message`, `arrow`, `next-edge`. */
  noun: string;
  /** What a label is attached to, for the quoted-label hint: `message`, `arrow`, `edge`. */
  labelOf: string;
  /** Extra check of a shorthand mapping; a message refuses the entry. */
  checkValue?(value: Rec, arrow: string): string | undefined;
}

/**
 * The entries of an edge list: `- a -> b`, `- a -> b: label | { …keys }`, or `- { from, to, … }`.
 * A string or key that is not the sugar, a shorthand whose value repeats an end, and a value that
 * is neither a label nor a mapping are reported (`options.code`) and left out; an entry that is
 * not a string or a mapping was reported by the root definition and is left out silently. The
 * ends' offsets inside the sugar are recorded as `<path>.from` / `<path>.to`.
 */
export function readSugarList(
  items: readonly unknown[],
  base: string,
  ctx: Pick<KindContext, "issues" | "map">,
  options: SugarOptions,
): SugarEntry[] {
  const { issues, map } = ctx;
  const labelled = withLabel(options.pattern);
  const out: SugarEntry[] = [];
  items.forEach((item, i) => {
    const path = indexPath(base, i);
    const refuse = (message: string) =>
      issues.push(issue(options.code, path, message));
    const ends = (source: string, sourcePath: string, fromKey: boolean) => {
      const m = options.pattern.exec(source);
      if (!m) return null;
      const range = (fromKey ? map.keys : map.values).get(sourcePath);
      if (range && m.indices) {
        const quoted = map.text[range[0]] === '"' || map.text[range[0]] === "'";
        const at = range[0] + (quoted ? 1 : 0);
        const f = m.indices[1];
        const t = m.indices[3];
        if (f) map.values.set(joinPath(path, "from"), [at + f[0], at + f[1]]);
        if (t) map.values.set(joinPath(path, "to"), [at + t[0], at + t[1]]);
      }
      return {
        from: m[1] as string,
        to: m[3] as string,
        arrow: m[2] as string,
      };
    };
    if (typeof item === "string") {
      const found = ends(item, path, false);
      if (!found)
        return refuse(
          labelHint(item, path, labelled, map, options) ??
            options.notSugar(item),
        );
      out.push({
        path,
        form: "string",
        rec: { from: found.from, to: found.to },
        arrow: found.arrow,
      });
      return;
    }
    if (!isRecord(item)) return; // already reported by the root definition
    const keys = Object.keys(item);
    const only = keys.length === 1 ? keys[0] : undefined;
    if (only === undefined || only in options.fields) {
      out.push({
        path,
        form: "object",
        rec: withLabelAsWritten(item, map, path),
      });
      return;
    }
    const keyPath = joinPath(path, only);
    const found = ends(only, keyPath, true);
    if (!found) return refuse(options.notSugar(only));
    const sugar = { from: found.from, to: found.to };
    const value = item[only];
    let rec: Rec;
    if (isRecord(value)) {
      if ("from" in value || "to" in value)
        return refuse(
          `The shorthand "${only}" already names both ends; remove "from" and "to" from its value.`,
        );
      const problem = options.checkValue?.(value, found.arrow);
      if (problem) return refuse(problem);
      aliasPaths(map, keyPath, path);
      rec = { ...withLabelAsWritten(value, map, path), ...sugar };
    } else if (value === null) {
      rec = sugar;
    } else if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      const r = map.values.get(keyPath);
      if (r) map.values.set(joinPath(path, "label"), r);
      rec = { ...sugar, label: textAsWritten(value, map, keyPath) };
    } else {
      return refuse(
        `The value of "${only}" must be a label or a mapping of ${options.noun} keys.`,
      );
    }
    out.push({ path, form: "shorthand", rec, arrow: found.arrow });
  });
  return out;
}

/**
 * A number or boolean read as the text it was written in (`2.0`, `0x1F`, `1e3`), never YAML's
 * canonical value; a string is its decoded value. `path` addresses the value; `parseArchYaml`
 * recorded its scalar source text once (`map.sources`), which for a quoted or tagged scalar is
 * the text without the quote marks (`!!bool "true"` is `true`).
 */
export function textAsWritten(
  value: string | number | boolean,
  map: SourceMap,
  path: string,
): string {
  return typeof value === "string"
    ? value
    : (map.sources.get(path) ?? String(value));
}

/**
 * `rec` with a number or boolean `label` replaced by its text as written (the map and object
 * forms, as for the shorthand); `rec` itself when there is nothing to replace.
 */
function withLabelAsWritten(rec: Rec, map: SourceMap, path: string): Rec {
  const label = rec.label;
  if (typeof label !== "number" && typeof label !== "boolean") return rec;
  return {
    ...rec,
    label: textAsWritten(label, map, joinPath(path, "label")),
  };
}

/**
 * `ctx.check` of an edge entry, with a wrong-typed `label` described as the reader takes it: text
 * (a string, number or boolean), not "a string".
 */
export function checkEdge(
  ctx: Pick<KindContext, "check" | "issues">,
  def: Def,
  rec: unknown,
  path: string,
): Set<string> {
  const from = ctx.issues.length;
  const found = ctx.check(def, rec, path);
  const labelPath = joinPath(path, "label");
  for (let i = from; i < ctx.issues.length; i++) {
    const hit = ctx.issues[i] as ArchIssue;
    if (hit.code === "wrong-type" && hit.path === labelPath)
      ctx.issues[i] = {
        ...hit,
        message: hit.message.replace(
          /must be a string\.$/,
          "must be text (a string, number or boolean).",
        ),
      };
  }
  return found;
}

/** How a hint writes a label back: `quote` when the label alone goes in quotes; `text` as written. */
interface LabelFix {
  quote: boolean;
  text: string;
}

/** The characters that end or nest a plain scalar inside a flow collection. */
const FLOW_INDICATORS = /[,[\]{}]/;

/**
 * What the edge-sugar reader takes from the block entry `- <entry>` when it is `<key>: <label>`:
 * the label as written (a number or boolean by its source text), or undefined when the entry does
 * not parse cleanly to that one pair.
 */
function readBack(entry: string, key: string): string | undefined {
  const doc = parseDocument(`- ${entry}`, { logLevel: "silent" });
  if (doc.errors.length > 0 || doc.warnings.length > 0) return undefined;
  const list = doc.contents;
  const map = isSeq(list) && list.items.length === 1 ? list.items[0] : null;
  if (!isMap(map) || map.items.length !== 1) return undefined;
  const [pair] = map.items;
  if (!isScalar(pair?.key) || pair.key.value !== key) return undefined;
  const value = pair.value;
  if (!isScalar(value)) return undefined;
  return typeof value.value === "string"
    ? value.value
    : typeof value.value === "number" || typeof value.value === "boolean"
      ? value.source
      : undefined;
}

/**
 * The fix for `<key>: <label>`: the label unquoted when the entry reads back to exactly that label
 * (a plain string, or a number or boolean, which the reader keeps as written; so not `null`, `~`,
 * a comment, a tag or a mapping) and holds no flow indicator; else the label alone in quotes. A
 * label the author already quoted keeps its quotes as written.
 */
function fixLabel(key: string, label: string): LabelFix {
  const doc = parseDocument(label, { logLevel: "silent" });
  const node = doc.contents;
  if (
    isScalar(node) &&
    doc.errors.length === 0 &&
    (node.type === "QUOTE_DOUBLE" || node.type === "QUOTE_SINGLE") &&
    node.range?.[0] === 0 &&
    node.range[1] === label.length
  )
    return { quote: true, text: label };
  if (
    readBack(`${key}: ${label}`, key) === label &&
    !FLOW_INDICATORS.test(label)
  )
    return { quote: false, text: label };
  return { quote: true, text: JSON.stringify(label) };
}

/**
 * The hint for a string entry that is the sugar with a label but is one YAML string: written in
 * quotes (`- "a -> b: Yes"`), or plain with no space after the colon (`- a -> b:Yes`). The fix
 * it gives is checked by reading it back (`fixLabel`): the label unquoted when YAML reads it as
 * the same text, else the label alone in quotes (`a -> b: "null"`). Undefined when the entry is
 * no such string (the caller's generic message applies).
 */
function labelHint(
  item: string,
  path: string,
  pattern: RegExp,
  map: SourceMap,
  options: SugarOptions,
): string | undefined {
  const m = pattern.exec(item);
  const range = map.values.get(path);
  if (!m || !range) return undefined;
  const first = map.text[range[0]];
  const quoted = first === '"' || first === "'";
  if (!quoted && (first === "|" || first === ">")) return undefined;
  const key = `${m[1]} ${m[2]} ${m[3]}`;
  const fixed = fixLabel(key, m[4] as string);
  const fix = `${key}: ${fixed.text}`;
  return quoted
    ? `"${item}" is quoted as one string, so its label is not read; write it as ${fix} (${fixed.quote ? "quotes around the label only" : "no quotes around the entry"}) to label the ${options.labelOf}.`
    : `"${item}" has no space after the colon, so YAML reads it as one string and its label is not read; write it as ${fix} to label the ${options.labelOf}.`;
}

const LABELLED = new WeakMap<RegExp, RegExp>();

/**
 * `pattern` (anchored, ending in `\s*$`) with a `: label` after it: groups 1–3 as before, 4 the
 * label. Built once per pattern.
 */
function withLabel(pattern: RegExp): RegExp {
  const known = LABELLED.get(pattern);
  if (known) return known;
  const source = pattern.source;
  if (!source.endsWith("\\s*$"))
    throw new Error(`edge pattern must end in \\s*$: ${source}`);
  const built = new RegExp(
    `${source.slice(0, -"\\s*$".length)}\\s*:\\s*(\\S.*?)\\s*$`,
  );
  LABELLED.set(pattern, built);
  return built;
}

/** A protocol chip identifies a catalog item or a workspace component. */
export function readProtocolRef(
  rec: Rec,
  bad: Set<string>,
  path: string,
  issues: ArchIssue[],
): string | undefined {
  const ref = pick<string>(rec, "protocolRef", bad);
  if (
    ref !== undefined &&
    catalogNameOf(ref) === undefined &&
    refFileOf(ref) === undefined
  )
    issues.push(
      issue(
        "bad-ref",
        joinPath(path, "protocolRef"),
        `"${ref}" is not a protocol reference; use catalog/<vendor>/<folder>/…/<entry> or ws/<folder>/…/<component>. Icon references are not supported.`,
      ),
    );
  return ref;
}

/** Read shared connection fields without adding absent keys to the normalized document. */
export function readProtocol(
  rec: Rec,
  bad: Set<string>,
  path: string,
  issues: ArchIssue[],
): ProtocolFields {
  const protocol = pick<string>(rec, "protocol", bad);
  const protocolRef = readProtocolRef(rec, bad, path, issues);
  const secure = pick<ProtocolFields["secure"]>(rec, "secure", bad);
  return {
    ...(protocol !== undefined && { protocol }),
    ...(protocolRef !== undefined && { protocolRef }),
    ...(secure !== undefined && { secure }),
  };
}
