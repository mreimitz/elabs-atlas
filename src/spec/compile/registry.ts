/**
 * The arch registry (review §4.2): `{ definition, component }` bound for the canvas. The ONLY
 * file under `src/spec/` that imports components — everything else here stays React-free.
 * Also the compile-time parity check between the dialect vocabulary (DG-09) and the
 * component unions (DG-05/06/07): a drift fails `typecheck:local` on this file.
 */
import type { FlowToneInput } from "../../compat/flow";
import type {
  ArchNodeType as DialectNodeType,
  Direction,
  FlowDirection as DialectFlowDirection,
  FlowKind as DialectFlowKind,
  FlowSecure as DialectFlowSecure,
  FlowStyle,
  NodeStyle,
  Tone,
  ZoneKind as DialectZoneKind,
  ZoneOwner as DialectZoneOwner,
} from "../dialect";
import type { FlowSpecDefinitions } from "../flow-spec/types";
import type { ReactFlowGraph } from "../flow-spec/to-react-flow";
import { connectCompositePorts } from "../compose/ports";
import {
  type ARCH_COMPOSITE_TYPE, // DG-26
  type ArchMarkedKind,
  type ArchNodeData,
  type ArchNodeKind,
  type ArchNodeType as ComponentNodeType,
  type ArchNodeVariant,
} from "../../nodes/arch-node-data";
import {
  isZoneNode,
  KIND_LABEL,
  OWNER_LABEL,
  type ZoneData,
  type ZoneKind,
  type ZoneOwner,
  type ZONE_NODE_TYPE,
} from "../../nodes/zone-data";
import type {
  DataFlowEdgeData,
  FlowDirection,
  FlowKind,
  FlowLineStyle,
  FlowSecure,
  FLOW_EDGE_TYPE_KEY,
} from "../../edges/data-flow-edge-data";
import { archNodeTypes } from "../../nodes/node-types";
import { archNodeAriaLabel } from "../../nodes/service-node";
import { edgeAriaLabel, edgeMarkers } from "../../edges/edge-style";
import {
  ARCH_DEFINITIONS,
  COMPOSITE_TYPE_KEY, // DG-26
  NODE_TYPE_KEY,
  type FLOW_TYPE_KEY,
  type ZONE_TYPE_KEY,
} from "./arch-definitions";
import type { LegendMode } from "../../chrome/build-legend";
// DG-94 — the process registry (below)
import { PROCESS_DEFINITIONS } from "./compile-process";
// DG-92 — the sequence registry (below)
import { SEQUENCE_DEFINITIONS } from "./compile-sequence";
import {
  SEQ_FRAGMENT_TYPE,
  SEQ_MESSAGE_TYPE,
  SEQ_NOTE_TYPE,
  SEQ_PARTICIPANT_TYPE,
  type SeqFragmentData,
  type SeqMessageData,
  type SeqNoteData,
  type SeqParticipantData,
} from "../flow-spec/sequence";
import {
  FRAGMENT_TYPE_LABEL,
  SEQ_EDGE_DEFAULTS,
  SEQ_NODE_DEFAULTS,
  participantAriaLabel,
} from "../../nodes/sequence/sequence-data";
import { messageAriaLabel } from "../../edges/message-edge-style";
// DG-93 — the marketecture registry (below)
import { MARKETECTURE_DEFINITIONS } from "./compile-marketecture";
import {
  MK_ARROW_TYPE,
  MK_BADGE_TYPE,
  MK_CAPTION_TYPE,
  MK_REGION_TYPE,
  MK_ROOT_ID,
  MK_TILE_TYPE,
  type MkRegionData,
  type MkTileData,
} from "../flow-spec/marketecture";
import {
  MK_EDGE_DEFAULTS,
  MK_NODE_DEFAULTS,
  arrowAriaLabel,
  regionAriaLabel,
  tileAriaLabel,
} from "../../nodes/marketecture/marketecture-data";
import type {
  ArchCompileView,
  CompiledCompositeData,
  CompiledFlowData,
  CompiledNodeData,
  CompiledZoneData,
} from "./compile-arch";

// ── Parity (plan §11 / DG-09 addition 18) ─────────────────────────────────────────────
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type Assert<T extends true> = T;

