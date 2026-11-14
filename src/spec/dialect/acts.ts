/**
 * DG-122 C — root `acts`: top-level zones grouped into story acts. Each act is one rank band
 * along the diagram's main flow (its zones stacked across the flow) and acts follow one another
 * in order with a wider gap between them (`planSemanticLayout`, `decorateElkGraph`).
 *
 * The one reader of `acts`, written or inferred, for the compiler (zone data `act`), the layout
 * plan trace and the tests. Validation of the written lists is `actsIssues` (validate.ts).
 *
 * - Written (`acts: [[a, b], [c]]`): applied as written. An entry validation rejects (not a
 *   top-level zone, or a zone already in an earlier act) is skipped; an act left empty is
 *   dropped. `acts: []` switches acts off, story inference included.
 * - Inferred (no `acts` key): every story step whose targets are all top-level zones is an act,
 *   in step order; a zone an earlier step already placed is skipped, and the zones of one act
 *   keep their document order. Applied only when at least one act holds two or more zones (a
 *   story that walks one zone per step already reads in flow order, so nothing would change
 *   but the gaps) and no flow path runs from a zone of a later act back to a zone of an earlier
 *   one, directly or through zones and nodes no act places (the bands would then turn that path
 *   against the drawing). Zones no such step names are not
 *   placed by acts: they keep the place their flows give them, as before.
 *
 * Pure, deterministic, React-free.
 */
import type { ArchDiagram } from "./types";

export type ActsSource = "written" | "inferred";

export interface ResolvedActs {
  /** Top-level zone ids per act, in act order. */
  acts: string[][];
  source: ActsSource;
}

type ActsInput = Pick<
  ArchDiagram,
  "acts" | "zones" | "nodes" | "flows" | "story" | "kind"
>;

/** Zone ids with no parent, in document order. */
export function topLevelZoneIds(ast: Pick<ArchDiagram, "zones">): string[] {
  return ast.zones.filter((z) => z.parent === undefined).map((z) => z.id);
}

/** The acts the layout applies, or `undefined` when none apply. */
export function resolveActs(ast: ActsInput): ResolvedActs | undefined {
  if (ast.kind !== undefined && ast.kind !== "architecture") return undefined;
  const top = topLevelZoneIds(ast);
  const isTop = new Set(top);
  if (ast.acts !== undefined) {
    const seen = new Set<string>();
    const acts = ast.acts
      .map((act) =>
        act.filter((id) => {
          if (!isTop.has(id) || seen.has(id)) return false;
          seen.add(id);
          return true;
        }),
      )
      .filter((act) => act.length > 0);
    return acts.length ? { acts, source: "written" } : undefined;
  }
  const steps = ast.story?.steps ?? [];
  const order = new Map(top.map((id, i) => [id, i]));
  const seen = new Set<string>();
  const acts: string[][] = [];
  for (const step of steps) {
    if (!step.targets.length || !step.targets.every((t) => isTop.has(t)))
      continue;
    const act = [...new Set(step.targets)]
      .filter((id) => !seen.has(id))
      .sort((a, b) => order.get(a)! - order.get(b)!);
    for (const id of act) seen.add(id);
    if (act.length) acts.push(act);
  }
  if (!acts.some((act) => act.length > 1)) return undefined;
  // No flow path may run from a later act back to an earlier one, directly or through a zone or
  // node no act places (the bands would turn that path against the drawing).
  const actOf = new Map<string, number>();
  acts.forEach((act, i) => act.forEach((id) => actOf.set(id, i)));
  const parentOf = new Map<string, string | undefined>(
    [...ast.zones, ...ast.nodes].map((e) => [e.id, e.parent]),
  );
  /** The top-level zone or root node that holds `id`. */
  const rootOf = (id: string): string | undefined => {
    const visited = new Set<string>();
    let at: string | undefined = id;
    while (at !== undefined && !visited.has(at)) {
      visited.add(at);
      const parent = parentOf.get(at);
      if (parent === undefined || !parentOf.has(parent))
        return parentOf.has(at) ? at : undefined;
      at = parent;
    }
    return undefined;
  };
  const next = new Map<string, Set<string>>();
  for (const flow of ast.flows) {
    if (flow.direction === "both") continue;
    const [from, to] =
      flow.direction === "back" ? [flow.to, flow.from] : [flow.from, flow.to];
    const a = rootOf(from);
    const b = rootOf(to);
    if (a === undefined || b === undefined || a === b) continue;
    next.set(a, (next.get(a) ?? new Set()).add(b));
  }
  for (const [start, act] of actOf) {
    const queue = [start];
    const reached = new Set(queue);
    while (queue.length) {
      for (const to of next.get(queue.shift()!) ?? []) {
        if ((actOf.get(to) ?? act) < act) return undefined;
        if (!reached.has(to)) {
          reached.add(to);
          queue.push(to);
        }
      }
    }
  }
  return { acts, source: "inferred" };
}
