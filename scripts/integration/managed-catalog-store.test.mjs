import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import {
  evaluatePolicy,
  provePublicationAudience,
} from "../../server/managed/policy.mjs";
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(
    process.env.ATLAS_DB_TEST_CONTAINER ?? "",
  ) ||
  !process.env.ATLAS_DB_TEST_URL?.includes("@127.0.0.1:")
)
  throw new Error("Run only via scripts/test-managed-db.mjs");
const invalid = (error) => error.code === "invalid-input";
const artifact = `sha256:${"a".repeat(64)}`;
const desc = (role, vendor) => ({ format: "atlas-catalog-v1", role, vendor });
const admin = new pg.Client({
  connectionString: process.env.ATLAS_DB_TEST_URL,
});
let store, db, directory, role;
let actor, reader, folder, catalogFolder;
const audit = () => ({
  actorId: actor.id,
  action: "catalog.fixture",
  requestId: randomUUID(),
});
const revision = (text = "name: fixture\n", extra = {}) => ({
  sourceBytes: Buffer.from(text),
  actorId: actor.id,
  schemaVersion: "1",
  rendererVersion: "fixture",
  valid: true,
  ...extra,
});
const create = (extra = {}) =>
  store.transaction((tx) =>
    tx.documents.create({
      folderId: folder.id,
      ownerId: actor.id,
      title: "Fixture",
      kind: "diagram",
      visibility: "shared",
      revision: revision(),
      audit: audit(),
      ...extra,
    }),
  );
