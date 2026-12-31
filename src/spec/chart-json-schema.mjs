/**
 * The published JSON Schema of a chart source, version 1 (DG-554). `pnpm schema:build` writes it
 * to schema/chart.v1.json, for editor help and the MCP contract. It states the shape only;
 * chart-source.mjs is the gate and adds what a schema cannot state (unique IDs, columns that
 * exist and have the right type, cells that fit their column, at least one chart part, parts
 * that fill at most three rows, a chart part's series that the chart has, safe
 * `design` values and the byte limit). Its enums and limits come from chart-schema.mjs and
 * chart-card-schema.mjs, so the two cannot name different values; a test holds the schema to
 * the starters.
 *
 * A chart is one of two shapes, chosen by its form: a drawn form (an encoding and chart, figure
 * and text parts) or a key-figure card form (DG-562: measures and card and text parts). The
 * options of a card form differ per form and are checked only by the validator.
 */
import {
  CHART_FORMS,
  CHART_LIMITS,
  CHART_SIZES,
  CHART_VERSION,
  COLUMN_KEY_PATTERN,
  CHART_LANGUAGES,
  COLUMN_TYPES,
  DATE_FORMATS,
  FORMAT_DECIMALS,
  NUMBER_FORMATS,
  EMPHASIS_MODES,
  EMPHASIS_RULES,
  FIGURE_VALUES,
  ID_PATTERN,
  MARK_SHADES,
  FRAME_SWITCHES,
  PANEL_COLUMNS_MAX,
  PANEL_ORDERS,
  PART_CHART_FORMS,
  PART_HEIGHTS,
  PART_WIDTHS,
  PHONE_MODES,
  SIZE_LISTS,
  RANGE_AXES,
  TABLE_REF_PATTERN,
  TEXT_SLOTS,
} from "./chart-schema.mjs";
import {
  AS_OF_PATTERN,
  CARD_WIDTHS,
  CHART_CARD_LIMITS,
  CURRENCY_PATTERN,
  DURATION_UNITS,
  MAX_CARD_DECIMALS,
  MEASURE_DIRECTIONS,
} from "./chart-card-schema.mjs";
import {
  SHARED_TABLE_FIELDS,
  TABLE_COLUMN_FIELDS,
  TABLE_COLUMN_KINDS,
  TABLE_GOOD,
  TABLE_LIMITS,
  TABLE_NARROW,
  TABLE_SORT_ORDERS,
  TABLE_WIDTHS,
} from "./chart-table.mjs";
import {
  MAP_EDITION,
  MAP_FITS,
  MAP_INSETS,
  MAP_LABELS,
  MAP_LAYER_PATTERN,
  MAP_LIMITS,
  MAP_SCALES,
} from "./chart-map.mjs";
import { TREE_DIRECTIONS, TREE_LIMITS } from "./chart-tree.mjs";

const ref = (name) => ({ $ref: `#/$defs/${name}` });
const label = { type: "string", maxLength: CHART_LIMITS.label };
const words = { type: "string", maxLength: CHART_LIMITS.text };
const scalar = { type: ["string", "number"] };

/** A mapping with exactly these keys allowed. */
const record = (required, properties, description) => ({
  ...(description ? { description } : {}),
  type: "object",
  required,
  additionalProperties: false,
  properties,
});

const emphasis = record(
  ["mode"],
  {
    mode: { enum: [...EMPHASIS_MODES] },
    rule: { enum: [...EMPHASIS_RULES] },
    pick: label,
    picks: {
      description:
        "What an emphasis by pick sets apart, instead of `pick`: a whole series, every point at one x value, or one point (both).",
      type: "array",
      minItems: 1,
      maxItems: CHART_LIMITS.picks,
      items: {
        type: "object",
        minProperties: 1,
        additionalProperties: false,
        properties: {
          series: label,
          x: { type: ["string", "number"] },
        },
      },
    },
  },
  "Which series or marks are drawn in colour.",
);

