// Administration (owner decisions 2026-10-04): pure policy fixtures for every
// administration rule, the administrator authority, the credential
// revocation registry, service input refusals before any store work and the
// administration ETag. The contract (schema/managed-api.v1.json) is checked
// against the code in managed-contract.test.mjs; PostgreSQL behavior is in
// scripts/integration/managed-administration.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ADMINISTRATION_ACTIONS,
  POLICY_ACTIONS,
  evaluateAdministration,
  evaluatePolicy,
} from "../../server/managed/policy.mjs";
import {
  createAdministratorAuthority,
  createGroupAdministratorEvidence,
} from "../../server/managed/facts.mjs";
import { createCredentialRevocations } from "../../server/managed/identity.mjs";
import {
  ADMIN_AUDIT_ACTIONS,
  OPERATOR_AUDIT_ACTIONS,
  adminUserEtag,
  administrationText,
  createAdminServices,
  validateAdministrationModel,
} from "../../server/managed/admin-services.mjs";
import {
  aggregateEtag,
  validateIfMatch,
} from "../../server/managed/preconditions.mjs";
import {
  fixture,
  NOW,
  documentResource as d,
} from "./managed-policy-fixtures.mjs";

const schema = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const evidence = (f, id = "erin", changes = {}) => ({
  tenantId: "T",
  subjectId: id,
  objectId: f.actors[id].objectId,
  identityVersion: f.actors[id].identityVersion,
  administrator: true,
  complete: true,
  source: "administrator-group",
  verifiedAt: NOW - 10,
  expiresAt: NOW + 1000,
  ...changes,
});
const person = (id, changes = {}) => ({
  id,
  tenantId: "T",
  status: "active",
  eligibility: "eligible",
  administrator: { group: false, atlas: false },
  ...changes,
});
/** Administration facts for `actor`, shaped like loadAdministrationFacts. */
function facts(
  f,
  {
    actor = "erin",
    admin = evidence(f, actor),
    target = null,
    groupConfigured = true,
    remaining = null,
  } = {},
) {
  return {
    tenantId: "T",
    policyVersion: "9",
    complete: { subjects: true, administration: true },
    subjects: { [actor]: f.actors[actor] },
    ...(admin ? { administrator: admin } : {}),
    administration: {
      groupConfigured,
      target,
      remainingAdministrators: remaining,
    },
  };
}
const decide = (f, action, options = {}, operation = {}) =>
  evaluateAdministration({
    actor: f.actors[options.actor ?? "erin"],
    action,
    facts: facts(f, options),
    operation,
    now: NOW,
  });
const allowed = (decision) =>
  assert.equal(decision.allowed, true, JSON.stringify(decision));
const denied = (decision, code) => {
  assert.equal(decision.allowed, false, JSON.stringify(decision));
  assert.equal(decision.code, code, JSON.stringify(decision));
};
const targeted = [
  "admin.user.read",
  "admin.user.suspend",
  "admin.user.unsuspend",
  "admin.session.revoke",
  "admin.role.manage",
  "admin.user.invite",
  "admin.user.uninvite",
  "admin.user.invitation-email",
  "admin.user.answers.erase",
];

test("administration actions are a separate registry, never content or session actions", () => {
  assert.deepEqual([...ADMINISTRATION_ACTIONS].sort(), [
    "admin.announcements.manage",
    "admin.audit.read",
    "admin.brand-settings.manage",
    "admin.design-defaults.manage",
    "admin.directory.search",
    "admin.email-invitation.manage",
    "admin.feedback.manage",
    "admin.home-featured.manage",
    "admin.orphan.list",
    "admin.provisioning.manage",
    "admin.render-service.read",
    "admin.role.manage",
    "admin.session.revoke",
    "admin.sign-in.manage",
    "admin.starter-content.manage",
    "admin.statistics.read",
    "admin.user.answers.erase",
    "admin.user.invitation-email",
    "admin.user.invite",
    "admin.user.list",
    "admin.user.read",
    "admin.user.suspend",
    "admin.user.uninvite",
    "admin.user.unsuspend",
  ]);
  for (const action of ADMINISTRATION_ACTIONS) {
    assert.ok(!POLICY_ACTIONS.includes(action), action);
    // In the contract's action registry, for administrators only, but never a
    // Session capability: `deploymentRole` tells the UI who is an administrator.
    assert.deepEqual(schema["x-authorization-actions"][action]?.roles, [
      "platform-administrator",
    ]);
    assert.ok(
      !Object.hasOwn(schema.components.schemas.Capabilities.properties, action),
    );
  }
  const f = fixture();
  f.facts.administrator = evidence(f);
  // The content evaluator does not know administration actions...
  denied(
    evaluatePolicy({
      actor: f.actors.erin,
      facts: f.facts,
      now: NOW,
      action: "admin.user.list",
    }),
    "forbidden",
  );
  // ...and the administration evaluator knows no content action.
  for (const action of ["document.read", "folder.read", "recovery.reassign"])
    denied(decide(f, action), "forbidden");
});

