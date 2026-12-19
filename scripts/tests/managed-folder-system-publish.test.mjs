// DG-611 (owner decision 2026-12-19, RS-50 line 31): a design system in a folder publishes its
// versions without review (review-services.mjs `publishFolderSystem`: submit and approval in one
// transaction). These cases need no database: the request checks refuse before any transaction,
// and the retry record keeps the submitted proposal only. The publishing itself is proven on
// PostgreSQL (scripts/integration/hosted-folder-design-systems.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createReviewServices,
  FOLDER_SYSTEM_PUBLISH_OPERATION,
} from "../../server/managed/review-services.mjs";
import { IDEMPOTENT_RESULTS } from "../../server/managed/repositories/platform.mjs";

function untouched() {
  const calls = [];
  const refuse = (name) => () => {
    calls.push(name);
    throw Error(`unexpected ${name}`);
  };
  const service = createReviewServices({
    tenantId: randomUUID(),
    store: { transaction: refuse("transaction"), read: refuse("read") },
    contentCompatibility: { compatibilityProfile: refuse("content profile") },
    catalogCompatibility: { compatibilityProfile: refuse("catalog profile") },
  });
  return { service, calls };
}

const inPlace = (packageId = randomUUID()) => ({
  targetDocumentId: packageId,
  submittedDocumentId: packageId,
  submittedRevisionId: randomUUID(),
  expectedPublicationId: null,
  summary: "",
});

async function refused(promise, code) {
  await assert.rejects(promise, (e) => {
    assert.equal(e.code, code);
    return true;
  });
}

test("DG-611: the folder publish is a review service of its own, beside approve", () => {
  const { service } = untouched();
  assert.equal(typeof service.publishFolderSystem, "function");
  assert.equal(typeof service.approve, "function");
});

test("DG-611: a folder publish names the package draft as its own target, else invalid-input before any transaction", async () => {
  const actor = { id: randomUUID() };
  for (const input of [
    // Into a folder: a folder system publishes in place, never into a Design section.
    {
      targetFolderId: randomUUID(),
      submittedDocumentId: randomUUID(),
      submittedRevisionId: randomUUID(),
      expectedPublicationId: null,
      summary: "",
    },
    // A suggestion to another document is a review, not a folder publish.
    { ...inPlace(), targetDocumentId: randomUUID() },
  ]) {
    const { service, calls } = untouched();
    await refused(
      service.publishFolderSystem({
        actor,
        input,
        idempotencyKey: randomUUID(),
        requestId: "r1",
      }),
      "invalid-input",
    );
    assert.deepEqual(calls, []);
  }
});

test("DG-611: a folder publish without a retry key, or with an unknown argument, is refused before any transaction", async () => {
  const actor = { id: randomUUID() };
  for (const args of [
    { actor, input: inPlace(), requestId: "r1" },
    { actor, input: inPlace(), idempotencyKey: "not-a-uuid", requestId: "r1" },
    {
      actor,
      input: inPlace(),
      idempotencyKey: randomUUID(),
      requestId: "r1",
      // A route never lifts the package-member rule through this path.
      serverRelease: true,
    },
  ]) {
    const { service, calls } = untouched();
    await assert.rejects(service.publishFolderSystem(args));
    assert.deepEqual(calls, []);
  }
});

test("DG-611: the folder publish keeps the proposal it submitted as its retry record, nothing else", () => {
  assert.equal(FOLDER_SYSTEM_PUBLISH_OPERATION, "design-system.publish");
  const bind = IDEMPOTENT_RESULTS[FOLDER_SYSTEM_PUBLISH_OPERATION];
  assert.equal(typeof bind, "function");
  const proposalId = randomUUID();
  assert.deepEqual(bind({ version: 1, proposalId }), {
    version: 1,
    proposalId,
  });
  for (const value of [
    { version: 1, proposalId, publicationId: randomUUID() },
    { version: 2, proposalId },
    { version: 1, proposalId: "x" },
  ])
    assert.throws(
      () => bind(value),
      (e) => e.code === "unavailable",
    );
});
