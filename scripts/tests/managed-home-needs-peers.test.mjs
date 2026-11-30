// DG-488: how "What needs you" (server/managed/home-needs-services.mjs) treats
// its peers. A refusal that only says the caller may not use a peer
// (not-found, forbidden) leaves that peer's kinds out; any other failure,
// invalid-input included, is a fault and fails the read. The rows themselves
// are the DB suite scripts/integration/managed-home-needs-since.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { createHomeNeeds } from "../../server/managed/home-needs-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const ACTOR = Object.freeze({ id: "33333333-3333-4333-8333-333333333333" });
const PEERS = [
  "proposals",
  "folderPublications",
  "starterContent",
  "orphanedFolders",
];

/**
 * A needs service over a stub store: the first read answers no candidate
 * rows and the second no people, so only the peers decide the answer.
 */
function needsWith(peers) {
  const reads = [];
  const answers = [{ rows: [], candidates: [] }, new Map()];
  const context = {
    clock: () => Date.parse("2026-11-30T12:00:00Z"),
    store: {
      read: async () => {
        reads.push(reads.length);
        return answers[reads.length - 1];
      },
    },
  };
  return { needs: createHomeNeeds({ context, sources: {}, peers }), reads };
}

test("each peer's invalid input fails the read before the store is read", async () => {
  for (const name of PEERS) {
    const { needs, reads } = needsWith({
      [name]: async () => {
        throw new StoreError("invalid-input");
      },
    });
    await assert.rejects(
      needs.needs({ actor: ACTOR }),
      { name: "StoreError", code: "invalid-input" },
      name,
    );
    assert.deepEqual(reads, [], name);
  }
});

test("each peer that refuses (not-found, forbidden) only leaves its kind out", async () => {
  for (const name of PEERS) {
    for (const code of ["not-found", "forbidden"]) {
      const { needs, reads } = needsWith({
        [name]: async () => {
          throw new StoreError(code);
        },
      });
      assert.deepEqual(
        await needs.needs({ actor: ACTOR }),
        { items: [], total: 0 },
        `${name} ${code}`,
      );
      assert.equal(reads.length, 2, `${name} ${code}`);
    }
  }
});

test("a peer that answers keeps its row: starter content for an administrator", async () => {
  const { needs } = needsWith({
    starterContent: async () => ({ canAdd: true }),
  });
  const answer = await needs.needs({ actor: ACTOR });
  assert.equal(answer.total, 1);
  assert.equal(answer.items[0].kind, "starter-content");
});
