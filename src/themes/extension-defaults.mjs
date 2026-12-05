/**
 * The Atlas theme extension of the shipped base theme (DG-320, RS-27 concept §3.1 and §3.3):
 * what brand-ui has no token for, in role groups, each role with its default. Pure data, no
 * DOM, so the server, the PDF and the published viewer read it as the browser does. The roles and
 * their defaults are data of the organization pack (`theme.extensionDefaults`, read through
 * `base-theme-data.mjs`); the pack's token table (`theme.tokens`) holds the base values the
 * defaults name.
 *
 * A default is one of
 * - `"--name"`: a base custom property of the code theme, a brand-ui token
 *   (`tokens.generated.json` `tokens`) or one of Atlas's own (`atlas`, for the fonts);
 * - `"group.role"`: another extension role, resolved first.
 * So a theme that overrides nothing is the application theme (owner decision H9): stories,
 * documents, diagrams and illustrations all derive from it by default.
 *
 * Groups
 * - `brand`: the P39 role set (concept §3.3 table), each default a base token or a brand role.
 * - `fonts`: the brand's `display` and `body` families.
 * - `logos`: `primary` and `inverse`, keys into the theme's artwork set; by default brand-ui's
 *   own lockup (the shipped base carries no logo artwork).
 * - `slide`, `document`, `diagram`, `illustration`: the consumer roles, each mapped onto a brand
 *   role so every consumer keeps its own vocabulary (concept §3.3 consumer list).
 * The artwork set has no defaults: a stored theme adds its pieces (`artwork`).
 *
 * Resolution (the order of layers, merging, the light and dark values) is DG-321's.
 */

import { extensionDefaultsData } from "./base-theme-data.mjs";

/** The colour groups: every role takes a colour, per scheme or for both. */
export const COLOUR_GROUPS = Object.freeze([
  "brand",
  "slide",
  "document",
  "diagram",
  "illustration",
]);

/** Every extension group a stored theme may write, in the order of the theme schema. */
export const EXTENSION_GROUPS = Object.freeze([
  "brand",
  "fonts",
  "logos",
  "artwork",
  "slide",
  "document",
  "diagram",
  "illustration",
]);

const { roles: packRoles, follows: FOLLOWS } = extensionDefaultsData;
// Core vocabulary stays available in editions whose default table predates these roles.
export const DOCUMENT_SIDEBAR_ROLES = Object.freeze({
  "sidebar-light-paper": "brand.surface-alt",
  "sidebar-light-ink": "brand.ink",
  "sidebar-light-title": "brand.ink-strong",
  "sidebar-dark-paper": "document.band",
  "sidebar-dark-ink": "brand.ink-inverse",
  "sidebar-dark-title": "brand.ink-inverse",
});
const ROLES = {
  ...packRoles,
  document: {
    ...packRoles.document,
    ...Object.fromEntries(
      Object.entries(DOCUMENT_SIDEBAR_ROLES).map(([role, source]) => [
        role,
        packRoles.document?.[role] ?? source,
      ]),
    ),
  },
};

/**
 * A consumer role to the brand role it follows when a nearer layer wrote the brand role than wrote
 * the consumer (DG-324; `mergeThemeLayers`): every illustration role its default source, plus the
 * pack's own entries (`follows`; the hero follows `brand.accent`, because the hero the
 * theme-following canvas paints is the accent, not the fixed design's `brand.accent-strong`).
 */
export const ROLE_FOLLOWS = Object.freeze({
  ...Object.fromEntries(
    Object.entries(ROLES.illustration ?? {}).map(([role, source]) => [
      `illustration.${role}`,
      source,
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(DOCUMENT_SIDEBAR_ROLES).map(([role, source]) => [
      `document.${role}`,
      source,
    ]),
  ),
  ...FOLLOWS,
});

/** Each group's roles and their defaults, deeply frozen. `artwork` has none. */
export const EXTENSION_DEFAULTS = Object.freeze(
  Object.fromEntries(
    EXTENSION_GROUPS.filter((group) => Object.hasOwn(ROLES, group)).map(
      (group) => [group, Object.freeze({ ...ROLES[group] })],
    ),
  ),
);

/** The role names of `group`, or an empty list for `artwork` and anything unknown. */
export const extensionRoles = (group) =>
  Object.hasOwn(EXTENSION_DEFAULTS, group)
    ? Object.keys(EXTENSION_DEFAULTS[group])
    : [];
