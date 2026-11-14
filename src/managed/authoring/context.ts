/**
 * DG-139 steps 1 and 2: where the caret is, as a pure function of the document text and the
 * caret. The reference completion and the slash menu both ask it, so a `/` or `@` is never
 * offered anywhere DG-137's grammar has no directive:
 *
 * - `ref`: inside the `ref=` value of a reference directive (the value may hold the `@` or
 *   `[[` the person typed, then the query).
 * - `fragment`: inside `step=`, `node=` or `section=` of a directive whose `ref` is a `ws/`
 *   document on the same line.
 * - `line`: `@` or `[[` and a query at the start of an otherwise empty line, which inserts a
 *   whole leaf directive line.
 * - null everywhere else: mid-prose, front matter, code fences, lists, 4-column indentation.
 *
 * Columns are 1-based (Monaco). No Monaco, no React.
 */
import { documentBodyStart } from "../../../server/managed/document-references.mjs";

export type ReferenceDirective =
  "diagram" | "story" | "element" | "catalog" | "include";
export type FragmentAttr = "step" | "node" | "section";
export type Trigger = "@" | "[[";

export interface CaretPosition {
  /** The full document text. */
  source: string;
  /** 1-based line number. */
  line: number;
  /** 1-based column of the caret. */
  column: number;
  /** The full text of the caret's line. */
  lineText: string;
}

export type CompletionContext =
  | {
      kind: "ref";
      directive: ReferenceDirective;
      query: string;
      /** First column replaced (after the typed trigger, else the value start). */
      replaceFrom: number;
      /** The value sits between quotes. */
      quoted: boolean;
      trigger: Trigger | null;
    }
  | {
      kind: "fragment";
      attr: FragmentAttr;
      documentId: string;
      query: string;
      replaceFrom: number;
    }
  | {
      kind: "line";
      query: string;
      replaceFrom: number;
      trigger: Trigger;
    };

const REFERENCE_DIRECTIVES: ReadonlySet<string> = new Set([
  "diagram",
  "story",
  "element",
  "catalog",
  "include",
]);
const FRAGMENT_OF: Readonly<Record<string, FragmentAttr | undefined>> = {
  story: "step",
  element: "node",
  include: "section",
};
const QUERY_MAX = 100;
const DIRECTIVE_HEAD = /^ {0,3}:{2,3}([A-Za-z][A-Za-z0-9_-]*)\{/;
const WS_REF =
  /^ws\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** Whether `line` (1-based) of `source` lies in front matter or inside a code fence. */
export function inNonProse(source: string, line: number): boolean {
  const bodyStart = documentBodyStart(source);
  let offset = 0;
  let fence: { char: string; length: number } | null = null;
  for (let number = 1; number <= line; number++) {
    const next = source.indexOf("\n", offset);
    const end = next === -1 ? source.length : next;
    if (number === line) return offset < bodyStart || fence !== null;
    if (offset >= bodyStart) {
      const text = source.slice(offset, end).replace(/\r$/, "");
      if (fence) {
        const close = new RegExp(
          `^ {0,3}(${fence.char}{${fence.length},})[ \\t]*$`,
        );
        if (close.test(text)) fence = null;
      } else {
        const open = FENCE_OPEN.exec(text);
        const char = open?.[1]?.[0];
        if (open && char && !(char === "`" && open[2]?.includes("`")))
          fence = { char, length: open[1]!.length };
      }
    }
    if (next === -1) return false;
    offset = next + 1;
  }
  return false;
}

/** The text of line `line - 1`, or null on the first line. */
function previousLine(source: string, line: number): string | null {
  if (line <= 1) return null;
  const lines = source.split("\n");
  return (lines[line - 2] ?? "").replace(/\r$/, "");
}

/**
 * Whether a block may start on `line`: the first line, or after a blank line, a directive
 * line or a heading (a line that continues a paragraph, list or quote starts no block).
 */
function startsBlock(source: string, line: number): boolean {
  const before = previousLine(source, line);
  if (before === null) return true;
  return (
    before.trim() === "" ||
    /^ {0,3}:{2,}/.test(before) ||
    /^ {0,3}#{1,6}(?:[ \t]|$)/.test(before)
  );
}

export interface SlashRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

/**
 * The range of a `/` the person just typed when it makes the slash menu open: the only
 * character of its line (up to 3 spaces before it), where a block may start, in prose.
 */
export function slashTrigger(position: CaretPosition): SlashRange | null {
  const match = /^( {0,3})\/$/.exec(position.lineText);
  if (!match) return null;
  if (inNonProse(position.source, position.line)) return null;
  if (!startsBlock(position.source, position.line)) return null;
  const column = match[1]!.length + 1;
  return {
    startLineNumber: position.line,
    startColumn: column,
    endLineNumber: position.line,
    endColumn: column + 1,
  };
}

interface CaretAttribute {
  key: string;
  /** Offset in the line of the first character of the value (inside any quote). */
  valueStart: number;
  quoted: boolean;
  /** The value up to the caret. */
  value: string;
}

/** The attribute whose value the caret (end of `prefix`) is inside, or null. */
function attributeAtCaret(prefix: string, from: number): CaretAttribute | null {
  let i = from;
  for (;;) {
    while (prefix[i] === " " || prefix[i] === "\t") i++;
    if (i >= prefix.length || prefix[i] === "}") return null;
    const keyStart = i;
    while (i < prefix.length && !/[\s=}]/.test(prefix[i]!)) i++;
    if (prefix[i] !== "=") return null;
    const key = prefix.slice(keyStart, i);
    i++;
    if (i >= prefix.length)
      return { key, valueStart: i, quoted: false, value: "" };
    if (prefix[i] === '"') {
      const close = prefix.indexOf('"', i + 1);
      if (close === -1)
        return {
          key,
          valueStart: i + 1,
          quoted: true,
          value: prefix.slice(i + 1),
        };
      i = close + 1;
      continue;
    }
    const valueStart = i;
    while (i < prefix.length && !/[\s}]/.test(prefix[i]!)) i++;
    if (i >= prefix.length)
      return {
        key,
        valueStart,
        quoted: false,
        value: prefix.slice(valueStart),
      };
  }
}

