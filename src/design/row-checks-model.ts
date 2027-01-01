/**
 * DG-609: which "Check this" mark belongs to which row of the theme editor, and (DG-652) to
 * which slide layout of the story design editor. The marks sit in the
 * design system's package text (`checks: [{ part, key, from }]`); the editor's rows are named by
 * theme terms. Slide layouts are keyed by their Atlas layout id. Colours are keyed by role id, logos by ground (light is the primary logo, dark the
 * inverse), type by the use the import read (the import's own heading and text words decide
 * which of the theme's two font slots a use fills), artwork by its slug. Pure, for the tests.
 */
import type { PackageCheck } from "../managed/profile/package-checks-model";

/** The uses the import files under each font slot (server/managed/design-import.mjs). */
const FONT_USES = {
  display: ["headings", "heading", "display", "titles"],
  body: ["text", "body", "body text", "copy"],
} as const;

const LOGO_GROUND = { primary: "light", inverse: "dark" } as const;

const find = (
  marks: readonly PackageCheck[],
  part: string,
  matches: (key: string) => boolean,
): PackageCheck | null =>
  marks.find((mark) => mark.part === part && matches(mark.key)) ?? null;

/** The open mark of a colour role (`brand.accent`), if any. */
export const colourMark = (marks: readonly PackageCheck[], roleId: string) =>
  find(marks, "colours", (key) => key === roleId);

/** The open mark of the heading (`display`) or text (`body`) font slot, if any. */
export const fontMark = (
  marks: readonly PackageCheck[],
  slot: "display" | "body",
) =>
  find(marks, "type", (key) =>
    (FONT_USES[slot] as readonly string[]).includes(key.trim().toLowerCase()),
  );

/** The open mark of the primary or inverse logo, if any. */
export const logoMark = (
  marks: readonly PackageCheck[],
  slot: "primary" | "inverse",
) => find(marks, "logos", (key) => key === LOGO_GROUND[slot]);

/** The open mark of an artwork piece, by its slug, if any. */
export const artworkMark = (marks: readonly PackageCheck[], slug: string) =>
  find(marks, "artwork", (key) => key === slug);

/** The open mark of an imported slide layout, by its Atlas layout id (`title-content`). */
export const layoutMark = (marks: readonly PackageCheck[], layoutId: string) =>
  find(marks, "layouts", (key) => key === layoutId);
