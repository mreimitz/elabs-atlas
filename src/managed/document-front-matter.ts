/**
 * DG-140 D3: the client's reading of a Markdown document's front matter. The fence rules mirror
 * `frontMatterOf` in `server/managed/document-inspection.mjs` (that file uses Node's Buffer, so it is
 * not imported): an optional BOM, a first line that is exactly `---`, closed by the next line that is
 * exactly `---` or `...`, lines ending in LF or CRLF. The YAML is read with the same options as the
 * server's bounded read (`safe-yaml.mjs`): no aliases, unique string keys, plain data only.
 *
 * DG-146: for a research document the live diagnostics also hold the research bundle's OKF rules
 * (`researchBundleDiagnostics` of `server/managed/research-bundle.mjs`, the server's own module),
 * read through `readYamlValue`; `computedByClient` tells which of the saved text's server
 * diagnostics are such client-computed copies.
 */
import {
  DOCUMENT_KIND_IDS,
  READER_ARCHETYPES,
  frontMatterDiagnostics,
  type DocumentKindId,
  type FrontMatterDiagnostic,
  type ReaderArchetype,
} from "../../server/managed/document-kinds.mjs";
import {
  researchBundleDiagnostics,
  topLevelKey,
  type ResearchBundleDiagnostic,
} from "../../server/managed/research-bundle.mjs";
import {
  DESIGN_SLUGS,
  decorationDiagnostics,
} from "../../server/managed/design-catalog.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { yamlWriteProblem } from "../../server/managed/safe-yaml.mjs";
import {
  Lexer,
  isAlias,
  isCollection,
  isPair,
  isScalar,
  parseDocument,
} from "yaml";

/**
 * The read budget of the server's `safeYaml` (server/managed/safe-yaml.mjs, mirrored here): the
 * largest source size, 50,000 lexemes, flow depth 48 and
 * space runs of at most 96. Beyond it the front matter counts as unreadable. The size is the
 * server's `MAX_ASSET_SOURCE_BYTES`, copied rather than imported as the client asset-kind registry
 * does (`asset-kinds.ts`); a test keeps the two equal.
 */
export const MAX_FRONT_MATTER_BYTES = 2_000_000;

export interface FrontMatterRange {
  /** The text between the fences; null when the front matter is not closed. */
  yaml: string | null;
  /** Offset of the first character of `yaml`. */
  yamlStart: number;
  /** Offset of the opening fence (after a BOM). */
  start: number;
  /** Offset after the closing fence line; the text length when unclosed. */
  end: number;
  closed: boolean;
}

function lineAt(text: string, start: number) {
  const end = text.indexOf("\n", start);
  const stop = end === -1 ? text.length : end;
  const line = text.slice(start, stop);
  return {
    line: line.endsWith("\r") ? line.slice(0, -1) : line,
    next: end === -1 ? -1 : end + 1,
  };
}

/** The front matter of `text`, or null when there is none. */
export function frontMatterRange(text: string): FrontMatterRange | null {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const open = lineAt(text, start);
  if (open.line !== "---" || open.next === -1) return null;
  for (let at = open.next; at !== -1;) {
    const current = lineAt(text, at);
    if (current.line === "---" || current.line === "...")
      return {
        yaml: text.slice(open.next, at),
        yamlStart: open.next,
        start,
        end: current.next === -1 ? text.length : current.next,
        closed: true,
      };
    at = current.next;
  }
  return {
    yaml: null,
    yamlStart: open.next,
    start,
    end: text.length,
    closed: false,
  };
}

export interface FrontMatterRead {
  /** The mapping; null for no or empty front matter, or when it cannot be read. */
  value: Record<string, unknown> | null;
  /** False when the front matter is unclosed, unreadable, too large or not a mapping. */
  ok: boolean;
}

/** Whether `yaml` is within the server's read budget (same limits, same Lexer loop). */
function withinBudget(yaml: string): boolean {
  if (new TextEncoder().encode(yaml).length > MAX_FRONT_MATTER_BYTES)
    return false;
  let lexicalWork = 0;
  let flowDepth = 0;
  for (const lexeme of new Lexer().lex(yaml)) {
    if (++lexicalWork > 50000) return false;
    if (lexeme === "[" || lexeme === "{") {
      if (++flowDepth > 48) return false;
    } else if (lexeme === "]" || lexeme === "}") flowDepth--;
    if (lexeme.startsWith(" ") && lexeme.trim() === "" && lexeme.length > 96)
      return false;
  }
  return true;
}

/**
 * The bounded read of YAML text as any value, the browser's `safeYaml`: `{ ok: true, value }` for
 * plain data (null for nothing or comments only), `{ ok: false, value: null }` for text that is not
 * readable, holds an alias or a non-string key, or is beyond the read budget. Research bundle
 * parts are read with it (a part's front matter that is not a mapping is reported, not unreadable).
 *
 * DG-444: like the server's `boundedYaml` (document-inspection.mjs, DG-443), the text is first held
 * to the YAML write bounds (safe-yaml.mjs `yamlWriteProblem` with `YAML_WRITE_LIMITS`): a text past
 * one (a stored revision saved before DG-64, say) is unreadable and no parser reads it, so a
 * hostile front matter or chart head never reaches the unbounded parse in the tab.
 */
