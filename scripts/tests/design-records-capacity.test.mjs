/**
 * DG-323 A2: the tenant's published document design texts, read for a save that names a
 * design, are bounded and never cut short: the read asks for one more than its limit, and a
 * tenant past it is `capacity-exceeded` (a name past a silent cut would be refused).
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_DESIGN_BATCH,
  designRecordRepositories,
} from "../../server/managed/repositories/design-records.mjs";

function fakeTx(count) {
  const calls = [];
  return {
    calls,
    async query(text, params) {
      calls.push({ text, params });
      const limit = params.at(-1);
      return {
        rows: Array.from({ length: Math.min(count, limit) }, (_, i) => ({
          text: `design: d${i}\n`,
        })),
      };
    },
  };
}

test("DG-323: the published document design texts are read up to their limit and refused past it", async () => {
  const within = fakeTx(3);
  assert.deepEqual(
    await designRecordRepositories(
      within,
    ).designRecords.publishedDocumentDesignTexts({ limit: 3 }),
    ["design: d0\n", "design: d1\n", "design: d2\n"],
  );
  assert.equal(within.calls.length, 1);
  assert.equal(within.calls[0].params.at(-1), 4);

  const past = fakeTx(4);
  await assert.rejects(
    designRecordRepositories(past).designRecords.publishedDocumentDesignTexts({
      limit: 3,
    }),
    { code: "capacity-exceeded" },
  );
  // The default limit (200) is bounded the same way.
  const many = fakeTx(201);
  await assert.rejects(
    designRecordRepositories(many).designRecords.publishedDocumentDesignTexts(),
    { code: "capacity-exceeded" },
  );
  assert.equal(many.calls[0].params.at(-1), 201);
});

test("DG-547: more package memberships than one read takes are refused, not cut", async () => {
  const limited = (count) => ({
    async query(_text, params) {
      return {
        rows: Array.from({ length: Math.min(count, params[0]) }, (_, i) => ({
          member_document_id: `member-${i}`,
          package_document_id: "package",
          kind: "story-template",
          name: `deck-${i}`,
        })),
      };
    },
  });
  const read = (count) =>
    designRecordRepositories(limited(count)).designRecords.packageMemberships();
  assert.equal((await read(MAX_DESIGN_BATCH)).size, MAX_DESIGN_BATCH);
  await assert.rejects(read(MAX_DESIGN_BATCH + 1), {
    code: "capacity-exceeded",
  });
});
