import assert from "node:assert/strict";
import { test } from "node:test";
import { READ_BUDGET_COUNTERS } from "../../server/managed/repositories/read-models.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { tenantId } from "./helpers/identity-harness.mjs";

// One request makes several facts loads over one read budget. What a load consumed is gone for
// the next one, except the depth: it limits how deep a single load may follow links and copies.
test("a load's consumption is carried to the next load, its depth is not", async () => {
  const left = [];
  const context = createServiceContext({
    store: {},
    tenantId,
    factsLoader: {
      load: async () => ({ readRemaining: left.shift() }),
    },
  });
  const state = {
    now: Date.now(),
    readBudget: { ...context.settings.readBudget },
  };
  const depth = state.readBudget.depth;
  assert.ok(depth > 0);
  for (const amount of [70, 50]) {
    const remaining = {
      ...Object.fromEntries(
        READ_BUDGET_COUNTERS.map((k, at) => [k, String(amount + at)]),
      ),
      folderMembers: amount,
    };
    left.push({ ...remaining, depth: 3 });
    await context.load({}, {}, state, "read", {
      type: "document",
      id: "00000000-0000-4000-8000-000000000001",
    });
    const { depth: depthAfter, ...after } = state.readBudget;
    assert.equal(depthAfter, depth);
    for (const [k, v] of Object.entries(remaining))
      assert.equal(String(after[k]), String(v), k);
  }
});
