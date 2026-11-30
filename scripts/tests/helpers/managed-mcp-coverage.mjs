/**
 * The pure checks of scripts/tests/managed-mcp-coverage-inventory.test.mjs, kept apart so the
 * history check scripts/history-checks/planning/mcp-planned-items.test.mjs shares them without
 * running that test file (DG-462: the product test never reads planning/).
 */
const METHODS = ["get", "put", "post", "patch", "delete", "head"];

export function contractOperations(spec) {
  const found = new Map();
  for (const [path, item] of Object.entries(spec.paths))
    for (const method of METHODS)
      if (item[method])
        found.set(`${method.toUpperCase()} ${path}`, item[method]);
  return found;
}

/**
 * Problems of the planned entries. Without `read`, only what the contract itself carries is
 * checked: the work item is a roadmap id and every named operation is a contract operation.
 * With `read` (an item's text for a roadmap id, undefined when the item is not open) the item
 * must also exist and name every operation of the entry; that part needs the planning bundle.
 */
export function plannedProblems(spec, read) {
  const problems = [];
  const operations = new Set(
    [...contractOperations(spec).values()].map((op) => op.operationId),
  );
  for (const entry of spec["x-managed-mcp"].exclusions.planned) {
    const where = `planned ${entry.family}`;
    if (!/^DG-\d+$/.test(entry.workItem)) {
      problems.push(`${where}: ${entry.workItem} is not a roadmap item id`);
      continue;
    }
    if (!Array.isArray(entry.operations) || entry.operations.length === 0)
      problems.push(`${where}: names no operation`);
    const item = read?.(entry.workItem);
    if (read && item === undefined) {
      problems.push(`${where}: ${entry.workItem} is not an open roadmap item`);
      continue;
    }
    for (const id of entry.operations ?? []) {
      if (!operations.has(id))
        problems.push(`${where}: ${id} is not a contract operation`);
      else if (read && !item.includes(id))
        problems.push(`${where}: ${entry.workItem} does not name ${id}`);
    }
  }
  return problems;
}
