import { rankColumn, type RootStageData } from "../spec/dialect/stages";
import type { Edge, Node } from "../compat/flow";
import type { LayoutIntent } from "../spec/dialect/types";
import { isZoneNode } from "../nodes/zone-data";
import { NODE_TYPE_KEY } from "../spec/compile/arch-definitions";
import type { DiagramDirection, ZoneComposition } from "./run-elk";
import { effectiveZoneDirection } from "./zone-direction";
import { planCrosscuts, type CrosscutDecision } from "./crosscut";

const intent = (node: Node) => node.data as LayoutIntent;
/**
 * A person (`type: actor`, written or from a catalog entry). People line up together, facing
 * the systems they use: a catalog's `layoutRole: support` does not make one a support tier,
 * and no support takes one as its consumer by inference. Only a written `supports:` places
 * a person as support.
 */
const isPerson = (node: Node) => node.type === NODE_TYPE_KEY.actor;
export const crossDirection = (
  direction: DiagramDirection,
): DiagramDirection => (direction === "LR" ? "TB" : "LR");

/**
 * DG-117: what `planSemanticLayout` decided, for the plan trace (`layout-plan.ts`). Records
 * only; nothing here changes the layout.
 * - `tiers`: each support tier built under a parent (`undefined`: the root): the supported
 *   siblings (`targets`) and the siblings that support them (`services`).
 * - `inferred`: each zone with no written arrangement whose two zone children a flow joins,
 *   laid out as a start-aligned sequence; `order` is the order used, `swapped` when the main
 *   flow runs back from the second authored child to the first.
 * - `skipped`: parents whose written arrangement kept a sibling's support placement off.
 */
export interface SemanticDecisions {
  tiers: {
    parentId: string | undefined;
    targets: string[];
    services: string[];
  }[];
  inferred: { zone: string; order: [string, string]; swapped: boolean }[];
  skipped: (string | undefined)[];
  /** DG-122 C: the story acts applied at the root (`planActs`), when any. */
  acts?: ActsDecision;
  /** DG-232: the crosscut bars placed (`planCrosscuts`), when any. */
  crosscuts?: CrosscutDecision[];
  /** DG-233: the root stage columns applied (`planRootStages`), when any. */
  stages?: RootStagesDecision;
}

/**
 * DG-233: the root stages the plan applied. `columns`: the top-level ids per column, in column
 * order; `labels`: one per column; `written`: the ids whose stage was written; `partitions`:
 * root child id → its column, read by `applyActPartitions` (the same ELK partitioning acts use);
 * `actsOff`: true when acts were also given (stages win; acts are not applied).
 */
export interface RootStagesDecision {
  labels: readonly string[];
  columns: string[][];
  written: string[];
  partitions: Map<string, number>;
  actsOff?: true;
}

/** DG-233: the `rootStage` a compiled top-level node or zone carries, else undefined. */
export function nodeRootStage(node: Node): RootStageData | undefined {
  const value = (node.data as { rootStage?: unknown } | undefined)?.rootStage;
  if (typeof value !== "object" || value === null) return undefined;
  const { column, labels } = value as { column?: unknown; labels?: unknown };
  return typeof column === "number" && Array.isArray(labels)
    ? (value as RootStageData)
    : undefined;
}

/**
 * DG-233 — root stages: every shown top-level node and zone carrying a `rootStage` gets its
 * column as an ELK partition at the root, so the columns follow one another along the main
 * flow and every element sits in its own. Notes and hidden elements take no part.
 */
function planRootStages(
  planned: readonly Node[],
): RootStagesDecision | undefined {
  let labels: readonly string[] | undefined;
  const partitions = new Map<string, number>();
  const written: string[] = [];
  for (const node of planned) {
    if (node.parentId !== undefined || node.hidden) continue;
    const stage = nodeRootStage(node);
    if (!stage) continue;
    labels ??= stage.labels;
    partitions.set(node.id, stage.column);
    if (stage.written) written.push(node.id);
  }
  if (!labels) return undefined;
  const columns = labels.map(() => [] as string[]);
  for (const [id, column] of partitions) columns[column]?.push(id);
  return { labels, columns, written, partitions };
}

/**
 * DG-122 C: the acts the plan applied. `acts`: the top-level zone ids per act, in act order
 * (only the zones still at the root and shown); `groups`: the layout-only group of each act of
 * two or more zones (`undefined` for a one-zone act); `partitions`: root child id → its act,
 * read by `decorateElkGraph` (empty with one act: there is nothing to order).
 */
export interface ActsDecision {
  acts: string[][];
  inferred: boolean;
  groups: (string | undefined)[];
  partitions: Map<string, number>;
}

/** DG-122 C: the `act` a compiled top-level zone carries (compile-arch.ts), else undefined. */
export function zoneAct(
  node: Node,
): { index: number; slot: number; inferred?: true } | undefined {
  const act = (node.data as { act?: unknown } | undefined)?.act;
  if (typeof act !== "object" || act === null) return undefined;
  const { index, slot } = act as { index?: unknown; slot?: unknown };
  return typeof index === "number" && typeof slot === "number"
    ? (act as { index: number; slot: number; inferred?: true })
    : undefined;
}

/** DG-122 C: marks an act's layout-only group (`dissolveSemanticGroups` keeps ELK's places). */
export const ACT_GROUP_KEY = "actGroup";

/**
 * DG-122 C — story acts at the root. Every act of two or more top-level zones becomes one
 * layout-only `parallel` group: its zones are stacked across the main flow in act order, so
 * the act takes one rank band. Each act (its group, or its one zone) gets its act index as an
 * ELK partition at the root, so acts follow one another in order. A zone that is hidden, or
 * that a support tier already regrouped, takes no part. Zones in no act keep their place.
 */
