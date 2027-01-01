import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import {
  validateIdentityConfig,
  REVOCATION_LIMITS,
  SESSION_EVIDENCE_REUSE,
} from "../../server/managed/identity-config.mjs";
import { sessionAccess } from "../../server/managed/identity.mjs";
import {
  actingPerson,
  withActingScope,
} from "../../server/managed/acting-person.mjs";
import {
  createServiceContext,
  operationMutates,
} from "../../server/managed/service-context.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import {
  createManagedReadServices,
  READ_ONLY_REFUSED_CAPABILITIES,
} from "../../server/managed/read-services.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { POLICY_ACTIONS } from "../../server/managed/policy.mjs";
import managedApi from "../../schema/managed-api.v1.json" with { type: "json" };
import {
  configInput,
  groupId,
  identityHarness,
  objectId,
  tenantId,
} from "./helpers/identity-harness.mjs";

const MIN = 60000;
const rejects = (promise, code) =>
  assert.rejects(promise, (error) => error.code === code);
// Long sessions so only the eligibility window decides; clock is injected.
const long = { absoluteSessionMs: 6 * 3600000, idleSessionMs: 6 * 3600000 };
const tokens = (result) => ({
  sessionToken: result.cookies[0].value,
  csrfToken: result.cookies[1].value,
});
const outage = (h, on = true) => {
  h.controls.pageFailure = on ? 1 : 0;
};

// Wraps the harness storage the way PostgreSQL behaves: tx.write() refuses in
// read transactions, and every repository call other than the session recheck
// is recorded, so a refused mutation is proven to touch nothing else.
function serviceStore(store) {
  const touched = [];
  const wrap = (tx, writable) => ({
    canWrite() {
      return Boolean(writable);
    },
    write() {
      if (!writable) throw new StoreError("read-only-transaction");
    },
    sessions: { getValid: (input) => tx.sessions.getValid(input) },
    subjects: { get: (id) => tx.subjects.get(id) },
    readModels: {
      withMetadataBudget: () => ({
        subjects: { get: ({ id }) => tx.subjects.get(id) },
        metadataConsumption: () => ({ total: 0 }),
      }),
    },
    audit: {
      append: () => touched.push("audit"),
    },
    documents: {
      save: () => touched.push("document"),
    },
  });
  return {
    touched,
    read: (fn) => store.read((tx) => fn(wrap(tx, false))),
    transaction: (fn) => store.transaction((tx) => fn(wrap(tx, true))),
  };
}
// A representative command: authenticate first, then write and audit.
async function command(c, actor) {
  return c.store.transaction(async (tx) => {
    await c.authenticate(tx, actor);
    tx.documents.save();
    tx.audit.append();
    return "written";
  });
}
const read = (c, actor) =>
  c.store.read(async (tx) => {
    await c.authenticate(tx, actor);
    return "read";
  });

function setup() {
  const h = identityHarness({ input: long });
  const store = serviceStore(h.store);
  const c = createServiceContext({ store, tenantId, clock: h.store.clock });
  return { h, store, c };
}

test("configuration defaults to the decided window and rejects anything looser", () => {
  const config = validateIdentityConfig(configInput);
  assert.equal(config.recheckWindowMs, 900000);
  assert.equal(config.outageGraceMs, 3600000);
  assert.deepEqual(REVOCATION_LIMITS, {
    recheckWindowMs: 900000,
    outageGraceMs: 3600000,
  });
  const stricter = validateIdentityConfig({
    ...configInput,
    recheckWindowMs: 300000,
    outageGraceMs: 0,
  });
  assert.equal(stricter.recheckWindowMs, 300000);
  assert.equal(stricter.outageGraceMs, 0);
  for (const bad of [
    { recheckWindowMs: 900001 },
    { recheckWindowMs: 0 },
    { recheckWindowMs: 1.5 },
    { recheckWindowMs: "900000" },
    { outageGraceMs: 3600001 },
    { outageGraceMs: -1 },
    { outageGraceMs: null },
    // A live check's evidence may not outlive the re-check window.
    { recheckWindowMs: 5000, evidenceMaxAgeMs: 10000 },
  ])
    assert.throws(
      () => validateIdentityConfig({ ...configInput, ...bad }),
      (error) => error.code === "identity-unavailable",
    );
});

test("fresh evidence gives full access; an outage inside 15 minutes stays fresh", async () => {
  const { h, store, c } = setup();
  const input = tokens(await h.login());
  const live = await h.identity.authenticate(input);
  assert.equal(sessionAccess(live, h.store.clock()), "full");
  assert.equal(await command(c, live), "written");
  h.advance(14 * MIN);
  outage(h);
  const actor = await h.identity.authenticate(input);
  assert.equal(actor.verifiedAt, live.verifiedAt);
  assert.equal(actor.writableUntil, live.verifiedAt + 15 * MIN);
  assert.equal(sessionAccess(actor, h.store.clock()), "full");
  assert.equal(await read(c, actor), "read");
  assert.equal(await command(c, actor), "written");
  assert.deepEqual(store.touched, ["document", "audit", "document", "audit"]);
});

test("outage at 16 minutes: reads continue, every mutation is refused before any write", async () => {
  const { h, store, c } = setup();
  const input = tokens(await h.login());
  h.advance(16 * MIN);
  outage(h);
  const actor = await h.identity.authenticate(input);
  assert.equal(sessionAccess(actor, h.store.clock()), "read-only");
  assert.equal(await read(c, actor), "read");
  const commits = h.store.state.commits;
  await rejects(command(c, actor), "session-read-only");
  // refresh() is the second centralized entry and refuses the same way.
  await rejects(
    c.store.transaction(async (tx) => {
      const state = await c.store.read((r) => c.authenticate(r, actor));
      await c.refresh(tx, actor, state);
      tx.audit.append();
    }),
    "session-read-only",
  );
  // An explicit non-store effect (a download) is refused inside a read.
  await rejects(
    c.store.read((tx) => c.authenticate(tx, actor, { effect: "mutation" })),
    "session-read-only",
  );
  assert.deepEqual(store.touched, []);
  // The memory store counts committed transactions; refusals rolled back.
  assert.equal(h.store.state.commits, commits);
  // The refusal is sanitized: no cause, SQL, group, token data or evidence
  // time, and it is published as 503 `session-read-only`, distinct from an
  // identity outage's `service-unavailable`.
  const error = await command(c, actor).catch((e) => e);
  assert.equal(error.status, 503);
  assert.deepEqual(Object.keys(error).sort(), ["code", "name", "status"]);
  assert.equal(error.message, "session-read-only");
  assert.deepEqual(publicError(error), {
    status: 503,
    code: "session-read-only",
    message: "The session is read-only until identity can be verified again.",
  });
});

test("outage beyond window plus one hour is refused until a check succeeds; recovery restores writes", async () => {
  const { h, c } = setup();
  const input = tokens(await h.login());
  h.advance(74 * MIN);
  outage(h);
  const late = await h.identity.authenticate(input);
  assert.equal(sessionAccess(late, h.store.clock()), "read-only");
  h.advance(1 * MIN + 1);
  // The actor obtained in grace cannot be used after the hard limit either.
  await rejects(read(c, late), "authentication-required");
  await rejects(h.identity.authenticate(input), "identity-unavailable");
  h.advance(30 * MIN);
  await rejects(h.identity.authenticate(input), "identity-unavailable");
  outage(h, false);
  const recovered = await h.identity.authenticate(input);
  assert.equal(sessionAccess(recovered, h.store.clock()), "full");
  assert.equal(await command(c, recovered), "written");
  // The recovery check is persisted: a new outage is fresh again.
  h.advance(10 * MIN);
  outage(h);
  const after = await h.identity.authenticate(input);
  assert.equal(after.verifiedAt, recovered.verifiedAt);
  assert.equal(sessionAccess(after, h.store.clock()), "full");
});

test("positive loss of eligibility revokes every session of the user at once, even inside the window", async () => {
  const { h, c } = setup();
  const first = tokens(await h.login());
  const second = tokens(await h.login());
  const actor = await h.identity.authenticate(first);
  h.advance(1 * MIN);
  h.controls.pages = [{ value: [] }];
  await rejects(h.identity.authenticate(first), "authentication-required");
  // The other session is revoked in storage, so an outage cannot keep it.
  outage(h);
  await rejects(h.identity.authenticate(second), "authentication-required");
  await rejects(read(c, actor), "authentication-required");
  for (const session of h.store.state.sessions.values())
    assert.ok(session.revokedAt);
});

test("session evidence reuse defaults to the decided ten minutes and rejects anything looser", () => {
  const config = validateIdentityConfig({
    ...configInput,
    sessionEvidenceReuseMs: undefined,
  });
  assert.equal(config.sessionEvidenceReuseMs, 600000);
  assert.deepEqual(SESSION_EVIDENCE_REUSE, {
    reuseMs: 600000,
    marginMs: 60000,
  });
  assert.equal(
    validateIdentityConfig({ ...configInput, sessionEvidenceReuseMs: 0 })
      .sessionEvidenceReuseMs,
    0,
  );
  for (const sessionEvidenceReuseMs of [600001, -1, 1.5, null, "600000"])
    assert.throws(() =>
      validateIdentityConfig({ ...configInput, sessionEvidenceReuseMs }),
    );
});

test("a session works on its last successful check for the reuse window, then asks again", async () => {
  const h = identityHarness({
    input: { ...long, sessionEvidenceReuseMs: 10 * MIN },
  });
  const input = tokens(await h.login());
  const signedIn = h.controls.graphReads;
  h.advance(1 * MIN);
  const reused = await h.identity.authenticate(input);
  assert.equal(h.controls.graphReads, signedIn);
  // Reused evidence authorizes like a live check, for the window plus margin.
  assert.equal(sessionAccess(reused, h.store.clock()), "full");
  assert.equal(reused.expiresAt, reused.verifiedAt + 11 * MIN);
  assert.equal(reused.writableUntil, reused.expiresAt);
  h.advance(9 * MIN);
  const due = await h.identity.authenticate(input);
  assert.ok(h.controls.graphReads > signedIn);
  assert.ok(due.verifiedAt > reused.verifiedAt);
  // A loss is found at the next due check, and revokes at once.
  h.controls.pages = [{ value: [] }];
  h.advance(5 * MIN);
  const before = h.controls.graphReads;
  await h.identity.authenticate(input);
  assert.equal(h.controls.graphReads, before);
  h.advance(5 * MIN);
  await rejects(h.identity.authenticate(input), "authentication-required");
  for (const session of h.store.state.sessions.values())
    assert.ok(session.revokedAt);
});

