/**
 * DG-117 — the architecture layout plan: authored hints → engine constraints, with a trace.
 *
 * `planArchitectureLayout` gathers the layout-intent decisions `layoutVisible` used to make
 * inline (note envelopes, the semantic plan with its support tiers and inferred sequences,
 * collapsed chips, per-zone directions) and returns the constraints ELK is handed, unchanged,
 * plus a per-zone trace: which rule fired and its effect in one plain sentence. Peer bands
 * depend on ELK's first pass, so the plan proposes them from that pass (`proposeBands`) and
 * records the outcome after the band passes (`recordBands`).
 *
 * Pure: no DOM, no React. The one measurement the plan needs (a collapsed zone's header
 * width) is injected by the caller. Must never import `state/diagram-store.ts` or
 * `interaction/component-preview.tsx` (an import cycle there is a TDZ error in tests).
 */
import type { Edge, Node } from "../compat/flow";
import { isZoneNode } from "../nodes/zone-data";
import type { LabelPlacementOutcome } from "./label-placement";
import type { CompactionMove } from "./compaction";
import { noteEnvelopes } from "./note-envelopes";
import {
  effectiveZoneDirection,
  ownZoneAxis,
  writesZoneAxis,
} from "./zone-direction";
import type { DiagramDirection, ZoneComposition } from "./run-elk";
import {
  crossDirection,
  dissolveSemanticGroups,
  peerBands,
  planSemanticLayout,
  stageColumns,
  stretched,
  zonePeers,
  type PeerBand,
  type StagePlan,
  type PeerNote,
  type PeerSource,
} from "./semantic-layout";

/** Stable ids of the rules a plan trace names (architecture and marketecture). */
export const LAYOUT_RULES = {
  /** The diagram's own flow direction (the view's `direction`). */
  directionRoot: "direction.root",
  /** A zone with its own `direction:`. */
  directionAuthored: "direction.authored",
  /** A zone that follows its nearest ancestor's direction, else the diagram's. */
  directionInherited: "direction.inherited",
  arrangementSequence: "arrangement.sequence",
  arrangementParallel: "arrangement.parallel",
  /** Two zone children joined by a flow, laid out as a start-aligned sequence. */
  arrangementInferred: "arrangement.inferred",
  /** The inferred sequence put the second authored child first (the flow runs back). */
  orderBackflow: "order.backflow",
  alignStart: "align.start",
  alignCenter: "align.center",
  /** `align` written on a zone without an arrangement: it has no effect. */
  alignIgnored: "align.ignored",
  /** A support tier from `layoutRole: support` (targets inferred from flows). */
  layoutRoleSupport: "layoutRole.support",
  /** A support tier from written `supports:` lists. */
  supportsAuthored: "supports.authored",
  /** Support placement kept off by a written arrangement. */
  supportsSkipped: "supports.skipped",
  /** Flows with `layoutRole: primary` keep the strongest pull along the flow. */
  layoutRolePrimary: "layoutRole.primary",
  /** Flows with `layoutRole: secondary` give way to the main flow. */
  layoutRoleSecondary: "layoutRole.secondary",
  /** Control, access and network flows give way to the main flow by their kind. */
  flowKindSecondary: "flow.kind-secondary",
  /** A note anchored beside a node or zone: space reserved before ranking. */
  notesEnvelope: "notes.envelope",
  /** A stack that defined a zone's extent across the flow slid into free room beside its layer. */
  compactionStack: "compaction.stack",
  /** A compaction that would have collided, or cost a label for too little, was dropped. */
  compactionDropped: "compaction.dropped",
  /** A compaction kept although a label fell back to numbered: it saved enough. */
  compactionNumbered: "compaction.numbered",
  /** DG-118 C: notes on a `notes: margin` zone's children, outside it at its leading border. */
  notesMargin: "notes.margin",
  /** A collapsed zone drawn as a chip, at least as wide as its header. */
  collapsedChip: "collapsed.chip",
  /** Stacked zone peers no flow joins given one extent and leading border. */
  peersBand: "peers.band",
  /** A proposed peer band ELK no longer stacked alike; the earlier layout stands. */
  peersDropped: "peers.dropped",
  /** DG-120: written `peers: equal`: the child zones share one extent along the flow. */
  peersEqual: "peers.equal",
  /** DG-120: written `peers: compare`: `equal` plus shared stage columns (`stages.*`). */
  peersCompare: "peers.compare",
  /** DG-120: unconnected children of `arrangement: parallel` banded by default. */
  peersDefault: "peers.default",
  /** DG-120: written `peers: free`: no peer band under the zone. */
  peersFree: "peers.free",
  /** DG-120: a one-rank member of an automatic band keeps its own extent. */
  peersSingleRank: "peers.single-rank",
  /** DG-120: written `peers` that the layout could not apply (not stacked, regrouped). */
  peersUnmet: "peers.unmet",
  /** DG-120 B: the compared child zones share stage columns along the flow. */
  stagesShared: "stages.shared",
  /** DG-120 B: a compared child zone's stages, written on its nodes (`stage`). */
  stagesAuthored: "stages.authored",
  /** DG-120 B: a compared child zone's stages, inferred from the layout's ranks. */
  stagesInferred: "stages.inferred",
  /** DG-120 B: stage columns that could not be applied (a child zone left out, or none). */
  stagesUnmet: "stages.unmet",
  /** DG-119 C: a `labelPlacement: beside` label placed beside its route, outside ELK. */
  labelsBeside: "labels.beside",
  /** DG-119 C: a `labelPlacement: turn` label placed at the outside corner of a bend. */
  labelsTurn: "labels.turn",
  /** DG-119 C: a `beside`/`turn` label with no clear place, drawn as `numbered` instead. */
  labelsFallback: "labels.fallback",
  /** DG-122 C: written root `acts`: each act one band along the flow, in act order. */
  actsWritten: "acts.written",
  /** DG-122 C: acts inferred from story steps whose targets are all top-level zones. */
  actsInferred: "acts.inferred",
  /** DG-233: the root stages band: one ELK partition per column, along the main flow. */
  stagesRootColumns: "stages.root.columns",
  /** DG-233: top-level elements whose root stage is written (`stage`). */
  stagesRootWritten: "stages.root.written",
  /** DG-233: top-level elements whose root stage follows from their place along the flows. */
  stagesRootInferred: "stages.root.inferred",
  /** DG-233: root stages columns no top-level element sits in (the band still names them). */
  stagesRootEmpty: "stages.root.empty",
  /** DG-233: root stages and acts both given: the stages apply, the acts do not. */
  stagesRootActsOff: "stages.root.acts-off",
  /** DG-232: a `layoutRole: crosscut` bar set before its parent's content (`crosscut: before`). */
  crosscutBefore: "crosscut.before",
  /** DG-232: a `layoutRole: crosscut` bar set after its parent's content (the default). */
  crosscutAfter: "crosscut.after",
  /** DG-232: a bar widened (LR) or lengthened (TB) to its parent's content. */
  crosscutStretched: "crosscut.stretched",
  /** DG-232: flows every listed sibling has with a bar, drawn as one route and one label. */
  crosscutLifted: "crosscut.lifted",
  /** DG-234: a zone the root `overview.fold` hint folds at the balanced or simplified level. */
  detailFoldHint: "detail.fold.hint",
  /** DG-234: a zone folded at the balanced or simplified level to keep within its leaf budget. */
  detailFoldAuto: "detail.fold.auto",
} as const;

