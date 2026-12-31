/**
 * DG-610: a restore from the Trash names no place. What comes back goes where it was, so what
 * was in Public stays allowed there and no restore can carry something into it
 * (docs/managed-platform-contract.md, "What these rules do not cover"). Real deletion services;
 * a request that names a place is refused before any transaction.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

test("a restore that names a folder is refused, for a document and for a folder", async () => {
  const { actors } = fixture();
  let transactions = 0;
  const services = createDeletionServices({
    tenantId: randomUUID(),
    clock: () => NOW,
    store: {
      async transaction() {
        transactions += 1;
        throw new Error("reached");
      },
    },
  });
  const id = randomUUID(),
    request = (input) => ({
      actor: { ...actors.dana, id: randomUUID(), sessionId: randomUUID() },
      input,
      ifMatch: `"${"a".repeat(43)}"`,
      requestId: randomUUID(),
    });
  const restores = [
    (input) => services.restoreDeleted({ ...request(input), documentId: id }),
    (input) =>
      services.restoreDeletedFolder({ ...request(input), folderId: id }),
  ];
  for (const restore of restores) {
    for (const input of [
      { folderId: randomUUID() },
      { destinationFolderId: randomUUID() },
      { parentId: randomUUID() },
    ])
      await assert.rejects(restore(input), { code: "invalid-input" });
    assert.equal(transactions, 0);
  }
  // The exact empty request is what reaches the store.
  for (const restore of restores) await assert.rejects(restore({}), /reached/);
  assert.equal(transactions, 2);
});
