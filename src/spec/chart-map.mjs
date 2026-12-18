/**
 * DG-566: the map of a chart of form `filled-map`: regions coloured by a value. Pure and React
 * free, like chart-source.mjs, which reaches the checks, the defaults and the writer here through
 * `checkChart`, `normalizeChart` and `chartSource`. What a map draws from a normalized chart is
 * src/chart/chart-map-model.mjs; the borders it draws on are src/geography/.
 *
 * The data names the regions: `encoding.x` is the region column (a code or a name, matched to
 * the layer's regions), `encoding.y` the value that colours each region. A note anchors at a
 * region with `at: { x: <region> }`; an emphasis pick of `x` sets regions apart.
 *
 * The shape (`map` on a chart of form filled-map; every key not listed is refused, every key is
 * optional):
 *
 *   map:
 *     layer: world | <ISO 3166-1 alpha-3 code>  # the countries of the world (default), or the
 *                                               # first-level regions of one country
 *     edition: 1                  # the border edition the map is drawn on; default the newest
 *     scale: steps | continuous   # default steps
 *     steps: 2-7                  # classes of a stepped scale, default 5
 *     breaks: [<number>, …]       # or the stepped scale's own bounds, ascending, 1 to 6
 *     symbols: <number column>    # a circle on each region sized by that column
 *     labels: auto | off          # region names where they fit (default auto)
 *     inset: off | locator        # a small locator map of where the layer lies (default off)
 *     fit: data | all             # frame the regions that have data (default), or the layer
 *
 * Exports
 * - `MAP_FORM`, `MAP_EDITION`, `MAP_BORDERS_SHIPPED`, `MAP_LATER`, `MAP_SCALES`, `MAP_LABELS`, `MAP_INSETS`, `MAP_FITS`,
 *   `MAP_LIMITS`, `MAP_LAYER_PATTERN`, `MAP_FIELDS`.
 * - `checkMap(report, map, segments, context, tools)` the diagnostics of `map`.
 * - `normalMap(map)` the map with its defaults; `plainMap(map)` as written back.
 * - `keptMap(map, columns)` a normalized map without a symbol column the data no longer holds.
 */

/** The form that draws a map. */
export const MAP_FORM = "filled-map";
/**
 * The border edition a new map is drawn on: `assets/map-boundaries/v<edition>` (src/geography/
 * map-boundaries.mjs). A later edition is added beside it; a map keeps the edition it names.
 */
export const MAP_EDITION = 1;
/**
 * Whether Atlas serves border layers yet. Until it does, a filled map is a valid chart but draws
 * no regions, the Create window leaves the form out, and MCP's `contract` lists it as coming,
 * with `MAP_LATER` as the reason (owner condition for DG-566 landing A: MCP stays level with the
 * screen). The landing that ships the layers turns it on.
 */
export const MAP_BORDERS_SHIPPED = false;
export const MAP_LATER = "draws once border layers ship";
export const MAP_SCALES = Object.freeze(["steps", "continuous"]);
export const MAP_LABELS = Object.freeze(["auto", "off"]);
export const MAP_INSETS = Object.freeze(["off", "locator"]);
export const MAP_FITS = Object.freeze(["data", "all"]);
/** Classes of a stepped scale, and the bounds a source may write for one. */
export const MAP_LIMITS = Object.freeze({
  minSteps: 2,
  maxSteps: 7,
  defaultSteps: 5,
  maxBreaks: 6,
});
/** `world` or a country's ISO 3166-1 alpha-3 code: the files the boundary server answers. */
export const MAP_LAYER_PATTERN = /^(world|[A-Z]{3})$/;
export const MAP_FIELDS = Object.freeze([
  "layer",
  "edition",
  "scale",
  "steps",
  "breaks",
  "symbols",
  "labels",
  "inset",
  "fit",
]);

const isMissing = (value) => value === undefined || value === null;

/**
 * `context`: `{ table, form }`, the data as checkData read it (null when unsound) and the form as
 * written. `tools` are chart-source.mjs's checks, shared so the messages agree.
 */
