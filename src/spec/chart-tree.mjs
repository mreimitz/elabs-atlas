/**
 * DG-565: the tree of a chart of form `driver-tree`: one number broken down into the numbers that
 * make it. Pure and React free, like chart-source.mjs, which reaches the checks, the defaults and
 * the writer here through `checkChart`, `normalizeChart` and `chartSource`. What a tree draws from
 * a normalized chart is src/chart/chart-tree-model.mjs.
 *
 * The data holds the tree one row per item (RS-42, "Driver tree round"): `encoding.x` is the item
 * column (a text column, every name once), `encoding.y` the period columns in order, the first the
 * start and the last the latest. The tree names the other columns:
 *
 *   tree:
 *     parent: <text column>     # required: the item each row adds to; empty on the top item
 *     operator: <text column>   # how an item adds to its parent: + − × ÷ (also - * x /);
 *                               # empty: + among items that add, × among items that multiply
 *     unit: <text column>       # each item's own unit, such as € or %
 *     direction: down | right   # the top item on top (default) or on the left
 *
 * How a parent is worked out: its children either all add (`+`, `−`) or all multiply (`×`, `÷`);
 * an empty operator takes its siblings' kind, so the first item of a sum or a product needs none. A parent's empty cell is computed from its
 * children; a parent with its own value keeps it, and the check `tree-adds-up` (chart-checks.mjs)
 * says when its children make another number. An empty value of a child leaves the computed
 * parent empty for that period: a gap is never read as zero.
 *
 * A source is refused (`bad-tree`, naming the row) when a parent names no item, the items run in
 * a loop, there is more than one top item or none, a name is empty or used twice, an operator is
 * unknown, one parent's children mix adding and multiplying, or the tree holds more than
 * `TREE_LIMITS.items` items.
 *
 * Part D: the plain tree (`PLAIN_TREE_FORM`, form `tree`) reads the same rows without operators:
 * every item shows its own value, no parent is worked out, and nothing is checked to add up.
 *
 * Exports
 * - `TREE_FORM`, `PLAIN_TREE_FORM`, `TREE_FORMS`, `isTreeForm(form)`, `TREE_DIRECTIONS`,
 *   `TREE_FIELDS`, `TREE_LIMITS`, `TREE_OPERATORS`.
 * - `operatorOf(text)` the operator a cell writes: `{ sign, kind, symbol }`, or null when unknown.
 * - `readTree(rows, at)` the tree of data rows (`at`: the column indexes): `{ items, top, problems }`.
 * - `treeOfChart(chart)` the tree of a normalized chart, with every parent's computed values.
 * - `treeMismatches(tree)` the parents whose own values their children do not make.
 * - `largestDriver(tree)` the leaf whose own change moves the top item most (part B).
 * - `checkTree(report, tree, segments, context, tools)` the diagnostics of `tree`.
 * - `checkTreeOpen(report, open, segments, context, tools)` the diagnostics of a step's
 *   `state.open` (part C): a list of item names, on the driver tree only.
 * - `openItems(tree, names, shown)` the items whose children a step shows (part C).
 * - `normalTree(tree)` the tree with its defaults; `plainTree(tree)` as written back;
 *   `keptTree(tree, columns)` without an optional column the data no longer holds.
 */

/** The form that draws a tree. */
export const TREE_FORM = "driver-tree";
/**
 * Part D: the plain tree, the same rows without arithmetic: each item stands under its parent with
 * its own value, nothing is worked out and nothing has to add up. It takes `parent`, `unit` and
 * `direction`; an `operator` belongs to the driver tree.
 */
