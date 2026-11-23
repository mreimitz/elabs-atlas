// The JSON Schema (2020-12) of the story-template manifest (DG-222). `pnpm schema:build`
// writes it to schema/story-template.v1.json, the published contract; the source lives
// here so the managed runtime reaches no file outside server/managed/.
//
// DG-320 (RS-27 §3.1, additive, schemaVersion stays "1"): optional `theme` and `theme-version`;
// with `theme` set, `fonts`, `tokens` and `artwork` become optional overrides of the theme
// (the top-level `anyOf`); optional `zones` use the placement model shared with the document
// design (`$defs/zone`, server/managed/design-zone-schema.mjs).
import { ZONE_DEFS } from "./design-zone-schema.mjs";

export default {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Atlas story template manifest v1",
  description:
    "The manifest of a `story-template` document (DG-222; RS-18 template contract §1-§6): one YAML text holding the brand's role token values, type scale, surfaces, fixed zones, artwork, layouts with their slot schemas, primitives with typed attributes, icon sets, motion, contrast pairs, class vocabulary inputs, kinds and the inline HTML/CSS parts. Role names are fixed by Atlas; values belong to the template. Cross references (a layout's artwork, a primitive's parents, a kind's default layout) are checked by server/managed/story-template.mjs, which also validates this schema.",
  type: "object",
  additionalProperties: false,
  required: [
    "template",
    "version",
    "canvas",
    "scale",
    "surfaces",
    "defaultSurface",
    "contrast",
    "fixed",
    "layouts",
    "primitives",
    "icons",
    "motion",
    "tones",
    "vocabulary",
    "kinds",
  ],
  // Without a theme the manifest carries its own fonts, tokens and artwork, as before DG-320
  // (this branch first, so its messages stay today's); with one, they are overrides.
  anyOf: [
    {
      type: "object",
      required: ["fonts", "tokens", "artwork"],
      properties: {
        fonts: { type: "object" },
        tokens: { type: "object" },
        artwork: { type: "object" },
      },
    },
    {
      type: "object",
      required: ["theme"],
      properties: { theme: { type: "string" } },
    },
  ],
  properties: {
    template: { $ref: "#/$defs/name" },
    theme: {
      description:
        "The theme this story design takes (RS-27 §3.1); its fonts, tokens and artwork then override the theme's.",
      $ref: "#/$defs/name",
    },
    "theme-version": {
      description:
        "Pins the theme's version; unset follows the approved major.",
      type: "string",
      maxLength: 64,
      pattern:
        "^(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})(?:-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$",
    },
    zones: {
      description:
        "Placements in canvas px or by anchor, in the model shared with the document design.",
      $ref: "#/$defs/zones",
    },
    version: {
      type: "string",
      maxLength: 64,
      pattern:
        "^(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})(?:-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$",
    },
    description: { $ref: "#/$defs/text" },
    canvas: {
      type: "object",
      additionalProperties: false,
      required: ["width", "height"],
      properties: {
        width: { const: 1920 },
        height: { const: 1080 },
      },
    },
    fonts: {
      type: "object",
      additionalProperties: false,
      required: ["family", "weights"],
      properties: {
        family: {
          type: "string",
          minLength: 1,
          maxLength: 80,
          pattern: "^[A-Za-z0-9 -]+$",
        },
        weights: {
          type: "object",
          additionalProperties: false,
          required: ["regular", "bold"],
          properties: {
            light: { $ref: "#/$defs/weight" },
            regular: { $ref: "#/$defs/weight" },
            medium: { $ref: "#/$defs/weight" },
            bold: { $ref: "#/$defs/weight" },
          },
        },
      },
    },
    tokens: {
      description:
        "The role names of the template contract §2, each a #RRGGBB value, and up to 24 tokens the design adds (DG-418, RS-36 B1): a lower-case name not starting icon-, r- or dashed-, usable wherever a role is (vocabulary ink, fills and outlines, surfaces and contrast pairs).",
      type: "object",
      maxProperties: 38,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: { $ref: "#/$defs/hex" },
      required: [
        "surface",
        "surface-alt",
        "surface-dark",
        "surface-dark-deep",
        "ink",
        "ink-strong",
        "ink-inverse",
        "accent",
        "accent-2",
        "highlight",
        "contrast",
        "muted",
        "link",
        "link-visited",
      ],
      properties: {
        surface: { $ref: "#/$defs/hex" },
        "surface-alt": { $ref: "#/$defs/hex" },
        "surface-dark": { $ref: "#/$defs/hex" },
        "surface-dark-deep": { $ref: "#/$defs/hex" },
        ink: { $ref: "#/$defs/hex" },
        "ink-strong": { $ref: "#/$defs/hex" },
        "ink-inverse": { $ref: "#/$defs/hex" },
        accent: { $ref: "#/$defs/hex" },
        "accent-2": { $ref: "#/$defs/hex" },
        highlight: { $ref: "#/$defs/hex" },
        contrast: { $ref: "#/$defs/hex" },
        muted: { $ref: "#/$defs/hex" },
        link: { $ref: "#/$defs/hex" },
        "link-visited": { $ref: "#/$defs/hex" },
      },
    },
    scale: {
      description:
        "The type scale in canvas px; each step issues a `t-<step>` class.",
      type: "object",
      minProperties: 1,
      maxProperties: 32,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: {
        type: "integer",
        minimum: 8,
        maximum: 400,
      },
    },
    surfaces: {
      type: "object",
      minProperties: 1,
      maxProperties: 16,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        required: ["background", "ink"],
        properties: {
          background: { $ref: "#/$defs/token" },
          ink: { $ref: "#/$defs/token" },
          title: { $ref: "#/$defs/token" },
          subtitle: { $ref: "#/$defs/token" },
          iconBase: { $ref: "#/$defs/token" },
          iconAccent: { $ref: "#/$defs/token" },
          keyPhrase: {
            description:
              "The role of a key phrase on this surface, where the template's `title.keyPhrase` does not hold.",
            $ref: "#/$defs/token",
          },
        },
      },
    },
    waitingScreen: {
      description:
        "One static waiting slide body, used globally when this is the tenant default Story design.",
      type: "object",
      additionalProperties: false,
      required: ["source"],
      properties: {
        source: { type: "string", minLength: 1, maxLength: 65536 },
      },
    },
    stage: {
      description:
        "The audience surround and default slide transition. Omitted: surface-dark-deep colour and fade. Images reuse authorised artwork; no arbitrary CSS or URL is accepted.",
      type: "object",
      additionalProperties: false,
      properties: {
        transition: { enum: ["none", "fade", "slide", "zoom"] },
        background: {
          oneOf: [
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "colour"],
              properties: {
                kind: { const: "colour" },
                colour: { $ref: "#/$defs/role" },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "from", "to"],
              properties: {
                kind: { const: "gradient" },
                from: { $ref: "#/$defs/role" },
                to: { $ref: "#/$defs/role" },
                angle: { type: "number", minimum: 0, maximum: 360 },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "artwork"],
              properties: {
                kind: { const: "image" },
                artwork: { $ref: "#/$defs/name" },
                colour: { $ref: "#/$defs/role" },
              },
            },
          ],
        },
      },
    },
    defaultSurface: { $ref: "#/$defs/name" },
    title: {
      type: "object",
      additionalProperties: false,
      properties: { keyPhrase: { $ref: "#/$defs/role" } },
    },
    contrast: {
      type: "object",
      additionalProperties: false,
      required: ["minimum", "allowed", "forbidden"],
      properties: {
        minimum: { type: "number", minimum: 1, maximum: 21 },
        allowed: { $ref: "#/$defs/pairs" },
        forbidden: { $ref: "#/$defs/pairs" },
      },
    },
    fixed: {
      description:
        "The master's fixed zones in canvas px. A zone placing artwork takes its anchor and flip from the artwork entry.",
      type: "object",
      minProperties: 1,
      maxProperties: 16,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        required: ["x", "y", "w", "h"],
        properties: {
          x: { $ref: "#/$defs/x" },
          y: { $ref: "#/$defs/y" },
          w: { $ref: "#/$defs/x" },
          h: { $ref: "#/$defs/y" },
          artwork: { $ref: "#/$defs/name" },
          logo: {
            description: "The logo artwork per surface.",
            type: "object",
            minProperties: 1,
            propertyNames: { $ref: "#/$defs/name" },
            additionalProperties: { $ref: "#/$defs/name" },
          },
          text: { enum: ["footnote", "page-number", "confidentiality"] },
        },
      },
    },
    artwork: {
      description:
        "Artwork pieces by id: a catalog design entry or an Image asset, never inlined.",
      type: "object",
      maxProperties: 64,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        required: ["ref", "anchor", "flip"],
        properties: {
          ref: {
            type: "string",
            maxLength: 140,
            pattern:
              "^(?:design/[a-z0-9][a-z0-9-]{0,63}|asset:[A-Za-z0-9][A-Za-z0-9-]{0,63})$",
          },
          anchor: { enum: ["left", "right", "full"] },
          flip: { type: "boolean" },
          width: {
            description:
              "A panel's drawn width in canvas px. A picture whose file has no shape of its own needs it; without it the browser takes 300. Not for a full-bleed piece.",
            type: "integer",
            minimum: 1,
            maximum: 1920,
          },
          clearOfFooter: {
            description:
              "A number is where the fade ends, in canvas px, for a piece with a solid shape the band's edge would cut through. Otherwise the piece fades out where the fixed logo and text zones start, so nothing runs behind them.",
            anyOf: [
              { type: "boolean" },
              { type: "integer", minimum: 1, maximum: 1080 },
            ],
          },
          clearOfCustomerLogo: {
            description:
              "On a slide with a customer logo, the piece fades out from the top edge down past the logo's region, so nothing runs behind the logo; `shift` moves it down that many canvas px instead, for a piece whose crisp edges a fade would cut along a flat line. A slide without one keeps the piece whole, in place.",
            anyOf: [
              { type: "boolean" },
              {
                type: "object",
                additionalProperties: false,
                required: ["shift"],
                properties: {
                  shift: { type: "integer", minimum: 1, maximum: 1080 },
                },
              },
            ],
          },
          description: { $ref: "#/$defs/text" },
        },
      },
    },
    layouts: {
      type: "object",
      minProperties: 11,
      maxProperties: 40,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: { $ref: "#/$defs/layout" },
    },
    primitives: {
      type: "object",
      minProperties: 1,
      maxProperties: 60,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: { $ref: "#/$defs/primitive" },
    },
    icons: {
      type: "object",
      additionalProperties: false,
      required: ["sets", "sizes"],
      properties: {
        sets: {
          description:
            "Catalog icon sets by id, with the source stroke colours that mark an icon's base and accent stroke (recoloured per surface).",
          type: "object",
          minProperties: 1,
          maxProperties: 16,
          propertyNames: { $ref: "#/$defs/name" },
          additionalProperties: {
            type: "object",
            additionalProperties: false,
            required: ["strokes"],
            properties: {
              strokes: {
                type: "object",
                additionalProperties: false,
                required: ["base", "accent"],
                properties: {
                  base: { $ref: "#/$defs/hex" },
                  accent: { $ref: "#/$defs/hex" },
                },
              },
            },
          },
        },
        sizes: {
          description:
            "Icon sizes in canvas px; each issues an `ic-<size>` class.",
          type: "object",
          minProperties: 1,
          maxProperties: 8,
          propertyNames: { $ref: "#/$defs/name" },
          additionalProperties: {
            type: "integer",
            minimum: 8,
            maximum: 512,
          },
        },
      },
    },
    motion: {
      description:
        "The motion vocabulary stories choose from by name (RS-32 motion contract section 1). The engine owns every curve and keyframe; a design writes only names and the three speeds. Omitted: exits [disappear], speeds 200, 400 and 700 ms, all three easings, no meaning map.",
      type: "object",
      additionalProperties: false,
      required: ["transitions", "animations"],
      properties: {
        transitions: {
          description: "The scene transitions a story may name.",
          $ref: "#/$defs/names",
        },
        animations: {
          description: "The enter effects of a build.",
          $ref: "#/$defs/names",
        },
        exits: {
          description: "The exit effects of a build (`exit=`).",
          $ref: "#/$defs/names",
        },
        speeds: {
          description:
            "The duration of each speed name in ms: what `speed=` names, and `base` for a scene transition.",
          type: "object",
          additionalProperties: false,
          required: ["fast", "base", "slow"],
          properties: {
            fast: { $ref: "#/$defs/speed" },
            base: { $ref: "#/$defs/speed" },
            slow: { $ref: "#/$defs/speed" },
          },
        },
        easings: {
          description: "The easings a story may name (`easing=`).",
          type: "array",
          minItems: 1,
          maxItems: 3,
          uniqueItems: true,
          items: { enum: ["standard", "enter", "exit"] },
        },
        meaning: {
          description:
            "A transition of the list per navigation meaning, used when no connection, scene or story names one.",
          type: "object",
          additionalProperties: false,
          properties: {
            continue: { $ref: "#/$defs/name" },
            explore: { $ref: "#/$defs/name" },
            goto: { $ref: "#/$defs/name" },
          },
        },
      },
    },
    tones: {
      type: "object",
      additionalProperties: false,
      required: ["accents"],
      properties: { accents: { $ref: "#/$defs/roles" } },
    },
    vocabulary: {
      description:
        "Inputs of the generated class vocabulary (contract §4 layer 5): `u-ink-<token>` per ink token, `pr-fill-<token>` per fill, `pr-outline-<token>` and `pr-outline-dashed-<token>` per outline token, `pr-surface-<id>` per listed surface, `pr-<panel>` per panel (and `pr-<panel>-label` for a panel with a label), `u-gap-<step>` per spacing step, `u-grid-<n>` per grid count. Every design also issues the arrow utilities `u-arrow-right`, `-left`, `-down`, `-up`, `-both` and `-both-v`, then (DG-430, RS-37 P2) `u-fill`, `u-stretch`, `u-middle`, `u-span-2`, `u-span-3`, `u-span-4`, `u-regular`, `u-light` (only when `fonts.weights` has light) and `u-legend`.",
      type: "object",
      additionalProperties: false,
      required: ["ink", "fills", "surfaces", "panels", "spacing", "grid"],
      properties: {
        ink: { $ref: "#/$defs/tokens" },
        fills: {
          description:
            "Fill token to the ink token it implies. An ink class written on the filled element or below it wins over the implied ink.",
          type: "object",
          maxProperties: 38,
          propertyNames: { $ref: "#/$defs/token" },
          additionalProperties: { $ref: "#/$defs/token" },
        },
        outlines: {
          description:
            "Tokens that draw a 2px border (DG-418, RS-36 B2): `pr-outline-<token>` solid, `pr-outline-dashed-<token>` dashed. An outline sets no background, so it stands alone or beside a fill.",
          $ref: "#/$defs/tokens",
        },
        surfaces: { $ref: "#/$defs/names" },
        panels: {
          type: "object",
          maxProperties: 16,
          propertyNames: { $ref: "#/$defs/name" },
          additionalProperties: {
            type: "object",
            additionalProperties: false,
            required: ["padding", "gap", "radius"],
            properties: {
              padding: { type: "integer", minimum: 1, maximum: 99 },
              gap: { type: "integer", minimum: 1, maximum: 99 },
              radius: { type: "integer", minimum: 0, maximum: 200 },
              fill: {
                description:
                  "DG-430 (RS-37 P1): the panel's background token. Its text colour stays inherited unless `ink` is set. A `pr-fill-*` written on the panel wins.",
                $ref: "#/$defs/name",
              },
              ink: {
                description:
                  "DG-430 (RS-37 P1): the panel's text token. A `u-ink-*` written on the panel wins.",
                $ref: "#/$defs/name",
              },
              border: {
                description:
                  "DG-430 (RS-37 P1): a solid border in this token. A `pr-outline-*` written on the panel wins.",
                $ref: "#/$defs/name",
              },
              borderWidth: {
                description:
                  "DG-430 (RS-37 P1): the border's width in px; absent: 1.",
                enum: [1, 2],
              },
              label: {
                description:
                  "DG-430 (RS-37 P1): issues `pr-<panel>-label`, a header label at the panel's top left.",
                type: "object",
                additionalProperties: false,
                required: ["scale"],
                properties: {
                  scale: {
                    description: "A type-scale step.",
                    $ref: "#/$defs/name",
                  },
                  weight: {
                    description:
                      "A name of `fonts.weights` or a number from 100 to 900.",
                    anyOf: [
                      { enum: ["light", "regular", "medium", "bold"] },
                      { $ref: "#/$defs/weight" },
                    ],
                  },
                  ink: { $ref: "#/$defs/name" },
                  caps: {
                    description: "Uppercase with 0.04em letter spacing.",
                    type: "boolean",
                  },
                },
              },
            },
          },
        },
        spacing: {
          type: "object",
          minProperties: 1,
          maxProperties: 12,
          propertyNames: { $ref: "#/$defs/step" },
          additionalProperties: {
            type: "integer",
            minimum: 0,
            maximum: 400,
          },
        },
        grid: {
          type: "array",
          maxItems: 6,
          uniqueItems: true,
          items: { type: "integer", minimum: 2, maximum: 6 },
        },
        table: {
          description:
            "DG-431 (RS-37 T): how Markdown tables on slides look. Without it a table keeps the engine's rules (DG-421).",
          type: "object",
          additionalProperties: false,
          minProperties: 1,
          properties: {
            header: {
              description: "The header row: background, text token and weight.",
              type: "object",
              additionalProperties: false,
              minProperties: 1,
              properties: {
                fill: { $ref: "#/$defs/name" },
                ink: { $ref: "#/$defs/name" },
                weight: { $ref: "#/$defs/namedWeight" },
              },
            },
            stripe: {
              description: "The background of every second body row.",
              $ref: "#/$defs/name",
            },
            firstColumn: {
              description: "The first cell of each body row.",
              type: "object",
              additionalProperties: false,
              minProperties: 1,
              properties: {
                weight: { $ref: "#/$defs/namedWeight" },
                ink: { $ref: "#/$defs/name" },
              },
            },
            body: {
              description: "Every body cell.",
              type: "object",
              additionalProperties: false,
              required: ["weight"],
              properties: { weight: { $ref: "#/$defs/namedWeight" } },
            },
            rule: {
              description: "The colour of the rule under every row.",
              $ref: "#/$defs/name",
            },
            padding: {
              description:
                "A spacing step (`vocabulary.spacing`) above and below every cell's text; without it the engine's step 1.",
              type: "integer",
              minimum: 1,
              maximum: 99,
            },
            valign: {
              description:
                "Where a cell's text sits in a taller row; without it at the top.",
              enum: ["top", "middle"],
            },
            scale: {
              description:
                "A type-scale step for every cell, header and body; without it the cells keep the region's text size.",
              $ref: "#/$defs/name",
            },
            note: {
              description:
                "A type-scale step: a paragraph directly under a table renders as its footnote at that step.",
              $ref: "#/$defs/name",
            },
          },
        },
      },
    },
    kinds: {
      type: "object",
      maxProperties: 32,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        required: ["fields", "defaultLayout"],
        properties: {
          description: { $ref: "#/$defs/text" },
          fields: { $ref: "#/$defs/names" },
          defaultLayout: { $ref: "#/$defs/name" },
          outline: {
            description:
              "The layouts of the slides a new story of this kind starts with, in order.",
            type: "array",
            maxItems: 60,
            items: { $ref: "#/$defs/name" },
          },
          keyPhrase: {
            description:
              "The colour role of the ==key phrase== mark in a slide title (RS-18 P40); absent: accent.",
            enum: ["accent", "accent-2", "highlight", "contrast"],
          },
          pdf: {
            description:
              "The PDF style the kind sets (as a document kind sets its export style): customer leaves out :::internal blocks and internal slides (D22), internal keeps them; absent: customer.",
            enum: ["customer", "internal"],
          },
        },
      },
    },
    parts: {
      description:
        "The inline HTML/CSS part of a layout (by layout id) or of the master.",
      type: "object",
      maxProperties: 41,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        minProperties: 1,
        properties: {
          html: { type: "string", maxLength: 65536 },
          css: { type: "string", maxLength: 65536 },
        },
      },
    },
  },
  $defs: {
    ...ZONE_DEFS,
    name: {
      type: "string",
      maxLength: 64,
      pattern: "^[a-z][a-z0-9-]*$",
    },
    names: {
      type: "array",
      maxItems: 64,
      uniqueItems: true,
      items: { $ref: "#/$defs/name" },
    },
    text: { type: "string", maxLength: 500 },
    speed: { type: "integer", minimum: 100, maximum: 1200 },
    hex: { type: "string", pattern: "^#[0-9A-Fa-f]{6}$" },
    weight: { type: "integer", minimum: 100, maximum: 900 },
    step: { type: "string", pattern: "^[1-9][0-9]?$" },
    x: { type: "integer", minimum: 0, maximum: 1920 },
    y: { type: "integer", minimum: 0, maximum: 1080 },
    role: {
      enum: [
        "surface",
        "surface-alt",
        "surface-dark",
        "surface-dark-deep",
        "ink",
        "ink-strong",
        "ink-inverse",
        "accent",
        "accent-2",
        "highlight",
        "contrast",
        "muted",
        "link",
        "link-visited",
      ],
    },
    roles: {
      type: "array",
      maxItems: 14,
      uniqueItems: true,
      items: { $ref: "#/$defs/role" },
    },
    token: {
      description:
        "A colour token: a role name or a token the design adds under `tokens` (DG-418).",
      type: "string",
      maxLength: 64,
      pattern: "^[a-z][a-z0-9-]*$",
    },
    tokens: {
      type: "array",
      maxItems: 38,
      uniqueItems: true,
      items: { $ref: "#/$defs/token" },
    },
    pairs: {
      type: "array",
      maxItems: 32,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["ink", "on"],
        properties: {
          ink: { $ref: "#/$defs/tokens" },
          on: { $ref: "#/$defs/tokens" },
          minPx: {
            description:
              "An allowed pair with minPx holds only for text at least this size in canvas pixels, from the t-* scale class the text carries or inherits (DG-418, RS-36 B5). Other text falls back to the remaining rules.",
            type: "number",
            minimum: 1,
            maximum: 400,
          },
          weight: {
            description:
              "An allowed pair with weight holds only for text at least this heavy: bold (the design's bold weight, from u-bold or a strong, th, h3 or h4 element) or a weight from 100 to 900. Other text falls back to the remaining rules.",
            anyOf: [{ const: "bold" }, { $ref: "#/$defs/weight" }],
          },
        },
      },
    },
    box: {
      type: "object",
      additionalProperties: false,
      required: ["x", "y", "w", "h"],
      properties: {
        x: { $ref: "#/$defs/x" },
        y: { $ref: "#/$defs/y" },
        w: { $ref: "#/$defs/x" },
        h: { $ref: "#/$defs/y" },
      },
    },
    layout: {
      type: "object",
      additionalProperties: false,
      required: ["description", "surface", "surfaces", "regions"],
      properties: {
        description: { $ref: "#/$defs/text" },
        density: {
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: { enum: ["light", "medium", "heavy"] },
        },
        surface: { $ref: "#/$defs/name" },
        surfaces: {
          type: "array",
          minItems: 1,
          maxItems: 16,
          uniqueItems: true,
          items: { $ref: "#/$defs/name" },
        },
        artwork: {
          type: "array",
          minItems: 1,
          maxItems: 16,
          uniqueItems: true,
          items: { $ref: "#/$defs/name" },
        },
        retiredArtwork: {
          description:
            "Artwork no longer offered on this layout that still draws for a story naming it.",
          type: "array",
          minItems: 1,
          maxItems: 16,
          uniqueItems: true,
          items: { $ref: "#/$defs/name" },
        },
        fixed: {
          description:
            "What this layout changes of a fixed zone: its place, the logo per surface, or `false` to leave the zone out. Everything else is the master's.",
          type: "object",
          minProperties: 1,
          maxProperties: 16,
          propertyNames: { $ref: "#/$defs/name" },
          additionalProperties: {
            anyOf: [
              {
                type: "object",
                additionalProperties: false,
                minProperties: 1,
                properties: {
                  x: { $ref: "#/$defs/x" },
                  y: { $ref: "#/$defs/y" },
                  w: { $ref: "#/$defs/x" },
                  h: { $ref: "#/$defs/y" },
                  logo: {
                    description: "The logo artwork per surface on this layout.",
                    type: "object",
                    minProperties: 1,
                    propertyNames: { $ref: "#/$defs/name" },
                    additionalProperties: { $ref: "#/$defs/name" },
                  },
                },
              },
              { const: false },
            ],
          },
        },
        main: {
          anyOf: [{ $ref: "#/$defs/name" }, { type: "null" }],
        },
        regions: {
          type: "object",
          minProperties: 1,
          maxProperties: 12,
          propertyNames: { $ref: "#/$defs/name" },
          additionalProperties: { $ref: "#/$defs/region" },
        },
      },
    },
    region: {
      description:
        "The slot schema of the template contract §5.1; budgets are characters of plain text.",
      type: "object",
      additionalProperties: false,
      required: ["type"],
      properties: {
        type: { enum: ["inline", "lines", "blocks", "image", "list"] },
        required: { type: "boolean" },
        max: { type: "integer", minimum: 1, maximum: 10000 },
        min: { type: "integer", minimum: 0, maximum: 100 },
        lines: { type: "integer", minimum: 1, maximum: 20 },
        each: { type: "integer", minimum: 1, maximum: 1000 },
        mark: { enum: ["key-phrase"] },
        positionable: { type: "boolean" },
        allow: {
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: {
            enum: ["markdown", "primitives", "embeds", "html", "box"],
          },
        },
        maxBoxes: { type: "integer", minimum: 0, maximum: 64 },
        at: { $ref: "#/$defs/box" },
        weight: {
          description:
            "DG-429 (RS-37 F2): the region's font weight, a name of `fonts.weights` or a number from 100 to 900. It reaches the heading the compiler makes inside a title or subtitle. Without it the region keeps the engine's weight.",
          anyOf: [
            { enum: ["light", "regular", "medium", "bold"] },
            { $ref: "#/$defs/weight" },
          ],
        },
        ink: {
          description:
            "DG-429 (RS-37 F2): a token the region's text takes over the surface's role.",
          $ref: "#/$defs/name",
        },
        scale: {
          description:
            "DG-429 (RS-37 F2): the region's type-scale step, over the engine's step for its name.",
          $ref: "#/$defs/name",
        },
        align: {
          description: "DG-429 (RS-37 F2): horizontal text alignment.",
          enum: ["start", "center", "end"],
        },
        valign: {
          description:
            "DG-429 (RS-37 F2): where the content sits in the region's box.",
          enum: ["top", "middle", "bottom"],
        },
      },
    },
    primitive: {
      type: "object",
      additionalProperties: false,
      required: ["form", "attributes", "parents"],
      properties: {
        description: { $ref: "#/$defs/text" },
        starter: {
          description:
            "The text the slide editor inserts for this primitive: the primitive's own story source (its fence, attributes, children and placeholder words), neutral and compiling. Served by `story` (verb contract); without it the editor builds one from the definition.",
          type: "string",
          minLength: 1,
          maxLength: 4000,
        },
        form: { enum: ["leaf", "container"] },
        attributes: {
          type: "object",
          maxProperties: 16,
          propertyNames: { $ref: "#/$defs/name" },
          additionalProperties: { $ref: "#/$defs/attribute" },
        },
        body: {
          type: "object",
          additionalProperties: false,
          minProperties: 1,
          properties: {
            max: { type: "integer", minimum: 1, maximum: 10000 },
            bullets: { type: "integer", minimum: 1, maximum: 50 },
          },
        },
        children: {
          type: "object",
          additionalProperties: false,
          required: ["of"],
          properties: {
            of: {
              type: "array",
              minItems: 1,
              uniqueItems: true,
              items: { $ref: "#/$defs/name" },
            },
            min: { type: "integer", minimum: 0, maximum: 100 },
            max: { type: "integer", minimum: 1, maximum: 100 },
          },
        },
        looks: {
          description:
            "DG-431 (RS-37 L): named looks a story selects with `look=<name>` on the primitive; the contract adds `look` to the primitive's attributes as an enum of these names. A primitive without `look=` renders as before.",
          type: "object",
          minProperties: 1,
          maxProperties: 8,
          propertyNames: { $ref: "#/$defs/name" },
          additionalProperties: { $ref: "#/$defs/look" },
        },
        crowd: { type: "integer", minimum: 1, maximum: 100 },
        perSlide: { type: "integer", minimum: 1, maximum: 100 },
        countsAs: { $ref: "#/$defs/name" },
        parents: {
          description:
            "Primitive ids, `@region` (directly in a region) or `box` (a positioned box).",
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: {
            type: "string",
            maxLength: 64,
            pattern: "^(?:@region|[a-z][a-z0-9-]*)$",
          },
        },
      },
    },
    namedWeight: {
      description: "A name of `fonts.weights` or a number from 100 to 900.",
      anyOf: [
        { enum: ["light", "regular", "medium", "bold"] },
        { $ref: "#/$defs/weight" },
      ],
    },
    look: {
      description:
        "DG-431 (RS-37 L): one named look of a primitive. Every key is optional; a token key names a design token.",
      type: "object",
      additionalProperties: false,
      minProperties: 1,
      properties: {
        fill: { description: "The background token.", $ref: "#/$defs/name" },
        ink: { description: "The text token.", $ref: "#/$defs/name" },
        border: {
          description: "A 1px border in this token, or `none`.",
          $ref: "#/$defs/name",
        },
        radius: { type: "integer", minimum: 0, maximum: 48 },
        titleInk: { $ref: "#/$defs/name" },
        titleWeight: { $ref: "#/$defs/namedWeight" },
        titleScale: {
          description: "The title's type-scale step.",
          $ref: "#/$defs/name",
        },
        bodyWeight: { $ref: "#/$defs/namedWeight" },
        bodyScale: {
          description:
            "The body's type-scale step, which the parts without their own size (a kicker, a date) share.",
          $ref: "#/$defs/name",
        },
        icon: {
          description:
            "`top` (as before) or `inline`: the icon left of the title on one row, the rest below spanning both.",
          enum: ["top", "inline"],
        },
        iconSize: {
          description: "A key of `icons.sizes`.",
          $ref: "#/$defs/name",
        },
        marker: {
          description: "A round dot before the title, in this token.",
          $ref: "#/$defs/name",
        },
        kickerInk: {
          description: "The `kicker` part's text token.",
          $ref: "#/$defs/name",
        },
        fit: {
          description:
            "`box`: directly in a positioned box, the primitive fills the box's height instead of its content's.",
          enum: ["box"],
        },
        header: {
          description:
            "`chevron`: each child's title is a filled chevron header in a row (a primitive with children).",
          enum: ["chevron"],
        },
        headerFill: { $ref: "#/$defs/name" },
        headerInk: { $ref: "#/$defs/name" },
        lastFill: {
          description: "The last child's chevron fill.",
          $ref: "#/$defs/name",
        },
        bodyFill: {
          description: "Each child's panel under its chevron.",
          $ref: "#/$defs/name",
        },
        bodyInk: { $ref: "#/$defs/name" },
      },
    },
    attribute: {
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["type", "max"],
          properties: {
            type: { const: "string" },
            max: { type: "integer", minimum: 1, maximum: 10000 },
            required: { type: "boolean" },
            default: { type: "string", maxLength: 200 },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type", "values"],
          properties: {
            type: { const: "enum" },
            values: {
              type: "array",
              minItems: 1,
              maxItems: 32,
              uniqueItems: true,
              items: {
                type: "string",
                maxLength: 64,
                pattern: "^[A-Za-z0-9:.-]+$",
              },
            },
            required: { type: "boolean" },
            default: { type: "string", maxLength: 64 },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type", "min", "max"],
          properties: {
            type: { const: "int" },
            min: { type: "integer", minimum: -10000, maximum: 10000 },
            max: { type: "integer", minimum: -10000, maximum: 10000 },
            required: { type: "boolean" },
            default: { type: "integer" },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type"],
          properties: {
            type: { enum: ["icon", "image"] },
            required: { type: "boolean" },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type", "max"],
          properties: {
            type: { const: "image-list" },
            max: { type: "integer", minimum: 1, maximum: 200 },
            required: { type: "boolean" },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type"],
          properties: {
            type: { const: "boolean" },
            required: { type: "boolean" },
            default: { type: "boolean" },
          },
        },
      ],
    },
  },
};
