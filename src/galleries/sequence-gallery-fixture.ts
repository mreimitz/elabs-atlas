import {
  SEQ_FRAGMENT_TYPE,
  SEQ_MESSAGE_TYPE,
  SEQ_NOTE_TYPE,
  SEQ_PARTICIPANT_TYPE,
  type SeqActivationGeometry,
  type SeqFragmentBranch,
  type SeqPoint,
  type SeqRect,
} from "../spec/flow-spec/sequence";
import type {
  FragmentType,
  MessageKind,
  ParticipantType,
} from "../spec/dialect/types";
import type { FlowSecure } from "../edges/data-flow-edge-data";
import { messageAriaLabel } from "../edges/message-edge-style";
import {
  SEQ_EDGE_DEFAULTS,
  SEQ_NODE_DEFAULTS,
  participantAriaLabel,
  type SeqFragmentNode,
  type SeqMessageEdge,
  type SeqNoteNode,
  type SeqParticipantNode,
} from "../nodes/sequence/sequence-data";

/**
 * DG-92 S3 — the `#dev/sequence` gallery's drawing, built BY HAND in the shape the `sequence`
 * layout family attaches (src/spec/flow-spec/sequence.ts, "Attachment contract"): node
 * positions and sizes, `data.geometry`, `data.route`, all absolute drawing pixels. It is not
 * a layout algorithm — the small helpers below only do the arithmetic that keeps this one
 * fixture consistent (bar edges, row bands). S4a replaces it with S2's real geometry.
 *
 * What it shows: every message kind, an `alt` with `else` holding a nested `par` with `and`,
 * a note, a create, a destroy, a self message, bars to depth 2, a protocol chip with each of
 * the security glyphs used, a story step, and all six participant stereotypes.
 */

const COLUMN = 210;
const FIRST_X = 140;
const HEADER = { width: 170, height: 56 };
const HEADER_TOP = 24;
const ROW = 64;
const ARROW_OFFSET = 44;
const LOOP = { width: 56, height: 28 };
const BAR = { width: 12, step: 6 };
const FRAGMENT_ROOM = 26;
const BRANCH_ROOM = 22;
const NOTE_BAND = 64;

interface ParticipantSpec {
  id: string;
  title: string;
  type: ParticipantType;
  icon?: string;
  createdAt?: number;
  destroyedAt?: number;
}

const participants: ParticipantSpec[] = [
  { id: "user", title: "Shopper", type: "actor" },
  { id: "gw", title: "Edge gateway", type: "boundary", icon: "lucide/shield" },
  { id: "auth", title: "Identity provider", type: "system" },
  { id: "api", title: "Orders API", type: "service", icon: "lucide/server" },
  { id: "db", title: "Orders DB", type: "database" },
  {
    id: "worker",
    title: "Fulfilment",
    type: "control",
    createdAt: 7,
    destroyedAt: 12,
  },
];

interface MessageSpec {
  from: string;
  to: string;
  kind: MessageKind;
  label: string;
  protocol?: string;
  security?: FlowSecure;
  step?: number;
}

const messages: MessageSpec[] = [
  {
    from: "user",
    to: "gw",
    kind: "sync",
    label: "POST /orders",
    protocol: "HTTPS 443",
    security: "tls",
    step: 1,
  },
  {
    from: "gw",
    to: "auth",
    kind: "sync",
    label: "validate token",
    protocol: "OIDC",
    security: "sso",
  },
  { from: "auth", to: "gw", kind: "return", label: "claims" },
  { from: "gw", to: "api", kind: "sync", label: "submit order" },
  {
    from: "api",
    to: "db",
    kind: "sync",
    label: "reserve stock",
    protocol: "SQL",
    security: "private-link",
  },
  { from: "db", to: "api", kind: "return", label: "reserved" },
  {
    from: "api",
    to: "auth",
    kind: "async",
    label: "audit event",
    protocol: "Kafka",
  },
  { from: "api", to: "worker", kind: "create", label: "spawn fulfilment" },
  { from: "worker", to: "api", kind: "sync", label: "confirm reservation" },
  { from: "api", to: "api", kind: "self", label: "verify totals" },
  { from: "api", to: "worker", kind: "return", label: "confirmed" },
  { from: "api", to: "gw", kind: "return", label: "409 out of stock" },
  { from: "gw", to: "worker", kind: "destroy", label: "cancel" },
  { from: "gw", to: "user", kind: "return", label: "409 Conflict" },
];

