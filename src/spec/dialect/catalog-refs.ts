/**
 * DG-26 — catalog references (CURRENT.md:37): `ref: catalog/<pack>/<entry>` supplies what the
 * node does not write. Pure and React-free: the browser passes the bundled or live catalog
 * (src/catalog/catalog-bundle.ts), the MCP passes readAll's entries (server/catalog-fs.mjs).
 */
import { catalogEntryNames } from "../../../server/catalog-hierarchy.mjs";
import { catalogNameOf, treeProtocolCrosses } from "./ids";
import { issue, type ArchIssue } from "./issues";
import { nearestName } from "./nearest-name";
import { joinPath } from "./source-map";
import {
  CAPTIONED_TILE_SIZES,
  type ArchDiagram,
  type ArchNodeSpec,
  type ArchNodeType,
  type MkChildSpec,
  type NodeArtifact,
  type MkRegionSpec,
  type ParticipantType,
  type ProcLaneSpec,
  type ProcStepSpec,
  type TreeNodeSpec,
} from "./types";

/** The fields of a CatalogEntry this reads; readAll's entries and src/catalog's CatalogEntry both fit. */
export interface CatalogRefEntry {
  name: string;
  legacyName?: string;
  aliases?: readonly string[];
  vendor: string;
  label: string;
  icon: string;
  kind?: ArchNodeType;
  layoutRole?: import("./types").LayoutRole;
  capability?: string;
  tags?: readonly string[];
  description?: string;
  docs?: string;
  documentation?: string;
  usableIn?: readonly import("./types").DiagramKind[];
  docsUnverified?: boolean;
  part?: {
    subtitle?: string;
    badges?: readonly string[];
    artifacts?: readonly NodeArtifact[];
    replicas?: number;
  };
  /** DG-93: marketecture tile copy, the short label a tile shows and the sentence a card shows. */
  tile?: { short: string; caption?: string };
}
export type CatalogLookup = ReadonlyMap<string, CatalogRefEntry>;
/** Generic glyphs: icons, never catalog items (catalog-service.ts LUCIDE_VENDOR; Ruling 7). */
export const GLYPH_VENDOR = "lucide";

/** name → entry, without the glyphs (a `ref:` never names one, Ruling 7). */
export function catalogLookupOf(
  entries: Iterable<CatalogRefEntry>,
): CatalogLookup {
  const map = new Map<string, CatalogRefEntry>();
  const all = [...entries];
  for (const entry of all) {
    if (entry.vendor === GLYPH_VENDOR) continue;
    map.set(entry.name, entry);
    if (entry.legacyName) map.set(entry.legacyName, entry);
  }
  for (const entry of all) {
    if (entry.vendor === GLYPH_VENDOR) continue;
    for (const name of catalogEntryNames(entry)) {
      if (!map.has(name)) map.set(name, entry);
    }
  }
  return map;
}

export interface Supplied {
  layoutRole?: import("./types").LayoutRole;
  title: string;
  subtitle?: string;
  icon: string;
  type?: ArchNodeType;
  badges?: readonly string[];
  /** DG-240: a part's default deployment facts. */
  artifacts?: readonly NodeArtifact[];
  replicas?: number;
  description?: string;
  docs?: string;
  docsUnverified?: boolean;
}
/**
 * What an entry supplies (the precedence table in "Design"): title = the entry's `label`
 * (already the part's name-or-slug, or the vendor name-or-index-label, from the merge);
 * subtitle, badges, artifacts and replicas = the part's own; icon = the entry's own; type, description and docs =
 * the entry's, else, for a part with none of its own, its icon entry's. DG-25 calls this for
 * description and docs.
 */
export function suppliedBy(
  entry: CatalogRefEntry,
  catalog: CatalogLookup,
): Supplied {
  const iconEntry = entry.part ? catalog.get(entry.icon) : undefined;
  return {
    layoutRole: entry.layoutRole ?? iconEntry?.layoutRole,
    title: entry.label,
    subtitle: entry.part?.subtitle,
    icon: entry.icon,
    type: entry.kind ?? iconEntry?.kind,
    badges: entry.part?.badges,
    artifacts: entry.part?.artifacts,
    replicas: entry.part?.replicas,
    description: entry.description ?? iconEntry?.description,
    docs: entry.docs ?? iconEntry?.docs,
    docsUnverified: entry.docsUnverified ?? iconEntry?.docsUnverified,
  };
}

