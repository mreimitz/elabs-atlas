import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  FRESH_MIGRATION,
  NO_MIGRATION,
  SUPPORTED_SCHEMA_VERSION,
} from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { createContentQueryServices } from "../../server/managed/content-query-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createSourceSelection } from "../../server/managed/source-selection.mjs";
import { hashMetadata } from "../../server/managed/content-compatibility.mjs";
import {
  registrationNamespace,
  FACTS_READ_BUDGET,
  createGroupAdministratorEvidence,
} from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Disposable harness required");
const code = (c) => (e) => e.code === c;
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
test("B3 actual PostgreSQL content commands and source authority", async (t) => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_b3_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let client, store, store2, temp;
  const now = Date.now(),
    tenantId = randomUUID(),
    group = randomUUID();
  let tick = now;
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
    temp = await mkdtemp(join(tmpdir(), "atlas-b3-"));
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
      stranger = await actor("Stranger");
    // DG-129: a catalog entry registers its slot only directly in
    // Public/Catalog, where only administrators write and read drafts
    // (DG-126). Alice and Bob are administrators, so the catalog tests below
    // author and select Public/Catalog drafts as before; outside the Public
    // area the group changes nothing.
    const adminGroup = randomUUID();
    for (const a of [alice, bob]) a.groupIds = [group, adminGroup];
    const audit = (who = alice, action = "fixture") => ({
      actorId: who.id,
      action,
      requestId: randomUUID(),
    });
    async function folder(
      name,
      people = [
        [alice, "folder-owner"],
        [bob, "contributor"],
        [reader, "reader"],
      ],
    ) {
      return store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            name,
            ownerIds: [alice.id],
            accessMode: "restricted",
            audit: audit(),
          });
          for (const [a, role] of people)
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
    }
    const root = await folder("Root"),
      restricted = await folder("Private sources", [[alice, "folder-owner"]]);
    const settings = {
        store,
        tenantId,
        clock: () => tick,
        contentCompatibility,
        catalogCompatibility,
        administratorEvidence: createGroupAdministratorEvidence({
          tenantId,
          groupObjectId: adminGroup,
        }),
      },
      content = createContentServices(settings),
      history = createHistoryServices({
        ...settings,
        contentServices: content,
      }),
      query = createContentQueryServices(settings);
    const yaml =
      '\ufeff# Exact\r\ndiagram: "1"\r\nnodes:\r\n  - id: root # Ω  \r\nedges: []\r\n';
    const create = (extras = {}, who = alice) =>
      content.create({
        actor: who,
        input: {
          folderId: root.id,
          title: "Exact title",
          kind: "diagram",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
          ...extras,
        },
        requestId: randomUUID(),
      });
    let publicCatalog = null;
    /** A catalog entry Alice creates directly in Public/Catalog. */
    const createCatalog = async (extras) => {
      // DG-299: the Catalog is its own area; its root holds catalog files.
      publicCatalog ??= (
        await createFolderServices(settings).ensureCatalogArea({
          actor: alice,
          requestId: randomUUID(),
        })
      ).value;
      return create({
        folderId: publicCatalog.id,
        title: "Catalog file",
        ...extras,
      });
    };
    const holder = (descriptor) =>
      store.read((tx) => tx.catalogs.holder(descriptor));
    const save = (d, extras = {}, who = alice) =>
      content.save({
        actor: who,
        documentId: d.id,
        input: {
          expectedRevisionId: d.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary: "Saved",
          ...extras,
        },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: d.id,
          version: d.version,
        }),
        requestId: randomUUID(),
      });
    const get = (d) =>
      store.read((tx) =>
        tx.readModels.documents.getProjectionRecord({ tenantId, id: d.id }),
      );
    async function publish(d, author = alice, number = 1) {
      const reviewBase = (
        await client.query(
          "SELECT review_base_publication_id FROM revisions WHERE id=$1",
          [d.headRevisionId],
        )
      ).rows[0].review_base_publication_id;
      const p = await store.transaction((tx) =>
        tx.proposals.insert({
          tenantId,
          targetDocumentId: d.lineage?.sourceDocumentId ?? d.id,
          submittedDocumentId: d.id,
          submittedRevisionId: d.headRevisionId,
          expectedPublicationId: reviewBase,
          authorId: author.id,
          submittedTitle: d.title,
          submittedKind: d.kind,
          submissionSummary: "Published summary",
          audit: audit(author),
        }),
      );
      return store.transaction(async (tx) => {
        await tx.query(
          "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=$3,version=version+1 WHERE id=$1",
          [p.id, alice.id, new Date(now)],
        );
        await tx.audit.append({
          ...audit(),
          resourceId: p.id,
          resourceVersion: "2",
        });
        const pub = await tx.publications.insert({
          tenantId,
          documentId: p.targetDocumentId,
          number,
          revisionDocumentId: d.id,
          revisionId: d.headRevisionId,
          proposalId: p.id,
          authorId: author.id,
          approverId: alice.id,
          rendererVersion: "fixture",
          audit: audit(),
        });
        await tx.query(
          "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
          [p.targetDocumentId, pub.id],
        );
        await tx.audit.append({
          ...audit(),
          resourceId: p.targetDocumentId,
          resourceVersion: (await tx.documents.get(p.targetDocumentId)).version,
        });
        return pub;
      });
    }
    async function snapshot() {
      return (
        await client.query(
          "SELECT (SELECT count(*)::text FROM documents) AS docs,(SELECT count(*)::text FROM revisions) AS revs,(SELECT count(*)::text FROM revision_dependencies) AS deps,(SELECT count(*)::text FROM revision_catalog_snapshots) AS catalogs,(SELECT count(*)::text FROM catalog_source_descriptors) AS descriptors,(SELECT count(*)::text FROM catalog_registrations) AS registrations,(SELECT count(*)::text FROM audit) AS audit,(SELECT count(*)::text FROM event_outbox) AS events,(SELECT sequence::text FROM event_clock) AS clock,(SELECT epoch::text FROM policy_state) AS epoch,(SELECT jsonb_agg(jsonb_build_array(id,head_revision_id,version) ORDER BY id) FROM documents) AS heads",
        )
      ).rows[0];
    }
    let base, pub, copy, copyD, component, catalogVendor;
    await t.test(
      "create/save preserve exact bytes/hash and strict owning Revision",
      async () => {
        base = (await create()).value;
        const first = await history.revision({
          actor: alice,
          documentId: base.id,
          revisionId: base.headRevisionId,
        });
        assert.equal(first.yaml, yaml);
        assert.equal(
          first.contentHash,
          `sha256:${createHash("sha256").update(yaml).digest("hex")}`,
        );
        const changed = yaml + "# retained  \n";
        const saved = await save(base, { yaml: changed });
        assert.equal(saved.value.parentRevisionId, base.headRevisionId);
        assert.equal(saved.value.yaml, changed);
        base = await get(base);
        assert.equal(base.headRevisionId, saved.value.id);
        const bytes = (
          await client.query("SELECT source_bytes FROM revisions WHERE id=$1", [
            saved.value.id,
          ])
        ).rows[0].source_bytes;
        assert.deepEqual(bytes, Buffer.from(changed));
      },
    );
    await t.test(
      "DG-147: an old-style ws/ docs value saves and reads back byte-identical, with only a warning",
      async () => {
        const docsYaml = (value) =>
          `# docs\r\ndiagram: "1"\r\nnodes:\r\n  - id: a # keep  \r\n    docs: ${value}\r\n`;
        for (const value of [
          "ws/00000000-0000-4000-8000-0000000000aa",
          "ws/components/x.yaml",
        ]) {
          const text = docsYaml(value);
          const made = (await create({ yaml: text })).value;
          const stored = await history.revision({
            actor: alice,
            documentId: made.id,
            revisionId: made.headRevisionId,
          });
          assert.equal(stored.yaml, text, value);
          const changed = text + "# saved again\r\n";
          const saved = await save(made, { yaml: changed });
          assert.equal(saved.value.yaml, changed, value);
          const bytes = (
            await client.query(
              "SELECT source_bytes FROM revisions WHERE id=$1",
              [saved.value.id],
            )
          ).rows[0].source_bytes;
          assert.deepEqual(bytes, Buffer.from(changed), value);
          const inspected = await contentCompatibility.inspectContent({
            yamlText: changed,
          });
          assert.deepEqual(
            inspected.issues.map((i) => `${i.severity}:${i.code}`),
            ["warning:docs-section-link"],
            value,
          );
        }
      },
    );
    await t.test(
      "missing/malformed/stale/cross-resource/head preconditions never mutate",
      async () => {
        const before = await snapshot();
        for (const ifMatch of [
          undefined,
          'W/"abc"',
          '"' + "a".repeat(43) + '"',
        ])
          await assert.rejects(
            content.save({
              actor: alice,
              documentId: base.id,
              input: {
                expectedRevisionId: base.headRevisionId,
                yaml,
                schemaVersion: "1",
                summary: "",
              },
              ifMatch,
              requestId: randomUUID(),
            }),
          );
        base = await get(base);
        await assert.rejects(
          save(base, { expectedRevisionId: randomUUID() }),
          code("conflict"),
        );
        // A stale If-Match is checked first: 412 even with a stale head.
        await assert.rejects(
          save(
            { ...base, version: String(Number(base.version) + 7) },
            { expectedRevisionId: randomUUID() },
          ),
          code("precondition-failed"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "exact publication copy uses frozen title after rename, current target folder, private author",
      async () => {
        pub = await publish(base);
        await store.transaction((tx) =>
          tx.documents.rename({
            documentId: base.id,
            title: "Current private-ish title",
            expectedVersion: String(BigInt(base.version) + 1n),
            audit: audit(),
          }),
        );
        base = await get(base);
        copy = (
          await content.copy({
            actor: bob,
            input: { sourcePublicationId: pub.id },
            requestId: randomUUID(),
          })
        ).value;
        copyD = await get({ id: copy.documentId });
        assert.equal(copyD.title, "Exact title (copy)");
        // DG-75 owner decision (batch 5): copies land in the copier's own
        // Personal root, not the source folder.
        const bobPersonal = await store.read((tx) =>
          tx.folders.personalRoot(bob.id),
        );
        assert.equal(bobPersonal.personalOwnerId, bob.id);
        assert.equal(copyD.folderId, bobPersonal.id);
        assert.notEqual(copyD.folderId, base.folderId);
        assert.equal(copyD.visibility, "private");
        assert.equal(copyD.ownerId, bob.id);
        assert.equal(copyD.authorId, bob.id);
        assert.deepEqual(copyD.lineage, {
          sourceDocumentId: base.id,
          sourcePublicationId: pub.id,
          sourceRevisionId: pub.revisionId,
        });
        await assert.rejects(
          history.revision({
            actor: alice,
            documentId: copyD.id,
            revisionId: copyD.headRevisionId,
          }),
          code("not-found"),
        );
      },
    );
    await t.test(
      "invalid private draft including NUL/duplicate/unresolved text remains exact readable compare/history/restore",
      async () => {
        const old = copyD.headRevisionId,
          bad = "\ufeffx: [\r\n# unresolved ws/components/missing \0  ";
        const saved = await save(copyD, { yaml: bad }, bob);
        assert.equal(saved.value.valid, false);
        assert.equal(saved.value.yaml, bad);
        copyD = await get(copyD);
        const cmp = await history.compare({
          actor: bob,
          documentId: copyD.id,
          baseRevisionId: old,
          targetRevisionId: saved.value.id,
        });
        assert.equal(cmp.semanticStatus, "unavailable");
        assert.match(cmp.exactYamlDiff, /before.yaml/);
        const identical = await history.compare({
          actor: bob,
          documentId: copyD.id,
          baseRevisionId: saved.value.id,
          targetRevisionId: saved.value.id,
        });
        assert.equal(identical.exactYamlDiff, "");
        assert.equal(identical.semanticStatus, "unavailable");
        const restored = await history.restore({
          actor: bob,
          documentId: copyD.id,
          input: {
            revisionId: old,
            expectedRevisionId: copyD.headRevisionId,
            summary: "Restored",
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: copyD.id,
            version: copyD.version,
          }),
          requestId: randomUUID(),
        });
        assert.equal(restored.value.parentRevisionId, saved.value.id);
        assert.equal(restored.value.restoredFromRevisionId, old);
        assert.equal(restored.value.reviewBasePublicationId, pub.id);
        copyD = await get(copyD);
        const page = await history.scan({
          actor: bob,
          documentId: copyD.id,
          limit: 1,
        });
        assert.equal(page.items.length, 1);
        assert.equal(page.exhausted, false);
        assert.ok(page.nextPosition);
        await assert.rejects(
          history.scan({ actor: alice, documentId: copyD.id, limit: 1 }),
          code("not-found"),
        );
      },
    );
    await t.test(
      "shared invalid save/compiler unavailable and unknown explicit selection fail without fallback",
      async () => {
        const before = await snapshot();
        base = await get(base);
        await assert.rejects(
          save(base, { yaml: "x: [" }),
          code("invalid-content"),
        );
        await assert.rejects(
          save(
            copyD,
            {
              yaml: "x: [",
              dependencySelections: [
                {
                  kind: "diagram",
                  reference: "ws/components/missing",
                  source: {
                    type: "revision",
                    documentId: randomUUID(),
                    revisionId: randomUUID(),
                  },
                },
              ],
            },
            bob,
          ),
        );
        const unavailable = createContentServices({
          ...settings,
          contentCompatibility: createContentCompatibility({
            loadEngine: () => {
              throw Error("infrastructure");
            },
          }),
        });
        await assert.rejects(
          unavailable.create({
            actor: alice,
            input: {
              folderId: root.id,
              title: "Unavailable",
              kind: "diagram",
              yaml,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          }),
          code("unavailable"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "UUID-only document locks and remaining-budget denial preserve rollback",
      async () => {
        const before = await snapshot();
        await assert.rejects(
          store.transaction(async (tx) => {
            await tx.documents.lockIds([base.id]);
            await tx.audit.append({
              ...audit(),
              resourceId: base.id,
              resourceVersion: base.version,
            });
            await tx.documents.lockIds([randomUUID()]);
          }),
          code("not-found"),
        );
        await assert.rejects(
          store.transaction((tx) => tx.documents.lockIds([base.id, base.id])),
          code("invalid-input"),
        );
        await assert.rejects(
          store.transaction((tx) => tx.documents.lockIds(["invalid"])),
          code("invalid-input"),
        );
        const bounded = createContentServices({
          ...settings,
          readBudget: {
            ...FACTS_READ_BUDGET,
            metadataBytes: 0,
          },
        });
        await assert.rejects(
          bounded.create({
            actor: alice,
            input: {
              folderId: root.id,
              title: "Capacity denied",
              kind: "diagram",
              yaml,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          }),
          code("read-budget-exceeded"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "trusted schema mismatch rejects shared content and retains exact invalid private draft",
      async () => {
        const before = await snapshot();
        await assert.rejects(
          create({ schemaVersion: "2" }),
          code("invalid-content"),
        );
        assert.deepEqual(await snapshot(), before);
        copyD = await get(copyD);
        const privateRevision = (await save(copyD, { schemaVersion: "2" }, bob))
          .value;
        assert.equal(privateRevision.valid, false);
        assert.equal(privateRevision.schemaVersion, "2");
        assert.equal(privateRevision.yaml, yaml);
        copyD = await get(copyD);
      },
    );
    await t.test(
      "direct component selection and nested pins; explicit replacement versus inheritance; pure link",
      async () => {
        component = (
          await create({
            kind: "component",
            yaml: 'diagram: "1"\nnodes:\n  - id: nested\nedges: []\n',
          })
        ).value;
        const selection = {
          kind: "diagram",
          reference: "ws/components/selected",
          source: {
            type: "revision",
            documentId: component.id,
            revisionId: component.headRevisionId,
          },
        };
        const linked = await content.linkComponent({
          actor: alice,
          input: {
            documentId: base.id,
            expectedRevisionId: base.headRevisionId,
            reference: "ws/components/selected",
            source: selection.source,
            dependencySelections: [selection],
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: base.id,
            version: base.version,
          }),
          requestId: randomUUID(),
        });
        assert.equal(linked.value.valid, true);
        assert.match(linked.value.yaml, /ws\/components\/selected/);
        base = await get(base);
        const pinned = await save(
          copyD,
          { yaml: "x: [", dependencySelections: [selection] },
          bob,
        );
        assert.equal(pinned.value.valid, false);
        copyD = await get(copyD);
        let pins = (
          await client.query(
            "SELECT * FROM revision_dependencies WHERE revision_id=$1",
            [pinned.value.id],
          )
        ).rows;
        assert.equal(pins.length, 1);
        const inherited = await save(
          copyD,
          { yaml: "duplicate: 1\nduplicate: 2\n" },
          bob,
        );
        copyD = await get(copyD);
        pins = (
          await client.query(
            "SELECT * FROM revision_dependencies WHERE revision_id=$1",
            [inherited.value.id],
          )
        ).rows;
        assert.equal(pins.length, 1);
        const empty = await save(
          copyD,
          { yaml: "x: [", dependencySelections: [] },
          bob,
        );
        copyD = await get(copyD);
        assert.equal(
          (
            await client.query(
              "SELECT count(*)::text AS n FROM revision_dependencies WHERE revision_id=$1",
              [empty.value.id],
            )
          ).rows[0].n,
          "0",
        );
        await assert.rejects(
          content.linkComponent({
            actor: alice,
            input: {
              documentId: base.id,
              expectedRevisionId: base.headRevisionId,
              reference: "ws/components/selected",
              source: selection.source,
              dependencySelections: [],
            },
            ifMatch: aggregateEtag({
              tenantId,
              kind: "document",
              id: base.id,
              version: base.version,
            }),
            requestId: randomUUID(),
          }),
          code("invalid-input"),
        );
      },
    );
    await t.test(
      "equal bytes explicit current base appends without mutating origin; wrong/old/null bases deny",
      async () => {
        base = await get(base);
        const origin = copyD.lineage;
        const pub2 = await publish(base, alice, 2);
        const saved = await save(
          copyD,
          { yaml: "x: [", reviewBasePublicationId: pub2.id },
          bob,
        );
        assert.equal(saved.value.reviewBasePublicationId, pub2.id);
        assert.notEqual(saved.value.id, copyD.headRevisionId);
        copyD = await get(copyD);
        assert.deepEqual(copyD.lineage, origin);
        // A null base on a private copy is invalid input; the superseded
        // publication of the same target is a stale base (409).
        await assert.rejects(
          save(copyD, { reviewBasePublicationId: null }, bob),
          code("invalid-input"),
        );
        await assert.rejects(
          save(copyD, { reviewBasePublicationId: pub.id }, bob),
          code("stale-base"),
        );
      },
    );
    await t.test(
      "validation and catalog query have strict inputs, safe outputs, no writes",
      async () => {
        const before = await snapshot();
        assert.equal(
          (
            await query.validate({
              actor: alice,
              input: { yaml, schemaVersion: "1", dependencySelections: [] },
            })
          ).valid,
          true,
        );
        assert.equal(
          (
            await query.validate({
              actor: bob,
              input: {
                yaml: "x: [",
                schemaVersion: "1",
                dependencySelections: [],
              },
            })
          ).valid,
          false,
        );
        const resolved = await query.resolveCatalog({
          actor: alice,
          input: {
            scope: {
              type: "revision",
              documentId: base.id,
              revisionId: base.headRevisionId,
            },
            references: ["catalog/aws/lambda"],
            selections: [
              { kind: "catalog", reference: "catalog/aws/lambda", sources: [] },
            ],
          },
        });
        assert.equal(resolved.resolved[0].kind, "catalog");
        assert.equal(
          resolved.resolved[0].snapshot.catalogEntry.name,
          "aws/compute/lambda",
        );
        assert.equal(JSON.stringify(resolved).includes("documentId"), false);
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "whole catalog vendor candidate creates descriptor/registration atomically; conflict no rows",
      async () => {
        const d = (
          await createCatalog({
            kind: "catalog-entry",
            title: "Vendor metadata",
            catalogSource: {
              format: "atlas-catalog-v1",
              role: "vendor",
              vendor: "aws",
            },
            yaml: "\ufefflambda: {name: Governed Lambda}\r\n",
          })
        ).value;
        catalogVendor = d;
        assert.equal(d.kind, "catalog-entry");
        const before = await snapshot();
        await assert.rejects(
          createCatalog({
            kind: "catalog-entry",
            catalogSource: {
              format: "atlas-catalog-v1",
              role: "vendor",
              vendor: "aws",
            },
            yaml: "lambda: {name: Other}\n",
          }),
          code("catalog-slot-taken"),
        );
        assert.deepEqual(await snapshot(), before);
        // Outside Public/Catalog the same file is someone's own version and
        // claims nothing: the slot keeps its holder.
        const own = (
          await create({
            kind: "catalog-entry",
            catalogSource: {
              format: "atlas-catalog-v1",
              role: "vendor",
              vendor: "aws",
            },
            yaml: "lambda: {name: Own}\n",
          })
        ).value;
        assert.equal(own.kind, "catalog-entry");
        assert.equal(
          await holder({
            format: "atlas-catalog-v1",
            role: "vendor",
            vendor: "aws",
          }),
          d.id,
        );
        const selection = {
          kind: "catalog",
          reference: "catalog/aws/lambda",
          sources: [
            {
              descriptor: {
                format: "atlas-catalog-v1",
                role: "vendor",
                vendor: "aws",
              },
              source: {
                type: "revision",
                documentId: d.id,
                revisionId: d.headRevisionId,
              },
            },
          ],
        };
        const saved = await save(
          copyD,
          { yaml: "x: [", dependencySelections: [selection] },
          bob,
        );
        copyD = await get(copyD);
        assert.equal(saved.value.valid, false);
        const snapshots = (
          await client.query(
            "SELECT reference,catalog_entry FROM revision_catalog_snapshots WHERE revision_id=$1",
            [saved.value.id],
          )
        ).rows;
        assert.equal(snapshots.length, 1);
        assert.equal(snapshots[0].catalog_entry.label, "Governed Lambda");
        const result = await query.resolveCatalog({
          actor: alice,
          input: {
            scope: {
              type: "revision",
              documentId: base.id,
              revisionId: base.headRevisionId,
            },
            references: ["catalog/aws/lambda"],
            selections: [selection],
          },
        });
        assert.equal(
          result.resolved[0].snapshot.catalogEntry.label,
          "Governed Lambda",
        );
      },
    );
    await t.test(
      "a reference of a registered vendor needs no browser selection: create and save pin the registered source",
      async () => {
        const ref =
          'diagram: "1"\nnodes:\n  - id: root\n    ref: catalog/aws/lambda\nedges: []\n';
        const created = (await create({ yaml: ref, dependencySelections: [] }))
          .value;
        assert.equal(
          (
            await client.query("SELECT valid FROM revisions WHERE id=$1", [
              created.headRevisionId,
            ])
          ).rows[0].valid,
          true,
        );
        const pinned = async (revisionId) =>
          (
            await client.query(
              "SELECT s.provenance,s.catalog_entry->>'label' AS label,(SELECT count(*)::int FROM revision_catalog_sources c WHERE c.revision_id=s.revision_id AND c.reference=s.reference AND c.role='vendor' AND c.vendor='aws' AND c.document_id=$2) AS vendor_pins FROM revision_catalog_snapshots s WHERE s.revision_id=$1",
              [revisionId, catalogVendor.id],
            )
          ).rows;
        assert.deepEqual(await pinned(created.headRevisionId), [
          {
            provenance: "managed-catalog",
            label: "Governed Lambda",
            vendor_pins: 1,
          },
        ]);
        const saved = (
          await save(await get(created), {
            yaml: `${ref}# edited\n`,
          })
        ).value;
        assert.equal(saved.valid, true);
        assert.deepEqual(await pinned(saved.id), [
          {
            provenance: "managed-catalog",
            label: "Governed Lambda",
            vendor_pins: 1,
          },
        ]);
      },
    );
    await t.test(
      "opaque prepared create/save seam composes in service-owned transaction and forged handle fails",
      async () => {
        const handle = await content.preparedCommands.prepareCreate({
          actor: alice,
          input: {
            folderId: root.id,
            title: "Prepared",
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        });
        const created = await store.transaction((tx) =>
          content.preparedCommands.execute(tx, {
            actor: alice,
            prepared: handle,
          }),
        );
        assert.equal(created.value.title, "Prepared");
        await assert.rejects(
          store.transaction((tx) =>
            content.preparedCommands.execute(tx, {
              actor: alice,
              prepared: {},
            }),
          ),
          code("invalid-input"),
        );
        const before = await snapshot();
        await assert.rejects(
          store.transaction(async (tx) => {
            await content.preparedCommands.execute(tx, {
              actor: alice,
              prepared: handle,
            });
            throw Error("receipt failed");
          }),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "actual new-row policy denial and audit/outbox trigger failures rollback all provisional rows",
      async () => {
        const before = await snapshot();
        const realLoader = {
          async load(tx, input) {
            const { createFactsLoader } =
              await import("../../server/managed/facts.mjs");
            const f = await createFactsLoader({ tenantId }).load(tx, input);
            if (
              input.action === "document.write" &&
              f.documents[input.resource.id]?.title === "Deny new"
            ) {
              f.documents[input.resource.id].authorId = null;
              f.documents[input.resource.id].visibility = "private";
            }
            return f;
          },
        };
        const deny = createContentServices({
          ...settings,
          factsLoader: realLoader,
        });
        await assert.rejects(
          deny.create({
            actor: alice,
            input: {
              folderId: root.id,
              title: "Deny new",
              kind: "diagram",
              yaml,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          }),
        );
        assert.deepEqual(await snapshot(), before);
        for (const table of ["audit", "event_outbox"]) {
          await client.query(
            "CREATE OR REPLACE FUNCTION b3_fail() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'injected'; END$$",
          );
          await client.query(
            `CREATE TRIGGER b3_failure BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION b3_fail()`,
          );
          try {
            await assert.rejects(create({ title: "Atomic" }));
            assert.deepEqual(await snapshot(), before);
          } finally {
            await client.query(`DROP TRIGGER b3_failure ON ${table}`);
          }
        }
        await client.query("DROP FUNCTION b3_fail()");
      },
    );
    await t.test(
      "source grant revocation before final transaction denies prepared command; private source selection denied",
      async () => {
        const src = (
          await create({
            folderId: restricted.id,
            kind: "component",
            title: "Restricted source",
          })
        ).value;
        const selection = {
          kind: "diagram",
          reference: "ws/components/restricted",
          source: {
            type: "revision",
            documentId: src.id,
            revisionId: src.headRevisionId,
          },
        };
        await assert.rejects(
          save(copyD, { dependencySelections: [selection] }, bob),
          code("not-found"),
        );
        const handle = await content.preparedCommands.prepareCreate({
          actor: alice,
          input: {
            folderId: root.id,
            title: "Before revoke",
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections: [selection],
          },
          requestId: randomUUID(),
        });
        await store2.transaction(
          (tx) =>
            tx.documents.softDelete({
              id: src.id,
              expectedVersion: src.version,
              audit: audit(),
            }),
          { policyMutation: true },
        );
        const before = await snapshot();
        await assert.rejects(
          store.transaction((tx) =>
            content.preparedCommands.execute(tx, {
              actor: alice,
              prepared: handle,
            }),
          ),
        );
        assert.deepEqual(await snapshot(), before);
        base = await get(base);
        await assert.rejects(
          save(base, {
            dependencySelections: [
              {
                kind: "diagram",
                reference: "ws/components/private",
                source: {
                  type: "revision",
                  documentId: copyD.id,
                  revisionId: copyD.headRevisionId,
                },
              },
            ],
          }),
          code("not-found"),
        );
      },
    );
    await t.test(
      "two matching concurrent saves commit exactly once",
      async () => {
        const clean = (await create()).value;
        const results = await Promise.allSettled([
          save(clean, { yaml: yaml + "# one\n" }),
          save(clean, { yaml: yaml + "# two\n" }),
        ]);
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        assert.equal(
          (
            await client.query(
              "SELECT count(*)::text AS n FROM revisions WHERE document_id=$1",
              [clean.id],
            )
          ).rows[0].n,
          "2",
        );
      },
    );
    await t.test(
      "inclusive2Mbyte private source persists exact bytes; multibyte overflow rejects before mutation",
      async () => {
        const large = "#" + "x".repeat(1999999),
          saved = await save(copyD, { yaml: large }, bob);
        assert.equal(Buffer.byteLength(saved.value.yaml, "utf8"), 2000000);
        copyD = await get(copyD);
        assert.equal(
          (
            await client.query(
              "SELECT octet_length(source_bytes)::int AS n FROM revisions WHERE id=$1",
              [saved.value.id],
            )
          ).rows[0].n,
          2000000,
        );
        const before = await snapshot();
        await assert.rejects(
          save(copyD, { yaml: "é".repeat(1000001) }, bob),
          // G-CAPACITY document size: refused before validation (HTTP 413).
          code("content-too-large"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "publication backed by other author's private revision copies actual owning tuple without private authoring rights",
      async () => {
        const sourceRevision = copy.lineage.sourceRevisionId;
        await history
          .restore({
            actor: bob,
            documentId: copyD.id,
            input: {
              revisionId:
                copyD.headRevisionId === sourceRevision
                  ? copyD.headRevisionId
                  : copyD.lineage.sourceRevisionId,
              expectedRevisionId: copyD.headRevisionId,
              summary: "Invalid wrong owner",
            },
            ifMatch: aggregateEtag({
              tenantId,
              kind: "document",
              id: copyD.id,
              version: copyD.version,
            }),
            requestId: randomUUID(),
          })
          .then(
            () => assert.fail("Foreign revision restore must deny"),
            () => {},
          );
        const initial = (
          await history.scan({ actor: bob, documentId: copyD.id, limit: 100 })
        ).items.find((r) => r.parentRevisionId === null);
        const restored = await history.restore({
          actor: bob,
          documentId: copyD.id,
          input: {
            revisionId: initial.id,
            expectedRevisionId: copyD.headRevisionId,
            summary: "Restore valid",
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: copyD.id,
            version: copyD.version,
          }),
          requestId: randomUUID(),
        });
        copyD = await get(copyD);
        assert.equal(restored.value.valid, true);
        const selected = await publish(copyD, bob, 3);
        base = await get(base);
        const copied = await content.copy({
            actor: alice,
            input: { sourcePublicationId: selected.id, title: "Chosen title" },
            requestId: randomUUID(),
          }),
          d = await get({ id: copied.value.documentId });
        assert.equal(d.title, "Chosen title");
        assert.equal(d.lineage.sourceDocumentId, base.id);
        assert.equal(d.lineage.sourceRevisionId, copyD.headRevisionId);
        const r = await history.revision({
          actor: alice,
          documentId: d.id,
          revisionId: d.headRevisionId,
        });
        assert.equal(r.yaml, restored.value.yaml);
        await assert.rejects(
          history.revision({
            actor: alice,
            documentId: copyD.id,
            revisionId: copyD.headRevisionId,
          }),
          code("not-found"),
        );
      },
    );
    await t.test(
      "whole hierarchy/parts create and cross-vendor implicit-icon pins constrain invalid private consumer",
      async () => {
        const desc = (role, vendor = null) => ({
            format: "atlas-catalog-v1",
            role,
            vendor,
          }),
          source = (d) => ({
            type: "revision",
            documentId: d.id,
            revisionId: d.headRevisionId,
          }),
          vendor = {
            descriptor: desc("vendor", "aws"),
            source: source(catalogVendor),
          };
        const h = (
          await createCatalog({
            kind: "catalog-entry",
            catalogSource: desc("hierarchy"),
            title: "Hierarchy",
            yaml: "version: 1\nfolders: {aws/compute: Compute, fresh/products: Products}\nentries: {aws/lambda: aws/compute, fresh/preset: fresh/products}\n",
            dependencySelections: [
              {
                kind: "catalog",
                reference: "catalog/aws/lambda",
                sources: [vendor],
              },
            ],
          })
        ).value;
        const hierarchy = { descriptor: desc("hierarchy"), source: source(h) },
          parts = (
            await createCatalog({
              kind: "catalog-entry",
              catalogSource: desc("parts", "fresh"),
              title: "Parts",
              yaml: "preset: {icon: aws/lambda, name: Governed preset}\n",
              dependencySelections: [
                {
                  kind: "catalog",
                  reference: "catalog/aws/lambda",
                  sources: [vendor, hierarchy],
                },
              ],
            })
          ).value;
        const selection = {
          kind: "catalog",
          reference: "catalog/fresh/preset",
          sources: [
            vendor,
            hierarchy,
            { descriptor: desc("parts", "fresh"), source: source(parts) },
          ],
        };
        const saved = await save(
          copyD,
          { yaml: "x: [", dependencySelections: [selection] },
          bob,
        );
        copyD = await get(copyD);
        assert.equal(saved.value.valid, false);
        const snapshots = (
          await client.query(
            "SELECT reference FROM revision_catalog_snapshots WHERE revision_id=$1 ORDER BY reference",
            [saved.value.id],
          )
        ).rows.map((row) => row.reference);
        assert.deepEqual(snapshots, [
          "catalog/aws/compute/lambda",
          "catalog/fresh/products/preset",
        ]);
        const roles = (
          await client.query(
            "SELECT role FROM revision_catalog_sources WHERE revision_id=$1 AND reference='catalog/fresh/products/preset' ORDER BY role",
            [saved.value.id],
          )
        ).rows.map((row) => row.role);
        assert.deepEqual(roles, ["hierarchy", "parts", "vendor"]);
        // The helper's complete whole-file context must round-trip through actual services.
        const updatedHierarchy = (
          await save(h, {
            yaml: "version: 1\nfolders: {aws/compute: Compute, fresh/products: Products, roundtrip/products: Products}\nentries: {aws/lambda: aws/compute, fresh/preset: fresh/products, roundtrip/one: roundtrip/products, roundtrip/two: roundtrip/products}\n",
          })
        ).value;
        const hierarchyCurrent = {
          descriptor: desc("hierarchy"),
          source: {
            type: "revision",
            documentId: h.id,
            revisionId: updatedHierarchy.id,
          },
        };
        const azureIcon = Object.keys(engine.ICON_INDEX).find((name) =>
          name.startsWith("azure/"),
        );
        assert.ok(azureIcon);
        const azure = (
          await createCatalog({
            kind: "catalog-entry",
            catalogSource: desc("vendor", "azure"),
            yaml: `${azureIcon.split("/")[1]}: {name: Azure}\n`,
            dependencySelections: [
              {
                kind: "catalog",
                reference: "catalog/aws/compute/lambda",
                sources: [vendor, hierarchyCurrent],
              },
            ],
          })
        ).value;
        const azurePublication = await publish(azure);
        const azureContext = {
          descriptor: desc("vendor", "azure"),
          source: { type: "publication", publicationId: azurePublication.id },
        };
        const roundtrip = (
          await createCatalog({
            kind: "catalog-entry",
            catalogSource: desc("parts", "roundtrip"),
            yaml: `one: {icon: aws/lambda}\ntwo: {icon: ${azureIcon}}\n`,
            dependencySelections: [
              {
                kind: "catalog",
                reference: "catalog/aws/compute/lambda",
                sources: [vendor, hierarchyCurrent],
              },
              {
                kind: "catalog",
                reference: `catalog/${azureIcon}`,
                sources: [azureContext, hierarchyCurrent],
              },
            ],
          })
        ).value;
        const context = [
          vendor,
          azureContext,
          hierarchyCurrent,
          { descriptor: desc("parts", "roundtrip"), source: source(roundtrip) },
        ];
        const tuples = [
          catalogVendor,
          azure,
          { id: h.id, headRevisionId: updatedHierarchy.id },
          roundtrip,
        ];
        const rawSources = await Promise.all(
          context.map(async (item, i) => {
            const r = await history.revision({
              actor: alice,
              documentId: tuples[i].id,
              revisionId: tuples[i].headRevisionId,
            });
            return {
              descriptor: item.descriptor,
              documentId: tuples[i].id,
              revisionId: r.id,
              yamlText: r.yaml,
              contentHash: r.contentHash,
              authority:
                item.source.type === "publication"
                  ? {
                      type: "publication",
                      publicationId: azurePublication.id,
                      targetDocumentId: azure.id,
                    }
                  : { type: "direct" },
            };
          }),
        );
        const slots = await store.read((tx) =>
          tx.readModels.catalogs.readRegistrationSlots({
            tenantId,
            descriptors: [
              desc("hierarchy"),
              ...["aws", "azure", "roundtrip"].flatMap((v) => [
                desc("vendor", v),
                desc("parts", v),
              ]),
            ],
            maxSlots: 7,
          }),
        );
        const enumerated = await catalogCompatibility.enumerateCatalogNamespace(
          {
            namespace: "roundtrip",
            sources: rawSources,
            registrationSnapshot: registrationNamespace(slots.slots),
            iconIndexHash: hashMetadata({
              index: engine.ICON_INDEX,
              names: [...engine.ICON_NAMES].sort(),
            }),
            afterReference: null,
            limit: 100,
          },
        );
        assert.equal(enumerated.status, "ready");
        assert.equal(enumerated.items.length, 2);
        let consumer = (await create()).value;
        for (const entry of enumerated.items) {
          const selection = {
            kind: "catalog",
            reference: entry.canonicalReference,
            sources: entry.selectionContext.map((c) => ({
              descriptor: c.descriptor,
              source:
                c.authority.type === "publication"
                  ? {
                      type: "publication",
                      publicationId: c.authority.publicationId,
                    }
                  : {
                      type: "revision",
                      documentId: c.documentId,
                      revisionId: c.revisionId,
                    },
            })),
          };
          assert.equal(selection.sources.length, 4);
          const resolved = await query.resolveCatalog({
            actor: alice,
            input: {
              scope: {
                type: "revision",
                documentId: consumer.id,
                revisionId: consumer.headRevisionId,
              },
              references: [selection.reference],
              selections: [selection],
            },
          });
          assert.equal(resolved.resolved.length, 1);
          const saved = (
            await save(consumer, {
              yaml: `diagram: "1"\nnodes: [{id: root, ref: ${selection.reference}}]\nedges: []\n`,
              dependencySelections: [selection],
            })
          ).value;
          consumer = await get(consumer);
          const pins = (
            await client.query(
              "SELECT role,vendor,document_id,revision_id FROM revision_catalog_sources WHERE revision_id=$1 AND reference=$2 ORDER BY role,vendor",
              [saved.id, entry.canonicalReference],
            )
          ).rows;
          assert.deepEqual(
            pins.map((p) => [p.role, p.vendor]),
            entry.sourcePins
              .map((p) => [p.role, p.vendor])
              .sort(
                (a, b) =>
                  a[0].localeCompare(b[0]) ||
                  String(a[1]).localeCompare(String(b[1])),
              ),
          );
          assert.equal(pins.filter((p) => p.role === "vendor").length, 1);
          const beforeUnrelated = await snapshot();
          const unrelated = {
            ...selection,
            sources: [
              ...selection.sources,
              { descriptor: desc("parts", "fresh"), source: source(parts) },
            ],
          };
          await assert.rejects(
            query.resolveCatalog({
              actor: alice,
              input: {
                references: [selection.reference],
                selections: [unrelated],
              },
            }),
            code("invalid-input"),
          );
          // In a save the same selection is a catalog refusal: validation failed, with a
          // diagnostic naming the reference and the source to remove.
          await assert.rejects(
            save(consumer, { dependencySelections: [unrelated] }),
            (e) =>
              e.code === "invalid-content" &&
              e.diagnostics.some(
                (d) =>
                  d.message.includes(selection.reference) &&
                  d.message.includes(
                    'the catalog source {role: "parts", vendor: "fresh"} is pinned for it but is not part of its catalog context',
                  ),
              ),
          );
          assert.deepEqual(await snapshot(), beforeUnrelated);
        }
        const captured = await content.preparedCommands.prepareSave({
          actor: bob,
          documentId: copyD.id,
          input: {
            expectedRevisionId: copyD.headRevisionId,
            yaml: "x: [",
            schemaVersion: "1",
            summary: "",
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: copyD.id,
            version: copyD.version,
          }),
          requestId: randomUUID(),
        });
        const latestHierarchy = await get(h);
        // DG-129: h holds the hierarchy slot, and a registered catalog entry
        // stays live until its slot is released, as trashing it does.
        await store2.transaction(
          async (tx) => {
            await tx.catalogs.release({ documentId: h.id, audit: audit() });
            await tx.documents.softDelete({
              id: h.id,
              expectedVersion: latestHierarchy.version,
              audit: audit(),
            });
          },
          { policyMutation: true },
        );
        const before = await snapshot();
        await assert.rejects(
          history.revision({
            actor: bob,
            documentId: copyD.id,
            revisionId: copyD.headRevisionId,
          }),
        );
        await assert.rejects(
          store.transaction((tx) =>
            content.preparedCommands.execute(tx, {
              actor: bob,
              prepared: captured,
            }),
          ),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "exact historic same-document asset reuse and owner-link capacity, foreign/unlinked IDs deny",
      async () => {
        const asset = await store.transaction((tx) =>
          tx.assets.createValidated({
            objectKey: randomUUID(),
            contentHash: "sha256:" + "a".repeat(64),
            byteLength: 4,
            contentType: "image/png",
          }),
        );
        const d = await store.transaction((tx) =>
          tx.documents.createWithRevision({
            folderId: root.id,
            ownerId: alice.id,
            title: "Asset owner",
            kind: "diagram",
            visibility: "shared",
            revision: {
              sourceBytes: Buffer.from(yaml),
              actorId: alice.id,
              schemaVersion: "1",
              rendererVersion: "fixture",
              valid: true,
              reviewBasePublicationId: null,
              assetIds: [asset.id],
            },
            audit: audit(),
          }),
        );
        await save(d, { assetIds: [] });
        let current = await get(d);
        const reused = await save(current, { assetIds: [asset.id] });
        current = await get(d);
        assert.equal(
          (
            await client.query(
              "SELECT count(*)::text AS n FROM revision_assets WHERE revision_id=$1 AND asset_id=$2",
              [reused.value.id, asset.id],
            )
          ).rows[0].n,
          "1",
        );
        const links = await store.read((tx) =>
          tx.readModels.assets.listDocumentRevisionLinks({
            tenantId,
            documentId: d.id,
            assetId: asset.id,
            maxLinks: 2,
          }),
        );
        assert.equal(links.length, 2);
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.assets.listDocumentRevisionLinks({
              tenantId,
              documentId: d.id,
              assetId: asset.id,
              maxLinks: 1,
            }),
          ),
          code("read-budget-exceeded"),
        );
        assert.deepEqual(
          await store.read((tx) =>
            tx.readModels.assets.listDocumentRevisionLinks({
              tenantId,
              documentId: base.id,
              assetId: asset.id,
              maxLinks: 2,
            }),
          ),
          [],
        );
        await assert.rejects(
          store.read((tx) =>
            tx.readModels.assets.listDocumentRevisionLinks({
              tenantId: randomUUID(),
              documentId: d.id,
              assetId: asset.id,
              maxLinks: 2,
            }),
          ),
        );
        const before = await snapshot();
        await assert.rejects(
          save(base, { assetIds: [asset.id] }),
          code("not-found"),
        );
        await assert.rejects(
          save(current, { assetIds: [randomUUID()] }),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "historic asset source revocation denies replacement and rolls back clean current head",
      async () => {
        const src = (
            await create({ folderId: restricted.id, kind: "component" })
          ).value,
          hash = (
            await client.query(
              "SELECT content_hash FROM revisions WHERE id=$1",
              [src.headRevisionId],
            )
          ).rows[0].content_hash;
        const asset = await store.transaction((tx) =>
          tx.assets.createValidated({
            objectKey: randomUUID(),
            contentHash: "sha256:" + "b".repeat(64),
            byteLength: 4,
            contentType: "image/png",
          }),
        );
        let d = await store.transaction((tx) =>
          tx.documents.createWithRevision({
            folderId: root.id,
            ownerId: alice.id,
            title: "Historical asset sources",
            kind: "diagram",
            visibility: "shared",
            revision: {
              sourceBytes: Buffer.from(yaml),
              actorId: alice.id,
              schemaVersion: "1",
              rendererVersion: "fixture",
              valid: true,
              reviewBasePublicationId: null,
              assetIds: [asset.id],
              dependencies: [
                {
                  kind: "diagram",
                  reference: "ws/components/asset-source",
                  documentId: src.id,
                  revisionId: src.headRevisionId,
                  contentHash: hash,
                  authority: { type: "direct" },
                },
              ],
            },
            audit: audit(),
          }),
        );
        await save(d, { dependencySelections: [], assetIds: [] });
        d = await get(d);
        await store2.transaction(
          (tx) =>
            tx.documents.softDelete({
              id: src.id,
              expectedVersion: src.version,
              audit: audit(),
            }),
          { policyMutation: true },
        );
        const clean = (await create()).value;
        // A readable clean historical revision cannot bypass an inaccessible write head.
        // Fixture append uses the exact source while its later tombstone remains authoritative.
        const blocked = await store.transaction((tx) =>
          tx.documents.append({
            documentId: clean.id,
            expectedHeadRevisionId: clean.headRevisionId,
            expectedVersion: clean.version,
            revision: {
              sourceBytes: Buffer.from(yaml),
              actorId: alice.id,
              schemaVersion: "1",
              rendererVersion: "fixture",
              valid: true,
              reviewBasePublicationId: null,
              dependencies: [
                {
                  kind: "diagram",
                  reference: "ws/components/current-head",
                  documentId: src.id,
                  revisionId: src.headRevisionId,
                  contentHash: hash,
                  authority: { type: "direct" },
                },
              ],
            },
            audit: audit(),
          }),
        );
        assert.ok(
          await history.revision({
            actor: alice,
            documentId: clean.id,
            revisionId: clean.headRevisionId,
          }),
        );
        const deniedBefore = await snapshot();
        await assert.rejects(
          history.restore({
            actor: alice,
            documentId: clean.id,
            input: {
              revisionId: clean.headRevisionId,
              expectedRevisionId: blocked.headRevisionId,
              summary: "Cannot bypass head",
            },
            ifMatch: aggregateEtag({
              tenantId,
              kind: "document",
              id: clean.id,
              version: (await get(clean)).version,
            }),
            requestId: randomUUID(),
          }),
        );
        assert.deepEqual(await snapshot(), deniedBefore);
        const before = await snapshot();
        await assert.rejects(save(d, { assetIds: [asset.id] }));
        assert.deepEqual(await snapshot(), before);
        assert.ok(
          await history.revision({
            actor: alice,
            documentId: d.id,
            revisionId: d.headRevisionId,
          }),
        );
      },
    );
    await t.test(
      "service captures exact request before asynchronous compiler preparation",
      async () => {
        const started = deferred(),
          release = deferred(),
          captured = createContentServices({
            ...settings,
            contentCompatibility: {
              async inspectContent(input) {
                started.resolve();
                await release.promise;
                return contentCompatibility.inspectContent(input);
              },
              catalogReferencesOf: (text) =>
                contentCompatibility.catalogReferencesOf(text),
            },
          });
        const input = {
          folderId: root.id,
          title: "Captured title",
          kind: "diagram",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        };
        const pending = captured.create({
          actor: alice,
          input,
          requestId: randomUUID(),
        });
        await started.promise;
        input.yaml = "unvalidated: [";
        input.title = "Changed after capture";
        release.resolve();
        const result = await pending;
        assert.equal(result.value.title, "Captured title");
        const r = await history.revision({
          actor: alice,
          documentId: result.value.id,
          revisionId: result.value.headRevisionId,
        });
        assert.equal(r.yaml, yaml);
        assert.equal(r.valid, true);
      },
    );
    await t.test(
      "restore captures strict request before historical authorization await",
      async () => {
        const oldYaml =
          'diagram: "1"\nnodes: [{id: historical, ref: ws/components/restore-source}]\nedges: []\n';
        const sourceRevision = await history.revision({
          actor: alice,
          documentId: component.id,
          revisionId: component.headRevisionId,
        });
        const asset = await store.transaction((tx) =>
          tx.assets.createValidated({
            objectKey: randomUUID(),
            contentHash: "sha256:" + "c".repeat(64),
            byteLength: 4,
            contentType: "image/png",
          }),
        );
        const d = await store.transaction((tx) =>
          tx.documents.createWithRevision({
            folderId: root.id,
            ownerId: alice.id,
            title: "Restore capture",
            kind: "diagram",
            visibility: "shared",
            revision: {
              sourceBytes: Buffer.from(oldYaml),
              actorId: alice.id,
              schemaVersion: "1",
              rendererVersion: "fixture",
              valid: true,
              reviewBasePublicationId: null,
              assetIds: [asset.id],
              dependencies: [
                {
                  kind: "diagram",
                  reference: "ws/components/restore-source",
                  documentId: component.id,
                  revisionId: sourceRevision.id,
                  contentHash: sourceRevision.contentHash,
                  authority: { type: "direct" },
                },
              ],
            },
            audit: audit(),
          }),
        );
        await save(d, {
          yaml: 'diagram: "1"\nnodes: [{id: current}]\nedges: []\n',
          dependencySelections: [],
          assetIds: [],
        });
        const current = await get(d),
          started = deferred(),
          release = deferred();
        let blocked = false;
        const wrapped = {
          ...store,
          read(fn) {
            return store.read((tx) =>
              fn({
                ...tx,
                readModels: {
                  ...tx.readModels,
                  withMetadataBudget(budget) {
                    const reads = tx.readModels.withMetadataBudget(budget);
                    return {
                      ...reads,
                      revisions: {
                        ...reads.revisions,
                        async getCompleteRecord(input) {
                          const result =
                            await reads.revisions.getCompleteRecord(input);
                          if (
                            !blocked &&
                            input.revisionId === d.headRevisionId
                          ) {
                            blocked = true;
                            started.resolve();
                            await release.promise;
                          }
                          return result;
                        },
                      },
                    };
                  },
                },
              }),
            );
          },
        };
        const restoredContent = createContentServices({
          ...settings,
          store: wrapped,
        });
        const request = {
          revisionId: d.headRevisionId,
          expectedRevisionId: current.headRevisionId,
          summary: "Original restore summary",
        };
        const pending = restoredContent.restoreRevision({
          actor: alice,
          documentId: d.id,
          input: request,
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: d.id,
            version: current.version,
          }),
          requestId: randomUUID(),
        });
        await started.promise;
        request.revisionId = current.headRevisionId;
        request.expectedRevisionId = d.headRevisionId;
        request.summary = "Mutated summary";
        release.resolve();
        const result = (await pending).value;
        assert.equal(result.yaml, oldYaml);
        assert.equal(result.restoredFromRevisionId, d.headRevisionId);
        assert.equal(result.parentRevisionId, current.headRevisionId);
        assert.equal(result.summary, "Original restore summary");
        assert.deepEqual(
          (
            await client.query(
              "SELECT asset_id FROM revision_assets WHERE revision_id=$1",
              [result.id],
            )
          ).rows.map((r) => r.asset_id),
          [asset.id],
        );
        assert.deepEqual(
          (
            await client.query(
              "SELECT reference,document_id AS source_document_id,dependency_revision_id AS source_revision_id FROM revision_dependencies WHERE revision_id=$1",
              [result.id],
            )
          ).rows,
          [
            {
              reference: "ws/components/restore-source",
              source_document_id: component.id,
              source_revision_id: sourceRevision.id,
            },
          ],
        );
      },
    );
    await t.test(
      "history keyset preserves microsecond timestamp and UUID ties",
      async () => {
        const d = (await create()).value,
          ids = [randomUUID(), randomUUID(), randomUUID()],
          times = [
            "2030-01-01T00:00:00.000100Z",
            "2030-01-01T00:00:00.000150Z",
            "2030-01-01T00:00:00.000150Z",
          ];
        await store.transaction(async (tx) => {
          let parent = d.headRevisionId,
            version = BigInt(d.version);
          for (let i = 0; i < ids.length; i++) {
            await tx.query(
              "INSERT INTO revisions(id,document_id,parent_revision_id,actor_id,created_at,source_bytes,content_hash,schema_version,renderer_version,summary,valid,diagnostics,review_target_id,review_base_publication_id) VALUES($1,$2,$3,$4,$5,$6,$7,'1','fixture','',true,'[]',$2,NULL)",
              [
                ids[i],
                d.id,
                parent,
                alice.id,
                times[i],
                Buffer.from(yaml),
                "sha256:" + createHash("sha256").update(yaml).digest("hex"),
              ],
            );
            version++;
            await tx.query(
              "UPDATE documents SET head_revision_id=$2,version=version+1 WHERE id=$1",
              [d.id, ids[i]],
            );
            await tx.audit.append({
              ...audit(),
              resourceId: d.id,
              resourceVersion: version.toString(),
            });
            parent = ids[i];
          }
        });
        const expected = (
            await client.query(
              "SELECT id FROM revisions WHERE document_id=$1 ORDER BY created_at DESC,id DESC",
              [d.id],
            )
          ).rows.map((r) => r.id),
          got = [];
        let position = null;
        do {
          const page = await history.scan({
            actor: alice,
            documentId: d.id,
            position,
            limit: 1,
          });
          got.push(...page.items.map((r) => r.id));
          if (page.nextPosition)
            assert.match(page.nextPosition.createdAt, /\.[0-9]{6}Z$/);
          position = page.nextPosition;
        } while (position);
        assert.deepEqual(got, expected);
        assert.equal(new Set(got).size, 4);
      },
    );
    await t.test(
      "bounded chronological pages enumerate more than1000 saved revisions without all-history loading",
      async () => {
        let d = (await create()).value;
        await store.transaction(async (tx) => {
          for (let i = 0; i < 1001; i++)
            d = await tx.documents.append({
              documentId: d.id,
              expectedHeadRevisionId: d.headRevisionId,
              expectedVersion: String(d.version),
              revision: {
                sourceBytes: Buffer.from("diagram: 1\nnodes: []\n"),
                actorId: alice.id,
                schemaVersion: "1",
                rendererVersion: "fixture",
                valid: true,
                reviewBasePublicationId: null,
              },
              audit: audit(),
            });
        });
        let position = null,
          count = 0;
        const seen = new Set();
        do {
          const page = await history.scan({
            actor: alice,
            documentId: d.id,
            position,
            limit: 100,
          });
          for (const r of page.items) {
            assert.equal(seen.has(r.id), false);
            seen.add(r.id);
          }
          count += page.items.length;
          position = page.nextPosition;
        } while (position);
        assert.equal(count, 1002);
      },
    );
    await t.test(
      "a session revoked while a save waits for its document lock fails the save (DG-342)",
      async () => {
        const waiter = await actor("Waiter"),
          place = await folder("Revoked while waiting", [
            [alice, "folder-owner"],
            [waiter, "contributor"],
          ]),
          d = (await create({ folderId: place.id }, waiter)).value;
        const handle = await content.preparedCommands.prepareSave({
          actor: waiter,
          documentId: d.id,
          input: {
            expectedRevisionId: d.headRevisionId,
            yaml: `${yaml}# saved\r\n`,
            schemaVersion: "1",
            summary: "",
            dependencySelections: [],
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: d.id,
            version: d.version,
          }),
          requestId: randomUUID(),
        });
        // Another transaction holds the document row, so the save waits in
        // its row lock with a valid session.
        const holder = new pg.Client({ connectionString: connection.href });
        await holder.connect();
        let command;
        try {
          await holder.query("BEGIN");
          await holder.query(
            "SELECT id FROM documents WHERE id=$1 FOR UPDATE",
            [d.id],
          );
          command = store.transaction((tx) =>
            content.preparedCommands.execute(tx, {
              actor: waiter,
              prepared: handle,
            }),
          );
          command.catch(() => {});
          let waiting = 0;
          for (let i = 0; i < 200 && !waiting; i++) {
            if (i > 0) await new Promise((r) => setTimeout(r, 10));
            waiting = (
              await client.query(
                "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1 AND pid<>$2 AND wait_event_type='Lock' AND query LIKE 'SELECT id FROM documents WHERE id=%FOR UPDATE'",
                [db, holder.processID],
              )
            ).rows[0].n;
          }
          assert.equal(waiting, 1, "the save waits for the document lock");
          await client.query(
            "UPDATE sessions SET revoked_at=clock_timestamp(),version=version+1 WHERE id=$1",
            [waiter.sessionId],
          );
        } finally {
          await holder.query("ROLLBACK").catch(() => {});
          await holder.end();
        }
        await assert.rejects(command, code("authentication-required"));
        assert.equal(
          (
            await client.query(
              "SELECT head_revision_id FROM documents WHERE id=$1",
              [d.id],
            )
          ).rows[0].head_revision_id,
          d.headRevisionId,
        );
      },
    );
    await t.test(
      "policy SHARE command blocks UPDATE revocation; later reads deny using deterministic two-client barrier",
      async () => {
        const target = (await create()).value,
          started = deferred(),
          release = deferred(),
          acquired = deferred();
        const handle = await content.preparedCommands.prepareCreate({
          actor: alice,
          input: {
            folderId: root.id,
            title: "Barrier",
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        });
        const command = store.transaction(async (tx) => {
          started.resolve();
          await release.promise;
          return content.preparedCommands.execute(tx, {
            actor: alice,
            prepared: handle,
          });
        });
        await started.promise;
        const revoke = store2.transaction(
          async (tx) => {
            acquired.resolve();
            await tx.sessions.revoke({ id: alice.sessionId });
          },
          { policyMutation: true },
        );
        for (let i = 0; i < 100; i++) {
          const waiting = (
            await client.query(
              "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%policy_state%'",
              [db],
            )
          ).rows[0].n;
          if (waiting) {
            release.resolve();
            break;
          }
          if (i === 99) {
            release.resolve();
            throw Error("No real policy lock barrier");
          }
        }
        assert.ok((await command).value.id);
        await revoke;
        await acquired.promise;
        await assert.rejects(
          history.revision({
            actor: alice,
            documentId: target.id,
            revisionId: target.headRevisionId,
          }),
          code("authentication-required"),
        );
      },
    );
    await t.test(
      "all committed revisions have permanent seals; schema/checksums remain version5",
      async () => {
        assert.equal(
          (
            await client.query(
              "SELECT count(*)::text AS n FROM revisions r LEFT JOIN revision_manifest_seals s ON s.revision_id=r.id WHERE s.revision_id IS NULL",
            )
          ).rows[0].n,
          "0",
        );
        assert.deepEqual(
          await migrateManaged({
            connectionString: connection.href,
            ssl: false,
          }),
          NO_MIGRATION,
        );
        await assert.rejects(
          history.revision({
            actor: stranger,
            documentId: base.id,
            revisionId: base.headRevisionId,
          }),
        );
        assert.equal(
          (
            await client.query(
              "SELECT count(*)::text AS n FROM schema_migrations",
            )
          ).rows[0].n,
          String(SUPPORTED_SCHEMA_VERSION),
        );
      },
    );
    // Factory-owned source evidence cannot be supplied as caller authority.
    const selections = createSourceSelection(settings);
    await assert.rejects(
      store.read(async (tx) =>
        selections.recheck(tx, { actor: bob, state: {}, prepared: {} }),
      ),
      code("invalid-input"),
    );
  } finally {
    await store?.close();
    await store2?.close();
    await client?.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  }
});
