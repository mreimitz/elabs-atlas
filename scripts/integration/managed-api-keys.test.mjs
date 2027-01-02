import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import * as oidc from "openid-client";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  API_KEY_AUDIT_ACTIONS,
  API_KEY_LAST_USED_INTERVAL_MS,
  API_KEY_LIMIT,
  apiKeyEvidenceTiming,
  apiKeyPrefix,
  createApiKeyAuthentication,
  createApiKeyServices,
  generateApiKeySecret,
  hashApiKeySecret,
  parseApiKeySecret,
  registerApiKeyRevocation,
  validateApiKeyModel,
} from "../../server/managed/api-keys.mjs";
import {
  createCredentialRevocations,
  createEntraIdentity,
  sessionAccess,
} from "../../server/managed/identity.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { createAdminServices } from "../../server/managed/admin-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { RUNTIME_GRANTS_FILE } from "../tests/helpers/runtime-grants.mjs";
import {
  groupId,
  identityHarness,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

/**
 * The documented runtime grants on the identity engine's schema "auth"
 * (DG-397, infra/azure/sql/20-runtime-grants.sql), for `role` in place of
 * atlas_runtime: every GRANT statement of that file naming schema auth.
 */
function engineGrants(role) {
  const statements = readFileSync(RUNTIME_GRANTS_FILE, "utf8")
    .replace(/--.*$/gm, "")
    .split(";")
    .map((statement) => statement.replace(/\s+/g, " ").trim())
    .filter(
      (statement) =>
        /^GRANT /.test(statement) && / ON (SCHEMA auth|auth\.)/.test(statement),
    );
  assert.ok(statements.length > 0, "the runtime grants name schema auth");
  return statements.map((statement) =>
    statement.replace(/ TO atlas_runtime$/, ` TO ${role}`),
  );
}
const DAY = 86400000;
const MINUTE = 60000;
// Long sessions, so only directory evidence decides freshness; evidence of
// a successful check authorizes for 5 minutes (the deployment ceiling and
// the smoke image's value), so stored key evidence is fresh for 4.
const long = {
  absoluteSessionMs: 6 * 3600000,
  idleSessionMs: 6 * 3600000,
  evidenceMaxAgeMs: 300000,
};
const pepper = Buffer.alloc(32, 11);
const yaml = 'diagram: "1"\nnodes:\n  - id: a\nedges: []\n';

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
async function refuses(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `${error.name}:${error.code}`);
    return true;
  });
}
async function sqlRefuses(promise, message) {
  await assert.rejects(promise, (error) => {
    assert.match(error.message, message);
    return true;
  });
}

