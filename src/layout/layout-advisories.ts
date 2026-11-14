/**
 * DG-117 — layout advisories: deterministic findings about an architecture layout, each with
 * the numbers behind it and, where YAML that validates today can fix it, a suggested patch.
 * Read by the layout report (`layout-report.ts`); the same input gives the same list.
 *
 * Patch shape (`LayoutPatchOp`): a minimal, machine-applicable edit of the authored YAML,
 * addressed by element id, never by line:
 *
 *   { op: "remove", target: "formulation", key: "direction" }
 *   { op: "set", target: "formulation", key: "peers", value: "compare" }
 *   { op: "set", target: "analyst->chart", key: "labelMode", value: "short" }
 *
 * - `target` is a zone or node id (one id space, docs/dialect-v0.md §8), or a flow's compiled
 *   id `<from>-><to>`, with `#n` for the n-th flow between the same ends in written order
 *   (`compile-arch.ts`). A flow id names the flow whatever form it was written in (`a -> b`,
 *   `a -> b: label`, `{ from, to }`); `a <- b` keeps `from: a`, so its id is `a->b`.
 * - `op: "remove"` deletes `key` from that element; `op: "set"` writes `value` (a string, or a
 *   boolean for a boolean key) under `key`, adding or replacing it. A patch is the ordered
 *   list of ops; apply all of them.
 * - Patches use keys the dialect validates today (`peers`, a zone's `flow` and `direction`, a
 *   flow's `labelMode`; a zone's `collapsed` for the DG-235 budget folds).
 *   Elements imported from a referenced diagram get no patch: change them there.
 *
 * The findings:
 * - `peers.unequal` (warn): unconnected sibling zones of a parent with no `peers` written and
 *   no `arrangement: sequence` whose extents along the parent's flow still differ by more than
 *   25% after the layout. Since DG-120 the peer-band rule (`peerBands`, semantic-layout.ts)
 *   bands such siblings automatically (no arrangement, or `arrangement: parallel` through
 *   `PARALLEL_PEERS_DEFAULT`), except a member holding one rank along the flow beside a peer
 *   with several, which keeps its own extent; that member is not compared here either. What is
 *   left differs because the automatic rule could not hold, and the patch writes the parent's
 *   `peers`: `compare` when every compared sibling flows along the parent and holds at least
 *   two ranks (a chain of steps whose stages can share columns), else `equal`. A written
 *   `peers` (`equal`, `compare` or `free`) is the author's own call and gets no finding. Under
 *   `sequence` the siblings follow one another along the flow and are not compared. No patch
 *   when a child is a support (`layoutRole: support` or `supports:`): a support tier regroups
 *   the children, which switches peer bands off whatever `peers` says.
 * - `labels.growth` (warn): a zone whose extent along its flow is driven by connection labels:
 *   the labels of the flows it holds (both ends inside it, it the innermost such zone) reserve
 *   at least 30% of that extent, or one label cluster is longer than 110 px along the flow.
 *   ELK makes each label a layer of its own with a rank gap on each side, so a label reserves
 *   its own size plus one extra rank gap (32 px in LR, 24 px in TB; `RANK_SPACING`,
 *   run-elk.ts). DG-119 E: only labels ELK holds count (`labelPlacement: center`, or a caption
 *   several flows share); a `beside` label, the default, keeps at most `LABEL_RESERVE_MAX`. DG-119 B: the patch changes the `labelMode` of each flow there whose label is
 *   longer than one line of 16 characters; the full text stays in the file. Along an LR flow
 *   (width is the cost) a label drawn whole (`inline`) becomes `short`, at most two lines of
 *   16 characters; once every such label is `short`, they become `numbered` (a circled
 *   number on the line, the text in the legend). Along a TB flow the line count is the cost,
 *   which `short` does not lower for a label that wraps to two lines whole, so the patch goes
 *   straight to `numbered`. A flow's key, not the root's: the patch names elements by id, and
 *   the root has none.
 * - `direction.redundant` (info) / `direction.absolute` (warn): a zone with a written legacy
 *   `direction` and no `flow` (DG-122). Equal to its parent's effective direction in the
 *   layout's direction: redundant; different: it will not turn with the view. Both patch the
 *   key into the relative `flow` (`flowForDirection`, zone-direction.ts) computed under the
 *   file's own root direction (`authoredDirection`), so applying it never changes how the file
 *   draws as written, and the zone turns with the view from then on.
 * - `crosscut.candidate` (info, DG-232): a `layoutRole: support` zone inside a zone that every
 *   other child (two or more; notes and people aside) has a flow with, holding no zone deeper
 *   than one level, and named in no sibling's `supports`. The patch writes `layoutRole:
 *   crosscut` and `crosscut: after` (and removes its own `supports`), so it is drawn as one bar
 *   across them (`crosscut.ts`).
 *
 * Pure: no DOM, no React; its one runtime import is the pure direction rule.
 */
