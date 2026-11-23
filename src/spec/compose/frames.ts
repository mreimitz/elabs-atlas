/**
 * DG-116 — the frame plan of one compile. An element with `expand: true` and a `ws/` ref naming
 * a diagram of another kind (a node, a participant, a tile or region, a tree node, an ERD table,
 * a process subprocess) draws that diagram read-only in a frame inside itself.
 *
 * The bounded rules are the inline expansions' (`inline.ts`, `expand-process.ts`), across kinds:
 * one element budget (`MAX_INLINE_ELEMENTS`) shared depth-first in document order by every inline
 * expansion and every frame, and at most `MAX_COMPONENT_DEPTH` levels. A frame reserves its whole
 * diagram (its own element count) before any of it; past a bound the host stays collapsed with
 * `expand-limit` and opens as a drill-in. A loop is `ref-cycle` and too deep is `ref-depth`
 * already (the resolver), so such an entry never reaches here.
 *
 * Planning a frame walks the diagram inside it the way its own compile will (a dry run of that
 * kind's expansions with the same budget), so the outer budget goes on past it exactly as it was
 * spent inside. The diagram inside compiles with `scope` (its chain and starting budget), which
 * reproduces the same plan. Everything here is plain data: sizes come in as `frameSizes`.
 */
import { frameHolders, refFileOf } from "../dialect/ids";
import { issue, type ArchIssue } from "../dialect/issues";
import { joinPath } from "../dialect/source-map";
import { diagramKind, type ArchDiagram } from "../dialect/types";
import { resolveProcess } from "../dialect/validate-process";
import { expandProcess } from "./expand-process";
import {
  FRAME_MAX_HEIGHT,
  FRAME_MAX_WIDTH,
  FRAME_PENDING_HEIGHT,
  FRAME_PENDING_WIDTH,
  type CompiledFrame,
  type FrameBudget,
  type FrameHooks,
  type FrameInputs,
  type FrameSize,
  type OkEntry,
} from "./frame-types";
import { expandInstances, MAX_INLINE_ELEMENTS } from "./inline";
import { MAX_COMPONENT_DEPTH, type ComponentTable } from "./resolver";

/** Every element a document holds, of any kind: what drawing it in a frame costs. */
export function elementCount(ast: ArchDiagram): number {
  const seq = ast.sequence;
  const mk = ast.marketecture;
  const proc = ast.process;
  const erd = ast.erd;
  const ill = ast.illustration;
  return (
    ast.zones.length +
    ast.nodes.length +
    ast.flows.length +
    (seq
      ? seq.participants.length + seq.messages.length + seq.fragments.length
      : 0) +
    (mk
      ? mk.regions.reduce(
          (sum, region) => sum + 1 + (region.children?.length ?? 0),
          0,
        ) + mk.arrows.length
      : 0) +
    (proc ? proc.lanes.length + proc.steps.length + proc.next.length : 0) +
    (ast.tree ? ast.tree.nodes.length + ast.tree.cross.length : 0) +
    (erd ? erd.entities.length + erd.relations.length : 0) +
    (ill ? ill.elements.length + ill.arrows.length : 0)
  );
}

/** The capped outer size of a frame's content and its zoom, from its natural size. */
export function frameBox(natural: FrameSize | undefined): {
  width: number;
  height: number;
  scale: number;
  pending?: true;
} {
  if (!natural || !(natural.width > 0) || !(natural.height > 0))
    return {
      width: FRAME_PENDING_WIDTH,
      height: FRAME_PENDING_HEIGHT,
      scale: 1,
      pending: true,
    };
  const scale = Math.min(
    1,
    FRAME_MAX_WIDTH / natural.width,
    FRAME_MAX_HEIGHT / natural.height,
  );
  return {
    width: Math.round(natural.width * scale),
    height: Math.round(natural.height * scale),
    scale,
  };
}

/** The frames of one compile, by host id (scene id), and the `expand-limit` issues. */
export interface FramePlan {
  frames: Map<string, CompiledFrame>;
  issues: ArchIssue[];
  /** Hand to `expandInstances` / `expandProcess`; frames they meet land in `frames`. */
  hooks: FrameHooks;
}