interface BarSpec {
  participant: string;
  depth: number;
  from: number;
  to: number;
  self?: true;
}

const bars: BarSpec[] = [
  { participant: "gw", depth: 0, from: 0, to: 13 },
  { participant: "auth", depth: 0, from: 1, to: 2 },
  { participant: "api", depth: 0, from: 3, to: 11 },
  { participant: "db", depth: 0, from: 4, to: 5 },
  { participant: "worker", depth: 0, from: 7, to: 12 },
  { participant: "api", depth: 1, from: 8, to: 10 },
  { participant: "api", depth: 2, from: 9, to: 9, self: true },
];

interface FragmentSpec {
  type: FragmentType;
  title: string;
  from: number;
  to: number;
  depth: number;
  parent?: string;
  branches: SeqFragmentBranch[];
}

const fragments: FragmentSpec[] = [
  {
    type: "alt",
    title: "stock available",
    from: 4,
    to: 11,
    depth: 0,
    branches: [{ at: 11, title: "out of stock" }],
  },
  {
    type: "par",
    title: "reserve",
    from: 4,
    to: 6,
    depth: 1,
    parent: "frag:0",
    branches: [{ at: 6, title: "audit" }],
  },
];

/** The note sits below message 3's row, in a band of its own. */
const NOTE = {
  text: "Stock is read from the primary region only",
  participants: ["api", "db"],
  after: 3,
};

const cx = (id: string) =>
  FIRST_X + participants.findIndex((p) => p.id === id) * COLUMN;
const spec = (id: string) => participants.find((p) => p.id === id)!;

// ── row bands ────────────────────────────────────────────────────────────────────────
interface Row {
  rowTop: number;
  rowBottom: number;
  y: number;
  extra: number;
}
const rows: Row[] = [];
let noteTop = 0;
{
  let cursor = HEADER_TOP + HEADER.height + 12;
  messages.forEach((message, i) => {
    const starts = fragments.filter((f) => f.from === i).length;
    const branchStarts = fragments.filter((f) =>
      f.branches.some((b) => b.at === i),
    ).length;
    const extra = starts * FRAGMENT_ROOM + branchStarts * BRANCH_ROOM;
    const loop = message.kind === "self" ? LOOP.height : 0;
    rows.push({
      rowTop: cursor,
      rowBottom: cursor + extra + ROW + loop,
      y: cursor + extra + ARROW_OFFSET,
      extra,
    });
    cursor += extra + ROW + loop;
    if (i === NOTE.after) {
      noteTop = cursor + 4;
      cursor += NOTE_BAND;
    }
  });
}
const drawingHeight = rows[rows.length - 1]!.rowBottom + 48;
const drawingWidth = FIRST_X + (participants.length - 1) * COLUMN + 150;

// ── participants and their bars ─────────────────────────────────────────────────────
const headerRect = (p: ParticipantSpec): SeqRect => ({
  x: cx(p.id) - HEADER.width / 2,
  y:
    p.createdAt !== undefined
      ? rows[p.createdAt]!.y - HEADER.height / 2
      : HEADER_TOP,
  width: HEADER.width,
  height: HEADER.height,
});

const barGeometry = (bar: BarSpec): SeqActivationGeometry => {
  const owner = spec(bar.participant);
  const top =
    owner.createdAt === bar.from
      ? headerRect(owner).y + HEADER.height
      : rows[bar.from]!.y;
  const bottom = bar.self ? rows[bar.from]!.y + LOOP.height : rows[bar.to]!.y;
  return {
    participant: bar.participant,
    depth: bar.depth,
    from: bar.from,
    to: bar.to,
    rect: {
      x: cx(bar.participant) - BAR.width / 2 + bar.depth * BAR.step,
      y: top,
      width: BAR.width,
      height: bottom - top,
    },
  };
};