export const PLAIN_TREE_FORM = "tree";
/** The forms whose rows make a tree (`tree.parent`). */
export const TREE_FORMS = Object.freeze([TREE_FORM, PLAIN_TREE_FORM]);
/** Whether form `form` reads its rows as a tree. */
export const isTreeForm = (form) => TREE_FORMS.includes(form);
export const TREE_DIRECTIONS = Object.freeze(["down", "right"]);
export const TREE_FIELDS = Object.freeze([
  "parent",
  "operator",
  "unit",
  "direction",
]);
export const TREE_LIMITS = Object.freeze({
  /** Items a reader can follow as one tree (RS-42, "Driver tree round"). */
  items: 60,
  /** How far a parent's own value may lie from what its children make: of the larger, 0.5 %. */
  tolerance: 0.005,
});

/**
 * The operators a cell may write. `sign` is +1 or −1 (`−` subtracts, `÷` divides), `kind` says
 * whether the item adds or multiplies, `symbol` is how the drawing writes it. An empty cell takes
 * the kind of its siblings: `+` among items that add, `×` among items that multiply (`readTree`).
 */
export const TREE_OPERATORS = Object.freeze({
  "": Object.freeze({ sign: 1, kind: null, symbol: null }),
  "+": Object.freeze({ sign: 1, kind: "add", symbol: "+" }),
  "-": Object.freeze({ sign: -1, kind: "add", symbol: "−" }),
  "−": Object.freeze({ sign: -1, kind: "add", symbol: "−" }),
  "×": Object.freeze({ sign: 1, kind: "multiply", symbol: "×" }),
  "*": Object.freeze({ sign: 1, kind: "multiply", symbol: "×" }),
  x: Object.freeze({ sign: 1, kind: "multiply", symbol: "×" }),
  "÷": Object.freeze({ sign: -1, kind: "multiply", symbol: "÷" }),
  "/": Object.freeze({ sign: -1, kind: "multiply", symbol: "÷" }),
});

const isMissing = (value) => value === undefined || value === null;
const finite = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const quote = (text) => `“${text}”`;

/** The operator a cell writes, or null when it is no operator. Spaces around it do not count. */
export function operatorOf(text) {
  if (isMissing(text)) return TREE_OPERATORS[""];
  if (typeof text !== "string") return null;
  return TREE_OPERATORS[text.trim()] ?? null;
}

/**
 * The tree of data rows. `at` holds the column indexes: `x` (the item), `parent`, `operator`
 * (-1: none), `unit` (-1: none) and `values` (the period columns, in order).
 *
 * Answers `{ items, top, problems }`: `items` one per row in row order, each `{ row, name, parent,
 * operator, unit, values, children }` (`children` the indexes into `items`, in row order); `top`
 * the index of the top item, or -1; `problems` each `{ row, message }`, in row order. With a
 * problem the tree is not drawn.
 */
