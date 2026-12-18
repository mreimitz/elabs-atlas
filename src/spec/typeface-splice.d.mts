/** Types of typeface-splice.mjs (DG-549): span-scoped edits of a theme's `typefaces`. */
import type { SpliceSpan } from "./design-splice.mjs";

export type TypefaceStyle = "normal" | "italic";

/** One font file of a family: `file` is `sha256:<64 lowercase hex>`. */
export interface TypefaceFile {
  file: string;
  weight: number;
  style: TypefaceStyle;
}

/** A family as written: its files and, for information only, its source and licence. */
export interface TypefaceFamily {
  source?: string;
  licence?: string;
  files: TypefaceFile[];
}

export type TypefaceSpliceResult =
  | { ok: true; text: string; span: SpliceSpan }
  | {
      ok: false;
      reason: "changed" | "source-only" | "invalid";
      detail?: string;
    };

export declare const TYPEFACE_FAMILY: RegExp;

export function setTypeface(
  text: string,
  op: { family: string; value: TypefaceFamily | null; read: unknown },
): TypefaceSpliceResult;

export function readTypeface(
  text: string,
  family: string,
):
  | { ok: true; value: unknown }
  | { ok: false; reason: "invalid"; detail?: string };

export function typefaceWithFile(
  current: unknown,
  file: {
    file: string;
    weight: number;
    style: TypefaceStyle;
    source?: string;
    licence?: string;
  },
): TypefaceFamily;
