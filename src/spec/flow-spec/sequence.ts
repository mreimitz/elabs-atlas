/**
 * DG-92 — the sequence contract. Two halves, both types only (plus the type-key constants):
 *
 * 1. The compiled scene (`compileSequence`, src/spec/compile/compile-sequence.ts): a FlowSpec
 *    whose nodes and edges carry the `Seq*Data` shapes below, plus `SequenceCompileView`.
 * 2. The layout output (`SequenceLayout`) the `sequence` layout family (S2,
 *    src/layout/families/sequence.ts) produces from that scene and the renderers (S3,
 *    src/nodes/sequence/, src/edges/message-edge.tsx) draw.
 *
 * Conventions used everywhere below:
 * - A **message index** is the 0-based position of a message in the file's `messages` list. It
 *   is also the message's row: row 0 is the topmost message. (Authors write 1-based positions in
 *   YAML; the compiler converts. Nothing in this file is 1-based.)
 * - Ranges of message indices are **inclusive** at both ends.
 * - Coordinates are flow coordinates in CSS pixels at zoom 1. The origin (0, 0) is the top-left
 *   corner of the whole drawing (all sheets stacked); x grows right, y grows down.
 * - A `Rect` is `{ x, y, width, height }` with (x, y) its top-left corner.
 * - Ids are the scene's node/edge ids, so geometry joins to the scene by `id`.
 *
 * React-free and dependency-free.
 */
import type { CompiledFrame } from "../compose/frame-types";
import type {
  FlowSecure,
  FragmentType,
  MessageKind,
  NoteSide,
  ParticipantType,
} from "../dialect/types";

// ── React Flow type keys ─────────────────────────────────────────────────────────────

export const SEQ_PARTICIPANT_TYPE = "seq/participant";
export const SEQ_FRAGMENT_TYPE = "seq/fragment";
export const SEQ_NOTE_TYPE = "seq/note";
export const SEQ_MESSAGE_TYPE = "seq/message";
export const SEQUENCE_TYPE_KEYS = {
  participant: SEQ_PARTICIPANT_TYPE,
  fragment: SEQ_FRAGMENT_TYPE,
  note: SEQ_NOTE_TYPE,
  message: SEQ_MESSAGE_TYPE,
} as const;

/**
 * Port names on a `seq/participant` node. Every message edge names both ports explicitly:
 * a rightward message leaves `out-right` and enters `in-left`; a leftward one leaves `out-left`
 * and enters `in-right`; a self message leaves `out-right` and enters `in-right`. The renderer
 * may ignore handles and draw from `SeqMessageGeometry.points`.
 */
export const SEQ_PORTS = {
  "out-right": { direction: "output", side: "right" },
  "in-left": { direction: "input", side: "left" },
  "out-left": { direction: "output", side: "left" },
  "in-right": { direction: "input", side: "right" },
} as const;
export type SeqPortName = keyof typeof SEQ_PORTS;

// ── 1. Compiled scene ────────────────────────────────────────────────────────────────
// Node ids: a participant's node id is its authored id. A fragment is `frag:<n>` (n = 0-based
// pre-order position over all fragments, nested ones included). A note is `note:<n>` (n = its
// 0-based position in `notes`). Edge ids: a message's authored `id`, else `msg:<n>` (n = its
// message index). Generated ids contain ":" and can never collide with an authored id. No scene
// node has a FlowSpec `parent`: nesting is data (`SeqFragmentData.parent`), not containment.

/** `data` of a `seq/participant` node: one lifeline. */
export type SeqParticipantData = {
  /** DG-116: the referenced diagram of another kind, drawn read-only in a frame inside. */
  frame?: CompiledFrame;
  /** Header text: authored `title`, else the catalog entry's label, else the id. */
  title: string;
  /** Stereotype; the header glyph when there is no `icon`. */
  type: ParticipantType;
  /** `vendor/name`: authored `icon`, else the catalog entry's icon. Absent: draw the `type` glyph. */
  icon?: string;
  /** The `ref:` as written (`catalog/…` or `ws/…`). */
  ref?: string;
  /** The catalog entry name (`aws/glue`) once a catalog ref resolved. */
  catalogEntry?: string;
  /** 0-based column, left to right: authored order, else first appearance in `messages`. */
  order: number;
  /** True when the file omits `participants` and this one was inferred from `messages`. */
  inferred?: true;
  /**
   * Message index of the first `create` message whose `to` is this participant. The header is
   * drawn at that row and the lifeline starts there. Absent: the participant exists from the top.
   */
  createdAt?: number;
  /**
   * Message index of the first `destroy` message whose `to` is this participant. The lifeline
   * ends at that row with an X. Absent: the lifeline runs to the bottom.
   */
  destroyedAt?: number;
};

