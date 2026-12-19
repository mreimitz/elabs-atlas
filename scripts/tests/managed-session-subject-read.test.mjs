// DG-337: a service's session recheck reads the session row and the actor's
// subject in one statement (`subjects.getWithSession`), and checks both
// exactly as identity.recheckSession did with its two reads.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readModelRepositories } from "../../server/managed/repositories/read-models.mjs";
import { recheckServiceSession } from "../../server/managed/service-context.mjs";
import { row } from "../../server/managed/repositories/common.mjs";
import {
  identityRepositories,
  SUBJECT_COLUMNS as PRODUCTION_SUBJECT_COLUMNS,
  subjectRowSql,
} from "../../server/managed/repositories/identity.mjs";
import { createAdministratorAuthority } from "../../server/managed/facts.mjs";

// The subjects row `subjects.get` reads, in table order. Spelled out here so
// the fake row below names every column; the first test holds it equal to
// the repository's export, and managed-identity's DB test proves the export
// names exactly the table's columns.
const SUBJECT_COLUMNS = [
  "id",
  "tenant_id",
  "object_id",
  "display_name",
  "created_at",
  "eligibility_revoked_at",
  "admin_version",
  "admin_changed_xid",
  "atlas_administrator",
  "suspended_at",
  "suspended_by",
  "suspension_reason",
  "last_sign_in_at",
  "marker_color",
  "identity_provider",
  "external_subject",
];
const tenantId = randomUUID(),
  subjectId = randomUUID(),
  objectId = randomUUID(),
  sessionId = randomUUID(),
  NOW = Date.parse("2026-11-11T10:00:00Z");

test("the column list here is the repository's SUBJECT_COLUMNS, in order", () => {
  assert.deepEqual(SUBJECT_COLUMNS, PRODUCTION_SUBJECT_COLUMNS);
});

function database() {
  return {
    bytes: "120",
    subjects: new Map([
      [
        subjectId,
        {
          id: subjectId,
          tenant_id: tenantId,
          object_id: objectId,
          display_name: "Bob",
        },
      ],
    ]),
    // The rest of the subject row the identity repository's `get` reads.
    identity: {
      created_at: new Date(NOW - 86400000),
      eligibility_revoked_at: null,
      admin_version: "4",
      admin_changed_xid: "77",
      atlas_administrator: true,
      suspended_at: null,
      suspended_by: null,
      suspension_reason: null,
      last_sign_in_at: new Date(NOW - 60000),
      marker_color: null,
      identity_provider: "entra",
      external_subject: null,
      invited: false,
    },
    // DG-602: every column of the sessions table, in its order.
    session: {
      id: sessionId,
      subject_id: subjectId,
      token_hash: "a".repeat(64),
      csrf_hash: "b".repeat(64),
      absolute_expires_at: new Date(NOW + 3600000),
      idle_expires_at: new Date(NOW + 600000),
      revoked_at: null,
      version: "3",
      created_at: new Date(NOW - 60000),
      eligibility_checked_at: null,
      eligibility_identity_version: null,
      eligibility_group_ids: null,
    },
  };
}
// The identity repository's `getValid` conditions, on the fake's one row.
const valid = (s, id, version, now) =>
  s.id === id &&
  s.version === version &&
  s.revoked_at === null &&
  s.absolute_expires_at > now &&
  s.idle_expires_at > now;