const barGeometries = bars.map(barGeometry);

export const sequenceGalleryParticipants: SeqParticipantNode[] =
  participants.map((p, order) => {
    const header = headerRect(p);
    const lifelineTop = header.y + header.height;
    const bottom =
      p.destroyedAt !== undefined ? rows[p.destroyedAt]!.y : drawingHeight - 24;
    const geometry = {
      id: p.id,
      order,
      x: cx(p.id),
      columnWidth: COLUMN,
      header,
      lifelineTop,
      lifelineHeight: bottom - lifelineTop,
      ...(p.destroyedAt !== undefined ? { destroyY: bottom } : null),
      activations: barGeometries.filter((b) => b.participant === p.id),
    };
    const data = {
      title: p.title,
      type: p.type,
      ...(p.icon ? { icon: p.icon } : null),
      order,
      ...(p.createdAt !== undefined ? { createdAt: p.createdAt } : null),
      ...(p.destroyedAt !== undefined ? { destroyedAt: p.destroyedAt } : null),
      geometry,
    };
    const height = lifelineTop + geometry.lifelineHeight - header.y;
    return {
      id: p.id,
      type: SEQ_PARTICIPANT_TYPE,
      position: { x: geometry.x - COLUMN / 2, y: header.y },
      width: COLUMN,
      height,
      data,
      ariaLabel: participantAriaLabel(data),
      ...SEQ_NODE_DEFAULTS.participant,
    };
  });

// ── messages ────────────────────────────────────────────────────────────────────────
/** Deepest bar of `id` open at message `index`, ignoring a self message's own bar. */
function barAt(id: string, index: number, includeSelf: boolean) {
  return barGeometries
    .filter(
      (b, i) =>
        b.participant === id &&
        b.from <= index &&
        index <= b.to &&
        (includeSelf || !bars[i]!.self),
    )
    .sort((a, b) => b.depth - a.depth)[0];
}

/** x where a message meets `id`'s lifeline on `side` (a bar's edge, the header for a create). */
function endX(id: string, index: number, side: "left" | "right"): number {
  const owner = spec(id);
  if (owner.createdAt === index) {
    const header = headerRect(owner);
    return side === "left" ? header.x : header.x + header.width;
  }
  const bar = barAt(id, index, false);
  if (!bar) return cx(id);
  return side === "left" ? bar.rect.x : bar.rect.x + bar.rect.width;
}

const chipWidth = (m: MessageSpec) =>
  m.protocol || m.security ? 30 + (m.protocol?.length ?? 0) * 7 : 0;
const LABEL_HEIGHT = 24;

export const sequenceGalleryMessages: SeqMessageEdge[] = messages.map(
  (m, index) => {
    const row = rows[index]!;
    const self = m.kind === "self";
    const rightward = cx(m.to) > cx(m.from);
    const y = row.y;
    let points: SeqPoint[];
    if (self) {
      const startX = endX(m.from, index, "right");
      points = [
        { x: startX, y },
        { x: startX + LOOP.width, y },
        { x: startX + LOOP.width, y: y + LOOP.height },
        { x: startX + BAR.step * 2, y: y + LOOP.height },
      ];
    } else {
      points = [
        { x: endX(m.from, index, rightward ? "right" : "left"), y },
        { x: endX(m.to, index, rightward ? "left" : "right"), y },
      ];
    }
    const boxWidth = m.label.length * 7 + chipWidth(m) + 6;
    const labelBox: SeqRect = self
      ? {
          x: points[0]!.x + 8,
          y: y - 6 - LABEL_HEIGHT,
          width: boxWidth,
          height: LABEL_HEIGHT,
        }
      : {
          x: (points[0]!.x + points[1]!.x) / 2 - boxWidth / 2,
          y: y - 6 - LABEL_HEIGHT,
          width: boxWidth,
          height: LABEL_HEIGHT,
        };
    const data = {
      kind: m.kind,
      label: m.label,
      index,
      ...(m.protocol ? { protocol: m.protocol } : null),
      ...(m.security ? { security: m.security } : null),
      ...(m.step !== undefined ? { step: m.step } : null),
      route: {
        rowTop: row.rowTop,
        rowBottom: row.rowBottom,
        y,
        points,
        ...(self ? { loop: { ...LOOP } } : null),
        labelBox,
        sheet: 0,
      },
    };
    return {
      id: `msg:${index}`,
      type: SEQ_MESSAGE_TYPE,
      source: m.from,
      target: m.to,
      sourceHandle: self || rightward ? "out-right" : "out-left",
      targetHandle: self ? "in-right" : rightward ? "in-left" : "in-right",
      data,
      ariaLabel: messageAriaLabel(spec(m.from).title, spec(m.to).title, data),
      ...SEQ_EDGE_DEFAULTS,
    };
  },
);

