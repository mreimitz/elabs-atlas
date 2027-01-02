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
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createImportServices } from "../../server/managed/import-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";

const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Disposable harness required");
const code = (c) => (e) => e.code === c;
const bytes = (text) => new Uint8Array(Buffer.from(text, "utf8"));

test("B7 dry-run-first import against actual PostgreSQL", async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_b7_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let client, store, temp;
  const now = Date.now(),
    tenantId = randomUUID(),
    group = randomUUID();
  const tick = now;
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    client = new pg.Client({ connectionString: connection.href });
    await client.connect();
    // No new migration: receipts are immutable audit rows in schema 6.
    assert.deepEqual(
      await migrateManaged({ connectionString: connection.href, ssl: false }),
      FRESH_MIGRATION,
    );
    store = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    temp = await mkdtemp(join(tmpdir(), "atlas-b7-"));
    await buildManagedEngine({ outDir: temp });
    const engine = await import(
      pathToFileURL(join(temp, "content-engine.mjs")).href
    );
    const contentCompatibility = createContentCompatibility({
        loadEngine: () => engine,
      }),
      catalogCompatibility = createCatalogCompatibility({
        loadEngine: () => engine,
      });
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
      bob = await actor("Bob"),
      reader = await actor("Reader"),
      stranger = await actor("Stranger"),
      carol = await actor("Carol"),
      dave = await actor("Dave"),
      erin = await actor("Erin");
    const root = await store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: "Import target",
          ownerIds: [alice.id],
          accessMode: "restricted",
          audit: { actorId: alice.id, action: "fixture", requestId: "f" },
        });
        for (const [a, role] of [
          [alice, "folder-owner"],
          [bob, "contributor"],
          [reader, "reader"],
          [carol, "contributor"],
          [dave, "contributor"],
          [erin, "contributor"],
        ])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: a.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
    const evidence = new Map(
      [alice, bob, reader, stranger].map((a) => [
        a.objectId,
        { ...a, sessionVersion: undefined, sessionId: undefined },
      ]),
    );
    const directory = {
      operationTimeoutMs: 1000,
      async inspect(id) {
        return evidence.get(id);
      },
      async inspectGroup(id) {
        return {
          tenantId,
          objectId: id,
          displayName: "Group",
          complete: true,
          verifiedAt: tick - 1,
          expiresAt: tick + 1000,
        };
      },
    };
    const settings = {
        store,
        tenantId,
        directory,
        clock: () => tick,
        contentCompatibility,
        catalogCompatibility,
      },
      contentServices = createContentServices(settings),
      folderServices = createFolderServices(settings),
      // Spy proves a failed assignment happens after the document was written in-transaction.
      seenInTransaction = [],
      imports = createImportServices({
        ...settings,
        contentServices,
        folderServices: {
          ownerAssignments: {
            prepare: folderServices.ownerAssignments.prepare,
            async apply(tx, args) {
              seenInTransaction.push(
                (
                  await tx.query(
                    "SELECT count(*)::int AS n FROM documents WHERE id=$1",
                    [args.documentId],
                  )
                ).rows[0].n,
              );
              return folderServices.ownerAssignments.apply(tx, args);
            },
          },
        },
      });
    const exact =
      '﻿# Exact import\r\ndiagram: "1"\r\ntitle: Imported Ω  \r\nnodes:\r\n  - id: root # trailing  \r\nedges: []\r\n';
    const component =
      'diagram: "1"\ntitle: Reusable part\nnodes:\n  - id: inner\nedges: []\n';
    const malformed = 'diagram: "1"\nnodes: [\n  - id: broken\u0000\n';
    const items = () => [
      { path: "examples/exact.yaml", bytes: bytes(exact) },
      { path: "components/part.yaml", bytes: bytes(component) },
      { path: "drafts/broken.yaml", bytes: bytes(malformed) },
      { path: "../escape.yaml", bytes: bytes(component) },
      { path: "binary.yaml", bytes: new Uint8Array([0xff, 0xfe, 0x00]) },
    ];
    const counts = async () =>
      (
        await client.query(
          "SELECT (SELECT count(*) FROM documents)::int AS documents,(SELECT count(*) FROM revisions)::int AS revisions,(SELECT count(*) FROM audit)::int AS audit,(SELECT count(*) FROM event_outbox)::int AS events,(SELECT count(*) FROM publications)::int AS publications,(SELECT count(*) FROM proposals)::int AS proposals,(SELECT count(*) FROM folder_grants)::int AS grants",
        )
      ).rows[0];
    const run = (who, extra = {}, list = items()) => ({
      actor: who,
      folderId: root.id,
      items: list,
      gitCommit: "a".repeat(40),
      requestId: randomUUID(),
      ...extra,
    });

    // Preview changes nothing and reports every planned action.
    const start = await counts();
    const preview = await imports.preview(run(alice));
    assert.deepEqual(await counts(), start);
    assert.equal(preview.mode, "preview");
    assert.deepEqual(preview.scope, {
      history: "not-imported",
      permissions: "not-imported",
      publication: "none",
      seeding: "none",
    });
    const byPath = Object.fromEntries(
      preview.items.map((i) => [i.sourcePath ?? i.reason, i]),
    );
    assert.equal(byPath["examples/exact.yaml"].action, "create");
    assert.equal(byPath["examples/exact.yaml"].disposition, "shared");
    assert.equal(byPath["examples/exact.yaml"].title, "Imported Ω");
    assert.equal(
      byPath["examples/exact.yaml"].contentHash,
      `sha256:${createHash("sha256").update(Buffer.from(exact)).digest("hex")}`,
    );
    assert.equal(byPath["components/part.yaml"].kind, "component");
    assert.equal(byPath["drafts/broken.yaml"].disposition, "private-draft");
    assert.equal(byPath["drafts/broken.yaml"].valid, false);
    assert.ok(byPath["drafts/broken.yaml"].diagnosticCount > 0);
    assert.equal(byPath["invalid-path"].action, "rejected");
    assert.equal(byPath["binary.yaml"].action, "rejected");
    assert.equal(byPath["binary.yaml"].reason, "not-utf8");

    // Unauthorized operators are denied before any planning or write.
    for (const call of [imports.preview, imports.apply])
      await assert.rejects(call(run(stranger)), code("not-found"));
    assert.deepEqual(await counts(), start);
    // A folder reader may create neither shared documents nor private drafts:
    // both need the contributor create role, at plan time and in the transaction.
    const readerPlan = await imports.preview(run(reader));
    for (const path of [
      "examples/exact.yaml",
      "components/part.yaml",
      "drafts/broken.yaml",
    ]) {
      const item = readerPlan.items.find((i) => i.sourcePath === path);
      assert.equal(item.action, "denied", path);
      assert.equal(item.reason, "create-not-authorized");
    }
    const readerApply = await imports.apply(run(reader));
    assert.equal(
      readerApply.items.some((i) => i.result !== "not-applied"),
      false,
    );
    assert.deepEqual(await counts(), start);
    // A stale reviewed plan is refused without writing.
    await assert.rejects(
      imports.apply(
        run(alice, { expectedPlanDigest: `sha256:${"0".repeat(64)}` }),
      ),
      code("precondition-failed"),
    );
    assert.deepEqual(await counts(), start);

    // Apply creates exact revisions, private diagnostics drafts and receipts.
    const applied = await imports.apply(
      run(alice, { expectedPlanDigest: preview.planDigest }),
    );
    assert.equal(applied.mode, "apply");
    assert.deepEqual(applied.results, { created: 3, "not-applied": 2 });
    const created = Object.fromEntries(
      applied.items
        .filter((i) => i.result === "created")
        .map((i) => [i.sourcePath, i]),
    );
    for (const [path, text] of [
      ["examples/exact.yaml", exact],
      ["components/part.yaml", component],
      ["drafts/broken.yaml", malformed],
    ]) {
      const { rows } = await client.query(
        "SELECT r.source_bytes,r.content_hash,r.valid,r.diagnostics,r.revision_kind,d.visibility,d.owner_id,d.publication_id,d.kind,d.title FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [created[path].documentId],
      );
      assert.ok(rows[0].source_bytes.equals(Buffer.from(text, "utf8")));
      assert.equal(rows[0].content_hash, created[path].contentHash);
      assert.equal(rows[0].owner_id, alice.id);
      assert.equal(rows[0].publication_id, null);
      // DG-212: a shared document and a private draft both record the import kind.
      assert.equal(rows[0].revision_kind, "import", path);
      if (path === "drafts/broken.yaml") {
        assert.equal(rows[0].visibility, "private");
        assert.equal(rows[0].valid, false);
        assert.ok(rows[0].diagnostics.length > 0);
      } else {
        assert.equal(rows[0].visibility, "shared");
        assert.equal(rows[0].valid, true);
      }
      // Creation audit and receipt commit in the same transaction as the document.
      const audit = (
        await client.query(
          "SELECT a.action,a.details,a.creation_xid::text AS xid,d.creation_xid::text AS dxid FROM audit a JOIN documents d ON d.id=a.resource_id WHERE a.resource_id=$1 ORDER BY a.action",
          [created[path].documentId],
        )
      ).rows;
      assert.deepEqual(
        audit.map((a) => a.action),
        ["document.create", "import.receipt"],
      );
      assert.ok(audit.every((a) => a.xid === a.dxid));
      const details = audit[1].details;
      assert.equal(details.sourcePath, path);
      assert.equal(details.sourceContentHash, created[path].contentHash);
      assert.equal(details.gitCommit, "a".repeat(40));
      assert.equal(details.history, "not-imported");
      assert.equal(JSON.stringify(details).includes("diagram:"), false);
    }
    const afterApply = await counts();
    assert.equal(afterApply.documents, start.documents + 3);
    assert.equal(afterApply.publications, 0);
    assert.equal(afterApply.proposals, 0);
    assert.equal(afterApply.grants, start.grants);

    // Re-running the same import is a no-op.
    const again = await imports.apply(run(alice));
    assert.deepEqual(await counts(), afterApply);
    assert.deepEqual(
      again.items.map((i) => i.action),
      [
        "skip-identical",
        "skip-identical",
        "skip-identical",
        "rejected",
        "rejected",
      ],
    );

    // A changed source under an existing key is a reported conflict, never an overwrite.
    const changed = await imports.apply(
      run(alice, {}, [
        { path: "examples/exact.yaml", bytes: bytes(`${exact}# edited\n`) },
      ]),
    );
    assert.equal(changed.items[0].action, "conflict");
    assert.equal(changed.items[0].reason, "source-changed-since-import");
    assert.equal(
      changed.items[0].existing.documentId,
      created["examples/exact.yaml"].documentId,
    );
    assert.deepEqual(await counts(), afterApply);

    // Owner mapping uses the folder-owner seam atomically; a failed assignment
    // rolls back the document, audit and receipt, and the item can be retried.
    const fresh = [{ path: "mapped/one.yaml", bytes: bytes(component) }];
    const mapping = (who) => ({
      version: 1,
      owners: {
        "mapped/one.yaml": { type: "user", tenantId, objectId: who.objectId },
      },
    });
    const denied = await imports.apply(
      run(alice, { ownerMapping: mapping(stranger) }, fresh),
    );
    assert.equal(denied.items[0].result, "failed");
    assert.equal(denied.items[0].code, "not-found");
    assert.deepEqual(seenInTransaction, [1]);
    assert.equal(
      (
        await client.query(
          "SELECT count(*)::int AS n FROM audit WHERE details->>'importKey'='mapped/one.yaml'",
        )
      ).rows[0].n,
      0,
    );
    assert.deepEqual(await counts(), afterApply);
    const mapped = await imports.apply(
      run(alice, { ownerMapping: mapping(bob) }, fresh),
    );
    assert.equal(mapped.items[0].result, "created");
    assert.equal(mapped.items[0].ownerId, bob.id);
    assert.equal(
      (
        await client.query("SELECT owner_id FROM documents WHERE id=$1", [
          mapped.items[0].documentId,
        ])
      ).rows[0].owner_id,
      bob.id,
    );
    // Mapping a draft is refused: private ownership is immutable.
    const draftMap = await imports.preview(
      run(
        alice,
        {
          ownerMapping: {
            version: 1,
            owners: {
              "drafts/two.yaml": {
                type: "user",
                tenantId,
                objectId: bob.objectId,
              },
            },
          },
        },
        [{ path: "drafts/two.yaml", bytes: bytes(malformed) }],
      ),
    );
    assert.equal(draftMap.items[0].action, "rejected");
    assert.equal(
      draftMap.items[0].reason,
      "owner-mapping-requires-valid-content",
    );
    // No default mapping and no mapping for unknown paths.
    await assert.rejects(
      imports.preview(
        run(alice, { ownerMapping: mapping(bob) }, [
          { path: "other.yaml", bytes: bytes(component) },
        ]),
      ),
      code("invalid-input"),
    );

    // Another operator's private draft receipt is never disclosed or matched.
    const secret = [{ path: "drafts/bob.yaml", bytes: bytes(malformed) }];
    const bobDraft = (await imports.apply(run(bob, {}, secret))).items[0];
    assert.equal(bobDraft.result, "created");
    assert.equal(bobDraft.visibility, "private");
    const alicePlan = (await imports.preview(run(alice, {}, secret))).items[0];
    assert.equal(alicePlan.action, "create");
    assert.equal(Object.hasOwn(alicePlan, "existing"), false);
    assert.equal(
      JSON.stringify(alicePlan).includes(bobDraft.documentId),
      false,
    );
    const aliceDraft = (await imports.apply(run(alice, {}, secret))).items[0];
    assert.equal(aliceDraft.result, "created");
    assert.notEqual(aliceDraft.documentId, bobDraft.documentId);
    assert.deepEqual(
      (await imports.preview(run(bob, {}, secret))).items[0].existing,
      { documentId: bobDraft.documentId, revisionId: bobDraft.revisionId },
    );

    // More foreign receipts on one key than the per-key bound cannot block it:
    // each contributor's private draft is invisible to the others, and the
    // original importer still finds their own receipt first.
    const crowd = [{ path: "drafts/crowd.yaml", bytes: bytes(malformed) }];
    const crowdIds = [];
    for (const who of [bob, carol, dave, alice, erin]) {
      const item = (await imports.apply(run(who, {}, crowd))).items[0];
      assert.equal(item.result, "created", who.displayName);
      crowdIds.push(item.documentId);
    }
    assert.equal(new Set(crowdIds).size, 5);
    const bobAgain = (await imports.apply(run(bob, {}, crowd))).items[0];
    assert.equal(bobAgain.action, "skip-identical");
    assert.equal(bobAgain.existing.documentId, crowdIds[0]);
    const erinAgain = (await imports.preview(run(erin, {}, crowd))).items[0];
    assert.equal(erinAgain.existing.documentId, crowdIds[4]);

    // The draft contributor check is repeated inside the item transaction: a role
    // lost between planning and commit denies the write.
    let beforeTransaction = null;
    const hooked = createImportServices({
      ...settings,
      store: {
        read: (fn, options) => store.read(fn, options),
        async transaction(fn, options) {
          await beforeTransaction?.();
          return store.transaction(fn, options);
        },
      },
    });
    const grantRole = (who, role) =>
      client.query(
        "UPDATE folder_grants SET role=$3 WHERE folder_id=$1 AND object_id=$2",
        [root.id, who.objectId, role],
      );
    beforeTransaction = () => grantRole(carol, "reader");
    const beforeDowngrade = await counts();
    const lost = (
      await hooked.apply(
        run(carol, {}, [{ path: "drafts/late.yaml", bytes: bytes(malformed) }]),
      )
    ).items[0];
    beforeTransaction = null;
    await grantRole(carol, "contributor");
    assert.equal(lost.action, "create");
    assert.equal(lost.result, "failed");
    assert.equal(lost.code, "not-found");
    assert.deepEqual(await counts(), beforeDowngrade);

    // Concurrent applies of the same new key create exactly one document.
    const before = await counts();
    const race = [{ path: "race/one.yaml", bytes: bytes(component) }];
    // Both plans must see the new key before either writes. Otherwise the
    // second apply can correctly plan a skip and never enter the write race.
    const bothPlanned = Promise.withResolvers();
    let arrivals = 0;
    beforeTransaction = async () => {
      if (++arrivals === 2) bothPlanned.resolve();
      await bothPlanned.promise;
    };
    let outcomes;
    try {
      outcomes = await Promise.all([
        hooked.apply(run(alice, {}, race)),
        hooked.apply(run(bob, {}, race)),
      ]);
    } finally {
      beforeTransaction = null;
      bothPlanned.resolve();
    }
    assert.deepEqual(outcomes.map((o) => o.items[0].result).sort(), [
      "created",
      "skipped-identical",
    ]);
    const after = await counts();
    assert.equal(after.documents, before.documents + 1);
    assert.equal(after.publications, 0);

    // A reader of a published head who cannot read the recorded import revision
    // receives an opaque conflict: no hash comparison and no revision ID.
    const fixtureAudit = (who = alice) => ({
      actorId: who.id,
      action: "fixture",
      requestId: randomUUID(),
    });
    const source = [{ path: "published/one.yaml", bytes: bytes(component) }];
    const first = (await imports.apply(run(alice, {}, source))).items[0];
    assert.equal(first.result, "created");
    const saved = await contentServices.save({
      actor: alice,
      documentId: first.documentId,
      input: {
        expectedRevisionId: first.revisionId,
        yaml: `${component}# published edit\n`,
        schemaVersion: "1",
        summary: "Edit",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: first.documentId,
        version: "1",
      }),
      requestId: randomUUID(),
    });
    // Fixture publication of the second revision only; the import never publishes.
    const proposal = await store.transaction((tx) =>
      tx.proposals.insert({
        tenantId,
        targetDocumentId: first.documentId,
        submittedDocumentId: first.documentId,
        submittedRevisionId: saved.value.id,
        expectedPublicationId: null,
        authorId: alice.id,
        submittedTitle: first.title,
        submittedKind: first.kind,
        submissionSummary: "Fixture",
        audit: fixtureAudit(),
      }),
    );
    await store.transaction(async (tx) => {
      await tx.query(
        "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=$3,version=version+1 WHERE id=$1",
        [proposal.id, alice.id, new Date(now)],
      );
      await tx.audit.append({
        ...fixtureAudit(),
        resourceId: proposal.id,
        resourceVersion: "2",
      });
      const pub = await tx.publications.insert({
        tenantId,
        documentId: first.documentId,
        number: 1,
        revisionDocumentId: first.documentId,
        revisionId: saved.value.id,
        proposalId: proposal.id,
        authorId: alice.id,
        approverId: alice.id,
        rendererVersion: "fixture",
        audit: fixtureAudit(),
      });
      await tx.query(
        "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
        [first.documentId, pub.id],
      );
      await tx.audit.append({
        ...fixtureAudit(),
        resourceId: first.documentId,
        resourceVersion: (await tx.documents.get(first.documentId)).version,
      });
    });
    const opaque = (await imports.preview(run(reader, {}, source))).items[0];
    assert.equal(opaque.action, "conflict");
    assert.equal(opaque.reason, "imported-revision-not-readable");
    assert.deepEqual(opaque.existing, { documentId: first.documentId });
    assert.equal(JSON.stringify(opaque).includes(first.revisionId), false);
    // A contributor who can read the recorded revision still gets the exact match.
    const exactMatch = (await imports.preview(run(bob, {}, source))).items[0];
    assert.equal(exactMatch.action, "skip-identical");
    assert.equal(exactMatch.existing.revisionId, first.revisionId);

    // DG-610: an import that brings an off-brand text writes one document.brand-off row with the
    // document; on brand it writes none, and neither does a failed or a repeated import.
    const brandRows = async () =>
      (
        await client.query(
          "SELECT a.actor_id,a.resource_id,a.resource_version,a.details,a.creation_xid::text AS xid,d.creation_xid::text AS dxid,d.head_revision_id AS head,d.version FROM audit a JOIN documents d ON d.id=a.resource_id WHERE a.action='document.brand-off'",
        )
      ).rows;
    assert.deepEqual(await brandRows(), []);
    const branded = [
      {
        path: "brand/shared.yaml",
        bytes: bytes(
          'diagram: "1"\nbrand: off\ntitle: Off brand\nnodes:\n  - id: a\nedges: []\n',
        ),
      },
      // Readable, and not valid: a private draft.
      {
        path: "brand/draft.yaml",
        bytes: bytes(
          'diagram: "1"\nbrand: off\ntitle: Off-brand draft\nnodes: 5\n',
        ),
      },
      {
        path: "brand/on.yaml",
        bytes: bytes(
          'diagram: "1"\ntitle: On brand\nnodes:\n  - id: a\nedges: []\n',
        ),
      },
    ];
    // The document is written, then its owner assignment fails: nothing stays, the row included.
    const beforeFailure = await counts();
    const refused = await imports.apply(
      run(
        alice,
        {
          ownerMapping: {
            version: 1,
            owners: {
              "brand/shared.yaml": {
                type: "user",
                tenantId,
                objectId: stranger.objectId,
              },
            },
          },
        },
        [branded[0]],
      ),
    );
    assert.equal(refused.items[0].result, "failed");
    assert.deepEqual(await counts(), beforeFailure);
    const brandedRun = await imports.apply(run(alice, {}, branded));
    const disposition = Object.fromEntries(
      brandedRun.items.map((i) => [i.sourcePath, [i.result, i.disposition]]),
    );
    assert.deepEqual(disposition, {
      "brand/shared.yaml": ["created", "shared"],
      "brand/draft.yaml": ["created", "private-draft"],
      "brand/on.yaml": ["created", "shared"],
    });
    const rows = await brandRows();
    assert.deepEqual(
      rows.map((r) => r.resource_id).sort(),
      brandedRun.items
        .filter((i) => i.sourcePath !== "brand/on.yaml")
        .map((i) => i.documentId)
        .sort(),
    );
    for (const row of rows) {
      assert.equal(row.actor_id, alice.id);
      assert.deepEqual(row.details, { revisionId: row.head });
      assert.equal(row.xid, row.dxid, "the document's own transaction");
    }
    const settled = await counts();
    await imports.apply(run(alice, {}, branded));
    assert.deepEqual(await counts(), settled);
  } finally {
    await store?.close();
    await client?.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  }
});
