import {
  parseAllDocuments,
  parseDocument,
  Lexer,
  Parser,
  isAlias,
  isCollection,
  isMap,
  isPair,
  isScalar,
  isSeq,
} from "yaml";
import { StoreError } from "./store-errors.mjs";
import { assetKind, MAX_ASSET_SOURCE_BYTES } from "./asset-kinds.mjs";

const UTF8 = new TextEncoder();

/** The nesting bounds `safeYaml` reads within; `yamlWriteProblem` holds a write to the same. */
const MAX_DEPTH = 48,
  MAX_FLOW_DEPTH = 48,
  MAX_INDENT = 96;

/**
 * The server's bounded, alias-free YAML read (moved here from
 * snapshot-assembly.mjs for DG-136, unchanged): revision compare reads diagram
 * YAML with it, and document inspection reads a Markdown document's front
 * matter with it. Pure: no I/O.
 *
 * Returns `{ ok: true, value }` for YAML whose every key is a string and every
 * scalar a string, finite number, boolean or null, else `{ ok: false }`. Input
 * beyond the bounds (the largest source size, 50,000 lexemes, flow depth 48,
 * 96-space indentation, 25,000 nodes, depth 48) is `read-budget-exceeded`.
 * The size is counted in UTF-8 bytes with `TextEncoder` (the same count as
 * `Buffer.byteLength`; a lone surrogate is 3 bytes), so the module also runs
 * in the browser (DG-141's export reuses DG-144's flattening).
 */
function factFailure(code) {
  const error = new StoreError(code);
  Error.captureStackTrace?.(error, factFailure);
  throw error;
}
/** The default read budget of `safeYaml`: 50,000 lexemes and 25,000 nodes. */
const READ_BUDGET = Object.freeze({ lexemes: 50000, nodes: 25000 });
/**
 * DG-533: a whiteboard's read budget, sized from the largest source rather than the default
 * counts. A board at its object limit (src/spec/whiteboard-source.mjs `WHITEBOARD_LIMITS`,
 * 2,000 objects) measures about one lexeme and 0.37 nodes per byte, past the default budget;
 * this one admits four lexemes and one node per byte of the largest source, so the byte bound
 * stays the one that decides. Depth, flow depth and indentation keep their bounds.
 */
