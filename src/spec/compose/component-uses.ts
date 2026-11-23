/**
 * Where a `ws/` reference to a diagram of a given kind may stand, and how each host draws it
 * (docs/dialect-v2.md §8.10 and §9.11). The hosted `component_list` tool reports it per
 * component, so an agent can choose a reusable component without reading its YAML.
 *
 * Pure. The table restates what normalize and validate accept: `scripts/tests/component-uses.test.mjs`
 * checks every row, and every kind it leaves out, against `checkText`.
 */
import type { DiagramKind } from "../dialect/types";

/**
 * - `inline`: the host draws the component's contents (an architecture node naming an
 *   architecture diagram, a collapsed composite).
 * - `expand`: a link that draws the contents when the element sets `expand: true`: inline for a
 *   process subprocess step naming a process, and (DG-116) in a read-only frame for every host
 *   naming a diagram of another kind.
 * - `link`: the element opens the component read-only; the host's drawing is unchanged.
 */
export type ComponentUseMode = "inline" | "expand" | "link";

export interface ComponentUse {
  /** The host diagram's kind. */
  readonly kind: DiagramKind;
  /** The host elements that may carry the `ref`. */
  readonly element: string;
  readonly use: ComponentUseMode;
}

/**
 * The hosts of a component whose own kind is `kind`. Since DG-115 a process lane and an ERD
 * table link one too; ERD columns take no `ref`, and DG-174 illustration elements take a catalog
 * `ref` only, never a `ws/` one.
 */
export function componentUses(kind: DiagramKind): readonly ComponentUse[] {
  return [
    {
      kind: "architecture",
      element: "node",
      use: kind === "architecture" ? "inline" : "expand",
    },
    { kind: "sequence", element: "participant", use: "expand" },
    { kind: "marketecture", element: "region or tile", use: "expand" },
    { kind: "process", element: "subprocess step", use: "expand" },
    // A lane stays a drill-in: `expand` there is `expand-lane` (DG-116).
    { kind: "process", element: "lane", use: "link" },
    { kind: "tree", element: "node", use: "expand" },
    { kind: "erd", element: "table", use: "expand" },
  ];
}