async function publish(target, source = target, number = 1) {
  return store.transaction(async (tx) => {
    const r = await tx.revisions.get(source.headRevisionId);
    const q = await tx.proposals.insert({
      tenantId: actor.tenantId,
      submittedTitle: source.title,
      submittedKind: source.kind,
      submissionSummary: "",
      targetDocumentId: target.id,
      submittedDocumentId: source.id,
      submittedRevisionId: r.id,
      expectedPublicationId: r.reviewBasePublicationId,
      authorId: actor.id,
      audit: audit(),
    });
    await tx.query(
      "UPDATE proposals SET status='approved',decision_actor_id=$2,decision_at=clock_timestamp(),decision_comment='',version=version+1 WHERE id=$1",
      [q.id, reader.id],
    );
    await tx.audit.append({
      ...audit(),
      resourceId: q.id,
      resourceVersion: "2",
    });
    return tx.publications.insert({
      tenantId: actor.tenantId,
      documentId: target.id,
      number,
      revisionDocumentId: source.id,
      revisionId: r.id,
      proposalId: q.id,
      authorId: actor.id,
      approverId: reader.id,
      rendererVersion: "fixture",
      audit: audit(),
    });
  });
}
async function append(doc, extra = {}) {
  return store.transaction((tx) =>
    tx.documents.append({
      documentId: doc.id,
      expectedVersion: doc.version,
      expectedHeadRevisionId: doc.headRevisionId,
      revision: revision("name: newer\n", extra),
      audit: audit(),
    }),
  );
}
const origin = (target, pub) => ({
  sourceDocumentId: target.id,
  sourcePublicationId: pub.id,
  sourceRevisionId: pub.revisionId,
});
const source = (doc, rev, descriptor, pub = null) => ({
  role: descriptor.role,
  vendor: descriptor.vendor,
  documentId: doc.id,
  revisionId: rev.id,
  contentHash: rev.contentHash,
  authority: pub
    ? {
        type: "publication",
        publicationId: pub.id,
        targetDocumentId: pub.documentId,
      }
    : { type: "direct" },
});
const snapshot = (name, sources) => ({
  reference: `catalog/${name}`,
  requestedReferences: [`catalog/${name}`],
  catalogEntry: { name, kind: "service", label: "Zürich 東京 😀" },
  metadataHash: `sha256:${hashMetadata({ name, kind: "service", label: "Zürich 東京 😀" })}`,
  adapterVersion: "atlas-catalog-v1",
  iconIndexHash: artifact,
  provenance: sources.length ? "managed-catalog" : "builtin",
  sources,
});
const manifest = (slots, catalogSnapshots) => ({
  version: 2,
  registrationSnapshot: {
    version: 1,
    complete: true,
    generation: "fixture-generation",
    slots: slots.map(([descriptor, documentId]) => ({
      descriptor,
      documentId,
    })),
  },
  catalogSnapshots,
});
async function sequential(values, load) {
  const result = [];
  for (const v of values) result.push(await load(v));
  return result;
}
async function facts() {
  return store.read(async (tx) => {
    // The fixture folder, and the Catalog root for the registered catalog
    // entries (migration 022, DG-129; DG-299: its own area).
    const folderIds = [folder.id, catalogFolder.id];
    const records = await tx.query(
      "SELECT id FROM documents WHERE folder_id=ANY($1::uuid[])",
      [folderIds],
    );
    const docs = await sequential(records.rows, (v) => tx.documents.get(v.id));
    const revisions = await sequential(
      (
        await tx.query(
          "SELECT r.id FROM revisions r JOIN documents d ON d.id=r.document_id WHERE d.folder_id=ANY($1::uuid[])",
          [folderIds],
        )
      ).rows,
      (v) => tx.revisions.get(v.id),
    );
    const publications = await sequential(
      (
        await tx.query(
          "SELECT p.id FROM publications p JOIN documents d ON d.id=p.document_id WHERE d.folder_id=ANY($1::uuid[])",
          [folderIds],
        )
      ).rows,
      (v) => tx.publications.get(v.id),
    );
    const proposals = await sequential(
      (
        await tx.query(
          "SELECT p.id FROM proposals p JOIN documents d ON d.id=p.target_document_id WHERE d.folder_id=ANY($1::uuid[])",
          [folderIds],
        )
      ).rows,
      (v) => tx.proposals.get(v.id),
    );
    const tenantId = actor.tenantId,
      now = 1000;
    const subject = (s) => ({
      ...s,
      eligible: true,
      complete: true,
      groupIds: [],
      sessionVersion: "1",
      identityVersion: "1",
      verifiedAt: 0,
      expiresAt: 2000,
    });
    const maps = {
      subjects: Object.fromEntries(
        [actor, reader].map((s) => [s.id, subject(s)]),
      ),
      folders: Object.fromEntries(
        [folder, catalogFolder].map((f) => [f.id, { ...f, tenantId }]),
      ),
      // DG-299: the Catalog root is a restricted root with its own grants,
      // the same as the fixture folder's.
      grants: Object.fromEntries(
        [folder, catalogFolder].map((f) => [
          f.id,
          [actor, reader].map((s) => ({
            principal: { tenantId, type: "user", objectId: s.objectId },
            role: s.id === actor.id ? "folder-owner" : "reader",
          })),
        ]),
      ),
      documents: Object.fromEntries(
        docs.map((d) => [d.id, { ...d, tenantId, authorId: actor.id }]),
      ),
      revisions: Object.fromEntries(
        revisions.map((r) => [
          r.id,
          {
            ...r,
            tenantId,
            byteLength: r.sourceBytes.length,
            closureComplete: true,
            registrationSnapshot: r.manifest.registrationSnapshot,
          },
        ]),
      ),
      publications: Object.fromEntries(
        publications.map((p) => [p.id, { ...p, tenantId }]),
      ),
      proposals: Object.fromEntries(
        proposals.map((p) => [p.id, { ...p, tenantId }]),
      ),
      assets: {},
    };
    return {
      tenantId,
      policyVersion: tx.policyEpoch,
      limits: {
        maxFolderDepth: 20,
        maxClosureDepth: 20,
        maxClosureNodes: 1000,
        maxClosureBytes: 1000000,
      },
      complete: Object.fromEntries(Object.keys(maps).map((k) => [k, true])),
      ...maps,
      now,
    };
  });
}
async function cleanupOwned(steps, originalError = null) {
  const failures = originalError ? [originalError] : [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length)
    throw new AggregateError(
      failures,
      "Catalog fixture or owned cleanup failed",
    );
}
test("real PostgreSQL catalog manifests and exact publication authority", async (t) => {
  let primaryFailure;
  try {
    await admin.connect();
    db = `atlas_catalog_${randomUUID().replaceAll("-", "")}`;
    const url = new URL(process.env.ATLAS_DB_TEST_URL);
    url.pathname = `/${db}`;
    await admin.query(`CREATE DATABASE ${db}`);
    directory = await mkdtemp(join(tmpdir(), "atlas-catalog-migrations-"));
    const checksums = [];
    const historical = [
      "001-foundation.sql",
      "002-permanent-manifest-seals.sql",
    ];
    for (const filename of historical) {
      const sql = await readFile(
        new URL(`../../server/managed/migrations/${filename}`, import.meta.url),
        "utf8",
      );
      await writeFile(join(directory, filename), sql);
      checksums.push(createHash("sha256").update(sql).digest("hex"));
    }
    await t.test(
      "001+002 upgrade, unchanged checksums, fresh003 and idempotent rerun",
      async () => {
        assert.deepEqual(
          await migrateManaged({
            connectionString: url.href,
            ssl: false,
            directory,
          }),
          prefixMigration(historical),
        );
        const legacyClient = new pg.Client({ connectionString: url.href });
        await legacyClient.connect();
        const legacy = Object.fromEntries(
          ["subject", "folder", "document", "revision"].map((k) => [
            k,
            randomUUID(),
          ]),
        );
        const legacyBytes = Buffer.from(
          "# old catalog bytes\r\nlegacy: {kind: service}  \r\n",
        );
        const legacyHash = `sha256:${createHash("sha256").update(legacyBytes).digest("hex")}`;
        try {
          await legacyClient.query("BEGIN");
          await legacyClient.query(
            "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,'Legacy')",
            [legacy.subject, randomUUID(), randomUUID()],
          );
          await legacyClient.query(
            "INSERT INTO folders(id,name,access_mode,policy_revision) VALUES($1,'Legacy','restricted',$2)",
            [legacy.folder, randomUUID()],
          );
          await legacyClient.query("INSERT INTO folder_owners VALUES($1,$2)", [
            legacy.folder,
            legacy.subject,
          ]);
          await legacyClient.query(
            "INSERT INTO documents(id,folder_id,owner_id,title,kind,visibility,head_revision_id) VALUES($1,$2,$3,'Legacy','catalog-entry','private',$4)",
            [legacy.document, legacy.folder, legacy.subject, legacy.revision],
          );
          await legacyClient.query(
            "INSERT INTO revisions(id,document_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,review_target_id) VALUES($1,$2,$3,$4,$5,'1','legacy',false,'[]',$2)",
            [
              legacy.revision,
              legacy.document,
              legacy.subject,
              legacyBytes,
              legacyHash,
            ],
          );
          await legacyClient.query(
            "INSERT INTO revision_dependencies VALUES($1,'catalog/legacy','catalog',$2,$1,$3,'catalog-metadata')",
            [legacy.revision, legacy.document, artifact],
          );
          await legacyClient.query(
            "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id) VALUES($1,$2,'legacy.fixture',$3,1,$4)",
            [randomUUID(), legacy.subject, legacy.document, randomUUID()],
          );
          await legacyClient.query("COMMIT");
        } finally {
          await legacyClient.end();
        }
        assert.deepEqual(
          await migrateManaged({ connectionString: url.href, ssl: false }),
          migratedFrom(2),
        );
        assert.deepEqual(
          await migrateManaged({ connectionString: url.href, ssl: false }),
          NO_MIGRATION,
        );
        const c = new pg.Client({ connectionString: url.href });
        await c.connect();
        try {
          const retained = (
            await c.query(
              "SELECT source_bytes,content_hash FROM revisions WHERE id=$1",
              [legacy.revision],
            )
          ).rows[0];
          assert.deepEqual(retained.source_bytes, legacyBytes);
          assert.equal(retained.content_hash, legacyHash);
          const retainedPin = (
            await c.query(
              "SELECT content_hash,source_publication_id,source_target_document_id FROM revision_dependencies WHERE revision_id=$1",
              [legacy.revision],
            )
          ).rows[0];
          assert.deepEqual(retainedPin, {
            content_hash: artifact,
            source_publication_id: null,
            source_target_document_id: null,
          });
          assert.equal(
            (
              await c.query(
                "SELECT count(*)::int AS n FROM catalog_source_descriptors WHERE document_id=$1",
                [legacy.document],
              )
            ).rows[0].n,
            0,
          );
          assert.deepEqual(
            (
              await c.query(
                "SELECT checksum FROM schema_migrations WHERE version<3 ORDER BY version",
              )
            ).rows.map((v) => v.checksum),
            checksums,
          );
        } finally {
          await c.end();
        }
        // A separate empty database proves the complete fresh installation.
        const fresh = `atlas_catalog_fresh_${randomUUID().replaceAll("-", "")}`;
        await admin.query(`CREATE DATABASE ${fresh}`);
        const freshUrl = new URL(url);
        freshUrl.pathname = `/${fresh}`;
        try {
          assert.deepEqual(
            await migrateManaged({
              connectionString: freshUrl.href,
              ssl: false,
            }),
            FRESH_MIGRATION,
          );
        } finally {
          await admin.query(`DROP DATABASE ${fresh} WITH (FORCE)`);
        }
      },
    );
    store = createPostgresStore({ connectionString: url.href, ssl: false });
    assert.equal(await store.ready(), true);
    const tenantId = randomUUID();
    actor = await store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId,
        objectId: randomUUID(),
        displayName: "Author",
      }),
    );
    reader = await store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId,
        objectId: randomUUID(),
        displayName: "Distinct reader",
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
          name: "Synthetic catalog",
          ownerIds: [actor.id],
        }),
      { policyMutation: true },
    );
    // A registered catalog entry lives in the Catalog area (migration 022,
    // DG-129; DG-299: the Catalog root or any folder below it); the root
    // grants what `folder` grants.
    catalogFolder = await store.transaction(
      async (tx) => {
        const user = (s, role) => ({
          id: randomUUID(),
          role,
          principal: {
            tenantId: actor.tenantId,
            type: "user",
            objectId: s.objectId,
          },
        });
        const root = (
          await tx.folders.createCatalogRoot({
            ownerId: actor.id,
            grants: [user(actor, "folder-owner"), user(reader, "reader")],
            tenantId: actor.tenantId,
            audit: {
              actorId: actor.id,
              action: "fixture.folder",
              requestId: randomUUID(),
            },
          })
        ).value;
        return tx.folders.get(root.id);
      },
      { policyMutation: true },
    );
    const vendor = desc("vendor", "aws"),
      hierarchy = desc("hierarchy", null);
    let target,
      base,
      privateSource,
      sourcePub,
      component,
      componentBase,
      privateComponent,
      componentPub,
      hierarchyDoc,
      consumer;
    await t.test(
      "catalog descriptor required, valid, immutable, kind-specific and retained by derivatives",
      async () => {
        for (const value of [
          null,
          { ...vendor, vendor: null },
          desc("vendor", "lucide"),
          desc("hierarchy", "aws"),
          desc("vendor", "AWS"),
        ])
          await assert.rejects(
            create({ kind: "catalog-entry", catalogSource: value }),
            invalid,
          );
        await assert.rejects(create({ catalogSource: vendor }), invalid);
        target = await create({
          folderId: catalogFolder.id,
          kind: "catalog-entry",
          catalogSource: vendor,
        });
        base = await publish(target);
        await assert.rejects(
          create({
            kind: "catalog-entry",
            catalogSource: desc("parts", "aws"),
            visibility: "private",
            origin: origin(target, base),
          }),
          invalid,
        );
        privateSource = await create({
          kind: "catalog-entry",
          catalogSource: vendor,
          visibility: "private",
          origin: origin(target, base),
          revision: revision(
            "# private submitted\r\nlambda: {kind: service}  \r\n",
          ),
        });
        assert.deepEqual(
          (await store.read((tx) => tx.documents.get(privateSource.id)))
            .catalogSource,
          vendor,
        );
        for (const sql of [
          "UPDATE catalog_source_descriptors SET vendor='azure' WHERE document_id=$1",
          "DELETE FROM catalog_source_descriptors WHERE document_id=$1",
        ])
          await assert.rejects(
            store.transaction((tx) => tx.query(sql, [target.id])),
            invalid,
          );
        await assert.rejects(
          store.transaction((tx) =>
            tx.catalogs.attachDescriptor(target.id, vendor),
          ),
          invalid,
        );
        sourcePub = await publish(target, privateSource, 2);
        hierarchyDoc = await create({
          folderId: catalogFolder.id,
          kind: "catalog-entry",
          catalogSource: hierarchy,
          revision: revision("version: 1\nfolders: {}\nentries: {}\n"),
        });
        await publish(hierarchyDoc);
      },
    );
    await t.test(
      "explicit registration needs exclusive epoch, audit and unique exact shared namespace",
      async () => {
        await assert.rejects(
          store.transaction((tx) =>
            tx.catalogs.register({
              documentId: target.id,
              descriptor: vendor,
              audit: audit(),
            }),
          ),
          (e) => e.code === "policy-lock-required",
        );
        const epoch = await store.read((tx) => tx.policyEpoch);
        const vendorAudit = audit(),
          hierarchyAudit = audit();
        await store.transaction(
          async (tx) => {
            await tx.catalogs.register({
              documentId: target.id,
              descriptor: vendor,
              audit: vendorAudit,
            });
            await tx.catalogs.register({
              documentId: hierarchyDoc.id,
              descriptor: hierarchy,
              audit: hierarchyAudit,
            });
          },
          { policyMutation: true },
        );
        assert.equal(
          await store.read((tx) => tx.policyEpoch),
          (BigInt(epoch) + 1n).toString(),
        );
        const registrationEvents = await store.read((tx) =>
          tx.query(
            "SELECT type,resource_id FROM event_outbox WHERE request_id=ANY($1::text[]) ORDER BY sequence",
            [[vendorAudit.requestId, hierarchyAudit.requestId]],
          ),
        );
        assert.deepEqual(registrationEvents.rows, [
          { type: "document.changed", resource_id: target.id },
          { type: "document.changed", resource_id: hierarchyDoc.id },
        ]);
        assert.equal(
          (
            await store.read((tx) =>
              tx.query(
                "SELECT count(*)::int AS n FROM audit WHERE request_id=ANY($1::text[])",
                [[vendorAudit.requestId, hierarchyAudit.requestId]],
              ),
            )
          ).rows[0].n,
          2,
        );
        const failed = await create({
          folderId: catalogFolder.id,
          kind: "catalog-entry",
          catalogSource: desc("parts", "aws"),
        });
        const failedAudit = { ...audit(), actorId: randomUUID() };
        const beforeFailure = await store.read((tx) =>
          tx.query(
            "SELECT (SELECT epoch FROM policy_state) AS epoch,(SELECT sequence FROM event_clock) AS sequence",
          ),
        );
        await assert.rejects(
          store.transaction(
            (tx) =>
              tx.catalogs.register({
                documentId: failed.id,
                descriptor: desc("parts", "aws"),
                audit: failedAudit,
              }),
            { policyMutation: true },
          ),
          invalid,
        );
        assert.deepEqual(
          (
            await store.read((tx) =>
              tx.query(
                "SELECT (SELECT epoch FROM policy_state) AS epoch,(SELECT sequence FROM event_clock) AS sequence",
              ),
            )
          ).rows,
          beforeFailure.rows,
        );
        assert.equal(
          (
            await store.read((tx) =>
              tx.query(
                "SELECT count(*)::int AS n FROM catalog_registrations WHERE document_id=$1",
                [failed.id],
              ),
            )
          ).rows[0].n,
          0,
        );
        for (const table of ["audit", "event_outbox"])
          assert.equal(
            (
              await store.read((tx) =>
                tx.query(
                  `SELECT count(*)::int AS n FROM ${table} WHERE request_id=$1`,
                  [failedAudit.requestId],
                ),
              )
            ).rows[0].n,
            0,
          );
        await assert.rejects(
          store.transaction(
            (tx) =>
              tx.catalogs.register({
                documentId: privateSource.id,
                descriptor: vendor,
                audit: audit(),
              }),
            { policyMutation: true },
          ),
          invalid,
        );
        const duplicate = await create({
          folderId: catalogFolder.id,
          kind: "catalog-entry",
          catalogSource: vendor,
        });
        await assert.rejects(
          store.transaction(
            (tx) =>
              tx.catalogs.register({
                documentId: duplicate.id,
                descriptor: vendor,
                audit: audit(),
              }),
            { policyMutation: true },
          ),
          (e) => e.code === "conflict",
        );
      },
    );
    component = await create({ kind: "component" });
    componentBase = await publish(component);
    privateComponent = await create({
      kind: "component",
      visibility: "private",
      origin: origin(component, componentBase),
    });
    componentPub = await publish(component, privateComponent, 2);
    const raw = await store.read((tx) =>
      tx.revisions.get(privateSource.headRevisionId),
    );
    const hrev = await store.read((tx) =>
      tx.revisions.get(hierarchyDoc.headRevisionId),
    );
    const sources = [
      source(privateSource, raw, vendor, sourcePub),
      source(hierarchyDoc, hrev, hierarchy),
    ];
    const complete = manifest(
      [
        [vendor, target.id],
        [hierarchy, hierarchyDoc.id],
      ],
      [snapshot("aws/lambda", sources), snapshot("aws/second", sources)],
    );
    const diagramPin = {
      reference: "workspace/component",
      kind: "diagram",
      documentId: privateComponent.id,
      revisionId: privateComponent.headRevisionId,
      contentHash: (
        await store.read((tx) =>
          tx.revisions.get(privateComponent.headRevisionId),
        )
      ).contentHash,
      authority: {
        type: "publication",
        publicationId: componentPub.id,
        targetDocumentId: component.id,
      },
    };
    await t.test(
      "complete multi-entry/source snapshots and diagram scopes survive publication and append verbatim",
      async () => {
        consumer = await create({
          revision: revision("name: consumer\n", {
            manifest: complete,
            dependencies: [diagramPin],
          }),
        });
        const pub = await publish(consumer);
        assert.deepEqual(pub.manifest, complete);
        assert.deepEqual(
          (await store.read((tx) => tx.revisions.get(consumer.headRevisionId)))
            .manifest,
          complete,
        );
        consumer = await append(consumer, {
          manifest: pub.manifest,
          dependencies: pub.dependencies,
        });
        assert.deepEqual(
          (await store.read((tx) => tx.revisions.get(consumer.headRevisionId)))
            .manifest,
          complete,
        );
      },
    );
    await t.test(
      "canonical metadata, exact source bytes, descriptors, targets and forged publication tuples reject",
      async () => {
        const mutations = [
          (m) => (m.catalogSnapshots[0].metadataHash = artifact),
          (m) => (m.catalogSnapshots[0].sources[0].contentHash = artifact),
          (m) =>
            (m.catalogSnapshots[0].sources[0].authority.targetDocumentId =
              hierarchyDoc.id),
          (m) =>
            (m.catalogSnapshots[0].sources[0].authority.publicationId =
              base.id),
          (m) =>
            (m.catalogSnapshots[0].sources[0].authority = {
              type: "direct",
              publicationId: sourcePub.id,
            }),
          (m) => (m.catalogSnapshots[0].sources[0].role = "parts"),
          (m) => (m.catalogSnapshots[0].sources = []),
          (m) =>
            (m.registrationSnapshot.slots[0].documentId = privateSource.id),
        ];
        for (const mutate of mutations) {
          const m = structuredClone(complete);
          mutate(m);
          await assert.rejects(
            create({ revision: revision("name: bad\n", { manifest: m }) }),
            invalid,
          );
        }
        for (const authority of [
          {
            type: "publication",
            publicationId: componentBase.id,
            targetDocumentId: component.id,
          },
          {
            type: "publication",
            publicationId: componentPub.id,
            targetDocumentId: target.id,
          },
          { type: "publication", publicationId: componentPub.id },
        ])
          await assert.rejects(
            create({
              revision: revision("name: bad\n", {
                dependencies: [{ ...diagramPin, authority }],
              }),
            }),
            invalid,
          );
      },
    );
    await t.test(
      "raw SQL cannot bypass canonical metadata, exact hashes, partial authority or contributing-source closure",
      async () => {
        for (const change of ["'sha256:'||repeat('b',64)", "metadata_hash"]) {
          await assert.rejects(
            store.transaction(async (tx) => {
              const fresh = await tx.documents.create({
                folderId: folder.id,
                ownerId: actor.id,
                title: "Raw guard",
                kind: "diagram",
                visibility: "shared",
                revision: revision(),
                audit: audit(),
              });
              await tx.query(
                "INSERT INTO revision_catalog_manifests SELECT $1,version,registration_snapshot FROM revision_catalog_manifests WHERE revision_id=$2",
                [fresh.headRevisionId, consumer.headRevisionId],
              );
              await tx.query(
                `INSERT INTO revision_catalog_snapshots SELECT $1,reference,position,requested_references,catalog_entry,' '||canonical_metadata,${change},adapter_version,icon_index_hash,provenance FROM revision_catalog_snapshots WHERE revision_id=$2`,
                [fresh.headRevisionId, consumer.headRevisionId],
              );
            }),
            invalid,
          );
        }
        for (const mutation of [
          "'sha256:'||repeat('b',64),source_publication_id,source_target_document_id",
          "content_hash,NULL,source_target_document_id",
        ]) {
          await assert.rejects(
            store.transaction(async (tx) => {
              const fresh = await tx.documents.create({
                folderId: folder.id,
                ownerId: actor.id,
                title: "Raw guard",
                kind: "diagram",
                visibility: "shared",
                revision: revision(),
                audit: audit(),
              });
              await tx.query(
                "INSERT INTO revision_catalog_manifests SELECT $1,version,registration_snapshot FROM revision_catalog_manifests WHERE revision_id=$2",
                [fresh.headRevisionId, consumer.headRevisionId],
              );
              await tx.query(
                "INSERT INTO revision_catalog_snapshots SELECT $1,reference,position,requested_references,catalog_entry,canonical_metadata,metadata_hash,adapter_version,icon_index_hash,provenance FROM revision_catalog_snapshots WHERE revision_id=$2",
                [fresh.headRevisionId, consumer.headRevisionId],
              );
              await tx.query(
                `INSERT INTO revision_catalog_sources SELECT $1,reference,position,role,vendor,document_id,source_revision_id,${mutation} FROM revision_catalog_sources WHERE revision_id=$2 AND role='vendor'`,
                [fresh.headRevisionId, consumer.headRevisionId],
              );
            }),
            invalid,
          );
        }
        await assert.rejects(
          store.transaction(async (tx) => {
            const fresh = await tx.documents.create({
              folderId: folder.id,
              ownerId: actor.id,
              title: "Raw incomplete",
              kind: "diagram",
              visibility: "shared",
              revision: revision(),
              audit: audit(),
            });
            await tx.query(
              "INSERT INTO revision_catalog_manifests SELECT $1,version,registration_snapshot FROM revision_catalog_manifests WHERE revision_id=$2",
              [fresh.headRevisionId, consumer.headRevisionId],
            );
            await tx.query(
              "INSERT INTO revision_catalog_snapshots SELECT $1,reference,position,requested_references,catalog_entry,canonical_metadata,metadata_hash,adapter_version,icon_index_hash,provenance FROM revision_catalog_snapshots WHERE revision_id=$2",
              [fresh.headRevisionId, consumer.headRevisionId],
            );
            await tx.query(
              "INSERT INTO revision_catalog_sources SELECT $1,reference,position,role,vendor,document_id,source_revision_id,content_hash,source_publication_id,source_target_document_id FROM revision_catalog_sources WHERE revision_id=$2 AND role='vendor'",
              [fresh.headRevisionId, consumer.headRevisionId],
            );
          }),
          invalid,
        );
        await assert.rejects(
          create({
            revision: revision("name: numeric\n", {
              manifest: {
                ...complete,
                catalogSnapshots: complete.catalogSnapshots.map((s) => ({
                  ...s,
                  catalogEntry: { ...s.catalogEntry, arbitrary: 1.0 },
                })),
              },
            }),
          }),
          invalid,
        );
      },
    );
    await t.test(
      "targeted early manifest validation cannot skip final source validation or permanent closure",
      async () => {
        const c = new pg.Client({ connectionString: url.href });
        await c.connect();
        try {
          for (const completeSources of [false, true]) {
            const documentId = randomUUID(),
              revisionId = randomUUID();
            await c.query("BEGIN");
            await c.query(
              "INSERT INTO documents(id,folder_id,owner_id,title,kind,visibility,head_revision_id) VALUES($1,$2,$3,'Early constraint','diagram','shared',$4)",
              [documentId, folder.id, actor.id, revisionId],
            );
            await c.query(
              "INSERT INTO revisions(id,document_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,review_target_id) SELECT $1,$2,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,$2 FROM revisions WHERE id=$3",
              [revisionId, documentId, consumer.headRevisionId],
            );
            await c.query(
              "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id) VALUES($1,$2,'early.fixture',$3,1,$4)",
              [randomUUID(), actor.id, documentId, randomUUID()],
            );
            await c.query(
              "INSERT INTO revision_catalog_manifests SELECT $1,version,registration_snapshot FROM revision_catalog_manifests WHERE revision_id=$2",
              [revisionId, consumer.headRevisionId],
            );
            await c.query(
              "SET CONSTRAINTS complete_catalog_manifest IMMEDIATE",
            );
            assert.equal(
              (
                await c.query(
                  "SELECT count(*)::int AS n FROM revision_manifest_seals WHERE revision_id=$1",
                  [revisionId],
                )
              ).rows[0].n,
              0,
            );
            await c.query(
              "INSERT INTO revision_catalog_snapshots SELECT $1,reference,position,requested_references,catalog_entry,canonical_metadata,metadata_hash,adapter_version,icon_index_hash,provenance FROM revision_catalog_snapshots WHERE revision_id=$2",
              [revisionId, consumer.headRevisionId],
            );
            await c.query(
              "INSERT INTO revision_catalog_sources SELECT $1,reference,position,role,vendor,document_id,source_revision_id,content_hash,source_publication_id,source_target_document_id FROM revision_catalog_sources WHERE revision_id=$2 AND ($3 OR role='vendor')",
              [revisionId, consumer.headRevisionId, completeSources],
            );
            if (completeSources) {
              await c.query("COMMIT");
              assert.equal(
                (
                  await c.query(
                    "SELECT count(*)::int AS n FROM revision_manifest_seals WHERE revision_id=$1",
                    [revisionId],
                  )
                ).rows[0].n,
                1,
              );
            } else {
              await assert.rejects(
                c.query("COMMIT"),
                (error) => error.code === "23514",
              );
              await c.query("ROLLBACK");
              assert.equal(
                (
                  await c.query(
                    "SELECT count(*)::int AS n FROM documents WHERE id=$1",
                    [documentId],
                  )
                ).rows[0].n,
                0,
              );
            }
          }
        } finally {
          await c.end();
        }
      },
    );
    await t.test(
      "supported 512 and 1024 snapshot commits scale linearly and both unrelated writers commit under default timeouts",
      async () => {
        const timings = [];
        for (const count of [512, 1024]) {
          const builtin = manifest(
            [
              [desc("vendor", "azure"), null],
              [desc("parts", "azure"), null],
              [hierarchy, null],
            ],
            Array.from({ length: count }, (_, index) =>
              snapshot(`azure/perf-${index}`, []),
            ),
          );
          let ready, callbackEnd;
          const callbackReady = new Promise((resolve) => {
            ready = resolve;
          });
          const start = performance.now();
          const catalogWrite = store.transaction(async (tx) => {
            const value = await tx.documents.create({
              folderId: folder.id,
              ownerId: actor.id,
              title: "Large supported manifest",
              kind: "diagram",
              visibility: "shared",
              revision: revision("name: large\n", { manifest: builtin }),
              audit: audit(),
            });
            callbackEnd = performance.now();
            ready();
            return value;
          });
          const unrelatedWrite = (async () => {
            await callbackReady;
            const writerStart = performance.now();
            const value = await create({ title: "Unrelated ordinary writer" });
            return { value, writerMs: performance.now() - writerStart };
          })();
          const catalog = await catalogWrite;
          const commitMs = performance.now() - callbackEnd;
          const unrelated = await unrelatedWrite;
          assert.ok(catalog.id && unrelated.value.id);
          timings.push({
            count,
            constructionMs: Math.round(callbackEnd - start),
            commitMs: Math.round(commitMs),
            unrelatedWriterMs: Math.round(unrelated.writerMs),
          });
        }
        assert.ok(
          timings[1].commitMs < timings[0].commitMs * 3 + 100,
          JSON.stringify(timings),
        );
        console.log(
          JSON.stringify({
            catalogCommitCostEvidence: { ordinaryTimeouts: true, timings },
          }),
        );
      },
    );
    await t.test(
      "after SET CONSTRAINTS ALL IMMEDIATE the catalog pins are final and a later save of the same document is refused",
      async () => {
        // 062 recomputes a document's catalog pins once per transaction. That is safe
        // when deferred events fire early (checkDeferredConstraints, the dry run's last
        // step): the pins are already the final ones, and no save of the same document
        // can follow. In immediate mode the document's audit check (migration 001) runs
        // at the save's head update itself, before the save writes its audit row.
        const builtin = (name) =>
          manifest(
            [
              [desc("vendor", "azure"), null],
              [desc("parts", "azure"), null],
              [hierarchy, null],
            ],
            [snapshot(name, [])],
          );
        let created, early;
        const refused = await store
          .transaction(async (tx) => {
            created = await tx.documents.create({
              folderId: folder.id,
              ownerId: actor.id,
              title: "Pins after immediate constraints",
              kind: "diagram",
              visibility: "shared",
              revision: revision("name: first\n", {
                manifest: builtin("azure/immediate-first"),
              }),
              audit: audit(),
            });
            await tx.checkDeferredConstraints();
            early = (
              await tx.query(
                "SELECT role, reference, revision_id FROM catalog_reference_edges WHERE source_document_id=$1",
                [created.id],
              )
            ).rows;
            await tx.documents.append({
              documentId: created.id,
              expectedVersion: created.version,
              expectedHeadRevisionId: created.headRevisionId,
              revision: revision("name: second\n"),
              audit: audit(),
            });
          })
          .then(
            () => null,
            (error) => error,
          );
        assert.deepEqual(early, [
          {
            role: "head",
            reference: "catalog/azure/immediate-first",
            revision_id: created.headRevisionId,
          },
        ]);
        assert.equal(refused?.code, "invalid-input");
        assert.equal(
          refused.cause?.message,
          "document audit required in transaction",
        );
        assert.equal(
          (
            await store.read((tx) =>
              tx.query("SELECT 1 FROM documents WHERE id=$1", [created.id]),
            )
          ).rowCount,
          0,
        );
      },
    );
    await t.test(
      "late catalog child insert/update/delete and manifest reopening forbidden",
      async () => {
        for (const table of [
          "revision_catalog_manifests",
          "revision_catalog_snapshots",
          "revision_catalog_sources",
        ]) {
          await assert.rejects(
            store.transaction((tx) =>
              tx.query(
                `INSERT INTO ${table} SELECT * FROM ${table} WHERE revision_id=$1`,
                [consumer.headRevisionId],
              ),
            ),
            invalid,
          );
          await assert.rejects(
            store.transaction((tx) =>
              tx.query(`DELETE FROM ${table} WHERE revision_id=$1`, [
                consumer.headRevisionId,
              ]),
            ),
            invalid,
          );
          await assert.rejects(
            store.transaction((tx) =>
              tx.query(
                `UPDATE ${table} SET revision_id=revision_id WHERE revision_id=$1`,
                [consumer.headRevisionId],
              ),
            ),
            invalid,
          );
        }
        await assert.rejects(
          store.transaction((tx) =>
            tx.query(
              "DELETE FROM revision_manifest_seals WHERE revision_id=$1",
              [consumer.headRevisionId],
            ),
          ),
          invalid,
        );
      },
    );
    await t.test(
      "actual PG facts permit distinct reader at exact private source scope, deny adjacent history and every source revocation",
      async () => {
        const before = privateSource.headRevisionId;
        privateSource = await append(privateSource);
        const f = await facts(),
          who = f.subjects[reader.id];
        const run = (id, revisionId, operation = {}) =>
          evaluatePolicy({
            actor: who,
            action: "reference.read",
            resource: { kind: "document", id, revisionId },
            operation,
            facts: f,
            now: f.now,
          });
        assert.equal(run(consumer.id, consumer.headRevisionId).allowed, false); // reader sees published snapshot only
        const pub = (
          await store.read((tx) =>
            tx.query("SELECT id FROM publications WHERE document_id=$1", [
              consumer.id,
            ]),
          )
        ).rows[0];
        for (const [id, rid] of [
          [privateComponent.id, privateComponent.headRevisionId],
          [sources[0].documentId, before],
        ]) {
          assert.equal(run(id, rid).allowed, false);
          assert.equal(
            run(id, rid, { view: "publication", publicationId: pub.id })
              .allowed,
            true,
          );
        }
        assert.equal(
          run(privateSource.id, privateSource.headRevisionId, {
            view: "publication",
            publicationId: pub.id,
          }).allowed,
          false,
        );
        const submitted = await store.read((tx) => tx.publications.get(pub.id));
        assert.equal(
          provePublicationAudience({
            targetDocumentId: consumer.id,
            revisionId: submitted.revisionId,
            facts: f,
          }).allowed,
          true,
        );
        for (const id of [target.id, hierarchyDoc.id, component.id]) {
          const changed = structuredClone(f);
          changed.documents[id].deletedAt = "deleted";
          assert.equal(
            evaluatePolicy({
              actor: who,
              action: "publication.read",
              resource: { kind: "publication", id: pub.id },
              facts: changed,
              now: f.now,
            }).allowed,
            false,
          );
        }
        const direct = structuredClone(f);
        direct.revisions[
          submitted.revisionId
        ].catalogSnapshots[0].sources[0].authority = { type: "direct" };
        assert.equal(
          provePublicationAudience({
            targetDocumentId: consumer.id,
            revisionId: submitted.revisionId,
            facts: direct,
          }).allowed,
          false,
        );
      },
    );
    await t.test(
      "unchanged metadata retains distinct raw-byte pins; built-in manifests have no invented sources",
      async () => {
        const newer = await store.read((tx) =>
          tx.revisions.get(privateSource.headRevisionId),
        );
        assert.notEqual(newer.contentHash, raw.contentHash);
        const nextPub = await publish(target, privateSource, 3);
        const newerManifest = structuredClone(complete);
        for (const s of newerManifest.catalogSnapshots)
          s.sources[0] = source(privateSource, newer, vendor, nextPub);
        const next = await create({
          revision: revision("name: next\n", { manifest: newerManifest }),
        });
        const saved = await store.read((tx) =>
          tx.catalogs.manifest(next.headRevisionId),
        );
        assert.equal(
          saved.catalogSnapshots[0].metadataHash,
          complete.catalogSnapshots[0].metadataHash,
        );
        assert.notEqual(
          saved.catalogSnapshots[0].sources[0].contentHash,
          raw.contentHash,
        );
        const builtin = manifest(
          [
            [desc("vendor", "azure"), null],
            [desc("parts", "azure"), null],
            [hierarchy, null],
          ],
          [snapshot("azure/example", [])],
        );
        const b = await create({
          revision: revision("name: builtin\n", { manifest: builtin }),
        });
        assert.deepEqual(
          await store.read((tx) => tx.catalogs.manifest(b.headRevisionId)),
          builtin,
        );
        builtin.registrationSnapshot.slots[0].documentId = target.id;
        await assert.rejects(
          create({
            revision: revision("name: forged\n", { manifest: builtin }),
          }),
          invalid,
        );
      },
    );
    await t.test(
      "protocol catalog usableIn metadata passes SQL guards and persists exact snapshots",
      async () => {
        const name = "generic/protocols/web/https";
        const pin = snapshot(name, []);
        pin.catalogEntry = {
          ...pin.catalogEntry,
          icon: "acme-generic/https",
          tags: ["protocol"],
          usableIn: ["architecture", "sequence"],
          part: { subtitle: "Protocol" },
        };
        pin.metadataHash = `sha256:${hashMetadata(pin.catalogEntry)}`;
        pin.iconIndexHash = `sha256:${"b".repeat(64)}`;
        const oldPin = snapshot("generic/existing", []);
        const protocolManifest = manifest(
          [
            [desc("hierarchy", null), null],
            ...["generic", "acme-generic"].flatMap((vendor) => [
              [desc("vendor", vendor), null],
              [desc("parts", vendor), null],
            ]),
          ],
          [oldPin, pin],
        );
        const oldManifest = { ...protocolManifest, catalogSnapshots: [oldPin] };
        const original = await create({
          revision: revision('diagram: "1"\n', { manifest: oldManifest }),
        });
        // This crosses the persistence boundary spec_validate never reaches. Before migration17,
        // JS accepts usableIn but PostgreSQL's closed metadata guard rejects the same entry.
        const saved = await append(original, { manifest: protocolManifest });
        assert.deepEqual(
          await store.read((tx) =>
            tx.catalogs.manifest(original.headRevisionId),
          ),
          oldManifest,
          "the historical revision remains byte-for-byte pinned",
        );
        assert.deepEqual(
          await store.read((tx) => tx.catalogs.manifest(saved.headRevisionId)),
          protocolManifest,
        );
        const sql = new pg.Client({ connectionString: url.href });
        await sql.connect();
        try {
          for (const usableIn of [
            ["architecture"],
            [
              "architecture",
              "sequence",
              "marketecture",
              "process",
              "tree",
              "erd",
            ],
            [],
            ["unknown"],
            ["architecture", "architecture"],
            "architecture",
            null,
            {},
            [1],
            [
              "architecture",
              "sequence",
              "marketecture",
              "process",
              "tree",
              "erd",
              "architecture",
            ],
          ]) {
            const valid =
              Array.isArray(usableIn) &&
              usableIn.length > 0 &&
              usableIn.length <= 6 &&
              new Set(usableIn).size === usableIn.length &&
              usableIn.every((kind) =>
                [
                  "architecture",
                  "sequence",
                  "marketecture",
                  "process",
                  "tree",
                  "erd",
                ].includes(kind),
              );
            assert.equal(
              (
                await sql.query(
                  "SELECT valid_catalog_metadata($1::jsonb) AS valid",
                  [JSON.stringify({ ...pin.catalogEntry, usableIn })],
                )
              ).rows[0].valid,
              valid,
              JSON.stringify(usableIn),
            );
          }
          assert.equal(
            (
              await sql.query(
                "SELECT valid_catalog_metadata($1::jsonb) AS valid",
                [JSON.stringify({ ...pin.catalogEntry, unexpected: true })],
              )
            ).rows[0].valid,
            false,
          );
          // DG-240 (migration 068): a part's default artifacts and replicas.
          for (const [part, valid] of [
            [{ artifacts: [{ name: "api", version: "2.4.1" }] }, true],
            [
              {
                subtitle: "s",
                badges: ["b"],
                artifacts: Array.from({ length: 8 }, (_, i) => ({
                  name: `a${i}`,
                  version: "1",
                })),
                replicas: 999,
              },
              true,
            ],
            [{ replicas: 1 }, true],
            [{ artifacts: [] }, false],
            [
              {
                artifacts: Array.from({ length: 9 }, () => ({
                  name: "a",
                  version: "1",
                })),
              },
              false,
            ],
            [{ artifacts: [{ name: "api" }] }, false],
            [{ artifacts: [{ name: "", version: "1" }] }, false],
            [{ artifacts: [{ name: "api", version: 2 }] }, false],
            [{ artifacts: [{ name: "a", version: "1", extra: "x" }] }, false],
            [{ artifacts: ["api"] }, false],
            [{ replicas: 0 }, false],
            [{ replicas: 1000 }, false],
            [{ replicas: 2.5 }, false],
            [{ replicas: "3" }, false],
          ])
            assert.equal(
              (
                await sql.query(
                  "SELECT valid_catalog_metadata($1::jsonb) AS valid",
                  [JSON.stringify({ ...pin.catalogEntry, part })],
                )
              ).rows[0].valid,
              valid,
              JSON.stringify(part),
            );
          assert.equal(
            (
              await sql.query(
                "SELECT valid_catalog_metadata($1::jsonb) AS valid",
                ['{"name":"x/y","part":{"replicas":3.0}}'],
              )
            ).rows[0].valid,
            false,
            "a non-canonical number is refused",
          );
        } finally {
          await sql.end();
        }
      },
    );
    await t.test(
      "cleanup attempts every owned step and preserves original failure after an injected early error",
      async () => {
        const original = new Error("original test failure"),
          early = new Error("directory removal failed");
        const attempted = [];
        await assert.rejects(
          cleanupOwned(
            [
              () => attempted.push("store"),
              () => {
                attempted.push("directory");
                throw early;
              },
              () => attempted.push("database"),
              () => attempted.push("role"),
              () => attempted.push("admin-client"),
            ],
            original,
          ),
          (error) =>
            error instanceof AggregateError &&
            error.errors[0] === original &&
            error.errors[1] === early,
        );
        assert.deepEqual(attempted, [
          "store",
          "directory",
          "database",
          "role",
          "admin-client",
        ]);
      },
    );
    await t.test(
      "explicit operator grants support runtime catalog construction without DDL or seal writes",
      async () => {
        const c = new pg.Client({ connectionString: url.href });
        await c.connect();
        role = `atlas_catalog_runtime_${randomUUID().replaceAll("-", "")}`;
        const password = randomBytes(24).toString("hex");
        try {
          await c.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
          await c.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
          await c.query(
            `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${role}`,
          );
          await c.query(
            `REVOKE INSERT,UPDATE,DELETE ON document_manifest_seals,revision_manifest_seals,publication_manifest_seals,proposal_manifest_seals,schema_migrations,review_approval_receipts FROM ${role}`,
          );
          await c.query(
            `GRANT EXECUTE ON FUNCTION valid_catalog_descriptor(text,text),canonical_catalog_json(jsonb),valid_catalog_metadata(jsonb) TO ${role}`,
          );
        } finally {
          await c.end();
        }
        const runtimeUrl = new URL(url);
        runtimeUrl.username = role;
        runtimeUrl.password = password;
        const runtime = createPostgresStore({
          connectionString: runtimeUrl.href,
          ssl: false,
        });
        try {
          assert.equal(await runtime.ready(), true);
          const value = await runtime.transaction((tx) =>
            tx.documents.create({
              folderId: folder.id,
              ownerId: actor.id,
              title: "Runtime",
              kind: "diagram",
              visibility: "shared",
              revision: revision("name: runtime\n", {
                manifest: complete,
                dependencies: [diagramPin],
              }),
              audit: audit(),
            }),
          );
          assert.deepEqual(
            await runtime.read((tx) =>
              tx.catalogs.manifest(value.headRevisionId),
            ),
            complete,
          );
          await assert.rejects(
            runtime.transaction((tx) =>
              tx.query("CREATE TABLE forbidden(id int)"),
            ),
          );
          await assert.rejects(
            runtime.transaction((tx) =>
              tx.query(
                "DELETE FROM revision_manifest_seals WHERE revision_id=$1",
                [value.headRevisionId],
              ),
            ),
          );
        } finally {
          await runtime.close();
        }
      },
    );
  } catch (error) {
    primaryFailure = error;
  } finally {
    await cleanupOwned(
      [
        () => store?.close(),
        () =>
          directory
            ? rm(directory, { recursive: true, force: true })
            : undefined,
        () =>
          db ? admin.query(`DROP DATABASE ${db} WITH (FORCE)`) : undefined,
        () => (role ? admin.query(`DROP ROLE ${role}`) : undefined),
        () => admin.end(),
      ],
      primaryFailure,
    );
  }
});
