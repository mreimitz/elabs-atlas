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
import { createBlockServices } from "../../server/managed/block-services.mjs";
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
 *    since), so a reader resolves it.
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
});
