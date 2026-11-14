/**
 * DG-233 — root `stages`: the phases of a whole architecture diagram, drawn as a band of
 * chevrons across the flow, with every top-level node and zone in one stage column.
 *
 * The one reader of root `stages` for the compiler (top-level data `rootStage`), the layout
 * (one ELK partition per column, `semantic-layout.ts`), the band (`stage-band.ts`) and
 * `layout_report` (`stages.unmet`). React-free.
 *
 * - Columns: the written names in order, or a count (labelled 1 to n).
 * - A top-level element's column: its written `stage` (a name from the list, or a number from
 *   1) when valid; else its rank along the flows, mapped onto the columns the way a compared
 *   zone maps its ranks (`rankColumn`, DG-120 B, the same anchoring as `stageColumns`): the
 *   first rank takes the first column and the last rank the last, ranks between are spread
 *   evenly (rounded). An unwritten element then never sits before a column its sources reach,
 *   nor after one a written target holds, where both can hold.
 * - Ranks: the longest path over the flows between top-level elements (a flow between two
 *   descendants counts for their top-level elements), in document order; a flow that closes a
 *   cycle is left out of the ranking.
 * - `unmet`: a flow (not one closing a cycle) whose source column lies after its target's,
 *   where one end's stage is written: the written stage contradicts the flow order.
 */
import type { ArchDiagram, NodeStage } from "./types";

type StagesInput = Pick<ArchDiagram, "stages" | "zones" | "nodes" | "flows"> & {
  kind?: ArchDiagram["kind"];
};

/**
 * The `rootStage` a compiled top-level node or zone carries (compile-arch.ts): its column, the
 * band's labels, the root direction (the band's axis) and whether the stage was written. Read
 * by the layout (ELK partitions) and the band (`stage-band.ts`).
 */
export interface RootStageData {
  column: number;
  labels: readonly string[];
  direction: "LR" | "TB";
  written?: true;
}

/** One written stage that contradicts its flow (`layout_report` advisory `stages.unmet`). */
export interface RootStageUnmet {
  /** The flow's AST path (`flows[i]`). */
  flowPath: string;
  from: string;
  to: string;
  fromColumn: number;
  toColumn: number;
  /** The element whose written stage the patch changes, and the column it suggests. */
  fix: { id: string; path: string; column: number };
}

export interface ResolvedRootStages {
  /** The written names, when stages is a list. */
  names?: string[];
  count: number;
  /** One label per column: the names, else "1" to "n". */
  labels: string[];
  /** Top-level element id → its column (0-based), in document order. */
  column: Map<string, number>;
  /** Top-level element id → its written column (0-based), when written and valid. */
  written: Map<string, number>;
  /** Top-level element id → its rank along the flows (0-based). */
  rank: Map<string, number>;
  /** How many ranks the flows give the top-level elements. */
  ranks: number;
  unmet: RootStageUnmet[];
}

/**
 * DG-120 B's rank anchoring, shared with `stageColumns`: the column of rank `r` of `ranks`
 * over `columns` columns with the first rank on the first column and the last on the last.
 */
export function rankColumn(r: number, ranks: number, columns: number): number {
  if (ranks <= 1 || columns <= 1) return 0;
  return Math.round((r * (columns - 1)) / (ranks - 1));
}

/** A written `stage` as a 0-based column of `count`/`names`, or undefined when it names none. */
export function rootStageColumn(
  stage: NodeStage | undefined,
  count: number,
  names: readonly string[] | undefined,
): number | undefined {
  if (stage === undefined) return undefined;
  if (typeof stage === "number")
    return Number.isInteger(stage) && stage >= 1 && stage <= count
      ? stage - 1
      : undefined;
  const at = names?.indexOf(stage) ?? -1;
  return at >= 0 ? at : undefined;
}