function planActs(
  planned: Node[],
  direction: DiagramDirection,
  virtual: Set<string>,
  composition: Map<string, ZoneComposition>,
  taken: (id: string) => boolean,
): { nodes: Node[]; decision?: ActsDecision } {
  const byAct = new Map<number, Node[]>();
  let inferred = false;
  for (const node of planned) {
    if (node.parentId !== undefined || !isZoneNode(node)) continue;
    const act = zoneAct(node);
    if (!act) continue;
    inferred ||= act.inferred === true;
    byAct.set(act.index, [...(byAct.get(act.index) ?? []), node]);
  }
  if (byAct.size === 0) return { nodes: planned };
  const ordered = [...byAct.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, members]) =>
      [...members].sort((a, b) => zoneAct(a)!.slot - zoneAct(b)!.slot),
    );
  const groups: (string | undefined)[] = [];
  const parentOf = new Map<string, string>();
  const added = new Map<string, Node>();
  const order = new Map<string, string[]>();
  const partitions = new Map<string, number>();
  ordered.forEach((members, index) => {
    if (members.length < 2) {
      groups.push(undefined);
      partitions.set(members[0]!.id, index);
      return;
    }
    let id = `__act:${index}`;
    while (taken(id) || virtual.has(id)) id += ":";
    virtual.add(id);
    composition.set(id, { arrangement: "parallel", align: "start", act: true });
    added.set(members[0]!.id, {
      id,
      type: "arch/zone",
      position: { x: 0, y: 0 },
      data: {
        title: "",
        kind: "generic",
        owner: "customer",
        direction,
        arrangement: "parallel",
        align: "start",
        [ACT_GROUP_KEY]: true,
      },
    });
    for (const member of members) parentOf.set(member.id, id);
    order.set(
      id,
      members.map((m) => m.id),
    );
    groups.push(id);
    partitions.set(id, index);
  });
  // Rebuild the pre-order: a group takes its first zone's place, its zones follow in act order.
  const nodes = planned.map((n) =>
    parentOf.has(n.id) ? { ...n, parentId: parentOf.get(n.id) } : n,
  );
  for (const group of added.values()) nodes.push(group);
  const kids = new Map<string | undefined, Node[]>();
  for (const n of nodes)
    kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
  const out: Node[] = [];
  const visit = (parentId: string | undefined) => {
    let siblings = kids.get(parentId) ?? [];
    if (parentId === undefined) {
      // At the root: each group where its act's first zone was written.
      siblings = planned
        .filter((n) => n.parentId === undefined)
        .flatMap((n) => {
          const group = added.get(n.id);
          if (group) return [group];
          return parentOf.has(n.id) ? [] : [nodes.find((m) => m.id === n.id)!];
        });
    } else if (order.has(parentId)) {
      const want = order.get(parentId)!;
      siblings = [...siblings].sort(
        (a, b) => want.indexOf(a.id) - want.indexOf(b.id),
      );
    }
    for (const n of siblings) {
      out.push(n);
      visit(n.id);
    }
  };
  visit(undefined);
  return {
    nodes: out,
    decision: {
      acts: ordered.map((members) => members.map((m) => m.id)),
      inferred,
      groups,
      partitions: ordered.length > 1 ? partitions : new Map(),
    },
  };
}