test("non-administrators are refused every administration action before any target is considered", () => {
  const f = fixture();
  for (const action of ADMINISTRATION_ACTIONS) {
    const operation = targeted.includes(action)
      ? { subjectId: "bob", granted: true }
      : {};
    // No administrator evidence at all, including for a platform-administrator
    // title on the actor record or a missing target.
    denied(decide(f, action, { admin: null }, operation), "gate-closed");
    denied(
      decide(f, action, { admin: null, target: person("bob") }, operation),
      "gate-closed",
    );
    // Evidence that is not bound to this actor or not current.
    for (const change of [
      { subjectId: "dana" },
      { objectId: "entra-dana" },
      { identityVersion: "2" },
      { tenantId: "other" },
      { administrator: false },
      { complete: false },
      { source: "" },
      { expiresAt: NOW },
      { verifiedAt: NOW + 1 },
    ])
      denied(
        decide(
          f,
          action,
          { admin: evidence(f, "erin", change), target: person("bob") },
          operation,
        ),
        "forbidden",
      );
  }
  // An unauthenticated actor is refused before administrator evidence.
  denied(
    evaluateAdministration({
      actor: null,
      action: "admin.user.list",
      facts: facts(f),
      now: NOW,
    }),
    "authentication-required",
  );
});

test("group and Atlas-grant administrators list people and orphaned folders", () => {
  const f = fixture();
  for (const source of ["administrator-group", "atlas-grant"]) {
    const admin = evidence(f, "erin", { source });
    allowed(decide(f, "admin.user.list", { admin }));
    allowed(decide(f, "admin.orphan.list", { admin }));
    allowed(
      decide(
        f,
        "admin.user.read",
        { admin, target: person("bob") },
        { subjectId: "bob" },
      ),
    );
  }
  // Listings take no target; a targeted action needs one that matches.
  denied(
    decide(f, "admin.user.list", {}, { subjectId: "bob" }),
    "invalid-scope",
  );
  for (const action of targeted)
    denied(
      decide(f, action, {}, { subjectId: "bob", granted: true }),
      "not-found",
    );
  denied(
    decide(f, "admin.user.read", { target: person("bob") }, {}),
    "invalid-scope",
  );
  denied(
    decide(
      f,
      "admin.user.read",
      { target: person("bob") },
      { subjectId: "carol" },
    ),
    "invalid-scope",
  );
  denied(
    decide(
      f,
      "admin.user.read",
      { target: person("bob", { status: "gone" }) },
      { subjectId: "bob" },
    ),
    "invalid-scope",
  );
  // Incomplete administration facts fail closed.
  const g = facts(f);
  delete g.complete.administration;
  denied(
    evaluateAdministration({
      actor: f.actors.erin,
      action: "admin.user.list",
      facts: g,
      now: NOW,
    }),
    "policy-unavailable",
  );
});

test("suspension: never oneself, only an active person; lifting needs a suspended one", () => {
  const f = fixture();
  allowed(
    decide(
      f,
      "admin.user.suspend",
      { target: person("bob") },
      { subjectId: "bob" },
    ),
  );
  // Another administrator can be suspended too (they are then no administrator).
  allowed(
    decide(
      f,
      "admin.user.suspend",
      {
        target: person("dana", {
          administrator: { group: true, atlas: true },
        }),
      },
      { subjectId: "dana" },
    ),
  );
  denied(
    decide(
      f,
      "admin.user.suspend",
      { target: person("erin") },
      { subjectId: "erin" },
    ),
    "self-action",
  );
  denied(
    decide(
      f,
      "admin.user.suspend",
      { target: person("bob", { status: "suspended" }) },
      { subjectId: "bob" },
    ),
    "state-conflict",
  );
  allowed(
    decide(
      f,
      "admin.user.unsuspend",
      { target: person("bob", { status: "suspended" }) },
      { subjectId: "bob" },
    ),
  );
  denied(
    decide(
      f,
      "admin.user.unsuspend",
      { target: person("bob") },
      { subjectId: "bob" },
    ),
    "state-conflict",
  );
});

test("DG-130: an active colleague not yet invited can be invited; only an invitation can be cancelled", () => {
  const f = fixture();
  const invite = (target) =>
    decide(f, "admin.user.invite", { target }, { subjectId: target.id });
  const uninvite = (target) =>
    decide(f, "admin.user.uninvite", { target }, { subjectId: target.id });
  allowed(invite(person("bob", { invited: false })));
  // Eligibility is not the question: a person outside every group is the
  // point of an invitation.
  allowed(invite(person("bob", { invited: false, eligibility: "unknown" })));
  denied(invite(person("erin", { invited: false })), "self-action");
  denied(invite(person("bob", { invited: true })), "state-conflict");
  denied(
    invite(person("bob", { invited: false, status: "suspended" })),
    "state-conflict",
  );
  // The invitation fact is required for both actions.
  denied(invite(person("bob")), "invalid-scope");
  denied(uninvite(person("bob")), "invalid-scope");
  denied(
    decide(
      f,
      "admin.user.invite",
      { target: person("bob", { invited: "yes" }) },
      { subjectId: "bob" },
    ),
    "invalid-scope",
  );
  allowed(uninvite(person("bob", { invited: true })));
  allowed(uninvite(person("bob", { invited: true, status: "suspended" })));
  // Cancelling one's own invitation is refused like inviting or suspending
  // oneself, whether or not an invitation is active.
  denied(uninvite(person("erin", { invited: true })), "self-action");
  denied(uninvite(person("erin", { invited: false })), "self-action");
  denied(uninvite(person("bob", { invited: false })), "state-conflict");
  // Untargeted: the directory search takes no target.
  allowed(decide(f, "admin.directory.search"));
  denied(
    decide(f, "admin.directory.search", {}, { subjectId: "bob" }),
    "invalid-scope",
  ); // DG-217: the platform statistics are untargeted too.
  allowed(decide(f, "admin.statistics.read"));
  denied(
    decide(f, "admin.statistics.read", {}, { subjectId: "bob" }),
    "invalid-scope",
  );
  // DG-382: the render service status is untargeted too.
  allowed(decide(f, "admin.render-service.read"));
  denied(
    decide(f, "admin.render-service.read", {}, { subjectId: "bob" }),
    "invalid-scope",
  );
  // DG-397 B3: the email invitations are untargeted too.
  allowed(decide(f, "admin.email-invitation.manage"));
  denied(
    decide(f, "admin.email-invitation.manage", {}, { subjectId: "bob" }),
    "invalid-scope",
  );
  // DG-308: the feedback settings and submissions are untargeted too.
  allowed(decide(f, "admin.feedback.manage"));
  denied(
    decide(f, "admin.feedback.manage", {}, { subjectId: "bob" }),
    "invalid-scope",
  );
  // DG-312: announcements go to everyone, so the action is untargeted too.
  allowed(decide(f, "admin.announcements.manage"));
  denied(
    decide(f, "admin.announcements.manage", {}, { subjectId: "bob" }),
    "invalid-scope",
  );
  // DG-325: a design default is the tenant's, so the action is untargeted too.
  allowed(decide(f, "admin.design-defaults.manage"));
  denied(
    decide(f, "admin.design-defaults.manage", {}, { subjectId: "bob" }),
    "invalid-scope",
  );
});

