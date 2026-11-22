import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import {
  BLOCK_AUDIT_ACTIONS,
  BLOCK_ETAG_KIND,
  BLOCK_SAVED_WARNINGS,
  createBlockServices,
} from "../../server/managed/block-services.mjs";
import { BLOCK_LIMITS } from "../../server/managed/block-kinds.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-165 (storage design (a), migration 096) on PostgreSQL, through the
 * block services: a document's Blocks listed, a block created, read,
 * updated (a new block revision), renamed (title only) and soft-deleted;
 * unknown kinds, invalid definitions, taken titles, stale and missing ETags
 * and the cap refused; a reader and a stranger refused every write, which
 * writes nothing; each document revision pinning the block revision it
 * shows (a save the head, a deleted block the parent's pin, a restore the
 * restored revision's), so a block deleted while an older revision still
 * shows it keeps resolving there; a reader seeing only what the current
 * publication pins; and the tables' own guards (pins only of the same
 * document and only in the revision's transaction, revisions and pins
 * immutable).
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const CHART = "type: bar\ndata: |\n  Quarter,Revenue\n  Q1,10\n  Q2,12\n";
const CHART_2 = "type: line\ndata: |\n  Quarter,Revenue\n  Q1,11\n  Q2,15\n";
const HERO = "title: Launch\nlead: The plan in one line.\n";
const uses = (...ids) =>
  `# Guide\n\n${ids.map((id) => `::block{ref="blk/${id}"}`).join("\n\n")}\n`;