const subjectRow = (db, id, max) => {
  const s = db.subjects.get(id);
  if (!s) return null;
  return BigInt(db.bytes) <= BigInt(max)
    ? { batch_bytes: db.bytes, batch_found: true, ...s }
    : { batch_bytes: db.bytes, batch_found: null };
};
// `subjects.get`'s row (`SELECT s.*,` the invitation flag), in its order.
const identityRow = (db, id) => {
  const s = db.subjects.get(id);
  if (!s) return null;
  const all = { ...s, ...db.identity };
  return Object.fromEntries(
    [...SUBJECT_COLUMNS, "invited"].map((c) => [c, all[c]]),
  );
};
function fakeTx(db, { writable = false } = {}) {
  const statements = [];
  const tx = {
    policyEpoch: "1",
    statements,
    canWrite() {
      return Boolean(writable);
    },
    write() {
      if (!writable)
        throw Object.assign(new Error(), { code: "read-only-transaction" });
    },
    async query(sql, values = []) {
      statements.push(sql);
      if (sql.startsWith("UPDATE subjects SET suspended_at")) {
        db.identity.suspended_at = new Date(NOW);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("LEFT JOIN sessions se")) {
        const [id, max, sid, version, now] = values;
        const s = valid(db.session, sid, version, now) ? db.session : null;
        const sub = subjectRow(db, id, max) ?? {};
        const out = {};
        for (const k of Object.keys(db.session)) out[k] = s ? s[k] : null;
        // The session row's width (`jsonb_object_keys(to_jsonb(se))`).
        out.batch_session_width = s
          ? Object.keys(s).length + (db.addedColumns ?? 0)
          : 0;
        for (const c of [
          "batch_bytes",
          "batch_found",
          "id",
          "tenant_id",
          "object_id",
          "display_name",
        ])
          out[`batch_session_subject_${c}`] = sub[c] ?? null;
        const identity = identityRow(db, id) ?? {};
        for (const c of [...SUBJECT_COLUMNS, "invited"])
          out[`batch_identity_subject_${c}`] = identity[c] ?? null;
        return { rows: [out] };
      }
      if (sql.startsWith("SELECT s.*,EXISTS(") && sql.endsWith("s.id=$1")) {
        const r = identityRow(db, values[0]);
        return { rows: r ? [r] : [] };
      }
      if (sql.includes("FROM subjects s CROSS JOIN LATERAL")) {
        const r = subjectRow(db, values[0], values[1]);
        return { rows: r ? [r] : [] };
      }
      throw new Error(`unexpected statement: ${sql}`);
    },
    sessions: {
      async getValid({ id, version, now }) {
        statements.push("SELECT * FROM sessions");
        return valid(db.session, id, version, now) ? row(db.session) : null;
      },
    },
    subjects: {},
  };
  Object.assign(tx, readModelRepositories(tx));
  return tx;
}
const actor = () => ({
  id: subjectId,
  tenantId,
  objectId,
  sessionId,
  sessionVersion: "3",
  identityVersion: "1",
  eligible: true,
  complete: true,
  verifiedAt: NOW - 1000,
  expiresAt: NOW + 3600000,
  writableUntil: NOW + 600000,
});
const settings = { tenantId, readBudget: { metadataBytes: "100000" } };
const recheck = (tx, a = actor(), now = NOW) =>
  recheckServiceSession(tx, a, settings, now);
const code = (expected) => (e) => e?.code === expected;

test("the recheck reads the session and its subject in one statement and charges the subject as before", async () => {
  const db = database(),
    tx = fakeTx(db);
  const { session, readBudget } = await recheck(tx);
  assert.equal(tx.statements.length, 1, "one statement");
  assert.deepEqual(session, row(db.session));
  assert.deepEqual(Object.keys(session), Object.keys(row(db.session)));
  // The subject's measured bytes are charged once, as its own read did.
  assert.equal(readBudget.metadataBytes, String(100000 - 120));
  // The subject read is shared: the request's next read of it sends nothing.
  const s = await tx.readModels
    .withMetadataBudget({ maxBytes: "1000" })
    .subjects.get({ tenantId, id: subjectId });
  assert.deepEqual(s, {
    id: subjectId,
    tenantId,
    objectId,
    displayName: "Bob",
  });
  assert.equal(tx.statements.length, 1);
  // A second recheck in the transaction: its subject is shared, so the
  // session is read on its own and the subject answered from memory,
  // still charged.
  tx.statements.length = 0;
  const again = await recheck(tx);
  assert.deepEqual(again.session, row(db.session));
  assert.deepEqual(tx.statements, ["SELECT * FROM sessions"]);
  assert.equal(again.readBudget.metadataBytes, String(100000 - 120));
  // An actor that fails its own bounds is refused before any statement.
  const fresh = fakeTx(database());
  await assert.rejects(
    recheck(fresh, { ...actor(), expiresAt: NOW }),
    code("authentication-required"),
  );
  assert.equal(fresh.statements.length, 0);
});

