// The JSON Schema (2020-12) of a document design (DG-320, RS-27 concept §3.1, owner decision H8).
// `pnpm schema:build` writes it to schema/document-design.v1.json. A document design names its
// theme and the fixed code layout (`family`), may override the theme's tokens, brand, fonts,
// logos and document roles (same shapes as schema/theme.v1.json), and places the cover and
// page-art zones (`$defs/zone`, shared with the story design). Running headers and footers
// belong to the family. server/managed/document-design.mjs validates it.
import themeSchema, { SEMVER_PATTERN } from "./theme-schema.mjs";
import { DOCUMENT_ZONE_DEFS } from "./design-zone-schema.mjs";

/** The fixed code layouts a document design picks from. */
export const DOCUMENT_FAMILIES = Object.freeze(["plain", "whitepaper"]);
/** The theme groups a document design may override. */
export const DOCUMENT_OVERRIDE_GROUPS = Object.freeze([
  "tokens",
  "brand",
  "fonts",
  "logos",
  "document",
]);

export default {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Atlas document design v1",
  description:
    "A document design (DG-320; RS-27 concept §3.1, H8): `design`, `version`, the `theme` it takes (pinned by `theme-version` when set), the fixed code layout `family`, a `label`, whether the document opens with a `contents` page, theme `overrides` (tokens, brand, fonts, logos, document; the shapes of schema/theme.v1.json) and the cover and page-art `zones` (rect in page shares: `w` and `h` 0 to 1, `x` and `y` -1 to 1.5 with the centre -0.5 to 1.5, so a picture may hang off any page edge; `behind-next` sits behind the next figure or card; `art` names any Design piece slug, a digit first included).",
  type: "object",
  additionalProperties: false,
  required: ["design", "version", "theme", "family"],
  properties: {
    design: { $ref: "#/$defs/name" },
    version: { type: "string", maxLength: 64, pattern: SEMVER_PATTERN },
    theme: { $ref: "#/$defs/name" },
    "theme-version": {
      type: "string",
      maxLength: 64,
      pattern: SEMVER_PATTERN,
    },
    family: { enum: [...DOCUMENT_FAMILIES] },
    label: { type: "string", minLength: 1, maxLength: 80 },
    description: { $ref: "#/$defs/text" },
    contents: { type: "boolean" },
    overrides: {
      description:
        "Overrides of the theme for documents of this design, in the theme's shapes.",
      type: "object",
      additionalProperties: false,
      minProperties: 1,
      properties: Object.fromEntries(
        DOCUMENT_OVERRIDE_GROUPS.map((group) => [
          group,
          themeSchema.properties[group],
        ]),
      ),
    },
    zones: { $ref: "#/$defs/zones" },
  },
  $defs: {
    ...Object.fromEntries(
      ["name", "text", "colour", "scheme-colour", "token-value", "font"].map(
        (name) => [name, themeSchema.$defs[name]],
      ),
    ),
    ...DOCUMENT_ZONE_DEFS,
  },
};
