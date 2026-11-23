/**
 * DG-96 — the tree vocabulary of a `diagram: "2"`, `kind: tree` file → `TreeSpec`. Structural
 * checks, the nesting walk, the cross-link sugar and id derivation; cross-references (duplicate
 * ids, cross-link ends, self links, links that repeat the hierarchy, story and note targets) are
 * `validate-tree.ts`'s. Called by `normalizeArch` with its own `check`, so issues and bad-key
 * handling are exactly the architecture vocabulary's; the record readers, the edge sugar and the
 * id loop are the ones the other kinds use (kind-shared.ts). React-free.
 *
 * The nesting is walked with an explicit stack, never by recursion, into a flat preorder that
 * every reader walks as a list, so no file can drive a deep call stack. Each node is placed as it
 * is read (validate-tree.ts `treePlacer`, the one rule for what is drawn) and carries the result
 * (`hidden`). Past `MAX_TREE_DEPTH` levels the nodes are reported once (`bad-node` on the
 * `children` that go deeper) and left undrawn.
 */
import { CROSS_DEF, TREE_NODE_DEF } from "./definitions";
import { CROSS_ARROW_RE } from "./ids";
import { issue } from "./issues";
import {
  checkEdge,
  checkId,
  deriveEdgeIds,
  deriveIds,
  isRecord,
  pick,
  readProtocol,
  readRef,
  readSugarList,
  refTail,
  slugBase,
  textAsWritten,
  written,
  type KindContext,
  type Rec,
  readExpand,
} from "./kind-shared";
import { nearestName } from "./nearest-name";
import { indexPath, joinPath } from "./source-map";
import { treePlacer } from "./validate-tree";
import {
  DEFAULT_TREE_VARIANT,
  DIRECTIONS,
  MAX_TREE_DEPTH,
  TREE_VARIANTS,
  type TreeCrossSpec,
  type TreeNodeSpec,
  type TreeNodeDetail,
  type TreeSpec,
  type TreeVariant,
} from "./types";

/** `normalizeArch`'s checker context (kind-shared.ts). */
export type TreeContext = KindContext;

// The label form is shown unquoted: `- "a -> b: label"` is one YAML string (kind-shared.ts says so).
const CROSS_SUGAR_HINT =
  'write "a -> b" between node ids, with an optional label after a colon (a -> b: label, unquoted); ids use letters, digits, "_" and "-"';

/** One list of node entries still to read: the root `nodes` or a node's `children`. */
interface Frame {
  items: readonly unknown[];
  /** The list's own path (`nodes`, `nodes[0].children`). */
  base: string;
  /** The index in `nodes` of the node that holds the list; absent for the root list. */
  parent?: number;
  /** The level of the list's entries: 1 for the root list. */
  level: number;
  next: number;
  /**
   * Its entries are not drawn: it is below a node that is not drawn, or past the level bound.
   * Nothing found while reading it is reported, and the frames it pushes are quiet too.
   */
  quiet: boolean;
}

/**
 * What a derived id starts from (the ref's last segment, else the title, else `node`) and where
 * that came from. Pure: it reads the node and changes nothing.
 */
export function idSeed(node: TreeNodeSpec): {
  base: string;
  from: NonNullable<TreeNodeSpec["idFrom"]>;
} {
  const slug = slugBase(
    node.ref ? refTail(node.ref) : (node.title ?? ""),
    "",
    "node",
  );
  return slug
    ? { base: slug, from: node.ref ? "ref" : "title" }
    : { base: "node", from: "fallback" };
}
const idBase = (node: TreeNodeSpec): string => idSeed(node).base;

