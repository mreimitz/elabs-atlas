// DG-109 step 2b (owner decision 2026-10-10): the built-in grant principal
// "everyone signed in to Atlas" in the pure policy evaluator.
import test from "node:test";
import assert from "node:assert/strict";
import {
  EVERYONE_SIGNED_IN,
  effectiveFolderAccess,
  evaluatePolicy,
  everyoneSignedIn,
  provePublicationAudience,
} from "../../server/managed/policy.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const everyone = (role = "reader", principal = everyoneSignedIn("T")) => ({
  principal: { ...principal },
  role,
});
/** Root carries the everyone grant; Erin holds no grant on root or team. */
function open() {
  const f = fixture();
  f.facts.grants.root.push(everyone());
  return f;
}
const access = (f, folderId, actorId = "erin", actor = f.actors[actorId]) =>
  effectiveFolderAccess({ actor, folderId, facts: f.facts, now: NOW });

test("the principal is the tenant itself", () => {
  assert.equal(EVERYONE_SIGNED_IN, "everyone-signed-in");
  assert.deepEqual(everyoneSignedIn("T"), {
    tenantId: "T",
    type: "everyone-signed-in",
    objectId: "T",
  });
});

test("a signed-in person with no grant of their own reads through it, down to the first restricted boundary", () => {
  const before = fixture();
  assert.equal(access(before, "root").code, "forbidden");
  const f = open();
  for (const folderId of ["root", "team", "sibling"]) {
    const value = access(f, folderId);
    assert.equal(value.allowed, true, folderId);
    assert.equal(value.role, "reader", folderId);
  }
  // Restricted children are not opened by an ancestor's everyone grant.
  for (const folderId of ["restricted", "grandchild", "alice-personal"])
    assert.equal(access(f, folderId).allowed, false, folderId);
  // It never raises an existing role.
  assert.equal(access(f, "team", "bob").role, "contributor");
  // A grant on the restricted folder itself opens it.
  f.facts.grants.restricted.push(everyone());
  assert.equal(access(f, "restricted").allowed, true);
  assert.equal(access(f, "grandchild").allowed, true);
});

test("an anonymous, ineligible, revoked, suspended or stale actor is refused", () => {
  const f = open();
  assert.equal(access(f, "root", null, null).code, "authentication-required");
  assert.equal(
    access(f, "root", null, { id: "erin", tenantId: "T" }).code,
    "authentication-required",
  );
  for (const change of [
    { eligible: false },
    { revoked: true },
    { suspended: true },
    { expiresAt: NOW },
    { complete: false },
  ]) {
    const g = open();
    Object.assign(g.facts.subjects.erin, change);
    const actor = { ...g.actors.erin, ...change };
    assert.equal(
      access(g, "root", null, actor).code,
      "authentication-required",
      JSON.stringify(change),
    );
  }
  // A session version that no longer matches (signed out) is refused too.
  const g = open();
  assert.equal(
    access(g, "root", null, { ...g.actors.erin, sessionVersion: "0" }).code,
    "authentication-required",
  );
});

test("reader only, for this tenant only; anything else fails closed", () => {
  for (const grant of [
    everyone("contributor"),
    everyone("folder-owner"),
    everyone("reader", {
      tenantId: "T",
      type: "everyone-signed-in",
      objectId: "other",
    }),
    everyone("reader", {
      tenantId: "other",
      type: "everyone-signed-in",
      objectId: "other",
    }),
  ]) {
    const f = fixture();
    f.facts.grants.root.push(grant);
    assert.equal(access(f, "root", "dana").allowed, false);
  }
  // A folder change proposing it with another role is refused.
  const f = fixture();
  const decision = evaluatePolicy({
    actor: f.actors.dana,
    action: "folder.manage",
    resource: { kind: "folder", id: "sibling" },
    operation: {
      accessMode: "inherited",
      ownerIds: ["dana"],
      grants: [f.grant("dana", "folder-owner"), everyone("contributor")],
    },
    facts: f.facts,
    now: NOW,
  });
  assert.equal(decision.allowed, false);
  // With the reader role the same change is allowed.
  assert.equal(
    evaluatePolicy({
      actor: f.actors.dana,
      action: "folder.manage",
      resource: { kind: "folder", id: "sibling" },
      operation: {
        accessMode: "inherited",
        ownerIds: ["dana"],
        grants: [f.grant("dana", "folder-owner"), everyone()],
      },
      facts: f.facts,
      now: NOW,
    }).allowed,
    true,
  );
});

test("a source everyone signed in reads proves any publication audience; the reverse does not", () => {
  const proof = (f) =>
    provePublicationAudience({
      targetDocumentId: "shared",
      revisionId: "r3",
      facts: f.facts,
    });
  // The catalog source in root (Dana only) cannot cover the team audience...
  const narrow = fixture();
  narrow.facts.documents.catalog.folderId = "root";
  assert.equal(proof(narrow).allowed, false);
  // ...unless every signed-in person reads root.
  const wide = open();
  wide.facts.documents.catalog.folderId = "root";
  assert.equal(proof(wide).allowed, true);
  // A target readable by everyone needs sources readable by everyone.
  const target = fixture();
  target.facts.documents.catalog.folderId = "sibling";
  assert.equal(proof(target).allowed, true);
  target.facts.grants.team.push(everyone());
  assert.equal(proof(target).code, "audience-unproven");
  target.facts.grants.sibling.push(everyone());
  assert.equal(proof(target).allowed, true);
});
