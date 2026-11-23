/**
 * `compileArch(ast)` — dialect AST (DG-09) → FlowSpec v1 (plan D1). Total: never throws, and
 * silently skips what the dialect stage already reported (unknown endpoints, unknown or
 * non-zone parents, unknown note targets), so one mistake is reported once. React-free.
 */
import { framePlan } from "../compose/frames";
import type { CompiledFrame, FrameInputs } from "../compose/frame-types";
import { applyDetailLevel, type DetailLevel } from "./detail-level"; // DG-234
import { resolveStory } from "../../story/resolve-story";
import { stepsByEdge } from "../../story/edge-steps";
import { zoneToneOf } from "./zone-tone";
import type { ResolvedStory } from "../../story/types";
import { expandInstances, type InnerSource } from "../compose/inline";
import type { ArchIssue } from "../dialect/issues";
import type { ComponentTable } from "../compose/resolver";
import type {
  ArchDiagram,
  DiagramKind,
  ArchNodeSpec,
  ArchNodeType,
  ArchStyleSpec,
  ArchZoneSpec,
  Direction,
  ElementLink,
  FlowDirection,
  FlowKind,
  FlowSecure,
  FlowStyle,
  LegendPart,
  NodeStatus,
  NodeAudience,
  NodeStyle,
  OverviewHint,
  Tone,
  ZoneFlow,
  ZoneKind,
  ZoneOwner,
} from "../dialect";
import { refFileOf, refForm } from "../dialect/ids";
import { resolveActs } from "../dialect/acts";
import { resolveRootStages, type RootStageData } from "../dialect/stages";
import {
  FLOW_SPEC_VERSION,
  type FlowSpec,
  type FlowSpecEdge,
  type FlowSpecNode,
} from "../flow-spec/types";
import {
  COMPOSITE_TYPE_KEY,
  FLOW_TYPE_KEY,
  NODE_TYPE_KEY,
  ZONE_TYPE_KEY,
} from "./arch-definitions";

/**
 * The owner of a top-level zone without `owner:` (nested zones inherit their parent's).
 * Matches `zoneVariants`' default owner (src/nodes/zone-variants.ts).
 */
export const DEFAULT_ZONE_OWNER: ZoneOwner = "customer";

/** What the compiler writes into `data`. `registry.ts` asserts each is assignable to the component's data type. */
export type CompiledNodeData = {
  layoutRole?: import("../dialect/types").LayoutRole;
  supports?: string[];
  title: string;
  subtitle?: string;
  icon?: string;
  /** DG-172: `design/<slug>` or `ws/<id>`, drawn in place of the icon. */
  art?: string;
  badges?: string[];
  /** DG-236: only when written, never on a note. */
  artifacts?: { name: string; version: string }[];
  replicas?: number;
  variant?: NodeStyle;
  tone?: Tone;
  description?: string;
  href?: string;
  classes?: string[];
  text?: string;
  docs?: string;
  /** DG-286: `links` as written, only when there are any. */
  links?: ElementLink[];
  status?: NodeStatus;
  audience?: NodeAudience;
  /** The catalog entry name ("aws/glue") once a catalog reference resolved (Part 1b). */
  catalogEntry?: string;
  inner?: true;
  /** DG-120 C: `stage` as written (a 1-based column or a stage name); read by `nodeStage`. */
  stage?: number | string;
  /** DG-231: `emphasis: focal`, drawn in the accent. */
  focal?: true;
  /** DG-415: the written theme fill name and outline (fill-paint.tsx draws them). */
  fill?: string;
  outline?: "solid" | "dashed";
};

/** DG-286: an element's links for its drawn data, only when it has any. */
const copyLinks = (
  links: readonly ElementLink[] | undefined,
): ElementLink[] | undefined =>
  links?.length ? links.map((link) => ({ ...link })) : undefined;

