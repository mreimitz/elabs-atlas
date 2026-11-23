/** Workspace references resolve against explicit snapshots; no I/O or global cache. */
import { parseArchYaml } from "../dialect/parse";
import { normalizeArch } from "../dialect/normalize";
import {
  resolveCatalogRefs,
  type CatalogLookup,
} from "../dialect/catalog-refs";
import {
  diagramRefsOf,
  frameRefsOf,
  protocolHolders,
  refFileOf,
  subprocessFileOf,
} from "../dialect/ids";
import { resolveProtocolComponents } from "./protocol-components";
import { validateArch } from "../dialect/validate";
import type { ArchDiagram, DiagramKind } from "../dialect/types";
import { diagramKind } from "../dialect/types";
import { marketectureItems } from "../dialect/ids";

export const MAX_COMPONENT_DEPTH = 8;
export type ComponentFile =
  { text: string; mtime: number } | null | { error: string };
export type ComponentFiles = ReadonlyMap<string, ComponentFile>;
export type LoadFile = (path: string) => Promise<ComponentFile>;
export type ComponentEntry =
  | {
      status: "ok";
      path: string;
      mtime: number;
      ast: ArchDiagram;
      title: string;
      icon?: string;
      description?: string;
      /** Nodes; DG-93 D4b: participants of a sequence, tiles of a marketecture. */
      count: number;
      /** DG-93 D4b: the referenced document's kind. DG-116: another kind expands in a frame. */
      kind: DiagramKind;
      lifecycle?: "draft" | "published";
    }
  | { status: "missing"; path: string }
  | { status: "invalid"; path: string; reason: string }
  | { status: "cycle" | "too-deep"; path: string; chain: readonly string[] };
export type ComponentTable = ReadonlyMap<string, ComponentEntry>;
export interface ResolverSources {
  catalog?: CatalogLookup;
  iconNames?: ReadonlySet<string>;
  /**
   * DG-116: the root's read-only expand override (element ids): those elements' `ws/` refs
   * join the bounded walk as an authored `expand: true` does.
   */
  expand?: ReadonlySet<string>;
}

