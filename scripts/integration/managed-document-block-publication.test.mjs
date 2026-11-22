import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import "../register-css-test-loader.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import {
  BLOCK_AUDIT_ACTIONS,
  createBlockServices,
} from "../../server/managed/block-services.mjs";
import { createAssetServices } from "../../server/managed/asset-services.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { REFERENCE_MESSAGES } from "../../server/managed/document-pins.mjs";
import { createDatabaseByteStore } from "../../server/managed/byte-store.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { personalFolders } from "./personal-folders.mjs";

/**
 * DG-165 part 5 (migration 096) on PostgreSQL: a revision a publication or a
 * copy builds from an already reviewed or published revision shows exactly
 * the block revisions that one pinned, and a revision of another document
 * gets them filed into its own Blocks under the same block ids:
 *
 * a. a document proposal approved into a Public folder: the created
 *    document shows the submitted revision's block, not the block as it was
 *    edited after the proposal was submitted, and a reader sees it;
 * b. the Personal original's newer head published along into its Public
 *    document (DG-315's update along): what that head pinned, not a later
 *    edit, as a new block revision of the Public document's block;
 * c. a folder publication: each Public copy shows the requested revision's
 *    blocks, not a block edited after the request; a republication adds the
 *    newer block revision to the same block of the copy;
 * d. a private copy of a publication carries the blocks its revision pins,
 *    readable and changeable by the copy's writer like its own;
 * e. a filed block whose title the target's own block holds gets a suffix;
 * f. a hero block's attached picture (`asset:<id>` in the document's Media)
 *    is linked into the revision that pins it, so a reader of the
 *    publication gets it, and only then (a revision pinning an earlier block
 *    revision without it, or no block, still answers 404); a picture the
 *    document cannot link is left out without failing the save;
 * g. a diagram view block's target is pinned like a `::diagram` target: the
 *    save pins it, a reader of the publication resolves it at the pinned
 *    revision (an embeds entry at the `::block` directive) and a non-member
 *    reads nothing; a block edited after publishing changes nothing for the
 *    reader until saved and published again; a block ref changed between a
 *    save's prepare and commit is 412; a missing, wrong-kind or self target
 *    is ref-missing, ref-invalid or ref-cycle at the `::block` head;
 * h. a folder publication that publishes a diagram view's Personal target
 *    along with the document files the block naming the target's Public
 *    copy, so a Public reader resolves it (not "restricted");
 * i. a Public document's draft whose diagram view names its author's
 *    Personal diagram, published as itself: the diagram is published along as
 *    a Public copy and the block's republished revision names that copy (a
 *    new block revision of the same document, its head when not edited
 *    since), so a reader resolves it;
 * j. (DG-414) the same with the view edited after submitting: the
 *    rewritten revision takes the number after the head and the edit is
 *    appended again as the head, so no revision is numbered above it;
 * k. a view whose `ref` cannot be rewritten in place (an escaped scalar)
 *    refuses the approval as `unavailable` and nothing is written;
 * l. a Public draft published along with a document that includes it
 *    (`publishHeadIn`) files its view naming the Public copy;
 * m. a stale suggestion's merged approval files the target's view naming
 *    the Public copy of the diagram its head names again;
 * n. a hero's picture changed between a save's prepare and commit is 412;
 *    a restore and a deleted block's carried pin link the picture their
 *    block revision names;
 * o. a block deleted from the Public document is filed again (revived)
 *    under a free title by the next publication along, with one
 *    `block.adopt` audit row per block written;
 * p. filing directly: a 200-character title outside the Basic Multilingual
 *    Plane keeps its characters when suffixed, the document's block limit
 *    refuses with nothing filed, and a block id of another kind is
 *    `conflict`.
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
const CHART_3 = "type: area\ndata: |\n  Quarter,Revenue\n  Q1,20\n  Q2,30\n";
const HERO = "title: Launch\nlead: The plan in one line.\n";
const HERO_2 = "title: Launch, again\nlead: The plan in two lines.\n";
/** A one-pixel PNG (the image validation's own fixture shape). */
function png() {
  const chunk = (type, data = Buffer.alloc(0)) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
    chunk("IEND"),
  ]);
}
const PNG = png();
const pictured = (title, assetId) =>
  `title: ${title}\npicture:\n  src: asset:${assetId}\n  alt: ${title} picture\n`;
const uses = (title, ...ids) =>
  `# ${title}\n\n${ids.map((id) => `::block{ref="blk/${id}"}`).join("\n\n")}\n`;

