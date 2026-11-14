/**
 * DG-131: the reference scan of a YAML import, before anything is created. Every `ref`,
 * `protocolRef` and `component.catalog` of each picked file is checked with the editor's own
 * checker (`checkText`) against the catalog the browser has loaded and the published documents
 * the person may read. A reference that resolves needs nothing (a published `ws/<id>` gets its
 * publication pin); one that names another file of the same import links to that file's new
 * document; the rest are broken and go to the review, one row per distinct value. Pure: the
 * caller passes the catalog and the published-document resolver.
 */
import { parse } from "yaml";
import { ICON_NAMES } from "../icons/icon-names";
import { checkText, type DiagramIssue } from "../spec/check-text";
import {
  normalizeArch,
  parseArchYaml,
  type ArchDiagram,
  type CatalogLookup,
} from "../spec/dialect";
import { catalogNameOf, diagramRefsOf, refFileOf } from "../spec/dialect/ids";
import { nearestName } from "../spec/dialect/nearest-name";
import type { SourceMap } from "../spec/dialect/source-map";
import type { DiagramDependencySelection } from "./client";
import type { ResolvedReference } from "./hosted-references";

/** The checker's codes for a reference that points nowhere. */
export const BROKEN_CODES: ReadonlySet<string> = new Set([
  "ref-missing",
  "ref-invalid",
  "bad-ref",
  "ref-cycle",
  "ref-depth",
]);

export type ReferenceKey = "ref" | "protocolRef" | "component.catalog";
/** The picker groups a reference may take a target from. */
export type TargetGroup = "files" | "catalog" | "published";
const ALL_GROUPS: readonly TargetGroup[] = ["files", "catalog", "published"];
const CATALOG_ONLY: readonly TargetGroup[] = ["catalog"];

/** One reference value in one file, where the checker found it. */
export interface ReferenceUse {
  /** The checker's path of the value, e.g. `nodes[1].ref`. */
  path: string;
  key: ReferenceKey;
  /** The reference as written, without quotes. */
  value: string;
  /** `[start, end)` of the value in the file's text, quotes included. */
  offset: readonly [number, number];
  /** 1-based. */
  line: number;
}

export interface BrokenReference extends ReferenceUse {
  groups: readonly TargetGroup[];
  /** A catalog entry name (`aws/analytics/glue`) close to the value, only when it exists. */
  suggestion: string | null;
  /** Set when linking this reference to the file it names would close a circle. */
  cycle: { a: string; b: string } | null;
}

/** A reference that names another file of this import: index into `ImportScan.files`. */
export interface BatchLink extends ReferenceUse {
  target: number;
}

export interface ScannedFile {
  name: string;
  text: string;
  broken: BrokenReference[];
  links: BatchLink[];
  /** Publication pins for `ws/<id>` references that resolve. */
  pins: DiagramDependencySelection[];
  /** Why the file cannot be imported whatever the person picks, else null. */
  failure: string | null;
}

export type ReferenceKind = "catalog" | "document" | "protocol";

/** One distinct broken value across the whole import. */
export interface ReviewRow {
  value: string;
  kinds: ReferenceKind[];
  /** Indexes of the files that use it, in file order. */
  files: number[];
  uses: number;
  /** The groups every use allows. */
  groups: readonly TargetGroup[];
  suggestion: string | null;
  cycle: { a: string; b: string } | null;
}

export interface ImportScan {
  files: ScannedFile[];
  rows: ReviewRow[];
}

export interface ScanContext {
  catalog: CatalogLookup;
  /** The readable published document a `ws/` file path names, else null. */
  resolve(path: string): Promise<ResolvedReference | null>;
}

export const IMPORT_FAILURE_LABELS = {
  atLine: (message: string, line: number) => `${message} (line ${line})`,
  anchored: (value: string, line: number) =>
    `“${value}” on line ${line} is shared through a YAML anchor. Edit the file by hand.`,
  notRemoved: (value: string, line: number) =>
    `Could not remove “${value}” on line ${line}. Edit the file by hand.`,
  linksTo: (name: string) => `Links to “${name}”, which could not be imported.`,
} as const;

const stemOf = (name: string) =>
  name
    .replace(/\.ya?ml$/i, "")
    .trim()
    .toLowerCase();
const lastSegment = (path: string) =>
  (
    path
      .replace(/\.yaml$/, "")
      .split("/")
      .at(-1) ?? ""
  ).toLowerCase();