export type CompiledZoneData = {
  layoutRole?: import("../dialect/types").LayoutRole;
  supports?: string[];
  description?: string;
  inner?: true;
  component?: string;
  count?: number;
  title: string;
  subtitle?: string;
  kind: ZoneKind;
  owner: ZoneOwner;
  /** The header chip, only when the text writes `badge:` (owner decision 2026-10-21). */
  badge?: string;
  provider?: string;
  icon?: string;
  /** Legacy absolute axis; dropped when `flow` is written (flow wins, DG-122). */
  direction?: Direction;
  /** DG-122: `flow` as written; resolved by `zone-direction.ts` against the parent. */
  flow?: ZoneFlow;
  arrangement?: "sequence" | "parallel";
  align?: "start" | "center";
  /** DG-118 C: `notes: margin` as written; absent for `inside` (the default). */
  notes?: "margin";
  /** DG-120 C: `peers` as written; read by `zonePeers`. */
  peers?: "equal" | "compare" | "free";
  /** DG-232: a `layoutRole: crosscut` zone's side, resolved (`after` when omitted). */
  crosscut?: "before" | "after";
  /** DG-120 C: `stages` as written (names in order, or a count); read by `zoneStages`. */
  stages?: string[] | number;
  /**
   * DG-122 C: a top-level zone's story act (`resolveActs`): its index in act order, its place
   * in the act, and whether the acts were inferred from the story. Read by the layout plan.
   */
  act?: { index: number; slot: number; inferred?: true };
  classes?: string[];
  docs?: string;
  /** DG-286: `links` as written, only when there are any. */
  links?: ElementLink[];
  status?: NodeStatus;
  audience?: NodeAudience;
  /** The text's `size:` under `layout: manual`; the canvas draws it and keeps `sizing: manual`. */
  size?: { width: number; height: number };
  sizing?: "manual";
  /** DG-231: `emphasis: focal`, drawn in the accent. */
  focal?: true;
  /** DG-415: the written theme fill name and outline (fill-paint.tsx draws them). */
  fill?: string;
  outline?: "solid" | "dashed";
};

export type CompiledFlowData = {
  layoutRole?: "primary" | "secondary";
  /** DG-119 B: the effective label mode (the flow's, else the root's); absent for `inline`.
   *  DG-234: `overview` under the simplified detail level, never authored. */
  labelMode?: "short" | "numbered" | "overview";
  /** DG-119 B: a `numbered` label's index, one per distinct label text in flow order. */
  labelIndex?: number;
  /** DG-119 D: the effective placement (the flow's, else the root's); absent when neither is written. */
  labelPlacement?: "center" | "beside" | "turn";
  /** DG-316: written `shareLabel: false`: this flow joins no shared caption. */
  shareLabel?: false;
  inner?: true;
  label?: string;
  kind: FlowKind;
  style?: FlowStyle;
  animated: boolean;
  /** DG-243: as written (or through the `animated` alias); `resolveFlowMotion` fills the default. */
  animation?: "none" | "pulse" | "continuous";
  /** DG-243: as written; absent: the schedule picks it. */
  frequency?: "slow" | "medium" | "fast";
  secure?: FlowSecure;
  direction: FlowDirection;
  step?: number;
  walkthrough?: import("../../story/edge-steps").EdgeStoryStep[];
  protocol?: string;
  protocolRef?: string;
  /** Resolved from the supplied catalog snapshot; never authored in YAML. */
  protocolCatalog?: import("../dialect/catalog-refs").CatalogRefEntry;
  protocolComponent?: import("../dialect/protocol").ProtocolComponent;
  schedule?: string;
  /** Set when either end is a zone: DG-07 floats that end onto the zone border. */
  floating?: true;
  classes?: string[];
  /** DG-236: crosses a top-level zone border (`cross`) or stays inside one (`inner`); only the stroke tone. */
  zoneTone?: "cross" | "inner";
  /** DG-26 — set on the end that points inside a collapsed diagram reference (`tenant.qca`). */
  innerSource?: string;
  innerTarget?: string;
  /** DG-231: written `emphasis: focal`, or an end is a focal node or zone: accent stroke and arrowhead. */
  focal?: true;
  /** DG-231: another flow is focal and this one is not: drawn muted. */
  muted?: true;
  /** DG-231: the flow itself writes `emphasis: focal` (the budget advisory counts it). */
  emphasis?: "focal";
};