export const WHITEBOARD_READ_BUDGET = Object.freeze({
  lexemes: 4 * MAX_ASSET_SOURCE_BYTES,
  nodes: MAX_ASSET_SOURCE_BYTES,
});
export function safeYaml(yaml, budget = READ_BUDGET) {
  if (UTF8.encode(yaml).length > MAX_ASSET_SOURCE_BYTES)
    factFailure("read-budget-exceeded");
  // Parser input is bounded; AST alias nodes are refused before toJSON, so
  // recursive or exponential alias expansion is never performed.
  let lexicalWork = 0,
    flowDepth = 0;
  for (const lexeme of new Lexer().lex(yaml)) {
    if (++lexicalWork > budget.lexemes) factFailure("read-budget-exceeded");
    if (lexeme === "[" || lexeme === "{") {
      if (++flowDepth > MAX_FLOW_DEPTH) factFailure("read-budget-exceeded");
    } else if (lexeme === "]" || lexeme === "}") flowDepth--;
    if (
      lexeme.startsWith(" ") &&
      lexeme.trim() === "" &&
      lexeme.length > MAX_INDENT
    )
      factFailure("read-budget-exceeded");
  }
  let doc;
  try {
    doc = parseDocument(yaml, {
      uniqueKeys: true,
      maxAliasCount: 0,
      prettyErrors: false,
      strict: true,
    });
  } catch {
    return { ok: false };
  }
  if (doc.errors.length) return { ok: false };
  let nodes = 0;
  function walk(n, depth = 0) {
    if (++nodes > budget.nodes || depth > MAX_DEPTH)
      factFailure("read-budget-exceeded");
    if (isAlias(n)) return false;
    // Object conversion is lossless only for string keys. Typed/collection
    // YAML keys otherwise collide (for example true and "true").
    if (isPair(n))
      return (
        isScalar(n.key) &&
        typeof n.key.value === "string" &&
        walk(n.key, depth + 1) &&
        walk(n.value, depth + 1)
      );
    if (isCollection(n)) return n.items.every((item) => walk(item, depth + 1));
    if (isScalar(n))
      return (
        n.value === null ||
        (["string", "number", "boolean"].includes(typeof n.value) &&
          (typeof n.value !== "number" || Number.isFinite(n.value)))
      );
    return n === null;
  }
  if (!walk(doc.contents)) return { ok: false };
  if (
    doc.contents !== null &&
    !isMap(doc.contents) &&
    !isSeq(doc.contents) &&
    !isScalar(doc.contents)
  )
    return { ok: false };
  try {
    const value = doc.toJS({ mapAsMap: false, maxAliasCount: 0 });
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

/**
 * DG-64: the resource bounds a write holds YAML source to before any kind's parser reads it
 * (`yamlWriteProblem`). They bound work and memory, not validity: a syntax error, a duplicate
 * key, an unknown tag, a directive or a second document is left to the kind's own inspection,
 * which reports it with its position (and a private draft may still store it). The nesting
 * bounds are `safeYaml`'s.
 *
 * - `bytes`: the largest source any kind accepts (asset-kinds.mjs).
 * - `depth`, `flowDepth`, `indent`: collection nesting, flow nesting and one indentation run,
 *   as `safeYaml` reads (the shipped content nests at most 9 deep, 2 in flow, 16 spaces).
 * - `aliases`: at most 100 aliases (`*name`), the yaml library's default `maxAliasCount`
 *   and the bound theme.mjs and story-template.mjs pass to `toJS`; the shipped content uses
 *   none, a person may share a block with an anchor. A catalog source takes none
 *   (`YAML_CATALOG_WRITE_LIMITS`): the catalog namespace reader refuses any alias.
 * - `aliasExpansion`: those aliases may add at most 10,000 nodes when expanded, so nested
 *   anchors (a "billion laughs" document of a few hundred bytes) never multiply.
 * - `keyComparisons`: the duplicate-key work of every mapping, the sum of n(n-1)/2 over its
 *   n entries, at most that of one 5,000-entry mapping. Every kind's parser checks keys
 *   pairwise (`uniqueKeys`), so 180,000 keys in one mapping take minutes; the largest
 *   shipped mapping has 812 entries.
 * - `lexeme`: one scalar or other token of at most 1 MiB (UTF-16 units), four times the
 *   free-drawing SVG the illustration builder may write (256 KiB). A comment builds no
 *   value, so only `bytes` holds it.
 *
 * Two kinds of content are refused because the yaml library would build values no Atlas
 * reader expects, whatever the kind parser's options: an explicit `!!binary`, `!!set`,
 * `!!omap`, `!!pairs`, `!!timestamp` or `!!merge` tag (`tags`; the library resolves these
 * known tags even in the core schema, to a Buffer, Set, Map, Date or Symbol), and a
 * `%YAML 1.1` directive (`schema`), which switches every reader to the YAML 1.1 schema (dates,
 * `yes`/`no`, merge keys). No kind parser sets `customTags`, a schema or `resolveKnownTags`.
 */
export const YAML_WRITE_LIMITS = Object.freeze({
  bytes: MAX_ASSET_SOURCE_BYTES,
  depth: MAX_DEPTH,
  flowDepth: MAX_FLOW_DEPTH,
  indent: MAX_INDENT,
  aliases: 100,
  aliasExpansion: 10000,
  keyComparisons: (5000 * 4999) / 2,
  lexeme: 1048576,
});
/** DG-64: a catalog source's bounds: no alias at all (catalog-compatibility.mjs refuses one). */
export const YAML_CATALOG_WRITE_LIMITS = Object.freeze({
  ...YAML_WRITE_LIMITS,
  aliases: 0,
});
const NON_JSON_TAGS = new Set(
  ["binary", "set", "omap", "pairs", "timestamp", "merge"].map(
    (name) => `tag:yaml.org,2002:${name}`,
  ),
);
/** The lexer's markers, which stand for no source text (every other lexeme is a slice). */
const LEXER_MARKERS = new Set(["\u0002", "\u0018", "\u001f"]);
const grouped = (n) => n.toLocaleString("en-US");
const LIMIT_SENTENCES = {
  bytes: (L) => `the text is larger than ${grouped(L.bytes)} bytes.`,
  lexeme: (L) =>
    `one value or other token is longer than ${grouped(L.lexeme)} characters.`,
  flowDepth: (L) =>
    `flow collections ([ ] and { }) are nested deeper than ${L.flowDepth} levels.`,
  indent: (L) => `an indentation is deeper than ${L.indent} spaces.`,
  aliases: (L) =>
    L.aliases === 0
      ? "a catalog source uses no aliases (*name), and this one does."
      : `the text uses more than ${L.aliases} aliases (*name).`,
  aliasExpansion: (L) =>
    `aliases would expand to more than ${grouped(L.aliasExpansion)} values, or an alias repeats a node that contains it.`,
  keyComparisons: (L) =>
    `its mappings have more keys than the duplicate-key check of one ${grouped(
      Math.round((1 + Math.sqrt(1 + 8 * L.keyComparisons)) / 2),
    )}-key mapping allows.`,
  depth: (L) => `lists and mappings are nested deeper than ${L.depth} levels.`,
  tags: () =>
    "a !!binary, !!set, !!omap, !!pairs, !!timestamp or !!merge tag would make a value that is not text, a number, a boolean, null, a list or a mapping.",
  schema: () =>
    "a %YAML 1.1 directive would read the text with the YAML 1.1 schema; use %YAML 1.2 or no directive.",
};

/**
 * The place of the first node (in document order) nested deeper than `max` in the
 * concrete syntax tree, which the yaml parser builds with its own stack, not the call
 * stack; undefined when the tree has none (the bound then names no place).
 */
function tooDeepAt(text, max) {
  const stack = [];
  try {
    const roots = [...new Parser().parse(text)].reverse();
    for (const token of roots)
      if (token.type === "document" && token.value)
        stack.push({ token: token.value, depth: 0 });
  } catch {
    return undefined;
  }
  while (stack.length) {
    const { token, depth } = stack.pop();
    if (!token || typeof token !== "object") continue;
    if (depth > max && Number.isInteger(token.offset))
      return [token.offset, token.offset + 1];
    const items = Array.isArray(token.items) ? token.items : [];
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].value)
        stack.push({ token: items[i].value, depth: depth + 1 });
      if (items[i].key) stack.push({ token: items[i].key, depth: depth + 1 });
    }
  }
  return undefined;
}
/**
 * DG-64: the first bound of `limits` (default `YAML_WRITE_LIMITS`) that YAML source `text`
 * breaks, or null when it holds all of them: `{ bound, message, range? }`, `bound` the
 * limit's name, `message` a sentence naming it, `range` the `[start, end)` offsets of the
 * offending token or node when there is one. Pure, iterative (no recursion over the input)
 * and linear in the text: one lexer pass, then, only when that passes, one parse of every
 * document without the pairwise key check and one walk of their nodes (measured 0.4 to
 * 0.77 ms per KB for ordinary text; up to about 3.3 s for a 2 MB text of 20,000 repeated keys,
 * the slowest shape measured). Anything but a string is `bytes`; a parse that throws
 * is `depth` (fail closed; `parse`, the yaml library's `parseAllDocuments` unless a test
 * replaces it, is how that is tested).
 */
