/** The words for what a person pointed at on a board: an object's own words, its kind, a count. */
import type { WhiteboardBoard } from "../spec/whiteboard-source.mjs";
import { EDITOR_LABELS } from "./editor/editor-labels";
import { textFieldOf } from "./editor/editor-tools";

const LONGEST = 40;

export function pickLabel(
  board: WhiteboardBoard | null,
  ids: readonly string[],
): string {
  if (ids.length === 0) return EDITOR_LABELS.menuCanvas;
  if (ids.length > 1) return EDITOR_LABELS.selected(ids.length);
  const object = board?.objects.find((entry) => entry.id === ids[0]);
  const field = textFieldOf(object);
  const words = field
    ? String((object as Record<string, unknown>)[field] ?? "").trim()
    : "";
  const first = words.split("\n")[0]!;
  if (first)
    return first.length > LONGEST
      ? `${first.slice(0, LONGEST - 1).trimEnd()}…`
      : first;
  if (object?.type === "layout") return EDITOR_LABELS.layouts[object.layout];
  return EDITOR_LABELS.kinds[object?.type ?? ""] ?? EDITOR_LABELS.menuCanvas;
}
