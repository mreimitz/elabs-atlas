import {
  updateBoardStyle,
  type EditResult,
} from "../../spec/whiteboard-edit.mjs";
import {
  overridesWhiteboardLineStyle,
  type WhiteboardLineStyle,
} from "../../spec/whiteboard-line-style.mjs";
import {
  parseWhiteboard,
  type WhiteboardObject,
} from "../../spec/whiteboard-source.mjs";

export type StrokeField = keyof WhiteboardLineStyle;
export type StrokeValue = WhiteboardLineStyle[StrokeField];

type AuthoredStyle = Partial<WhiteboardLineStyle>;
type AuthoredBoard = {
  style?: AuthoredStyle;
  objects?: ({ id: string; type: WhiteboardObject["type"] } & AuthoredStyle)[];
};

export const canStyle = (
  object: WhiteboardObject,
): object is Extract<WhiteboardObject, { type: "shape" | "connector" }> =>
  !object.locked && (object.type === "shape" || object.type === "connector");

/** The line style popover has something to set: a line style, or a stroke's ink (DG-535). */
export const hasStroke = (object: WhiteboardObject): boolean =>
  canStyle(object) || (object.type === "ink" && !object.locked);

export function hasStrokeOverride(
  text: string,
  ids: ReadonlySet<string>,
): boolean {
  const board = parseWhiteboard(text).value as AuthoredBoard | null;
  return (
    board?.objects?.some(
      (object) => ids.has(object.id) && overridesWhiteboardLineStyle(object),
    ) ?? false
  );
}

export function editBoardStroke(
  text: string,
  field: StrokeField,
  value: StrokeValue,
): EditResult {
  return updateBoardStyle(text, { [field]: value });
}