/** Pure, vendor-neutral composition. Virtual groups never become deployment boundaries. */
export function planSemanticLayout(
  nodes: readonly Node[],
  edges: readonly Edge[],
  direction: DiagramDirection,
) {
  const decisions: SemanticDecisions = { tiers: [], inferred: [], skipped: [] };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string | undefined, Node[]>();
  for (const node of nodes)
    children.set(node.parentId, [...(children.get(node.parentId) ?? []), node]);
  const branch = (id: string, parent: string | undefined): Node | undefined => {
    let n = byId.get(id);
    while (n && n.parentId !== parent) n = byId.get(n.parentId ?? "");
    return n;
  };
  /** The effective direction `node` is placed in: its parent's (`zone-direction.ts`). */
  const effectiveDirection = (node: Node): DiagramDirection =>
    effectiveZoneDirection(byId, node.parentId, direction);
  const supports = new Map<string, string[]>();
  for (const node of nodes) {
    const own = intent(node);
    if (own.supports) {
      supports.set(
        node.id,
        own.supports.filter((id) => byId.has(id)),
      );
      continue;
    }
    if (own.layoutRole !== "support" || isPerson(node)) continue;
    const neighbors = new Set<string>();
    for (const edge of edges) {
      const a = branch(edge.source, node.parentId),
        b = branch(edge.target, node.parentId);
      const other = a?.id === node.id ? b : b?.id === node.id ? a : undefined;
      if (
        other &&
        other.id !== node.id &&
        !isPerson(other) &&
        // DG-232: a crosscut bar is no consumer of a support tier.
        !["support", "source", "crosscut"].includes(
          intent(other).layoutRole ?? "",
        ) &&
        !intent(other).supports?.length
      )
        neighbors.add(other.id);
    }
    if (neighbors.size) supports.set(node.id, [...neighbors].sort());
  }
  const virtual = new Set<string>();
  const replacements = new Map<string, Node>();
  const added: Node[] = [];
  const orders = new Map<string, string[]>();
  const composition = new Map<string, ZoneComposition>(
    nodes.filter(isZoneNode).map((n) => [n.id, n.data]),
  );
  const makeGroup = (
    parentId: string | undefined,
    dir: DiagramDirection,
    arrangement: "sequence" | "parallel",
    members: Node[],
  ): Node => {
    let id = `__semantic:${virtual.size}`;
    while (byId.has(id) || virtual.has(id)) id += ":";
    virtual.add(id);
    const node: Node = {
      id,
      type: "arch/zone",
      parentId,
      position: { x: 0, y: 0 },
      data: {
        title: "",
        kind: "generic",
        owner: "customer",
        direction: dir,
        arrangement,
        align: "start",
      },
    };
    added.push(node);
    composition.set(id, { arrangement, align: "start" });
    for (const member of members)
      replacements.set(member.id, {
        ...(replacements.get(member.id) ?? member),
        parentId: id,
      });
    return node;
  };
  for (const [parentId, siblings] of children) {
    if (parentId && composition.get(parentId)?.arrangement) {
      if (
        siblings.some((node) =>
          (supports.get(node.id) ?? []).some(
            (id) => id !== node.id && byId.get(id)?.parentId === parentId,
          ),
        )
      )
        decisions.skipped.push(parentId);
      continue;
    }
    const clusters: { targets: Set<string>; services: Node[] }[] = [];
    for (const node of siblings) {
      const targets = (supports.get(node.id) ?? []).filter(
        (id) =>
          id !== node.id &&
          byId.get(id)?.parentId === parentId &&
          !supports.get(id)?.length,
      );
      if (!targets.length) continue;
      const matching = clusters.filter((c) =>
        targets.some((id) => c.targets.has(id)),
      );
      const merged = { targets: new Set(targets), services: [node] };
      for (const cluster of matching) {
        cluster.targets.forEach((id) => merged.targets.add(id));
        merged.services.push(...cluster.services);
        clusters.splice(clusters.indexOf(cluster), 1);
      }
      clusters.push(merged);
    }
    for (const cluster of clusters) {
      const targets = siblings.filter((n) => cluster.targets.has(n.id));
      const services = siblings.filter((n) => cluster.services.includes(n));
      const dir = effectiveDirection(services[0]!);
      // Targets share one tier, supports the next tier across the main flow axis.
      const bundle = makeGroup(parentId, dir, "parallel", []);
      const target =
        targets.length === 1
          ? targets[0]!
          : makeGroup(bundle.id, dir, "sequence", targets);
      const support =
        services.length === 1
          ? services[0]!
          : makeGroup(bundle.id, dir, "sequence", services);
      orders.set(bundle.id, [target.id, support.id]);
      decisions.tiers.push({
        parentId,
        targets: targets.map((n) => n.id),
        services: services.map((n) => n.id),
      });
      for (const n of [target, support])
        replacements.set(n.id, {
          ...(replacements.get(n.id) ?? n),
          parentId: bundle.id,
        });
    }
  }
  let planned = [...nodes, ...added].map((n) => replacements.get(n.id) ?? n);
  const ordered: Node[] = [];
  const visit = (parentId: string | undefined) => {
    const siblings = planned.filter((n) => n.parentId === parentId);
    const order = orders.get(parentId ?? "");
    if (order)
      siblings.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    for (const n of siblings) {
      ordered.push(n);
      visit(n.id);
    }
  };
  visit(undefined);
  planned = ordered;
  // DG-232: each crosscut bar stacked before or after its parent's content (`crosscut.ts`).
  const crosscut = planCrosscuts(
    planned,
    byId,
    direction,
    virtual,
    composition,
  );
  if (crosscut.decisions.length) {
    planned = [...crosscut.nodes];
    decisions.crosscuts = crosscut.decisions;
  }
  // A pair of deployment siblings joined by a flow reads as a common tier. Respect explicit
  // arrangements. A pair no flow joins (two environments of one estate) stays unarranged:
  // a sequence would set them side by side and lift every connection into either one to
  // the parent's border; ordinary layout stacks them, and `peerBands` evens them out.
  for (const zone of nodes.filter(isZoneNode)) {
    if (zone.data.arrangement) continue;
    const siblings = planned.filter((n) => n.parentId === zone.id);
    if (
      siblings.length !== 2 ||
      !siblings.every(isZoneNode) ||
      siblings.some((n) => virtual.has(n.id))
    )
      continue;
    const [a, b] = siblings;
    const joined = edges.some((e) => {
      const ends = [
        branch(e.source, zone.id)?.id,
        branch(e.target, zone.id)?.id,
      ];
      return ends.includes(a!.id) && ends.includes(b!.id);
    });
    if (!joined) continue;
    const backwards = edges.some((e) => {
      const from = branch(
        e.data?.direction === "back" ? e.target : e.source,
        zone.id,
      );
      const to = branch(
        e.data?.direction === "back" ? e.source : e.target,
        zone.id,
      );
      return (
        from?.id === b!.id &&
        to?.id === a!.id &&
        e.data?.kind !== "control" &&
        e.data?.layoutRole !== "secondary"
      );
    });
    if (backwards) {
      const ai = planned.findIndex((n) => n.id === a!.id),
        bi = planned.findIndex((n) => n.id === b!.id);
      [planned[ai], planned[bi]] = [planned[bi]!, planned[ai]!];
    }
    composition.set(zone.id, { arrangement: "sequence", align: "start" });
    decisions.inferred.push({
      zone: zone.id,
      order: backwards ? [b!.id, a!.id] : [a!.id, b!.id],
      swapped: backwards,
    });
  }
  // DG-233: root stages take the root partitions; with them, acts are not applied.
  const staged = planRootStages(planned);
  if (staged) {
    if (planned.some((n) => n.parentId === undefined && zoneAct(n)))
      staged.actsOff = true;
    decisions.stages = staged;
    return { nodes: planned, virtual, composition, supports, decisions };
  }
  // DG-122 C: story acts at the root, last (a support tier may already have regrouped a zone).
  const acted = planActs(planned, direction, virtual, composition, (id) =>
    byId.has(id),
  );
  if (acted.decision) decisions.acts = acted.decision;
  planned = acted.nodes;
  return { nodes: planned, virtual, composition, supports, decisions };
}