// ── fragments ───────────────────────────────────────────────────────────────────────
const fragmentRect = (f: FragmentSpec, order: number): SeqRect => {
  const touched = messages
    .slice(f.from, f.to + 1)
    .flatMap((m) => [cx(m.from), cx(m.to)]);
  const pad = 90 - f.depth * 30;
  const top = rows[f.from]!.rowTop + 2 + f.depth * FRAGMENT_ROOM;
  const bottom =
    rows[f.to]!.rowBottom - 6 - f.depth * 4 + (order === 0 ? 0 : 0);
  const left = Math.min(...touched) - pad;
  return {
    x: left,
    y: top,
    width: Math.max(...touched) + pad - left,
    height: bottom - top,
  };
};

export const sequenceGalleryFragments: SeqFragmentNode[] = fragments.map(
  (f, order) => {
    const rect = fragmentRect(f, order);
    const tab: SeqRect = {
      x: rect.x,
      y: rect.y,
      width: 24 + f.type.length * 7,
      height: 22,
    };
    const geometry = {
      id: `frag:${order}`,
      depth: f.depth,
      rect,
      tab,
      titleAnchor: { x: tab.x + tab.width + 8, y: tab.y + 3 },
      separators: f.branches.map((b) => {
        const y = rows[b.at]!.rowTop + 8;
        return {
          y,
          titleAnchor: { x: rect.x + 8, y: y + 4 },
        };
      }),
      sheet: 0,
    };
    return {
      id: `frag:${order}`,
      type: SEQ_FRAGMENT_TYPE,
      position: { x: rect.x, y: rect.y },
      width: rect.width,
      height: rect.height,
      data: {
        type: f.type,
        title: f.title,
        from: f.from,
        to: f.to,
        depth: f.depth,
        ...(f.parent ? { parent: f.parent } : null),
        branches: f.branches,
        geometry,
      },
      ...SEQ_NODE_DEFAULTS.fragment,
    };
  },
);

// ── note ────────────────────────────────────────────────────────────────────────────
const noteRect: SeqRect = {
  x: cx(NOTE.participants[0]!) - 80,
  y: noteTop,
  width: cx(NOTE.participants[1]!) - cx(NOTE.participants[0]!) + 160,
  height: 44,
};

export const sequenceGalleryNotes: SeqNoteNode[] = [
  {
    id: "note:0",
    type: SEQ_NOTE_TYPE,
    position: { x: noteRect.x, y: noteRect.y },
    width: noteRect.width,
    height: noteRect.height,
    data: {
      text: NOTE.text,
      side: "over",
      participants: NOTE.participants,
      after: NOTE.after,
      geometry: { id: "note:0", rect: noteRect, sheet: 0 },
    },
    ariaLabel: `Note over ${NOTE.participants.map((id) => spec(id).title).join(" and ")}: ${NOTE.text}`,
    ...SEQ_NODE_DEFAULTS.note,
  },
];

/** Parents before children: the order a layout emits them, and the order the gallery draws. */
export const sequenceGalleryNodes = [
  ...sequenceGalleryFragments,
  ...sequenceGalleryParticipants,
  ...sequenceGalleryNotes,
];
export const sequenceGalleryEdges = sequenceGalleryMessages;
export const sequenceGallerySize = {
  width: drawingWidth,
  height: drawingHeight,
};