export type LayoutRuleId = (typeof LAYOUT_RULES)[keyof typeof LAYOUT_RULES];

/** One rule that fired: its stable id and its effect in one plain sentence. */
export interface LayoutPlanEntry {
  rule: string;
  detail: string;
}

/**
 * Zone id → the rules that fired for it, in the order they apply. The diagram itself is
 * `LAYOUT_PLAN_ROOT`, listed first; then every visible authored zone in document order.
 * Layout-only groups never appear: what they do is told on the authored zone that holds them.
 */
export type LayoutPlanTrace = Record<string, LayoutPlanEntry[]>;

/** Trace key of the diagram itself (not a valid authored id: ids are lower-case kebab). */
export const LAYOUT_PLAN_ROOT = "$root";

export interface ArchitectureLayoutConstraints {
  /** What ELK lays out: the visible nodes with layout-only groups and collapsed chip widths. */
  nodes: Node[];
  /** The visible authored nodes without anchored notes (the authored tree ELK's boxes map to). */
  main: Node[];
  /** Layout-only groups (support tiers and note envelopes): never rendered. */
  virtual: Set<string>;
  /** Zone id → arrangement and alignment, written or inferred. */
  composition: Map<string, ZoneComposition>;
  /** Zone id → its own direction (the layout-only groups included). */
  zoneDirection: Map<string, DiagramDirection>;
  /** Collapsed zone id → its chip width (header minimum). */
  chipWidth: Map<string, number>;
  /** Authored parents whose children a support tier regrouped: no peer band under them. */
  regrouped: Set<string | undefined>;
  /** The note envelopes (`noteEnvelopes`): layout handles and `restore` after ELK. */
  annotations: ReturnType<typeof noteEnvelopes>;
  /** The semantic plan (`planSemanticLayout`) over `main`. */
  semantic: ReturnType<typeof planSemanticLayout>;
}