export function readYamlValue(yaml: string): { ok: boolean; value: unknown } {
  if (!withinBudget(yaml)) return { value: null, ok: false };
  if (yamlWriteProblem(yaml) !== null) return { value: null, ok: false };
  let doc;
  try {
    doc = parseDocument(yaml, {
      uniqueKeys: true,
      prettyErrors: false,
      strict: true,
    });
  } catch {
    return { value: null, ok: false };
  }
  if (doc.errors.length) return { value: null, ok: false };
  let nodes = 0;
  const walk = (n: unknown, depth = 0): boolean => {
    if (++nodes > 25000 || depth > 48) return false;
    if (isAlias(n)) return false;
    if (isPair(n))
      return (
        isScalar(n.key) &&
        typeof n.key.value === "string" &&
        walk(n.key, depth + 1) &&
        walk(n.value, depth + 1)
      );
    if (isCollection(n))
      return (n.items as unknown[]).every((item) => walk(item, depth + 1));
    if (isScalar(n))
      return (
        n.value === null ||
        (["string", "number", "boolean"].includes(typeof n.value) &&
          (typeof n.value !== "number" || Number.isFinite(n.value)))
      );
    return n === null;
  };
  if (!walk(doc.contents)) return { value: null, ok: false };
  try {
    return {
      value: doc.toJS({ mapAsMap: false, maxAliasCount: 0 }) ?? null,
      ok: true,
    };
  } catch {
    return { value: null, ok: false };
  }
}

/** The bounded read of front-matter YAML text (the text between the fences). */
export function readYamlText(yaml: string): FrontMatterRead {
  const { value, ok } = readYamlValue(yaml);
  if (!ok) return { value: null, ok: false };
  if (value === null || value === undefined) return { value: null, ok: true };
  if (typeof value !== "object" || Array.isArray(value))
    return { value: null, ok: false };
  return { value: value as Record<string, unknown>, ok: true };
}

/** The parsed front matter of `text`; no front matter reads as `{ value: null, ok: true }`. */
export function readFrontMatter(text: string): FrontMatterRead {
  const range = frontMatterRange(text);
  if (!range) return { value: null, ok: true };
  if (!range.closed || range.yaml === null) return { value: null, ok: false };
  return readYamlText(range.yaml);
}

/**
 * DG-377 (RS-33 contract 4 section 1): the archetype the front matter's `reader` names, or null
 * when it names none (absent, not text, or not one of `READER_ARCHETYPES`: such a value is
 * ignored, and `frontMatterDiagnostics` warns about it).
 */
export function readerOf(
  frontMatter: Record<string, unknown> | null,
): ReaderArchetype | null {
  const value =
    frontMatter && Object.hasOwn(frontMatter, "reader")
      ? frontMatter.reader
      : undefined;
  return typeof value === "string" &&
    (READER_ARCHETYPES as readonly string[]).includes(value)
    ? (value as ReaderArchetype)
    : null;
}

/** The document kind the front matter names, or null (none, unreadable or not a known kind). */
export function documentKindOf(text: string): DocumentKindId | null {
  const { value, ok } = readFrontMatter(text);
  const kind = ok ? value?.kind : undefined;
  return typeof kind === "string" &&
    (DOCUMENT_KIND_IDS as readonly string[]).includes(kind)
    ? (kind as DocumentKindId)
    : null;
}

/** A front-matter message: the document kind's, or (DG-146) a research bundle part's. */
export type FrontMatterIssue = (
  FrontMatterDiagnostic | ResearchBundleDiagnostic
) & {
  /**
   * 1-based line: of the offending top-level field when it is written in the front matter (a
   * kind's message), or of the start of the diagnostic's range (a bundle part's).
   */
  line?: number;
};

export function lineOfField(
  text: string,
  range: FrontMatterRange,
  field: string,
) {
  if (range.yaml === null) return undefined;
  let line = text.slice(0, range.yamlStart).split("\n").length;
  for (const row of range.yaml.split("\n")) {
    if (topLevelKey(row) === field) return line;
    line++;
  }
  return undefined;
}

/** Whether a read front matter names the research kind. */
const isResearch = (value: Record<string, unknown> | null) =>
  value !== null && Object.hasOwn(value, "kind") && value.kind === "research";

/** The research bundle rules' diagnostics of `text`, read as the server reads them. */
const bundleDiagnostics = (text: string) =>
  researchBundleDiagnostics(text, { readYaml: readYamlValue });

