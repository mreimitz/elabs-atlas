/**
 * DG-96 — cross-reference checks of a tree file, and the one resolver of its references.
 * `resolveTree` decides which nodes, parent-child links and cross links are drawn, and where each
 * drawn node sits in the hierarchy; `validateArch` reports its issues and `compileTree` reads its
 * result, so the validator and the compiler can never disagree. Structural checks (the nesting
 * walk and its depth bound, the cross-link sugar, derived ids) are `normalize-tree.ts`'s. Pure and
 * React-free; every walk is a loop over the flat preorder, never a recursion.
 */
import { TREE_LINK_PREFIX } from "../flow-spec/tree";
import { ID_RE } from "./ids";
import { issue, type ArchIssue } from "./issues";
import { uniqueId } from "./kind-shared";
import { nearestName } from "./nearest-name";
import { joinPath } from "./source-map";
import {
  MAX_TREE_DEPTH,
  type ArchDiagram,
  type TreeCrossSpec,
  type TreeNodeSpec,
  type TreeSpec,
} from "./types";

/** A node that is drawn, with its place in the hierarchy. */
export interface ResolvedTreeNode {
  spec: TreeNodeSpec;
  /** The parent node id; absent on a root. */
  parent?: string;
  /** 0 on a root, the parent's depth + 1 otherwise. */
  depth: number;
  /** Dense 0-based position among the parent's drawn children (among the roots for a root). */
  sibling: number;
  /** How many drawn children it has. */
  childCount: number;
  /** Dense 0-based position among the drawn nodes, in preorder. */
  order: number;
}

/** The link that joins a drawn non-root node to its parent (implied by the nesting). */
export interface ResolvedTreeLink {
  /** Optional plain-text incoming connection label authored on the child. */
  label?: string;
  /**
   * `link:<parent>-><child>`, with `#2`, `#3` added should that be taken by another id (only an
   * authored id already reported bad-id can contain ":"), so no two scene ids are equal.
   */
  id: string;
  parent: string;
  child: string;
  /** The child's path: the nesting that implies the link. */
  path: string;
  /** Dense 0-based position among the links, in the preorder of the child. */
  order: number;
}

/** A cross link that is drawn: both ends are drawn nodes, and they differ. */
export interface ResolvedTreeCross {
  spec: TreeCrossSpec;
  /** Dense 0-based position among the drawn cross links, in authored order. */
  order: number;
}

export interface ResolvedTree {
  /** Drawn nodes in preorder. */
  nodes: ResolvedTreeNode[];
  /** Drawn root ids in authored order. */
  roots: string[];
  links: ResolvedTreeLink[];
  cross: ResolvedTreeCross[];
  /**
   * Node ids the file writes that no drawn node has (inside a subtree dropped for a repeated id or
   * nested past `MAX_TREE_DEPTH`). A cross end, note, callout or story target naming one is left
   * out without a report: the cause was reported once already.
   */
  hiddenNodes: ReadonlySet<string>;
  /**
   * Cross-link ids the file writes that are not drawn (and that nothing drawn has). A story target
   * naming one is quiet; a note or callout never names a cross link, so it is still reported.
   */
  hiddenCross: ReadonlySet<string>;
  issues: ArchIssue[];
}

const duplicate = (path: string, id: string) =>
  issue(
    "duplicate-id",
    joinPath(path, "id"),
    `The id "${id}" is used twice; ids must be unique.`,
  );

/**
 * Places a tree's nodes one at a time, in preorder: the one rule for which nodes are drawn. It
 * returns what `TreeNodeSpec.hidden` holds: absent when the node is drawn, `nested` when its parent
 * is not drawn or it is nested past `MAX_TREE_DEPTH` (normalize reports that `children`), and
 * `duplicate` when an earlier drawn node has its authored id (resolveTree reports that, once). A
 * derived id never equals another id (deriveIds), so only authored ids are compared, which lets
 * normalize place each node as it reads it, before the ids are derived. No recursion.
 */
export function treePlacer(): (
  spec: Pick<TreeNodeSpec, "id" | "idWritten" | "parent">,
) => TreeNodeSpec["hidden"] {
  const drawn: boolean[] = [];
  const depth: number[] = [];
  const seen = new Set<string>();
  return ({ id, idWritten, parent }) => {
    const index = drawn.length;
    depth[index] = parent === undefined ? 0 : (depth[parent] ?? 0) + 1;
    drawn[index] = false;
    if (parent !== undefined && !drawn[parent]) return "nested";
    if (depth[index]! >= MAX_TREE_DEPTH) return "nested";
    if (idWritten) {
      if (seen.has(id)) return "duplicate";
      seen.add(id);
    }
    drawn[index] = true;
    return undefined;
  };
}