test("document Blocks follow publications and copies on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_block_pub_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-block-pub-engine-"));
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(engineDir, { recursive: true, force: true });
  });
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );
  const loadEngine = () => engine;

  const now = Date.now();
  const adminGroup = randomUUID();
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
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
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  // Alice publishes; Erin is an administrator who owns the Public area; Bob
  // is an ordinary signed-in person, a reader of everything in Public.
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    erin = await employee("Erin", [adminGroup]);
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    contentCompatibility: createContentCompatibility({ loadEngine }),
    catalogCompatibility: createCatalogCompatibility({ loadEngine }),
  };
  const folders = createFolderServices({ ...settings, directory });
  const content = createContentServices(settings);
  const review = createReviewServices({ ...settings, loadEngine });
  const publications = createFolderPublicationServices({
    ...settings,
    loadEngine,
    reviewServices: review,
    people: folders.people,
  });
  const blocks = createBlockServices(settings);
  const assets = createAssetServices({
    ...settings,
    byteStore: createDatabaseByteStore({ store }),
  });

  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: randomUUID(),
  });
  const publicAssets = publicArea.children["public-assets"].id;
  const alicePersonal = (
    await personalFolders(folders, { actor: alice, requestId: randomUUID() })
  ).children;
  const aliceDocuments = alicePersonal["personal-documents"].id;

  const row = async (id) =>
    (
      await db.query(
        "SELECT d.id,d.head_revision_id,d.publication_id,d.published_as,d.version,p.revision_id AS published_revision_id,p.revision_document_id FROM documents d LEFT JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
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
  const create = async (who, folderId, title, text) =>
    (
      await content.create({
        actor: who,
        input: {
          folderId,
          title,
          kind: "doc",
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  /** `base`: the publication the new revision is reviewed against, when it is to be published again. */
  const save = async (who, id, text, base) => {
    await content.save({
      actor: who,
      documentId: id,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        ...(base === undefined ? {} : { reviewBasePublicationId: base }),
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
    return (await row(id)).head_revision_id;
  };
  const block = async (who, documentId, kind, title, definition) =>
    (
      await blocks.create({
        actor: who,
        documentId,
        input: { kind, title, definition },
        requestId: randomUUID(),
      })
    ).value;
  const edit = async (who, documentId, blockId, definition) => {
    const current = await blocks.get({ actor: who, documentId, blockId });
    return (
      await blocks.update({
        actor: who,
        documentId,
        blockId,
        input: { definition },
        ifMatch: current.etag,
        requestId: randomUUID(),
      })
    ).value;
  };
  async function submit(who, documentId, targetFolderId) {
    const head = (await row(documentId)).head_revision_id;
    const proposal = await review.submit({
      actor: who,
      input: {
        targetFolderId,
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    return { id: proposal.id, head };
  }
  const approve = async (who, proposal) =>
    review.approve({
      actor: who,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: proposal.head,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: who, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  const createdBy = async (proposalId) =>
    (
      await db.query(
        "SELECT document_id FROM publications WHERE proposal_id=$1",
        [proposalId],
      )
    ).rows[0].document_id;
  /** What a document revision shows: `[block id, document, number, definition]`. */
  const shown = async (revisionId) =>
    (
      await db.query(
        "SELECT p.block_id,p.document_id,r.number,r.definition_yaml FROM revision_block_pins p JOIN document_block_revisions r ON r.id=p.block_revision_id WHERE p.revision_id=$1 ORDER BY p.block_id",
        [revisionId],
      )
    ).rows.map((r) => [r.block_id, r.document_id, r.number, r.definition_yaml]);
  /** The published document as Bob reads it: its blocks and each definition. */
  const readerSees = async (documentId) => {
    const listing = await blocks.list({ actor: bob, documentId });
    assert.equal(listing.value.canWrite, false);
    assert.equal(
      listing.value.revisionId,
      (await row(documentId)).published_revision_id,
    );
    const out = [];
    for (const b of listing.value.blocks) {
      assert.equal(b.etag, undefined);
      const one = await blocks.get({ actor: bob, documentId, blockId: b.id });
      out.push([b.id, b.title, one.value.definition]);
    }
    return out;
  };

  let guide, chart, guideTwin;
  await t.test(
    "a proposal approved into a Public folder shows the submitted revision's block, not one edited after submitting",
    async () => {
      guide = await create(alice, aliceDocuments, "Guide", "# Guide\n");
      chart = await block(alice, guide.id, "chart", "Revenue", CHART);
      const saved = await save(alice, guide.id, uses("Guide", chart.id));
      assert.deepEqual(await shown(saved), [[chart.id, guide.id, 1, CHART]]);
      const proposal = await submit(alice, guide.id, publicAssets);
      // Edited after the proposal was submitted, without a save.
      await edit(alice, guide.id, chart.id, CHART_2);
      await approve(erin, proposal);
      guideTwin = await createdBy(proposal.id);
      assert.notEqual(guideTwin, guide.id);
      const twin = await row(guideTwin);
      assert.equal(twin.published_revision_id, twin.head_revision_id);
      assert.equal(twin.revision_document_id, guideTwin);
      // Filed into the Public document's own Blocks under the same id.
      assert.deepEqual(await shown(twin.head_revision_id), [
        [chart.id, guideTwin, 1, CHART],
      ]);
      assert.deepEqual(await readerSees(guideTwin), [
        [chart.id, "Revenue", CHART],
      ]);
      // The original keeps its own block and its edit.
      const original = await blocks.get({
        actor: alice,
        documentId: guide.id,
        blockId: chart.id,
      });
      assert.equal(original.value.definition, CHART_2);
      assert.equal(original.value.revision.number, 2);
    },
  );

  await t.test(
    "the original's newer head published along shows what that head pinned, not a later edit",
    async () => {
      assert.equal((await row(guide.id)).published_as, guideTwin);
      // The head pins the edit (revision 2); a later edit (3) is not saved.
      const head = await save(
        alice,
        guide.id,
        `${uses("Guide", chart.id)}\nRevised.\n`,
      );
      assert.deepEqual(await shown(head), [[chart.id, guide.id, 2, CHART_2]]);
      await edit(alice, guide.id, chart.id, CHART_3);
      const notes = await create(
        alice,
        aliceDocuments,
        "Notes",
        `# Notes\n\n::include{ref=ws/${guide.id}}\n`,
      );
      await approve(erin, await submit(alice, notes.id, publicAssets));
      const twin = await row(guideTwin);
      assert.equal(twin.published_revision_id, twin.head_revision_id);
      assert.equal(twin.revision_document_id, guideTwin);
      // The twin's block gets a second revision holding what was reviewed.
      assert.deepEqual(await shown(twin.head_revision_id), [
        [chart.id, guideTwin, 2, CHART_2],
      ]);
      assert.deepEqual(await readerSees(guideTwin), [
        [chart.id, "Revenue", CHART_2],
      ]);
    },
  );

  await t.test(
    "a folder publication's copies show the requested revisions' blocks; a republication adds the newer revision",
    async () => {
      const kit = (
        await folders.create({
          actor: alice,
          input: {
            parentId: aliceDocuments,
            name: "Kit",
            accessMode: "inherited",
            owners: [{ type: "user", tenantId, objectId: alice.objectId }],
            grants: [
              {
                principal: { type: "user", tenantId, objectId: alice.objectId },
                role: "folder-owner",
              },
            ],
          },
          requestId: randomUUID(),
        })
      ).value;
      const brief = await create(alice, kit.id, "Brief", "# Brief\n");
      const hero = await block(alice, brief.id, "hero", "Opening", HERO);
      await save(alice, brief.id, uses("Brief", hero.id));
      const publishFolder = async (between) => {
        const requested = await publications.create({
          actor: alice,
          input: { sourceFolderId: kit.id, destinationFolderId: publicAssets },
          requestId: randomUUID(),
        });
        await between?.();
        // The requester owns the Public copies after the first approval, so
        // publishing again is direct (no second approval).
        const approved =
          requested.value.status !== "submitted"
            ? requested
            : await publications.approve({
                actor: erin,
                folderPublicationId: requested.value.id,
                input: { comment: "Welcome." },
                ifMatch: requested.etag,
                idempotencyKey: randomUUID(),
                requestId: randomUUID(),
              });
        assert.equal(approved.value.status, "approved");
        return approved.value.items.find((i) => i.sourceDocumentId === brief.id)
          .publicDocumentId;
      };
      // Edited after the request, without a save.
      const copy = await publishFolder(() =>
        edit(alice, brief.id, hero.id, HERO_2),
      );
      assert.notEqual(copy, brief.id);
      const first = await row(copy);
      assert.equal(first.published_revision_id, first.head_revision_id);
      assert.deepEqual(await shown(first.head_revision_id), [
        [hero.id, copy, 1, HERO],
      ]);
      assert.deepEqual(await readerSees(copy), [[hero.id, "Opening", HERO]]);

      // Saved (the head now pins HERO_2) and published again.
      await save(alice, brief.id, `${uses("Brief", hero.id)}\nMore.\n`);
      assert.equal(await publishFolder(), copy);
      const again = await row(copy);
      assert.notEqual(again.head_revision_id, first.head_revision_id);
      assert.deepEqual(await shown(again.head_revision_id), [
        [hero.id, copy, 2, HERO_2],
      ]);
      assert.deepEqual(await readerSees(copy), [[hero.id, "Opening", HERO_2]]);
      // The first publication's revision still shows the first definition.
      assert.deepEqual(await shown(first.head_revision_id), [
        [hero.id, copy, 1, HERO],
      ]);
    },
  );

  await t.test(
    "a private copy of a publication carries its blocks, which its writer reads and changes",
    async () => {
      const copied = await content.copy({
        actor: bob,
        input: { sourcePublicationId: (await row(guideTwin)).publication_id },
        requestId: randomUUID(),
      });
      const copy = copied.value.documentId;
      const head = (await row(copy)).head_revision_id;
      assert.deepEqual(await shown(head), [[chart.id, copy, 1, CHART_2]]);
      const listing = await blocks.list({ actor: bob, documentId: copy });
      assert.equal(listing.value.canWrite, true);
      assert.deepEqual(
        listing.value.blocks.map((b) => [b.id, b.title, b.pinnedInHead]),
        [[chart.id, "Revenue", true]],
      );
      const changed = await edit(bob, copy, chart.id, CHART);
      assert.equal(changed.definition, CHART);
      assert.equal(changed.revision.number, 2);
      // The source's block is untouched.
      assert.deepEqual(await readerSees(guideTwin), [
        [chart.id, "Revenue", CHART_2],
      ]);
    },
  );

  await t.test(
    "a filed block whose title the target's own block holds gets a suffix",
    async () => {
      const memo = await create(alice, aliceDocuments, "Memo", "# Memo\n");
      const sales = await block(alice, memo.id, "chart", "Sales", CHART);
      await save(alice, memo.id, uses("Memo", sales.id));
      const first = await submit(alice, memo.id, publicAssets);
      await approve(erin, first);
      const twin = await createdBy(first.id);
      // Erin gives the Public document a block titled as the next one.
      const other = await block(erin, twin, "chart", "Costs", CHART_3);
      const costs = await block(alice, memo.id, "chart", "costs", CHART_2);
      await save(alice, memo.id, uses("Memo", sales.id, costs.id));
      const notes = await create(
        alice,
        aliceDocuments,
        "Memo notes",
        `# Memo notes\n\n::include{ref=ws/${memo.id}}\n`,
      );
      await approve(erin, await submit(alice, notes.id, publicAssets));
      const listing = await blocks.list({ actor: erin, documentId: twin });
      assert.deepEqual(
        listing.value.blocks.map((b) => [b.id, b.title]).sort(),
        [
          [other.id, "Costs"],
          [costs.id, "costs (2)"],
          [sales.id, "Sales"],
        ].sort(),
      );
    },
  );

  /** A picture uploaded into `documentId`'s Media (and staged for its uploader). */
  const upload = async (who, documentId) =>
    (
      await assets.upload({
        actor: who,
        documentId,
        expectedRevisionId: (await row(documentId)).head_revision_id,
        declaredType: "image/png",
        bytes: PNG,
        ifMatch: await etagOf(documentId),
        requestId: randomUUID(),
        fileName: "picture.png",
      })
    ).value.id;
  const links = async (revisionId) =>
    (
      await db.query(
        "SELECT asset_id FROM revision_assets WHERE revision_id=$1 ORDER BY asset_id",
        [revisionId],
      )
    ).rows.map((r) => r.asset_id);
  /** Whether Bob gets `assetId` through `documentId`'s current publication, both scopes. */
  const readerGets = async (documentId, assetId, { home = false } = {}) => {
    const published = await row(documentId);
    const read = async (scope) => {
      try {
        const image = await assets.content({ actor: bob, assetId, scope });
        const parts = [];
        for await (const part of image.body) parts.push(part);
        assert.ok(Buffer.concat(parts).equals(PNG));
        return true;
      } catch (error) {
        if (error?.code === "not-found") return false;
        throw error;
      }
    };
    const byPublication = await read({
      type: "publication",
      publicationId: published.publication_id,
    });
    const byRevision = await read({
      type: "revision",
      revisionId: published.published_revision_id,
    });
    assert.equal(byPublication, byRevision);
    // The picture's home document (the one it was uploaded for), published
    // as itself, also serves the read that names no revision, as the
    // reader's Web view asks (a copy's reader passes the copy's revision).
    if (home) assert.equal(await read({ type: "revision" }), byRevision);
    return byRevision;
  };
  /** Published as itself, by its author's approval (the walk's path). */
  const publishOwn = async (documentId) => {
    const head = (await row(documentId)).head_revision_id;
    const proposal = await review.submit({
      actor: alice,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary: "Publish it.",
      },
      requestId: randomUUID(),
    });
    await approve(alice, { id: proposal.id, head });
    const published = await row(documentId);
    assert.equal(published.revision_document_id, documentId);
    assert.equal(published.published_revision_id, head);
  };
  const publish = async (documentId) => {
    const proposal = await submit(alice, documentId, publicAssets);
    return { proposal, approve: () => approve(erin, proposal) };
  };

  await t.test(
    "a hero block's Media picture reaches the publication's reader only when the published revision pins a block revision naming it",
    async () => {
      // Pinned: the hero names the picture; the reader of the publication gets it.
      const poster = await create(
        alice,
        aliceDocuments,
        "Poster",
        "# Poster\n",
      );
      const picture = await upload(alice, poster.id);
      const hero = await block(
        alice,
        poster.id,
        "hero",
        "Cover",
        pictured("Cover", picture),
      );
      const head = await save(alice, poster.id, uses("Poster", hero.id));
      assert.deepEqual(await links(head), [picture]);
      const posted = await publish(poster.id);
      await posted.approve();
      const posterTwin = await createdBy(posted.proposal.id);
      assert.deepEqual(
        await links((await row(posterTwin)).published_revision_id),
        [picture],
      );
      assert.equal(await readerGets(posterTwin, picture), true);
      // Published as itself in a folder Bob reads: the same.
      const user = (who) => ({
        type: "user",
        tenantId,
        objectId: who.objectId,
      });
      const shared = (
        await folders.create({
          actor: alice,
          input: {
            parentId: aliceDocuments,
            name: "Shared with Bob",
            accessMode: "restricted",
            owners: [user(alice)],
            grants: [
              { principal: user(alice), role: "folder-owner" },
              { principal: user(bob), role: "reader" },
            ],
          },
          requestId: randomUUID(),
        })
      ).value.id;
      const handout = await create(alice, shared, "Handout", "# Handout\n");
      const handoutPicture = await upload(alice, handout.id);
      const handoutHero = await block(
        alice,
        handout.id,
        "hero",
        "Top",
        pictured("Top", handoutPicture),
      );
      await save(alice, handout.id, uses("Handout", handoutHero.id));
      await publishOwn(handout.id);
      assert.equal(
        await readerGets(handout.id, handoutPicture, { home: true }),
        true,
      );

      // An earlier block revision without the picture is pinned (the edit
      // naming it came after submitting, with no save): still 404.
      const flyer = await create(alice, aliceDocuments, "Flyer", "# Flyer\n");
      const flyerPicture = await upload(alice, flyer.id);
      const plain = await block(alice, flyer.id, "hero", "Front", HERO);
      const flyerHead = await save(alice, flyer.id, uses("Flyer", plain.id));
      assert.deepEqual(await links(flyerHead), []);
      const flown = await publish(flyer.id);
      await edit(alice, flyer.id, plain.id, pictured("Front", flyerPicture));
      await flown.approve();
      const flyerTwin = await createdBy(flown.proposal.id);
      assert.deepEqual(
        await links((await row(flyerTwin)).published_revision_id),
        [],
      );
      assert.equal(await readerGets(flyerTwin, flyerPicture), false);

      // No block pinned at all (the hero naming the picture is in the
      // Blocks folder, the text does not use it): still 404.
      const leaflet = await create(
        alice,
        aliceDocuments,
        "Leaflet",
        "# Leaflet\n",
      );
      const leafletPicture = await upload(alice, leaflet.id);
      await block(
        alice,
        leaflet.id,
        "hero",
        "Unused",
        pictured("Unused", leafletPicture),
      );
      const leafletHead = await save(
        alice,
        leaflet.id,
        "# Leaflet\n\nNo blocks.\n",
      );
      assert.deepEqual(await links(leafletHead), []);
      const left = await publish(leaflet.id);
      await left.approve();
      const leafletTwin = await createdBy(left.proposal.id);
      assert.equal(await readerGets(leafletTwin, leafletPicture), false);
      // Published as itself, no pin: still 404, the read without a revision included.
      const sheet = await create(alice, shared, "Sheet", "# Sheet\n");
      const sheetPicture = await upload(alice, sheet.id);
      const sheetHero = await block(alice, sheet.id, "hero", "Side", HERO);
      await save(alice, sheet.id, uses("Sheet", sheetHero.id));
      await edit(alice, sheet.id, sheetHero.id, pictured("Side", sheetPicture));
      await publishOwn(sheet.id);
      assert.equal(
        await readerGets(sheet.id, sheetPicture, { home: true }),
        false,
      );
      // Nor does the Poster's publication open the Flyer's picture.
      assert.equal(await readerGets(posterTwin, flyerPicture), false);
    },
  );

  await t.test(
    "a picture the document cannot link is left out of the revision without failing the save; its own Media picture is linked",
    async () => {
      const elsewhere = await create(
        alice,
        aliceDocuments,
        "Elsewhere",
        "# Elsewhere\n",
      );
      const foreign = await upload(alice, elsewhere.id);
      const banner = await create(
        alice,
        aliceDocuments,
        "Banner",
        "# Banner\n",
      );
      const own = await upload(alice, banner.id);
      // `image` names a picture of another document's Media, `picture` this one's.
      const hero = await block(
        alice,
        banner.id,
        "hero",
        "Wide",
        `image: asset:${foreign}\n${pictured("Wide", own)}`,
      );
      const head = await save(alice, banner.id, uses("Banner", hero.id));
      assert.deepEqual(await links(head), [own]);
      const saved = (
        await db.query("SELECT valid,diagnostics FROM revisions WHERE id=$1", [
          head,
        ])
      ).rows[0];
      assert.equal(saved.valid, true);
      assert.deepEqual(
        saved.diagnostics.filter((d) => d.code === "ref-missing"),
        [],
      );
    },
  );

  await t.test(
    "a diagram view block's target is pinned like a ::diagram target and read at that pin",
    async () => {
      const resolution = createDocumentResolution(settings);
      const dan = await employee("Dan");
      const user = (who) => ({
        type: "user",
        tenantId,
        objectId: who.objectId,
      });
      const restricted = async (folderName, readers) =>
        (
          await folders.create({
            actor: alice,
            input: {
              parentId: aliceDocuments,
              name: folderName,
              accessMode: "restricted",
              owners: [user(alice)],
              grants: [
                { principal: user(alice), role: "folder-owner" },
                ...readers.map((who) => ({
                  principal: user(who),
                  role: "reader",
                })),
              ],
            },
            requestId: randomUUID(),
          })
        ).value.id;
      const views = await restricted("Views with Bob", [bob]);
      const hidden = await restricted("Alice alone", []);
      const diagram = async (folderId, title) => {
        const made = (
          await content.create({
            actor: alice,
            input: {
              folderId,
              title,
              kind: "diagram",
              yaml: `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n`,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
        await publishOwn(made.id);
        return made;
      };
      const topology = await diagram(views, "Topology");
      const other = await diagram(views, "Other");
      const secret = await diagram(hidden, "Secret");
      const dependencies = async (revisionId) =>
        (
          await db.query(
            "SELECT reference,document_id,dependency_revision_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
            [revisionId],
          )
        ).rows.map((r) => [
          r.reference,
          r.document_id,
          r.dependency_revision_id,
        ]);
      const page = await create(alice, views, "Page", "# Page\n");
      const shown = await block(
        alice,
        page.id,
        "diagram-view",
        "Shown",
        `ref: ws/${topology.id}\nlens: visual\n`,
      );
      const kept = await block(
        alice,
        page.id,
        "diagram-view",
        "Kept",
        `ref: ws/${secret.id}\n`,
      );
      const text = uses("Page", shown.id, kept.id);

      // (a) The save pins both targets, at their publications.
      const head = await save(alice, page.id, text);
      const topologyAt = (await row(topology.id)).published_revision_id,
        secretAt = (await row(secret.id)).published_revision_id;
      assert.deepEqual(
        await dependencies(head),
        [
          [`ws/${topology.id}`, topology.id, topologyAt],
          [`ws/${secret.id}`, secret.id, secretAt],
        ].sort((a, b) => a[0].localeCompare(b[0])),
      );
      const savedRow = (
        await db.query("SELECT valid,diagnostics FROM revisions WHERE id=$1", [
          head,
        ])
      ).rows[0];
      assert.deepEqual(
        savedRow.diagnostics.filter((d) => d.severity === "error"),
        [],
      );

      // (b) Bob reads the publication: the Topology at the pinned revision,
      // the diagram he may not read restricted; Dan, no member, nothing.
      await publishOwn(page.id);
      const publicationId = (await row(page.id)).publication_id;
      const entries = async () =>
        (
          await resolution.publicationReferences({
            actor: bob,
            publicationId,
            view: "approved",
          })
        ).embeds.map((e) => [
          e.directive,
          e.name,
          e.reference,
          e.status,
          e.target?.documentId ?? null,
          e.target?.revisionId ?? null,
        ]);
      const pinnedView = [
        [
          0,
          "diagram",
          `ws/${topology.id}`,
          "published",
          topology.id,
          topologyAt,
        ],
        [1, "diagram", `ws/${secret.id}`, "restricted", null, null],
      ];
      assert.deepEqual(await entries(), pinnedView);
      await assert.rejects(
        resolution.publicationReferences({
          actor: dan,
          publicationId,
          view: "approved",
        }),
        (error) => error.code === "not-found",
      );

      // A block edited after publishing changes nothing for Bob, until the
      // document is saved and published again.
      await edit(alice, page.id, shown.id, `ref: ws/${other.id}\n`);
      assert.deepEqual(await entries(), pinnedView);
      const otherAt = (await row(other.id)).published_revision_id;
      const resaved = await save(
        alice,
        page.id,
        `${text}\nAgain.\n`,
        publicationId,
      );
      assert.deepEqual(
        (await dependencies(resaved)).map((d) => d[0]),
        [`ws/${other.id}`, `ws/${secret.id}`].sort(),
      );
      assert.deepEqual(await entries(), pinnedView);
      const writer = await resolution.revisionReferences({
        actor: alice,
        documentId: page.id,
        revisionId: resaved,
        view: "pinned",
      });
      assert.deepEqual(
        writer.embeds.map((e) => [e.directive, e.status, e.target?.revisionId]),
        [
          [0, "published", otherAt],
          [1, "published", secretAt],
        ],
      );
      // Published again (as itself, over its current publication).
      const republished = await review.submit({
        actor: alice,
        input: {
          targetDocumentId: page.id,
          submittedDocumentId: page.id,
          submittedRevisionId: resaved,
          expectedPublicationId: publicationId,
          summary: "Publish it again.",
        },
        requestId: randomUUID(),
      });
      await review.approve({
        actor: alice,
        proposalId: republished.id,
        input: {
          expectedPublicationId: publicationId,
          submittedRevisionId: resaved,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({ actor: alice, proposalId: republished.id })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      assert.equal((await row(page.id)).published_revision_id, resaved);
      assert.deepEqual(
        (
          await resolution.publicationReferences({
            actor: bob,
            publicationId: (await row(page.id)).publication_id,
            view: "approved",
          })
        ).embeds.map((e) => [e.directive, e.status, e.target?.documentId]),
        [
          [0, "published", other.id],
          [1, "restricted", undefined],
        ],
      );

      // A block ref changed between the save's prepare and its commit: 412.
      const before = await row(page.id);
      const prepared = await content.preparedCommands.prepareSave({
        actor: alice,
        documentId: page.id,
        input: {
          expectedRevisionId: before.head_revision_id,
          yaml: `${text}\nThird.\n`,
          schemaVersion: "1",
          summary: "Stale",
        },
        ifMatch: await etagOf(page.id),
        requestId: randomUUID(),
      });
      await edit(alice, page.id, shown.id, `ref: ws/${topology.id}\n`);
      await assert.rejects(
        store.transaction((tx) =>
          content.preparedCommands.execute(tx, { actor: alice, prepared }),
        ),
        (error) => error.code === "precondition-failed",
      );
      assert.equal(
        (await row(page.id)).head_revision_id,
        before.head_revision_id,
      );
    },
  );

  await t.test(
    "a diagram view block's missing, wrong-kind or self target is refused at the ::block head, naming the block",
    async () => {
      const broken = await create(
        alice,
        aliceDocuments,
        "Broken",
        "# Broken\n",
      );
      const prose = await create(alice, aliceDocuments, "Prose", "# Prose\n");
      const missingTarget = randomUUID();
      const lost = await block(
        alice,
        broken.id,
        "diagram-view",
        "Lost",
        `ref: ws/${missingTarget}\n`,
      );
      const wrong = await block(
        alice,
        broken.id,
        "diagram-view",
        "Wrong",
        `ref: ws/${prose.id}\n`,
      );
      const self = await block(
        alice,
        broken.id,
        "diagram-view",
        "Self",
        `ref: ws/${broken.id}\n`,
      );
      const text = uses("Broken", lost.id, wrong.id, self.id);
      // A shared document refuses a save with a reference error, carrying
      // the diagnostics; nothing is written.
      const before = (await row(broken.id)).head_revision_id;
      let refused;
      await assert.rejects(save(alice, broken.id, text), (error) => {
        refused = error;
        return error.code === "invalid-content";
      });
      assert.equal((await row(broken.id)).head_revision_id, before);
      const named = (index, blockId, target) =>
        `Directive ${index} (::block ref="blk/${blockId}", a diagram view with ref="ws/${target}"): `;
      const find = " To find one you may use, use find with kind=diagram.";
      assert.deepEqual(
        refused.diagnostics
          .filter((d) => d.severity === "error")
          .map((d) => [d.code, d.message, text.slice(...d.range)]),
        [
          [
            "ref-missing",
            `${named(0, lost.id, missingTarget)}${REFERENCE_MESSAGES.missing}${find}`,
            `::block{ref="blk/${lost.id}"}`,
          ],
          [
            "ref-invalid",
            `${named(1, wrong.id, prose.id)}${REFERENCE_MESSAGES.wrongKind.diagramView}${find}`,
            `::block{ref="blk/${wrong.id}"}`,
          ],
          [
            "ref-cycle",
            `${named(2, self.id, broken.id)}${REFERENCE_MESSAGES.self}${find}`,
            `::block{ref="blk/${self.id}"}`,
          ],
        ],
      );
    },
  );

  await t.test(
    "a folder publication that publishes a diagram view's target along files the block naming the Public copy",
    async () => {
      const resolution = createDocumentResolution(settings);
      const bundle = (
        await folders.create({
          actor: alice,
          input: {
            parentId: aliceDocuments,
            name: "Bundle",
            accessMode: "inherited",
            owners: [{ type: "user", tenantId, objectId: alice.objectId }],
            grants: [
              {
                principal: { type: "user", tenantId, objectId: alice.objectId },
                role: "folder-owner",
              },
            ],
          },
          requestId: randomUUID(),
        })
      ).value;
      const map = (
        await content.create({
          actor: alice,
          input: {
            folderId: bundle.id,
            title: "Map",
            kind: "diagram",
            yaml: 'diagram: "1"\ntitle: Map\nnodes:\n  - id: a\n',
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const tour = await create(alice, bundle.id, "Tour", "# Tour\n");
      const definition = `# the map\nref: "ws/${map.id}" # drawn\nlens: visual\n`;
      const view = await block(
        alice,
        tour.id,
        "diagram-view",
        "Map view",
        definition,
      );
      await save(alice, tour.id, uses("Tour", view.id));
      const requested = await publications.create({
        actor: alice,
        input: { sourceFolderId: bundle.id, destinationFolderId: publicAssets },
        requestId: randomUUID(),
      });
      const approved =
        requested.value.status !== "submitted"
          ? requested
          : await publications.approve({
              actor: erin,
              folderPublicationId: requested.value.id,
              input: { comment: "Welcome." },
              ifMatch: requested.etag,
              idempotencyKey: randomUUID(),
              requestId: randomUUID(),
            });
      assert.equal(approved.value.status, "approved");
      const copyOf = (id) =>
        approved.value.items.find((i) => i.sourceDocumentId === id)
          .publicDocumentId;
      const mapCopy = copyOf(map.id),
        tourCopy = copyOf(tour.id);
      assert.notEqual(mapCopy, map.id);
      const copied = await row(tourCopy);
      // The text and the pins name the Public map; so does the filed block,
      // every other byte of its definition kept.
      assert.deepEqual(await shown(copied.head_revision_id), [
        [
          view.id,
          tourCopy,
          1,
          `# the map\nref: "ws/${mapCopy}" # drawn\nlens: visual\n`,
        ],
      ]);
      const read = await resolution.publicationReferences({
        actor: bob,
        publicationId: copied.publication_id,
        view: "approved",
      });
      assert.deepEqual(
        read.embeds.map((e) => [
          e.directive,
          e.name,
          e.reference,
          e.status,
          e.target?.documentId ?? null,
          e.target?.revisionId ?? null,
        ]),
        [
          [
            0,
            "diagram",
            `ws/${mapCopy}`,
            "published",
            mapCopy,
            (await row(mapCopy)).published_revision_id,
          ],
        ],
      );
      // The Personal original keeps its own block as written.
      assert.equal(
        (
          await blocks.get({
            actor: alice,
            documentId: tour.id,
            blockId: view.id,
          })
        ).value.definition,
        definition,
      );
    },
  );

  await t.test(
    "a Public document published as itself files its diagram view naming the Public copy of its author's Personal diagram",
    async () => {
      const resolution = createDocumentResolution(settings);
      // Erin, who may write in Public, draws from her own Personal diagram.
      const erinDocuments = (
        await personalFolders(folders, { actor: erin, requestId: randomUUID() })
      ).children["personal-documents"].id;
      const sketch = (
        await content.create({
          actor: erin,
          input: {
            folderId: erinDocuments,
            title: "Sketch",
            kind: "diagram",
            yaml: 'diagram: "1"\ntitle: Sketch\nnodes:\n  - id: a\n',
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const atlas = await create(erin, publicAssets, "Atlas", "# Atlas\n");
      const definition = `ref: ws/${sketch.id} # drawn\nlens: technical\n`;
      const view = await block(
        erin,
        atlas.id,
        "diagram-view",
        "Sketch view",
        definition,
      );
      const head = await save(erin, atlas.id, uses("Atlas", view.id));
      // The draft pins the Personal diagram itself.
      assert.deepEqual(await shown(head), [[view.id, atlas.id, 1, definition]]);
      const proposal = await review.submit({
        actor: erin,
        input: {
          targetDocumentId: atlas.id,
          submittedDocumentId: atlas.id,
          submittedRevisionId: head,
          expectedPublicationId: null,
          summary: "Publish it.",
        },
        requestId: randomUUID(),
      });
      await review.approve({
        actor: erin,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: head,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({ actor: erin, proposalId: proposal.id })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      const after = await row(atlas.id);
      assert.ok(after.publication_id);
      assert.equal(after.revision_document_id, atlas.id);
      const sketchCopy = (await row(sketch.id)).published_as;
      assert.ok(sketchCopy);
      assert.notEqual(sketchCopy, sketch.id);
      const rewritten = `ref: ws/${sketchCopy} # drawn\nlens: technical\n`;
      // The published revision shows a new revision of the same block.
      assert.deepEqual(await shown(after.published_revision_id), [
        [view.id, atlas.id, 2, rewritten],
      ]);
      const read = await resolution.publicationReferences({
        actor: bob,
        publicationId: after.publication_id,
        view: "approved",
      });
      assert.deepEqual(
        read.embeds.map((e) => [
          e.directive,
          e.reference,
          e.status,
          e.target?.documentId ?? null,
        ]),
        [[0, `ws/${sketchCopy}`, "published", sketchCopy]],
      );
      // Not edited since the save, so it is the block's head too.
      const now = await blocks.get({
        actor: erin,
        documentId: atlas.id,
        blockId: view.id,
      });
      assert.equal(now.value.definition, rewritten);
      assert.equal(now.value.revision.number, 2);
    },
  );

  // DG-414: the paths a publication or copy files and rewrites blocks by.
  const erinDocuments = (
    await personalFolders(folders, { actor: erin, requestId: randomUUID() })
  ).children["personal-documents"].id;
  /** A diagram in Erin's Personal documents. */
  const erinDiagram = async (title) =>
    (
      await content.create({
        actor: erin,
        input: {
          folderId: erinDocuments,
          title,
          kind: "diagram",
          yaml: `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  /** A proposal of `documentId`'s head into itself, against its current publication. */
  const submitItself = async (who, documentId) => {
    const now = await row(documentId);
    const proposal = await review.submit({
      actor: who,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: now.head_revision_id,
        expectedPublicationId: now.publication_id,
        summary: "Publish it.",
      },
      requestId: randomUUID(),
    });
    return {
      id: proposal.id,
      head: now.head_revision_id,
      expectedPublicationId: now.publication_id,
    };
  };
  const approveWith = async (
    service,
    who,
    { id, head, expectedPublicationId = null },
  ) =>
    service.approve({
      actor: who,
      proposalId: id,
      input: {
        expectedPublicationId,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (await service.proposal({ actor: who, proposalId: id })).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  /** Every revision of a block, oldest first: `[number, definition]`. */
  const blockRevisions = async (documentId, blockId) =>
    (
      await db.query(
        "SELECT number,definition_yaml FROM document_block_revisions WHERE document_id=$1 AND block_id=$2 ORDER BY number",
        [documentId, blockId],
      )
    ).rows.map((r) => [r.number, r.definition_yaml]);
  const headOf = async (documentId, blockId) =>
    (
      await db.query(
        "SELECT b.head_revision_id,b.deleted_at,b.title,r.number FROM document_blocks b JOIN document_block_revisions r ON r.id=b.head_revision_id WHERE b.document_id=$1 AND b.id=$2",
        [documentId, blockId],
      )
    ).rows[0];
  /** The block.adopt audit rows of `documentId`'s blocks, oldest first. */
  const adoptAudits = async (documentId) =>
    (
      await db.query(
        "SELECT actor_id,resource_id,resource_version,request_id,details FROM audit WHERE action=$1 AND details->>'documentId'=$2 ORDER BY created_at,id",
        [BLOCK_AUDIT_ACTIONS.adopt, documentId],
      )
    ).rows;

  await t.test(
    "a Public document's diagram view edited after submitting: the publication shows it rewritten, the head keeps the edit and stays the newest revision",
    async () => {
      const outline = await erinDiagram("Outline");
      const plan = await create(erin, publicAssets, "Plan", "# Plan\n");
      const definition = `ref: ws/${outline.id}\nlens: technical\n`;
      const view = await block(
        erin,
        plan.id,
        "diagram-view",
        "Outline view",
        definition,
      );
      await save(erin, plan.id, uses("Plan", view.id));
      const proposal = await submitItself(erin, plan.id);
      // Edited after submitting, without a save.
      const edited = `ref: ws/${outline.id}\nlens: visual\n`;
      assert.equal(
        (await edit(erin, plan.id, view.id, edited)).revision.number,
        2,
      );
      await approveWith(review, erin, proposal);
      const after = await row(plan.id);
      assert.equal(after.revision_document_id, plan.id);
      const outlineCopy = (await row(outline.id)).published_as;
      assert.ok(outlineCopy);
      const rewritten = `ref: ws/${outlineCopy}\nlens: technical\n`;
      // The rewritten revision takes the number after the head (2)...
      assert.deepEqual(await shown(after.published_revision_id), [
        [view.id, plan.id, 3, rewritten],
      ]);
      // ...and the edit is the head again, as the newest revision.
      assert.deepEqual(await blockRevisions(plan.id, view.id), [
        [1, definition],
        [2, edited],
        [3, rewritten],
        [4, edited],
      ]);
      const now = await blocks.get({
        actor: erin,
        documentId: plan.id,
        blockId: view.id,
      });
      assert.equal(now.value.definition, edited);
      assert.equal(now.value.revision.number, 4);
    },
  );

  await t.test(
    "a diagram view whose ref cannot be rewritten in place refuses the approval as unavailable and changes nothing",
    async () => {
      const vaultPlan = await erinDiagram("Vault plan");
      const vault = await create(erin, publicAssets, "Vault", "# Vault\n");
      // An escaped double-quoted scalar: it reads as the Personal diagram's
      // id but does not hold it as written (block-kinds.mjs rewriteBlockViewRef).
      const hex = vaultPlan.id.charCodeAt(0).toString(16);
      const escaped = `ref: "ws/\\x${hex}${vaultPlan.id.slice(1)}"\n`;
      const view = await block(
        erin,
        vault.id,
        "diagram-view",
        "Vault view",
        escaped,
      );
      const head = await save(erin, vault.id, uses("Vault", view.id));
      assert.deepEqual(await shown(head), [[view.id, vault.id, 1, escaped]]);
      const proposal = await submitItself(erin, vault.id);
      const counts = async () =>
        (
          await db.query(
            "SELECT (SELECT count(*) FROM documents)::int AS documents,(SELECT count(*) FROM publications)::int AS publications,(SELECT count(*) FROM revisions)::int AS revisions,(SELECT count(*) FROM document_blocks)::int AS blocks,(SELECT count(*) FROM document_block_revisions)::int AS block_revisions,(SELECT count(*) FROM revision_block_pins)::int AS pins,(SELECT count(*) FROM audit WHERE action LIKE 'block.%' OR action LIKE 'publication.%')::int AS audit",
          )
        ).rows[0];
      const before = await counts();
      const vaultBefore = await row(vault.id);
      await assert.rejects(
        approveWith(review, erin, proposal),
        (error) => error?.code === "unavailable",
      );
      assert.deepEqual(await counts(), before);
      assert.deepEqual(await row(vault.id), vaultBefore);
      assert.equal(vaultBefore.publication_id, null);
      assert.equal((await row(vaultPlan.id)).published_as, null);
      assert.deepEqual(await blockRevisions(vault.id, view.id), [[1, escaped]]);
      assert.equal(
        (
          await db.query("SELECT status FROM proposals WHERE id=$1", [
            proposal.id,
          ])
        ).rows[0].status,
        "submitted",
      );
    },
  );

  await t.test(
    "a Public draft published along with a document that includes it files its diagram view naming the Public copy of the author's Personal diagram",
    async () => {
      const shelfPlan = await erinDiagram("Shelf plan");
      const part = await create(
        erin,
        publicAssets,
        "Shelf part",
        "# Shelf part\n",
      );
      const definition = `ref: ws/${shelfPlan.id}\n`;
      const view = await block(
        erin,
        part.id,
        "diagram-view",
        "Shelf view",
        definition,
      );
      await save(erin, part.id, uses("Shelf part", view.id));
      assert.equal((await row(part.id)).publication_id, null);
      const shelf = await create(
        erin,
        publicAssets,
        "Shelf",
        `# Shelf\n\n::include{ref=ws/${part.id}}\n`,
      );
      await approveWith(review, erin, await submitItself(erin, shelf.id));
      assert.ok((await row(shelf.id)).publication_id);
      // The included draft is published as itself, along.
      const partNow = await row(part.id);
      assert.ok(partNow.publication_id);
      assert.equal(partNow.revision_document_id, part.id);
      const planCopy = (await row(shelfPlan.id)).published_as;
      assert.ok(planCopy);
      const rewritten = `ref: ws/${planCopy}\n`;
      assert.deepEqual(await shown(partNow.published_revision_id), [
        [view.id, part.id, 2, rewritten],
      ]);
      const head = await headOf(part.id, view.id);
      assert.equal(head.number, 2);
      assert.deepEqual(await blockRevisions(part.id, view.id), [
        [1, definition],
        [2, rewritten],
      ]);
    },
  );

  await t.test(
    "a stale suggestion's merged approval files the target's diagram view naming the Public copy of the diagram its head names again",
    async () => {
      // The approval merges only with the content services' prepared save.
      const merging = createReviewServices({
        ...settings,
        loadEngine,
        contentServices: content,
      });
      const boardPlan = await erinDiagram("Board plan");
      const board = await create(erin, publicAssets, "Board", "# Board\n");
      const definition = `ref: ws/${boardPlan.id}\n`;
      const view = await block(
        erin,
        board.id,
        "diagram-view",
        "Board view",
        definition,
      );
      const base = `# Board\n\nIntro.\n\n::block{ref="blk/${view.id}"}\n\nEnd.\n`;
      await save(erin, board.id, base);
      await approveWith(review, erin, await submitItself(erin, board.id));
      const first = (await row(board.id)).publication_id;
      const planCopy = (await row(boardPlan.id)).published_as;
      assert.ok(planCopy);
      const rewritten = `ref: ws/${planCopy}\n`;
      assert.equal((await headOf(board.id, view.id)).number, 2);
      // Bob suggests a change from a private copy of the first publication.
      const copy = (
        await content.copy({
          actor: bob,
          input: { sourcePublicationId: first },
          requestId: randomUUID(),
        })
      ).value.documentId;
      const suggested = await save(
        bob,
        copy,
        base.replace("End.", "End, by Bob."),
      );
      const suggestion = await review.submit({
        actor: bob,
        input: {
          targetDocumentId: board.id,
          submittedDocumentId: copy,
          submittedRevisionId: suggested,
          expectedPublicationId: first,
          summary: "Suggest it.",
        },
        requestId: randomUUID(),
      });
      // Erin publishes her own change meanwhile, then points the view at
      // her Personal diagram again, without a save.
      await save(
        erin,
        board.id,
        base.replace("Intro.", "Intro, by Erin."),
        first,
      );
      await approveWith(review, erin, await submitItself(erin, board.id));
      assert.notEqual((await row(board.id)).publication_id, first);
      assert.equal(
        (await edit(erin, board.id, view.id, definition)).revision.number,
        3,
      );
      await approveWith(merging, erin, {
        id: suggestion.id,
        head: suggested,
        expectedPublicationId: first,
      });
      const after = await row(board.id);
      assert.equal(after.published_revision_id, after.head_revision_id);
      assert.equal(after.revision_document_id, board.id);
      // The merged revision shows the view rewritten, as a new revision
      // after the head it was saved from, which becomes the head.
      assert.deepEqual(await shown(after.published_revision_id), [
        [view.id, board.id, 4, rewritten],
      ]);
      assert.deepEqual(await blockRevisions(board.id, view.id), [
        [1, definition],
        [2, rewritten],
        [3, definition],
        [4, rewritten],
      ]);
      assert.equal((await headOf(board.id, view.id)).number, 4);
      assert.equal((await row(boardPlan.id)).published_as, planCopy);
    },
  );

  await t.test(
    "a hero block's pictures: a picture changed between a save's prepare and commit is 412; a restore and a deleted block's carried pin link what their block revision names",
    async () => {
      const card = await create(alice, aliceDocuments, "Card", "# Card\n");
      const front = await upload(alice, card.id);
      const back = await upload(alice, card.id);
      const faceFront = pictured("Card face", front);
      const faceBack = pictured("Card face", back);
      const hero = await block(alice, card.id, "hero", "Card face", faceFront);
      const first = await save(alice, card.id, uses("Card", hero.id));
      assert.deepEqual(await links(first), [front]);
      // The hero names the other picture between the prepare and the commit.
      const prepared = await content.preparedCommands.prepareSave({
        actor: alice,
        documentId: card.id,
        input: {
          expectedRevisionId: first,
          yaml: `${uses("Card", hero.id)}\nSecond.\n`,
          schemaVersion: "1",
          summary: "Stale",
        },
        ifMatch: await etagOf(card.id),
        requestId: randomUUID(),
      });
      await edit(alice, card.id, hero.id, faceBack);
      await assert.rejects(
        store.transaction((tx) =>
          content.preparedCommands.execute(tx, { actor: alice, prepared }),
        ),
        (error) => error?.code === "precondition-failed",
      );
      assert.equal((await row(card.id)).head_revision_id, first);
      // Saved again, the revision links the picture the hero names now.
      const second = await save(
        alice,
        card.id,
        `${uses("Card", hero.id)}\nSecond.\n`,
      );
      assert.deepEqual(await shown(second), [[hero.id, card.id, 2, faceBack]]);
      assert.deepEqual(await links(second), [back]);
      // A restore shows and links what the restored revision showed.
      await content.restoreRevision({
        actor: alice,
        documentId: card.id,
        input: {
          revisionId: first,
          expectedRevisionId: second,
          summary: "Restore",
        },
        ifMatch: await etagOf(card.id),
        requestId: randomUUID(),
      });
      const restored = (await row(card.id)).head_revision_id;
      assert.notEqual(restored, first);
      assert.deepEqual(await shown(restored), [
        [hero.id, card.id, 1, faceFront],
      ]);
      assert.deepEqual(await links(restored), [front]);
      // Deleted since (saved without it first: a block the head pins
      // cannot be deleted): a restore of a revision that pinned it carries
      // that pin, and links the picture its block revision names — not
      // the block's later head, which names a third picture.
      const side = await upload(alice, card.id);
      const faceSide = pictured("Card face", side);
      await edit(alice, card.id, hero.id, faceSide);
      assert.deepEqual(
        (
          await db.query(
            "SELECT max(number)::int AS n FROM document_block_revisions WHERE document_id=$1 AND block_id=$2",
            [card.id, hero.id],
          )
        ).rows[0].n,
        3,
      );
      const plain = await save(alice, card.id, "# Card\n\nNo blocks.\n");
      assert.deepEqual(await shown(plain), []);
      await blocks.remove({
        actor: alice,
        documentId: card.id,
        blockId: hero.id,
        ifMatch: (
          await blocks.get({
            actor: alice,
            documentId: card.id,
            blockId: hero.id,
          })
        ).etag,
        requestId: randomUUID(),
      });
      await content.restoreRevision({
        actor: alice,
        documentId: card.id,
        input: {
          revisionId: second,
          expectedRevisionId: plain,
          summary: "Restore",
        },
        ifMatch: await etagOf(card.id),
        requestId: randomUUID(),
      });
      const carried = (await row(card.id)).head_revision_id;
      assert.notEqual(carried, second);
      assert.deepEqual(await shown(carried), [[hero.id, card.id, 2, faceBack]]);
      assert.deepEqual(await links(carried), [back]);
    },
  );

  await t.test(
    "a block deleted from the Public document is filed again by the next publication along, under a free title, audited",
    async () => {
      const manual = await create(
        alice,
        aliceDocuments,
        "Manual",
        "# Manual\n",
      );
      const steps = await block(alice, manual.id, "chart", "Steps", CHART);
      await save(alice, manual.id, uses("Manual", steps.id));
      const first = await submit(alice, manual.id, publicAssets);
      await approve(erin, first);
      const twin = await createdBy(first.id);
      // Erin deletes the filed block (saving the text without it first: a
      // block the head pins cannot be deleted) and gives its title to
      // another one.
      await save(
        erin,
        twin,
        "# Manual\n\nNo blocks.\n",
        (await row(twin)).publication_id,
      );
      await blocks.remove({
        actor: erin,
        documentId: twin,
        blockId: steps.id,
        ifMatch: (
          await blocks.get({ actor: erin, documentId: twin, blockId: steps.id })
        ).etag,
        requestId: randomUUID(),
      });
      const other = await block(erin, twin, "chart", "Steps", CHART_3);
      await edit(alice, manual.id, steps.id, CHART_2);
      await save(alice, manual.id, `${uses("Manual", steps.id)}\nRevised.\n`);
      const notes = await create(
        alice,
        aliceDocuments,
        "Manual notes",
        `# Manual notes\n\n::include{ref=ws/${manual.id}}\n`,
      );
      await approve(erin, await submit(alice, notes.id, publicAssets));
      // Live again, under a free title, at a new revision with what was published.
      const revived = await headOf(twin, steps.id);
      assert.equal(revived.deleted_at, null);
      assert.equal(revived.title, "Steps (2)");
      assert.equal(revived.number, 2);
      assert.deepEqual(await shown((await row(twin)).published_revision_id), [
        [steps.id, twin, 2, CHART_2],
      ]);
      assert.equal((await headOf(twin, other.id)).title, "Steps");
      // One block.adopt row per write, by the approver, without a title or a definition.
      const audits = await adoptAudits(twin);
      assert.deepEqual(
        audits.map((a) => [
          a.actor_id,
          a.resource_id,
          a.details.number,
          a.details.restored,
          a.details.kind,
          a.details.sourceDocumentId,
        ]),
        [
          [erin.id, steps.id, 1, false, "chart", manual.id],
          [erin.id, steps.id, 2, true, "chart", manual.id],
        ],
      );
      assert.equal(audits[1].details.blockRevisionId, revived.head_revision_id);
      for (const a of audits) {
        assert.equal(typeof a.resource_version, "string");
        assert.ok(a.request_id);
        assert.deepEqual(Object.keys(a.details).sort(), [
          "blockRevisionId",
          "documentId",
          "kind",
          "number",
          "restored",
          "sourceDocumentId",
        ]);
      }
    },
  );

  await t.test(
    "filing blocks directly: a title of 200 characters outside the Basic Multilingual Plane, the document's block limit and a block id of another kind",
    async () => {
      const from = await create(alice, aliceDocuments, "From", "# From\n");
      const into = await create(alice, aliceDocuments, "Into", "# Into\n");
      const wide = "\u{1F4CA}".repeat(200);
      const chartBlock = await block(alice, from.id, "chart", wide, CHART);
      const heroBlock = await block(alice, from.id, "hero", "Banner", HERO);
      // The target's own block holds the same title.
      await block(alice, into.id, "chart", wide, CHART_2);
      const sourceOf = async (b) => ({
        blockId: b.id,
        blockRevisionId: (await headOf(from.id, b.id)).head_revision_id,
      });
      const sources = [await sourceOf(chartBlock), await sourceOf(heroBlock)];
      const audit = { actorId: alice.id, requestId: randomUUID() };
      const live = async () =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM document_blocks WHERE document_id=$1 AND deleted_at IS NULL",
            [into.id],
          )
        ).rows[0].n;
      // Three live blocks afterwards where the limit is two: refused, nothing filed.
      await assert.rejects(
        store.transaction((tx) =>
          tx.documentBlocks.adopt(into.id, sources, {
            actorId: alice.id,
            audit,
            maxBlocks: 2,
          }),
        ),
        (error) => error?.code === "capacity-exceeded",
      );
      assert.equal(await live(), 1);
      assert.deepEqual(await adoptAudits(into.id), []);
      // Within the limit: the suffixed title keeps 196 of the 200 characters.
      const [filed] = await store.transaction((tx) =>
        tx.documentBlocks.adopt(into.id, [sources[0]], {
          actorId: alice.id,
          audit,
          maxBlocks: 2,
        }),
      );
      const title = (await headOf(into.id, chartBlock.id)).title;
      assert.equal(title, `${"\u{1F4CA}".repeat(196)} (2)`);
      assert.equal([...title].length, 200);
      assert.deepEqual(
        (await adoptAudits(into.id)).map((a) => [
          a.actor_id,
          a.request_id,
          a.resource_id,
          a.details.blockRevisionId,
          a.details.restored,
        ]),
        [
          [
            alice.id,
            audit.requestId,
            chartBlock.id,
            filed.blockRevisionId,
            false,
          ],
        ],
      );
      // The hero's block id held by a chart of the target: conflict.
      const client = new pg.Client({ connectionString: url.href });
      await client.connect();
      try {
        const revisionId = randomUUID();
        await client.query("BEGIN");
        await client.query(
          "INSERT INTO document_blocks(id,document_id,kind,title,head_revision_id,created_by) VALUES($1,$2,'chart','Held',$3,$4)",
          [heroBlock.id, into.id, revisionId, alice.id],
        );
        await client.query(
          "INSERT INTO document_block_revisions(id,document_id,block_id,number,definition_yaml,content_hash,actor_id) VALUES($1,$2,$3,1,$4,'sha256:'||encode(sha256(convert_to($4,'UTF8')),'hex'),$5)",
          [revisionId, into.id, heroBlock.id, CHART, alice.id],
        );
        await client.query("COMMIT");
      } finally {
        await client.end();
      }
      await assert.rejects(
        store.transaction((tx) =>
          tx.documentBlocks.adopt(into.id, [sources[1]], {
            actorId: alice.id,
            audit,
          }),
        ),
        (error) => error?.code === "conflict",
      );
      assert.deepEqual(await blockRevisions(into.id, heroBlock.id), [
        [1, CHART],
      ]);
      assert.equal((await adoptAudits(into.id)).length, 1);
    },
  );
});