/** The `ws/` document id written in the `ref` of the directive line, or null. */
function lineRef(lineText: string, from: number): string | null {
  const match = /[ \t{]ref=(?:"([^"]*)"|([^\s}"]*))/.exec(
    lineText.slice(from - 1),
  );
  const value = match?.[1] ?? match?.[2];
  return value ? (WS_REF.exec(value)?.[1] ?? null) : null;
}

/** What the caret asks for, or null where nothing is offered. */
export function completionContext(
  position: CaretPosition,
): CompletionContext | null {
  const { source, line, column, lineText } = position;
  const prefix = lineText.slice(0, column - 1);
  const suffix = lineText.slice(column - 1);
  if (inNonProse(source, line)) return null;

  const head = DIRECTIVE_HEAD.exec(prefix);
  if (head) {
    const name = head[1]!;
    const attribute = attributeAtCaret(prefix, head[0].length);
    if (!attribute || !REFERENCE_DIRECTIVES.has(name)) return null;
    if (attribute.key === "ref") {
      const at = attribute.value.lastIndexOf("@");
      const brackets = attribute.value.lastIndexOf("[[");
      const trigger: Trigger | null =
        at === -1 && brackets === -1 ? null : at > brackets ? "@" : "[[";
      const from =
        trigger === "@" ? at + 1 : trigger === "[[" ? brackets + 2 : 0;
      const query = attribute.value.slice(from);
      if (query.length > QUERY_MAX) return null;
      return {
        kind: "ref",
        directive: name as ReferenceDirective,
        query,
        replaceFrom: attribute.valueStart + from + 1,
        quoted: attribute.quoted,
        trigger,
      };
    }
    if (attribute.key === FRAGMENT_OF[name]) {
      const documentId = lineRef(lineText, head[0].length);
      if (!documentId || attribute.value.length > QUERY_MAX) return null;
      return {
        kind: "fragment",
        attr: attribute.key as FragmentAttr,
        documentId,
        query: attribute.value,
        replaceFrom: attribute.valueStart + 1,
      };
    }
    return null;
  }

  const line_ = /^ {0,3}(@|\[\[)(.*)$/.exec(prefix);
  if (!line_) return null;
  const trigger = line_[1] as Trigger;
  const query = line_[2]!;
  if (query.length > QUERY_MAX) return null;
  // Only the `]]` the editor closed `[[` with may follow the caret.
  if (!(suffix === "" || (trigger === "[[" && suffix === "]]"))) return null;
  if (!startsBlock(source, line)) return null;
  return {
    kind: "line",
    query,
    replaceFrom: prefix.length - query.length + 1,
    trigger,
  };
}

/**
 * After a reference was accepted in `lineText`: the 1-based column inside the first empty
 * `step=""`, `node=""` or `section=""` of a directive line, else null. The completion moves
 * there so a snippet is filled left to right.
 */
export function nextEmptyFragment(lineText: string): number | null {
  const head = DIRECTIVE_HEAD.exec(lineText);
  if (!head || !REFERENCE_DIRECTIVES.has(head[1]!)) return null;
  const empty = /[ \t](?:step|node|section)=""/.exec(lineText);
  return empty ? empty.index + empty[0].length : null;
}

/**
 * DG-160 (owner decision): what the reference completion answers. In prose an `@` opens the `@`
 * menu, as in the visual editor (`source-mention.ts`), so a line `@` gets no completion; `[[`,
 * the `ref=` values (with or without a typed `@`) and the fragment values are unchanged.
 */
export function referenceCompletionContext(
  position: CaretPosition,
): CompletionContext | null {
  const context = completionContext(position);
  return context?.kind === "line" && context.trigger === "@" ? null : context;
}
