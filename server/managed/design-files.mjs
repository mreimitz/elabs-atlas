/**
 * DG-222-C: where the catalog's design pieces live. Pure (no I/O, no Node APIs), so every surface that
 * resolves `design/<slug>` (the document pages, illustrations, the tenant overrides, the
 * presentation renderer and the server) shares one answer. A piece is SVG unless the release
 * lists it otherwise; `catalog/design.yaml` carries the same `format` and a unit test keeps the
 * two equal (design-catalog.mjs re-exports these names). Its one import is the active
 * organization pack's pieces (`release-design-files.mjs`): generated data in every bundle, read
 * from the content engine in plain Node.
 */
import {
  PACK_DESIGN_FILES,
  PACK_DESIGN_LOGO,
} from "./release-design-files.mjs";
/** A piece's file formats (`format` in the catalog, default `svg`) and their file extensions. */
export const DESIGN_FORMATS = Object.freeze(["svg", "png", "jpeg"]);
export const DESIGN_EXTENSIONS = Object.freeze({
  svg: "svg",
  png: "png",
  jpeg: "jpg",
});
/**
 * The base pieces, in `catalog/design.yaml` order: slug to file extension. An organization pack
 * adds its own (`decorations` in its manifest, DG-348) through `release-design-files.mjs`.
 */
const BASE_DESIGN_FILES = {
  "streak-light": "svg",
  "streak-left": "svg",
  "streak-on-dark": "svg",
  "data-lines": "svg",
  "data-lines-left": "svg",
  "data-lines-on-dark": "svg",
  swoosh: "svg",
  "swoosh-wide": "svg",
  "wash-corner": "svg",
};
/** The release's pieces, in release catalog order (the base, then the pack's): slug to extension. */
export const DESIGN_FILES = Object.freeze({
  ...BASE_DESIGN_FILES,
  ...PACK_DESIGN_FILES,
});

/**
 * The fixed URL of a piece's file: its extension from `DESIGN_FILES`, else from `format` (an
 * entry the release does not list), else SVG.
 */
export const designSrc = (slug, format) =>
  `/icons/design/${slug}.${
    (Object.hasOwn(DESIGN_FILES, slug) ? DESIGN_FILES[slug] : null) ??
    DESIGN_EXTENSIONS[format] ??
    "svg"
  }`;

/**
 * DG-348: the URL of the organization's logo piece for a light (or `dark`) background, drawn
 * where a design shows the logo and has none of its own; null when the pack names none.
 */
export const designLogoSrc = (dark = false) => {
  const slug = PACK_DESIGN_LOGO[dark ? "dark" : "light"];
  return slug ? designSrc(slug) : null;
};