const panels = record(
  [],
  {
    by: ref("columnKey"),
    order: { enum: [...PANEL_ORDERS] },
    sharedScale: { type: "boolean" },
    columns: { type: "integer", minimum: 1, maximum: PANEL_COLUMNS_MAX },
    baseline: label,
    title: {
      ...label,
      description:
        "Each panel's title: value placeholders computed from that panel's data, and `{panel.name}`.",
    },
  },
  "One small chart per value of a text column, or per series without `by`.",
);

const mark = (kind, required, properties, description) =>
  record(
    ["id", "kind", ...required],
    { id: ref("id"), kind: { const: kind }, ...properties },
    description,
  );

const part = (kind, required, properties) =>
  record(["id", "kind", ...required], {
    id: ref("id"),
    kind: { const: kind },
    width: { enum: [...PART_WIDTHS[kind]] },
    ...properties,
  });

/** DG-562: where a part of a drawn chart is left out. */
const shownAt = {
  phone: {
    enum: [...PHONE_MODES],
    description: "`hide` leaves the part out on a phone.",
  },
  column: {
    enum: [...PHONE_MODES],
    description: "`hide` leaves the part out in a text column.",
  },
};

/** The columns of a chart: of its own rows, or of the table it reads (DG-593). */
const dataColumns = {
  type: "array",
  minItems: 1,
  maxItems: CHART_LIMITS.columns,
  items: record(["key", "type"], {
    key: ref("columnKey"),
    label,
    type: { enum: [...COLUMN_TYPES] },
    unit: label,
    format: record(
      ["style"],
      {
        style: { enum: [...NUMBER_FORMATS, ...DATE_FORMATS] },
        decimals: {
          type: "integer",
          minimum: 0,
          maximum: FORMAT_DECIMALS,
        },
      },
      "How the column is written. A number: `plain` (1234), `grouped` (1,234) or `short` (1.2K), with `decimals`. A date: `day`, `month`, `quarter` or `year`.",
    ),
    formula: {
      type: "string",
      minLength: 1,
      maxLength: CHART_LIMITS.formula,
      description:
        "A number column worked out from the others, in the formula language: Excel syntax with `{column}` references, such as `{revenue} - {cost}` or `{revenue} / SUM(ALLROWS({revenue}, {month})) * 100`, and the functions listed in docs/formula-language.md; at most 1,000 characters. One in the old chart language (bare column keys, `total(revenue, month)`) draws as before until converted. Rows have no cell for it.",
    },
  }),
};

const common = {
  chart: { const: CHART_VERSION, description: "Format version." },
  title: { ...label, minLength: 1, description: "The chart's name." },
  data: {
    ...record(
      [],
      {
        columns: ref("dataColumns"),
        rows: {
          type: "array",
          maxItems: CHART_LIMITS.rows,
          items: {
            type: "array",
            maxItems: CHART_LIMITS.columns,
            items: { type: ["string", "number", "null"] },
          },
        },
        table: record(
          ["ref", "columns"],
          {
            ref: {
              type: "string",
              pattern: TABLE_REF_PATTERN.source,
              description: "The table asset, `ws/<table id>`.",
            },
            view: {
              ...ref("columnKey"),
              description:
                "One of the table's views: its filter and order. Without it every row, in the table's order.",
            },
            columns: ref("dataColumns"),
          },
          "The table asset the rows are read from, and how the chart reads its columns; instead of `columns` and `rows`. A save is refused (`rows-not-loaded`) until the rows can be loaded.",
        ),
      },
      "The table: in every row one cell per column, leaving out the columns with a `formula`.",
    ),
    oneOf: [
      { required: ["columns", "rows"], not: { required: ["table"] } },
      {
        required: ["table"],
        not: { anyOf: [{ required: ["columns"] }, { required: ["rows"] }] },
      },
    ],
  },
  text: record(
    [],
    Object.fromEntries([
      ...TEXT_SLOTS.map((slot) => [
        slot,
        record([], { text: words, show: { type: "boolean" } }),
      ]),
      ...FRAME_SWITCHES.map((name) => [
        name,
        record([], { show: { type: "boolean" } }),
      ]),
      [
        "description",
        record(
          [],
          { text: words },
          "What the chart shows and means, in one or two sentences, read out by a screen reader before the numbers; never drawn, so it has no `show`. Takes the value placeholders a headline takes.",
        ),
      ],
    ]),
    "The frame texts: headline, subheader, note, source line and byline (shown unless `show: false`), the data download and the logo (shown when `show: true`), and the description for screen readers.",
  ),
  design: {
    type: "object",
    description:
      "Plain option values handed to the drawing library; never interpreted by the format.",
  },
};

