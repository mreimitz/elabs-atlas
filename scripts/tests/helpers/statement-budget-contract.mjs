/**
 * DG-339: reads the "Route statement budgets" table of docs/managed-platform-contract.md and
 * compares it with the statement-budget harness's rows. Pure; used by
 * statement-budget-contract.test.mjs.
 */

const HEADING = "## Route statement budgets";

/** A whole non-negative number of the table, or `null` for "none". */
function budgetNumber(cell, route, column) {
  if (column === "target" && cell === "none") return null;
  if (!/^(0|[1-9][0-9]*)$/.test(cell))
    throw new Error(`${route}: ${column} "${cell}" is not a whole number`);
  return Number(cell);
}

/**
 * The section's table as a Map of route to `{ failsAbove, target, ceiling }`, in table order.
 * Throws when the section, its table or a number is missing, or a route appears twice.
 */
export function contractBudgets(markdown) {
  const lines = markdown.split("\n");
  const start = lines.indexOf(HEADING);
  if (start < 0) throw new Error(`no "Route statement budgets" section`);
  const end = lines.findIndex((line, i) => i > start && /^#{1,2} /.test(line));
  const section = lines.slice(start + 1, end < 0 ? undefined : end);
  const budgets = new Map();
  for (const line of section) {
    if (!line.startsWith("| `")) continue;
    const cells = line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    const route = cells[0].replace(/^`|`$/g, "");
    if (budgets.has(route)) throw new Error(`${route}: listed twice`);
    budgets.set(route, {
      failsAbove: budgetNumber(cells[1], route, "fails above"),
      target: budgetNumber(cells[2], route, "target"),
      ceiling: budgetNumber(cells[3], route, "ceiling"),
    });
  }
  if (!budgets.size) throw new Error("the section has no route rows");
  return budgets;
}

/**
 * The harness's rows in the same shape. A row marked `enforced` fails above its target
 * (`checkBudget` in managed-statement-budget.test.mjs); any other row above its ceiling.
 */
export function harnessBudgets(rows, identity) {
  const budgets = new Map();
  for (const row of [...rows, identity])
    budgets.set(row.route, {
      failsAbove: row.enforced ? row.target : row.ceiling,
      target: row.target,
      ceiling: row.ceiling,
    });
  return budgets;
}

/** One sentence per difference between the contract's table and the harness; empty when equal. */
export function budgetMismatches(contract, harness) {
  const problems = [];
  for (const [route, enforced] of harness) {
    const documented = contract.get(route);
    if (!documented) {
      problems.push(`${route}: in the harness, missing from the contract`);
      continue;
    }
    for (const [key, label] of [
      ["failsAbove", "fails-above budget"],
      ["target", "target"],
      ["ceiling", "ceiling"],
    ])
      if (documented[key] !== enforced[key])
        problems.push(
          `${route}: ${label} is ${enforced[key] ?? "none"} in the harness, ${documented[key] ?? "none"} in the contract`,
        );
  }
  for (const route of contract.keys())
    if (!harness.has(route))
      problems.push(`${route}: in the contract, missing from the harness`);
  return problems;
}