export type VocabularyParity = [
  Assert<Equals<DialectZoneKind, ZoneKind>>,
  Assert<Equals<DialectZoneOwner, ZoneOwner>>,
  Assert<Equals<DialectFlowKind, FlowKind>>,
  Assert<Equals<FlowStyle, FlowLineStyle>>,
  Assert<Equals<DialectFlowSecure, FlowSecure>>,
  Assert<Equals<DialectFlowDirection, FlowDirection>>,
  Assert<Equals<DialectNodeType, ArchNodeKind>>,
  Assert<Equals<NodeStyle, ArchNodeVariant>>,
  Assert<Equals<Direction, NonNullable<ZoneData["direction"]>>>,
  Assert<Tone extends FlowToneInput ? true : false>,
  Assert<
    Equals<
      (typeof NODE_TYPE_KEY)[keyof typeof NODE_TYPE_KEY],
      ComponentNodeType
    >
  >,
  Assert<Equals<typeof ZONE_TYPE_KEY, typeof ZONE_NODE_TYPE>>,
  Assert<Equals<typeof FLOW_TYPE_KEY, typeof FLOW_EDGE_TYPE_KEY>>,
  Assert<CompiledNodeData extends ArchNodeData ? true : false>,
  Assert<CompiledZoneData extends ZoneData ? true : false>,
  Assert<CompiledFlowData extends DataFlowEdgeData ? true : false>,
  Assert<Equals<ArchCompileView["legend"], LegendMode>>,
  // DG-26
  Assert<Equals<typeof COMPOSITE_TYPE_KEY, typeof ARCH_COMPOSITE_TYPE>>,
  Assert<CompiledCompositeData extends ArchNodeData ? true : false>,
];

// DG-26 — "<title>, diagram reference" (review round 0 F5/F7: "another diagram", Ruling 9, is
// never "Component") plus, when broken, the reason in words (N11).
const COMPOSITE_ARIA = { kind: "diagram reference" } as const;

/** `arch/<kind>` → the kind, for every type that draws a mark (all but `arch/note`). */
const MARKED_KIND = new Map<string, ArchMarkedKind>(
  (Object.entries(NODE_TYPE_KEY) as [ArchNodeKind, string][])
    .filter((entry): entry is [ArchMarkedKind, string] => entry[0] !== "note")
    .map(([kind, type]) => [type, kind]),
);

export interface ArchRegistry {
  nodeTypes: typeof archNodeTypes;
  /** The pure half, for `validateFlowSpec` / `toReactFlow`. */
  definitions: FlowSpecDefinitions;
  /**
   * Arch-only finishing that needs component-side helpers: a node's accessible name
   * ("<title>, <kind>", `archNodeAriaLabel` — wave-1 review m1: CanvasShell names a node
   * from `data.title` alone), DG-07's markers (`edgeMarkers`, never the edge object's
   * `animated`) and an edge's accessible name (`edgeAriaLabel`, from the end nodes'
   * titles). Those helpers live in React modules, so they cannot run inside the core.
   */
  decorate(graph: ReactFlowGraph): ReactFlowGraph;
}

export function createArchRegistry(): ArchRegistry {
  return {
    nodeTypes: archNodeTypes,
    definitions: ARCH_DEFINITIONS,
    decorate({ nodes, edges }) {
      const title = new Map(
        nodes.map((n) => [
          n.id,
          typeof n.data.title === "string" ? n.data.title : n.id,
        ]),
      );
      return {
        nodes: nodes.map((node) => {
          if (node.data.inner === true)
            node = { ...node, draggable: false, deletable: false };
          // Wave-2 review m3: a zone is named "<title>, <kind>, <owner>" — its aria-label
          // overrides the header's sr-only kind and owner spans, so it must carry them.
          // Owner decision 2026-10-08: the frame is passive — the compile's picture, drawn as is
          // in view mode, presenting, the lens and the viewer. Owner decision 2026-10-10: the
          // canvas lifts the flags in edit mode (nodes/zone-mode.ts); `pointerEvents: none`
          // stays, the header band opts back in (zone-node.tsx).
          if (isZoneNode(node)) {
            const { kind, owner } = node.data;
            const name = title.get(node.id) ?? node.id;
            return {
              ...node,
              selectable: false,
              focusable: false,
              draggable: false,
              connectable: false,
              selected: false,
              style: { ...node.style, pointerEvents: "none" },
              ariaLabel: `${name}, ${KIND_LABEL[kind]}, ${OWNER_LABEL[owner]}`,
            };
          }
          // DG-26 — a collapsed diagram reference names its reason in words when broken (N11).
          if (node.type === COMPOSITE_TYPE_KEY) {
            const data = node.data as CompiledCompositeData;
            const name = `${title.get(node.id) ?? node.id}, ${COMPOSITE_ARIA.kind}`;
            return {
              ...node,
              ariaLabel:
                data.broken && data.subtitle
                  ? `${name}, ${data.subtitle}`
                  : name,
            };
          }
          // end DG-26
          const kind = node.type ? MARKED_KIND.get(node.type) : undefined;
          return kind
            ? {
                ...node,
                ariaLabel: archNodeAriaLabel(
                  kind,
                  title.get(node.id) ?? node.id,
                ),
              }
            : node;
        }),
        edges: connectCompositePorts(nodes, edges).map((edge) => {
          const data = (edge.data ?? {}) as DataFlowEdgeData;
          return {
            ...edge,
            ...(data.inner === true ? { deletable: false } : {}),
            ...edgeMarkers(data.kind, data.direction, data), // DG-231
            ariaLabel: edgeAriaLabel(
              title.get(edge.source) ?? edge.source,
              title.get(edge.target) ?? edge.target,
              data,
            ),
          };
        }),
      };
    },
  };
}