/**
 * DG-120: a zone's `peers` intent for its direct zone children, read from the compiled zone
 * data field `peers` (`zonePeers`). `equal`: the children take one extent along the zone's
 * flow and share a leading border (the peer-band rule, also under an explicit arrangement).
 * `compare`: `equal` plus shared stage columns (`stageColumns`, DG-120 B). `free`: no band at
 * all, not even the automatic one.
 */
export type PeersMode = "equal" | "compare" | "free";
export const PEERS_MODES: readonly PeersMode[] = ["equal", "compare", "free"];

/** The `peers` written on a zone's data, or `undefined` (nothing or an unknown value). */
export function zonePeers(
  data: Readonly<Record<string, unknown>> | undefined,
): PeersMode | undefined {
  const value = data?.peers;
  return PEERS_MODES.includes(value as PeersMode)
    ? (value as PeersMode)
    : undefined;
}

/**
 * DG-120 (RS-09 proposal §3.4, "parallel-siblings default"): the `peers` mode unconnected
 * sibling zones of an `arrangement: parallel` zone take when it has no `peers` written.
 * `"equal"` bands them like the peers of a zone without an arrangement; `"free"` keeps the
 * behaviour before DG-120 (no band under any written arrangement). One constant so the
 * default can be switched without touching the rule.
 *
 * `"equal"` by owner decision (2026-10-10, DG-120 C): side-by-side sibling zones of a parallel
 * arrangement with no flow between them take one extent unless the author writes `peers:
 * free`. Switching it refreshed two frozen layout snapshots (the corpus
 * a vendor's SaaS component, technical LR and TB: `structured` and `unstructured`
 * take one width).
 */
export const PARALLEL_PEERS_DEFAULT: "equal" | "free" = "equal";

/**
 * Why a band applies: `equal` / `compare` written on the parent, `default` the parallel
 * default (`PARALLEL_PEERS_DEFAULT`), `inferred` the automatic rule for a parent with no
 * arrangement.
 */
export type PeerSource = "equal" | "compare" | "default" | "inferred";

/**
 * Stacked zone peers and the extent along their parent's flow they share. `ids` are every
 * member: all keep to the leading edge of their layer. `own` lists members of an automatic
 * band (`default`, `inferred`) that hold one rank along the flow (`singleRank`) beside a peer
 * that holds more: they keep their own extent; only the others take `extent`.
 */
export interface PeerBand {
  axis: "width" | "height";
  ids: string[];
  extent: number;
  source: PeerSource;
  own?: string[];
}

/** The members of `band` that take its extent. */
export const stretched = (band: Pick<PeerBand, "ids" | "own">): string[] =>
  band.ids.filter((id) => !band.own?.includes(id));

/**
 * A `peers` decision that proposed no band, for the plan trace (`peerBands`' `notes`):
 * - `settled`: the members (the stretched ones, `own` aside) already share one extent and
 *   a leading border; nothing to do. Pushed for written and default sets, and for an
 *   automatic set with an `own` member (so the trace tells why it was not stretched).
 * - `unstacked`: written `equal`/`compare`, but the layout did not stack the children
 *   across the flow (a `sequence` sets them one after another along it).
 * - `regrouped`: written `equal`/`compare` under a parent a support tier regrouped.
 */
export interface PeerNote {
  parentId: string | undefined;
  ids: string[];
  source: PeerSource;
  axis: "width" | "height";
  outcome: "settled" | "unstacked" | "regrouped";
  /** As `PeerBand.own`, and `settled`'s shared extent. */
  own: string[];
  extent: number;
}

/**
 * A laid node's extent along `axis`. ELK's result gives a zone its `width`/`height`; a leaf
 * keeps the box it came in with, and on the canvas that is React Flow's `measured` alone (the
 * app sets no leaf `width`/`height`). Reading only `width` there made every leaf zero-size: no
 * rank had members that overlap and the pads were the wrong size, so the stage pass never held
 * in the browser (DG-120 D), and no one-node zone counted as one rank (`singleRank`).
 */
const extentOf = (n: Node | undefined, axis: "width" | "height"): number =>
  n?.[axis] ?? n?.measured?.[axis] ?? 0;

const span = (n: Node, axis: "x" | "y", size: "width" | "height") => {
  const start = n.position[axis];
  return [start, start + extentOf(n, size)] as const;
};
const overlap = (a: readonly number[], b: readonly number[]) =>
  Math.min(a[1]!, b[1]!) - Math.max(a[0]!, b[0]!);

/**
 * Sibling boxes stacked across a flow whose extent is `axis` (`width`: LR, `height`: TB): every
 * pair shares more than 1 px of the flow's span and none overlaps across it.
 */
function stackedAcross(zones: readonly Node[], axis: "width" | "height") {
  const lr = axis === "width";
  const along = lr ? "x" : "y",
    across = lr ? "y" : "x",
    breadth = lr ? "height" : "width";
  return zones.every((a, i) =>
    zones
      .slice(i + 1)
      .every(
        (b) =>
          overlap(span(a, along, axis), span(b, along, axis)) > 1 &&
          overlap(span(a, across, breadth), span(b, across, breadth)) <= 0,
      ),
  );
}