/** A collapsed diagram reference (DG-27 draws it; DG-25's card reads `component`). */
export type CompiledCompositeData = CompiledNodeData & {
  /** `components/<path>.yaml` (the workspace file), or the `ref:` as written when it is not a valid diagram path. */
  component: string;
  componentState?: "draft" | "published";
  /** Inner ids this file's flows name, first-use order (plan §4.2: "the ports needed by inner-targeted flows"). */
  ports?: string[];
  /** Number of nodes inside the referenced diagram. */
  count?: number;
  /**
   * Explicit node kind used by the collapsed composite renderer. The normalized default
   * service kind needs no override.
   */
  overrideType?: ArchNodeType;
  /** The reference is broken; `subtitle` says why in words (N11). */
  broken?: true;
  /** The referenced file is not loaded yet. */
  pending?: true;
  /**
   * DG-93 D4b: the referenced document's kind when it is not an architecture. Such a reference
   * is a drill-in card: it never expands inline (RS-08 section 5), and the card shows the kind.
   */
  componentKind?: Exclude<DiagramKind, "architecture">;
  /** DG-116: the referenced diagram of another kind, drawn read-only in a frame inside. */
  frame?: CompiledFrame;
};
/** Broken references always have a written reason, not only a destructive tone. */
export const COMPOSITE_LABELS = {
  badPath: "Not a diagram path: ",
  missing: "Missing: ",
  invalid: "Cannot read: ",
  cycle: "References itself: ",
  "too-deep": "Nested too deep: ",
} as const;

export interface ArchCompileView {
  story: ResolvedStory;
  /** Imported node/zone/flow ids map to their own source diagram, never an editable origin. */
  inner?: Record<string, InnerSource>;
  /**
   * Zones the text marks `collapsed: true`. Never written into `data`: collapse is runtime
   * view state (review §4.4), and flow's `expandGroup` can only undo a `collapseGroup` it
   * snapshotted (DG-06 finding 8). DG-11 applies `collapseGroup` to these after layout.
   */
  collapsed: string[];
  /** Note node id → the node or zone it annotates (`notes[].at`). DG-11 places notes beside it. */
  noteAnchors: Record<string, string>;
  /** `legend:` as a mutable copy — DG-08's `LegendMode` (`src/chrome/build-legend.ts:14`) takes `LegendSection[]`. */
  legend: "auto" | "none" | LegendPart[];
  theme?: string;
  /**
   * DG-234: the root `overview:` hint as written, so a later caller (`layout_report`) can apply
   * a detail level to this compile (`withDetailLevel`) without the AST.
   */
  overview?: OverviewHint;
}

export interface ArchCompileResult {
  issues: readonly ArchIssue[];
  spec: FlowSpec;
  view: ArchCompileView;
  /** FlowSpec path prefix (`nodes[3]`, `edges[0]`) → dialect path (`zones[0].children[1]`, `flows[2]`), to position flow-spec issues. */
  origin: Record<string, string>;
}

/** Drops keys whose value is `undefined`, so `data` holds only what the text said. */
function compact<T extends Record<string, unknown>>(value: T): T {
  for (const key of Object.keys(value))
    if (value[key] === undefined) delete value[key];
  return value;
}

/** `class:` → the styles' tone (later class wins) and badges, in class order. */
function applyStyles(
  classes: readonly string[] | undefined,
  styles: Record<string, ArchStyleSpec>,
) {
  let tone: Tone | undefined;
  const badges: string[] = [];
  for (const name of classes ?? []) {
    const style = styles[name];
    if (!style) continue;
    if (style.tone) tone = style.tone;
    if (style.badge) badges.push(style.badge);
  }
  return { tone, badges };
}