test("reused evidence never outlasts a shared revocation or the re-check window", async () => {
  const h = identityHarness({
    input: { ...long, sessionEvidenceReuseMs: 10 * MIN },
  });
  const input = tokens(await h.login());
  const [subject] = [...h.store.state.subjects.values()];
  await h.store.transaction((tx) =>
    tx.sessions.revokeSubject({
      subjectId: subject.id,
      now: new Date(h.store.clock()),
    }),
  );
  h.advance(1 * MIN);
  await rejects(h.identity.authenticate(input), "authentication-required");
  // A window shorter than reuse plus margin bounds the reuse instead.
  const short = identityHarness({
    input: {
      ...long,
      recheckWindowMs: 5 * MIN,
      sessionEvidenceReuseMs: 10 * MIN,
    },
  });
  const again = tokens(await short.login());
  short.advance(1 * MIN);
  const reused = await short.identity.authenticate(again);
  assert.ok(reused.expiresAt <= reused.verifiedAt + 5 * MIN);
  short.advance(3 * MIN);
  const reads = short.controls.graphReads;
  await short.identity.authenticate(again);
  assert.ok(short.controls.graphReads > reads);
});

test("guest, disabled and Graph-confirmed deleted users are losses; every other Graph failure is an outage", async () => {
  for (const loss of ["guest", "disabled", "deleted"]) {
    const h = identityHarness({ input: long });
    const input = tokens(await h.login());
    if (loss === "guest")
      h.controls.user = { ...h.controls.user, userType: "Guest" };
    if (loss === "disabled")
      h.controls.user = { ...h.controls.user, accountEnabled: false };
    if (loss === "deleted") {
      h.controls.userStatus = 404;
      h.controls.userBody = {
        error: { code: "Request_ResourceNotFound", message: "x" },
      };
    }
    await rejects(h.identity.authenticate(input), "authentication-required");
    // Revoked: a later outage cannot carry the session.
    h.controls.userStatus = 500;
    await rejects(h.identity.authenticate(input), "authentication-required");
  }
  const h = identityHarness({ input: long });
  const input = tokens(await h.login());
  for (const [status, body] of [
    [404, {}],
    [404, { error: { code: "ResourceNotFound" } }],
    [404, "not json"],
    [403, {}],
    [429, {}],
    [500, {}],
    [503, {}],
  ]) {
    h.controls.userStatus = status;
    h.controls.userBody = body;
    const actor = await h.identity.authenticate(input);
    assert.equal(sessionAccess(actor, h.store.clock()), "full", `${status}`);
  }
});

test("eligibility is decided by the complete membership listing before display validation", async () => {
  const many = (n, offset = 0) => ({
    value: Array.from({ length: n }, (_, i) => ({
      id: `44444444-4444-4444-8444-${String(offset + i).padStart(12, "0")}`,
      "@odata.type": "#microsoft.graph.group",
    })),
  });
  // An ineligible user whose display name is invalid is still a definitive
  // loss (revocation): eligibility is decided before display validation.
  {
    const h = identityHarness({ input: long });
    const input = tokens(await h.login());
    h.controls.pages = [many(1)];
    h.controls.user = { ...h.controls.user, displayName: "bad\u0000name" };
    await rejects(h.identity.authenticate(input), "authentication-required");
    assert.ok(
      [...h.store.state.sessions.values()].every((s) => s.revokedAt),
      "revoked",
    );
  }
  // Without checkMemberGroups (GroupMember.Read.All) the listing is the only
  // membership answer, so its bounds are an outage for every user, eligible
  // or not (residual, docs/managed-identity.md, G-REVOCATION).
  for (const make of [
    (h) => (h.controls.pages = [many(60)]), // maxGraphResults 50
    (h) =>
      (h.controls.pages = Array.from({ length: 9 }, (_, i) => ({
        ...many(1, i),
        "@odata.nextLink": `https://graph.microsoft.com/v1.0/users/${h.controls.user.id}/transitiveMemberOf?$skiptoken=${i + 1}`,
      }))), // maxGraphPages 5
    (h) => {
      const eligible = h.controls.pages[0].value[0];
      h.controls.pages = [{ value: [eligible, ...many(60).value] }];
    },
  ]) {
    const h = identityHarness({ input: long });
    const input = tokens(await h.login());
    make(h);
    h.advance(16 * MIN);
    const actor = await h.identity.authenticate(input);
    assert.equal(sessionAccess(actor, h.store.clock()), "read-only");
    assert.ok(
      [...h.store.state.sessions.values()].every((s) => !s.revokedAt),
      "not revoked",
    );
  }
});

test("direct mode: nested-only membership is a loss from the complete direct listing", async () => {
  const h = identityHarness({ input: { ...long, membershipMode: "direct" } });
  const input = tokens(await h.login());
  // No group in the direct listing (a nested membership is not listed).
  h.controls.pages = [{ value: [] }];
  await rejects(h.identity.authenticate(input), "authentication-required");
});

test("every configured group is matched against the listing; checkMemberGroups is never called", async () => {
  const groups = Array.from(
    { length: 25 },
    (_, i) => `55555555-5555-4555-8555-${String(i).padStart(12, "0")}`,
  );
  const h = identityHarness({
    input: {
      ...long,
      eligibilityGroupIds: [...groups, configInput.eligibilityGroupIds[0]],
    },
  });
  const paths = [];
  h.controls.onGraph = (target) => paths.push(target.pathname);
  await h.login();
  assert.deepEqual(paths, [
    `/v1.0/users/${h.controls.user.id}`,
    `/v1.0/users/${h.controls.user.id}/transitiveMemberOf`,
  ]);
});

test("a sign-in whose evidence predates a revocation cannot create a session", async () => {
  const h = identityHarness({ input: long });
  const first = tokens(await h.login());
  const slot = identityHarness({ input: long, store: h.store });
  const inspect = h.directory.inspect;
  // Slot B observes the loss after slot A's sign-in already read the
  // directory but before slot A's session transaction.
  h.directory.inspect = async (...args) => {
    const evidence = await inspect(...args);
    slot.controls.pages = [{ value: [] }];
    await rejects(slot.identity.authenticate(first), "authentication-required");
    return evidence;
  };
  const before = h.store.state.sessions.size;
  await rejects(h.login(), "authentication-required");
  assert.equal(h.store.state.sessions.size, before);
  h.directory.inspect = inspect;
  // Evidence newer than the revocation signs in normally. Each harness keeps
  // its own injected clock (slot B started later), so move well past it.
  h.advance(60000);
  const again = tokens(await h.login());
  assert.equal(
    sessionAccess(await h.identity.authenticate(again), h.store.clock()),
    "full",
  );
});

test("touch refuses to persist evidence checked at or before a recorded revocation", async () => {
  const h = identityHarness({ input: long });
  const logged = await h.login();
  const [subject] = [...h.store.state.subjects.values()];
  const now = h.store.clock();
  await h.store.transaction((tx) =>
    tx.sessions.revokeSubject({ subjectId: subject.id, now: new Date(now) }),
  );
  const session = h.store.state.sessions.get(logged.actor.sessionId);
  // Re-open the row to isolate the marker check from session revocation.
  session.revokedAt = undefined;
  const touch = (checkedAt) =>
    h.store.transaction((tx) =>
      tx.sessions.touch({
        id: session.id,
        version: session.version,
        idleExpiresAt: new Date(now + 1000),
        now: new Date(now),
        eligibility: {
          checkedAt: new Date(checkedAt),
          identityVersion: "v",
          groupIds: [],
        },
      }),
    );
  assert.equal(await touch(now), null);
  assert.ok(await touch(now + 1));
});

test("persisted evidence is bound to the current membership configuration", async () => {
  for (const change of [
    { membershipMode: "direct" },
    {
      eligibilityGroupIds: [
        configInput.eligibilityGroupIds[0],
        "66666666-6666-4666-8666-666666666666",
      ],
    },
  ]) {
    const h = identityHarness({ input: long });
    const input = tokens(await h.login());
    // Another slot (or a redeploy) with changed configuration, during an
    // outage, cannot reuse the evidence even inside the window.
    const changed = identityHarness({
      input: { ...long, ...change },
      store: h.store,
    });
    outage(changed);
    await rejects(changed.identity.authenticate(input), "identity-unavailable");
    // Unchanged configuration still accepts the same evidence.
    outage(h);
    assert.ok(await h.identity.authenticate(input));
  }
  // A tampered persisted row fails closed as well.
  const h = identityHarness({ input: long });
  const input = tokens(await h.login());
  for (const session of h.store.state.sessions.values())
    session.eligibilityGroupIds = [
      ...session.eligibilityGroupIds,
      "77777777-7777-4777-8777-777777777777",
    ];
  outage(h);
  await rejects(h.identity.authenticate(input), "identity-unavailable");
});

test("Session v2 reports write capabilities unavailable only during read-only grace", async () => {
  const { h, store } = setup();
  const readServices = createManagedReadServices({
    store: {
      read: (fn) =>
        store.read((tx) =>
          fn({
            ...tx,
            policyEpoch: "1",
            readModels: {
              withMetadataBudget: () => ({
                subjects: {
                  get: ({ id }) => h.store.read((r) => r.subjects.get(id)),
                },
                metadataConsumption: () => ({ total: 0, headers: 0 }),
              }),
            },
          }),
        ),
    },
    clock: h.store.clock,
    tenantId,
  });
  const session = (actor) =>
    readServices.session({ actor, deploymentRole: "employee" });
  const input = tokens(await h.login());
  const fresh = await session(await h.identity.authenticate(input));
  assert.deepEqual(fresh.capabilities, {
    "session.read": { allowed: true, reason: "allowed" },
  });
  // Inside the window an outage is still full access.
  h.advance(14 * MIN);
  outage(h);
  assert.deepEqual(
    (await session(await h.identity.authenticate(input))).capabilities,
    fresh.capabilities,
  );
  h.advance(2 * MIN);
  const grace = await session(await h.identity.authenticate(input));
  validateManagedModel("Session", grace);
  assert.deepEqual(grace.capabilities["session.read"], {
    allowed: true,
    reason: "allowed",
  });
  const refused = Object.keys(grace.capabilities).filter(
    (name) => name !== "session.read",
  );
  assert.deepEqual(refused, [...READ_ONLY_REFUSED_CAPABILITIES]);
  for (const name of refused)
    assert.deepEqual(grace.capabilities[name], {
      allowed: false,
      reason: "unavailable",
    });
  // Non-leaking: nothing beyond the Session v2 shape, no evidence times.
  assert.deepEqual(Object.keys(grace).sort(), Object.keys(fresh).sort());
  assert.doesNotMatch(JSON.stringify(grace), /outage|grace|directory|graph/i);
  // Recovery restores the plain session.
  outage(h, false);
  assert.deepEqual(
    (await session(await h.identity.authenticate(input))).capabilities,
    fresh.capabilities,
  );
});

