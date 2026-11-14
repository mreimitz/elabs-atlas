import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { fixture, NOW, documentResource } from "./managed-policy-fixtures.mjs";
test("tombstone recovery uses one prospective root and cannot change original facts or revive a source", () => {
  const f = fixture();
  f.facts.documents.copy.deletedAt = new Date(NOW - 1).toISOString();
  const before = JSON.stringify(f.facts);
  for (const action of ["document.deleted.read", "document.restore"]) {
    assert.equal(
      evaluatePolicy({
        facts: f.facts,
        actor: f.actors.alice,
        now: NOW,
        action,
        resource: documentResource("copy"),
      }).allowed,
      true,
    );
    assert.equal(
      evaluatePolicy({
        facts: f.facts,
        actor: f.actors.dana,
        now: NOW,
        action,
        resource: documentResource("copy"),
      }).allowed,
      false,
    );
  }
  assert.equal(JSON.stringify(f.facts), before);
  f.facts.documents.shared.deletedAt = new Date(NOW - 1).toISOString();
  assert.equal(
    evaluatePolicy({
      facts: f.facts,
      actor: f.actors.alice,
      now: NOW,
      action: "document.restore",
      resource: documentResource("copy"),
    }).allowed,
    false,
  );
});
test("actor closure memoization cannot bypass a separate resumed publication audience proof", () => {
  const f = fixture();
  f.facts.documents.shared.deletedAt = new Date(NOW - 1).toISOString();
  f.facts.documents.component.folderId = "sibling";
  f.facts.grants.team.push({
    id: "new-principal",
    role: "reader",
    principal: {
      tenantId: f.facts.tenantId,
      type: "user",
      objectId: "new-object",
    },
  });
  const decision = evaluatePolicy({
    facts: f.facts,
    actor: f.actors.carol,
    now: NOW,
    action: "document.restore",
    resource: documentResource("shared"),
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, "audience-unproven");
});