/** The first entry per id. DG-09 reports `duplicate-id` on a repeat; the compiler skips it. */
function firstById<T extends { id: string }>(
  items: readonly T[],
  taken: Set<string>,
): T[] {
  const kept: T[] = [];
  for (const item of items) {
    if (taken.has(item.id)) continue;
    taken.add(item.id);
    kept.push(item);
  }
  return kept;
}

/** Zones whose `parent:` chain comes back to themselves (DG-09 reports `parent-cycle`). */
function zonesOnCycle(zones: readonly ArchZoneSpec[]): Set<string> {
  const parentOf = new Map(zones.map((z) => [z.id, z.parent]));
  const onCycle = new Set<string>();
  for (const zone of zones) {
    const seen = new Set<string>();
    for (
      let id: string | undefined = zone.id;
      id !== undefined;
      id = parentOf.get(id)
    ) {
      if (seen.has(id)) {
        if (id === zone.id) onCycle.add(zone.id);
        break;
      }
      seen.add(id);
    }
  }
  return onCycle;
}

/** Zones with every parent before its children (`parent:` may point forward). */
function zonesParentFirst(zones: readonly ArchZoneSpec[]): ArchZoneSpec[] {
  const byId = new Map(zones.map((z) => [z.id, z]));
  const depth = (zone: ArchZoneSpec) => {
    const seen = new Set([zone.id]);
    let d = 0;
    for (
      let p = zone.parent;
      p !== undefined && !seen.has(p);
      p = byId.get(p)?.parent
    ) {
      if (!byId.has(p)) break;
      seen.add(p);
      d += 1;
    }
    return d;
  };
  return zones
    .map((zone, index) => ({ zone, index, depth: depth(zone) }))
    .sort((a, b) => a.depth - b.depth || a.index - b.index)
    .map((entry) => entry.zone);
}

/** DG-231: the accent flag of a flow: focal, muted (another is focal), or neither. */
function flowFocus(
  anyFocal: boolean,
  focal: boolean,
): { focal?: true; muted?: true } {
  if (focal) return { focal: true };
  return anyFocal ? { muted: true } : {};
}

export interface ArchCompileOptions extends FrameInputs {
  /** Additional instance ids to reveal for this compile only. */
  expand?: ReadonlySet<string>;
  /** Viewer overrides take precedence over authored expansion and `expand`. */
  collapse?: ReadonlySet<string>;
  /** DG-234: the technical lens's detail level (`applyDetailLevel`); absent is `faithful`. */
  detail?: DetailLevel;
}

