/**
 * The published JSON Schema of a table source, version 1 (DG-584). `pnpm schema:build` writes it
 * to schema/table.v1.json. It states the shape only; table-source.mjs is the gate and adds what
 * a schema cannot (unique keys and labels, columns that exist and have the right type, formulas,
 * circles, a view or colour rule naming a column, the count of formulas). The formula is a
 * string here: its grammar belongs to the formula language, not to this schema.
 *
 * The file describes the format family: a table, a workbook and a form.
 */
import {
  COLOUR_SCOPES,
  COLOUR_TONES,
  COLUMN_TYPES,
  DATE_PATTERN,
  FILTER_OPS,
  FORM_AFTER,
  FORM_NAMES,
  KEY_PATTERN,
  REF_PATTERN,
  ROLLUP_AGGREGATES,
  ROW_RIGHTS,
  TABLE_LIMITS as L,
  TABLE_VERSION,
  TOTALS,
  VIEW_KINDS,
} from "./table-schema.mjs";

const ref = (name) => ({ $ref: `#/$defs/${name}` });
const when = (type, then) => ({
  if: { properties: { type: { const: type } }, required: ["type"] },
  then,
});

const filterProperties = {
  key: ref("key"),
  op: { enum: [...FILTER_OPS] },
  value: { type: "string" },
};

const schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://atlas.invalid/schema/table.v1.json",
  title: "Atlas table, workbook and form (version 1)",
  description:
    "A table's definition, a workbook and a form. Rows are not part of any of them. Rules that cross fields (references between columns, formulas, limits by count) are checked by the format's validator.",
  oneOf: [ref("table"), ref("workbook"), ref("form")],
  $defs: {
    key: { type: "string", pattern: KEY_PATTERN.source },
    label: { type: "string", minLength: 1, maxLength: L.label },
    ref: { type: "string", pattern: REF_PATTERN.source },
    table: {
      type: "object",
      additionalProperties: false,
      required: ["table", "title", "one", "columns", "views"],
      properties: {
        table: { const: TABLE_VERSION },
        title: ref("label"),
        one: ref("label"),
        about: { type: "string", maxLength: L.about },
        columns: {
          type: "array",
          minItems: 1,
          maxItems: L.columns,
          items: ref("column"),
        },
        rows: {
          type: "object",
          additionalProperties: false,
          properties: {
            change: { enum: [...ROW_RIGHTS] },
            own: { type: "boolean" },
            people: {
              type: "array",
              items: { type: "string" },
              maxItems: L.people,
            },
          },
        },
        views: {
          type: "array",
          minItems: 1,
          maxItems: L.views,
          items: ref("view"),
        },
        colours: { type: "array", maxItems: L.colours, items: ref("colour") },
        examples: {
          type: "array",
          maxItems: L.examples,
          items: { type: "object" },
        },
      },
    },
    column: {
      type: "object",
      required: ["key", "label", "type"],
      properties: {
        key: ref("key"),
        label: ref("label"),
        type: { enum: [...COLUMN_TYPES] },
        about: { type: "string", maxLength: L.about },
        unit: { type: "string", maxLength: L.unit },
        total: { enum: [...TOTALS] },
        internal: { type: "boolean" },
        width: { type: "integer", minimum: L.widthMin, maximum: L.widthMax },
        options: {
          type: "array",
          minItems: 1,
          maxItems: L.options,
          items: ref("label"),
        },
        list: ref("key"),
        table: ref("ref"),
        many: { type: "boolean" },
        via: ref("key"),
        column: ref("key"),
        link: ref("key"),
        agg: { enum: [...ROLLUP_AGGREGATES] },
        where: {
          type: "object",
          additionalProperties: false,
          required: ["key", "value"],
          properties: { key: ref("key"), value: { type: "string" } },
        },
        formula: { type: "string", minLength: 1, maxLength: L.formulaLength },
      },
      allOf: [
        when("choice", {
          anyOf: [{ required: ["options"] }, { required: ["list"] }],
        }),
        when("link", { required: ["table"] }),
        when("lookup", { required: ["via", "column"] }),
        when("rollup", { required: ["table", "link", "agg"] }),
        when("formula", { required: ["formula"] }),
      ],
      unevaluatedProperties: false,
    },
    filter: {
      type: "object",
      additionalProperties: false,
      required: ["key", "op"],
      properties: filterProperties,
    },
    view: {
      type: "object",
      additionalProperties: false,
      required: ["id", "name", "kind"],
      properties: {
        id: ref("key"),
        name: ref("label"),
        kind: { enum: [...VIEW_KINDS] },
        filters: { type: "array", maxItems: L.filters, items: ref("filter") },
        sort: {
          type: "object",
          additionalProperties: false,
          required: ["key"],
          properties: { key: ref("key"), desc: { type: "boolean" } },
        },
        group: ref("key"),
        hidden: { type: "array", items: ref("key") },
      },
    },
    colour: {
      type: "object",
      additionalProperties: false,
      required: ["key", "op", "tone", "scope"],
      properties: {
        ...filterProperties,
        tone: { enum: [...COLOUR_TONES] },
        scope: { enum: [...COLOUR_SCOPES] },
      },
    },
    workbook: {
      type: "object",
      additionalProperties: false,
      required: ["workbook", "title"],
      properties: {
        workbook: { const: TABLE_VERSION },
        title: ref("label"),
        about: { type: "string", maxLength: L.about },
        lists: {
          type: "object",
          propertyNames: ref("key"),
          additionalProperties: {
            type: "object",
            additionalProperties: false,
            required: ["options"],
            properties: {
              options: {
                type: "array",
                minItems: 1,
                maxItems: L.options,
                items: ref("label"),
              },
            },
          },
        },
        // DG-587: a template's tables, each whole; they connect only to each other.
        tables: {
          type: "object",
          minProperties: 1,
          maxProperties: L.tablesPerWorkbook,
          propertyNames: { pattern: "^[a-z]{1,40}$" },
          additionalProperties: ref("table"),
        },
      },
    },
    form: {
      type: "object",
      additionalProperties: false,
      required: ["form", "title", "table", "questions"],
      properties: {
        form: { const: TABLE_VERSION },
        title: ref("label"),
        intro: { type: "string", maxLength: L.intro },
        table: ref("ref"),
        questions: {
          type: "array",
          minItems: 1,
          maxItems: L.questions,
          items: ref("key"),
        },
        required: { type: "array", items: ref("key") },
        names: {
          type: "object",
          propertyNames: ref("key"),
          additionalProperties: { enum: [...FORM_NAMES] },
        },
        after: { enum: [...FORM_AFTER] },
        once: { type: "boolean" },
        hideNames: { type: "boolean" },
        closes: { type: "string", pattern: DATE_PATTERN.source },
      },
    },
  },
};

export default Object.freeze(schema);