export function readTree(rows, at) {
  const problems = [];
  const items = [];
  const byName = new Map();
  for (const [row, cells] of rows.entries()) {
    const raw = cells[at.x];
    const name = typeof raw === "string" ? raw.trim() : "";
    const parentRaw = at.parent < 0 ? "" : cells[at.parent];
    const parent = typeof parentRaw === "string" ? parentRaw.trim() : "";
    const written = at.operator < 0 ? "" : cells[at.operator];
    const operator = operatorOf(written);
    const unitRaw = at.unit < 0 ? null : cells[at.unit];
    const unit =
      typeof unitRaw === "string" && unitRaw.trim() !== ""
        ? unitRaw.trim()
        : null;
    const item = {
      row,
      name,
      parent: parent === "" ? null : parent,
      operator: operator ?? TREE_OPERATORS[""],
      unit,
      values: at.values.map((index) => finite(cells[index])),
      children: [],
    };
    items.push(item);
    if (name === "") {
      problems.push({ row, message: "Every item of a tree has a name." });
      continue;
    }
    if (byName.has(name))
      problems.push({
        row,
        message: `The item ${quote(name)} is named twice; give every item of the tree its own name.`,
      });
    else byName.set(name, items.length - 1);
    if (operator === null)
      problems.push({
        row,
        message: `${quote(String(written).trim())} is no operator; write +, −, × or ÷ (or -, *, /).`,
      });
  }
  if (items.length > TREE_LIMITS.items)
    problems.push({
      row: TREE_LIMITS.items,
      message: `A tree holds at most ${TREE_LIMITS.items} items, so a reader can follow it; this one has ${items.length}. Group the smaller drivers into one item.`,
    });

  const tops = [];
  for (const [index, item] of items.entries()) {
    if (item.name === "") continue;
    if (item.parent === null) {
      tops.push(index);
      continue;
    }
    const parent = byName.get(item.parent);
    if (parent === undefined)
      problems.push({
        row: item.row,
        message: `${quote(item.name)} sits under ${quote(item.parent)}, which is no item of the tree.`,
      });
    else if (parent === index)
      problems.push({
        row: item.row,
        message: `${quote(item.name)} names itself as its parent.`,
      });
    else items[parent].children.push(index);
  }
  if (tops.length > 1)
    for (const index of tops.slice(1))
      problems.push({
        row: items[index].row,
        message: `${quote(items[index].name)} has no parent, and neither has ${quote(items[tops[0]].name)}: a tree has one top item, so name the item it sits under.`,
      });

  // Every item reached from a top item; the rest run in a loop.
  const reached = new Set();
  {
    const stack = [...tops];
    while (stack.length > 0) {
      const index = stack.pop();
      if (reached.has(index)) continue;
      reached.add(index);
      stack.push(...items[index].children);
    }
  }
  const named = new Set(problems.map((problem) => problem.row));
  for (const [index, item] of items.entries())
    if (
      item.name !== "" &&
      !reached.has(index) &&
      !tops.includes(index) &&
      !named.has(item.row) &&
      byName.get(item.name) === index &&
      byName.has(item.parent)
    )
      problems.push({
        row: item.row,
        message:
          tops.length === 0
            ? `${quote(item.name)} is part of a loop and the tree has no top item: leave the parent of the top item empty.`
            : `${quote(item.name)} is part of a loop: its parents lead back to it, never to ${quote(items[tops[0]].name)}.`,
      });
  if (tops.length === 0 && items.length > 0 && problems.length === 0)
    problems.push({
      row: 0,
      message: "A tree has one top item: leave its parent empty.",
    });

  for (const item of items) {
    const kinds = new Set(
      item.children
        .map((child) => items[child].operator.kind)
        .filter((kind) => kind !== null),
    );
    // An empty operator takes its siblings' kind; under items that all leave it empty, they add.
    const kind = [...kinds][0] ?? "add";
    for (const child of item.children)
      if (items[child].operator.kind === null)
        items[child].operator =
          kind === "add" ? TREE_OPERATORS["+"] : TREE_OPERATORS["*"];
    if (kinds.size > 1)
      problems.push({
        row: item.row,
        message: `The items under ${quote(item.name)} both add and multiply. Use one kind under one item, and add an item between for the other.`,
      });
  }
  problems.sort((a, b) => a.row - b.row);
  return { items, top: tops.length > 0 ? tops[0] : -1, problems };
}

/** What the children of an item make in period `period`, or null when one of them is empty. */
function combine(items, item, period, valueOf) {
  const kind = items[item.children[0]].operator.kind;
  let total = kind === "add" ? 0 : 1;
  for (const index of item.children) {
    const value = valueOf(index, period);
    if (value === null) return null;
    const { sign } = items[index].operator;
    if (kind === "add") total += sign * value;
    else if (sign > 0) total *= value;
    else if (value === 0) return null;
    else total /= value;
  }
  return Number.isFinite(total) ? total : null;
}

/**
 * Every item's values with its parents worked out: `computed[i][p]` what the children of item `i`
 * make in period `p` (null for a leaf), `shown[i][p]` the value the item stands at (its own, else
 * the computed one). A parent with its own value passes that value on.
 */