/** The steps; `state` holds what a drawn chart's step changes besides the part in focus. */
const steps = (state) => ({
  type: "array",
  maxItems: CHART_LIMITS.steps,
  items: record(["id"], {
    id: ref("id"),
    title: label,
    narration: { type: "string", maxLength: CHART_LIMITS.narration },
    state: record([], {
      ...state,
      focus: {
        ...ref("id"),
        description:
          "The ID of the part that stands out at this step; the other parts are dimmed.",
      },
    }),
  }),
});

/**
 * DG-564: what the table form draws. One shape for every kind of column, with the fields each
 * kind takes in its description: the format's own check refuses a field a kind does not take
 * (src/spec/chart-table.mjs), and one shape keeps the schema answer within its budget.
 */
const kindFields = TABLE_COLUMN_KINDS.map((kind) => {
  const [required, optional] = TABLE_COLUMN_FIELDS[kind];
  const named = (fields) => fields.filter((field) => field !== "kind");
  return `${kind}: ${named(required).join(", ")}${optional.length ? ` (${optional.filter((field) => !SHARED_TABLE_FIELDS.includes(field)).join(", ")})` : ""}`.replace(
    " ()",
    "",
  );
}).join("; ");
const lineKeys = {
  type: "array",
  minItems: 2,
  maxItems: TABLE_LIMITS.lineValues,
  items: ref("columnKey"),
};
const table = record(
  [],
  {
    columns: {
      type: "array",
      minItems: 1,
      maxItems: TABLE_LIMITS.columns,
      items: record(
        ["kind"],
        {
          kind: { enum: [...TABLE_COLUMN_KINDS] },
          key: ref("columnKey"),
          values: lineKeys,
          compare: lineKeys,
          target: { anyOf: [{ type: "number" }, ref("columnKey")] },
          good: { enum: [...TABLE_GOOD] },
          near: { type: "number", minimum: 0 },
          label,
          width: { enum: [...TABLE_WIDTHS] },
          phone: { enum: [...PHONE_MODES] },
          column: { enum: [...PHONE_MODES] },
        },
        `By kind, its fields (optional ones in brackets; every kind also takes ${SHARED_TABLE_FIELDS.join(", ")}): ${kindFields}.`,
      ),
      description:
        "The columns after the row name. Absent: one number column per `y` column; with a series column, one per series and no list.",
    },
    sort: record(["key"], {
      key: ref("columnKey"),
      order: { enum: [...TABLE_SORT_ORDERS] },
    }),
    narrow: { enum: [...TABLE_NARROW] },
  },
  "DG-564: what the form table-with-small-charts draws.",
);

/** DG-566: a filled map's settings; the format's own check ties `steps` to `breaks`. */
const map = record(
  [],
  {
    layer: { type: "string", pattern: MAP_LAYER_PATTERN.source },
    edition: { type: "integer", minimum: 1, maximum: MAP_EDITION },
    scale: { enum: [...MAP_SCALES] },
    steps: {
      type: "integer",
      minimum: MAP_LIMITS.minSteps,
      maximum: MAP_LIMITS.maxSteps,
    },
    breaks: {
      type: "array",
      minItems: 1,
      maxItems: MAP_LIMITS.maxBreaks,
      items: { type: "number" },
    },
    symbols: ref("columnKey"),
    labels: { enum: [...MAP_LABELS] },
    inset: { enum: [...MAP_INSETS] },
    fit: { enum: [...MAP_FITS] },
  },
  "DG-566: the form filled-map. `layer` world or a country's ISO 3166-1 alpha-3 code; `breaks` ascending, instead of `steps`.",
);

/** DG-565: the columns a driver tree reads; the format's own check refuses a tree that is none. */
const tree = record(
  ["parent"],
  {
    parent: ref("columnKey"),
    operator: ref("columnKey"),
    unit: ref("columnKey"),
    direction: { enum: [...TREE_DIRECTIONS] },
  },
  "DG-565: the form driver-tree; text columns. operator: + − × ÷, empty adds (× among items that multiply).",
);