/** `data` of a `seq/message` edge (source = `from` participant, target = `to` participant). */
export type SeqMessageData = {
  /** Resolved kind. `self` iff source === target. */
  kind: MessageKind;
  label?: string;
  /** The message index (= its row). */
  index: number;
  /** Mono chip text, as on an architecture flow (e.g. `TLS 1.3`). */
  protocol?: string;
  protocolRef?: string;
  /** Resolved from the supplied catalog snapshot; never authored in YAML. */
  protocolCatalog?: import("../dialect/catalog-refs").CatalogRefEntry;
  protocolComponent?: import("../dialect/protocol").ProtocolComponent;
  /** Security chip, same values and look as an architecture flow's `secure`. */
  security?: FlowSecure;
  /** Story step number as authored (1-based, like an architecture flow's `step`). */
  step?: number;
};

/** One operand separator of an `alt` or `par` fragment (the dashed line and its guard). */
export type SeqFragmentBranch = {
  /** Message index of the operand's first message; the separator is drawn above that row. */
  at: number;
  /** The operand's guard text, if any. */
  title?: string;
};

/** `data` of a `seq/fragment` node: one combined fragment frame. */
export type SeqFragmentData = {
  type: FragmentType;
  /** Guard or label of the first operand, drawn after the pentagon operator tab. */
  title?: string;
  /** First and last message index inside the frame (inclusive; `from <= to`). */
  from: number;
  to: number;
  /** 0 for a top-level fragment, +1 per enclosing fragment. */
  depth: number;
  /** Node id (`frag:<n>`) of the enclosing fragment; absent at the top level. */
  parent?: string;
  /**
   * Operands after the first, one unified list: from `else` on an `alt` (alternatives) or `and`
   * on a `par` (parallel branches). Ascending `at`, each `from < at <= to`. Empty for every other
   * type and for an alt or par with one operand.
   */
  branches: SeqFragmentBranch[];
};

/** `data` of a `seq/note` node. */
export type SeqNoteData = {
  text: string;
  side: NoteSide;
  /**
   * Participant ids: one, or two for a note drawn `over` both (then `side` is `over`). Two ids
   * are in authored order; the note spans from the leftmost to the rightmost column.
   */
  participants: string[];
  /**
   * Message index the note follows: it sits below that row and above the next. Absent: above
   * the first message. A note takes a row band of its own; messages after it move down.
   */
  after?: number;
};

/**
 * One activation bar, derived from the messages (not geometry). The pairing rule:
 * - A `sync` or `create` message opens a bar on its target at its row.
 * - A `return` message from P to Q closes P's innermost open bar that a message from Q opened
 *   (bars on one lifeline nest last-in, first-out), at the return's row.
 * - A `self` message opens a bar on its participant one level deeper than any open there; it
 *   closes at the self message's own row (the loop's height).
 * - A `destroy` message closes every open bar on its target at its row.
 * - A bar still open after the last message closes at the last row its participant takes part
 *   in (as sender or receiver).
 * - `async` messages open and close nothing.
 */
export interface SeqActivationSpan {
  /** Participant node id. */
  participant: string;
  /** 0 = outermost bar on the lifeline; each nested bar is one deeper. */
  depth: number;
  /** Message index that opened the bar. */
  from: number;
  /** Message index at which it closes (inclusive; `to >= from`). */
  to: number;
  /** Message index of the closing `return`; absent when closed by destroy, self or the end. */
  closedBy?: number;
}

/** What `compileSequence` returns beside the FlowSpec. */
export interface SequenceCompileView {
  /** Bars in opening order (ties: lower depth first). */
  activations: SeqActivationSpan[];
  /**
   * `layout:` as written. Under `manual` the family may only reorder participants (`manual:
   * reorder`); positions are never written. The FlowSpec's `layout.engine` is always `elk` for a
   * sequence (laid out by the app); read this instead.
   */
  layout: "auto" | "manual";
  /** Message kinds present, in `MESSAGE_KINDS` order: the legend's entries. */
  messageKinds: MessageKind[];
  theme?: string;
}

// ── 2. Layout output (produced by S2's `sequence` family, drawn by S3) ───────────────

export interface SeqRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SeqPoint {
  x: number;
  y: number;
}