/** Errors in a child remain local, including malformed or recursive YAML aliases. */
function readAst(
  text: string,
  sources: ResolverSources = {},
): { ast: ArchDiagram } | { error: string } {
  try {
    const parsed = parseArchYaml(text);
    const normalized = normalizeArch(parsed.raw, parsed.sourceMap);
    let ast = normalized.ast;
    const issues = [...parsed.issues, ...normalized.issues];
    if (ast && sources.catalog) {
      const resolved = resolveCatalogRefs(
        ast,
        sources.catalog,
        sources.iconNames ?? new Set(),
      );
      ast = resolved.ast;
      issues.push(...resolved.issues);
    }
    if (ast) issues.push(...validateArch(ast, sources.iconNames ?? new Set()));
    const error = issues.find((i) => i.severity === "error");
    return !ast || error
      ? { error: error?.message ?? "Not a diagram." }
      : { ast };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** What a document counts: its nodes, participants (sequence) or tiles (marketecture). */
function elementCount(ast: ArchDiagram): number {
  if (ast.sequence) return ast.sequence.participants.length;
  // DG-94 P4d: a process counts its steps.
  if (ast.process) return ast.process.steps.length;
  if (ast.marketecture)
    return marketectureItems(ast.marketecture.regions).filter(
      (item) => item.item === "tile",
    ).length;
  return ast.nodes.length;
}

/** Every unseen dependency, bounded even for cyclic or over-depth graphs. */
export function neededFiles(ast: ArchDiagram, files: ComponentFiles): string[] {
  const needed = new Set<string>();
  const shallowest = new Map<string, number>();
  const parsed = new Map<string, ReturnType<typeof readAst>>();
  const visit = (current: ArchDiagram, depth: number) => {
    for (const path of diagramRefsOf(current)) {
      if (
        depth >= MAX_COMPONENT_DEPTH ||
        (shallowest.get(path) ?? Infinity) <= depth
      )
        continue;
      // A shared dependency only needs another visit when a shorter route reveals more levels.
      // This also terminates cycles without enumerating every route through a shared graph.
      shallowest.set(path, depth);
      if (!files.has(path)) {
        needed.add(path);
        continue;
      }
      const file = files.get(path);
      if (!file || "error" in file) continue;
      let child = parsed.get(path);
      if (!child) {
        child = readAst(file.text);
        parsed.set(path, child);
      }
      if ("ast" in child) visit(child.ast, depth + 1);
    }
  };
  visit(ast, 0);
  return [...needed];
}

export async function loadComponentFiles(
  ast: ArchDiagram,
  loadFile: LoadFile,
  initial: ComponentFiles = new Map(),
): Promise<Map<string, ComponentFile>> {
  const files = new Map(initial);
  for (;;) {
    const paths = neededFiles(ast, files);
    if (!paths.length) return files;
    await Promise.all(
      paths.map(async (path) => {
        try {
          files.set(path, await loadFile(path));
        } catch (error) {
          files.set(path, {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }),
    );
  }
}

/**
 * DG-94 P4d: the subprocess steps of a process that ask to expand inline (`expand: true`), or
 * those that only open their reference.
 */
const subprocessRefs = (ast: ArchDiagram, expand: boolean): string[] =>
  (ast.process?.steps ?? []).flatMap((step) => {
    const file =
      (step.expand === true) === expand ? subprocessFileOf(step) : undefined;
    return file !== undefined ? [file] : [];
  });
/** The kind a document's expanding refs expand inline: a process's, else an architecture. */
const expansionKind = (ast: ArchDiagram): DiagramKind =>
  ast.process ? "process" : "architecture";
/**
 * The files an AST's nodes reference: the refs that may expand inline (same kind). DG-94 P4d: a
 * process subprocess's with `expand: true` too (an architecture file has no process steps, so
 * its list is unchanged).
 */
const nodeRefsOf = (ast: ArchDiagram) =>
  ast.process
    ? [...new Set(subprocessRefs(ast, true))]
    : diagramRefsOf({ nodes: ast.nodes });
/** DG-114: the `ws/` diagrams its drawn connections name: identity only, never followed. */
const protocolRefsOf = (ast: ArchDiagram): string[] =>
  protocolHolders(ast).flatMap((flow) => {
    const file = flow.protocolRef && refFileOf(flow.protocolRef);
    return file ? [file] : [];
  });
/**
 * The files its participants, regions and tiles reference: always navigation (drill-ins). DG-94
 * P4d: a process subprocess's without `expand` too.
 */
const navigationRefsOf = (ast: ArchDiagram) => [
  ...new Set([
    ...(ast.process
      ? [
          ...new Set([
            ...subprocessRefs(ast, false),
            // DG-115: a lane's `ws/` ref only opens its diagram.
            ...diagramRefsOf({
              nodes: [],
              process: { ...ast.process, steps: [] },
            }),
          ]),
        ]
      : diagramRefsOf({
          nodes: [],
          sequence: ast.sequence,
          marketecture: ast.marketecture,
          tree: ast.tree, // DG-96 T3: a tree node's drill-in
          erd: ast.erd, // DG-115: an ERD table's or view's drill-in
        })),
    ...protocolRefsOf(ast),
  ]),
];

/**
 * Every reference an AST reaches, resolved. DG-93 D4b, owner decision 2026-10-05: only a ref
 * that expands inline (an architecture node naming an architecture file) is followed with the
 * cycle and depth rules (`MAX_COMPONENT_DEPTH`), exactly as before. A ref that only navigates (a
 * participant's, region's or tile's, or a node's that names another kind) resolves its target's
 * identity one level deep (title, icon, description, kind) and walks none of the target's refs,
 * so navigation-only links may point both ways (A's node opens M, M's tiles open A).
 */
export function buildComponentTable(
  ast: ArchDiagram,
  files: ComponentFiles,
  sources: ResolverSources = {},
): ComponentTable {
  const table = new Map<string, ComponentEntry>();
  const parsed = new Map<string, ReturnType<typeof readAst>>();
  // Entries resolved for navigation only: their own refs were not followed, so the dotted
  // endpoint check below (which needs those children) does not apply to them.
  const navigationOnly = new Set<string>();
  /** `path` read on its own: its identity, without following its references. */
  const identity = (path: string): ComponentEntry | undefined => {
    if (!files.has(path)) return undefined;
    const file = files.get(path);
    if (!file) return { status: "missing", path };
    if ("error" in file) return { status: "invalid", path, reason: file.error };
    let checked = parsed.get(path);
    if (!checked) {
      checked = readAst(file.text, sources);
      parsed.set(path, checked);
    }
    if ("error" in checked)
      return { status: "invalid", path, reason: checked.error };
    const child = checked.ast;
    return {
      status: "ok",
      path,
      mtime: file.mtime,
      ast: child,
      title:
        child.title ??
        path
          .split("/")
          .at(-1)!
          .replace(/\.yaml$/, ""),
      icon: child.component?.icon,
      description: child.component?.description ?? child.description,
      count: elementCount(child),
      kind: diagramKind(child),
      lifecycle: child.component?.state,
    };
  };
  /** A drill-in: the target's identity, recorded unless an expansion already resolved it. */
  const navigate = (path: string): ComponentEntry | undefined => {
    const own = identity(path);
    if (own && !table.has(path)) {
      table.set(path, own);
      navigationOnly.add(path);
    }
    return own;
  };
  /**
   * A node's ref: another kind's document is a drill-in; an architecture one expands. DG-94 P4d:
   * `kind` is the referencing document's own kind, so a process subprocess with `expand: true`
   * expands another process and opens any other kind (an architecture host is unchanged).
   */
  const follow = (
    path: string,
    stack: readonly string[],
    kind: DiagramKind,
  ) => {
    const own = identity(path);
    return own?.status === "ok" && own.kind !== kind
      ? navigate(path)
      : visit(path, stack);
  };
  const visit = (
    path: string,
    stack: readonly string[],
  ): ComponentEntry | undefined => {
    if (stack.includes(path))
      return { status: "cycle", path, chain: [...stack, path] };
    if (stack.length >= MAX_COMPONENT_DEPTH)
      return { status: "too-deep", path, chain: [...stack, path] };
    let result = identity(path);
    if (!result) return undefined;
    if (result.status === "ok") {
      const own = result;
      // DG-116: an element that asks to expand follows its reference whatever the kind, so a
      // loop or a chain made of expansions across kinds is bounded as one of a single kind.
      const frames = frameRefsOf(own.ast);
      for (const dependency of [
        ...frames.map((file) => () => visit(file, [...stack, path])),
        ...nodeRefsOf(own.ast)
          .filter((file) => !frames.includes(file))
          .map(
            (file) => () =>
              follow(file, [...stack, path], expansionKind(own.ast)),
          ),
      ]) {
        const nested = dependency();
        if (nested?.status === "cycle" || nested?.status === "too-deep") {
          if (result.status === "ok") result = { ...nested, path };
        }
      }
      // DG-94 P4d: an expanded process draws its own drill-in subprocesses, so their targets
      // resolve one level deep as the root's do (an architecture child has none: unchanged).
      for (const dependency of navigationRefsOf(own.ast)) navigate(dependency);
    }
    // Depth is contextual: a shallow valid visit must not inherit a deeper route's failure.
    if (result.status !== "too-deep" || !table.has(path)) {
      table.set(path, result);
      navigationOnly.delete(path);
    }
    return result;
  };
  const rootFrames = frameRefsOf(ast, sources.expand); // DG-116
  for (const path of rootFrames) visit(path, []);
  for (const path of nodeRefsOf(ast))
    if (!rootFrames.includes(path)) follow(path, [], expansionKind(ast));
  for (const path of navigationRefsOf(ast)) navigate(path);
  // Dotted endpoints can only be checked once every reachable child has a table entry.
  // Broken descendants stay local; malformed endpoints in this file make this file invalid.
  for (const [path, entry] of table) {
    if (entry.status !== "ok" || navigationOnly.has(path)) continue;
    const error = validateArch(
      entry.ast,
      sources.iconNames ?? new Set(),
      table,
    ).find((i) => i.severity === "error" && !i.code.startsWith("ref-"));
    if (error)
      table.set(path, { status: "invalid", path, reason: error.message });
  }
  // DG-114: an expanded child's connections carry their diagrams' identity before expansion
  // copies them into the host. Navigation-only entries are never drawn, so they stay as read.
  for (const [path, entry] of table)
    if (entry.status === "ok" && !navigationOnly.has(path))
      table.set(path, {
        ...entry,
        ast: resolveProtocolComponents(entry.ast, table),
      });
  return table;
}