test("personal API keys on PostgreSQL: storage, limits, authentication, revocation and services", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_keys_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-keys-engine-"));
  t.after(async () => {
    await db.end();
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(engineDir, { recursive: true, force: true });
  });
  assert.equal(await pgStore.ready(), true);
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );
  const store = instrument(pgStore);
  let now = Date.now();
  const clock = () => now;
  // The clock only moves forward; parts that need real database time (move
  // previews compare with clock_timestamp()) catch up with it first.
  const catchUp = () => (now = Math.max(now, Date.now()));

  // Isolated OIDC provider (signed ID tokens) and an in-memory directory.
  // Leavers get the directory's definitive refusal, outages any other error.
  const h = identityHarness({ input: long, store });
  const adminGroup = randomUUID();
  const people = new Map(),
    leavers = new Set(),
    outages = new Set();
  let inspections = 0;
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId) {
      const id = objectId.toLowerCase();
      inspections++;
      if (outages.has(id)) throw new Error("Graph is down");
      if (leavers.has(id) || !people.has(id))
        throw new IdentityError("authentication-required");
      const person = people.get(id),
        groupIds = [...person.groupIds].sort(),
        verifiedAt = clock();
      return {
        tenantId,
        objectId: id,
        displayName: person.displayName,
        groupIds,
        eligible: true,
        complete: true,
        identityVersion: eligibilityVersion(h.config, id, groupIds),
        verifiedAt,
        expiresAt: verifiedAt + h.config.evidenceMaxAgeMs,
      };
    },
    async inspectGroup() {
      throw new IdentityError("identity-unavailable");
    },
  };
  const identity = createEntraIdentity({
    config: h.config,
    store,
    directory,
    clock,
    oidcConfigurationFactory: (config) =>
      oidc.discovery(
        new URL(config.issuer),
        config.clientId,
        {
          client_secret: config.clientSecret,
          id_token_signed_response_alg: "RS256",
        },
        oidc.ClientSecretPost(config.clientSecret),
        { [oidc.customFetch]: h.transport },
      ),
  });
  const groupSeam = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock };
  // As composition is to build it: one registry with the "api-key" hook,
  // shared by administration and both key factories.
  const credentialRevocations = registerApiKeyRevocation(
    createCredentialRevocations(),
  );
  const keys = createApiKeyServices({
    ...settings,
    pepper,
    credentialRevocations,
  });
  const auth = createApiKeyAuthentication({
    store,
    config: h.config,
    principals: identity.principals,
    pepper,
    credentialRevocations,
    clock,
  });
  const { freshForMs } = apiKeyEvidenceTiming(h.config);
  assert.equal(freshForMs, 4 * MINUTE);
  const adminServices = createAdminServices({
    ...settings,
    administratorEvidence: groupSeam,
    credentialRevocations,
  });
  // Administration without the hook: only the database ends keys.
  const unhookedAdmin = createAdminServices({
    ...settings,
    administratorEvidence: groupSeam,
  });
  const folders = createFolderServices({
    ...settings,
    directory: identity.principals,
    administratorEvidence: groupSeam,
  });
  const reads = createManagedReadServices(settings);
  const content = createContentServices({
    ...settings,
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  });
  const moves = createMoveServices(settings);

  async function signIn(person) {
    const login = await identity.beginLogin({ returnPath: "/" });
    h.controls.claims = { oid: person.objectId, sub: person.objectId };
    const attempt = h.callbackFor(login);
    const result = await identity.completeLogin({
      callbackUrl: attempt.callbackUrl,
      bindingToken: attempt.bindingToken,
    });
    person.token = result.cookies[0].value;
    return person;
  }
  async function employee(displayName, groupIds = [groupId]) {
    const person = { objectId: randomUUID(), displayName };
    people.set(person.objectId, { displayName, groupIds });
    await signIn(person);
    person.id = (
      await db.query("SELECT id FROM subjects WHERE object_id=$1", [
        person.objectId,
      ])
    ).rows[0].id;
    return person;
  }
  /** The person's current session actor (fresh directory evidence). */
  const session = (person) =>
    identity.authenticate({ sessionToken: person.token });
  const create = async (person, input) =>
    keys.create({
      actor: await session(person),
      input,
      requestId: randomUUID(),
    });
  const list = async (person) => keys.list({ actor: await session(person) });
  const revoke = async (person, keyId) =>
    keys.revoke({
      actor: await session(person),
      keyId,
      requestId: randomUUID(),
    });
  const authenticate = (secret, requestId = randomUUID()) =>
    auth.authenticateApiKey(secret, { requestId });
  const row = async (keyId) =>
    (await db.query("SELECT * FROM api_keys WHERE id=$1", [keyId])).rows[0];
  const audits = async (resourceId) =>
    (
      await db.query(
        "SELECT actor_id,action,resource_id,resource_version,details,api_key_id FROM audit WHERE resource_id=$1 ORDER BY created_at,id",
        [resourceId],
      )
    ).rows;
  const epoch = async () =>
    (await db.query("SELECT epoch FROM policy_state")).rows[0].epoch;
  const activeSessions = async (person) =>
    (
      await db.query(
        "SELECT count(*)::int AS n FROM sessions WHERE subject_id=$1 AND revoked_at IS NULL",
        [person.id],
      )
    ).rows[0].n;

  const gail = await employee("Gail Admin", [groupId, adminGroup]),
    alice = await employee("Alice"),
    bob = await employee("Bob"),
    carol = await employee("Carol"),
    dave = await employee("Dave"),
    erin = await employee("Erin"),
    frank = await employee("Frank"),
    henry = await employee("Henry");
  const secrets = new Map();

  await t.test(
    "create five, then 409; the list carries no secret or hash; audit without secrets",
    async () => {
      const validities = ["7d", "30d", "90d", "180d", "1y"];
      const created = [];
      for (const [i, validity] of validities.entries()) {
        // One millisecond apart, so the list order is the creation order.
        now += 1;
        const result = await create(alice, { name: `Key ${i + 1}`, validity });
        validateApiKeyModel("CreatedApiKey", result);
        assert.match(result.secret, /^atlas_[A-Za-z0-9_-]{64}$/);
        assert.equal(result.key.prefix, apiKeyPrefix(result.secret));
        assert.deepEqual(parseApiKeySecret(result.secret), {
          keyId: result.key.id,
        });
        assert.equal(result.key.createdAt, new Date(now).toISOString());
        assert.equal(
          result.key.expiresAt,
          new Date(
            now +
              { "7d": 7, "30d": 30, "90d": 90, "180d": 180, "1y": 365 }[
                validity
              ] *
                DAY,
          ).toISOString(),
        );
        assert.equal(result.key.lastUsedAt, null);
        assert.equal(result.key.status, "active");
        created.push(result);
        secrets.set(result.key.id, result.secret);
      }
      await refuses(
        create(alice, { name: "Sixth", validity: "never" }),
        "conflict",
      );
      const page = await list(alice);
      validateApiKeyModel("ApiKeyList", page);
      assert.equal(page.limit, API_KEY_LIMIT);
      assert.deepEqual(
        page.items.map((k) => k.id),
        created.map((c) => c.key.id).reverse(),
      );
      for (const item of page.items)
        assert.deepEqual(Object.keys(item), [
          "id",
          "name",
          "prefix",
          "createdAt",
          "expiresAt",
          "lastUsedAt",
          "status",
        ]);
      // Nothing the server stores or lists carries a secret; nothing it
      // lists or audits carries a hash.
      const stored = (
        await db.query(
          "SELECT to_jsonb(k)::text AS text,secret_hash FROM api_keys k WHERE subject_id=$1",
          [alice.id],
        )
      ).rows;
      const auditText = JSON.stringify(
        (
          await db.query(
            "SELECT to_jsonb(a)::text AS text FROM audit a WHERE action LIKE 'api-key.%'",
          )
        ).rows,
      );
      for (const { secret, key } of created) {
        assert.ok(stored.every(({ text }) => !text.includes(secret)));
        assert.ok(!auditText.includes(secret));
        assert.equal(
          (await row(key.id)).secret_hash,
          hashApiKeySecret(pepper, secret),
        );
      }
      for (const { secret_hash: hash } of stored) {
        assert.ok(!JSON.stringify(page).includes(hash));
        assert.ok(!auditText.includes(hash));
      }
      const first = created[0];
      assert.deepEqual(await audits(first.key.id), [
        {
          actor_id: alice.id,
          action: API_KEY_AUDIT_ACTIONS.create,
          resource_id: first.key.id,
          resource_version: "1",
          details: {
            name: "Key 1",
            prefix: first.key.prefix,
            validity: "7d",
            expiresAt: first.key.expiresAt,
          },
          // A browser session acted: no key is named.
          api_key_id: null,
        },
      ]);
      // The key starts with the evidence of the creating session, whose
      // directory check ran at the moment of the creation.
      const seeded = await row(first.key.id);
      const creator = await session(alice);
      assert.equal(
        +seeded.eligibility_checked_at,
        Date.parse(first.key.createdAt),
      );
      assert.equal(
        seeded.eligibility_identity_version,
        creator.identityVersion,
      );
      assert.deepEqual(seeded.eligibility_group_ids, creator.groupIds);
      // Administration counts them through the registered hook.
      const gailActor = await session(gail);
      assert.equal(
        (
          await adminServices.getUser({
            actor: gailActor,
            subjectId: alice.id,
          })
        ).value.activeApiKeys,
        5,
      );
    },
  );

  await t.test(
    "the per-person lock and the database guard hold the limit under concurrency",
    async () => {
      const [first] = (await list(alice)).items.slice(-1);
      await revoke(alice, first.id);
      const results = await Promise.allSettled(
        [1, 2, 3].map((n) =>
          create(alice, { name: `Race ${n}`, validity: "30d" }),
        ),
      );
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      for (const r of results.filter((r) => r.status === "rejected"))
        assert.equal(r.reason.code, "conflict");
      for (const r of results.filter((r) => r.status === "fulfilled"))
        secrets.set(r.value.key.id, r.value.secret);
      // A direct insert of a sixth active key is refused by the database.
      await sqlRefuses(
        db.query(
          "INSERT INTO api_keys(id,tenant_id,subject_id,name,prefix,secret_hash,created_at,expires_at,eligibility_checked_at,eligibility_identity_version,eligibility_group_ids) VALUES($1,$2,$3,'Direct','atlas_AAAAAA',$4,$5,NULL,$5,'v','[]')",
          [randomUUID(), tenantId, alice.id, "a".repeat(64), new Date(now)],
        ),
        /api key limit/,
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM api_keys WHERE subject_id=$1 AND revoked_at IS NULL",
            [alice.id],
          )
        ).rows[0].n,
        5,
      );
    },
  );

  let aliceKey, aliceDocument;
  await t.test(
    "an API-key actor runs real write and read services as its person",
    async () => {
      catchUp();
      const { key, secret } = await create(bob, {
        name: "Bob's assistant",
        validity: "never",
      });
      secrets.set(key.id, secret);
      // Fresh evidence from the creating session: no directory call.
      const before = inspections;
      const bobActor = await authenticate(secret);
      assert.equal(inspections, before);
      assert.equal(bobActor.verifiedAt, now);
      assert.equal(bobActor.expiresAt, now + h.config.evidenceMaxAgeMs);
      // Alice's newest key, used for the first time.
      [aliceKey] = (await list(alice)).items;
      const actor = await authenticate(secrets.get(aliceKey.id));
      assert.equal(actor.credential, "api-key");
      assert.equal(actor.id, alice.id);
      assert.equal(actor.sessionId, aliceKey.id);
      assert.equal(actor.sessionVersion, "1");
      assert.equal(sessionAccess(actor, now), "full");
      // Writes: provision the Personal area, create a document and a folder.
      const root = (
        await folders.ensurePersonalRoot({ actor, requestId: randomUUID() })
      ).value;
      aliceDocument = (
        await content.create({
          actor,
          input: {
            folderId: root.id,
            title: "From an assistant",
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      assert.equal(aliceDocument.ownerId, alice.id);
      const plans = (
        await folders.create({
          actor,
          input: {
            parentId: root.id,
            name: "Plans",
            accessMode: "inherited",
            grants: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      // Reads.
      const read = await reads.authoringDocument({
        actor,
        documentId: aliceDocument.id,
      });
      assert.equal(read.id, aliceDocument.id);
      const area = await reads.personal({ actor, position: null, limit: 10 });
      assert.equal(area.root.value.id, root.id);
      // A move binds its preview to the key (not to a session).
      const preview = await moves.preview({
        actor,
        kind: "document",
        resourceId: aliceDocument.id,
        destinationFolderId: plans.id,
        requestId: randomUUID(),
      });
      assert.equal(
        (
          await db.query("SELECT session_id FROM move_previews WHERE id=$1", [
            preview.id,
          ])
        ).rows[0].session_id,
        aliceKey.id,
      );
      await moves.commit({
        actor,
        kind: "document",
        resourceId: aliceDocument.id,
        input: {
          previewId: preview.id,
          destinationFolderId: plans.id,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: false,
        },
        ifMatch: preview.sourceEtag,
        requestId: randomUUID(),
      });
      assert.equal(
        (
          await db.query("SELECT folder_id FROM documents WHERE id=$1", [
            aliceDocument.id,
          ])
        ).rows[0].folder_id,
        plans.id,
      );
      // Audit names the person, as for a browser session, and the key the
      // actions came through: every row these writes produced.
      const created = await db.query(
        "SELECT actor_id,api_key_id FROM audit WHERE resource_id=$1 AND action='document.create'",
        [aliceDocument.id],
      );
      assert.deepEqual(created.rows, [
        { actor_id: alice.id, api_key_id: aliceKey.id },
      ]);
      const written = (
        await db.query(
          "SELECT action,actor_id,api_key_id FROM audit WHERE resource_id=ANY($1::uuid[]) ORDER BY created_at,id",
          [[root.id, aliceDocument.id, plans.id]],
        )
      ).rows;
      assert.ok(written.length >= 4, JSON.stringify(written));
      for (const { action, ...attribution } of written)
        assert.deepEqual(
          attribution,
          { actor_id: alice.id, api_key_id: aliceKey.id },
          action,
        );
      // Bob's key reads nothing of Alice's.
      await refuses(
        reads.authoringDocument({
          actor: bobActor,
          documentId: aliceDocument.id,
        }),
        "not-found",
      );
      // Key management needs a browser session.
      await refuses(keys.list({ actor }), "not-found");
      await refuses(
        keys.create({
          actor,
          input: { name: "Minted", validity: "never" },
          requestId: randomUUID(),
        }),
        "not-found",
      );
      // The use was recorded.
      assert.equal(+(await row(aliceKey.id)).last_used_at, now);
      // A move preview may not name another person's credential.
      await sqlRefuses(
        db.query(
          "INSERT INTO move_previews(id,tenant_id,actor_id,session_id,session_version,identity_version,policy_epoch,resource_kind,resource_id,resource_version,destination_folder_id,destination_version,proof_digest,expires_at) VALUES($1,$2,$3,$4,1,'v',0,'document',$5,1,$6,1,$7,clock_timestamp()+interval '1 minute')",
          [
            randomUUID(),
            tenantId,
            alice.id,
            key.id,
            aliceDocument.id,
            plans.id,
            `sha256:${"0".repeat(64)}`,
          ],
        ),
        /move preview credential/,
      );
    },
  );

  await t.test(
    "the database alone names the key in audit rows, per transaction and person",
    async () => {
      // The application cannot write the column itself.
      await sqlRefuses(
        db.query(
          "INSERT INTO audit(id,actor_id,action,resource_id,request_id,api_key_id) VALUES($1,$2,'test.audit',$3,'r',$4)",
          [randomUUID(), alice.id, randomUUID(), aliceKey.id],
        ),
        /audit api key is recorded by the database/,
      );
      // A bound transaction refuses an audit row for anyone but the key's
      // person.
      await db.query("BEGIN");
      try {
        await db.query("SELECT set_config('atlas.api_key_id',$1,true)", [
          aliceKey.id,
        ]);
        await sqlRefuses(
          db.query(
            "INSERT INTO audit(id,actor_id,action,resource_id,request_id) VALUES($1,$2,'test.audit',$3,'r')",
            [randomUUID(), bob.id, randomUUID()],
          ),
          /audit api key actor/,
        );
      } finally {
        await db.query("ROLLBACK");
      }
      // Binding changes no row: alone it does not advance the policy epoch,
      // even in a policy transaction.
      const epochBefore = await epoch();
      await store.transaction(
        (tx) => tx.apiKeys.bindAudit({ id: aliceKey.id }),
        {
          policyMutation: true,
        },
      );
      assert.equal(await epoch(), epochBefore);
      // It names its own transaction's rows and ends with the transaction.
      const bound = await store.transaction(async (tx) => {
        await tx.apiKeys.bindAudit({ id: aliceKey.id });
        return tx.audit.append({
          actorId: alice.id,
          action: "test.bound",
          resourceId: randomUUID(),
          requestId: randomUUID(),
        });
      });
      assert.equal(bound.apiKeyId, aliceKey.id);
      const after = await store.transaction((tx) =>
        tx.audit.append({
          actorId: alice.id,
          action: "test.unbound",
          resourceId: randomUUID(),
          requestId: randomUUID(),
        }),
      );
      assert.equal(after.apiKeyId, null);
      // A read transaction writes no audit row and cannot bind.
      await refuses(
        store.read((tx) => tx.apiKeys.bindAudit({ id: aliceKey.id })),
        "read-only-transaction",
      );
    },
  );

  await t.test(
    "revoke: own keys only, at once, audited; refused keys never authenticate",
    async () => {
      const victim = (await list(alice)).items[1];
      // Another person's, unknown and malformed keys.
      await refuses(revoke(bob, victim.id), "not-found");
      await refuses(revoke(alice, randomUUID()), "not-found");
      // An actor authenticated before the revocation stops working with it.
      const before = await authenticate(secrets.get(victim.id));
      const epochBefore = await epoch();
      assert.deepEqual(await revoke(alice, victim.id), { revoked: true });
      assert.ok(BigInt(await epoch()) > BigInt(epochBefore));
      await refuses(
        reads.authoringDocument({
          actor: before,
          documentId: aliceDocument.id,
        }),
        "authentication-required",
      );
      await refuses(
        authenticate(secrets.get(victim.id)),
        "authentication-required",
      );
      await refuses(revoke(alice, victim.id), "not-found");
      assert.ok(!(await list(alice)).items.some((k) => k.id === victim.id));
      const revoked = await row(victim.id);
      assert.equal(revoked.revoke_reason, "owner");
      assert.equal(revoked.revoked_by, alice.id);
      assert.equal(revoked.version, "2");
      assert.deepEqual((await audits(victim.id)).at(-1), {
        actor_id: alice.id,
        action: API_KEY_AUDIT_ACTIONS.revoke,
        resource_id: victim.id,
        resource_version: "2",
        details: { prefix: victim.prefix },
        api_key_id: null,
      });
      // Wrong secrets and unknown keys.
      await refuses(
        authenticate(generateApiKeySecret(aliceKey.id)),
        "authentication-required",
      );
      await refuses(
        authenticate(generateApiKeySecret(randomUUID())),
        "authentication-required",
      );
      // History is permanent and identity immutable.
      await sqlRefuses(
        db.query("DELETE FROM api_keys WHERE id=$1", [aliceKey.id]),
        /api key history is permanent/,
      );
      for (const change of [
        "name='renamed'",
        "secret_hash=repeat('b',64)",
        "expires_at=NULL",
      ])
        await sqlRefuses(
          db.query(`UPDATE api_keys SET ${change} WHERE id=$1`, [aliceKey.id]),
          /api key identity immutable/,
        );
      await sqlRefuses(
        db.query("UPDATE api_keys SET version=version+1 WHERE id=$1", [
          aliceKey.id,
        ]),
        /only revocation advances/,
      );
      await sqlRefuses(
        db.query("UPDATE api_keys SET last_used_at=created_at WHERE id=$1", [
          aliceKey.id,
        ]),
        /last use only advances/,
      );
      await sqlRefuses(
        db.query("UPDATE api_keys SET last_used_at=last_used_at WHERE id=$1", [
          victim.id,
        ]),
        /revoked api key is final/,
      );
      // Only the decided durations exist.
      await sqlRefuses(
        db.query(
          "INSERT INTO api_keys(id,tenant_id,subject_id,name,prefix,secret_hash,created_at,expires_at,eligibility_checked_at,eligibility_identity_version,eligibility_group_ids) VALUES($1,$2,$3,'Odd','atlas_AAAAAA',$4,$5,$5::timestamptz+interval '8 days',$5,'v','[]')",
          [randomUUID(), tenantId, henry.id, "c".repeat(64), new Date(now)],
        ),
        /api_keys_validity/,
      );
    },
  );

  await t.test(
    "suspension and forced sign-out end keys; the database ends them without the hook too",
    async () => {
      const carolKeys = [
        await create(carol, { name: "One", validity: "30d" }),
        await create(carol, { name: "Two", validity: "never" }),
      ];
      const carolActor = await authenticate(carolKeys[0].secret);
      const gailActor = await session(gail);
      const { etag } = await adminServices.getUser({
        actor: gailActor,
        subjectId: carol.id,
      });
      const suspended = await adminServices.suspend({
        actor: gailActor,
        subjectId: carol.id,
        input: { reason: "Left the company" },
        ifMatch: etag,
        requestId: randomUUID(),
      });
      assert.equal(suspended.value.activeApiKeys, 0);
      assert.equal(suspended.value.activeSessions, 0);
      const audit = await db.query(
        "SELECT details FROM audit WHERE resource_id=$1 AND action='admin.user.suspend'",
        [carol.id],
      );
      assert.equal(audit.rows[0].details.revokedApiKeys, 2);
      for (const { key, secret } of carolKeys) {
        assert.equal((await row(key.id)).revoke_reason, "suspension");
        await refuses(authenticate(secret), "authentication-required");
      }
      await refuses(
        reads.personal({ actor: carolActor, position: null, limit: 1 }),
        "authentication-required",
      );
      // The database refuses a key for a suspended person.
      await sqlRefuses(
        db.query(
          "INSERT INTO api_keys(id,tenant_id,subject_id,name,prefix,secret_hash,created_at,expires_at,eligibility_checked_at,eligibility_identity_version,eligibility_group_ids) VALUES($1,$2,$3,'Direct','atlas_AAAAAA',$4,$5,NULL,$5,'v','[]')",
          [randomUUID(), tenantId, carol.id, "d".repeat(64), new Date(now)],
        ),
        /api key subject not active/,
      );
      // Without the registered hook the trigger still ends the keys.
      const daveKey = await create(dave, { name: "Dave", validity: "90d" });
      const daveEtag = (
        await unhookedAdmin.getUser({ actor: gailActor, subjectId: dave.id })
      ).etag;
      await unhookedAdmin.suspend({
        actor: gailActor,
        subjectId: dave.id,
        input: { reason: "Left" },
        ifMatch: daveEtag,
        requestId: randomUUID(),
      });
      assert.equal(
        (
          await db.query(
            "SELECT details FROM audit WHERE resource_id=$1 AND action='admin.user.suspend'",
            [dave.id],
          )
        ).rows[0].details.revokedApiKeys,
        0,
      );
      assert.equal((await row(daveKey.key.id)).revoke_reason, "suspension");
      await refuses(authenticate(daveKey.secret), "authentication-required");
      // Forced sign-out ends keys too; the person may sign in and start again.
      const henryKey = await create(henry, { name: "Henry", validity: "7d" });
      const signedOut = await adminServices.signOut({
        actor: gailActor,
        subjectId: henry.id,
        requestId: randomUUID(),
      });
      assert.deepEqual(signedOut.value, {
        revokedSessions: 1,
        revokedApiKeys: 1,
      });
      assert.equal((await row(henryKey.key.id)).revoke_reason, "sign-out");
      await refuses(authenticate(henryKey.secret), "authentication-required");
      await signIn(henry);
      const again = await create(henry, { name: "Again", validity: "7d" });
      assert.equal((await authenticate(again.secret)).id, henry.id);
      // Without the hook a forced sign-out still ends every active key: the
      // database does it when the sign-out is recorded, and only the
      // reported number (0) shows the missing hook. The administrator acts
      // through her own key here, so the sign-out's audit row names it.
      const ivy = await employee("Ivy");
      const ivyKeys = [
        await create(ivy, { name: "Forever", validity: "never" }),
        await create(ivy, { name: "Week", validity: "7d" }),
      ];
      const gailKey = await create(gail, {
        name: "Gail's assistant",
        validity: "30d",
      });
      const requestId = randomUUID();
      const unhooked = await unhookedAdmin.signOut({
        actor: await authenticate(gailKey.secret),
        subjectId: ivy.id,
        requestId,
      });
      assert.deepEqual(unhooked.value, {
        revokedSessions: 1,
        revokedApiKeys: 0,
      });
      for (const { key, secret } of ivyKeys) {
        const ended = await row(key.id);
        assert.equal(ended.revoke_reason, "sign-out");
        assert.equal(ended.version, "2");
        await refuses(authenticate(secret), "authentication-required");
      }
      assert.deepEqual(
        (
          await db.query(
            "SELECT actor_id,action,resource_id,api_key_id FROM audit WHERE request_id=$1",
            [requestId],
          )
        ).rows,
        [
          {
            actor_id: gail.id,
            action: "admin.user.sign-out",
            resource_id: ivy.id,
            api_key_id: gailKey.key.id,
          },
        ],
      );
      // The administrator's own key is untouched.
      assert.equal((await row(gailKey.key.id)).revoked_at, null);
    },
  );

  await t.test(
    "a loss of eligibility recorded through a session ends the person's keys",
    async () => {
      const frankKey = await create(frank, {
        name: "Frank",
        validity: "never",
      });
      leavers.add(frank.objectId);
      await refuses(session(frank), "authentication-required");
      const ended = await row(frankKey.key.id);
      assert.equal(ended.revoke_reason, "eligibility-lost");
      await refuses(authenticate(frankKey.secret), "authentication-required");
      // Back in the directory: the old key stays dead; a new sign-in works.
      leavers.delete(frank.objectId);
      await refuses(authenticate(frankKey.secret), "authentication-required");
      // Evidence must postdate the recorded loss to sign in again.
      now += 1000;
      await signIn(frank);
      const fresh = await create(frank, { name: "New", validity: "7d" });
      assert.equal((await authenticate(fresh.secret)).id, frank.id);
    },
  );

  await t.test(
    "the documented runtime grant on api_keys suffices; readiness requires each of its privileges",
    async () => {
      // Move previews compare with the database clock: run while the
      // suite's clock is still close to it.
      catchUp();
      // A runtime role as a deployment provisions it: the existing grants as
      // the other least-privilege suites model them and, on api_keys, exactly
      // the schema 10 grant (SELECT, INSERT, UPDATE; no DELETE or TRUNCATE).
      // The schema 10 triggers run with this role's rights; it has no
      // EXECUTE on their functions. A forced sign-out also ends the person's
      // identity engine sessions in its own transaction (DG-397,
      // identityEngine.endSessions), with the documented engine grants on
      // schema auth (engineGrants).
      const role = `atlas_keys_runtime_${randomUUID().replaceAll("-", "")}`;
      const password = randomBytes(24).toString("hex");
      await db.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
      const runtimeUrl = new URL(url);
      runtimeUrl.username = role;
      runtimeUrl.password = password;
      const runtime = createPostgresStore({
        connectionString: runtimeUrl.href,
        ssl: false,
      });
      const direct = new pg.Client({ connectionString: runtimeUrl.href });
      try {
        await direct.connect();
        for (const sql of [
          `GRANT USAGE ON SCHEMA public TO ${role}`,
          `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${role}`,
          `REVOKE INSERT,UPDATE,DELETE ON document_manifest_seals,revision_manifest_seals,publication_manifest_seals,proposal_manifest_seals,review_approval_receipts,schema_migrations FROM ${role}`,
          `REVOKE DELETE ON administrator_grants FROM ${role}`,
          `REVOKE ALL ON api_keys FROM ${role}`,
          `GRANT SELECT,INSERT,UPDATE ON api_keys TO ${role}`,
          `GRANT EXECUTE ON FUNCTION valid_catalog_descriptor(text,text),canonical_catalog_json(jsonb),valid_catalog_metadata(jsonb) TO ${role}`,
          ...engineGrants(role),
        ])
          await db.query(sql);
        assert.equal(await runtime.ready(), true);
        for (const sql of ["DELETE FROM api_keys", "TRUNCATE api_keys"])
          await assert.rejects(direct.query(sql), (e) => e.code === "42501");
        const as = { store: runtime, tenantId, clock };
        const runtimeKeys = createApiKeyServices({
          ...as,
          pepper,
          credentialRevocations,
        });
        const runtimeAuth = createApiKeyAuthentication({
          store: runtime,
          config: h.config,
          principals: identity.principals,
          pepper,
          credentialRevocations,
          clock,
        });
        const runtimeAdmin = createAdminServices({
          ...as,
          administratorEvidence: groupSeam,
          credentialRevocations,
        });
        const runtimeUnhooked = createAdminServices({
          ...as,
          administratorEvidence: groupSeam,
        });
        const runtimeFolders = createFolderServices({
          ...as,
          directory: identity.principals,
          administratorEvidence: groupSeam,
        });
        const runtimeMoves = createMoveServices(as);
        const gailActor = await session(gail);
        const suspend = async (services, person) =>
          services.suspend({
            actor: gailActor,
            subjectId: person.id,
            input: { reason: "Left" },
            ifMatch: (
              await services.getUser({ actor: gailActor, subjectId: person.id })
            ).etag,
            requestId: randomUUID(),
          });
        const subject = async (person) =>
          (
            await db.query(
              "SELECT suspended_at,eligibility_revoked_at FROM subjects WHERE id=$1",
              [person.id],
            )
          ).rows[0];

        // A key's whole life under the role: create, list, use (last use),
        // an audited write through the key, revoke.
        const kim = await employee("Kim");
        const kimSession = await session(kim);
        const kept = await runtimeKeys.create({
          actor: kimSession,
          input: { name: "Runtime", validity: "30d" },
          requestId: randomUUID(),
        });
        const dropped = await runtimeKeys.create({
          actor: kimSession,
          input: { name: "Dropped", validity: "7d" },
          requestId: randomUUID(),
        });
        assert.deepEqual(
          (await runtimeKeys.list({ actor: kimSession })).items
            .map((k) => k.id)
            .sort(),
          [kept.key.id, dropped.key.id].sort(),
        );
        const kimKey = await runtimeAuth.authenticateApiKey(kept.secret, {
          requestId: randomUUID(),
        });
        assert.equal(+(await row(kept.key.id)).last_used_at, now);
        const kimRoot = (
          await runtimeFolders.ensurePersonalRoot({
            actor: kimKey,
            requestId: randomUUID(),
          })
        ).value;
        assert.deepEqual(
          (
            await db.query(
              "SELECT DISTINCT api_key_id FROM audit WHERE resource_id=$1",
              [kimRoot.id],
            )
          ).rows,
          [{ api_key_id: kept.key.id }],
        );
        assert.deepEqual(
          await runtimeKeys.revoke({
            actor: kimSession,
            keyId: dropped.key.id,
            requestId: randomUUID(),
          }),
          { revoked: true },
        );
        // Forced sign-out: the hook and the trigger on its audit row both
        // update api_keys.
        assert.deepEqual(
          (
            await runtimeAdmin.signOut({
              actor: gailActor,
              subjectId: kim.id,
              requestId: randomUUID(),
            })
          ).value,
          { revokedSessions: 1, revokedApiKeys: 1 },
        );
        assert.equal((await row(kept.key.id)).revoke_reason, "sign-out");
        // Suspension of a person without keys, without the hook: only the
        // trigger on the person's row updates api_keys, and finds nothing.
        const jack = await employee("Jack");
        await suspend(runtimeUnhooked, jack);
        assert.notEqual((await subject(jack)).suspended_at, null);
        // Suspension through the hook of a person with a key.
        const liam = await employee("Liam");
        const liamKey = await runtimeKeys.create({
          actor: await session(liam),
          input: { name: "Liam", validity: "never" },
          requestId: randomUUID(),
        });
        assert.equal(
          (await suspend(runtimeAdmin, liam)).value.activeApiKeys,
          0,
        );
        assert.equal((await row(liamKey.key.id)).revoke_reason, "suspension");
        // A move preview made by a browser session: its credential guard
        // reads api_keys as well as sessions.
        const olga = await employee("Olga");
        const olgaSession = await session(olga);
        const olgaRoot = (
          await folders.ensurePersonalRoot({
            actor: olgaSession,
            requestId: randomUUID(),
          })
        ).value;
        const olgaDocument = (
          await content.create({
            actor: olgaSession,
            input: {
              folderId: olgaRoot.id,
              title: "Runtime move",
              kind: "diagram",
              yaml,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        const destination = (
          await folders.create({
            actor: olgaSession,
            input: {
              parentId: olgaRoot.id,
              name: "Destination",
              accessMode: "inherited",
              grants: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        const preview = () =>
          runtimeMoves.preview({
            actor: olgaSession,
            kind: "document",
            resourceId: olgaDocument.id,
            destinationFolderId: destination.id,
            requestId: randomUUID(),
          });
        const made = await preview();
        assert.equal(
          (
            await db.query("SELECT session_id FROM move_previews WHERE id=$1", [
              made.id,
            ])
          ).rows[0].session_id,
          olgaSession.sessionId,
        );

        // Without any one of the three privileges the store is not ready,
        // and what that privilege serves fails and writes nothing.
        const without = async (privilege, check) => {
          await db.query(`REVOKE ${privilege} ON api_keys FROM ${role}`);
          try {
            assert.equal(await runtime.ready(), false, privilege);
            await check();
          } finally {
            await db.query(`GRANT ${privilege} ON api_keys TO ${role}`);
          }
        };
        const count = async (sql, values = []) =>
          (await db.query(sql, values)).rows[0].n;
        const pia = await employee("Pia");
        await without("UPDATE", async () => {
          const audited = await count("SELECT count(*)::int AS n FROM audit");
          await refuses(suspend(runtimeUnhooked, pia), "store-unavailable");
          await refuses(
            runtime.transaction(
              (tx) =>
                tx.sessions.revokeSubject({
                  subjectId: pia.id,
                  now: new Date(now),
                }),
              { policyMutation: true },
            ),
            "store-unavailable",
          );
          assert.deepEqual(await subject(pia), {
            suspended_at: null,
            eligibility_revoked_at: null,
          });
          assert.equal(
            await count("SELECT count(*)::int AS n FROM audit"),
            audited,
          );
        });
        await without("INSERT", async () => {
          await refuses(
            runtimeKeys.create({
              actor: await session(pia),
              input: { name: "Pia", validity: "7d" },
              requestId: randomUUID(),
            }),
            "store-unavailable",
          );
          assert.equal(
            await count(
              "SELECT count(*)::int AS n FROM api_keys WHERE subject_id=$1",
              [pia.id],
            ),
            0,
          );
        });
        await without("SELECT", async () => {
          const previews = () =>
            count(
              "SELECT count(*)::int AS n FROM move_previews WHERE actor_id=$1",
              [olga.id],
            );
          const before = await previews();
          await refuses(preview(), "store-unavailable");
          assert.equal(await previews(), before);
        });
        assert.equal(await runtime.ready(), true);

        // A positive loss seen through a key: key authentication revokes
        // the keys and sessions, and the trigger on the recorded loss runs.
        const mia = await employee("Mia");
        const miaKey = await runtimeKeys.create({
          actor: await session(mia),
          input: { name: "Mia", validity: "90d" },
          requestId: randomUUID(),
        });
        leavers.add(mia.objectId);
        now += freshForMs;
        await refuses(
          runtimeAuth.authenticateApiKey(miaKey.secret, {
            requestId: randomUUID(),
          }),
          "authentication-required",
        );
        assert.equal(
          (await row(miaKey.key.id)).revoke_reason,
          "eligibility-lost",
        );
        assert.notEqual((await subject(mia)).eligibility_revoked_at, null);
        assert.equal(await activeSessions(mia), 0);
      } finally {
        await direct.end();
        await runtime.close();
        await db.query(`DROP OWNED BY ${role}`);
        await db.query(`DROP ROLE ${role}`);
      }
    },
  );

  await t.test("the last use is recorded at most once a minute", async () => {
    const { key, secret } = await create(erin, {
      name: "Throttled",
      validity: "30d",
    });
    await authenticate(secret);
    const first = +(await row(key.id)).last_used_at;
    assert.equal(first, now);
    const commits = store.state.commits;
    now += API_KEY_LAST_USED_INTERVAL_MS - 1;
    await authenticate(secret);
    assert.equal(+(await row(key.id)).last_used_at, first);
    assert.equal(store.state.commits, commits);
    now += 1;
    await authenticate(secret);
    assert.equal(+(await row(key.id)).last_used_at, now);
    assert.equal(store.state.commits, commits + 1);
    // The statement throttles on its own as well.
    await store.transaction((tx) =>
      tx.apiKeys.recordUse({
        id: key.id,
        version: "1",
        now: new Date(now + 1000),
        minIntervalMs: API_KEY_LAST_USED_INTERVAL_MS,
      }),
    );
    assert.equal(+(await row(key.id)).last_used_at, now);
    // Stored evidence is used for 4 of its 5 minutes, then re-checked live
    // and persisted, although the 15-minute window is far from over.
    const checkedAt = +(await row(key.id)).eligibility_checked_at;
    const checks = inspections;
    now = checkedAt + freshForMs - 1;
    assert.equal((await authenticate(secret)).verifiedAt, checkedAt);
    assert.equal(inspections, checks);
    now += 1;
    const live = await authenticate(secret);
    assert.equal(inspections, checks + 1);
    assert.equal(live.verifiedAt, now);
    assert.equal(live.expiresAt, now + h.config.evidenceMaxAgeMs);
    assert.equal(+(await row(key.id)).eligibility_checked_at, now);
    // DG-339: the statement returns the row as stored. An older check that
    // commits late stores nothing and gets the newer stored evidence back,
    // which the key check then acts with (never its own wider groups).
    const held = await row(key.id);
    const wider = [
      ...held.eligibility_group_ids,
      "ffffffff-ffff-4fff-8fff-ffffffffffff",
    ];
    const late = await store.transaction((tx) =>
      tx.apiKeys.recordUse({
        id: key.id,
        version: "1",
        now: new Date(now),
        minIntervalMs: API_KEY_LAST_USED_INTERVAL_MS,
        evidence: {
          checkedAt: new Date(now - 1),
          identityVersion: "older-check",
          groupIds: wider,
        },
      }),
    );
    assert.equal(Date.parse(late.eligibilityCheckedAt), now);
    assert.equal(
      late.eligibilityIdentityVersion,
      held.eligibility_identity_version,
    );
    assert.deepEqual(late.eligibilityGroupIds, held.eligibility_group_ids);
    assert.deepEqual(
      (await row(key.id)).eligibility_group_ids,
      held.eligibility_group_ids,
    );
  });

  // DG-592. Reverts: in api-keys.mjs, `if (!(actor.writableUntil - clock() < earlyMs)) return
  // actor;` to `return actor;` (no second check is stored); in checkEarly, `await record(found,
  // now, evidence)` to `{}` (refused, and the row keeps the old check); in askDirectory, the
  // `store.transaction` of the loss (the key stays active).
  await t.test(
    "an early check is stored with the key and recognized by it; a loss it finds ends the key",
    async () => {
      catchUp();
      const ivy = await employee("Ivy");
      await folders.ensurePersonalRoot({
        actor: await session(ivy),
        requestId: randomUUID(),
      });
      const { key, secret } = await create(ivy, {
        name: "Early",
        validity: "30d",
      });
      const early = (actor, requestId = randomUUID()) =>
        auth.refreshEarly(actor, { requestId });
      now += 3 * MINUTE;
      const before = await authenticate(secret);
      const checks = inspections;
      const both = await Promise.all([early(before), early(before)]);
      assert.equal(inspections, checks + 1);
      for (const actor of both)
        assert.equal(actor.writableUntil, now + 5 * MINUTE);
      assert.equal(+(await row(key.id)).eligibility_checked_at, now);
      await reads.personal({ actor: both[0], position: null, limit: 5 });
      // A request that began before it asks nobody either.
      assert.equal((await early(before)).verifiedAt, now);
      assert.equal(inspections, checks + 1);
      now += 3 * MINUTE;
      const last = await authenticate(secret);
      leavers.add(ivy.objectId);
      const requestId = randomUUID();
      await refuses(early(last, requestId), "authentication-required");
      assert.equal((await row(key.id)).revoke_reason, "eligibility-lost");
      assert.equal(await activeSessions(ivy), 0);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM event_outbox WHERE request_id=$1 AND type='access.revoked'",
            [requestId],
          )
        ).rows[0].n,
        1,
      );
      await refuses(authenticate(secret), "authentication-required");
    },
  );

  await t.test(
    "G-REVOCATION: outage grace is read-only, then refused; a positive loss revokes keys and sessions",
    async () => {
      catchUp();
      const root = (
        await folders.ensurePersonalRoot({
          actor: await session(erin),
          requestId: randomUUID(),
        })
      ).value;
      const { key, secret } = await create(erin, {
        name: "Outage",
        validity: "never",
      });
      const created = now;
      const writeAs = (actor) =>
        content.create({
          actor,
          input: {
            folderId: root.id,
            title: "Grace",
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        });
      outages.add(erin.objectId);
      // Re-check due but inside the window: full access on stored evidence.
      now = created + 14.5 * MINUTE;
      const inWindow = await authenticate(secret);
      assert.equal(inWindow.verifiedAt, created);
      assert.equal(sessionAccess(inWindow, now), "full");
      // Grace: reads work, writes are refused and write nothing.
      now = created + 20 * MINUTE;
      const grace = await authenticate(secret);
      assert.equal(sessionAccess(grace, now), "read-only");
      await reads.personal({ actor: grace, position: null, limit: 5 });
      const auditCount = async () =>
        (await db.query("SELECT count(*)::int AS n FROM audit")).rows[0].n;
      const audited = await auditCount();
      await refuses(writeAs(grace), "session-read-only");
      assert.equal(await auditCount(), audited);
      // Beyond the grace hour: refused until a check succeeds.
      now = created + 76 * MINUTE;
      await refuses(authenticate(secret), "identity-unavailable");
      outages.delete(erin.objectId);
      const back = await authenticate(secret);
      assert.equal(back.verifiedAt, now);
      assert.equal(+(await row(key.id)).eligibility_checked_at, now);
      await writeAs(back);
      // Positive loss: every key and session of Erin ends at once.
      await signIn(erin);
      const second = await create(erin, { name: "Second", validity: "1y" });
      assert.ok((await activeSessions(erin)) > 0);
      leavers.add(erin.objectId);
      now += 15 * MINUTE;
      const requestId = randomUUID();
      await refuses(authenticate(secret, requestId), "authentication-required");
      for (const id of [key.id, second.key.id])
        assert.equal((await row(id)).revoke_reason, "eligibility-lost");
      assert.equal(await activeSessions(erin), 0);
      assert.ok(
        (
          await db.query(
            "SELECT eligibility_revoked_at FROM subjects WHERE id=$1",
            [erin.id],
          )
        ).rows[0].eligibility_revoked_at,
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT type,resource_id FROM event_outbox WHERE request_id=$1",
            [requestId],
          )
        ).rows,
        [{ type: "access.revoked", resource_id: erin.id }],
      );
    },
  );

  await t.test(
    "expiry: an expired key is refused, listed as expired and frees its slot",
    async () => {
      const { key, secret } = await create(bob, {
        name: "Short",
        validity: "7d",
      });
      assert.equal((await authenticate(secret)).id, bob.id);
      now = Date.parse(key.expiresAt) - 1;
      // Bob's sessions have expired by now; he signs in again.
      await signIn(bob);
      await authenticate(secret);
      now += 1;
      await refuses(authenticate(secret), "authentication-required");
      const page = await list(bob);
      assert.equal(page.items.find((k) => k.id === key.id).status, "expired");
      assert.equal(page.items[0].status, "active");
      assert.equal(page.items.at(-1).id, key.id);
      // Expired keys do not count against the limit.
      assert.equal(
        (await keys.list({ actor: await session(bob) })).items.filter(
          (k) => k.status === "active",
        ).length,
        1,
      );
      for (let n = 0; n < API_KEY_LIMIT - 1; n++)
        await create(bob, { name: `Again ${n}`, validity: "30d" });
      await refuses(
        create(bob, { name: "Too many", validity: "30d" }),
        "conflict",
      );
      // An expired key can still be revoked, which removes it from the list.
      await revoke(bob, key.id);
      assert.ok(!(await list(bob)).items.some((k) => k.id === key.id));
    },
  );

  await t.test(
    "a group removed in the directory ends its authority through a key within the evidence freshness",
    async () => {
      catchUp();
      const ivy = await employee("Ivy Admin", [groupId, adminGroup]);
      const { secret } = await create(ivy, {
        name: "Admin key",
        validity: "7d",
      });
      const first = await authenticate(secret);
      const checkedAt = first.verifiedAt;
      assert.ok(first.groupIds.includes(adminGroup));
      assert.equal(await adminServices.gate({ actor: first }), true);
      // The directory drops Ivy from the administrator group.
      people.get(ivy.objectId).groupIds = [groupId];
      // Inside the stored evidence's freshness the key keeps it (no
      // directory call): the documented propagation delay.
      const asked = inspections;
      now = checkedAt + freshForMs - 1;
      const stored = await authenticate(secret);
      assert.equal(stored.verifiedAt, checkedAt);
      assert.equal(inspections, asked);
      assert.equal(await adminServices.gate({ actor: stored }), true);
      // Then the directory is asked: the group is gone, and so is the
      // administrator authority, for this request and any later one.
      now = checkedAt + freshForMs;
      const live = await authenticate(secret);
      assert.equal(inspections, asked + 1);
      assert.equal(live.verifiedAt, now);
      assert.ok(!live.groupIds.includes(adminGroup));
      await refuses(adminServices.gate({ actor: live }), "not-found");
      // An actor still carrying the old evidence no longer matches the key.
      await refuses(
        adminServices.gate({ actor: stored }),
        "authentication-required",
      );
    },
  );
});
