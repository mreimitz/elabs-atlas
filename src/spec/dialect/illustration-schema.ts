/**
 * DG-174 — the illustration vocabulary's JSON Schemas, shared by the v2 file (`schema.ts`
 * `buildArchSchemaV2`) and the editor's completions (`src/editor/yaml-schema.ts`), so the two
 * cannot drift. A key that belongs to another element type is schema-invalid exactly where
 * normalize reports `bad-element`. React-free.
 */
import { toJsonSchema, type JsonSchema } from "../../compat/definition";
import { DEFAULT_LABELS } from "./aliases";
import { CATALOG_REF_SOURCE } from "./ids";
import {
  ILLUSTRATION_ARROW_DEF,
  ILLUSTRATION_ELEMENT_DEF,
  ILLUSTRATION_LAYER_DEF,
  ILLUSTRATION_PART_DEF,
  ILLUSTRATION_PLINTH_DEF,
  ILLUSTRATION_SCENE_DEF,
  FIGURE_DISPLAY_DEF,
  ILLUSTRATION_SEGMENT_DEF,
  ROOT_DEF_ILLUSTRATION,
} from "./illustration-definitions";
import { ISO_MAX_DETAILS } from "./illustration-iso";
import {
  FIGURE_LIMITS,
  FIGURE_MODEL,
  FIGURE_WORDS,
} from "../../illustration/figure/model.mjs";
import {
  ILLUSTRATION_ARROW_PATTERN,
  ILLUSTRATION_COMMON_KEYS,
  ILLUSTRATION_DETAIL_PRESETS,
  ILLUSTRATION_ELEMENT_KEYS,
  ILLUSTRATION_ELEMENT_TYPES,
  ILLUSTRATION_PANEL_FACINGS,
  ILLUSTRATION_PART_ID_RE,
} from "./illustration-types";

type Def = Parameters<typeof toJsonSchema>[0];

export interface IllustrationSchemas {
  /** The illustration branch's own root properties (`projection`, `elements`, `arrows`), as `$ref`s. */
  properties: Record<string, JsonSchema>;
  /** The `$defs` those refer to (`ill*` entry schemas and `rootIllustration*` keys). */
  defs: Record<string, JsonSchema>;
}

const fragment = (def: Def): JsonSchema => {
  const { $schema: _schema, title: _title, ...rest } = toJsonSchema(def);
  return rest;
};
const props = (schema: JsonSchema): Record<string, JsonSchema> =>
  schema.properties as Record<string, JsonSchema>;
/** A part id: the drawing's `data-part` grammar (a letter first, at most 64 characters). */
const PART_ID: JsonSchema = { pattern: ILLUSTRATION_PART_ID_RE.source };
const withPartId = (schema: JsonSchema): JsonSchema => ({
  ...schema,
  properties: {
    ...props(schema),
    id: { ...props(schema).id, ...PART_ID },
  },
});
/** A sugar's value as `readSugarList` reads it: null, a label, or a mapping. */
const SUGAR_LABEL: JsonSchema[] = [
  { type: "null" },
  { type: "string" },
  { type: "number" },
  { type: "boolean" },
];

/**
 * DG-182: one face detail, a mapping naming one preset in whole face pixels. Numbers are
 * `number`, as an iso `at` is: a fraction is normalize's off-grid warning, not invalid.
 */
function detailSchema(): JsonSchema {
  const at = (n: number, description: string): JsonSchema => ({
    type: "array",
    items: { type: "number" },
    minItems: n,
    maxItems: n,
    description,
  });
  const whole = (minimum: number, maximum: number, description: string) => ({
    type: "number",
    minimum,
    maximum,
    description,
  });
  return {
    type: "object",
    description:
      "A face detail in face pixels (u right, v down from the face's back top corner): one preset with its options. No colour but accent.",
    properties: {
      text: at(
        3,
        "[u, v, w]: sketched text, a dark heading bar then lighter lines.",
      ),
      bars: at(4, "[u, v, w, h]: a bar chart standing on v + h."),
      spark: at(4, "[u, v, w, h]: a line chart."),
      grille: at(4, "[u, v, w, h]: upright vent slots."),
      ports: at(2, "[u, v]: the centre of the first of a row of round ports."),
      led: at(2, "[u, v]: one accent dot."),
      screen: at(4, "[u, v, w, h]: an inset display."),
      icon: {
        type: "string",
        // The pack's words (aliases.ts DESCRIPTION_LABELS, spellSchema).
        description: DEFAULT_LABELS["illustration-face-icon"],
      },
      at: at(
        2,
        "icon: its top-left corner [u, v] on the face (default [0, 0]).",
      ),
      size: whole(8, 256, "icon: its side in pixels (default 24)."),
      lines: whole(1, 8, "text: how many lines (default 3)."),
      gap: whole(1, 64, "text: pixels from one line to the next (default 7)."),
      values: {
        type: "array",
        items: { type: "number", minimum: 0, maximum: 1 },
        minItems: 1,
        maxItems: 16,
        description: "bars or spark: the values, 0 to 1.",
      },
      accent: {
        anyOf: [{ type: "boolean" }, { type: "integer", minimum: 0 }],
        description:
          "text or spark: true draws it in the accent. bars: the index of the one accented bar.",
      },
      pitch: whole(1, 64, "grille or ports: pixels between slots or ports."),
      count: whole(1, 16, "ports: how many (default 3)."),
      r: whole(1, 32, "ports or led: the radius in pixels (default 3)."),
    },
    additionalProperties: false,
    // The preset is declared in each branch too: Ajv's strictRequired looks only there.
    anyOf: ILLUSTRATION_DETAIL_PRESETS.map((preset) => ({
      properties: { [preset]: true },
      required: [preset],
    })),
  };
}

