/**
 * DG-339 "Budgets as contract": docs/managed-platform-contract.md, "Route statement budgets",
 * records the statement budget the DB suite managed-statement-budget enforces for every hosted
 * read route. This test holds the two together without a database: every route row of the
 * suite (scripts/integration/managed-statement-budget-rows.mjs) and its identity row appear in
 * the contract's table with the same "fails above" budget, target and ceiling, and the table
 * names no route the suite does not measure.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BUDGET,
  IDENTITY_BUDGET,
} from "../integration/managed-statement-budget-rows.mjs";
import {
  contractBudgets,
  harnessBudgets,
  budgetMismatches,
} from "./helpers/statement-budget-contract.mjs";

const contract = readFileSync(
  new URL("../../docs/managed-platform-contract.md", import.meta.url),
  "utf8",
);

test("the contract's route budgets equal the harness's rows", () => {
  const documented = contractBudgets(contract);
  const enforced = harnessBudgets(BUDGET, IDENTITY_BUDGET);
  assert.equal(documented.size, BUDGET.length + 1, "one row per route");
  assert.deepEqual(budgetMismatches(documented, enforced), []);
});

test("a changed number, a missing route or an extra route is a mismatch", () => {
  const enforced = harnessBudgets(BUDGET, IDENTITY_BUDGET);
  // Starts from the harness itself, so this test holds whatever the contract says.
  const documented = new Map(enforced);
  const [first] = BUDGET;

  const changed = new Map(documented);
  changed.set(first.route, { ...documented.get(first.route), ceiling: 999 });
  assert.deepEqual(budgetMismatches(changed, enforced), [
    `${first.route}: ceiling is ${first.ceiling} in the harness, 999 in the contract`,
  ]);

  const missing = new Map(documented);
  missing.delete(first.route);
  assert.deepEqual(budgetMismatches(missing, enforced), [
    `${first.route}: in the harness, missing from the contract`,
  ]);

  const extra = new Map(documented);
  extra.set("GET nowhere", { failsAbove: 1, target: 1, ceiling: 1 });
  assert.deepEqual(budgetMismatches(extra, enforced), [
    "GET nowhere: in the contract, missing from the harness",
  ]);
});

test("the table parser reads the section's rows and refuses a broken table", () => {
  const doc = [
    "## Route statement budgets",
    "",
    "| Route | Fails above | Target | Ceiling | Note |",
    "| --- | --- | --- | --- | --- |",
    "| `GET a` | 8 | 8 | 9 | RS-28. |",
    "| `identity` | 8 | none | 8 | Not a route. |",
    "",
    "## Next",
    "",
    "| `GET b` | 1 | 1 | 1 | elsewhere |",
  ].join("\n");
  assert.deepEqual(
    [...contractBudgets(doc)],
    [
      ["GET a", { failsAbove: 8, target: 8, ceiling: 9 }],
      ["identity", { failsAbove: 8, target: null, ceiling: 8 }],
    ],
  );
  assert.throws(() => contractBudgets("# No section"), /no "Route statement/);
  assert.throws(
    () =>
      contractBudgets(
        doc.replace("| `GET a` | 8 | 8 | 9 |", "| `GET a` | eight | 8 | 9 |"),
      ),
    /GET a/,
  );
  assert.throws(
    () => contractBudgets(`${doc}\n`.replace("`identity`", "`GET a`")),
    /twice/,
  );
});
