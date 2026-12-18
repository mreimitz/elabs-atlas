/** Types of whiteboard-edit.mjs: the edit commands every board edit goes through (DG-534). */
import type {
  Anchor,
  LineStyle,
  ObjectType,
  Point,
  Pattern,
  Rect,
  WhiteboardDiagnostic,
  WhiteboardGuide,
} from "./whiteboard-source.mjs";

export declare const ID_PREFIXES: Readonly<
  Record<ObjectType | "guide" | "step", string>
>;
export declare const DUPLICATE_OFFSET: 16;
export type ArrangeTarget = "front" | "back" | "forward" | "backward";
export declare const ARRANGE_TARGETS: readonly ArrangeTarget[];

export type EditRefusalReason =
  | "not-found"
  | "locked"
  | "wrong-type"
  | "duplicate-id"
  | "bad-argument"
  | "invalid";

export type EditResult<Extra = object> =
  | ({
      ok: true;
      /** The whole new text (the input when nothing changed). */
      text: string;
      changed: boolean;
      ids?: string[];
    } & Extra)
  | {
      ok: false;
      reason: EditRefusalReason;
      /** One plain line. */
      detail: string;
      diagnostics?: WhiteboardDiagnostic[];
    };

export interface EditOptions {
  /**
   * IDs deleted earlier in the board's revision chain: new IDs avoid them, and the result is
   * validated against them (a board that brings one back is invalid).
   */
  retiredIds?: Iterable<string>;
  /**
   * IDs a new ID must skip, for allocation only (never validated). The browser and MCP callers
   * pass every ID they have seen together with the server's highest retired ID per prefix, so
   * an ID deleted in this session or earlier is never handed out again. Within one command the
   * allocator also skips every ID the board had when the command started.
   */
  avoidIds?: Iterable<string>;
  maxBytes?: number;
  /**
   * One object for a run of commands, each on the text of the one before: the board is read
   * once. The results are those without it.
   */
  session?: EditSession;
}

/** Pass `{}`; the commands keep the board they last read or wrote in it. */
export interface EditSession {
  held?: unknown;
  /** How often the whole board was read, and how many characters (changed items included). */
  reads?: number;
  characters?: number;
  /** A command that would read more characters than this is refused (`bad-argument`). */
  maxCharacters?: number;
}

/** A board value as parsed or normalized; only its IDs are read. */
export type BoardIds = {
  objects?: readonly unknown[];
  areas?: readonly unknown[];
  steps?: readonly unknown[];
  guides?: readonly unknown[];
};

/** Every ID a board declares: objects, layout cells, areas, steps and guides. */
export declare function declaredIds(
  board: BoardIds | null | undefined,
): Set<string>;

export declare function newObjectId(
  board: BoardIds,
  type: ObjectType,
  taken?: Iterable<string>,
): string;

export declare function addGuide(
  text: string,
  guide: Omit<WhiteboardGuide, "id">,
  options?: EditOptions,
): EditResult;

export declare function removeGuide(
  text: string,
  id: string,
  options?: EditOptions,
): EditResult;

export declare function updateBoardStyle(
  text: string,
  style: { line?: LineStyle; pattern?: Pattern },
  options?: EditOptions,
): EditResult;

/** An object to insert: its type and keys; `id` is allocated when absent. */
export type NewObject = { type: ObjectType; id?: string } & Record<
  string,
  unknown
>;

export declare function insertObjects(
  text: string,
  objects: readonly NewObject[],
  options?: EditOptions & {
    /** Insert right after this object; null for the bottom; absent for the top. */
    after?: string | null;
    /** The frame the new objects join. */
    frame?: string;
  },
): EditResult;

export declare function updateObjects(
  text: string,
  updates: readonly {
    id: string;
    /**
     * Keys to set; null removes a key; `locked: false` removes the lock. `id`, `type` and
     * `members` are refused (group, ungroup and frame change membership).
     */
    set: Record<string, unknown>;
  }[],
  options?: EditOptions,
): EditResult;

/** Types that can be used as a named value (DG-596). */
export declare const VALUE_TYPES: readonly ObjectType[];

/** Uses a sticky, text or shape as a named value; null or blank stops using it. */
export declare function setValueName(
  text: string,
  id: string,
  name: string | null,
  options?: EditOptions,
): EditResult;

export declare function removeObjects(
  text: string,
  ids: readonly string[],
  options?: EditOptions,
): EditResult;

/** Puts `object` in the place of `id`: layer, containers, steps and bindings; `ids` is the new ID. */
export declare function replaceObject(
  text: string,
  id: string,
  object: NewObject,
  options?: EditOptions,
): EditResult;

export declare function arrange(
  text: string,
  ids: readonly string[],
  to: ArrangeTarget,
  options?: EditOptions,
): EditResult;

export declare function group(
  text: string,
  ids: readonly string[],
  options?: EditOptions & { id?: string },
): EditResult;

export declare function ungroup(
  text: string,
  groupIds: readonly string[],
  options?: EditOptions,
): EditResult;

export declare function frame(
  text: string,
  args: {
    /** An existing frame to change, or the ID of the new frame. */
    id?: string;
    title?: string;
    /** Required for a new frame. */
    box?: Rect;
    members?: readonly string[];
  },
  options?: EditOptions,
): EditResult;

export type ConnectEnd =
  string | { object: string; anchor?: Anchor } | { point: Point } | Point;

export declare function connect(
  text: string,
  args: { from: ConnectEnd; to: ConnectEnd; id?: string } & Record<
    string,
    unknown
  >,
  options?: EditOptions,
): EditResult;

export declare function duplicate(
  text: string,
  ids: readonly string[],
  options?: EditOptions & { offset?: number },
): EditResult<{ copies?: Record<string, string> }>;

export declare function translate(
  text: string,
  ids: readonly string[],
  dx: number,
  dy: number,
  options?: EditOptions,
): EditResult;

export declare function setBoxes(
  text: string,
  boxes: Readonly<Record<string, Rect>>,
  options?: EditOptions,
): EditResult;
