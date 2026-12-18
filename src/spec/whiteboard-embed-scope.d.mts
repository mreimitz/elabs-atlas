/** Types of whiteboard-embed-scope.mjs: the `scope` of a document's `::whiteboard` (DG-540). */

/** The part of a board a document's figure shows; absent (null) is the whole board. */
export type BoardScope =
  | { type: "frame"; id: string }
  | { type: "area"; name: string }
  | { type: "rect"; rect: { x: number; y: number; w: number; h: number } }
  | { type: "steps"; ids: string[] };

export const BOARD_SCOPE_ID: RegExp;
export const BOARD_AREA_NAME_MAX: number;
export const BOARD_SCOPE_STEPS_MAX: number;
export const BOARD_SCOPE_KINDS: readonly (
  "frame" | "area" | "rect" | "steps"
)[];
export const BOARD_SCOPE_MESSAGES: Readonly<{
  kind: string;
  id: string;
  area: string;
  rect: string;
  stepsEmpty: string;
  stepsMany: string;
  stepsDuplicate: string;
}>;

/** The scope `value` names, or `{ problem }` with the message of what is wrong. */
export function readBoardScope(
  value: unknown,
): BoardScope | { problem: string };
/** `readBoardScope` of an attribute as written, its character references decoded first. */
export function readBoardScopeAttribute(
  raw: string,
): BoardScope | { problem: string };
/** The attribute value naming `scope`; null for the whole board or a scope that would not read back. */
export function writeBoardScope(
  scope: BoardScope | null | undefined,
): string | null;
/** Whether two scopes name the same part (null and undefined are the whole board). */
export function sameBoardScope(
  a: BoardScope | null | undefined,
  b: BoardScope | null | undefined,
): boolean;
/** The reference index parts one scope names: one per frame, area or rectangle, one per step. */
export function boardScopeParts(
  scope: BoardScope | null | undefined,
): { scope: "frame" | "area" | "rect" | "step"; ref: string }[];