const drawnChart = {
  title: "Drawn chart",
  type: "object",
  required: ["chart", "title", "form", "data", "encoding", "parts"],
  additionalProperties: false,
  properties: {
    chart: common.chart,
    title: common.title,
    language: {
      enum: [...CHART_LANGUAGES],
      description:
        "The language of separators, month names and the words the chart makes itself. Absent: English.",
    },
    form: {
      enum: CHART_FORMS.filter((form) => form.buildable && !form.card).map(
        (form) => form.id,
      ),
      description: "The form the chart is drawn in.",
    },
    data: ref("data"),
    encoding: record(
      ["x", "y"],
      {
        x: ref("columnKey"),
        y: {
          anyOf: [
            ref("columnKey"),
            { type: "array", minItems: 1, items: ref("columnKey") },
          ],
        },
        series: ref("columnKey"),
      },
      "Which columns are drawn.",
    ),
    window: {
      ...record([], { from: scalar, to: scalar }),
      minProperties: 1,
      description:
        "The x values the chart shows, both ends included; an absent end is open. A step without a `period` shows the same; figures and placeholders read only these values. Read by forms drawn as lines, areas, bars or points.",
    },
    panels: ref("panels"),
    marks: {
      type: "array",
      maxItems: CHART_LIMITS.marks,
      items: {
        oneOf: [
          mark(
            "reference-line",
            ["value"],
            {
              value: { type: "number" },
              label,
              shade: { enum: [...MARK_SHADES] },
            },
            "A target, limit or average to read against.",
          ),
          mark(
            "range",
            ["from", "to"],
            {
              from: scalar,
              to: scalar,
              axis: { enum: [...RANGE_AXES] },
              label,
            },
            "A band of values or a period.",
          ),
          mark(
            "note",
            ["at", "text"],
            {
              at: record(["x"], { x: scalar, series: label }),
              text: words,
              textAt: record(
                ["x", "y"],
                { x: scalar, y: { type: "number" } },
                "Where the middle of the text stands, as values of the two axes: `x` any date or number (on a text axis one of its values), `y` any number. Absent: placed automatically beside the point.",
              ),
            },
            "One sentence at a point.",
          ),
          mark(
            "target",
            ["column"],
            { column: ref("columnKey"), label },
            "A tick per row at its `column` value.",
          ),
        ],
      },
    },
    emphasis: ref("emphasis"),
    table,
    map,
    tree,
    text: ref("text"),
    parts: {
      type: "array",
      minItems: 1,
      maxItems: CHART_LIMITS.parts,
      items: {
        oneOf: [
          part("figure", ["value"], {
            value: { enum: [...FIGURE_VALUES] },
            series: {
              ...label,
              description:
                "The series a `latest`, `change`, `peak` or `total` is about; absent: the first. No other value takes it.",
            },
            ...shownAt,
          }),
          part("chart", [], {
            form: { enum: [...PART_CHART_FORMS] },
            series: label,
            height: { enum: [...PART_HEIGHTS] },
            ...shownAt,
          }),
          part("text", ["text"], {
            text: words,
            ...shownAt,
          }),
        ],
      },
    },
    sizes: record(
      [],
      Object.fromEntries(
        CHART_SIZES.map((size) => [
          size,
          record(
            [],
            Object.fromEntries(
              SIZE_LISTS.map((name) => [
                name,
                { type: "array", items: ref("id"), uniqueItems: true },
              ]),
            ),
          ),
        ]),
      ),
      "What differs from the automatic arrangement in a text column (`column`) and on a `phone`. The lists hold part IDs, and a part stands for its whole row: `order` the order of the rows, `beside` the rows kept side by side, `stacked` the rows put one under the other.",
    ),
    steps: steps({
      marks: { type: "array", items: ref("id") },
      emphasis: ref("emphasis"),
      panels: { anyOf: [{ const: "off" }, ref("panels")] },
      series: {
        type: "array",
        minItems: 1,
        items: label,
        description:
          "The series this step draws; absent: all of them. Read by forms drawn as lines, areas, bars or points.",
      },
      period: {
        ...record([], { from: scalar, to: scalar }),
        minProperties: 1,
        description:
          "The x values this step draws, both ends included; an absent end is open. Absent: the chart's `window`. Read by the same forms as `series`.",
      },
      open: {
        type: "array",
        maxItems: TREE_LIMITS.items,
        items: label,
        description:
          "Driver tree only: the items whose children this step shows, each with every item above it. Absent: the whole tree.",
      },
    }),
    design: common.design,
  },
};