test("invitation email (owner decision 2026-10-11): an active person with an active invitation, or oneself as a test", () => {
  const f = fixture();
  const email = (target) =>
    decide(
      f,
      "admin.user.invitation-email",
      { target },
      { subjectId: target.id },
    );
  allowed(email(person("bob", { invited: true })));
  // Eligibility is not the question, as for the invitation itself.
  allowed(email(person("bob", { invited: true, eligibility: "unknown" })));
  denied(email(person("bob", { invited: false })), "state-conflict");
  denied(
    email(person("bob", { invited: true, status: "suspended" })),
    "state-conflict",
  );
  // Owner request 2026-10-12: an administrator emails themselves the
  // invitation as a test, invited or not.
  allowed(email(person("erin", { invited: false })));
  allowed(email(person("erin", { invited: true })));
  denied(email(person("bob")), "invalid-scope");
  denied(email(person("erin")), "invalid-scope");
  denied(email(person("bob", { invited: "yes" })), "invalid-scope");
  denied(decide(f, "admin.user.invitation-email"), "invalid-scope");
});

test("forced sign-out applies to anyone known, including oneself and suspended people", () => {
  const f = fixture();
  for (const [id, changes] of [
    ["bob", {}],
    ["erin", {}],
    ["carol", { status: "suspended", eligibility: "ineligible" }],
  ])
    allowed(
      decide(
        f,
        "admin.session.revoke",
        { target: person(id, changes) },
        { subjectId: id },
      ),
    );
});

test("granting the Atlas role: active, last-known-eligible colleagues only", () => {
  const f = fixture();
  const grant = (target, actor = "erin") =>
    decide(
      f,
      "admin.role.manage",
      { actor, target },
      {
        subjectId: target.id,
        granted: true,
      },
    );
  allowed(grant(person("bob")));
  // Already granted: allowed and a no-op for the service.
  allowed(
    grant(person("bob", { administrator: { group: false, atlas: true } })),
  );
  allowed(
    grant(person("erin", { administrator: { group: true, atlas: true } })),
  );
  denied(grant(person("erin")), "self-action");
  denied(
    grant(person("erin", { administrator: { group: true, atlas: false } })),
    "self-action",
  );
  for (const changes of [
    { status: "suspended" },
    { eligibility: "ineligible" },
    { eligibility: "unknown" },
    { status: "suspended", eligibility: "ineligible" },
  ])
    denied(grant(person("bob", changes)), "target-ineligible");
  for (const granted of [undefined, "true", 1, null])
    denied(
      decide(
        f,
        "admin.role.manage",
        { target: person("bob") },
        { subjectId: "bob", granted },
      ),
      "invalid-scope",
    );
});

test("removing the Atlas role: never group-based status, never the last administrator without a group", () => {
  const f = fixture();
  const revoke = (target, options = {}) =>
    decide(
      f,
      "admin.role.manage",
      { target, ...options },
      { subjectId: target.id, granted: false },
    );
  const atlas = (id, group = false) =>
    person(id, { administrator: { group, atlas: true } });
  // Group-only status cannot be removed in Atlas.
  denied(
    revoke(person("dana", { administrator: { group: true, atlas: false } })),
    "group-administrator",
  );
  // The Atlas grant of a group member can go; they stay administrator by group.
  allowed(revoke(atlas("dana", true), { remaining: 0 }));
  // Nothing to remove: allowed, a no-op.
  allowed(revoke(person("bob")));
  // No administrator group configured: never the last effective administrator.
  for (const remaining of [0, null, -1, 1.5, "1"])
    denied(
      revoke(atlas("erin"), {
        groupConfigured: false,
        admin: evidence(f, "erin", { source: "atlas-grant" }),
        remaining,
      }),
      "last-administrator",
    );
  allowed(
    revoke(atlas("erin"), {
      groupConfigured: false,
      admin: evidence(f, "erin", { source: "atlas-grant" }),
      remaining: 1,
    }),
  );
  allowed(revoke(atlas("bob"), { groupConfigured: false, remaining: 1 }));
  // With a configured group the group can always restore an administrator.
  allowed(revoke(atlas("erin"), { groupConfigured: true, remaining: 0 }));
});

