/** Types of design-files.mjs (DG-222-C). */
export type DesignFormat = "svg" | "png" | "jpeg";
export type DesignExtension = "svg" | "png" | "jpg";
export const DESIGN_FORMATS: readonly DesignFormat[];
export const DESIGN_EXTENSIONS: Readonly<Record<DesignFormat, DesignExtension>>;
/** The release's pieces in `catalog/design.yaml` order: slug to file extension. */
export const DESIGN_FILES: Readonly<Record<string, DesignExtension>>;
/** `/icons/design/<slug>.<ext>`: the release's extension, else `format`'s, else `svg`. */
export function designSrc(slug: string, format?: DesignFormat): string;
/** The organization pack's logo piece URL for a light (or dark) background; null without one. */
export function designLogoSrc(dark?: boolean): string | null;