import { emphasisBudgetAdvisories } from "./emphasis-advisory";
import { effectiveZoneDirection, flowForDirection } from "./zone-direction";

export type LayoutDirection = "LR" | "TB";

export interface LayoutPatchOp {
  op: "remove" | "set";
  /** A zone or node id, or a flow id `<from>-><to>[#n]`. */
  target: string;
  key: string;
  /**
   * For `set` only; a boolean for a boolean key (DG-235: `collapsed: true`), a number for a
   * numbered stage (DG-233: `stage: 3` under `stages: 4`).
   */
  value?: string | boolean | number;
}

export interface LayoutAdvisory {
  /** `<rule>:<target>`, unique in one report. */
  id: string;
  rule:
    | "peers.unequal"
    | "labels.growth"
    | "direction.redundant"
    | "direction.absolute"
    // DG-235: the complexity budget (`complexity-budget.ts`).
    | "budget.nodes"
    | "budget.flows"
    | "budget.zones"
    | "emphasis.budget"
    // DG-232: a support zone every sibling uses (`crosscut.candidate`).
    | "crosscut.candidate"
    // DG-233: a written root stage against the flow order (`stage-band.ts`).
    | "stages.unmet";
  severity: "info" | "warn";
  /** The zone (or flow) the finding is about. */
  target: string;
  /** One plain sentence with the numbers. */
  message: string;
  /** Ordered ops; absent when no YAML that validates today fixes it. */
  patch?: LayoutPatchOp[];
}

export interface AdvisoryNode {
  id: string;
  type?: string;
  parentId?: string;
  hidden?: boolean;
  width?: number;
  height?: number;
  measured?: { width?: number; height?: number };
  /** Relative to its parent; `peers.unequal` reads a peer's ranks from its children's. */
  position?: { x: number; y: number };
  data?: Record<string, unknown>;
}

export interface AdvisoryEdge {
  id: string;
  source: string;
  target: string;
  hidden?: boolean;
  data?: Record<string, unknown>;
}

export interface AdvisoryInput {
  /** The direction the layout ran in (the view's, else the authored one). */
  direction: LayoutDirection;
  /**
   * DG-122: the file's own root direction, which a `flow` patch is computed under (a view
   * override must not change what the file means). Omitted: `direction`.
   */
  authoredDirection?: LayoutDirection;
  /** The laid-out scene (authored zones and nodes with their sizes). */
  nodes: readonly AdvisoryNode[];
  edges: readonly AdvisoryEdge[];
  /** Edge id → the label box ELK reserved (`DiagramLayoutResult.labelSizes`). */
  labelSizes: Readonly<Record<string, { width: number; height: number }>>;
  /** Ids imported from a referenced diagram (`ArchCompileView.inner`): no patch for them. */
  imported?: ReadonlySet<string>;
}

/** Thresholds, exported so tests and docs read the same numbers. */
export const ADVISORY_LIMITS = {
  peerExtentRatio: 0.25,
  labelShare: 0.3,
  labelClusterAlong: 110,
  labelChars: 16,
  rankGap: { LR: 32, TB: 24 } as Record<LayoutDirection, number>,
} as const;

const ZONE = "arch/zone";
const RULE_ORDER: LayoutAdvisory["rule"][] = [
  "peers.unequal",
  "labels.growth",
  "direction.redundant",
  "direction.absolute",
  "emphasis.budget",
  "crosscut.candidate",
];

const strip = (end: string) => String(end).split("::")[0]!;
const code = (id: string) => `\`${id}\``;
const px = (n: number) => `${Math.round(n)} px`;
const sizeOf = (n: AdvisoryNode, axis: "width" | "height") =>
  n[axis] ?? n.measured?.[axis] ?? 0;

/** `a`, `a and b`, `a, b and c`. */
const list = (items: readonly string[]) =>
  items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** Words a shortened label does not end on ("Collected results with" → "Collected results"). */
const TRAILING = new Set(
  "a an and as at by for from in into of on or the their its to via with".split(
    " ",
  ),
);