function workOut(tree) {
  const { items } = tree;
  const computed = items.map(() => null);
  const shown = items.map((item) => [...item.values]);
  const done = new Set();
  const visit = (index) => {
    if (done.has(index)) return;
    done.add(index);
    const item = items[index];
    if (item.children.length === 0) return;
    for (const child of item.children) visit(child);
    computed[index] = item.values.map((_, period) =>
      combine(items, item, period, (child, at) => shown[child][at]),
    );
    shown[index] = item.values.map((own, period) =>
      own === null ? computed[index][period] : own,
    );
  };
  if (tree.top >= 0) visit(tree.top);
  return { computed, shown };
}

/**
 * The largest driver of a tree (RS-42, "Driver tree round"): the leaf whose own change from the
 * first period to the last, with every other leaf held at its first value, moves the top item
 * most. Worked out one leaf at a time from the leaves alone; a parent's own value plays no part,
 * so the answer never depends on totals typed by hand. `effect` is how far that change moves the
 * top item, signed (the top item's unit); `from` and `to` are the leaf's own first and last value.
 *
 * Answers `{ index, name, effect, from, to, top }` (`top` the top item's name), or null when the
 * tree has a problem, fewer than two periods, a leaf the top item needs left empty in the first
 * period, or no leaf that moves it. On a tie the first leaf in row order wins.
 */
export function largestDriver(tree) {
  if (!tree || tree.problems.length > 0 || tree.top < 0) return null;
  const { items } = tree;
  const last = (tree.periods?.length ?? items[tree.top].values.length) - 1;
  if (last < 1) return null;
  const leaves = items.flatMap((item, index) =>
    item.children.length === 0 ? [index] : [],
  );
  // The top item made from the leaves at `at(leaf)`: null when a leaf it needs is empty.
  const topWith = (at) => {
    const value = (index) => {
      const item = items[index];
      if (item.children.length === 0) return at(index);
      return combine(items, item, 0, (child) => value(child));
    };
    return value(tree.top);
  };
  const first = (index) => items[index].values[0];
  const base = topWith(first);
  if (base === null) return null;
  let found = null;
  for (const leaf of leaves) {
    const from = items[leaf].values[0];
    const to = items[leaf].values[last];
    if (from === null || to === null) continue;
    const moved = topWith((index) => (index === leaf ? to : first(index)));
    if (moved === null) continue;
    const effect = moved - base;
    if (effect === 0) continue;
    if (found === null || Math.abs(effect) > Math.abs(found.effect))
      found = { index: leaf, name: items[leaf].name, effect, from, to };
  }
  return found && { ...found, top: items[tree.top].name };
}

const columnAt = (chart, key) =>
  isMissing(key)
    ? -1
    : chart.data.columns.findIndex((column) => column.key === key);

/**
 * The tree of a normalized chart: `readTree`'s answer with `computed` and `shown` (`workOut`) and
 * `periods`, the keys of the period columns. Null when the chart has no tree. A plain tree (part
 * D) reads no operator and works nothing out: `shown` is each item's own values.
 */
export function treeOfChart(chart) {
  const tree = chart.tree;
  if (!tree) return null;
  const plain = chart.form === PLAIN_TREE_FORM;
  const at = {
    x: columnAt(chart, chart.encoding.x),
    parent: columnAt(chart, tree.parent),
    operator: plain ? -1 : columnAt(chart, tree.operator),
    unit: columnAt(chart, tree.unit),
    values: chart.encoding.y
      .map((key) => columnAt(chart, key))
      .filter((index) => index >= 0),
  };
  if (at.x < 0 || at.parent < 0) return null;
  const read = readTree(chart.data.rows, at);
  // Part D: a plain tree shows every item's own values and works nothing out.
  const worked =
    read.problems.length > 0 || plain
      ? {
          computed: read.items.map(() => null),
          shown: plain ? read.items.map((item) => [...item.values]) : [],
        }
      : workOut(read);
  return {
    ...read,
    ...worked,
    periods: chart.encoding.y.filter((key) => columnAt(chart, key) >= 0),
  };
}

/**
 * The parents whose own value lies off what their children make by more than the tolerance:
 * `{ item, row, name, period, own, made }`, in row order then period order.
 */
