/**
 * DG-592: what a sheet's drawing holds (charts, pictures, shapes) as facts: what it is, where it
 * stands and, for a chart, its type, title and the ranges its series read.
 */
import {
  attributes,
  childElements,
  decode,
  elements,
  first,
  relationId,
  relationPrefixes,
  textOf,
} from "./xml.mjs";
import { ReadError, UNREADABLE } from "./zip.mjs";

const spot = (xml) => {
  const column = first(xml, "col")?.inner;
  const row = first(xml, "row")?.inner;
  return column === undefined || row === undefined
    ? null
    : { row: Number(row), column: Number(column) };
};

/** The paragraphs of rich text. */
const words = (xml) =>
  [...elements(xml, "p")]
    .map(({ inner }) =>
      [...elements(inner, "t")].map((t) => textOf(t.inner)).join(""),
    )
    .join("\n");

/** The formula of one reference (`tx`, `cat`, `val`). */
function reference(xml) {
  const formula = first(xml, "f")?.inner;
  return formula === undefined ? null : decode(formula);
}

function title(xml) {
  const found = first(xml, "title");
  if (!found) return { title: null };
  const text =
    words(found.inner) || textOf(first(found.inner, "v")?.inner ?? "");
  const titleRef = reference(found.inner);
  return { title: text || null, ...(titleRef ? { titleRef } : {}) };
}

/** The first direct child of each name. */
function own(xml) {
  const found = {};
  for (const child of childElements(xml)) found[child.name] ??= child;
  return found;
}

/** A chart part, bare: `{ type, types, title, series, barDirection?, grouping?, axisTitles }`. */
export function readChart(xml, take = () => {}) {
  const chart = first(xml, "chart")?.inner ?? "";
  const plot = first(chart, "plotArea")?.inner ?? "";
  const plotAt = chart.indexOf("<plotArea");
  const head = plotAt < 0 ? chart : chart.slice(0, plotAt);
  // The newer kinds (waterfall, treemap, ...) stand in a part of their own shape.
  const extended = /<chartData\b/.test(xml);
  if (extended || !plot)
    return {
      type: extended ? "extended" : "unknown",
      types: [],
      ...title(head),
      series: [],
      axisTitles: [],
    };
  const types = new Set();
  const found = { series: [] };
  for (const group of childElements(plot)) {
    if (!group.name.endsWith("Chart")) continue;
    const type = group.name.slice(0, -"Chart".length);
    if (!types.has(type)) take("maxObjects");
    types.add(type);
    for (const child of childElements(group.inner)) {
      if (child.name === "barDir") found.barDirection = child.attrs.val;
      if (child.name === "grouping") found.grouping = child.attrs.val;
      if (child.name !== "ser") continue;
      take("maxObjects");
      // Only its own children: error bars and trend lines hold a `val` of their own.
      const series = own(child.inner);
      const name = series.tx?.inner ?? "";
      const sizes = series.bubbleSize;
      found.series.push({
        type,
        name: textOf(first(name, "v")?.inner ?? "") || null,
        nameRef: reference(name),
        categories: reference((series.cat ?? series.xVal)?.inner ?? ""),
        values: reference((series.val ?? series.yVal)?.inner ?? ""),
        ...(sizes ? { sizes: reference(sizes.inner) } : {}),
      });
    }
  }
  const axisTitles = [];
  for (const { inner } of elements(plot, "title")) {
    take("maxObjects");
    const text = words(inner);
    if (text) axisTitles.push(text);
  }
  const list = [...types];
  return {
    type: list.length > 1 ? "combined" : (list[0] ?? "unknown"),
    types: list,
    ...found,
    ...title(head),
    axisTitles,
  };
}

/** Relationship ids of the `<name>` tags of a string. */
function ids(xml, name, prefixes, attribute) {
  const found = [];
  for (const match of xml.matchAll(
    new RegExp(`<${name}\\b([^<>]*?)/?>`, "g"),
  )) {
    const attrs = attributes(match[1]);
    const id =
      relationId(attrs, prefixes, attribute) ??
      (attribute === "embed" ? relationId(attrs, prefixes, "link") : undefined);
    if (id !== undefined) found.push(id);
  }
  return found;
}

/** The objects of an anchor, also inside groups. */
function* objects(xml, prefixes, depth = 0) {
  if (depth > 32) throw new ReadError(UNREADABLE);
  for (const { name, inner } of childElements(xml)) {
    if (name === "grpSp") yield* objects(inner, prefixes, depth + 1);
    else if (name === "AlternateContent") {
      const ways = own(inner);
      const way = ways.Choice ?? ways.Fallback;
      if (way) yield* objects(way.inner, prefixes, depth + 1);
    } else if (["graphicFrame", "pic", "sp", "cxnSp"].includes(name)) {
      const label = first(inner, "cNvPr")?.attrs.name ?? null;
      const charts = ids(inner, "chart", prefixes, "id");
      const [image] = ids(inner, "blip", prefixes, "embed");
      for (const id of charts) yield { kind: "chart", id, name: label };
      if (charts.length) continue;
      if (image) yield { kind: "image", id: image, name: label };
      else yield { kind: "shape", name: label, text: words(inner) };
    }
  }
}

/** The charts, pictures and shapes of a bare drawing part, each with its relationship id. */
export function readDrawing(xml, take = () => {}) {
  const prefixes = relationPrefixes(xml);
  const found = [];
  for (const kind of ["twoCellAnchor", "oneCellAnchor", "absoluteAnchor"])
    for (const { inner } of elements(xml, kind)) {
      const from = spot(first(inner, "from")?.inner ?? "");
      const to = spot(first(inner, "to")?.inner ?? "");
      const anchor = from ? { from, to } : null;
      for (const item of objects(inner, prefixes)) {
        take("maxObjects");
        found.push({ ...item, anchor });
      }
    }
  return found;
}
