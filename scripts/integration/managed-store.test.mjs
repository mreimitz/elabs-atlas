import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  prepared,
  statementName,
} from "../../server/managed/statement-names.mjs";
import { HEADER_TITLE_BYTES } from "../../server/managed/repositories/content.mjs";
import {
  ASSET_COLUMNS,
  FOLDER_COLUMNS,
  PUBLICATION_COLUMNS,
} from "../../server/managed/repositories/read-models.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { SUPPORTED_SCHEMA_VERSION } from "./migration-expectations.mjs";
let connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw new Error("Run only via scripts/test-managed-db.mjs");
const code = (expected) => (error) => error.code === expected;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const bytes = Buffer.from(
  '\uFEFF# Zürïch 東京 😀\r\nname: "draft\u0000"  \r\n\r\n',
  "utf8",
);
let store = createPostgresStore({ connectionString, ssl: false });
let subject, folder, document;
const audit = (action = "document.saved") => ({
  actorId: subject.id,
  action,
  requestId: randomUUID(),
});
const revision = (sourceBytes = bytes, extra = {}) => ({
  sourceBytes,
  actorId: subject.id,
  schemaVersion: "1",
  rendererVersion: "test-renderer-1",
  valid: false,
  diagnostics: [{ code: "fixture-invalid" }],
  ...extra,
});
const makeDocument = (extra) => ({
  folderId: folder.id,
  ownerId: subject.id,
  title: "Private test draft",
  kind: "diagram",
  visibility: "private",
  revision: revision(),
  audit: audit("document.created"),
  ...extra,
});
async function admin(sql, values = []) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}
test("real PostgreSQL storage acceptance", async (t) => {
  try {
    await t.test(
      "fails closed before migration and without configuration",
      async () => {
        assert.equal(await store.ready(), false);
        const missing = createPostgresStore();
        assert.equal(await missing.ready(), false);
        await assert.rejects(
          missing.transaction(() => {}),
          code("store-unavailable"),
        );
        await missing.close();
        assert.throws(
          () =>
            createPostgresStore({
              connectionString,
              ssl: { rejectUnauthorized: false },
            }),
          code("invalid-store-config"),
        );
        assert.throws(
          () =>
            createPostgresStore({
              connectionString: `${connectionString}?sslmode=disable`,
              ssl: { rejectUnauthorized: true },
            }),
          code("invalid-store-config"),
        );
      },
    );
    await t.test(
      "URL query options cannot override validated host TLS or timeouts",
      async () => {
        for (const query of [
          "host=remote.example&statement_timeout=0&lock_timeout=0&idle_in_transaction_session_timeout=0",
          "ssl=0",
          "sslnegotiation=direct",
          "application_name=override",
          "options=-c%20statement_timeout%3D0",
        ]) {
          const unsafe = `${connectionString}?${query}`;
          assert.throws(
            () => createPostgresStore({ connectionString: unsafe, ssl: false }),
            code("invalid-store-config"),
          );
          await assert.rejects(
            migrateManaged({ connectionString: unsafe, ssl: false }),
            code("invalid-store-config"),
          );
        }
      },
    );
    await t.test(
      "ordered migrations are concurrent-safe, idempotent and reject checksum drift",
      async () => {
        const results = await Promise.all([
          migrateManaged({ connectionString, ssl: false }),
          migrateManaged({ connectionString, ssl: false }),
        ]);
        assert.deepEqual(results.map((v) => v.applied).sort(), [
          0,
          SUPPORTED_SCHEMA_VERSION,
        ]);
        assert.equal(await store.ready(), true);
        const directory = await mkdtemp(
          join(tmpdir(), "atlas-storage-migrations-"),
        );
        try {
          const sql = await readFile(
            new URL(
              "../../server/managed/migrations/001-foundation.sql",
              import.meta.url,
            ),
            "utf8",
          );
          await writeFile(
            join(directory, "001-foundation.sql"),
            `${sql}\n-- drift\n`,
          );
          await assert.rejects(
            migrateManaged({ connectionString, directory, ssl: false }),
            code("migration-checksum-drift"),
          );
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
        assert.equal(
          (await migrateManaged({ connectionString, ssl: false })).applied,
          0,
        );
      },
    );
    await t.test(
      "subject mapping is stable and policy creation increments only committed epoch",
      async () => {
        const tenantId = randomUUID(),
          objectId = randomUUID();
        subject = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId,
            displayName: "Test subject",
          }),
        );
        assert.equal(
          (
            await store.transaction((tx) =>
              tx.subjects.upsert({
                tenantId,
                objectId,
                displayName: "Renamed subject",
              }),
            )
          ).id,
          subject.id,
        );
        const epoch = await store.read((tx) => tx.policyEpoch);
        folder = await store.transaction(
          (tx) =>
            tx.folders.create({
              audit: {
                actorId: subject.id,
                action: "fixture.folder",
                requestId: randomUUID(),
              },
              name: "Fixture only",
              ownerIds: [subject.id],
            }),
          { policyMutation: true },
        );
        assert.equal(
          await store.read((tx) => tx.policyEpoch),
          (BigInt(epoch) + 1n).toString(),
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.folders.create({
              audit: {
                actorId: subject.id,
                action: "fixture.folder",
                requestId: randomUUID(),
              },
              name: "No upgrade",
              ownerIds: [subject.id],
            }),
          ),
          code("policy-lock-required"),
        );
        const next = await store.read((tx) => tx.policyEpoch);
        await assert.rejects(
          store.transaction(
            async (tx) => {
              await tx.folders.create({
                audit: {
                  actorId: subject.id,
                  action: "fixture.folder",
                  requestId: randomUUID(),
                },
                name: "Rollback",
                ownerIds: [subject.id],
              });
              throw new Error("injected");
            },
            { policyMutation: true },
          ),
          code("store-unavailable"),
        );
        assert.equal(await store.read((tx) => tx.policyEpoch), next);
      },
    );
    await t.test(
      "raw SQL cannot escape rollback through commented or multi-statement transaction control",
      async () => {
        for (const sql of [
          "-- bypass\nCOMMIT",
          "/* bypass */ COMMIT",
          "COMMIT",
          "SELECT 1; COMMIT",
          "WITH value AS (SELECT 1) SELECT * FROM value; COMMIT",
        ]) {
          const tenantId = randomUUID(),
            objectId = randomUUID();
          await assert.rejects(
            store.transaction(async (tx) => {
              await tx.subjects.upsert({
                tenantId,
                objectId,
                displayName: "must rollback",
              });
              await tx.query(sql);
            }),
            code("invalid-input"),
          );
          assert.equal(
            await store.read((tx) => tx.subjects.find({ tenantId, objectId })),
            null,
          );
        }
        const id = randomUUID(),
          tenantId = randomUUID(),
          objectId = randomUUID();
        await assert.rejects(
          store.read((tx) =>
            tx.query(
              `INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES('${id}','${tenantId}','${objectId}','read escape'); COMMIT`,
            ),
          ),
          code("invalid-input"),
        );
        assert.equal(
          await store.read((tx) => tx.subjects.find({ tenantId, objectId })),
          null,
        );
        const literals = await store.read((tx) =>
          tx.query(
            "SELECT '; COMMIT' AS literal /* ordinary internal SQL comment */",
          ),
        );
        assert.equal(literals.rows[0].literal, "; COMMIT");
      },
    );
    await t.test(
      "DG-601: the prefetch statements list the folder, publication and image columns the schema has, in its order",
      async () => {
        const columns = async (table) =>
          (
            await admin(
              "SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum",
              [table],
            )
          ).rows.map((r) => r.attname);
        assert.deepEqual(await columns("folders"), Object.keys(FOLDER_COLUMNS));
        assert.deepEqual(await columns("publications"), PUBLICATION_COLUMNS);
        assert.deepEqual(await columns("asset_objects"), ASSET_COLUMNS);
      },
    );
    await t.test(
      "DG-601: a prepared read whose result type changes under it is logged and read once more on a fresh connection",
      async () => {
        const logs = [];
        const planned = createPostgresStore({
          connectionString,
          ssl: false,
          poolMax: 1,
          logger: (entry) => logs.push(entry),
        });
        const table = `plan_probe_${randomUUID().replaceAll("-", "")}`;
        await admin(`CREATE TABLE ${table}(a int)`);
        await admin(`INSERT INTO ${table} VALUES (1)`);
        const probe = prepared(`SELECT t.a FROM ${table} t`);
        let calls = 0;
        const read = () =>
          planned.read(async (tx) => {
            calls++;
            const { rows } = await tx.query(probe, []);
            const pid = await tx.query("SELECT pg_backend_pid() AS pid");
            return { rows, pid: pid.rows[0].pid };
          });
        try {
          const first = await read();
          assert.deepEqual(first.rows, [{ a: 1 }]);
          assert.equal(calls, 1);
          await admin(`ALTER TABLE ${table} ALTER COLUMN a TYPE bigint`);
          const second = await read();
          assert.notEqual(second.pid, first.pid, "a fresh connection");
          assert.deepEqual(second.rows, [{ a: "1" }]);
          assert.equal(calls, 3, "read once more after the stale statement");
          assert.deepEqual(logs, [
            {
              level: "warn",
              event: "store-plan-stale",
              statement: statementName(probe),
              stalePlans: 1,
            },
          ]);
          const third = await read();
          assert.equal(third.pid, second.pid);
          assert.deepEqual(third.rows, [{ a: "1" }]);
          assert.equal(calls, 4);
          assert.equal(logs.length, 1, "logged once");
        } finally {
          await planned.close();
          await admin(`DROP TABLE ${table}`);
        }
      },
    );
    await t.test(
      "DG-602: a genericPlans transaction runs its named statements on the cached generic plan, for itself only",
      async () => {
        const planned = createPostgresStore({
          connectionString,
          ssl: false,
          poolMax: 1,
        });
        // A bound array and a LIMIT: in `auto` mode PostgreSQL plans such a
        // statement anew on every call (its generic estimate costs more).
        const probe = prepared(
          "SELECT id FROM folders WHERE id=ANY($1::uuid[]) ORDER BY id LIMIT $2 /* DG-602 generic plans */",
        );
        const plans = (tx) =>
          tx.query(
            "SELECT generic_plans::int AS generic,custom_plans::int AS custom,current_setting('plan_cache_mode') AS mode FROM pg_prepared_statements WHERE name=$1",
            [statementName(probe)],
          );
        const calls = (tx, n) =>
          Array.from({ length: n }).reduce(
            (p) => p.then(() => tx.query(probe, [[randomUUID()], 5])),
            Promise.resolve(),
          );
        try {
          const generic = await planned.transaction(
            async (tx) => {
              await calls(tx, 3);
              return (await plans(tx)).rows[0];
            },
            { genericPlans: true },
          );
          assert.deepEqual(generic, {
            generic: 3,
            custom: 0,
            mode: "force_generic_plan",
          });
          // The same connection (one in the pool) afterwards: its own
          // setting again, and a transaction without the option plans anew.
          const after = await planned.transaction(async (tx) => {
            await calls(tx, 3);
            return (await plans(tx)).rows[0];
          });
          assert.deepEqual(after, { generic: 3, custom: 3, mode: "auto" });
          await assert.rejects(
            planned.transaction(async () => {}, { genericPlans: "yes" }),
            (e) => e.code === "invalid-input",
          );
        } finally {
          await planned.close();
        }
      },
    );
    await t.test(
      "structured timeouts reach PostgreSQL and cannot be disabled by URI options",
      async () => {
        const boundedStore = createPostgresStore({
          connectionString,
          ssl: false,
          timeouts: { statementMs: 150, lockMs: 100, idleTransactionMs: 250 },
        });
        try {
          const settings = await boundedStore.read((tx) =>
            tx.query(
              "SELECT current_setting('statement_timeout') AS statement,current_setting('lock_timeout') AS lock,current_setting('idle_in_transaction_session_timeout') AS idle",
            ),
          );
          assert.deepEqual(settings.rows[0], {
            statement: "150ms",
            lock: "100ms",
            idle: "250ms",
          });
          await assert.rejects(
            boundedStore.read((tx) => tx.query("SELECT pg_sleep(0.3)")),
            code("transaction-retry-required"),
          );
        } finally {
          await boundedStore.close();
        }
      },
    );
    await t.test(
      "exact UTF8 NUL/BOM/CRLF/trailing bytes and computed hash roundtrip",
      async () => {
        document = await store.transaction((tx) =>
          tx.documents.createWithRevision(makeDocument()),
        );
        const saved = await store.read((tx) =>
          tx.revisions.get(document.headRevisionId),
        );
        assert.deepEqual(saved.sourceBytes, bytes);
        assert.equal(saved.contentHash, `sha256:${hash(bytes)}`);
        assert.equal(document.version, "1");
        assert.equal(saved.valid, false);
        await assert.rejects(
          store.transaction((tx) =>
            tx.documents.create(
              makeDocument({ revision: revision(Buffer.from([0xc0, 0xaf])) }),
            ),
          ),
          code("invalid-input"),
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.documents.create(makeDocument({ visibility: "shared" })),
          ),
          code("invalid-input"),
        );
        assert.equal(
          (
            await store.read((tx) =>
              tx.documents.history({ documentId: document.id }),
            )
          ).length,
          1,
        );
      },
    );
    await t.test(
      "large private draft roundtrips without reserialization",
      async () => {
        const large = Buffer.from(
          `# large draft\r\n${"雪 😀 # whitespace  \r\n".repeat(50000)}\r\n`,
        );
        const saved = await store.transaction((tx) =>
          tx.documents.create(makeDocument({ revision: revision(large) })),
        );
        assert.deepEqual(
          (await store.read((tx) => tx.revisions.get(saved.headRevisionId)))
            .sourceBytes,
          large,
        );
      },
    );
    await t.test(
      "two clients with the same head/version commit one save and one precondition conflict",
      async () => {
        const second = createPostgresStore({ connectionString, ssl: false });
        try {
          const input = {
            documentId: document.id,
            expectedHeadRevisionId: document.headRevisionId,
            expectedVersion: document.version,
            revision: revision(),
            audit: audit(),
          };
          const results = await Promise.allSettled([
            store.transaction((tx) => tx.documents.append(input)),
            second.transaction((tx) => tx.documents.append(input)),
          ]);
          assert.equal(
            results.filter((v) => v.status === "fulfilled").length,
            1,
          );
          assert.equal(
            results.find((v) => v.status === "rejected").reason.code,
            "precondition-failed",
          );
          document = results.find((v) => v.status === "fulfilled").value;
          await assert.rejects(
            store.transaction((tx) =>
              tx.documents.append({
                ...input,
                expectedVersion: document.version,
              }),
            ),
            code("conflict"),
          );
          assert.equal(
            (
              await store.read((tx) =>
                tx.documents.history({ documentId: document.id }),
              )
            ).length,
            2,
          );
        } finally {
          await second.close();
        }
      },
    );
    await t.test(
      "missing or failing mandatory audit and failing outbox roll back head, revision and counter",
      async () => {
        const history = await store.read((tx) =>
          tx.documents.history({ documentId: document.id }),
        );
        const events = await store.read((tx) => tx.outbox.list());
        for (const badAudit of [
          undefined,
          { ...audit(), actorId: randomUUID() },
        ])
          await assert.rejects(
            store.transaction((tx) =>
              tx.documents.append({
                documentId: document.id,
                expectedHeadRevisionId: document.headRevisionId,
                expectedVersion: document.version,
                revision: revision(Buffer.from("changed")),
                audit: badAudit,
              }),
            ),
            code("invalid-input"),
          );
        await assert.rejects(
          store.transaction(async (tx) => {
            await tx.documents.append({
              documentId: document.id,
              expectedHeadRevisionId: document.headRevisionId,
              expectedVersion: document.version,
              revision: revision(),
              audit: audit(),
            });
            tx.outbox.enqueue({ type: "invalid", requestId: "inject" });
          }),
          code("invalid-input"),
        );
        assert.equal(
          (await store.read((tx) => tx.documents.get(document.id)))
            .headRevisionId,
          document.headRevisionId,
        );
        assert.equal(
          (
            await store.read((tx) =>
              tx.documents.history({ documentId: document.id }),
            )
          ).length,
          history.length,
        );
        assert.equal(
          (await store.read((tx) => tx.outbox.list())).length,
          events.length,
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.query(
              "UPDATE documents SET title=$2,version=version+1 WHERE id=$1",
              [document.id, "unaudited"],
            ),
          ),
          code("invalid-input"),
        );
      },
    );
    await t.test(
      "audit from an earlier transaction cannot authorize a future document mutation",
      async () => {
        await store.transaction((tx) =>
          tx.audit.append({
            ...audit(),
            resourceId: document.id,
            resourceVersion: (BigInt(document.version) + 1n).toString(),
          }),
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.query(
              "UPDATE documents SET title=$2,version=version+1 WHERE id=$1",
              [document.id, "unaudited-again"],
            ),
          ),
          code("invalid-input"),
        );
      },
    );
    await t.test(
      "rename preserves history; equal bytes restore appends; parent and restore cannot cross documents",
      async () => {
        const oldHead = document.headRevisionId;
        document = await store.transaction((tx) =>
          tx.documents.rename({
            documentId: document.id,
            title: "Renamed",
            expectedVersion: document.version,
            audit: audit("document.renamed"),
          }),
        );
        assert.equal(document.headRevisionId, oldHead);
        const other = await store.transaction((tx) =>
          tx.documents.create(makeDocument()),
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.documents.append({
              documentId: document.id,
              expectedHeadRevisionId: document.headRevisionId,
              expectedVersion: document.version,
              revision: revision(bytes, {
                restoredFromRevisionId: other.headRevisionId,
              }),
              audit: audit(),
            }),
          ),
          code("invalid-input"),
        );
        document = await store.transaction((tx) =>
          tx.documents.append({
            documentId: document.id,
            expectedHeadRevisionId: document.headRevisionId,
            expectedVersion: document.version,
            revision: revision(bytes, { restoredFromRevisionId: oldHead }),
            audit: audit(),
          }),
        );
        const restored = await store.read((tx) =>
          tx.revisions.get(document.headRevisionId),
        );
        assert.equal(restored.parentRevisionId, oldHead);
        assert.equal(restored.restoredFromRevisionId, oldHead);
        assert.deepEqual(restored.sourceBytes, bytes);
        await assert.rejects(
          store.transaction((tx) =>
            tx.query(
              "INSERT INTO revisions(id,document_id,parent_revision_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,review_target_id) SELECT $1,$2,$3,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,$2 FROM revisions WHERE id=$4",
              [randomUUID(), document.id, other.headRevisionId, oldHead],
            ),
          ),
          code("invalid-input"),
        );
      },
    );
    await t.test(
      "immutable rows and sealed manifests reject database edits after commit",
      async () => {
        await assert.rejects(
          store.transaction((tx) =>
            tx.query("UPDATE revisions SET summary=$2 WHERE id=$1", [
              document.headRevisionId,
              "tamper",
            ]),
          ),
          code("invalid-input"),
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.query("DELETE FROM audit WHERE resource_id=$1", [document.id]),
          ),
          code("invalid-input"),
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.dependencies.add(document.headRevisionId, {
              reference: "self",
              kind: "diagram",
              documentId: document.id,
              revisionId: document.headRevisionId,
              contentHash: `sha256:${hash(bytes)}`,
            }),
          ),
          code("invalid-input"),
        );
        await assert.rejects(
          store.read((tx) =>
            tx.documents.rename({
              documentId: document.id,
              title: "No",
              expectedVersion: document.version,
              audit: audit(),
            }),
          ),
          code("read-only-transaction"),
        );
        await assert.rejects(
          store.read((tx) =>
            tx.query("UPDATE subjects SET display_name=$2 WHERE id=$1", [
              subject.id,
              "No",
            ]),
          ),
          code("read-only-transaction"),
        );
        assert.equal(
          (await store.read((tx) => tx.subjects.get(subject.id))).displayName,
          "Renamed subject",
        );
      },
    );
    await t.test(
      "publication can pin a private copy revision; immutable origin and review base remain distinct",
      async () => {
        const target = await store.transaction((tx) =>
          tx.documents.create(
            makeDocument({
              visibility: "shared",
              revision: revision(Buffer.from("name: shared\n"), {
                valid: true,
                diagnostics: [],
              }),
            }),
          ),
        );
        async function publish(
          submitted,
          targetDocumentId,
          number,
          base = null,
        ) {
          return store.transaction(async (tx) => {
            const proposal = await tx.proposals.insert({
              tenantId: subject.tenantId,
              submittedTitle: submitted.title,
              submittedKind: submitted.kind,
              submissionSummary: "",
              targetDocumentId,
              submittedDocumentId: submitted.id,
              submittedRevisionId: submitted.headRevisionId,
              expectedPublicationId: base,
              authorId: subject.id,
              audit: audit("proposal.submitted"),
            });
            await tx.proposals.decide({
              id: proposal.id,
              expectedVersion: "1",
              decision: "approve",
              actorId: subject.id,
              decisionAt: Date.now(),
              comment: "",
              audit: audit("proposal.approved"),
            });
            return tx.publications.insert({
              tenantId: subject.tenantId,
              documentId: targetDocumentId,
              number,
              revisionDocumentId: submitted.id,
              revisionId: submitted.headRevisionId,
              proposalId: proposal.id,
              authorId: subject.id,
              approverId: subject.id,
              rendererVersion: "test-renderer",
              audit: audit("publication.created"),
            });
          });
        }
        const p1 = await publish(target, target.id, "1");
        await assert.rejects(
          store.transaction(async (tx) => {
            await tx.audit.append({
              ...audit(),
              resourceId: document.id,
              resourceVersion: (BigInt(document.version) + 1n).toString(),
            });
            await tx.query(
              "UPDATE documents SET creation_xid=pg_current_xact_id(),version=version+1 WHERE id=$1",
              [document.id],
            );
            await tx.query(
              "INSERT INTO copy_origins(document_id,source_document_id,source_publication_id,source_revision_id) VALUES($1,$2,$3,$4)",
              [document.id, target.id, p1.id, p1.revisionId],
            );
          }),
          code("invalid-input"),
        );
        await assert.rejects(
          store.transaction(async (tx) => {
            await tx.audit.append({
              ...audit(),
              resourceId: document.id,
              resourceVersion: (BigInt(document.version) + 1n).toString(),
            });
            await tx.query(
              "UPDATE documents SET created_at=clock_timestamp(),version=version+1 WHERE id=$1",
              [document.id],
            );
          }),
          code("invalid-input"),
        );
        assert.equal(
          (await store.read((tx) => tx.documents.get(document.id))).lineage,
          null,
        );
        assert.equal(
          (await store.read((tx) => tx.documents.get(document.id))).version,
          document.version,
        );

        const origin = {
          sourceDocumentId: target.id,
          sourcePublicationId: p1.id,
          sourceRevisionId: p1.revisionId,
        };
        let copy = await store.transaction((tx) =>
          tx.documents.create(
            makeDocument({
              origin,
              revision: revision(bytes, { valid: true, diagnostics: [] }),
            }),
          ),
        );
        const p2 = await publish(copy, target.id, "2", p1.id);
        assert.equal(p2.documentId, target.id);
        assert.equal(p2.revisionDocumentId, copy.id);
        copy = await store.transaction((tx) =>
          tx.documents.append({
            documentId: copy.id,
            expectedHeadRevisionId: copy.headRevisionId,
            expectedVersion: copy.version,
            revision: revision(bytes, {
              valid: true,
              diagnostics: [],
              reviewBasePublicationId: p2.id,
            }),
            audit: audit(),
          }),
        );
        const r = await store.read((tx) =>
          tx.revisions.get(copy.headRevisionId),
        );
        assert.equal(r.reviewBasePublicationId, p2.id);
        assert.equal(r.lineage.sourcePublicationId, p1.id);
        await assert.rejects(
          store.transaction((tx) =>
            tx.documents.append({
              documentId: document.id,
              expectedHeadRevisionId: document.headRevisionId,
              expectedVersion: document.version,
              revision: revision(bytes, { reviewBasePublicationId: p1.id }),
              audit: audit(),
            }),
          ),
          code("invalid-input"),
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.documents.create(
              makeDocument({
                origin: { ...origin, sourceRevisionId: copy.headRevisionId },
              }),
            ),
          ),
          code("invalid-input"),
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.query(
              "UPDATE copy_origins SET source_publication_id=$2 WHERE document_id=$1",
              [copy.id, p2.id],
            ),
          ),
          code("invalid-input"),
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.proposals.insert({
              tenantId: subject.tenantId,
              submittedTitle: copy.title,
              submittedKind: copy.kind,
              submissionSummary: "",
              targetDocumentId: target.id,
              submittedDocumentId: copy.id,
              submittedRevisionId: copy.headRevisionId,
              expectedPublicationId: p1.id,
              authorId: subject.id,
              audit: audit(),
            }),
          ),
          code("invalid-input"),
        );
      },
    );
    await t.test(
      "dependency pins retain separate exact-byte and catalog-metadata hashes",
      async () => {
        const catalogHash = `sha256:${hash("canonical catalog metadata")}`;
        const created = await store.transaction((tx) =>
          tx.documents.create(
            makeDocument({
              revision: revision(bytes, {
                dependencies: [
                  {
                    reference: "diagram:fixture",
                    kind: "diagram",
                    documentId: document.id,
                    revisionId: document.headRevisionId,
                    contentHash: hash(bytes),
                  },
                  {
                    reference: "catalog:fixture",
                    kind: "catalog",
                    documentId: document.id,
                    revisionId: document.headRevisionId,
                    contentHash: catalogHash,
                  },
                ],
              }),
            }),
          ),
        );
        const pins = await store.read((tx) =>
          tx.dependencies.list(created.headRevisionId),
        );
        assert.equal(
          pins.find((p) => p.kind === "catalog").contentHash,
          catalogHash,
        );
        assert.equal(
          pins.find((p) => p.kind === "catalog").hashMeaning,
          "catalog-metadata",
        );
        assert.equal(
          pins.find((p) => p.kind === "diagram").contentHash,
          `sha256:${hash(bytes)}`,
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.documents.create(
              makeDocument({
                revision: revision(bytes, {
                  dependencies: [
                    {
                      reference: "diagram:wrong",
                      kind: "diagram",
                      documentId: document.id,
                      revisionId: document.headRevisionId,
                      contentHash: hash("wrong"),
                    },
                  ],
                }),
              }),
            ),
          ),
          code("invalid-input"),
        );
      },
    );
    await t.test(
      "hashed sessions expire/revoke and login attempt consumes exactly once",
      async () => {
        const tokenHash = hash("opaque-cookie"),
          csrfHash = hash("csrf");
        const now = new Date();
        const future = new Date(now.getTime() + 60000);
        const session = await store.transaction((tx) =>
          tx.sessions.create({
            subjectId: subject.id,
            tokenHash,
            csrfHash,
            absoluteExpiresAt: future,
            idleExpiresAt: future,
          }),
        );
        assert.equal(session.tokenHash, tokenHash);
        assert.equal(session.version, "1");
        assert.equal(
          (await store.read((tx) => tx.sessions.findValid({ tokenHash, now })))
            .id,
          session.id,
        );
        assert.equal(
          await store.read((tx) =>
            tx.sessions.findValid({
              tokenHash,
              now: new Date(future.getTime() + 1),
            }),
          ),
          null,
        );
        await store.transaction((tx) =>
          tx.sessions.revoke({ id: session.id, now }),
        );
        assert.equal(
          await store.read((tx) =>
            tx.sessions.getValid({ id: session.id, version: "1", now }),
          ),
          null,
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.sessions.create({
              subjectId: subject.id,
              tokenHash: "raw-cookie",
              csrfHash,
              absoluteExpiresAt: future,
              idleExpiresAt: future,
            }),
          ),
          code("invalid-input"),
        );
        const attempt = {
          stateHash: hash("state"),
          bindingHash: hash("binding-cookie"),
          nonce: "nonce",
          pkceVerifier: "secret-verifier",
          returnPath: "/app",
          expiresAt: future,
        };
        await store.transaction((tx) => tx.loginAttempts.create(attempt));
        assert.equal(
          await store.transaction((tx) =>
            tx.loginAttempts.consume({
              ...attempt,
              bindingHash: hash("wrong"),
            }),
          ),
          null,
        );
        const consumed = await Promise.all([
          store.transaction((tx) => tx.loginAttempts.consume(attempt)),
          store.transaction((tx) => tx.loginAttempts.consume(attempt)),
        ]);
        assert.equal(consumed.filter(Boolean).length, 1);
      },
    );
    await t.test(
      "policy SHARE protects bounded reads until materialization and exclusive updates cannot pass it",
      async () => {
        let release, entered;
        const gate = new Promise((resolve) => {
          release = resolve;
        });
        const acquired = new Promise((resolve) => {
          entered = resolve;
        });
        const reader = store.read(async (tx) => {
          entered();
          await gate;
          return tx.folders.get(folder.id);
        });
        await acquired;
        let mutated = false;
        const writer = store.transaction(
          async (tx) => {
            mutated = true;
            return tx.grants.add({
              folderId: folder.id,
              tenantId: subject.tenantId,
              principalType: "user",
              objectId: subject.objectId,
              role: "reader",
            });
          },
          { policyMutation: true },
        );
        await new Promise((resolve) => setTimeout(resolve, 80));
        assert.equal(mutated, false);
        release();
        await reader;
        await writer;
        assert.equal(mutated, true);
      },
    );
    await t.test(
      "DG-152: a policy change waiting past the lock timeout behind a long read, and the reads queued behind it, still succeed",
      async () => {
        // The live case: a 2.4 s library list holds the policy row SHARE while a folder create
        // waits FOR UPDATE past the 2 s lock timeout, and reads queue behind the create. Here
        // the lock timeout is 150 ms and the long read holds the lock for 400 ms.
        const busy = createPostgresStore({
          connectionString,
          ssl: false,
          timeouts: { statementMs: 5000, lockMs: 150, idleTransactionMs: 5000 },
        });
        try {
          let entered;
          const acquired = new Promise((resolve) => {
            entered = resolve;
          });
          const longRead = busy.read(async (tx) => {
            entered();
            await new Promise((resolve) => setTimeout(resolve, 400));
            return tx.folders.get(folder.id);
          });
          await acquired;
          const started = Date.now();
          const change = busy.transaction(
            (tx) =>
              tx.folders.create({
                audit: {
                  actorId: subject.id,
                  action: "fixture.folder",
                  requestId: randomUUID(),
                },
                name: "created under load",
                parentId: folder.id,
                ownerIds: [subject.id],
              }),
            { policyMutation: true },
          );
          await new Promise((resolve) => setTimeout(resolve, 50));
          const queued = busy.read((tx) => tx.folders.get(folder.id));
          const [read, created, after] = await Promise.allSettled([
            longRead,
            change,
            queued,
          ]);
          assert.equal(read.status, "fulfilled", read.reason?.code);
          assert.equal(created.status, "fulfilled", created.reason?.code);
          assert.equal(after.status, "fulfilled", after.reason?.code);
          // The change waited past one lock timeout: it was asked again, not failed.
          assert.ok(Date.now() - started >= 300, `${Date.now() - started} ms`);
          assert.equal(created.value.name, "created under load");
        } finally {
          await busy.close();
        }
      },
    );
    await t.test(
      "production incident 2026-11-07: background work that yields on exclusiveIdle never starves a policy change",
      async () => {
        // The live case: the Public catch-up published head after head, each
        // holding the policy row SHARE for longer (4.8 s) than one lock wait
        // (2 s), while short reads of people using Atlas kept the row shared
        // in between. PostgreSQL grants a new SHARE lock beside existing ones
        // even while a FOR UPDATE waits, so the next head joined before the
        // folder approval (FOR UPDATE) got the row, and all its lock waits ran
        // out. Here one "catch-up" loop holds the row 300 ms at a time against
        // a 150 ms lock timeout and waits on exclusiveIdle() between holds,
        // while four staggered "reader" loops hold it 120 ms at a time and
        // never yield, like ordinary requests.
        const busy = createPostgresStore({
          connectionString,
          ssl: false,
          timeouts: { statementMs: 5000, lockMs: 150, idleTransactionMs: 5000 },
        });
        let stop = false;
        const hold = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        async function background({ offsetMs, holdMs, yields }) {
          await hold(offsetMs);
          const deadline = Date.now() + 4000;
          while (!stop && Date.now() < deadline) {
            if (yields) await busy.exclusiveIdle?.();
            await busy.transaction(async (tx) => {
              await hold(holdMs);
              return tx.folders.get(folder.id);
            });
          }
        }
        try {
          const loops = [
            background({ offsetMs: 0, holdMs: 300, yields: true }),
            ...[10, 40, 70, 100].map((offsetMs) =>
              background({ offsetMs, holdMs: 120, yields: false }),
            ),
          ];
          await hold(300);
          const change = await busy
            .transaction(
              (tx) =>
                tx.folders.create({
                  audit: {
                    actorId: subject.id,
                    action: "fixture.folder",
                    requestId: randomUUID(),
                  },
                  name: "created beside background work",
                  parentId: folder.id,
                  ownerIds: [subject.id],
                }),
              { policyMutation: true },
            )
            .then(
              (value) => ({ value }),
              (error) => ({ error }),
            );
          stop = true;
          await Promise.all(loops);
          assert.equal(change.error?.code, undefined);
          assert.equal(change.value.name, "created beside background work");
        } finally {
          stop = true;
          await busy.close();
        }
      },
    );
    await t.test(
      "DG-582: a policy change waiting behind a long read is served before every transaction that asked after it, also from another process",
      async () => {
        // PostgreSQL lets a new FOR SHARE join the holders of the policy
        // row while a FOR UPDATE waits, so under steady load a change never
        // got its turn. Two stores stand for two server processes: a long
        // read of the first holds the policy lock, a folder change of the
        // second waits for it, and reads of both processes ask after the
        // change. They must wait behind the change and see its epoch.
        const timeouts = {
          statementMs: 5000,
          lockMs: 2000,
          idleTransactionMs: 5000,
        };
        const first = createPostgresStore({
          connectionString,
          ssl: false,
          timeouts,
        });
        const second = createPostgresStore({
          connectionString,
          ssl: false,
          timeouts,
        });
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        let release, entered;
        try {
          const order = [];
          const gate = new Promise((resolve) => {
            release = resolve;
          });
          const acquired = new Promise((resolve) => {
            entered = resolve;
          });
          const longRead = first.read(async (tx) => {
            entered();
            await gate;
            return tx.policyEpoch;
          });
          await acquired;
          const change = second.transaction(
            (tx) => {
              order.push("change");
              return tx.folders.create({
                audit: {
                  actorId: subject.id,
                  action: "fixture.folder",
                  requestId: randomUUID(),
                },
                name: "created ahead of later reads",
                parentId: folder.id,
                ownerIds: [subject.id],
              });
            },
            { policyMutation: true },
          );
          await wait(100);
          const later = [first, second].map((store) =>
            store.read((tx) => {
              order.push("read");
              return tx.policyEpoch;
            }),
          );
          await wait(150);
          // The later reads queue behind the waiting change.
          assert.deepEqual(order, []);
          release();
          const [before, created, ...after] = await Promise.all([
            longRead,
            change,
            ...later,
          ]);
          assert.equal(created.name, "created ahead of later reads");
          assert.deepEqual(order, ["change", "read", "read"]);
          for (const epoch of after)
            assert.ok(BigInt(epoch) > BigInt(before), `${epoch} > ${before}`);
        } finally {
          release?.();
          await Promise.all([first.close(), second.close()]);
        }
      },
    );
    await t.test(
      "DG-582: while a change waits behind a long read of another process, everyone else waits at most one short change attempt",
      async () => {
        // A long read of one process (a hosted MCP call's shared read lives
        // up to 11 s) holds the policy queue shared; a folder change of a
        // second process queues behind it; transactions of both processes
        // arrive at 30 a second, and every tenth a read that fails fast
        // (`bounds` with a 1000 ms lock wait, as comment search and MCP view
        // writes). Each change attempt waits at most POLICY_CHANGE_LOCK_MS,
        // so the others flow between attempts: none that fails fast is
        // refused and none waits long. A holder shorter than the change's
        // budget is outwaited; a longer one refuses the change, as before.
        const timeouts = {
          statementMs: 5000,
          lockMs: 2000,
          idleTransactionMs: 15000,
        };
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const outcome = (promise) => {
          const started = Date.now();
          return promise.then(
            (value) => ({ ms: Date.now() - started, value }),
            (error) => ({ ms: Date.now() - started, error }),
          );
        };
        async function underLoad(holdMs) {
          const first = createPostgresStore({
            connectionString,
            ssl: false,
            timeouts,
          });
          const second = createPostgresStore({
            connectionString,
            ssl: false,
            timeouts,
          });
          const stream = [];
          const quick = [];
          let stop = false;
          try {
            let entered;
            const acquired = new Promise((resolve) => {
              entered = resolve;
            });
            const holder = first.read(async (tx) => {
              entered();
              await wait(holdMs);
              return tx.folders.get(folder.id);
            });
            await acquired;
            const load = (async () => {
              for (let i = 0; !stop; i++) {
                const store = i % 2 ? second : first;
                stream.push(
                  outcome(store.transaction((tx) => tx.folders.get(folder.id))),
                );
                if (i % 10 === 0)
                  quick.push(
                    outcome(
                      store.read((tx) => tx.folders.get(folder.id), {
                        bounds: { lockMs: 1000, statementMs: 5000 },
                      }),
                    ),
                  );
                await wait(33);
              }
            })();
            await wait(200);
            const change = await outcome(
              second.transaction(
                (tx) =>
                  tx.folders.create({
                    audit: {
                      actorId: subject.id,
                      action: "fixture.folder",
                      requestId: randomUUID(),
                    },
                    name: `created behind a ${holdMs} ms read`,
                    parentId: folder.id,
                    ownerIds: [subject.id],
                  }),
                { policyMutation: true },
              ),
            );
            await wait(300);
            stop = true;
            await load;
            await holder;
            return {
              change,
              stream: await Promise.all(stream),
              quick: await Promise.all(quick),
            };
          } finally {
            stop = true;
            await Promise.all([first.close(), second.close()]);
          }
        }
        for (const holdMs of [2500, 9000]) {
          const { change, stream, quick } = await underLoad(holdMs);
          const slowest = Math.max(...stream.map((r) => r.ms));
          const refused = quick.filter((r) => r.error);
          const detail = `${holdMs} ms holder: change ${change.error?.code ?? "ok"} after ${change.ms} ms, ${refused.length} of ${quick.length} quick reads refused, ${stream.filter((r) => r.error).length} of ${stream.length} transactions refused, slowest ${slowest} ms`;
          assert.ok(stream.length >= 50, detail);
          assert.deepEqual(
            refused.map((r) => r.error.code),
            [],
            detail,
          );
          assert.deepEqual(
            stream.filter((r) => r.error).map((r) => r.error.code),
            [],
            detail,
          );
          assert.ok(slowest < 1500, detail);
          if (holdMs === 2500) {
            assert.equal(change.error, undefined, detail);
            assert.equal(change.value.name, "created behind a 2500 ms read");
          } else {
            assert.equal(change.error?.code, "transaction-retry-required");
            assert.equal(change.error?.stage, "policy-lock", detail);
            assert.equal(change.error?.cause?.code, "55P03", detail);
          }
        }
      },
    );
    await t.test(
      "outbox is ordered by committed visibility, with terminal repository guard",
      async () => {
        let release, entered, retained;
        const gate = new Promise((resolve) => {
          release = resolve;
        });
        const acquired = new Promise((resolve) => {
          entered = resolve;
        });
        const a = store.transaction(async (tx) => {
          retained = tx;
          tx.outbox.enqueue({ type: "release.available", requestId: "slow-A" });
          entered();
          await gate;
        });
        await acquired;
        await store.transaction((tx) =>
          tx.outbox.enqueue({ type: "release.available", requestId: "fast-B" }),
        );
        const visible = await store.read((tx) => tx.outbox.list());
        assert(visible.some((v) => v.requestId === "fast-B"));
        assert(!visible.some((v) => v.requestId === "slow-A"));
        release();
        await a;
        const final = await store.read((tx) => tx.outbox.list());
        assert(
          BigInt(final.find((v) => v.requestId === "fast-B").sequence) <
            BigInt(final.find((v) => v.requestId === "slow-A").sequence),
        );
        assert.throws(
          () =>
            retained.outbox.enqueue({
              type: "release.available",
              requestId: "late",
            }),
          code("transaction-closed"),
        );
      },
    );
    await t.test(
      "folder owners and cycles are database-enforced, and ordinary runtime role cannot DDL",
      async () => {
        await assert.rejects(
          store.transaction(
            (tx) =>
              tx.query("DELETE FROM folder_owners WHERE folder_id=$1", [
                folder.id,
              ]),
            { policyMutation: true },
          ),
          code("invalid-input"),
        );
        const child = await store.transaction(
          (tx) =>
            tx.folders.create({
              audit: {
                actorId: subject.id,
                action: "fixture.folder",
                requestId: randomUUID(),
              },
              name: "child",
              parentId: folder.id,
              ownerIds: [subject.id],
            }),
          { policyMutation: true },
        );
        await assert.rejects(
          store.transaction(
            (tx) =>
              tx.query("UPDATE folders SET parent_id=$2 WHERE id=$1", [
                folder.id,
                child.id,
              ]),
            { policyMutation: true },
          ),
          code("invalid-input"),
        );
        await admin("CREATE ROLE atlas_runtime_fixture LOGIN");
        await admin("GRANT USAGE ON SCHEMA public TO atlas_runtime_fixture");
        await admin(
          "GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO atlas_runtime_fixture",
        );
        const client = new pg.Client({ connectionString });
        await client.connect();
        try {
          await client.query("SET ROLE atlas_runtime_fixture");
          await assert.rejects(
            client.query("CREATE TABLE forbidden_runtime_ddl(id int)"),
            (e) => e.code === "42501",
          );
          await assert.rejects(
            client.query("UPDATE revisions SET summary='tamper'"),
            (e) => e.code === "23514",
          );
        } finally {
          await client.end();
        }
      },
    );
    await t.test(
      "async password provider uses explicit connection and runtime readiness detects damaged schema",
      async () => {
        const url = new URL(connectionString);
        let calls = 0;
        const callbackStore = createPostgresStore({
          connection: {
            host: url.hostname,
            port: Number(url.port),
            user: decodeURIComponent(url.username),
            database: url.pathname.slice(1),
          },
          passwordProvider: async () => {
            calls++;
            return decodeURIComponent(url.password);
          },
          ssl: false,
        });
        try {
          assert.equal(await callbackStore.ready(), true);
          assert(calls > 0);
        } finally {
          await callbackStore.close();
        }
        assert.throws(
          () =>
            createPostgresStore({
              connectionString: "postgresql://user:password@remote.example/db",
              ssl: false,
            }),
          code("invalid-store-config"),
        );
        await admin(
          "ALTER TABLE revisions RENAME COLUMN source_bytes TO broken_source_bytes",
        );
        try {
          assert.equal(await store.ready(), false);
        } finally {
          await admin(
            "ALTER TABLE revisions RENAME COLUMN broken_source_bytes TO source_bytes",
          );
        }
        assert.equal(await store.ready(), true);
      },
    );
    await t.test(
      "the document read answers the row, its lineage and descriptor in one statement, within the title bound (DG-342, DG-523)",
      async () => {
        const read = await store.read((tx) => tx.documents.get(document.id));
        assert.equal(read.id, document.id);
        assert.equal(read.lineage, null);
        assert.equal(read.catalogSource, null);
        assert.equal(
          Object.keys(read).some((k) => k.startsWith("batch")),
          false,
        );
        await assert.rejects(
          store.read((tx) => tx.documents.get(randomUUID())),
          code("not-found"),
        );
        const title = read.title;
        const setTitle = (sql) =>
          admin(
            `BEGIN; SET LOCAL session_replication_role = replica; UPDATE documents SET title=${sql} WHERE id='${document.id}'; COMMIT`,
          );
        // DG-523: a legacy title over 512 characters is read whole up to
        // the title's own ceiling (HEADER_TITLE_BYTES, 64 KiB of UTF-8);
        // past it the read is still refused, unread.
        await setTitle("repeat('x',513)");
        try {
          assert.equal(
            (await store.read((tx) => tx.documents.get(document.id))).title,
            "x".repeat(513),
          );
          await setTitle(`repeat('x',${HEADER_TITLE_BYTES + 1})`);
          await assert.rejects(
            store.read((tx) => tx.documents.get(document.id)),
            code("read-budget-exceeded"),
          );
          await assert.rejects(
            store.transaction((tx) => tx.documents.lockMany([document.id])),
            code("read-budget-exceeded"),
          );
        } finally {
          await setTitle(`'${title.replaceAll("'", "''")}'`);
        }
        assert.equal(
          (await store.read((tx) => tx.documents.get(document.id))).title,
          title,
        );
      },
    );
    await t.test(
      "durability survives pool reconnect and actual own-container PostgreSQL restart",
      async () => {
        const id = document.id;
        const head = document.headRevisionId;
        await store.close();
        const result = spawnSync("docker", ["restart", container], {
          encoding: "utf8",
        });
        assert.equal(result.status, 0, "restart only own fixture");
        // Docker may answer the port list empty for a moment after a
        // restart, before it publishes the new binding; wait for it.
        let binding;
        for (let i = 0; i < 50 && !binding; i++) {
          if (i > 0) await new Promise((r) => setTimeout(r, 100));
          binding = JSON.parse(
            spawnSync(
              "docker",
              [
                "inspect",
                container,
                "--format",
                "{{json .NetworkSettings.Ports}}",
              ],
              { encoding: "utf8" },
            ).stdout,
          )["5432/tcp"]?.[0];
        }
        assert.equal(binding?.HostIp, "127.0.0.1");
        const url = new URL(connectionString);
        url.port = binding.HostPort;
        connectionString = url.href;
        store = createPostgresStore({ connectionString, ssl: false });
        let ready = false;
        for (let i = 0; i < 100; i++) {
          if (await store.ready()) {
            ready = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        assert.equal(ready, true);
        const restored = await store.read((tx) => tx.documents.get(id));
        assert.equal(restored.headRevisionId, head);
        assert.deepEqual(
          (await store.read((tx) => tx.revisions.get(head))).sourceBytes,
          bytes,
        );
        assert((await store.read((tx) => tx.audit.list(id))).length >= 4);
      },
    );
  } finally {
    await store.close();
  }
});
