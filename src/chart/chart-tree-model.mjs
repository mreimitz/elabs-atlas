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
 * - The emphasis sets cards apart (`emphasised`): the rule `largest-driver` the largest driver
 *   (chart-tree.mjs, `largestDriver`), a pick the items it names by `x`. With any card set apart,
 *   `emphasis` is true and the others' small lines are drawn grey. The text alternative names
 *   the largest driver whenever the tree has one.
 * - Part C: `open` lists the items whose children show. Without a step, or at a step without
 *   `state.open`, every branch is open; at a step, the items it opens and every item above
 *   them, and every item above one the step's own emphasis sets apart, so it is in sight
 *   (chart-tree.mjs, `openItems`). The reader opens and closes further from there; `step` says
 *   which step the open branches belong to. Each item carries its `depth` and its `parent`, for
 *   the indented list a phone draws.
 *
 * - Part D: a plain tree (form `tree`) draws the same cards with no operator on any connector,
 *   no largest driver and no sum in its lines: each item says its own value.
 *
 * Exports
 * - `treeDrawing(chart, { size?, step? })`: the drawing and every text written. How wide its cards are
 *   drawn is the browser's alone (chart-tree-fit.mjs), so the server never loads its layout.
 */
import {
  PLAIN_TREE_FORM,
  largestDriver,
  openItems,
  treeOfChart,
} from "../spec/chart-tree.mjs";
import { chartWords, sayChart } from "../spec/chart-language.mjs";
import {
  computeChartValues,
  decimalsOf,
  formatChartNumber,
} from "../spec/chart-values.mjs";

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
  const plain = chart.form === PLAIN_TREE_FORM;
  const counted = plain ? words.treePlainItems : words.treeItems;
  const direction = chart.tree?.direction === "right" ? "lr" : "tb";
  const tree = treeOfChart(chart);
  const stepState =
    chart.steps.find((item) => item.id === options.step)?.state ?? null;
  const step = stepState ? options.step : null;
  const empty = {
    direction,
    size,
    step,
    root: null,
    items: [],
    open: [],
    emphasis: false,
    periods: { from: null, to: null },
    lines: [],
    description: sayChart(counted, { count: 0 }),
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

  // The items the emphasis sets apart, by name (every mark of a tree is one item, at every period).
  const marked = new Set(
    computeChartValues(chart, { step: step ?? undefined }).emphasis.marks.map(
      (mark) => String(mark.x),
    ),
  );
  const byName = new Map(tree.items.map((item, index) => [item.name, index]));
  const depthOf = (index) => {
    let depth = 0;
    for (
      let at = tree.items[index].parent;
      at !== null && depth < tree.items.length;
      at = tree.items[byName.get(at)]?.parent ?? null
    )
      depth += 1;
    return depth;
  };
  const writers = [];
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
    writers.push(write);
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
      emphasised: marked.has(item.name),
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
      depth: depthOf(index),
      parent:
        item.parent === null || !byName.has(item.parent)
          ? null
          : `item-${tree.items[byName.get(item.parent)].row}`,
      children: item.children.map((child) => `item-${tree.items[child].row}`),
      line: item.name,
    };
  });
  // The operator on the connector into each item; a plain tree has none.
  if (!plain)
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
      !plain && children.length > 0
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

  // The largest driver, said once after the count (DG-565): how far it moved the top item.
  const driver = plain ? null : largestDriver(tree);
  const driverLine =
    driver && periods.from
      ? sayChart(words.treeDriver, {
          name: driver.name,
          effect: writers[tree.top](driver.effect, true),
          top: driver.top,
          from: periods.from,
        })
      : null;

  const root = node(tree.top);
  // Part C: the branches open at this step; a step's own emphasis brings what it sets apart in
  // sight, the chart's emphasis does not (the tree as authored is open throughout).
  const open = openItems(
    tree,
    stepState?.open ?? null,
    stepState?.emphasis ? [...marked] : [],
  ).map((index) => items[index].id);
  return {
    direction,
    size,
    step,
    root,
    items,
    open,
    emphasis: items.some((item) => item.emphasised),
    periods,
    lines,
    description: [
      sayChart(counted, { count: items.length }),
      ...(driverLine ? [driverLine] : []),
      ...lines,
    ].join(". "),
  };
}