test("administrator evidence still grants no content, whatever its source", () => {
  for (const source of ["administrator-group", "atlas-grant"]) {
    const f = fixture();
    f.facts.administrator = evidence(f, "erin", { source });
    for (const [action, resource, operation] of [
      ["folder.read", { kind: "folder", id: "team" }],
      ["document.read", d()],
      ["document.read", d("copy", "r4")],
      ["history.read", d("shared", "r8")],
      ["publication.read", { kind: "publication", id: "p7" }],
      ["export.create", d(), { acknowledgeUngoverned: true }],
    ])
      assert.equal(
        evaluatePolicy({
          actor: f.actors.erin,
          facts: f.facts,
          now: NOW,
          action,
          resource,
          operation,
        }).allowed,
        false,
        `${source} ${action}`,
      );
  }
});

test("a suspended owner counts as ineligible for orphan recovery; a suspended assignee is refused", () => {
  const recovery = (f, owner = "bob") => ({
    accessMode: "restricted",
    ownerIds: [owner],
    grants: [f.grant(owner, "folder-owner")],
  });
  // Dana, another administrator, made the suspension unless stated.
  const suspended = (f, id, suspendedBy = "dana") => {
    f.facts.subjects[id] = {
      ...f.facts.subjects[id],
      suspended: true,
      suspendedBy,
      verifiedAt: NOW - 1,
      expiresAt: NOW + 60,
    };
  };
  const run = (f, operation) =>
    evaluatePolicy({
      actor: f.actors.erin,
      facts: f.facts,
      now: NOW,
      action: "recovery.reassign",
      resource: { kind: "folder", id: "restricted" },
      operation,
    });
  const f = fixture();
  f.facts.administrator = evidence(f);
  // The directory still calls restricted-owner eligible; without the stored
  // suspension the folder is not orphaned.
  denied(run(f, recovery(f)), "owner-present");
  suspended(f, "restricted-owner");
  allowed(run(f, recovery(f)));
  // Suspension evidence must be fresh like any standing evidence.
  const stale = fixture();
  stale.facts.administrator = evidence(stale);
  suspended(stale, "restricted-owner");
  stale.facts.subjects["restricted-owner"].expiresAt = NOW;
  denied(run(stale, recovery(stale)), "policy-unavailable");
  // A suspended person never becomes the accountable owner.
  const g = fixture();
  g.facts.administrator = evidence(g);
  suspended(g, "restricted-owner");
  suspended(g, "bob");
  denied(run(g, recovery(g)), "ineligible-owner");
});

test("separation of duties: an administrator's own suspension never orphans a folder for them", () => {
  const recovery = (f, owner = "bob") => ({
    accessMode: "restricted",
    ownerIds: [owner],
    grants: [f.grant(owner, "folder-owner")],
  });
  const run = (f, actor = "erin") =>
    evaluatePolicy({
      actor: f.actors[actor],
      facts: f.facts,
      now: NOW,
      action: "recovery.reassign",
      resource: { kind: "folder", id: "restricted" },
      operation: recovery(f),
    });
  const withOwner = (changes) => {
    const f = fixture();
    f.facts.administrator = evidence(f);
    f.facts.subjects["restricted-owner"] = {
      ...f.facts.subjects["restricted-owner"],
      verifiedAt: NOW - 1,
      expiresAt: NOW + 60,
      ...changes,
    };
    return f;
  };
  // Erin suspended the owner herself: the suspension is no evidence for her,
  // whatever the rest of the evidence says, and nothing is reassigned.
  for (const changes of [
    { suspended: true, suspendedBy: "erin" },
    { suspended: true, suspendedBy: "erin", eligible: false },
    { suspended: true, suspendedBy: "erin", revoked: true },
  ])
    denied(run(withOwner(changes)), "separation-of-duties");
  // Suspension evidence must name who suspended the person.
  for (const suspendedBy of [undefined, null, "", 7])
    denied(
      run(withOwner({ suspended: true, suspendedBy })),
      "policy-unavailable",
    );
  // Another administrator's suspension counts for Erin.
  allowed(run(withOwner({ suspended: true, suspendedBy: "dana" })));
  // The directory's own proof that the owner left counts for everyone,
  // including the administrator who also suspended them: the service then
  // passes directory evidence, which carries no suspension.
  allowed(run(withOwner({ eligible: false })));
  // The directory still allows the owner: an owner is present.
  denied(run(withOwner({})), "owner-present");
  // The deciding administrator is the suspender only when the evidence
  // says so: Dana deciding on Erin's suspension is allowed.
  const h = withOwner({ suspended: true, suspendedBy: "erin" });
  h.facts.administrator = evidence(h, "dana");
  allowed(run(h, "dana"));
});

