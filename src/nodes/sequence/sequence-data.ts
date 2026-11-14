import type { Edge, Node } from "../../compat/flow";
import type {
  SeqActivationGeometry,
  SeqFragmentData,
  SeqFragmentGeometry,
  SeqMessageData,
  SeqMessageGeometry,
  SeqNoteData,
  SeqNoteGeometry,
  SeqParticipantData,
  SeqParticipantGeometry,
} from "../../spec/flow-spec/sequence";
import type { FragmentType, ParticipantType } from "../../spec/dialect/types";

/**
 * DG-92 S3 — the data the sequence renderers draw from: the compiled `Seq*Data` plus the
 * layout family's geometry, in the attachment shape S2 produces. Every coordinate inside
 * `geometry` and `route` is ABSOLUTE (drawing pixels at zoom 1, origin at the drawing's
 * top-left); a node renderer subtracts its own node `position` to draw in node-local space.
 */

/** A participant node's `data`: its bars ride along, so the node is self-contained. */
export type SeqParticipantNodeData = SeqParticipantData & {
  geometry: SeqParticipantGeometry & { activations: SeqActivationGeometry[] };
} & Record<string, unknown>;

export type SeqFragmentNodeData = SeqFragmentData & {
  geometry: SeqFragmentGeometry;
} & Record<string, unknown>;

export type SeqNoteNodeData = SeqNoteData & {
  geometry: SeqNoteGeometry;
} & Record<string, unknown>;

/** The layout's route for one message, without the ids the edge already carries. */
export type SeqMessageRoute = Omit<SeqMessageGeometry, "id" | "index">;

export type SeqMessageEdgeData = SeqMessageData & {
  route: SeqMessageRoute;
} & Record<string, unknown>;

export type SeqParticipantNode = Node<
  SeqParticipantNodeData,
  "seq/participant"
>;
export type SeqFragmentNode = Node<SeqFragmentNodeData, "seq/fragment">;
export type SeqNoteNode = Node<SeqNoteNodeData, "seq/note">;
export type SeqMessageEdge = Edge<SeqMessageEdgeData, "seq/message">;

/** Words for the participant stereotypes (the eyebrow cue and the accessible name). */
export const PARTICIPANT_TYPE_LABEL: Record<ParticipantType, string> = {
  actor: "Actor",
  system: "System",
  service: "Service",
  boundary: "Boundary",
  control: "Control",
  database: "Database",
};

/** Words for the fragment operators (the accessible name). */
export const FRAGMENT_TYPE_LABEL: Record<FragmentType, string> = {
  alt: "Alternatives",
  opt: "Optional",
  loop: "Loop",
  par: "Parallel",
  break: "Break",
  critical: "Critical region",
};

/** "Client, actor participant" (+ lifecycle words), for the node object's `ariaLabel`. */
export function participantAriaLabel(data: {
  title: string;
  type: ParticipantType;
  createdAt?: number;
  destroyedAt?: number;
}): string {
  return [
    `${data.title}, ${PARTICIPANT_TYPE_LABEL[data.type].toLowerCase()} participant`,
    data.createdAt !== undefined
      ? `created at message ${data.createdAt + 1}`
      : undefined,
    data.destroyedAt !== undefined
      ? `destroyed at message ${data.destroyedAt + 1}`
      : undefined,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Per-type React Flow flags the layout's node objects carry. The family positions every
 * participant, so React Flow drags none (DG-92 S4c reorders with the header's own drag,
 * `reorder-store.ts`, so the lifeline stays put until the edit lands); the participant and fragment wrappers cover the whole
 * lifeline or frame, so they must not take pointer events (they would swallow clicks meant
 * for the message lines crossing them) — the header and the note re-enable them on their own
 * box. A fragment is a frame, not a tab stop.
 *
 * Stacking, bottom to top (DG-92 S4a1 refine): lifelines and activation bars (participant, z 0),
 * then fragment frames (z 1: a transparent frame whose opaque tab and guard backgrounds sit
 * over the lifelines and bars they cross, so an operator such as "opt" is never cut), then
 * notes (z 2), then message lines and labels (`SEQ_EDGE_DEFAULTS`, z 3). `SEQ_Z` is the one
 * table; the layout family copies it onto the nodes it places.
 */
export const SEQ_Z = {
  participant: 0,
  fragment: 1,
  note: 2,
  message: 3,
} as const;

/** The per-type flags described above, as React Flow node fields. */
export const SEQ_NODE_DEFAULTS = {
  participant: {
    draggable: false,
    zIndex: SEQ_Z.participant,
    style: { pointerEvents: "none" as const },
  },
  fragment: {
    draggable: false,
    selectable: false,
    focusable: false,
    zIndex: SEQ_Z.fragment,
    style: { pointerEvents: "none" as const },
  },
  note: { draggable: false, zIndex: SEQ_Z.note },
} as const;

/** Message lines draw above the bars, fragment frames and notes they cross (`SEQ_Z`). */
export const SEQ_EDGE_DEFAULTS = {
  zIndex: SEQ_Z.message,
  focusable: true,
} as const;
