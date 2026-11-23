/** Id grammar and the flow arrow. React-free. */
import type {
  ArchDiagram,
  MkRegionSpec,
  MkTileSpec,
  ProcLaneSpec,
  ProcStepSpec,
  TreeNodeSpec,
  TreeSpec,
} from "./types";

/** An id: letter or _, then letters, digits, _ or -; never ends in -. */
export const ID_SOURCE = "[A-Za-z_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?";
export const ID_RE = new RegExp(`^${ID_SOURCE}$`);

/** A flow end: an id, or `<node>.<inner id>` through a node whose ref is a diagram (V4). No capture groups inside. */
export const END_SOURCE = `${ID_SOURCE}(?:\\.${ID_SOURCE})*`;
/** `a -> b`, `a <- b`, `a <-> b`; each end an id or a dotted end. Groups: 1 from, 2 arrow, 3 to. */
export const ARROW_PATTERN = `^\\s*(${END_SOURCE})\\s*(<->|->|<-)\\s*(${END_SOURCE})\\s*$`;
/** With the `d` flag, so match.indices gives each id's offset inside the text (for line/col). */
export const ARROW_RE = new RegExp(ARROW_PATTERN, "d");

// DG-92 — the sequence message sugar: `a -> b` (sync), `a ->> b` (async), `a --> b` (return).
// Ends are plain ids (a participant is never dotted). Groups: 1 from, 2 arrow, 3 to. An id never
// ends in "-", so `a-->b` reads as `a`, `-->`, `b`.
export const MESSAGE_ARROW_PATTERN = `^\\s*(${ID_SOURCE})\\s*(->>|-->|->)\\s*(${ID_SOURCE})\\s*$`;
export const MESSAGE_ARROW_RE = new RegExp(MESSAGE_ARROW_PATTERN, "d");
// end DG-92

/** `a -> b` between plain ids (never dotted). Groups: 1 from, 2 arrow, 3 to. */
const PLAIN_ARROW_PATTERN = `^\\s*(${ID_SOURCE})\\s*(->)\\s*(${ID_SOURCE})\\s*$`;

// DG-93 — the marketecture arrow sugar: `a -> b` between region or tile ids (never dotted);
// DG-417 (RS-36 contract A4) adds `a <-> b`, an arrowhead at each end. Groups: 1 from, 2 arrow,
// 3 to.
export const MK_ARROW_PATTERN = `^\\s*(${ID_SOURCE})\\s*(<->|->)\\s*(${ID_SOURCE})\\s*$`;
export const MK_ARROW_RE = new RegExp(MK_ARROW_PATTERN, "d");
// end DG-93

// DG-94 — the process next-edge sugar: `a -> b` between step ids (never dotted), the grammar
// the marketecture arrow had before DG-417. Groups: 1 from, 2 arrow, 3 to.
export const NEXT_ARROW_PATTERN = PLAIN_ARROW_PATTERN;
export const NEXT_ARROW_RE = new RegExp(NEXT_ARROW_PATTERN, "d");
// end DG-94

// DG-96 — the tree cross-link sugar: `a -> b` between node ids (never dotted), the grammar the
// marketecture arrow had before DG-417. Groups: 1 from, 2 arrow, 3 to.
export const CROSS_ARROW_PATTERN = PLAIN_ARROW_PATTERN;
export const CROSS_ARROW_RE = new RegExp(CROSS_ARROW_PATTERN, "d");
// end DG-96

// DG-95 — the ERD relation sugar: `a.x -> b.y`. Each end names an entity by id or, when no id
// matches, by name, optionally followed by "." and a column; normalize splits it at the longest
// known entity id or name (refine 1: names and columns may hold spaces). An end never holds ":"
// or ">", and never starts or ends with a space. Groups: 1 from, 2 arrow, 3 to.
export const ERD_END_SOURCE = "[^\\s:>](?:[^:>]*[^\\s:>])?";
export const ERD_RELATION_PATTERN = `^\\s*(${ERD_END_SOURCE})\\s*(->)\\s*(${ERD_END_SOURCE})\\s*$`;
export const ERD_RELATION_RE = new RegExp(ERD_RELATION_PATTERN, "d");
/** A string end in the map form (`from: order_lines.order_id`): an entity id or name, then "." and a column; split by normalize. */
export const ERD_END_PATTERN = "^\\S(?:.*\\S)?$";
// end DG-95