/**
 * True when every visible box inside `zone` (each descendant with no visible child of its own:
 * a node, a collapsed or empty zone) shares one span along the flow (`axis`) with all the
 * others, by more than 1 px: the zone holds one rank, so nothing in it runs along the flow.
 * A one-node zone is the common case. `laid` as for `peerBands` (parent-relative positions).
 */
function singleRank(
  zone: Node,
  laid: readonly Node[],
  axis: "width" | "height",
): boolean {
  const along = axis === "width" ? "x" : "y";
  const kids = new Map<string, Node[]>();
  for (const n of laid) {
    if (n.hidden || n.parentId === undefined) continue;
    kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
  }
  const boxes: (readonly [number, number])[] = [];
  const walk = (id: string, offset: number) => {
    for (const child of kids.get(id) ?? []) {
      const start = offset + child.position[along];
      if (kids.has(child.id)) walk(child.id, start);
      else boxes.push([start, start + extentOf(child, axis)]);
    }
  };
  walk(zone.id, 0);
  if (!boxes.length) return false;
  const latestStart = Math.max(...boxes.map((b) => b[0]));
  const earliestEnd = Math.min(...boxes.map((b) => b[1]));
  return earliestEnd - latestStart > 1;
}

/**
 * Peer bands: the direct zone children of one parent (a zone or the root) that ELK stacked
 * across the parent's flow axis read as tiers of one estate — its environments, say — or as
 * the comparable alternatives of one story, so they share one extent along that axis: in LR
 * the widest one's width, in TB the tallest one's height. The parent's flow is its own
 * `direction`, else the nearest ancestor's, else the diagram's. `laid` is the authored tree
 * with ELK's boxes, each position relative to its authored parent. The set is every expanded
 * zone child ELK sized from its own children (`groups`); collapsed, hidden and empty zones are
 * not in it.
 *
 * DG-120: which parents get a band (`PeerSource`).
 * - `peers: equal` or `compare` written on the parent (`zonePeers`): always, under any
 *   arrangement and whether or not a flow joins two members.
 * - `peers: free` written: never.
 * - Nothing written: a parent with no arrangement (`inferred`, the rule since 2026-10-09) or
 *   with `arrangement: parallel` while `PARALLEL_PEERS_DEFAULT` is `"equal"` (`default`),
 *   either only when no flow joins two of the set. A `sequence` parent: never.
 * Never under a parent whose children a support tier regrouped (`skip`), nor unless every pair
 * is stacked.
 *
 * What an automatic band (`inferred`, `default`) evens out is the run of each member along the
 * flow, so tiers line up end to end. A member holding one rank along the flow (`singleRank`:
 * one node, or nodes side by side across the flow) beside a peer with several ranks has no run
 * to line up: stretching it to that peer's extent only draws an empty box (the one-node zone
 * 382 px tall beside a three-node TB sibling, DG-118's hand-over). It keeps its own extent
 * (`own`) and still keeps to the band's leading border. When every member holds one rank they
 * differ by a node's size at most and still share the widest extent (a tidy stack of boxes).
 * A written `equal`/`compare` stretches every member: the author asked for one extent.
 *
 * Stacked peers sit in one layer of their parent; a band keeps to that layer's leading edge
 * (`ElkRouting.zoneAlign`), so they also share a leading border. Returns only the sets whose
 * stretched extents or leading borders differ by more than 1 px; `layoutVisible` lays those out
 * once more, so every route stays ELK's own. A written or default decision that proposes no
 * band is pushed to `notes` (`PeerNote`) for the plan trace. `parallelDefault` is
 * `PARALLEL_PEERS_DEFAULT` unless a test passes another.
 */
export function peerBands(
  laid: readonly Node[],
  edges: readonly Edge[],
  direction: DiagramDirection,
  groups: ReadonlySet<string>,
  skip: ReadonlySet<string | undefined> = new Set(),
  notes: PeerNote[] = [],
  parallelDefault: "equal" | "free" = PARALLEL_PEERS_DEFAULT,
): PeerBand[] {
  const byId = new Map(laid.map((n) => [n.id, n]));
  const flow = (id: string | undefined): DiagramDirection =>
    effectiveZoneDirection(byId, id, direction);
  const branch = (id: string, parent: string | undefined) => {
    let n = byId.get(id);
    while (n && n.parentId !== parent) n = byId.get(n.parentId ?? "");
    return n?.id;
  };
  const peers = new Map<string | undefined, Node[]>();
  for (const n of laid) {
    if (!isZoneNode(n) || n.hidden || n.data.collapsed || !groups.has(n.id))
      continue;
    peers.set(n.parentId, [...(peers.get(n.parentId) ?? []), n]);
  }
  const bands: PeerBand[] = [];
  for (const [parentId, zones] of peers) {
    if (zones.length < 2) continue;
    const parent = byId.get(parentId ?? "");
    const written = zonePeers(parent?.data);
    const arrangement = parent?.data.arrangement;
    const source: PeerSource | undefined =
      written === "equal" || written === "compare"
        ? written
        : written === "free"
          ? undefined
          : !arrangement
            ? "inferred"
            : arrangement === "parallel" && parallelDefault === "equal"
              ? "default"
              : undefined;
    if (!source) continue;
    const ids = zones.map((n) => n.id);
    const axis = flow(parentId) === "LR" ? "width" : "height";
    const note = (outcome: PeerNote["outcome"], own: string[] = []) =>
      notes.push({
        parentId,
        ids,
        source,
        axis,
        outcome,
        own,
        extent: Math.max(...zones.map((n) => n[axis] ?? 0)),
      });
    const automatic = source === "inferred" || source === "default";
    if (skip.has(parentId)) {
      if (!automatic) note("regrouped");
      continue;
    }
    if (automatic) {
      const set = new Set(ids);
      const joined = edges.some((e) => {
        const a = branch(e.source, parentId),
          b = branch(e.target, parentId);
        return a !== b && set.has(a ?? "") && set.has(b ?? "");
      });
      if (joined) continue;
    }
    const along = axis === "width" ? "x" : "y";
    if (!stackedAcross(zones, axis)) {
      if (!automatic) note("unstacked");
      continue;
    }
    const single = automatic
      ? ids.filter((_, i) => singleRank(zones[i]!, laid, axis))
      : [];
    // Only beside a peer with a run: one-rank members alone differ by a node's size at most,
    // and one extent keeps such a stack of boxes tidy (as before DG-120).
    const own = single.length < ids.length ? single : [];
    const sized = zones.filter((n) => !own.includes(n.id));
    const extents = sized.map((n) => n[axis] ?? 0);
    const leading = zones.map((n) => n.position[along]);
    const extent = Math.max(0, ...extents);
    if (
      (extents.length && extent - Math.min(...extents) > 1) ||
      Math.max(...leading) - Math.min(...leading) > 1
    )
      bands.push({ axis, ids, extent, source, own });
    else if (source !== "inferred" || own.length) note("settled", own);
  }
  return bands;
}