test("the read-only capability list is exactly the gated write-type policy actions", () => {
  const capabilities = Object.keys(
    managedApi.components.schemas.Capabilities.properties,
  );
  const reasons =
    managedApi.components.schemas.Capability.properties.reason.enum;
  assert.ok(reasons.includes("unavailable"));
  for (const name of READ_ONLY_REFUSED_CAPABILITIES) {
    assert.ok(POLICY_ACTIONS.includes(name), name);
    assert.ok(capabilities.includes(name), name);
  }
  // folder.delete (DG-73) is a policy action but not a Session capability:
  // the UI parses Session capabilities against an exact list. Its grace
  // refusal is the service's own session-read-only, like every write. DG-591:
  // the two download actions are none either; a table's own route answers them.
  assert.deepEqual(
    POLICY_ACTIONS.filter((name) => !capabilities.includes(name)),
    [
      "folder.delete",
      "table.download",
      "table.download.manage",
      // DG-590: a right to one form, which the form's own route answers; no
      // workspace-wide capability says anything about it.
      "form.answer",
      // DG-590: asked by the server alone when it reads a table's private
      // answers; nobody is offered it and no screen asks for it.
      "form.answers.read",
    ],
  );
  // Reads, subscriptions, public probes and the disabled hosted MCP stay out.
  const kept = POLICY_ACTIONS.filter(
    (name) =>
      capabilities.includes(name) &&
      !READ_ONLY_REFUSED_CAPABILITIES.includes(name),
  );
  assert.deepEqual(kept, [
    "health.public",
    "version.public",
    "session.read",
    "folder.list",
    "folder.read",
    "document.read",
    "document.deleted.read",
    "proposal.read",
    "publication.read",
    "history.read",
    "asset.read",
    "event.subscribe",
    "audit.read",
    "reference.read",
    "spec.evaluate",
    "mcp.connect",
  ]);
});

test("sessionAccess and recheckSession fail closed without a server-built writableUntil", async () => {
  assert.equal(sessionAccess({ writableUntil: 10 }, 9), "full");
  assert.equal(sessionAccess({ writableUntil: 10 }, 10), "read-only");
  assert.equal(sessionAccess({ writableUntil: Number.NaN }, 0), "read-only");
  assert.equal(sessionAccess({}, 0), "read-only");
  assert.equal(sessionAccess(undefined, 0), "read-only");
  const { h, c } = setup();
  const input = tokens(await h.login());
  const actor = await h.identity.authenticate(input);
  const { writableUntil, ...without } = actor;
  assert.ok(Number.isFinite(writableUntil));
  await rejects(read(c, without), "authentication-required");
  await rejects(
    read(c, { ...actor, writableUntil: actor.expiresAt + 1 }),
    "authentication-required",
  );
  assert.equal(operationMutates({}, undefined), true);
  assert.equal(operationMutates({ write() {} }, undefined), true);
  assert.equal(
    operationMutates(
      {
        write() {
          throw new StoreError("read-only-transaction");
        },
      },
      undefined,
    ),
    false,
  );
  assert.throws(
    () => operationMutates({ write() {} }, "read"),
    (error) => error.code === "invalid-input",
  );
});

