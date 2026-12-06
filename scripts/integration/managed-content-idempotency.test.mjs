import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";

/**
 * DG-343 (safe retries, service side), on PostgreSQL: the content create and save commands take an
 * optional `idempotencyKey`. The same key with the same request replays the first answer (the
 * create's document, the save's revision, read again as the caller with the document's current
 * ETag) and writes nothing more; the same key with another request is 409 `conflict` and writes
 * nothing; the key is the caller's own (another person with the same key gets their own create);
 * two concurrent duplicates serialize on the key's lock and the second replays the first; a person
 * who can no longer read the document gets `not-found`, never the stored answer; a dry run takes no
 * key.
 */
const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");
const code = (c) => (e) => e.code === c;
// The stored operation names, spelled out so this file also loads without the change (revert proof).
const CONTENT_CREATE_OPERATION = "content.create",
  CONTENT_SAVE_OPERATION = "content.save";

test("DG-343: a keyed content create or save replays its first answer", async (t) => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_idem_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let client, store, store2, temp;
  const now = Date.now(),
    tenantId = randomUUID(),
    group = randomUUID();
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    client = new pg.Client({ connectionString: connection.href });
    await client.connect();
    assert.deepEqual(
      await migrateManaged({ connectionString: connection.href, ssl: false }),
      FRESH_MIGRATION,
    );
    store = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    store2 = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    temp = await mkdtemp(join(tmpdir(), "atlas-idem-"));
    await buildManagedEngine({ outDir: temp });
    const engine = await import(
      pathToFileURL(join(temp, "content-engine.mjs")).href
    );
    async function actor(name) {
      const s = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId: randomUUID(),
            displayName: name,
          }),
        ),
        session = await store.transaction((tx) =>
          tx.sessions.create({
            subjectId: s.id,
            tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
            csrfHash: "b".repeat(64),
            absoluteExpiresAt: new Date(now + 3600000),
            idleExpiresAt: new Date(now + 3600000),
          }),
        );
      return {
        ...s,
        eligible: true,
        complete: true,
        groupIds: [group],
        verifiedAt: now - 1,
        expiresAt: now + 600000,
        writableUntil: now + 600000,
        identityVersion: "1",
        sessionId: session.id,
        sessionVersion: session.version,
      };
    }
    const alice = await actor("Alice"),
      bob = await actor("Bob");
    async function folder(name) {
      return store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            name,
            ownerIds: [alice.id],
            accessMode: "restricted",
            audit: {
              actorId: alice.id,
              action: "fixture",
              requestId: randomUUID(),
            },
          });
          for (const [who, role] of [
            [alice, "folder-owner"],
            [bob, "contributor"],
          ])
            await tx.grants.add({
              folderId: f.id,
              tenantId,
              principalType: "user",
              objectId: who.objectId,
              role,
            });
          return f;
        },
        { policyMutation: true },
      );
    }
    const root = await folder("Root"),
      lent = await folder("Lent");
    const settings = {
        store,
        tenantId,
        clock: () => now,
        contentCompatibility: createContentCompatibility({
          loadEngine: () => engine,
        }),
        catalogCompatibility: createCatalogCompatibility({
          loadEngine: () => engine,
        }),
      },
      content = createContentServices(settings),
      content2 = createContentServices({ ...settings, store: store2 });
    const yaml = 'diagram: "1"\nnodes:\n  - id: root\nedges: []\n';
    const create = (who, idempotencyKey, extras = {}, services = content) =>
      services.create({
        actor: who,
        input: {
          folderId: root.id,
          title: "Retried diagram",
          kind: "diagram",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
          ...extras,
        },
        requestId: randomUUID(),
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      });
    const save = (who, d, idempotencyKey, extras = {}) =>
      content.save({
        actor: who,
        documentId: d.id,
        input: {
          expectedRevisionId: d.headRevisionId,
          yaml: `${yaml}# saved\n`,
          schemaVersion: "1",
          summary: "Saved",
          ...extras,
        },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: d.id,
          version: String(d.version),
        }),
        requestId: randomUUID(),
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      });
    const snapshot = async () =>
      (
        await client.query(
          "SELECT (SELECT count(*)::int FROM documents) AS docs,(SELECT count(*)::int FROM revisions) AS revs,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM idempotency_results) AS keys,(SELECT jsonb_agg(jsonb_build_array(id,head_revision_id,version) ORDER BY id) FROM documents) AS heads",
        )
      ).rows[0];
    const stored = async (key) =>
      (
        await client.query(
          "SELECT actor_id,operation,result FROM idempotency_results WHERE key=$1 ORDER BY actor_id",
          [key],
        )
      ).rows;

    const key = randomUUID();
    let first;
    await t.test(
      "a repeated create with one key creates once and replays the first answer",
      async () => {
        const before = await snapshot();
        first = await create(alice, key);
        const after = await snapshot();
        assert.equal(after.docs, before.docs + 1);
        assert.equal(after.keys, before.keys + 1);
        assert.deepEqual(await stored(key), [
          {
            actor_id: alice.id,
            operation: CONTENT_CREATE_OPERATION,
            result: { version: 1, documentId: first.value.id },
          },
        ]);
        const again = await create(alice, key);
        assert.deepEqual(again, first);
        assert.deepEqual(await snapshot(), after);
      },
    );

    await t.test(
      "the same key with another request is conflict and writes nothing",
      async () => {
        const before = await snapshot();
        await assert.rejects(
          create(alice, key, { title: "Another title" }),
          code("conflict"),
        );
        await assert.rejects(
          create(alice, key, { yaml: `${yaml}# other\n` }),
          code("conflict"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );

    await t.test(
      "a key is the person's own: another person's same key creates their own document",
      async () => {
        const before = await snapshot();
        const bobs = await create(bob, key);
        assert.notEqual(bobs.value.id, first.value.id);
        assert.equal(bobs.value.ownerId, bob.id);
        assert.equal((await snapshot()).docs, before.docs + 1);
        assert.deepEqual(
          (await stored(key)).map((r) => r.actor_id).sort(),
          [alice.id, bob.id].sort(),
        );
        // Each replays only their own.
        assert.equal((await create(bob, key)).value.id, bobs.value.id);
        assert.equal((await create(alice, key)).value.id, first.value.id);
      },
    );

    await t.test(
      "two concurrent duplicates serialize on the key; the second replays the first",
      async () => {
        const concurrent = randomUUID(),
          before = await snapshot();
        const [a, b] = await Promise.all([
          create(alice, concurrent, { title: "Concurrent" }),
          create(alice, concurrent, { title: "Concurrent" }, content2),
        ]);
        assert.equal(a.value.id, b.value.id);
        assert.equal(a.etag, b.etag);
        assert.equal((await snapshot()).docs, before.docs + 1);
      },
    );

    await t.test(
      "a repeated save with one key writes one revision and replays it",
      async () => {
        const saveKey = randomUUID(),
          d = first.value,
          before = await snapshot();
        const saved = await save(alice, d, saveKey);
        const after = await snapshot();
        assert.equal(after.revs, before.revs + 1);
        assert.deepEqual(await stored(saveKey), [
          {
            actor_id: alice.id,
            operation: CONTENT_SAVE_OPERATION,
            result: {
              version: 1,
              documentId: d.id,
              revisionId: saved.value.id,
            },
          },
        ]);
        // The retry sends exactly the first request (its expected revision is no longer the head).
        assert.deepEqual(await save(alice, d, saveKey), saved);
        assert.deepEqual(await snapshot(), after);
        await assert.rejects(
          save(alice, d, saveKey, { summary: "Other" }),
          code("conflict"),
        );
        assert.deepEqual(await snapshot(), after);
        // Without a key the same stale request is the ordinary stale-ETag refusal.
        await assert.rejects(
          save(alice, d, undefined),
          code("precondition-failed"),
        );
        assert.deepEqual(await snapshot(), after);
      },
    );

    await t.test(
      "a replay never shows a document the person can no longer read",
      async () => {
        const createKey = randomUUID(),
          saveKey = randomUUID();
        const alices = (
          await create(alice, undefined, { folderId: lent.id, title: "Lent" })
        ).value;
        const bobSaved = await save(bob, alices, saveKey);
        const bobMade = await create(bob, createKey, {
          folderId: lent.id,
          title: "Bob's",
        });
        // Bob loses the folder.
        assert.equal(bobMade.value.ownerId, bob.id);
        await client.query(
          "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
          [lent.id, bob.objectId],
        );
        await client.query("UPDATE policy_state SET epoch=epoch+1");
        const before = await snapshot();
        await assert.rejects(save(bob, alices, saveKey), code("not-found"));
        await assert.rejects(
          create(bob, createKey, { folderId: lent.id, title: "Bob's" }),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), before);
        assert.ok(bobSaved.value.id);
      },
    );

    await t.test(
      "a dry run takes no key and a malformed key is refused before any write",
      async () => {
        const before = await snapshot();
        await assert.rejects(
          content.create({
            actor: alice,
            input: {
              folderId: root.id,
              title: "Dry",
              kind: "diagram",
              yaml,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
            dryRun: true,
            idempotencyKey: randomUUID(),
          }),
          code("invalid-input"),
        );
        await assert.rejects(
          create(alice, "not-a-uuid"),
          code("invalid-input"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );

    await t.test(
      "a story create and a document create share the create operation: one key for both is conflict",
      async () => {
        const shared = randomUUID();
        const made = await create(alice, shared, { title: "Keyed first" });
        const before = await snapshot();
        await assert.rejects(
          content.createStory({
            actor: alice,
            input: {
              folderId: root.id,
              title: "Keyed first",
              yaml: "# A story\n",
            },
            requestId: randomUUID(),
            idempotencyKey: shared,
          }),
          code("conflict"),
        );
        assert.deepEqual(await snapshot(), before);
        // The document create still replays its own answer.
        assert.equal(
          (await create(alice, shared, { title: "Keyed first" })).value.id,
          made.value.id,
        );
      },
    );

    await t.test(
      "a refused keyed create stores nothing; a later valid call with the key creates",
      async () => {
        const later = randomUUID(),
          before = await snapshot();
        await assert.rejects(
          create(alice, later, { folderId: randomUUID(), title: "Nowhere" }),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), before);
        assert.deepEqual(await stored(later), []);
        const made = await create(alice, later, { title: "Valid later" });
        assert.equal((await snapshot()).docs, before.docs + 1);
        assert.deepEqual(await stored(later), [
          {
            actor_id: alice.id,
            operation: CONTENT_CREATE_OPERATION,
            result: { version: 1, documentId: made.value.id },
          },
        ]);
      },
    );

    await t.test(
      "an MCP create's retry request (tool and arguments) is the fingerprint: one key creates once",
      async () => {
        const mcpKey = randomUUID();
        const request = (title) => ({
          version: 1,
          tool: "document_create",
          arguments: { folderId: root.id, title },
        });
        // The prepared text differs between the two calls (as heading ids
        // made without a key would); the request is the same, so it replays.
        const keyed = (title, yamlText) =>
          content.create({
            actor: alice,
            input: {
              folderId: root.id,
              title,
              kind: "diagram",
              yaml: yamlText,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
            idempotencyKey: mcpKey,
            idempotencyRequest: request(title),
          });
        const before = await snapshot();
        const made = await keyed("Through MCP", yaml);
        const again = await keyed("Through MCP", `${yaml}# prepared again\n`);
        assert.deepEqual(again, made);
        assert.equal((await snapshot()).docs, before.docs + 1);
        // Other tool arguments under the key: conflict, nothing written.
        const after = await snapshot();
        await assert.rejects(
          content.create({
            actor: alice,
            input: {
              folderId: root.id,
              title: "Other",
              kind: "diagram",
              yaml,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
            idempotencyKey: mcpKey,
            idempotencyRequest: request("Other"),
          }),
          code("conflict"),
        );
        assert.deepEqual(await snapshot(), after);
        // A retry request that is no plain object is refused.
        await assert.rejects(
          content.create({
            actor: alice,
            input: {
              folderId: root.id,
              title: "Bad",
              kind: "diagram",
              yaml,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
            idempotencyKey: randomUUID(),
            idempotencyRequest: "document_create",
          }),
          code("invalid-input"),
        );
      },
    );
    await t.test(
      "DG-533 K6: a keyed whiteboard save replays its answer, writes one revision, and the key with another body is refused",
      async () => {
        const boardYaml = (note) =>
          `title: Retried board\nwhiteboard: 1\nobjects:\n  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 }, text: ${note} }\n`;
        const made = await content.create({
          actor: alice,
          input: {
            folderId: root.id,
            title: "Retried board",
            kind: "whiteboard",
            yaml: boardYaml("first"),
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        });
        const d = made.value,
          boardKey = randomUUID();
        const keyedSave = (note) =>
          content.save({
            actor: alice,
            documentId: d.id,
            input: {
              expectedRevisionId: d.headRevisionId,
              yaml: boardYaml(note),
              schemaVersion: "1",
              summary: "",
            },
            ifMatch: aggregateEtag({
              tenantId,
              kind: "document",
              id: d.id,
              version: String(d.version),
            }),
            requestId: randomUUID(),
            idempotencyKey: boardKey,
          });
        const before = await snapshot();
        const once = await keyedSave("second");
        const twice = await keyedSave("second");
        assert.deepEqual(twice, once);
        const after = await snapshot();
        assert.equal(after.revs, before.revs + 1);
        assert.equal(after.keys, before.keys + 1);
        await assert.rejects(keyedSave("different"), code("conflict"));
        const refused = await snapshot();
        assert.equal(refused.revs, after.revs);
        assert.deepEqual(refused, after);
      },
    );
  } finally {
    await store?.close?.();
    await store2?.close?.();
    await client?.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  }
});
