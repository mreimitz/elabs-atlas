// The JSON Schema (2020-12) of a stored theme (DG-320, RS-27 concept §3.1). `pnpm schema:build`
// writes it to schema/theme.v1.json, the published contract. A theme holds overrides only: base
// tokens by scheme (exactly the names of the brand-ui contract, read from the generated base
// token table) and the Atlas extension groups, each role from the extension defaults. The
// `extends` depth and the reserved name `base` are checked by server/managed/theme.mjs, which
// also validates this schema.
import table from "../../src/themes/base-theme-data.mjs";
import {
  COLOUR_GROUPS,
  extensionRoles,
} from "../../src/themes/extension-defaults.mjs";
import { ZONE_ANCHORS } from "./design-zone-schema.mjs";
import {
  MAX_THEME_ARTWORK_PIECES,
  THEME_ARTWORK_FORMATS,
  THEME_ARTWORK_KINDS,
} from "../../src/spec/theme-artwork-rules.mjs";
import {
  MAX_TYPEFACE_FILES,
  MAX_TYPEFACE_LICENCE,
  MAX_TYPEFACE_SOURCE,
  MAX_TYPEFACES,
  TYPEFACE_STYLES,
  TYPEFACE_WEIGHTS,
} from "../../src/spec/theme-font-rules.mjs";
import {
  DIAGRAM_LOOK_LENSES,
  DIAGRAM_LOOK_RULES,
  LOOK_COLOUR_PATTERN,
} from "../../src/spec/theme-diagram-look.mjs";

/**
 * The brand-ui token names a theme may override, in contract order (241 for 6.0.0): the light
 * scheme's, the table's first (every scheme of the table carries the same contract names).
 */
export const THEME_TOKEN_NAMES = Object.freeze(
  Object.keys(Object.values(table.schemes)[0].tokens),
);
/** The brand-ui contract the names come from, `@elabs-ai/components-tokens@<version>`. */
export const THEME_TOKEN_CONTRACT = table.contract;

export const SEMVER_PATTERN =
  "^(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})(?:-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$";
export const NAME_PATTERN = "^[a-z][a-z0-9-]*$";
/** A colour: #RGB, #RGBA, #RRGGBB, #RRGGBBAA, oklch/oklab/rgb/hsl(), or var(--token). */
export const COLOUR_PATTERN =
  "^(?:#(?:[0-9A-Fa-f]{3,4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})|(?:oklch|oklab|rgb|rgba|hsl|hsla)\\([0-9A-Za-z .,%/+-]{1,80}\\)|var\\(--[a-z0-9-]{1,80}\\))$";

const colourGroup = (group, description) => ({
  description,
  type: "object",
  additionalProperties: false,
  minProperties: 1,
  properties: Object.fromEntries(
    extensionRoles(group).map((role) => [
      role,
      { $ref: "#/$defs/scheme-colour" },
    ]),
  ),
});

/** DG-550: the JSON Schema of one lens's diagram look, from the look's own rules. */
function lookSchema(rule) {
  if (rule === "color")
    return {
      type: "string",
      maxLength: 512,
      pattern: LOOK_COLOUR_PATTERN,
    };
  if (rule === "boolean") return { type: "boolean" };
  if (rule.enum) return { enum: [...rule.enum] };
  if ("min" in rule)
    return { type: "number", minimum: rule.min, maximum: rule.max };
  return {
    type: "object",
    additionalProperties: false,
    minProperties: 1,
    properties: Object.fromEntries(
      Object.entries(rule.fields).map(([key, child]) => [
        key,
        lookSchema(child),
      ]),
    ),
  };
}

/**
 * DG-550: the diagram roles plus the look of each lens (`technical`, `visual`): fields of the
 * shipped style profile, merged over it key by key.
 */
