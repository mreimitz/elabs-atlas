/** Types of design-layouts.mjs: a page design's stored picture layout (DG-178). */
import type { DecorationAnchor } from "./document-references.mjs";

export interface StoredPlacement {
  on: "cover" | "chapter";
  art: `design/${string}`;
  at: DecorationAnchor;
  size: number;
  bleed: boolean;
  every?: number;
  alternate?: boolean;
  x?: number;
  y?: number;
}

export const DESIGN_LAYOUT_LIMIT: number;

/** Why `value` is not a stored layout, or null. `slugs` defaults to the release's pieces. */
export function designLayoutProblem(
  value: unknown,
  slugs?: readonly string[],
): string | null;

/** The layout as stored: each rule's known keys in a fixed order, numbers rounded to 0.0001. */
export function normalizeDesignLayout(
  value: readonly StoredPlacement[],
): StoredPlacement[];

/** Whether `id` names a document design. */
export function isDocumentDesign(id: unknown): boolean;