export interface ResolvedCatalogRefs {
  ast: ArchDiagram;
  issues: ArchIssue[];
}

/** `ref-missing`'s message (and `suggestion`, when one applies) for a name the catalog lacks. */
function refMissing(
  name: string,
  catalog: CatalogLookup,
  iconNames: ReadonlySet<string>,
) {
  if (iconNames.has(name)) {
    return {
      message: `"${name}" is an icon with no catalog item; write "icon: ${name}" instead of the ref.`,
    };
  }
  const near = nearestName(name, catalog.keys());
  return {
    message: `No catalog item "${name}".${near ? ` Did you mean "catalog/${near}"?` : ""}`,
    suggestion: near ? `catalog/${near}` : undefined,
  };
}

/**
 * For each node with a valid catalog ref: when the catalog has the name, a new node object with
 * `catalogEntry` and each key in `unwritten` that the entry supplies (title, subtitle, icon,
 * type, badges, layoutRole, artifacts, replicas); otherwise `ref-missing` at `<path>.ref` and the node unchanged. An invalid ref
 * was reported as bad-ref (normalize) and is skipped. Never mutates `ast`.
 */
export function resolveCatalogRefs(
  ast: ArchDiagram,
  catalog: CatalogLookup,
  iconNames: ReadonlySet<string>,
): ResolvedCatalogRefs {
  const issues: ArchIssue[] = [];
  const nodes = ast.nodes.map((original) => {
    // Legacy icon aliases borrow only the picture, including a reference's explicit
    // icon override. A shipped icon always takes precedence over a catalog fallback.
    const alias =
      original.icon && !iconNames.has(original.icon)
        ? catalog.get(original.icon)
        : undefined;
    const node = alias
      ? { ...original, icon: alias.icon, catalogEntry: alias.name }
      : original;
    if (node.ref === undefined) return node;
    const name = catalogNameOf(node.ref);
    if (name === undefined) return node; // a diagram ref, or invalid (already bad-ref)
    const entry = catalog.get(name);
    if (!entry) {
      const problem = refMissing(name, catalog, iconNames);
      issues.push({
        ...issue("ref-missing", joinPath(node.path, "ref"), problem.message),
        ...(problem.suggestion ? { suggestion: problem.suggestion } : {}),
      });
      return node;
    }
    const supplied = suppliedBy(entry, catalog);
    // `key` ranges over SuppliedKey, so `supplied[key]` is always the field ArchNodeSpec
    // expects at that same key; the cast below only tells TS what the loop already ensures.
    const fill: Record<string, unknown> = {};
    for (const key of node.unwritten ?? []) {
      const value =
        key === "layoutRole" && node.supports?.length
          ? "support"
          : supplied[key];
      if (value !== undefined) fill[key] = value;
    }
    return {
      ...node,
      ...(fill as Partial<ArchNodeSpec>),
      catalogEntry: entry.name,
    };
  });
  const fillProtocol = <
    T extends { protocolRef?: string; protocol?: string; path: string },
  >(
    flow: T,
  ): T => {
    const name =
      flow.protocolRef === undefined
        ? undefined
        : catalogNameOf(flow.protocolRef);
    if (name === undefined) return flow; // normalization already reports malformed refs
    const entry = catalog.get(name);
    const path = joinPath(flow.path, "protocolRef");
    if (!entry) {
      const problem = iconNames.has(name)
        ? {
            message: `"${name}" is an icon, not a catalog item; protocolRef requires a catalog entry or a workspace diagram.`,
          }
        : refMissing(name, catalog, iconNames);
      issues.push({
        ...issue("ref-missing", path, problem.message),
        ...(problem.suggestion ? { suggestion: problem.suggestion } : {}),
      });
      return flow;
    }
    return {
      ...flow,
      protocol: flow.protocol ?? entry.label,
      protocolCatalog: entry,
    };
  };
  const flows = ast.flows.map(fillProtocol);
  // DG-92 — a sequence participant's catalog ref supplies its unwritten title and icon, and its
  // stereotype when the entry is an actor (actor) or a datastore (database). A diagram ref is
  // carried as written; its title and icon are not read yet.
  const sequence = ast.sequence && {
    ...ast.sequence,
    messages: ast.sequence.messages.map(fillProtocol),
    participants: ast.sequence.participants.map((p) => {
      const name = p.ref !== undefined ? catalogNameOf(p.ref) : undefined;
      if (name === undefined) return p;
      const entry = catalog.get(name);
      if (!entry) {
        const problem = refMissing(name, catalog, iconNames);
        issues.push({
          ...issue("ref-missing", joinPath(p.path, "ref"), problem.message),
          ...(problem.suggestion ? { suggestion: problem.suggestion } : {}),
        });
        return p;
      }
      const supplied = suppliedBy(entry, catalog);
      const stereotype: ParticipantType | undefined =
        supplied.type === "actor"
          ? "actor"
          : supplied.type === "datastore"
            ? "database"
            : undefined;
      const missing = new Set(p.unwritten);
      return {
        ...p,
        ...(missing.has("title") && { title: supplied.title }),
        ...(missing.has("icon") && supplied.icon && { icon: supplied.icon }),
        ...(missing.has("type") && stereotype && { type: stereotype }),
        catalogEntry: entry.name,
      };
    }),
  };
  // DG-93 — a marketecture region or tile's catalog ref supplies what it does not write: the
  // label (a region's title) is the entry's `tile.short`, else its label; the icon is the
  // entry's; a card or bullet tile's caption is the entry's `tile.caption`. A `ws/` ref is
  // carried as written for drill-ins (D4b) and supplies nothing yet.
  const fillChild = (child: MkChildSpec): MkChildSpec => {
    if (child.item === "region") {
      const filled = { ...child, children: child.children.map(fillChild) };
      const entry = lookup(child.ref, child.path);
      if (!entry) return filled;
      const missing = new Set(child.unwritten);
      return {
        ...filled,
        ...(missing.has("title") && {
          title: entry.tile?.short ?? entry.label,
        }),
        ...(missing.has("icon") && entry.icon && { icon: entry.icon }),
        catalogEntry: entry.name,
      };
    }
    if (child.item !== "tile") return child;
    const entry = lookup(child.ref, child.path);
    if (!entry) return child;
    const missing = new Set(child.unwritten);
    const caption = CAPTIONED_TILE_SIZES.includes(child.size)
      ? entry.tile?.caption
      : undefined;
    return {
      ...child,
      ...(missing.has("label") && { label: entry.tile?.short ?? entry.label }),
      ...(missing.has("caption") && caption !== undefined && { caption }),
      ...(missing.has("icon") && entry.icon && { icon: entry.icon }),
      catalogEntry: entry.name,
    };
  };
  const lookup = (ref: string | undefined, path: string) => {
    const name = ref !== undefined ? catalogNameOf(ref) : undefined;
    if (name === undefined) return undefined;
    const entry = catalog.get(name);
    if (!entry) {
      const problem = refMissing(name, catalog, iconNames);
      issues.push({
        ...issue("ref-missing", joinPath(path, "ref"), problem.message),
        ...(problem.suggestion ? { suggestion: problem.suggestion } : {}),
      });
    }
    return entry;
  };
  const marketecture = ast.marketecture && {
    ...ast.marketecture,
    arrows: ast.marketecture.arrows.map(fillProtocol),
    regions: ast.marketecture.regions.map(
      (region) => fillChild(region) as MkRegionSpec,
    ),
  };
  // DG-94 — a process lane's or step's catalog ref supplies its unwritten title (the entry's
  // label) and icon, by the same precedence as a node's SUPPLIED_KEYS. A subprocess's `ws/` ref
  // is carried as written for drill-in and inline expansion (P4d) and supplies nothing yet.
  // DG-96: a tree node takes the same fill.
  const fillProcess = <T extends ProcLaneSpec | ProcStepSpec | TreeNodeSpec>(
    item: T,
  ): T => {
    const entry = lookup(item.ref, item.path);
    if (!entry) return item;
    const missing = new Set(item.unwritten);
    return {
      ...item,
      ...(missing.has("title") && { title: entry.label }),
      ...(missing.has("icon") && entry.icon && { icon: entry.icon }),
      catalogEntry: entry.name,
    };
  };
  const process = ast.process && {
    ...ast.process,
    lanes: ast.process.lanes.map(fillProcess),
    steps: ast.process.steps.map((step) => fillProtocol(fillProcess(step))),
    next: ast.process.next.map(fillProtocol),
  };
  // DG-96 — a tree node's catalog ref supplies its unwritten title and icon, as for a process
  // step; a `ws/` ref is a drill-in, carried as written. Only drawn nodes are resolved: a node
  // inside a dropped subtree (`hidden`, decided by normalize) is reported for nothing else, as
  // the validator skips its icon.
  const protocolCrosses = new Set(treeProtocolCrosses(ast.tree));
  const tree = ast.tree && {
    ...ast.tree,
    cross: ast.tree.cross.map((link) =>
      protocolCrosses.has(link) ? fillProtocol(link) : link,
    ),
    nodes: ast.tree.nodes.map((node) =>
      node.hidden ? node : fillProtocol(fillProcess(node)),
    ),
  };
  // DG-174 — an illustration tile's catalog ref supplies its unwritten label (the entry's
  // `tile.short`, else its label, as a marketecture tile's) and icon. Only tiles take a ref.
  const illustration = ast.illustration && {
    ...ast.illustration,
    elements: ast.illustration.elements.map((element) => {
      const entry =
        element.type === "tile" ? lookup(element.ref, element.path) : undefined;
      if (!entry) return element;
      const missing = new Set(element.unwritten);
      return {
        ...element,
        ...(missing.has("label") && {
          label: entry.tile?.short ?? entry.label,
        }),
        ...(missing.has("icon") && entry.icon && { icon: entry.icon }),
        catalogEntry: entry.name,
      };
    }),
  };
  return {
    ast: {
      ...ast,
      nodes,
      flows,
      ...(sequence && { sequence }),
      ...(marketecture && { marketecture }),
      ...(process && { process }),
      ...(tree && { tree }),
      ...(illustration && { illustration }),
      ...(ast.erd && {
        erd: {
          ...ast.erd,
          // DG-115: a table's or view's catalog ref supplies its unwritten title and its card;
          // never a column, an icon or the id.
          entities: ast.erd.entities.map((entity) => {
            const entry = lookup(entity.ref, entity.path);
            if (!entry) return entity;
            return {
              ...entity,
              ...(entity.unwritten?.includes("title") && {
                title: entry.label,
              }),
              catalogEntry: entry.name,
            };
          }),
          relations: ast.erd.relations.map(fillProtocol),
        },
      }),
    },
    issues,
  };
}

/**
 * Custom nodes (no `ref:`) whose `icon:` names a catalog item: the MCP tools hint at the
 * reference (CURRENT.md:38, "the MCP tools must write reference-first nodes"). A glyph is not
 * a catalog item (Ruling 7; `catalog` already excludes them), so a glyph node gets no hint.
 * `ids`, when given, limits the hints to the nodes a call wrote. Never an issue: a custom node
 * stays valid, and a human author sees nothing.
 */
export function refHints(
  ast: ArchDiagram,
  catalog: CatalogLookup,
  ids?: ReadonlySet<string>,
): string[] {
  const hints: string[] = [];
  for (const node of ast.nodes) {
    if (node.ref !== undefined) continue;
    if (ids && !ids.has(node.id)) continue;
    if (typeof node.icon !== "string") continue;
    const entry = catalog.get(node.icon);
    if (!entry) continue;
    hints.push(
      `Node "${node.id}" uses the icon of the catalog item ${entry.name}. If the node is ` +
        `that item, write "ref: catalog/${entry.name}" instead of "icon: ${entry.icon}" ` +
        `(title, type, subtitle and badges then come from the catalog). Keep "icon:" when ` +
        `the node only borrows the picture.`,
    );
  }
  return hints;
}
