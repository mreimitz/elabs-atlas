// DG-320 (RS-27 concept §3.4): one placement model. A zone is one JSON Schema definition shared by
// the story-design (`story-template`) and document-design schemas, spread into each schema's
// `$defs` so `#/$defs/zone` resolves in both: `content` (`{ art }`, `{ logo }` or `{ text }`),
// `on` (`cover`, `chapter`, `every`, `layout:<name>`), `rect` (canvas px for a slide at
// 1920 x 1080, page shares for a document page; the document validator checks the shares),
// `anchor` (nine anchors plus `full`; a document zone also `behind-next`) and `size`, `bleed`,
// `flip`, `every`,
// `alternate`. A zone places by `rect`, by `anchor`, or both. Reading zones (one src/spec module
// for editor, preview, PDF and viewer) is DG-321's.

/** The nine anchors plus `full`; DG-178's `behind-next` is a layering choice, not a place. */
export const ZONE_ANCHORS = Object.freeze([
  "top-left",
  "top",
  "top-right",
  "left-middle",
  "center",
  "right-middle",
  "bottom-left",
  "bottom",
  "bottom-right",
  "full",
]);

/** The text a zone may carry. */
export const ZONE_TEXTS = Object.freeze([
  "footnote",
  "page-number",
  "confidentiality",
]);

const NAME = "[a-z][a-z0-9-]{0,63}";

/** `$defs` entries to spread into a schema's own `$defs` (names `zone`, `zones`, `zone-*`). */
export const ZONE_DEFS = Object.freeze({
  zone: {
    description:
      "One placement (RS-27 §3.4): what it shows, on which pages or slides, and where.",
    type: "object",
    additionalProperties: false,
    required: ["content", "on"],
    // The branches restate the types so a strict validator (Ajv strictRequired, strictTypes) accepts them.
    anyOf: [
      {
        type: "object",
        required: ["anchor"],
        properties: { anchor: { type: "string" } },
      },
      {
        type: "object",
        required: ["rect"],
        properties: { rect: { type: "object" } },
      },
    ],
    properties: {
      content: {
        description: "What the zone shows: an artwork piece, a logo or a text.",
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["art"],
            properties: {
              art: {
                description: "The id of the artwork piece shown.",
                type: "string",
                pattern: `^${NAME}$`,
              },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["logo"],
            properties: {
              logo: {
                description: "The logo shown: `primary` or `inverse`.",
                enum: ["primary", "inverse"],
              },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["text"],
            properties: {
              text: {
                description:
                  "The text shown: the footnote, the page number or the confidentiality line.",
                enum: [...ZONE_TEXTS],
              },
            },
          },
        ],
      },
      on: {
        description:
          "Where the zone shows: `cover`, `chapter`, `every`, `closing` (a document's closing band) or `layout:<name>`.",
        type: "string",
        maxLength: 72,
        pattern: `^(?:cover|chapter|every|closing|layout:${NAME})$`,
      },
      rect: {
        description:
          "The zone's box: canvas px on a slide (1920 by 1080), shares of the page on a document page.",
        type: "object",
        additionalProperties: false,
        required: ["x", "y", "w", "h"],
        properties: {
          x: {
            description: "The box's left edge.",
            $ref: "#/$defs/zone-length",
          },
          y: {
            description: "The box's top edge.",
            $ref: "#/$defs/zone-length",
          },
          w: { description: "The box's width.", $ref: "#/$defs/zone-length" },
          h: { description: "The box's height.", $ref: "#/$defs/zone-length" },
        },
      },
      anchor: {
        description:
          "Where the zone sits: one of nine anchors, or `full` over the whole page or slide.",
        enum: [...ZONE_ANCHORS],
      },
      size: {
        description:
          "The zone's width as a share of the page or slide, 0.05 to 1.",
        type: "number",
        minimum: 0.05,
        maximum: 1,
      },
      bleed: {
        description:
          "The zone runs past the margins to the page or slide edge.",
        type: "boolean",
      },
      flip: {
        description: "Mirror the zone's content horizontally.",
        type: "boolean",
      },
      every: {
        description:
          "Shows the zone on every nth of the pages or slides `on` names.",
        type: "integer",
        minimum: 1,
        maximum: 64,
      },
      alternate: {
        description:
          "Mirrors the zone to the opposite side on every other one.",
        type: "boolean",
      },
      description: {
        description: "What the zone is for, at most 500 characters.",
        type: "string",
        maxLength: 500,
      },
    },
  },
  zones: {
    description: "Named zones, at most 32.",
    type: "object",
    maxProperties: 32,
    propertyNames: { type: "string", maxLength: 64, pattern: `^${NAME}$` },
    additionalProperties: { $ref: "#/$defs/zone" },
  },
  "zone-length": { type: "number", minimum: 0, maximum: 1920 },
});