/** A node with a derived id, and where the id came from (`idFrom`, recorded by normalize). */
function derivedFrom(node: TreeNodeSpec): string {
  const name = (title: string | undefined) =>
    title ? `node "${title}"` : "an untitled node";
  if (node.idFrom === "ref")
    return `${name(node.title || node.id)} (made from its ref)`;
  if (node.idFrom === "title")
    return `${name(node.title)} (made from its title)`;
  // The fallback id: neither the ref nor the title has a letter or digit to make one from.
  return node.title ? `${name(node.title)} (given to it)` : name(undefined);
}

export function resolveTree(tree: TreeSpec): ResolvedTree {
  const issues: ArchIssue[] = [];
  // Nodes, in preorder. A derived id never clashes (it avoids every authored node id); two
  // authored ids can, and the later node is not drawn, with everything below it (as a
  // marketecture region with a repeated id). Nothing inside a dropped subtree is reported again.
  // DG-98: one placer pass decides what is drawn, the rule normalize applied (depth bound
  // included), so a tree built by hand is held to it too, whatever its `hidden` says; an id drawn
  // already, of any origin, is dropped as well.
  const place = treePlacer();
  const dropped = new Set<number>();
  const drawn: (ResolvedTreeNode | undefined)[] = [];
  const byId = new Map<string, ResolvedTreeNode>();
  const nodes: ResolvedTreeNode[] = [];
  const roots: string[] = [];
  tree.nodes.forEach((spec, index) => {
    const placed = place(spec);
    const parent = spec.parent !== undefined ? drawn[spec.parent] : undefined;
    if (placed === "duplicate" || (!placed && byId.has(spec.id))) {
      issues.push(duplicate(spec.path, spec.id));
      dropped.add(index);
      return;
    }
    if (placed || (spec.parent !== undefined && parent === undefined)) {
      dropped.add(index);
      return;
    }
    const node: ResolvedTreeNode = {
      spec,
      ...(parent !== undefined && { parent: parent.spec.id }),
      depth: parent !== undefined ? parent.depth + 1 : 0,
      sibling: parent !== undefined ? parent.childCount : roots.length,
      childCount: 0,
      order: nodes.length,
    };
    if (parent !== undefined) parent.childCount += 1;
    else roots.push(spec.id);
    drawn[index] = node;
    byId.set(spec.id, node);
    nodes.push(node);
  });
  const nodeIds = nodes.map((n) => n.spec.id);
  const hiddenNodes = new Set(
    tree.nodes
      .filter((spec, index) => dropped.has(index) && !byId.has(spec.id))
      .map((spec) => spec.id),
  );

  // Cross links join two different drawn nodes; they never change the hierarchy. One issue per
  // mistake: an end that is not an id was normalize's bad-id and is not looked up; a self link is
  // reported as such, whatever its end names; an end inside a dropped subtree is quiet.
  const cross: ResolvedTreeCross[] = [];
  const crossIds = new Set<string>();
  /** The first drawn link of each from, to and label, by how its author wrote it. */
  const drawnLinks = new Map<string, string>();
  tree.cross.forEach((link) => {
    // Only drawn nodes hold ids: a node inside a dropped subtree reserves none.
    const node = link.idWritten ? byId.get(link.id)?.spec : undefined;
    if (node && !node.idWritten) {
      // Node ids never depend on link ids, so a derived node id can take this one: say whose.
      issues.push(
        issue(
          "duplicate-id",
          joinPath(link.path, "id"),
          `The id "${link.id}" is already the id of ${derivedFrom(node)}; give this link another id.`,
        ),
      );
      return;
    }
    if (link.idWritten && (node || crossIds.has(link.id))) {
      issues.push(duplicate(link.path, link.id));
      return;
    }
    crossIds.add(link.id);
    if (!ID_RE.test(link.from) || !ID_RE.test(link.to)) return;
    if (link.from === link.to) {
      issues.push(
        issue(
          "bad-cross",
          joinPath(link.path, "to"),
          `"${link.from} -> ${link.to}" links a node to itself; a cross link joins two different nodes.`,
        ),
      );
      return;
    }
    let ok = true;
    for (const end of ["from", "to"] as const) {
      const id = link[end];
      if (byId.has(id)) continue;
      ok = false;
      if (hiddenNodes.has(id)) continue;
      const near = nearestName(id, nodeIds);
      issues.push({
        ...issue(
          "unknown-endpoint",
          joinPath(link.path, end),
          `No node has the id "${id}".${near ? ` Did you mean "${near}"?` : ""}`,
        ),
        ...(near ? { suggestion: near } : {}),
      });
    }
    if (!ok) return;
    const from = byId.get(link.from)!;
    const to = byId.get(link.to)!;
    // The same link twice (same ends and the same label, or both without one) is a warning on the
    // repeat. Another label, or the reverse direction, may mean another thing.
    // An empty label draws no label, as none does.
    const same = JSON.stringify([link.from, link.to, link.label || null]);
    const first = drawnLinks.get(same);
    if (first !== undefined)
      issues.push(
        issue(
          "redundant-cross",
          link.path,
          `This cross link repeats ${first}, so the same line is drawn twice; remove one, or give it other ends or another label.`,
        ),
      );
    else
      drawnLinks.set(
        same,
        link.idWritten
          ? `the cross link "${link.id}"`
          : `"${link.from} -> ${link.to}${link.label ? `: ${link.label}` : ""}"`,
      );
    if (
      first === undefined &&
      (from.parent === to.spec.id || to.parent === from.spec.id)
    ) {
      const [parent, child] =
        to.parent === from.spec.id ? [from, to] : [to, from];
      issues.push(
        issue(
          "redundant-cross",
          link.path,
          `"${child.spec.id}" is already a child of "${parent.spec.id}", so this cross link draws a second line between them; remove it, or link other nodes.`,
        ),
      );
    }
    cross.push({ spec: link, order: cross.length });
  });

  // A cross link that is written but not drawn (and whose id nothing drawn has) is quiet as a
  // story target too: its own mistake was reported, or it pointed into a dropped subtree.
  const drawnCross = new Set(cross.map((c) => c.spec.id));
  const hiddenCross = new Set(
    tree.cross
      .filter((link) => !drawnCross.has(link.id) && !byId.has(link.id))
      .map((link) => link.id),
  );

  // Link ids step around every drawn id, so no two scene ids are ever equal.
  const taken = new Set([...nodeIds, ...cross.map((c) => c.spec.id)]);
  const links: ResolvedTreeLink[] = [];
  for (const node of nodes) {
    if (node.parent === undefined) continue;
    links.push({
      id: uniqueId(
        `${TREE_LINK_PREFIX}${node.parent}->${node.spec.id}`,
        taken,
        "#",
      ),
      parent: node.parent,
      child: node.spec.id,
      ...(node.spec.linkLabel !== undefined && { label: node.spec.linkLabel }),
      path: node.spec.path,
      order: links.length,
    });
  }

  return { nodes, roots, links, cross, hiddenNodes, hiddenCross, issues };
}