export function treeMismatches(tree) {
  if (!tree || tree.problems.length > 0) return [];
  const found = [];
  for (const [index, item] of tree.items.entries()) {
    const made = tree.computed[index];
    if (!made) continue;
    for (const [period, own] of item.values.entries()) {
      const worked = made[period];
      if (own === null || worked === null) continue;
      const larger = Math.max(Math.abs(own), Math.abs(worked));
      if (Math.abs(own - worked) > TREE_LIMITS.tolerance * larger)
        found.push({
          item: index,
          row: item.row,
          name: item.name,
          period: tree.periods[period],
          own,
          made: worked,
        });
    }
  }
  return found;
}

/**
 * `context`: `{ table, form, encoding }`, the data as checkData read it (null when unsound), the
 * form and the encoding as written. `tools` are chart-source.mjs's checks, shared so the messages
 * agree.
 */
export function checkTree(report, value, segments, context, tools) {
  if (!isTreeForm(context.form)) {
    if (!isMissing(value))
      report.add(
        "unknown-prop",
        segments,
        `\`tree\` belongs to the forms \`${TREE_FORM}\` and \`${PLAIN_TREE_FORM}\`; this chart is drawn as ${tools.describe(context.form)}.`,
      );
    return;
  }
  const plain = context.form === PLAIN_TREE_FORM;
  const kind = plain ? "A tree" : "A driver tree";
  if (isMissing(value)) {
    report.add(
      "missing-prop",
      segments,
      `${kind} names the column of each item's parent in \`tree: { parent: <column> }\`.`,
    );
    return;
  }
  if (!tools.checkRecord(report, value, segments, "`tree`")) return;
  tools.checkKeys(report, value, segments, TREE_FIELDS);
  if (plain && !isMissing(value.operator))
    report.add(
      "unknown-prop",
      [...segments, "operator"],
      `A plain tree works nothing out, so it has no \`operator\`; the form \`${TREE_FORM}\` has one.`,
    );
  if (!tools.requireKeys(report, value, segments, ["parent"])) return;
  const at = (field) => [...segments, field];
  let sound = true;
  for (const field of ["parent", "operator", "unit"])
    if (
      !isMissing(value[field]) &&
      !tools.checkColumn(
        report,
        context.table,
        value[field],
        at(field),
        ["text"],
        `\`${field}\``,
      )
    )
      sound = false;
  if (!isMissing(value.direction))
    tools.checkEnum(report, value.direction, at("direction"), TREE_DIRECTIONS);
  const encoding = context.encoding;
  const table = context.table;
  if (!table || !sound || !encoding || typeof encoding.x !== "string") return;
  const x = table.columns.get(encoding.x);
  if (!x) return;
  if (x.type !== "text") {
    report.add(
      "bad-column-type",
      ["encoding", "x"],
      `${kind} names its items in a text column; \`${encoding.x}\` is a ${x.type} column.`,
    );
    return;
  }
  if (!isMissing(encoding.series))
    report.add(
      "bad-encoding",
      ["encoding", "series"],
      `${kind} has no series: each row is one item, and \`tree.parent\` says how they hang together.`,
    );
  for (const field of ["parent", "operator", "unit"])
    if (value[field] === encoding.x)
      report.add(
        "bad-encoding",
        at(field),
        `\`${field}\` is a column of its own; \`${encoding.x}\` names the items.`,
      );
  // DG-593: without rows only the columns can be checked.
  if (!table.rows) return;
  const ys = (Array.isArray(encoding.y) ? encoding.y : [encoding.y]).filter(
    (key) => table.columns.has(key),
  );
  const index = (key) =>
    isMissing(key) ? -1 : (table.columns.get(key)?.index ?? -1);
  const { problems } = readTree(table.rows, {
    x: x.index,
    parent: index(value.parent),
    operator: plain ? -1 : index(value.operator),
    unit: index(value.unit),
    values: ys.map(index),
  });
  for (const problem of problems)
    report.add("bad-tree", ["data", "rows", problem.row], problem.message);
}

