/**
 * DG-539: the words of a board's walkthrough, the same in the editor, the board reader and a Story
 * scene: what a step is called while its author gave it no title, and what it shows. A name is
 * worked out from the board each time, so renaming a frame renames its step.
 */
import type { StepKind, WhiteboardStep } from "../spec/whiteboard-steps.mjs";
import { stepKind } from "../spec/whiteboard-steps.mjs";
import type { StepWas, WhiteboardBoard } from "../spec/whiteboard-source.mjs";
import { EDITOR_LABELS } from "./editor/editor-labels";
import { pickLabel } from "./pick-label";

const KINDS: Record<StepKind, string> = {
  frame: "Frame",
  layout: "Layout",
  cell: "Cell",
  area: "Area",
  objects: "Objects",
  rect: "Area",
};

export const WALKTHROUGH_LABELS = Object.freeze({
  tab: "Walkthrough",
  add: "Add step",
  addHint: "Select something, or draw an area, to add a step.",
  draw: "Draw area",
  drawing:
    "Drag over the area the step shows, or press Enter for what you see now.",
  choosing:
    "Click what the step shows, drag over an area, or press Enter for what you see now.",
  empty:
    "No steps yet. Select a frame, an object or an area and choose Add step.",
  list: "Steps",
  title: "Step title",
  caption: "Caption",
  count: (n: number, most: number) => `${n} of ${most}`,
  save: "Save step",
  preview: "Preview walkthrough",
  removed: "This step's target was removed. It shows its last position.",
  retarget: "Choose a new target",
  remove: "Remove step",
  moved: (at: number, of: number) => `Step ${at} of ${of}`,
  position: (at: number, of: number) => `Step ${at} of ${of}`,
  steps: (n: number) => (n === 1 ? "1 step" : `${n} steps`),
  previous: "Previous",
  next: "Next",
  backToStep: "Back to step",
  endPreview: "End preview",
  more: "More",
  less: "Less",
  /** History names. */
  history: {
    add: "Add step",
    edit: "Edit step",
    order: "Reorder steps",
    target: "Change step target",
    remove: "Remove step",
  },
});

/** What a step showed before its target was removed, or null while it has one. */
export const stepWas = ({ view }: WhiteboardStep): StepWas | null =>
  ("rect" in view && view.was) || null;

/** The kind of what a step shows: "Frame", "Sticky note", "3 objects". */
export function stepKindName(
  board: WhiteboardBoard,
  step: WhiteboardStep,
): string {
  const { view } = step;
  if ("objects" in view) {
    if (view.objects.length > 1) return `${view.objects.length} objects`;
    const type = board.objects.find(({ id }) => id === view.objects[0])?.type;
    return EDITOR_LABELS.kinds[type ?? ""] ?? "Object";
  }
  return KINDS[stepWas(step) ?? stepKind(view)];
}

/** A step's name: its title, else the words of what it shows. */
export function stepName(board: WhiteboardBoard, step: WhiteboardStep): string {
  if (step.title) return step.title;
  const { view } = step;
  if ("frame" in view) return pickLabel(board, [view.frame]);
  if ("layout" in view) return pickLabel(board, [view.layout]);
  if ("objects" in view && view.objects.length === 1)
    return pickLabel(board, view.objects);
  if ("area" in view)
    return board.areas.find(({ id }) => id === view.area)?.name || KINDS.area;
  if ("cell" in view)
    for (const object of board.objects) {
      if (object.type !== "layout") continue;
      const at = object.cells.findIndex(({ id }) => id === view.cell);
      if (at >= 0)
        return EDITOR_LABELS.cellName(at + 1, object.cells.length, true);
    }
  return stepKindName(board, step);
}
