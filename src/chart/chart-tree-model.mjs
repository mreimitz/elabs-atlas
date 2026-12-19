/**
 * DG-565: what a driver tree draws. Pure and React free: the sheet (chart-tree-view.tsx) hands
 * this to the chart library's `TreeChart` and decides nothing.
 *
 * - One card per item: its name, the value it stands at in the latest period (its own, else what
 *   its children make, src/spec/chart-tree.mjs), a small line over the periods and the change
 *   from the first period to the latest. A value Atlas worked out is marked `computed`.
 * - The operator stands on the connector to each item: `+`, `−`, `×`, `÷`. The first item under a
 *   parent shows one only when it subtracts or divides; `+` or `×` in front of it says nothing.
 * - `down` draws the top item on top (`tb`), `right` on the left (`lr`).
 * - A number is written in the format of the first period column and the item's own unit, else
 *   that column's unit.
 *
 * Exports
 * - `treeDrawing(chart, { size? })`: the drawing and every text written. How wide its cards are
 *   drawn is the browser's alone (chart-tree-fit.mjs), so the server never loads its layout.
 */
import { treeOfChart } from "../spec/chart-tree.mjs";
import { chartWords, sayChart } from "../spec/chart-language.mjs";
import { decimalsOf, formatChartNumber } from "../spec/chart-values.mjs";

/** The most decimals a worked-out value is written with. */
const MAX_DECIMALS = 2;

const withUnit = (text, unit) => (unit ? `${text} ${unit}` : text);

/** Where a small line's points sit, each `[x, y]` from 0 to 1, or null for a gap. */
function linePoints(values) {
  const known = values.filter((value) => value !== null);
  if (known.length < 2) return [];
  const low = Math.min(...known);
  const high = Math.max(...known);
  return values.map((value, index) =>
    value === null
      ? null
      : [
          index / (values.length - 1),
          high === low ? 0.5 : (value - low) / (high - low),
        ],
  );
}

export function treeDrawing(chart, options = {}) {
  const size = options.size ?? "full";
  const words = chartWords(chart.language);
  const direction = chart.tree?.direction === "right" ? "lr" : "tb";
  const tree = treeOfChart(chart);
  const empty = {
    direction,
    size,
    root: null,
    items: [],
    periods: { from: null, to: null },
    lines: [],
    description: sayChart(words.treeItems, { count: 0 }),
  };
  if (!tree || tree.top < 0 || tree.problems.length > 0) return empty;

  const columns = chart.data.columns;
  const column = (key) => columns.find((item) => item.key === key) ?? null;
  const first = column(tree.periods[0]);
  const periodName = (key) => column(key)?.label ?? key;
  const periods = {
    from: tree.periods.length > 1 ? periodName(tree.periods[0]) : null,
    to: tree.periods.length > 0 ? periodName(tree.periods.at(-1)) : null,
  };

  const items = tree.items.map((item, index) => {
    const values = tree.shown[index] ?? item.values;
    const decimals = Math.min(
      MAX_DECIMALS,
      Math.max(0, ...values.filter((value) => value !== null).map(decimalsOf)),
    );
    const writing = {
      decimals,
      ...(first?.format ? { format: first.format } : {}),
      ...(chart.language ? { language: chart.language } : {}),
    };
    const unit = item.unit ?? first?.unit ?? null;
    const write = (value, signed = false) =>
      withUnit(formatChartNumber(value, writing, { signed }), unit);
    const latest = values.at(-1) ?? null;
    const start = values.length > 1 ? values[0] : null;
    const change = latest !== null && start !== null ? latest - start : null;
    const ownLatest = item.values.at(-1) ?? null;
    return {
      id: `item-${item.row}`,
      row: item.row,
      name: item.name,
      value: latest,
      valueText: latest === null ? "–" : write(latest),
      computed: ownLatest === null && latest !== null,
      change,
      changeText: change === null ? null : write(change, true),
      trend:
        change === null
          ? null
          : change > 0
            ? "up"
            : change < 0
              ? "down"
              : "flat",
      points: linePoints(values),
      operator: null,
      children: item.children.map((child) => `item-${tree.items[child].row}`),
      line: item.name,
    };
  });
  // The operator on the connector into each item.
  for (const item of tree.items)
    for (const [place, child] of item.children.entries()) {
      const { sign, symbol } = tree.items[child].operator;
      items[child].operator = place === 0 && sign > 0 ? null : symbol;
    }

  const node = (index) => {
    const item = items[index];
    return {
      id: item.id,
      name: item.name,
      data: item,
      ...(tree.items[index].children.length > 0
        ? { children: tree.items[index].children.map(node) }
        : {}),
    };
  };

  // Read top down: each item's value and change, and what makes each parent.
  const lines = [];
  const say = (index) => {
    const item = items[index];
    const since =
      item.changeText && periods.from
        ? `, ${sayChart(words.treeSince, { change: item.changeText, from: periods.from })}`
        : "";
    const children = tree.items[index].children;
    const made =
      children.length > 0
        ? ` = ${children
            .map((child, place) => {
              const symbol = items[child].operator;
              return place === 0 && !symbol
                ? items[child].name
                : `${symbol} ${items[child].name}`;
            })
            .join(" ")}`
        : "";
    item.line = `${item.name}${made}: ${item.valueText}${since}`;
    lines.push(item.line);
    for (const child of children) say(child);
  };
  say(tree.top);

  const root = node(tree.top);
  return {
    direction,
    size,
    root,
    items,
    periods,
    lines,
    description: [
      sayChart(words.treeItems, { count: items.length }),
      ...lines,
    ].join(". "),
  };
}
