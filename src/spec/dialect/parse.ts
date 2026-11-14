/** YAML text → plain value + source map + YAML-level issues. Keeps the Document (DG-14). React-free. */
import {
  LineCounter,
  isAlias,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  visit,
  type Alias,
  type Document,
  type Pair,
} from "yaml";
import { issue, type ArchIssue } from "./issues";
import {
  indexPath,
  joinPath,
  toSourceRange,
  type SourceMap,
} from "./source-map";
import { yamlIssueMessage } from "./yaml-messages";

export interface ParsedArchYaml {
  doc: Document.Parsed;
  /** Plain JS value of the document (like doc.toJS()), or undefined when YAML errors stop the walk. */
  raw: unknown;
  sourceMap: SourceMap;
  issues: ArchIssue[];
}

/** A YAML document as `parseArchYaml` parses it, with the line counter its ranges need. */
export interface YamlSource {
  doc: Document.Parsed;
  lineCounter: LineCounter;
  /** The text it was parsed from: `parseArchYaml` reuses it only for that same text. */
  text: string;
}

/** `text` parsed exactly as `parseArchYaml` parses it (DG-96: so a caller parses its buffer once). */
export function parseYamlSource(text: string): YamlSource {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, {
    lineCounter,
    prettyErrors: true,
    uniqueKeys: true,
  });
  return { doc, lineCounter, text };
}

export interface ParseOptions {
  /**
   * DG-96: walk the document even when YAML errors were found, for editor help on a buffer that
   * is mid-edit (the parser's own recovery decides what is there). The issues are the same. This
   * walk never follows an alias: it reads as null, and its anchor's value is read where it is
   * written. So its work is one step per YAML node, however the aliases nest or repeat.
   */
  tolerant?: boolean;
  /** `text` already parsed by `parseYamlSource` (ignored when it was parsed from other text). */
  source?: YamlSource;
}

/**
 * DG-98: how deep alias expansions may nest, one inside another's anchor (a chain of anchors).
 * Past it the document is not read: the plain value would be deeper than its text.
 */
export const MAX_ALIAS_DEPTH = 64;
/** DG-98: how many values may be read from inside alias expansions in one document, in all. */
export const MAX_ALIAS_VALUES = 100_000;

/**
 * DG-98: the node each alias names, for every alias in one pass. It is the one `Alias.resolve`
 * finds (the last node with that anchor before the alias, in document order), but `resolve`
 * searches the whole document on each call, so many aliases made reading quadratic.
 */
function aliasTargets(doc: Document.Parsed): Map<Alias, unknown> {
  const anchors = new Map<string, unknown>();
  const targets = new Map<Alias, unknown>();
  visit(doc, (_key, node) => {
    if (isAlias(node)) targets.set(node, anchors.get(node.source));
    else if (isNode(node) && node.anchor) anchors.set(node.anchor, node);
  });
  return targets;
}

/** One step of the walk: a value to read, a mapping entry to read, or a collection to close. */
type Step =
  | {
      kind: "value";
      node: unknown;
      path: string;
      set: (value: unknown) => void;
      /** The aliases being expanded around this value, outermost first. */
      aliases: readonly Alias[];
    }
  | {
      kind: "pair";
      pair: Pair;
      base: string;
      out: Record<string, unknown>;
      aliases: readonly Alias[];
    }
  | { kind: "leave"; node: unknown };

