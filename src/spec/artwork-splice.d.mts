/** Types of artwork-splice.mjs (DG-328): span-scoped edits of a theme's artwork pieces. */
import type {
  ThemeArtworkFormat,
  ThemeArtworkKind,
} from "../../server/managed/theme-artwork-rules.mjs";
import type { SpliceResult, SpliceSpan } from "./design-splice.mjs";

/** Why an artwork operation wrote nothing; `taken` is a slug already in use. */
export type ArtworkSpliceReason =
  "changed" | "source-only" | "invalid" | "taken";

export type ArtworkSpliceFailure = {
  ok: false;
  reason: ArtworkSpliceReason;
  detail?: string;
};

export type ArtworkFormat = ThemeArtworkFormat;
export type ArtworkKind = ThemeArtworkKind;

/** A piece as stored: `image` is `sha256:<64 lowercase hex>`. */
export interface ArtworkPiece {
  image: string;
  format?: ArtworkFormat;
  /** What the piece is for (DG-551); absent: an element. */
  kind?: ArtworkKind;
  label?: string;
  family?: string;
  anchor?: string;
  bleed?: boolean;
  size?: number;
  tone?: "light" | "dark" | "any";
  flip?: string;
  description?: string;
}

export declare const ARTWORK_SLUG: RegExp;
export declare const ADDED_ARTWORK_DEFAULTS: Readonly<{
  family: "background";
  anchor: "top-right";
  size: 0.4;
  bleed: false;
  tone: "light";
}>;

/** The slug of a piece named `name`, or null when it holds no letters or digits. */
export declare function artworkSlug(name: string): string | null;

export declare function addArtworkPiece(
  text: string,
  op: {
    name: string;
    image: string;
    format: ArtworkFormat;
    /** Written only when given. */
    kind?: ArtworkKind;
    /** What the caller saw at the slug: absent is `null`/`undefined`. */
    read: unknown;
    /** Slugs the resolved theme already shows (inherited pieces). */
    inUse?: readonly string[];
  },
):
  | { ok: true; text: string; span: SpliceSpan; slug: string }
  | ArtworkSpliceFailure;

export declare function replaceArtworkImage(
  text: string,
  op: {
    slug: string;
    image: string;
    format: ArtworkFormat;
    /** Written only when given (a larger picture can need another kind). */
    kind?: ArtworkKind;
    read: unknown;
  },
): SpliceResult | ArtworkSpliceFailure;

export declare function retireArtworkPiece(
  text: string,
  op: { slug: string; read: unknown },
): SpliceResult | ArtworkSpliceFailure;

export declare function unretireArtworkPiece(
  text: string,
  op: { slug: string; read: null; piece?: ArtworkPiece },
): SpliceResult | ArtworkSpliceFailure;

export declare function readArtworkPiece(
  text: string,
  slug: string,
):
  | { ok: true; value: unknown }
  | { ok: false; reason: "invalid"; detail?: string };
