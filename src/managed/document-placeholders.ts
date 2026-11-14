/**
 * DG-140 D3: placeholders in a Markdown document. A placeholder is `{{name}}`, the name matching
 * `[A-Za-z][A-Za-z0-9_-]{0,63}` with no inner spaces. Code the document draws (fenced or indented,
 * at any depth, found in the parsed Markdown) is skipped; the front matter is scanned. Filling
 * rewrites the scalars of the front matter through the YAML CST, so the value is escaped for
 * the scalar it lands in; a plain scalar whose filled value would read as another type (a number,
 * `true`) is rewritten double-quoted. The result is checked: it must read as the same mapping with
 * only the placeholder strings changed, else the fill is refused (null). Only the scalars holding
 * the placeholder (and comments mentioning it) change.
 */
import { CST, Parser } from "yaml";
import { parseMarkdown } from "@elabs-ai/components-editor/markdown/parse";
import { frontMatterRange, readYamlText } from "./document-front-matter";

const NAME = "[A-Za-z][A-Za-z0-9_-]{0,63}";
const PLACEHOLDER = new RegExp(`\\{\\{(${NAME})\\}\\}`, "g");

export interface PlaceholderUse {
  name: string;
  count: number;
  /** Offset of each occurrence's opening `{{`. */
  offsets: number[];
}

/** Offsets `[start, end)` of the fenced code blocks of `text` from `from` on. */
function fencedRanges(text: string, from: number): [number, number][] {
  const ranges: [number, number][] = [];
  let open: { char: string; length: number; start: number } | null = null;
  let at = from;
  while (at < text.length) {
    const nl = text.indexOf("\n", at);
    const stop = nl === -1 ? text.length : nl;
    const line = text.slice(at, stop).replace(/\r$/, "");
    const next = nl === -1 ? text.length : nl + 1;
    if (!open) {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      const fence = m?.[1] ?? "";
      if (m && !(fence[0] === "`" && (m[2] ?? "").includes("`")))
        open = { char: fence.charAt(0), length: fence.length, start: at };
    } else {
      const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      const fence = m?.[1] ?? "";
      if (m && fence.charAt(0) === open.char && fence.length >= open.length) {
        ranges.push([open.start, next]);
        open = null;
      }
    }
    at = next;
  }
  if (open) ranges.push([open.start, text.length]);
  return ranges;
}

interface MdNode {
  type: string;
  children?: MdNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/**
 * Where the document draws code, at any depth (list items, block quotes): the `code` nodes of the
 * parsed Markdown. The line scanner is the fallback when the text cannot be parsed.
 */
function codeRanges(text: string, from: number): [number, number][] {
  try {
    const ranges: [number, number][] = [];
    const visit = (node: MdNode) => {
      if (node.type === "code") {
        const a = node.position?.start.offset;
        const b = node.position?.end.offset;
        if (a !== undefined && b !== undefined) ranges.push([a, b]);
      }
      node.children?.forEach(visit);
    };
    visit(parseMarkdown(text) as MdNode);
    // The parser drops a leading BOM before counting offsets.
    const shift = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    return ranges
      .map(([a, b]): [number, number] => [Math.max(a + shift, from), b + shift])
      .filter(([a, b]) => b > a);
  } catch {
    return fencedRanges(text, from);
  }
}

interface Occurrence {
  name: string;
  offset: number;
  inFrontMatter: boolean;
}

function occurrences(text: string): Occurrence[] {
  const range = frontMatterRange(text);
  const front = range?.closed ? range : null;
  const frontEnd = front ? front.end : 0;
  // The code ranges as disjoint spans sorted by start, swept once: matches come in ascending
  // offset order, so each span is passed at most once (linear, not matches x code blocks).
  const code: [number, number][] = [];
  for (const [a, b] of codeRanges(text, frontEnd).sort((x, y) => x[0] - y[0])) {
    const last = code[code.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else code.push([a, b]);
  }
  let span = 0;
  const found: Occurrence[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) {
    const offset = m.index ?? 0;
    while (span < code.length && (code[span]?.[1] ?? 0) <= offset) span++;
    if (span < code.length && (code[span]?.[0] ?? 0) <= offset) continue;
    found.push({
      name: m[1] ?? "",
      offset,
      inFrontMatter:
        front !== null && offset >= front.start && offset < frontEnd,
    });
  }
  return found;
}

/** The unique placeholder names in order of first occurrence, with counts and offsets. */
export function findPlaceholders(text: string): PlaceholderUse[] {
  // No placeholder possible: skip the Markdown parse that finds code (`occurrences`).
  if (!text.includes("{{")) return [];
  const byName = new Map<string, PlaceholderUse>();
  for (const o of occurrences(text)) {
    const use = byName.get(o.name) ?? { name: o.name, count: 0, offsets: [] };
    use.count++;
    use.offsets.push(o.offset);
    byName.set(o.name, use);
  }
  return [...byName.values()];
}

/** `value` as the inside of a YAML double-quoted scalar. */
export function escapeDoubleQuoted(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\\") out += "\\\\";
    else if (ch === '"') out += '\\"';
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 32 || code === 127)
      out += `\\x${code.toString(16).padStart(2, "0")}`;
    else out += ch;
  }
  return out;
}

/** `value` as a complete YAML double-quoted scalar. */
export const doubleQuoted = (value: string): string =>
  `"${escapeDoubleQuoted(value)}"`;

const tokenOf = (name: string) => `{{${name}}}`;
const replaceToken = (text: string, name: string, value: string) =>
  text.split(tokenOf(name)).join(value);