// ---------------------------------------------------------------------------
// Static inventory of every write transaction in the managed runtime.
//
// What it proves: every `.transaction(` call site under server/managed/
// (including routes/ and repositories/) is either classified here as an
// identity-layer exemption with a stated reason, or reaches the service
// context gate (`c.authenticate(tx` / `c.refresh(tx`) through its own body or
// through same-module helpers, with no repository call on `tx` before it
// except the allow-listed transaction-scoped advisory lock. A new site fails
// until it is classified. A helper whose gate is conditional (for example
// folder-services `manager(tx, actor, id, authenticated)` uses
// `authenticated ?? (await c.authenticate(tx, …))`) is never accepted as the
// gate, because the text scan cannot prove the caller's state came from the
// same transaction; such sites must gate directly. What it does not prove:
// runtime behaviour of each service in grace (covered for the gate itself
// above and on PostgreSQL in the identity and write-route integration
// tests), that a direct gate is unconditional at runtime (an early `return`
// or `if` around it is not detected), or code reached through dynamic
// dispatch the text scan cannot follow.
// ---------------------------------------------------------------------------
function balanced(source, open) {
  const pairs = { "(": ")", "{": "}" };
  const close = pairs[source[open]];
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === "/" && source[i + 1] === "/") {
      i = source.indexOf("\n", i);
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i = source.indexOf("*/", i) + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i++; source[i] !== ch; i++) if (source[i] === "\\") i++;
      continue;
    }
    if (ch === source[open]) depth++;
    else if (ch === close && --depth === 0) return source.slice(open + 1, i);
  }
  throw new Error("unbalanced source");
}
function functionBody(source, name) {
  const at = source.search(new RegExp(`function ${name}\\(`));
  if (at < 0) return null;
  const params = source.indexOf("(", at);
  const after = params + balanced(source, params).length + 2;
  return balanced(source, source.indexOf("{", after));
}
const gatePattern = /\bc\.(?:authenticate|refresh)\(\s*tx\b/;
const conditionalGatePattern =
  /(?:\?\?|\|\||\?)\s*\(?\s*(?:await\s+)?c\.(?:authenticate|refresh)\(\s*tx\b/;
const helperPattern = /\b([A-Za-z_$][\w$]*(?:\.[\w$]+)*)\(\s*tx\b/g;
// A helper reached from another module, resolved to its defining module.
const crossModule = {
  "content.preparedCommands.execute": ["content-services.mjs", "execute"],
};
// Exact pre-gate calls allowed, matched against the single call text only.
const preGateAllowed = [/^tx\.imports\.lockKey\($/];
function repositoryCallsBeforeGate(prefix) {
  return [...prefix.matchAll(/\btx\.[\w.]+\(/g)]
    .map((m) => m[0])
    .filter((call) => !preGateAllowed.some((p) => p.test(call)));
}
function preGate(text, file, sources, depth = 0) {
  assert.ok(depth < 5, `${file}: helper chain too deep`);
  const gate = text.search(gatePattern);
  for (const match of text.matchAll(helperPattern)) {
    if (gate >= 0 && match.index > gate) break;
    const name = match[1];
    if (/^c\.(authenticate|refresh)$/.test(name)) continue;
    const args = balanced(text, match.index + match[0].indexOf("("));
    const inArgs = args.search(gatePattern);
    if (inArgs >= 0) return text.slice(0, match.index) + args.slice(0, inArgs);
    const [helperFile, helperName] = crossModule[name] ?? [
      file,
      name.split(".").at(-1),
    ];
    const body = functionBody(sources[helperFile], helperName);
    assert.ok(body, `${file}: cannot follow ${name}(tx …) to a gate`);
    // A helper that only authenticates when the caller passes no state (for
    // example `authenticated ?? (await c.authenticate(tx, …))`) cannot be
    // trusted from text: the caller might pass state from another
    // transaction. Such a helper never counts as the gate.
    assert.doesNotMatch(
      body,
      conditionalGatePattern,
      `${file}: ${name}(tx …) gates only conditionally`,
    );
    return (
      text.slice(0, match.index) + preGate(body, helperFile, sources, depth + 1)
    );
  }
  assert.ok(gate >= 0, `${file}: write transaction without a gate`);
  return text.slice(0, gate);
}
// Identity-layer sites. identity.mjs establishes and ends sessions; it is the
// layer the service context builds on, so it cannot call that gate itself.
const identityExemptions = [
  [
    /tx\.loginAttempts\.create\(/,
    "anonymous sign-in start; no session or actor exists yet",
  ],
  [
    /tx\.loginAttempts\.consume\(/,
    "one-use consumption of a sign-in attempt before token exchange",
  ],
  [
    /tx\.subjects\.upsert\(/,
    "session creation from a live directory check in this request, refused when the evidence predates a recorded revocation; never uses persisted outage evidence",
  ],
  [
    /tx\.sessions\.touch\(/,
    "authentication itself: idle extension so grace reads continue; eligibility evidence is persisted only from a live successful (request or background) check",
  ],
  [
    /tx\.sessions\.revokeSubject\(/,
    "positive loss of eligibility; reduces access and must run at any time",
  ],
  [
    /tx\.sessions\.getValid\([^]*tx\.sessions\.revoke\(/,
    "logout; reduces access and must run at any time",
  ],
  [
    /trx\s*\.create\(\{\s*model: "user"[^]*trx\.create\(\{\s*model: "account"[^]*admission\.admit\(/,
    "invitation acceptance (DG-398): the engine's user and password account for a person the Atlas admission admits in the same transaction, through its own reviewed subjects.upsert site; issues no session",
  ],
  [
    /tx\.sessions\.revokeAll\(/,
    "password reset sign-out (DG-398): ends every Atlas session of the person; reduces access and must run at any time",
  ],
];
// API key authentication sites. api-keys.mjs is the identity layer for the
// personal API key credential, so its authentication cannot call the gate;
// its key-management services (create, revoke) gate like any other service.
const apiKeyExemptions = [
  [
    /^\s*async\s*\(tx\)\s*=>\s*tx\.apiKeys\.recordUse\(/,
    "API key authentication itself: last use, and evidence persisted only from a live successful check; refused for a revoked, expired or suspended key and for evidence not newer than a recorded loss",
  ],
  [
    /tx\.apiKeys\.revokeAll\([^]*tx\.sessions\.revokeSubject\(/,
    "positive loss of eligibility seen through an API key; reduces access and must run at any time",
  ],
];
async function managedSources() {
  const root = new URL("../../server/managed/", import.meta.url);
  const sources = {};
  for (const entry of await readdir(root, { recursive: true }))
    if (entry.endsWith(".mjs"))
      sources[entry] = await readFile(new URL(entry, root), "utf8");
  return sources;
}
test("the inventory scan rejects ungated, pre-gate and conditionally gated writes", () => {
  const scan = (text, extra = {}) =>
    repositoryCallsBeforeGate(
      preGate(text, "fixture.mjs", { "fixture.mjs": "", ...extra }),
    );
  // A repository write before an allowed lock is still reported.
  assert.deepEqual(
    scan(
      "async (tx) => { tx.documents.save(); tx.imports.lockKey(); await c.authenticate(tx, actor); }",
    ),
    ["tx.documents.save("],
  );
  assert.deepEqual(
    scan(
      "async (tx) => { await tx.imports.lockKey(); await c.authenticate(tx, actor); tx.documents.save(); }",
    ),
    [],
  );
  assert.throws(
    () => scan("async (tx) => { tx.documents.save(); }"),
    /without a gate/,
  );
  const helper =
    "async function manager(tx, actor, state) { const s = state ?? (await c.authenticate(tx, actor)); return s; }";
  assert.throws(
    () =>
      preGate(
        "async (tx) => { await manager(tx, actor, other); tx.documents.save(); }",
        "fixture.mjs",
        { "fixture.mjs": helper },
      ),
    /gates only conditionally/,
  );
});

test("every managed write transaction site is gated or a reviewed identity exemption", async () => {
  const sources = await managedSources();
  assert.ok(Object.keys(sources).some((f) => f.startsWith("routes/")));
  assert.ok(Object.keys(sources).some((f) => f.startsWith("repositories/")));
  const inventory = {};
  const exempted = [];
  for (const [file, source] of Object.entries(sources)) {
    for (const site of source.matchAll(/\.transaction\(/g)) {
      inventory[file] = (inventory[file] ?? 0) + 1;
      const args = balanced(source, site.index + "transaction".length + 1);
      const where = `${file}:${source.slice(0, site.index).split("\n").length}`;
      // dev-identity.mjs (pnpm dev:managed only, never staged into the image)
      // signs in with the same reviewed identity-layer sites; session-issue.mjs
      // is the session issuance both sign-in providers share.
      // identity-port/better-auth.mjs (DG-397) starts and consumes its
      // sign-in attempts with the same reviewed identity-layer sites; its
      // sessions come from session-issue.mjs too.
      if (
        file === "identity.mjs" ||
        file === "dev-identity.mjs" ||
        file === "identity-port/better-auth.mjs" ||
        file === "session-issue.mjs"
      ) {
        const reasons = identityExemptions.filter(([p]) => p.test(args));
        assert.equal(reasons.length, 1, `${where}: unclassified identity site`);
        exempted.push(reasons[0][1]);
        continue;
      }
      // The startup catalog seed and the approved one-time official-icon upgrade:
      // no person/session; writes serialize on the version row and persist an upgrade receipt.
      if (file === "hosted-catalog-seed.mjs") {
        exempted.push(
          "startup catalog seed and one-time official-icon upgrade",
        );
        continue;
      }
      // Held directory tokens (owner decision 2026-10-21): the directory's
      // own custody of a person's sealed Graph refresh token. It runs at
      // sign-in, token refresh, sign-out and revocation, outside any
      // service's authorization, and touches only that person's
      // held_directory_tokens row (and expired rows); it grants no access.
      if (file === "held-token-vault.mjs") {
        exempted.push("held directory token custody");
        continue;
      }
      // DG-245: the startup backfill of the search index. No person or
      // session; it writes only derived rows (document_search_text, the
      // marker) from revisions already stored, under an advisory lock, and
      // grants no access (a search still authorizes through documents).
      if (file === "search-text.mjs") {
        exempted.push("search index backfill");
        continue;
      }
      // DG-319: the startup adoption of project YAML tags onto their project
      // folders. No person or session; it copies tags already authored in
      // each project file onto that project's own folder (item_tags, the
      // marker), skips keys already there, runs under an advisory lock, and
      // grants no access (tags are metadata read through the folder's rights).
      if (file === "tag-adoption.mjs") {
        exempted.push("project tag adoption at start");
        continue;
      }
      // DG-217: the collaboration statistics rollup (one UTC day per
      // transaction, or a bounded chunk of days). No person or session; it
      // writes only derived count rows (stats_*_daily, stats_rollup_days)
      // from views, comments and revisions already stored, under a per-day
      // advisory lock, and grants no access (every statistics route
      // authorizes its reader before it reads them).
      if (file === "stats-rollup.mjs") {
        exempted.push("collaboration statistics rollup");
        continue;
      }
      // DG-339: the daily pruning of access marks. No person or session; it
      // only deletes access marks that are not the newest of their group
      // (the database refuses the newest, migration 090), so the change
      // stream's fence is the same for every reader at every position; it
      // narrows nothing and grants no access. Matched by its exact body.
      if (
        file === "access-mark-prune.mjs" &&
        /^\s*\(tx\)\s*=>\s*tx\.outbox\.pruneAccessMarks\(\{ before, limit: batch \}\),?\s*$/.test(
          args,
        )
      ) {
        exempted.push("access mark pruning");
        continue;
      }
      // DG-521: the daily pruning of stored request answers. No person or
      // session; it deletes only answers past the 7-day replay window, which
      // the database itself enforces (a trigger refuses a younger one for
      // every role, migration 126); it reads no content and grants no
      // access. Matched by its exact body.
      if (
        file === "request-answer-prune.mjs" &&
        /^\s*\(tx\)\s*=>\s*tx\.idempotency\.prune\(\{ limit: batch \}\),?\s*$/.test(
          args,
        )
      ) {
        exempted.push("request answer pruning");
        continue;
      }
      // DG-592: the deletion of expired Excel and CSV imports, before a
      // start, after a stop and daily. No person or session; it deletes rows of
      // table_imports whose time is over with their parts and the rows that
      // wait in them, and both of failed and done ones; it reads nothing else
      // and answers only how many. A document's rows are out of its reach
      // (drop_import_rows, migration 186). Matched by its exact body.
      if (
        file === "table-import-services.mjs" &&
        /^\s*\(tx\)\s*=>\s*tx\.tableImports\.removeGone\(\{ now, parts, rows, except, onFound \}\),?\s*$/.test(
          args,
        )
      ) {
        exempted.push("expired table imports");
        continue;
      }
      // DG-594: the daily pruning of a table's changes. No person or
      // session; it calls only the database function prune_table_row_changes
      // (migration 160, SECURITY DEFINER), which refuses fewer than 90 kept
      // days for every caller and deletes at most one batch of the oldest
      // changes; the runtime holds no DELETE on table_row_changes. It reads no
      // content and grants no access. Matched by its exact body.
      if (
        file === "table-changes-prune.mjs" &&
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*tx\.write\(\);\s*const \{ rows \} = await tx\.query\(\s*"SELECT public\.prune_table_row_changes\(\$1::int, \$2::int\)::int AS deleted",\s*\[keepDays, batch\],?\s*\);\s*return rows\[0\]\?\.deleted;\s*\},?\s*$/.test(
          args,
        )
      ) {
        exempted.push("table change pruning");
        continue;
      }
      // DG-339 (owner decision 2026-11-12): the release announcement at
      // start. No person or session; it records the running release version
      // once (release_announcements, migration 091) and, only then, writes
      // one payload-free release.available event that names no resource; it
      // reads and grants no access. Matched by its exact body.
      if (
        file === "release-announcement.mjs" &&
        /^\s*\(tx\)\s*=>\s*tx\.outbox\.announceRelease\(\{ version \}\),?\s*$/.test(
          args,
        )
      ) {
        exempted.push("release announcement at start");
        continue;
      }
      // DG-403: the database job ledger's day record. No person or session;
      // the scheduler runs it after a daily job ran, and it writes only that
      // job's name and its last UTC day (scheduled_job_days, migration 102,
      // an upsert keeping the later day); it reads no content and grants no
      // access. Matched by its exact body.
      if (
        file === "daily-jobs.mjs" &&
        /^\s*\(tx\)\s*=>\s*tx\.scheduledJobs\.record\(name, day\),?\s*$/.test(
          args,
        )
      ) {
        exempted.push("daily job ledger day record");
        continue;
      }
      // DG-557: the operator command that converts a document's older charts
      // (scripts/convert-charts-managed.mjs, run as atlas_runtime), like the
      // DG-245 search backfill. There is no gate because there is no person
      // or session: the operator runs it on the server, so there is nothing
      // to authenticate or revoke. The operator's run is recorded by every
      // write's audit row, the command's own audit action
      // document.convert-charts, in the name of the author of the version it
      // converts, so an auditor tells a conversion from a person's save. It
      // changes no rights, publishes nothing and notifies nobody; it appends
      // one revision that places the same charts as assets, and skips a
      // document being edited or with an open proposal. Matched by its exact
      // body.
      if (
        file === "chart-conversion-services.mjs" &&
        /^\s*\(tx\)\s*=>\s*convertIn\(tx, documentId, `chart-conversion:\$\{randomUUID\(\)\}`\),?\s*$/.test(
          args,
        )
      ) {
        exempted.push("operator chart conversion");
        continue;
      }
      // DG-596: the operator command that rewrites a chart's old-language
      // formulas in the formula language (scripts/convert-chart-formulas.mjs,
      // run as atlas_runtime), like the DG-557 conversion above. No person or
      // session, so nothing to authenticate or revoke. Each append is audited
      // as chart.formulas.convert in the name of the old head's author, takes
      // the row lock and refuses a chart someone holds an editing lock on,
      // changes no rights, publishes nothing and notifies nobody; it appends
      // one revision per chart. Matched by its exact opening.
      if (
        file === "chart-formula-conversion.mjs" &&
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*(?:\/\/[^\n]*\n\s*)*await tx\.documents\.lockIds\(\[id\]\);\s*await refuseLockedRevision\(tx, \{ documentId: id, actorId \}\);\s*const d = await tx\.documents\.append\(\{/.test(
          args,
        )
      ) {
        exempted.push("operator chart formula conversion");
        continue;
      }
      // DG-401: the setup wizard before any person exists. No person,
      // session or identity exists yet, so there is nothing for the gate to
      // authenticate or revoke: every write first checks, in the same
      // transaction, that setup is open (never completed, no subject, no
      // owner account; tx.setup.open(), directly or through admitted(), which
      // also requires the live setup session). The token issue and exchange
      // write only setup_state; the organization step writes only
      // deployment_settings. It reads no content and grants no access; once
      // a person exists every one of these writes is refused. Slice C1's
      // completion is the one that creates a person: behind the same check
      // and the live session, it makes exactly the identity a passed test
      // sign-in proved the first administrator (a new subject invited and
      // granted, or the identity engine's owner user) and closes setup in
      // the same transaction; migration 117 refuses completion without an
      // administrator, and no session exists for that person before it.
      // Matched by its exact opening.
      if (
        file === "setup.mjs" &&
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*(?:\/\/[^\n]*\n\s*)*if \(!\(await (?:tx\.setup\.open\(\)|admitted\(tx, secret\))\)\) return (?:false|null);/.test(
          args,
        )
      ) {
        exempted.push("setup wizard before any person exists");
        continue;
      }
      // DG-399: the return from an administrator's test sign-in. The
      // provider's return (a SAML provider's cross-site POST) carries no
      // Atlas session, since the session cookie is SameSite=Lax, so there is
      // no actor to gate. Both sites are bound to the hash of the one-use
      // binding cookie and the state the gated start stored: the first spends
      // the pending probe in one compare-and-swap, the second seals the
      // test's result. They grant and apply nothing (saving the settings
      // stays gated), and the tested identity becomes no person. Matched by
      // their exact openings.
      if (
        file === "sign-in-settings.mjs" &&
        (/^\s*async\s*\(tx\)\s*=>\s*\{\s*const pending = await held\(tx, SIGN_IN_TEST_KEYS\.probe\);/.test(
          args,
        ) ||
          /^\s*\(tx\)\s*=>\s*recordResult\(\s*tx,\s*result,/.test(args))
      ) {
        exempted.push("test sign-in return without a session");
        continue;
      }
      // DG-400 S1: the SCIM provisioning token's own authentication (the
      // bearer check of the SCIM adapter and the plugin's verifier). The
      // identity provider's server sends no session, so there is no actor to
      // gate. It reads the one token row whose prefix and secret hash match
      // and writes only that row's last use, and only while the row is
      // neither revoked nor expired; it grants no access (creating and
      // revoking tokens stays gated). Matched by its exact opening.
      if (
        file === "provisioning-tokens.mjs" &&
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*const row = await tx\.provisioningTokens\.lookup\(\{/.test(
          args,
        )
      ) {
        exempted.push("provisioning token authentication without a session");
        continue;
      }
      // DG-617: the record of a SCIM request's first successful write, after
      // the engine committed it. The identity provider's server sends no
      // session; the request was authenticated by the provisioning token,
      // whose creator is the audit actor. It writes only that token's
      // first-write time and, once per tenant, the `scim.in-use` audit row;
      // from then on single sign-on admits only by the SCIM groups' decision,
      // which takes access away from anyone the directory did not admit and
      // grants none. Matched by its exact opening.
      if (
        file === "provisioning-tokens.mjs" &&
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*await tx\.provisioningTokens\.lockTenant\(\{\s*tenantId\s*\}\);\s*const before = await tx\.provisioningTokens\.anyWritten\(/.test(
          args,
        )
      ) {
        exempted.push("SCIM first write record without a session");
        continue;
      }
      // DG-400 S2: the SCIM client's deactivation and reactivation of a
      // person (the plugin's identity hook). The identity provider's server
      // sends no session; the request was authenticated by the provisioning
      // token above, whose creator is the audit actor. A deactivation only
      // takes access away (revokes the person's sessions and API keys and
      // records the directory block); a reactivation lifts only that block
      // and grants nothing an administrator took away. Matched by its exact
      // opening.
      if (
        file === "identity-port/scim-deactivation.mjs" &&
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*const subject = await tx\.directoryBlocks\.lockSubject\(\{/.test(
          args,
        )
      ) {
        exempted.push("SCIM deactivation and reactivation without a session");
        continue;
      }
      // DG-400 S3: the audit of a SCIM request's admission changes, after
      // the engine committed them. The identity provider's server sends no
      // session; the request was authenticated by the provisioning token,
      // whose creator is the audit actor. It writes only audit rows; the
      // decision itself is the engine's (auth."atlasSsoMember"), and the
      // person's access is decided at their next re-check. Matched by its
      // exact opening.
      if (
        file === "identity-port/scim-admission.mjs" &&
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*const actorId = await tx\.provisioningTokens\.creator\(\{/.test(
          args,
        )
      ) {
        exempted.push("SCIM admission audit without a session");
        continue;
      }
      // DG-210: the notifier's delivery. It runs after the comment, lock or
      // review command that caused it committed (that command gated itself),
      // as no person, and writes only inbox rows (notification_entries); each
      // entry is authorized again when its recipient reads the inbox, so it
      // grants no access. Matched by its exact opening.
      if (
        file === "notification-services.mjs" &&
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*const list = await kept\(tx, note, await candidates\(tx, note\)\);/.test(
          args,
        )
      ) {
        exempted.push("notification delivery after a gated commit");
        continue;
      }
      // DG-150: the part change drain. It runs after the approval or trash
      // that queued the change committed (that command gated itself), or in
      // the daily job, as no person; it deletes the queue row and writes
      // only inbox rows (notification_entries), each authorized again when
      // its recipient reads the inbox, so it grants no access. Matched by
      // its exact opening.
      if (
        file === "notification-services.mjs" &&
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*found = false;\s*const \{ rows \} = await tx\.query\(\s*`DELETE FROM public\.part_change_notices\s/.test(
          args,
        )
      ) {
        exempted.push("part change drain after a gated commit");
        continue;
      }
      // DG-150 S2: the daily change summary (job `change-digest`). It runs
      // in the daily job as no person; it moves only `digest_through` on the
      // settings rows of people who chose `daily` and are not suspended or
      // ineligible, and reads counts of their own inbox entries; it grants
      // no access and sends no name. Matched by its exact opening.
      if (
        file === "notification-services.mjs" &&
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*claimed = \[\];\s*digests = \[\];\s*if \(!\(await historySchema\(tx\)\)\.notificationEmail\) return;/.test(
          args,
        )
      ) {
        exempted.push("daily change summary claim");
        continue;
      }
      // DG-308: the feedback filing worker. No person or session; it runs
      // after the submission committed (that route gated itself), claims due
      // rows under a lease and records only GitHub filing state on them
      // (lease, screenshot path, issue number, failure), and grants no access
      // (every feedback route authorizes its reader). The list read's status
      // refresh is the same kind of write: GitHub's open or closed state on
      // rows the reader was just authorized to see. Matched by their exact
      // bodies.
      if (
        file === "feedback-services.mjs" &&
        (/^\s*\(tx\)\s*=>\s*tx\.feedback\.(?:claimDue|releaseClaim|recordScreenshot|recordIssueRequested|recordIssue|recordFailure)\(\{/.test(
          args,
        ) ||
          /^\s*async\s*\(tx\)\s*=>\s*\{\s*for \(const \[id, state\] of states\)\s*await tx\.feedback\.recordState\(\{ id, state, now: at \}\);\s*\}/.test(
            args,
          ))
      ) {
        exempted.push("feedback filing worker after a gated submission");
        continue;
      }
      // DG-309: the release start marks the feedback a release note names
      // fixed and adds the submitters' inbox rows. No person or session (the
      // server's own start); it writes only fixed-in state and inbox rows,
      // and grants no access (each entry's items are the recipient's own
      // submissions, read again at list time). The fix notice email's claim
      // give-back only clears this administrator's own claim, made in a gated
      // transaction moments before, when the email certainly did not leave;
      // it grants no access either. Matched by their exact openings.
      if (
        file === "feedback-services.mjs" &&
        (/^\s*async\s*\(tx\)\s*=>\s*\{\s*const marked = await tx\.feedback\.markFixed\(\{/.test(
          args,
        ) ||
          /^\s*\(tx\)\s*=>\s*tx\.feedback\.releaseFixEmail\(\{ tenantId, ids, actorId: actor\.id, at \}\)/.test(
            args,
          ))
      ) {
        exempted.push("feedback fix announcement and claim give-back");
        continue;
      }
      if (file === "api-keys.mjs") {
        const reasons = apiKeyExemptions.filter(([p]) => p.test(args));
        assert.ok(reasons.length <= 1, `${where}: ambiguous API key site`);
        if (reasons.length === 1) {
          exempted.push(reasons[0][1]);
          continue;
        }
      }
      // A wrapper that only forwards tx to a callback is gated at each caller.
      // It may pass its caller's transaction options through (DG-129: an
      // approval that registers a catalog slot takes the policy lock), and
      // (DG-210) a `notify` setter for a note delivered after the commit,
      // cleared at the start of each attempt (DG-262: a list of notes,
      // cleared the same way).
      if (
        /^\s*async\s*\(tx\)\s*=>\s*\{\s*(?:note = null;\s*|notes = \[\];\s*)?(?:try\s*\{\s*)?return await fn\(tx(?:, notify)?\);/.test(
          args,
        )
      ) {
        const wrapper = source
          .slice(0, site.index)
          .match(/async function (\w+)\(fn(?:, options)?\)[^]*$/)?.[1];
        assert.ok(wrapper, `${where}: forwarding wrapper not identified`);
        const callers = [
          ...source.matchAll(new RegExp(`\\b${wrapper}\\(`, "g")),
        ]
          .map((m) => m.index)
          .filter((i) => !source.slice(i - 15, i).includes("function"));
        assert.ok(callers.length > 0, `${where}: wrapper has no callers`);
        for (const at of callers) {
          const prefix = preGate(
            balanced(source, at + wrapper.length),
            file,
            sources,
          );
          assert.deepEqual(
            repositoryCallsBeforeGate(prefix),
            [],
            `${where} via ${wrapper}`,
          );
        }
        continue;
      }
      assert.deepEqual(
        repositoryCallsBeforeGate(preGate(args, file, sources)),
        [],
        `${where}: repository call before the gate`,
      );
    }
  }
  // Pinned so a new site (anywhere, including routes/ and repositories/) is
  // reviewed here before it ships.
  assert.deepEqual(inventory, {
    // suspend, unsuspend, forced sign-out, administrator grant, invitation,
    // invitation cancel, the invitation email's audit record, operator
    // bootstrap apply, and DG-198 bulk suspension and bulk sign-out (each
    // gates directly with c.authenticate(tx)), and the email invitation and
    // email invitation cancel (DG-397 B3, each via manageEmailInvitations ->
    // c.authenticate), and (DG-499) the audit record export's page, whose
    // audit row is written after c.authenticate(tx) and the admin.audit.read
    // decision.
    "admin-services.mjs": 13,
    // Key create and revoke, and (DG-334) saving the key's MCP tool groups
    // (each gates directly with c.authenticate(tx)); key authentication's
    // last-use/evidence record and its loss revocation (reviewed API key
    // exemptions).
    "api-keys.mjs": 5,
    // DG-139 step 5: staging an image (gates directly with
    // c.authenticate(tx)); the upload's pre-authorization is a read.
    "asset-services.mjs": 1,
    // DG-610: the brand settings save; gated by administrator(tx), which
    // calls c.authenticate(tx) before the administration check.
    "brand-settings-services.mjs": 1,
    "catalog-services.mjs": 1,
    // DG-203: mark read, mute, edit, delete and picture upload, each gating
    // with c.authenticate(tx); create, reply and resolve/reopen/re-attach go
    // through the DG-210 `notifying` forwarding wrapper (gated at each caller).
    "comment-services.mjs": 6,
    // DG-504: an email request key's claim, its stored answer and its give
    // back, each gating directly with c.authenticate(tx).
    "email-keys.mjs": 3,
    // DG-212: the summary edit; gates with c.authenticate(tx).
    "history-services.mjs": 1,
    // DG-491: hiding Home's setup list; gates with c.authenticate(tx).
    "home-setup-services.mjs": 1,
    // DG-488: Home's mark-seen write; gates with c.authenticate(tx).
    // DG-494: the administrator's featured list; gates through
    // administrator(tx), which calls c.authenticate(tx) first.
    "home-featured-services.mjs": 1,
    "home-pins-services.mjs": 1,
    "home-since-services.mjs": 2,
    "profile-services.mjs": 4,
    // DG-261: the stage move, its prepared save (gated by the content
    // service's execute) and, in Public, the self-approved publish (gates
    // with c.authenticate(tx) before the proposal). DG-262: the people
    // flows' prepared save (gated by execute; its `within` re-authenticates
    // and re-checks the manager), the approval of an already listed
    // contributor, apply, decline/withdraw and follow (each gates directly
    // with c.authenticate(tx)). DG-319: the project's tag change on its
    // folder (gates directly with c.authenticate(tx)). DG-445: the first
    // release's create and link in one transaction (gated by the content
    // service's execute of the prepared create, before the link is prepared).
    "project-services.mjs": 8,
    // DG-110 step 1b: one gated save site (saveOne) for link and replace.
    "component-services.mjs": 1,
    // Create/save/copy plus document rename, (DG-574) a chart's move to the
    // library, (DG-548) a new theme package with its first designs, and
    // (DG-551) a new design inside an open package draft, and (DG-542) a
    // whole-board copy into the person's Personal area, and (DG-609) the
    // confirm of an imported design system's "check this" marks (each gates
    // directly with c.authenticate(tx)).
    "content-services.mjs": 8,
    // DG-551: one import writes a theme package and its designs, or nothing.
    "design-bundle-services.mjs": 1,
    // DG-552: the documents a design is tried out on; gates directly with c.authenticate(tx).
    "design-impact-services.mjs": 1,
    // DG-551: an upload link, a download link, the description and a picture
    // that arrive over one, and a file given over one; each gates directly
    // with c.authenticate(tx) as the link's person; DG-549 adds a font file that
    // arrives over one (receiveFont), gated the same way.
    "design-transfer-services.mjs": 6,
    // Document delete and restore, and (GitHub #16) the folder restore; each gates
    // directly with c.authenticate(tx).
    "deletion-services.mjs": 3,
    // DG-312 announcements: the test send's start and finish, the send's
    // claim of its record, each batch's claim (all through administrator(tx),
    // which gates with c.authenticate(tx) first), each batch's outcome, the
    // stop that fails the rest and the final settle (gate directly with
    // c.authenticate(tx)). DG-494: marking an announcement for Home
    // (through administrator(tx), which gates with c.authenticate(tx) first)
    // and a person's Home dismissal (gates directly with c.authenticate(tx)).
    "announcement-services.mjs": 9,
    // DG-323 deliverable B: the DG-178 design change writes are refused (no
    // transaction; design-change-services.mjs has none any more). The fold's
    // marker (recordFold and its audit) gates directly with c.authenticate(tx)
    // and checks administrator evidence.
    "design-fold.mjs": 1,
    "design-package-backfill.mjs": 1,
    // DG-323: the release story design move's marker (`mark` and its audit)
    // gates directly with c.authenticate(tx) and checks administrator evidence.
    "design-story-move.mjs": 1,
    // DG-325: an administrator's design default (gates through
    // administrator(tx), which runs c.authenticate(tx) first).
    "design-default-services.mjs": 1,
    // Sign-in start and attempt consumption; its sessions come from
    // session-issue.mjs like the Entra identity's.
    "dev-identity.mjs": 2,
    // DG-397: the Better Auth adapter's sign-in start and attempt
    // consumption (reviewed identity exemptions above), and the DG-397 B3
    // email invitation admission (reviewed identity exemption:
    // subjects.upsert). DG-399: the break-glass owner sign-in under single
    // sign-on records its audit entry with the owner's subject in one
    // transaction (createBreakGlassAudit; reviewed identity exemption:
    // subjects.upsert). It is the sign-in's own record, before any session.
    // DG-398: the invitation acceptance's engine transaction and the
    // password reset's sign-out everywhere (reviewed identity exemptions
    // above).
    "identity-port/better-auth.mjs": 6,
    // DG-400 S2: the SCIM client's deactivation and reactivation (reviewed
    // exemption above).
    "identity-port/scim-deactivation.mjs": 1,
    // DG-400 S3: the SCIM admission audit (reviewed exemption above).
    "identity-port/scim-admission.mjs": 1,
    // The document export record (DG-141) and the DG-226 story PDF record
    // (recordStoryPdf); each gates directly with c.authenticate(tx). DG-591
    // adds the record of a table's or a workbook's download, gating the same.
    "export-records.mjs": 3,
    // DG-339: the daily access mark pruning (reviewed exemption above).
    "access-mark-prune.mjs": 1,
    // DG-521: the daily request answer pruning (reviewed exemption above).
    "request-answer-prune.mjs": 1,
    // DG-594: the daily pruning of a table's changes (reviewed exemption above).
    "table-changes-prune.mjs": 1,
    // DG-592: start, one part, finish, an interrupted import read, stop, and
    // what the worker's process writes as the person who asked (how far it
    // is, its outcome, and the end of a stopped one's lease). Slice D2 adds
    // the start of the workbook, each step that writes it (the stores, a page
    // of rows, the last one) and the outcome without one. Each authenticates
    // with c.authenticate(tx, actor) first. And the deletion of expired
    // imports (reviewed exemption).
    "table-import-services.mjs": 12,
    // DG-592: the link for an import's parts, made for an API key's actor, and
    // one part that comes over it: the actor the link keeps, with the key's
    // groups read anew. Both authenticate with c.authenticate(tx, actor)
    // before anything is written.
    "table-import-links.mjs": 2,
    // DG-339: the release announcement at start (reviewed exemption above).
    "release-announcement.mjs": 1,
    // DG-403: the database job ledger's day record (reviewed exemption above).
    "daily-jobs.mjs": 1,
    // DG-557: the operator's chart conversion, one document per transaction
    // (reviewed exemption above); its preview is a read.
    "chart-conversion-services.mjs": 1,
    // DG-596: the operator's chart formula conversion, one chart per
    // transaction (reviewed exemption above); its dry run is a read.
    "chart-formula-conversion.mjs": 1,
    // DG-401: the setup token's issue and exchange, the organization step
    // and its settings write, each behind the open-setup check (reviewed
    // exemption above). Slice B added seven: the test sign-in's failure
    // record, hold, spend and result record, the test email's record, and
    // the sign-in and mail saves. Slice C1 added one: completion, which
    // grants the first administrator.
    "setup.mjs": 12,
    // DG-399 sign-in settings: the test sign-in's start (its failure record
    // and pending probe) and the save (each gates through c.authenticate(tx,
    // actor) in the administrator check); the return's probe spend and
    // result record (reviewed exemption above).
    "sign-in-settings.mjs": 5,
    // DG-400 S1 provisioning tokens: create and revoke (each gates through
    // c.authenticate(tx, actor) in the administrator check); the token
    // lookup's last-use record (reviewed exemption above). DG-617 one more:
    // the record of the first successful SCIM write (reviewed exemption
    // above).
    "provisioning-tokens.mjs": 4,
    // DG-308 user feedback: submit, resend and settings save (each gates
    // with c.authenticate(tx) first); the list read's status refresh and the
    // filing worker's claim, release, screenshot, issue-requested, issue and
    // failure records (the reviewed exemption above). DG-309: the fix notice
    // claim and its audit record (gate with c.authenticate(tx)), the release
    // start's marking and the claim give-back (the reviewed exemption above).
    "feedback-services.mjs": 15,
    // DG-388 file import: the draft, its pictures and their Media filing in one
    // transaction that gates with c.authenticate(tx) before any repository call.
    "file-import-services.mjs": 1,
    // DG-611: set and clear a folder's design system.
    "folder-design-system-services.mjs": 2,
    // DG-388 file import jobs: the start (lookup, purge, cap, create), the
    // status read's expiry of an ended lease, and the job's own lease renewal
    // and outcome; each gates with c.authenticate(tx, actor) as the person
    // who started the job before any repository call, so a person who lost
    // access gets no further write.
    "file-import-jobs.mjs": 4,
    // DG-181 folder publications: one forwarding wrapper (withProjection);
    // create, approve and decide each gate directly with c.authenticate(tx)
    // before any repository call.
    "folder-publication-services.mjs": 1,
    // create/set grants, document owner, administrator root bootstrap,
    // the Personal area's root and the Public area's fixed folders (DG-126, both
    // gate directly with c.authenticate(tx)), orphan-owner recovery,
    // empty-folder deletion and rename (the last four gate directly with
    // c.authenticate(tx)), and the sharing email's audit record (DG-133,
    // gates directly with c.authenticate(tx)), and DG-257's selectedSubjects
    // (people chosen by directory identity; gates with c.authenticate(tx)),
    // and DG-301's single-asset grants and their sharing email's audit
    // record (both gate directly with c.authenticate(tx)), and DG-320's
    // Design area root and sections (gates directly with c.authenticate(tx)).
    "folder-services.mjs": 13,
    // Startup seed and bounded official-icon upgrade (reviewed exemption).
    "hosted-catalog-seed.mjs": 1,
    // Held directory token load (deletes an expired row), save, rotate and
    // remove (reviewed exemption, owner decision 2026-10-21).
    "held-token-vault.mjs": 4,
    // DG-109 2b starter content: claim (with a takeover's folder hand-over),
    // completion, lease renewal and folder record per item (each through
    // administrator(tx), which gates with c.authenticate(tx) first) and lease
    // release (c.authenticate(tx) directly). The security review replaced the
    // local stack's recorded completion with the same token-bound run. DG-126
    // added the local stack's legacy marker record (recordLegacyRun, through
    // administrator(tx) first; local start only, no route). Starter
    // deliveries (owner decision 2026-10-19): the seed's per-item delivered
    // record and the delivery's claim, attach, finish and release steps (one
    // shared step helper), each through administrator(tx) first.
    "starter-content-services.mjs": 8,
    // DG-323: the release design seed's first default per kind and its audit row
    // (gates with c.authenticate(tx), then the administrator evidence, first).
    "starter-seed.mjs": 1,
    "view-services.mjs": 2,
    // DG-543: the whiteboard merge: start, resume, abandon, the transfer
    // stage, the references stage (two sites) and check-and-retire; each
    // authenticates with c.authenticate(tx, actor) first.
    "whiteboard-merge-services.mjs": 7,
    // DG-587: make a workbook, add tables, a workbook around a table, stand
    // alone, describe, and the two reads of templates. Each authenticates with c.authenticate(tx, actor) first.
    "workbook-services.mjs": 7,
    // Sign-in start, attempt consumption, authentication on fresh evidence
    // (session recheck and due idle extension in one transaction), the touch
    // after a live or background directory check, logout.
    "identity.mjs": 5,
    // DG-145 step 2: promoting a document image to an Image asset (gates
    // directly with c.authenticate(tx) before the idempotency lock, the
    // source recheck and the create). Its usability check is a write that is
    // rolled back (the content service's dry-run save), counted under
    // content-services.mjs. DG-259: an Image asset from server-held bytes
    // (a catalog entry's icon; gates directly with c.authenticate(tx) before
    // the upload's create). DG-313: an MCP picture add, two sites (the image
    // object and its bytes; then, under the idempotency lock, the create,
    // its audit row and the key's result), each gating directly with
    // c.authenticate(tx) first.
    "image-asset-services.mjs": 4,
    // History-chain apply (DG-74), shared-document apply, private-draft apply,
    // and (DG-572) the apply of files that belong together, gated by guard(tx).
    "import-services.mjs": 4,
    // DG-201 Markdown folder import: shared create and update (gated by the
    // content service's execute, after guard(tx), which takes the key's
    // advisory lock and then gates with c.authenticate(tx) before reading
    // receipts) and the private-draft create (guard(tx) first, the same way).
    "markdown-import-services.mjs": 3,
    // DG-343 (D4c) MCP retry key: the find and the record of a key's first
    // answer (each gates directly with c.authenticate(tx, actor) before the
    // key's lock and the idempotency store read).
    "mcp-retries.mjs": 2,
    // DG-204 draft lock: read (with presence), acquire, release, takeover
    // request, answer and takeover; each gates through enter(tx), which calls
    // c.authenticate(tx) first.
    "lock-services.mjs": 6,
    // DG-165 document Blocks: create, update, rename and delete (each gates
    // through writable(tx), which calls c.authenticate(tx) first).
    "block-services.mjs": 4,
    // DG-157 document Media: upload, folder create/update/delete and picture
    // update/delete (each gates through writable(tx), which calls
    // c.authenticate(tx) first); the upload's pre-authorization is a read.
    "media-services.mjs": 6,
    // Preview and commit gate directly; DG-256: a sub-product move's
    // `children` save after the commit (gated by the content service's
    // execute).
    "move-services.mjs": 3,
    // DG-143 owner inbox: mark one and mark all; DG-210 watch and the
    // notification settings (each gates directly with c.authenticate(tx));
    // DG-210 delivery, DG-150 part change drain and DG-150 daily change
    // summary (the reviewed exemptions above).
    "notification-services.mjs": 7,
    "operator-export-services.mjs": 1,
    // DG-143 reader change marks: the visit (gates directly with
    // c.authenticate(tx)).
    "reader-marks-services.mjs": 1,
    // DG-80 operator restore: one item per transaction (gates directly with
    // c.authenticate(tx, actor), then the administrator check, before the
    // source lock and any repository call). DG-572 recordTest, the record of
    // one restore test, gates the same way (c.authenticate(tx, actor), then
    // the administrator check) before its one write, an audit row. DG-572
    // C3c: one folder request per transaction, gated the same way before
    // its writes. C6a: the design default choices, one transaction; C7a: the
    // catalog icons, one transaction; C7b: the catalog history, one
    // transaction; all three gated the same way.
    "restore-services.mjs": 6,
    "review-services.mjs": 1,
    // DG-245 search index backfill: missing rows and the repair of
    // unextracted rows (reviewed exemption).
    "search-text.mjs": 2,
    // Session creation and positive eligibility loss, shared by every
    // sign-in provider.
    "session-issue.mjs": 2,
    // DG-300 Shared with me arrangement: folder create, update and delete,
    // and the item move (each gates directly with c.authenticate(tx, actor,
    // {effect:"mutation"})).
    "shared-arrangement-services.mjs": 4,
    // DG-217 statistics rollup: one day and a chunk of missing days
    // (reviewed exemption).
    "stats-rollup.mjs": 2,
    // DG-319 project tag adoption at start: one batch site (reviewed
    // exemption).
    "tag-adoption.mjs": 1,
    // DG-319 tag set on a document and on a folder (each gates directly with
    // c.authenticate(tx)).
    "tag-services.mjs": 2,
    // DG-584 table rows: one write site (`write`) for add, change and delete,
    // gating through enter(tx, actor) as its first call, which runs
    // c.authenticate(tx, given, { deferred: true }) before the table read,
    // the idempotency lock and the store create. DG-615 adds `answerWrite`
    // (the own and the administrator's answers erase, dry runs included),
    // gating the same way through enter(tx, actor) as its first call.
    "table-row-services.mjs": 2,
    // DG-591 the download switch (gates directly with c.authenticate(tx)).
    "table-downloads.mjs": 1,
    // DG-594 table restore: one write site (`restore`, also its dry run),
    // gating through enter(tx, actor) as its first call, which runs
    // c.authenticate(tx, given, { deferred: true }) before the table read.
    // The undelete of rows by id adds `undelete` (also its dry run), gating
    // the same way through enter(tx, actor) as its first call.
    "table-history.mjs": 2,
    // DG-590 answering a form: one write site (`write`, for send and change),
    // gating through enter(tx, actor) as its first call, which runs
    // c.authenticate(tx, given, { deferred: true }) before the form is read.
    "form-services.mjs": 1,
    // DG-589 table stream: one write site (`beat`, the person's sign of life
    // in the table), gating through enter(tx, actor) as its first call,
    // which runs c.authenticate(tx, given, { deferred: true }), then the
    // read decision.
    "table-live-services.mjs": 1,
    // DG-228 D3 setReviewStories (gates directly with c.authenticate(tx)).
    "template-review-services.mjs": 1,
    // DG-328 theme artwork upload (gates directly with c.authenticate(tx)).
    "theme-artwork-services.mjs": 1,
    // DG-549 theme font upload (gates directly with c.authenticate(tx)).
    "theme-font-services.mjs": 1,
  });
  // DG-309 added two: the release start's marking and the fix notice claim
  // give-back. DG-319 added one: the project tag adoption. DG-339 added
  // two: the access mark pruning and the release announcement. DG-403 added
  // one: the daily job ledger's day record. DG-397 added two: the Better
  // Auth adapter's sign-in attempt start and consumption. DG-397 B3 added
  // one: the email invitation admission (subjects.upsert). DG-401 added
  // four: the setup wizard's token issue and exchange, organization step and
  // settings write, before any person exists. DG-399 added one: the
  // break-glass owner sign-in's audit record (subjects.upsert). DG-401
  // slice B seven more: the test sign-in's and test email's records and the
  // two connection saves. DG-398 added two: the invitation acceptance's
  // engine transaction (user, password account, then the Atlas admission)
  // and the password reset's sign-out everywhere.
  // DG-401 slice C1 one more: completion and the first administrator.
  // DG-399 sign-in settings two more: the test sign-in return's probe spend
  // and result record, which no session reaches. DG-521 one more: the
  // daily request answer pruning. DG-596 one more: the operator's chart
  // formula conversion. DG-150 one more: the part change drain. DG-150
  // slice 2 one more: the daily change summary claim. DG-594 one more: the
  // daily pruning of a table's changes. DG-400 S1 one more: the SCIM
  // provisioning token's lookup and last-use record, which no session reaches.
  // DG-400 S2 one more: the SCIM client's deactivation and reactivation.
  assert.equal(exempted.length, 66);
});

test("evidence time is taken before the first directory request", async () => {
  const h = identityHarness({ input: long });
  const input = tokens(await h.login());
  const started = h.store.clock();
  h.controls.onGraph = () => h.advance(1000);
  const actor = await h.identity.authenticate(input);
  assert.equal(actor.verifiedAt, started);
  assert.ok(h.store.clock() >= started + 2000);
});

// DG-339 (event-time refinements): two live checks of one session overlap.
// Check A reads the directory first and sees an extra group X; check B reads
// it later, without X, and commits first. A's write then stores nothing (the
// stored evidence is monotonic), so X was never stored and no access mark
// records it. A must answer with the evidence the row holds, not its own.
test("an older overlapping check answers with the evidence the session stored, not its own wider groups", async () => {
  const h = identityHarness({ input: long });
  const input = tokens(await h.login());
  const extra = "44444444-4444-4444-8444-444444444444";
  const member = (ids) =>
    ids.map((id) => ({ id, "@odata.type": "#microsoft.graph.group" }));
  const inspect = h.directory.inspect;
  let release, inspected;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const read = new Promise((resolve) => {
    inspected = resolve;
  });
  let calls = 0;
  h.directory.inspect = async (...args) => {
    if (++calls > 1) return inspect(...args);
    // Check A: the directory answers now, the answer is used later.
    const evidence = await inspect(...args);
    inspected(evidence);
    await gate;
    return evidence;
  };
  h.advance(1000);
  h.controls.pages = [{ value: member([groupId, extra]) }];
  const first = h.identity.authenticate(input);
  const older = await read;
  assert.ok(older.groupIds.includes(extra));
  h.advance(1000);
  h.controls.pages = [{ value: member([groupId]) }];
  const newer = await h.identity.authenticate(input);
  assert.deepEqual(newer.groupIds, [groupId]);
  release();
  const actor = await first;
  const stored = onlySession(h);
  assert.deepEqual(stored.eligibilityGroupIds, [groupId]);
  assert.equal(Date.parse(stored.eligibilityCheckedAt), newer.verifiedAt);
  assert.deepEqual(actor.groupIds, [groupId]);
  assert.equal(actor.verifiedAt, newer.verifiedAt);
  assert.equal(actor.identityVersion, newer.identityVersion);
  // Still bounded by its own check's evidence lifetime.
  assert.ok(actor.expiresAt <= older.expiresAt);
  assert.ok(actor.writableUntil <= actor.expiresAt);
});

// Request cost of session authentication (2026-10-22): the harness store is
// wrapped to count transactions, read transactions and idle-extension writes
// (the identity looks the store up on every call, so the wrapper sees all).
function counted(h) {
  const counts = { reads: 0, transactions: 0, touches: 0 };
  const spy = (tx) => ({
    ...tx,
    sessions: {
      ...tx.sessions,
      touch: (input) => {
        counts.touches++;
        return tx.sessions.touch(input);
      },
    },
  });
  const { read, transaction } = h.store;
  h.store.read = (fn) => {
    counts.reads++;
    return read((tx) => fn(spy(tx)));
  };
  h.store.transaction = (fn, options) => {
    counts.transactions++;
    return transaction((tx) => fn(spy(tx)), options);
  };
  const reset = () =>
    Object.assign(counts, { reads: 0, transactions: 0, touches: 0 });
  return { counts, reset };
}
const reuseInput = { ...long, sessionEvidenceReuseMs: 10 * MIN };
const onlySession = (h) => [...h.store.state.sessions.values()][0];

test("fresh evidence answers a request in one transaction that writes only when the idle extension is due", async () => {
  // Idle one hour (slack 36 s, 1%), absolute six hours.
  const idleSessionMs = 3600000;
  const h = identityHarness({ input: { ...reuseInput, idleSessionMs } });
  const input = tokens(await h.login());
  const { counts, reset } = counted(h);
  const graph = h.controls.graphReads;
  // Within the slack: nothing is written.
  h.advance(30000);
  reset();
  await h.identity.authenticate(input);
  assert.deepEqual(counts, { reads: 0, transactions: 1, touches: 0 });
  // Past the slack: the same single transaction extends the idle expiry.
  h.advance(31000);
  reset();
  const before = +new Date(onlySession(h).idleExpiresAt);
  await h.identity.authenticate(input);
  assert.deepEqual(counts, { reads: 0, transactions: 1, touches: 1 });
  const extended = +new Date(onlySession(h).idleExpiresAt);
  assert.equal(extended, h.store.clock() + idleSessionMs);
  assert.ok(extended > before);
  // Right after an extension nothing is written again.
  h.advance(1000);
  reset();
  await h.identity.authenticate(input);
  assert.deepEqual(counts, { reads: 0, transactions: 1, touches: 0 });
  assert.equal(+new Date(onlySession(h).idleExpiresAt), extended);
  assert.equal(h.controls.graphReads, graph);
  // Idle expiry capped by the absolute expiry (both six hours here): the
  // extension would change nothing, so it is never written.
  const capped = identityHarness({ input: reuseInput });
  const again = tokens(await capped.login());
  const cappedCounts = counted(capped);
  capped.advance(5 * MIN);
  await capped.identity.authenticate(again);
  assert.deepEqual(cappedCounts.counts, {
    reads: 0,
    transactions: 1,
    touches: 0,
  });
});

test("the idle slack is at most 1% of the idle timeout, and the idle expiry still ends a session", async () => {
  // idleSessionMs 60 s: the slack is 600 ms, never a whole minute.
  const h = identityHarness({
    input: { idleSessionMs: 60000, sessionEvidenceReuseMs: 10 * MIN },
  });
  const input = tokens(await h.login());
  const { counts, reset } = counted(h);
  h.advance(500);
  reset();
  await h.identity.authenticate(input);
  assert.equal(counts.touches, 0);
  h.advance(200);
  reset();
  await h.identity.authenticate(input);
  assert.equal(counts.touches, 1);
  // Idle expiry: a session unused for the idle timeout is refused.
  h.advance(60000);
  await rejects(h.identity.authenticate(input), "authentication-required");
});

test("revoked, suspended and invitation-cancelled sessions are refused at the next request on fresh evidence", async () => {
  // Revoked (sign-out elsewhere, forced sign-out): the session read refuses.
  {
    const h = identityHarness({ input: reuseInput });
    const input = tokens(await h.login());
    h.advance(1 * MIN);
    await h.identity.authenticate(input);
    const session = onlySession(h);
    await h.store.transaction((tx) =>
      tx.sessions.revoke({ id: session.id, now: new Date(h.store.clock()) }),
    );
    const graph = h.controls.graphReads;
    h.advance(1000);
    await rejects(h.identity.authenticate(input), "authentication-required");
    assert.equal(h.controls.graphReads, graph);
  }
  // Suspended with a session that somehow survived: the subject read refuses.
  {
    const h = identityHarness({ input: reuseInput });
    const input = tokens(await h.login());
    h.advance(1 * MIN);
    await h.identity.authenticate(input);
    const [subject] = [...h.store.state.subjects.values()];
    subject.suspendedAt = new Date(h.store.clock()).toISOString();
    h.advance(1000);
    await rejects(h.identity.authenticate(input), "authentication-required");
  }
  // Admitted by an invitation (no eligibility group): it is read again in
  // the request's own transaction, and its cancellation ends access at the
  // next request, inside the reuse window.
  {
    const h = identityHarness({ input: reuseInput });
    const flags = { invited: true, invitedReads: 0 };
    const withInvitation = (tx) => ({
      ...tx,
      subjects: {
        ...tx.subjects,
        get: async (id) => ({
          ...(await tx.subjects.get(id)),
          invited: flags.invited,
        }),
        find: async (input) => {
          const found = await tx.subjects.find(input);
          return found && { ...found, invited: flags.invited };
        },
        invited: async () => {
          flags.invitedReads++;
          return flags.invited;
        },
      },
    });
    const { read, transaction } = h.store;
    h.store.read = (fn) => read((tx) => fn(withInvitation(tx)));
    h.store.transaction = (fn, options) =>
      transaction((tx) => fn(withInvitation(tx)), options);
    await h.store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId, displayName: "Invited" }),
    );
    h.controls.pages = [{ value: [] }];
    const input = tokens(await h.login());
    const signedIn = flags.invitedReads;
    h.advance(1 * MIN);
    const actor = await h.identity.authenticate(input);
    assert.equal(actor.eligibilityBasis, "invitation");
    assert.equal(flags.invitedReads, signedIn + 1);
    flags.invited = false;
    h.advance(1000);
    await rejects(h.identity.authenticate(input), "authentication-required");
  }
});

test("evidence nearly due is re-checked in the background while the request is served", async () => {
  const entries = [];
  const h = identityHarness({
    input: reuseInput,
    logger: (entry) => entries.push(entry),
  });
  const input = tokens(await h.login());
  const signedIn = onlySession(h).eligibilityCheckedAt;
  // Not near due (reuse 10 minutes, lead 2): no directory check at all.
  h.advance(7 * MIN);
  const graph = h.controls.graphReads;
  await h.identity.authenticate(input);
  await h.identity.settleBackgroundRechecks();
  assert.equal(h.controls.graphReads, graph);
  assert.equal(entries.length, 0);
  // Within the lead: the request answers on the stored evidence, then the
  // background check persists newer evidence like a live check.
  h.advance(90000);
  const served = await h.identity.authenticate(input);
  assert.equal(served.verifiedAt, Date.parse(signedIn));
  await h.identity.settleBackgroundRechecks();
  assert.ok(h.controls.graphReads > graph);
  const refreshed = Date.parse(onlySession(h).eligibilityCheckedAt);
  assert.ok(refreshed > Date.parse(signedIn));
  assert.deepEqual(
    entries.map(({ event, mode, outcome }) => ({ event, mode, outcome })),
    [{ event: "directory-check", mode: "background", outcome: "eligible" }],
  );
  assert.ok(Number.isInteger(entries[0].durationMs));
  // Past the old due time the person does not wait for the directory.
  h.advance(3 * MIN);
  const reads = h.controls.graphReads;
  const later = await h.identity.authenticate(input);
  assert.equal(h.controls.graphReads, reads);
  assert.equal(later.verifiedAt, refreshed);
});

test("one background re-check per person at a time, outside the request's acting person", async () => {
  const h = identityHarness({ input: reuseInput });
  const input = tokens(await h.login());
  const inspect = h.directory.inspect;
  const acting = [];
  let started = 0,
    release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  h.directory.inspect = async (...args) => {
    started++;
    await gate;
    // Read after the request has recorded its person: delegated access
    // must still act as nobody here, like the request path before it
    // records the person (the person's own held token answers).
    acting.push(actingPerson());
    return inspect(...args);
  };
  h.advance(9 * MIN);
  await withActingScope(async () => {
    const actor = await h.identity.authenticate(input);
    assert.equal(actingPerson(), actor.objectId);
  });
  await withActingScope(() => h.identity.authenticate(input));
  await h.identity.authenticate(input);
  assert.equal(started, 1);
  release();
  await h.identity.settleBackgroundRechecks();
  assert.deepEqual(acting, [null]);
  assert.equal(
    Date.parse(onlySession(h).eligibilityCheckedAt),
    h.store.clock(),
  );
  // Finished: the next request inside the lead of the new evidence may
  // start the next one.
  h.advance(9 * MIN);
  await h.identity.authenticate(input);
  assert.equal(started, 2);
  await h.identity.settleBackgroundRechecks();
});

test("a background positive loss revokes every session; any other failure changes nothing", async () => {
  {
    const entries = [];
    const h = identityHarness({
      input: reuseInput,
      logger: (entry) => entries.push(entry),
    });
    const first = tokens(await h.login());
    const second = tokens(await h.login());
    h.controls.pages = [{ value: [] }];
    h.advance(9 * MIN);
    // The request is served on its still-fresh evidence ...
    await h.identity.authenticate(first);
    await h.identity.settleBackgroundRechecks();
    // ... and the loss found in the background revokes at once.
    assert.equal(h.store.state.sessions.size, 2);
    for (const session of h.store.state.sessions.values())
      assert.ok(session.revokedAt);
    const [subject] = [...h.store.state.subjects.values()];
    assert.ok(subject.eligibilityRevokedAt);
    assert.equal(entries.at(-1).outcome, "lost");
    await rejects(h.identity.authenticate(first), "authentication-required");
    await rejects(h.identity.authenticate(second), "authentication-required");
  }
  {
    const entries = [];
    const h = identityHarness({
      input: reuseInput,
      logger: (entry) => entries.push(entry),
    });
    const input = tokens(await h.login());
    const checked = onlySession(h).eligibilityCheckedAt;
    outage(h);
    h.advance(9 * MIN);
    await h.identity.authenticate(input);
    await h.identity.settleBackgroundRechecks();
    assert.equal(onlySession(h).eligibilityCheckedAt, checked);
    assert.equal(onlySession(h).revokedAt, undefined);
    assert.equal(entries.at(-1).mode, "background");
    assert.equal(entries.at(-1).outcome, "unavailable");
    // The next due check runs on the request path as before.
    outage(h, false);
    h.advance(1 * MIN);
    const reads = h.controls.graphReads;
    const due = await h.identity.authenticate(input);
    assert.ok(h.controls.graphReads > reads);
    assert.ok(due.verifiedAt > Date.parse(checked));
    assert.equal(entries.at(-1).mode, "blocking");
    assert.equal(entries.at(-1).outcome, "eligible");
  }
});

test("a request that waits for the directory logs how long the check took", async () => {
  const entries = [];
  const h = identityHarness({
    input: long,
    logger: (entry) => entries.push(entry),
  });
  const input = tokens(await h.login());
  await h.identity.authenticate(input);
  assert.equal(entries.length, 1);
  assert.deepEqual(Object.keys(entries[0]).sort(), [
    "durationMs",
    "event",
    "mode",
    "outcome",
  ]);
  assert.equal(entries[0].event, "directory-check");
  assert.equal(entries[0].mode, "blocking");
  assert.equal(entries[0].outcome, "eligible");
  assert.ok(
    Number.isInteger(entries[0].durationMs) && entries[0].durationMs >= 0,
  );
  // A loss and an outage on the request path are logged as such.
  outage(h);
  await h.identity.authenticate(input);
  assert.equal(entries.at(-1).outcome, "unavailable");
  outage(h, false);
  h.controls.pages = [{ value: [] }];
  await rejects(h.identity.authenticate(input), "authentication-required");
  assert.equal(entries.at(-1).outcome, "lost");
  // A logger that throws never changes the outcome.
  const failing = identityHarness({
    input: long,
    logger: () => {
      throw Error("log sink down");
    },
  });
  const again = tokens(await failing.login());
  await failing.identity.authenticate(again);
});
