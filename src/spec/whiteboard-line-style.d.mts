import type { LineStyle, Pattern, ObjectType } from "./whiteboard-source.mjs";

export interface WhiteboardLineStyle {
  line: LineStyle;
  pattern: Pattern;
}

type AuthoredStyle = { line?: LineStyle | null; pattern?: Pattern | null };

export declare const WHITEBOARD_DEFAULT_LINE_STYLE: Readonly<WhiteboardLineStyle>;
export declare function overridesWhiteboardLineStyle(
  object: { type: ObjectType } & AuthoredStyle,
): boolean;

export declare function resolveWhiteboardLineStyle(
  object: { type: ObjectType } & AuthoredStyle,
  boardStyle?: AuthoredStyle | null,
): WhiteboardLineStyle | null;
