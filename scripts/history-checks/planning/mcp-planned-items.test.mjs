import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { plannedProblems } from "../../tests/helpers/managed-mcp-coverage.mjs";

/**
 * DG-343, the part of scripts/tests/managed-mcp-coverage-inventory.test.mjs that reads the
 * planning bundle (DG-462 moved it here, so the product test needs no planning/): a
 * `x-managed-mcp.exclusions.planned` entry must point at an open roadmap item whose item.md
 * names every operation of the entry. The neutral export leaves this check out with planning/.
 */

const root = join(import.meta.dirname, "..", "..", "..");
const contract = JSON.parse(
  readFileSync(join(root, "schema/managed-api.v1.json"), "utf8"),
);

/**
 * The item.md text of an open roadmap item (not retired, not done or archived).
 * A retired item counts as closed without a status check: /complete-roadmap
 * moves its folder into planning/Roadmap/completed/, which this lookup never
 * reads (it lists only planning/Roadmap's own entries), so it is not found.
 */
function readOpenItem(id) {
  const roadmap = join(root, "planning/Roadmap");
  const dir = readdirSync(roadmap).find((name) => name.startsWith(`${id}-`));
  const file = dir && join(roadmap, dir, "item.md");
  if (!file || !existsSync(file)) return undefined;
  const text = readFileSync(file, "utf8");
  const status = /^status:\s*"([^"]+)"/m.exec(text)?.[1];
  return status && !["done", "archived"].includes(status) ? text : undefined;
}

/**
 * The planned entry the scratch checks below vary: the contract's first one, or, once every
 * planned operation has reached MCP and the list is empty, DG-294's former entry (its operation
 * is still a contract operation, and DG-456, the long-lived pilot acceptance item, does not name it), so the checks never go vacuous.
 */
const SAMPLE_PLANNED = Object.freeze({
  family: "story-sections",
  workItem: "DG-294",
  operations: ["getStoryConsumers"],
});

// An empty planned list is valid: every implemented operation has a tool or an exclusion.
test("a planned entry points at an open roadmap item that names its operations (DG-343)", () => {
  const { planned } = contract["x-managed-mcp"].exclusions;
  assert.ok(Array.isArray(planned));
  assert.deepEqual(plannedProblems(contract, readOpenItem), []);
});

test("a planned entry pointed at an unrelated or closed item fails (the review's second scratch change)", () => {
  const entry =
    contract["x-managed-mcp"].exclusions.planned[0] ?? SAMPLE_PLANNED;
  const scratch = (workItem) => ({
    ...contract,
    "x-managed-mcp": {
      ...contract["x-managed-mcp"],
      exclusions: {
        ...contract["x-managed-mcp"].exclusions,
        planned: [{ ...entry, workItem }],
      },
    },
  });
  // An open item that exists but does not name the operations.
  const unrelated = plannedProblems(scratch("DG-456"), readOpenItem);
  assert.equal(unrelated.length, entry.operations.length);
  assert.match(unrelated[0], /DG-456 does not name /);
  // An item that does not exist or is retired.
  assert.match(
    plannedProblems(scratch("DG-335"), readOpenItem)[0],
    /DG-335 is not an open roadmap item/,
  );
  assert.match(
    plannedProblems(scratch("DG-999999"), readOpenItem)[0],
    /not an open roadmap item/,
  );
});
