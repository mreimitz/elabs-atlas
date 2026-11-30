/** Versioned authoring contract. JSON schema is a checked-in serialization of this value. */
import { LINE_HEROES, LINE_PROFILE } from "../kit/tokens.mjs";
export const TOOLKIT_VERSION = "1.1.0";
/** DG-358: the input versions this toolkit reads; 1.1.0 changed only where a file's colours come from. */
export const TOOLKIT_VERSIONS = Object.freeze(["1.0.0", TOOLKIT_VERSION]);
export const BUILD_SCHEMA_VERSION = "atlas-illustration-build/1";
export const THEME_PROFILE = "atlas-legacy/1";
/**
 * DG-471: the theme profiles a build input may name, in this order. `atlas-line/1` draws the
 * recipes in the line look and alone takes the root `hero` and `dense` options.
 */
export const BUILD_PROFILES = Object.freeze([
  THEME_PROFILE,
  "atlas-brand/1",
  LINE_PROFILE,
]);
/** DG-471: the root options only a line build takes. */
export const LINE_BUILD_OPTIONS = Object.freeze(["hero", "dense"]);
/** DG-471: recipes a line figure cannot draw (the dashboard carries text and charts). */
export const LINE_REFUSED_RECIPES = Object.freeze(["dashboard"]);
export const BUILD_LIMITS = Object.freeze({
  inputBytes: 32768,
  inputDepth: 12,
  inputNodes: 2048,
  assemblyDepth: 3,
  parts: 24,
  leaves: 12,
  solids: 80,
  svgBytes: 262144,
  elements: 4000,
  sidecarBytes: 65536,
});
const obj = (properties, required = Object.keys(properties)) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
const text = (maxLength) => ({
  type: "string",
  minLength: 1,
  maxLength,
  pattern: "^[^\\u0000-\\u001f\\u007f]*$",
});
const id = { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" };
const at = {
  type: "array",
  minItems: 3,
  maxItems: 3,
  items: { type: "number", minimum: -16, maximum: 16, multipleOf: 0.5 },
};
const recipes = [
  "processor",
  "cartridge",
  "socket-bank",
  "dashboard",
  "storage",
  "carrier",
];
const common = {
  id,
  title: text(120),
  documentation: text(1024),
  recipe: { enum: recipes },
  version: { const: 1 },
  at,
  radius: { type: "number", minimum: 0, maximum: 8 },
  emphasis: { type: "boolean" },
  hover: { enum: ["none", "lift"] },
  motion: {
    enum: [
      "draw",
      "flow",
      "pulse",
      "draw flow",
      "draw pulse",
      "flow pulse",
      "draw flow pulse",
    ],
  },
};
export const BUILD_SCHEMA = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "https://atlas.local/schema/illustration-build.v1.json",
  ...obj(
    {
      schemaVersion: { const: BUILD_SCHEMA_VERSION },
      toolkitVersion: { enum: [...TOOLKIT_VERSIONS] },
      themeProfile: { enum: [...BUILD_PROFILES] },
      title: text(160),
      source: text(512),
      parts: {
        type: "array",
        minItems: 1,
        maxItems: 12,
        items: { $ref: "#/definitions/part" },
      },
      hero: { enum: Object.keys(LINE_HEROES) },
      dense: { type: "boolean" },
    },
    [
      "schemaVersion",
      "toolkitVersion",
      "themeProfile",
      "title",
      "source",
      "parts",
    ],
  ),
  definitions: {
    part: {
      oneOf: [
        obj(
          {
            id,
            title: text(120),
            documentation: text(1024),
            children: {
              type: "array",
              minItems: 1,
              maxItems: 12,
              items: { $ref: "#/definitions/part" },
            },
          },
          ["id", "children"],
        ),
        obj(
          {
            ...common,
            recipe: {
              enum: recipes.filter((x) => x !== "dashboard" && x !== "storage"),
            },
          },
          ["id", "recipe", "version", "at"],
        ),
        obj(
          {
            ...common,
            recipe: { const: "storage" },
            version: { enum: [1, 2] },
          },
          ["id", "recipe", "version", "at"],
        ),
        obj(
          {
            ...common,
            recipe: { const: "dashboard" },
            values: {
              type: "array",
              minItems: 2,
              maxItems: 8,
              items: { type: "number", minimum: 0, maximum: 1 },
            },
          },
          ["id", "recipe", "version", "at", "values"],
        ),
      ],
    },
  },
};
// Consumers cannot change the validation contract after module initialization.
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
freeze(BUILD_SCHEMA);