test("document Blocks on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_blocks_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  assert.ok(FRESH_MIGRATION.version >= 96);
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    return {
      ...subject,
      eligible: true,
      complete: true,
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const shared = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Shared",
        ownerIds: [owner.id],
        accessMode: "restricted",
        audit: { actorId: owner.id, action: "fixture", requestId: "r" },
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [author, "contributor"],
        [reader, "reader"],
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

  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now, administratorEvidence };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const content = createContentServices({ ...settings, ...compatibility });
  const review = createReviewServices(settings);
  const blocks = createBlockServices(settings);
  const deletion = createDeletionServices({ ...settings, ...compatibility });

  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: String((await row(id)).version),
    });
  const create = async (title, text, kind = "doc") =>
    (
      await content.create({
        actor: author,
        input: {
          folderId: shared.id,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (id, text) => {
    await content.save({
      actor: author,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        reviewBasePublicationId: (await row(id)).publication_id,
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
    return (await row(id)).head_revision_id;
  };
  const restore = async (id, revisionId) => {
    await content.restoreRevision({
      actor: author,
      documentId: id,
      input: {
        revisionId,
        expectedRevisionId: (await row(id)).head_revision_id,
        summary: "Restore",
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
    return (await row(id)).head_revision_id;
  };
  async function publish(documentId) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
      actor: author,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId,
        summary: "Publish.",
      },
      requestId: randomUUID(),
    });
    await review.approve({
      actor: owner,
      proposalId: proposal.id,
      input: {
        expectedPublicationId,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: owner, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return head;
  }
  const made = async (documentId, input, who = author) =>
    (
      await blocks.create({
        actor: who,
        documentId,
        input,
        requestId: randomUUID(),
      })
    ).value;
  const pinsOf = async (revisionId) =>
    (
      await db.query(
        "SELECT p.block_id,r.number FROM revision_block_pins p JOIN document_block_revisions r ON r.id=p.block_revision_id WHERE p.revision_id=$1 ORDER BY p.block_id",
        [revisionId],
      )
    ).rows.map((r) => [r.block_id, r.number]);
  // Everything a block write could change, for "nothing written".
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM document_block_revisions) AS revisions,(SELECT count(*)::int FROM revision_block_pins) AS pins,(SELECT jsonb_agg(jsonb_build_array(id,title,head_revision_id,version,deleted_at) ORDER BY id) FROM document_blocks) AS blocks",
      )
    ).rows[0];
  const lastAudit = async () =>
    (
      await db.query(
        "SELECT action,actor_id,resource_id,resource_version,details FROM audit ORDER BY created_at DESC, id DESC LIMIT 1",
      )
    ).rows[0];
  const code = (expected) => (error) => {
    assert.equal(error?.code, expected, error?.stack);
    return true;
  };

  const guide = await create("Guide", "# Guide\n");
  const diagram = await create(
    "Diagram",
    'diagram: "1"\nnodes:\n  - id: a\nedges: []\n',
    "diagram",
  );

  await t.test(
    "a writer lists with canWrite; everyone else one not-found",
    async () => {
      const mine = await blocks.list({ actor: author, documentId: guide.id });
      assert.deepEqual(mine, {
        value: {
          documentId: guide.id,
          revisionId: (await row(guide.id)).head_revision_id,
          canWrite: true,
          limits: {
            maxBlocks: BLOCK_LIMITS.maxBlocks,
            titleCharacters: BLOCK_LIMITS.titleCharacters,
            definitionBytes: { ...BLOCK_LIMITS.definitionBytes },
          },
          blocks: [],
        },
      });
      for (const who of [stranger, reader])
        await assert.rejects(
          blocks.list({ actor: who, documentId: guide.id }),
          code("not-found"),
        );
      await assert.rejects(
        blocks.list({ actor: author, documentId: randomUUID() }),
        code("not-found"),
      );
      // A diagram has no Blocks: invalid once the caller may read it, and a
      // stranger still cannot tell it exists.
      await assert.rejects(
        blocks.list({ actor: author, documentId: diagram.id }),
        code("invalid-input"),
      );
      await assert.rejects(
        blocks.list({ actor: stranger, documentId: diagram.id }),
        code("not-found"),
      );
    },
  );

  let chart;
  await t.test(
    "create: a validated definition, its first revision, one audit row",
    async () => {
      const before = await snapshot();
      const result = await blocks.create({
        actor: author,
        documentId: guide.id,
        input: { kind: "chart", title: "Revenue", definition: CHART },
        requestId: randomUUID(),
      });
      chart = result.value;
      assert.equal(result.etag, chart.etag);
      assert.equal(
        chart.etag,
        aggregateEtag({
          tenantId,
          kind: BLOCK_ETAG_KIND,
          id: chart.id,
          version: "1",
        }),
      );
      assert.equal(chart.ref, `blk/${chart.id}`);
      assert.equal(chart.kind, "chart");
      assert.equal(chart.title, "Revenue");
      assert.equal(chart.deleted, false);
      assert.equal(chart.pinnedInHead, false);
      assert.equal(chart.definition, CHART);
      assert.match(chart.markdown, /^:::chart\{type="bar"\}/);
      assert.equal(chart.revision.number, 1);
      assert.equal(chart.revision.contentHash, `sha256:${sha(CHART)}`);
      assert.deepEqual(chart.createdBy, {
        id: author.id,
        displayName: "Author",
      });
      const after = await snapshot();
      assert.equal(after.audit, before.audit + 1);
      assert.equal(after.revisions, before.revisions + 1);
      const audit = await lastAudit();
      assert.equal(audit.action, BLOCK_AUDIT_ACTIONS.create);
      assert.equal(audit.actor_id, author.id);
      assert.equal(audit.resource_id, chart.id);
      assert.deepEqual(audit.details, {
        documentId: guide.id,
        kind: "chart",
        blockRevisionId: chart.revision.id,
        number: 1,
      });
      // The audit row never carries the title or the definition.
      assert.doesNotMatch(JSON.stringify(audit), /Revenue|Quarter/);
      const listed = await blocks.list({ actor: author, documentId: guide.id });
      assert.deepEqual(
        listed.value.blocks.map((b) => [b.id, b.title, b.etag]),
        [[chart.id, "Revenue", chart.etag]],
      );
      // A listing never carries definitions.
      assert.equal("definition" in listed.value.blocks[0], false);
      const read = await blocks.get({
        actor: author,
        documentId: guide.id,
        blockId: chart.id,
      });
      assert.equal(read.value.definition, CHART);
      assert.equal(read.etag, chart.etag);
    },
  );

  await t.test(
    "create refuses unknown kinds, invalid definitions, bad and taken titles, writing nothing",
    async () => {
      const before = await snapshot();
      const refused = async (input, expected) => {
        let caught;
        await assert.rejects(
          blocks.create({
            actor: author,
            documentId: guide.id,
            input,
            requestId: randomUUID(),
          }),
          (error) => {
            caught = error;
            return code(expected)(error);
          },
        );
        return caught;
      };
      const unknown = await refused(
        { kind: "gauge", title: "Gauge", definition: CHART },
        "block-invalid",
      );
      assert.ok(unknown.problems.length > 0);
      const invalid = await refused(
        {
          kind: "chart",
          title: "Bad",
          definition: "type: not-a-chart\ndata: x\n",
        },
        "block-invalid",
      );
      assert.ok(invalid.problems.every((p) => typeof p.path === "string"));
      // A hero's definition is not a chart's.
      await refused(
        { kind: "chart", title: "Hero", definition: HERO },
        "block-invalid",
      );
      await refused(
        { kind: "chart", title: " Padded", definition: CHART },
        "invalid-input",
      );
      await refused(
        { kind: "chart", title: "", definition: CHART },
        "invalid-input",
      );
      await refused(
        { kind: "chart", title: "T", definition: "" },
        "invalid-input",
      );
      await refused(
        { kind: "chart", title: "T", definition: CHART, extra: 1 },
        "invalid-input",
      );
      // Titles are unique among the live blocks, ignoring case.
      await refused(
        { kind: "hero", title: "REVENUE", definition: HERO },
        "block-title-taken",
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "a reader and a stranger are refused every write, which writes nothing",
    async () => {
      // Created first: a document create writes its own audit row.
      const other = await create("Other", "# Other\n");
      const before = await snapshot();
      for (const who of [reader, stranger]) {
        await assert.rejects(
          blocks.create({
            actor: who,
            documentId: guide.id,
            input: { kind: "hero", title: "Theirs", definition: HERO },
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        await assert.rejects(
          blocks.update({
            actor: who,
            documentId: guide.id,
            blockId: chart.id,
            input: { definition: CHART_2 },
            ifMatch: chart.etag,
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        await assert.rejects(
          blocks.rename({
            actor: who,
            documentId: guide.id,
            blockId: chart.id,
            input: { title: "Theirs" },
            ifMatch: chart.etag,
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        await assert.rejects(
          blocks.remove({
            actor: who,
            documentId: guide.id,
            blockId: chart.id,
            ifMatch: chart.etag,
            requestId: randomUUID(),
          }),
          code("not-found"),
        );
        await assert.rejects(
          blocks.get({ actor: who, documentId: guide.id, blockId: chart.id }),
          code("not-found"),
        );
      }
      // A block of another document is not found there, even for its writer.
      await assert.rejects(
        blocks.rename({
          actor: author,
          documentId: other.id,
          blockId: chart.id,
          input: { title: "Moved" },
          ifMatch: chart.etag,
          requestId: randomUUID(),
        }),
        code("not-found"),
      );
      await assert.rejects(
        blocks.get({ actor: author, documentId: other.id, blockId: chart.id }),
        code("not-found"),
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "update appends a block revision; rename changes only the title",
    async () => {
      const before = await snapshot();
      await assert.rejects(
        blocks.update({
          actor: author,
          documentId: guide.id,
          blockId: chart.id,
          input: { definition: CHART_2 },
          requestId: randomUUID(),
        }),
        code("precondition-required"),
      );
      await assert.rejects(
        blocks.update({
          actor: author,
          documentId: guide.id,
          blockId: chart.id,
          input: { definition: CHART_2 },
          ifMatch: aggregateEtag({
            tenantId,
            kind: BLOCK_ETAG_KIND,
            id: chart.id,
            version: "7",
          }),
          requestId: randomUUID(),
        }),
        code("precondition-failed"),
      );
      // The block's kind decides the schema: a hero definition is refused.
      await assert.rejects(
        blocks.update({
          actor: author,
          documentId: guide.id,
          blockId: chart.id,
          input: { definition: HERO },
          ifMatch: chart.etag,
          requestId: randomUUID(),
        }),
        code("block-invalid"),
      );
      assert.deepEqual(await snapshot(), before);

      const updated = await blocks.update({
        actor: owner,
        documentId: guide.id,
        blockId: chart.id,
        input: { definition: CHART_2 },
        ifMatch: chart.etag,
        requestId: randomUUID(),
      });
      assert.equal(updated.value.revision.number, 2);
      assert.equal(updated.value.definition, CHART_2);
      assert.deepEqual(updated.value.revision.createdBy, {
        id: owner.id,
        displayName: "Owner",
      });
      assert.deepEqual(updated.value.createdBy, {
        id: author.id,
        displayName: "Author",
      });
      assert.notEqual(updated.etag, chart.etag);
      assert.equal((await lastAudit()).action, BLOCK_AUDIT_ACTIONS.update);
      // The first revision is kept unchanged.
      assert.deepEqual(
        (
          await db.query(
            "SELECT number,definition_yaml FROM document_block_revisions WHERE block_id=$1 ORDER BY number",
            [chart.id],
          )
        ).rows.map((r) => [r.number, r.definition_yaml]),
        [
          [1, CHART],
          [2, CHART_2],
        ],
      );
      // The old ETag is stale now.
      await assert.rejects(
        blocks.rename({
          actor: author,
          documentId: guide.id,
          blockId: chart.id,
          input: { title: "Sales" },
          ifMatch: chart.etag,
          requestId: randomUUID(),
        }),
        code("precondition-failed"),
      );
      const renamed = await blocks.rename({
        actor: author,
        documentId: guide.id,
        blockId: chart.id,
        input: { title: "Sales" },
        ifMatch: updated.etag,
        requestId: randomUUID(),
      });
      assert.equal(renamed.value.title, "Sales");
      assert.equal(renamed.value.revision.id, updated.value.revision.id);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM document_block_revisions WHERE block_id=$1",
            [chart.id],
          )
        ).rows[0].n,
        2,
      );
      assert.equal((await lastAudit()).action, BLOCK_AUDIT_ACTIONS.rename);
      chart = (
        await blocks.get({
          actor: author,
          documentId: guide.id,
          blockId: chart.id,
        })
      ).value;
      assert.equal(chart.etag, renamed.etag);
    },
  );

  let shownRevision;
  await t.test(
    "each document revision pins the block revision it shows",
    async () => {
      shownRevision = await save(guide.id, uses(chart.id));
      assert.deepEqual(await pinsOf(shownRevision), [[chart.id, 2]]);
      const listed = await blocks.list({ actor: author, documentId: guide.id });
      assert.equal(listed.value.blocks[0].pinnedInHead, true);
      // The head shows the block: it cannot be deleted.
      const before = await snapshot();
      await assert.rejects(
        blocks.remove({
          actor: author,
          documentId: guide.id,
          blockId: chart.id,
          ifMatch: listed.value.blocks[0].etag,
          requestId: randomUUID(),
        }),
        code("block-in-use"),
      );
      assert.deepEqual(await snapshot(), before);
      // A block update does not move the head's pin; the next save does.
      const third = await blocks.update({
        actor: author,
        documentId: guide.id,
        blockId: chart.id,
        input: { definition: CHART },
        ifMatch: listed.value.blocks[0].etag,
        requestId: randomUUID(),
      });
      assert.equal(third.value.revision.number, 3);
      assert.deepEqual(await pinsOf(shownRevision), [[chart.id, 2]]);
      const atHead = await blocks.get({
        actor: author,
        documentId: guide.id,
        blockId: chart.id,
        revisionId: shownRevision,
      });
      assert.equal(atHead.value.revision.number, 2);
      assert.equal(atHead.value.definition, CHART_2);
      const resaved = await save(
        guide.id,
        `${uses(chart.id, chart.id)}\nMore.\n`,
      );
      // One pin per distinct block, at its head.
      assert.deepEqual(await pinsOf(resaved), [[chart.id, 3]]);
      // An unknown block id is never pinned (the reference stays unresolved).
      const unknownRef = await save(guide.id, uses(chart.id, randomUUID()));
      assert.deepEqual(await pinsOf(unknownRef), [[chart.id, 3]]);
      chart = (
        await blocks.get({
          actor: author,
          documentId: guide.id,
          blockId: chart.id,
        })
      ).value;
    },
  );

  await t.test(
    "a block deleted while an older revision still shows it",
    async () => {
      const pinnedAt = (await row(guide.id)).head_revision_id;
      const without = await save(guide.id, "# Guide\n\nNo blocks.\n");
      assert.deepEqual(await pinsOf(without), []);
      await blocks.remove({
        actor: author,
        documentId: guide.id,
        blockId: chart.id,
        ifMatch: chart.etag,
        requestId: randomUUID(),
      });
      const audit = await lastAudit();
      assert.equal(audit.action, BLOCK_AUDIT_ACTIONS.remove);
      assert.equal(audit.resource_id, chart.id);
      // Gone from the folder and from the head...
      const listed = await blocks.list({ actor: author, documentId: guide.id });
      assert.deepEqual(listed.value.blocks, []);
      await assert.rejects(
        blocks.get({ actor: author, documentId: guide.id, blockId: chart.id }),
        code("not-found"),
      );
      await assert.rejects(
        blocks.rename({
          actor: author,
          documentId: guide.id,
          blockId: chart.id,
          input: { title: "Back" },
          ifMatch: chart.etag,
          requestId: randomUUID(),
        }),
        code("not-found"),
      );
      // ...but every older revision that pinned it still shows it.
      for (const [revisionId, number, definition] of [
        [pinnedAt, 3, CHART],
        [shownRevision, 2, CHART_2],
      ]) {
        const old = await blocks.get({
          actor: author,
          documentId: guide.id,
          blockId: chart.id,
          revisionId,
        });
        assert.equal(old.value.deleted, true);
        assert.equal(old.value.revision.number, number);
        assert.equal(old.value.definition, definition);
        assert.equal("etag" in old.value, false);
        assert.equal(old.etag, undefined);
      }
      // A revision that never pinned it does not show it.
      await assert.rejects(
        blocks.get({
          actor: author,
          documentId: guide.id,
          blockId: chart.id,
          revisionId: without,
        }),
        code("not-found"),
      );
      // A restore shows exactly what the restored revision showed.
      const restored = await restore(guide.id, shownRevision);
      assert.deepEqual(await pinsOf(restored), [[chart.id, 2]]);
      // A save keeps the parent's pin of a deleted block.
      const kept = await save(guide.id, `${uses(chart.id)}\nEdited.\n`);
      assert.deepEqual(await pinsOf(kept), [[chart.id, 2]]);
      // The title is free again once its block is deleted.
      const again = await made(guide.id, {
        kind: "hero",
        title: "Sales",
        definition: HERO,
      });
      assert.equal(again.title, "Sales");
      assert.equal(again.markdown?.startsWith(":::hero"), true);
    },
  );

  await t.test(
    "a reader sees only what the current publication pins, at the pinned revision",
    async () => {
      const notes = await create("Notes", "# Notes\n");
      const kpi = await made(notes.id, {
        kind: "chart",
        title: "KPI",
        definition: CHART,
      });
      const banner = await made(notes.id, {
        kind: "hero",
        title: "Banner",
        definition: HERO,
      });
      await save(notes.id, uses(kpi.id));
      const published = await publish(notes.id);
      // Later changes the reader must not see: a new block revision, a new
      // block, a head that shows the banner.
      await blocks.update({
        actor: author,
        documentId: notes.id,
        blockId: kpi.id,
        input: { definition: CHART_2 },
        ifMatch: kpi.etag,
        requestId: randomUUID(),
      });
      await made(notes.id, { kind: "hero", title: "Later", definition: HERO });
      await save(notes.id, uses(kpi.id, banner.id));
      const theirs = await blocks.list({ actor: reader, documentId: notes.id });
      assert.equal(theirs.value.canWrite, false);
      assert.equal(theirs.value.revisionId, published);
      assert.deepEqual(
        theirs.value.blocks.map((b) => [
          b.id,
          b.revision.number,
          b.pinnedInHead,
          "etag" in b,
        ]),
        [[kpi.id, 1, true, false]],
      );
      const one = await blocks.get({
        actor: reader,
        documentId: notes.id,
        blockId: kpi.id,
      });
      assert.equal(one.value.definition, CHART);
      assert.equal(one.value.revisionId, published);
      assert.equal(one.etag, undefined);
      // Not a block the publication does not pin, nor another revision.
      await assert.rejects(
        blocks.get({ actor: reader, documentId: notes.id, blockId: banner.id }),
        code("not-found"),
      );
      await assert.rejects(
        blocks.get({
          actor: reader,
          documentId: notes.id,
          blockId: kpi.id,
          revisionId: (await row(notes.id)).head_revision_id,
        }),
        code("not-found"),
      );
      // The writer sees every live block at its head.
      const mine = await blocks.list({ actor: author, documentId: notes.id });
      assert.deepEqual(
        mine.value.blocks.map((b) => [
          b.title,
          b.revision.number,
          b.pinnedInHead,
        ]),
        [
          ["Banner", 1, true],
          ["KPI", 2, true],
          ["Later", 1, false],
        ],
      );
      // The stranger still sees nothing.
      await assert.rejects(
        blocks.list({ actor: stranger, documentId: notes.id }),
        code("not-found"),
      );
    },
  );

  await t.test(
    "a reader of the published document, a read-only session and a trashed document are refused every write; warnings are bounded",
    async () => {
      const report = await create("Report", "# Report\n");
      const kpi = await made(report.id, {
        kind: "chart",
        title: "KPI",
        definition: CHART,
      });
      await save(report.id, uses(kpi.id));
      await publish(report.id);
      const writes = (who) => [
        () =>
          blocks.create({
            actor: who,
            documentId: report.id,
            input: { kind: "hero", title: "Theirs", definition: HERO },
            requestId: randomUUID(),
          }),
        () =>
          blocks.update({
            actor: who,
            documentId: report.id,
            blockId: kpi.id,
            input: { definition: CHART_2 },
            ifMatch: kpi.etag,
            requestId: randomUUID(),
          }),
        () =>
          blocks.rename({
            actor: who,
            documentId: report.id,
            blockId: kpi.id,
            input: { title: "Theirs" },
            ifMatch: kpi.etag,
            requestId: randomUUID(),
          }),
        () =>
          blocks.remove({
            actor: who,
            documentId: report.id,
            blockId: kpi.id,
            ifMatch: kpi.etag,
            requestId: randomUUID(),
          }),
      ];
      // The reader reads the publication's blocks and changes none.
      const theirs = await blocks.list({
        actor: reader,
        documentId: report.id,
      });
      assert.equal(theirs.value.canWrite, false);
      assert.deepEqual(
        theirs.value.blocks.map((b) => b.id),
        [kpi.id],
      );
      let before = await snapshot();
      for (const write of writes(reader))
        await assert.rejects(write(), code("not-found"));
      assert.deepEqual(await snapshot(), before);

      // A writer in a read-only session sees the head without canWrite and
      // is refused every write before anything is written.
      const readOnly = { ...author, writableUntil: Date.now() - 1 };
      const listed = await blocks.list({
        actor: readOnly,
        documentId: report.id,
      });
      assert.equal(listed.value.canWrite, false);
      assert.equal(
        listed.value.revisionId,
        (await row(report.id)).head_revision_id,
      );
      for (const write of writes(readOnly))
        await assert.rejects(
          write(),
          (error) =>
            error?.name === "IdentityError" &&
            error.code === "session-read-only",
        );
      assert.deepEqual(await snapshot(), before);

      // A definition the grammar warns about many times: the answer carries
      // the first BLOCK_SAVED_WARNINGS, on the create and on the update.
      const noisy = (n) =>
        `type: bar\ndesign:\n${Array.from({ length: n }, (_, i) => `  k${i}: 1`).join("\n")}\ndata: |\n  Quarter,Revenue\n  Q1,10\n`;
      const loud = await made(report.id, {
        kind: "chart",
        title: "Loud",
        definition: noisy(60),
      });
      assert.equal(BLOCK_SAVED_WARNINGS, 50);
      assert.equal(loud.warnings.length, BLOCK_SAVED_WARNINGS);
      assert.match(loud.warnings[0].message, /"k0"/);
      assert.match(loud.warnings[49].message, /"k49"/);
      const louder = await blocks.update({
        actor: author,
        documentId: report.id,
        blockId: loud.id,
        input: { definition: noisy(70) },
        ifMatch: loud.etag,
        requestId: randomUUID(),
      });
      assert.equal(louder.value.warnings.length, BLOCK_SAVED_WARNINGS);

      // A trashed document: every write and read is the unknown document's
      // not-found, for its writers too, and nothing is written.
      await deletion.deleteDocument({
        actor: owner,
        documentId: report.id,
        ifMatch: await etagOf(report.id),
        requestId: randomUUID(),
      });
      before = await snapshot();
      for (const who of [author, owner, reader]) {
        for (const write of writes(who))
          await assert.rejects(write(), code("not-found"));
        await assert.rejects(
          blocks.list({ actor: who, documentId: report.id }),
          code("not-found"),
        );
        await assert.rejects(
          blocks.get({ actor: who, documentId: report.id, blockId: kpi.id }),
          code("not-found"),
        );
      }
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test("the cap: blocks-full at maxBlocks live blocks", async () => {
    const capped = createBlockServices({
      ...settings,
      blockLimits: { maxBlocks: 2 },
    });
    const small = await create("Small", "# Small\n");
    const first = await made(small.id, {
      kind: "hero",
      title: "One",
      definition: HERO,
    });
    await made(small.id, { kind: "hero", title: "Two", definition: HERO });
    const before = await snapshot();
    await assert.rejects(
      capped.create({
        actor: author,
        documentId: small.id,
        input: { kind: "hero", title: "Three", definition: HERO },
        requestId: randomUUID(),
      }),
      code("blocks-full"),
    );
    assert.deepEqual(await snapshot(), before);
    // A deleted block frees its place.
    await blocks.remove({
      actor: author,
      documentId: small.id,
      blockId: first.id,
      ifMatch: first.etag,
      requestId: randomUUID(),
    });
    await capped.create({
      actor: author,
      documentId: small.id,
      input: { kind: "hero", title: "Three", definition: HERO },
      requestId: randomUUID(),
    });
    assert.throws(
      () =>
        createBlockServices({ ...settings, blockLimits: { maxBlocks: 501 } }),
      /maxBlocks/,
    );
  });

  await t.test(
    "the tables guard pins and keep revisions immutable",
    async () => {
      const a = await create("A", "# A\n");
      const b = await create("B", "# B\n");
      const block = await made(b.id, {
        kind: "hero",
        title: "B's",
        definition: HERO,
      });
      // A document revision never pins a block of another document.
      const aHead = await save(a.id, uses(block.id));
      assert.deepEqual(await pinsOf(aHead), []);
      const refused = async (sql, values, message) => {
        await db.query("BEGIN");
        try {
          await assert.rejects(db.query(sql, values), message);
        } finally {
          await db.query("ROLLBACK");
        }
      };
      await refused(
        "INSERT INTO revision_block_pins(revision_id,document_id,block_id,block_revision_id) VALUES($1,$2,$3,$4)",
        [aHead, b.id, block.id, block.revision.id],
        /block pin of another document/,
      );
      // Pins are written only in the revision's own transaction.
      const bHead = await save(b.id, "# B\n\nPlain.\n");
      await refused(
        "INSERT INTO revision_block_pins(revision_id,document_id,block_id,block_revision_id) VALUES($1,$2,$3,$4)",
        [bHead, b.id, block.id, block.revision.id],
        /revision manifest sealed/,
      );
      const pinned = await save(b.id, uses(block.id));
      for (const sql of [
        "UPDATE document_block_revisions SET definition_yaml='x: 1' WHERE block_id=$1",
        "DELETE FROM document_block_revisions WHERE block_id=$1",
        "UPDATE revision_block_pins SET block_revision_id=block_revision_id WHERE block_id=$1",
        "DELETE FROM revision_block_pins WHERE block_id=$1",
      ])
        await refused(sql, [block.id], /immutable record/);
      await refused(
        "TRUNCATE document_block_revisions CASCADE",
        [],
        /immutable record/,
      );
      assert.deepEqual(await pinsOf(pinned), [[block.id, 1]]);
      // A stored hash always matches its text.
      await refused(
        "INSERT INTO document_block_revisions(id,document_id,block_id,number,definition_yaml,content_hash,actor_id) VALUES(gen_random_uuid(),$1,$2,9,'x: 1','sha256:00',$3)",
        [b.id, block.id, author.id],
        /document_block_revisions_content_hash/,
      );
    },
  );
});
