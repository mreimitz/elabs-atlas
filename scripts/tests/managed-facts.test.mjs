import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  FACTS_LIMITS,
  FACTS_READ_BUDGET,
  normalizeFactsConfig,
  registrationNamespace,
  closedInput,
} from "../../server/managed/facts.mjs";
const tenantId = randomUUID(),
  invalid = (e) => e.code === "invalid-input";
test("facts configuration closes inputs and retains exact decimal counters without caller mutation", () => {
  const budget = Object.freeze({ ...FACTS_READ_BUDGET, rawBytes: "12000000" }),
    limits = Object.freeze({ ...FACTS_LIMITS });
  const c = normalizeFactsConfig({ tenantId, limits, readBudget: budget });
  assert.equal(c.budget.rawBytes, 12000000n);
  assert.equal(budget.rawBytes, "12000000");
  for (const extra of [
    { nodes: -1 },
    { rawBytes: Infinity },
    { rawBytes: "01" },
    { rawBytes: "1e9" },
    { depth: 129 },
    { folderMembers: 0 },
    { candidates: 101 },
    { extra: 1 },
  ])
    assert.throws(
      () =>
        normalizeFactsConfig({ tenantId, readBudget: { ...budget, ...extra } }),
      invalid,
    );
  const accessor = {};
  Object.defineProperty(accessor, "actor", {
    enumerable: true,
    get() {
      throw Error("dispatched accessor");
    },
  });
  assert.throws(() => closedInput(accessor, ["actor"]), invalid);
  assert.throws(
    () =>
      normalizeFactsConfig({
        tenantId,
        limits: { ...limits, maxClosureDepth: 0 },
      }),
    invalid,
  );
});
test("bounded registration namespace generations include exact generations and proven absent slots", () => {
  const slots = [
    {
      descriptor: {
        format: "atlas-catalog-v1",
        role: "hierarchy",
        vendor: null,
      },
      documentId: null,
      generation: null,
    },
    {
      descriptor: {
        format: "atlas-catalog-v1",
        role: "vendor",
        vendor: "acme",
      },
      documentId: randomUUID(),
      generation: "17",
    },
  ];
  const a = registrationNamespace(slots),
    b = registrationNamespace([...slots].reverse());
  assert.equal(a.generation, b.generation);
  assert.equal(a.complete, true);
  assert.ok(!Object.hasOwn(a.slots[1], "generation"));
  assert.notEqual(
    a.generation,
    registrationNamespace([{ ...slots[0] }, { ...slots[1], generation: "18" }])
      .generation,
  );
});