/**
 * `text` cut to whole words within `lines` lines of `chars` characters each, joined by single
 * spaces, without a trailing function word (`TRAILING`); a first word longer than one line is
 * cut and ends with "…". Equal to `text` with its whitespace collapsed when it already fits.
 */
export function shortenLabel(
  text: string,
  chars: number,
  lines: number,
): string {
  const words = text.split(/\s+/).filter(Boolean);
  const kept: string[] = [];
  let line = "";
  let used = 1;
  let cut = false;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length <= chars) {
      line = next;
      kept.push(word);
      continue;
    }
    const room = line !== "" && used < lines;
    if (room && word.length <= chars) {
      used++;
      line = word;
      kept.push(word);
      continue;
    }
    if (kept.length === 0) return `${word.slice(0, chars - 1)}…`;
    if (room) return [...kept, `${word.slice(0, chars - 1)}…`].join(" ");
    cut = true;
    break;
  }
  if (cut)
    while (kept.length > 1 && TRAILING.has(kept.at(-1)!.toLowerCase()))
      kept.pop();
  return kept.join(" ");
}

export function layoutAdvisories(input: AdvisoryInput): LayoutAdvisory[] {
  const { direction, labelSizes } = input;
  const imported = input.imported ?? new Set<string>();
  const nodes = input.nodes.filter((n) => !n.hidden);
  const edges = input.edges.filter((e) => !e.hidden);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const zones = nodes.filter((n) => n.type === ZONE);
  /** A legacy written `direction` the zone follows (none when it writes `flow`, DG-122). */
  const own = (n: AdvisoryNode | undefined): LayoutDirection | undefined => {
    const d = n?.data?.direction;
    return n?.data?.flow === undefined && (d === "LR" || d === "TB")
      ? d
      : undefined;
  };
  /** A zone's effective flow (`zone-direction.ts`) under `root`, the diagram's by default. */
  const flowOf = (
    id: string | undefined,
    root: LayoutDirection = direction,
  ): LayoutDirection => effectiveZoneDirection(byId, id, root);
  const authored = input.authoredDirection ?? direction;
  const ancestors = (id: string) => {
    const out: string[] = [];
    for (
      let p = byId.get(id)?.parentId;
      p !== undefined;
      p = byId.get(p)?.parentId
    )
      out.push(p);
    return out;
  };
  /** The direct child of `parent` that holds `id` (or is it). */
  const branch = (id: string, parent: string) => {
    let n = byId.get(id);
    while (n && n.parentId !== parent) n = byId.get(n.parentId ?? "");
    return n?.id;
  };
  const advisories: LayoutAdvisory[] = [];
  const patchFor = (ops: LayoutPatchOp[]) =>
    ops.length > 0 && ops.every((op) => !imported.has(op.target))
      ? ops
      : undefined;

  // a. Unequal peers the automatic peer-band rule could not even out (DG-120).
  /** How many ranks a zone's visible direct children form along `axis` (overlapping = one). */
  const ranksOf = (zone: AdvisoryNode, axis: "width" | "height") => {
    const along = axis === "width" ? "x" : "y";
    const spans = nodes
      .filter((n) => n.parentId === zone.id && n.position)
      .map((n) => {
        const start = n.position![along];
        return { start, end: start + sizeOf(n, axis) };
      })
      .sort((p, q) => p.start - q.start || p.end - q.end);
    let ranks = 0;
    let end = -Infinity;
    for (const span of spans) {
      if (Math.min(end, span.end) - span.start > 1)
        end = Math.max(end, span.end);
      else {
        ranks += 1;
        end = span.end;
      }
    }
    return ranks;
  };
  for (const parent of zones) {
    if (
      parent.data?.arrangement === "sequence" ||
      parent.data?.peers !== undefined ||
      parent.data?.collapsed
    )
      continue;
    const children = nodes.filter((n) => n.parentId === parent.id);
    const siblings = children.filter(
      (n) => n.type === ZONE && !n.data?.collapsed,
    );
    if (siblings.length < 2) continue;
    const ids = new Set(siblings.map((n) => n.id));
    const joined = edges.some((e) => {
      const a = branch(strip(e.source), parent.id);
      const b = branch(strip(e.target), parent.id);
      return a !== b && ids.has(a ?? "") && ids.has(b ?? "");
    });
    if (joined) continue;
    const flow = flowOf(parent.id);
    const axis = flow === "LR" ? "width" : "height";
    // As the band rule: a one-rank member beside a peer with a run keeps its own extent.
    const ranks = siblings.map((n) => ranksOf(n, axis));
    const runs = siblings.filter((_, i) => ranks[i]! > 1);
    const peers =
      runs.length && runs.length < siblings.length ? runs : siblings;
    if (peers.length < 2) continue;
    const extents = peers.map((n) => sizeOf(n, axis));
    const max = Math.max(...extents);
    const min = Math.min(...extents);
    if (max <= 0 || (max - min) / max <= ADVISORY_LIMITS.peerExtentRatio)
      continue;
    const support = children.some(
      (n) => n.data?.layoutRole === "support" || n.data?.supports !== undefined,
    );
    const mode = peers.every(
      (n) => flowOf(n.id) === flow && ranksOf(n, axis) > 1,
    )
      ? "compare"
      : "equal";
    const patch = support
      ? undefined
      : patchFor([{ op: "set", target: parent.id, key: "peers", value: mode }]);
    const sizes = list(peers.map((n, i) => `${code(n.id)} ${px(extents[i]!)}`));
    const fix =
      mode === "compare"
        ? "; `peers: compare` gives them one extent and lines up their stages in shared columns"
        : "; `peers: equal` gives them one extent";
    advisories.push({
      id: `peers.unequal:${parent.id}`,
      rule: "peers.unequal",
      severity: "warn",
      target: parent.id,
      message: `Zones ${sizes} are unconnected peers in ${code(parent.id)} with ${axis === "width" ? "widths" : "heights"} along its ${flow} flow that differ by ${Math.round((100 * (max - min)) / max)}%${patch ? fix : support ? "; a support tier regroups them, which switches peer bands off, so there is no patch" : ""}.`,
      ...(patch ? { patch } : {}),
    });
  }

  // b. Zones grown by their connection labels.
  const held = new Map<string, AdvisoryEdge[]>();
  for (const e of edges) {
    const size = labelSizes[e.id];
    if (!size) continue;
    const source = strip(e.source);
    const target = strip(e.target);
    if (!byId.has(source) || !byId.has(target)) continue;
    const up = new Set(ancestors(target));
    const holder = ancestors(source).find((z) => up.has(z));
    if (holder === undefined || byId.get(holder)?.type !== ZONE) continue;
    held.set(holder, [...(held.get(holder) ?? []), e]);
  }
  for (const zone of zones) {
    const flows = held.get(zone.id);
    if (!flows?.length) continue;
    const flow = flowOf(zone.id);
    const axis = flow === "LR" ? "width" : "height";
    const extent = sizeOf(zone, axis);
    if (extent <= 0) continue;
    const along = flows.map((e) => labelSizes[e.id]![axis]);
    const reserved = along.reduce(
      (s, v) => s + v + ADVISORY_LIMITS.rankGap[flow],
      0,
    );
    const longest = Math.max(...along);
    const share = reserved / extent;
    if (
      share < ADVISORY_LIMITS.labelShare &&
      longest <= ADVISORY_LIMITS.labelClusterAlong
    )
      continue;
    // DG-119 B: LR: `short` for long labels drawn whole, `numbered` once they are all
    // short. TB: `numbered` (two short lines are no fewer than two wrapped ones).
    const long = (e: AdvisoryEdge) => {
      const label = e.data?.label;
      return (
        typeof label === "string" &&
        [...label.split(/\s+/).filter(Boolean).join(" ")].length >
          ADVISORY_LIMITS.labelChars
      );
    };
    const mode = (e: AdvisoryEdge) => e.data?.labelMode ?? "inline";
    const inline = flows.filter((e) => mode(e) === "inline" && long(e));
    const next = flow === "LR" && inline.length > 0 ? "short" : "numbered";
    const targets =
      next === "short"
        ? inline
        : flows.filter((e) => mode(e) !== "numbered" && long(e));
    const ops: LayoutPatchOp[] = targets.map((e) => ({
      op: "set",
      target: e.id,
      key: "labelMode",
      value: next,
    }));
    const patch = patchFor(ops);
    const fix =
      next === "short"
        ? `\`labelMode: short\` (two lines of ${ADVISORY_LIMITS.labelChars} characters, the full text on hover) shrinks it`
        : "`labelMode: numbered` (a circled number on the line, the text in the legend) shrinks it";
    advisories.push({
      id: `labels.growth:${zone.id}`,
      rule: "labels.growth",
      severity: "warn",
      target: zone.id,
      message: `${code(zone.id)} is ${px(extent)} along its ${flow} flow, and the ${flows.length} connection ${flows.length > 1 ? "labels" : "label"} inside it reserve ${px(reserved)} of that (${Math.round(100 * share)}%, longest ${px(longest)}) because each label takes a layer of its own; ${patch ? fix : "every label is already within budget, so only fewer labels would shrink it"}.`,
      ...(patch ? { patch } : {}),
    });
  }

  // c. Written zone directions.
  for (const zone of zones) {
    const written = own(zone);
    if (!written) continue;
    const parentFlow = flowOf(zone.parentId);
    const parentName =
      zone.parentId !== undefined && byId.has(zone.parentId)
        ? `its parent ${code(zone.parentId)}`
        : "the diagram";
    // DG-122: the relative key that draws the file as written (under its own root direction).
    const flow = flowForDirection(written, flowOf(zone.parentId, authored));
    const patch = patchFor([
      { op: "remove", target: zone.id, key: "direction" },
      { op: "set", target: zone.id, key: "flow", value: flow },
    ]);
    const fix = patch
      ? `; write \`flow: ${flow}\` instead, which keeps the file's drawing and turns with the view`
      : "";
    if (written === parentFlow)
      advisories.push({
        id: `direction.redundant:${zone.id}`,
        rule: "direction.redundant",
        severity: "info",
        target: zone.id,
        message: `${code(zone.id)} writes \`direction: ${written}\`, the same as ${parentName}'s ${parentFlow} flow, so the key changes nothing here and only stops the zone from turning when the view's direction is switched${fix}.`,
        ...(patch ? { patch } : {}),
      });
    else
      advisories.push({
        id: `direction.absolute:${zone.id}`,
        rule: "direction.absolute",
        severity: "warn",
        target: zone.id,
        message: `${code(zone.id)} flows ${written} as written, across ${parentName}'s ${parentFlow} flow, and a written direction is absolute, so it will not turn when the view's direction is switched${fix}.`,
        ...(patch ? { patch } : {}),
      });
  }

  // e. DG-231: focal elements past the budget of two.
  advisories.push(...emphasisBudgetAdvisories(nodes, edges, patchFor));
  // f. DG-232: a support zone inside a zone that every other sibling has a flow with reads as
  // a cross-cutting concern: a crosscut bar draws it across them with one route.
  for (const zone of zones) {
    const data = zone.data ?? {};
    const parent =
      zone.parentId !== undefined ? byId.get(zone.parentId) : undefined;
    if (data.layoutRole !== "support" || parent?.type !== ZONE) continue;
    const childZones = zones.filter((z) => z.parentId === zone.id);
    if (childZones.some((z) => zones.some((g) => g.parentId === z.id)))
      continue;
    const siblings = nodes.filter(
      (n) =>
        n.parentId === parent.id &&
        n.id !== zone.id &&
        n.type !== "arch/note" &&
        n.type !== "arch/actor",
    );
    // A sibling that writes `supports:` naming it would make the crosscut invalid.
    if (
      siblings.some(
        (n) =>
          Array.isArray(n.data?.supports) && n.data.supports.includes(zone.id),
      )
    )
      continue;
    const flows = new Map<string, number>();
    for (const edge of edges) {
      const a = branch(strip(edge.source), parent.id),
        b = branch(strip(edge.target), parent.id);
      const other = a === zone.id ? b : b === zone.id ? a : undefined;
      if (other && other !== zone.id)
        flows.set(other, (flows.get(other) ?? 0) + 1);
    }
    if (siblings.length < 2 || !siblings.every((n) => flows.has(n.id)))
      continue;
    const count = [...flows.values()].reduce((sum, n) => sum + n, 0);
    const patch = patchFor([
      { op: "set", target: zone.id, key: "layoutRole", value: "crosscut" },
      { op: "set", target: zone.id, key: "crosscut", value: "after" },
      ...(Array.isArray(data.supports) && data.supports.length
        ? [{ op: "remove" as const, target: zone.id, key: "supports" }]
        : []),
    ]);
    advisories.push({
      id: `crosscut.candidate:${zone.id}`,
      rule: "crosscut.candidate",
      severity: "info",
      target: zone.id,
      message: `${code(zone.id)} supports every other child of ${code(parent.id)} (${siblings.length} of them, ${count} flows)${patch ? "; `layoutRole: crosscut` draws it as one bar across them, after their content, with the flows of each kind and label as one route" : ""}.`,
      ...(patch ? { patch } : {}),
    });
  }

  return advisories.sort(
    (a, b) =>
      RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule) ||
      (order.get(a.target) ?? -1) - (order.get(b.target) ?? -1) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
