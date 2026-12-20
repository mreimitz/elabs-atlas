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
import { authorizePublicationApprover } from "../../server/managed/policy.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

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

/**
 * Review fix round 1 (lead decision 2026-12-20): a member that a design system in a folder
 * publishes in place is approved by whoever may edit the folder it lies in. The fixture's `self`
 * is a proposal of `shared` to itself; `shared` lies in `team` (dana owns the folder, bob is a
 * contributor, alice and carol read it) and carol owns it of record.
 */
function inPlaceMember(folderId = "team", kind = "theme") {
  const f = fixture();
  f.facts.documents.shared.kind = kind;
  f.facts.documents.shared.folderId = folderId;
  return f;
}
const approves = (f, who, extra = {}, proposalId = "self") =>
  authorizePublicationApprover({
    actor: f.actors[who],
    proposalId,
    facts: f.facts,
    now: NOW,
    ...extra,
  });

test("DG-611: an editor of the folder, owning neither it nor the design, approves a member published in place", () => {
  const f = inPlaceMember();
  // bob contributes to the team folder; dana owns it; carol owns the design of record.
  const bob = approves(f, "bob", { packageInPlace: true });
  assert.equal(bob.allowed, true, bob.code);
  const dana = approves(f, "dana", { packageInPlace: true });
  assert.equal(dana.allowed, true, dana.code);
  // The ordinary rule is unchanged: alone, bob is no reviewer of the design.
  const ordinary = approves(f, "bob");
  assert.equal(ordinary.allowed, false);
  assert.equal(ordinary.code, "forbidden");
  // Only `true` names the in-place member rule.
  const truthy = approves(f, "bob", { packageInPlace: "yes" });
  assert.equal(truthy.allowed, false);
  assert.equal(truthy.code, "forbidden");
});

test("DG-611: a reader of the folder, the design's owner of record included, is refused a member published in place", () => {
  const f = inPlaceMember();
  for (const who of ["alice", "carol"]) {
    const decision = approves(f, who, { packageInPlace: true });
    assert.equal(decision.allowed, false, who);
    assert.equal(decision.code, "forbidden", who);
  }
});

test("DG-611: the in-place member rule holds only for a design proposed to itself outside the curated areas", () => {
  // bob contributes to public-team too, but Public is no place for a folder design system.
  const publicMember = approves(inPlaceMember("public-team"), "bob", {
    packageInPlace: true,
  });
  assert.equal(publicMember.allowed, false);
  assert.equal(publicMember.code, "forbidden");
  // A package is approved under the reviewer rule, never as a member.
  const pkg = approves(inPlaceMember("team", "design-package"), "bob", {
    packageInPlace: true,
  });
  assert.equal(pkg.allowed, false);
  assert.equal(pkg.code, "forbidden");
  // A proposal from another document (alice's copy) is no member published in place.
  const withCopy = inPlaceMember();
  withCopy.facts.documents.copy.kind = "theme";
  const copy = approves(withCopy, "bob", { packageInPlace: true }, "q");
  assert.equal(copy.allowed, false);
  assert.equal(copy.code, "forbidden");
});
