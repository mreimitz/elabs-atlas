/**
 * DG-176: the head of a `:::chart` block. A chart body is, optionally, a YAML head above a
 * line that is exactly `---`, then the CSV data (`parseBlockCsv` in document-references.mjs).
 * The head is the chart's design as brand-ui's `ChartSpec` reads it: how it is drawn, never
 * what it shows — the data stays CSV, so a block written before DG-176 (CSV only) keeps
 * working, and an LLM over MCP writes the same text an author's editor writes.
 *
 * The grammar module stays pure (no imports), so this module owns the head's rules. The YAML
 * reader is injected as the research bundle's is: the server's inspection passes `safeYaml`
 * (`safe-yaml.mjs` uses Node's Buffer), the hosted editor passes its mirror `readYamlValue`
 * (`src/managed/document-front-matter.ts`); both are bounded, alias-free reads that return
 * `{ ok, value }` or throw an error whose `code` is `read-budget-exceeded`.
 *
 * Head keys (`CHART_HEAD_KEYS`); everything else is an `unknown-prop` warning and ignored:
 *   recipe       a brand-ui recipe name the editor started from (text; a preset, never a type)
 *   direction    { orientation: vertical|horizontal, stacking: none|stacked|percent|diverging,
 *                  layout: single|multiples }
 *   series       [{ key, label, color (1-12 or "var(--chart-N)"), labels: none|outside|inside }]
 *   legend       { show, position: top|bottom|right, layout: row|list }  (row: one line that
 *                  wraps, at every width; list: one entry per line)
 *   axes         { x: { title }, y: { title, ticks } }
 *   reference    [{ value, label, style: solid|dashed|dotted }]  (value-axis lines)
 *   notes        [{ at: { series, category }, text, offset: [dx, dy], arrow }]
 *   patterns     true draws the series as hatch patterns (brand-ui decoration 10)
 *   hero         the category (first-column value) of a bar chart's one highlighted bar
 *   dek, source, method, description   text lines around the chart
 *   kind         records|steps|ranking|change (what the rows mean, brand-ui ChartSpecKind)
 *   variant, curve, nulls, donut, half, emphasis, sort, group, y2   passed to the spec
 *   facet        { by, columns }  small multiples
 *   annotations, analytics   brand-ui's own lists, passed through as written
 * A `scale` chart (segments as `Segment,From,To,Tone` rows) adds:
 *   markers      [{ at, label, callout }]   thresholds on the axis (label defaults to the value)
 *   bracket      { from, to, label }         a text grouping the markers between from and to
 *   stop         { at, label }               the bar where the scale ends
 *   break        { after }                   the axis is compressed beyond this value
 *   ticks        [{ at, label }]             axis labels (default: the segment bounds)
 *   unit         text after a marker's or tick's number ("%")
 * Every problem is reported once per key with a dialect code; a head that is not a mapping
 * is an `error` `wrong-type` on the head's lines, an unreadable head `yaml-syntax`.
 */
import { splitChartBody } from "./document-references.mjs";

export { splitChartBody };

export const CHART_HEAD_KEYS = Object.freeze([
  "recipe",
  "direction",
  "series",
  "legend",
  "axes",
  "reference",
  "notes",
  "patterns",
  "hero",
  "dek",
  "source",
  "method",
  "description",
  "kind",
  "variant",
  "curve",
  "nulls",
  "donut",
  "half",
  "emphasis",
  "sort",
  "group",
  "y2",
  "facet",
  "annotations",
  "analytics",
  "markers",
  "bracket",
  "stop",
  "break",
  "ticks",
  "unit",
]);
export const SCALE_TONES = Object.freeze([
  "neutral",
  "positive",
  "warning",
  "negative",
]);

export const CHART_DIRECTIONS = Object.freeze({
  orientation: Object.freeze(["vertical", "horizontal"]),
  stacking: Object.freeze(["none", "stacked", "percent", "diverging"]),
  layout: Object.freeze(["single", "multiples"]),
});
export const CHART_SERIES_LABELS = Object.freeze(["none", "outside", "inside"]);
export const CHART_LEGEND_POSITIONS = Object.freeze(["top", "bottom", "right"]);
export const CHART_LEGEND_LAYOUTS = Object.freeze(["row", "list"]);
export const CHART_LINE_STYLES = Object.freeze(["solid", "dashed", "dotted"]);
export const CHART_KINDS = Object.freeze([
  "records",
  "steps",
  "ranking",
  "change",
]);
export const CHART_COLOR_TOKENS = 12;

