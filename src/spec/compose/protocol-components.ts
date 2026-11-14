/** DG-114: a connection naming a workspace diagram carries that diagram's identity. Pure, React-free. */
import type { ComponentTable } from "./resolver";
import { refFileOf, treeProtocolCrosses } from "../dialect/ids";
import type { ProtocolFields } from "../dialect/protocol";
import type { ArchDiagram } from "../dialect/types";

/**
 * Every drawn connection (`protocolHolders` in `../dialect/ids`) whose `ws/` `protocolRef`
 * resolved in `table` gets `protocolComponent`, and the diagram's title as `protocol` when the
 * file omits it. An explicit `protocol`, `""` included, is kept. Returns `ast` itself when the
 * table is empty.
 */
export function resolveProtocolComponents(
  ast: ArchDiagram,
  table: ComponentTable | undefined,
): ArchDiagram {
  if (!table?.size) return ast;
  const fill = <T extends ProtocolFields & { path: string }>(flow: T): T => {
    const file = flow.protocolRef && refFileOf(flow.protocolRef);
    const entry = file ? table.get(file) : undefined;
    if (!file || entry?.status !== "ok") return flow;
    return {
      ...flow,
      protocol: flow.protocol ?? entry.title,
      protocolComponent: {
        path: file,
        title: entry.title,
        kind: entry.kind,
        ...(entry.icon ? { icon: entry.icon } : {}),
        ...(entry.description ? { description: entry.description } : {}),
      },
    };
  };
  const crosses = new Set(treeProtocolCrosses(ast.tree));
  return {
    ...ast,
    flows: ast.flows.map(fill),
    ...(ast.sequence && {
      sequence: { ...ast.sequence, messages: ast.sequence.messages.map(fill) },
    }),
    ...(ast.marketecture && {
      marketecture: {
        ...ast.marketecture,
        arrows: ast.marketecture.arrows.map(fill),
      },
    }),
    ...(ast.process && {
      process: {
        ...ast.process,
        next: ast.process.next.map(fill),
        steps: ast.process.steps.map((s) =>
          s.type === "annotation" ? fill(s) : s,
        ),
      },
    }),
    ...(ast.tree && {
      tree: {
        ...ast.tree,
        nodes: ast.tree.nodes.map((n) =>
          n.parent !== undefined && !n.hidden ? fill(n) : n,
        ),
        cross: ast.tree.cross.map((c) => (crosses.has(c) ? fill(c) : c)),
      },
    }),
    ...(ast.erd && {
      erd: { ...ast.erd, relations: ast.erd.relations.map(fill) },
    }),
  };
}
