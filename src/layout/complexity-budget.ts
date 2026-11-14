/**
 * DG-235 — complexity budget advisories (RS-19 rule 5): a diagram that shows more than a reader
 * takes in at once gets an `info` advisory in the layout report, never an error (Atlas diagrams
 * legitimately exceed nine nodes). The thresholds live in `complexity-budget-limits.ts`.
 *
 *   budget.nodes  more than `leaves` drawn nodes (a folded zone and a referenced component count
 *                 as one, notes do not); `leavesWithStages` when the diagram writes root
 *                 `stages` (DG-233), because a staged pipeline's count is the claim.
 *                 Patch: fold the zone that holds the most drawn nodes (`collapsed: true`).
 *   budget.flows  more than `flows` drawn flows. Patch: fold the zone that holds the most flows
 *                 with both ends inside it (they draw as none once it is folded).
 *   budget.zones  more than `topLevelZones` zones side by side at the top level ("more reads as
 *                 a swimlane"). No patch: grouping zones under a parent restructures the file.
 *
 * Every message also names the second Atlas-native remedy: move the zone into a component
 * (`component:`) and reference it (`ref: ws/<path>`), which draws it as one node with its
 * detail one click away. A zone imported from a referenced diagram is never proposed for a fold
 * (change it there). Target and id use `$root` (`LAYOUT_PLAN_ROOT`): the finding is about the
 * whole diagram, the patch names the zone.
 *
 * Pure: no DOM, no React; runtime imports are the limits and the plan root id.
 */
import type {
  AdvisoryEdge,
  AdvisoryNode,
  LayoutAdvisory,
  LayoutPatchOp,
} from "./layout-advisories";
import { COMPLEXITY_BUDGET } from "./complexity-budget-limits";
import { LAYOUT_PLAN_ROOT } from "./layout-plan";
import type { FlowSpec } from "../spec/flow-spec/types";

export { COMPLEXITY_BUDGET };

export interface BudgetInput {
  /** The laid-out scene (as `layoutAdvisories` takes it). */
  nodes: readonly AdvisoryNode[];
  edges: readonly AdvisoryEdge[];
  /** The compiled root `stages` (`FlowSpec.stages`, DG-233): names in order, or a count. */
  stages?: FlowSpec["stages"];
  /** Ids imported from a referenced diagram: never a fold target. */
  imported?: ReadonlySet<string>;
}

const ZONE = "arch/zone";
const NOTE = "arch/note";
const code = (id: string) => `\`${id}\``;
const strip = (end: string) => String(end).split("::")[0]!;
const COMPONENT_REMEDY =
  "or move it into a component and reference it (`ref: ws/<path>`), which draws it as one node with its detail one click away";

/** True when root `stages` is written: a non-empty list or a positive count. */
export function stagesWritten(stages: FlowSpec["stages"]): boolean {
  if (Array.isArray(stages)) return stages.length > 0;
  return typeof stages === "number" && stages > 0;
}

export function budgetAdvisories(input: BudgetInput): LayoutAdvisory[] {
  const imported = input.imported ?? new Set<string>();
  const nodes = input.nodes.filter((n) => !n.hidden);
  const edges = input.edges.filter((e) => !e.hidden);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const hasChild = new Set(nodes.map((n) => n.parentId).filter(Boolean));
  const leaves = nodes.filter((n) => !hasChild.has(n.id) && n.type !== NOTE);
  const zones = nodes.filter((n) => n.type === ZONE && hasChild.has(n.id));
  const inside = (id: string, zone: string) => {
    for (let p = byId.get(id)?.parentId; p !== undefined;) {
      if (p === zone) return true;
      p = byId.get(p)?.parentId;
    }
    return false;
  };
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  /** The zone with the highest `count` (≥ 2), first in document order on a tie. */
  const best = (count: (zone: AdvisoryNode) => number) => {
    let pick: { zone: AdvisoryNode; n: number } | undefined;
    for (const zone of zones) {
      if (imported.has(zone.id) || zone.data?.collapsed) continue;
      const n = count(zone);
      if (n < 2) continue;
      if (
        !pick ||
        n > pick.n ||
        (n === pick.n && order.get(zone.id)! < order.get(pick.zone.id)!)
      )
        pick = { zone, n };
    }
    return pick;
  };
  const fold = (zone: AdvisoryNode): LayoutPatchOp[] => [
    { op: "set", target: zone.id, key: "collapsed", value: true },
  ];
  const advisories: LayoutAdvisory[] = [];

  const staged = stagesWritten(input.stages);
  const leafBudget = staged
    ? COMPLEXITY_BUDGET.leavesWithStages
    : COMPLEXITY_BUDGET.leaves;
  if (leaves.length > leafBudget) {
    // Folding a zone that holds every node would draw the diagram as one box: not a remedy.
    const largest = best((zone) => {
      const held = leaves.filter((n) => inside(n.id, zone.id)).length;
      return held === leaves.length ? 0 : held;
    });
    const fix = largest
      ? `; fold ${code(largest.zone.id)}, its largest zone (\`collapsed: true\`, its ${largest.n} nodes drawn as one), ${COMPONENT_REMEDY}`
      : `; fold a zone (\`collapsed: true\`) ${COMPONENT_REMEDY}`;
    advisories.push({
      id: `budget.nodes:${LAYOUT_PLAN_ROOT}`,
      rule: "budget.nodes",
      severity: "info",
      target: LAYOUT_PLAN_ROOT,
      message: `The diagram draws ${leaves.length} nodes, over the budget of ${leafBudget}${staged ? " for a diagram with stages" : ""} a reader takes in at once${fix}.`,
      ...(largest ? { patch: fold(largest.zone) } : {}),
    });
  }

  if (edges.length > COMPLEXITY_BUDGET.flows) {
    const busiest = best(
      (zone) =>
        edges.filter(
          (e) =>
            inside(strip(e.source), zone.id) &&
            inside(strip(e.target), zone.id),
        ).length,
    );
    const fix = busiest
      ? `; fold ${code(busiest.zone.id)} (\`collapsed: true\`), which hides the ${busiest.n} flows inside it, ${COMPONENT_REMEDY}`
      : `; fold a zone (\`collapsed: true\`) ${COMPONENT_REMEDY}`;
    advisories.push({
      id: `budget.flows:${LAYOUT_PLAN_ROOT}`,
      rule: "budget.flows",
      severity: "info",
      target: LAYOUT_PLAN_ROOT,
      message: `The diagram draws ${edges.length} flows, over the budget of ${COMPLEXITY_BUDGET.flows}${fix}.`,
      ...(busiest ? { patch: fold(busiest.zone) } : {}),
    });
  }

  const top = nodes.filter((n) => n.type === ZONE && n.parentId === undefined);
  if (top.length > COMPLEXITY_BUDGET.topLevelZones)
    advisories.push({
      id: `budget.zones:${LAYOUT_PLAN_ROOT}`,
      rule: "budget.zones",
      severity: "info",
      target: LAYOUT_PLAN_ROOT,
      message: `The diagram has ${top.length} zones side by side at the top level, over the budget of ${COMPLEXITY_BUDGET.topLevelZones} (more reads as a swimlane); group related zones under one parent zone, or move one into a component and reference it (\`ref: ws/<path>\`). No patch: either restructures the file.`,
    });

  return advisories;
}