export function yamlWriteProblem(
  text,
  limits = YAML_WRITE_LIMITS,
  { parse = parseAllDocuments } = {},
) {
  const L = limits;
  const problem = (bound, range) => ({
    bound,
    message: `This YAML is past a server limit: ${LIMIT_SENTENCES[bound](L)}`,
    ...(Array.isArray(range) &&
    Number.isSafeInteger(range[0]) &&
    Number.isSafeInteger(range[1]) &&
    range[0] >= 0 &&
    range[1] >= range[0]
      ? { range: [range[0], range[1]] }
      : {}),
  });
  if (typeof text !== "string" || UTF8.encode(text).length > L.bytes)
    return problem("bytes");
  let flowDepth = 0,
    aliases = 0,
    previous = "",
    offset = 0,
    schemaAt;
  for (const lexeme of new Lexer().lex(text)) {
    const start = offset;
    if (!LEXER_MARKERS.has(lexeme)) offset += lexeme.length;
    const at = [start, offset];
    const scalar =
      previous === "\u001f" || lexeme.startsWith('"') || lexeme.startsWith("'");
    // A comment builds no value, so only the byte bound holds it (as before DG-64).
    const comment = !scalar && lexeme.startsWith("#");
    if (!comment && lexeme.length > L.lexeme) return problem("lexeme", at);
    previous = lexeme;
    if (scalar) continue;
    if (lexeme === "[" || lexeme === "{") {
      if (++flowDepth > L.flowDepth) return problem("flowDepth", at);
    } else if (lexeme === "]" || lexeme === "}") flowDepth--;
    else if (lexeme.startsWith("*")) {
      if (++aliases > L.aliases) return problem("aliases", at);
    } else if (lexeme.startsWith("%YAML")) schemaAt ??= at;
    else if (
      lexeme.startsWith(" ") &&
      lexeme.trim() === "" &&
      lexeme.length > L.indent
    )
      return problem("indent", at);
  }
  let documents;
  try {
    documents = parse(text, {
      uniqueKeys: false,
      prettyErrors: false,
    });
  } catch {
    return problem("depth", tooDeepAt(text, L.depth));
  }
  const CAP = 1e15;
  let comparisons = 0,
    expansion = 0;
  for (const doc of documents) {
    const exhausted = doc.errors.find((e) => e.code === "RESOURCE_EXHAUSTION");
    // The library's own stack guard reports wherever its stack ran out, which varies from
    // run to run; the place reported is the first node past the bound in the parse tree.
    if (exhausted) return problem("depth", tooDeepAt(text, L.depth));
    if (doc.schema?.name !== "core") return problem("schema", schemaAt);
    // Post-order over the node tree with an explicit stack: a node's size is itself plus its
    // children's, an alias's the size of the node it names. An anchor names the latest node
    // carrying it before the alias (within its document); one still open (an ancestor) is a
    // cycle.
    const anchors = new Map(),
      sizes = new Map();
    const stack = [{ node: doc.contents, depth: 0, children: null, size: 1 }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const { node } = frame;
      if (frame.children === null) {
        const range = node?.range;
        if (frame.depth > L.depth) return problem("depth", range);
        frame.children = [];
        if (typeof node?.tag === "string" && NON_JSON_TAGS.has(node.tag))
          return problem("tags", range);
        if (node && typeof node === "object" && typeof node.anchor === "string")
          anchors.set(node.anchor, node);
        if (isAlias(node)) {
          const target = anchors.get(node.source);
          if (target !== undefined) {
            const size = sizes.get(target);
            if (size === undefined) return problem("aliasExpansion", range);
            expansion += size;
            if (expansion > L.aliasExpansion)
              return problem("aliasExpansion", range);
            frame.size = Math.min(CAP, size);
          }
        } else if (isCollection(node)) {
          const n = node.items.length;
          if (isMap(node)) {
            comparisons += (n * (n - 1)) / 2;
            if (comparisons > L.keyComparisons)
              return problem("keyComparisons", range);
          }
          for (let i = n - 1; i >= 0; i--) {
            const item = node.items[i];
            if (isPair(item)) frame.children.push(item.value, item.key);
            else frame.children.push(item);
          }
        }
      }
      if (frame.children.length) {
        const child = frame.children.pop();
        if (child !== null && child !== undefined && typeof child === "object")
          stack.push({
            node: child,
            depth: frame.depth + (isCollection(node) ? 1 : 0),
            children: null,
            size: 1,
          });
        continue;
      }
      stack.pop();
      if (node && typeof node === "object") sizes.set(node, frame.size);
      const parent = stack[stack.length - 1];
      if (parent) parent.size = Math.min(CAP, parent.size + frame.size);
    }
  }
  return null;
}
/**
 * DG-64: the registry formats whose whole source is YAML. A Markdown document and a story are
 * Markdown, so a write does not hold the whole text to YAML's bounds. Its YAML parts are held to
 * `YAML_WRITE_LIMITS` by their readers before they parse them, and are unreadable past one: a
 * story's front matter (its `story:` envelope included) by the story readers (story-source.mjs,
 * story-envelope.mjs, DG-441); a document's front matter, each chart's design head and each
 * research part's front matter by document-inspection.mjs `boundedYaml` (DG-443).
 * scripts/tests/managed-hostile-yaml.test.mjs keeps every registered format classified.
 */