function diagramGroup() {
  const group = colourGroup("diagram", groupDescriptions.diagram);
  return {
    ...group,
    properties: {
      ...group.properties,
      ...Object.fromEntries(
        DIAGRAM_LOOK_LENSES.map((lens) => [
          lens,
          {
            description: `DG-550: the ${lens} diagram look, fields of the shipped ${lens} style profile (cards: roles and boxes; lines: flows; regions and spacing: zones; ground, label inks and pills), merged over it key by key, nearest theme first. A diagram's file is unchanged; its style still names the lens.`,
            $ref: "#/$defs/diagram-look",
          },
        ]),
      ),
    },
  };
}

const tokenSet = {
  type: "object",
  minProperties: 1,
  propertyNames: { enum: [...THEME_TOKEN_NAMES] },
  additionalProperties: { $ref: "#/$defs/token-value" },
};

const groupDescriptions = {
  brand:
    "The brand role palette (RS-27 §3.3); every unwritten role follows its default. A diagram's hero follows `accent`, so writing only `accent-strong` leaves the hero where it was (#007A38 under corporate); write `accent` or `diagram.hero` to move it.",
  slide: "Story slide roles, one to one with the story design's token names.",
  document: "Document roles: headings, table header, bullets and the band.",
  diagram:
    "Diagram roles: ground, role fills, pills, typography, the five zone accents and the infrastructure fill.",
  illustration:
    "The illustration kit's ten roles: the seven every drawing names, and the three line tones of line figures (`ink-edge` the silhouette, `ink-mid` the inner line, `ink-mark` a flat mark).",
};