// DG-602: the combined statement lists the session row's columns by name
// (so it is a named statement); a session row of another width (a later
// add-only migration) is not answered from it: the recheck reads the
// session and the subject on their own, as without the combined read.
test("a session row of another width than the listed columns is read on its own, not from the combined statement", async () => {
  const db = database();
  db.addedColumns = 1;
  const tx = fakeTx(db);
  const { session } = await recheck(tx);
  assert.deepEqual(session, row(db.session));
  assert.equal(tx.statements[0].includes("LEFT JOIN sessions se"), true);
  assert.equal(
    tx.statements.includes("SELECT * FROM sessions"),
    true,
    "the session is read on its own",
  );
  // A refused session is still refused on that path.
  const stale = database();
  stale.addedColumns = 1;
  stale.session.version = "4";
  await assert.rejects(recheck(fakeTx(stale)), code("authentication-required"));
});

// Each refusal comes from the one combined statement (the session joined
// with its subject), as identity.recheckSession refused it with two reads.
const COMBINED = "LEFT JOIN sessions se";
async function refusedByCombined(db, expected) {
  const tx = fakeTx(db);
  await assert.rejects(recheck(tx), code(expected));
  assert.equal(tx.statements.length, 1, "one statement");
  assert.ok(tx.statements[0].includes(COMBINED), "the combined statement");
}

test("a revoked, expired, idle or other-version session is refused from the combined statement", async () => {
  for (const change of [
    (s) => (s.revoked_at = new Date(NOW - 1)),
    (s) => (s.absolute_expires_at = new Date(NOW)),
    (s) => (s.idle_expires_at = new Date(NOW - 1)),
    (s) => (s.version = "4"),
  ]) {
    const db = database();
    change(db.session);
    await refusedByCombined(db, "authentication-required");
  }
});

test("a session of another subject, a missing or foreign subject, a subject of another tenant, or one past the budget is refused from the combined statement", async () => {
  let db = database();
  db.session.subject_id = randomUUID();
  await refusedByCombined(db, "authentication-required");
  db = database();
  db.subjects.clear();
  await refusedByCombined(db, "not-found");
  db = database();
  db.subjects.get(subjectId).object_id = randomUUID();
  await refusedByCombined(db, "authentication-required");
  db = database();
  db.subjects.get(subjectId).tenant_id = randomUUID();
  await refusedByCombined(db, "inconsistent-read-model");
  db = database();
  db.bytes = "200000";
  await refusedByCombined(db, "read-budget-exceeded");
});

// DG-337: the combined statement also reads the actor's row as the identity
// repository's `subjects.get` does; the administrator evidence of the same
// transaction answers from it until the transaction writes.
const withIdentity = (tx) => {
  tx.subjects = identityRepositories(tx).subjects;
  return tx;
};
const adminActor = () => ({ ...actor(), groupIds: [] });
const authority = createAdministratorAuthority({ tenantId });

test("after the recheck, the actor's subject read and administrator evidence send nothing and answer as a fresh read", async () => {
  const db = database(),
    tx = withIdentity(fakeTx(db));
  await recheck(tx, adminActor());
  assert.equal(tx.statements.length, 1);
  const fresh = withIdentity(fakeTx(db));
  const expected = await fresh.subjects.get(subjectId);
  assert.equal(fresh.statements.length, 1, "a fresh read sends its statement");
  const remembered = await tx.subjects.get(subjectId);
  assert.deepStrictEqual(remembered, expected);
  assert.deepStrictEqual(Object.keys(remembered), Object.keys(expected));
  const evidence = await authority.evidence(tx, {
    actor: adminActor(),
    now: NOW,
  });
  assert.equal(evidence?.source, "atlas-grant");
  assert.equal(tx.statements.length, 1, "nothing more sent");
  // Another subject is read as before.
  await assert.rejects(tx.subjects.get(randomUUID()), code("not-found"));
  assert.equal(tx.statements.length, 2);
  // Never across transactions: the next one reads again.
  const next = withIdentity(fakeTx(db));
  await next.subjects.get(subjectId);
  assert.equal(next.statements.length, 1);
});