// ── DG-92 — the sequence registry ─────────────────────────────────────────────────────

/** Words for a note's placement, for its accessible name ("Note over Browser and Server: …"). */
const NOTE_SIDE_WORDS: Record<SeqNoteData["side"], string> = {
  over: "over",
  left: "left of",
  right: "right of",
};

/** "Note over Browser and Web server: TLS 1.3 handshake" (S3's gallery wording). */
export function seqNoteAriaLabel(
  data: Pick<SeqNoteData, "side" | "participants" | "text">,
  titleOf: (id: string) => string,
): string {
  return `Note ${NOTE_SIDE_WORDS[data.side]} ${data.participants.map(titleOf).join(" and ")}: ${data.text}`;
}

/** "Alternatives fragment: ticket valid" — the frame is not a tab stop; this names it to a tree walker. */
export function seqFragmentAriaLabel(
  data: Pick<SeqFragmentData, "type" | "title">,
): string {
  const word = `${FRAGMENT_TYPE_LABEL[data.type]} fragment`;
  return data.title ? `${word}: ${data.title}` : word;
}

/** The `toReactFlow` handle names (`out:<port>`, `in:<port>`) → the participant's own handle ids. */
const bare = (handle: string | null | undefined) =>
  handle?.replace(/^(out|in):/, "") ?? null;

export interface SequenceRegistry {
  /** The same objects as the arch registry's: S3 registered the `seq/*` renderers there. */
  nodeTypes: typeof archNodeTypes;
  definitions: FlowSpecDefinitions;
  /**
   * Sequence finishing, the twin of the arch `decorate`: each `seq/*` node and edge gets its
   * React Flow flags (`SEQ_NODE_DEFAULTS` / `SEQ_EDGE_DEFAULTS`: never draggable, the
   * pointer-events and z order the renderers expect), its accessible name, and each message the
   * participant handle ids the compiled edge names (`out-right`, `in-left`, …; `toReactFlow`
   * prefixes them `out:`/`in:` for the architecture ports).
   */
  decorate(graph: ReactFlowGraph): ReactFlowGraph;
}

export function createSequenceRegistry(): SequenceRegistry {
  return {
    nodeTypes: archNodeTypes,
    definitions: SEQUENCE_DEFINITIONS,
    decorate({ nodes, edges }) {
      const title = new Map(
        nodes
          .filter((n) => n.type === SEQ_PARTICIPANT_TYPE)
          .map((n) => [n.id, (n.data as SeqParticipantData).title]),
      );
      const titleOf = (id: string) => title.get(id) ?? id;
      return {
        nodes: nodes.map((node) => {
          switch (node.type) {
            case SEQ_PARTICIPANT_TYPE:
              return {
                ...node,
                ...SEQ_NODE_DEFAULTS.participant,
                style: {
                  ...node.style,
                  ...SEQ_NODE_DEFAULTS.participant.style,
                },
                ariaLabel: participantAriaLabel(
                  node.data as SeqParticipantData,
                ),
              };
            case SEQ_FRAGMENT_TYPE:
              return {
                ...node,
                ...SEQ_NODE_DEFAULTS.fragment,
                style: { ...node.style, ...SEQ_NODE_DEFAULTS.fragment.style },
                ariaLabel: seqFragmentAriaLabel(node.data as SeqFragmentData),
              };
            case SEQ_NOTE_TYPE:
              return {
                ...node,
                ...SEQ_NODE_DEFAULTS.note,
                ariaLabel: seqNoteAriaLabel(node.data as SeqNoteData, titleOf),
              };
            default:
              return node;
          }
        }),
        edges: edges.map((edge) =>
          edge.type === SEQ_MESSAGE_TYPE
            ? {
                ...edge,
                ...SEQ_EDGE_DEFAULTS,
                sourceHandle: bare(edge.sourceHandle),
                targetHandle: bare(edge.targetHandle),
                ariaLabel: messageAriaLabel(
                  titleOf(edge.source),
                  titleOf(edge.target),
                  edge.data as SeqMessageData,
                ),
              }
            : edge,
        ),
      };
    },
  };
}

