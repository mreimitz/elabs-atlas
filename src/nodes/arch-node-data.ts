import type { FlowEmphasis, FlowToneInput, Node } from "../compat/flow";
import { ZONE_NODE_TYPE } from "./zone-data"; // DG-286

/**
 * DG-05 — the data contract every architecture node (`arch/*`) renders from.
 *
 * Plan §4: node `type` is `service` (default), `actor`, `datastore`, `queue`, `external`
 * or `note`; `variant` is the D5 look, `icon` (AWS/Azure reference-architecture style) or
 * `card` (C4 style). Everything here is JSON — the dialect compiles straight into it — so
 * the icon is a `vendor/name` NAME (plan D4), never the `ReactNode` that flow's
 * `FlowNodeBaseData.icon` takes (flow review §4.1).
 */
export type ArchNodeKind =
  "service" | "actor" | "datastore" | "queue" | "external" | "note";

/** The D5 node look. */
export type ArchNodeVariant = "icon" | "card";

export type ArchNodeStatus = "ok" | "degraded" | "down" | "planned";

export interface ArchNodeData extends Record<string, unknown> {
  title: string;
  subtitle?: string;
  /** A `vendor/name` icon name (`aws/lambda`, `lucide/database`) — see `icons/icon-name.ts`. */
  icon?: string;
  /** A `design/<slug>` or `ws/<id>` illustration drawn instead of the icon (DG-172). */
  art?: string;
  badges?: string[];
  /** DG-236: deployed artifacts, drawn as chips inside the node. */
  artifacts?: { name: string; version: string }[];
  /** DG-236: replica count, drawn as an `xN` badge in the top-right corner. */
  replicas?: number;
  /** The D5 look; the diagram's `nodeStyle` fills it in when the node does not. */
  variant?: ArchNodeVariant;
  tone?: FlowToneInput;
  emphasis?: FlowEmphasis;
  provider?: string;
  /** Hover / inspector only — never drawn on the node. */
  description?: string;
  href?: string;
  docs?: string;
  /** DG-286: what opens from the node, in authored order (`links:`); a badge and the card show them. */
  links?: readonly { to: string; title?: string }[];
  status?: ArchNodeStatus;
  /** Resolved catalog identity; independent of an overridden display icon. */
  catalogEntry?: string;
  /** Normalized workspace file for a diagram-reference node. */
  component?: string;
  componentState?: "draft" | "published";
  broken?: true;
  pending?: true;
  classes?: string[];
  /** DG-231: `emphasis: focal`, drawn in the accent (`index.css`). */
  focal?: boolean;
  /** DG-415: the written theme fill name and outline (fill-paint.tsx draws them). */
  fill?: string;
  outline?: "solid" | "dashed";
  /** Note only: the note's body. Falls back to `title`. */
  text?: string;
}

/** The React Flow `type` of each kind — the keys of `archNodeTypes` (`node-types.ts`). */
export const ARCH_NODE_TYPE = {
  service: "arch/service",
  actor: "arch/actor",
  datastore: "arch/datastore",
  queue: "arch/queue",
  external: "arch/external",
  note: "arch/note",
} as const;

export type ArchNodeType = (typeof ARCH_NODE_TYPE)[ArchNodeKind];

/**
 * DG-286: the nodes an architecture title block counts ("5 nodes"): every drawn box, never a
 * zone's frame nor a note. The canvas and the live view (the edit modal's preview) share it.
 */
export function archNodeCount(nodes: readonly { type?: string }[]): number {
  return nodes.filter(
    (node) => node.type !== ZONE_NODE_TYPE && node.type !== ARCH_NODE_TYPE.note,
  ).length;
}

// DG-26 — a collapsed diagram reference (interim renderer ServiceNode; DG-27 draws it).
export const ARCH_COMPOSITE_TYPE = "arch/composite";
// end DG-26

export type ArchNode = Node<ArchNodeData, ArchNodeType>;

/** The kinds that draw a mark, a title and ports (every kind but `note`). */
export type ArchMarkedKind = Exclude<ArchNodeKind, "note">;

/**
 * The glyph a node of each kind draws when its data names no `icon`, so the kind still
 * reads in the `icon` look (where no frame carries it). `actor` → `lucide/user` is the
 * item's rule; the others follow the same idea. Every name is a `LUCIDE_ICONS` key.
 */
export const ARCH_KIND_DEFAULT_ICON: Record<ArchMarkedKind, string> = {
  service: "lucide/box",
  actor: "lucide/user",
  datastore: "lucide/database",
  queue: "lucide/layers",
  external: "lucide/globe",
};

/** The `card` look's eyebrow when the node names no `provider`. */
export const ARCH_KIND_LABEL: Record<ArchMarkedKind, string> = {
  service: "Service",
  actor: "Actor",
  datastore: "Data store",
  queue: "Queue",
  external: "External system",
};