test("once the transaction writes, the evidence reads the subject again and refuses a suspension made in it", async () => {
  const db = database(),
    tx = withIdentity(fakeTx(db, { writable: true }));
  await recheck(tx, adminActor());
  assert.equal(
    (await authority.evidence(tx, { actor: adminActor(), now: NOW }))?.source,
    "atlas-grant",
  );
  assert.equal(tx.statements.length, 1);
  await tx.query(
    "UPDATE subjects SET suspended_at=clock_timestamp() WHERE id=$1",
    [subjectId],
  );
  tx.statements.length = 0;
  assert.equal(
    await authority.evidence(tx, { actor: adminActor(), now: NOW }),
    null,
  );
  assert.equal(tx.statements.length, 1, "the subject is read again");
  assert.ok(tx.statements[0].startsWith("SELECT s.*,EXISTS("));
});

// DG-396 fix: an upsert passed no subject key names only the columns it
// named before schema 103, so the table's defaults record 'entra' and NULL
// and a database migrated only to an older schema still accepts it; one
// passed a key names both key columns and binds them.
function capturingTx() {
  const sent = [];
  return {
    sent,
    canWrite() {
      return true;
    },
    write() {},
    async query(text, values) {
      sent.push({ text, values });
      return {
        rows: [{ id: values[0], tenant_id: values[1], object_id: values[2] }],
      };
    },
  };
}
const insertColumns = (text) =>
  /^INSERT INTO subjects\(([^)]*)\)/.exec(text)[1].split(",");
test("an upsert without a subject key names no key columns; with one it names and binds both", async () => {
  const base = { tenantId, objectId, displayName: "Bob" };
  const plain = capturingTx();
  await identityRepositories(plain).subjects.upsert(base);
  assert.equal(plain.sent.length, 1);
  assert.deepEqual(insertColumns(plain.sent[0].text), [
    "id",
    "tenant_id",
    "object_id",
    "display_name",
  ]);
  assert.equal(plain.sent[0].values.length, 4);
  assert.doesNotMatch(plain.sent[0].text, /identity_provider|external_subject/);
  for (const [key, bound] of [
    [{ identityProvider: "entra" }, ["entra", null]],
    [{ externalSubject: "ext-1" }, ["entra", "ext-1"]],
    [{ identityProvider: "oidc-x", externalSubject: null }, ["oidc-x", null]],
  ]) {
    const keyed = capturingTx();
    await identityRepositories(keyed).subjects.upsert({ ...base, ...key });
    assert.deepEqual(insertColumns(keyed.sent[0].text), [
      "id",
      "tenant_id",
      "object_id",
      "display_name",
      "identity_provider",
      "external_subject",
    ]);
    assert.deepEqual(keyed.sent[0].values.slice(1), [
      tenantId,
      objectId,
      "Bob",
      ...bound,
    ]);
  }
  // A malformed key is still refused before any SQL.
  const refused = capturingTx();
  await assert.rejects(
    identityRepositories(refused).subjects.upsert({
      ...base,
      identityProvider: "Not A Kind",
    }),
    { code: "invalid-input" },
  );
  assert.equal(refused.sent.length, 0);
});

// DG-396 fix: the subject read (and the session recheck that embeds it)
// reads the two schema 103 key columns through the row's JSON, so it runs
// on a database before 103; every other column is read directly, in
// SUBJECT_COLUMNS order under its own name.
test("the subject read names the key columns through to_jsonb and every other column directly, in order", () => {
  const sql = subjectRowSql("$1");
  const expected = PRODUCTION_SUBJECT_COLUMNS.map((c) =>
    c === "identity_provider" || c === "external_subject"
      ? `to_jsonb(s)->>'${c}' AS ${c}`
      : `s.${c}`,
  ).join();
  assert.ok(
    sql.startsWith(`SELECT ${expected},`),
    `subject read selects ${expected}`,
  );
  assert.doesNotMatch(sql, /s\.(identity_provider|external_subject)\b/);
  assert.match(sql, / FROM subjects s WHERE s\.id=\$1$/);
});
