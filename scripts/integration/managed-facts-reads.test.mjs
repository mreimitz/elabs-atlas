import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  createFactsLoader,
  createGroupAdministratorEvidence,
  FACTS_LIMITS,
  FACTS_READ_BUDGET,
  transactionFolderMembers,
} from "../../server/managed/facts.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { hashMetadata } from "../../server/managed/content-compatibility.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { errorChain } from "../../server/managed/error-chain.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createRoleMapCache } from "../../server/managed/role-map-cache.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { perItemStore } from "./per-item-store.mjs";
import { CONTENT_SQL } from "../../server/managed/repositories/read-models.mjs";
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
const isCode = (code) => (e) => e.code === code;
const now = Date.now(),
  tenantId = randomUUID(),
  group = randomUUID();
const broad = {
  ...FACTS_READ_BUDGET,
  nodes: 10000,
  metadataBytes: 100000000,
  rawBytes: 50000000,
  catalogMetadataBytes: 50000000,
  assetBytes: 50000000,
};
const hash = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
test("transaction-bound authorized facts and projections on real PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_facts_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let client, store, temp, failure;
  const errors = [];
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    client = new pg.Client({ connectionString: connection.href });
    await client.connect();
    temp = await mkdtemp(join(tmpdir(), "atlas-facts-"));
    for (const f of [
      "001-foundation.sql",
      "002-permanent-manifest-seals.sql",
      "003-catalog-manifests.sql",
    ])
      await writeFile(
        join(temp, f),
        await readFile(
          new URL(`../../server/managed/migrations/${f}`, import.meta.url),
        ),
      );
    await migrateManaged({
      connectionString: connection.href,
      ssl: false,
      directory: temp,
    });
    store = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    async function actor(name) {
      const s = await store.transaction((tx) =>
        tx.subjects.upsert({
          tenantId,
          objectId: randomUUID(),
          displayName: name,
        }),
      );
      const session = await store.transaction((tx) =>
        tx.sessions.create({
          subjectId: s.id,
          tokenHash: "a".repeat(64),
          csrfHash: "b".repeat(64),
          absoluteExpiresAt: new Date(now + 3600000),
          idleExpiresAt: new Date(now + 3600000),
        }),
      );
      // token hashes must be unique; fix generation below on subsequent actors.
      return {
        ...s,
        eligible: true,
        complete: true,
        groupIds: [group],
        verifiedAt: now - 1,
        expiresAt: now + 600000,
        writableUntil: now + 600000,
        identityVersion: "1",
        sessionVersion: String(session.version),
        sessionId: session.id,
      };
    }
    // Test sessions are real persisted rows, not identity production evidence.
    const author = await actor("Author");
    async function employee(name) {
      const s = await store.transaction((tx) =>
        tx.subjects.upsert({
          tenantId,
          objectId: randomUUID(),
          displayName: name,
        }),
      );
      const session = await store.transaction((tx) =>
        tx.sessions.create({
          subjectId: s.id,
          tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
          csrfHash: createHash("sha256").update(randomUUID()).digest("hex"),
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
        sessionVersion: String(session.version),
        sessionId: session.id,
      };
    }
    const reader = await employee("Reader"),
      owner = await employee("Owner"),
      stranger = await employee("Stranger");
    const audit = (actorId = author.id) => ({
      actorId,
      action: "facts.fixture",
      requestId: randomUUID(),
    });
    async function folder(name, extra = {}) {
      return store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            audit: audit(),
            name,
            ownerIds: [owner.id],
            accessMode: "restricted",
            ...extra,
          });
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: owner.objectId,
            role: "folder-owner",
          });
          return f;
        },
        { policyMutation: true },
      );
    }
    const shared = await folder("Shared");
    await store.transaction(
      async (tx) => {
        for (const [a, role] of [
          [author, "contributor"],
          [reader, "reader"],
        ])
          await tx.grants.add({
            folderId: shared.id,
            tenantId,
            principalType: "user",
            objectId: a.objectId,
            role,
          });
      },
      { policyMutation: true },
    );
    const revision = (
      yaml = "diagram: 1\nnodes: []\nedges: []\n",
      extra = {},
    ) => ({
      actorId: author.id,
      sourceBytes: Buffer.from(yaml),
      valid: true,
      schemaVersion: "1",
      rendererVersion: "fixture",
      ...extra,
    });
    const document = (extra = {}) =>
      store.transaction((tx) =>
        tx.documents.create({
          folderId: shared.id,
          ownerId: owner.id,
          title: "Frozen title",
          kind: "diagram",
          visibility: "shared",
          revision: revision(),
          audit: audit(),
          ...extra,
        }),
      );
    async function submit(d, extra = {}) {
      return store.transaction((tx) =>
        tx.proposals.insert({
          tenantId,
          targetDocumentId: d.lineage?.sourceDocumentId ?? d.id,
          submittedDocumentId: d.id,
          submittedRevisionId: d.headRevisionId,
          expectedPublicationId: d.lineage?.sourcePublicationId ?? null,
          authorId: author.id,
          submittedTitle: d.title,
          submittedKind: d.kind,
          submissionSummary: "Frozen summary",
          audit: audit(),
          ...extra,
        }),
      );
    }
    async function publish(d, number = 1) {
      const p = await submit(d);
      return store.transaction(async (tx) => {
        await tx.query(
          "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=$3,version=version+1 WHERE id=$1",
          [p.id, owner.id, new Date(now)],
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
          approverId: owner.id,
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
    // Actual legacy rows precede schema4, preserving ambiguous legacy comments.
    const legacy = await document();
    let legacyPub, legacyProposal;
    await client.query("BEGIN");
    try {
      legacyProposal = randomUUID();
      legacyPub = randomUUID();
      await client.query(
        "INSERT INTO proposals(id,target_document_id,submitted_document_id,submitted_revision_id,author_id,status,comment) VALUES($1,$2,$2,$3,$4,'approved','legacy private text')",
        [legacyProposal, legacy.id, legacy.headRevisionId, author.id],
      );
      await client.query(
        "INSERT INTO publications(id,document_id,number,revision_document_id,revision_id,proposal_id,author_id,approver_id,renderer_version) VALUES($1,$2,1,$2,$3,$4,$5,$6,'fixture')",
        [
          legacyPub,
          legacy.id,
          legacy.headRevisionId,
          legacyProposal,
          author.id,
          owner.id,
        ],
      );
      await client.query(
        "INSERT INTO audit(id,actor_id,action,resource_id,request_id,resource_version) VALUES($1,$2,'fixture',$3,$4,1)",
        [randomUUID(), author.id, legacyPub, randomUUID()],
      );
      await client.query(
        "INSERT INTO audit(id,actor_id,action,resource_id,request_id,resource_version) VALUES($1,$2,'fixture',$3,$4,1)",
        [randomUUID(), author.id, legacyProposal, randomUUID()],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
    const legacyOpen = randomUUID();
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO proposals(id,target_document_id,submitted_document_id,submitted_revision_id,author_id,status) VALUES($1,$2,$2,$3,$4,'submitted')",
      [legacyOpen, legacy.id, legacy.headRevisionId, author.id],
    );
    await client.query(
      "INSERT INTO audit(id,actor_id,action,resource_id,request_id,resource_version) VALUES($1,$2,'fixture',$3,$4,1)",
      [randomUUID(), author.id, legacyOpen, randomUUID()],
    );
    await client.query("COMMIT");
    await migrateManaged({ connectionString: connection.href, ssl: false });
    const services = (extra = {}) =>
      createManagedReadServices({
        store,
        tenantId,
        readBudget: broad,
        clock: () => now,
        ...extra,
      });
    const s = services(),
      loader = createFactsLoader({ tenantId, readBudget: broad });
    await t.test(
      "real upgraded unavailable metadata stays neutral and legacy open reviews cannot approve",
      async () => {
        const dto = await s.publication({
          actor: reader,
          publicationId: legacyPub,
        });
        assert.equal(dto.title, "Published document");
        assert.equal(dto.displayMetadataStatus, "unavailable");
        assert.ok(!JSON.stringify(dto).includes("legacy private text"));
        const r = await s.review({ actor: owner, proposalId: legacyOpen });
        assert.equal(r.proposal.submittedTitle, "Review submission");
        assert.equal(r.proposal.summary, null);
        assert.deepEqual(r.access.capabilities["publication.approve"], {
          allowed: false,
          reason: "review-metadata-unavailable",
        });
      },
    );
    const baseDoc = await document(),
      base = await publish(baseDoc);
    const privateDoc = await document({
      visibility: "private",
      title: "Approved private",
      origin: {
        sourceDocumentId: baseDoc.id,
        sourcePublicationId: base.id,
        sourceRevisionId: base.revisionId,
      },
      revision: revision(
        "\uFEFF# exact 東京\r\ndiagram: 1\r\nnodes: []\r\nedges: []  \r\n",
      ),
    });
    const pending = await submit(privateDoc),
      approved = await publish(privateDoc, 2);
    await t.test(
      "private publication reveals exact submitted bytes/frozen metadata while authoring aggregate remains private",
      async () => {
        const submitted = await s.publicationSnapshot({
          actor: reader,
          publicationId: approved.id,
        });
        assert.equal(submitted.publication.title, "Approved private");
        assert.equal(
          submitted.snapshot.root.yaml,
          "\uFEFF# exact 東京\r\ndiagram: 1\r\nnodes: []\r\nedges: []  \r\n",
        );
        assert.equal(
          submitted.snapshot.root.contentHash,
          hash(Buffer.from(submitted.snapshot.root.yaml)),
        );
        assert.deepEqual(submitted.snapshot.components, []);
        const text = JSON.stringify(submitted);
        for (const value of [
          privateDoc.id,
          "objectKey",
          "sessionId",
          "sourceDocumentId",
          "creationXid",
        ])
          assert.ok(!text.includes(value), value);
        await assert.rejects(
          s.authoringDocument({ actor: reader, documentId: privateDoc.id }),
          isCode("not-found"),
        );
        await assert.rejects(
          s.authoringDocument({ actor: reader, documentId: baseDoc.id }),
          isCode("not-found"),
        );
        await assert.rejects(
          s.resourceAccess({ actor: reader, documentId: baseDoc.id }),
          isCode("not-found"),
        );
        await store.transaction((tx) =>
          tx.documents.rename({
            documentId: privateDoc.id,
            title: "Secret later rename",
            expectedVersion: privateDoc.version,
            audit: audit(),
          }),
        );
        await store.transaction(async (tx) => {
          const d = await tx.documents.get(baseDoc.id);
          await tx.documents.rename({
            documentId: d.id,
            title: "Mutable target",
            expectedVersion: d.version,
            audit: audit(),
          });
        });
        const dto = await s.publishedDocument({
          actor: reader,
          documentId: baseDoc.id,
        });
        assert.equal(dto.document.title, "Approved private");
        assert.ok(!JSON.stringify(dto).includes("Secret later rename"));
      },
    );
    await t.test(
      "review pins submitted/base across later save and current pointer changes",
      async () => {
        const old = await s.review({ actor: owner, proposalId: pending.id });
        assert.equal(old.proposal.baseStatus, "stale");
        assert.equal(old.base.root.revisionId, base.revisionId);
        assert.equal(old.submitted.root.revisionId, privateDoc.headRevisionId);
        // DG-610: with the facts a review really loads, `stale-base` is for who may approve.
        const approve = async (actor) =>
          (await s.review({ actor, proposalId: pending.id })).access
            .capabilities["publication.approve"];
        assert.deepEqual(await approve(owner), {
          allowed: false,
          reason: "stale-base",
        });
        assert.deepEqual(await approve(author), {
          allowed: false,
          reason: "forbidden",
        });
        const current = await store.read((tx) =>
          tx.documents.get(privateDoc.id),
        );
        await store.transaction((tx) =>
          tx.documents.append({
            documentId: current.id,
            expectedHeadRevisionId: current.headRevisionId,
            expectedVersion: current.version,
            revision: revision("diagram: 1\nname: private next\n", {
              valid: false,
            }),
            audit: audit(),
          }),
        );
        const dto = await s.review({ actor: owner, proposalId: pending.id });
        assert.equal(dto.submitted.root.yaml, old.submitted.root.yaml);
        assert.equal(dto.base.root.yaml, old.base.root.yaml);
        assert.ok(dto.comparison.exactYamlDiff.includes("before.yaml"));
        assert.ok(!JSON.stringify(dto).includes("private next"));
      },
    );
    await t.test(
      "immutable author survives owner transfer; exact zero/two roots fail closed",
      async () => {
        await store.transaction(
          async (tx) => {
            await tx.query(
              "UPDATE documents SET owner_id=$2,version=version+1 WHERE id=$1",
              [privateDoc.id, owner.id],
            );
            await tx.audit.append({
              ...audit(),
              resourceId: privateDoc.id,
              resourceVersion: (await tx.documents.get(privateDoc.id)).version,
            });
          },
          { policyMutation: true },
        );
        const facts = await store.read((tx) =>
          loader.load(tx, {
            actor: author,
            now,
            action: "document.read",
            resource: { kind: "document", id: privateDoc.id },
            operation: {},
          }),
        );
        assert.equal(facts.documents[privateDoc.id].authorId, author.id);
        assert.equal(facts.documents[privateDoc.id].ownerId, owner.id);
        await assert.rejects(
          s.authoringDocument({ actor: owner, documentId: privateDoc.id }),
          isCode("not-found"),
        );
        for (const mode of ["zero", "two"]) {
          const d = await document();
          await client.query("BEGIN");
          await client.query("ALTER TABLE revisions DISABLE TRIGGER ALL");
          if (mode === "zero")
            await client.query(
              "UPDATE revisions SET parent_revision_id=id WHERE id=$1",
              [d.headRevisionId],
            );
          else
            await client.query(
              "INSERT INTO revisions(id,document_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,summary,review_target_id,review_base_publication_id) SELECT $2,document_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,summary,review_target_id,review_base_publication_id FROM revisions WHERE id=$1",
              [d.headRevisionId, randomUUID()],
            );
          await client.query("ALTER TABLE revisions ENABLE TRIGGER ALL");
          await client.query("COMMIT");
          await assert.rejects(
            s.authoringDocument({ actor: author, documentId: d.id }),
            isCode("unavailable"),
          );
          await client.query("BEGIN");
          await client.query("ALTER TABLE revisions DISABLE TRIGGER ALL");
          if (mode === "zero")
            await client.query(
              "UPDATE revisions SET parent_revision_id=NULL WHERE id=$1",
              [d.headRevisionId],
            );
          else
            await client.query(
              "DELETE FROM revisions WHERE document_id=$1 AND id<>$2",
              [d.id, d.headRevisionId],
            );
          await client.query("ALTER TABLE revisions ENABLE TRIGGER ALL");
          await client.query("COMMIT");
        }
      },
    );
    await t.test(
      "a folder-member refusal names its counts and the facts step that asked",
      async () => {
        // Production 2026-11-07: every Public head was refused here.
        const parent = await folder("Member parent"),
          child = await folder("Member child", {
            parentId: parent.id,
            accessMode: "inherited",
          }),
          d = await document({ folderId: child.id }),
          narrow = createFactsLoader({
            tenantId,
            readBudget: { ...broad, folderMembers: 3 },
          });
        const error = await store
          .read((tx) =>
            narrow.load(tx, {
              actor: owner,
              now,
              action: "document.read",
              resource: { kind: "document", id: d.id },
              operation: {},
            }),
          )
          .then(
            () => assert.fail("loaded"),
            (e) => e,
          );
        assert.equal(error.code, "read-budget-exceeded");
        const [link] = errorChain(error);
        assert.deepEqual(
          {
            walkFolders: link.budget.walkFolders,
            walkMembers: link.budget.walkMembers,
            walkLimit: link.budget.walkLimit,
            limit: link.budget.limit,
            charged: link.budget.charged,
            folders: link.budget.folders,
          },
          {
            walkFolders: 2,
            walkMembers: 4,
            walkLimit: 3,
            limit: 3,
            charged: 0,
            folders: 0,
          },
        );
        assert.ok(link.budget.documents >= 1);
        assert.match(link.site, /^facts\.mjs:\d+ \S+/);
      },
    );
    await t.test(
      "one request charges a folder chain's members once, however many of its items it loads",
      async () => {
        // DG-332: the same shared chain as above (2 folders, 4 members), its
        // items loaded one after another in one transaction, the remaining
        // budget carried from load to load as the service context does.
        // Production 2026-11-07: a Public head naming many parts in the same
        // folders spent the chain's members once per part.
        const chain = async (name) => {
          const parent = await folder(`${name} parent`),
            child = await folder(`${name} child`, {
              parentId: parent.id,
              accessMode: "inherited",
            });
          return Promise.all(
            [1, 2, 3].map(() => document({ folderId: child.id })),
          );
        };
        const items = await chain("Charged once"),
          other = await chain("Charged twice");
        const loads = (tx, documents, state) =>
          documents.reduce(
            (previous, d) =>
              previous.then(async () => {
                const facts = await createFactsLoader({
                  tenantId,
                  readBudget: { ...broad, ...state.remaining },
                }).load(tx, {
                  actor: owner,
                  now,
                  action: "document.read",
                  resource: { kind: "document", id: d.id },
                  operation: {},
                });
                state.remaining = {
                  folderMembers: facts.readRemaining.folderMembers,
                };
                state.seen.push(facts.readRemaining.folderMembers);
              }),
            Promise.resolve(),
          );
        const once = { remaining: { folderMembers: 5 }, seen: [] };
        await store.read((tx) => loads(tx, items, once));
        // 4 members charged by the first load, none by the next two.
        assert.deepEqual(once.seen, [1, 1, 1]);
        // A budget the first load spends exactly: the next two loads start
        // with nothing left and still load, their folders charged already.
        const exact = { remaining: { folderMembers: 4 }, seen: [] };
        await store.read((tx) => loads(tx, items, exact));
        assert.deepEqual(exact.seen, [0, 0, 0]);
        // A second, different chain in the same request is still charged:
        // its 4 members exceed the 1 left.
        const twice = { remaining: { folderMembers: 5 }, seen: [] };
        const error = await store
          .read((tx) => loads(tx, [items[0], other[0]], twice))
          .then(
            () => assert.fail("loaded"),
            (e) => e,
          );
        assert.equal(error.code, "read-budget-exceeded");
        assert.deepEqual(twice.seen, [1]);
        const [link] = errorChain(error);
        assert.equal(link.budget.limit, 1);
        assert.equal(link.budget.transactionCharged, 4);
      },
    );
    await t.test(
      "a grant change made inside a write transaction is seen by the next check of that transaction",
      async () => {
        // DG-337 "Set reads and memo": the shared-reads loader memoizes
        // within the request, in a write transaction too, and drops its
        // memo on the transaction's own writes (read-models.mjs
        // `observeWrites`). Here the same loader decides twice in one
        // policy transaction around a grant change; the second decision
        // must see the change, never the memo of the first.
        const box = await folder("Recheck"),
          d = await document({ folderId: box.id });
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: box.id,
              tenantId,
              principalType: "user",
              objectId: reader.objectId,
              role: "contributor",
            }),
          { policyMutation: true },
        );
        const loader = createFactsLoader({
          tenantId,
          readBudget: broad,
          sharedReads: true,
        });
        // The decision's code: "allow", or the refusal ("not-found" when
        // the loader itself finds no way to the document).
        const decide = async (tx, actor) => {
          const input = {
            actor,
            now,
            action: "document.read",
            resource: {
              kind: "document",
              id: d.id,
              revisionId: d.headRevisionId,
            },
            operation: {},
          };
          try {
            const facts = await loader.load(tx, input);
            return evaluatePolicy({ ...input, facts }).code;
          } catch (error) {
            if (error.code === "not-found") return "not-found";
            throw error;
          }
        };
        // Allowed, or refused for want of access (never for a malformed
        // check, which would refuse both people alike).
        const codes = [];
        const allowed = async (tx, actor) => {
          const code = await decide(tx, actor);
          codes.push(code);
          assert.ok(["allow", "forbidden", "not-found"].includes(code), code);
          return code === "allow";
        };
        // The bare title write has no audit row, so the commit would be
        // refused; the transaction ends in a rollback once both checks ran.
        let seen = null;
        const rollback = new Error("rollback after the checks");
        const ended = await store
          .transaction(
            async (tx) => {
              const before = [
                await allowed(tx, reader),
                await allowed(tx, stranger),
              ];
              // The reader loses the grant; the stranger gains one. A content
              // write first keeps the place reads (DG-342), so the grant
              // write is the one that must drop them.
              await tx.query(
                "UPDATE documents SET title=$2,version=version+1 WHERE id=$1",
                [d.id, "Recheck title"],
              );
              await tx.query(
                "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
                [box.id, reader.objectId],
              );
              await tx.grants.add({
                folderId: box.id,
                tenantId,
                principalType: "user",
                objectId: stranger.objectId,
                role: "contributor",
              });
              seen = {
                before,
                after: [await allowed(tx, reader), await allowed(tx, stranger)],
              };
              throw rollback;
            },
            { policyMutation: true },
          )
          .then(
            () => "committed",
            (error) => error,
          );
        assert.notEqual(ended, "committed");
        assert.ok(seen, `the checks ran: ${ended?.code ?? ended}`);
        assert.deepEqual(seen.before, [true, false], codes.join());
        assert.deepEqual(seen.after, [false, true], codes.join());
      },
    );
    await t.test(
      "a refused load charges nothing, and with nothing left a new chain is refused at its first member",
      async () => {
        // DG-332: each chain is 2 folders of 2 members (an owner and a
        // grant each). A load the budget refuses must leave the request's
        // charged folders as they were, so the same folders are refused
        // again instead of reloading partly paid for.
        const chain = async (name) => {
          const parent = await folder(`${name} parent`),
            child = await folder(`${name} child`, {
              parentId: parent.id,
              accessMode: "inherited",
            });
          return document({ folderId: child.id });
        };
        const paid = await chain("Paid"),
          refused = await chain("Refused"),
          fresh = await chain("Fresh");
        const load = (tx, d, folderMembers) =>
          createFactsLoader({
            tenantId,
            readBudget: { ...broad, folderMembers },
          }).load(tx, {
            actor: owner,
            now,
            action: "document.read",
            resource: { kind: "document", id: d.id },
            operation: {},
          });
        // Observations are asserted outside the transaction: the store
        // reports a failure inside it as store-unavailable.
        const outcome = (promise) =>
          promise.then(
            () => "loaded",
            (e) => e,
          );
        const partial = await store.read(async (tx) => {
          const first = await load(tx, paid, 7);
          const charged = transactionFolderMembers(tx);
          // 3 left: the walk may read 7 (3 plus the 4 charged), so the
          // loader itself refuses the second folder of the new chain.
          const error = await outcome(load(tx, refused, 3));
          const afterRefusal = transactionFolderMembers(tx);
          const again = await outcome(load(tx, refused, 3));
          return {
            remaining: first.readRemaining.folderMembers,
            charged,
            error,
            afterRefusal,
            again,
            afterAgain: transactionFolderMembers(tx),
          };
        });
        assert.equal(partial.remaining, 3);
        assert.equal(partial.charged, 4);
        assert.equal(partial.error.code, "read-budget-exceeded");
        assert.equal(errorChain(partial.error)[0].budget.charged, 4);
        // The refused chain's first folder is not the request's.
        assert.equal(partial.afterRefusal, 4);
        // So the same chain with the same 3 left is refused again.
        assert.equal(partial.again.code, "read-budget-exceeded");
        assert.equal(partial.afterAgain, 4);
        // A budget the first chain spends exactly leaves nothing: a chain
        // not yet charged is refused at its first member, before any of its
        // folders is accepted.
        const empty = await store.read(async (tx) => {
          const first = await load(tx, paid, 4);
          return {
            remaining: first.readRemaining.folderMembers,
            error: await outcome(load(tx, fresh, 0)),
            charged: transactionFolderMembers(tx),
          };
        });
        assert.equal(empty.remaining, 0);
        assert.equal(empty.error.code, "read-budget-exceeded");
        const [link] = errorChain(empty.error);
        assert.deepEqual(
          {
            limit: link.budget.limit,
            charged: link.budget.charged,
            folders: link.budget.folders,
            transactionCharged: link.budget.transactionCharged,
          },
          { limit: 0, charged: 2, folders: 0, transactionCharged: 4 },
        );
        assert.equal(empty.charged, 4);
      },
    );
    await t.test(
      "the service context refuses nothing left before loading only while its transaction charged nothing",
      async () => {
        const parent = await folder("Context parent"),
          child = await folder("Context child", {
            parentId: parent.id,
            accessMode: "inherited",
          }),
          d = await document({ folderId: child.id }),
          c = createServiceContext({
            store,
            tenantId,
            readBudget: broad,
            clock: () => now,
          }),
          resource = { kind: "document", id: d.id };
        const outcome = (promise) =>
          promise.then(
            () => "loaded",
            (e) => e,
          );
        const refused = await store.read(async (tx) => {
          const state = await c.authenticate(tx, owner);
          state.readBudget = { ...state.readBudget, folderMembers: 0 };
          const first = await outcome(
            c.load(tx, owner, state, "document.read", resource),
          );
          const chargedFirst = transactionFolderMembers(tx);
          const narrow = await outcome(
            createFactsLoader({
              tenantId,
              readBudget: { ...broad, folderMembers: 3 },
            }).load(tx, {
              actor: owner,
              now,
              action: "document.read",
              resource,
              operation: {},
            }),
          );
          const chargedNarrow = transactionFolderMembers(tx);
          const again = await outcome(
            c.load(tx, owner, state, "document.read", resource),
          );
          return { first, chargedFirst, narrow, chargedNarrow, again };
        });
        assert.equal(refused.first.code, "capacity-exceeded");
        assert.equal(refused.chargedFirst, 0);
        assert.equal(refused.narrow.code, "read-budget-exceeded");
        // A refused load charges nothing, so the check still refuses.
        assert.equal(refused.chargedNarrow, 0);
        assert.equal(refused.again.code, "capacity-exceeded");
        // Once a load charged the chain, nothing left still loads it.
        const paid = await store.read(async (tx) => {
          const state = await c.authenticate(tx, owner);
          await c.load(tx, owner, state, "document.read", resource);
          const charged = transactionFolderMembers(tx);
          state.readBudget = { ...state.readBudget, folderMembers: 0 };
          const second = await outcome(
            c.load(tx, owner, state, "document.read", resource),
          );
          return { charged, second, after: transactionFolderMembers(tx) };
        });
        assert.equal(paid.charged, 4);
        assert.equal(paid.second, "loaded", String(paid.second?.code));
        assert.equal(paid.after, 4);
      },
    );
    await t.test(
      "restricted child is discoverable and hidden parent ID is never displayed",
      async () => {
        const parent = await folder("Hidden parent"),
          child = await folder("Visible child", { parentId: parent.id });
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: child.id,
              tenantId,
              principalType: "user",
              objectId: stranger.objectId,
              role: "reader",
            }),
          { policyMutation: true },
        );
        const page = await s.scan({
          actor: stranger,
          collection: "folders",
          filters: {},
          position: null,
          limit: 100,
        });
        assert.equal(page.exhausted, true);
        assert.equal(page.nextPosition, null);
        assert.ok(!JSON.stringify(page.items).includes(parent.id));
        assert.equal(page.items.find((f) => f.id === child.id).parentId, null);
        const inherited = await folder("Inherited child", {
          parentId: shared.id,
          accessMode: "inherited",
        });
        assert.equal(
          (await s.folderAccess({ actor: reader, folderId: inherited.id }))
            .role,
          "reader",
        );
        const foreignGrant = await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: inherited.id,
              tenantId: randomUUID(),
              principalType: "group",
              objectId: randomUUID(),
              role: "reader",
            }),
          { policyMutation: true },
        );
        await assert.rejects(
          s.folderAccess({ actor: reader, folderId: inherited.id }),
          isCode("unavailable"),
        );
        await store.transaction(
          (tx) =>
            tx.query("DELETE FROM folder_grants WHERE id=$1", [
              foreignGrant.id,
            ]),
          { policyMutation: true },
        );
        const ancestor = await store.transaction(
          async (tx) => {
            const f = await tx.folders.create({
              audit: audit(),
              name: "Ancestor owner",
              accessMode: "restricted",
              ownerIds: [author.id],
            });
            await tx.grants.add({
              folderId: f.id,
              tenantId,
              principalType: "user",
              objectId: author.objectId,
              role: "folder-owner",
            });
            return f;
          },
          { policyMutation: true },
        );
        const cutoff = await folder("Restricted cutoff", {
          parentId: ancestor.id,
        });
        await assert.rejects(
          s.folderAccess({ actor: author, folderId: cutoff.id }),
          isCode("not-found"),
        );
        const access = await s.folderAccess({
          actor: stranger,
          folderId: child.id,
        });
        assert.equal(access.role, "reader");
        assert.equal(access.boundaryId, child.id);
        await assert.rejects(
          s.folderAccess({ actor: stranger, folderId: parent.id }),
          isCode("not-found"),
        );
      },
    );
    await t.test(
      "access DTOs hide unreadable inherited ancestors consistently",
      async () => {
        const parent = await folder("Access hidden parent"),
          child = await folder("Access local contributor", {
            parentId: parent.id,
            accessMode: "inherited",
          });
        await store.transaction(
          async (tx) => {
            for (const a of [stranger, author])
              await tx.grants.add({
                folderId: child.id,
                tenantId,
                principalType: "user",
                objectId: a.objectId,
                role: "contributor",
              });
          },
          { policyMutation: true },
        );
        const d = await document({ folderId: child.id }),
          pub = await publish(d);
        await assert.rejects(
          s.folderAccess({ actor: stranger, folderId: parent.id }),
          isCode("not-found"),
        );
        const folderDto = await s.folderAccess({
          actor: stranger,
          folderId: child.id,
        });
        assert.equal(folderDto.role, "contributor");
        assert.equal(folderDto.boundaryId, null);
        assert.equal(folderDto.inheritedFrom, null);
        const resourceDto = await s.resourceAccess({
          actor: stranger,
          documentId: d.id,
        });
        assert.equal(resourceDto.boundaryId, null);
        const publicationDto = await s.publicationSnapshot({
          actor: stranger,
          publicationId: pub.id,
        });
        assert.equal(publicationDto.access.boundaryId, null);
        for (const dto of [folderDto, resourceDto, publicationDto])
          assert.ok(!JSON.stringify(dto).includes(parent.id));
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: parent.id,
              tenantId,
              principalType: "user",
              objectId: stranger.objectId,
              role: "reader",
            }),
          { policyMutation: true },
        );
        const visible = await s.folderAccess({
          actor: stranger,
          folderId: child.id,
        });
        assert.equal(visible.boundaryId, parent.id);
        assert.equal(visible.inheritedFrom, parent.id);
        assert.equal(
          (await s.resourceAccess({ actor: stranger, documentId: d.id }))
            .boundaryId,
          parent.id,
        );
      },
    );
    await t.test(
      "sealed ordinary/catalog references and exact asset memberships remain scoped",
      async () => {
        const component = await document({
            kind: "component",
            title: "Component",
          }),
          cpub = await publish(component);
        const bytes = Buffer.from("png"),
          asset = await store.transaction((tx) =>
            tx.assets.createValidated({
              objectKey: "PRIVATE_PROVIDER_KEY",
              contentHash: hash(bytes),
              byteLength: bytes.length,
              contentType: "image/png",
            }),
          );
        const desc = (role, vendor) => ({
            format: "atlas-catalog-v1",
            role,
            vendor,
          }),
          entry = {
            name: "lucide/server",
            vendor: "lucide",
            slug: "server",
            label: "Server",
            tags: [],
            aliases: [],
            icon: "lucide/server",
            curated: true,
            iconPath: "/private/icons/server.svg",
          };
        const snap = {
          reference: "catalog/lucide/server",
          requestedReferences: ["catalog/lucide/server"],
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
            generation: "historical",
            slots: [{ descriptor: desc("hierarchy", null), documentId: null }],
          },
          catalogSnapshots: [snap],
        };
        const d = await document({
            revision: revision(undefined, {
              dependencies: [
                {
                  kind: "diagram",
                  reference: "ws/parts/component.yaml",
                  documentId: component.id,
                  revisionId: component.headRevisionId,
                  contentHash: hash(revision().sourceBytes),
                  authority: {
                    type: "publication",
                    publicationId: cpub.id,
                    targetDocumentId: component.id,
                  },
                },
              ],
              manifest,
              assetIds: [asset.id],
            }),
          }),
          p = await publish(d);
        const dto = await s.publicationSnapshot({
          actor: reader,
          publicationId: p.id,
        });
        assert.equal(dto.snapshot.components.length, 1);
        assert.ok(!Object.hasOwn(dto.snapshot.components[0], "revisionId"));
        assert.equal(dto.snapshot.catalog[0].metadataHash, snap.metadataHash);
        assert.ok(
          !Object.hasOwn(dto.snapshot.catalog[0].catalogEntry, "iconPath"),
        );
        assert.equal(
          dto.snapshot.assets[0].contentUrl,
          `/api/v1/publications/${p.id}/assets/${asset.id}/content`,
        );
        assert.ok(!JSON.stringify(dto).includes("PRIVATE_PROVIDER_KEY"));
        const ref = await s.referenceSnapshot({
          actor: reader,
          scope: { type: "publication", publicationId: p.id },
          reference: "ws/parts/component.yaml",
        });
        assert.equal(ref.root.contentHash, hash(revision().sourceBytes));
        await assert.rejects(
          s.referenceSnapshot({
            actor: reader,
            scope: { type: "publication", publicationId: p.id },
            reference: "ws/adjacent.yaml",
          }),
          isCode("not-found"),
        );
        const adjacent = await document({
          visibility: "private",
          title: "Adjacent private asset container",
          revision: revision(undefined, { assetIds: [asset.id] }),
        });
        const f = await store.read((tx) =>
          loader.load(tx, {
            actor: reader,
            now,
            action: "publication.read",
            resource: { kind: "publication", id: p.id },
            operation: {},
          }),
        );
        assert.equal(
          evaluatePolicy({
            actor: reader,
            now,
            facts: f,
            action: "asset.read",
            resource: {
              kind: "asset",
              id: asset.id,
              documentId: component.id,
              revisionId: component.headRevisionId,
            },
            operation: { view: "publication", publicationId: p.id },
          }).allowed,
          false,
        );
        // The image's owners are its links to this load's revisions only: the
        // adjacent private revision's link is never read (DG-145 review).
        assert.deepEqual(f.assets[asset.id].owners, [
          { documentId: d.id, revisionId: d.headRevisionId },
        ]);
        assert.equal(
          evaluatePolicy({
            actor: reader,
            now,
            facts: f,
            action: "asset.read",
            resource: {
              kind: "asset",
              id: asset.id,
              documentId: adjacent.id,
              revisionId: adjacent.headRevisionId,
            },
            operation: { view: "publication", publicationId: p.id },
          }).allowed,
          false,
        );
        assert.ok(
          !JSON.stringify(
            await s.publicationSnapshot({ actor: reader, publicationId: p.id }),
          ).includes(adjacent.id),
        );
        // Retained historical captured registrations stay valid after unrelated changes.
        const slots = await store.read((tx) =>
          tx.readModels.catalogs.readRegistrationSlots({
            tenantId,
            descriptors: [desc("hierarchy", null)],
            maxSlots: 1,
          }),
        );
        assert.deepEqual(slots.slots[0].documentId, null);
        assert.ok(BigInt(f.readConsumption.catalogMetadataBytes) > 0n);
      },
    );
    await t.test(
      "multi-source private published catalogs preserve owning tuples and current source rights",
      async () => {
        const desc = (role, vendor) => ({
          format: "atlas-catalog-v1",
          role,
          vendor,
        });
        const descriptors = [
            desc("hierarchy", null),
            desc("parts", "acme"),
            desc("vendor", "acme"),
          ],
          catalogs = [];
        // A registered catalog entry lives in the Catalog area (migration
        // 022, DG-129; DG-299: the Catalog root or any folder below it). The
        // root carries the same grants as the Shared folder, so every read
        // below has the rights it had there.
        const user = (who, role) => ({
          id: randomUUID(),
          role,
          principal: { tenantId, type: "user", objectId: who.objectId },
        });
        const catalogRoot = await store.transaction(
          async (tx) =>
            (
              await tx.folders.createCatalogRoot({
                ownerId: owner.id,
                grants: [
                  user(owner, "folder-owner"),
                  user(author, "contributor"),
                  user(reader, "reader"),
                ],
                tenantId,
                audit: audit(),
              })
            ).value,
          { policyMutation: true },
        );
        const catalogFolder = catalogRoot;
        for (const descriptor of descriptors) {
          const d = await document({
            folderId: catalogFolder.id,
            kind: "catalog-entry",
            catalogSource: descriptor,
          });
          catalogs.push(d);
          await store.transaction(
            (tx) =>
              tx.catalogs.register({
                documentId: d.id,
                descriptor,
                audit: audit(),
              }),
            { policyMutation: true },
          );
        }
        const publications = [];
        for (const d of catalogs) publications.push(await publish(d));
        const copied = await document({
            kind: "catalog-entry",
            catalogSource: descriptors[1],
            visibility: "private",
            title: "Private reviewed parts",
            origin: {
              sourceDocumentId: catalogs[1].id,
              sourcePublicationId: publications[1].id,
              sourceRevisionId: publications[1].revisionId,
            },
          }),
          reviewed = await publish(copied, 2);
        const slots = await store.read((tx) =>
          tx.readModels.catalogs.readRegistrationSlots({
            tenantId,
            descriptors,
            maxSlots: 3,
          }),
        );
        assert.equal(slots.complete, true);
        const entry = {
          name: "acme/parts/gateway",
          legacyName: "acme/gateway",
          vendor: "acme",
          slug: "gateway",
          label: "Gateway",
          tags: [],
          aliases: [],
          icon: "acme/server",
          curated: true,
          part: { subtitle: "Gateway" },
        };
        const sources = catalogs.map((d, i) => ({
          role: descriptors[i].role,
          vendor: descriptors[i].vendor,
          documentId: i === 1 ? copied.id : d.id,
          revisionId: i === 1 ? copied.headRevisionId : d.headRevisionId,
          contentHash: hash(revision().sourceBytes),
          authority: {
            type: "publication",
            publicationId: i === 1 ? reviewed.id : publications[i].id,
            targetDocumentId: d.id,
          },
        }));
        const entrySnapshot = {
          reference: "catalog/acme/parts/gateway",
          requestedReferences: ["catalog/acme/gateway"],
          catalogEntry: entry,
          metadataHash: `sha256:${hashMetadata(entry)}`,
          adapterVersion: "atlas-catalog-v1",
          iconIndexHash: `sha256:${"c".repeat(64)}`,
          provenance: "managed-catalog",
          sources,
        };
        const manifest = {
          version: 2,
          registrationSnapshot: {
            version: 1,
            complete: true,
            generation: "retained-generation",
            slots: slots.slots.map(({ descriptor, documentId }) => ({
              descriptor,
              documentId,
            })),
          },
          catalogSnapshots: [entrySnapshot],
        };
        const consumer = await document({
            revision: revision(undefined, { manifest }),
          }),
          published = await publish(consumer);
        const dto = await s.publicationSnapshot({
          actor: reader,
          publicationId: published.id,
        });
        assert.equal(
          dto.snapshot.catalog[0].metadataHash,
          entrySnapshot.metadataHash,
        );
        assert.equal(dto.snapshot.components.length, 0);
        assert.ok(!JSON.stringify(dto).includes(copied.id));
        const f = await store.read((tx) =>
          loader.load(tx, {
            actor: reader,
            now,
            action: "publication.read",
            resource: { kind: "publication", id: published.id },
            operation: {},
          }),
        );
        assert.equal(
          f.revisions[consumer.headRevisionId].catalogSnapshots[0].sources[1]
            .documentId,
          copied.id,
        );
        assert.equal(
          f.revisions[consumer.headRevisionId].registrationSnapshot.generation,
          "retained-generation",
        );
        for (const mutate of [
          (f) => {
            f.revisions[
              consumer.headRevisionId
            ].catalogSnapshots[0].sources[1].authority.publicationId =
              publications[1].id;
          },
          (f) => {
            f.revisions[
              consumer.headRevisionId
            ].catalogSnapshots[0].metadataHash = `sha256:${"f".repeat(64)}`;
          },
          (f) => {
            f.revisions[
              consumer.headRevisionId
            ].registrationSnapshot.slots.pop();
          },
        ]) {
          const changed = structuredClone(f);
          mutate(changed);
          assert.equal(
            evaluatePolicy({
              actor: reader,
              now,
              facts: changed,
              action: "publication.read",
              resource: { kind: "publication", id: published.id },
            }).allowed,
            false,
          );
        }
        const repeated = await document({
            revision: revision(undefined, { manifest }),
          }),
          root = await document({
            revision: revision(undefined, {
              manifest,
              dependencies: [
                {
                  kind: "diagram",
                  reference: "ws/repeated.yaml",
                  documentId: repeated.id,
                  revisionId: repeated.headRevisionId,
                  contentHash: hash(revision().sourceBytes),
                },
              ],
            }),
          });
        const counted = await store.read((tx) =>
          loader.load(tx, {
            actor: author,
            now,
            action: "document.read",
            resource: { kind: "document", id: root.id },
            operation: {},
          }),
        );
        assert.equal(
          BigInt(counted.readConsumption.catalogMetadataBytes),
          2n * BigInt(f.readConsumption.catalogMetadataBytes),
        );
        const boundedFacts = {
          ...counted,
          limits: {
            ...counted.limits,
            maxClosureBytes: Number(
              BigInt(counted.readConsumption.rawBytes) +
                BigInt(counted.readConsumption.catalogMetadataBytes) -
                1n,
            ),
          },
        };
        assert.equal(
          evaluatePolicy({
            actor: author,
            now,
            facts: boundedFacts,
            action: "document.read",
            resource: {
              kind: "document",
              id: root.id,
              revisionId: root.headRevisionId,
            },
          }).allowed,
          false,
        );
        // The reader loses the right to read the catalog sources. A
        // registered entry cannot leave the Catalog (migration 022), so
        // the rights go with the reader's grant there instead of a move.
        await store.transaction(
          (tx) =>
            tx.query(
              "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
              [catalogRoot.id, reader.objectId],
            ),
          { policyMutation: true },
        );
        await assert.rejects(
          s.publicationSnapshot({ actor: reader, publicationId: published.id }),
          isCode("not-found"),
        );
      },
    );
    await t.test(
      "real never-signed-in directory assignee passes assignment only, not actor authentication",
      async () => {
        const candidate = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId: randomUUID(),
            displayName: "Eligible new owner",
          }),
        );
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: shared.id,
              tenantId,
              principalType: "user",
              objectId: candidate.objectId,
              role: "reader",
            }),
          { policyMutation: true },
        );
        const evidence = {
          tenantId,
          objectId: candidate.objectId,
          displayName: candidate.displayName,
          eligible: true,
          complete: true,
          groupIds: [],
          identityVersion: "directory-v1",
          verifiedAt: now - 1,
          expiresAt: now + 60000,
        };
        const f = await store.read((tx) =>
          loader.load(tx, {
            actor: owner,
            now,
            action: "document.owner.manage",
            resource: { kind: "document", id: baseDoc.id },
            operation: { ownerId: candidate.id },
            assignmentEvidence: { [candidate.id]: evidence },
          }),
        );
        const decide = (facts) =>
          evaluatePolicy({
            actor: owner,
            now,
            facts,
            action: "document.owner.manage",
            resource: { kind: "document", id: baseDoc.id },
            operation: { ownerId: candidate.id },
          });
        assert.equal(decide(f).allowed, true);
        assert.equal(f.subjects[candidate.id].sessionVersion, undefined);
        for (const invalid of [
          { eligible: false },
          { complete: false },
          { expiresAt: now },
          { verifiedAt: now + 1 },
          { revoked: true },
          { identityVersion: "" },
          { tenantId: randomUUID() },
        ]) {
          const changed = structuredClone(f);
          Object.assign(changed.subjects[candidate.id], invalid);
          assert.equal(decide(changed).allowed, false);
        }
      },
    );
    await t.test(
      "existing nonactor owners retain matching directory evidence through normalization",
      async () => {
        const candidate = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId: randomUUID(),
            displayName: "Existing directory owner",
          }),
        );
        const f = await folder("Assignment preservation", {
          ownerIds: [owner.id, candidate.id],
        });
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: f.id,
              tenantId,
              principalType: "user",
              objectId: candidate.objectId,
              role: "folder-owner",
            }),
          { policyMutation: true },
        );
        const evidence = {
          tenantId,
          objectId: candidate.objectId,
          eligible: true,
          complete: true,
          groupIds: [],
          identityVersion: "directory-v1",
          verifiedAt: now - 1,
          expiresAt: now + 60000,
          sessionVersion: "untrusted",
        };
        const operation = {
          accessMode: "restricted",
          ownerIds: [owner.id, candidate.id],
          grants: [owner, candidate].map((a) => ({
            role: "folder-owner",
            principal: { tenantId, type: "user", objectId: a.objectId },
          })),
        };
        const input = {
          actor: owner,
          now,
          action: "folder.manage",
          resource: { kind: "folder", id: f.id },
          operation,
        };
        const facts = await store.read((tx) =>
          loader.load(tx, {
            ...input,
            assignmentEvidence: {
              [candidate.id]: evidence,
              [owner.id]: {
                ...owner,
                sessionVersion: "forged",
                eligible: false,
              },
            },
          }),
        );
        assert.equal(facts.subjects[candidate.id].eligible, true);
        assert.equal(facts.subjects[candidate.id].sessionVersion, undefined);
        assert.equal(
          facts.subjects[owner.id].sessionVersion,
          owner.sessionVersion,
        );
        assert.equal(facts.subjects[owner.id].eligible, true);
        assert.equal(evaluatePolicy({ ...input, facts }).allowed, true);
        for (const invalid of [
          { objectId: randomUUID() },
          { tenantId: randomUUID() },
          { id: randomUUID() },
        ])
          await assert.rejects(
            store.read((tx) =>
              loader.load(tx, {
                ...input,
                assignmentEvidence: {
                  [candidate.id]: { ...evidence, ...invalid },
                },
              }),
            ),
            isCode("policy-unavailable"),
          );
        const revoked = await store.read((tx) =>
          loader.load(tx, {
            ...input,
            assignmentEvidence: {
              [candidate.id]: { ...evidence, revoked: true },
            },
          }),
        );
        assert.equal(
          evaluatePolicy({ ...input, facts: revoked }).allowed,
          false,
        );
      },
    );
    await t.test(
      "protected reads and actual policy mutations retain two-client lock ordering",
      async () => {
        const changing = await employee("Racing reader");
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: shared.id,
              tenantId,
              principalType: "user",
              objectId: changing.objectId,
              role: "reader",
            }),
          { policyMutation: true },
        );
        let arrived, release;
        const atRead = new Promise((r) => (arrived = r)),
          permit = new Promise((r) => (release = r));
        const protectedStore = {
          read: (fn) =>
            store.read(async (tx) => {
              // The reader pauses right after its session row is read
              // (on its own, or with its subject in one statement since
              // DG-337), holding the policy lock it took first.
              const query = tx.query;
              let paused = false;
              tx.query = async (sql, values) => {
                const value = await query.call(tx, sql, values);
                if (!paused && /\b(FROM|JOIN) sessions\b/.test(sql)) {
                  paused = true;
                  arrived();
                  await permit;
                }
                return value;
              };
              return fn(tx);
            }),
        };
        const reading = services({ store: protectedStore }).publication({
          actor: changing,
          publicationId: base.id,
        });
        // Bounded: a session statement the pattern misses must fail here,
        // not hang the suite (it once waited 7 hours).
        let readTimer;
        await Promise.race([
          atRead,
          new Promise((_, reject) => {
            readTimer = setTimeout(
              () => reject(new Error("reader never read its session")),
              10_000,
            );
          }),
        ]).finally(() => clearTimeout(readTimer));
        let mutationDone = false;
        const mutation = store
          .transaction(
            async (tx) => {
              await tx.sessions.revoke({
                id: changing.sessionId,
                now: new Date(now),
              });
            },
            { policyMutation: true },
          )
          .then(() => (mutationDone = true));
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(mutationDone, false);
        release();
        assert.equal((await reading).id, base.id);
        await mutation;
        await assert.rejects(
          s.publication({ actor: changing, publicationId: base.id }),
          isCode("authentication-required"),
        );
      },
    );
    await t.test(
      "transaction-owned unsealed children are loaded before commit and denied candidates roll back",
      async () => {
        let created;
        await store.transaction(async (tx) => {
          const d = await tx.documents.create({
            folderId: shared.id,
            ownerId: owner.id,
            title: "Owned candidate",
            kind: "diagram",
            visibility: "shared",
            revision: revision(),
            audit: audit(),
          });
          created = d.id;
          const f = await loader.load(tx, {
            actor: author,
            now,
            action: "document.write",
            resource: { kind: "document", id: d.id },
            operation: {},
          });
          assert.equal(f.revisions[d.headRevisionId].closureComplete, true);
          assert.equal(
            evaluatePolicy({
              actor: author,
              now,
              facts: f,
              action: "document.write",
              resource: { kind: "document", id: d.id },
            }).allowed,
            true,
          );
        });
        assert.ok(await store.read((tx) => tx.documents.get(created)));
        let rolledBack;
        await assert.rejects(
          store.transaction(async (tx) => {
            const d = await tx.documents.create({
              folderId: shared.id,
              ownerId: owner.id,
              title: "Denied candidate",
              kind: "diagram",
              visibility: "shared",
              revision: revision(),
              audit: audit(),
            });
            rolledBack = d.id;
            const f = await loader.load(tx, {
              actor: reader,
              now,
              action: "document.write",
              resource: { kind: "document", id: d.id },
              operation: {},
            });
            if (
              !evaluatePolicy({
                actor: reader,
                now,
                facts: f,
                action: "document.write",
                resource: { kind: "document", id: d.id },
              }).allowed
            ) {
              throw new Error("denied candidate");
            }
          }),
        );
        assert.equal(
          (
            await client.query(
              "SELECT count(*)::int AS n FROM documents WHERE id=$1",
              [rolledBack],
            )
          ).rows[0].n,
          0,
        );
      },
    );
    await t.test(
      "same-transaction actual session recheck rejects revoked, changed, expired and forged evidence",
      async () => {
        const revoked = await employee("Revoked");
        await store.transaction(
          (tx) =>
            tx.sessions.revoke({ id: revoked.sessionId, now: new Date(now) }),
          { policyMutation: true },
        );
        await assert.rejects(
          s.publication({ actor: revoked, publicationId: base.id }),
          isCode("authentication-required"),
        );
        for (const bad of [
          { ...reader, sessionVersion: "2" },
          { ...reader, expiresAt: now },
          { ...reader, objectId: randomUUID() },
          { ...reader, sessionId: author.sessionId },
          { ...reader, tenantId: randomUUID() },
        ])
          await assert.rejects(
            s.publication({ actor: bad, publicationId: base.id }),
            isCode("authentication-required"),
          );
        await assert.rejects(
          s.publication({
            actor: { ...reader, sessionVersion: undefined },
            publicationId: base.id,
          }),
          isCode("authentication-required"),
        );
      },
    );
    await t.test(
      "inclusive structural depth and node/raw/metadata limits reject before oversized bodies",
      async () => {
        const leaf = await document({ kind: "component" }),
          mid = await document({
            kind: "component",
            revision: revision(undefined, {
              dependencies: [
                {
                  kind: "diagram",
                  reference: "ws/leaf.yaml",
                  documentId: leaf.id,
                  revisionId: leaf.headRevisionId,
                  contentHash: hash(revision().sourceBytes),
                },
              ],
            }),
          }),
          root = await document({
            revision: revision(undefined, {
              dependencies: [
                {
                  kind: "diagram",
                  reference: "ws/mid.yaml",
                  documentId: mid.id,
                  revisionId: mid.headRevisionId,
                  contentHash: hash(revision().sourceBytes),
                },
              ],
            }),
          });
        const at = services({
          limits: { ...FACTS_LIMITS, maxClosureDepth: 2 },
          readBudget: { ...broad, depth: 2 },
        });
        await at.revisionSnapshot({
          actor: author,
          documentId: root.id,
          revisionId: root.headRevisionId,
        });
        await assert.rejects(
          services({
            limits: { ...FACTS_LIMITS, maxClosureDepth: 1 },
            readBudget: { ...broad, depth: 1 },
          }).revisionSnapshot({
            actor: author,
            documentId: root.id,
            revisionId: root.headRevisionId,
          }),
          isCode("capacity-exceeded"),
        );
        const oversize = await document({
          revision: revision("x".repeat(2000001)),
        });
        let materialized = 0;
        const wrapped = {
          read: (fn) =>
            store.read((tx) => {
              const q = tx.query.bind(tx);
              tx.query = async (sql, values) => {
                if (/SELECT \* FROM revisions WHERE document_id/.test(sql))
                  materialized++;
                return q(sql, values);
              };
              return fn(tx);
            }),
        };
        await assert.rejects(
          services({ store: wrapped }).revisionSnapshot({
            actor: author,
            documentId: oversize.id,
            revisionId: oversize.headRevisionId,
          }),
          isCode("capacity-exceeded"),
        );
        assert.equal(materialized, 0);
        const exact = await document({
          revision: revision("x".repeat(2000000)),
        });
        assert.equal(
          (
            await s.revisionSnapshot({
              actor: author,
              documentId: exact.id,
              revisionId: exact.headRevisionId,
            })
          ).root.yaml.length,
          2000000,
        );
      },
    );
    await t.test(
      "render preflight honors inclusive unique catalog/assets and leaves proof-only raw limits independent",
      async () => {
        const entry = (i) => ({
          name: `lucide/icon-${i}`,
          vendor: "lucide",
          slug: `icon-${i}`,
          label: "Icon",
          tags: [],
          aliases: [],
          icon: `lucide/icon-${i}`,
          curated: true,
        });
        const snapshots = Array.from({ length: 1001 }, (_, i) => {
          const e = entry(i);
          return {
            reference: `catalog/${e.name}`,
            requestedReferences: [`catalog/${e.name}`],
            catalogEntry: e,
            metadataHash: `sha256:${hashMetadata(e)}`,
            adapterVersion: "atlas-catalog-v1",
            iconIndexHash: `sha256:${"a".repeat(64)}`,
            provenance: "builtin",
            sources: [],
          };
        });
        const manifest = {
          version: 2,
          registrationSnapshot: {
            version: 1,
            complete: true,
            generation: "captured-empty",
            slots: [
              {
                descriptor: {
                  format: "atlas-catalog-v1",
                  role: "hierarchy",
                  vendor: null,
                },
                documentId: null,
              },
            ],
          },
          catalogSnapshots: snapshots,
        };
        const oversized = await document({
          revision: revision(undefined, { manifest }),
        });
        let decoded = 0;
        const observed = {
          read: (fn) =>
            store.read((tx) => {
              const q = tx.query.bind(tx);
              tx.query = async (sql, v) => {
                if (/SELECT \* FROM revisions WHERE document_id/.test(sql))
                  decoded++;
                return q(sql, v);
              };
              return fn(tx);
            }),
        };
        await assert.rejects(
          services({ store: observed }).revisionSnapshot({
            actor: author,
            documentId: oversized.id,
            revisionId: oversized.headRevisionId,
          }),
          isCode("capacity-exceeded"),
        );
        assert.equal(decoded, 0);
        // Raw authoring remains within the distinct storage/policy1024 boundary.
        assert.equal(
          (
            await s.authoringDocument({
              actor: author,
              documentId: oversized.id,
            })
          ).id,
          oversized.id,
        );
        const exact = await document({
          revision: revision(undefined, {
            manifest: {
              ...manifest,
              catalogSnapshots: snapshots.slice(0, 1000),
            },
          }),
        });
        assert.equal(
          (
            await s.revisionSnapshot({
              actor: author,
              documentId: exact.id,
              revisionId: exact.headRevisionId,
            })
          ).catalog.length,
          1000,
        );
        const assets = await store.transaction(async (tx) => {
          const all = [];
          for (let i = 0; i < 501; i++)
            all.push(
              await tx.assets.createValidated({
                objectKey: randomUUID(),
                contentHash: `sha256:${"a".repeat(64)}`,
                byteLength: 1,
                contentType: "image/png",
              }),
            );
          return all;
        });
        const links = await document({
          revision: revision(undefined, { assetIds: assets.map((a) => a.id) }),
        });
        decoded = 0;
        await assert.rejects(
          services({ store: observed }).revisionSnapshot({
            actor: author,
            documentId: links.id,
            revisionId: links.headRevisionId,
          }),
          isCode("capacity-exceeded"),
        );
        assert.equal(decoded, 0);
        const positive = await store.read((tx) =>
          tx.readModels.revisions.preflightRenderRecord({
            tenantId,
            documentId: links.id,
            revisionId: links.headRevisionId,
            knownCatalogReferences: [],
            knownAssetIds: [assets[0].id],
            maxSourceBytes: 2000000,
            maxNewCatalogEntries: 1000,
            maxNewAssets: 500,
          }),
        );
        assert.equal(positive.newAssets, "500");
        const largeSource = await document({
            revision: revision("#" + "x".repeat(2000000)),
          }),
          sourcePublication = await publish(largeSource),
          smallPrivate = await document({
            visibility: "private",
            origin: {
              sourceDocumentId: largeSource.id,
              sourcePublicationId: sourcePublication.id,
              sourceRevisionId: sourcePublication.revisionId,
            },
          }),
          privatePublication = await publish(smallPrivate, 2);
        const scoped = await s.publicationSnapshot({
          actor: reader,
          publicationId: privatePublication.id,
        });
        assert.equal(
          scoped.snapshot.root.yaml,
          revision().sourceBytes.toString(),
        );
        assert.equal(scoped.snapshot.components.length, 0);
      },
    );
    await t.test(
      "shared supplemental ledger alternates headers and immutable reads at exact/beyond boundaries",
      async () => {
        const d = await document();
        const request = {
          tenantId,
          documentId: d.id,
          revisionId: d.headRevisionId,
          budget: { ...broad, depth: 1 },
        };
        delete request.budget.folderMembers;
        delete request.budget.candidates;
        delete request.budget.authorityCandidates;
        async function sequence(maxBytes, reverse = false, instrument = false) {
          return store.read(async (tx) => {
            let decoded = 0;
            const query = tx.query.bind(tx);
            if (instrument)
              tx.query = async (sql, v) => {
                if (/SELECT \* FROM revisions WHERE document_id/.test(sql))
                  decoded++;
                return query(sql, v);
              };
            const r = tx.readModels.withMetadataBudget({ maxBytes });
            try {
              if (reverse) await r.revisions.getCompleteRecord(request);
              await r.documents.getProjectionRecord({ tenantId, id: d.id });
              if (!reverse) await r.revisions.getCompleteRecord(request);
              await r.documents.getProjectionRecord({ tenantId, id: d.id });
              return r.metadataConsumption();
            } catch (e) {
              e.decoded = decoded;
              throw e;
            }
          });
        }
        for (const reverse of [false, true]) {
          const usage = await sequence(10000000, reverse);
          assert.equal(
            BigInt(usage.total),
            BigInt(usage.headers) + BigInt(usage.immutable),
          );
          assert.deepEqual(await sequence(usage.total, reverse), usage);
          await assert.rejects(
            sequence((BigInt(usage.total) - 1n).toString(), reverse),
            isCode("read-budget-exceeded"),
          );
        }
        await assert.rejects(
          sequence(0, false, true),
          (e) => e.code === "read-budget-exceeded" && e.decoded === 0,
        );
      },
    );
    await t.test(
      "publication joined summary reserves exact bytes before PostgreSQL materialization",
      async () => {
        const d = await document(),
          pub = await publish(d);
        const sizes = await store.read(async (tx) => {
          const row = await tx.query(
            "SELECT octet_length(canonical_catalog_json(to_jsonb(p)))::bigint AS bytes FROM publications p WHERE id=$1",
            [pub.id],
          );
          const joined = await tx.query(
            "SELECT octet_length(canonical_catalog_json(to_jsonb(m)||jsonb_build_object('submission_summary',reviewed.submission_summary)))::bigint AS bytes FROM publication_display_metadata m JOIN proposal_display_metadata reviewed ON reviewed.proposal_id=m.source_reviewed_proposal_id WHERE publication_id=$1",
            [pub.id],
          );
          return {
            row: BigInt(row.rows[0].bytes),
            joined: BigInt(joined.rows[0].bytes),
          };
        });
        async function atPrefix(maxBytes, expectDecoded) {
          return store.read(async (tx) => {
            const reads = tx.readModels.withMetadataBudget({ maxBytes }),
              query = tx.query.bind(tx);
            let decoded = 0;
            tx.query = async (sql, values) => {
              const result = await query(sql, values);
              // DG-337: the joined read measures its own size (one statement
              // where there were two): PostgreSQL materializes the sidecar
              // and summary only within `$2`, the budget left after the
              // publication row, so one byte under it nothing is decoded.
              if (
                sql.includes(
                  "FROM publication_display_metadata m JOIN proposal_display_metadata reviewed",
                ) &&
                sql.includes("WHERE m.publication_id=$1")
              ) {
                assert.ok(sql.includes("<=$2"));
                assert.equal(
                  values[1],
                  (expectDecoded ? sizes.joined : sizes.joined - 1n).toString(),
                );
                if (result.rows[0]?.submission_summary == null) return result;
                decoded++;
                assert.equal(
                  result.rows[0].submission_summary,
                  "Frozen summary",
                );
                throw Error("joined-summary-decoded");
              }
              return result;
            };
            await assert.rejects(
              reads.publications.getProjectionRecord({ tenantId, id: pub.id }),
              (e) =>
                expectDecoded
                  ? e.message === "joined-summary-decoded"
                  : e.code === "read-budget-exceeded",
            );
            assert.equal(decoded, expectDecoded ? 1 : 0);
            assert.deepEqual(reads.metadataConsumption(), {
              headers: (
                sizes.row + (expectDecoded ? sizes.joined : 0n)
              ).toString(),
              immutable: "0",
              total: (
                sizes.row + (expectDecoded ? sizes.joined : 0n)
              ).toString(),
            });
          });
        }
        await atPrefix((sizes.row + sizes.joined - 1n).toString(), false);
        await atPrefix((sizes.row + sizes.joined).toString(), true);
        async function full(maxBytes) {
          return store.read(async (tx) => {
            const reads = tx.readModels.withMetadataBudget({ maxBytes });
            const result = await reads.publications.getProjectionRecord({
              tenantId,
              id: pub.id,
            });
            assert.equal(result.displayMetadata.summary, "Frozen summary");
            return reads.metadataConsumption();
          });
        }
        const total = await full(10000000);
        assert.deepEqual(await full(total.total), total);
        await assert.rejects(
          full((BigInt(total.total) - 1n).toString()),
          isCode("read-budget-exceeded"),
        );
      },
    );
    await t.test(
      "bounded candidate scans omit denied content and never serialize continuation as a public page",
      async () => {
        const hidden = await folder("Forbidden collection");
        const secret = await document({
          folderId: hidden.id,
          title: "Hidden title",
        });
        const page = await s.scan({
          actor: reader,
          collection: "library",
          filters: {},
          position: null,
          limit: 100,
        });
        assert.ok(!JSON.stringify(page.items).includes(secret.id));
        assert.ok(!JSON.stringify(page.items).includes("Hidden title"));
        assert.ok(!Object.hasOwn(page, "total"));
        const candidateFolder = await folder("Candidate order proof");
        await store.transaction(
          (tx) =>
            tx.grants.add({
              folderId: candidateFolder.id,
              tenantId,
              principalType: "user",
              objectId: author.objectId,
              role: "contributor",
            }),
          { policyMutation: true },
        );
        const visible = await document({ folderId: candidateFolder.id }),
          privateOne = await document({
            folderId: candidateFolder.id,
            visibility: "private",
            revision: revision(undefined, { actorId: owner.id }),
          }),
          privateTwo = await document({
            folderId: candidateFolder.id,
            visibility: "private",
            revision: revision(undefined, { actorId: owner.id }),
          });
        // Hidden candidates never produce pages of their own: stepping with
        // limit 1 sees exactly one page per authorized item, and the last
        // authorized item ends the listing (no count of hidden items leaks).
        const found = [];
        let position = null,
          pages = 0;
        do {
          const small = await s.scan({
            actor: author,
            collection: "documents",
            filters: { folderId: candidateFolder.id },
            position,
            limit: 1,
          });
          pages++;
          assert.match(small.policyVersion, /^(0|[1-9][0-9]*)$/);
          assert.ok(
            small.items.every((item) => !Object.hasOwn(item, "nextPosition")),
          );
          assert.equal(small.items.length, 1);
          assert.equal(small.exhausted, small.nextPosition === null);
          found.push(...small.items.map((item) => item.id));
          position = small.nextPosition;
        } while (position !== null);
        assert.deepEqual(found, [visible.id]);
        assert.equal(pages, 1);
        for (const hiddenDraft of [privateOne, privateTwo])
          assert.equal(found.includes(hiddenDraft.id), false);
        await assert.rejects(
          s.scan({
            actor: reader,
            collection: "deleted",
            filters: {},
            position: null,
            limit: 1,
          }),
          isCode("invalid-input"),
        );
        await assert.rejects(
          s.scan({
            actor: reader,
            collection: "documents",
            filters: { query: "%" },
            position: null,
            limit: 1,
          }),
          isCode("invalid-input"),
        );
        const broken = {
          read: (fn) =>
            store.read((tx) => {
              const factory = tx.readModels.withMetadataBudget;
              tx.readModels.withMetadataBudget = (v) => {
                const reads = factory(v);
                reads.documents.listCandidates = async () => {
                  throw Error("database outage");
                };
                return reads;
              };
              return fn(tx);
            }),
        };
        await assert.rejects(
          services({ store: broken }).scan({
            actor: author,
            collection: "documents",
            filters: {},
            position: null,
            limit: 1,
          }),
          isCode("unavailable"),
        );
      },
    );
    await t.test(
      "DG-337: the merged publication read answers and charges exactly as the separate reads",
      async () => {
        const docs = [await document(), await document()],
          pubs = [];
        for (const d of docs) pubs.push(await publish(d));
        const options = {
          maxBytes: String(broad.metadataBytes),
          repeatable: true,
          shared: true,
        };
        // Each publication with its proposal: the display metadata of both
        // and the reviewed summary.
        const records = async (r) => {
          const out = [];
          for (const p of pubs) {
            out.push(
              await r.publications.getProjectionRecord({ tenantId, id: p.id }),
            );
            out.push(
              await r.proposals.getProjectionRecord({
                tenantId,
                id: p.proposalId,
              }),
            );
          }
          return out;
        };
        // The separate reads: each row read on its own.
        const separate = await store.read(async (tx) => {
          const r = tx.readModels.withMetadataBudget(options);
          return { records: await records(r), bytes: r.metadataConsumption() };
        });
        // The merged read: the set prefetch reads them all in one statement,
        // and no metadata statement follows.
        const merged = await store.read(async (tx) => {
          const query = tx.query.bind(tx),
            sent = [];
          tx.query = (sql, values) => {
            sent.push(String(sql));
            return query(sql, values);
          };
          await tx.readModels
            .withMetadataBudget(options)
            .documents.prefetchRecords({
              tenantId,
              ids: docs.map((d) => d.id),
              budget: Object.fromEntries(
                [
                  "nodes",
                  "edges",
                  "rawBytes",
                  "catalogMetadataBytes",
                  "metadataBytes",
                  "assetBytes",
                ].map((k) => [k, String(broad[k])]),
              ),
            });
          const set = sent.filter((q) =>
            q.startsWith("WITH RECURSIVE c(id,n)"),
          );
          assert.equal(set.length, 1, "one publication statement");
          assert.ok(
            !sent.some(
              (q) =>
                !q.startsWith("WITH RECURSIVE c(id,n)") &&
                q.includes("_display_metadata"),
            ),
            "no separate metadata statement in the prefetch",
          );
          const from = sent.length;
          const r = tx.readModels.withMetadataBudget(options);
          const out = await records(r);
          assert.deepEqual(
            sent.slice(from).filter((q) => q.includes("_display_metadata")),
            [],
            "every metadata row answered from the merged statement",
          );
          return { records: out, bytes: r.metadataConsumption() };
        });
        assert.deepEqual(merged, separate);
        assert.equal(merged.records.length, 4);
        // The publication's reviewed summary and the proposal's own.
        assert.equal(
          merged.records[0].displayMetadata.summary,
          "Frozen summary",
        );
        assert.equal(
          merged.records[1].displayMetadata.summary,
          "Frozen summary",
        );
      },
    );
    await t.test(
      "DG-337: a revision and its image read from the set prefetch answer exactly as read one by one",
      async () => {
        // The content statement answers each revision row and each linked
        // image row under the keys of their own reads: a column more or
        // less there (a stray `source_bytes` on the image row) would make
        // these answers differ from the reads made without the prefetch.
        const image = await store.transaction((tx) =>
          tx.assets.createValidated({
            objectKey: randomUUID(),
            contentHash: `sha256:${"b".repeat(64)}`,
            byteLength: 1,
            contentType: "image/png",
          }),
        );
        const d = await document({
          revision: revision(undefined, { assetIds: [image.id] }),
        });
        const options = {
          maxBytes: String(broad.metadataBytes),
          repeatable: true,
          shared: true,
        };
        const request = {
          tenantId,
          documentId: d.id,
          revisionId: d.headRevisionId,
          budget: { ...broad, depth: 1 },
        };
        delete request.budget.folderMembers;
        delete request.budget.candidates;
        delete request.budget.authorityCandidates;
        const reads = async (r) => ({
          record: await r.revisions.getCompleteRecord(request),
          asset: await r.assets.getWithRevisionLink({
            tenantId,
            id: image.id,
            revisionId: d.headRevisionId,
          }),
        });
        const separate = await store.read((tx) =>
          reads(tx.readModels.withMetadataBudget(options)),
        );
        const merged = await store.read(async (tx) => {
          const query = tx.query.bind(tx),
            sent = [];
          tx.query = (sql, values) => {
            sent.push(String(sql));
            return query(sql, values);
          };
          await tx.readModels
            .withMetadataBudget(options)
            .documents.prefetchRecords({
              tenantId,
              ids: [d.id],
              budget: Object.fromEntries(
                [
                  "nodes",
                  "edges",
                  "rawBytes",
                  "catalogMetadataBytes",
                  "metadataBytes",
                  "assetBytes",
                ].map((k) => [k, String(broad[k])]),
              ),
            });
          assert.equal(
            sent.filter((q) => q === CONTENT_SQL).length,
            1,
            "one content statement",
          );
          const from = sent.length;
          const out = await reads(tx.readModels.withMetadataBudget(options));
          assert.deepEqual(
            sent
              .slice(from)
              .filter(
                (q) =>
                  q.includes("FROM asset_objects WHERE id=") ||
                  q.includes("FROM revisions WHERE document_id=$1 AND id=$2"),
              ),
            [],
            "the image and revision rows answered from the set prefetch",
          );
          return out;
        });
        assert.deepEqual(merged, separate);
        assert.deepEqual(merged.record.record.assetIds, [image.id]);
        assert.equal(merged.asset.id, image.id);
        assert.ok(!("sourceBytes" in merged.asset), "no stray source column");
      },
    );
    await t.test(
      "policy gates stay closed and directory evidence cannot authenticate",
      async () => {
        const noSession = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId: randomUUID(),
            displayName: "Never signed in",
          }),
        );
        const e = {
          ...noSession,
          eligible: true,
          complete: true,
          groupIds: [group],
          verifiedAt: now - 1,
          expiresAt: now + 60000,
          identityVersion: "1",
        };
        await assert.rejects(
          s.session({ actor: e, deploymentRole: "employee" }),
          isCode("authentication-required"),
        );
        const f = await store.read((tx) =>
          loader.load(tx, {
            actor: author,
            now,
            action: "document.read",
            resource: { kind: "document", id: baseDoc.id },
            operation: {},
          }),
        );
        // mcp.connect (owner decision 2026-10-04): a browser session never
        // connects; an actor authenticated with a personal API key does.
        assert.equal(
          evaluatePolicy({
            actor: author,
            now,
            facts: f,
            action: "mcp.connect",
            resource: null,
          }).code,
          "forbidden",
        );
        assert.equal(
          evaluatePolicy({
            actor: { ...author, credential: "api-key" },
            now,
            facts: f,
            action: "mcp.connect",
            resource: null,
          }).allowed,
          true,
        );
        for (const action of [
          "document.deleted.read",
          "document.restore",
          "recovery.reassign",
        ])
          assert.equal(
            evaluatePolicy({
              actor: author,
              now,
              facts: f,
              action,
              resource: {
                kind: "document",
                id: baseDoc.id,
                revisionId: baseDoc.headRevisionId,
              },
            }).code,
            ["document.deleted.read", "document.restore"].includes(action)
              ? "not-found"
              : "gate-closed",
          );
        await assert.rejects(
          store.read((tx) =>
            loader.load(tx, {
              actor: author,
              now,
              action: "document.read",
              resource: { kind: "document", id: baseDoc.id },
              operation: {},
              assignmentEvidence: { [noSession.id]: e },
            }),
          ),
          isCode("invalid-input"),
        );
      },
    );
  } catch (e) {
    failure = e;
  } finally {
    for (const fn of [
      () => store?.close(),
      () => client?.end(),
      () => (temp ? rm(temp, { recursive: true, force: true }) : undefined),
      () => admin.query(`DROP DATABASE IF EXISTS ${db} WITH(FORCE)`),
      () => admin.end(),
    ])
      try {
        await fn();
      } catch (e) {
        errors.push(e);
      }
  }
  if (failure) errors.unshift(failure);
  if (errors.length)
    throw new AggregateError(
      errors,
      "Facts acceptance or owned cleanup failed",
    );
});