export const ARROW_DIRECTION = {
  "->": "forward",
  "<-": "back",
  "<->": "both",
} as const;

// DG-26 — `ref:` paths (maintainer ruling 2026-09-27: nodes are reference-first). The first
// segment names the form.
export const CATALOG_REF_ROOT = "catalog";
/** The literal root word for a diagram reference (maintainer decision: "ws", not "workspace"). */
export const WORKSPACE_REF_ROOT = "ws";
const NAME_SOURCE = "[a-z0-9][a-z0-9-]*"; // the catalog's own names (server/catalog-fs.mjs:40, the icon index)
/** `catalog/<pack>/<entry>`. */
export const CATALOG_REF_SOURCE = `${CATALOG_REF_ROOT}/${NAME_SOURCE}(?:/${NAME_SOURCE}){1,8}`;
/**
 * A path segment character: anything except "/" (the separator), "\" (the workspace tree
 * refuses it, and the server's `safe()` would otherwise silently fold it into "/"), and a
 * control character (review round 0 F5).
 */
const SEGMENT_CHAR = "[^/\\\\\\x00-\\x1f]";
/** `SEGMENT_CHAR` minus whitespace — a segment's own first and last character. */
const SEGMENT_EDGE = "[^/\\\\\\s\\x00-\\x1f]";
/**
 * A workspace path segment: what the workspace tree itself accepts (maintainer ruling
 * 2026-09-27: any character except "/" — spaces, capitals, dots and unicode are fine — except
 * no leading "_" (keeps `_trash` out), no leading "." (also excludes "." and ".." on their
 * own, which are never a segment), and no empty, whitespace-only, or leading/trailing-blank
 * segment (the tree trims a name on create; review round 0 F12). No length bound: a real file
 * or folder name may hold spaces, punctuation or unicode in the middle.
 */
export const SEGMENT_SOURCE = `(?!_)(?!\\.)${SEGMENT_EDGE}(?:${SEGMENT_CHAR}*${SEGMENT_EDGE})?`;
/** `^SEGMENT_SOURCE$` — tests a single already-split segment (normalize.ts `badRef`). */
export const SEGMENT_RE = new RegExp(`^${SEGMENT_SOURCE}$`);
/**
 * `ws/<folder>/…/<file name>`: the last segment is the file name. A trailing ".yaml"/".yml"
 * (any case) is legal there — the natural way to copy a real file name — and is stripped in
 * `refFileOf` before ".yaml" is appended back, so it never doubles up.
 */
export const DIAGRAM_REF_SOURCE = `${WORKSPACE_REF_ROOT}(?:/${SEGMENT_SOURCE})+`;
export const REF_RE = new RegExp(
  `^(?:${CATALOG_REF_SOURCE}|${DIAGRAM_REF_SOURCE})$`,
);
const CATALOG_REF_RE = new RegExp(`^${CATALOG_REF_SOURCE}$`);
const DIAGRAM_REF_RE = new RegExp(`^${DIAGRAM_REF_SOURCE}$`);
/** A trailing ".yaml"/".yml" (any case) on the last segment. */
const TRAILING_YAML_RE = /\.ya?ml$/i;
export type RefForm = "catalog" | "diagram";
/** The form a ref claims by its first segment, valid or not; undefined without a known root. */
export function refForm(ref: string): RefForm | undefined {
  if (ref.startsWith(`${CATALOG_REF_ROOT}/`)) return "catalog";
  if (ref === WORKSPACE_REF_ROOT || ref.startsWith(`${WORKSPACE_REF_ROOT}/`))
    return "diagram";
  return undefined;
}
/** `catalog/aws/glue` → `aws/glue` (the CatalogEntry name); undefined unless a valid catalog ref. */
export const catalogNameOf = (ref: string): string | undefined =>
  CATALOG_REF_RE.test(ref) ? ref.slice(CATALOG_REF_ROOT.length + 1) : undefined;
/**
 * `ws/components/x` → `components/x.yaml`, the workspace file; `ws/components/x.yaml` (or
 * `.yml`, any case) resolves the same way — the trailing extension is stripped, not doubled.
 * Undefined unless a valid diagram ref.
 */
export const refFileOf = (ref: string): string | undefined =>
  DIAGRAM_REF_RE.test(ref)
    ? `${ref.slice(WORKSPACE_REF_ROOT.length + 1).replace(TRAILING_YAML_RE, "")}.yaml`
    : undefined;