export function parseArchYaml(
  text: string,
  options: ParseOptions = {},
): ParsedArchYaml {
  const { doc, lineCounter } =
    options.source?.text === text ? options.source : parseYamlSource(text);
  const sourceMap: SourceMap = {
    text,
    lineCounter,
    values: new Map(),
    keys: new Map(),
    sources: new Map(),
  };
  const issues: ArchIssue[] = [];

  // One parser issue per line, the first (errors before warnings): the parser often reports
  // one slip several times on a line ("a: b: c" → two BLOCK_AS_IMPLICIT_KEY), wave-2 m5.
  const reportedLines = new Set<number>();
  const found = [
    ...doc.errors.map((e) => ({ e, warning: false })),
    ...doc.warnings.map((e) => ({ e, warning: true })),
  ];
  for (const { e, warning } of found) {
    const range = toSourceRange(sourceMap, e.pos);
    if (reportedLines.has(range.start.line)) continue;
    reportedLines.add(range.start.line);
    const code = warning
      ? "yaml-warning"
      : e.code === "DUPLICATE_KEY"
        ? "yaml-duplicate-key"
        : "yaml-syntax";
    issues.push({
      ...issue(code, "", yamlIssueMessage(e.code, e.message)),
      range,
    });
  }
  if (doc.errors.length > 0 && !options.tolerant)
    return { doc, raw: undefined, sourceMap, issues };

  // DG-98: one iterative walk, in preorder (the order the ranges and keys are recorded in). The
  // strict walk follows each alias to the node it names, and stops with a positioned issue (and no
  // value, as a YAML error does) instead of overflowing or stalling: on an alias inside the value
  // it names, on aliases nested deeper than MAX_ALIAS_DEPTH, or past MAX_ALIAS_VALUES values read
  // from inside aliases. The tolerant walk follows none.
  let targets: Map<Alias, unknown> | undefined;
  /** The collections being read, the current one included: an alias to one of them never ends. */
  const open = new Set<unknown>();
  let aliasValues = 0;
  const keyTexts = new WeakMap<object, string>();
  const stop = (alias: Alias, message: string): ParsedArchYaml => {
    issues.push({
      ...issue("yaml-syntax", "", message),
      ...(alias.range && {
        range: toSourceRange(sourceMap, [alias.range[0], alias.range[1]]),
      }),
    });
    sourceMap.values.clear();
    sourceMap.keys.clear();
    sourceMap.sources.clear();
    return { doc, raw: undefined, sourceMap, issues };
  };
  const tooMuch = yamlIssueMessage("RESOURCE_EXHAUSTION", "");

  let raw: unknown = null;
  const stack: Step[] = [
    {
      kind: "value",
      node: doc.contents,
      path: "",
      set: (value) => {
        raw = value;
      },
      aliases: [],
    },
  ];
  while (stack.length > 0) {
    const step = stack.pop()!;
    if (step.kind === "leave") {
      open.delete(step.node);
      continue;
    }
    if (step.kind === "pair") {
      const { pair, base, out, aliases } = step;
      let key: string;
      if (isScalar(pair.key)) key = String(pair.key.value);
      else if (pair.key !== null && typeof pair.key === "object") {
        key = keyTexts.get(pair.key) ?? String(pair.key);
        keyTexts.set(pair.key, key);
      } else key = String(pair.key);
      const p = joinPath(base, key);
      if (isScalar(pair.key) && pair.key.range)
        sourceMap.keys.set(p, [pair.key.range[0], pair.key.range[1]]);
      if (pair.value == null) out[key] = null;
      else
        stack.push({
          kind: "value",
          node: pair.value,
          path: p,
          set: (value) => {
            out[key] = value;
          },
          aliases,
        });
      continue;
    }
    const { path, set } = step;
    let { node, aliases } = step;
    if (isAlias(node)) {
      if (options.tolerant) {
        set(null);
        continue;
      }
      targets ??= aliasTargets(doc);
      const target = targets.get(node);
      if (open.has(target))
        return stop(
          node,
          `The alias "*${node.source}" is inside the value it names, so reading it never ends; write that part out instead of aliasing it.`,
        );
      if (aliases.length >= MAX_ALIAS_DEPTH) return stop(aliases[0]!, tooMuch);
      aliases = [...aliases, node];
      node = target;
    }
    if (aliases.length > 0 && ++aliasValues > MAX_ALIAS_VALUES)
      return stop(aliases[0]!, tooMuch);
    if (isScalar(node)) {
      if (node.range)
        sourceMap.values.set(path, [node.range[0], node.range[1]]);
      if (
        (typeof node.value === "number" || typeof node.value === "boolean") &&
        node.source !== undefined
      )
        sourceMap.sources.set(path, node.source);
      set(node.value);
    } else if (isSeq(node)) {
      if (node.range)
        sourceMap.values.set(path, [node.range[0], node.range[1]]);
      const out: unknown[] = [];
      set(out);
      open.add(node);
      stack.push({ kind: "leave", node });
      for (let i = node.items.length - 1; i >= 0; i--)
        stack.push({
          kind: "value",
          node: node.items[i],
          path: indexPath(path, i),
          set: (value) => {
            out[i] = value;
          },
          aliases,
        });
    } else if (isMap(node)) {
      if (node.range)
        sourceMap.values.set(path, [node.range[0], node.range[1]]);
      const out: Record<string, unknown> = {};
      set(out);
      open.add(node);
      stack.push({ kind: "leave", node });
      for (let i = node.items.length - 1; i >= 0; i--)
        stack.push({
          kind: "pair",
          pair: node.items[i]!,
          base: path,
          out,
          aliases,
        });
    } else set(null);
  }

  return { doc, raw, sourceMap, issues };
}
