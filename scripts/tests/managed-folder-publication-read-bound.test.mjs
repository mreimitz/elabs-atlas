// A folder publication read whose answer is past a size limit of the contract is refused as
// `capacity-exceeded`. The store hands on only StoreErrors from its read transaction and makes
// `store-unavailable` of anything else, so the refusal has to be made inside the callback. The
// real service runs over a transaction double whose `store.read` maps errors with the real
// `storeError` (brand-public-fixtures.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { ProjectionValidationError } from "../../server/managed/projections.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { TENANT, brandWorld, idOf, outcome } from "./brand-public-fixtures.mjs";

/**
 * `get`, by the owner of the Public folder, of a publication asked into it, stored with
 * `summary`; or what `stored` throws.
 */
function get({ summary = "", stored } = {}) {
  const id = randomUUID();
  const run = brandWorld({
    members: {
      folderPublications: {
        get: async () => {
          if (stored) throw stored;
          return {
            id,
            tenantId: TENANT,
            mode: "request",
            status: "submitted",
            version: "1",
            requesterId: randomUUID(),
            sourceFolderId: randomUUID(),
            destinationFolderId: idOf("public-team"),
            publicFolderId: randomUUID(),
            summary,
            createdAt: new Date(0),
            folders: [],
            items: [],
          };
        },
      },
    },
  });
  const services = createFolderPublicationServices({
    ...run.config,
    loadEngine: async () => ({}),
  });
  return outcome(() =>
    services.get({ actor: run.actor, folderPublicationId: id }),
  );
}

test("a publication read past a size limit is capacity-exceeded, not unavailable", async () => {
  // A summary is bounded at 16000 bytes.
  const { error } = await get({ summary: "a".repeat(16001) });
  assert.ok(error instanceof StoreError, error?.stack ?? String(error));
  assert.equal(error.code, "capacity-exceeded", error.stack);
});

test("a publication read within the limits is answered", async () => {
  const { error, value } = await get({ summary: "a".repeat(100) });
  assert.equal(error, undefined, error?.stack);
  assert.equal(value.value.summary.length, 100);
});

test("any other failure of a publication read stays unavailable", async () => {
  const cause = new TypeError("broken");
  const { error } = await get({ stored: cause });
  assert.equal(error.code, "store-unavailable", error.stack);
  assert.equal(error.cause, cause);
  assert.ok(!(error.cause instanceof ProjectionValidationError));
});