export function compileArch(
  ast: ArchDiagram,
  components?: ComponentTable,
  options: ArchCompileOptions = {},
): ArchCompileResult {
  // DG-93 D4b: `expandInstances` keeps a reference to another kind collapsed at every depth.
  // DG-116: a reference to another kind with `expand: true` is drawn in a frame instead.
  const plan = components ? framePlan(ast, components, options) : undefined;
  const expanded = components
    ? expandInstances(
        ast,
        components,
        options.expand,
        options.collapse,
        plan?.hooks,
      )
    : undefined;
  const src = expanded?.ast ?? ast;
  const manual = src.layout === "manual";
  const taken = new Set<string>();
  const zones = firstById(src.zones, taken);
  const archNodes = firstById(src.nodes, taken);
  const zoneIds = new Set(zones.map((z) => z.id));
  const nodeIds = new Set(archNodes.map((n) => n.id));
  const onCycle = zonesOnCycle(zones);
  const parentOf = new Map<string, string>();
  const positionOf = new Map<string, { x: number; y: number }>();
  const origin: Record<string, string> = {};
  const nodes: FlowSpecNode[] = [];
  const add = (node: FlowSpecNode, from: string) => {
    if (!expanded?.inner.has(node.id)) origin[`nodes[${nodes.length}]`] = from;
    nodes.push(node);
    if (node.parent !== undefined) parentOf.set(node.id, node.parent);
    if (node.position) positionOf.set(node.id, node.position);
  };
  // Unknown, non-zone and cyclic parents are dropped: DG-09 already reported each.
  const validParent = (id: string, parent: string | undefined) =>
    parent !== undefined && zoneIds.has(parent) && !onCycle.has(id)
      ? parent
      : undefined;

  // Zones — owner inheritance (plan §11): a nested zone without `owner:` takes its parent's.
  const ownerOf = new Map<string, ZoneOwner>();
  for (const zone of zonesParentFirst(zones)) {
    const parent = validParent(zone.id, zone.parent);
    const owner =
      zone.owner ??
      (parent !== undefined ? ownerOf.get(parent) : undefined) ??
      DEFAULT_ZONE_OWNER;
    ownerOf.set(zone.id, owner);
  }
  const collapsed: string[] = [];
  // DG-122 C: the root file's acts, onto its own top-level zones (never an expansion's).
  const resolved = resolveActs(ast);
  const actOf = new Map<string, CompiledZoneData["act"]>();
  resolved?.acts.forEach((act, index) =>
    act.forEach((id, slot) =>
      actOf.set(id, {
        index,
        slot,
        ...(resolved.source === "inferred" && { inferred: true as const }),
      }),
    ),
  );
  for (const zone of zones) {
    const parent = validParent(zone.id, zone.parent);
    const data: CompiledZoneData = compact({
      inner: expanded?.inner.has(zone.id) ? true : undefined,
      ...expanded?.instances.get(zone.id),
      title: zone.title,
      description: zone.description,
      subtitle: zone.subtitle,
      kind: zone.kind,
      owner: ownerOf.get(zone.id) ?? DEFAULT_ZONE_OWNER,
      badge: zone.badge || undefined,
      provider: zone.provider,
      icon: zone.icon,
      direction: zone.flow ? undefined : zone.direction, // DG-122: flow wins
      flow: zone.flow, // DG-122
      layoutRole: zone.layoutRole,
      supports: zone.supports ? [...zone.supports] : undefined,
      arrangement: zone.arrangement,
      align: zone.align,
      notes: zone.notes === "margin" ? "margin" : undefined,
      peers: zone.peers, // DG-120 C
      // DG-232: the bar's side, only on a crosscut zone (`after` when omitted).
      crosscut:
        zone.layoutRole === "crosscut" ? (zone.crosscut ?? "after") : undefined,
      stages:
        typeof zone.stages === "number"
          ? zone.stages
          : zone.stages && [...zone.stages],
      act:
        parent === undefined && !expanded?.inner.has(zone.id)
          ? actOf.get(zone.id)
          : undefined, // DG-122 C
      classes: zone.class ? [...zone.class] : undefined,
      docs: zone.docs,
      links: copyLinks(zone.links), // DG-286
      status: zone.status,
      audience: zone.audience,
      size: manual && zone.size ? { ...zone.size } : undefined,
      sizing: manual && zone.size ? "manual" : undefined,
      focal: zone.emphasis === "focal" ? true : undefined, // DG-231
      fill: zone.fill, // DG-415
      outline: zone.outline,
    });
    if (zone.collapsed) collapsed.push(zone.id);
    add(
      compact({
        id: zone.id,
        type: ZONE_TYPE_KEY,
        data,
        parent,
        position: manual && zone.position ? { ...zone.position } : undefined,
      }),
      zone.path,
    );
  }

  // DG-26 — the data every node carries (was inline in the node loop); a diagram reference starts from it.
  const nodeData = (node: ArchNodeSpec): CompiledNodeData => {
    const styled = applyStyles(node.class, src.styles);
    const badges = [...new Set([...(node.badges ?? []), ...styled.badges])];
    return compact({
      inner: expanded?.inner.has(node.id) ? true : undefined,
      title: node.title,
      subtitle: node.subtitle,
      layoutRole: node.layoutRole === "auto" ? undefined : node.layoutRole,
      supports: node.supports ? [...node.supports] : undefined,
      icon: node.icon,
      art: node.art,
      badges: badges.length > 0 ? badges : undefined,
      // DG-236: deployment facts; a note is text and draws neither.
      artifacts:
        node.type !== "note" && node.artifacts?.length
          ? node.artifacts.map((a) => ({ name: a.name, version: a.version }))
          : undefined,
      replicas: node.type !== "note" ? node.replicas : undefined,
      variant:
        node.type === "note" ? undefined : (node.variant ?? src.nodeStyle),
      tone: node.tone ?? styled.tone,
      description: node.description,
      href: node.href,
      classes: node.class ? [...node.class] : undefined,
      text: node.text,
      docs: node.docs,
      links: copyLinks(node.links), // DG-286
      status: node.status,
      audience: node.audience,
      catalogEntry: node.catalogEntry, // DG-26
      stage: node.stage, // DG-120 C
      focal: node.emphasis === "focal" ? true : undefined, // DG-231
      fill: node.fill, // DG-415
      outline: node.outline,
    });
  };
  const isDiagramRef = (node: ArchNodeSpec) =>
    node.ref !== undefined && refForm(node.ref) === "diagram";
  // Collapsed diagram references, and the inner ids this file's flows name (ports, first-use order).
  const compositeIds = new Set(archNodes.filter(isDiagramRef).map((n) => n.id));
  const compositeEnd = (end: string): { id: string; inner: string } | null => {
    for (
      let dot = end.lastIndexOf(".");
      dot > 0;
      dot = end.lastIndexOf(".", dot - 1)
    ) {
      const head = end.slice(0, dot);
      if (compositeIds.has(head))
        return { id: head, inner: end.slice(dot + 1) };
    }
    return null;
  };
  // DG-116: a reference drawn in a frame shows another kind whole: an end inside it is reported
  // (validate.ts) and its flow is not drawn, so it takes no port either.
  const intoFrame = (end: string) => {
    const found = compositeEnd(end);
    return found !== null && plan?.frames.has(found.id) === true;
  };
  const portsOf = new Map<string, string[]>();
  for (const flow of src.flows) {
    for (const end of [flow.from, flow.to]) {
      const found = compositeEnd(end);
      if (!found || intoFrame(end)) continue;
      const ports = portsOf.get(found.id) ?? [];
      if (!ports.includes(found.inner))
        portsOf.set(found.id, [...ports, found.inner]);
    }
  }
  // end DG-26

  // Nodes — variant from `nodeStyle`; tone and badges merged from `styles`.
  for (const node of archNodes) {
    // DG-26 — a node whose ref is a diagram compiles to one collapsed composite node.
    if (isDiagramRef(node)) {
      const ref = node.ref as string;
      const file = refFileOf(ref);
      const entry = file ? components?.get(file) : undefined;
      const data: CompiledCompositeData = compact({
        ...nodeData(node),
        component: file ?? ref,
        ports: portsOf.get(node.id),
        overrideType: node.type !== "service" ? node.type : undefined,
        ...(file === undefined
          ? {
              subtitle: `${COMPOSITE_LABELS.badPath}${ref}`,
              tone: "destructive" as const,
              broken: true as const,
            }
          : !entry
            ? { pending: true as const }
            : entry.status === "ok"
              ? {
                  title: node.unwritten?.includes("title")
                    ? entry.title
                    : node.title,
                  icon: node.unwritten?.includes("icon")
                    ? entry.icon
                    : node.icon,
                  description: node.description ?? entry.description,
                  // DG-93 D4b: a drill-in card names the kind instead of a node count.
                  ...(entry.kind === "architecture"
                    ? { count: entry.count }
                    : { componentKind: entry.kind }),
                  frame: plan?.frames.get(node.id),
                  componentState: entry.lifecycle,
                }
              : {
                  subtitle: `${COMPOSITE_LABELS[entry.status]}${ref}`,
                  tone: "destructive" as const,
                  broken: true as const,
                }),
      });
      add(
        compact({
          id: node.id,
          type: COMPOSITE_TYPE_KEY,
          data,
          parent: validParent(node.id, node.parent),
          position: manual && node.position ? { ...node.position } : undefined,
        }),
        node.path,
      );
      continue;
    }
    // end DG-26
    const data: CompiledNodeData = nodeData(node);
    add(
      compact({
        id: node.id,
        type: NODE_TYPE_KEY[node.type],
        data,
        parent: validParent(node.id, node.parent),
        position: manual && node.position ? { ...node.position } : undefined,
      }),
      node.path,
    );
  }

  // Notes — an `arch/note` beside its target, in the target's parent. `note:<n>` cannot
  // collide with a dialect id (the id grammar has no ":", DG-09 ids.ts ID_SOURCE).
  // DG-118 C: when that parent zone says `notes: margin`, the note is drawn outside it, so it
  // belongs to the zone's own parent (the layout puts it beside the zone's leading border).
  const marginZones = new Set(
    zones.filter((zone) => zone.notes === "margin").map((zone) => zone.id),
  );
  const noteAnchors: Record<string, string> = {};
  src.notes.forEach((note, index) => {
    if (!zoneIds.has(note.at) && !nodeIds.has(note.at)) return;
    const id = `note:${index}`;
    noteAnchors[id] = note.at;
    const anchor = positionOf.get(note.at);
    const data: CompiledNodeData = { title: note.text, text: note.text };
    const holder = parentOf.get(note.at);
    add(
      compact({
        id,
        type: NODE_TYPE_KEY.note,
        data,
        parent:
          holder !== undefined && marginZones.has(holder)
            ? parentOf.get(holder)
            : holder,
        // Manual layout needs a position on every node; DG-11 moves the note beside its target.
        position: manual && anchor ? { ...anchor } : undefined,
      }),
      note.path,
    );
  });

  // Flows — id `<from>-><to>` (+ `#n` for repeats): stable while flows are reordered or
  // inserted, and unambiguous (an id never ends in "-" nor starts with ">").
  const story = resolveStory(ast, components);
  const edgeSteps = stepsByEdge(story);
  const seen = new Map<string, number>();
  const edges: FlowSpecEdge[] = [];
  const endpoints = new Set([...zoneIds, ...nodeIds]);
  // DG-26 — an end is an id in this file, or `<node>.<inner>` on a collapsed diagram reference.
  const endOf = (end: string) =>
    endpoints.has(end) ? { id: end, inner: undefined } : compositeEnd(end);
  // DG-119 B: a numbered label gets the next index the first time its text is drawn, in flow
  // order; a flow whose label a story marker replaces draws no index and takes none.
  const labelIndex = new Map<string, number>();
  // DG-231: the focal elements; a flow ending on one takes the accent, every other flow mutes.
  const focalIds = new Set([
    ...zones.filter((z) => z.emphasis === "focal").map((z) => z.id),
    ...archNodes.filter((n) => n.emphasis === "focal").map((n) => n.id),
  ]);
  const anyFocal =
    focalIds.size > 0 || src.flows.some((f) => f.emphasis === "focal");
  for (const flow of src.flows) {
    const from = endOf(flow.from);
    const to = endOf(flow.to);
    if (!from || !to || !endpoints.has(from.id) || !endpoints.has(to.id))
      continue;
    if (intoFrame(flow.from) || intoFrame(flow.to)) continue; // DG-116

    // inner-flow (validate.ts warns): both ends inside one collapsed reference would draw a loop.
    if (
      from.id === to.id &&
      (from.inner !== undefined || to.inner !== undefined)
    )
      continue;
    // end DG-26
    const key = `${flow.from}->${flow.to}`;
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    const id = count === 1 ? key : `${key}#${count}`;
    const inner = expanded?.inner.has(id) ? true : undefined;
    const walkthrough = edgeSteps.get(id) ?? (story.explicit ? [] : undefined);
    const mode = flow.labelMode ?? src.labelMode ?? "inline";
    const drawsLabel =
      Boolean(flow.label) &&
      !(walkthrough ? walkthrough.length > 0 : flow.step !== undefined);
    let index: number | undefined;
    if (mode === "numbered" && drawsLabel) {
      index = labelIndex.get(flow.label!) ?? labelIndex.size + 1;
      labelIndex.set(flow.label!, index);
    }
    // A flow's `class:` is passed through only: DG-07's edge data has no tone or badge.
    const data: CompiledFlowData = compact({
      inner,
      label: flow.label,
      kind: flow.kind,
      style: flow.style,
      animated: flow.animated,
      animation: flow.animation, // DG-243
      frequency: flow.frequency, // DG-243
      secure: flow.secure,
      direction: flow.direction,
      layoutRole: flow.layoutRole,
      labelMode:
        mode === "short" || index !== undefined
          ? (mode as "short" | "numbered")
          : undefined,
      labelIndex: index,
      labelPlacement: flow.labelPlacement ?? src.labelPlacement,
      shareLabel: flow.shareLabel === false ? false : undefined, // DG-316
      step: flow.step,
      // An explicit story owns the sequence. Untargeted flows must not fall back to
      // legacy `step:` numbers that happen to remain on those flows.
      walkthrough,
      protocol: flow.protocol,
      protocolRef: flow.protocolRef,
      protocolCatalog: flow.protocolCatalog,
      protocolComponent: flow.protocolComponent,
      schedule: flow.schedule,
      floating: zoneIds.has(from.id) || zoneIds.has(to.id) ? true : undefined,
      classes: flow.class ? [...flow.class] : undefined,
      zoneTone: zoneToneOf(from.id, to.id, parentOf, zoneIds), // DG-236
      innerSource: from.inner,
      innerTarget: to.inner,
      emphasis: flow.emphasis, // DG-231
      ...flowFocus(
        anyFocal,
        flow.emphasis === "focal" ||
          focalIds.has(from.id) ||
          focalIds.has(to.id),
      ), // DG-231
    });
    if (!inner) origin[`edges[${edges.length}]`] = flow.path;
    edges.push({
      id,
      source: from.id,
      target: to.id,
      type: FLOW_TYPE_KEY,
      data,
    });
  }

  // DG-233: the root file's stages, onto its own top-level nodes and zones.
  const staged = resolveRootStages(ast);
  if (staged)
    for (const node of nodes) {
      const column = node.parent === undefined && staged.column.get(node.id);
      if (column === undefined || column === false) continue;
      const rootStage: RootStageData = {
        column,
        labels: staged.labels,
        direction: src.direction,
        ...(staged.written.has(node.id) && { written: true as const }),
      };
      node.data = { ...node.data, rootStage };
    }

  const spec: FlowSpec = {
    flow: FLOW_SPEC_VERSION,
    ...(src.kind !== undefined ? { kind: src.kind } : {}), // DG-91: absent unless written
    ...(src.title !== undefined ? { title: src.title } : {}),
    ...(src.description !== undefined ? { description: src.description } : {}), // DG-68
    ...(src.documentation !== undefined
      ? { documentation: src.documentation }
      : {}),
    layout: { engine: manual ? "none" : "elk", direction: src.direction },
    // DG-233: only when the root file's stages apply.
    ...(staged
      ? { stages: staged.names ? [...staged.names] : staged.count }
      : {}),
    nodes,
    edges,
  };
  const view = compact({
    story,
    inner: expanded?.inner.size
      ? Object.fromEntries(expanded.inner)
      : undefined,
    collapsed,
    noteAnchors,
    legend: typeof src.legend === "string" ? src.legend : [...src.legend],
    theme: src.theme,
    overview: src.overview,
  }) as ArchCompileView;
  // DG-234: the reader's detail level, applied to the compiled scene (the AST is untouched).
  const shown = applyDetailLevel(
    spec,
    view,
    src.overview,
    options.detail ?? "faithful",
  );
  return {
    issues: [...(expanded?.issues ?? []), ...(plan?.issues ?? [])],
    spec: shown.spec,
    view: shown.view,
    origin,
  };
}
