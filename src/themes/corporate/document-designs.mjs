/**
 * DG-323 (RS-27 concept §3.1, §3.4 and §7; owner decision H8): the document designs `plain`
 * 1.0.0 (the default) and `whitepaper` 1.0.0 as data, in the shape of
 * schema/document-design.v1.json, both on the corporate theme (descriptions: the pack's
 * `theme.content`, DG-357). Data like corporate-theme.mjs: the release seed writes them into Design › Document designs. The page
 * layout stays the fixed code family (`family`, src/managed/document-export/designs/); a design
 * chooses the family, its contents page and its zones. The zones are the families' placements
 * today (`WHITEPAPER_PLACEMENTS`, the covers' logo top left), so publishing them changes nothing
 * visible; scripts/tests/corporate-theme.test.mjs keeps them equal.
 */
import { CORPORATE_THEME_NAME } from "./corporate-theme.mjs";
import { contentThemeData } from "../base-theme-data.mjs";

/** A design's description: the pack's (`theme.content` `documentDesigns`), else the core one. */
const describe = (design, fallback) =>
  contentThemeData.documentDesigns?.[design]?.description ?? fallback;

const deepFreeze = (value) => {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
};

const COVER_LOGO = {
  content: { logo: "primary" },
  on: "cover",
  anchor: "top-left",
};

/** The default document design: the shared layout, a contents page, the theme's logo. */
export const PLAIN_DOCUMENT_DESIGN = deepFreeze({
  design: "plain",
  version: "1.0.0",
  theme: CORPORATE_THEME_NAME,
  family: "plain",
  label: "Plain",
  description: describe(
    "plain",
    "The shared layout: the logo and the customer logo, the title and the document's fields on the cover, then a contents page.",
  ),
  contents: true,
  zones: { "cover-logo": COVER_LOGO },
});

/** The whitepaper: no contents page, the light streak on the cover, data lines on chapters. */
export const WHITEPAPER_DOCUMENT_DESIGN = deepFreeze({
  design: "whitepaper",
  version: "1.0.0",
  theme: CORPORATE_THEME_NAME,
  family: "whitepaper",
  label: "Whitepaper",
  description: describe(
    "whitepaper",
    "The whitepaper look: a cover with the light streak, accent headings, dark bands and data lines on every other chapter opener.",
  ),
  contents: false,
  zones: {
    "cover-logo": COVER_LOGO,
    "cover-art": {
      content: { art: "streak-light" },
      on: "cover",
      anchor: "right-middle",
      size: 0.8,
      bleed: true,
    },
    "chapter-art": {
      content: { art: "data-lines" },
      on: "chapter",
      anchor: "bottom-right",
      size: 0.45,
      bleed: true,
      every: 2,
      alternate: true,
    },
  },
});

/** The shipped document designs, the default first. */
export const SHIPPED_DOCUMENT_DESIGNS = Object.freeze([
  PLAIN_DOCUMENT_DESIGN,
  WHITEPAPER_DOCUMENT_DESIGN,
]);
/** The default document design's name (concept §2.4). */
export const DEFAULT_DOCUMENT_DESIGN = PLAIN_DOCUMENT_DESIGN.design;
