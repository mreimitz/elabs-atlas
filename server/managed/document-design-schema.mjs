// The JSON Schema (2020-12) of a document design (DG-320, RS-27 concept §3.1, owner decision H8).
// `pnpm schema:build` writes it to schema/document-design.v1.json. A document design names its
// theme and the fixed code layout (`family`), may override the theme's tokens, brand, fonts,
// logos and document roles (same shapes as schema/theme.v1.json), and places the cover and
// page-art zones (`$defs/zone`, shared with the story design). Running headers and footers
// belong to the family. server/managed/document-design.mjs validates it.
import themeSchema, { SEMVER_PATTERN } from "./theme-schema.mjs";
import { DOCUMENT_ZONE_DEFS } from "./design-zone-schema.mjs";
import {
  DOCUMENT_TYPOGRAPHY_METRICS,
  DOCUMENT_LAYOUT_METRICS,
  DOCUMENT_PRINT_CHOICES,
  DOCUMENT_COVER_LINE,
} from "./document-print-metrics.mjs";

/** The fixed code layouts a document design picks from. */
export const DOCUMENT_FAMILIES = Object.freeze([
  "plain",
  "whitepaper",
  "basic",
]);
/**
 * DG-467: the frames a diagram embed takes (`::diagram{frame}`, document-references.mjs). A
 * design's `figures.diagram-frame` is the default of its diagram embeds; an embed's own wins.
 */
export const DIAGRAM_FRAMES = Object.freeze(["none", "plain", "card"]);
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
    "A document design (DG-320; RS-27 concept §3.1, H8): `design`, `version`, the `theme` it takes (pinned by `theme-version` when set), the fixed code layout `family`, a `label`, whether the document opens with a `contents` page, the default frame of its diagram embeds (`figures.diagram-frame`: none, plain or card; an embed's own `frame` wins), theme `overrides` (tokens, brand, fonts, logos, document; the shapes of schema/theme.v1.json), the Basic family's fixed first-page `cover-line` and the cover and page-art `zones` (rect in page shares: `w` and `h` 0 to 1, `x` and `y` -1 to 1.5 with the centre -0.5 to 1.5, so a picture may hang off any page edge; `behind-next` sits behind the next figure or card; `art` names any Design piece slug, a digit first included).",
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
    figures: {
      description: "How this design draws a document's figures (DG-467).",
      type: "object",
      additionalProperties: false,
      minProperties: 1,
      properties: {
        "diagram-frame": {
          description:
            "The frame of a diagram embed without its own `frame`: none (no frame), plain (a hairline border, no fill) or card (the figure frame; on paper the white card). One frame per embed: plain and card draw the diagram without its ground panel.",
          enum: [...DIAGRAM_FRAMES],
        },
      },
    },
    frame: {
      description:
        "Optional A4 geometry in millimetres and numbering. Omitted values keep family defaults.",
      type: "object",
      additionalProperties: false,
      properties: {
        margin: {
          type: "object",
          additionalProperties: false,
          properties: Object.fromEntries(
            ["top", "right", "bottom", "left"].map((k) => [
              k,
              { type: "number", minimum: 0, maximum: 80 },
            ]),
          ),
        },
        "closing-bottom": {
          type: "number",
          minimum: 0,
          maximum: 80,
          description:
            "Inset in millimetres from the physical page bottom for a closing band. Omitted: use content bottom.",
        },
        "running-start-page": { type: "integer", enum: [1, 2] },
        "page-number-offset": { type: "integer", minimum: 0, maximum: 10 },
      },
    },
    typography: {
      description:
        "Optional print metrics in points (leading is a baseline distance). Only named numeric metrics are accepted.",
      type: "object",
      additionalProperties: false,
      properties: DOCUMENT_TYPOGRAPHY_METRICS,
    },
    layout: {
      description:
        "Optional bounded point spacing and named presentation choices for the Basic family. Brand-specific values live in the saved design. DG-571 print roles: `descriptor-weight` and `contents-row-weight` (regular, medium, semibold, bold); `descriptor-colour`, `contents-row-colour` and `light-aside-stroke` name a colour role of the design's theme (accent, accent-strong, accent-2, ink, ink-strong, muted, rule, heading, subheading, bullet, sidebar-title); `light-aside: border` draws a light aside as a 1 pt border in its `light-aside-stroke` role (default its title colour) with no fill; `cover-title-top` places the first page's title that many points below the content top whatever `typography.opening-space` is, and `cover-title-width` bounds its width so it wraps, at most three lines.",
      type: "object",
      additionalProperties: false,
      properties: {
        ...DOCUMENT_LAYOUT_METRICS,
        ...Object.fromEntries(
          Object.entries(DOCUMENT_PRINT_CHOICES).map(([name, values]) => [
            name,
            { enum: Object.keys(values) },
          ]),
        ),
      },
    },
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
    "cover-line": {
      ...DOCUMENT_COVER_LINE,
      description:
        "DG-571: one fixed line of plain text the Basic family prints at the bottom left of the first page, in the footer title's size and colour (1 to 160 characters, one line).",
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
