/**
 * DG-35 — spec tools, run by the app's own parser, validator and compiler through
 * `spec-bridge.mjs` (the same code the browser runs).
 */
import { KINDS, refuseKind } from "./workspace.mjs";

const TEXT = { type: "string", description: "The whole YAML document." };

export const specTools = [
  {
    name: "spec_validate",
    description:
      "Check a diagram's YAML without writing it. Returns { ok, issues: [{ severity, code, " +
      "path, message, line, col, suggestion? }] }; ok is false when any issue is an error. " +
      "Use it before diagram_write or diagram_create.",
    inputSchema: {
      type: "object",
      properties: { text: TEXT },
      required: ["text"],
      additionalProperties: false,
    },
    handler: ({ text }, ctx) => ctx.bridge.validate(text),
  },
  {
    name: "spec_compile",
    description:
      "The resolved model of a diagram's YAML as JSON: { ok, issues, diagram: { title, " +
      "zones[], nodes[], flows[], notes[] } } with every zone flattened (parent = its zone id), " +
      "every flow as { from, to, label, kind, step }. Use it to answer 'what talks to what?' " +
      "and to find ids for compose_set.",
    inputSchema: {
      type: "object",
      properties: { text: TEXT },
      required: ["text"],
      additionalProperties: false,
    },
    handler: async ({ text }, ctx) => {
      const { ok, issues } = await ctx.bridge.validate(text);
      const { ast } = await ctx.bridge.check(text); // DG-26 (1b): resolves catalog refs
      return { ok, issues, diagram: ast };
    },
  },
  {
    name: "spec_schema",
    description:
      "The diagram dialect's JSON Schema (v1): every key a diagram may use. Read it once " +
      "when unsure of a key. With `kind`, the dialect v2 schema for that diagram kind " +
      '(diagram: "2" plus kind:), with the keys that kind rejects left out.',
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: KINDS,
          description: "A diagram kind. Omit for the v1 schema, unchanged.",
        },
      },
      additionalProperties: false,
    },
    handler: async ({ kind }, ctx) => {
      const surface = await ctx.bridge.load();
      if (kind === undefined) return surface.buildArchSchema();
      refuseKind(kind, surface.DIAGRAM_KINDS);
      const { oneOf, $defs, $schema, description } =
        surface.buildArchSchemaV2();
      const branch = oneOf.find((b) => b.properties?.kind?.const === kind);
      return {
        $schema,
        ...branch,
        title: `brand-ui architecture diagram (dialect v2, kind: ${kind})`,
        description,
        $defs,
      };
    },
  },
];