/**
 * Starts the plan of one compile. `inputs.frame` places a diagram drawn inside a frame (its chain
 * and starting budget); absent, the file is the root with the whole budget.
 */
export function framePlan(
  ast: ArchDiagram,
  table: ComponentTable,
  inputs: FrameInputs = {},
  budget: FrameBudget = {
    remaining: inputs.frame?.budget ?? MAX_INLINE_ELEMENTS,
  },
): FramePlan {
  const frames = new Map<string, CompiledFrame>();
  const issues: ArchIssue[] = [];
  const manual = ast.layout === "manual";
  const hooks: FrameHooks = {
    table,
    budget,
    chain: inputs.frame?.chain ?? [],
    wants(hostId, authored, atRoot) {
      if (manual) return false;
      if (!atRoot) return authored;
      if (inputs.collapse?.has(hostId)) return false;
      return authored || inputs.expand?.has(hostId) === true;
    },
    frame(hostId, entry, chain, anchor, authored) {
      const cost = elementCount(entry.ast);
      if (
        chain.length >= MAX_COMPONENT_DEPTH ||
        chain.includes(entry.path) ||
        cost > budget.remaining
      ) {
        issues.push(
          issue(
            "expand-limit",
            joinPath(anchor, "expand"),
            `“${hostId}” is drawn collapsed: expansion is limited to ${MAX_COMPONENT_DEPTH} reference levels and ${MAX_INLINE_ELEMENTS} imported elements.`,
          ),
        );
        return;
      }
      budget.remaining -= cost;
      const scope = { chain: [...chain, entry.path], budget: budget.remaining };
      const key = scope.chain.join(" > ");
      // The diagram inside spends its share now, as its own compile will.
      dryRun(entry, table, scope, budget);
      frames.set(hostId, {
        path: entry.path,
        kind: entry.kind,
        key,
        scope,
        ...frameBox(inputs.frameSizes?.get(key)),
        ...(authored && { authored: true as const }),
        // The sizes of frames nested inside travel with the diagram drawn in this one.
      });
    },
  };
  return { frames, issues, hooks };
}

/**
 * The frames of a file of a kind without inline expansion (sequence, marketecture, tree, ERD):
 * each element that may hold one, in document order.
 */
export function planKindFrames(
  ast: ArchDiagram,
  table: ComponentTable | undefined,
  inputs: FrameInputs = {},
): Pick<FramePlan, "frames" | "issues"> {
  if (!table?.size) return { frames: new Map(), issues: [] };
  const plan = framePlan(ast, table, inputs);
  visitHolders(ast, plan.hooks);
  return plan;
}

function visitHolders(ast: ArchDiagram, hooks: FrameHooks): void {
  // Architecture nodes and process steps are met by their own inline expansions.
  for (const host of frameHolders({ ...ast, nodes: [], process: undefined })) {
    const file = host.ref !== undefined ? refFileOf(host.ref) : undefined;
    const entry = file !== undefined ? hooks.table.get(file) : undefined;
    if (entry?.status !== "ok") continue;
    if (!hooks.wants(host.id, host.expand === true, true)) continue;
    hooks.frame(host.id, entry, hooks.chain, host.path, host.expand === true);
  }
}

/** Spends a framed diagram's own share of the budget, as its compile will. */
function dryRun(
  entry: OkEntry,
  table: ComponentTable,
  scope: { chain: readonly string[]; budget: number },
  budget: FrameBudget,
): void {
  const inner = framePlan(entry.ast, table, { frame: scope }, budget);
  const kind = diagramKind(entry.ast);
  if (kind === "architecture")
    expandInstances(entry.ast, table, undefined, undefined, inner.hooks);
  else if (kind === "process" && entry.ast.process)
    expandProcess(resolveProcess(entry.ast.process), table, inner.hooks);
  else visitHolders(entry.ast, inner.hooks);
}
