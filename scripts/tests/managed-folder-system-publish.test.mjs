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
import {
  FOLDER_SYSTEM_IN_PLACE_RULE,
  inFolderSystemPlace,
} from "../../server/managed/content-services.mjs";
import { PERSONAL_ROOT_MARK } from "../../server/managed/asset-kinds.mjs";
import { placementRefused } from "../../server/managed/catalog-documents.mjs";
import { REFUSAL_RULES } from "../../server/managed/store-errors.mjs";
import { invalid, withRule } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { RULE_HINTS } from "../../server/managed/mcp/errors.mjs";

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

test("DG-611: a package lies in a folder-system place only in a Personal or team tree", () => {
  // areaSlotsOf answers the slots nearest first; the last one names the tree's root.
  assert.equal(inFolderSystemPlace([null, PERSONAL_ROOT_MARK]), true);
  assert.equal(inFolderSystemPlace([PERSONAL_ROOT_MARK]), true);
  // A team tree's root carries no slot.
  assert.equal(inFolderSystemPlace([null, null]), true);
  // The Design area (an official system), Public and the Catalog are not.
  assert.equal(inFolderSystemPlace(["design-themes", "design-root"]), false);
  assert.equal(inFolderSystemPlace([null, "design-root"]), false);
  assert.equal(
    inFolderSystemPlace([null, "public-assets", "public-root"]),
    false,
  );
  assert.equal(inFolderSystemPlace(["catalog-root"]), false);
  assert.equal(inFolderSystemPlace([]), false);
});

test("DG-611: a private draft of a folder design system is refused with its own rule on 400", () => {
  assert.equal(FOLDER_SYSTEM_IN_PLACE_RULE, "folder-design-system-in-place");
  assert.equal(REFUSAL_RULES[FOLDER_SYSTEM_IN_PLACE_RULE], 400);
  const error = placementRefused(FOLDER_SYSTEM_IN_PLACE_RULE);
  assert.equal(error.code, "invalid-input");
  const answer = publicError(withRule(invalid(), error));
  assert.equal(answer.status, 400);
  assert.equal(answer.code, "invalid-request");
  assert.equal(answer.rule, FOLDER_SYSTEM_IN_PLACE_RULE);
  // An MCP client reading only the text learns the rule and what to do instead.
  assert.match(
    RULE_HINTS[FOLDER_SYSTEM_IN_PLACE_RULE],
    /folder-design-system-in-place/,
  );
  assert.match(RULE_HINTS[FOLDER_SYSTEM_IN_PLACE_RULE], /publish/);
});