export interface ArchitectureLayoutPlan {
  constraints: ArchitectureLayoutConstraints;
  trace: LayoutPlanTrace;
  /** Peer bands from ELK's first pass (`laid`: its nodes, layout-only groups still in). */
  proposeBands(
    laid: readonly Node[],
    edges: readonly Edge[],
    groups: ReadonlySet<string>,
  ): PeerBand[];
  /** Record the band outcome in `trace`: `held` (with ELK's extents) kept, the rest dropped. */
  recordBands(proposed: readonly PeerBand[], held: readonly PeerBand[]): void;
  /**
   * DG-120 B: stage columns (`stageColumns`) for every `peers: compare` zone whose children
   * a held band covers or that already shared one extent (`settled`); `laid` as for
   * `proposeBands`, from the layout the band passes kept.
   */
  proposeStages(laid: readonly Node[], held: readonly PeerBand[]): StagePlan[];
  /**
   * Record the stage outcome: each plan with whether the stage pass held it (`heldStages`)
   * and the column centres it measured, relative to the compare zone.
   */
  /**
   * Record the compaction (`compactLayout`) in `trace`: one entry per stack moved, or, when
   * `lost` names the flows whose labels the compaction would have cost, one entry that the
   * layout before stands.
   */
  recordCompaction(
    moves: readonly CompactionMove[],
    outcome: {
      /** The compacted layout stands. */
      kept: boolean;
      /** Flows whose label the compaction turned numbered. */
      numbered: readonly string[];
      /** The compaction put a label over a box or a route, or a route through a box. */
      collided: boolean;
      /** The share of the extent across the flow the compaction saves. */
      saved: number;
    },
  ): void;
  recordStages(
    outcomes: readonly {
      plan: StagePlan;
      held: boolean;
      centres: readonly number[];
    }[],
  ): void;
  /**
   * DG-119 C: record each `beside`/`turn` label's outcome (`placeLabels`) on the innermost
   * zone that holds both of the flow's ends (the diagram when none does).
   */
  recordLabels(
    outcomes: readonly LabelPlacementOutcome[],
    edges: readonly Edge[],
  ): void;
}

export interface ArchitecturePlanOptions {
  direction: DiagramDirection;
  noteAnchors: Readonly<Record<string, string>>;
  /**
   * A collapsed zone's header minimum width; `byId` is the semantic plan's nodes (a zone's
   * parent may be a layout-only group). The caller measures; the plan stays DOM-free.
   */
  collapsedHeaderWidth: (
    zone: Node,
    byId: ReadonlyMap<string, Node>,
    childCount: number,
  ) => number;
}

/**
 * Zone id → the axis it sets itself: a legacy `direction:` as written, or (DG-122) its `flow`
 * resolved against its parent's effective direction under `root` (`zone-direction.ts`). Zones
 * that set neither are absent (they inherit).
 */
export function zoneDirections(
  nodes: readonly Node[],
  root: DiagramDirection,
): Map<string, DiagramDirection> {
  const out = new Map<string, DiagramDirection>();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    if (!isZoneNode(node) || !writesZoneAxis(node.data)) continue;
    const own = ownZoneAxis(
      node.data,
      effectiveZoneDirection(byId, node.parentId, root),
    );
    if (own) out.set(node.id, own);
  }
  return out;
}

const LIST_MAX = 5;
/** `a`, `a and b`, `a, b and c`, … with at most five names. */
const names = (ids: readonly string[]): string => {
  const quoted = ids.map((id) => `\`${id}\``);
  if (quoted.length > LIST_MAX)
    return `${quoted.slice(0, LIST_MAX).join(", ")} and ${quoted.length - LIST_MAX} more`;
  return quoted.length < 2
    ? (quoted[0] ?? "")
    : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
};
const flowName = (edge: Edge) => `${edge.source}→${edge.target}`;
const extentWord = (axis: "width" | "height") =>
  axis === "width" ? "width" : "height";
const PEER_RULE: Record<PeerSource, string> = {
  inferred: LAYOUT_RULES.peersBand,
  default: LAYOUT_RULES.peersDefault,
  equal: LAYOUT_RULES.peersEqual,
  compare: LAYOUT_RULES.peersCompare,
};
/** What a peer band (or a settled set) shares, in one clause. */
const shares = (
  band: Pick<PeerBand, "axis" | "ids" | "own" | "extent">,
  settled = false,
): string => {
  const what =
    stretched(band).length > 1
      ? `one ${extentWord(band.axis)} of ${Math.round(band.extent)} px and a leading border`
      : "a leading border";
  return `${settled ? "already share" : "share"} ${what}`;
};
/** Why a band applies, for its sentence. */
const peerReason = (source: PeerSource, ids: readonly string[]): string =>
  source === "inferred"
    ? `Zones ${names(ids)}, which no flow joins, are stacked across the flow and`
    : source === "default"
      ? `Zones ${names(ids)}, which no flow joins, sit side by side under \`arrangement: parallel\` (by default; write \`peers: free\` to opt out) and`
      : source === "compare"
        ? `\`peers: compare\`: zones ${names(ids)}`
        : `\`peers: equal\`: zones ${names(ids)}`;