export interface SeqParticipantGeometry {
  /** Participant node id. */
  id: string;
  /** Same as `SeqParticipantData.order`. */
  order: number;
  /** Lifeline centre x; every message end and activation bar on this lifeline is placed from it. */
  x: number;
  /** Column width: wide enough for the header and the widest message label it touches. */
  columnWidth: number;
  /** Header card (title, glyph or icon). For a created participant it sits at the create row. */
  header: SeqRect;
  /** y where the dashed lifeline starts: the header's bottom edge. */
  lifelineTop: number;
  /** Lifeline length from `lifelineTop`; it ends at `lifelineTop + lifelineHeight`. */
  lifelineHeight: number;
  /** y of the destroy X centre when `destroyedAt` is set (equals the lifeline's end). */
  destroyY?: number;
}

export interface SeqActivationGeometry {
  /** Participant node id. */
  participant: string;
  /** `SeqActivationSpan.depth`; a nested bar is offset right of its parent by a fixed step. */
  depth: number;
  /**
   * The bar: x/width already include the depth offset; y/height run from the opening row's
   * arrow y to the closing row's arrow y. A one-row bar opened by a self message covers its
   * loop instead: from the loop's top y down to `y + loop.height`.
   */
  rect: SeqRect;
  /** Message indices, copied from the span. */
  from: number;
  to: number;
}

export interface SeqMessageGeometry {
  /** Message edge id. */
  id: string;
  /** Message index. */
  index: number;
  /** The full row band (for highlight, hit-testing and story focus). */
  rowTop: number;
  rowBottom: number;
  /** y of the arrow line; for a self message, y of the loop's top segment. */
  y: number;
  /**
   * The line as a polyline, tail first, arrowhead at the last point. Endpoints already sit on
   * the edge of an activation bar when one is open (else on the lifeline). A straight message
   * has 2 points; a self message has 4: out right, down, back left onto the lifeline.
   */
  points: SeqPoint[];
  /** Self messages only: the loop's horizontal reach right of the lifeline and its height. */
  loop?: { width: number; height: number };
  /**
   * Label box above the line, centred on the line's midpoint (for a self message: left-aligned
   * right of the loop's top segment). It also holds the protocol and security chips, laid out
   * on one line after the text. Absent when the message has no label and no chips.
   */
  labelBox?: SeqRect;
  /** 0-based sheet the row is on. */
  sheet: number;
}

export interface SeqFragmentGeometry {
  /** Fragment node id. */
  id: string;
  depth: number;
  /** The frame: spans the columns of every participant its messages touch, padded per depth, from above its first row to below its last. */
  rect: SeqRect;
  /** The pentagon operator tab in the frame's top-left corner (holds `alt`, `loop`, …). */
  tab: SeqRect;
  /** Top-left anchor of the first operand's guard text (right of the tab). Absent without a title. */
  titleAnchor?: SeqPoint;
  /**
   * One per `SeqFragmentData.branches` entry, same order: the dashed separator's y (between
   * the previous row and the operand's first row) and the guard's top-left anchor.
   */
  separators: { y: number; titleAnchor?: SeqPoint }[];
  /** Sheet of the frame's top edge (a frame cut by a sheet break continues on the next sheet). */
  sheet: number;
}

export interface SeqNoteGeometry {
  /** Note node id. */
  id: string;
  rect: SeqRect;
  sheet: number;
}

/**
 * A long sequence is split into sheets for export. A break falls only between rows, never
 * through a message, note or a fragment's tab; every continuation sheet repeats the
 * participant headers in a band of `headerHeight` at its top. A sequence that fits the export
 * budget has exactly one sheet covering the whole drawing.
 */
export interface SeqSheetGeometry {
  /** 0-based. */
  index: number;
  /** The slice of the drawing on this sheet, `top` inclusive, `bottom` exclusive. */
  top: number;
  bottom: number;
  /** First and last message index on this sheet (inclusive); both -1 on a sheet with no message. */
  firstMessage: number;
  lastMessage: number;
  /** Height of the repeated header band (0 on sheet 0, whose headers are the real ones). */
  headerHeight: number;
}

/** Everything the renderers need; every scene node and edge has exactly one geometry entry. */
export interface SequenceLayout {
  /** Size of the whole drawing (all sheets stacked). */
  width: number;
  height: number;
  /** In column order. */
  participants: SeqParticipantGeometry[];
  /** Same order as `SequenceCompileView.activations`. */
  activations: SeqActivationGeometry[];
  /** In message index order. */
  messages: SeqMessageGeometry[];
  /** In scene order (`frag:0`, `frag:1`, …): parents before children. Draw in this order. */
  fragments: SeqFragmentGeometry[];
  /** In scene order. */
  notes: SeqNoteGeometry[];
  /** At least one. */
  sheets: SeqSheetGeometry[];
}