type Json = unknown;
/** `value` with every string (and key) rewritten by `edit`. */
function mapStrings(value: Json, edit: (s: string) => string): Json {
  if (typeof value === "string") return edit(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, edit));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [edit(k), mapStrings(v, edit)]),
    );
  return value;
}
function same(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => same(v, b[i]))
    );
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return (
      ka.length === kb.length &&
      ka.every(
        (k) =>
          Object.hasOwn(b, k) &&
          same((a as Record<string, Json>)[k], (b as Record<string, Json>)[k]),
      )
    );
  }
  return false;
}

type Token = CST.Token;
const SCALARS = new Set([
  "scalar",
  "single-quoted-scalar",
  "double-quoted-scalar",
  "block-scalar",
]);
interface Item {
  key?: Token | null;
  value?: Token | null;
}

/**
 * The YAML writer breaks lines with LF (a block scalar's body, a multi-line plain scalar, a new
 * header line break): a rewritten scalar takes the document's line ending instead, so a CRLF file
 * keeps CRLF. YAML reads either break the same way, so the value does not change.
 */
function matchLineEnding(token: Token, eol: string) {
  if (eol === "\n") return;
  const fix = (t: { source?: unknown }) => {
    if (typeof t.source === "string")
      t.source = t.source.replace(/\r?\n/g, eol);
  };
  fix(token as { source?: unknown });
  for (const list of [
    (token as { props?: unknown }).props,
    (token as { end?: unknown }).end,
  ])
    if (Array.isArray(list)) list.forEach(fix);
}

/** Rewrites every scalar of the CST whose value holds `{{name}}`, in place. */
function rewriteScalars(
  token: Token | null | undefined,
  name: string,
  value: string,
  inFlow: boolean,
  implicitKey: boolean,
  quote: boolean,
  eol: string,
) {
  if (!token) return;
  if (SCALARS.has(token.type)) {
    const current = CST.resolveAsScalar(token as CST.FlowScalar)?.value;
    if (typeof current === "string" && current.includes(tokenOf(name))) {
      CST.setScalarValue(token, replaceToken(current, name, value), {
        afterKey: !implicitKey,
        implicitKey,
        inFlow,
        ...(quote && token.type === "scalar"
          ? { type: "QUOTE_DOUBLE" as const }
          : {}),
      });
      matchLineEnding(token, eol);
    }
    return;
  }
  if (token.type === "document") {
    rewriteScalars(
      (token as CST.Document).value,
      name,
      value,
      false,
      false,
      quote,
      eol,
    );
    return;
  }
  const items = (token as { items?: Item[] }).items;
  if (!items) return;
  const flow = inFlow || token.type === "flow-collection";
  for (const item of items) {
    rewriteScalars(item.key, name, value, flow, true, quote, eol);
    rewriteScalars(item.value, name, value, flow, false, quote, eol);
  }
}

/**
 * The front-matter YAML with every scalar holding `{{name}}` rewritten through the YAML CST
 * (block, flow, multi-line and tagged scalars keep their form where they can), then checked: the
 * result must read as the same mapping with only those strings changed. Null when it cannot.
 */
function fillYaml(yaml: string, name: string, value: string): string | null {
  const before = readYamlText(yaml);
  if (!before.ok) return null;
  const expected = mapStrings(before.value, (s) =>
    replaceToken(s, name, value),
  );
  // The document's line ending: that of its first line break.
  const eol = /\r?\n/.exec(yaml)?.[0] ?? "\n";
  const attempt = (quote: boolean): string | null => {
    let out = "";
    try {
      for (const token of new Parser().parse(yaml)) {
        fillComments(token, name, value.replace(/\s*[\r\n]+\s*/g, " "));
        rewriteScalars(token, name, value, false, false, quote, eol);
        out += CST.stringify(token);
      }
    } catch {
      return null;
    }
    const after = readYamlText(out);
    return after.ok && same(after.value, expected) ? out : null;
  };
  // A plain scalar can read back as a number or a boolean: write it quoted then.
  return attempt(false) ?? attempt(true);
}

/** Comments that mention the placeholder take the value on one line, in one pass. */
function fillComments(node: unknown, name: string, value: string) {
  if (Array.isArray(node)) {
    for (const child of node) fillComments(child, name, value);
  } else if (node && typeof node === "object") {
    const t = node as { type?: unknown; source?: unknown };
    if (t.type === "comment" && typeof t.source === "string")
      t.source = replaceToken(t.source, name, value);
    for (const child of Object.values(node)) fillComments(child, name, value);
  }
}

/**
 * `text` with every occurrence of `{{name}}` outside code replaced by `value`; the body takes the
 * value as written. Null when the value cannot be placed in the front matter without changing it
 * (the text is then left as it was).
 */
export function fillPlaceholder(
  text: string,
  name: string,
  value: string,
): string | null {
  const targets = occurrences(text).filter((o) => o.name === name);
  if (!targets.length) return text;
  const range = frontMatterRange(text);
  const front = range?.closed ? range : null;
  // The body in one pass: the slices between occurrences and the value, joined once.
  const parts: string[] = [];
  let from = 0;
  for (const o of targets
    .filter((o) => !o.inFrontMatter)
    .sort((a, b) => a.offset - b.offset)) {
    parts.push(text.slice(from, o.offset), value);
    from = o.offset + name.length + 4;
  }
  parts.push(text.slice(from));
  let out = parts.join("");
  if (front?.yaml != null && targets.some((o) => o.inFrontMatter)) {
    const yaml = fillYaml(front.yaml, name, value);
    if (yaml === null) return null;
    const edited =
      out.slice(0, front.yamlStart) +
      yaml +
      out.slice(front.yamlStart + front.yaml.length);
    const check = frontMatterRange(edited);
    if (!check?.closed || check.yaml !== yaml) return null;
    out = edited;
  }
  return out;
}