export default {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Atlas theme v1",
  description: `A stored theme (DG-320; RS-27 concept §3.1): overrides of its parent only. \`tokens\` overrides base tokens by scheme, exactly the names of ${THEME_TOKEN_CONTRACT} (THEME_TOKEN_NAMES); the extension groups (brand, fonts, logos, artwork, slide, document, diagram, illustration) override Atlas roles, a bare colour applying to both schemes; \`typefaces\` (DG-549) names the font files of a family. \`extends\` is \`base\` (the shipped theme) or one stored theme that extends \`base\` (depth at most 2), checked by server/managed/theme.mjs.`,
  type: "object",
  additionalProperties: false,
  required: ["theme", "version", "extends"],
  properties: {
    theme: { $ref: "#/$defs/name" },
    version: { type: "string", maxLength: 64, pattern: SEMVER_PATTERN },
    extends: { $ref: "#/$defs/name" },
    label: { type: "string", minLength: 1, maxLength: 80 },
    description: { $ref: "#/$defs/text" },
    tokens: {
      description: "Base-token overrides by scheme.",
      type: "object",
      additionalProperties: false,
      minProperties: 1,
      properties: { light: tokenSet, dark: tokenSet },
    },
    brand: colourGroup("brand", groupDescriptions.brand),
    fonts: {
      description: "The brand's display and body font families.",
      type: "object",
      additionalProperties: false,
      minProperties: 1,
      properties: Object.fromEntries(
        extensionRoles("fonts").map((role) => [role, { $ref: "#/$defs/font" }]),
      ),
    },
    logos: {
      description: "The primary and inverse logo, each a key of `artwork`.",
      type: "object",
      additionalProperties: false,
      minProperties: 1,
      properties: Object.fromEntries(
        extensionRoles("logos").map((role) => [role, { $ref: "#/$defs/name" }]),
      ),
    },
    artwork: {
      description:
        "Artwork pieces by slug (a design piece slug), pictures by content hash; `design/<slug>` resolves here. Merges by slug. A piece is null when this theme retires it: the slug draws nothing, whatever a farther layer or the release holds (DG-323: a retired DG-178 piece folds to null).",
      type: "object",
      maxProperties: MAX_THEME_ARTWORK_PIECES,
      propertyNames: { $ref: "#/$defs/piece-slug" },
      additionalProperties: {
        anyOf: [{ $ref: "#/$defs/artwork" }, { type: "null" }],
      },
    },
    typefaces: {
      description:
        "DG-549: font families by name (the names `fonts` roles use), each drawn from font files stored by content hash. Merges by family. A family is null when this theme retires it: it is drawn as the edition draws it, whatever a farther layer holds. A family without usable files falls back to the base font.",
      type: "object",
      minProperties: 1,
      maxProperties: MAX_TYPEFACES,
      propertyNames: { $ref: "#/$defs/font" },
      additionalProperties: {
        anyOf: [{ $ref: "#/$defs/typeface" }, { type: "null" }],
      },
    },
    ...Object.fromEntries(
      COLOUR_GROUPS.filter((group) => group !== "brand").map((group) => [
        group,
        group === "diagram"
          ? diagramGroup()
          : colourGroup(group, groupDescriptions[group]),
      ]),
    ),
  },
  $defs: {
    "diagram-look": lookSchema(DIAGRAM_LOOK_RULES),
    name: { type: "string", maxLength: 64, pattern: NAME_PATTERN },
    "piece-slug": {
      type: "string",
      maxLength: 64,
      pattern: "^[a-z0-9][a-z0-9-]{0,63}$",
    },
    text: { type: "string", maxLength: 500 },
    colour: { type: "string", maxLength: 120, pattern: COLOUR_PATTERN },
    "scheme-colour": {
      description: "A colour for both schemes, or `{ light, dark }`.",
      anyOf: [
        { $ref: "#/$defs/colour" },
        {
          type: "object",
          additionalProperties: false,
          minProperties: 1,
          properties: {
            light: { $ref: "#/$defs/colour" },
            dark: { $ref: "#/$defs/colour" },
          },
        },
      ],
    },
    "token-value": {
      description:
        "A CSS value for one base token: no declaration or block delimiters.",
      type: "string",
      minLength: 1,
      maxLength: 200,
      pattern: "^[^;{}<>\\\\]+$",
    },
    font: {
      type: "string",
      minLength: 1,
      maxLength: 80,
      pattern: "^[A-Za-z0-9 -]+$",
    },
    typeface: {
      description:
        "One font family: its files, one per weight and style, and, for information only, where it comes from and its licence (owner decision 2026-12-18: neither is required or checked).",
      type: "object",
      additionalProperties: false,
      required: ["files"],
      properties: {
        source: {
          description:
            "Optional, for information: where the font comes from (a foundry, a project, a link).",
          type: "string",
          minLength: 1,
          maxLength: MAX_TYPEFACE_SOURCE,
        },
        licence: {
          description:
            "Optional, for information: the font's licence, its text or a link to it. Atlas does not check it.",
          type: "string",
          minLength: 1,
          maxLength: MAX_TYPEFACE_LICENCE,
        },
        files: {
          type: "array",
          minItems: 1,
          maxItems: MAX_TYPEFACE_FILES,
          items: { $ref: "#/$defs/typeface-file" },
        },
      },
    },
    "typeface-file": {
      type: "object",
      additionalProperties: false,
      required: ["file", "weight", "style"],
      properties: {
        file: { type: "string", pattern: "^sha256:[0-9a-f]{64}$" },
        weight: { enum: [...TYPEFACE_WEIGHTS] },
        style: { enum: [...TYPEFACE_STYLES] },
      },
    },
    artwork: {
      type: "object",
      additionalProperties: false,
      required: ["image"],
      properties: {
        image: { type: "string", pattern: "^sha256:[0-9a-f]{64}$" },
        format: { enum: [...THEME_ARTWORK_FORMATS] },
        kind: {
          description:
            "What the piece is for, and so how large its picture may be: a logo, an icon or an element (the default) up to 512 KiB, a background or a photo up to 8 MiB; an SVG always up to 512 KiB (DG-551).",
          enum: [...THEME_ARTWORK_KINDS],
        },
        label: { type: "string", minLength: 1, maxLength: 80 },
        family: { $ref: "#/$defs/name" },
        anchor: { enum: [...ZONE_ANCHORS] },
        bleed: { type: "boolean" },
        size: { type: "number", minimum: 0.05, maximum: 1 },
        tone: { enum: ["light", "dark", "any"] },
        flip: { type: "boolean" },
        description: { $ref: "#/$defs/text" },
      },
    },
  },
};
