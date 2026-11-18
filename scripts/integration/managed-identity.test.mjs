import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { sessionAccess } from "../../server/managed/identity.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import {
  createManagedReadServices,
  READ_ONLY_REFUSED_CAPABILITIES,
} from "../../server/managed/read-services.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  createAdministratorAuthority,
  createGroupAdministratorEvidence,
} from "../../server/managed/facts.mjs";
import { SUBJECT_COLUMNS } from "../../server/managed/repositories/identity.mjs";
import {
  identityHarness,
  tenantId,
  objectId,
  groupId,
} from "../tests/helpers/identity-harness.mjs";
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");
const denies = (expected) => (error) => error.code === expected;
const cookies = (result) => ({
  sessionToken: result.cookies[0].value,
  csrfToken: result.cookies[1].value,
});
// Every statement any pg.Client sends while `fn` runs (the listing-cost
// pattern): all statements, transactions begun, and session writes.
async function counted(fn) {
  const original = pg.Client.prototype.query;
  const counts = { statements: 0, transactions: 0, writes: 0 };
  pg.Client.prototype.query = function (...args) {
    const text = String(args[0]?.text ?? args[0]);
    counts.statements++;
    if (/^\s*BEGIN\b/i.test(text)) counts.transactions++;
    if (/^\s*UPDATE sessions\b/i.test(text)) counts.writes++;
    return original.apply(this, args);
  };
  try {
    return { result: await fn(), ...counts };
  } finally {
    pg.Client.prototype.query = original;
  }
}
function instrument(store) {
  const state = { commits: 0 };
  return {
    state,
    read: (fn) => store.read(fn),
    ready: () => store.ready(),
    transaction: async (fn, options) => {
      const result = await store.transaction(fn, options);
      state.commits++;
      return result;
    },
  };
}
test("real PostgreSQL identity persistence with isolated signed OIDC transport", async (t) => {
  // Self-sufficient like the other suites: `--suite managed-identity` alone starts on an empty
  // database. In a full run the store suite has already migrated it, and this applies nothing.
  await migrateManaged({ connectionString, ssl: false });
  const store = createPostgresStore({ connectionString, ssl: false });
  const secondStore = createPostgresStore({ connectionString, ssl: false });
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  try {
    assert.equal(await store.ready(), true);
    const h = identityHarness({ store: instrument(store) });
    await t.test(
      "failed real protocol exchange sees the consumed attempt committed from a different DB connection",
      async () => {
        const attempt = await h.begin();
        h.controls.beforeExchange = async () => {
          const rows = await admin.query(
            "SELECT state_hash FROM login_attempts WHERE state_hash=$1",
            [h.digest(attempt.authorization.searchParams.get("state"))],
          );
          assert.equal(rows.rowCount, 0);
        };
        h.controls.tokenFailure = true;
        await assert.rejects(
          h.identity.completeLogin(attempt),
          denies("authentication-required"),
        );
        const exchanges = h.controls.exchanges;
        await assert.rejects(
          h.identity.completeLogin(attempt),
          denies("authentication-required"),
        );
        assert.equal(h.controls.exchanges, exchanges);
        h.controls.tokenFailure = false;
        h.controls.beforeExchange = undefined;
      },
    );
    const logged = await h.login();
    const input = cookies(logged);
    const slot = identityHarness({ store: instrument(secondStore) });
    await t.test(
      "two PG pools share hash-only opaque sessions and reload CSRF; trusted evidence rechecks transactionally",
      async () => {
        const row = (
          await admin.query(
            "SELECT token_hash,csrf_hash FROM sessions WHERE id=$1",
            [logged.actor.sessionId],
          )
        ).rows[0];
        assert.equal(row.token_hash, h.digest(input.sessionToken));
        assert.equal(row.csrf_hash, h.digest(input.csrfToken));
        assert.deepEqual(await slot.identity.csrf(input), {
          token: input.csrfToken,
          cacheControl: "no-store",
        });
        const actor = await slot.identity.authenticate(input);
        assert.equal(actor.id, logged.actor.id);
        assert.equal(actor.tenantId, tenantId);
        assert.equal(actor.objectId, objectId);
        await secondStore.read((tx) => slot.identity.recheckSession(tx, actor));
      },
    );
    await t.test(
      "session rotation atomically revokes the old shared session and logout revokes the replacement",
      async () => {
        const attempt = await h.begin();
        const replacement = await h.identity.completeLogin({
          ...attempt,
          previousSessionToken: input.sessionToken,
        });
        await assert.rejects(
          slot.identity.authenticate(input),
          denies("authentication-required"),
        );
        const next = cookies(replacement);
        await slot.identity.logout({ ...next, origin: h.config.origin });
        await assert.rejects(
          h.identity.authenticate(next),
          denies("authentication-required"),
        );
        const old = (
          await admin.query(
            "SELECT version,revoked_at FROM sessions WHERE id=$1",
            [logged.actor.sessionId],
          )
        ).rows[0];
        assert.equal(old.version, "2");
        assert(old.revoked_at);
      },
    );
    await t.test(
      "persisted expiry denies a cookie on another slot",
      async () => {
        const active = await h.login();
        await admin.query(
          "UPDATE sessions SET idle_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
          [active.actor.sessionId],
        );
        await assert.rejects(
          slot.identity.authenticate(cookies(active)),
          denies("authentication-required"),
        );
      },
    );
    await t.test(
      "G-REVOCATION: slots share the last successful check; grace is read-only in real transactions",
      async () => {
        const MIN = 60000;
        const long = {
          absoluteSessionMs: 6 * 3600000,
          idleSessionMs: 6 * 3600000,
        };
        const a = identityHarness({ input: long, store: instrument(store) });
        const b = identityHarness({
          input: long,
          store: instrument(secondStore),
        });
        // The two slots share one clock, as the times below assume. Each
        // harness starts its clock when created, before generating its keys,
        // so B starts later than A; left apart, B's sign-in near the end is
        // "newer" than A's check of it and A must act on evidence dated after
        // its own clock (DG-339's stored-evidence rule), which it refuses.
        a.advance(b.now() - a.now());
        assert.equal(a.now(), b.now());
        const step = (ms) => {
          a.advance(ms);
          b.advance(ms);
        };
        const session = cookies(await a.login());
        const persisted = async () =>
          (
            await admin.query(
              "SELECT eligibility_checked_at,eligibility_identity_version,eligibility_group_ids,revoked_at FROM sessions WHERE token_hash=$1",
              [a.digest(session.sessionToken)],
            )
          ).rows[0];
        assert.deepEqual((await persisted()).eligibility_group_ids, [groupId]);
        step(10 * MIN);
        const checked = await a.identity.authenticate(session);
        assert.equal(
          +(await persisted()).eligibility_checked_at,
          checked.verifiedAt,
        );
        // Slot B's directory is down; slot A's check 14 minutes ago is fresh.
        step(14 * MIN);
        b.controls.pageFailure = 1;
        const fresh = await b.identity.authenticate(session);
        assert.equal(fresh.verifiedAt, checked.verifiedAt);
        assert.equal(fresh.identityVersion, checked.identityVersion);
        assert.equal(
          sessionAccess(fresh, checked.verifiedAt + 14 * MIN),
          "full",
        );
        step(2 * MIN);
        const grace = await b.identity.authenticate(session);
        const at = checked.verifiedAt + 16 * MIN;
        assert.equal(sessionAccess(grace, at), "read-only");
        // Session v2 from the real read service reports writes unavailable
        // in grace and stays the plain session while fresh.
        const sessionAt = (when, actor) =>
          createManagedReadServices({
            store: secondStore,
            clock: () => when,
            tenantId,
          }).session({ actor, deploymentRole: "employee" });
        const graceSession = await sessionAt(at, grace);
        validateManagedModel("Session", graceSession);
        assert.deepEqual(Object.keys(graceSession.capabilities), [
          "session.read",
          ...READ_ONLY_REFUSED_CAPABILITIES,
        ]);
        for (const name of READ_ONLY_REFUSED_CAPABILITIES)
          assert.deepEqual(graceSession.capabilities[name], {
            allowed: false,
            reason: "unavailable",
          });
        assert.deepEqual(
          (await sessionAt(checked.verifiedAt + 14 * MIN, fresh)).capabilities,
          { "session.read": { allowed: true, reason: "allowed" } },
        );
        const c = createServiceContext({
          store: secondStore,
          tenantId,
          clock: () => at,
        });
        const counts = async () =>
          (
            await admin.query(
              "SELECT (SELECT count(*) FROM subjects) AS subjects,(SELECT count(*) FROM audit) AS audit,(SELECT count(*) FROM sessions) AS sessions,(SELECT max(epoch) FROM policy_state) AS epoch",
            )
          ).rows[0];
        const before = await counts();
        await secondStore.read((tx) => c.authenticate(tx, grace));
        // DG-337: the recheck's one statement (`subjects.getWithSession`)
        // answers exactly what its two reads (`sessions.getValid`, then
        // `subjects.get`) return, and no session where getValid has none.
        const withBudget = (tx) =>
          tx.readModels.withMetadataBudget({ maxBytes: "1000000" });
        const combinedRead = (tx, version, when) =>
          withBudget(tx).subjects.getWithSession({
            tenantId,
            id: grace.id,
            sessionId: grace.sessionId,
            version,
            now: new Date(when),
          });
        await secondStore.read(async (tx) => {
          const one = await combinedRead(tx, grace.sessionVersion, at);
          const expected = await tx.sessions.getValid({
            id: grace.sessionId,
            version: grace.sessionVersion,
            now: new Date(at),
          });
          assert.ok(expected);
          assert.deepEqual(one.session, expected);
          assert.deepEqual(Object.keys(one.session), Object.keys(expected));
          const subject = one.subject();
          assert.deepEqual(
            subject,
            await secondStore.read((other) =>
              withBudget(other).subjects.get({ tenantId, id: grace.id }),
            ),
          );
          // Shared: the transaction's next subject read sends nothing new.
          assert.equal(await combinedRead(tx, grace.sessionVersion, at), null);
        });
        await secondStore.read(async (tx) => {
          // Another version of the session: none, as getValid.
          const later = (BigInt(grace.sessionVersion) + 1n).toString();
          assert.equal(
            await tx.sessions.getValid({
              id: grace.sessionId,
              version: later,
              now: new Date(at),
            }),
            null,
          );
          assert.equal((await combinedRead(tx, later, at)).session, null);
        });
        await secondStore.read(async (tx) => {
          // Past its absolute expiry (a year on): no session, as getValid.
          const when = at + 366 * 24 * 60 * MIN;
          assert.equal(
            await tx.sessions.getValid({
              id: grace.sessionId,
              version: grace.sessionVersion,
              now: new Date(when),
            }),
            null,
          );
          assert.equal(
            (await combinedRead(tx, grace.sessionVersion, when)).session,
            null,
          );
        });
        // Past its idle expiry (moved to just before `at` by the admin
        // connection, then restored), before its absolute expiry: none, as
        // getValid.
        const saved = (
          await admin.query(
            "SELECT idle_expires_at,absolute_expires_at FROM sessions WHERE id=$1",
            [grace.sessionId],
          )
        ).rows[0];
        assert.ok(saved.absolute_expires_at.getTime() > at);
        await admin.query(
          "UPDATE sessions SET idle_expires_at=$2 WHERE id=$1",
          [grace.sessionId, new Date(at - 1)],
        );
        try {
          await secondStore.read(async (tx) => {
            assert.equal(
              await tx.sessions.getValid({
                id: grace.sessionId,
                version: grace.sessionVersion,
                now: new Date(at),
              }),
              null,
            );
            assert.equal(
              (await combinedRead(tx, grace.sessionVersion, at)).session,
              null,
            );
          });
        } finally {
          await admin.query(
            "UPDATE sessions SET idle_expires_at=$2 WHERE id=$1",
            [grace.sessionId, saved.idle_expires_at],
          );
        }
        // Revoked (its new version, so only the revocation refuses it):
        // none, as getValid. The transaction is rolled back (the store
        // reports the callback's error as its own), so the answers are
        // checked after it.
        let afterRevoke = null;
        await assert.rejects(
          secondStore.transaction(async (tx) => {
            const revoked = await tx.sessions.revoke({
              id: grace.sessionId,
              now: new Date(at),
            });
            const version = String(revoked.version);
            afterRevoke = {
              getValid: await tx.sessions.getValid({
                id: grace.sessionId,
                version,
                now: new Date(at),
              }),
              combined: (await combinedRead(tx, version, at)).session,
            };
            throw new Error("roll back");
          }),
        );
        assert.deepEqual(afterRevoke, { getValid: null, combined: null });
        assert.equal(
          (
            await admin.query("SELECT revoked_at FROM sessions WHERE id=$1", [
              grace.sessionId,
            ])
          ).rows[0].revoked_at,
          null,
          "the revocation was rolled back",
        );
        // A missing subject and another tenant's read refuse as
        // subjects.get refuses them.
        const refusal = async (read) => {
          try {
            await read();
          } catch (e) {
            return e?.code;
          }
          return "answered";
        };
        for (const [readTenant, subjectId] of [
          [tenantId, randomUUID()],
          [randomUUID(), grace.id],
        ]) {
          const expected = await secondStore.read((tx) =>
            refusal(() =>
              withBudget(tx).subjects.get({
                tenantId: readTenant,
                id: subjectId,
              }),
            ),
          );
          assert.notEqual(expected, "answered");
          const actual = await secondStore.read(async (tx) => {
            const found = await withBudget(tx).subjects.getWithSession({
              tenantId: readTenant,
              id: subjectId,
              sessionId: grace.sessionId,
              version: grace.sessionVersion,
              now: new Date(at),
            });
            return refusal(() => found.subject());
          });
          assert.equal(actual, expected);
        }
        let reached = false;
        await assert.rejects(
          secondStore.transaction(async (tx) => {
            await c.authenticate(tx, grace);
            reached = true;
            await tx.subjects.upsert({
              tenantId,
              objectId: "99999999-9999-4999-8999-999999999999",
              displayName: "must not exist",
            });
          }),
          denies("session-read-only"),
        );
        await assert.rejects(
          secondStore.transaction((tx) => c.authenticate(tx, grace), {
            policyMutation: true,
          }),
          denies("session-read-only"),
        );
        assert.equal(reached, false);
        assert.deepEqual(await counts(), before);
        // 15 minutes + one hour after the last success: refused (503).
        step(60 * MIN);
        await assert.rejects(
          b.identity.authenticate(session),
          denies("identity-unavailable"),
        );
        // Recovery on slot B is shared: slot A in an outage is fresh again.
        b.controls.pageFailure = 0;
        const recovered = await b.identity.authenticate(session);
        a.controls.pageFailure = 1;
        step(MIN);
        const viaA = await a.identity.authenticate(session);
        assert.equal(viaA.verifiedAt, recovered.verifiedAt);
        assert.equal(sessionAccess(viaA, recovered.verifiedAt + MIN), "full");
        // Positive loss on slot B revokes for slot A immediately.
        b.controls.pages = [{ value: [] }];
        await assert.rejects(
          b.identity.authenticate(session),
          denies("authentication-required"),
        );
        assert.ok((await persisted()).revoked_at);
        await assert.rejects(
          a.identity.authenticate(session),
          denies("authentication-required"),
        );
        // The subject records the revocation time; evidence checked at or
        // before it can neither create (sign-in race) nor refresh a session.
        const marker = (
          await admin.query(
            "SELECT s.eligibility_revoked_at,se.id,se.version FROM subjects s JOIN sessions se ON se.subject_id=s.id WHERE se.token_hash=$1",
            [a.digest(session.sessionToken)],
          )
        ).rows[0];
        assert.ok(marker.eligibility_revoked_at);
        await admin.query("UPDATE sessions SET revoked_at=NULL WHERE id=$1", [
          marker.id,
        ]);
        const touch = (checkedAt) =>
          secondStore.transaction((tx) =>
            tx.sessions.touch({
              id: marker.id,
              version: marker.version,
              idleExpiresAt: new Date(+marker.eligibility_revoked_at + 1000),
              now: new Date(+marker.eligibility_revoked_at),
              eligibility: {
                checkedAt: new Date(checkedAt),
                identityVersion: "v",
                groupIds: [groupId],
              },
            }),
          );
        assert.equal(await touch(+marker.eligibility_revoked_at), null);
        assert.ok(await touch(+marker.eligibility_revoked_at + 1));
        await admin.query(
          "UPDATE sessions SET revoked_at=clock_timestamp() WHERE id=$1",
          [marker.id],
        );
        // Restoring membership needs a new sign-in with newer evidence.
        b.controls.pages = a.controls.pages;
        a.controls.pageFailure = 0;
        step(MIN);
        const again = cookies(await b.login());
        assert.equal(
          sessionAccess(
            await a.identity.authenticate(again),
            recovered.verifiedAt + 2 * MIN,
          ),
          "full",
        );
        // This case ran on injected clocks hours ahead of real time; clear its
        // future revocation marker so later suites sharing the database (and
        // the same fixture user) sign in on the real clock.
        await admin.query(
          "UPDATE subjects SET eligibility_revoked_at=NULL WHERE object_id=$1",
          [objectId],
        );
      },
    );
    await t.test(
      "request cost: fresh evidence takes one transaction and writes only when the idle extension is due",
      async () => {
        const MIN = 60000;
        // Reuse ten minutes, idle one hour (slack 36 s), absolute six hours.
        const r = identityHarness({
          input: {
            absoluteSessionMs: 6 * 3600000,
            idleSessionMs: 3600000,
            sessionEvidenceReuseMs: 10 * MIN,
          },
          store: instrument(store),
        });
        const session = cookies(await r.login());
        const idle = async () =>
          +(
            await admin.query(
              "SELECT idle_expires_at FROM sessions WHERE token_hash=$1",
              [r.digest(session.sessionToken)],
            )
          ).rows[0].idle_expires_at;
        const measure = async (ms) => {
          r.advance(ms);
          const before = await idle();
          const { result, statements, transactions, writes } = await counted(
            () => r.identity.authenticate(session),
          );
          const after = await idle();
          return {
            actor: result,
            statements,
            transactions,
            writes,
            before,
            after,
          };
        };
        // Within the idle slack, then past it.
        const quiet = await measure(10000);
        const touched = await measure(MIN);
        // A request that waits for a live directory check (reuse off): its
        // shape is unchanged, one read before the check and one write after.
        const l = identityHarness({ store: instrument(store) });
        const liveSession = cookies(await l.login());
        const live = await counted(() => l.identity.authenticate(liveSession));
        const report = (name, m) =>
          t.diagnostic(
            `${name}: ${m.statements} statements, ${m.transactions} transaction(s), ${m.writes} session write(s)`,
          );
        report("fresh, idle extension not due", quiet);
        report("fresh, idle extension due", touched);
        report("live directory check", live);
        assert.equal(live.transactions, 2);
        assert.equal(live.writes, 1);
        assert.equal(quiet.transactions, 1);
        assert.equal(quiet.writes, 0);
        // BEGIN, policy lock, session, subject, COMMIT.
        assert.equal(quiet.statements, 5);
        assert.equal(quiet.after, quiet.before);
        // Past the slack: the same transaction extends the idle expiry.
        assert.equal(touched.transactions, 1);
        assert.equal(touched.writes, 1);
        assert.equal(touched.statements, 6);
        assert.ok(touched.after > touched.before);
        // Signed in at the evidence time; now 70 s later, plus the idle hour.
        assert.equal(touched.after, touched.actor.verifiedAt + 70000 + 3600000);
        // A revoked session is refused at the next request in that one
        // transaction, before any directory call.
        const other = cookies(await r.login());
        await r.identity.logout({ ...other, origin: r.config.origin });
        const graph = r.controls.graphReads;
        await assert.rejects(
          r.identity.authenticate(other),
          denies("authentication-required"),
        );
        assert.equal(r.controls.graphReads, graph);
        // Nearly due: served at once, re-checked in the background, and the
        // newer evidence lands in PostgreSQL for every slot.
        r.advance(8 * MIN);
        const served = await r.identity.authenticate(session);
        await r.identity.settleBackgroundRechecks();
        const checked = +(
          await admin.query(
            "SELECT eligibility_checked_at FROM sessions WHERE token_hash=$1",
            [r.digest(session.sessionToken)],
          )
        ).rows[0].eligibility_checked_at;
        assert.ok(checked > served.verifiedAt);
        const slotB = identityHarness({
          input: {
            absoluteSessionMs: 6 * 3600000,
            idleSessionMs: 3600000,
            sessionEvidenceReuseMs: 10 * MIN,
          },
          store: instrument(secondStore),
        });
        // Slot B's clock started a moment after slot A's: two minutes after
        // the background check, well inside its reuse window.
        slotB.advance(70000 + 8 * MIN + 2 * MIN);
        const reads = slotB.controls.graphReads;
        const viaB = await slotB.identity.authenticate(session);
        assert.equal(viaB.verifiedAt, checked);
        assert.equal(slotB.controls.graphReads, reads);
      },
    );
    await t.test(
      "DG-337: the session recheck's subject row answers the administrator evidence of its transaction until it writes",
      async () => {
        // The folded row names every subjects column, in the table's order.
        const columns = (
          await admin.query(
            "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='subjects' ORDER BY ordinal_position",
          )
        ).rows.map((r) => r.column_name);
        assert.deepEqual(SUBJECT_COLUMNS, columns);
        const g = identityHarness({ store: instrument(store) });
        const actor = await g.identity.authenticate(cookies(await g.login()));
        assert.ok(actor.groupIds.includes(groupId));
        const at = actor.verifiedAt + 1000;
        const groupEvidence = createGroupAdministratorEvidence({
          tenantId,
          groupObjectId: groupId,
        });
        const c = createServiceContext({
          store,
          tenantId,
          clock: () => at,
          administratorEvidence: groupEvidence,
        });
        const authority = createAdministratorAuthority({
          tenantId,
          groupEvidence,
        });
        const fresh = await store.read((tx) => tx.subjects.get(actor.id));
        // A read request: after the recheck, the subject read and the
        // evidence send nothing and answer exactly what a fresh read does.
        await store.read(async (tx) => {
          await c.authenticate(tx, actor);
          const remembered = await counted(() => tx.subjects.get(actor.id));
          assert.equal(remembered.statements, 0);
          assert.deepStrictEqual(remembered.result, fresh);
          assert.deepStrictEqual(
            Object.keys(remembered.result),
            Object.keys(fresh),
          );
          assert.equal(
            JSON.stringify(remembered.result),
            JSON.stringify(fresh),
          );
          const evidence = await counted(() =>
            authority.evidence(tx, { actor, now: at }),
          );
          assert.equal(evidence.statements, 0);
          assert.equal(evidence.result?.source, "administrator-group");
        });
        // Never across transactions: the next one reads the row again.
        await store.read(async (tx) => {
          const again = await counted(() => tx.subjects.get(actor.id));
          assert.equal(again.statements, 1);
          assert.deepStrictEqual(again.result, fresh);
        });
        // A write transaction that suspends the actor: the same request's
        // evidence reads the row again and refuses. Rolled back.
        const rolledBack = Error("rolled back");
        await assert.rejects(
          store.transaction(
            async (tx) => {
              const other = await tx.subjects.upsert({
                tenantId,
                objectId: randomUUID(),
                displayName: "Suspender",
              });
              await c.authenticate(tx, actor);
              const before = await counted(() =>
                authority.evidence(tx, { actor, now: at }),
              );
              assert.equal(before.statements, 0);
              assert.equal(before.result?.source, "administrator-group");
              await tx.administration.setSuspension({
                tenantId,
                id: actor.id,
                expectedVersion: fresh.adminVersion,
                suspension: { by: other.id, reason: "DG-337 test" },
              });
              const after = await counted(() =>
                authority.evidence(tx, { actor, now: at }),
              );
              assert.equal(after.statements, 1);
              assert.equal(after.result, null);
              assert.ok((await tx.subjects.get(actor.id)).suspendedAt);
              throw rolledBack;
            },
            { policyMutation: true },
          ),
          (error) => error === rolledBack || error?.cause === rolledBack,
        );
        assert.equal(
          (await store.read((tx) => tx.subjects.get(actor.id))).suspendedAt,
          null,
        );
      },
    );
  } finally {
    await admin.end();
    await store.close();
    await secondStore.close();
  }
});
