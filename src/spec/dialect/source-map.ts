/** Path → source offsets, and offsets → 1-based line/col (Monaco-ready). React-free. */
import type { LineCounter } from "yaml";

export interface SourcePos {
  line: number;
  col: number;
}

export interface SourceRange {
  start: SourcePos;
  end: SourcePos;
  offset: readonly [number, number];
}

export interface SourceMap {
  readonly text: string;
  readonly lineCounter: LineCounter;
  /** path → [start, valueEnd) of the value node. */
  readonly values: Map<string, readonly [number, number]>;
  /** path → [start, end) of the mapping key. */
  readonly keys: Map<string, readonly [number, number]>;
  /**
   * path → the source text of a number or boolean scalar as written (`2.0`, `0x1F`; for a quoted
   * or tagged scalar, the text without the quotes). Recorded once by the parse walk.
   */
  readonly sources: Map<string, string>;
}

export function joinPath(base: string, key: string): string {
  return base ? `${base}.${key}` : key;
}

export function indexPath(base: string, index: number): string {
  return `${base}[${index}]`;
}

/** Offsets → range; trailing whitespace/newlines are trimmed so a block ends on its last character. */
export function toSourceRange(
  map: SourceMap,
  [start, rawEnd]: readonly [number, number],
): SourceRange {
  let end = rawEnd;
  while (end > start && /\s/.test(map.text[end - 1] ?? "")) end--;
  const s = map.lineCounter.linePos(start);
  const e = map.lineCounter.linePos(end);
  return {
    start: { line: s.line, col: s.col },
    end: { line: e.line, col: e.col },
    offset: [start, end],
  };
}

/**
 * DG-183: the range of one character inside a string value written as a literal block (`|`,
 * `|-`, `|+`, with an optional indentation digit), at `offset` into the value's text; undefined
 * for any other scalar (its quoting and folding move characters), so the caller falls back to
 * the whole value.
 */
export function locateInBlock(
  map: SourceMap,
  path: string,
  offset: number,
): SourceRange | undefined {
  const at = map.values.get(path);
  if (!at) return undefined;
  const source = map.text.slice(at[0], at[1]);
  const header = /^\|([1-9])?[-+]?([1-9])?[ \t]*(?:#[^\n]*)?\r?\n/.exec(source);
  if (!header) return undefined;
  const lines = source.slice(header[0].length).split("\n");
  const digit = header[1] ?? header[2];
  const indent = digit
    ? Number(digit) +
      (/^ */.exec(map.text.slice(map.text.lastIndexOf("\n", at[0]) + 1))?.[0]
        .length ?? 0)
    : Math.min(
        ...lines
          .filter((line) => line.trim() !== "")
          .map((line) => /^ */.exec(line)![0].length),
      );
  if (!Number.isFinite(indent)) return undefined;
  let rest = offset;
  let start = at[0] + header[0].length;
  for (const line of lines) {
    const content = Math.max(0, line.replace(/\r$/, "").length - indent);
    if (rest <= content) {
      const pos = start + Math.min(indent, line.length) + rest;
      return toSourceRange(map, [pos, Math.min(pos + 1, at[1])]);
    }
    rest -= content + 1;
    start += line.length + 1;
  }
  return undefined;
}

const LAST_SEGMENT = /(\.[^.[\]]*|\[\d+\])$/;

/** The range for `path`: its key or value; falls back to the nearest recorded ancestor, then line 1. */
export function locate(
  map: SourceMap,
  path: string,
  anchor: "key" | "value",
): SourceRange {
  const own =
    anchor === "key"
      ? (map.keys.get(path) ?? map.values.get(path))
      : map.values.get(path);
  if (own) return toSourceRange(map, own);
  let p = path;
  while (p) {
    p = p.replace(LAST_SEGMENT, "");
    const hit = map.values.get(p);
    if (hit) return toSourceRange(map, hit);
    if (!LAST_SEGMENT.test(p)) break;
  }
  return toSourceRange(map, map.values.get("") ?? [0, 0]);
}

/** Copies every entry under `from` to the same suffix under `to` (flow shorthand → flat paths). */
export function aliasPaths(map: SourceMap, from: string, to: string): void {
  for (const table of [map.values, map.keys, map.sources] as Map<
    string,
    unknown
  >[]) {
    for (const [path, range] of [...table]) {
      if (path.startsWith(`${from}.`) || path.startsWith(`${from}[`)) {
        table.set(to + path.slice(from.length), range);
      }
    }
  }
}
