/**
 * DG-323 (RS-27 concept §3.3 and §7): the theme `corporate` 1.0.0, the tenant default theme. No
 * DOM: the release seed writes it as the tenant's stored theme, and wherever content has no
 * resolved theme yet (the local preview, the global content fallback `themes.css`, tests) it
 * stands in for one. A stored theme holds overrides only (schema/theme.v1.json).
 *
 * DG-357: its values are data of the active organization pack (`theme.content`, read through
 * `base-theme-data.mjs`), so no organization's colours live in core: the label, the description
 * and the groups `brand`, `fonts` (optional), `slide`, `document`, `diagram` and `illustration`
 * (a colour, or `{ light, dark }`), plus `confirmWithBrand`, the values the brand team has not
 * confirmed, as `group.role`. The neutral pack writes the default component theme's values; an
 * organization pack writes its own look (its file says where each value comes from).
 */
import { contentThemeData } from "../base-theme-data.mjs";

export const CORPORATE_THEME_NAME = "corporate";
export const CORPORATE_THEME_VERSION = "1.0.0";

/** Values awaiting the brand team's confirmation, as `group.role` (the pack's `confirmWithBrand`). */
export const CONFIRM_WITH_BRAND = Object.freeze([
  ...(contentThemeData.confirmWithBrand ?? []),
]);

const deepFreeze = (value) => {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
};

const GROUPS = [
  "brand",
  "fonts",
  "slide",
  "document",
  "diagram",
  "illustration",
];

/** The theme document, in the shape of schema/theme.v1.json. */
export const CORPORATE_THEME = deepFreeze({
  theme: CORPORATE_THEME_NAME,
  version: CORPORATE_THEME_VERSION,
  extends: "base",
  label: contentThemeData.label,
  description: contentThemeData.description,
  ...Object.fromEntries(
    GROUPS.filter((group) => contentThemeData[group] !== undefined).map(
      (group) => [group, structuredClone(contentThemeData[group])],
    ),
  ),
});