const number = { type: "number" };

const measure = record(
  ["id", "label"],
  {
    id: ref("id"),
    label,
    unit: {
      ...label,
      description:
        "percent, percentage-points, currency, count, duration, or any text written after the number.",
    },
    currency: { type: "string", pattern: CURRENCY_PATTERN.source },
    duration: { enum: Object.keys(DURATION_UNITS) },
    decimals: { type: "integer", minimum: 0, maximum: MAX_CARD_DECIMALS },
    direction: { enum: [...MEASURE_DIRECTIONS] },
    accumulates: { type: "boolean" },
    value: number,
    series: ref("columnKey"),
    labels: ref("columnKey"),
    records: ref("columnKey"),
    noun: label,
    baselines: {
      type: "array",
      maxItems: CHART_CARD_LIMITS.baselines,
      items: record(["id", "label"], {
        id: ref("id"),
        label,
        value: number,
        series: ref("columnKey"),
      }),
    },
    thresholds: record(["onTrack"], { onTrack: number, atRisk: number }),
    bands: {
      type: "array",
      maxItems: CHART_CARD_LIMITS.bands,
      items: record(["label"], { label, to: number }),
    },
    limit: record(["value"], { value: number, label }),
    normal: record(["low", "high"], { low: number, high: number, label }),
  },
  "What is measured: its value, unit and what it is compared with.",
);

const cardChart = {
  title: "Key-figure card chart",
  type: "object",
  required: ["chart", "title", "form", "data", "measures", "parts"],
  additionalProperties: false,
  properties: {
    chart: common.chart,
    title: common.title,
    form: {
      enum: CHART_FORMS.filter((form) => form.card).map((form) => form.id),
      description: "The key-figure card form.",
    },
    data: ref("data"),
    period: record(
      [],
      {
        label,
        asOf: { type: "string", pattern: AS_OF_PATTERN.source },
        day: { type: "integer", minimum: 0 },
        days: { type: "integer", minimum: 1 },
      },
      "The period the cards speak about, and the position in it.",
    ),
    measures: {
      type: "array",
      minItems: 1,
      maxItems: CHART_CARD_LIMITS.measures,
      items: measure,
    },
    options: {
      type: "object",
      description:
        "The options of the form; which ones exist depends on the form (docs/chart-format.md).",
    },
    text: ref("text"),
    parts: {
      type: "array",
      minItems: 1,
      maxItems: CHART_CARD_LIMITS.cards,
      items: {
        oneOf: [
          record(["id", "kind", "measure"], {
            id: ref("id"),
            kind: { const: "card" },
            measure: ref("id"),
            title: label,
            sentence: words,
            width: { enum: [...CARD_WIDTHS] },
            phone: { enum: [...PHONE_MODES] },
          }),
          part("text", ["text"], {
            text: words,
            phone: { enum: [...PHONE_MODES] },
          }),
        ],
      },
    },
    steps: steps({}),
    design: common.design,
  },
};

const schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Atlas chart",
  description:
    "One chart: its data table, the form it is drawn in, and either an encoding with marks, emphasis and chart parts (a drawn form) or measures and cards (a key-figure card form); the text around it and a walkthrough of steps.",
  oneOf: [drawnChart, cardChart],
  $defs: {
    id: { type: "string", pattern: ID_PATTERN.source },
    columnKey: { type: "string", pattern: COLUMN_KEY_PATTERN.source },
    // Used in more than one place, written once: the MCP answer that carries this schema is bounded.
    data: common.data,
    dataColumns,
    emphasis,
    panels,
    text: common.text,
  },
};

export default Object.freeze(schema);