/** Root stages as the drawing applies them, or `undefined` when none are written. */
export function resolveRootStages(
  ast: StagesInput,
): ResolvedRootStages | undefined {
  if (ast.kind !== undefined && ast.kind !== "architecture") return undefined;
  const stages = ast.stages;
  if (stages === undefined) return undefined;
  const names = Array.isArray(stages) ? [...(stages as string[])] : undefined;
  const count = names ? names.length : (stages as number);
  if (!Number.isInteger(count) || count < 1) return undefined;
  const labels = names ?? Array.from({ length: count }, (_, i) => `${i + 1}`);

  // Top-level elements, in document order (zones first, as the compiler emits them).
  const parent = new Map<string, string | undefined>();
  const paths = new Map<string, string>();
  const top: string[] = [];
  const stageOf = new Map<string, NodeStage | undefined>();
  for (const z of ast.zones) {
    parent.set(z.id, z.parent);
    if (z.parent === undefined) {
      top.push(z.id);
      paths.set(z.id, z.path);
      stageOf.set(z.id, z.stage);
    }
  }
  for (const n of ast.nodes) {
    parent.set(n.id, n.parent);
    if (n.parent === undefined && n.type !== "note") {
      top.push(n.id);
      paths.set(n.id, n.path);
      stageOf.set(n.id, n.stage);
    }
  }
  const isTop = new Set(top);
  const topOf = (id: string): string | undefined => {
    let at: string | undefined = parent.has(id)
      ? id
      : [...parent.keys()].find(
          (known) => id.startsWith(`${known}.`) || id.startsWith(`${known}/`),
        );
    for (let guard = 0; at !== undefined && guard < 64; guard++) {
      const up = parent.get(at);
      if (up === undefined) return isTop.has(at) ? at : undefined;
      at = up;
    }
    return undefined;
  };

  const written = new Map<string, number>();
  for (const id of top) {
    const column = rootStageColumn(stageOf.get(id), count, names);
    if (column !== undefined) written.set(id, column);
  }

  // Lifted flows between distinct top-level elements, in document order.
  const lifted: { from: string; to: string; path: string }[] = [];
  for (const flow of ast.flows) {
    const from = topOf(flow.from);
    const to = topOf(flow.to);
    if (from && to && from !== to) lifted.push({ from, to, path: flow.path });
  }
  const out = new Map<string, { to: string; index: number }[]>();
  lifted.forEach((f, index) =>
    out.set(f.from, [...(out.get(f.from) ?? []), { to: f.to, index }]),
  );
  // A flow that closes a cycle (found depth first, in document order) takes no part.
  const back = new Set<number>();
  const state = new Map<string, 1 | 2>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const { to, index } of out.get(id) ?? []) {
      const s = state.get(to);
      if (s === 1) back.add(index);
      else if (s === undefined) visit(to);
    }
    state.set(id, 2);
  };
  for (const id of top) if (!state.has(id)) visit(id);
  const dag = lifted.filter((_, index) => !back.has(index));
  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();
  for (const { from, to } of dag) {
    preds.set(to, [...(preds.get(to) ?? []), from]);
    succs.set(from, [...(succs.get(from) ?? []), to]);
  }
  // Longest path: Kahn's order over the acyclic flows.
  const indegree = new Map(top.map((id) => [id, preds.get(id)?.length ?? 0]));
  const order: string[] = [];
  const queue = top.filter((id) => indegree.get(id) === 0);
  const rank = new Map(top.map((id) => [id, 0]));
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const to of succs.get(id) ?? []) {
      rank.set(to, Math.max(rank.get(to)!, rank.get(id)! + 1));
      indegree.set(to, indegree.get(to)! - 1);
      if (indegree.get(to) === 0) queue.push(to);
    }
  }
  const ranks = top.length ? Math.max(...rank.values()) + 1 : 0;

  const column = new Map<string, number>();
  for (const id of order)
    column.set(
      id,
      written.get(id) ??
        Math.max(
          rankColumn(rank.get(id)!, ranks, count),
          ...(preds.get(id) ?? []).map((p) => column.get(p) ?? 0),
        ),
    );
  // Back from the sinks: an unwritten element moves no later than its targets allow, and no
  // earlier than its sources.
  for (const id of [...order].reverse()) {
    if (written.has(id)) continue;
    const after = (succs.get(id) ?? []).map((t) => column.get(t)!);
    const before = (preds.get(id) ?? []).map((p) => column.get(p)!);
    if (!after.length) continue;
    column.set(id, Math.max(Math.min(column.get(id)!, ...after), ...before, 0));
  }
  for (const id of top)
    column.set(id, Math.min(count - 1, Math.max(0, column.get(id) ?? 0)));

  const unmet: RootStageUnmet[] = [];
  for (const { from, to, path } of dag) {
    const fromColumn = column.get(from)!;
    const toColumn = column.get(to)!;
    if (fromColumn <= toColumn) continue;
    if (!written.has(from) && !written.has(to)) continue;
    const fix = written.has(to)
      ? { id: to, path: paths.get(to)!, column: fromColumn }
      : { id: from, path: paths.get(from)!, column: toColumn };
    unmet.push({ flowPath: path, from, to, fromColumn, toColumn, fix });
  }
  // Document order for the column map.
  const ordered = new Map(top.map((id) => [id, column.get(id)!]));
  return {
    ...(names ? { names } : {}),
    count,
    labels,
    column: ordered,
    written,
    rank,
    ranks,
    unmet,
  };
}
