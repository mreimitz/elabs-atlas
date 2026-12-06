/** Types of design-splice.mjs (DG-327): span-scoped splices on stored design text. */

/** Why an operation wrote nothing. */
export type SpliceReason = "changed" | "source-only" | "invalid";

/** The changed range of the new text, `[from, to)`. */
export interface SpliceSpan {
  from: number;
  to: number;
}

export type SpliceResult =
  | { ok: true; text: string; span: SpliceSpan }
  | { ok: false; reason: SpliceReason; detail?: string };

/** What the caller read at the target; `null` or `undefined` when it was absent. */
export type SpliceRead = unknown;

export type ThemeRoleGroup =
  "brand" | "slide" | "document" | "diagram" | "illustration";
export type SpliceScheme = "light" | "dark" | "both";

/** A role's stored value: one colour for both schemes, or `{ light, dark }`. */
export type ThemeRoleRead =
  | string
  | { readonly light?: string; readonly dark?: string }
  | null
  | undefined;

export interface SpliceRect {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

/** A master zone, a layout's override of one, or a region's `at`. */
export type RectTarget =
  | { zone: string; layout?: undefined; region?: undefined }
  | { layout: string; zone: string; region?: undefined }
  | { layout: string; region: string; zone?: undefined };

export declare const THEME_ROLE_GROUPS: readonly ThemeRoleGroup[];

/**
 * DG-533: keys from the top-level mapping; a non-negative integer after a key steps into that
 * list's item (read and written through, never created or removed).
 */
export type SplicePath = readonly (string | number)[];

export declare function readAt(
  text: string,
  path: SplicePath,
):
  | { ok: true; value: unknown }
  | { ok: false; reason: "invalid"; detail?: string };

export declare function setScalar(
  text: string,
  op: {
    path: SplicePath;
    value: string | number | boolean;
    read: SpliceRead;
  },
): SpliceResult;
export declare function removeEntry(
  text: string,
  op: { path: readonly string[]; read: SpliceRead },
): SpliceResult;

export declare function setThemeRole(
  text: string,
  op: {
    group: ThemeRoleGroup;
    role: string;
    scheme: SpliceScheme;
    value: string;
    read: ThemeRoleRead;
  },
): SpliceResult;
export declare function resetThemeRole(
  text: string,
  op: {
    group: ThemeRoleGroup;
    role: string;
    scheme: SpliceScheme;
    read: ThemeRoleRead;
  },
): SpliceResult;

export declare function setThemeFont(
  text: string,
  op: {
    slot: "display" | "body";
    value: string;
    read: string | null | undefined;
  },
): SpliceResult;
export declare function resetThemeFont(
  text: string,
  op: { slot: "display" | "body"; read: string | null | undefined },
): SpliceResult;
export declare function setThemeLogo(
  text: string,
  op: {
    slot: "primary" | "inverse";
    value: string;
    read: string | null | undefined;
  },
): SpliceResult;
export declare function resetThemeLogo(
  text: string,
  op: { slot: "primary" | "inverse"; read: string | null | undefined },
): SpliceResult;

export declare function setStoryToken(
  text: string,
  op: { role: string; value: string; read: string | null | undefined },
): SpliceResult;
export declare function resetStoryToken(
  text: string,
  op: { role: string; read: string | null | undefined },
): SpliceResult;

export type StoryFontKey = "family" | "light" | "regular" | "medium" | "bold";
export declare function setStoryFont(
  text: string,
  op:
    | { key: "family"; value: string; read: string | null | undefined }
    | {
        key: Exclude<StoryFontKey, "family">;
        value: number;
        read: number | null | undefined;
      },
): SpliceResult;
export declare function resetStoryFont(
  text: string,
  op: { key: StoryFontKey; read: string | number | null | undefined },
): SpliceResult;

export declare function rectPath(target: RectTarget): string[] | null;
export declare function setRect(
  text: string,
  op: {
    target: RectTarget;
    rect: SpliceRect;
    /** The keys the caller read; `null`/`undefined` for an absent override, `false` for a hidden one. */
    read: SpliceRect | false | null | undefined;
  },
): SpliceResult;

export declare function layoutCopyName(
  existing: readonly string[],
  name: string,
): string;
export declare function duplicateLayout(
  text: string,
  op: { layout: string; read: unknown },
):
  | { ok: true; text: string; span: SpliceSpan; name: string }
  | { ok: false; reason: SpliceReason; detail?: string };