/**
 * DG-337 (deliverable L): a document read decides its folders from the
 * cached access tree (walks answered from it, a folder read with its
 * ancestry as one set) exactly as the per-item path (the per-item store,
 * `per-item-store.mjs`: each walk a recursive query, each folder its own
 * read) does, for the folder owner, a viewer, an editor, someone without
 * access, another tenant's actor, a document in the Trash and one in a
 * moved folder.
 */
test("DG-337: a document read answers the same from the cached tree as from per-item walks", async (t) => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const name = `atlas_facts_tree_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${name}`;
  await admin.query(`CREATE DATABASE ${name}`);
  await migrateManaged({ connectionString: connection.href, ssl: false });
  const store = createPostgresStore({
    connectionString: connection.href,
    ssl: false,
  });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH(FORCE)`);
    await admin.end();
  });
  const tenant = randomUUID();
  async function person(displayName) {
    const s = await store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId: tenant,
        objectId: randomUUID(),
        displayName,
      }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: s.id,
        tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
        csrfHash: createHash("sha256").update(randomUUID()).digest("hex"),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    return {
      ...s,
      eligible: true,
      complete: true,
      groupIds: [],
      verifiedAt: Date.now() - 1,
      expiresAt: Date.now() + 600000,
      writableUntil: Date.now() + 600000,
      identityVersion: "1",
      sessionVersion: String(session.version),
      sessionId: session.id,
    };
  }
  const owner = await person("Owner"),
    viewer = await person("Viewer"),
    editor = await person("Editor"),
    stranger = await person("Stranger");
  const audit = (action = "tree.fixture") => ({
    actorId: owner.id,
    action,
    requestId: randomUUID(),
  });
  // A folder of `owner` under `parentId`, with `[person, role]` grants.
  const folder = (folderName, accessMode, parentId, grants) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: audit(),
          name: folderName,
          ownerIds: [owner.id],
          accessMode,
          ...(parentId ? { parentId } : {}),
        });
        for (const [who, role] of [[owner, "folder-owner"], ...grants])
          await tx.grants.add({
            folderId: f.id,
            tenantId: tenant,
            principalType: "user",
            objectId: who.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  const doc = (folderId, visibility = "shared") =>
    store.transaction((tx) =>
      tx.documents.create({
        folderId,
        ownerId: owner.id,
        title: `Document ${randomUUID()}`,
        kind: "diagram",
        visibility,
        revision: {
          actorId: owner.id,
          sourceBytes: Buffer.from("diagram: 1\nnodes: []\nedges: []\n"),
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: audit(),
      }),
    );
  // A team root (viewer reads, editor edits), an inherited child, a
  // restricted grandchild the viewer cannot see (editor still edits) with
  // an inherited folder below it; a second root the viewer edits and the
  // editor only reads, a folder moved there from the team root, and one in
  // the Trash.
  const root = await folder("Team", "restricted", null, [
      [viewer, "reader"],
      [editor, "contributor"],
    ]),
    child = await folder("Child", "inherited", root.id, []),
    hidden = await folder("Hidden", "restricted", child.id, [
      [editor, "contributor"],
    ]),
    deep = await folder("Deep", "inherited", hidden.id, []),
    other = await folder("Other", "restricted", null, [
      [viewer, "contributor"],
      [editor, "reader"],
    ]),
    moved = await folder("Moved", "inherited", child.id, []),
    trashed = await folder("Trashed", "inherited", child.id, []);
  const docs = {
    child: await doc(child.id),
    childPrivate: await doc(child.id, "private"),
    hidden: await doc(hidden.id),
    deep: await doc(deep.id),
    other: await doc(other.id),
    moved: await doc(moved.id),
    trashed: await doc(trashed.id),
  };
  await store.transaction(
    async (tx) => {
      const current = await tx.folders.get(moved.id);
      await tx.folders.move({
        id: moved.id,
        expectedVersion: current.version,
        parentId: other.id,
        audit: audit("folder.move"),
      });
      await tx.folders.trash({
        rootId: trashed.id,
        ids: [trashed.id],
        documentIds: [docs.trashed.id],
        actorId: owner.id,
        audit: audit("folder.delete"),
      });
    },
    { policyMutation: true },
  );
  const settings = {
    store,
    tenantId: tenant,
    limits: FACTS_LIMITS,
    readBudget: broad,
  };
  const roleMaps = createRoleMapCache();
  const tree = createManagedReadServices({ ...settings, roleMaps }),
    perItem = createManagedReadServices({
      ...settings,
      store: perItemStore(store),
      roleMaps: createRoleMapCache(),
    });
  // The history revision read (GET revisions/{rid}): with the tree, and
  // with a cache bounded below this tenant's folders, so it walks.
  tree.history = createHistoryServices({ ...settings, roleMaps });
  perItem.history = createHistoryServices({
    ...settings,
    roleMaps: createRoleMapCache({ maxFolders: 1 }),
  });
  const actors = {
    owner,
    viewer,
    editor,
    stranger,
    otherTenant: { ...viewer, tenantId: randomUUID() },
  };
  // Every read's answer (its JSON) or refusal (class and code).
  const outcome = async (fn) => {
    try {
      return { value: JSON.stringify(await fn()) };
    } catch (e) {
      return { error: `${e.name}:${e.code}` };
    }
  };
  async function every(services) {
    const out = {};
    for (const [who, actor] of Object.entries(actors))
      for (const [key, d] of Object.entries(docs)) {
        out[`${who} ${key} document`] = await outcome(() =>
          services.authoringDocument({ actor, documentId: d.id }),
        );
        out[`${who} ${key} access`] = await outcome(() =>
          services.resourceAccess({ actor, documentId: d.id }),
        );
        out[`${who} ${key} revision`] = await outcome(() =>
          services.history.revisionWithAuthor({
            actor,
            documentId: d.id,
            revisionId: d.headRevisionId,
          }),
        );
      }
    return out;
  }
  const walk =
    /^WITH RECURSIVE w AS \(SELECT id,parent_id,(access_mode|personal_owner_id)/;
  const statements = async (fn) => {
    const original = pg.Client.prototype.query,
      sent = [];
    pg.Client.prototype.query = function (...args) {
      sent.push(String(args[0]?.text ?? args[0]));
      return original.apply(this, args);
    };
    try {
      return { result: await fn(), sent };
    } finally {
      pg.Client.prototype.query = original;
    }
  };
  const before = await statements(() => every(perItem)),
    now_ = await statements(() => every(tree));
  assert.deepEqual(now_.result, before.result);
  // Both paths ran as named: the per-item path walks, the tree path never.
  assert.ok(
    before.sent.some((s) => walk.test(s)),
    "per-item walks",
  );
  assert.equal(now_.sent.filter((s) => walk.test(s)).length, 0);
  assert.equal(roleMaps.size().trees, 1);
  // The fixture has every outcome: read below a boundary, refused at one,
  // a reader's draft refusal, read only through the folder moved under a
  // root the viewer contributes to, the Trash, a foreign tenant.
  const r = before.result,
    ok = (k) => assert.ok(r[k]?.value, `${k}: ${JSON.stringify(r[k])}`),
    no = (k, code = "not-found") =>
      assert.equal(r[k]?.error, `ManagedReadError:${code}`, k);
  ok("owner deep document");
  ok("owner childPrivate document");
  ok("editor hidden document");
  ok("editor deep document");
  ok("viewer moved document");
  ok("viewer other document");
  no("viewer child document");
  no("viewer hidden document");
  no("editor moved document");
  no("editor childPrivate document");
  no("stranger child document");
  no("owner trashed document");
  no("otherTenant child document", "authentication-required");
  // The revision read decides as the document read does.
  assert.ok(r["owner deep revision"]?.value);
  assert.ok(r["viewer moved revision"]?.value);
  assert.ok(r["viewer hidden revision"]?.error);
  assert.ok(r["owner trashed revision"]?.error);
  assert.notDeepEqual(r["owner child access"], r["editor child access"]);
  t.diagnostic(`${Object.keys(r).length} reads compared`);
  // The comparison sees a divergence: a tree from before the move (the
  // moved folder still under the team root, where the viewer only reads)
  // answers the viewer otherwise.
  const stale = new Map();
  await store.read(async (tx) => {
    const snapshot = roleMaps.tree(tenant, tx.policyEpoch),
      nodes = new Map(snapshot.nodes);
    nodes.set(moved.id, { ...nodes.get(moved.id), parentId: child.id });
    stale.set("tree", { ...snapshot, nodes });
  });
  const staleCache = createRoleMapCache();
  const staleTree = createManagedReadServices({
    ...settings,
    roleMaps: Object.assign(Object.create(staleCache), {
      tree: () => stale.get("tree"),
      storeTree() {},
      maxFolders: staleCache.maxFolders,
      roleMap: staleCache.roleMap,
    }),
  });
  assert.notDeepEqual(
    await outcome(() =>
      staleTree.authoringDocument({ actor: viewer, documentId: docs.moved.id }),
    ),
    r["viewer moved document"],
    "a tree that differs from the folders is caught",
  );
});

// DG-332, production 2026-11-07: every Public head named many parts in the
// same Public folders, and each part's facts load charged the Public chain's
// owners and grants again until the request's folder-member budget ran out.
// The real Public area (full schema, created as the app creates it), its
// items loaded one after another in one read transaction with the remaining
// budget carried from load to load, as the service context does.
test("a Public chain loaded for several items is charged once per request", async (t) => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_facts_public_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  await admin.query(`CREATE DATABASE ${db}`);
  await migrateManaged({ connectionString: connection.href, ssl: false });
  const store = createPostgresStore({
    connectionString: connection.href,
    ssl: false,
  });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH(FORCE)`);
    await admin.end();
  });
  const at = Date.now(),
    tenant = randomUUID();
  async function person(displayName, groupIds) {
    const s = await store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId: tenant,
        objectId: randomUUID(),
        displayName,
      }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: s.id,
        tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
        csrfHash: createHash("sha256").update(randomUUID()).digest("hex"),
        absoluteExpiresAt: new Date(at + 3600000),
        idleExpiresAt: new Date(at + 3600000),
      }),
    );
    return {
      ...s,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: at - 1,
      expiresAt: at + 600000,
      writableUntil: at + 600000,
      identityVersion: "1",
      sessionVersion: String(session.version),
      sessionId: session.id,
    };
  }
  const administrators = randomUUID(),
    erin = await person("Erin", [administrators]);
  const area = await createFolderServices({
    store,
    tenantId: tenant,
    administratorEvidence: createGroupAdministratorEvidence({
      tenantId: tenant,
      groupObjectId: administrators,
    }),
    directory: {
      operationTimeoutMs: 1000,
      async inspect() {
        return { ...erin, sessionId: undefined, sessionVersion: undefined };
      },
      async inspectGroup() {
        return undefined;
      },
    },
  }).ensurePublicArea({ actor: erin, requestId: randomUUID() });
  const assets = area.children["public-assets"].id;
  // Public Assets → Public: the chain every item below it shares.
  const items = [];
  for (let i = 0; i < 4; i++)
    items.push(
      await store.transaction((tx) =>
        tx.documents.create({
          folderId: assets,
          ownerId: erin.id,
          title: `Public part ${i}`,
          kind: "diagram",
          visibility: "shared",
          revision: {
            actorId: erin.id,
            sourceBytes: Buffer.from('diagram: "1"\nnodes: []\n'),
            valid: true,
            schemaVersion: "1",
            rendererVersion: "fixture",
          },
          audit: {
            actorId: erin.id,
            action: "facts.fixture",
            requestId: randomUUID(),
          },
        }),
      ),
    );
  const loads = (tx, documents, state) =>
    documents.reduce(
      (previous, d) =>
        previous.then(async () => {
          const facts = await createFactsLoader({
            tenantId: tenant,
            readBudget: { ...broad, ...state.remaining },
          }).load(tx, {
            actor: erin,
            now: at,
            action: "document.read",
            resource: { kind: "document", id: d.id },
            operation: {},
          });
          assert.ok(facts.folders[assets], "loaded the Public chain");
          state.remaining = {
            folderMembers: facts.readRemaining.folderMembers,
          };
          state.seen.push(facts.readRemaining.folderMembers);
        }),
      Promise.resolve(),
    );
  // The chain's members, as one load charges them.
  const probe = { remaining: {}, seen: [] };
  await store.read((tx) => loads(tx, [items[0]], probe));
  const members = broad.folderMembers - probe.seen[0];
  assert.ok(members >= 1, `the Public chain has members (${members})`);
  // A budget of exactly the chain, then one more: each Public item loaded
  // again costs nothing, four times over.
  for (const spare of [0, 1]) {
    const state = { remaining: { folderMembers: members + spare }, seen: [] };
    await store.read((tx) => loads(tx, [...items, ...items], state));
    assert.deepEqual(state.seen, Array(8).fill(spare));
  }
});
