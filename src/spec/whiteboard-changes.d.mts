import type { ObjectType } from "./whiteboard-source.mjs";

export type WhiteboardChangeKind =
  ObjectType | "area" | "step" | "guide" | "setting";

export interface WhiteboardChange {
  kind: WhiteboardChangeKind;
  change: "added" | "changed" | "removed";
  /** Null for a setting of the board. */
  id: string | null;
  /** The thing's own words, else its kind and ID. */
  name: string;
  label: string;
  fields: { name: string; before: string | null; after: string | null }[];
}

/** The entry kinds that are objects on the board. */
export declare const WHITEBOARD_OBJECT_KINDS: readonly ObjectType[];

export declare function changeName(
  kind: WhiteboardChangeKind,
  item: { id: string } & Record<string, unknown>,
): string;

/** What changed between two texts of one board. */
export declare function whiteboardChanges(
  before: string,
  after: string,
): WhiteboardChange[];