/**
 * DG-565 part C: a step's `state.open`, the items whose children the step shows. Only a tree
 * (driver or plain, part D) has items to open; every entry names one of them (`context` as for `checkTree`).
 */
export function checkTreeOpen(report, value, segments, context, tools) {
  if (isMissing(value)) return;
  if (!isTreeForm(context.form)) {
    report.add(
      "unknown-prop",
      segments,
      `\`open\` opens the branches of a tree, and only the forms \`${TREE_FORM}\` and \`${PLAIN_TREE_FORM}\` have one.`,
    );
    return;
  }
  if (!tools.checkList(report, value, segments, "`open`")) return;
  const table = context.table;
  const x =
    table?.rows && typeof context.encoding?.x === "string"
      ? table.columns.get(context.encoding.x)
      : null;
  const names = x
    ? new Set(
        table.rows.map((cells) =>
          typeof cells[x.index] === "string" ? cells[x.index].trim() : "",
        ),
      )
    : null;
  for (const [index, name] of value.slice(0, TREE_LIMITS.items).entries()) {
    const at = [...segments, index];
    if (typeof name !== "string")
      report.add(
        "wrong-type",
        at,
        `An item's name is expected here; found ${tools.describe(name)}.`,
      );
    else if (names && !names.has(name.trim()))
      report.rowsChanged(
        "unknown-reference",
        at,
        `The tree has no item ${quote(name)}.`,
      );
  }
  if (value.length > TREE_LIMITS.items)
    report.add(
      "capacity-exceeded",
      segments,
      `A step opens at most ${TREE_LIMITS.items} items, as many as a tree holds.`,
    );
}

/**
 * DG-565 part C: the indexes of the items whose children a step shows. `names` null: every item
 * with children (the whole tree). Otherwise each named item and every item above it, and every
 * item above an item in `shown` (one the step sets apart, so it is in sight).
 */
export function openItems(tree, names, shown = []) {
  const parents = tree.items
    .map((item, index) => (item.children.length > 0 ? index : -1))
    .filter((index) => index >= 0);
  if (names === null) return parents;
  const byName = new Map(tree.items.map((item, index) => [item.name, index]));
  const open = new Set();
  const above = (index) => {
    for (
      let at = tree.items[index]?.parent;
      at !== null && at !== undefined;
      at = tree.items[byName.get(at)]?.parent
    ) {
      const parent = byName.get(at);
      if (parent === undefined || open.has(parent)) break;
      open.add(parent);
    }
  };
  for (const name of names) {
    const index = byName.get(String(name).trim());
    if (index === undefined) continue;
    open.add(index);
    above(index);
  }
  for (const name of shown) {
    const index = byName.get(String(name));
    if (index !== undefined) above(index);
  }
  return parents.filter((index) => open.has(index));
}

/** The tree with its defaults (null for a chart whose source has no `tree`). */
export function normalTree(tree) {
  if (isMissing(tree)) return null;
  return {
    parent: tree.parent,
    operator: tree.operator ?? null,
    unit: tree.unit ?? null,
    direction: tree.direction ?? "down",
  };
}

/** A normalized tree as the source writes it: no setting left at its default. */
export function plainTree(tree) {
  const out = { parent: tree.parent };
  if (tree.operator !== null) out.operator = tree.operator;
  if (tree.unit !== null) out.unit = tree.unit;
  if (tree.direction !== "down") out.direction = tree.direction;
  return out;
}

/** A normalized tree without an operator or unit column that is gone or holds no text. */
export function keptTree(tree, columns) {
  if (!tree) return tree;
  const kept = (key) =>
    key !== null && columns.get(key)?.type === "text" ? key : null;
  const operator = kept(tree.operator);
  const unit = kept(tree.unit);
  return operator === tree.operator && unit === tree.unit
    ? tree
    : { ...tree, operator, unit };
}
