/** Types of whiteboard-steps.mjs: a board's walkthrough (DG-539). */
import type { EditOptions, EditResult } from "./whiteboard-edit.mjs";
import type {
  Rect,
  StepView,
  StepWas,
  WhiteboardBoard,
} from "./whiteboard-source.mjs";

export type WhiteboardStep = WhiteboardBoard["steps"][number];
export type StepKind =
  "frame" | "layout" | "cell" | "area" | "objects" | "rect";

export declare const STEP_CAPTION_MAX: 600;
export declare const STEP_TITLE_MAX: 200;
export declare const STEP_MARGIN: 0.1;

export declare function stepKind(view: StepView): StepKind;
/** The box of what a step shows, or null when it has no place. */
export declare function stepBox(
  board: WhiteboardBoard,
  step: Pick<WhiteboardStep, "view">,
): Rect | null;
/** The rectangle a step's camera fits to the screen, or null. */
export declare function stepCamera(
  board: WhiteboardBoard,
  step: Pick<WhiteboardStep, "view">,
): Rect | null;
export interface StepDiagnostic {
  code: "target-removed";
  step: string;
  was: StepWas;
  message: string;
}
export declare function stepDiagnostics(
  board: WhiteboardBoard,
): StepDiagnostic[];
/** What a step on `ids` (objects, or one layout cell) shows; null for none. */
export declare function stepViewOf(
  board: WhiteboardBoard,
  ids: readonly string[],
): StepView | null;

export declare function addStep(
  text: string,
  step: {
    view: StepView;
    title?: string;
    caption?: string;
    /** The step it follows; null puts it first; left out, last. */
    after?: string | null;
  },
  options?: EditOptions,
): EditResult;
export declare function updateStep(
  text: string,
  id: string,
  set: { title?: string; caption?: string; view?: StepView },
  options?: EditOptions,
): EditResult;
export declare function orderSteps(
  text: string,
  ids: readonly string[],
  options?: EditOptions,
): EditResult;
export declare function removeSteps(
  text: string,
  ids: readonly string[],
  options?: EditOptions,
): EditResult;