/**
 * The bands a layout with their minimum sizes kept: members still stacked across their
 * parent's flow, the stretched ones (`stretched`) with one extent along it (within 1 px).
 * `laid` as for `peerBands`. A band ELK no longer stacked would only be forced to equal sizes,
 * so `layoutVisible` drops it.
 */
export function heldBands(
  laid: readonly Node[],
  bands: readonly PeerBand[],
): PeerBand[] {
  const byId = new Map(laid.map((n) => [n.id, n]));
  return bands.filter((band) => {
    const { axis, ids } = band;
    const zones = ids.map((id) => byId.get(id));
    if (zones.some((n) => !n)) return false;
    const present = zones as Node[];
    const extents = stretched(band).map((id) => byId.get(id)![axis] ?? 0);
    return (
      stackedAcross(present, axis) &&
      (!extents.length || Math.max(...extents) - Math.min(...extents) <= 1)
    );
  });
}

/**
 * DG-120 B: the stage of a compare group a node is written into, read from its compiled data
 * field `stage` (an integer from 1, or a name listed in its parent's parent's `stages`), as a
 * column index from 0; `undefined` when nothing usable is written. `names` is the compare
 * zone's `stages` list.
 */
export function nodeStage(
  data: Readonly<Record<string, unknown>> | undefined,
  names: readonly string[] | undefined,
): number | undefined {
  const value = data?.stage;
  if (typeof value === "number")
    return Number.isInteger(value) && value >= 1 ? value - 1 : undefined;
  if (typeof value === "string" && names) {
    const index = names.indexOf(value);
    return index < 0 ? undefined : index;
  }
  return undefined;
}

/**
 * DG-120 B: a compare zone's compiled `stages` field: an ordered list of stage names, or a
 * column count. Anything else (or nothing) is `undefined`: the columns are inferred.
 */
export function zoneStages(
  data: Readonly<Record<string, unknown>> | undefined,
): { names?: string[]; count: number } | undefined {
  const value = data?.stages;
  if (
    Array.isArray(value) &&
    value.length &&
    value.every((v) => typeof v === "string")
  )
    return { names: value as string[], count: value.length };
  if (typeof value === "number" && Number.isInteger(value) && value >= 1)
    return { count: value };
  return undefined;
}

/** Room a stage pass adds before and after one layer member along the flow (`ElkRouting.stagePads`). */
export interface StagePad {
  axis: "width" | "height";
  lead: number;
  trail: number;
}

/** One rank of a compared sibling: its direct children and the shared column it sits in. */
export interface StageRank {
  ids: string[];
  column: number;
  /** Where the rank sat along the flow in the layout it was read from (sibling-relative). */
  start: number;
  end: number;
}

/** How one compared sibling's ranks map onto the shared columns. */
export interface StageSibling {
  id: string;
  /** `authored`: at least one child has a `stage`; `inferred`: all from the layout's ranks. */
  source: "authored" | "inferred";
  ranks: StageRank[];
  /** Children with a written `stage` (id → column index from 0). */
  pinned: Record<string, number>;
}

/**
 * DG-120 B: the shared stage columns of one `peers: compare` zone (`stageColumns`): the
 * siblings that take part, the columns' start and width along the flow (relative to each
 * sibling's leading border; the band gives every sibling one), and the pads that move each
 * rank there. `unmet` names the siblings left out and why.
 */
export interface StagePlan {
  parentId: string | undefined;
  axis: "width" | "height";
  ids: string[];
  names?: string[];
  columns: number;
  start: number[];
  width: number[];
  siblings: StageSibling[];
  unmet: { id: string; reason: string }[];
  /** Authored child id → its pad (only children that move). */
  pads: Map<string, StagePad>;
  /** The extent along the flow the siblings take once padded (the stage pass's band). */
  extent: number;
}

/** Effective flow of `id` under the root `direction` (`zone-direction.ts`, DG-122). */
const flowOf = (
  byId: ReadonlyMap<string, Node>,
  id: string | undefined,
  direction: DiagramDirection,
): DiagramDirection => effectiveZoneDirection(byId, id, direction);