/**
 * DG-472: a figure model's `$defs`, from the model's own bounds and word lists
 * (`src/illustration/figure/model.mjs`), so the schema and the validator cannot drift. The
 * schema checks shape, words and plain bounds; what depends on more than one field (mounting
 * order and cycles, the hero family, a mark inside its face, a seated part, the crease share)
 * is the validator's alone.
 */
function figureSchemas(): Record<string, JsonSchema> {
  const L = FIGURE_LIMITS;
  const coord = (description?: string): JsonSchema => ({
    type: "number",
    minimum: -L.coordinate,
    maximum: L.coordinate,
    ...(description ? { description } : {}),
  });
  const tuple = (n: number, description: string): JsonSchema => ({
    type: "array",
    items: coord(),
    minItems: n,
    maxItems: n,
    description,
  });
  const words = (values: readonly string[], description: string) => ({
    type: "string",
    enum: [...values],
    description,
  });
  const id = (description: string): JsonSchema => ({
    type: "string",
    pattern: ILLUSTRATION_PART_ID_RE.source,
    description,
  });
  const radius = (description: string): JsonSchema => ({
    type: "number",
    exclusiveMinimum: 0,
    maximum: L.coordinate,
    description,
  });
  const rrect = tuple(
    4,
    "A rounded rectangle [u0, v0, u1, v1] in model units, u1 above u0 and v1 above v0.",
  );
  const r: JsonSchema = {
    type: "number",
    minimum: 0,
    description:
      "With rrect: the corner radius, at most half the shorter side (default 0, a sharp box).",
  };
  const at = tuple(2, "With circle: its centre [u, v] in model units.");
  /** Exactly one of `keys`, each declared in its branch for Ajv's strictRequired. */
  const oneOf = (keys: readonly string[]): JsonSchema[] =>
    keys.map((key) => ({ properties: { [key]: true }, required: [key] }));
  const pairs = (fields: Record<string, string>) => ({
    dependentRequired: Object.fromEntries(
      Object.entries(fields).map(([key, needs]) => [key, [needs]]),
    ),
  });
  return {
    rootIllustrationFigure: {
      type: "object",
      description: `A figure model instead of elements, arrows, a scene or svg: an object described as data (${FIGURE_MODEL}). Atlas derives the still from it in the line look; the still is never written in the file. At most ${L.parts} parts, ${L.solids} solids and ${L.states} states per part. The root parts documents each model part by id; story targets, notes and callouts name those ids.`,
      properties: {
        model: {
          const: FIGURE_MODEL,
          description: `The model identifier: ${FIGURE_MODEL}.`,
        },
        intro: words(
          FIGURE_WORDS.intro,
          "How it first appears: stack (each part arrives along its mounts.from, the hero last), draw (its lines draw on) or none.",
        ),
        hero: {
          anyOf: [
            id("The hero: the one part that has states."),
            {
              type: "array",
              items: {
                type: "string",
                pattern: ILLUSTRATION_PART_ID_RE.source,
              },
              minItems: L.family[0],
              maxItems: L.family[1],
              uniqueItems: true,
              description: `A hero family: ${L.family[0]} to ${L.family[1]} part ids of identical parts (the same solids up to a move, the same states, on and clock), each acting alone.`,
            },
          ],
          description:
            "The hero part's id, or a list of ids naming one hero family. The hero is drawn in the hero drawing and takes no tone.",
        },
        parts: {
          type: "array",
          minItems: 1,
          maxItems: L.parts,
          items: { $ref: "#/$defs/illFigurePart" },
          description: `The parts, at most ${L.parts}. The first is the root and mounts on nothing; every later part mounts on an earlier one.`,
        },
        dense: {
          type: "boolean",
          description: `true when the figure has more than ${L.dense} solids (repeats counted), as the line look requires.`,
        },
      },
      required: ["model", "intro", "hero", "parts"],
      additionalProperties: false,
    },
    illFigurePart: {
      type: "object",
      description: "One part of a figure model: one named part of the still.",
      properties: {
        id: id(
          "The part's id: the still's part id, named by the root parts, story targets, notes and callouts.",
        ),
        mounts: {
          type: "object",
          description:
            "What the part mounts on (required on every part but the first): an earlier part and the face it is seated on.",
          properties: {
            on: id("The id of an earlier part."),
            from: {
              anyOf: [
                words(FIGURE_WORDS.from, "up (+z), front (+y) or side (+x)."),
                {
                  type: "array",
                  items: { type: "number", minimum: -1, maximum: 1 },
                  minItems: 3,
                  maxItems: 3,
                  description:
                    "A unit axis vector: one of [±1, 0, 0], [0, ±1, 0], [0, 0, ±1].",
                },
              ],
              description:
                "The face of that part it is seated on, by its outward direction: up, front, side, or a unit axis vector.",
            },
          },
          required: ["on", "from"],
          additionalProperties: false,
        },
        solids: {
          type: "array",
          minItems: 1,
          maxItems: L.solids,
          items: { $ref: "#/$defs/illFigureSolid" },
          description: `The part's solids; at most ${L.solids} in the figure, repeats counted.`,
        },
        tone: words(
          FIGURE_WORDS.tone,
          "A part that is not the hero: edge (the default outline), mid or lo (lighter).",
        ),
        states: {
          type: "object",
          minProperties: 1,
          maxProperties: L.states,
          propertyNames: {
            pattern: ILLUSTRATION_PART_ID_RE.source,
            not: { const: "rest" },
          },
          additionalProperties: { $ref: "#/$defs/illFigureState" },
          description: `The hero's named poses, at most ${L.states}; rest is the pose every part returns to and names no state. Parts mounted on the hero follow it.`,
        },
        on: {
          type: "object",
          minProperties: 1,
          properties: {
            hover: {
              type: "string",
              description: "The state the part takes while pointed at.",
            },
            click: {
              anyOf: [
                {
                  type: "string",
                  description:
                    "The state a click takes it to, kept until the pointer leaves.",
                },
                {
                  type: "object",
                  properties: {
                    to: {
                      type: "string",
                      description: "The state a click takes it to.",
                    },
                    hold: {
                      type: "integer",
                      minimum: L.hold[0],
                      maximum: L.hold[1],
                      description: `How long it holds that state, in milliseconds (${L.hold[0]} to ${L.hold[1]}), before returning to rest.`,
                    },
                  },
                  required: ["to", "hold"],
                  additionalProperties: false,
                },
              ],
              description:
                "A state name, or { to, hold } to return after hold milliseconds.",
            },
          },
          additionalProperties: false,
          description:
            "With states: the pointer events, hover and click, each naming a state of this part.",
        },
        clock: words(
          FIGURE_WORDS.clock,
          "With states (required there): how the part moves between poses, tween or spring.",
        ),
      },
      required: ["id", "solids"],
      additionalProperties: false,
    },
    illFigureSolid: {
      type: "object",
      description:
        "A solid: one footprint (rrect, circle or polygon) extruded along axis over span, in model units.",
      properties: {
        rrect,
        r,
        circle: radius("A circle's radius; at places it."),
        at,
        polygon: {
          type: "array",
          items: tuple(2, "A point [u, v]."),
          minItems: L.polygon[0],
          maxItems: L.polygon[1],
          description: `A simple polygon of ${L.polygon[0]} to ${L.polygon[1]} points [u, v].`,
        },
        axis: words(
          FIGURE_WORDS.axis,
          "The extrusion axis (default z): the footprint's (u, v) is (x, y) along z, (y, z) along x, (x, z) along y.",
        ),
        span: tuple(
          2,
          "[start, end] along the axis, end above start. Required.",
        ),
        crease: {
          type: "number",
          exclusiveMinimum: 0,
          description:
            "The line look's inset ring on an upright solid's top (axis z), under half the footprint's shorter side; not on a repeat.",
        },
        marks: {
          type: "array",
          minItems: 1,
          maxItems: L.marks,
          items: { $ref: "#/$defs/illFigureMark" },
          description: `Flat marks on one face, drawn thin; at most ${L.marks} in the figure, not on a repeat, never text.`,
        },
        repeat: {
          type: "object",
          properties: {
            count: {
              type: "integer",
              minimum: L.repeat[0],
              maximum: L.repeat[1],
              description: `How many copies (${L.repeat[0]} to ${L.repeat[1]}).`,
            },
            step: tuple(3, "The move [dx, dy, dz] from one copy to the next."),
          },
          required: ["count", "step"],
          additionalProperties: false,
          description: "Copies of the solid, each moved by step.",
        },
      },
      required: ["span"],
      additionalProperties: false,
      oneOf: oneOf(["rrect", "circle", "polygon"]),
      ...pairs({ r: "rrect", at: "circle", circle: "at" }),
    },
    illFigureMark: {
      type: "object",
      description:
        "A flat mark on one face of its solid, in model units in the face's plane: one shape.",
      properties: {
        face: words(FIGURE_WORDS.face, "The face: up, front or side."),
        line: {
          type: "array",
          items: tuple(2, "An end [u, v]."),
          minItems: 2,
          maxItems: 2,
          description: "A line between two different points.",
        },
        rrect,
        r,
        circle: radius("A dot's radius; at places it."),
        at: tuple(2, "With circle: its centre [u, v]."),
      },
      required: ["face"],
      additionalProperties: false,
      oneOf: oneOf(["line", "rrect", "circle"]),
      ...pairs({ r: "rrect", at: "circle", circle: "at" }),
    },
    illFigureState: {
      type: "object",
      minProperties: 1,
      properties: {
        move: tuple(3, "A move [dx, dy, dz] in model units."),
        turn: {
          type: "object",
          properties: {
            about: tuple(3, "A point on the turning line [x, y, z]."),
            axis: words(FIGURE_WORDS.axis, "The line's direction: x, y or z."),
            degrees: {
              type: "number",
              minimum: -L.degrees,
              maximum: L.degrees,
              description:
                "The turn in degrees, right-hand rule about the positive axis.",
            },
          },
          required: ["about", "axis", "degrees"],
          additionalProperties: false,
          description: "A turn about a line; applied before the move.",
        },
      },
      additionalProperties: false,
      description: "A pose: a move, a turn or both.",
    },
  };
}

