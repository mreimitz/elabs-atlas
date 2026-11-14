import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import contract from "../../schema/managed-api.v1.json" with { type: "json" };
test("strict review requests and mandatory approval header syntax deny before database/profile access", async () => {
  let calls = 0;
  const service = createReviewServices({
      tenantId: randomUUID(),
      store: {
        transaction() {
          calls++;
          throw Error("unexpected");
        },
      },
      contentCompatibility: {
        compatibilityProfile() {
          calls++;
          throw Error("unexpected");
        },
      },
      catalogCompatibility: {
        compatibilityProfile() {
          calls++;
          throw Error("unexpected");
        },
      },
    }),
    actor = { id: randomUUID() },
    proposalId = randomUUID(),
    input = {
      expectedPublicationId: null,
      submittedRevisionId: randomUUID(),
      comment: "",
    },
    common = {
      actor,
      proposalId,
      input,
      requestId: randomUUID(),
      idempotencyKey: randomUUID(),
    };
  for (const [change, expected] of [
    [{}, "precondition-required"],
    [{ ifMatch: "*" }, "invalid-input"],
    [{ ifMatch: 'W/"bad"' }, "invalid-input"],
    [
      { ifMatch: '"' + "a".repeat(43) + '"', idempotencyKey: "not-uuid" },
      "invalid-input",
    ],
    [{ input: { ...input, valid: true } }, "invalid-input"],
  ])
    await assert.rejects(
      service.approve({ ...common, ...change }),
      (e) => e.code === expected,
    );
  await assert.rejects(
    service.decide({
      actor,
      proposalId,
      input: { decision: "approve", comment: "" },
      requestId: "x",
    }),
    (e) => e.code === "invalid-input",
  );
  await assert.rejects(
    service.submit({
      actor,
      input: {
        targetDocumentId: randomUUID(),
        submittedDocumentId: randomUUID(),
        submittedRevisionId: randomUUID(),
        expectedPublicationId: null,
        summary: "",
        authorId: actor.id,
      },
      requestId: "x",
    }),
    (e) => e.code === "invalid-input",
  );
  assert.equal(calls, 0);
});
test("approval response documents resulting proposal aggregate convention", () => {
  const op = contract.paths["/api/v1/proposals/{proposalId}/approve"].post;
  assert.equal(op["x-precondition-resource"], "proposal");
  assert.match(
    op.responses["201"].headers.ETag.description,
    /resulting approved proposal aggregate/,
  );
});