/** The first error, with its line when the checker located it. */
export function firstError(issues: readonly DiagramIssue[]): string | null {
  const found = issues.find((issue) => issue.severity === "error");
  if (!found) return null;
  return found.range
    ? IMPORT_FAILURE_LABELS.atLine(found.message, found.range.start.line)
    : found.message;
}

/** The parsed and normalized file: its AST and the source map with normalized paths. */
function normalized(
  text: string,
): { ast: ArchDiagram; sourceMap: SourceMap } | null {
  try {
    const parsed = parseArchYaml(text);
    const ast = normalizeArch(parsed.raw, parsed.sourceMap).ast;
    return ast ? { ast, sourceMap: parsed.sourceMap } : null;
  } catch {
    return null;
  }
}

/** The string a value range holds, else null. */
function scalarAt(text: string, offset: readonly [number, number]) {
  try {
    const value: unknown = parse(text.slice(offset[0], offset[1]));
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

/**
 * True when the value is written right after its own key (`key: value`): not through an anchor
 * (`key: &a value`) or an alias (`key: *a`), whose text other keys share.
 */
function ownValue(
  text: string,
  sourceMap: SourceMap,
  path: string,
  offset: readonly [number, number],
): boolean {
  const key = sourceMap.keys.get(path);
  return !!key && /^\s*:\s*$/.test(text.slice(key[1], offset[0]));
}

function groupsOf(
  ast: ArchDiagram,
  path: string,
  key: ReferenceKey,
): readonly TargetGroup[] {
  if (key === "component.catalog" || /^lanes\[\d+\]\.ref$/.test(path))
    return CATALOG_ONLY;
  const step = ast.process?.steps.find((s) => `${s.path}.ref` === path);
  return step && step.type !== "subprocess" ? CATALOG_ONLY : ALL_GROUPS;
}

/** The canonical name of a suggested `catalog/…` value, only when the catalog has it. */
function suggestionOf(
  suggestion: string | undefined,
  catalog: CatalogLookup,
): string | null {
  const name = suggestion !== undefined ? catalogNameOf(suggestion) : undefined;
  return (name !== undefined && catalog.get(name)?.name) || null;
}

/** `component.catalog` naming no entry of a loaded catalog (the checker does not check it). */
function componentCatalog(
  text: string,
  found: { ast: ArchDiagram; sourceMap: SourceMap },
  catalog: CatalogLookup,
): BrokenReference | "anchored" | null {
  const value = found.ast.component?.catalog;
  const offset = found.sourceMap.values.get("component.catalog");
  if (typeof value !== "string" || !offset || catalog.size === 0) return null;
  const name = catalogNameOf(value);
  if (name !== undefined && catalog.has(name)) return null;
  if (!ownValue(text, found.sourceMap, "component.catalog", offset))
    return "anchored";
  const near = nearestName(name ?? value, catalog.keys());
  return {
    path: "component.catalog",
    key: "component.catalog",
    value,
    offset,
    line: found.sourceMap.lineCounter.linePos(offset[0]).line,
    groups: CATALOG_ONLY,
    suggestion: suggestionOf(
      near !== undefined ? `catalog/${near}` : undefined,
      catalog,
    ),
    cycle: null,
  };
}

/** True when `goal` is reachable from `start` along `edges`. */
export function reaches(
  edges: ReadonlyMap<number, ReadonlySet<number>>,
  start: number,
  goal: number,
): boolean {
  const seen = new Set<number>();
  const queue = [start];
  while (queue.length > 0) {
    const at = queue.shift()!;
    if (at === goal) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    queue.push(...(edges.get(at) ?? []));
  }
  return false;
}

/**
 * Check every file of an import. An input with a `failure` (it could not be read) is not
 * checked, but its name still matches, so a file linking to it is stopped with it.
 */
export async function scanImport(
  inputs: readonly { name: string; text: string; failure?: string }[],
  context: ScanContext,
): Promise<ImportScan> {
  const stems = inputs.map((input) => stemOf(input.name));
  const resolved = new Map<string, Promise<ResolvedReference | null>>();
  const resolveOnce = (path: string) => {
    let found = resolved.get(path);
    if (!found) {
      found = context.resolve(path);
      resolved.set(path, found);
    }
    return found;
  };
  const files: ScannedFile[] = inputs.map((input) => ({
    name: input.name,
    text: input.text,
    broken: [],
    links: [],
    pins: [],
    failure: input.failure ?? null,
  }));
  // 1. Each file's `ws/` paths: published (pinned), one file of this import, or missing.
  const missing = files.map(() => new Map<string, null>());
  const matches = files.map(() => new Map<string, number>());
  for (const [index, file] of files.entries()) {
    if (file.failure) continue;
    const found = normalized(file.text);
    for (const path of found ? diagramRefsOf(found.ast) : []) {
      const published = await resolveOnce(path);
      if (published) {
        file.pins.push({
          kind: "diagram",
          reference: `ws/${path.replace(/\.yaml$/, "")}`,
          source: {
            type: "publication",
            publicationId: published.publicationId,
          },
        });
        continue;
      }
      missing[index]!.set(path, null);
      const named = stems.flatMap((stem, at) =>
        at !== index && stem === lastSegment(path) ? [at] : [],
      );
      if (named.length === 1) matches[index]!.set(path, named[0]!);
    }
  }
  // 2. Links that would close a circle go to the review, the last one in file order.
  const edges = new Map<number, Set<number>>();
  const cycles = new Map<string, { a: string; b: string }>();
  for (const [index, links] of matches.entries()) {
    for (const [path, target] of [...links]) {
      if (reaches(edges, target, index)) {
        links.delete(path);
        cycles.set(`${index} ${path}`, {
          a: files[index]!.name,
          b: files[target]!.name,
        });
      } else {
        edges.set(index, (edges.get(index) ?? new Set()).add(target));
      }
    }
  }
  // 3. The checker, with every unresolved `ws/` path missing.
  for (const [index, file] of files.entries()) {
    if (file.failure) continue;
    const checked = checkText(file.text, ICON_NAMES, {
      catalog: context.catalog,
      files: missing[index]!,
    });
    const found = checked.ast ? normalized(file.text) : null;
    if (!found) {
      file.failure = firstError(checked.issues) ?? "Not an Atlas diagram.";
      continue;
    }
    const other: DiagramIssue[] = [];
    for (const issue of checked.issues) {
      if (issue.severity !== "error") continue;
      const key = /\.(ref|protocolRef)$/.exec(issue.path)?.[1] as
        "ref" | "protocolRef" | undefined;
      if (!key || !BROKEN_CODES.has(issue.code) || !issue.range) {
        other.push(issue);
        continue;
      }
      const offset = issue.range.offset;
      const line = issue.range.start.line;
      const value = scalarAt(file.text, offset);
      if (
        value === null ||
        !ownValue(file.text, found.sourceMap, issue.path, offset)
      ) {
        file.failure ??= IMPORT_FAILURE_LABELS.anchored(
          value ?? issue.path,
          line,
        );
        continue;
      }
      const use = { path: issue.path, key, value, offset, line };
      const path = refFileOf(value);
      const target = path !== undefined ? matches[index]!.get(path) : undefined;
      if (target !== undefined) {
        file.links.push({ ...use, target });
        continue;
      }
      file.broken.push({
        ...use,
        groups: groupsOf(found.ast, issue.path, key),
        suggestion: suggestionOf(issue.suggestion, context.catalog),
        cycle: (path !== undefined && cycles.get(`${index} ${path}`)) || null,
      });
    }
    const component = componentCatalog(file.text, found, context.catalog);
    if (component === "anchored")
      file.failure ??= IMPORT_FAILURE_LABELS.anchored(
        found.ast.component?.catalog ?? "component.catalog",
        found.sourceMap.lineCounter.linePos(
          found.sourceMap.values.get("component.catalog")![0],
        ).line,
      );
    else if (component) file.broken.push(component);
    file.failure ??= firstError(other);
  }
  return { files, rows: rowsOf(files) };
}

function kindOf(use: ReferenceUse): ReferenceKind {
  if (use.key === "protocolRef") return "protocol";
  return use.value.startsWith("ws/") ? "document" : "catalog";
}

/** One row per distinct broken value, in first-use order; failed files add none. */
function rowsOf(files: readonly ScannedFile[]): ReviewRow[] {
  const rows = new Map<string, ReviewRow>();
  for (const [index, file] of files.entries()) {
    if (file.failure) continue;
    for (const ref of file.broken) {
      const row = rows.get(ref.value) ?? {
        value: ref.value,
        kinds: [],
        files: [],
        uses: 0,
        groups: ALL_GROUPS,
        suggestion: null,
        cycle: null,
      };
      const kind = kindOf(ref);
      if (!row.kinds.includes(kind)) row.kinds.push(kind);
      if (!row.files.includes(index)) row.files.push(index);
      row.uses += 1;
      row.groups = row.groups.filter((group) => ref.groups.includes(group));
      row.suggestion ??= ref.suggestion;
      row.cycle ??= ref.cycle;
      rows.set(ref.value, row);
    }
  }
  return [...rows.values()];
}
