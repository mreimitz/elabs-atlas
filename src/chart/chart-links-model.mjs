/**
 * DG-565 part D: what a flow (sankey) and a network draw. Pure and React free: the sheet
 * (chart-links-view.tsx) hands this to the chart library's `SankeyChart` or `NetworkChart` and
 * decides nothing.
 *
 * - The rows are read as links by src/spec/chart-links.mjs (`linksOfChart`): names in the order
 *   they first appear, a pair's rows added up, the rows that cannot be drawn left out (the check
 *   `links-drawn` names them).
 * - A name's value is what flows through it, the larger of what comes in and what goes out; in a
 *   network, the sum of its links' weights (null when no link has one, so the library sizes it
 *   by how many links it has).
 * - A number is written in the format and the unit of the value column.
 * - The text alternative counts the links and the names and reads every link: `A → B: 30` in a
 *   flow, `A – B: 30` in a network.
 *
 * Exports
 * - `linkDrawing(chart, { size? })`: the drawing and every text written.
 */
import { linksOfChart } from "../spec/chart-links.mjs";
import { chartWords, sayChart } from "../spec/chart-language.mjs";
import { decimalsOf, formatChartNumber } from "../spec/chart-values.mjs";

/** The most decimals a value is written with. */
const MAX_DECIMALS = 2;

export function linkDrawing(chart, options = {}) {
  const size = options.size ?? "full";
  const kind = chart.form === "flow" ? "flow" : "network";
  const words = chartWords(chart.language);
  const counted = kind === "flow" ? words.flowLinks : words.networkLinks;
  const read = linksOfChart(chart) ?? { names: [], links: [], skipped: [] };
  const column =
    chart.data.columns.find((item) => item.key === chart.encoding.y?.[0]) ??
    null;
  const amounts = read.links
    .map((link) => link.value)
    .filter((value) => value !== null);
  const writing = {
    decimals: Math.min(MAX_DECIMALS, Math.max(0, ...amounts.map(decimalsOf))),
    ...(column?.format ? { format: column.format } : {}),
    ...(chart.language ? { language: chart.language } : {}),
  };
  const write = (value) => {
    const text = formatChartNumber(value, writing);
    return column?.unit ? `${text} ${column.unit}` : text;
  };

  const index = new Map(read.names.map((name, at) => [name, at]));
  const into = read.names.map(() => 0);
  const out = read.names.map(() => 0);
  const weighted = read.names.map(() => false);
  for (const link of read.links) {
    if (link.value === null) continue;
    out[index.get(link.source)] += link.value;
    into[index.get(link.target)] += link.value;
    weighted[index.get(link.source)] = true;
    weighted[index.get(link.target)] = true;
  }
  const nodes = read.names.map((name, at) => {
    const value =
      kind === "flow"
        ? Math.max(into[at], out[at])
        : weighted[at]
          ? into[at] + out[at]
          : null;
    return {
      id: `name-${at}`,
      name,
      value,
      valueText: value === null ? null : write(value),
    };
  });
  const arrow = kind === "flow" ? "→" : "–";
  const links = read.links.map((link) => {
    const valueText = link.value === null ? null : write(link.value);
    return {
      source: index.get(link.source),
      target: index.get(link.target),
      from: link.source,
      to: link.target,
      value: link.value,
      valueText,
      rows: link.rows,
      line: `${link.source} ${arrow} ${link.target}${valueText === null ? "" : `: ${valueText}`}`,
    };
  });
  const lines = links.map((link) => link.line);
  return {
    kind,
    size,
    nodes,
    links,
    lines,
    description: [
      sayChart(counted, { count: links.length, names: nodes.length }),
      ...lines,
    ].join(". "),
  };
}