/**
 * DG-94 P4d: the workspace file a process subprocess step opens or expands (`ref: ws/…`), else
 * undefined (another step type, a catalog ref, no ref). The one test behind the resolver, the
 * validator, the expansion and the publisher.
 */
export const subprocessFileOf = (step: {
  type: string;
  ref?: string;
}): string | undefined =>
  step.type === "subprocess" && step.ref !== undefined
    ? refFileOf(step.ref)
    : undefined;
/** The id before the first dot: `tenant.qca` → `tenant`. */
export const endHead = (end: string): string => end.split(".", 1)[0] ?? end;
/** The part after the first dot, or undefined. */
export const endInner = (end: string): string | undefined => {
  const dot = end.indexOf(".");
  return dot === -1 ? undefined : end.slice(dot + 1);
};
/**
 * The workspace files an AST references, first use, no duplicates (DG-23's tree check, the
 * resolver). DG-93 D4b: a sequence participant's and a marketecture region's or tile's `ws/` ref
 * too (drill-in references, docs/dialect-v2.md section 8.10); DG-96 T3: a tree node's; an
 * architecture file has none of them, so its list is unchanged.
 */
export function diagramRefsOf(
  ast: Pick<ArchDiagram, "nodes"> &
    Partial<
      Pick<
        ArchDiagram,
        "sequence" | "marketecture" | "process" | "tree" | "flows" | "erd"
      >
    >,
): string[] {
  const files = drillRefHolders(ast).flatMap((n) => {
    const file = n.ref !== undefined ? refFileOf(n.ref) : undefined;
    return file !== undefined ? [file] : [];
  });
  for (const flow of protocolHolders(ast)) {
    const file = flow.protocolRef && refFileOf(flow.protocolRef);
    if (file) files.push(file);
  }
  return [...new Set(files)];
}
/**
 * Every element that may carry a `ref`, in document order: nodes, participants, regions and
 * tiles; DG-94 P4d: process steps (normalize keeps a `ws/` ref only on a subprocess, so the
 * others add catalog refs, which `diagramRefsOf` skips); DG-115: process lanes and ERD tables
 * and views (a `ws/` ref there is a drill-in, navigation only).
 */
export function drillRefHolders(
  ast: Pick<ArchDiagram, "nodes"> &
    Partial<
      Pick<
        ArchDiagram,
        "sequence" | "marketecture" | "process" | "tree" | "erd"
      >
    >,
): readonly { id: string; path: string; ref?: string }[] {
  return [
    ...ast.nodes,
    ...(ast.sequence?.participants ?? []),
    ...marketectureItems(ast.marketecture?.regions ?? []),
    ...(ast.process?.lanes ?? []),
    ...(ast.process?.steps ?? []),
    ...(ast.erd?.entities ?? []),
    // DG-96 T3: a drawn tree node's `ws/` ref is a drill-in (navigation only); a node the tree
    // does not draw (a repeated id, past the depth cap) is never checked, so it is left out.
    ...(ast.tree?.nodes ?? []).filter((node) => node.hidden === undefined),
  ];
}
/**
 * DG-116: every element that may draw a referenced diagram in place (`expand`): the
 * `drillRefHolders` except process lanes (a lane's `ws/` ref only opens its diagram).
 */
export function frameHolders(
  ast: Pick<ArchDiagram, "nodes"> &
    Partial<
      Pick<
        ArchDiagram,
        "sequence" | "marketecture" | "process" | "tree" | "erd"
      >
    >,
): readonly { id: string; path: string; ref?: string; expand?: boolean }[] {
  return drillRefHolders({
    ...ast,
    ...(ast.process && { process: { ...ast.process, lanes: [] } }),
  });
}
/**
 * DG-116: the `ws/` files of the elements that ask to expand (`expand: true`, or an id in the
 * read-only `expand` override), whatever the referenced kind. These take part in the bounded
 * reference walk (depth, cycles); a drill-in does not.
 */
export function frameRefsOf(
  ast: Pick<ArchDiagram, "nodes"> &
    Partial<
      Pick<
        ArchDiagram,
        "sequence" | "marketecture" | "process" | "tree" | "erd"
      >
    >,
  expand?: ReadonlySet<string>,
): string[] {
  const files = frameHolders(ast).flatMap((holder) => {
    if (holder.expand !== true && !expand?.has(holder.id)) return [];
    const file = holder.ref !== undefined ? refFileOf(holder.ref) : undefined;
    return file !== undefined ? [file] : [];
  });
  return [...new Set(files)];
}
/** IDs occurring only in omitted tree subtrees; a drawn duplicate keeps its normal identity. */
export function hiddenTreeNodeIds(
  nodes: readonly TreeNodeSpec[],
): ReadonlySet<string> {
  const drawn = new Set(
    nodes.filter((node) => !node.hidden).map((node) => node.id),
  );
  return new Set(
    nodes
      .filter((node) => node.hidden && !drawn.has(node.id))
      .map((node) => node.id),
  );
}

