import type { ArchDiagram } from "../spec/dialect";
import type { VisualLane, VisualLens } from "./visual-model";

/** Separate independent deployments that happen to share an ownership role. */
export function deploymentLanes(
  ast: ArchDiagram,
  lens: VisualLens,
): VisualLens {
  const nodes = new Map(ast.nodes.map((node) => [node.id, node]));
  const zones = new Map(ast.zones.map((zone) => [zone.id, zone]));
  const rootOf = (id: string | undefined) => {
    const seen = new Set<string>();
    let root = id;
    while (root && !seen.has(root)) {
      seen.add(root);
      const parent = zones.get(root)?.parent;
      if (!parent) break;
      root = parent;
    }
    return root;
  };
  const boundary = new Map(
    lens.boxes.map((box) => [
      box.id,
      rootOf(box.boundaryOf ?? nodes.get(box.members[0]?.id ?? "")?.parent),
    ]),
  );
  const lanes: VisualLane[] = [];
  const replacements = new Map<string, string>();
  for (const lane of lens.lanes) {
    const boxes = lens.boxes.filter((box) => box.lane === lane.id);
    const roots = [
      ...new Set(
        boxes
          .map((box) => boundary.get(box.id))
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (roots.length < 2) {
      const root = roots[0];
      lanes.push(
        root && boxes.every((box) => boundary.get(box.id) === root)
          ? { ...lane, title: zones.get(root)?.title ?? lane.title, of: [root] }
          : lane,
      );
      continue;
    }
    // Stable identities derive from authored zone ids, never an insertion counter.
    for (const root of roots) {
      const id = `deployment-${lane.role}-${root}`;
      lanes.push({
        id,
        role: lane.role,
        title: zones.get(root)?.title ?? lane.title,
        of: [root],
      });
      for (const box of boxes)
        if (boundary.get(box.id) === root) replacements.set(box.id, id);
    }
    if (boxes.some((box) => !boundary.get(box.id))) lanes.push(lane);
  }
  return {
    ...lens,
    lanes,
    boxes: lens.boxes.map((box) => ({
      ...box,
      lane: replacements.get(box.id) ?? box.lane,
    })),
  };
}

/** Order the condensed directed graph; cycles keep stable relative order. */
export function orderDerivedLanes(lens: VisualLens): VisualLane[] {
  const ids = lens.lanes.map((lane) => lane.id);
  const laneOf = new Map(lens.boxes.map((box) => [box.id, box.lane]));
  const next = new Map(ids.map((id) => [id, new Set<string>()]));
  for (const flow of lens.flows) {
    const from = laneOf.get(flow.from),
      to = laneOf.get(flow.to);
    if (!from || !to || from === to || flow.bidirectional) continue;
    next.get(from)?.add(to);
  }
  const reachable = new Map(
    ids.map((id) => {
      const seen = new Set<string>();
      const pending = [...(next.get(id) ?? [])];
      while (pending.length) {
        const current = pending.pop()!;
        if (seen.has(current)) continue;
        seen.add(current);
        pending.push(...(next.get(current) ?? []));
      }
      return [id, seen] as const;
    }),
  );
  const remaining = new Set(ids);
  const ordered: string[] = [];
  while (remaining.size) {
    // A component is ready when all incoming predecessors are in its cycle or already drawn.
    const first =
      ids.find(
        (id) =>
          remaining.has(id) &&
          [...remaining].every(
            (other) =>
              !reachable.get(other)!.has(id) || reachable.get(id)!.has(other),
          ),
      ) ?? remaining.values().next().value!;
    const component = ids.filter(
      (id) =>
        remaining.has(id) &&
        (id === first ||
          (reachable.get(first)!.has(id) && reachable.get(id)!.has(first))),
    );
    for (const id of component) {
      ordered.push(id);
      remaining.delete(id);
    }
  }
  const byId = new Map(lens.lanes.map((lane) => [lane.id, lane]));
  return ordered.map((id) => byId.get(id)!);
}