const COLOR_TOKEN = /^var\(--chart-([1-9]|1[0-2])\)$/;

/** A chart colour as the head writes it: a token number 1-12 or `var(--chart-N)`; null otherwise. */
export function chartColorToken(value) {
  if (typeof value === "number" && Number.isInteger(value))
    return value >= 1 && value <= CHART_COLOR_TOKENS
      ? `var(--chart-${value})`
      : null;
  if (typeof value === "string") {
    if (COLOR_TOKEN.test(value)) return value;
    if (/^([1-9]|1[0-2])$/.test(value)) return `var(--chart-${value})`;
  }
  return null;
}

const isMapping = (v) =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Reads a head's YAML with the caller's bounded reader and checks its shape. Returns `{ head, problems }`: `head` is the
 * mapping as read (null when unreadable or not a mapping), `problems` are
 * `{ code, severity, message }` (the caller places them on the head's range).
 */
export function parseChartHead(yaml, { readYaml } = {}) {
  if (typeof readYaml !== "function")
    throw new TypeError("readYaml must be a function.");
  const problems = [];
  const problem = (code, severity, message) =>
    problems.push({ code, severity, message });
  if (yaml === null || yaml.trim() === "") return { head: {}, problems };
  let read;
  try {
    read = readYaml(yaml);
  } catch (error) {
    if (error?.code !== "read-budget-exceeded") throw error;
    read = { ok: false };
  }
  if (!read.ok) {
    problem("yaml-syntax", "error", "The chart's design is not readable YAML.");
    return { head: null, problems };
  }
  const value = read.value;
  if (value === null || value === undefined) return { head: {}, problems };
  if (!isMapping(value)) {
    problem(
      "wrong-type",
      "error",
      "The chart's design, above the --- line, is a YAML mapping of settings.",
    );
    return { head: null, problems };
  }
  for (const key of Object.keys(value))
    if (!CHART_HEAD_KEYS.includes(key))
      problem(
        "unknown-prop",
        "warning",
        `The chart's design has no setting named "${key}"; it is ignored.`,
      );
  const enumCheck = (key, got, allowed, label) => {
    if (got !== undefined && !allowed.includes(got))
      problem(
        "not-in-enum",
        "warning",
        `${label} is one of ${allowed.join(", ")}; "${got}" is ignored.`,
      );
  };
  const direction = value.direction;
  if (direction !== undefined) {
    if (!isMapping(direction))
      problem(
        "wrong-type",
        "warning",
        "direction is a mapping of orientation, stacking and layout.",
      );
    else {
      enumCheck(
        "orientation",
        direction.orientation,
        CHART_DIRECTIONS.orientation,
        "direction.orientation",
      );
      enumCheck(
        "stacking",
        direction.stacking,
        CHART_DIRECTIONS.stacking,
        "direction.stacking",
      );
      enumCheck(
        "layout",
        direction.layout,
        CHART_DIRECTIONS.layout,
        "direction.layout",
      );
    }
  }
  if (value.series !== undefined) {
    if (!Array.isArray(value.series))
      problem(
        "wrong-type",
        "warning",
        "series is a list of { key, label, color, labels }.",
      );
    else
      for (const entry of value.series) {
        if (
          !isMapping(entry) ||
          typeof entry.key !== "string" ||
          entry.key === ""
        ) {
          problem(
            "wrong-type",
            "warning",
            "Every series names its data column with key.",
          );
          break;
        }
        if (entry.color !== undefined && chartColorToken(entry.color) === null)
          problem(
            "not-in-enum",
            "warning",
            `A series colour is a chart token 1-${CHART_COLOR_TOKENS}; "${entry.color}" is ignored.`,
          );
        enumCheck("labels", entry.labels, CHART_SERIES_LABELS, "series.labels");
      }
  }
  if (value.legend !== undefined) {
    if (!isMapping(value.legend))
      problem(
        "wrong-type",
        "warning",
        "legend is a mapping of show, position and layout.",
      );
    else {
      if (
        value.legend.show !== undefined &&
        typeof value.legend.show !== "boolean"
      )
        problem("wrong-type", "warning", "legend.show is true or false.");
      enumCheck(
        "position",
        value.legend.position,
        CHART_LEGEND_POSITIONS,
        "legend.position",
      );
      enumCheck(
        "layout",
        value.legend.layout,
        CHART_LEGEND_LAYOUTS,
        "legend.layout",
      );
    }
  }
  if (value.reference !== undefined) {
    const list = Array.isArray(value.reference)
      ? value.reference
      : [value.reference];
    for (const line of list) {
      if (!isMapping(line) || typeof line.value !== "number") {
        problem(
          "wrong-type",
          "warning",
          "A reference line is { value, label, style }, value a number.",
        );
        break;
      }
      enumCheck("style", line.style, CHART_LINE_STYLES, "reference.style");
    }
  }
  if (value.notes !== undefined) {
    if (!Array.isArray(value.notes))
      problem(
        "wrong-type",
        "warning",
        "notes is a list of { at, text, offset }.",
      );
    else
      for (const note of value.notes)
        if (
          !isMapping(note) ||
          typeof note.text !== "string" ||
          !isMapping(note.at) ||
          !["string", "number"].includes(typeof note.at.category)
        ) {
          problem(
            "wrong-type",
            "warning",
            "A note has text and at: { series, category } naming the point it is about.",
          );
          break;
        }
  }
  enumCheck("kind", value.kind, CHART_KINDS, "kind");
  const atList = (key, label) => {
    if (value[key] === undefined) return;
    if (!Array.isArray(value[key])) {
      problem("wrong-type", "warning", `${key} is a list of { at, label }.`);
      return;
    }
    for (const entry of value[key])
      if (!isMapping(entry) || typeof entry.at !== "number") {
        problem(
          "wrong-type",
          "warning",
          `${label} has at, a number on the axis.`,
        );
        break;
      }
  };
  atList("markers", "A marker");
  atList("ticks", "A tick");
  if (
    value.bracket !== undefined &&
    (!isMapping(value.bracket) ||
      typeof value.bracket.from !== "number" ||
      typeof value.bracket.to !== "number")
  )
    problem(
      "wrong-type",
      "warning",
      "bracket is { from, to, label }, from and to numbers.",
    );
  if (
    value.stop !== undefined &&
    (!isMapping(value.stop) || typeof value.stop.at !== "number")
  )
    problem("wrong-type", "warning", "stop is { at, label }, at a number.");
  if (
    value.break !== undefined &&
    (!isMapping(value.break) || typeof value.break.after !== "number")
  )
    problem(
      "wrong-type",
      "warning",
      "break is { after }, a number on the axis.",
    );
  if (
    value.facet !== undefined &&
    (!isMapping(value.facet) || typeof value.facet.by !== "string")
  )
    problem("wrong-type", "warning", "facet is { by: <column>, columns }.");
  return { head: value, problems };
}

/**
 * The diagnostics of every chart head in a parsed body (`parseDocumentBody`), each placed on
 * the head's lines. Shaped like the grammar's diagnostics, so the inspection appends them.
 */
export function chartHeadDiagnostics(text, parsed, { readYaml } = {}) {
  const out = [];
  for (const d of parsed?.directives ?? []) {
    if (d.name !== "chart" || !d.container || !d.bodyRange) continue;
    const body = text.slice(d.bodyRange[0], d.bodyRange[1]);
    const split = splitChartBody(body);
    if (split.head === null) continue;
    const { problems } = parseChartHead(split.head, { readYaml });
    const range = [
      d.bodyRange[0] + split.headRange[0],
      d.bodyRange[0] + Math.max(split.headRange[1], 1),
    ];
    const seen = new Set();
    for (const p of problems) {
      const key = `${p.code}:${p.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        stage: "dialect",
        code: p.code,
        severity: p.severity,
        path: "",
        message: p.message,
        range,
      });
    }
  }
  return out;
}
