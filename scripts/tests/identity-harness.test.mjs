import assert from "node:assert/strict";
import test from "node:test";
import { memoryStore } from "./helpers/identity-harness.mjs";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const base = {
  subjectId: A,
  tokenHash: "t",
  csrfHash: "c",
  absoluteExpiresAt: new Date(Date.now() + 1e6),
  idleExpiresAt: new Date(Date.now() + 1e5),
};
const eligibility = (groupIds) => ({
  checkedAt: new Date(),
  identityVersion: "v1",
  groupIds,
});
const create = (groupIds) =>
  memoryStore(() => new Date()).transaction((repos) =>
    repos.sessions.create({ ...base, eligibility: eligibility(groupIds) }),
  );

test("the memory store refuses the group lists PostgreSQL refuses", async () => {
  for (const groups of [
    [B, A],
    [A, A],
    ["not-a-uuid"],
    ["AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"],
  ])
    await assert.rejects(
      create(groups),
      { code: "invalid-input" },
      JSON.stringify(groups),
    );
});

test("the memory store accepts a sorted unique group list", async () => {
  const s = await create([A, B]);
  assert.deepEqual(s.eligibilityGroupIds, [A, B]);
  assert.deepEqual((await create([])).eligibilityGroupIds, []);
});
