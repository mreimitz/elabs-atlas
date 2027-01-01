import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import {
  mkdtemp,
  rm,
  mkdir,
  copyFile,
  readdir,
  readFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  NO_MIGRATION,
  SUPPORTED_SCHEMA_VERSION,
  addFixtureSubjectColumns,
  dropFixtureSubjectColumns,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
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
test("B4 actual PostgreSQL review decisions and atomic publication", async (t) => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_b4_${randomUUID().replaceAll("-", "")}`,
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
    temp = await mkdtemp(join(tmpdir(), "atlas-b4-"));
    const oldMigrations = join(temp, "schema5");
    await mkdir(oldMigrations);
    const schema5Files = (await readdir("server/managed/migrations"))
      .filter((file) => /^00[1-5]-/.test(file))
      .sort();
    for (const file of schema5Files)
      await copyFile(
        join("server/managed/migrations", file),
        join(oldMigrations, file),
      );
    assert.deepEqual(
      await migrateManaged({
        connectionString: connection.href,
        ssl: false,
        directory: oldMigrations,
      }),
      prefixMigration(schema5Files),
    );
    assert.equal(schema5Files.length, 5);
    // Today's session recheck reads the whole subject row (see addFixtureSubjectColumns).
    await addFixtureSubjectColumns(client);
    store = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    store2 = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    assert.equal(await store.ready(), false);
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
    // Public/Catalog, where only administrators write and review (DG-126,
    // DG-127). Alice and Bob are administrators, so the catalog test below
    // publishes its entry there; outside the Public area the group changes
    // nothing.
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
    const root = await folder("Root");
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
      review = createReviewServices(settings),
      reads = createManagedReadServices(settings),
      review2 = createReviewServices({ ...settings, store: store2 });
    const yaml =
      '\ufeff# Exact\r\ndiagram: "1"\r\nnodes:\r\n  - id: root # Ω  \r\nedges: []\r\n';
    const create = (extras = {}, who = alice) =>
      content.create({
        actor: who,
        input: {
          folderId: root.id,
          title: "Reviewed title",
          kind: "diagram",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
          ...extras,
        },
        requestId: randomUUID(),
      });
    const get = (d) =>
      store.read((tx) =>
        tx.readModels.documents.getProjectionRecord({ tenantId, id: d.id }),
      );
    const etag = (kind, d) =>
      aggregateEtag({ tenantId, kind, id: d.id, version: d.version ?? "1" });
    const submit = (d, who = alice, target = d) =>
      review.submit({
        actor: who,
        input: {
          targetDocumentId: target.id,
          submittedDocumentId: d.id,
          submittedRevisionId: d.headRevisionId,
          expectedPublicationId: target.publicationId,
          summary: "Summary\n ",
        },
        requestId: randomUUID(),
      });
    const approvalArgs = (p, who = alice, key = randomUUID()) => ({
      actor: who,
      proposalId: p.id,
      input: {
        expectedPublicationId: p.expectedPublicationId,
        submittedRevisionId: p.submittedRevisionId,
        comment: "Approved\n ",
      },
      ifMatch: etag("proposal", p),
      idempotencyKey: key,
      requestId: randomUUID(),
    });
    const save = (d, extras = {}, who = alice) =>
      content.save({
        actor: who,
        documentId: d.id,
        input: {
          expectedRevisionId: d.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary: "later",
          ...extras,
        },
        ifMatch: etag("document", d),
        requestId: randomUUID(),
      });
    async function snapshot() {
      return (
        await client.query(
          "SELECT (SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM documents d) AS documents,(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM proposals p) AS proposals,(SELECT count(*)::text FROM publications) AS publications,(SELECT count(*)::text FROM review_approval_receipts) AS receipts,(SELECT count(*)::text FROM idempotency_results) AS keys,(SELECT count(*)::text FROM audit) AS audit,(SELECT count(*)::text FROM event_outbox) AS events,(SELECT sequence::text FROM event_clock) AS clock,(SELECT epoch::text FROM policy_state) AS epoch",
        )
      ).rows[0];
    }
    // A recorded legacy approved row without a publication was legal under schema5.
    const legacyD = (await create()).value,
      legacyP = await submit(legacyD);
    await store.transaction(async (tx) => {
      await tx.query(
        "UPDATE proposals SET status='approved',decision_actor_id=$2,decision_at=clock_timestamp(),decision_comment='',version=version+1 WHERE id=$1",
        [legacyP.id, alice.id],
      );
      await tx.audit.append({
        ...audit(),
        resourceId: legacyP.id,
        resourceVersion: "2",
      });
    });
    const beforeUpgrade = (
        await client.query(
          "SELECT to_jsonb(p) AS proposal FROM proposals p WHERE id=$1",
          [legacyP.id],
        )
      ).rows[0],
      priorChecks = (
        await client.query(
          "SELECT version,checksum FROM schema_migrations ORDER BY version",
        )
      ).rows;
    await t.test(
      "005→006 upgrade/rerun/prior checksums, legacy unchanged, schema5 image negative",
      async () => {
        await dropFixtureSubjectColumns(client);
        assert.deepEqual(
          await migrateManaged({
            connectionString: connection.href,
            ssl: false,
          }),
          migratedFrom(5),
        );
        assert.deepEqual(
          await migrateManaged({
            connectionString: connection.href,
            ssl: false,
          }),
          NO_MIGRATION,
        );
        assert.equal(await store.ready(), true);
        assert.deepEqual(
          (
            await client.query(
              "SELECT version,checksum FROM schema_migrations WHERE version<=5 ORDER BY version",
            )
          ).rows,
          priorChecks,
        );
        // Every value is unchanged; the only additions are migration 021's
        // columns (DG-128), empty for a document proposal, its generated
        // publication key, which names the target and submitted revision,
        // migration 037's approved revision (DG-181), migration 098's
        // resealed revision (DG-437) and migration 178's redraw (DG-610),
        // empty.
        const legacy = beforeUpgrade.proposal;
        assert.deepEqual(
          (
            await client.query(
              "SELECT to_jsonb(p) AS proposal FROM proposals p WHERE id=$1",
              [legacyP.id],
            )
          ).rows[0],
          {
            proposal: {
              ...legacy,
              target_folder_id: null,
              created_document_id: null,
              created_revision_id: null,
              approved_revision_id: null,
              resealed_revision_id: null,
              redraw_design: null,
              publication_document_id: legacy.target_document_id,
              publication_revision_document_id: legacy.submitted_document_id,
              publication_revision_id: legacy.submitted_revision_id,
            },
          },
        );
        // Migration 178 (DG-610): the redraw is a design's name, and it stands
        // beside no reseal (the CHECK); it never changes after the proposal
        // was sent (the trigger). Each case is rolled back.
        const rolledBack = async (work) => {
          await client.query("BEGIN");
          try {
            await work();
          } finally {
            await client.query("ROLLBACK");
          }
        };
        // Another proposal of the legacy document's first revision, on itself.
        const insertProposal = (redrawDesign, resealedRevisionId = null) =>
          client.query(
            "INSERT INTO proposals(id,target_document_id,submitted_document_id,submitted_revision_id,author_id,status,comment,redraw_design,resealed_revision_id) VALUES($1,$2,$2,$3,$4,'submitted','',$5,$6)",
            [
              randomUUID(),
              legacyD.id,
              legacyD.headRevisionId,
              alice.id,
              redrawDesign,
              resealedRevisionId,
            ],
          );
        // The controls: a design's name alone is stored; a reseal alone passes
        // every CHECK and is refused only because no such revision exists.
        await rolledBack(async () =>
          assert.equal((await insertProposal("corporate")).rowCount, 1),
        );
        await rolledBack(() =>
          assert.rejects(insertProposal(null, randomUUID()), {
            code: "23503",
            constraint: "proposal_resealed_revision",
          }),
        );
        for (const [redrawDesign, resealedRevisionId] of [
          ["follow", null],
          ["Not a name", null],
          ["corporate", randomUUID()],
        ])
          await rolledBack(() =>
            assert.rejects(
              insertProposal(redrawDesign, resealedRevisionId),
              { code: "23514", constraint: "proposal_redraw_shape" },
              `${redrawDesign} ${resealedRevisionId}`,
            ),
          );
        await rolledBack(() =>
          assert.rejects(
            client.query(
              "UPDATE proposals SET redraw_design='corporate' WHERE id=$1",
              [legacyP.id],
            ),
            { code: "23514", message: "proposal snapshot immutable" },
          ),
        );
        const before = await snapshot();
        await assert.rejects(
          store.transaction((tx) =>
            tx.publications.insert({
              tenantId,
              documentId: legacyD.id,
              number: 1,
              revisionDocumentId: legacyD.id,
              revisionId: legacyD.headRevisionId,
              proposalId: legacyP.id,
              authorId: alice.id,
              approverId: alice.id,
              rendererVersion: "atlas-managed-v1",
              audit: audit(),
            }),
          ),
          code("invalid-input"),
        );
        assert.deepEqual(await snapshot(), before);
        const schema5Module = join(temp, "schema5-runtime.mjs");
        // A real old runtime version probe against schema6; preserve the source file unchanged.
        const { writeFile } = await import("node:fs/promises");
        const runtimeSource = await readFile(
            "server/managed/postgres.mjs",
            "utf8",
          ),
          // DG-496: the store imports its readiness helpers beside the version.
          currentVersion =
            'import {\n  SUPPORTED_SCHEMA_VERSION,\n  schemaServable,\n  schemaStateColumns,\n} from "./schema-version.mjs";';
        // The patch must hit the real declaration, or this would probe the
        // current runtime rather than a schema 5 one.
        assert.equal(runtimeSource.split(currentVersion).length, 2);
        assert.match(
          await readFile("server/managed/schema-version.mjs", "utf8"),
          new RegExp(
            `export const SUPPORTED_SCHEMA_VERSION = ${SUPPORTED_SCHEMA_VERSION};`,
          ),
        );
        // Every other relative import resolves to the current runtime's own
        // module, wherever the copy lives; only the supported version differs.
        const runtimeDirectory = pathToFileURL(
          join(process.cwd(), "server/managed/"),
        ).href;
        const schema5Source = runtimeSource
          .replace(
            currentVersion,
            'import { schemaServable, schemaStateColumns } from "./schema-version.mjs";\nconst SUPPORTED_SCHEMA_VERSION = 5;',
          )
          .replace(
            /(from\s+)"(\.\.?\/[^"]+)"/g,
            (_, from, specifier) =>
              from + JSON.stringify(new URL(specifier, runtimeDirectory).href),
          )
          .replace(
            '"pg"',
            JSON.stringify(
              pathToFileURL(join(process.cwd(), "node_modules/pg/lib/index.js"))
                .href,
            ),
          );
        assert.doesNotMatch(schema5Source, /from\s+["']\.\.?\//);
        await writeFile(schema5Module, schema5Source);
        const old = (
          await import(pathToFileURL(schema5Module).href)
        ).createPostgresStore({
          connectionString: connection.href,
          ssl: false,
        });
        try {
          assert.equal(await old.ready(), false);
        } finally {
          await old.close();
        }
      },
    );
    await t.test(
      "real003 legacy unavailable open review/publication remain neutral and exact through006",
      async () => {
        const oldDb = `atlas_b4_legacy_${randomUUID().replaceAll("-", "")}`,
          oldUrl = new URL(connection.href);
        oldUrl.pathname = `/${oldDb}`;
        let oldStore, oldClient;
        await admin.query(`CREATE DATABASE ${oldDb}`);
        try {
          const dir = join(temp, "schema3");
          await mkdir(dir);
          for (const file of await readdir(oldMigrations))
            if (/^00[1-3]-/.test(file))
              await copyFile(join(oldMigrations, file), join(dir, file));
          await migrateManaged({
            connectionString: oldUrl.href,
            ssl: false,
            directory: dir,
          });
          oldClient = new pg.Client({ connectionString: oldUrl.href });
          await oldClient.connect();
          oldStore = createPostgresStore({
            connectionString: oldUrl.href,
            ssl: false,
          });
          const s = await oldStore.transaction((tx) =>
              tx.subjects.upsert({
                tenantId,
                objectId: randomUUID(),
                displayName: "Legacy",
              }),
            ),
            session = await oldStore.transaction((tx) =>
              tx.sessions.create({
                subjectId: s.id,
                tokenHash: createHash("sha256")
                  .update(randomUUID())
                  .digest("hex"),
                csrfHash: "c".repeat(64),
                absoluteExpiresAt: new Date(now + 3600000),
                idleExpiresAt: new Date(now + 3600000),
              }),
            ),
            who = {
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
            },
            a = { actorId: s.id, action: "legacy", requestId: randomUUID() };
          const f = await oldStore.transaction(
            async (tx) => {
              const f = await tx.folders.create({
                name: "Legacy",
                ownerIds: [s.id],
                accessMode: "restricted",
                audit: a,
              });
              await tx.grants.add({
                folderId: f.id,
                tenantId,
                principalType: "user",
                objectId: s.objectId,
                role: "folder-owner",
              });
              return f;
            },
            { policyMutation: true },
          );
          const d = await oldStore.transaction((tx) =>
            tx.documents.createWithRevision({
              folderId: f.id,
              ownerId: s.id,
              title: "Mutable title",
              kind: "diagram",
              visibility: "shared",
              revision: {
                sourceBytes: Buffer.from(yaml),
                actorId: s.id,
                schemaVersion: "1",
                rendererVersion: "atlas-managed-v1",
                valid: true,
              },
              audit: a,
            }),
          );
          const open = randomUUID(),
            decided = randomUUID(),
            publication = randomUUID();
          await oldStore.transaction(async (tx) => {
            for (const [id, status] of [
              [open, "submitted"],
              [decided, "approved"],
            ]) {
              await tx.query(
                "INSERT INTO proposals(id,target_document_id,submitted_document_id,submitted_revision_id,author_id,status,comment) VALUES($1,$2,$2,$3,$4,$5,$6)",
                [
                  id,
                  d.id,
                  d.headRevisionId,
                  s.id,
                  status,
                  "Exact legacy comment\n ",
                ],
              );
              await tx.audit.append({
                ...a,
                resourceId: id,
                resourceVersion: "1",
              });
            }
            await tx.query(
              "INSERT INTO publications(id,document_id,number,revision_document_id,revision_id,proposal_id,author_id,approver_id,renderer_version) VALUES($1,$2,1,$2,$3,$4,$5,$5,'atlas-managed-v1')",
              [publication, d.id, d.headRevisionId, decided, s.id],
            );
            await tx.audit.append({ ...a, resourceId: publication });
          });
          const rows = (
              await oldClient.query(
                "SELECT id,status,comment,submitted_revision_id,version FROM proposals ORDER BY id",
              )
            ).rows,
            source = (
              await oldClient.query(
                "SELECT source_bytes,content_hash FROM revisions WHERE id=$1",
                [d.headRevisionId],
              )
            ).rows[0];
          await migrateManaged({ connectionString: oldUrl.href, ssl: false });
          assert.deepEqual(
            (
              await oldClient.query(
                "SELECT id,status,comment,submitted_revision_id,version FROM proposals ORDER BY id",
              )
            ).rows,
            rows,
          );
          assert.deepEqual(
            (
              await oldClient.query(
                "SELECT source_bytes,content_hash FROM revisions WHERE id=$1",
                [d.headRevisionId],
              )
            ).rows[0],
            source,
          );
          const oldSettings = { ...settings, store: oldStore },
            r = createReviewServices(oldSettings),
            read = createManagedReadServices(oldSettings),
            view = await read.proposal({ actor: who, proposalId: open });
          assert.equal(view.submittedTitle, "Review submission");
          assert.equal(view.displayMetadataStatus, "unavailable");
          const pub = await read.publication({
            actor: who,
            publicationId: publication,
          });
          assert.equal(pub.title, "Published document");
          assert.equal(pub.displayMetadataStatus, "unavailable");
          await assert.rejects(
            r.approve({
              actor: who,
              proposalId: open,
              input: {
                submittedRevisionId: d.headRevisionId,
                expectedPublicationId: null,
                comment: "",
              },
              ifMatch: aggregateEtag({
                tenantId,
                kind: "proposal",
                id: open,
                version: "1",
              }),
              idempotencyKey: randomUUID(),
              requestId: randomUUID(),
            }),
            code("unavailable"),
          );
          const fresh = await r.submit({
            actor: who,
            input: {
              targetDocumentId: d.id,
              submittedDocumentId: d.id,
              submittedRevisionId: d.headRevisionId,
              expectedPublicationId: null,
              summary: "",
            },
            requestId: randomUUID(),
          });
          assert.equal(
            (await r.approve(approvalArgs(fresh, who))).value.title,
            "Mutable title",
          );
          assert.deepEqual(
            (
              await oldClient.query(
                "SELECT id,status,comment,submitted_revision_id,version FROM proposals WHERE id=ANY($1::uuid[]) ORDER BY id",
                [[open, decided]],
              )
            ).rows,
            rows,
          );
        } finally {
          await oldStore?.close();
          await oldClient?.end();
          await admin.query(`DROP DATABASE ${oldDb} WITH (FORCE)`);
        }
      },
    );
    let approved, approvedArgs, target;
    await t.test(
      "exact retained nonhead submission, frozen metadata, self approval and bounded original retry",
      async () => {
        target = (await create()).value;
        const p = await submit(target),
          oldHead = target.headRevisionId;
        await save(target, { yaml: yaml.replace("root", "later") });
        target = await get(target);
        await store.transaction((tx) =>
          tx.documents.rename({
            documentId: target.id,
            expectedVersion: target.version,
            title: "Later draft",
            audit: audit(),
          }),
        );
        const draft = await get(target),
          before = await snapshot();
        approvedArgs = approvalArgs(p);
        approved = await review.approve(approvedArgs);
        assert.equal(approved.value.revisionId, oldHead);
        assert.equal(approved.value.title, "Reviewed title");
        assert.equal(approved.value.author.id, alice.id);
        assert.equal(approved.value.approver.id, alice.id);
        assert.equal(
          approved.etag,
          etag("proposal", { id: p.id, version: "2" }),
        );
        const after = await get(target);
        assert.equal(after.title, draft.title);
        assert.equal(after.headRevisionId, draft.headRevisionId);
        assert.equal(after.version, String(BigInt(draft.version) + 1n));
        assert.equal(after.publicationId, approved.value.id);
        const committed = await snapshot();
        assert.equal(BigInt(committed.audit) - BigInt(before.audit), 3n);
        assert.equal(BigInt(committed.events) - BigInt(before.events), 1n);
        const replay = await review2.approve({
          ...approvedArgs,
          requestId: randomUUID(),
        });
        assert.deepEqual(replay, approved);
        assert.deepEqual(await snapshot(), committed);
        const stored = (
          await client.query(
            "SELECT result FROM idempotency_results WHERE key=$1",
            [approvedArgs.idempotencyKey],
          )
        ).rows[0].result;
        assert.deepEqual(Object.keys(stored).sort(), [
          "etag",
          "proposalId",
          "proposalVersion",
          "publicationId",
          "version",
        ]);
        await assert.rejects(
          review.approve({
            ...approvedArgs,
            input: { ...approvedArgs.input, comment: "different" },
          }),
          code("conflict"),
        );
        await assert.rejects(
          review.approve({ ...approvedArgs, idempotencyKey: randomUUID() }),
          code("conflict"),
        );
        await assert.rejects(
          review.approve({ ...approvedArgs, ifMatch: undefined }),
          code("precondition-required"),
        );
        await assert.rejects(
          reads.authoringDocument({ actor: reader, documentId: target.id }),
          code("not-found"),
        );
        assert.equal(
          (
            await reads.publication({
              actor: reader,
              publicationId: approved.value.id,
            })
          ).revisionId,
          oldHead,
        );
      },
    );
    await t.test(
      "private other-author submission, reviewer scope without private history, later retry returns original publication",
      async () => {
        const copied = await content.copy({
            actor: bob,
            input: { sourcePublicationId: approved.value.id },
            requestId: randomUUID(),
          }),
          d = await get({ id: copied.value.documentId }),
          current = await get(target),
          p = await submit(d, bob, current),
          args = approvalArgs(p);
        await assert.rejects(
          reads.authoringDocument({ actor: alice, documentId: d.id }),
          code("not-found"),
        );
        const result = await review.approve(args);
        assert.equal(result.value.author.id, bob.id);
        assert.equal(result.value.approver.id, alice.id);
        assert.equal(result.value.number, 2);
        assert(!JSON.stringify(result).includes(d.id));
        const snapshotValue = await reads.publicationSnapshot({
          actor: reader,
          publicationId: result.value.id,
        });
        assert(!JSON.stringify(snapshotValue).includes(d.id));
        const stable = await snapshot();
        assert.deepEqual(await review.approve(approvedArgs), approved);
        assert.deepEqual(await snapshot(), stable);
        await assert.rejects(
          reads.revisionSnapshot({
            actor: reader,
            documentId: d.id,
            revisionId: d.headRevisionId,
          }),
          code("not-found"),
        );
      },
    );
    await t.test(
      "decisions preserve submission summary/target and terminate once; stale base remains decidable",
      async () => {
        for (const [decision, who, status] of [
          ["request-changes", alice, "changes-requested"],
          ["reject", alice, "rejected"],
          ["withdraw", bob, "withdrawn"],
        ]) {
          const copy = await content.copy({
              actor: bob,
              input: { sourcePublicationId: (await get(target)).publicationId },
              requestId: randomUUID(),
            }),
            d = await get({ id: copy.value.documentId }),
            p = await submit(d, bob, await get(target)),
            prior = await get(target),
            before = await snapshot(),
            value = await review.decide({
              actor: who,
              proposalId: p.id,
              input: { decision, comment: "Decision\n " },
              ifMatch: etag("proposal", p),
              requestId: randomUUID(),
            });
          assert.equal(value.value.status, status);
          assert.equal(value.value.summary, "Summary\n ");
          assert.equal(value.value.decisionComment, "Decision\n ");
          assert(!JSON.stringify(value).includes(d.id));
          assert.deepEqual(await get(target), prior);
          const done = await snapshot();
          assert.equal(BigInt(done.audit) - BigInt(before.audit), 1n);
          assert.equal(BigInt(done.events) - BigInt(before.events), 1n);
          await assert.rejects(
            review.decide({
              actor: who,
              proposalId: p.id,
              input: { decision, comment: "again" },
              ifMatch: value.etag,
              requestId: randomUUID(),
            }),
            code("not-found"),
          );
          assert.deepEqual(await snapshot(), done);
        }
        // DG-343: a revision is in at most one open proposal, so the second
        // proposal carries a later revision on the same (empty) base.
        const d = (await create()).value,
          a = await submit(d);
        await save(d, { yaml: yaml.replace("root", "later") });
        const b = await submit(await get(d));
        assert.notEqual(b.submittedRevisionId, a.submittedRevisionId);
        await review.approve(approvalArgs(a));
        const v = await review.decide({
          actor: alice,
          proposalId: b.id,
          input: { decision: "reject", comment: "Stale" },
          ifMatch: etag("proposal", b),
          requestId: randomUUID(),
        });
        assert.equal(v.value.baseStatus, "stale");
      },
    );
    await t.test(
      "strict exact tuple, ETag, foreign actor, invalid private and retained unsupported profiles deny atomically",
      async () => {
        const d = (await create()).value,
          p = await submit(d),
          args = approvalArgs(p),
          before = await snapshot();
        await assert.rejects(
          review.approve({ ...args, ifMatch: etag("document", d) }),
          code("precondition-failed"),
        );
        await assert.rejects(
          review.approve({
            ...args,
            input: { ...args.input, submittedRevisionId: randomUUID() },
          }),
          code("conflict"),
        );
        await assert.rejects(
          review.approve({ ...args, actor: stranger }),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), before);
        const copy = await content.copy({
            actor: bob,
            input: { sourcePublicationId: (await get(target)).publicationId },
            requestId: randomUUID(),
          }),
          privateD = await get({ id: copy.value.documentId });
        await save(privateD, { yaml: "diagram: '1'\nnodes: [???\n" }, bob);
        const invalidD = await get(privateD),
          invalidP = await submit(invalidD, bob, await get(target)),
          s = await snapshot();
        await assert.rejects(
          review.approve(approvalArgs(invalidP)),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), s);
        for (const extra of [
          { schemaVersion: "99" },
          { rendererVersion: "unknown" },
        ]) {
          const raw = await store.transaction((tx) =>
              tx.documents.createWithRevision({
                folderId: root.id,
                ownerId: alice.id,
                title: "Unsupported",
                kind: "diagram",
                visibility: "shared",
                revision: {
                  sourceBytes: Buffer.from(yaml),
                  actorId: alice.id,
                  schemaVersion: "1",
                  rendererVersion: "atlas-managed-v1",
                  valid: true,
                  ...extra,
                },
                audit: audit(),
              }),
            ),
            q = await submit(raw),
            b = await snapshot();
          await assert.rejects(
            review.approve(approvalArgs(q)),
            code("unavailable"),
          );
          assert.deepEqual(await snapshot(), b);
        }
      },
    );
    await t.test(
      "bounded legacy JSON preflight and ID-only proposal lock avoid compatibility materialization",
      async () => {
        const d = (await create()).value,
          p = await submit(d),
          args = approvalArgs(p),
          key = args.idempotencyKey;
        await store.transaction((tx) =>
          tx.idempotency.put({
            tenantId,
            actorId: alice.id,
            operation: "publication.approve",
            key,
            fingerprint: `sha256:${"a".repeat(64)}`,
            result: { private: "x".repeat(10000) },
          }),
        );
        let materialized = false;
        const instrumented = {
          ...store,
          transaction: (fn) =>
            store.transaction(async (tx) => {
              const original = tx.query.bind(tx);
              tx.query = (sql, ...rest) => {
                if (
                  sql.startsWith(
                    "SELECT fingerprint,result FROM idempotency_results",
                  )
                )
                  materialized = true;
                if (sql.includes("SELECT * FROM proposals"))
                  throw Error("unbounded getter");
                return original(sql, ...rest);
              };
              return fn(tx);
            }),
        };
        const b = await snapshot();
        await assert.rejects(
          createReviewServices({ ...settings, store: instrumented }).approve(
            args,
          ),
          code("capacity-exceeded"),
        );
        assert.equal(materialized, false);
        assert.deepEqual(await snapshot(), b);
        const ordinary = await createReviewServices({
          ...settings,
          store: instrumented,
        }).approve({ ...args, idempotencyKey: randomUUID() });
        assert.equal(ordinary.value.documentId, d.id);
      },
    );
    await t.test(
      "SQL initial/terminal/frozen-comment/actor-tenant/incomplete/deferred coupling negatives",
      async () => {
        const d = (await create()).value,
          p = await submit(d),
          before = await snapshot();
        async function rawDenied(sql, params) {
          await client.query("BEGIN");
          try {
            await assert.rejects(
              (async () => {
                await client.query(sql, params);
                await client.query("SET CONSTRAINTS ALL IMMEDIATE");
              })(),
              (e) => ["23514", "23503", "23502"].includes(e.code),
            );
          } finally {
            await client.query("ROLLBACK");
          }
        }
        for (const clause of [
          "status='submitted'",
          "status='rejected',decision_actor_id=NULL,decision_at=clock_timestamp(),decision_comment=''",
          "status='rejected',decision_actor_id=$2,decision_at=NULL,decision_comment=''",
          "status='rejected',decision_actor_id=$2,decision_at=clock_timestamp(),decision_comment=NULL",
          "status='rejected',decision_actor_id=$2,decision_at=clock_timestamp(),decision_comment='',comment='changed'",
          "status='approved',decision_actor_id=$2,decision_at=clock_timestamp(),decision_comment=''",
        ])
          await rawDenied(
            `UPDATE proposals SET ${clause},version=version+1 WHERE id=$1`,
            clause.includes("$2") ? [p.id, alice.id] : [p.id],
          );
        const foreign = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId: randomUUID(),
            objectId: randomUUID(),
            displayName: "Foreign",
          }),
        );
        await rawDenied(
          "UPDATE proposals SET status='rejected',decision_actor_id=$2,decision_at=clock_timestamp(),decision_comment='',version=version+1 WHERE id=$1",
          [p.id, foreign.id],
        );
        await rawDenied(
          "INSERT INTO proposals(id,target_document_id,submitted_document_id,submitted_revision_id,expected_publication_id,author_id,status,decision_actor_id,decision_at) VALUES($1,$2,$2,$3,NULL,$4,'approved',$4,clock_timestamp())",
          [randomUUID(), d.id, d.headRevisionId, alice.id],
        );
        await assert.rejects(
          store.transaction((tx) =>
            tx.publications.insert({
              tenantId,
              documentId: d.id,
              number: 1,
              revisionDocumentId: d.id,
              revisionId: d.headRevisionId,
              proposalId: p.id,
              authorId: alice.id,
              approverId: alice.id,
              rendererVersion: "atlas-managed-v1",
              audit: audit(),
            }),
          ),
          code("invalid-input"),
        );
        assert.deepEqual(await snapshot(), before);
        const result = await review.decide({
            actor: alice,
            proposalId: p.id,
            input: { decision: "reject", comment: "" },
            ifMatch: etag("proposal", p),
            requestId: randomUUID(),
          }),
          done = await snapshot();
        for (const status of ["submitted", "rejected", "approved"])
          await rawDenied(
            `UPDATE proposals SET status='${status}',version=version+1 WHERE id=$1`,
            [p.id],
          );
        assert.deepEqual(await snapshot(), done);
        assert.equal(result.value.status, "rejected");
      },
    );
    await t.test(
      "publication approval/pointer/audit/outbox/idempotency/projection/deferred failures fully roll back",
      async () => {
        for (const point of [
          "proposal-audit",
          "publication-audit",
          "pointer-audit",
          "outbox",
          "idempotency",
          "projection",
          "deferred",
        ]) {
          const d = (await create()).value,
            p = await submit(d),
            args = approvalArgs(p),
            before = await snapshot();
          const broken = {
            ...store,
            transaction: (fn) =>
              store.transaction(async (tx) => {
                const append = tx.audit.append.bind(tx.audit);
                tx.audit.append = (a) => {
                  if (
                    (point === "proposal-audit" && a.resourceId === p.id) ||
                    (point === "publication-audit" &&
                      a.resourceId !== p.id &&
                      a.resourceId !== d.id) ||
                    (point === "pointer-audit" && a.resourceId === d.id)
                  )
                    throw Error("audit fail");
                  return append(a);
                };
                if (point === "outbox")
                  tx.outbox.enqueue = () => {
                    throw Error("outbox fail");
                  };
                if (point === "idempotency")
                  tx.idempotency.putBounded = () => {
                    throw Error("key fail");
                  };
                const value = await fn(tx);
                if (point === "projection")
                  throw Error("after projection fail");
                if (point === "deferred")
                  await tx.query(
                    "INSERT INTO folders(id,name,access_mode) VALUES($1,'no owner','restricted')",
                    [randomUUID()],
                  );
                return value;
              }),
          };
          await assert.rejects(
            createReviewServices({ ...settings, store: broken }).approve(args),
          );
          assert.deepEqual(await snapshot(), before, point);
          const ok = await review.approve(args);
          assert.equal(ok.value.number, 1);
        }
        for (const method of ["submit", "decide"]) {
          const d = (await create()).value,
            p = method === "decide" ? await submit(d) : null,
            before = await snapshot(),
            broken = {
              ...store,
              transaction: (fn) =>
                store.transaction(async (tx) => {
                  tx.audit.append = () => {
                    throw Error("audit fail");
                  };
                  return fn(tx);
                }),
            },
            service = createReviewServices({ ...settings, store: broken });
          if (method === "submit")
            await assert.rejects(
              service.submit({
                actor: alice,
                input: {
                  targetDocumentId: d.id,
                  submittedDocumentId: d.id,
                  submittedRevisionId: d.headRevisionId,
                  expectedPublicationId: null,
                  summary: "",
                },
                requestId: randomUUID(),
              }),
            );
          else
            await assert.rejects(
              service.decide({
                actor: alice,
                proposalId: p.id,
                input: { decision: "reject", comment: "" },
                ifMatch: etag("proposal", p),
                requestId: randomUUID(),
              }),
            );
          assert.deepEqual(await snapshot(), before);
        }
      },
    );
    async function waitForBlocked(pid) {
      for (let i = 0; i < 200; i++) {
        const r = await client.query(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1",
          [pid],
        );
        if (r.rows[0]?.wait_event_type === "Lock") return;
        await new Promise((r) => setImmediate(r));
      }
      throw Error("expected lock wait");
    }
    await t.test(
      "deterministic same-key and competing-proposal races create once",
      async () => {
        const d = (await create()).value,
          p = await submit(d),
          args = approvalArgs(p),
          held = deferred(),
          release = deferred();
        let pid;
        const controlled = {
          ...store,
          transaction: (fn) =>
            store.transaction(async (tx) => {
              pid = (await tx.query("SELECT pg_backend_pid() AS id")).rows[0]
                .id;
              const decide = tx.proposals.decide.bind(tx.proposals);
              tx.proposals.decide = async (v) => {
                held.resolve();
                await release.promise;
                return decide(v);
              };
              return fn(tx);
            }),
        };
        const first = createReviewServices({
          ...settings,
          store: controlled,
        }).approve(args);
        await held.promise;
        let secondPid;
        const waiting = {
            ...store2,
            transaction: (fn) =>
              store2.transaction(async (tx) => {
                secondPid = (await tx.query("SELECT pg_backend_pid() AS id"))
                  .rows[0].id;
                return fn(tx);
              }),
          },
          second = createReviewServices({
            ...settings,
            store: waiting,
          }).approve(args);
        while (!secondPid) await new Promise((r) => setImmediate(r));
        await waitForBlocked(secondPid);
        assert(pid !== secondPid);
        release.resolve();
        assert.deepEqual(await first, await second);
        // DG-343: a revision is in at most one open proposal, so the
        // competing proposal carries a later revision on the same base.
        const d2 = (await create()).value,
          a = await submit(d2);
        await save(d2, { yaml: yaml.replace("root", "later") });
        const b = await submit(await get(d2)),
          aArgs = approvalArgs(a),
          bArgs = approvalArgs(b),
          signal = deferred(),
          go = deferred();
        const controller = {
          ...store,
          transaction: (fn) =>
            store.transaction(async (tx) => {
              const insert = tx.publications.insert.bind(tx.publications);
              tx.publications.insert = async (v) => {
                signal.resolve();
                await go.promise;
                return insert(v);
              };
              return fn(tx);
            }),
        };
        const winner = createReviewServices({
          ...settings,
          store: controller,
        }).approve(aArgs);
        await signal.promise;
        let loserPid;
        const losing = {
            ...store2,
            transaction: (fn) =>
              store2.transaction(async (tx) => {
                loserPid = (await tx.query("SELECT pg_backend_pid() AS id"))
                  .rows[0].id;
                return fn(tx);
              }),
          },
          loser = createReviewServices({ ...settings, store: losing }).approve(
            bArgs,
          );
        const observed = assert.rejects(loser, code("conflict"));
        while (!loserPid) await new Promise((r) => setImmediate(r));
        await waitForBlocked(loserPid);
        go.resolve();
        await winner;
        await observed;
        assert.equal(
          (
            await client.query(
              "SELECT count(*) FROM publications WHERE document_id=$1",
              [d2.id],
            )
          ).rows[0].count,
          "1",
        );
      },
    );
    await t.test(
      "real whole catalog candidate/private publication has no invented self snapshot; a pinned icon a later release lacks denies",
      async () => {
        // A running server seeds the tenant's catalog at start; approving an
        // entry of the Catalog area (DG-299) projects into it.
        await store.transaction((tx) =>
          tx.hostedCatalog.seed({ tenantId, release: {} }),
        );
        const publicCatalog = (
          await createFolderServices(settings).ensureCatalogArea({
            actor: alice,
            requestId: randomUUID(),
          })
        ).value;
        const d = (
            await create({
              folderId: publicCatalog.id,
              kind: "catalog-entry",
              catalogSource: {
                format: "atlas-catalog-v1",
                role: "vendor",
                vendor: "aws",
              },
              yaml: "lambda: {name: Governed Lambda}\n",
            })
          ).value,
          p = await submit(d),
          pub = await review.approve(approvalArgs(p));
        assert.equal(pub.value.kind, "catalog-entry");
        assert.equal(
          (
            await client.query(
              "SELECT count(*) FROM revision_catalog_snapshots WHERE revision_id=$1",
              [d.headRevisionId],
            )
          ).rows[0].count,
          "0",
        );
        const copied = await content.copy({
            actor: bob,
            input: { sourcePublicationId: pub.value.id },
            requestId: randomUUID(),
          }),
          privateD = await get({ id: copied.value.documentId }),
          q = await submit(privateD, bob, await get(d)),
          result = await review.approve(approvalArgs(q));
        assert.equal(result.value.author.id, bob.id);
        assert.equal(result.value.kind, "catalog-entry");
        const diagram = (
            await create({
              dependencySelections: [
                {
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
                        type: "publication",
                        publicationId: result.value.id,
                      },
                    },
                  ],
                },
              ],
            })
          ).value,
          r = await submit(diagram),
          before = await snapshot(),
          // A later release: another icon registry, which no longer has
          // the pinned entry's icon (or, below, still has it).
          laterRelease = (keep) => ({
            compatibilityProfile: async () => {
              const now = await catalogCompatibility.compatibilityProfile();
              return {
                ...now,
                iconIndexHash: `sha256:${"f".repeat(64)}`,
                iconNames: now.iconNames.filter(
                  (name) => keep || name !== "aws/lambda",
                ),
              };
            },
          });
        await assert.rejects(
          createReviewServices({
            ...settings,
            catalogCompatibility: laterRelease(false),
          }).approve(approvalArgs(r)),
          code("catalog-icon-missing"),
        );
        assert.deepEqual(await snapshot(), before);
        // Owner report 2026-10-21: an item saved before an icon update
        // publishes while its icons still exist.
        assert.equal(
          (
            await createReviewServices({
              ...settings,
              catalogCompatibility: laterRelease(true),
            }).approve(approvalArgs(r))
          ).value.revisionId,
          diagram.headRevisionId,
        );
      },
    );
    await t.test(
      "diagram/component sources, target audience and current source revocation govern new approval and retry",
      async () => {
        const sf = await folder("Governed source", [
            [alice, "folder-owner"],
            [bob, "contributor"],
            [reader, "contributor"],
          ]),
          component = (await create({ folderId: sf.id, kind: "component" }))
            .value,
          componentPub = await review.approve(
            approvalArgs(await submit(component)),
          ),
          selection = {
            kind: "diagram",
            reference: "ws/components/source",
            source: {
              type: "publication",
              publicationId: componentPub.value.id,
            },
          },
          d = (await create({ dependencySelections: [selection] })).value,
          p = await submit(d),
          // DG-343: a revision is in at most one open proposal, so the one
          // left pending is a second document pinning the same source.
          pending = await submit(
            (await create({ dependencySelections: [selection] })).value,
          ),
          args = approvalArgs(p),
          result = await review.approve(args);
        const restrict = () =>
          store.transaction(
            (tx) =>
              tx.folders.replacePolicy({
                id: sf.id,
                expectedVersion: "1",
                ownerIds: [bob.id],
                tenantId,
                accessMode: "restricted",
                grants: [
                  {
                    principal: {
                      tenantId,
                      type: "user",
                      objectId: bob.objectId,
                    },
                    role: "folder-owner",
                  },
                ],
                audit: audit(bob),
              }),
            { policyMutation: true },
          );
        await restrict();
        const before = await snapshot();
        await assert.rejects(review.approve(args), code("not-found"));
        await assert.rejects(
          review.approve(approvalArgs(pending)),
          code("not-found"),
        );
        await assert.rejects(
          reads.publication({ actor: reader, publicationId: result.value.id }),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), before);
        const restricted = await folder("Audience source", [
            [alice, "folder-owner"],
          ]),
          hidden = (
            await create({ folderId: restricted.id, kind: "component" })
          ).value,
          bad = (
            await create({
              dependencySelections: [
                {
                  kind: "diagram",
                  reference: "ws/components/hidden",
                  source: {
                    type: "revision",
                    documentId: hidden.id,
                    revisionId: hidden.headRevisionId,
                  },
                },
              ],
            })
          ).value,
          q = await submit(bad),
          s = await snapshot();
        // The audience cannot read the pinned draft, which was never
        // published; the approver may read it, so the refusal names the link
        // (409 at the route) instead of a bare 404. Nothing is written.
        await assert.rejects(review.approve(approvalArgs(q)), (error) => {
          assert.equal(error?.code, "dependency-unpublished");
          assert.equal(error.reference, "ws/components/hidden");
          return true;
        });
        assert.deepEqual(await snapshot(), s);
        // A published source the audience cannot read is not a draft: the
        // refusal stays the bare not-found.
        const hiddenPub = await review.approve(
            approvalArgs(await submit(hidden)),
          ),
          viaPublication = (
            await create({
              dependencySelections: [
                {
                  kind: "diagram",
                  reference: "ws/components/hidden",
                  source: {
                    type: "publication",
                    publicationId: hiddenPub.value.id,
                  },
                },
              ],
            })
          ).value,
          r = await submit(viaPublication),
          u = await snapshot();
        await assert.rejects(
          review.approve(approvalArgs(r)),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), u);
      },
    );
    await t.test(
      "policy SHARE versus UPDATE barriers order approval and current revoke without sleeping proof",
      async () => {
        const local = await actor("Race reviewer"),
          rf = await folder("Race folder", [
            [alice, "folder-owner"],
            [local, "contributor"],
          ]),
          d = (await create({ folderId: rf.id })).value;
        await store.transaction(
          (tx) =>
            tx.documents.setSharedOwner({
              id: d.id,
              expectedVersion: "1",
              ownerId: local.id,
              tenantId,
              audit: audit(),
            }),
          { policyMutation: true },
        );
        const p = await submit(await get(d)),
          args = approvalArgs(p, local),
          held = deferred(),
          go = deferred();
        let revokePid;
        const protectedStore = {
          ...store,
          transaction: (fn) =>
            store.transaction(async (tx) => {
              const insert = tx.publications.insert.bind(tx.publications);
              tx.publications.insert = async (input) => {
                held.resolve();
                await go.promise;
                return insert(input);
              };
              return fn(tx);
            }),
        };
        const approving = createReviewServices({
          ...settings,
          store: protectedStore,
        }).approve(args);
        await held.promise;
        const revoking = store2.transaction(
          async (tx) => {
            revokePid = (await tx.query("SELECT pg_backend_pid() AS id"))
              .rows[0].id;
            await tx.sessions.revoke({ id: local.sessionId });
          },
          { policyMutation: true },
        );
        // Policy lock is acquired before callback; use observed application pid from lock waiter.
        for (let i = 0; i < 200 && !revokePid; i++) {
          const rows = await client.query(
            "SELECT pid FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%policy_state%'",
            [db],
          );
          if (rows.rows.length) {
            revokePid = rows.rows[0].pid;
            break;
          }
          await new Promise((r) => setImmediate(r));
        }
        assert(revokePid);
        await waitForBlocked(revokePid);
        go.resolve();
        await approving;
        await revoking;
        await assert.rejects(
          review.approve(args),
          code("authentication-required"),
        );
        const local2 = await actor("Earlier revoked"),
          f2 = await folder("Earlier revoke folder", [
            [alice, "folder-owner"],
            [local2, "contributor"],
          ]),
          d2 = (await create({ folderId: f2.id })).value;
        await store.transaction(
          (tx) =>
            tx.documents.setSharedOwner({
              id: d2.id,
              expectedVersion: "1",
              ownerId: local2.id,
              tenantId,
              audit: audit(),
            }),
          { policyMutation: true },
        );
        const q = await submit(await get(d2)),
          signal = deferred(),
          release = deferred();
        const earlier = store.transaction(
          async (tx) => {
            await tx.sessions.revoke({ id: local2.sessionId });
            signal.resolve();
            await release.promise;
          },
          { policyMutation: true },
        );
        await signal.promise;
        const later = review2.approve(approvalArgs(q, local2)),
          denial = assert.rejects(later, code("authentication-required"));
        let waitingPid;
        for (let i = 0; i < 200; i++) {
          const rows = await client.query(
            "SELECT pid FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%policy_state%'",
            [db],
          );
          if (rows.rows.length) {
            waitingPid = rows.rows[0].pid;
            break;
          }
          await new Promise((r) => setImmediate(r));
        }
        assert(waitingPid);
        release.resolve();
        await earlier;
        await denial;
      },
    );
    await t.test(
      "bounded number allocation uses last retained number and rejects unsafe projection overflow",
      async () => {
        const d = (await create()).value,
          p = await submit(d);
        await store.transaction(async (tx) => {
          await tx.proposals.decide({
            id: p.id,
            expectedVersion: "1",
            decision: "approve",
            actorId: alice.id,
            decisionAt: tick,
            comment: "",
            audit: audit(),
          });
          await tx.publications.insert({
            tenantId,
            documentId: d.id,
            number: String(Number.MAX_SAFE_INTEGER),
            revisionDocumentId: d.id,
            revisionId: d.headRevisionId,
            proposalId: p.id,
            authorId: alice.id,
            approverId: alice.id,
            rendererVersion: "atlas-managed-v1",
            boundedReturn: true,
            audit: audit(),
          });
        });
        const q = await submit(d),
          before = await snapshot();
        await assert.rejects(
          review.approve(approvalArgs(q)),
          code("capacity-exceeded"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "trigger-owned receipt least privilege supports normal approval and rejects direct DML/function bypass",
      async () => {
        const role = `atlas_b4_role_${randomUUID().replaceAll("-", "")}`;
        await admin.query(`CREATE ROLE ${role}`);
        try {
          await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
          await client.query(
            `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${role}`,
          );
          await client.query(
            `REVOKE INSERT,UPDATE,DELETE ON review_approval_receipts,proposal_manifest_seals,publication_manifest_seals,document_manifest_seals,revision_manifest_seals,schema_migrations FROM ${role}`,
          );
          await client.query(
            `GRANT EXECUTE ON FUNCTION canonical_catalog_json(jsonb),valid_catalog_descriptor(text,text),valid_catalog_metadata(jsonb) TO ${role}`,
          );
          await client.query(`SET ROLE ${role}`);
          try {
            for (const sql of [
              "INSERT INTO review_approval_receipts VALUES(gen_random_uuid(),2,gen_random_uuid())",
              "UPDATE review_approval_receipts SET proposal_version=3",
              "DELETE FROM review_approval_receipts",
              "SELECT record_review_approval()",
              "ALTER TABLE proposals DISABLE TRIGGER ALL",
            ])
              await assert.rejects(client.query(sql), code("42501"));
          } finally {
            await client.query("RESET ROLE");
          }
          const d = (await create()).value,
            p = await submit(d),
            runtime = {
              ...store,
              transaction: (fn) =>
                store.transaction(async (tx) => {
                  await tx.query("SELECT set_config('role',$1,true)", [role]);
                  return fn(tx);
                }),
            };
          const result = await createReviewServices({
            ...settings,
            store: runtime,
          }).approve(approvalArgs(p));
          assert.equal(result.value.documentId, d.id);
          assert.equal(
            (
              await client.query(
                "SELECT count(*) FROM review_approval_receipts WHERE proposal_id=$1",
                [p.id],
              )
            ).rows[0].count,
            "1",
          );
        } finally {
          await client.query(`DROP OWNED BY ${role}`);
          await admin.query(`DROP ROLE ${role}`);
        }
      },
    );
    await t.test(
      "origin publication differs from reconciled reviewed base and later draft stays untouched",
      async () => {
        const current = await get(target),
          copy = await content.copy({
            actor: bob,
            input: { sourcePublicationId: approved.value.id },
            requestId: randomUUID(),
          }),
          d = await get({ id: copy.value.documentId }),
          origin = d.lineage;
        await save(d, { reviewBasePublicationId: current.publicationId }, bob);
        const reconciled = await get(d),
          p = await submit(reconciled, bob, current);
        assert.notEqual(origin.sourcePublicationId, p.expectedPublicationId);
        await save(
          reconciled,
          { yaml: yaml.replace("root", "later-private") },
          bob,
        );
        const later = await get(d),
          result = await review.approve(approvalArgs(p));
        assert.equal(result.value.revisionId, p.submittedRevisionId);
        assert.deepEqual((await get(d)).lineage, origin);
        assert.equal((await get(d)).headRevisionId, later.headRevisionId);
      },
    );
    await t.test(
      "exact submitted asset manifest is retained and source-linked revocation protects asset-bearing approval/retry",
      async () => {
        const sf = await folder("Asset source"),
          component = (await create({ folderId: sf.id, kind: "component" }))
            .value,
          sourcePub = await review.approve(
            approvalArgs(await submit(component)),
          ),
          d = (
            await create({
              dependencySelections: [
                {
                  kind: "diagram",
                  reference: "ws/components/asset-source",
                  source: {
                    type: "publication",
                    publicationId: sourcePub.value.id,
                  },
                },
              ],
            })
          ).value;
        const r = await store.read((tx) =>
          tx.readModels.revisions.getCompleteRecord({
            tenantId,
            documentId: d.id,
            revisionId: d.headRevisionId,
            budget: {
              nodes: 100,
              edges: 100,
              rawBytes: 2000000,
              catalogMetadataBytes: 2000000,
              metadataBytes: 2000000,
              assetBytes: 2000000,
              depth: 1,
            },
          }),
        );
        const asset = await store.transaction((tx) =>
          tx.assets.createValidated({
            objectKey: randomUUID(),
            contentHash: `sha256:${"b".repeat(64)}`,
            byteLength: 8,
            contentType: "image/png",
          }),
        );
        await store.transaction((tx) =>
          tx.documents.append({
            documentId: d.id,
            expectedVersion: d.version,
            expectedHeadRevisionId: d.headRevisionId,
            revision: {
              sourceBytes: r.record.sourceBytes,
              actorId: alice.id,
              schemaVersion: r.record.schemaVersion,
              rendererVersion: r.record.rendererVersion,
              valid: r.record.valid,
              diagnostics: r.record.diagnostics,
              dependencies: r.record.dependencies,
              manifest:
                r.record.manifest.version === 2 ? r.record.manifest : undefined,
              assetIds: [asset.id],
              reviewBasePublicationId: null,
            },
            audit: audit(),
          }),
        );
        const selected = await get(d),
          p = await submit(selected),
          args = approvalArgs(p),
          pub = await review.approve(args),
          snapshotValue = await reads.publicationSnapshot({
            actor: reader,
            publicationId: pub.value.id,
          });
        assert(JSON.stringify(snapshotValue).includes(asset.id));
        assert(!JSON.stringify(snapshotValue).includes(asset.objectKey));
        const copy = await content.copy({
            actor: bob,
            input: { sourcePublicationId: pub.value.id },
            requestId: randomUUID(),
          }),
          privateD = await get({ id: copy.value.documentId }),
          q = await submit(privateD, bob, await get(d));
        await store.transaction(
          (tx) =>
            tx.folders.replacePolicy({
              id: sf.id,
              expectedVersion: "1",
              ownerIds: [bob.id],
              tenantId,
              accessMode: "restricted",
              grants: [
                {
                  principal: { tenantId, type: "user", objectId: bob.objectId },
                  role: "folder-owner",
                },
              ],
              audit: audit(bob),
            }),
          { policyMutation: true },
        );
        const before = await snapshot();
        await assert.rejects(review.approve(args), code("not-found"));
        await assert.rejects(
          review.approve(approvalArgs(q)),
          code("not-found"),
        );
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      "same-key changed-body race conflicts after current authority",
      async () => {
        const d = (await create()).value,
          p = await submit(d),
          args = approvalArgs(p),
          held = deferred(),
          go = deferred();
        let waiter;
        const winnerStore = {
          ...store,
          transaction: (fn) =>
            store.transaction(async (tx) => {
              const original = tx.proposals.decide.bind(tx.proposals);
              tx.proposals.decide = async (input) => {
                held.resolve();
                await go.promise;
                return original(input);
              };
              return fn(tx);
            }),
        };
        const winner = createReviewServices({
          ...settings,
          store: winnerStore,
        }).approve(args);
        await held.promise;
        const waitingStore = {
          ...store2,
          transaction: (fn) =>
            store2.transaction(async (tx) => {
              waiter = (await tx.query("SELECT pg_backend_pid() AS id")).rows[0]
                .id;
              return fn(tx);
            }),
        };
        const loser = createReviewServices({
            ...settings,
            store: waitingStore,
          }).approve({ ...args, input: { ...args.input, comment: "changed" } }),
          conflict = assert.rejects(loser, code("conflict"));
        while (!waiter) await new Promise((r) => setImmediate(r));
        await waitForBlocked(waiter);
        go.resolve();
        await winner;
        await conflict;
        assert.equal(
          (
            await client.query(
              "SELECT count(*) FROM idempotency_results WHERE key=$1",
              [args.idempotencyKey],
            )
          ).rows[0].count,
          "1",
        );
      },
    );
    await t.test(
      "current policy/session/source revocation denies both new approval and matching successful retry",
      async () => {
        const d = (await create()).value,
          p = await submit(d),
          args = approvalArgs(p),
          result = await review.approve(args),
          before = await snapshot();
        await store.transaction(
          (tx) => tx.sessions.revoke({ id: alice.sessionId }),
          { policyMutation: true },
        );
        await assert.rejects(
          review.approve(args),
          code("authentication-required"),
        );
        assert.equal(
          (
            await reads.publication({
              actor: reader,
              publicationId: result.value.id,
            })
          ).id,
          result.value.id,
        );
        assert.equal((await snapshot()).publications, before.publications);
      },
    );
  } finally {
    const failures = [];
    for (const cleanup of [
      () => store?.close(),
      () => store2?.close(),
      () => client?.end(),
      () => admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`),
      () => admin.end(),
      () => temp && rm(temp, { recursive: true, force: true }),
    ])
      try {
        await cleanup();
      } catch (e) {
        failures.push(e);
      }
    if (failures.length) process.exitCode = 1;
  }
});