test("administrator authority: group membership or an active Atlas grant, never while suspended", async () => {
  const tenantId = "00000000-0000-4000-8000-000000000001",
    group = "00000000-0000-4000-8000-0000000000aa",
    actor = {
      id: "00000000-0000-4000-8000-000000000002",
      objectId: "00000000-0000-4000-8000-000000000003",
      tenantId,
      eligible: true,
      complete: true,
      identityVersion: "v",
      groupIds: [],
      verifiedAt: NOW - 1,
      expiresAt: NOW + 10,
    };
  const row = (changes = {}) => ({
    id: actor.id,
    tenantId,
    objectId: actor.objectId,
    displayName: "Erin",
    suspendedAt: null,
    atlasAdministrator: false,
    ...changes,
  });
  const tx = (value, reads = []) => ({
    subjects: {
      async get(id) {
        reads.push(id);
        if (value instanceof Error) throw value;
        return value;
      },
    },
  });
  const unconfigured = createAdministratorAuthority({ tenantId });
  assert.equal(unconfigured.groupConfigured, false);
  assert.equal(unconfigured.groupObjectId, null);
  const configured = createAdministratorAuthority({
    tenantId,
    groupEvidence: createGroupAdministratorEvidence({
      tenantId,
      groupObjectId: group,
    }),
  });
  assert.equal(configured.groupConfigured, true);
  assert.equal(configured.groupObjectId, group);
  // Atlas grant, read from the actor's own subject row in the transaction.
  const reads = [];
  assert.deepEqual(
    await unconfigured.evidence(tx(row({ atlasAdministrator: true }), reads), {
      actor,
      now: NOW,
    }),
    {
      tenantId,
      subjectId: actor.id,
      objectId: actor.objectId,
      identityVersion: "v",
      administrator: true,
      complete: true,
      source: "atlas-grant",
      verifiedAt: NOW - 1,
      expiresAt: NOW + 10,
    },
  );
  assert.deepEqual(reads, [actor.id]);
  // Group membership from verified evidence.
  const member = { ...actor, groupIds: [group] };
  assert.equal(
    (await configured.evidence(tx(row()), { actor: member, now: NOW }))?.source,
    "administrator-group",
  );
  assert.equal(await configured.evidence(tx(row()), { actor, now: NOW }), null);
  // Suspended: never, whatever the group or the grant says.
  for (const authority of [configured, unconfigured])
    assert.equal(
      await authority.evidence(
        tx(
          row({
            atlasAdministrator: true,
            suspendedAt: "2026-10-04T00:00:00Z",
          }),
        ),
        { actor: member, now: NOW },
      ),
      null,
    );
  // Mismatched rows, stale or incomplete actors, unknown subjects.
  for (const value of [
    row({ atlasAdministrator: true, tenantId: group }),
    row({ atlasAdministrator: true, objectId: group }),
    row({ atlasAdministrator: true, id: group }),
    null,
    Object.assign(new Error("missing"), { code: "not-found" }),
  ])
    assert.equal(
      await unconfigured.evidence(tx(value), { actor, now: NOW }),
      null,
    );
  for (const changes of [
    { expiresAt: NOW },
    { verifiedAt: NOW + 1 },
    { eligible: false },
    { revoked: true },
    { complete: false },
    { tenantId: group },
    { groupIds: undefined },
  ]) {
    const seen = [];
    assert.equal(
      await unconfigured.evidence(tx(row({ atlasAdministrator: true }), seen), {
        actor: { ...actor, ...changes },
        now: NOW,
      }),
      null,
    );
    assert.deepEqual(seen, [], "no store read for an unusable actor");
  }
  // A failing group seam is "not via the group"; store failures propagate.
  const throwing = createAdministratorAuthority({
    tenantId,
    groupEvidence: {
      configured: true,
      groupObjectId: group,
      check: async () => {
        throw new Error("seam");
      },
    },
  });
  assert.equal(
    (
      await throwing.evidence(tx(row({ atlasAdministrator: true })), {
        actor: member,
        now: NOW,
      })
    )?.source,
    "atlas-grant",
  );
  await assert.rejects(
    unconfigured.evidence(
      tx(Object.assign(new Error("db"), { code: "store-unavailable" })),
      { actor, now: NOW },
    ),
    (e) => e.code === "store-unavailable",
  );
});