/** Icons, notes and story targets of a tree AST, plus `resolveTree`. */
export function validateTree(
  ast: ArchDiagram,
  tree: TreeSpec,
  iconNames: ReadonlySet<string>,
): ArchIssue[] {
  const resolved = resolveTree(tree);
  const out: ArchIssue[] = [...resolved.issues];

  // Authored icons (a catalog ref's icon is the catalog's own and is not checked here).
  for (const { spec } of resolved.nodes) {
    if (spec.icon === undefined || iconNames.has(spec.icon)) continue;
    if (spec.unwritten?.includes("icon")) continue;
    const suggestion = nearestName(spec.icon, iconNames);
    out.push({
      ...issue(
        "unknown-icon",
        joinPath(spec.path, "icon"),
        `No icon named "${spec.icon}"; the node is drawn without it.` +
          (suggestion ? ` Did you mean "${suggestion}"?` : ""),
      ),
      ...(suggestion ? { suggestion } : {}),
    });
  }

  // Notes and callouts attach to a node; a story names nodes and cross links.
  const attachable = new Set(resolved.nodes.map((n) => n.spec.id));
  const targets = new Set([
    ...attachable,
    ...resolved.cross.map((c) => c.spec.id),
  ]);
  // A node inside a dropped subtree was reported once already, as was a cross link left out; a
  // note or callout attaches to nodes only, so a cross-link id there is still its own mistake.
  const quiet = resolved.hiddenNodes;
  const quietTarget = (id: string) =>
    quiet.has(id) || resolved.hiddenCross.has(id);
  ast.notes.forEach((note) => {
    if (!attachable.has(note.at) && !quiet.has(note.at))
      out.push(
        issue(
          "unknown-note-target",
          joinPath(note.path, "at"),
          `No node has the id "${note.at}".`,
        ),
      );
  });
  for (const step of ast.story?.steps ?? []) {
    step.targets.forEach((target, j) => {
      if (!targets.has(target) && !quietTarget(target))
        out.push(
          issue(
            "unknown-story-target",
            `${joinPath(step.path, "targets")}[${j}]`,
            `No node or cross link has the id "${target}"; a tree story targets their ids.`,
          ),
        );
    });
    for (const callout of step.callouts)
      if (!attachable.has(callout.at) && !quiet.has(callout.at))
        out.push(
          issue(
            "unknown-story-target",
            joinPath(callout.path, "at"),
            `No node has the id "${callout.at}".`,
          ),
        );
  }
  return out;
}
