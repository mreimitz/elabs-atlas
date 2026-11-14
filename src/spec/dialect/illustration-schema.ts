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
  ILLUSTRATION_SEGMENT_DEF,
  ROOT_DEF_ILLUSTRATION,
} from "./illustration-definitions";
import { ISO_MAX_DETAILS } from "./illustration-iso";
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