/**
 * A document zone's anchors: the shared ones plus DG-178's `behind-next` (full page width,
 * centred on the next figure or card; in a band, the band's middle), so every frozen DG-178 page
 * layout folds into a document design exactly (DG-328 F, owner decision 2026-11-19 "Keep exact
 * position"). A story design has no next figure, so its zones keep ZONE_ANCHORS.
 */
export const DOCUMENT_ZONE_ANCHORS = Object.freeze([
  ...ZONE_ANCHORS,
  "behind-next",
]);

/**
 * The lowest a document zone rect's `x` or `y` may be, in page shares. DG-178 stored a hand-moved
 * picture's centre from -0.5 to 1.5 of the page and its width up to 1, so its left or top edge
 * reached -1; a zone holds every such position (owner decision 2026-11-19). The document
 * validator checks the upper bounds and the centre.
 */
export const DOCUMENT_ZONE_OFFSET_MIN = -1;

/**
 * A document zone's `content.art`: a Design piece slug as the theme's artwork keys take it
 * (theme-schema.mjs `piece-slug`), so a piece an administrator added whose name starts with a
 * digit ("3D wave", `3d-wave`) is a zone's art too and its frozen DG-178 placement folds.
 */
export const DOCUMENT_ZONE_ART_PATTERN = "^[a-z0-9][a-z0-9-]{0,63}$";

const [artContent, ...otherContents] = ZONE_DEFS.zone.properties.content.oneOf;

/**
 * The document design's `$defs` zone entries: ZONE_DEFS with the three documented differences:
 * the `behind-next` anchor, a rect whose `x` and `y` may be negative (`zone-offset`; a picture
 * may hang off the page's left or top edge, as it could off the right or bottom), and art named
 * by any Design piece slug (`DOCUMENT_ZONE_ART_PATTERN`).
 */
export const DOCUMENT_ZONE_DEFS = Object.freeze({
  ...ZONE_DEFS,
  zone: {
    ...ZONE_DEFS.zone,
    properties: {
      ...ZONE_DEFS.zone.properties,
      "start-page": { type: "integer", minimum: 1, maximum: 10000 },
      "end-page": { type: "integer", minimum: 1, maximum: 10000 },
      content: {
        ...ZONE_DEFS.zone.properties.content,
        oneOf: [
          {
            ...artContent,
            properties: {
              art: {
                ...artContent.properties.art,
                pattern: DOCUMENT_ZONE_ART_PATTERN,
              },
            },
          },
          ...otherContents,
        ],
      },
      rect: {
        ...ZONE_DEFS.zone.properties.rect,
        properties: {
          ...ZONE_DEFS.zone.properties.rect.properties,
          x: { $ref: "#/$defs/zone-offset" },
          y: { $ref: "#/$defs/zone-offset" },
        },
      },
      anchor: { enum: [...DOCUMENT_ZONE_ANCHORS] },
    },
  },
  "zone-offset": {
    type: "number",
    minimum: DOCUMENT_ZONE_OFFSET_MIN,
    maximum: 1920,
  },
});
