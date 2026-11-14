import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createHeldTokenVault } from "../../server/managed/held-token-vault.mjs";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * Migration 038, held directory tokens (owner decision 2026-10-21, "keep
 * directory link"), on PostgreSQL: the vault stores each person's delegated
 * refresh token sealed, a later sign-in wins, a rotation and a conditional
 * removal touch one sign-in only, an ended hold is never returned, and a
 * suspension, a recorded loss of eligibility or a forced sign-out deletes the
 * row in the same transaction; a suspended person's row is never written.
 * The runtime role's grants are proven by managed-db-roles.test.mjs.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const HOUR_MS = 60 * 60 * 1000;
const keyText = (id) => `${id}:${randomBytes(32).toString("base64url")}`;

test("migration 038: held directory tokens on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_held_tokens_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  let now = Date.now();
  const clock = () => now;
  const current = keyText("k1");
  const keys = parseCursorKeyring(current);
  const vault = createHeldTokenVault({ store, keys, tenantId, clock });
  const person = async (displayName) =>
    store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
  const rows = async (objectId) =>
    (
      await db.query(
        "SELECT sealed,hold_until FROM held_directory_tokens WHERE object_id=$1",
        [objectId],
      )
    ).rows;
  const token = "0.AAAA-durable-refresh-token-for-the-integration-test";

  await t.test(
    "a sealed row round-trips and never holds the token text",
    async () => {
      const alice = await person("Alice");
      const holdUntil = now + HOUR_MS;
      assert.equal(
        await vault.save(alice.objectId, {
          refreshToken: token,
          holdUntil,
        }),
        true,
      );
      const objectId = alice.objectId;
      const [row] = await rows(objectId);
      assert.ok(!row.sealed.includes(token));
      assert.ok(
        !Buffer.from(row.sealed, "base64url")
          .toString("latin1")
          .includes(token),
      );
      assert.equal(+row.hold_until, holdUntil);
      assert.deepEqual(await vault.load(objectId.toUpperCase()), {
        refreshToken: token,
        holdUntil,
      });
      // Another key: the row is unreadable here and stays for the server
      // that still lists its key.
      const other = createHeldTokenVault({
        store,
        keys: parseCursorKeyring(keyText("k1")),
        tenantId,
        clock,
      });
      assert.equal(await other.load(objectId), null);
      assert.equal((await rows(objectId)).length, 1);
      // A key rotation that still lists the old key reads it.
      const rotated = createHeldTokenVault({
        store,
        keys: parseCursorKeyring(`${keyText("k2")},${current}`),
        tenantId,
        clock,
      });
      assert.equal((await rotated.load(objectId)).refreshToken, token);
    },
  );

  await t.test(
    "a later sign-in wins; rotation and removal touch one sign-in only",
    async () => {
      const bob = await person("Bob");
      const objectId = bob.objectId;
      const first = now + HOUR_MS;
      const later = now + 2 * HOUR_MS;
      assert.equal(
        await vault.save(objectId, {
          refreshToken: "later-token",
          holdUntil: later,
        }),
        true,
      );
      // An earlier sign-in's write arriving late never replaces it.
      assert.equal(
        await vault.save(objectId, {
          refreshToken: "first-token",
          holdUntil: first,
        }),
        false,
      );
      assert.equal((await vault.load(objectId)).refreshToken, "later-token");
      assert.equal(
        await vault.rotate(objectId, {
          refreshToken: "x-token",
          holdUntil: first,
        }),
        false,
      );
      assert.equal(
        await vault.rotate(objectId, {
          refreshToken: "rotated-token",
          holdUntil: later,
        }),
        true,
      );
      assert.deepEqual(await vault.load(objectId), {
        refreshToken: "rotated-token",
        holdUntil: later,
      });
      assert.equal(await vault.remove(objectId, { holdUntil: first }), 0);
      assert.equal(await vault.remove(objectId, { holdUntil: later }), 1);
      assert.equal(await vault.load(objectId), null);
      // A rotation never revives a removed row.
      assert.equal(
        await vault.rotate(objectId, {
          refreshToken: "late",
          holdUntil: later,
        }),
        false,
      );
      assert.equal((await rows(objectId)).length, 0);
      // Unconditional removal (sign-out).
      await vault.save(objectId, { refreshToken: token, holdUntil: later });
      assert.equal(await vault.remove(objectId), 1);
    },
  );

  await t.test(
    "an ended hold is never returned and is deleted; a sign-in sweeps others",
    async () => {
      const carol = await person("Carol");
      const dave = await person("Dave");
      const c = carol.objectId;
      const d = dave.objectId;
      await vault.save(c, { refreshToken: token, holdUntil: now + 1000 });
      await vault.save(d, { refreshToken: token, holdUntil: now + 1000 });
      now += 2000;
      assert.equal(await vault.load(c), null);
      assert.equal((await rows(c)).length, 0);
      // Dave's ended row goes with the next sign-in of anyone in the tenant.
      const erin = await person("Erin");
      await vault.save(erin.objectId, {
        refreshToken: token,
        holdUntil: now + HOUR_MS,
      });
      assert.equal((await rows(d)).length, 0);
      // A hold beyond one absolute session (7 days) plus a day is refused.
      await assert.rejects(
        vault.save(d, {
          refreshToken: token,
          holdUntil: now + 9 * 24 * HOUR_MS,
        }),
      );
      assert.equal((await rows(d)).length, 0);
    },
  );

  await t.test(
    "suspension, lost eligibility and forced sign-out delete the row; a suspended person's is refused",
    async () => {
      const administrator = await person("Administrator");
      const save = async (subject) => {
        const objectId = subject.objectId;
        await vault.save(objectId, {
          refreshToken: token,
          holdUntil: now + HOUR_MS,
        });
        assert.equal((await rows(objectId)).length, 1);
        return objectId;
      };
      // Eligibility recorded as lost (session check or sign-in).
      const frank = await person("Frank");
      const f = await save(frank);
      await db.query(
        "UPDATE subjects SET eligibility_revoked_at=clock_timestamp() WHERE id=$1",
        [frank.id],
      );
      assert.equal((await rows(f)).length, 0);
      // Forced sign-out: only its audit row records it.
      const grace = await person("Grace");
      const g = await save(grace);
      const audit = (action, resource) =>
        db.query(
          "INSERT INTO audit(id,actor_id,action,resource_id,request_id) VALUES($1,$2,$3,$4,'held-token-test')",
          [randomUUID(), administrator.id, action, resource],
        );
      await audit("admin.user.update", grace.id);
      assert.equal((await rows(g)).length, 1);
      await audit("admin.user.sign-out", grace.id);
      assert.equal((await rows(g)).length, 0);
      // Suspension (with its version and audit row, as administration does).
      const heidi = await person("Heidi");
      const h = await save(heidi);
      await db.query("BEGIN");
      const version = (
        await db.query(
          "UPDATE subjects SET suspended_at=clock_timestamp(),suspended_by=$2,suspension_reason='Left the team',admin_version=admin_version+1 WHERE id=$1 RETURNING admin_version",
          [heidi.id, administrator.id],
        )
      ).rows[0].admin_version;
      await db.query(
        "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id) VALUES($1,$2,'admin.user.suspend',$3,$4,'held-token-test')",
        [randomUUID(), administrator.id, heidi.id, version],
      );
      await db.query("COMMIT");
      assert.equal((await rows(h)).length, 0);
      // A suspended person's sign-in token is never written.
      await assert.rejects(
        vault.save(h, { refreshToken: token, holdUntil: now + HOUR_MS }),
      );
      assert.equal((await rows(h)).length, 0);
      // The person of a row is fixed.
      const ivan = await person("Ivan");
      const i = await save(ivan);
      await assert.rejects(
        db.query(
          "UPDATE held_directory_tokens SET object_id=$2 WHERE object_id=$1",
          [i, randomUUID()],
        ),
        /person is fixed/,
      );
    },
  );
});