export const YAML_SOURCE_FORMATS = Object.freeze([
  "atlas-dialect",
  "atlas-catalog",
  "image-descriptor",
  "story-template",
  "theme",
  "document-design",
  "profile-descriptor",
  "whiteboard",
  // DG-554: a chart's whole source is YAML.
  "chart",
  // DG-547: a theme package's whole source is YAML.
  "design-package",
  // DG-584: a table's definition is YAML; its rows live in the row store.
  "table",
  // DG-587: a workbook's whole source is YAML.
  "workbook",
  // DG-590: a form's whole source is YAML.
  "form",
]);
/**
 * DG-64: the contract diagnostics of YAML source `yaml` of kind `kind` past a bound of its
 * kind's limits (a catalog's take no alias), or null when it holds them or the kind's format
 * is not YAML. One error at the dialect stage, coded `content-unreadable` as the compiler's
 * own refusal of content it cannot read is, whose message names the bound.
 */
export function yamlBoundsDiagnostics(kind, yaml) {
  const format = assetKind(kind)?.format;
  if (typeof yaml !== "string" || !YAML_SOURCE_FORMATS.includes(format))
    return null;
  const found = yamlWriteProblem(
    yaml,
    format === "atlas-catalog" ? YAML_CATALOG_WRITE_LIMITS : YAML_WRITE_LIMITS,
  );
  return found === null ? null : yamlProblemDiagnostics(found);
}
/**
 * DG-440: the contract diagnostics of a bound `yamlWriteProblem` found (`{ message, range? }`):
 * the one `content-unreadable` error `yamlBoundsDiagnostics` reports, with its range when the
 * problem has one.
 */
export function yamlProblemDiagnostics(found) {
  return [
    {
      severity: "error",
      stage: "dialect",
      code: "content-unreadable",
      message: found.message,
      ...(found.range ? { range: found.range } : {}),
    },
  ];
}
/**
 * DG-440: the refusal of YAML past a bound, `invalid-content` (HTTP 422) carrying `diagnostics`
 * (`yamlProblemDiagnostics`) and `yamlLimit: true`, as `requireYamlBounds` throws it.
 */
export function yamlLimitError(diagnostics) {
  return Object.assign(new StoreError("invalid-content"), {
    diagnostics,
    yamlLimit: true,
  });
}
/**
 * DG-64: refuses YAML source past its kind's bounds (`yamlBoundsDiagnostics`) as
 * `invalid-content` (HTTP 422), before any kind's parser, the store or the catalog reads it,
 * a private draft included. The error carries those `diagnostics` and `yamlLimit: true`.
 * Every write entry meets it with its size check, a save once its document's kind is known.
 */
export function requireYamlBounds(kind, yaml) {
  const diagnostics = yamlBoundsDiagnostics(kind, yaml);
  if (diagnostics !== null) throw yamlLimitError(diagnostics);
}