/**
 * DG-120 B — shared stage columns for the siblings of a `peers: compare` zone (RS-09 proposal
 * §3.1 `peers`, `stages`; §3.2 `stage`). `laid` as for `peerBands` (authored tree, positions
 * relative to the authored parent); `ids` the compared siblings (the band's members).
 *
 * Each sibling's direct visible children are grouped into ranks by where the layout put them
 * along the parent's flow (ELK centres a layer's nodes, so the members of one rank overlap
 * along the flow and two ranks never do): rank `j` is the sibling's `j`-th stage. A child's
 * written `stage` (`nodeStage`) pins its rank to that column. Columns: the zone's `stages`
 * (names or a count) when written, else as many as the most ranks or the highest written
 * stage. Unpinned ranks of a sibling: its first rank takes the first column and its last the
 * last, so the first and last nodes of every sibling line up; ranks between two pins are
 * spread evenly (rounded) between their columns. A sibling with fewer ranks than columns is
 * therefore stretched (two ranks over four columns: 1 → 1 and 2 → 4).
 *
 * Every column gets one width, the widest rank in it, and one start: the first column at the
 * latest first rank, each next one after the previous column's end plus the largest gap any
 * sibling keeps there (its labels need it), so no sibling gets closer than its layout had it.
 * The pads (`StagePad`) put each rank member centred in its column: `lead` adds the room up
 * to the column and half the width the member lacks, `trail` the other half.
 *
 * Left out (`unmet`): a sibling that flows across its parent (its ranks are not along the
 * flow), one whose rank holds children written into different stages, one whose written
 * stages do not rise with its ranks or exceed the written `stages`, and one with more ranks
 * than the written `stages`. Fewer than two siblings left: a plan with no columns' geometry
 * and no pads (`siblings` says it), so the caller can still report `unmet`.
 */
export function stageColumns(
  laid: readonly Node[],
  ids: readonly string[],
  axis: "width" | "height",
  direction: DiagramDirection,
): StagePlan {
  const byId = new Map(laid.map((n) => [n.id, n]));
  const parentId = byId.get(ids[0] ?? "")?.parentId;
  const parent = byId.get(parentId ?? "");
  const written = zoneStages(parent?.data);
  const names = written?.names;
  const along = axis === "width" ? "x" : "y";
  const parentFlow = axis === "width" ? "LR" : "TB";
  const unmet: StagePlan["unmet"] = [];
  const found: { id: string; ranks: Omit<StageRank, "column">[] }[] = [];
  const pinnedOf = new Map<string, Record<string, number>>();
  for (const id of ids) {
    if (flowOf(byId, id, direction) !== parentFlow) {
      unmet.push({ id, reason: "flows across its parent" });
      continue;
    }
    const kids = laid
      .filter((n) => n.parentId === id && !n.hidden)
      .map((n) => ({
        id: n.id,
        start: n.position[along],
        end: n.position[along] + extentOf(n, axis),
      }))
      .sort((a, b) => a.start - b.start || a.end - b.end);
    if (!kids.length) continue;
    const ranks: Omit<StageRank, "column">[] = [];
    for (const kid of kids) {
      const last = ranks.at(-1);
      if (last && Math.min(last.end, kid.end) - kid.start > 1) {
        last.ids.push(kid.id);
        last.end = Math.max(last.end, kid.end);
      } else ranks.push({ ids: [kid.id], start: kid.start, end: kid.end });
    }
    const pinned: Record<string, number> = {};
    for (const kid of kids) {
      const stage = nodeStage(byId.get(kid.id)?.data, names);
      if (stage !== undefined) pinned[kid.id] = stage;
    }
    pinnedOf.set(id, pinned);
    found.push({ id, ranks });
  }
  const highest = Math.max(
    0,
    ...found.flatMap(({ id, ranks }) => [
      ranks.length,
      ...Object.values(pinnedOf.get(id) ?? {}).map((c) => c + 1),
    ]),
  );
  const columns = written?.count ?? highest;
  const siblings: StageSibling[] = [];
  for (const { id, ranks } of found) {
    const pinned = pinnedOf.get(id) ?? {};
    const pins = ranks.map((rank) => [
      ...new Set(
        rank.ids.flatMap((kid) => (kid in pinned ? [pinned[kid]!] : [])),
      ),
    ]);
    if (pins.some((p) => p.length > 1)) {
      unmet.push({ id, reason: "one of its ranks is written into two stages" });
      continue;
    }
    if (ranks.length > columns) {
      unmet.push({
        id,
        reason: `it holds ${ranks.length} ranks, more than its ${columns} stages`,
      });
      continue;
    }
    if (Object.values(pinned).some((c) => c >= columns)) {
      unmet.push({
        id,
        reason: `a written stage lies past the ${columns} written stages`,
      });
      continue;
    }
    const anchors = new Map<number, number>();
    pins.forEach((p, r) => p.length && anchors.set(r, p[0]!));
    if (!anchors.has(0)) anchors.set(0, 0);
    if (ranks.length > 1 && !anchors.has(ranks.length - 1))
      anchors.set(ranks.length - 1, columns - 1);
    const known = [...anchors].sort((a, b) => a[0] - b[0]);
    const column = ranks.map((_, r) => {
      if (anchors.has(r)) return anchors.get(r)!;
      const [ra, ca] = known.filter(([k]) => k < r).at(-1)!;
      const [rb, cb] = known.find(([k]) => k > r)!;
      // The span between two anchors is anchored like the root stages (DG-233).
      return ca + rankColumn(r - ra, rb - ra + 1, cb - ca + 1);
    });
    if (column.some((c, r) => r > 0 && c <= column[r - 1]!)) {
      unmet.push({ id, reason: "its written stages do not follow its flow" });
      continue;
    }
    siblings.push({
      id,
      source: Object.keys(pinned).length ? "authored" : "inferred",
      ranks: ranks.map((rank, r) => ({ ...rank, column: column[r]! })),
      pinned,
    });
  }
  if (siblings.length < 2)
    return {
      parentId,
      axis,
      ids: [...ids],
      ...(names ? { names } : {}),
      columns,
      start: [],
      width: [],
      extent: 0,
      siblings,
      unmet,
      pads: new Map(),
    };
  const width = Array.from({ length: columns }, () => 0);
  const gaps: number[] = [];
  for (const { ranks } of siblings)
    ranks.forEach((rank, r) => {
      width[rank.column] = Math.max(width[rank.column]!, rank.end - rank.start);
      if (r > 0) gaps.push(rank.start - ranks[r - 1]!.end);
    });
  const minGap = Math.max(0, Math.min(...gaps));
  const start = Array.from({ length: columns }, () => 0);
  for (let c = 0; c < columns; c++) {
    let at = c > 0 ? start[c - 1]! + width[c - 1]! + minGap : 0;
    for (const { ranks } of siblings)
      ranks.forEach((rank, r) => {
        if (rank.column !== c) return;
        const prior = ranks[r - 1];
        at = Math.max(
          at,
          prior
            ? start[prior.column]! +
                width[prior.column]! +
                (rank.start - prior.end)
            : rank.start,
        );
      });
    start[c] = at;
  }
  const pads = new Map<string, StagePad>();
  for (const { ranks } of siblings)
    ranks.forEach((rank, r) => {
      const prior = ranks[r - 1];
      const lead =
        start[rank.column]! -
        (prior
          ? start[prior.column]! +
            width[prior.column]! +
            (rank.start - prior.end)
          : rank.start);
      for (const kid of rank.ids) {
        const spare = (width[rank.column]! - extentOf(byId.get(kid), axis)) / 2;
        if (lead + spare > 0.5 || spare > 0.5)
          pads.set(kid, { axis, lead: lead + spare, trail: spare });
      }
    });
  // The siblings' shared extent once padded: the latest column end plus the least room any
  // sibling kept after its last rank (the zone's own padding where content sized it).
  const ends = siblings.map(({ ranks }) => {
    const last = ranks.at(-1)!;
    return start[last.column]! + width[last.column]!;
  });
  const after = siblings.map(
    ({ id, ranks }) => extentOf(byId.get(id), axis) - ranks.at(-1)!.end,
  );
  return {
    parentId,
    axis,
    ids: [...ids],
    ...(names ? { names } : {}),
    columns,
    start,
    width,
    extent: Math.max(...ends) + Math.max(0, Math.min(...after)),
    siblings,
    unmet,
    pads,
  };
}