// ── DG-93 — the marketecture registry ─────────────────────────────────────────────────

export interface MarketectureRegistry {
  /** The same objects as the arch registry's: the `mk/*` renderers are registered there. */
  nodeTypes: typeof archNodeTypes;
  definitions: FlowSpecDefinitions;
  /**
   * Marketecture finishing, the twin of the sequence `decorate`: each `mk/*` node and arrow gets
   * its React Flow flags (`MK_NODE_DEFAULTS` / `MK_EDGE_DEFAULTS`: never draggable, the root an
   * inert scaffold, captions and badges not tab stops, arrows above every node), its accessible
   * name (a region "<type>: <title>", a tile its label and caption, an arrow its ends and label),
   * and each arrow the bare handle ids `out` / `in` (`toReactFlow` prefixes them `out:`/`in:`).
   */
  decorate(graph: ReactFlowGraph): ReactFlowGraph;
}

export function createMarketectureRegistry(): MarketectureRegistry {
  return {
    nodeTypes: archNodeTypes,
    definitions: MARKETECTURE_DEFINITIONS,
    decorate({ nodes, edges }) {
      const names = new Map<string, string>();
      for (const node of nodes) {
        if (node.type === MK_TILE_TYPE)
          names.set(node.id, (node.data as MkTileData).laneGrid.label);
        else if (node.type === MK_REGION_TYPE) {
          const region = (node.data as MkRegionData).laneGrid;
          names.set(node.id, region.title || region.cellTitle || node.id); // DG-417
        }
      }
      const nameOf = (id: string) => names.get(id) ?? id;
      return {
        nodes: nodes.map((node) => {
          switch (node.type) {
            case MK_REGION_TYPE:
              if (node.id === MK_ROOT_ID)
                return {
                  ...node,
                  ...MK_NODE_DEFAULTS.root,
                  style: { ...node.style, ...MK_NODE_DEFAULTS.root.style },
                };
              return {
                ...node,
                ...MK_NODE_DEFAULTS.region,
                ariaLabel: regionAriaLabel(
                  (node.data as MkRegionData).laneGrid,
                ),
              };
            case MK_TILE_TYPE:
              // DG-417: a title cell is its region's title (the region's name says it): drawn
              // only, as a caption is, so it is no element of its own to select or edit.
              if ((node.data as MkTileData).laneGrid.titleCell)
                return { ...node, ...MK_NODE_DEFAULTS.text };
              return {
                ...node,
                ...MK_NODE_DEFAULTS.tile,
                ariaLabel: tileAriaLabel((node.data as MkTileData).laneGrid),
              };
            case MK_CAPTION_TYPE:
            case MK_BADGE_TYPE:
              return { ...node, ...MK_NODE_DEFAULTS.text };
            default:
              return node;
          }
        }),
        edges: edges.map((edge) =>
          edge.type === MK_ARROW_TYPE
            ? {
                ...edge,
                ...MK_EDGE_DEFAULTS,
                sourceHandle: bare(edge.sourceHandle),
                targetHandle: bare(edge.targetHandle),
                ariaLabel: arrowAriaLabel(
                  nameOf(edge.source),
                  nameOf(edge.target),
                  (edge.data as { laneGrid?: { label?: string } } | undefined)
                    ?.laneGrid?.label,
                ),
              }
            : edge,
        ),
      };
    },
  };
}

// ── DG-94 — the process registry ──────────────────────────────────────────────────────

export interface ProcessRegistry {
  /** The same objects as the arch registry's: P3 registered the `proc/*` renderers there. */
  nodeTypes: typeof archNodeTypes;
  definitions: FlowSpecDefinitions;
  /**
   * Process finishing is `decorateProcessGraph` (src/nodes/process/process-data.ts, called by
   * src/state/process-graph.ts): names with lane and phase, inert bands, z order. The handles
   * `toReactFlow` writes (`out:out`, `in:in`) are already the step's `FlowPort` ids, so this
   * passes the graph through.
   */
  decorate(graph: ReactFlowGraph): ReactFlowGraph;
}

export function createProcessRegistry(): ProcessRegistry {
  return {
    nodeTypes: archNodeTypes,
    definitions: PROCESS_DEFINITIONS,
    decorate: (graph) => graph,
  };
}