/**
 * The server registry's diagnostics for the document's front matter, each with a line when found,
 * then (DG-146) for a research document the bundle rules' diagnostics of its parts, each with the
 * line its range starts on. The same rules, the same order and the same messages as the server.
 */
export function frontMatterIssues(text: string): FrontMatterIssue[] {
  const range = frontMatterRange(text);
  if (!range?.closed) return [];
  const { value, ok } = readFrontMatter(text);
  if (!ok) return [];
  const issues: FrontMatterIssue[] = frontMatterDiagnostics(value).map(
    (issue) => {
      const line = lineOfField(text, range, issue.path);
      return line === undefined ? issue : { ...issue, line };
    },
  );
  if (!isResearch(value)) return issues;
  const bundle = bundleDiagnostics(text);
  if (!bundle.length) return issues;
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
    starts.push(i + 1);
  const lineOf = (offset: number) => {
    let low = 0,
      high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid]! <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  for (const issue of bundle)
    issues.push({ ...issue, line: lineOf(issue.range[0]) });
  return issues;
}

/** What `computedByClient` reads of a server diagnostic (the API's Diagnostic). */
export interface SavedDiagnostic {
  stage?: string;
  code?: string;
  severity: string;
  message: string;
  range?: readonly number[];
}

/** The codes of a document kind's diagnostics (`frontMatterDiagnostics`). */
const KIND_CODES: ReadonlySet<string> = new Set([
  "missing-field",
  "wrong-field-type",
  "not-in-enum",
]);

/**
 * A bundle diagnostic as the saved text's diagnostics carry it. Not the message: the server stores
 * and returns an inspection's diagnostics with scoped, generic messages (`mapScopedDiagnostic`).
 */
const identity = (d: SavedDiagnostic) =>
  JSON.stringify([d.code, d.severity, d.range?.[0], d.range?.[1]]);

/**
 * Which of the saved text's server diagnostics the client computes itself (`frontMatterIssues`),
 * so the problem list leaves the server's copy out and shows each such message once. The API's
 * diagnostics carry no `path`, so the decision reads the saved text:
 * - a document kind's: stage `dialect`, a kind code, and a range that starts inside the saved
 *   text's (closed) front matter. The server ranges a kind's message over the whole front matter;
 *   every other diagnostic with these codes (the body parser's, a bundle part's) starts after it.
 * - a research bundle part's: stage `dialect` and exactly the (code, severity, range) of a
 *   diagnostic the client's bundle rules give for the saved text itself. The message is not
 *   compared: the server returns an inspection's diagnostics with generic scoped messages. The
 *   parser's part diagnostics never share a part's (code, severity, range) with a bundle rule (the
 *   rules skip every part the parser reports), so they, and any other server diagnostic the
 *   client does not compute, are kept.
 * - DG-178, a `::decoration` naming no design piece: stage `dialect` and exactly the (code,
 *   severity, range) of a warning `decorationDiagnostics` gives for the saved text with
 *   `designSlugs`, the tenant's current pieces (the release's by default). The server checks
 *   decorations against the same current pieces, so its copy and the client's agree; the client
 *   shows its own (`decorationIssues`), which follows the text being edited. A server warning the
 *   client does not give for the saved text is kept.
 */
export function computedByClient(
  savedText: string,
  designSlugs: readonly string[] = DESIGN_SLUGS,
): (diagnostic: SavedDiagnostic) => boolean {
  const front = frontMatterRange(savedText);
  const read = front?.closed ? readFrontMatter(savedText) : null;
  const bundle = new Set(
    read?.ok && isResearch(read.value)
      ? bundleDiagnostics(savedText).map(identity)
      : [],
  );
  const decorations = new Set(
    savedDecorationDiagnostics(savedText, designSlugs).map(identity),
  );
  return (diagnostic) => {
    if (diagnostic.stage !== "dialect") return false;
    if (decorations.has(identity(diagnostic))) return true;
    const start = diagnostic.range?.[0];
    if (
      front?.closed &&
      KIND_CODES.has(diagnostic.code ?? "") &&
      typeof start === "number" &&
      start >= front.start &&
      start < front.end
    )
      return true;
    return bundle.size > 0 && bundle.has(identity(diagnostic));
  };
}

/**
 * DG-178: one `bad-ref` warning per `::decoration` of `text` whose `ref` names none of `slugs`
 * (the server's rule, `decorationDiagnostics`), with offsets into `text`. A text without a
 * decoration is not parsed.
 */
export function savedDecorationDiagnostics(
  text: string,
  slugs: readonly string[],
): {
  stage: "dialect";
  code: "bad-ref";
  severity: "warning";
  message: string;
  range: [number, number];
}[] {
  if (!text.includes("::decoration")) return [];
  return decorationDiagnostics(
    parseDocumentBody(text, documentBodyStart(text)),
    slugs,
  ).map((d) => ({
    stage: d.stage,
    code: d.code,
    severity: d.severity,
    message: d.message,
    range: [d.range[0], d.range[1]],
  }));
}