/** Protocol references on links to omitted subtrees cannot affect rendering or dependencies. */
export function treeProtocolCrosses(
  tree: TreeSpec | undefined,
): readonly import("./types").TreeCrossSpec[] {
  if (!tree) return [];
  const hidden = hiddenTreeNodeIds(tree.nodes);
  return tree.cross.filter(
    (link) => !hidden.has(link.from) && !hidden.has(link.to),
  );
}

/** Drawn connections that can carry protocol identity in every diagram kind. */
export function protocolHolders(
  ast: Partial<
    Pick<
      ArchDiagram,
      "flows" | "sequence" | "marketecture" | "process" | "tree" | "erd"
    >
  >,
): readonly (import("./protocol").ProtocolFields & { path: string })[] {
  return [
    ...(ast.flows ?? []),
    ...(ast.sequence?.messages ?? []),
    ...(ast.marketecture?.arrows ?? []),
    ...(ast.process?.next ?? []),
    ...(ast.process?.steps ?? []).filter((step) => step.type === "annotation"),
    ...(ast.tree?.nodes ?? []).filter(
      (node) => node.parent !== undefined && !node.hidden,
    ),
    ...treeProtocolCrosses(ast.tree),
    ...(ast.erd?.relations ?? []),
  ];
}

/**
 * The catalog names an AST references (DG-92: sequence participants too; DG-93: marketecture
 * regions and tiles; DG-94: process lanes and steps; DG-96: tree nodes), first use, no
 * duplicates.
 */
export function catalogRefsOf(
  ast: Pick<ArchDiagram, "nodes"> &
    Partial<
      Pick<
        ArchDiagram,
        | "sequence"
        | "marketecture"
        | "process"
        | "tree"
        | "flows"
        | "erd"
        | "component"
        | "illustration"
      >
    >,
): string[] {
  const names = [
    ...ast.nodes,
    ...(ast.sequence?.participants ?? []),
    ...marketectureItems(ast.marketecture?.regions ?? []),
    ...processItems(ast.process),
    // DG-96: a tree node's `ws/` ref is a drill-in, listed by `diagramRefsOf` (DG-96 T3).
    ...(ast.tree?.nodes ?? []),
    // DG-174: an illustration tile's catalog ref.
    ...(ast.illustration?.elements ?? []),
    // DG-115: an ERD table's or view's.
    ...(ast.erd?.entities ?? []),
  ].flatMap((n) => {
    const ref = "ref" in n ? n.ref : undefined;
    const name = ref !== undefined ? catalogNameOf(ref) : undefined;
    return name !== undefined ? [name] : [];
  });
  const appearance =
    ast.component?.catalog && catalogNameOf(ast.component.catalog);
  if (appearance) names.push(appearance);
  for (const flow of protocolHolders(ast)) {
    const name =
      flow.protocolRef === undefined
        ? undefined
        : catalogNameOf(flow.protocolRef);
    if (name !== undefined) names.push(name);
  }
  return [...new Set(names)];
}

/** DG-93: every region and tile of a marketecture, depth-first in document order. */
export function marketectureItems(
  regions: readonly MkRegionSpec[],
): (MkRegionSpec | MkTileSpec)[] {
  const out: (MkRegionSpec | MkTileSpec)[] = [];
  const visit = (region: MkRegionSpec) => {
    out.push(region);
    for (const child of region.children)
      if (child.item === "region") visit(child);
      else if (child.item === "tile") out.push(child);
  };
  regions.forEach(visit);
  return out;
}

/**
 * DG-94: every lane and step of a process, lanes first, in document order. DG-94 P4d: a
 * subprocess's `ws/` ref is a drill-in or an inline expansion, listed by `diagramRefsOf`.
 */
export function processItems(
  process: ArchDiagram["process"],
): (ProcLaneSpec | ProcStepSpec)[] {
  return process ? [...process.lanes, ...process.steps] : [];
}
// end DG-26
