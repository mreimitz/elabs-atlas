/**
 * The published JSON Schema of a whiteboard source, version 1 (DG-533). `pnpm schema:build`
 * writes it to schema/whiteboard.v1.json, for editor help and the MCP contract. It states the
 * shape only; whiteboard-source.mjs is the gate and adds what a schema cannot state (unique and
 * retired IDs, references, membership, cell bounds and the count limits across lists). Its enums
 * come from that module, so the two cannot name different values; a test holds the schema to the
 * module on the shared fixtures.
 */
import {
  ANCHORS,
  ARROWS,
  BRUSHES,
  COLOR_ROLES,
  GUIDE_AXES,
  ID_PATTERN,
  LAYOUTS,
  LINE_STYLES,
  PATTERNS,
  RESOLUTIONS,
  SHAPES,
  STEP_WAS,
  WHITEBOARD_LIMITS,
  WHITEBOARD_VERSION,
} from "./whiteboard-source.mjs";

const ref = (name) => ({ $ref: `#/$defs/${name}` });
const text = { type: "string" };
const name = { type: "string", pattern: "\\S" };
const valueName = {
  description:
    "Makes the object a named value that a calculation reads as `{Name}`; unique in the board, no braces.",
  type: "string",
  pattern: "^[^{}]*\\S[^{}]*$",
};

/** Every object type takes `locked` (default false): a locked object stays put. */
const locked = {
  description:
    "A locked object stays put: edits refuse to move, resize, remove or change it until it is unlocked.",
  type: "boolean",
};

/** One object type: `id`, `type`, its own keys and `locked`, nothing else. */
function objectType(type, required, properties, description) {
  return {
    description,
    type: "object",
    required: ["id", "type", ...required],
    additionalProperties: false,
    properties: { id: ref("id"), type: { const: type }, ...properties, locked },
  };
}

const drawn = {
  color: ref("color"),
  line: { enum: LINE_STYLES },
  pattern: { enum: PATTERNS },
};

const schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Atlas whiteboard",
  description:
    "A whiteboard source. Geometry is in board units (at most two decimals); the object list is the z-order, the step list the walkthrough order; colours are roles.",
  type: "object",
  required: ["whiteboard", "title", "objects"],
  additionalProperties: false,
  properties: {
    whiteboard: { const: WHITEBOARD_VERSION, description: "Dialect version." },
    title: name,
    style: {
      description: "Board defaults by role.",
      type: "object",
      additionalProperties: false,
      properties: { line: { enum: LINE_STYLES }, pattern: { enum: PATTERNS } },
    },
    overview: {
      ...ref("rect"),
      description: "The saved overview, in board units.",
    },
    objects: {
      description: "Every object; list order is the z-order (first is bottom).",
      type: "array",
      maxItems: WHITEBOARD_LIMITS.objects,
      items: ref("object"),
    },
    areas: {
      description: "Named areas; a link names an area by its name.",
      type: "array",
      items: {
        type: "object",
        required: ["id", "name", "rect"],
        additionalProperties: false,
        properties: { id: ref("id"), name, rect: ref("rect") },
      },
    },
    steps: {
      description: "The walkthrough, in order.",
      type: "array",
      maxItems: WHITEBOARD_LIMITS.steps,
      items: {
        type: "object",
        required: ["id", "view"],
        additionalProperties: false,
        properties: {
          id: ref("id"),
          title: text,
          caption: text,
          view: ref("view"),
        },
      },
    },
    guides: {
      description: "Reusable ruler lines shown in the editor only.",
      type: "array",
      maxItems: WHITEBOARD_LIMITS.guides,
      items: {
        type: "object",
        required: ["id", "axis", "at"],
        additionalProperties: false,
        properties: {
          id: ref("id"),
          axis: { enum: GUIDE_AXES },
          at: ref("number"),
        },
      },
    },
  },
  $defs: {
    id: {
      description: "Unique in the board; never reused after deletion.",
      type: "string",
      pattern: ID_PATTERN.source,
    },
    number: {
      description: "Board units: a finite number with at most two decimals.",
      type: "number",
      multipleOf: 0.01,
    },
    size: { type: "number", multipleOf: 0.01, exclusiveMinimum: 0 },
    rect: {
      type: "object",
      required: ["x", "y", "w", "h"],
      additionalProperties: false,
      properties: {
        x: ref("number"),
        y: ref("number"),
        w: ref("size"),
        h: ref("size"),
      },
    },
    crop: {
      description:
        "The part of the picture the box shows, in fractions of the picture; it ends inside the picture.",
      type: "object",
      required: ["x", "y", "w", "h"],
      additionalProperties: false,
      properties: {
        x: ref("fraction"),
        y: ref("fraction"),
        w: ref("fractionSize"),
        h: ref("fractionSize"),
      },
    },
    fraction: {
      type: "number",
      multipleOf: 0.0001,
      minimum: 0,
      maximum: 1,
    },
    fractionSize: {
      type: "number",
      multipleOf: 0.0001,
      exclusiveMinimum: 0,
      maximum: 1,
    },
    point: {
      type: "object",
      required: ["x", "y"],
      additionalProperties: false,
      properties: { x: ref("number"), y: ref("number") },
    },
    color: {
      description: "A colour role, never a literal colour.",
      enum: COLOR_ROLES,
    },
    members: {
      description: "Explicit membership: the IDs of the member objects.",
      type: "array",
      items: ref("id"),
    },
    tracks: {
      description:
        "Track sizes; the space left after the gaps is shared in proportion to them.",
      type: "array",
      minItems: 1,
      maxItems: WHITEBOARD_LIMITS.cells,
      items: ref("size"),
    },
    trackNumber: {
      description: "Counted from 1; a span defaults to 1.",
      type: "integer",
      minimum: 1,
    },
    end: {
      description:
        "A connector end: bound to an object or layout cell and an anchor, or a free point.",
      oneOf: [
        {
          type: "object",
          required: ["object", "anchor"],
          additionalProperties: false,
          properties: { object: ref("id"), anchor: { enum: ANCHORS } },
        },
        {
          type: "object",
          required: ["point"],
          additionalProperties: false,
          properties: { point: ref("point") },
        },
      ],
    },
    view: {
      description:
        "What a step shows: exactly one of frame, layout, cell, area, objects or rect.",
      oneOf: [
        ...["frame", "layout", "cell", "area"].map((key) => ({
          type: "object",
          required: [key],
          additionalProperties: false,
          properties: { [key]: ref("id") },
        })),
        {
          type: "object",
          required: ["objects"],
          additionalProperties: false,
          properties: { objects: { type: "array", items: ref("id") } },
        },
        {
          type: "object",
          required: ["rect"],
          additionalProperties: false,
          properties: {
            rect: ref("rect"),
            was: {
              enum: STEP_WAS,
              description:
                "What the step showed before its target was removed; `rect` is that target's last place.",
            },
          },
        },
      ],
    },
    object: {
      oneOf: [
        objectType(
          "sticky",
          ["box"],
          { box: ref("rect"), text, color: ref("color"), name: valueName },
          "A sticky note.",
        ),
        objectType(
          "text",
          ["box", "text"],
          { box: ref("rect"), text, color: ref("color"), name: valueName },
          "Free text.",
        ),
        objectType(
          "shape",
          ["shape", "box"],
          {
            shape: { enum: SHAPES },
            box: ref("rect"),
            label: text,
            ...drawn,
            name: valueName,
          },
          "A shape with an optional label; `rounded` is a rounded rectangle.",
        ),
        objectType(
          "connector",
          ["from", "to"],
          {
            from: ref("end"),
            to: ref("end"),
            label: text,
            arrow: { enum: ARROWS },
            ...drawn,
          },
          "A connector between two ends.",
        ),
        objectType(
          "ink",
          ["at", "points"],
          {
            at: ref("point"),
            points: {
              description: "[x, y] or [x, y, pressure], relative to `at`.",
              type: "array",
              minItems: 1,
              items: {
                type: "array",
                minItems: 2,
                maxItems: 3,
                prefixItems: [
                  ref("number"),
                  ref("number"),
                  { type: "number", minimum: 0, maximum: 1 },
                ],
              },
            },
            brush: { enum: BRUSHES },
            width: ref("size"),
            color: ref("color"),
          },
          "A freehand stroke.",
        ),
        objectType(
          "image",
          ["media", "box"],
          { media: name, box: ref("rect"), alt: text, crop: ref("crop") },
          "An image the board owns.",
        ),
        objectType(
          "placement",
          ["asset", "resolution", "box"],
          {
            asset: name,
            part: name,
            resolution: { enum: RESOLUTIONS },
            box: ref("rect"),
          },
          "A governed asset placed on the board; it stores no copy of the asset's content.",
        ),
        objectType(
          "frame",
          ["box", "members"],
          {
            box: ref("rect"),
            members: ref("members"),
            title: text,
            color: ref("color"),
          },
          "A frame; its members are listed, never inferred.",
        ),
        objectType(
          "group",
          ["members"],
          { members: ref("members") },
          "A group of objects.",
        ),
        objectType(
          "layout",
          ["layout", "box", "cells"],
          {
            layout: { enum: LAYOUTS },
            box: ref("rect"),
            title: text,
            columns: ref("tracks"),
            rows: ref("tracks"),
            gap: {
              description:
                "Space between tracks; only with columns and rows. Default 16.",
              type: "number",
              minimum: 0,
              multipleOf: 0.01,
            },
            cells: {
              type: "array",
              maxItems: WHITEBOARD_LIMITS.cells,
              items: {
                description:
                  "A cell: its box relative to the layout's box, or, in a layout with columns and rows, its place.",
                type: "object",
                required: ["id", "members"],
                oneOf: [{ required: ["box"] }, { required: ["column", "row"] }],
                additionalProperties: false,
                properties: {
                  id: ref("id"),
                  box: ref("rect"),
                  column: ref("trackNumber"),
                  row: ref("trackNumber"),
                  columnSpan: ref("trackNumber"),
                  rowSpan: ref("trackNumber"),
                  members: ref("members"),
                },
              },
            },
          },
          "A layout of cells.",
        ),
      ],
    },
  },
};

export default schema;