test("credential revocation hooks: registered kinds sum, bad counts fail closed, none means zero", async () => {
  const empty = createCredentialRevocations();
  assert.deepEqual(empty.kinds(), []);
  assert.equal(
    await empty.revokeAll({}, { subjectId: "s", now: new Date() }),
    0,
  );
  assert.deepEqual(
    await empty.countActive({}, { subjectIds: ["a", "b"], now: new Date() }),
    [0, 0],
  );
  const registry = createCredentialRevocations();
  const calls = [];
  registry.register("api-key", {
    revokeAll: async (tx, input) => {
      calls.push(["revoke", tx, input]);
      return 2;
    },
    countActive: async (tx, { subjectIds }) => subjectIds.map((_, i) => i + 1),
  });
  registry.register("other-kind", {
    revokeAll: async () => 1,
    countActive: async (tx, { subjectIds }) => subjectIds.map(() => 0),
  });
  for (const [kind, hook] of [
    ["api-key", { revokeAll: async () => 0, countActive: async () => [] }],
    ["Bad", { revokeAll: async () => 0, countActive: async () => [] }],
    ["", { revokeAll: async () => 0, countActive: async () => [] }],
    ["missing-count", { revokeAll: async () => 0 }],
    ["missing-revoke", { countActive: async () => [] }],
  ])
    assert.throws(() => registry.register(kind, hook), /Invalid credential/);
  const tx = {};
  assert.equal(
    await registry.revokeAll(tx, {
      subjectId: "s",
      now: new Date(1),
      reason: "suspension",
    }),
    3,
  );
  assert.equal(calls[0][1], tx, "hooks run in the caller's transaction");
  assert.equal(calls[0][2].reason, "suspension");
  assert.deepEqual(
    await registry.countActive(tx, { subjectIds: ["a", "b"], now: new Date() }),
    [1, 2],
  );
  for (const bad of [
    -1,
    1.5,
    "2",
    null,
    undefined,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    const r = createCredentialRevocations();
    r.register("api-key", {
      revokeAll: async () => bad,
      countActive: async (tx, { subjectIds }) => subjectIds.map(() => bad),
    });
    await assert.rejects(
      r.revokeAll(tx, { subjectId: "s", now: new Date() }),
      (e) => e.code === "unavailable",
    );
    await assert.rejects(
      r.countActive(tx, { subjectIds: ["a"], now: new Date() }),
      (e) => e.code === "unavailable",
    );
  }
  const short = createCredentialRevocations();
  short.register("api-key", {
    revokeAll: async () => 0,
    countActive: async () => [1],
  });
  await assert.rejects(
    short.countActive(tx, { subjectIds: ["a", "b"], now: new Date() }),
    (e) => e.code === "unavailable",
  );
});

test("administration ETags are strong, If-Match compatible and distinct from aggregate ETags", () => {
  const tenantId = "00000000-0000-4000-8000-000000000001",
    id = "00000000-0000-4000-8000-000000000002";
  const tag = adminUserEtag({ tenantId, id, version: "1" });
  assert.equal(validateIfMatch(tag), tag);
  assert.notEqual(tag, adminUserEtag({ tenantId, id, version: "2" }));
  for (const kind of ["folder", "document", "proposal"])
    assert.notEqual(tag, aggregateEtag({ tenantId, kind, id, version: "1" }));
  for (const version of ["0", "01", 1, "", "1.0", "x"])
    assert.throws(
      () => adminUserEtag({ tenantId, id, version }),
      (e) => e.code === "invalid-input",
    );
  assert.throws(
    () => adminUserEtag({ tenantId, id: "x", version: "1" }),
    (e) => e.code === "invalid-input",
  );
});

test("administration text and response models are strict", () => {
  assert.equal(administrationText("Left the company", 500), "Left the company");
  assert.equal(administrationText("x".repeat(500), 500).length, 500);
  assert.equal(administrationText("😀".repeat(500), 500).length, 1000);
  for (const value of [
    "",
    " ",
    " 　",
    "x".repeat(501),
    "line\nbreak",
    "tab\there",
    "nul\u0000",
    "c1\u0085",
    "\ud800",
    7,
    null,
  ])
    assert.throws(
      () => administrationText(value, 500),
      (e) => e.code === "invalid-input",
      JSON.stringify(value),
    );
  const user = {
    id: "00000000-0000-4000-8000-000000000002",
    displayName: "Erin",
    status: "active",
    eligibility: "unknown",
    email: null,
    lastSignInAt: null,
    administrator: { group: false, atlas: true },
    activeSessions: 0,
    activeApiKeys: 0,
    suspendedAt: null,
    invitation: null,
    version: "3",
  };
  assert.equal(validateAdministrationModel("AdminUser", user), user);
  // DG-507: the stored sign-in address, or null; never left out.
  const withEmail = { ...user, email: "erin@example.test" };
  assert.equal(validateAdministrationModel("AdminUser", withEmail), withEmail);
  for (const email of [undefined, "", "ab", "x".repeat(255), 7])
    assert.throws(
      () => validateAdministrationModel("AdminUser", { ...user, email }),
      undefined,
      JSON.stringify(email),
    );
  // DG-130: an active invitation names when and by whom.
  const invited = {
    ...user,
    invitation: {
      invitedAt: "2026-10-11T08:00:00.000Z",
      invitedBy: { id: user.id, displayName: "Erin" },
    },
  };
  assert.equal(validateAdministrationModel("AdminUser", invited), invited);
  for (const invitation of [
    undefined,
    {},
    { invitedAt: "today", invitedBy: invited.invitation.invitedBy },
    { ...invited.invitation, extra: true },
  ])
    assert.throws(() =>
      validateAdministrationModel("AdminUser", { ...user, invitation }),
    );
  const entry = {
    type: "user",
    tenantId: "00000000-0000-4000-8000-0000000000aa",
    objectId: "00000000-0000-4000-8000-0000000000bb",
    displayName: "Eve Newcomer",
    mail: null,
    subjectId: null,
    access: "none",
  };
  assert.deepEqual(
    validateAdministrationModel("AdminDirectoryPage", { items: [entry] }),
    { items: [entry] },
  );
  for (const change of [
    { access: "maybe" },
    { type: "group" },
    { displayName: "" },
    { mail: "x".repeat(321) },
    { subjectId: "nope" },
    { extra: true },
  ])
    assert.throws(() =>
      validateAdministrationModel("AdminDirectoryPage", {
        items: [{ ...entry, ...change }],
      }),
    );
  assert.throws(() =>
    validateAdministrationModel("AdminDirectoryPage", {
      items: Array.from({ length: 26 }, () => entry),
    }),
  );
  for (const change of [
    { extra: true },
    { status: "deleted" },
    { eligibility: "maybe" },
    { activeSessions: -1 },
    { version: "0" },
    { administrator: { group: false } },
    { lastSignInAt: "yesterday" },
    { displayName: "" },
  ])
    assert.throws(
      () => validateAdministrationModel("AdminUser", { ...user, ...change }),
      (e) => e.code === "unavailable",
      JSON.stringify(change),
    );
  // DG-397 B3: an open email invitation, strict.
  const emailInvitation = {
    id: "00000000-0000-4000-8000-0000000000cc",
    email: "ivy@example.test",
    invitedBy: user.id,
    invitedByName: "Erin",
    invitedAt: "2026-11-30T08:00:00.000Z",
  };
  assert.deepEqual(
    validateAdministrationModel("EmailInvitationPage", {
      items: [emailInvitation, { ...emailInvitation, invitedByName: null }],
    }).items.length,
    2,
  );
  for (const change of [
    { extra: true },
    { email: "x" },
    { invitedAt: "today" },
    { invitedBy: "nope" },
    { invitedByName: undefined },
  ])
    assert.throws(
      () =>
        validateAdministrationModel("EmailInvitation", {
          ...emailInvitation,
          ...change,
        }),
      (e) => e.code === "unavailable",
      JSON.stringify(change),
    );
  assert.deepEqual(Object.values(ADMIN_AUDIT_ACTIONS).sort(), [
    "admin.audit.read",
    "admin.email-invitation.accept",
    "admin.email-invitation.cancel",
    "admin.email-invitation.create",
    "admin.role.grant",
    "admin.role.revoke",
    "admin.user.invitation-email",
    "admin.user.invite",
    "admin.user.sign-out",
    "admin.user.suspend",
    "admin.user.uninvite",
    "admin.user.unsuspend",
  ]);
  assert.deepEqual(Object.values(OPERATOR_AUDIT_ACTIONS).sort(), [
    "operator.role.grant",
    "operator.role.revoke",
  ]);
});

// DG-399 B2 (contract 1.48.0): with single sign-on an email invitation never carries a link, and
// only a Google sign-in with that address could use it. Without Google sign-in nothing ever could,
// so the services refuse it with email-invitations-off before any store work (no row, no audit).
// With Google, or under invitation admission, the request reaches the store as before.
test("DG-399 B2: email invitations under single sign-on without Google are refused before any store work", async () => {
  const tenantId = "00000000-0000-4000-8000-000000000001",
    actor = { id: "00000000-0000-4000-8000-000000000003", tenantId };
  let touched = 0;
  const reached = new Error("store reached");
  const store = {
    read: async () => {
      touched++;
      throw reached;
    },
    transaction: async () => {
      touched++;
      throw reached;
    },
  };
  const invite = (config) =>
    createAdminServices({
      store,
      tenantId,
      identityProvider: "better-auth",
      ...config,
    }).inviteEmail({
      actor,
      input: { email: "ivy@example.test" },
      requestId: "r",
    });
  for (const googleSignIn of [false, undefined]) {
    await assert.rejects(
      invite({ admissionPolicy: "directory-groups", googleSignIn }),
      (e) => e.name === "StoreError" && e.code === "email-invitations-off",
      String(googleSignIn),
    );
    // Refused whatever the address: the configuration decides, not the input.
    await assert.rejects(
      createAdminServices({
        store,
        tenantId,
        identityProvider: "better-auth",
        admissionPolicy: "directory-groups",
        googleSignIn,
      }).inviteEmail({ actor, input: {}, requestId: "r" }),
      (e) => e.code === "email-invitations-off",
    );
  }
  assert.equal(touched, 0, "no store work, so no row and no audit record");
  for (const config of [
    { admissionPolicy: "directory-groups", googleSignIn: true },
    { admissionPolicy: "invitation", googleSignIn: false },
    { admissionPolicy: "invitation", googleSignIn: true },
  ])
    await assert.rejects(
      invite(config),
      (e) => e === reached,
      JSON.stringify(config),
    );
  assert.equal(touched, 3);
});

test("administration services refuse malformed requests before any store work", async () => {
  const tenantId = "00000000-0000-4000-8000-000000000001",
    subjectId = "00000000-0000-4000-8000-000000000002",
    actor = { id: "00000000-0000-4000-8000-000000000003", tenantId };
  let touched = 0;
  const store = {
    read: async () => {
      touched++;
      throw new Error("store must not be reached");
    },
    transaction: async () => {
      touched++;
      throw new Error("store must not be reached");
    },
  };
  const services = createAdminServices({ store, tenantId });
  const tag = `"${"a".repeat(43)}"`;
  const refuses = async (promise, code) =>
    assert.rejects(promise, (e) => e.code === code);
  for (const input of [
    {},
    { reason: "" },
    { reason: " " },
    { reason: "x".repeat(501) },
    { reason: "two\nlines" },
    { reason: "\ud800" },
    { reason: 5 },
    { reason: "ok", extra: true },
    null,
    [],
  ])
    await refuses(
      services.suspend({
        actor,
        subjectId,
        input,
        ifMatch: tag,
        requestId: "r",
      }),
      "invalid-input",
    );
  await refuses(
    services.suspend({
      actor,
      subjectId,
      input: { reason: "ok" },
      requestId: "r",
    }),
    "precondition-required",
  );
  for (const ifMatch of ["*", 'W/"x"', '"short"', "unquoted"])
    await refuses(
      services.suspend({
        actor,
        subjectId,
        input: { reason: "ok" },
        ifMatch,
        requestId: "r",
      }),
      "invalid-input",
    );
  await refuses(
    services.suspend({
      actor,
      subjectId: "not-a-uuid",
      input: { reason: "ok" },
      ifMatch: tag,
      requestId: "r",
    }),
    "invalid-input",
  );
  await refuses(
    services.suspend({
      actor,
      subjectId,
      input: { reason: "ok" },
      ifMatch: tag,
      requestId: "bad\nid",
    }),
    "invalid-input",
  );
  await refuses(
    services.unsuspend({ actor, subjectId, requestId: "r" }),
    "precondition-required",
  );
  for (const input of [{}, { granted: "true" }, { granted: true, x: 1 }])
    await refuses(
      services.setAdministrator({
        actor,
        subjectId,
        input,
        ifMatch: tag,
        requestId: "r",
      }),
      "invalid-input",
    );
  for (const args of [
    { status: "deleted" },
    { limit: 0 },
    { limit: 101 },
    { limit: 1.5 },
    { position: "x" },
  ])
    await refuses(services.listUsers({ actor, ...args }), "invalid-input");
  await refuses(services.getUser({ actor, subjectId: "x" }), "invalid-input");
  await refuses(
    services.signOut({ actor, subjectId: "x", requestId: "r" }),
    "invalid-input",
  );
  const operator = {
    actor,
    objectId: subjectId,
    granted: true,
    reason: "Bootstrap",
    ticketReference: "OPS-1",
  };
  for (const change of [
    { objectId: "X" },
    { granted: "yes" },
    { reason: "" },
    { ticketReference: "t".repeat(201) },
  ])
    await refuses(
      services.operator.plan({ ...operator, ...change }),
      "invalid-input",
    );
  await refuses(
    services.operator.apply({
      ...operator,
      expectedPlanDigest: "sha256:nope",
      requestId: "r",
    }),
    "invalid-input",
  );
  assert.equal(touched, 0);
  assert.throws(
    () => createAdminServices({ store, tenantId, credentialRevocations: {} }),
    /credential revocation registry/,
  );
});

// DG-499: the audit export's filters and position are checked before any
// store work; a refused input reaches no transaction and writes no audit row.
test("DG-499: the audit export refuses bad filters, limits and positions before any store work", async () => {
  const tenantId = "00000000-0000-4000-8000-000000000001",
    actor = { id: "00000000-0000-4000-8000-000000000003", tenantId };
  let touched = 0;
  const reached = new Error("store reached");
  const store = {
    read: async () => {
      touched++;
      throw reached;
    },
    transaction: async () => {
      touched++;
      throw reached;
    },
  };
  const services = createAdminServices({ store, tenantId });
  const from = "2026-11-01T00:00:00Z",
    id = "00000000-0000-4000-8000-00000000c001";
  for (const change of [
    { from: undefined },
    { from: "2026-11-01" },
    { from: "yesterday" },
    { from: "2026-13-01T00:00:00Z" },
    { to: "2026-10-31T23:59:59Z" },
    { actionPrefix: "" },
    { actionPrefix: "x".repeat(129) },
    { actionPrefix: "admin\nuser" },
    { actionPrefix: 7 },
    { actorId: "nobody" },
    { limit: 0 },
    { limit: 101 },
    { limit: 1.5 },
    { position: { createdAt: from, id } },
    { position: { createdAt: from, id: "x", until: from } },
    { position: { createdAt: "now", id, until: from } },
    { position: { createdAt: from, id, until: from, extra: 1 } },
  ])
    await assert.rejects(
      services.listAudit({ actor, from, requestId: "r", ...change }),
      (e) => e.name === "StoreError" && e.code === "invalid-input",
      JSON.stringify(change),
    );
  assert.equal(touched, 0);
  // A good request reaches the store.
  await assert.rejects(
    services.listAudit({
      actor,
      from,
      to: "2026-12-01T00:00:00.123456+01:00",
      actionPrefix: "admin._x%\\",
      actorId: actor.id,
      position: { createdAt: "2026-11-02T00:00:00.000001Z", id, until: from },
      limit: 100,
      requestId: "r",
    }),
    reached,
  );
  assert.equal(touched, 1);
});

test("DG-615 milestone 4: an administrator may erase any workspace person's answers, a non-administrator never", () => {
  const f = fixture();
  const action = "admin.user.answers.erase";
  for (const source of ["administrator-group", "atlas-grant"]) {
    const admin = evidence(f, "erin", { source });
    // Active, suspended, oneself: the administrator check is the whole rule.
    allowed(
      decide(f, action, { admin, target: person("bob") }, { subjectId: "bob" }),
    );
    allowed(
      decide(
        f,
        action,
        { admin, target: person("bob", { status: "suspended" }) },
        { subjectId: "bob" },
      ),
    );
    allowed(
      decide(
        f,
        action,
        { admin, target: person("erin") },
        { subjectId: "erin" },
      ),
    );
  }
  // It always names its person, and only one of this workspace.
  denied(decide(f, action, { target: person("bob") }, {}), "invalid-scope");
  denied(
    decide(
      f,
      action,
      { target: person("bob", { tenantId: "other" }) },
      { subjectId: "bob" },
    ),
    "invalid-scope",
  );
  denied(decide(f, action, {}, { subjectId: "bob" }), "not-found");
  denied(
    decide(
      f,
      action,
      { admin: null, target: person("bob") },
      { subjectId: "bob" },
    ),
    "gate-closed",
  );
});
