import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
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
import { createLockServices } from "../../server/managed/lock-services.mjs";
import { createBlockServices } from "../../server/managed/block-services.mjs";
import {
  FACTS_READ_BUDGET,
  createGroupAdministratorEvidence,
} from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { personalFolders } from "./personal-folders.mjs";

/**
 * DG-156 on PostgreSQL: once a proposal with no target document is approved
 * into a Public folder, the documents its author may write whose head names
 * the proposed Personal document get one new revision naming the approved
 * Public copy, in the approval's own transaction.
 *
 * Alice keeps an Image asset, a diagram and a section in a folder of her
 * Personal area that Bob may edit. Her Guide names all three (a Markdown
 * image, a `::diagram` embed and an `::include`); Bob's document in that
 * folder (Alice owns the folder, so she may write it) includes the section;
 * Bob's own Personal document and his document in a folder where Alice is
 * only a reader name them too. Erin, an administrator, approves each of the
 * three into Public › Assets:
 *
 * a. the Image asset: the Guide gets a revision by Alice, summarised
 *    "References moved to the approved Public copy", whose text differs only
 *    in the image's `ws/` id and whose image pin is the copy's publication;
 *    its other pins and its earlier revision are unchanged; the approval is
 *    audited once per switched document and once for the approval, as
 *    Erin; the response names none of these documents; Bob's documents
 *    are unchanged;
 * b. the diagram: the same for the `::diagram` embed;
 * c. the section, edited after the Guide last saved (the Guide pins an
 *    older draft revision): the Guide's and the shared document's includes
 *    move to the copy's publication; the document Bob is editing there (a
 *    live draft lock) and Bob's documents are unchanged, and the approval
 *    still succeeds. A browser save on a replaced head is the usual 412.
 *
 * The reverse index then names the copies, not the drafts, for the
 * switched heads.
 *
 * d. who may write: Bob's document in his folder where Alice is a
 *    contributor and Alice's private copy switch; Bob's documents where
 *    Alice may write only through a group grant or through the document's
 *    own grant stay, and so does her document with a plain Markdown link
 *    (not a pinned reference);
 * e. a head that names the draft through its publication stays, while one
 *    that pins the draft directly switches;
 * f. a switched head keeps its override bases (the basis revision the
 *    override text came from) and its Blocks pins;
 * g. Alice's private copy stays when she no longer reads its folder (her
 *    grant removed) or a folder above it is in the Trash, and a document
 *    in the Public area she may write stays and is counted as held, while
 *    her own document switches in each approval;
 * h. a document another transaction holds locked is left as it is (`held`),
 *    and the approval does not wait for it;
 * i. under a small read budget, with 55 of Alice's documents including a
 *    large section, the approval still succeeds: 50 switch and the audit
 *    says the rest were left (`truncated`).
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
const DIAGRAM =
  'diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n  - id: a\n';
const SUMMARY = "References moved to the approved Public copy";
const ACTION = "publication.copy-switch";

test("approved Public copies take over the author's references on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_copy_switch_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-copy-switch-engine-"));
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
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence: createGroupAdministratorEvidence({
      tenantId,
      groupObjectId: adminGroup,
    }),
    contentCompatibility: createContentCompatibility({ loadEngine }),
    catalogCompatibility: createCatalogCompatibility({ loadEngine }),
  };
  const folders = createFolderServices({ ...settings, directory });
  const content = createContentServices(settings);
  const review = createReviewServices({ ...settings, loadEngine });
  const blocks = createBlockServices(settings);
  // Registers the `editing.lock` revision hook, as composition does.
  const locks = createLockServices(settings);

  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: randomUUID(),
  });
  const publicAssets = publicArea.children["public-assets"].id;
  const aliceDocuments = (
    await personalFolders(folders, { actor: alice, requestId: randomUUID() })
  ).children["personal-documents"].id;
  const bobDocuments = (
    await personalFolders(folders, { actor: bob, requestId: randomUUID() })
  ).children["personal-documents"].id;
  const person = (who) => ({ type: "user", tenantId, objectId: who.objectId });
  const folder = async (who, parentId, folderName, grants) =>
    (
      await folders.create({
        actor: who,
        input: {
          parentId,
          name: folderName,
          accessMode: "restricted",
          owners: [person(who)],
          grants: [{ principal: person(who), role: "folder-owner" }, ...grants],
        },
        requestId: randomUUID(),
      })
    ).value;
  // Alice's drafts, which Bob may edit (and so reference); Bob's folder,
  // which Alice may only read.
  const workshop = (
    await folder(alice, aliceDocuments, "Workshop", [
      { principal: person(bob), role: "contributor" },
    ])
  ).id;
  const bobRead = (
    await folder(bob, bobDocuments, "Shown to Alice", [
      { principal: person(alice), role: "reader" },
    ])
  ).id;

  const row = async (id) =>
    (
      await db.query(
        "SELECT d.id,d.head_revision_id,d.version,d.publication_id FROM documents d WHERE d.id=$1",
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
  const create = async (who, folderId, title, text, kind = "doc") =>
    (
      await content.create({
        actor: who,
        input: {
          folderId,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (who, id, text) => {
    await content.save({
      actor: who,
      documentId: id,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
    return (await row(id)).head_revision_id;
  };
  async function imageAsset(who, folderId, title) {
    const bytes = randomBytes(64),
      objectId = randomUUID(),
      objectKey = `image/${randomUUID()}`,
      hash = `sha256:${sha(bytes)}`;
    await db.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
      [objectId, objectKey, hash, bytes.length],
    );
    await db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
      objectKey,
      bytes,
    ]);
    return (
      await content.createImage({
        actor: who,
        folderId,
        title,
        descriptor: `asset: ${hash}\ntitle: ${title}\nalt: ${title} picture\n`,
        assetId: objectId,
        requestId: randomUUID(),
      })
    ).value;
  }
  /** Submits the head of Alice's `documentId` to Public › Assets; Erin approves it. */
  async function approved(documentId, reviewer = review) {
    const head = (await row(documentId)).head_revision_id;
    const proposal = await reviewer.submit({
      actor: alice,
      input: {
        targetFolderId: publicAssets,
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    const requestId = randomUUID();
    const result = await reviewer.approve({
      actor: erin,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (
        await reviewer.proposal({ actor: erin, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId,
    });
    const copy = (
      await db.query(
        "SELECT document_id,id FROM publications WHERE proposal_id=$1",
        [proposal.id],
      )
    ).rows[0];
    assert.notEqual(copy.document_id, documentId);
    return {
      proposalId: proposal.id,
      requestId,
      result,
      copyId: copy.document_id,
      publicationId: copy.id,
    };
  }
  const text = async (revisionId) =>
    (
      await db.query(
        "SELECT convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id=$1",
        [revisionId],
      )
    ).rows[0].text;
  const revision = async (revisionId) =>
    (
      await db.query(
        "SELECT actor_id,summary,parent_revision_id,document_id FROM revisions WHERE id=$1",
        [revisionId],
      )
    ).rows[0];
  /** A revision's pins: `[reference, kind, document, revision, publication, target]`. */
  const pins = async (revisionId) =>
    (
      await db.query(
        "SELECT reference,kind,document_id,dependency_revision_id,source_publication_id,source_target_document_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows.map((p) => [
      p.reference,
      p.kind,
      p.document_id,
      p.dependency_revision_id,
      p.source_publication_id,
      p.source_target_document_id,
    ]);
  const switchAudit = async (requestId) =>
    (
      await db.query(
        "SELECT actor_id,resource_id,details FROM audit WHERE action=$1 AND request_id=$2 ORDER BY resource_id",
        [ACTION, requestId],
      )
    ).rows;
  /** The targets the reverse index lists for a document's head. */
  const headEdges = async (id) =>
    (
      await db.query(
        "SELECT e.target_document_id FROM reference_edges e JOIN documents d ON d.id=e.source_document_id AND e.revision_id=d.head_revision_id WHERE e.source_document_id=$1 AND e.role='head' ORDER BY e.target_document_id",
        [id],
      )
    ).rows.map((r) => r.target_document_id);
  const publicationPin = async (reference, kind, copyId, publicationId) => {
    const pub = (
      await db.query("SELECT revision_id FROM publications WHERE id=$1", [
        publicationId,
      ])
    ).rows[0];
    return [reference, kind, copyId, pub.revision_id, publicationId, copyId];
  };
  /**
   * Checks that `id`'s head is one new revision by Alice on `before`, its text
   * `before`'s with `from` replaced by `to` and nothing else, and its pins
   * `before`'s with `moved` replacing the pins on `from`.
   */
  async function switchedOnce(id, before, { from, to, moved }) {
    const head = (await row(id)).head_revision_id;
    assert.notEqual(head, before.head);
    const r = await revision(head);
    assert.equal(r.parent_revision_id, before.head);
    assert.equal(r.actor_id, alice.id);
    assert.equal(r.summary, SUMMARY);
    assert.equal(await text(head), before.text.replaceAll(from, to));
    assert.notEqual(await text(head), before.text);
    const expected = before.pins
      .filter((p) => p[2] !== from)
      .concat(moved)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    assert.deepEqual(await pins(head), expected);
    // The earlier revision is as it was.
    assert.equal(await text(before.head), before.text);
    assert.deepEqual(await pins(before.head), before.pins);
    return head;
  }
  const snapshot = async (id) => {
    const head = (await row(id)).head_revision_id;
    return { head, text: await text(head), pins: await pins(head) };
  };
  async function unchanged(id, before) {
    assert.deepEqual(await snapshot(id), before);
  }

  // Alice's drafts in her Workshop folder.
  const pic = await imageAsset(alice, workshop, "Pic");
  const flow = await create(alice, workshop, "Flow", DIAGRAM, "diagram");
  const section = await create(
    alice,
    workshop,
    "Section",
    "# Section\n\nThe first draft.\n",
  );
  const all = (title) =>
    `# ${title}\n\n![Pic](ws/${pic.id})\n\n::diagram{ref=ws/${flow.id}}\n\n::include{ref=ws/${section.id}}\n\nEnd.\n`;
  const guide = await create(alice, aliceDocuments, "Guide", all("Guide"));
  // Bob's document in Alice's Workshop: Alice owns the folder.
  const shared = await create(
    bob,
    workshop,
    "Shared notes",
    `# Shared notes\n\n::include{ref=ws/${section.id}}\n`,
  );
  // Bob's document in the Workshop that he is editing when the section is
  // approved: it stays as it is, and the approval still succeeds.
  const busy = await create(
    bob,
    workshop,
    "Busy notes",
    `# Busy notes\n\n::include{ref=ws/${section.id}}\n`,
  );
  // Bob's own Personal document, and one Alice may only read.
  const bobOwn = await create(bob, bobDocuments, "Bob's own", all("Bob's own"));
  const bobShown = await create(bob, bobRead, "Bob's shown", all("Shown"));
  // Each names the drafts through direct pins on their heads.
  for (const id of [guide.id, bobOwn.id, bobShown.id]) {
    const { pins: p } = await snapshot(id);
    assert.deepEqual(
      p.map((x) => [x[1], x[2], x[4]]),
      [
        ["diagram", flow.id, null],
        ["image", pic.id, null],
        ["doc", section.id, null],
      ].sort((a, b) =>
        `ws/${a[1]}` < `ws/${b[1]}` ? -1 : `ws/${a[1]}` > `ws/${b[1]}` ? 1 : 0,
      ),
    );
  }
  const bobOwnBefore = await snapshot(bobOwn.id),
    bobShownBefore = await snapshot(bobShown.id);
  const untouched = async () => {
    await unchanged(bobOwn.id, bobOwnBefore);
    await unchanged(bobShown.id, bobShownBefore);
  };

  await t.test(
    "approving the Image asset moves the Guide's picture to the Public copy",
    async () => {
      const before = await snapshot(guide.id),
        sharedBefore = await snapshot(shared.id),
        staleTag = await etagOf(guide.id);
      const approval = await approved(pic.id);
      // The response is the publication only; it names no switched document.
      const answer = JSON.stringify(approval.result);
      for (const id of [guide.id, shared.id, bobOwn.id, bobShown.id])
        assert.equal(answer.includes(id), false);
      await switchedOnce(guide.id, before, {
        from: pic.id,
        to: approval.copyId,
        moved: [
          await publicationPin(
            `ws/${approval.copyId}`,
            "image",
            approval.copyId,
            approval.publicationId,
          ),
        ],
      });
      // A browser still on the earlier head gets the usual 412.
      await assert.rejects(
        content.save({
          actor: alice,
          documentId: guide.id,
          input: {
            expectedRevisionId: before.head,
            yaml: before.text,
            schemaVersion: "1",
            summary: "Stale",
          },
          ifMatch: staleTag,
          requestId: randomUUID(),
        }),
        (error) => error.code === "precondition-failed",
      );
      // Bob's document in the Workshop names no picture.
      await unchanged(shared.id, sharedBefore);
      await untouched();
      // One row per switched document and one for the approval, as Erin.
      assert.deepEqual(
        await switchAudit(approval.requestId),
        [
          {
            actor_id: erin.id,
            resource_id: approval.copyId,
            details: {
              proposalId: approval.proposalId,
              sourceDocumentId: pic.id,
              publicationId: approval.publicationId,
              switched: 1,
              held: 0,
              truncated: false,
            },
          },
          {
            actor_id: erin.id,
            resource_id: guide.id,
            details: {
              proposalId: approval.proposalId,
              sourceDocumentId: pic.id,
              publicDocumentId: approval.copyId,
              publicationId: approval.publicationId,
            },
          },
        ].sort((a, b) => (a.resource_id < b.resource_id ? -1 : 1)),
      );
      assert.ok((await headEdges(guide.id)).includes(approval.copyId));
      assert.equal((await headEdges(guide.id)).includes(pic.id), false);
    },
  );

  await t.test(
    "approving the diagram moves the Guide's ::diagram embed to the Public copy",
    async () => {
      const before = await snapshot(guide.id);
      const approval = await approved(flow.id);
      await switchedOnce(guide.id, before, {
        from: flow.id,
        to: approval.copyId,
        moved: [
          await publicationPin(
            `ws/${approval.copyId}`,
            "diagram",
            approval.copyId,
            approval.publicationId,
          ),
        ],
      });
      await untouched();
      assert.equal((await switchAudit(approval.requestId)).length, 2);
      assert.ok((await headEdges(guide.id)).includes(approval.copyId));
      assert.equal((await headEdges(guide.id)).includes(flow.id), false);
    },
  );

  await t.test(
    "approving a section edited since moves the includes of the Guide and of Bob's document in Alice's folder",
    async () => {
      // Edited after the Guide and the shared notes last saved: both pin an
      // older draft revision, and both still move to the publication.
      const older = (await row(section.id)).head_revision_id;
      await save(alice, section.id, "# Section\n\nThe reviewed draft.\n");
      const before = await snapshot(guide.id),
        sharedBefore = await snapshot(shared.id);
      assert.equal(before.pins.find((p) => p[2] === section.id)[3], older);
      await locks.acquire({
        actor: bob,
        documentId: busy.id,
        requestId: randomUUID(),
      });
      const busyBefore = await snapshot(busy.id);
      const approval = await approved(section.id);
      const moved = [
        await publicationPin(
          `ws/${approval.copyId}`,
          "doc",
          approval.copyId,
          approval.publicationId,
        ),
      ];
      await switchedOnce(guide.id, before, {
        from: section.id,
        to: approval.copyId,
        moved,
      });
      await switchedOnce(shared.id, sharedBefore, {
        from: section.id,
        to: approval.copyId,
        moved,
      });
      await untouched();
      await unchanged(busy.id, busyBefore);
      assert.equal(
        (
          await db.query(
            "SELECT holder_id FROM editing_locks WHERE document_id=$1",
            [busy.id],
          )
        ).rows[0].holder_id,
        bob.id,
      );
      const rows = await switchAudit(approval.requestId);
      assert.deepEqual(
        rows.map((r) => r.resource_id).sort(),
        [approval.copyId, guide.id, shared.id].sort(),
      );
      const summary = rows.find(
        (r) => r.resource_id === approval.copyId,
      ).details;
      assert.equal(summary.switched, 2);
      assert.equal(summary.held, 1);
      assert.equal(summary.truncated, false);
      assert.ok(rows.every((r) => r.actor_id === erin.id));
      // The Guide now names the three Public copies and no draft.
      const edges = await headEdges(guide.id);
      for (const draft of [pic.id, flow.id, section.id])
        assert.equal(edges.includes(draft), false);
      assert.equal(edges.length, 3);
    },
  );

  /** Publishes the head of Alice's `documentId` as itself, Alice approving. */
  async function selfPublished(documentId) {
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
    await review.approve({
      actor: alice,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: head,
        comment: "Published.",
      },
      ifMatch: (
        await review.proposal({ actor: alice, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return (await row(documentId)).publication_id;
  }
  /** Adds a grant to folder `folderId` as a stored fixture. */
  const grant = (folderId, principalType, objectId, role) =>
    store.transaction(
      (tx) =>
        tx.grants.add({ folderId, tenantId, principalType, objectId, role }),
      { policyMutation: true },
    );
  const includes = (title, id) => `# ${title}\n\n::include{ref=ws/${id}}\n`;
  const docPin = (approval) =>
    publicationPin(
      `ws/${approval.copyId}`,
      "doc",
      approval.copyId,
      approval.publicationId,
    );
  const summaryOf = async (approval) =>
    (await switchAudit(approval.requestId)).find(
      (r) => r.resource_id === approval.copyId,
    ).details;

  await t.test(
    "who may write: a contributor grant on another person's folder and a private copy switch; a group or document grant and a plain link do not",
    async () => {
      const note = await create(alice, workshop, "Note", "# Note\n\nDraft.\n");
      // Bob's folder where Alice is a contributor through her own grant.
      const aliceEdits = (
        await folder(bob, bobDocuments, "Alice edits", [
          { principal: person(alice), role: "contributor" },
        ])
      ).id;
      const inBobs = await create(
        bob,
        aliceEdits,
        "Bob's with Alice",
        includes("Bob's with Alice", note.id),
      );
      // Bob's folder where only a group may contribute: Atlas does not store
      // its members, so Alice's role there is not proven.
      const groupEdits = (await folder(bob, bobDocuments, "Group edits", []))
        .id;
      await grant(groupEdits, "group", randomUUID(), "contributor");
      const inGroup = await create(
        bob,
        groupEdits,
        "Group notes",
        includes("Group notes", note.id),
      );
      // Bob's document where Alice reads the folder and contributes through
      // the document's own grant.
      const granted = await create(
        bob,
        bobRead,
        "Granted",
        includes("Granted", note.id),
      );
      await db.query(
        "INSERT INTO asset_grants(id,document_id,tenant_id,principal_type,object_id,role) VALUES($1,$2,$3,'user',$4,'contributor')",
        [randomUUID(), granted.id, tenantId, alice.objectId],
      );
      // A plain Markdown link to the draft: the head pins nothing.
      const linked = await create(
        alice,
        aliceDocuments,
        "Linked",
        `# Linked\n\nSee [the note](ws/${note.id}).\n`,
      );
      // Alice's private copy of her published Carrier, which she then
      // edits to include the draft.
      const carrier = await create(
        alice,
        workshop,
        "Carrier",
        "# Carrier\n\nPublished.\n",
      );
      const carried = await selfPublished(carrier.id);
      const privateCopy = (
        await content.copy({
          actor: alice,
          input: {
            sourcePublicationId: carried,
            destinationFolderId: aliceDocuments,
          },
          destinationFolderId: aliceDocuments,
          requestId: randomUUID(),
        })
      ).value.documentId;
      assert.equal(
        (
          await db.query("SELECT visibility FROM documents WHERE id=$1", [
            privateCopy,
          ])
        ).rows[0].visibility,
        "private",
      );
      await save(alice, privateCopy, includes("Carrier copy", note.id));
      const linkedBefore = await snapshot(linked.id);
      assert.deepEqual(linkedBefore.pins, []);
      const before = new Map();
      for (const id of [inBobs.id, inGroup.id, granted.id, privateCopy]) {
        const s = await snapshot(id);
        assert.ok(
          s.pins.some((p) => p[2] === note.id && p[4] === null),
          JSON.stringify({ id, text: s.text, pins: s.pins }),
        );
        before.set(id, s);
      }
      const approval = await approved(note.id);
      const moved = [await docPin(approval)];
      for (const id of [inBobs.id, privateCopy])
        await switchedOnce(id, before.get(id), {
          from: note.id,
          to: approval.copyId,
          moved,
        });
      // A plain link is not a pinned reference (no pin, no reverse index
      // row): it is left as it is.
      await unchanged(linked.id, linkedBefore);
      await unchanged(inGroup.id, before.get(inGroup.id));
      await unchanged(granted.id, before.get(granted.id));
      await untouched();
      assert.deepEqual(await summaryOf(approval), {
        proposalId: approval.proposalId,
        sourceDocumentId: note.id,
        publicationId: approval.publicationId,
        switched: 2,
        held: 0,
        truncated: false,
      });
    },
  );

  await t.test(
    "a head that names the draft through its publication stays; one that pins it directly switches",
    async () => {
      const card = await create(alice, workshop, "Card", "# Card\n\nDraft.\n");
      const direct = await create(
        alice,
        aliceDocuments,
        "Direct",
        includes("Direct", card.id),
      );
      await selfPublished(card.id);
      const viaPublication = await create(
        alice,
        aliceDocuments,
        "Via publication",
        includes("Via publication", card.id),
      );
      const directBefore = await snapshot(direct.id),
        viaBefore = await snapshot(viaPublication.id);
      assert.equal(directBefore.pins.find((p) => p[2] === card.id)[4], null);
      assert.notEqual(viaBefore.pins.find((p) => p[2] === card.id)[4], null);
      const approval = await approved(card.id);
      await switchedOnce(direct.id, directBefore, {
        from: card.id,
        to: approval.copyId,
        moved: [await docPin(approval)],
      });
      await unchanged(viaPublication.id, viaBefore);
      assert.equal((await summaryOf(approval)).switched, 1);
    },
  );

  await t.test(
    "a switched head keeps its override bases and its Blocks pins",
    async () => {
      const orders = await create(
        alice,
        workshop,
        "Orders",
        'diagram: "1"\ntitle: Orders\nkind: architecture\nnodes:\n  - id: a\n    description: Node A\n  - id: b\n',
        "diagram",
      );
      const ordersRevision = (await row(orders.id)).head_revision_id;
      const memoText = (blockId = null) =>
        [
          "# Memo",
          "",
          `::diagram{ref=ws/${orders.id}}`,
          "",
          `:::element{ref=ws/${orders.id} node=a}`,
          "My node text",
          ":::",
          "",
          ...(blockId ? [`::block{ref="blk/${blockId}"}`, ""] : []),
        ].join("\n");
      const memo = await create(alice, aliceDocuments, "Memo", memoText());
      const chart = (
        await blocks.create({
          actor: alice,
          documentId: memo.id,
          input: {
            kind: "chart",
            title: "Revenue",
            definition:
              "type: bar\ndata: |\n  Quarter,Revenue\n  Q1,10\n  Q2,12\n",
          },
          requestId: randomUUID(),
        })
      ).value;
      await save(alice, memo.id, memoText(chart.id));
      const bases = async (revisionId) =>
        (
          await db.query(
            "SELECT directive,reference,fragment,occurrence,body_hash,source_hash,basis_revision_id FROM revision_override_bases WHERE revision_id=$1 ORDER BY directive,reference,fragment,occurrence",
            [revisionId],
          )
        ).rows;
      const blockPins = async (revisionId) =>
        (
          await db.query(
            "SELECT block_id,document_id,block_revision_id FROM revision_block_pins WHERE revision_id=$1 ORDER BY block_id",
            [revisionId],
          )
        ).rows;
      const before = await snapshot(memo.id),
        basesBefore = await bases(before.head),
        blocksBefore = await blockPins(before.head);
      assert.equal(basesBefore.length, 1);
      assert.equal(basesBefore[0].basis_revision_id, ordersRevision);
      assert.equal(blocksBefore.length, 1);
      const approval = await approved(orders.id);
      const head = await switchedOnce(memo.id, before, {
        from: orders.id,
        to: approval.copyId,
        moved: [
          await publicationPin(
            `ws/${approval.copyId}`,
            "diagram",
            approval.copyId,
            approval.publicationId,
          ),
        ],
      });
      // The override now names the copy; its text, its source and the draft
      // revision it was written against are as they were.
      assert.deepEqual(
        await bases(head),
        basesBefore.map((b) => ({
          ...b,
          reference: `ws/${approval.copyId}`,
        })),
      );
      assert.deepEqual(await blockPins(head), blocksBefore);
    },
  );

  /** A folder owned by `who` below `parentId`, created as a stored fixture. */
  const storedFolder = (who, parentId, name, accessMode) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name,
          parentId,
          ownerIds: [who.id],
          accessMode,
          audit: { actorId: who.id, action: "fixture", requestId: "r" },
        });
        if (accessMode === "restricted")
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.objectId,
            role: "folder-owner",
          });
        return f.id;
      },
      { policyMutation: true },
    );
  /** Moves document `id` into `folderId` as a stored fixture (no policy decision). */
  const storedIn = (id, folderId) =>
    store.transaction(
      async (tx) =>
        tx.documents.move({
          id,
          expectedVersion: (await tx.documents.get(id)).version,
          folderId,
          audit: { actorId: alice.id, action: "fixture", requestId: "r" },
        }),
      { policyMutation: true },
    );
  /** Alice's private copy, in `folderId`, of a published Carrier, edited to include `draftId`. */
  async function privateCopyIn(folderId, draftId, title) {
    const carrier = await create(
      alice,
      workshop,
      `${title} carrier`,
      `# ${title} carrier\n\nPublished.\n`,
    );
    const published = await selfPublished(carrier.id);
    const id = (
      await content.copy({
        actor: alice,
        input: {
          sourcePublicationId: published,
          destinationFolderId: folderId,
        },
        destinationFolderId: folderId,
        requestId: randomUUID(),
      })
    ).value.documentId;
    await save(alice, id, includes(title, draftId));
    assert.equal(
      (await db.query("SELECT visibility FROM documents WHERE id=$1", [id]))
        .rows[0].visibility,
      "private",
    );
    return id;
  }
  /**
   * Approves `draftId`: Alice's `own` document switches, `kept` stays as
   * `keptBefore`, and the audit says so.
   */
  async function onlyOwnSwitches(
    draftId,
    own,
    ownBefore,
    kept,
    keptBefore,
    held,
  ) {
    const approval = await approved(draftId);
    await switchedOnce(own.id, ownBefore, {
      from: draftId,
      to: approval.copyId,
      moved: [await docPin(approval)],
    });
    await unchanged(kept, keptBefore);
    assert.deepEqual(await summaryOf(approval), {
      proposalId: approval.proposalId,
      sourceDocumentId: draftId,
      publicationId: approval.publicationId,
      switched: 1,
      held,
      truncated: false,
    });
  }

  await t.test(
    "a private copy in a folder whose grant to its author was removed stays",
    async () => {
      const leaf = await create(alice, workshop, "Leaf", "# Leaf\n\nDraft.\n");
      const own = await create(
        alice,
        aliceDocuments,
        "Own leaf",
        includes("Own leaf", leaf.id),
      );
      const lent = (
        await folder(bob, bobDocuments, "Lent", [
          { principal: person(alice), role: "contributor" },
        ])
      ).id;
      // A copy goes only into the copier's own Personal area, so it is made
      // there and then stored in Bob's folder as a fixture; then the grant
      // that let Alice read that folder is removed.
      const desk = (await folder(alice, aliceDocuments, "Desk", [])).id;
      const copy = await privateCopyIn(desk, leaf.id, "Lent copy");
      await storedIn(copy, lent);
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [lent, alice.objectId],
      );
      const ownBefore = await snapshot(own.id),
        copyBefore = await snapshot(copy);
      assert.ok(copyBefore.pins.some((p) => p[2] === leaf.id && p[4] === null));
      await onlyOwnSwitches(leaf.id, own, ownBefore, copy, copyBefore, 0);
    },
  );

  await t.test(
    "a private copy in a folder below a folder in the Trash stays",
    async () => {
      const stem = await create(alice, workshop, "Stem", "# Stem\n\nDraft.\n");
      const own = await create(
        alice,
        aliceDocuments,
        "Own stem",
        includes("Own stem", stem.id),
      );
      const box = (await folder(alice, aliceDocuments, "Box", [])).id;
      // Inner takes its access from the Box, so its reader walks into it.
      const inner = await storedFolder(alice, box, "Inner", "inherited");
      const copy = await privateCopyIn(box, stem.id, "Boxed copy");
      await storedIn(copy, inner);
      // Trashing through the service marks the folders and documents below
      // too; this fixture puts only the Box in the Trash, the state a reader
      // must still refuse (a folder chain with a trashed ancestor).
      await store.transaction(
        (tx) =>
          tx.folders.trash({
            rootId: box,
            ids: [box],
            actorId: alice.id,
            audit: { actorId: alice.id, action: "fixture", requestId: "r" },
          }),
        { policyMutation: true },
      );
      const flags = (
        await db.query(
          "SELECT (SELECT deleted_at IS NOT NULL FROM folders WHERE id=$1) AS box, (SELECT deleted_at IS NULL FROM folders WHERE id=$2) AS inner, (SELECT deleted_at IS NULL FROM documents WHERE id=$3) AS copy",
          [box, inner, copy],
        )
      ).rows[0];
      // Only the Box is the Trash entry: the folder and the copy below it
      // are rows as they were.
      assert.deepEqual(flags, { box: true, inner: true, copy: true });
      const ownBefore = await snapshot(own.id),
        copyBefore = await snapshot(copy);
      await onlyOwnSwitches(stem.id, own, ownBefore, copy, copyBefore, 0);
    },
  );

  await t.test(
    "a private copy in a folder Alice put in the Trash through the folder service stays",
    async () => {
      const twig = await create(alice, workshop, "Twig", "# Twig\n\nDraft.\n");
      const own = await create(
        alice,
        aliceDocuments,
        "Own twig",
        includes("Own twig", twig.id),
      );
      const bin = (await folder(alice, aliceDocuments, "Bin", [])).id;
      const inner = (
        await folders.create({
          actor: alice,
          input: {
            parentId: bin,
            name: "Bin inner",
            grants: [],
            accessMode: "inherited",
          },
          requestId: randomUUID(),
        })
      ).value.id;
      const copy = await privateCopyIn(bin, twig.id, "Binned copy");
      await storedIn(copy, inner);
      const copyBefore = await snapshot(copy);
      assert.ok(copyBefore.pins.some((p) => p[2] === twig.id && p[4] === null));
      const binRow = (
        await db.query("SELECT id,version FROM folders WHERE id=$1", [bin])
      ).rows[0];
      // The DELETE /api/v1/folders/{id} path: the folder, the folder below
      // and the copy inside all go to the Trash.
      assert.deepEqual(
        await folders.deleteFolder({
          actor: alice,
          folderId: bin,
          ifMatch: aggregateEtag({
            tenantId,
            kind: "folder",
            id: bin,
            version: binRow.version,
          }),
          requestId: randomUUID(),
        }),
        {},
      );
      const flags = (
        await db.query(
          "SELECT (SELECT deleted_at IS NOT NULL FROM folders WHERE id=$1) AS bin, (SELECT deleted_at IS NOT NULL FROM folders WHERE id=$2) AS inner, (SELECT deleted_at IS NOT NULL FROM documents WHERE id=$3) AS copy",
          [bin, inner, copy],
        )
      ).rows[0];
      assert.deepEqual(flags, { bin: true, inner: true, copy: true });
      const ownBefore = await snapshot(own.id);
      await onlyOwnSwitches(twig.id, own, ownBefore, copy, copyBefore, 0);
    },
  );

  await t.test(
    "the scan reads at most 200 referencing documents: 200 leave no record, 201 are recorded as truncated",
    async () => {
      // Bob's Personal documents, which Alice may only read: none of them
      // switches, so only the scan bound can make the approval record
      // anything. 200 include both drafts; one more includes only Wide.
      const narrow = await create(
        alice,
        workshop,
        "Narrow",
        "# Narrow\n\nDraft.\n",
      );
      const wide = await create(alice, workshop, "Wide", "# Wide\n\nDraft.\n");
      const readers = [];
      for (let i = 0; i < 200; i += 1)
        readers.push(
          (
            await create(
              bob,
              bobDocuments,
              `Reader ${i}`,
              `# Reader ${i}\n\n::include{ref=ws/${narrow.id}}\n\n::include{ref=ws/${wide.id}}\n`,
            )
          ).id,
        );
      readers.push(
        (
          await create(
            bob,
            bobDocuments,
            "Reader 200",
            includes("Reader 200", wide.id),
          )
        ).id,
      );
      const before = new Map();
      for (const id of readers) before.set(id, await snapshot(id));
      const narrowApproval = await approved(narrow.id);
      // Exactly the bound: every candidate was read, none was writable, so
      // nothing switched, nothing was held and nothing was cut off.
      assert.deepEqual(await switchAudit(narrowApproval.requestId), []);
      const wideApproval = await approved(wide.id);
      assert.deepEqual(await summaryOf(wideApproval), {
        proposalId: wideApproval.proposalId,
        sourceDocumentId: wide.id,
        publicationId: wideApproval.publicationId,
        switched: 0,
        held: 0,
        truncated: true,
      });
      for (const id of readers) await unchanged(id, before.get(id));
    },
  );

  await t.test(
    "a document in the Public area the author may write stays and is counted as held",
    async () => {
      const seed = await create(alice, workshop, "Seed", "# Seed\n\nDraft.\n");
      const own = await create(
        alice,
        aliceDocuments,
        "Own seed",
        includes("Own seed", seed.id),
      );
      // Alice co-owns an ordinary folder of the Public area: the one grant
      // above reader that counts there (DG-134).
      const team = await storedFolder(
        alice,
        publicAssets,
        "Team space",
        "restricted",
      );
      // Atlas makes no document straight in the Public area; one stored
      // there (an older original, a move by a fixture) is what is held.
      const inPublic = await create(
        alice,
        aliceDocuments,
        "Team notes",
        includes("Team notes", seed.id),
      );
      await storedIn(inPublic.id, team);
      const ownBefore = await snapshot(own.id),
        publicBefore = await snapshot(inPublic.id);
      assert.ok(
        publicBefore.pins.some((p) => p[2] === seed.id && p[4] === null),
      );
      await onlyOwnSwitches(
        seed.id,
        own,
        ownBefore,
        inPublic.id,
        publicBefore,
        1,
      );
    },
  );

  await t.test(
    "a document another transaction holds locked is left as it is, never waited for",
    async () => {
      const tile = await create(alice, workshop, "Tile", "# Tile\n\nDraft.\n");
      const free = await create(
        alice,
        aliceDocuments,
        "Free",
        includes("Free", tile.id),
      );
      const locked = await create(
        alice,
        aliceDocuments,
        "Locked",
        includes("Locked", tile.id),
      );
      const freeBefore = await snapshot(free.id),
        lockedBefore = await snapshot(locked.id);
      // Another transaction holds the row; it lets go after 3 s, so an
      // approval that waited for it would then switch the document.
      const other = new pg.Client({ connectionString: url.href });
      await other.connect();
      await other.query("BEGIN");
      await other.query("SELECT id FROM documents WHERE id=$1 FOR UPDATE", [
        locked.id,
      ]);
      let released;
      const letGo = new Promise((resolve) => {
        released = setTimeout(
          () => other.query("ROLLBACK").then(resolve, resolve),
          3000,
        );
      });
      let approval;
      try {
        approval = await approved(tile.id);
      } finally {
        clearTimeout(released);
        await Promise.race([letGo, other.query("ROLLBACK")]);
        await other.end();
      }
      await switchedOnce(free.id, freeBefore, {
        from: tile.id,
        to: approval.copyId,
        moved: [await docPin(approval)],
      });
      await unchanged(locked.id, lockedBefore);
      const summary = await summaryOf(approval);
      assert.equal(summary.switched, 1);
      assert.equal(summary.held, 1);
    },
  );

  await t.test(
    "under a small read budget the approval succeeds and switches at most 50 documents",
    async () => {
      const tight = createReviewServices({
        ...settings,
        loadEngine,
        // Enough for the approval itself, not for one that also read every
        // referencing document's content (the scan before the fix ran out
        // and the approval failed, capacity-exceeded).
        readBudget: { ...FACTS_READ_BUDGET, metadataBytes: 250000 },
      });
      const paragraph =
        "A long paragraph of the large section, repeated to make it heavy. ".repeat(
          20,
        );
      const big = await create(
        alice,
        workshop,
        "Big",
        `# Big\n\n${Array.from({ length: 80 }, () => paragraph).join("\n\n")}\n`,
      );
      assert.ok(
        Buffer.byteLength(await text((await row(big.id)).head_revision_id)) >
          100000,
      );
      const users = [];
      for (let i = 0; i < 55; i += 1)
        users.push(
          (
            await create(
              alice,
              aliceDocuments,
              `User ${i}`,
              includes(`User ${i}`, big.id),
            )
          ).id,
        );
      const approval = await approved(big.id, tight);
      assert.equal(typeof approval.result, "object");
      const summaries = [];
      for (const id of users)
        summaries.push(
          (await revision((await row(id)).head_revision_id)).summary,
        );
      assert.equal(summaries.filter((s) => s === SUMMARY).length, 50);
      assert.deepEqual(await summaryOf(approval), {
        proposalId: approval.proposalId,
        sourceDocumentId: big.id,
        publicationId: approval.publicationId,
        switched: 50,
        held: 0,
        truncated: true,
      });
    },
  );
});