/** `raw` is the whole root mapping; rejected root keys are never read here. */
export function normalizeTree(raw: Rec, ctx: TreeContext): TreeSpec {
  const { check, issues } = ctx;
  const list = (key: string): readonly unknown[] =>
    Array.isArray(raw[key]) ? (raw[key] as unknown[]) : [];
  const badId = (id: string, path: string) => checkId(issues, id, path);
  /**
   * A title as text: a string as it is; a finite number or a boolean as written, as the edge-label
   * sugar reads one (kind-shared `textAsWritten`). Undefined for anything else, `.nan` and `.inf`
   * included: the definitions refuse those (wrong-type), so the entry is not read as a node.
   */
  const asText = (value: unknown, path: string): string | undefined =>
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
      ? textAsWritten(value, ctx.map, path)
      : undefined;
  /** Text that is only whitespace (an empty title is a deliberate override, not blank). */
  const isBlank = (text: string) => text !== "" && text.trim() === "";

  // `variant`: an unknown value is ROOT_DEF_TREE's not-in-enum; give it the nearest variant as a
  // quick fix. A radial tree ignores `direction`, so an authored valid one is a warning.
  const variant: TreeVariant = (TREE_VARIANTS as readonly unknown[]).includes(
    raw.variant,
  )
    ? (raw.variant as TreeVariant)
    : DEFAULT_TREE_VARIANT;
  if (typeof raw.variant === "string" && variant !== raw.variant) {
    const near = nearestName(raw.variant, TREE_VARIANTS);
    const at = issues.findIndex(
      (i) => i.path === "variant" && i.code === "not-in-enum",
    );
    const hit = issues[at];
    if (near && hit)
      issues[at] = {
        ...hit,
        message: `${hit.message} Did you mean "${near}"?`,
        suggestion: near,
      };
  }
  if (
    variant === "radial" &&
    (DIRECTIONS as readonly unknown[]).includes(raw.direction)
  )
    issues.push(
      issue(
        "direction-ignored",
        "direction",
        'A radial tree is drawn around its root, so "direction" is ignored; remove it, or write variant: tidy to lay the tree out along it.',
      ),
    );

  // Nodes: a preorder walk over the nesting, with an explicit stack. Nothing inside a subtree that
  // is not drawn is reported, at any stage; only the cause is (resolveTree's duplicate-id for a
  // repeated id, or the bound on that `children`). So what is found while reading a quiet frame,
  // or a node dropped for its repeated id, is dropped.
  const nodes: TreeNodeSpec[] = [];
  const place = treePlacer();
  /** Adds the next node of the preorder and places it; returns whether it is drawn. */
  const add = (node: TreeNodeSpec): boolean => {
    nodes.push(node);
    const hidden = place(node);
    if (hidden) node.hidden = hidden;
    return hidden === undefined;
  };
  const stack: Frame[] = [
    { items: list("nodes"), base: "nodes", level: 1, next: 0, quiet: false },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.next >= frame.items.length) {
      stack.pop();
      continue;
    }
    const i = frame.next++;
    const mark = issues.length;
    const drawn = readEntry(frame, i);
    if (frame.quiet || drawn === false) issues.splice(mark);
  }

  /** Reads one entry of `frame`; returns whether the node it adds is drawn (none: undefined). */
  function readEntry(frame: Frame, i: number): boolean | undefined {
    const entry = frame.items[i];
    const path = indexPath(frame.base, i);
    const parent = frame.parent !== undefined ? { parent: frame.parent } : {};
    const scalar = asText(entry, path);
    if (scalar !== undefined) {
      // "" was reported by the list's definition (wrong-type); a blank title is reported here.
      if (scalar === "") return undefined;
      if (isBlank(scalar)) {
        issues.push(
          issue(
            "bad-node",
            path,
            "This node's title is blank; write its title, or remove the entry.",
          ),
        );
        return undefined;
      }
      const node: TreeNodeSpec = {
        path,
        form: "string",
        id: "",
        idWritten: false,
        ...parent,
        title: scalar,
      };
      return add(node);
    }
    if (!isRecord(entry)) return undefined; // already reported by the list's definition
    // At the level bound the entries of `children` are not drawn: they are not checked here, and
    // their frame is quiet; the bound is reported once, below.
    const children = entry.children;
    const bounded =
      frame.level === MAX_TREE_DEPTH &&
      Array.isArray(children) &&
      children.length > 0;
    const found = check(
      TREE_NODE_DEF,
      bounded ? { ...entry, children: [] } : entry,
      path,
    );
    const id = pick<string>(entry, "id", found);
    if (id !== undefined) badId(id, joinPath(path, "id"));
    const ref = readRef(ctx, entry, found, path);
    // A title is text as written (`title: 2024` is "2024"); a blank one is reported, like a blank
    // entry, and left to the ref (or the id).
    const titlePath = joinPath(path, "title");
    let title = asText(pick<unknown>(entry, "title", found), titlePath);
    const blankTitle = title !== undefined && isBlank(title);
    if (blankTitle) {
      issues.push(
        issue(
          "bad-node",
          titlePath,
          'This title is blank; write the node\'s title, or remove "title".',
        ),
      );
      title = undefined;
    }
    const description = pick<string>(entry, "description", found);
    const details = pick<TreeNodeDetail[]>(entry, "details", found);
    let linkLabel = pick<string>(entry, "linkLabel", found);
    if (
      linkLabel !== undefined &&
      (frame.parent === undefined || !linkLabel.trim())
    ) {
      issues.push(
        issue(
          "bad-node",
          joinPath(path, "linkLabel"),
          frame.parent === undefined
            ? 'A root has no incoming connection; write "linkLabel" on one of its children instead.'
            : 'This connection label is blank; write text or a symbol, or remove "linkLabel".',
        ),
      );
      linkLabel = undefined;
    }
    const icon = pick<string>(entry, "icon", found);
    if (
      id === undefined &&
      ref === undefined &&
      title === undefined &&
      !blankTitle &&
      !found.has("id") &&
      !found.has("ref") &&
      !found.has("title")
    )
      issues.push(
        issue(
          "missing-prop",
          path,
          'A node needs a "title", an "id" or a "ref" that supplies its name.',
        ),
      );
    const incoming = readProtocol(entry, found, path, issues);
    if (frame.parent === undefined)
      for (const key of Object.keys(incoming))
        issues.push(
          issue(
            "bad-node",
            joinPath(path, key),
            `A root has no incoming connection; write "${key}" on one of its children instead.`,
          ),
        );
    const node: TreeNodeSpec = {
      ...(frame.parent !== undefined && incoming),
      path,
      form: "object",
      id: id ?? "",
      idWritten: id !== undefined,
      ...parent,
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(linkLabel !== undefined && { linkLabel }),
      ...(details !== undefined && {
        details: details.map(({ label, value }) => ({ label, value })),
      }),
      ...(icon !== undefined && { icon }),
      ...readExpand(entry, found), // DG-116
      ...(ref !== undefined && {
        ref,
        unwritten: (["title", "icon"] as const).filter(
          (key) => !written(entry, key) || (key === "title" && blankTitle),
        ),
      }),
    };
    const drawn = add(node);
    // Children are read item by item even when one is bad (the definition reported it). Past the
    // level bound, or below a node that is not drawn, they are still read (ids stay stable and
    // references to them stay quiet), in a quiet frame.
    if (!Array.isArray(children) || children.length === 0) return drawn;
    const childrenPath = joinPath(path, "children");
    if (bounded)
      issues.push(
        issue(
          "bad-node",
          childrenPath,
          `A tree nests at most ${MAX_TREE_DEPTH} levels and this node is on level ${MAX_TREE_DEPTH}, so its children are not drawn; move them up a level or split the tree.`,
        ),
      );
    stack.push({
      items: children,
      base: childrenPath,
      parent: nodes.length - 1,
      level: frame.level + 1,
      next: 0,
      quiet: frame.quiet || !drawn || bounded,
    });
    return drawn;
  }

  // Cross links: `- a -> b`, `- a -> b: label | { …keys }`, or `- { from, to, … }`.
  const cross: TreeCrossSpec[] = [];
  for (const { path, form, rec } of readSugarList(list("cross"), "cross", ctx, {
    pattern: CROSS_ARROW_RE,
    fields: CROSS_DEF.fields,
    code: "bad-cross",
    notSugar: (text) => `"${text}" is not a cross link; ${CROSS_SUGAR_HINT}.`,
    noun: "cross-link",
    labelOf: "link",
  })) {
    const found = checkEdge(ctx, CROSS_DEF, rec, path);
    const from = pick<string>(rec, "from", found);
    const to = pick<string>(rec, "to", found);
    if (from === undefined || to === undefined) continue;
    if (form === "object") {
      badId(from, joinPath(path, "from"));
      badId(to, joinPath(path, "to"));
    }
    const id = pick<string>(rec, "id", found);
    if (id !== undefined) badId(id, joinPath(path, "id"));
    const label = pick<string>(rec, "label", found);
    cross.push({
      ...readProtocol(rec, found, path, issues),
      path,
      form,
      id: id ?? "",
      idWritten: id !== undefined,
      from,
      to,
      ...(label !== undefined && { label }),
    });
  }

  // One id space: nodes and cross links. A node's identity never depends on a link: derived node
  // ids go in preorder and avoid authored node ids only (an authored cross id that equals a node
  // id is resolveTree's duplicate-id). Then the derived cross-link ids step around every id.
  const taken = deriveIds(nodes, (node) => node, idBase);
  for (const node of nodes)
    if (!node.idWritten) node.idFrom = idSeed(node).from;
  for (const link of cross) if (link.idWritten) taken.add(link.id);
  deriveEdgeIds(cross, taken);

  return { nodes, cross, variant };
}