/**
 * The plan for one ELK layout of the visible graph. `nodes` and `edges` are the whole
 * scene: hidden ones are left out here, as `layoutVisible` always did (a collapsed zone's
 * chip still counts its hidden children).
 */
export function planArchitectureLayout(
  nodes: readonly Node[],
  edges: readonly Edge[],
  options: ArchitecturePlanOptions,
): ArchitectureLayoutPlan {
  const { direction } = options;
  const originalShown = nodes.filter((node) => !node.hidden);
  const shownEdgesAll = edges.filter((e) => !e.hidden);
  const annotations = noteEnvelopes(
    originalShown,
    options.noteAnchors,
    direction,
    nodes,
  );
  const semantic = planSemanticLayout(
    annotations.main,
    shownEdgesAll,
    direction,
  );
  const semanticById = new Map(semantic.nodes.map((node) => [node.id, node]));
  const chipWidth = new Map<string, number>();
  const measured = semantic.nodes.map((node) => {
    if (
      !isZoneNode(node) ||
      !node.data.collapsed ||
      !node.width ||
      !node.height
    )
      return node;
    const header = options.collapsedHeaderWidth(
      node,
      semanticById,
      nodes.filter((child) => child.parentId === node.id).length,
    );
    const width = Math.max(node.width, header);
    chipWidth.set(node.id, width);
    return { ...node, width, measured: { width, height: node.height } };
  });
  const shown = annotations.plan(measured);
  const virtual = new Set([...semantic.virtual, ...annotations.virtual]);
  const composition = new Map([
    ...semantic.composition,
    ...annotations.composition,
  ]);
  const authoredParent = new Map(
    annotations.main.map((node) => [node.id, node.parentId]),
  );
  const regrouped = new Set(
    semantic.nodes
      .filter(
        (node) =>
          authoredParent.has(node.id) &&
          node.parentId !== authoredParent.get(node.id),
      )
      .map((node) => authoredParent.get(node.id)),
  );
  const constraints: ArchitectureLayoutConstraints = {
    nodes: shown,
    main: annotations.main,
    virtual,
    composition,
    zoneDirection: zoneDirections(shown, direction),
    chipWidth,
    regrouped,
    annotations,
    semantic,
  };

  // ── The trace ───────────────────────────────────────────────────────────────────────
  const byId = new Map(originalShown.map((node) => [node.id, node]));
  const zones = originalShown.filter(isZoneNode);
  const trace: LayoutPlanTrace = { [LAYOUT_PLAN_ROOT]: [] };
  for (const zone of zones) trace[zone.id] = [];
  const add = (zone: string | undefined, rule: string, detail: string) => {
    const key =
      zone !== undefined && trace[zone] !== undefined ? zone : LAYOUT_PLAN_ROOT;
    trace[key]!.push({ rule, detail });
  };
  const flowOf = (id: string | undefined): DiagramDirection =>
    effectiveZoneDirection(byId, id, direction);
  const source = (id: string | undefined): string => {
    for (let n = byId.get(id ?? ""); n; n = byId.get(n.parentId ?? "")) {
      if (writesZoneAxis(n.data)) return `zone \`${n.id}\``;
    }
    return "the diagram";
  };
  const childrenOf = (id: string) =>
    annotations.main.filter((node) => node.parentId === id);

  add(undefined, LAYOUT_RULES.directionRoot, `The diagram flows ${direction}.`);
  const inferred = new Map(semantic.decisions.inferred.map((i) => [i.zone, i]));
  for (const zone of zones) {
    const parentFlow = flowOf(zone.parentId);
    const relative = zone.data.flow;
    const own = ownZoneAxis(zone.data, parentFlow);
    if (relative === "along" || relative === "across")
      add(
        zone.id,
        LAYOUT_RULES.directionAuthored,
        `Flows ${own} as written (\`flow: ${relative}\`), ${relative} its parent's ${parentFlow} flow.`,
      );
    else if (own === "LR" || own === "TB")
      add(
        zone.id,
        LAYOUT_RULES.directionAuthored,
        own === parentFlow
          ? `Flows ${own} as written, the same as its parent.`
          : `Flows ${own} as written, across its parent's ${parentFlow} flow.`,
      );
    else
      add(
        zone.id,
        LAYOUT_RULES.directionInherited,
        `Flows ${parentFlow}, inherited from ${source(zone.parentId)}.`,
      );
    const flow = flowOf(zone.id);
    const count = childrenOf(zone.id).length;
    const arrangement = zone.data.arrangement;
    if (arrangement === "parallel")
      add(
        zone.id,
        LAYOUT_RULES.arrangementParallel,
        `Its ${count} children are laid out side by side across the ${flow} flow (in ${crossDirection(flow)}), each keeping its own flow.`,
      );
    else if (arrangement === "sequence")
      add(
        zone.id,
        LAYOUT_RULES.arrangementSequence,
        `Its ${count} children follow one another along the ${flow} flow, in written order.`,
      );
    const guess = inferred.get(zone.id);
    if (guess) {
      add(
        zone.id,
        LAYOUT_RULES.arrangementInferred,
        `Its two zones ${names(guess.order)} are joined by a flow, so they follow one another along the ${flow} flow with a shared leading border.`,
      );
      if (guess.swapped)
        add(
          zone.id,
          LAYOUT_RULES.orderBackflow,
          `\`${guess.order[0]}\` comes first because the main flow runs from it to \`${guess.order[1]}\`.`,
        );
    }
    if (zonePeers(zone.data) === "free")
      add(
        zone.id,
        LAYOUT_RULES.peersFree,
        "`peers: free`: its child zones keep their own sizes; no peer band applies.",
      );
    const align = zone.data.align;
    if (align && !arrangement && !guess)
      add(
        zone.id,
        LAYOUT_RULES.alignIgnored,
        `\`align: ${align}\` has no effect without an arrangement.`,
      );
    else if (align === "start")
      add(
        zone.id,
        LAYOUT_RULES.alignStart,
        "Its children share one leading border.",
      );
    else if (align === "center")
      add(
        zone.id,
        LAYOUT_RULES.alignCenter,
        "Its children are centred across the flow.",
      );
  }
  for (const tier of semantic.decisions.tiers) {
    const authored = tier.services.every(
      (id) => (byId.get(id)?.data as { supports?: unknown }).supports,
    );
    add(
      tier.parentId,
      authored ? LAYOUT_RULES.supportsAuthored : LAYOUT_RULES.layoutRoleSupport,
      `${names(tier.services)} ${tier.services.length > 1 ? "support" : "supports"} ${names(tier.targets)} and ${tier.services.length > 1 ? "sit" : "sits"} in a tier across the ${flowOf(tier.parentId)} flow${authored ? " (written `supports:`)" : " (`layoutRole: support`)"}.`,
    );
  }
  const acts = semantic.decisions.acts;
  if (acts)
    add(
      undefined,
      acts.inferred ? LAYOUT_RULES.actsInferred : LAYOUT_RULES.actsWritten,
      `${acts.acts.length === 1 ? "One act" : `${acts.acts.length} acts`} ${acts.inferred ? "from the story" : "(written `acts`)"}, each one band along the flow: ${acts.acts.map((act) => names(act)).join("; then ")}.`,
    );
  const staged = semantic.decisions.stages; // DG-233
  if (staged) {
    add(
      undefined,
      LAYOUT_RULES.stagesRootColumns,
      `${staged.labels.length} stage columns along the ${direction} flow (root \`stages\`): ${staged.labels
        .map(
          (label, i) =>
            `${label} (${names(staged.columns[i] ?? []) || "empty"})`,
        )
        .join("; ")}.`,
    );
    if (staged.written.length)
      add(
        undefined,
        LAYOUT_RULES.stagesRootWritten,
        `${names(staged.written)} ${staged.written.length > 1 ? "sit in their" : "sits in its"} written \`stage\`.`,
      );
    const inferred = [...staged.partitions.keys()].filter(
      (id) => !staged.written.includes(id),
    );
    if (inferred.length)
      add(
        undefined,
        LAYOUT_RULES.stagesRootInferred,
        `${names(inferred)} ${inferred.length > 1 ? "take their columns" : "takes its column"} from ${inferred.length > 1 ? "their places" : "its place"} along the flows.`,
      );
    const empty = staged.labels.filter((_, i) => !staged.columns[i]?.length);
    if (empty.length)
      add(
        undefined,
        LAYOUT_RULES.stagesRootEmpty,
        `No top-level element sits in ${empty.map((l) => `\`${l}\``).join(", ")}; the band still names ${empty.length > 1 ? "them" : "it"}.`,
      );
    if (staged.actsOff)
      add(
        undefined,
        LAYOUT_RULES.stagesRootActsOff,
        "Root `stages` place the top-level zones, so story acts are not applied.",
      );
  }
  for (const bar of semantic.decisions.crosscuts ?? [])
    add(
      bar.crosscut,
      bar.placement === "before"
        ? LAYOUT_RULES.crosscutBefore
        : LAYOUT_RULES.crosscutAfter,
      `A bar ${bar.placement} the content of \`${bar.parentId}\` (${names(bar.content)}), across its ${bar.direction} flow (\`layoutRole: crosscut\`).`,
    );
  for (const parent of semantic.decisions.skipped)
    add(
      parent,
      LAYOUT_RULES.supportsSkipped,
      "Support placement is off here: the written arrangement wins.",
    );
  const notesByAnchor = new Map<string, string[]>();
  for (const [noteId, anchorId] of Object.entries(options.noteAnchors)) {
    const note = byId.get(noteId),
      anchor = byId.get(anchorId);
    if (!note || !anchor || note.parentId !== anchor.parentId) continue;
    notesByAnchor.set(anchorId, [
      ...(notesByAnchor.get(anchorId) ?? []),
      noteId,
    ]);
  }
  for (const [anchorId, notes] of notesByAnchor) {
    const anchor = byId.get(anchorId)!;
    add(
      anchor.parentId,
      LAYOUT_RULES.notesEnvelope,
      `${notes.length > 1 ? "Notes" : "Note"} ${names(notes)} ${notes.length > 1 ? "sit" : "sits"} beside \`${anchorId}\`; space is reserved across the ${flowOf(anchor.parentId)} flow before ranking.`,
    );
  }
  for (const [zoneId, notes] of annotations.margin) {
    const flow = annotations.directions.get(zoneId) ?? direction;
    add(
      zoneId,
      LAYOUT_RULES.notesMargin,
      `${notes.length > 1 ? "Notes" : "Note"} ${names(notes)} ${notes.length > 1 ? "sit" : "sits"} in the margin ${flow === "TB" ? "above" : "left of"} the zone, beside its leading border in the parent's ${flow} flow (\`notes: margin\`); no space is reserved inside the zone.`,
    );
  }
  // DG-234: why the detail level folded a zone (`spec/compile/detail-level.ts`).
  for (const zone of zones) {
    const reason = (zone.data as { detailFold?: unknown }).detailFold;
    if (reason === "hint")
      add(
        zone.id,
        LAYOUT_RULES.detailFoldHint,
        "Folded by the detail level, as the root `overview.fold` hint names it.",
      );
    else if (reason === "auto")
      add(
        zone.id,
        LAYOUT_RULES.detailFoldAuto,
        "Folded by the detail level to keep the visible leaves within its budget (deepest zone first).",
      );
  }
  for (const [id, width] of chipWidth)
    add(
      id,
      LAYOUT_RULES.collapsedChip,
      `Collapsed to a chip ${Math.round(width)} px wide, at least its header's width.`,
    );
  // Flow priorities, as `runElk` sets them, told on the innermost zone that holds both ends.
  const chain = (id: string) => {
    const out: string[] = [];
    for (
      let p = byId.get(id)?.parentId;
      p !== undefined;
      p = byId.get(p)?.parentId
    )
      out.push(p);
    return out;
  };
  const flows = new Map<
    string | undefined,
    Record<"primary" | "secondary" | "kind", string[]>
  >();
  for (const edge of shownEdgesAll) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    const data = edge.data as
      { layoutRole?: string; kind?: unknown } | undefined;
    const which =
      data?.layoutRole === "primary"
        ? "primary"
        : data?.layoutRole === "secondary"
          ? "secondary"
          : ["control", "access", "network"].includes(String(data?.kind))
            ? "kind"
            : undefined;
    if (!which) continue;
    const targetChain = new Set(chain(edge.target));
    const holder = chain(edge.source).find((zone) => targetChain.has(zone));
    const entry = flows.get(holder) ?? { primary: [], secondary: [], kind: [] };
    entry[which].push(flowName(edge));
    flows.set(holder, entry);
  }
  for (const [holder, entry] of flows) {
    if (entry.primary.length)
      add(
        holder,
        LAYOUT_RULES.layoutRolePrimary,
        `${entry.primary.length > 1 ? "Flows" : "Flow"} ${names(entry.primary)} keep the strongest pull along the flow (\`layoutRole: primary\`).`,
      );
    if (entry.secondary.length)
      add(
        holder,
        LAYOUT_RULES.layoutRoleSecondary,
        `${entry.secondary.length > 1 ? "Flows" : "Flow"} ${names(entry.secondary)} give way to the main flow (\`layoutRole: secondary\`).`,
      );
    if (entry.kind.length)
      add(
        holder,
        LAYOUT_RULES.flowKindSecondary,
        `Control, access and network ${entry.kind.length > 1 ? "flows" : "flow"} ${names(entry.kind)} give way to the main flow.`,
      );
  }

  /** One `peers.single-rank` entry per automatic band member that keeps its own extent. */
  const ownEntries = (band: Pick<PeerBand, "ids" | "own" | "axis">) => {
    for (const id of band.own ?? [])
      add(
        byId.get(id)?.parentId,
        LAYOUT_RULES.peersSingleRank,
        `\`${id}\` keeps its own ${extentWord(band.axis)}: it holds one rank along the ${band.axis === "width" ? "LR" : "TB"} flow, so there is no run to line up with its peers.`,
      );
  };

  /** Compare sets the first pass already gave one extent and border (no band, `settled`). */
  const settledCompare: PeerNote[] = [];
  const ordinal = (c: number) => String(c + 1);
  const columnName = (plan: StagePlan, c: number) =>
    plan.names ? `\`${plan.names[c]}\`` : ordinal(c);

  return {
    constraints,
    trace,
    proposeStages: (laid, held) => {
      const dissolved = dissolveSemanticGroups(laid, annotations.main, virtual);
      const sets = [
        ...held.filter((band) => band.source === "compare"),
        ...settledCompare,
      ];
      const plans: StagePlan[] = [];
      for (const set of sets) {
        const plan = stageColumns(dissolved, set.ids, set.axis, direction);
        if (plan.siblings.length >= 2) {
          plans.push(plan);
          continue;
        }
        add(
          plan.parentId,
          LAYOUT_RULES.stagesUnmet,
          `\`peers: compare\` shares no stage columns: fewer than two of zones ${names(set.ids)} have ranks along the ${flowOf(plan.parentId)} flow to line up.`,
        );
        for (const { id, reason } of plan.unmet)
          add(
            plan.parentId,
            LAYOUT_RULES.stagesUnmet,
            `\`${id}\` takes no stage column: ${reason}.`,
          );
      }
      return plans;
    },
    recordCompaction: (moves, { kept, numbered, collided, saved }) => {
      const share = `${Math.round(saved * 100)} %`;
      if (!kept) {
        add(
          undefined,
          LAYOUT_RULES.compactionDropped,
          collided
            ? "The layout was not compacted: a label would have sat over a box or another route, or a route run through a box."
            : `The layout was not compacted: it would have saved ${share} across the flow but cost ${names(numbered)} the place of ${numbered.length === 1 ? "its label" : "their labels"}.`,
        );
        return;
      }
      if (numbered.length)
        add(
          undefined,
          LAYOUT_RULES.compactionNumbered,
          `The compaction saves ${share} across the flow; ${names(numbered)} ${numbered.length === 1 ? "is" : "are"} numbered for it (no place beside the shorter route).`,
        );
      // One line per stack and container, with the sum of its moves.
      const summed = new Map<string, { move: CompactionMove; by: number }>();
      for (const move of moves) {
        const key = `${move.container ?? ""}\u0000${move.ids.join(",")}`;
        const entry = summed.get(key);
        if (entry) entry.by += move.by;
        else summed.set(key, { move, by: move.by });
      }
      for (const { move, by } of summed.values()) {
        const toward = move.direction === "LR" ? "up" : "left";
        const what =
          move.ids.length === 1
            ? `\`${move.ids[0]}\` sits`
            : `${names(move.ids)} sit`;
        add(
          move.container,
          LAYOUT_RULES.compactionStack,
          `${what} ${Math.round(by)} px further ${toward}, in the free room beside the layer: the stack set the extent across the ${move.direction} flow.`,
        );
      }
    },
    recordStages: (outcomes) => {
      for (const { plan, held, centres } of outcomes) {
        const flow = plan.axis === "width" ? "LR" : "TB";
        const ids = plan.siblings.map((s) => s.id);
        if (held)
          add(
            plan.parentId,
            LAYOUT_RULES.stagesShared,
            `\`peers: compare\`: zones ${names(ids)} share ${plan.columns} stage columns along the ${flow} flow (${plan.names ? `${names(plan.names)}, ` : ""}centres at ${centres.map((c) => Math.round(c)).join(", ")} px); stage k of each sits at one position and their first and last nodes line up.`,
          );
        else
          add(
            plan.parentId,
            LAYOUT_RULES.stagesUnmet,
            `\`peers: compare\`: the layout did not keep the stage columns of zones ${names(ids)} within 1 px, so they keep one ${extentWord(plan.axis)} without stage columns.`,
          );
        for (const { id, reason } of plan.unmet)
          add(
            plan.parentId,
            LAYOUT_RULES.stagesUnmet,
            `\`${id}\` takes no stage column: ${reason}.`,
          );
        if (!held) continue;
        for (const sibling of plan.siblings) {
          const map = sibling.ranks
            .map(
              (rank, r) => `${ordinal(r)} → ${columnName(plan, rank.column)}`,
            )
            .join(", ");
          const pinned = Object.keys(sibling.pinned);
          add(
            sibling.id,
            sibling.source === "authored"
              ? LAYOUT_RULES.stagesAuthored
              : LAYOUT_RULES.stagesInferred,
            sibling.source === "authored"
              ? `Stages written on ${names(pinned)} (\`stage\`); its ${sibling.ranks.length} ranks sit in columns ${map}.`
              : sibling.ranks.length < plan.columns
                ? `Stages inferred from its ${sibling.ranks.length} ranks, stretched over ${plan.columns} columns so its first and last nodes line up (rank ${map}).`
                : `Stages inferred from its ${sibling.ranks.length} ranks (rank ${map}).`,
          );
        }
      }
    },
    proposeBands: (laid, layoutEdges, groups) => {
      settledCompare.length = 0;
      const notes: PeerNote[] = [];
      const bands = peerBands(
        dissolveSemanticGroups(laid, annotations.main, virtual),
        layoutEdges,
        direction,
        groups,
        regrouped,
        notes,
      );
      for (const note of notes) {
        const written = note.source === "equal" || note.source === "compare";
        if (note.source === "compare" && note.outcome === "settled")
          settledCompare.push(note);
        if (note.outcome === "settled")
          add(
            note.parentId,
            PEER_RULE[note.source],
            `${peerReason(note.source, note.ids)} ${shares(note, true)}.`,
          );
        else if (written)
          add(
            note.parentId,
            LAYOUT_RULES.peersUnmet,
            note.outcome === "unstacked"
              ? `\`peers: ${note.source}\` has no effect: zones ${names(note.ids)} are not stacked across the ${flowOf(note.parentId)} flow.`
              : `\`peers: ${note.source}\` has no effect: a support tier regrouped zones ${names(note.ids)}.`,
          );
        ownEntries(note);
      }
      return bands;
    },
    recordBands: (proposed, held) => {
      const kept = new Set(held.flatMap((band) => band.ids));
      for (const band of held) {
        add(
          byId.get(band.ids[0]!)?.parentId,
          PEER_RULE[band.source],
          `${peerReason(band.source, band.ids)} ${shares(band)}.`,
        );
        ownEntries(band);
      }
      for (const band of proposed) {
        if (band.ids.every((id) => kept.has(id))) continue;
        add(
          byId.get(band.ids[0]!)?.parentId,
          LAYOUT_RULES.peersDropped,
          `Zones ${names(band.ids)} were not given one ${extentWord(band.axis)}: the layout no longer stacked them alike, so the earlier layout stands.`,
        );
      }
    },
    recordLabels: (outcomes, edges) => {
      const ends = new Map(edges.map((e) => [e.id, e]));
      const chain = (id: string) => {
        const out: string[] = [];
        for (let n = byId.get(id); n; n = byId.get(n.parentId ?? ""))
          if (isZoneNode(n) && n.id !== id) out.push(n.id);
        return out;
      };
      const holder = (id: string) => {
        const edge = ends.get(id);
        if (!edge) return undefined;
        const outer = new Set(chain(edge.target));
        return chain(edge.source).find((zone) => outer.has(zone));
      };
      for (const o of outcomes) {
        const flow = `\`${o.id}\``;
        const segment = `segment ${o.anchor + 1}`;
        if (o.applied === "beside")
          add(
            holder(o.id),
            o.requested === "turn"
              ? LAYOUT_RULES.labelsTurn
              : LAYOUT_RULES.labelsBeside,
            o.requested === "turn"
              ? `The label of ${flow} sits ${o.side} ${segment} of its route: the route has no bend.`
              : `The label of ${flow} sits ${o.side} ${segment} of its route, outside the layout's rank spacing.`,
          );
        else if (o.applied === "turn")
          add(
            holder(o.id),
            LAYOUT_RULES.labelsTurn,
            `The label of ${flow} sits at the outside corner of bend ${o.anchor} of its route, outside the layout's rank spacing.`,
          );
        else
          add(
            holder(o.id),
            LAYOUT_RULES.labelsFallback,
            `The label of ${flow} is ${o.applied === "numbered" ? "numbered (its text is in the legend)" : "drawn on its route"}: ${o.reason}.`,
          );
      }
    },
  };
}