/**
 * Each column's centre along the flow per compared sibling in `laid` (as for `stageColumns`,
 * read the same way: the rank's members' span, its sibling's position added), and whether
 * every column's centres agree within 1 px. `layoutVisible` keeps a stage pass only then.
 */
export function heldStages(
  laid: readonly Node[],
  plan: StagePlan,
): { held: boolean; centres: Record<string, number>[] } {
  const byId = new Map(laid.map((n) => [n.id, n]));
  const along = plan.axis === "width" ? "x" : "y";
  const centres: Record<string, number>[] = Array.from(
    { length: plan.columns },
    () => ({}),
  );
  let present = true;
  for (const sibling of plan.siblings) {
    const zone = byId.get(sibling.id);
    if (!zone) {
      present = false;
      continue;
    }
    for (const rank of sibling.ranks) {
      const kids = rank.ids.map((id) => byId.get(id));
      if (kids.some((n) => !n)) {
        present = false;
        continue;
      }
      const lo = Math.min(...kids.map((n) => n!.position[along]));
      const hi = Math.max(
        ...kids.map((n) => n!.position[along] + extentOf(n, plan.axis)),
      );
      centres[rank.column]![sibling.id] = zone.position[along] + (lo + hi) / 2;
    }
  }
  const held =
    present &&
    centres.every((column) => {
      const values = Object.values(column);
      return (
        values.length < 2 || Math.max(...values) - Math.min(...values) <= 1
      );
    });
  return { held, centres };
}

/** Restore the authored parent and express each position relative to that parent. */
export function dissolveSemanticGroups(
  laid: readonly Node[],
  original: readonly Node[],
  virtual: ReadonlySet<string>,
): Node[] {
  const byId = new Map(
    laid.map((n) => [n.id, { ...n, position: { ...n.position } }]),
  );
  // Center a shared tier on the combined consumer extent without changing any real
  // deployment parent. Virtual containers already reserve the full bounding box.
  for (const id of virtual) {
    const group = byId.get(id);
    if (group?.data.arrangement !== "parallel") continue;
    // DG-122 C: an act's zones keep the leading border ELK aligned them to.
    if (group.data[ACT_GROUP_KEY]) continue;
    const axis = group.data.direction === "LR" ? "x" : "y";
    const dimension = axis === "x" ? "width" : "height";
    const children = [...byId.values()].filter((n) => n.parentId === id);
    const low = Math.min(...children.map((n) => n.position[axis]));
    const high = Math.max(
      ...children.map((n) => n.position[axis] + extentOf(n, dimension)),
    );
    for (const n of children)
      n.position[axis] = low + (high - low - extentOf(n, dimension)) / 2;
  }
  return original.map((node) => {
    const result = byId.get(node.id);
    if (!result) return node;
    const position = { ...result.position };
    for (
      let p = byId.get(result.parentId ?? "");
      p && virtual.has(p.id);
      p = byId.get(p.parentId ?? "")
    ) {
      position.x += p.position.x;
      position.y += p.position.y;
    }
    return { ...result, parentId: node.parentId, position };
  });
}