export function checkMap(report, value, segments, context, tools) {
  const { checkRecord, checkKeys, checkEnum, checkFinite, checkList } = tools;
  if (context.form !== MAP_FORM) {
    report.add(
      "unknown-prop",
      segments,
      `\`map\` belongs to the form \`${MAP_FORM}\`; this chart is drawn as ${tools.describe(context.form)}.`,
    );
    return;
  }
  if (!checkRecord(report, value, segments, "`map`")) return;
  checkKeys(report, value, segments, MAP_FIELDS);
  const at = (field) => [...segments, field];
  if (
    !isMissing(value.layer) &&
    (typeof value.layer !== "string" || !MAP_LAYER_PATTERN.test(value.layer))
  )
    report.add(
      typeof value.layer === "string" ? "not-in-enum" : "wrong-type",
      at("layer"),
      `${tools.describe(value.layer)} is no map layer. Use \`world\` or a country's three-letter code (ISO 3166-1 alpha-3), such as \`DEU\`.`,
    );
  if (
    !isMissing(value.edition) &&
    !(
      Number.isInteger(value.edition) &&
      value.edition >= 1 &&
      value.edition <= MAP_EDITION
    )
  )
    report.add(
      typeof value.edition === "number" ? "out-of-range" : "wrong-type",
      at("edition"),
      `The border edition is a whole number from 1 to ${MAP_EDITION}; found ${tools.describe(value.edition)}.`,
    );
  for (const [field, choices] of [
    ["scale", MAP_SCALES],
    ["labels", MAP_LABELS],
    ["inset", MAP_INSETS],
    ["fit", MAP_FITS],
  ])
    if (!isMissing(value[field]))
      checkEnum(report, value[field], at(field), choices);
  const continuous = value.scale === "continuous";
  for (const field of ["steps", "breaks"])
    if (continuous && !isMissing(value[field]))
      report.add(
        "bad-encoding",
        at(field),
        `\`${field}\` belongs to a stepped scale; a continuous scale shades every value.`,
      );
  if (
    !isMissing(value.steps) &&
    Array.isArray(value.breaks) &&
    value.steps !== value.breaks.length + 1
  )
    report.add(
      "bad-encoding",
      at("steps"),
      "`breaks` sets the steps already: one more step than bounds. Leave out `steps`.",
    );
  if (
    !isMissing(value.steps) &&
    !(
      Number.isInteger(value.steps) &&
      value.steps >= MAP_LIMITS.minSteps &&
      value.steps <= MAP_LIMITS.maxSteps
    )
  )
    report.add(
      typeof value.steps === "number" ? "out-of-range" : "wrong-type",
      at("steps"),
      `A stepped scale has ${MAP_LIMITS.minSteps} to ${MAP_LIMITS.maxSteps} steps; found ${tools.describe(value.steps)}.`,
    );
  if (
    !isMissing(value.breaks) &&
    checkList(report, value.breaks, at("breaks"), "`breaks`")
  ) {
    const count = value.breaks.length;
    if (count < 1 || count > MAP_LIMITS.maxBreaks)
      report.add(
        "out-of-range",
        at("breaks"),
        `\`breaks\` lists 1 to ${MAP_LIMITS.maxBreaks} bounds; found ${count}.`,
      );
    let previous = -Infinity;
    for (const [index, bound] of value.breaks.entries()) {
      if (!checkFinite(report, bound, [...at("breaks"), index])) continue;
      if (bound <= previous)
        report.add(
          "out-of-range",
          [...at("breaks"), index],
          "The bounds of `breaks` rise from first to last.",
        );
      previous = bound;
    }
  }
  if (!isMissing(value.symbols))
    tools.checkColumn(
      report,
      context.table,
      value.symbols,
      at("symbols"),
      ["number"],
      "`symbols`",
    );
}

/** The map with its defaults (the defaults alone for a chart whose source has no `map`). */
export function normalMap(map = {}) {
  const continuous = map.scale === "continuous";
  return {
    layer: map.layer ?? "world",
    edition: map.edition ?? MAP_EDITION,
    scale: continuous ? "continuous" : "steps",
    steps: continuous
      ? null
      : Array.isArray(map.breaks)
        ? map.breaks.length + 1
        : (map.steps ?? MAP_LIMITS.defaultSteps),
    breaks: !continuous && Array.isArray(map.breaks) ? [...map.breaks] : null,
    symbols: map.symbols ?? null,
    labels: map.labels ?? "auto",
    inset: map.inset ?? "off",
    fit: map.fit ?? "data",
  };
}

/**
 * A normalized map as the source writes it: no setting left at its default. The edition is
 * always written, so a map keeps the borders it was made on when a newer edition ships.
 */
export function plainMap(map) {
  const out = {};
  if (map.layer !== "world") out.layer = map.layer;
  out.edition = map.edition;
  if (map.scale === "continuous") out.scale = "continuous";
  else if (map.breaks) out.breaks = [...map.breaks];
  else if (map.steps !== MAP_LIMITS.defaultSteps) out.steps = map.steps;
  if (map.symbols !== null) out.symbols = map.symbols;
  if (map.labels !== "auto") out.labels = map.labels;
  if (map.inset !== "off") out.inset = map.inset;
  if (map.fit !== "data") out.fit = map.fit;
  return out;
}

/** A normalized map without a symbol column that is gone or holds no numbers. */
export function keptMap(map, columns) {
  return map.symbols !== null && columns.get(map.symbols)?.type !== "number"
    ? { ...map, symbols: null }
    : map;
}