export function illustrationSchemas(): IllustrationSchemas {
  const root = props(toJsonSchema(ROOT_DEF_ILLUSTRATION));
  const list = (key: string, item: string): JsonSchema => {
    const { items: _items, ...base } = root[key] as JsonSchema;
    return { ...base, items: { $ref: `#/$defs/${item}` } };
  };
  const element = withPartId(fragment(ILLUSTRATION_ELEMENT_DEF));
  const elementProps = props(element);
  const { items: _li, ...layersBase } = elementProps.layers as JsonSchema;
  const { items: _si, ...segmentsBase } = elementProps.segments as JsonSchema;
  const arrowObject = fragment(ILLUSTRATION_ARROW_DEF);
  const arrowProps = props(arrowObject);
  const shapeId = { type: "string", pattern: ILLUSTRATION_PART_ID_RE.source };
  const arrow: JsonSchema = {
    ...arrowObject,
    properties: {
      ...arrowProps,
      id: { ...arrowProps.id, ...PART_ID },
      from: { ...arrowProps.from, ...shapeId },
      to: { ...arrowProps.to, ...shapeId },
      label: {
        anyOf: [arrowProps.label, { type: "number" }, { type: "boolean" }],
      },
    },
  };
  const { from: _f, to: _t, ...shorthandProps } = props(arrow);
  const scene = fragment(ILLUSTRATION_SCENE_DEF);
  const sceneProps = props(scene);
  const { anyOf: _pa, ...plinthBase } = sceneProps.plinth as JsonSchema;
  const { anyOf: _da, ...detailsBase } = elementProps.details as JsonSchema;
  const detailList: JsonSchema = {
    type: "array",
    maxItems: ISO_MAX_DETAILS,
    items: { $ref: "#/$defs/illDetail" },
  };
  return {
    properties: {
      arrows: { $ref: "#/$defs/rootIllustrationArrows" },
      elements: { $ref: "#/$defs/rootIllustrationElements" },
      projection: { $ref: "#/$defs/rootIllustrationProjection" },
      scene: { $ref: "#/$defs/rootIllustrationScene" },
      svg: { $ref: "#/$defs/rootIllustrationSvg" },
      parts: { $ref: "#/$defs/rootIllustrationParts" },
      // DG-472: a figure model.
      figure: { $ref: "#/$defs/rootIllustrationFigure" },
      // DG-476: how the figure model is shown.
      display: { $ref: "#/$defs/rootIllustrationDisplay" },
    },
    defs: {
      rootIllustrationArrows: list("arrows", "illArrowItem"),
      rootIllustrationElements: list("elements", "illElement"),
      rootIllustrationProjection: root.projection as JsonSchema,
      // DG-182: the iso scene, key by key (the root definition leaves it open for normalize).
      rootIllustrationScene: {
        ...scene,
        description: (root.scene as JsonSchema).description,
        properties: {
          ...sceneProps,
          plinth: {
            ...plinthBase,
            anyOf: [{ type: "boolean" }, fragment(ILLUSTRATION_PLINTH_DEF)],
          },
        },
        additionalProperties: false,
      },
      // DG-183: a free drawing and its parts' documentation, keyed by data-part id.
      rootIllustrationSvg: root.svg as JsonSchema,
      rootIllustrationParts: {
        type: "object",
        description: (root.parts as JsonSchema).description,
        propertyNames: PART_ID,
        additionalProperties: {
          ...fragment(ILLUSTRATION_PART_DEF),
          additionalProperties: false,
        },
      },
      // DG-472: a figure model, its parts, solids, marks and states.
      ...figureSchemas(),
      // DG-476: its display, key by key (the root definition leaves it open for normalize).
      rootIllustrationDisplay: {
        ...fragment(FIGURE_DISPLAY_DEF),
        description: (root.display as JsonSchema).description,
        additionalProperties: false,
      },
      illElement: {
        ...element,
        properties: {
          ...elementProps,
          ref: { ...elementProps.ref, pattern: `^(?:${CATALOG_REF_SOURCE})$` },
          for: { ...elementProps.for, ...PART_ID },
          layers: { ...layersBase, items: { $ref: "#/$defs/illLayer" } },
          segments: { ...segmentsBase, items: { $ref: "#/$defs/illSegment" } },
          // DG-182: the iso solids' keys.
          details: {
            ...detailsBase,
            anyOf: [
              detailList,
              {
                type: "object",
                properties: {
                  top: detailList,
                  left: detailList,
                  right: detailList,
                },
                additionalProperties: false,
              },
            ],
          },
          path: {
            ...(elementProps.path as JsonSchema),
            minItems: 2,
            items: {
              type: "array",
              items: { type: "number" },
              minItems: 3,
              maxItems: 3,
            },
          },
          facing: {
            ...elementProps.facing,
            enum: [...ILLUSTRATION_PANEL_FACINGS],
          },
        },
        // P4: library gap — appliesWhen is not emitted as if/then. Each type reads its own keys;
        // every type but a pipe needs `at` (DG-182), which a pipe does not read.
        allOf: ILLUSTRATION_ELEMENT_TYPES.map((type) => ({
          if: { properties: { type: { const: type } }, required: ["type"] },
          then: {
            // The required key is declared here too: Ajv's strictRequired looks in this schema.
            ...(type === "pipe"
              ? { properties: { path: true }, required: ["path"] }
              : { properties: { at: true }, required: ["at"] }),
            propertyNames: {
              enum: [
                ...ILLUSTRATION_COMMON_KEYS.filter(
                  (key) => type !== "pipe" || key !== "at",
                ),
                ...ILLUSTRATION_ELEMENT_KEYS[type],
              ],
            },
          },
        })),
      },
      illDetail: detailSchema(),
      illLayer: withPartId(fragment(ILLUSTRATION_LAYER_DEF)),
      illSegment: withPartId(fragment(ILLUSTRATION_SEGMENT_DEF)),
      illArrowItem: {
        anyOf: [
          {
            type: "string",
            pattern: ILLUSTRATION_ARROW_PATTERN,
            description: "a -> b, a <- b or a <-> b between element ids",
          },
          {
            type: "object",
            minProperties: 1,
            maxProperties: 1,
            patternProperties: {
              [ILLUSTRATION_ARROW_PATTERN]: {
                anyOf: [
                  ...SUGAR_LABEL,
                  { $ref: "#/$defs/illArrowShorthandValue" },
                ],
              },
            },
            additionalProperties: false,
          },
          { $ref: "#/$defs/illArrowObject" },
        ],
      },
      illArrowObject: arrow,
      illArrowShorthandValue: {
        type: "object",
        // The sugar names the heads; `head` is refused inside its value (normalize).
        properties: Object.fromEntries(
          Object.entries(shorthandProps).filter(([key]) => key !== "head"),
        ),
        additionalProperties: false,
      },
    },
  };
}
