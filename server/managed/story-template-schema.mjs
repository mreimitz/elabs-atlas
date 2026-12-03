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
    template: {
      description:
        "The design's id: lower-case letters, digits and hyphens, starting with a letter.",
      $ref: "#/$defs/name",
    },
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
      description:
        "The design's semantic version (major.minor.patch, an optional pre-release).",
      type: "string",
      maxLength: 64,
      pattern:
        "^(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})(?:-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$",
    },
    description: {
      description: "What the design is for, at most 500 characters.",
      $ref: "#/$defs/text",
    },
    canvas: {
      description: "The slide size in px: always 1920 by 1080.",
      type: "object",
      additionalProperties: false,
      required: ["width", "height"],
      properties: {
        width: { description: "The slide width in px: 1920.", const: 1920 },
        height: { description: "The slide height in px: 1080.", const: 1080 },
      },
    },
    printOutline: {
      description:
        "Whether PDF sheets paint invisible bookmark headings; defaults to true. False omits their duplicate selectable text while keeping accessible sheet labels.",
      type: "boolean",
    },
    printSize: {
      description:
        "Optional PDF sheet dimensions in points (72 points per inch), with the same aspect ratio as the canvas. Without this, sheets retain the legacy 960 CSS pixel width.",
      type: "object",
      additionalProperties: false,
      required: ["width", "height"],
      properties: {
        width: {
          description: "The PDF sheet width in points.",
          type: "number",
          minimum: 72,
          maximum: 2880,
        },
        height: {
          description: "The PDF sheet height in points.",
          type: "number",
          minimum: 72,
          maximum: 2880,
        },
      },
    },
    fonts: {
      description:
        "The brand font: its family and the number behind each weight name. Required without `theme`; with one, an override of the theme's.",
      type: "object",
      additionalProperties: false,
      required: ["family", "weights"],
      properties: {
        family: {
          description:
            "The font family name the browser and the PDF renderer look up.",
          type: "string",
          minLength: 1,
          maxLength: 80,
          pattern: "^[A-Za-z0-9 -]+$",
        },
        weights: {
          description:
            "The number (100 to 900) behind each weight name; `regular` and `bold` are required.",
          type: "object",
          additionalProperties: false,
          required: ["regular", "bold"],
          properties: {
            light: {
              description:
                "The light weight, 100 to 900; with it the design also issues `u-light`.",
              $ref: "#/$defs/weight",
            },
            regular: {
              description: "The regular (body text) weight, 100 to 900.",
              $ref: "#/$defs/weight",
            },
            medium: {
              description: "The medium weight, 100 to 900.",
              $ref: "#/$defs/weight",
            },
            bold: {
              description:
                "The bold weight, 100 to 900: `u-bold` and strong text.",
              $ref: "#/$defs/weight",
            },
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
        surface: {
          description: "Role: the light surface.",
          $ref: "#/$defs/hex",
        },
        "surface-alt": {
          description: "Role: the light secondary surface.",
          $ref: "#/$defs/hex",
        },
        "surface-dark": {
          description: "Role: the dark surface.",
          $ref: "#/$defs/hex",
        },
        "surface-dark-deep": {
          description:
            "Role: the dark surface's gradient end; the default stage surround.",
          $ref: "#/$defs/hex",
        },
        ink: {
          description: "Role: body text on a light surface.",
          $ref: "#/$defs/hex",
        },
        "ink-strong": {
          description: "Role: titles and emphasis on a light surface.",
          $ref: "#/$defs/hex",
        },
        "ink-inverse": {
          description: "Role: text on a dark surface and on filled accents.",
          $ref: "#/$defs/hex",
        },
        accent: {
          description:
            "Role: the primary accent; the default key-phrase colour.",
          $ref: "#/$defs/hex",
        },
        "accent-2": {
          description: "Role: the secondary accent.",
          $ref: "#/$defs/hex",
        },
        highlight: {
          description:
            "Role: highlights, such as subtitles on dark and card headings.",
          $ref: "#/$defs/hex",
        },
        contrast: {
          description: "Role: the contrasting side of a comparison.",
          $ref: "#/$defs/hex",
        },
        muted: {
          description: "Role: captions, footnotes, slide numbers and dividers.",
          $ref: "#/$defs/hex",
        },
        link: { description: "Role: link text.", $ref: "#/$defs/hex" },
        "link-visited": {
          description: "Role: visited link text.",
          $ref: "#/$defs/hex",
        },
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
      description:
        "The slide surfaces by id, each a background with its text and icon tokens; a layout or a slide header picks one.",
      type: "object",
      minProperties: 1,
      maxProperties: 16,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        required: ["background", "ink"],
        properties: {
          background: {
            description: "The surface's background token.",
            $ref: "#/$defs/token",
          },
          ink: {
            description: "The surface's body text token.",
            $ref: "#/$defs/token",
          },
          title: {
            description: "The token of a title on this surface.",
            $ref: "#/$defs/token",
          },
          subtitle: {
            description: "The token of a subtitle on this surface.",
            $ref: "#/$defs/token",
          },
          iconBase: {
            description:
              "The token an icon's base stroke takes on this surface.",
            $ref: "#/$defs/token",
          },
          iconAccent: {
            description:
              "The token an icon's accent stroke takes on this surface.",
            $ref: "#/$defs/token",
          },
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
        source: {
          description:
            "The waiting slide's body as story source, at most 65536 characters.",
          type: "string",
          minLength: 1,
          maxLength: 65536,
        },
      },
    },
    stage: {
      description:
        "The audience surround and default slide transition. Omitted: surface-dark-deep colour and fade. Images reuse authorised artwork; no arbitrary CSS or URL is accepted.",
      type: "object",
      additionalProperties: false,
      properties: {
        transition: {
          description: "The default transition between slides; omitted: fade.",
          enum: ["none", "fade", "slide", "zoom"],
        },
        background: {
          description:
            "The surround around the slide: one role colour, a gradient between two roles, or an artwork image.",
          oneOf: [
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "colour"],
              properties: {
                kind: {
                  description: "`colour`: one role fills the surround.",
                  const: "colour",
                },
                colour: {
                  description: "The role that fills the surround.",
                  $ref: "#/$defs/role",
                },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "from", "to"],
              properties: {
                kind: {
                  description:
                    "`gradient`: a linear gradient between two roles.",
                  const: "gradient",
                },
                from: {
                  description: "The role the gradient starts with.",
                  $ref: "#/$defs/role",
                },
                to: {
                  description: "The role the gradient ends with.",
                  $ref: "#/$defs/role",
                },
                angle: {
                  description: "The gradient's angle in degrees, 0 to 360.",
                  type: "number",
                  minimum: 0,
                  maximum: 360,
                },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "artwork"],
              properties: {
                kind: {
                  description:
                    "`image`: an artwork piece of this design fills the surround.",
                  const: "image",
                },
                artwork: {
                  description: "The id of the `artwork` entry shown.",
                  $ref: "#/$defs/name",
                },
                colour: {
                  description: "The role shown around and behind the image.",
                  $ref: "#/$defs/role",
                },
              },
            },
          ],
        },
      },
    },
    defaultSurface: {
      description:
        "The surface a slide takes when neither its header nor its layout names one.",
      $ref: "#/$defs/name",
    },
    title: {
      description: "How slide titles mark their key phrase.",
      type: "object",
      additionalProperties: false,
      properties: {
        keyPhrase: {
          description:
            "The role of the ==key phrase== mark in a slide title; a kind or a surface may set its own.",
          $ref: "#/$defs/role",
        },
      },
    },
    contrast: {
      description: "The contrast rules text on a slide must meet.",
      type: "object",
      additionalProperties: false,
      required: ["minimum", "allowed", "forbidden"],
      properties: {
        minimum: {
          description:
            "The lowest contrast ratio, 1 to 21, text must reach on its background unless a pair is allowed.",
          type: "number",
          minimum: 1,
          maximum: 21,
        },
        allowed: {
          description:
            "Text-on-background token pairs accepted whatever their ratio; `minPx` or `weight` narrow a pair to large or heavy text.",
          $ref: "#/$defs/pairs",
        },
        forbidden: {
          description:
            "Text-on-background token pairs refused whatever their ratio; a forbidden pair takes no `minPx` or `weight`.",
          $ref: "#/$defs/pairs",
        },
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
          x: {
            description: "The zone's left edge in canvas px.",
            $ref: "#/$defs/x",
          },
          y: {
            description: "The zone's top edge in canvas px.",
            $ref: "#/$defs/y",
          },
          w: {
            description: "The zone's width in canvas px.",
            $ref: "#/$defs/x",
          },
          h: {
            description: "The zone's height in canvas px.",
            $ref: "#/$defs/y",
          },
          artwork: {
            description: "The id of the `artwork` entry the zone shows.",
            $ref: "#/$defs/name",
          },
          logo: {
            description: "The logo artwork per surface.",
            type: "object",
            minProperties: 1,
            propertyNames: { $ref: "#/$defs/name" },
            additionalProperties: { $ref: "#/$defs/name" },
          },
          text: {
            description:
              "The text the zone shows: the footnote, the page number or the confidentiality line.",
            enum: ["footnote", "page-number", "confidentiality"],
          },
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
            description:
              "Where the piece comes from: `design/<slug>` (a catalog design entry) or `asset:<id>` (an Image asset).",
            type: "string",
            maxLength: 140,
            pattern:
              "^(?:design/[a-z0-9][a-z0-9-]{0,63}|asset:[A-Za-z0-9][A-Za-z0-9-]{0,63})$",
          },
          anchor: {
            description:
              "Where the piece sits: against the left or right edge, or `full` over the whole slide.",
            enum: ["left", "right", "full"],
          },
          flip: {
            description: "Mirror the piece horizontally.",
            type: "boolean",
          },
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
                  shift: {
                    description: "How far the piece moves down, in canvas px.",
                    type: "integer",
                    minimum: 1,
                    maximum: 1080,
                  },
                },
              },
            ],
          },
          description: {
            description: "What the piece shows, at most 500 characters.",
            $ref: "#/$defs/text",
          },
        },
      },
    },
    layouts: {
      description:
        "The slide layouts by id, 11 to 40; each declares its regions (the slot schema).",
      type: "object",
      minProperties: 11,
      maxProperties: 40,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: { $ref: "#/$defs/layout" },
    },
    primitives: {
      description:
        "The building blocks a story writes as `::name` or `:::name` fences, by id.",
      type: "object",
      minProperties: 1,
      maxProperties: 60,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: { $ref: "#/$defs/primitive" },
    },
    icons: {
      description: "The icon sets and icon sizes slides may use.",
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
                description: "The set's source stroke colours.",
                type: "object",
                additionalProperties: false,
                required: ["base", "accent"],
                properties: {
                  base: {
                    description:
                      "The source colour that marks an icon's base stroke.",
                    $ref: "#/$defs/hex",
                  },
                  accent: {
                    description:
                      "The source colour that marks an icon's accent stroke.",
                    $ref: "#/$defs/hex",
                  },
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
            fast: {
              description: "The `fast` speed in ms, 100 to 1200.",
              $ref: "#/$defs/speed",
            },
            base: {
              description:
                "The `base` speed in ms, 100 to 1200; also a scene transition's duration.",
              $ref: "#/$defs/speed",
            },
            slow: {
              description: "The `slow` speed in ms, 100 to 1200.",
              $ref: "#/$defs/speed",
            },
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
            continue: {
              description: "The transition of a `continue` navigation.",
              $ref: "#/$defs/name",
            },
            explore: {
              description: "The transition of an `explore` navigation.",
              $ref: "#/$defs/name",
            },
            goto: {
              description: "The transition of a `goto` navigation.",
              $ref: "#/$defs/name",
            },
          },
        },
      },
    },
    tones: {
      description:
        "The accent tones counted on a slide; more than two on one slide is a warning.",
      type: "object",
      additionalProperties: false,
      required: ["accents"],
      properties: {
        accents: {
          description: "The roles that count as accent tones.",
          $ref: "#/$defs/roles",
        },
      },
    },
    vocabulary: {
      description:
        "Inputs of the generated class vocabulary (contract §4 layer 5): `u-ink-<token>` per ink token, `pr-fill-<token>` per fill, `pr-outline-<token>` and `pr-outline-dashed-<token>` per outline token, `pr-surface-<id>` per listed surface, `pr-<panel>` per panel (and `pr-<panel>-label` for a panel with a label), `u-gap-<step>` per spacing step, `u-grid-<n>` per grid count. Every design also issues the arrow utilities `u-arrow-right`, `-left`, `-down`, `-up`, `-both` and `-both-v`, then (DG-430, RS-37 P2) `u-fill`, `u-stretch`, `u-middle`, `u-span-2`, `u-span-3`, `u-span-4`, `u-regular`, `u-light` (only when `fonts.weights` has light) and `u-legend`.",
      type: "object",
      additionalProperties: false,
      required: ["ink", "fills", "surfaces", "panels", "spacing", "grid"],
      properties: {
        ink: {
          description: "The tokens that issue a `u-ink-<token>` text class.",
          $ref: "#/$defs/tokens",
        },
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
        surfaces: {
          description: "The surfaces that issue a `pr-surface-<id>` class.",
          $ref: "#/$defs/names",
        },
        panels: {
          description: "Panel styles by id; each issues a `pr-<panel>` class.",
          type: "object",
          maxProperties: 16,
          propertyNames: { $ref: "#/$defs/name" },
          additionalProperties: {
            type: "object",
            additionalProperties: false,
            required: ["padding", "gap", "radius"],
            properties: {
              padding: {
                description:
                  "The panel's inner padding, a spacing step (`vocabulary.spacing`).",
                type: "integer",
                minimum: 1,
                maximum: 99,
              },
              gap: {
                description:
                  "The space between the panel's children, a spacing step (`vocabulary.spacing`).",
                type: "integer",
                minimum: 1,
                maximum: 99,
              },
              radius: {
                description: "The panel's corner radius in px.",
                type: "integer",
                minimum: 0,
                maximum: 200,
              },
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
                  ink: {
                    description: "The label's text token.",
                    $ref: "#/$defs/name",
                  },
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
          description:
            "Spacing steps (`1` to `99`) to px; each step issues a `u-gap-<step>` class.",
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
          description:
            "Column counts, 2 to 6; each issues a `u-grid-<n>` class.",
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
                fill: {
                  description: "The header row's background token.",
                  $ref: "#/$defs/name",
                },
                ink: {
                  description: "The header row's text token.",
                  $ref: "#/$defs/name",
                },
                weight: {
                  description:
                    "The header row's weight: a name of `fonts.weights` or a number from 100 to 900.",
                  $ref: "#/$defs/namedWeight",
                },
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
                weight: {
                  description:
                    "The first column's weight: a name of `fonts.weights` or a number from 100 to 900.",
                  $ref: "#/$defs/namedWeight",
                },
                ink: {
                  description: "The first column's text token.",
                  $ref: "#/$defs/name",
                },
              },
            },
            body: {
              description: "Every body cell.",
              type: "object",
              additionalProperties: false,
              required: ["weight"],
              properties: {
                weight: {
                  description:
                    "Every body cell's weight: a name of `fonts.weights` or a number from 100 to 900.",
                  $ref: "#/$defs/namedWeight",
                },
              },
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
      description:
        "Story kinds by id: the front-matter fields a story of the kind needs, its default layout and its starting outline.",
      type: "object",
      maxProperties: 32,
      propertyNames: { $ref: "#/$defs/name" },
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        required: ["fields", "defaultLayout"],
        properties: {
          description: {
            description: "What the kind is for, at most 500 characters.",
            $ref: "#/$defs/text",
          },
          fields: {
            description: "The front-matter fields a story of this kind needs.",
            $ref: "#/$defs/names",
          },
          defaultLayout: {
            description:
              "The layout a slide of this kind takes when its header names none.",
            $ref: "#/$defs/name",
          },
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
          html: {
            description: "The part's inline HTML, at most 65536 characters.",
            type: "string",
            maxLength: 65536,
          },
          css: {
            description: "The part's inline CSS, at most 65536 characters.",
            type: "string",
            maxLength: 65536,
          },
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
          ink: {
            description: "The text tokens of the pair.",
            $ref: "#/$defs/tokens",
          },
          on: {
            description: "The background tokens of the pair.",
            $ref: "#/$defs/tokens",
          },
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
        x: {
          description: "The box's left edge in canvas px.",
          $ref: "#/$defs/x",
        },
        y: {
          description: "The box's top edge in canvas px.",
          $ref: "#/$defs/y",
        },
        w: { description: "The box's width in canvas px.", $ref: "#/$defs/x" },
        h: { description: "The box's height in canvas px.", $ref: "#/$defs/y" },
      },
    },
    layout: {
      type: "object",
      additionalProperties: false,
      required: ["description", "surface", "surfaces", "regions"],
      properties: {
        description: {
          description:
            "What the layout is for, so an author picks it, at most 500 characters.",
          $ref: "#/$defs/text",
        },
        density: {
          description:
            "The content densities the layout tolerates: light, medium, heavy.",
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: { enum: ["light", "medium", "heavy"] },
        },
        surface: {
          description:
            "The surface a slide of this layout takes unless its header names another.",
          $ref: "#/$defs/name",
        },
        surfaces: {
          description:
            "The surfaces a slide of this layout may name in its header (`surface=`).",
          type: "array",
          minItems: 1,
          maxItems: 16,
          uniqueItems: true,
          items: { $ref: "#/$defs/name" },
        },
        artwork: {
          description:
            "The artwork a slide of this layout may pick with `artwork=`.",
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
                  x: {
                    description:
                      "The zone's left edge on this layout in canvas px.",
                    $ref: "#/$defs/x",
                  },
                  y: {
                    description:
                      "The zone's top edge on this layout in canvas px.",
                    $ref: "#/$defs/y",
                  },
                  w: {
                    description:
                      "The zone's width on this layout in canvas px.",
                    $ref: "#/$defs/x",
                  },
                  h: {
                    description:
                      "The zone's height on this layout in canvas px.",
                    $ref: "#/$defs/y",
                  },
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
          description:
            "The region a slide's unmarked content fills; `null`: content names its region with `::slot`.",
          anyOf: [{ $ref: "#/$defs/name" }, { type: "null" }],
        },
        regions: {
          description:
            "The layout's regions by id, 1 to 12, each with its slot schema.",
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
        type: {
          description:
            "`inline` one paragraph, `lines` short lines, `blocks` Markdown blocks and primitives, `image` one figure, `list` items.",
          enum: ["inline", "lines", "blocks", "image", "list"],
        },
        required: {
          description: "The slide must fill this region.",
          type: "boolean",
        },
        max: {
          description:
            "The budget: characters for `inline`, lines for `lines`, items for `list`.",
          type: "integer",
          minimum: 1,
          maximum: 10000,
        },
        min: {
          description: "The fewest items a `list` region holds.",
          type: "integer",
          minimum: 0,
          maximum: 100,
        },
        lines: {
          description: "How many lines an `inline` region's text may wrap to.",
          type: "integer",
          minimum: 1,
          maximum: 20,
        },
        each: {
          description: "The character budget of each line of a `lines` region.",
          type: "integer",
          minimum: 1,
          maximum: 1000,
        },
        mark: {
          description:
            "`key-phrase`: the region carries the title's ==key phrase== mark.",
          enum: ["key-phrase"],
        },
        positionable: {
          description:
            "Content may place positioned boxes (`:::box`) in the region.",
          type: "boolean",
        },
        allow: {
          description:
            "What a `blocks` region accepts: markdown, primitives, embeds, html, box.",
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: {
            enum: ["markdown", "primitives", "embeds", "html", "box"],
          },
        },
        maxBoxes: {
          description:
            "The most positioned boxes the region holds before a warning.",
          type: "integer",
          minimum: 0,
          maximum: 64,
        },
        at: {
          description: "The region's box on the slide in canvas px.",
          $ref: "#/$defs/box",
        },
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
        description: {
          description: "What the primitive is for, at most 500 characters.",
          $ref: "#/$defs/text",
        },
        starter: {
          description:
            "The text the slide editor inserts for this primitive: the primitive's own story source (its fence, attributes, children and placeholder words), neutral and compiling. Served by `story` (verb contract); without it the editor builds one from the definition.",
          type: "string",
          minLength: 1,
          maxLength: 4000,
        },
        form: {
          description:
            "`leaf` is written `::name`; `container` is written `:::name` and holds a body or children.",
          enum: ["leaf", "container"],
        },
        attributes: {
          description:
            "The primitive's attributes by name, each with its type.",
          type: "object",
          maxProperties: 16,
          propertyNames: { $ref: "#/$defs/name" },
          additionalProperties: { $ref: "#/$defs/attribute" },
        },
        body: {
          description: "The budget of a container's Markdown body.",
          type: "object",
          additionalProperties: false,
          minProperties: 1,
          properties: {
            max: {
              description: "The body's character budget.",
              type: "integer",
              minimum: 1,
              maximum: 10000,
            },
            bullets: {
              description: "The most bullets the body holds.",
              type: "integer",
              minimum: 1,
              maximum: 50,
            },
          },
        },
        children: {
          description: "The primitives a container holds as children.",
          type: "object",
          additionalProperties: false,
          required: ["of"],
          properties: {
            of: {
              description: "The primitive ids a child may be.",
              type: "array",
              minItems: 1,
              uniqueItems: true,
              items: { $ref: "#/$defs/name" },
            },
            min: {
              description: "The fewest children.",
              type: "integer",
              minimum: 0,
              maximum: 100,
            },
            max: {
              description: "The most children.",
              type: "integer",
              minimum: 1,
              maximum: 100,
            },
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
        crowd: {
          description:
            "More children than this is a warning that they crowd a row.",
          type: "integer",
          minimum: 1,
          maximum: 100,
        },
        perSlide: {
          description:
            "The most stats one slide holds; a primitive with it counts as a stat.",
          type: "integer",
          minimum: 1,
          maximum: 100,
        },
        countsAs: {
          description:
            "Another primitive's id this one counts as in the per-slide rules.",
          $ref: "#/$defs/name",
        },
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
        radius: {
          description: "The corner radius in px, 0 to 48.",
          type: "integer",
          minimum: 0,
          maximum: 48,
        },
        titleInk: {
          description: "The title's text token.",
          $ref: "#/$defs/name",
        },
        titleWeight: {
          description:
            "The title's weight: a name of `fonts.weights` or a number from 100 to 900.",
          $ref: "#/$defs/namedWeight",
        },
        titleScale: {
          description: "The title's type-scale step.",
          $ref: "#/$defs/name",
        },
        bodyWeight: {
          description:
            "The body's weight: a name of `fonts.weights` or a number from 100 to 900.",
          $ref: "#/$defs/namedWeight",
        },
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
        headerFill: {
          description:
            "Each chevron header's fill token (with `header: chevron`).",
          $ref: "#/$defs/name",
        },
        headerInk: {
          description:
            "Each chevron header's text token (with `header: chevron`).",
          $ref: "#/$defs/name",
        },
        lastFill: {
          description: "The last child's chevron fill.",
          $ref: "#/$defs/name",
        },
        bodyFill: {
          description: "Each child's panel under its chevron.",
          $ref: "#/$defs/name",
        },
        bodyInk: {
          description:
            "The text token of each child's panel under its chevron.",
          $ref: "#/$defs/name",
        },
      },
    },
    attribute: {
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["type", "max"],
          properties: {
            type: { description: "`string`: free text.", const: "string" },
            max: {
              description: "The value's character budget.",
              type: "integer",
              minimum: 1,
              maximum: 10000,
            },
            required: {
              description: "The story must set the attribute.",
              type: "boolean",
            },
            default: {
              description: "The value when the story sets none.",
              type: "string",
              maxLength: 200,
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type", "values"],
          properties: {
            type: { description: "`enum`: one of `values`.", const: "enum" },
            values: {
              description: "The values the attribute accepts.",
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
            required: {
              description: "The story must set the attribute.",
              type: "boolean",
            },
            default: {
              description: "The value when the story sets none.",
              type: "string",
              maxLength: 64,
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type", "min", "max"],
          properties: {
            type: {
              description: "`int`: a whole number from `min` to `max`.",
              const: "int",
            },
            min: {
              description: "The lowest value.",
              type: "integer",
              minimum: -10000,
              maximum: 10000,
            },
            max: {
              description: "The highest value.",
              type: "integer",
              minimum: -10000,
              maximum: 10000,
            },
            required: {
              description: "The story must set the attribute.",
              type: "boolean",
            },
            default: {
              description: "The value when the story sets none.",
              type: "integer",
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type"],
          properties: {
            type: {
              description:
                "`icon` (a catalog icon id) or `image` (an Image asset).",
              enum: ["icon", "image"],
            },
            required: {
              description: "The story must set the attribute.",
              type: "boolean",
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type", "max"],
          properties: {
            type: {
              description: "`image-list`: a list of Image assets.",
              const: "image-list",
            },
            max: {
              description: "The most images.",
              type: "integer",
              minimum: 1,
              maximum: 200,
            },
            required: {
              description: "The story must set the attribute.",
              type: "boolean",
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["type"],
          properties: {
            type: {
              description: "`boolean`: true or false.",
              const: "boolean",
            },
            required: {
              description: "The story must set the attribute.",
              type: "boolean",
            },
            default: {
              description: "The value when the story sets none.",
              type: "boolean",
            },
          },
        },
      ],
    },
  },
};
