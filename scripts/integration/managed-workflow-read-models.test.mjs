import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  FRESH_MIGRATION,
  NO_MIGRATION,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { hashMetadata } from "../../server/managed/content-compatibility.mjs";
const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER,
  digest = process.env.ATLAS_DB_TEST_IMAGE_DIGEST;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:") ||
  !/^postgres@sha256:[a-f0-9]{64}$/.test(digest ?? "")
)
  throw Error("Run only via scripts/test-managed-db.mjs");
const code = (c) => (e) => e.code === c;
const invalid = code("invalid-input"),
  sqlInvalid = (e) => ["23514", "23505", "23503"].includes(e.code);
const generous = Object.freeze({
  nodes: 10000,
  edges: 10000,
  rawBytes: 10000000,
  catalogMetadataBytes: 10000000,
  metadataBytes: 10000000,
  assetBytes: 10000000,
  depth: 100,
});
function docker(args, input) {
  const r = spawnSync("docker", args, { input, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw Error("Own workflow fixture Docker command failed");
  return r.stdout;
}
const tenantId = randomUUID();
let store,
  actor,
  other,
  folder,
  sourceUrl,
  client,
  db,
  directory,
  restoredName,
  restoredClient;
const audit = (extra = {}) => ({
  actorId: actor.id,
  action: "workflow.fixture",
  requestId: randomUUID(),
  ...extra,
});
const revision = (extra = {}) => ({
  sourceBytes: Buffer.from("\uFEFF# Zürich 東京 😀\r\nname: draft\u0000  \r\n"),
  actorId: actor.id,
  schemaVersion: "1",
  rendererVersion: "fixture",
  valid: true,
  ...extra,
});
const document = (extra = {}) =>
  store.transaction((tx) =>
    tx.documents.create({
      folderId: folder.id,
      ownerId: actor.id,
      title: "Submitted 😀",
      kind: "diagram",
      visibility: "shared",
      revision: revision(),
      audit: audit(),
      ...extra,
    }),
  );
const metadata = (doc) => ({
  tenantId,
  submittedTitle: doc.title,
  submittedKind: doc.kind,
  submissionSummary: "Summary 😀\n",
});
const proposalInput = (doc, extra = {}) => ({
  targetDocumentId: doc.id,
  submittedDocumentId: doc.id,
  submittedRevisionId: doc.headRevisionId,
  authorId: actor.id,
  ...metadata(doc),
  audit: audit(),
  ...extra,
});
async function submit(doc, extra = {}) {
  return store.transaction((tx) =>
    tx.proposals.insert(proposalInput(doc, extra)),
  );
}
async function publish(doc, number = 1, extra = {}) {
  return store.transaction(async (tx) => {
    const p = await tx.proposals.insert(proposalInput(doc));
    await tx.proposals.decide({
      id: p.id,
      expectedVersion: "1",
      decision: "approve",
      actorId: other.id,
      decisionAt: Date.now(),
      comment: "",
      audit: audit({ actorId: other.id }),
    });
    return tx.publications.insert({
      tenantId,
      documentId: doc.id,
      number,
      revisionDocumentId: doc.id,
      revisionId: doc.headRevisionId,
      proposalId: p.id,
      authorId: actor.id,
      approverId: other.id,
      rendererVersion: "fixture",
      audit: audit(),
      ...extra,
    });
  });
}
async function deniedSql(fn) {
  await client.query("BEGIN");
  try {
    await assert.rejects(fn(client), sqlInvalid);
  } finally {
    await client.query("ROLLBACK");
  }
}
async function rawProposal(c, doc, extra = {}) {
  const id = randomUUID();
  await c.query(
    "INSERT INTO proposals(id,target_document_id,submitted_document_id,submitted_revision_id,author_id,status,comment) VALUES($1,$2,$3,$4,$5,'submitted',$6)",
    [
      id,
      extra.targetId ?? doc.id,
      doc.id,
      doc.headRevisionId,
      extra.authorId ?? actor.id,
      extra.comment ?? "",
    ],
  );
  await c.query(
    "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id) VALUES($1,$2,'workflow.raw',$3,1,$4)",
    [randomUUID(), actor.id, id, randomUUID()],
  );
  return id;
}
async function rawMetadata(c, id, doc, extra = {}) {
  return c.query(
    "INSERT INTO proposal_display_metadata(proposal_id,tenant_id,status,submitted_title,submitted_kind,submission_summary) VALUES($1,$2,$3,$4,$5,$6)",
    [
      id,
      extra.tenantId ?? tenantId,
      extra.status ?? "recorded",
      extra.title === undefined ? doc.title : extra.title,
      extra.kind ?? doc.kind,
      extra.summary === undefined ? "" : extra.summary,
    ],
  );
}
async function counts() {
  return (
    await client.query(
      "SELECT (SELECT count(*) FROM proposals)::text AS proposals,(SELECT count(*) FROM publications)::text AS publications,(SELECT count(*) FROM proposal_display_metadata)::text AS proposal_metadata,(SELECT count(*) FROM publication_display_metadata)::text AS publication_metadata,(SELECT count(*) FROM proposal_manifest_seals)::text AS seals,(SELECT count(*) FROM audit)::text AS audit,(SELECT count(*) FROM event_outbox)::text AS events,(SELECT sequence::text FROM event_clock) AS sequence",
    )
  ).rows[0];
}
test("workflow metadata and bounded read repositories on real PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const cleanup = [];
  let failure;
  try {
    db = `atlas_workflow_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE DATABASE ${db}`);
    sourceUrl = new URL(url);
    sourceUrl.pathname = `/${db}`;
    client = new pg.Client({ connectionString: sourceUrl.href });
    await client.connect();
    directory = await mkdtemp(join(tmpdir(), "atlas-workflow-"));
    await t.test(
      "real schema1–3 upgrade retains historical bytes/comments/status/audits; schema4 fresh/rerun/checksums",
      async () => {
        const historical = [
          "001-foundation.sql",
          "002-permanent-manifest-seals.sql",
          "003-catalog-manifests.sql",
        ];
        for (const f of historical) {
          await writeFile(
            join(directory, f),
            await readFile(
              new URL(`../../server/managed/migrations/${f}`, import.meta.url),
            ),
          );
        }
        assert.deepEqual(
          await migrateManaged({
            connectionString: sourceUrl.href,
            ssl: false,
            directory,
          }),
          prefixMigration(historical),
        );
        store = createPostgresStore({
          connectionString: sourceUrl.href,
          ssl: false,
        });
        assert.equal(await store.ready(), false);
        actor = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId: randomUUID(),
            displayName: "Author",
          }),
        );
        other = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId: randomUUID(),
            displayName: "Approver",
          }),
        );
        folder = await store.transaction(
          (tx) =>
            tx.folders.create({
              audit: {
                actorId: actor.id,
                action: "fixture.folder",
                requestId: randomUUID(),
              },
              name: "Restricted",
              accessMode: "restricted",
              ownerIds: [actor.id],
            }),
          { policyMutation: true },
        );
        const doc = await document();
        await client.query("BEGIN");
        const pid = await rawProposal(client, doc, {
          comment: "ambiguous legacy comment  \n",
        });
        const pubid = randomUUID();
        await client.query(
          "INSERT INTO publications(id,document_id,number,revision_document_id,revision_id,proposal_id,author_id,approver_id,renderer_version) VALUES($1,$2,1,$2,$3,$4,$5,$6,'legacy')",
          [pubid, doc.id, doc.headRevisionId, pid, actor.id, other.id],
        );
        await client.query(
          "INSERT INTO audit(id,actor_id,action,resource_id,request_id) VALUES($1,$2,'legacy',$3,$4)",
          [randomUUID(), actor.id, pubid, randomUUID()],
        );
        await client.query("COMMIT");
        const before = (
            await client.query(
              "SELECT source_bytes,content_hash,comment,status,p.created_at,p.version FROM proposals p JOIN revisions r ON r.id=p.submitted_revision_id WHERE p.id=$1",
              [pid],
            )
          ).rows[0],
          beforeCounts = await countsLegacy();
        assert.deepEqual(
          await migrateManaged({
            connectionString: sourceUrl.href,
            ssl: false,
          }),
          migratedFrom(3),
        );
        assert.deepEqual(
          await migrateManaged({
            connectionString: sourceUrl.href,
            ssl: false,
          }),
          NO_MIGRATION,
        );
        assert.equal(await store.ready(), true);
        assert.deepEqual(
          (
            await client.query(
              "SELECT source_bytes,content_hash,comment,status,p.created_at,p.version FROM proposals p JOIN revisions r ON r.id=p.submitted_revision_id WHERE p.id=$1",
              [pid],
            )
          ).rows[0],
          before,
        );
        assert.deepEqual(await countsLegacy(), beforeCounts);
        const p = await store.read((tx) =>
            tx.readModels.proposals.getProjectionRecord({ tenantId, id: pid }),
          ),
          pub = await store.read((tx) =>
            tx.readModels.publications.getProjectionRecord({
              tenantId,
              id: pubid,
            }),
          );
        assert.deepEqual(p.displayMetadata, {
          status: "unavailable",
          title: null,
          kind: "diagram",
          summary: null,
        });
        assert.deepEqual(pub.displayMetadata, p.displayMetadata);
        assert.equal(p.decisionComment, null);
        assert.equal("comment" in p, false);
        const migrationRows = (
          await client.query(
            "SELECT name,checksum FROM schema_migrations ORDER BY version",
          )
        ).rows;
        for (const m of migrationRows)
          assert.equal(
            m.checksum,
            createHash("sha256")
              .update(
                await readFile(
                  new URL(
                    `../../server/managed/migrations/${m.name}`,
                    import.meta.url,
                  ),
                ),
              )
              .digest("hex"),
          );
        const fresh = `atlas_workflow_fresh_${randomUUID().replaceAll("-", "")}`;
        await admin.query(`CREATE DATABASE ${fresh}`);
        try {
          const f = new URL(sourceUrl);
          f.pathname = `/${fresh}`;
          assert.deepEqual(
            await migrateManaged({ connectionString: f.href, ssl: false }),
            FRESH_MIGRATION,
          );
        } finally {
          await admin.query(`DROP DATABASE ${fresh} WITH (FORCE)`);
        }
        const sql = await readFile(
          new URL(
            "../../server/managed/migrations/004-workflow-read-models.sql",
            import.meta.url,
          ),
          "utf8",
        );
        await writeFile(
          join(directory, "004-workflow-read-models.sql"),
          sql + "\n-- drift\n",
        );
        await assert.rejects(
          migrateManaged({
            connectionString: sourceUrl.href,
            ssl: false,
            directory,
          }),
          code("migration-checksum-drift"),
        );
        async function countsLegacy() {
          return (
            await client.query(
              "SELECT (SELECT count(*) FROM audit)::text AS audit,(SELECT count(*) FROM revisions)::text AS revisions,(SELECT count(*) FROM publications)::text AS publications",
            )
          ).rows[0];
        }
      },
    );
    let doc, pub, p, ambiguousFolderId;
    await t.test(
      "recorded title and summary freeze across draft renames; publication derives exact reviewed proposal",
      async () => {
        doc = await document();
        p = await submit(doc);
        doc = await store.transaction((tx) =>
          tx.documents.rename({
            documentId: doc.id,
            title: "Renamed draft",
            expectedVersion: doc.version,
            audit: audit(),
          }),
        );
        pub = await store.transaction(async (tx) => {
          await tx.proposals.decide({
            id: p.id,
            expectedVersion: "1",
            decision: "approve",
            actorId: other.id,
            decisionAt: Date.now(),
            comment: "",
            audit: audit({ actorId: other.id }),
          });
          return tx.publications.insert({
            tenantId,
            documentId: doc.id,
            number: 1,
            revisionDocumentId: doc.id,
            revisionId: doc.headRevisionId,
            proposalId: p.id,
            authorId: actor.id,
            approverId: other.id,
            rendererVersion: "fixture",
            audit: audit(),
          });
        });
        const saved = await store.read((tx) =>
          tx.readModels.publications.getProjectionRecord({
            tenantId,
            id: pub.id,
          }),
        );
        assert.deepEqual(saved.displayMetadata, {
          status: "recorded",
          title: "Submitted 😀",
          kind: "diagram",
          summary: "Summary 😀\n",
        });
        assert.equal(saved.revisionDocumentId, doc.id);
        assert.equal(saved.proposalId, p.id);
        assert.equal(saved.author.objectId, actor.objectId);
        assert.equal(saved.approver.id, other.id);
        const outbox = (
          await client.query(
            "SELECT type,resource_id FROM event_outbox WHERE request_id IN(SELECT request_id FROM audit WHERE resource_id=ANY($1::uuid[])) ORDER BY sequence",
            [[p.id, pub.id]],
          )
        ).rows;
        assert.deepEqual(outbox, [
          { type: "document.changed", resource_id: doc.id },
          { type: "publication.created", resource_id: doc.id },
        ]);
      },
    );
    await t.test(
      "metadata exact Unicode/UTF8 inclusive limits and malformed metadata reject without trimming",
      async () => {
        const bounded = await document({ title: "😀".repeat(512) });
        const q = await submit(bounded, {
          submissionSummary: "😀".repeat(4000),
        });
        assert.equal(q.displayMetadata.title, bounded.title);
        const controlDoc = await document({ title: "\u0001".repeat(512) });
        const controlProposal = await submit(controlDoc, {
          submissionSummary: "\u0001".repeat(4000),
        });
        const controlRead = await store.read((tx) =>
          tx.readModels.proposals.getProjectionRecord({
            tenantId,
            id: controlProposal.id,
          }),
        );
        assert.equal(controlRead.displayMetadata.title, controlDoc.title);
        assert.equal(
          controlRead.displayMetadata.summary,
          "\u0001".repeat(4000),
        );
        for (const extra of [
          { submittedTitle: "x".repeat(513) },
          { submissionSummary: "x".repeat(4001) },
          { submittedTitle: "a\0" },
          { submittedTitle: "\ud800" },
          { submissionSummary: null },
          { submittedTitle: "" },
        ])
          await assert.rejects(submit(doc, extra), invalid);
        await deniedSql((c) =>
          c.query(
            "UPDATE proposals SET decision_comment=$2,version=version+1 WHERE id=$1",
            [q.id, "x".repeat(4001)],
          ),
        );
      },
    );
    await t.test(
      "missing/unavailable/wrong/duplicate metadata and proposal author/kind/tenant capture reject",
      async () => {
        await deniedSql(async (c) => {
          await rawProposal(c, doc);
          await c.query("SET CONSTRAINTS ALL IMMEDIATE");
        });
        for (const extra of [
          { status: "unavailable", title: null, summary: null },
          { title: "alternate" },
          { kind: "component" },
          { tenantId: randomUUID() },
          { summary: null },
        ])
          await deniedSql(async (c) => {
            const id = await rawProposal(c, doc);
            await rawMetadata(c, id, doc, extra);
          });
        await deniedSql(async (c) => {
          const id = await rawProposal(c, doc, { authorId: other.id });
          await rawMetadata(c, id, doc);
        });
        await deniedSql(async (c) => {
          const id = await rawProposal(c, doc);
          await rawMetadata(c, id, doc);
          await rawMetadata(c, id, doc);
        });
        const stranger = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId: randomUUID(),
            objectId: randomUUID(),
            displayName: "Other tenant",
          }),
        );
        await assert.rejects(
          publish(await document(), 1, { approverId: stranger.id }),
          invalid,
        );
        const owned = await document({ ownerId: stranger.id });
        await assert.rejects(submit(owned), invalid);
      },
    );

    await t.test(
      "publication metadata requires its exact reviewed proposal and cannot use alternate title/kind/tenant",
      async () => {
        const d = await document(),
          reviewed = await submit(d);
        for (const altered of [
          null,
          { title: "alternate" },
          { kind: "component" },
          { tenantId: randomUUID() },
          { status: "unavailable", title: null },
        ]) {
          await deniedSql(async (c) => {
            const id = randomUUID();
            await c.query(
              "INSERT INTO publications(id,document_id,number,revision_document_id,revision_id,proposal_id,author_id,approver_id,renderer_version) VALUES($1,$2,1,$2,$3,$4,$5,$6,'fixture')",
              [id, d.id, d.headRevisionId, reviewed.id, actor.id, other.id],
            );
            await c.query(
              "INSERT INTO audit(id,actor_id,action,resource_id,request_id) VALUES($1,$2,'fixture',$3,$4)",
              [randomUUID(), actor.id, id, randomUUID()],
            );
            if (altered)
              await c.query(
                "INSERT INTO publication_display_metadata(publication_id,tenant_id,source_reviewed_proposal_id,status,title,kind) VALUES($1,$2,$3,$4,$5,$6)",
                [
                  id,
                  altered.tenantId ?? tenantId,
                  reviewed.id,
                  altered.status ?? "recorded",
                  Object.hasOwn(altered, "title") ? altered.title : d.title,
                  altered.kind ?? d.kind,
                ],
              );
            await c.query("SET CONSTRAINTS ALL IMMEDIATE");
          });
        }
        const a = await document({ title: "Reviewed A" }),
          b = await document({ title: "Reviewed B" });
        const pa = await publish(a),
          pb = await publish(b);
        assert.equal(
          (await store.read((tx) => tx.revisions.get(a.headRevisionId)))
            .contentHash,
          (await store.read((tx) => tx.revisions.get(b.headRevisionId)))
            .contentHash,
        );
        assert.equal(pa.displayMetadata.title, "Reviewed A");
        assert.equal(pb.displayMetadata.title, "Reviewed B");
      },
    );
    await t.test(
      "metadata UPDATE/DELETE/late INSERT and creation timestamp/XID edits remain sealed",
      async () => {
        for (const [sql, values] of [
          [
            "UPDATE proposal_display_metadata SET submission_summary='late' WHERE proposal_id=$1",
            [p.id],
          ],
          [
            "DELETE FROM proposal_display_metadata WHERE proposal_id=$1",
            [p.id],
          ],
          [
            "UPDATE publication_display_metadata SET title='alternate' WHERE publication_id=$1",
            [pub.id],
          ],
          [
            "DELETE FROM publication_display_metadata WHERE publication_id=$1",
            [pub.id],
          ],
          ["DELETE FROM proposal_manifest_seals WHERE proposal_id=$1", [p.id]],
          [
            "UPDATE proposals SET creation_xid=pg_current_xact_id(),version=version+1 WHERE id=$1",
            [p.id],
          ],
          [
            "UPDATE proposals SET created_at=clock_timestamp(),version=version+1 WHERE id=$1",
            [p.id],
          ],
        ])
          await deniedSql((c) => c.query(sql, values));
        await deniedSql((c) => rawMetadata(c, p.id, doc));
        await deniedSql((c) =>
          c.query(
            "INSERT INTO publication_display_metadata SELECT * FROM publication_display_metadata WHERE publication_id=$1",
            [pub.id],
          ),
        );
      },
    );
    await t.test(
      "early targeted constraints cannot skip final sidecar validation; early seal cannot reopen",
      async () => {
        const fresh = await document();
        await deniedSql(async (c) => {
          const id = await rawProposal(c, fresh);
          await c.query("SET CONSTRAINTS proposal_display_required IMMEDIATE");
          await rawMetadata(c, id, fresh);
        });
        await deniedSql(async (c) => {
          const id = await rawProposal(c, fresh);
          await rawMetadata(c, id, fresh);
          await c.query("SET CONSTRAINTS commit_proposal_seal IMMEDIATE");
          await rawMetadata(c, id, fresh);
        });
        await client.query("BEGIN");
        const id = await rawProposal(client, fresh);
        await rawMetadata(client, id, fresh);
        await client.query(
          "SET CONSTRAINTS proposal_display_required IMMEDIATE",
        );
        await client.query("COMMIT");
        assert.equal(
          (
            await client.query(
              "SELECT count(*)::int AS n FROM proposal_manifest_seals WHERE proposal_id=$1",
              [id],
            )
          ).rows[0].n,
          1,
        );
      },
    );
    await t.test(
      "UUID keysets order/page without duplicate rows, exact authorities include repeated same revision",
      async () => {
        const target = await document();
        const a = await publish(target, 1),
          b = await publish(target, 2);
        const authorities = await store.read((tx) =>
          tx.readModels.publications.findExactRevisionAuthority({
            tenantId,
            targetDocumentId: target.id,
            revisionDocumentId: target.id,
            revisionId: target.headRevisionId,
            after: null,
            limit: 1,
          }),
        );
        assert.equal(authorities.items.length, 1);
        assert.equal(authorities.exhausted, false);
        const rest = await store.read((tx) =>
          tx.readModels.publications.findExactRevisionAuthority({
            tenantId,
            targetDocumentId: target.id,
            revisionDocumentId: target.id,
            revisionId: target.headRevisionId,
            after: authorities.nextPosition,
            limit: 1,
          }),
        );
        assert.deepEqual(
          [...authorities.items, ...rest.items].map((p) => p.id),
          [a.id, b.id].sort(),
        );
        assert.equal(rest.exhausted, true);
        const ids = [];
        let after = null;
        do {
          const page = await store.read((tx) =>
            tx.readModels.documents.listCandidates({
              tenantId,
              visibility: "shared",
              ownerId: actor.id,
              after,
              limit: 2,
            }),
          );
          ids.push(...page.items.map((i) => i.id));
          after = page.nextPosition;
        } while (after);
        assert.deepEqual(ids, [...new Set(ids)].sort());
        await store.transaction(async (tx) => {
          await tx.query(
            "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
            [target.id, b.id],
          );
          await tx.audit.append({
            ...audit(),
            resourceId: target.id,
            resourceVersion: "2",
          });
        });
        const current = await store.read((tx) =>
          tx.readModels.publications.listCandidates({
            tenantId,
            documentId: target.id,
            currentOnly: true,
            after: null,
            limit: 100,
          }),
        );
        assert.deepEqual(
          current.items.map((p) => p.id),
          [b.id],
        );
        for (const extra of [
          { limit: 101 },
          { after: "bad" },
          { limit: Infinity },
          { unknown: true },
        ])
          await assert.rejects(
            store.read((tx) =>
              tx.readModels.documents.listCandidates({
                tenantId,
                after: null,
                limit: 10,
                ...extra,
              }),
            ),
            invalid,
          );
      },
    );
    await t.test(
      "active/tombstone selectors, exact private root author and retained deleted foreign target",
      async () => {
        const target = await document(),
          base = await publish(target);
        const copied = await document({
          visibility: "private",
          origin: {
            sourceDocumentId: target.id,
            sourcePublicationId: base.id,
            sourceRevisionId: base.revisionId,
          },
        });
        const cp = await store.transaction(async (tx) => {
          const pr = await tx.proposals.insert(
            proposalInput(copied, {
              targetDocumentId: target.id,
              expectedPublicationId: base.id,
            }),
          );
          await tx.proposals.decide({
            id: pr.id,
            expectedVersion: "1",
            decision: "approve",
            actorId: other.id,
            decisionAt: Date.now(),
            comment: "",
            audit: audit({ actorId: other.id }),
          });
          return tx.publications.insert({
            tenantId,
            documentId: target.id,
            number: 2,
            revisionDocumentId: copied.id,
            revisionId: copied.headRevisionId,
            proposalId: pr.id,
            authorId: actor.id,
            approverId: other.id,
            rendererVersion: "fixture",
            audit: audit(),
          });
        });
        assert.equal(
          (
            await store.read((tx) =>
              tx.readModels.documents.getProjectionRecord({
                tenantId,
                id: copied.id,
              }),
            )
          ).authorId,
          actor.id,
        );
        assert.equal(
          (
            await store.read((tx) =>
              tx.readModels.publications.getProjectionRecord({
                tenantId,
                id: cp.id,
              }),
            )
          ).revisionDocumentId,
          copied.id,
        );
        await store.transaction(async (tx) => {
          await tx.query(
            "UPDATE documents SET deleted_at=clock_timestamp(),version=version+1 WHERE id=$1",
            [target.id],
          );
          await tx.audit.append({
            ...audit(),
            resourceId: target.id,
            resourceVersion: "2",
          });
        });
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.documents.getProjectionRecord({
              tenantId,
              id: target.id,
            }),
          ),
          code("not-found"),
        );
        assert.ok(
          (
            await store.read((tx) =>
              tx.readModels.documents.getDeletedProjectionRecord({
                tenantId,
                id: target.id,
              }),
            )
          ).deletedAt,
        );
        assert.deepEqual(
          await store.read((tx) =>
            tx.readModels.documents.hasRetainedForeignPublication({
              tenantId,
              documentId: copied.id,
            }),
          ),
          {
            complete: true,
            hasRetainedForeignPublication: true,
            openProposal: null,
          },
        );
        assert.deepEqual(
          await store.read((tx) =>
            tx.readModels.documents.hasRetainedForeignPublication({
              tenantId,
              documentId: doc.id,
            }),
          ),
          {
            complete: true,
            hasRetainedForeignPublication: false,
            openProposal: null,
          },
        );
      },
    );
    await t.test(
      "complete ancestry/subtree and owner/grant tenant checks enforce node/depth/member bounds",
      async () => {
        const parent = await store.transaction(
          (tx) =>
            tx.folders.create({
              audit: {
                actorId: actor.id,
                action: "fixture.folder",
                requestId: randomUUID(),
              },
              name: "Parent",
              accessMode: "restricted",
              ownerIds: [actor.id],
            }),
          { policyMutation: true },
        );
        const child = await store.transaction(
          (tx) =>
            tx.folders.create({
              audit: {
                actorId: actor.id,
                action: "fixture.folder",
                requestId: randomUUID(),
              },
              name: "Child",
              parentId: parent.id,
              ownerIds: [actor.id],
            }),
          { policyMutation: true },
        );
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: child.id,
              tenantId,
              principalType: "group",
              objectId: randomUUID(),
              role: "reader",
            }),
          { policyMutation: true },
        );
        const args = {
          tenantId,
          id: parent.id,
          maxDepth: 1,
          maxNodes: 2,
          maxMembers: 3,
        };
        assert.equal(
          (await store.read((tx) => tx.readModels.folders.readSubtree(args)))
            .items.length,
          2,
        );
        assert.equal(
          (
            await store.read((tx) =>
              tx.readModels.folders.readAncestry({ ...args, id: child.id }),
            )
          ).items.length,
          2,
        );
        for (const bounds of [{ maxNodes: 1 }, { maxMembers: 2 }])
          await assert.rejects(
            store.read((tx) =>
              tx.readModels.folders.readSubtree({ ...args, ...bounds }),
            ),
            code("read-budget-exceeded"),
          );
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: child.id,
              tenantId: randomUUID(),
              principalType: "group",
              objectId: randomUUID(),
              role: "reader",
            }),
          { policyMutation: true },
        );
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.folders.getWithOwnersAndGrants({
              tenantId,
              id: child.id,
              maxMembers: 10,
            }),
          ),
          code("inconsistent-read-model"),
        );
      },
    );
    await t.test(
      "immutable complete revision budget returns exact consumption; inclusive limits reject before bytea/JSON materialization",
      async () => {
        const asset = await store.transaction((tx) =>
          tx.assets.createValidated({
            objectKey: randomUUID(),
            contentHash: `sha256:${"a".repeat(64)}`,
            byteLength: 17,
            contentType: "image/png",
          }),
        );
        const target = await document({
          revision: revision({
            assetIds: [asset.id],
            diagnostics: [{ message: "diagnostic 😀" }],
          }),
        });
        const args = {
          tenantId,
          documentId: target.id,
          revisionId: target.headRevisionId,
          budget: generous,
        };
        const result = await store.read((tx) =>
          tx.readModels.revisions.getCompleteRecord(args),
        );
        assert.deepEqual(result.record.sourceBytes, revision().sourceBytes);
        assert.equal(result.consumption.assetBytes, "17");
        assert.equal(result.consumption.nodes, "2");
        assert.equal(result.consumption.edges, "1");
        assert.equal(
          result.consumption.rawBytes,
          String(revision().sourceBytes.length),
        );
        const exact = Object.freeze({ ...result.consumption });
        assert.deepEqual(
          (
            await store.read((tx) =>
              tx.readModels.revisions.getCompleteRecord({
                ...args,
                budget: exact,
              }),
            )
          ).consumption,
          result.consumption,
        );
        for (const key of [
          "nodes",
          "edges",
          "rawBytes",
          "metadataBytes",
          "assetBytes",
          "depth",
        ]) {
          let loaded = false;
          await assert.rejects(
            store.read((tx) => {
              const query = tx.query;
              tx.query = (sql, ...args) => {
                if (/SELECT \* FROM revisions/.test(sql)) loaded = true;
                return query(sql, ...args);
              };
              return tx.readModels.revisions.getCompleteRecord({
                ...args,
                budget: {
                  ...exact,
                  [key]: (BigInt(exact[key]) - 1n).toString(),
                },
              });
            }),
            code("read-budget-exceeded"),
          );
          assert.equal(loaded, false, key);
        }
        // An image object is read with its link to one named revision only
        // (DG-145 review): the object's other links never count.
        const linkOf = (l) => [l.revisionId, l.documentId];
        const withLink = (revisionId, maxBytes = "1000000") =>
          store.read(async (tx) => {
            const reads = tx.readModels.withMetadataBudget({ maxBytes });
            const value = await reads.assets.getWithRevisionLink({
              tenantId,
              id: asset.id,
              revisionId,
            });
            return { value, used: reads.metadataConsumption().total };
          });
        const first = await withLink(target.headRevisionId),
          linked = first.value;
        assert.equal(linked.id, asset.id);
        assert.equal(Number(linked.byteLength), 17);
        assert.deepEqual(linkOf(linked.link), [
          target.headRevisionId,
          target.id,
        ]);
        assert.equal("links" in linked, false);
        assert.ok(BigInt(first.used) > 0n);
        const second = await store.transaction((tx) =>
          tx.documents.append({
            documentId: target.id,
            expectedVersion: target.version,
            expectedHeadRevisionId: target.headRevisionId,
            revision: revision({
              sourceBytes: Buffer.from("name: second\n"),
              assetIds: [asset.id],
            }),
            audit: audit(),
          }),
        );
        // A second link changes neither the answer nor the cost for the first.
        assert.deepEqual(await withLink(target.headRevisionId), first);
        assert.deepEqual(
          linkOf(
            await store.read((tx) =>
              tx.readModels.assets.getRevisionLink({
                tenantId,
                id: asset.id,
                revisionId: second.headRevisionId,
              }),
            ),
          ),
          [second.headRevisionId, target.id],
        );
        // The metadata budget still bounds the one call: its exact cost
        // passes, a byte less is refused.
        assert.deepEqual(
          (await withLink(target.headRevisionId, first.used)).value,
          linked,
        );
        await assert.rejects(
          withLink(target.headRevisionId, (BigInt(first.used) - 1n).toString()),
          code("read-budget-exceeded"),
        );
        // A revision that does not link the object, and an unknown object.
        const unlinked = await document();
        for (const v of [
          { id: asset.id, revisionId: unlinked.headRevisionId },
          { id: randomUUID(), revisionId: target.headRevisionId },
        ]) {
          await assert.rejects(
            store.read((tx) =>
              tx.readModels.assets.getRevisionLink({ tenantId, ...v }),
            ),
            code("not-found"),
          );
          await assert.rejects(
            store.read((tx) =>
              tx.readModels.assets.getWithRevisionLink({ tenantId, ...v }),
            ),
            code("not-found"),
          );
        }
        // The old tenant-wide parameter is refused.
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.assets.getWithRevisionLink({
              tenantId,
              id: asset.id,
              revisionId: target.headRevisionId,
              maxLinks: 1,
            }),
          ),
          code("invalid-input"),
        );
        const history = await store.read((tx) =>
          tx.readModels.revisions.readCompleteHistory({
            tenantId,
            documentId: second.id,
            budget: generous,
          }),
        );
        assert.equal(history.complete, true);
        assert.equal(history.records.length, 2);
        assert.equal(history.consumption.depth, 1);
        assert.equal(history.consumption.assetBytes, "34");
        const huge = await document({
          revision: revision({
            sourceBytes: Buffer.alloc(2000000, 32),
            diagnostics: [{ message: "x".repeat(2000000) }],
          }),
        });
        let loaded = false;
        await assert.rejects(
          store.read((tx) => {
            const query = tx.query;
            tx.query = (sql, ...args) => {
              if (/SELECT \* FROM revisions/.test(sql)) {
                loaded = true;
                throw Error("materialized");
              }
              return query(sql, ...args);
            };
            return tx.readModels.revisions.getCompleteRecord({
              tenantId,
              documentId: huge.id,
              revisionId: huge.headRevisionId,
              budget: { ...generous, metadataBytes: 100 },
            });
          }),
          code("read-budget-exceeded"),
        );
        assert.equal(loaded, false);
        for (const n of [
          NaN,
          Infinity,
          -1,
          "01",
          "-1",
          1.5,
          {},
          "999999999999999999999999",
        ]) {
          await assert.rejects(
            store.read((tx) =>
              tx.readModels.revisions.getCompleteRecord({
                ...args,
                budget: { ...generous, rawBytes: n },
              }),
            ),
            invalid,
          );
        }
      },
    );

    await t.test(
      "materialization never loads mutable draft titles through compatibility getters; headers recheck limits in the fetching statement",
      async () => {
        const d = await document();
        let rawMaterialized = false;
        const result = await store.read((tx) => {
          const query = tx.query;
          tx.query = (sql, ...args) => {
            // DG-160: the row is read by its named columns, which are every column of
            // `revisions`, so a document reads the same on the older schemas.
            if (
              /LATERAL \(SELECT (?:\*|[a-z_,]+) FROM revisions WHERE document_id=\$1 AND id=\$2\) q$/.test(
                sql,
              )
            )
              rawMaterialized = true;
            return query(sql, ...args);
          };
          tx.revisions.get = () => {
            throw Error("compatibility getter forbidden");
          };
          return tx.readModels.revisions.getCompleteRecord({
            tenantId,
            documentId: d.id,
            revisionId: d.headRevisionId,
            budget: generous,
          });
        });
        assert.equal(rawMaterialized, true);
        assert.equal(result.record.documentId, d.id);
        assert.equal("title" in result.record, false);
        // DG-337: the document header is measured and fetched by one
        // statement (`sized` in read-models.mjs), so no row can grow between
        // a size check and the fetch. That statement itself rechecks the
        // limit: a row grown past it returns its size and no column, and the
        // read is refused.
        // DG-477 (migration 108) indexes a live document's lower(title), so
        // no live row can grow that far any more (an index row holds at most
        // 8191 bytes; a stored title is at most 512 characters). A document
        // in the trash is outside those partial indexes, and its header is
        // read by the same statement (`getDeletedProjectionRecord`), so the
        // row grows there: trashed and given a title past the limit in one write.
        await store.transaction(async (tx) => {
          await tx.query(
            "UPDATE documents SET deleted_at=clock_timestamp(),title=$2,version=version+1 WHERE id=$1",
            [d.id, "x".repeat(2000001)],
          );
          await tx.audit.append({
            ...audit(),
            resourceId: d.id,
            resourceVersion: "2",
          });
        });
        const fetched = [];
        let separateSize = false;
        await assert.rejects(
          store.read((tx) => {
            const query = tx.query;
            tx.query = async (sql, ...args) => {
              const result = await query(sql, ...args);
              if (sql.includes("AS bytes FROM documents")) separateSize = true;
              if (sql.startsWith("SELECT z.batch_bytes,x.* FROM documents t "))
                fetched.push(...result.rows);
              return result;
            };
            return tx.readModels.documents.getDeletedProjectionRecord({
              tenantId,
              id: d.id,
            });
          }),
          code("read-budget-exceeded"),
        );
        assert.equal(separateSize, false);
        assert.equal(fetched.length, 1);
        assert.ok(BigInt(fetched[0].batch_bytes) > 2000000n);
        assert.ok("title" in fetched[0], Object.keys(fetched[0]).join());
        for (const [column, value] of Object.entries(fetched[0]))
          if (column !== "batch_bytes") assert.equal(value, null, column);
        const after = await store.read((tx) =>
          tx.readModels.revisions.getCompleteRecord({
            tenantId,
            documentId: d.id,
            revisionId: d.headRevisionId,
            budget: generous,
          }),
        );
        assert.deepEqual(after.record.sourceBytes, result.record.sourceBytes);
        assert.deepEqual(after.consumption, result.consumption);
      },
    );
    await t.test(
      "exact canonical catalog+alias bytes are charged per revision; bounded registration slots prove absence",
      async () => {
        const descriptor = {
          format: "atlas-catalog-v1",
          role: "hierarchy",
          vendor: null,
        };
        // A registered catalog entry lives in the Catalog area (migration
        // 022, DG-129; DG-299: the Catalog root or any folder below it).
        const owner = [
          {
            id: randomUUID(),
            role: "folder-owner",
            principal: { tenantId, type: "user", objectId: actor.objectId },
          },
        ];
        const catalogFolder = await store.transaction(
          async (tx) => {
            return (
              await tx.folders.createCatalogRoot({
                ownerId: actor.id,
                grants: owner,
                tenantId,
                audit: audit(),
              })
            ).value;
          },
          { policyMutation: true },
        );
        const catalog = await document({
          folderId: catalogFolder.id,
          kind: "catalog-entry",
          catalogSource: descriptor,
        });
        await store.transaction(
          (tx) =>
            tx.catalogs.register({
              documentId: catalog.id,
              descriptor,
              audit: audit(),
            }),
          { policyMutation: true },
        );
        const slots = await store.read((tx) =>
          tx.readModels.catalogs.readRegistrationSlots({
            tenantId,
            descriptors: [
              descriptor,
              { format: "atlas-catalog-v1", role: "vendor", vendor: "aws" },
            ],
            maxSlots: 2,
          }),
        );
        assert.equal(slots.complete, true);
        assert.equal(slots.slots[0].documentId, catalog.id);
        assert.deepEqual(slots.slots[1], {
          descriptor: {
            format: "atlas-catalog-v1",
            role: "vendor",
            vendor: "aws",
          },
          documentId: null,
          generation: null,
        });
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.catalogs.readRegistrationSlots({
              tenantId,
              descriptors: [descriptor, descriptor],
              maxSlots: 2,
            }),
          ),
          invalid,
        );
        const entry = {
            name: "lucide/cloud",
            documentation: 'Unicode 😀\n\t"\\',
          },
          aliases = ["catalog/lucide/cloud\n\t😀"],
          snapshot = {
            reference: "catalog/lucide/cloud",
            requestedReferences: aliases,
            catalogEntry: entry,
            metadataHash: `sha256:${hashMetadata(entry)}`,
            adapterVersion: "atlas-catalog-v1",
            iconIndexHash: `sha256:${"a".repeat(64)}`,
            provenance: "builtin",
            sources: [],
          };
        const manifest = {
          version: 2,
          registrationSnapshot: {
            version: 1,
            complete: true,
            generation: "captured",
            slots: [{ descriptor, documentId: null }],
          },
          catalogSnapshots: [snapshot],
        };
        const consumer = await document({ revision: revision({ manifest }) });
        const first = await store.read((tx) =>
          tx.readModels.revisions.getCompleteRecord({
            tenantId,
            documentId: consumer.id,
            revisionId: consumer.headRevisionId,
            budget: generous,
          }),
        );
        const expected =
          Buffer.byteLength(
            JSON.stringify({
              documentation: entry.documentation,
              name: entry.name,
            }),
          ) + Buffer.byteLength(JSON.stringify(aliases));
        assert.equal(first.consumption.catalogMetadataBytes, String(expected));
        assert.deepEqual(first.record.manifest, manifest);
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.revisions.getCompleteRecord({
              tenantId,
              documentId: consumer.id,
              revisionId: consumer.headRevisionId,
              budget: { ...generous, catalogMetadataBytes: expected - 1 },
            }),
          ),
          code("read-budget-exceeded"),
        );
        assert.equal(
          (
            await store.read((tx) =>
              tx.readModels.revisions.getCompleteRecord({
                tenantId,
                documentId: consumer.id,
                revisionId: consumer.headRevisionId,
                budget: { ...generous, catalogMetadataBytes: expected },
              }),
            )
          ).consumption.catalogMetadataBytes,
          String(expected),
        );
        await store.transaction((tx) =>
          tx.documents.append({
            documentId: consumer.id,
            expectedVersion: consumer.version,
            expectedHeadRevisionId: consumer.headRevisionId,
            revision: revision({ manifest }),
            audit: audit(),
          }),
        );
        const h = await store.read((tx) =>
          tx.readModels.revisions.readCompleteHistory({
            tenantId,
            documentId: consumer.id,
            budget: generous,
          }),
        );
        assert.equal(h.consumption.catalogMetadataBytes, String(2 * expected));
      },
    );

    await t.test(
      "multi-source catalog through exact private publication retains actual container, full manifest and asset membership",
      async () => {
        const desc = (role, vendor) => ({
          format: "atlas-catalog-v1",
          role,
          vendor,
        });
        const hierarchyDescriptor = desc("hierarchy", null),
          partsDescriptor = desc("parts", "acme");
        const hierarchy = await document({
          kind: "catalog-entry",
          catalogSource: hierarchyDescriptor,
        });
        const target = await document({
          kind: "catalog-entry",
          catalogSource: partsDescriptor,
        });
        const initial = await publish(target);
        const privateParts = await document({
          kind: "catalog-entry",
          visibility: "private",
          catalogSource: partsDescriptor,
          origin: {
            sourceDocumentId: target.id,
            sourcePublicationId: initial.id,
            sourceRevisionId: initial.revisionId,
          },
        });
        const reviewed = await store.transaction(async (tx) => {
          const pr = await tx.proposals.insert(
            proposalInput(privateParts, {
              targetDocumentId: target.id,
              expectedPublicationId: initial.id,
            }),
          );
          await tx.proposals.decide({
            id: pr.id,
            expectedVersion: "1",
            decision: "approve",
            actorId: other.id,
            decisionAt: Date.now(),
            comment: "",
            audit: audit({ actorId: other.id }),
          });
          return tx.publications.insert({
            tenantId,
            documentId: target.id,
            number: 2,
            revisionDocumentId: privateParts.id,
            revisionId: privateParts.headRevisionId,
            proposalId: pr.id,
            authorId: actor.id,
            approverId: other.id,
            rendererVersion: "fixture",
            audit: audit(),
          });
        });
        const asset = await store.transaction((tx) =>
          tx.assets.createValidated({
            objectKey: randomUUID(),
            contentHash: `sha256:${"b".repeat(64)}`,
            byteLength: 8,
            contentType: "image/png",
          }),
        );
        const entry = {
          name: "acme/parts/gateway",
          vendor: "acme",
          part: { subtitle: "Gateway" },
        };
        const hrev = await store.read((tx) =>
            tx.revisions.get(hierarchy.headRevisionId),
          ),
          prev = await store.read((tx) =>
            tx.revisions.get(privateParts.headRevisionId),
          );
        const manifest = {
          version: 2,
          registrationSnapshot: {
            version: 1,
            complete: true,
            generation: "captured-multisource",
            slots: [
              { descriptor: hierarchyDescriptor, documentId: hierarchy.id },
              { descriptor: partsDescriptor, documentId: target.id },
            ],
          },
          catalogSnapshots: [
            {
              reference: "catalog/acme/parts/gateway",
              requestedReferences: ["catalog/acme/gateway"],
              catalogEntry: entry,
              metadataHash: `sha256:${hashMetadata(entry)}`,
              adapterVersion: "atlas-catalog-v1",
              iconIndexHash: `sha256:${"a".repeat(64)}`,
              provenance: "managed-catalog",
              sources: [
                {
                  role: "hierarchy",
                  vendor: null,
                  documentId: hierarchy.id,
                  revisionId: hrev.id,
                  contentHash: hrev.contentHash,
                  authority: { type: "direct" },
                },
                {
                  role: "parts",
                  vendor: "acme",
                  documentId: privateParts.id,
                  revisionId: prev.id,
                  contentHash: prev.contentHash,
                  authority: {
                    type: "publication",
                    publicationId: reviewed.id,
                    targetDocumentId: target.id,
                  },
                },
              ],
            },
          ],
        };
        const consumer = await document({
          revision: revision({ manifest, assetIds: [asset.id] }),
        });
        const read = await store.read((tx) =>
          tx.readModels.revisions.getCompleteRecord({
            tenantId,
            documentId: consumer.id,
            revisionId: consumer.headRevisionId,
            budget: generous,
          }),
        );
        assert.deepEqual(read.record.manifest, manifest);
        assert.deepEqual(read.record.assetIds, [asset.id]);
        assert.equal(read.consumption.edges, "3");
        assert.equal(
          read.record.manifest.catalogSnapshots[0].sources[1].documentId,
          privateParts.id,
        );
        assert.equal(
          read.record.manifest.catalogSnapshots[0].sources[1].authority
            .targetDocumentId,
          target.id,
        );
        const captured = await store.read((tx) =>
          tx.readModels.publications.getProjectionRecord({
            tenantId,
            id: reviewed.id,
          }),
        );
        assert.equal(captured.revisionDocumentId, privateParts.id);
        assert.equal(captured.displayMetadata.title, privateParts.title);
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.revisions.getCompleteRecord({
              tenantId: randomUUID(),
              documentId: consumer.id,
              revisionId: consumer.headRevisionId,
              budget: generous,
            }),
          ),
          code("inconsistent-read-model"),
        );
      },
    );
    await t.test(
      "ambiguous/missing parentless root authors fail closed rather than inferring owner/timestamp",
      async () => {
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.documents.getRootAuthor({
              tenantId,
              documentId: randomUUID(),
            }),
          ),
          code("inconsistent-read-model"),
        );
        const authorFolder = await store.transaction(
          (tx) =>
            tx.folders.create({
              audit: {
                actorId: actor.id,
                action: "fixture.folder",
                requestId: randomUUID(),
              },
              name: "Author ambiguity",
              accessMode: "restricted",
              ownerIds: [actor.id],
            }),
          { policyMutation: true },
        );
        ambiguousFolderId = authorFolder.id;
        const ambiguous = await document({ folderId: ambiguousFolderId });
        await store.transaction(async (tx) => {
          const id = randomUUID();
          await tx.query(
            "INSERT INTO revisions(id,document_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,review_target_id) SELECT $1,document_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,review_target_id FROM revisions WHERE id=$2",
            [id, ambiguous.headRevisionId],
          );
        });
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.documents.getRootAuthor({
              tenantId,
              documentId: ambiguous.id,
            }),
          ),
          code("inconsistent-read-model"),
        );
      },
    );
    await t.test(
      "author filter cannot silently exclude ambiguous creation evidence and ancestry accepts depth zero",
      async () => {
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.documents.listCandidates({
              tenantId,
              authorId: actor.id,
              ownerId: actor.id,
              folderId: ambiguousFolderId,
              after: null,
              limit: 100,
            }),
          ),
          code("inconsistent-read-model"),
        );
        const ancestry = await store.read((tx) =>
          tx.readModels.folders.readAncestry({
            tenantId,
            id: folder.id,
            maxDepth: 0,
            maxNodes: 1,
            maxMembers: 10,
          }),
        );
        assert.equal(ancestry.items.length, 1);
      },
    );
    await t.test(
      "audit, enqueue and deferred-validation failures atomically roll back sidecars/seals/events",
      async () => {
        const d = await document();
        for (const failure of ["audit", "enqueue", "commit"]) {
          const before = await counts();
          await assert.rejects(
            store.transaction(async (tx) => {
              if (failure === "audit")
                tx.audit.append = () => {
                  throw Error("injected audit");
                };
              if (failure === "enqueue")
                tx.outbox.enqueue = () => {
                  throw Error("injected enqueue");
                };
              await tx.proposals.insert(proposalInput(d));
              if (failure === "commit")
                await tx.query(
                  "INSERT INTO proposals(id,target_document_id,submitted_document_id,submitted_revision_id,author_id,status) VALUES($1,$2,$2,$3,$4,'submitted')",
                  [randomUUID(), d.id, d.headRevisionId, actor.id],
                );
            }),
          );
          assert.deepEqual(await counts(), before);
        }
        const before = await counts();
        await assert.rejects(
          store.transaction(async (tx) => {
            const enqueue = tx.outbox.enqueue;
            tx.outbox.enqueue = (event) => {
              if (event.type === "publication.created")
                throw Error("injected publication enqueue");
              return enqueue(event);
            };
            const pr = await tx.proposals.insert(proposalInput(d));
            await tx.proposals.decide({
              id: pr.id,
              expectedVersion: "1",
              decision: "approve",
              actorId: other.id,
              decisionAt: Date.now(),
              comment: "",
              audit: audit({ actorId: other.id }),
            });
            await tx.publications.insert({
              tenantId,
              documentId: d.id,
              number: 1,
              revisionDocumentId: d.id,
              revisionId: d.headRevisionId,
              proposalId: pr.id,
              authorId: actor.id,
              approverId: other.id,
              rendererVersion: "fixture",
              audit: audit(),
            });
          }),
        );
        assert.deepEqual(await counts(), before);
        await assert.rejects(
          publish(d, 1, { audit: audit({ actorId: randomUUID() }) }),
          invalid,
        );
        assert.deepEqual(await counts(), before);
      },
    );
    await t.test(
      "least privilege normal construction; seal DML/DDL/trigger bypass denied; missing coverage readiness false",
      async () => {
        const role = `atlas_workflow_runtime_${randomUUID().replaceAll("-", "")}`;
        cleanup.push(
          () => admin.query(`DROP OWNED BY ${role}`),
          () => admin.query(`DROP ROLE ${role}`),
        );
        await admin.query(`CREATE ROLE ${role}`);
        await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
        await client.query(
          `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${role}`,
        );
        await client.query(
          `REVOKE INSERT,UPDATE,DELETE ON proposal_manifest_seals,document_manifest_seals,revision_manifest_seals,publication_manifest_seals,schema_migrations,review_approval_receipts FROM ${role}`,
        );
        await client.query(
          `GRANT EXECUTE ON FUNCTION valid_catalog_descriptor(text,text),canonical_catalog_json(jsonb),valid_catalog_metadata(jsonb) TO ${role}`,
        );
        await client.query(`SET ROLE ${role}`);
        try {
          for (const sql of [
            "DELETE FROM proposal_manifest_seals",
            "INSERT INTO proposal_manifest_seals SELECT id FROM proposals",
            "CREATE TABLE forbidden(id int)",
            "ALTER TABLE proposals DISABLE TRIGGER ALL",
          ]) {
            await assert.rejects(client.query(sql), code("42501"));
          }
          await client.query("BEGIN");
          const d = await document();
          const id = await rawProposal(client, d);
          await rawMetadata(client, id, d);
          await client.query("COMMIT");
        } finally {
          await client.query("ROLLBACK");
          await client.query("RESET ROLE");
        }
        await client.query("BEGIN");
        await client.query(
          "ALTER TABLE proposal_manifest_seals DISABLE TRIGGER ALL",
        );
        await client.query(
          "DELETE FROM proposal_manifest_seals WHERE proposal_id=$1",
          [p.id],
        );
        await client.query("COMMIT");
        assert.equal(await store.ready(), false);
        await client.query("BEGIN");
        await client.query("INSERT INTO proposal_manifest_seals VALUES($1)", [
          p.id,
        ]);
        await client.query(
          "ALTER TABLE proposal_manifest_seals ENABLE TRIGGER ALL",
        );
        await client.query("COMMIT");
        assert.equal(await store.ready(), true);
      },
    );
    await t.test(
      "indexed exact/root/keyset/link predicates have supporting PostgreSQL plans",
      async () => {
        await client.query("SET enable_seqscan=off");
        try {
          for (const [sql, values, index] of [
            [
              "SELECT actor_id FROM revisions WHERE document_id=$1 AND parent_revision_id IS NULL ORDER BY id LIMIT 2",
              [doc.id],
              "revisions_root_author",
            ],
            [
              "SELECT id FROM documents WHERE visibility='shared' AND deleted_at IS NULL AND id>$1 ORDER BY id LIMIT 10",
              ["00000000-0000-0000-0000-000000000000"],
              "documents_visibility_scan",
            ],
            [
              "SELECT id FROM publications WHERE revision_document_id=$1 AND revision_id=$2 AND document_id=$3 ORDER BY id LIMIT 10",
              [doc.id, doc.headRevisionId, doc.id],
              "publications_exact_authority",
            ],
            [
              "SELECT revision_id FROM revision_assets WHERE asset_id=$1 ORDER BY revision_id LIMIT 10",
              [randomUUID()],
              "revision_assets_owner_scan",
            ],
          ]) {
            const plan = (
              await client.query(`EXPLAIN (FORMAT JSON) ${sql}`, values)
            ).rows[0]["QUERY PLAN"];
            assert.ok(JSON.stringify(plan).includes(index), index);
          }
        } finally {
          await client.query("RESET enable_seqscan");
        }
      },
    );
    await t.test(
      "policy reads serialize policy mutation; concurrent metadata construction and unrelated writer finish under defaults",
      async () => {
        let enter, release;
        const entered = new Promise((r) => (enter = r)),
          held = new Promise((r) => (release = r));
        const reading = store.read(async (tx) => {
          await tx.readModels.folders.getWithOwnersAndGrants({
            tenantId,
            id: folder.id,
            maxMembers: 10,
          });
          enter();
          await held;
        });
        await entered;
        let mutationFinished = false;
        const mutating = store
          .transaction(
            (tx) =>
              tx.grants.add({
                folderId: folder.id,
                tenantId,
                principalType: "group",
                objectId: randomUUID(),
                role: "reader",
              }),
            { policyMutation: true },
          )
          .then(() => (mutationFinished = true));
        await new Promise((r) => setTimeout(r, 50));
        assert.equal(mutationFinished, false);
        release();
        await Promise.all([reading, mutating]);
        const d = await document();
        const start = Date.now();
        const results = await Promise.all([
          store.transaction(async (tx) => {
            const items = [];
            for (let i = 0; i < 128; i++)
              items.push(
                await tx.proposals.insert(
                  proposalInput(d, { submissionSummary: "😀".repeat(4000) }),
                ),
              );
            return items.length;
          }),
          document(),
        ]);
        assert.equal(results[0], 128);
        assert.ok(Date.now() - start < 5000);
        console.log(
          JSON.stringify({
            workflowConcurrency: {
              proposals: 128,
              elapsedMs: Date.now() - start,
              statementMs: 5000,
              lockMs: 2000,
            },
          }),
        );
      },
    );
    await t.test(
      "full logical restore preserves metadata/proposal seals through naturally allocated historical XID collision",
      async () => {
        const xid = async (c) =>
          BigInt(
            (await c.query("SELECT pg_current_xact_id()::text AS xid")).rows[0]
              .xid,
          );
        const parsed = new URL(url),
          username = decodeURIComponent(parsed.username);
        const pgDump = () =>
          docker([
            "exec",
            container,
            "pg_dump",
            "-U",
            username,
            "-d",
            db,
            "-Fc",
          ]);
        restoredName = `atlas-workflow-restore-${randomUUID()}`;
        const password = randomBytes(24).toString("hex"),
          user = "atlas_workflow_restore";
        docker([
          "run",
          "--detach",
          "--name",
          restoredName,
          "--label",
          "atlas.test=workflow-restore",
          "--publish",
          "127.0.0.1::5432",
          "--env",
          `POSTGRES_USER=${user}`,
          "--env",
          `POSTGRES_PASSWORD=${password}`,
          "--env",
          `POSTGRES_DB=${user}`,
          digest,
        ]);
        const binding = JSON.parse(
          docker([
            "inspect",
            restoredName,
            "--format",
            "{{json .NetworkSettings.Ports}}",
          ]).toString(),
        )["5432/tcp"];
        assert.equal(binding[0].HostIp, "127.0.0.1");
        const restoredUrl = `postgresql://${user}:${password}@127.0.0.1:${binding[0].HostPort}/${user}`;
        for (let i = 0; i < 100; i++) {
          try {
            restoredClient = new pg.Client({ connectionString: restoredUrl });
            await restoredClient.connect();
            break;
          } catch {
            await restoredClient?.end();
            restoredClient = null;
            await new Promise((r) => setTimeout(r, 100));
          }
        }
        assert.ok(restoredClient);
        const pgRestore = (database, dump) =>
          docker(
            [
              "exec",
              "-i",
              restoredName,
              "pg_restore",
              "-U",
              user,
              "-d",
              database,
              "--no-owner",
              "--no-privileges",
              "--exit-on-error",
            ],
            dump,
          );
        // DG-518: the restore below allocates one transaction ID per restored
        // object, so the original creation xid must lie beyond where the fresh
        // server stands after it. A fixed bump of the source's IDs was too
        // small when this suite ran alone or first (the source server then
        // stands below the restore's cost). Measure the cost: restore the
        // database as it is now into a probe database of the fresh server.
        await restoredClient.query("CREATE DATABASE atlas_workflow_probe");
        const beforeProbe = await xid(restoredClient);
        pgRestore("atlas_workflow_probe", pgDump());
        const restoreCost = (await xid(restoredClient)) - beforeProbe;
        await restoredClient.query("DROP DATABASE atlas_workflow_probe");
        // The real restore starts from here and costs about as much again
        // (the proposal below adds a few rows): aim past twice the cost.
        const target = (await xid(restoredClient)) + 2n * restoreCost + 500n;
        // Put the original creation xid beyond the fresh restore's allocations
        // by allocating source IDs, without changing any persisted creation
        // identity or disabling a source trigger.
        while ((await xid(client)) < target);
        const d = await document(),
          sealed = await submit(d);
        const historical = (
          await client.query(
            "SELECT creation_xid::text FROM proposals WHERE id=$1",
            [sealed.id],
          )
        ).rows[0].creation_xid;
        assert.ok(BigInt(historical) > target);
        pgRestore(user, pgDump());
        const runtime = createPostgresStore({
          connectionString: restoredUrl,
          ssl: false,
        });
        try {
          assert.equal(await runtime.ready(), true);
          assert.deepEqual(
            (
              await runtime.read((tx) =>
                tx.readModels.proposals.getProjectionRecord({
                  tenantId,
                  id: sealed.id,
                }),
              )
            ).displayMetadata,
            sealed.displayMetadata,
          );
        } finally {
          await runtime.close();
        }
        let current = BigInt(
          (
            await restoredClient.query(
              "SELECT pg_current_xact_id()::text AS xid",
            )
          ).rows[0].xid,
        );
        assert.ok(current < BigInt(historical));
        while (current < BigInt(historical) - 1n)
          current = BigInt(
            (
              await restoredClient.query(
                "SELECT pg_current_xact_id()::text AS xid",
              )
            ).rows[0].xid,
          );
        await restoredClient.query("BEGIN");
        assert.equal(
          (
            await restoredClient.query(
              "SELECT pg_current_xact_id()::text AS xid",
            )
          ).rows[0].xid,
          historical,
        );
        await assert.rejects(
          rawMetadata(restoredClient, sealed.id, d),
          code("23514"),
        );
        await restoredClient.query("ROLLBACK");
        assert.equal(
          (
            await restoredClient.query(
              "SELECT count(*)::int AS n FROM proposals p LEFT JOIN proposal_manifest_seals s ON s.proposal_id=p.id WHERE s.proposal_id IS NULL",
            )
          ).rows[0].n,
          0,
        );
        console.log(
          JSON.stringify({
            workflowRestore: {
              historicalXid: historical,
              collisionConfirmed: true,
              completeProposalSeals: true,
            },
          }),
        );
      },
    );
  } catch (e) {
    failure = e;
  }
  const steps = [
    () => store?.close(),
    () => client?.end(),
    () => restoredClient?.end(),
    () => restoredName && docker(["rm", "--force", "--volumes", restoredName]),
    () => directory && rm(directory, { recursive: true, force: true }),
    () => db && admin.query(`DROP DATABASE ${db} WITH (FORCE)`),
    ...cleanup,
    () => admin.end(),
  ];
  const errors = [];
  for (const step of steps)
    try {
      await step();
    } catch (e) {
      errors.push(e);
    }
  if (failure || errors.length)
    throw new AggregateError(
      [...(failure ? [failure] : []), ...errors],
      "Workflow fixture or cleanup failed",
    );
});
