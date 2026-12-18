/** Types of whiteboard-remap.mjs: copying part of a board onto another (DG-542). */
import type {
  EditOptions,
  EditRefusalReason,
  EditResult,
} from "./whiteboard-edit.mjs";
import type { Point, Rect } from "./whiteboard-source.mjs";

export declare const CLIP_FORMAT: "atlas.whiteboard-clip";
export declare const CLIP_VERSION: 1;

export type RemapNoteCode =
  "unbound" | "connector-outside" | "left-out" | "group-dissolved";
export declare const REMAP_NOTE_CODES: readonly RemapNoteCode[];

/** Why the caller leaves an object out of a paste. */
export type LeaveOutReason = "restricted" | "picture";
export declare const LEAVE_OUT_REASONS: readonly LeaveOutReason[];

/** One thing that differs from the source, in the order found. */
export interface RemapNote {
  code: RemapNoteCode;
  /** The source ID. */
  id: string;
  /** The connector end that became free (`unbound`). */
  end?: "from" | "to";
  /** Why it was left out (`left-out`). */
  reason?: LeaveOutReason;
  message: string;
}

/** A scope of a board as the clipboard and the MCP copy carry it. */
export interface WhiteboardClip {
  format: typeof CLIP_FORMAT;
  version: typeof CLIP_VERSION;
  /** The objects as written, in z-order. */
  objects: Record<string, unknown>[];
  /** The drawn point of every bound connector end, by connector ID and side. */
  ends: Record<string, Partial<Record<"from" | "to", Point>>>;
  /** The steps that show only what the clip holds (empty without `steps`). */
  steps: Record<string, unknown>[];
  bounds: Rect;
}

export declare function clipOf(
  text: string,
  ids: readonly string[],
  options?: { steps?: boolean },
):
  | { ok: true; clip: WhiteboardClip; notes: RemapNote[] }
  | { ok: false; reason: EditRefusalReason; detail: string };

export declare function isClip(value: unknown): value is WhiteboardClip;

export interface PasteOptions extends EditOptions {
  /** The board point the clip's box is centred on; absent or null: where it was. */
  at?: Point | null;
  leaveOut?: Record<string, LeaveOutReason>;
  /** Source media ID to the target board's own media ID. */
  media?: Record<string, string>;
  /** Add the clip's steps after the board's own. */
  steps?: boolean;
}

export declare function pasteClip(
  text: string,
  clip: unknown,
  options?: PasteOptions,
): EditResult<{
  /** Source ID (cells and steps included) to its new ID. */
  copies: Record<string, string>;
  notes: RemapNote[];
}>;

/**
 * The board with every placement of a document named in `assets` (old ID to new) placing the
 * new one, each value replaced where it is written; null when it cannot be changed exactly.
 */
export declare function rebindAssets(
  text: string,
  assets: Record<string, string>,
): { text: string; ids: string[] } | null;
