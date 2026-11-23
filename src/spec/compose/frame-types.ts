/**
 * DG-116 — the plain inputs and outputs of a frame: an element that draws a referenced diagram of
 * another kind read-only inside itself (`expand: true` with a `ws/` ref). Types only, so the
 * inline expansions (`inline.ts`, `expand-process.ts`) can take the hooks without importing the
 * planner (`frames.ts`), which imports them.
 */
import type { DiagramKind } from "../dialect/types";
import type { ComponentEntry, ComponentTable } from "./resolver";

/** A frame's content is drawn at its natural size, capped at about this and zoomed to fit. */
export const FRAME_MAX_WIDTH = 640;
export const FRAME_MAX_HEIGHT = 480;
/** The size a frame takes until its diagram has been laid out once (no size reported yet). */
export const FRAME_PENDING_WIDTH = 320;
export const FRAME_PENDING_HEIGHT = 200;

export interface FrameSize {
  width: number;
  height: number;
}

/**
 * The frame inputs of one compile, all plain data: the read-only expand and collapse overrides
 * (root element ids), the natural sizes reported for frames already laid out (by `frameKey`), and
 * for a diagram drawn inside a frame, the reference chain above it and the budget it starts with.
 */
export interface FrameInputs {
  expand?: ReadonlySet<string>;
  collapse?: ReadonlySet<string>;
  frameSizes?: ReadonlyMap<string, FrameSize>;
  frame?: FrameScope;
}

/** Where a diagram drawn in a frame sits: the files above it, and what is left of the budget. */
export interface FrameScope {
  chain: readonly string[];
  budget: number;
}

/** One planned frame, on its host's data as `frame`. */
export interface CompiledFrame {
  /** The workspace file drawn inside. */
  path: string;
  kind: DiagramKind;
  /** The key its natural size is reported and looked up under. */
  key: string;
  /** What the diagram inside compiles with (`FrameInputs.frame`). */
  scope: FrameScope;
  /** Outer size of the drawn content, after the cap. */
  width: number;
  height: number;
  /** Zoom from the natural size to `width` × `height` (1 when it fits). */
  scale: number;
  /** True until the natural size is known; the size is then a placeholder. */
  pending?: true;
  /** True when the expansion is the file's own `expand: true` (not a reader's override). */
  authored?: true;
}

/** Shared and mutable: what is left of the imported-element budget across one compile. */
export interface FrameBudget {
  remaining: number;
}

export type OkEntry = Extract<ComponentEntry, { status: "ok" }>;

/**
 * Handed to an inline expansion: it shares `budget`, starts its reference chain at `chain`, asks
 * `wants` whether a host of another kind expands, and hands such a host to `frame`.
 */
export interface FrameHooks {
  table: ComponentTable;
  budget: FrameBudget;
  chain: readonly string[];
  /** `atRoot`: the host is the compiled file's own (overrides apply only there). */
  wants(hostId: string, authored: boolean, atRoot: boolean): boolean;
  frame(
    hostId: string,
    entry: OkEntry,
    chain: readonly string[],
    anchor: string,
    authored: boolean,
  ): void;
}
