import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { storedHeadingIds } from "../../server/managed/content-services.mjs";
import { copyHeadingIds } from "../../server/managed/public-copies.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  assertStoredWithIds,
  headingIds,
} from "../tests/helpers/stored-heading-ids.mjs";

/**
 * The Markdown document kind on PostgreSQL (DG-136 step 3): create in
 * Personal/Diagrams, autosave, exact text compare of a long document,
 * private copy, a folder proposal into Public/Assets and its publication,
 * the placement refusals of Catalog folders, the size bound,
 * refused dependency selections, and invalid front matter kept private.
 * Every content service is given an engine loader that throws, so the suite
 * also proves no document path loads the dialect engine or the catalog.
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
const rejectsWith = async (promise, codes) => {
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `${error.name}:${error.code}`);
    return true;
  });
};
const noEngine = () => {
  throw new Error("a document must never load the content engine");
};

test("the Markdown document kind on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_doc_kind_${randomUUID().replaceAll("-", "")}`;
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
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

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
  const settings = { store, tenantId, clock: Date.now };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility({ loadEngine: noEngine }),
    catalogCompatibility: createCatalogCompatibility({ loadEngine: noEngine }),
  });
  const history = createHistoryServices({
    ...settings,
    administratorEvidence,
    contentServices: content,
  });
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
    loadEngine: noEngine,
  });
  const moves = createMoveServices({ ...settings, administratorEvidence });
  const review = createReviewServices({ ...settings, administratorEvidence });

  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  // DG-299: the Catalog is its own area beside Public.
  const catalogRoot = (
    await folders.ensureCatalogArea({ actor: erin, requestId: randomUUID() })
  ).value.id;
  const area = await personalFolders(folders, {
    actor: alice,
    requestId: randomUUID(),
  });
  const personal = Object.fromEntries(
    Object.entries(area.children).map(([slot, f]) => [slot, f.id]),
  );
  const row = async (id) =>
    (
      await db.query(
        "SELECT kind,folder_id,visibility,head_revision_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const revisionRow = async (id) =>
    (
      await db.query(
        "SELECT schema_version,valid,convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id=$1",
        [id],
      )
    ).rows[0];
  const count = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM proposals) AS proposals",
      )
    ).rows[0];
  const selection = (actor) => ({
    type: "user",
    tenantId,
    objectId: actor.objectId,
  });
  const createDoc = (actor, folderId, title, yaml, extra = {}) =>
    content.create({
      actor,
      input: {
        folderId,
        title,
        kind: "doc",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
        ...extra,
      },
      requestId: randomUUID(),
    });
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const saveDoc = async (actor, id, yaml, extra = {}) =>
    content.save({
      actor,
      documentId: id,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml,
        schemaVersion: "1",
        summary: "Autosave",
        ...extra,
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });

  const first = "---\r\ntitle: Runbook\r\ntags: [ops]\r\n---\r\n# Runbook\r\n";
  let doc;
  await t.test(
    "a document is created in Personal/Diagrams with its exact text and an id on its heading",
    async () => {
      doc = (
        await createDoc(alice, personal["personal-diagrams"], "Runbook", first)
      ).value;
      const stored = await row(doc.id);
      assert.equal(stored.kind, "doc");
      assert.equal(stored.folder_id, personal["personal-diagrams"]);
      assert.equal(stored.visibility, "shared");
      const rev = await revisionRow(doc.headRevisionId);
      assert.deepEqual(
        { ...rev, text: undefined },
        { schema_version: "1", valid: true, text: undefined },
      );
      // DG-317: the heading gains its comment id; every other byte (CRLF,
      // front matter) is the sent text.
      assert.match(rev.text, /^# Runbook \{#s-[a-z0-9]{3,8}\}\r$/m);
      assertStoredWithIds(rev.text, first);
      const read = await history.revision({
        actor: alice,
        documentId: doc.id,
        revisionId: doc.headRevisionId,
      });
      assert.equal(read.yaml, rev.text);
    },
  );

  const line = (i, tag) =>
    `${`Line ${String(i).padStart(5, "0")} ${tag} `.padEnd(94, "lorem ipsum ")}\n`;
  const lines = Array.from({ length: 20000 }, (_, i) => line(i, "a"));
  const long = lines.join("");
  lines[12345] = line(12345, "b");
  const longer = lines.join("");
  let revisions;
  await t.test(
    "autosave appends revisions and a long document compares as exact text",
    async () => {
      assert.ok(Buffer.byteLength(longer) > 1800000);
      await saveDoc(alice, doc.id, long);
      const second = (await row(doc.id)).head_revision_id;
      await saveDoc(alice, doc.id, longer);
      const third = (await row(doc.id)).head_revision_id;
      revisions = [doc.headRevisionId, second, third];
      assert.equal(new Set(revisions).size, 3);
      const started = performance.now();
      const compared = await history.compare({
        actor: alice,
        documentId: doc.id,
        baseRevisionId: revisions[1],
        targetRevisionId: revisions[2],
      });
      const elapsed = performance.now() - started;
      assert.equal(compared.semanticStatus, "unavailable");
      assert.deepEqual(compared.changes, [
        { kind: "metadata", path: "$", change: "changed" },
      ]);
      assert.ok(
        compared.exactYamlDiff.includes(`-${line(12345, "a").trimEnd()}`),
      );
      assert.ok(
        compared.exactYamlDiff.includes(`+${line(12345, "b").trimEnd()}`),
      );
      assert.ok(elapsed < 10000, `compare took ${elapsed} ms`);
      // Back to the short text before proposing.
      await saveDoc(alice, doc.id, first.replace("# Runbook", "# Runbook v2"));
    },
  );

  await t.test(
    "Catalog folders (and their sub-folders) refuse a document on create, move and proposal; any Personal folder takes one",
    async () => {
      const before = await count();
      // DG-297: Alice's folders named Components and Catalog are ordinary
      // Personal folders and take a document (before: refused as Personal
      // Components and Catalog). The Catalog keeps refusing (DG-298: Assets takes every kind; DG-299: the Catalog is its own area).
      for (const folderId of [
        personal["personal-components"],
        personal["personal-catalog"],
      ])
        assert.equal(
          (
            await row(
              (await createDoc(alice, folderId, "Accepted", "# x\n")).value.id,
            )
          ).folder_id,
          folderId,
        );
      for (const folderId of [catalogRoot])
        await rejectsWith(createDoc(erin, folderId, "Refused", "# x\n"), [
          "invalid-input",
        ]);
      // A sub-folder of a refusing fixed folder refuses too.
      const nested = (
        await folders.create({
          actor: erin,
          input: {
            parentId: catalogRoot,
            name: "Parts",
            accessMode: "inherited",
            owners: [selection(erin)],
            grants: [{ principal: selection(erin), role: "folder-owner" }],
          },
          requestId: randomUUID(),
        })
      ).value;
      await rejectsWith(createDoc(erin, nested.id, "Refused", "# x\n"), [
        "invalid-input",
      ]);
      // Moves: into Alice's Components the preview passes; Erin's document
      // and a folder holding one are refused under Public Catalog (Assets takes them).
      const accepted = await moves.preview({
        actor: alice,
        kind: "document",
        resourceId: doc.id,
        destinationFolderId: personal["personal-components"],
        requestId: randomUUID(),
      });
      assert.ok(accepted.id);
      const notes = (
        await folders.create({
          actor: erin,
          input: {
            parentId: pub["public-assets"],
            name: "Notes",
            accessMode: "inherited",
            owners: [selection(erin)],
            grants: [{ principal: selection(erin), role: "folder-owner" }],
          },
          requestId: randomUUID(),
        })
      ).value;
      const inner = (await createDoc(erin, notes.id, "Inner", "# Inner\n"))
        .value;
      await rejectsWith(
        moves.preview({
          actor: erin,
          kind: "document",
          resourceId: inner.id,
          destinationFolderId: catalogRoot,
          requestId: randomUUID(),
        }),
        ["invalid-input"],
      );
      // A folder whose subtree holds a document cannot move under Catalog.
      await rejectsWith(
        moves.preview({
          actor: erin,
          kind: "folder",
          resourceId: notes.id,
          destinationFolderId: catalogRoot,
          requestId: randomUUID(),
        }),
        ["invalid-input"],
      );
      assert.equal((await row(inner.id)).folder_id, notes.id);
      for (const targetFolderId of [catalogRoot])
        await rejectsWith(
          review.submit({
            actor: alice,
            input: {
              targetFolderId,
              submittedDocumentId: doc.id,
              submittedRevisionId: (await row(doc.id)).head_revision_id,
              expectedPublicationId: null,
              summary: "Refused.",
            },
            requestId: randomUUID(),
          }),
          ["invalid-input"],
        );
      const after = await count();
      assert.equal(after.proposals, before.proposals);
      // Alice's two accepted documents and Erin's Inner.
      assert.equal(after.revisions, before.revisions + 3);
      assert.equal(after.documents, before.documents + 3);
    },
  );

  await t.test(
    "the size bound, dependency selections and linked assets are refused",
    async () => {
      const before = await count();
      await rejectsWith(
        createDoc(
          alice,
          personal["personal-diagrams"],
          "Huge",
          "x".repeat(2000001),
        ),
        ["content-too-large"],
      );
      await rejectsWith(saveDoc(alice, doc.id, "é".repeat(1000001)), [
        "content-too-large",
      ]);
      const selection = {
        kind: "diagram",
        reference: "ws/runbook",
        source: {
          type: "revision",
          documentId: doc.id,
          revisionId: revisions[0],
        },
      };
      await rejectsWith(
        createDoc(alice, personal["personal-diagrams"], "Deps", "# x\n", {
          dependencySelections: [selection],
        }),
        ["invalid-input"],
      );
      await rejectsWith(
        saveDoc(alice, doc.id, "# x\n", { dependencySelections: [selection] }),
        ["invalid-input"],
      );
      await rejectsWith(
        saveDoc(alice, doc.id, "# x\n", {
          addedDependencySelections: [selection],
        }),
        ["invalid-input"],
      );
      await rejectsWith(
        saveDoc(alice, doc.id, "# x\n", { assetIds: [randomUUID()] }),
        ["invalid-input"],
      );
      assert.deepEqual(await count(), before);
    },
  );

  let publication;
  await t.test(
    "a folder proposal publishes the document into Public/Assets",
    async () => {
      const head = (await row(doc.id)).head_revision_id;
      const proposal = await review.submit({
        actor: alice,
        input: {
          targetFolderId: pub["public-assets"],
          submittedDocumentId: doc.id,
          submittedRevisionId: head,
          expectedPublicationId: null,
          summary: "Share the runbook.",
        },
        requestId: randomUUID(),
      });
      const reviewed = await reads.review({
        actor: erin,
        proposalId: proposal.id,
      });
      assert.equal(reviewed.comparison.semanticStatus, "unavailable");
      const current = await review.proposal({
        actor: erin,
        proposalId: proposal.id,
      });
      await review.approve({
        actor: erin,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: head,
          comment: "Approved.",
        },
        ifMatch: current.etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      const published = (
        await db.query(
          "SELECT id,document_id FROM publications WHERE proposal_id=$1",
          [proposal.id],
        )
      ).rows[0];
      assert.ok(published);
      const target = await row(published.document_id);
      assert.equal(target.kind, "doc");
      assert.equal(target.folder_id, pub["public-assets"]);
      publication = await reads.publication({
        actor: alice,
        publicationId: published.id,
      });
      assert.equal(publication.kind, "doc");
      const snapshot = await reads.publicationSnapshot({
        actor: alice,
        publicationId: published.id,
      });
      assertStoredWithIds(
        snapshot.snapshot.root.yaml,
        first.replace("# Runbook", "# Runbook v2"),
      );
      assert.deepEqual(snapshot.snapshot.components, []);
      assert.deepEqual(snapshot.snapshot.catalog, []);
    },
  );

  await t.test(
    "a private copy holds invalid front matter, which no approval publishes",
    async () => {
      // DG-297: Alice's former Components folder is an ordinary Personal
      // folder and takes a private copy of a document (before: refused).
      const intoComponents = await content.copy({
        actor: alice,
        input: {
          sourcePublicationId: publication.id,
          destinationFolderId: personal["personal-components"],
        },
        destinationFolderId: personal["personal-components"],
        requestId: randomUUID(),
      });
      const componentsCopy = await row(intoComponents.value.documentId);
      assert.equal(componentsCopy.folder_id, personal["personal-components"]);
      assert.equal(componentsCopy.kind, "doc");
      const copied = await content.copy({
        actor: alice,
        input: {
          sourcePublicationId: publication.id,
          destinationFolderId: personal["personal-diagrams"],
        },
        destinationFolderId: personal["personal-diagrams"],
        requestId: randomUUID(),
      });
      const copy = await row(copied.value.documentId);
      assert.equal(copy.kind, "doc");
      assert.equal(copy.visibility, "private");
      const invalid = "---\n- not\n- a mapping\n---\n# Draft\n";
      await saveDoc(alice, copied.value.documentId, invalid);
      const rev = await revisionRow(
        (await row(copied.value.documentId)).head_revision_id,
      );
      assert.equal(rev.valid, false);
      // DG-317: a private save stores the id too; the head's heading
      // ("# Runbook v2") is not this one, so the id is new.
      assertStoredWithIds(rev.text, invalid);
      const read = await history.revision({
        actor: alice,
        documentId: copied.value.documentId,
        revisionId: (await row(copied.value.documentId)).head_revision_id,
      });
      assert.equal(read.valid, false);
      assert.deepEqual(
        read.diagnostics.map((d) => d.code),
        ["wrong-type"],
      );
      // A shared document refuses the same text.
      await rejectsWith(saveDoc(alice, doc.id, invalid), [
        "invalid-content",
        "invalid-input",
      ]);
      // As for an invalid diagram, the proposal may be submitted but never
      // approved: publication.approve requires a valid revision.
      const publications = async () =>
        (await db.query("SELECT count(*)::int AS n FROM publications")).rows[0]
          .n;
      const before = await publications();
      const head = (await row(copied.value.documentId)).head_revision_id;
      const proposal = await review.submit({
        actor: alice,
        input: {
          targetDocumentId: publication.documentId,
          submittedDocumentId: copied.value.documentId,
          submittedRevisionId: head,
          expectedPublicationId: publication.id,
          summary: "Invalid.",
        },
        requestId: randomUUID(),
      });
      const current = await review.proposal({
        actor: erin,
        proposalId: proposal.id,
      });
      // DG-315: Markdown now merges line by line, but a proposal whose
      // Public document has not moved on has nothing to reconcile.
      await rejectsWith(
        review.reconcilePlan({
          actor: alice,
          proposalId: proposal.id,
          ifMatch: (
            await review.proposal({ actor: alice, proposalId: proposal.id })
          ).etag,
        }),
        ["conflict"],
      );
      // The policy's denial (no valid revision) reads as not-found.
      await rejectsWith(
        review.approve({
          actor: erin,
          proposalId: proposal.id,
          input: {
            expectedPublicationId: publication.id,
            submittedRevisionId: head,
            comment: "Approved.",
          },
          ifMatch: current.etag,
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
        ["not-found"],
      );
      assert.equal(await publications(), before);
    },
  );

  // DG-146: a research bundle (one document, its parts inside) on PostgreSQL.
  const bundlePart = (path, front) =>
    `::part{path="${path}"}\n---\n${front}title: T\ndescription: D\ntags: [a]\n---\nText.\n\n# Citations\n\n- x\n`;
  const bundle =
    "---\nkind: research\ntype: Research Topic\ntitle: Bundle\ndescription: One line\ntags: [okf]\nstatus: active\n---\n# Bundle\n\nText.\n" +
    bundlePart("notes/a", "type: Research Note\nstatus: draft\n") +
    bundlePart("outputs/b", "type: Research Output\nstatus: final\n") +
    bundlePart("sources/c", "type: Source Reference\nstatus: verified\n");
  const partError = bundle.replace(
    "type: Research Note",
    "type: Research Output",
  );
  const publishFolderProposal = async (
    documentId,
    summary,
    approver = review,
  ) => {
    const head = (await row(documentId)).head_revision_id;
    const proposal = await review.submit({
      actor: alice,
      input: {
        targetFolderId: pub["public-assets"],
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary,
      },
      requestId: randomUUID(),
    });
    const current = await review.proposal({
      actor: erin,
      proposalId: proposal.id,
    });
    await approver.approve({
      actor: erin,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: current.etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    const published = (
      await db.query(
        "SELECT id,document_id,revision_document_id,revision_id FROM publications WHERE proposal_id=$1",
        [proposal.id],
      )
    ).rows[0];
    assert.ok(published);
    // One publication of one revision holding the whole text, valid. DG-434:
    // a heading the submitted text has no id for gets the id the new Public
    // document's id derives (`copyHeadingIds`); a text whose headings all
    // have ids (every save since DG-317) is published byte for byte.
    const text = (await revisionRow(head)).text;
    assert.deepEqual(await revisionRow(published.revision_id), {
      schema_version: "1",
      valid: true,
      text: storedHeadingIds(
        "doc",
        text,
        undefined,
        copyHeadingIds(published.document_id),
      ).text,
    });
    return published;
  };

  let bundleDoc, bundlePublication;
  await t.test(
    "a valid research bundle is one revision, proposed and published as one",
    async () => {
      bundleDoc = (
        await createDoc(alice, personal["personal-diagrams"], "Bundle", bundle)
      ).value;
      const stored = await row(bundleDoc.id);
      assert.equal(stored.visibility, "shared");
      const rev = await revisionRow(stored.head_revision_id);
      assert.deepEqual(
        { ...rev, text: undefined },
        { schema_version: "1", valid: true, text: undefined },
      );
      // DG-317: the topic's heading and every part's heading gain an id.
      assertStoredWithIds(rev.text, bundle);
      assert.equal(headingIds(rev.text).length, 4);
      assert.equal(new Set(headingIds(rev.text)).size, 4);
      const revisions = await db.query(
        "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
        [bundleDoc.id],
      );
      assert.equal(revisions.rows[0].n, 1);
      bundlePublication = await publishFolderProposal(
        bundleDoc.id,
        "Share the bundle.",
      );
      const snapshot = await reads.publicationSnapshot({
        actor: alice,
        publicationId: bundlePublication.id,
      });
      assert.equal(snapshot.snapshot.root.yaml, rev.text);
    },
  );

  await t.test(
    "a shared save of a research bundle with a part error is refused",
    async () => {
      const before = await count();
      const head = (await row(bundleDoc.id)).head_revision_id;
      await rejectsWith(saveDoc(alice, bundleDoc.id, partError), [
        "invalid-content",
        "invalid-input",
      ]);
      assert.deepEqual(await count(), before);
      assert.equal((await row(bundleDoc.id)).head_revision_id, head);
    },
  );

  await t.test(
    "the same bundle as a private draft is stored with its diagnostics",
    async () => {
      const copied = await content.copy({
        actor: alice,
        input: {
          sourcePublicationId: bundlePublication.id,
          destinationFolderId: personal["personal-diagrams"],
        },
        destinationFolderId: personal["personal-diagrams"],
        requestId: randomUUID(),
      });
      const id = copied.value.documentId;
      assert.equal((await row(id)).visibility, "private");
      const copyText = (await revisionRow((await row(id)).head_revision_id))
        .text;
      // DG-317: a dry run of the save names the problem in the text it was sent, not in the
      // text with the ids the server adds. (A shared document's refusal carries only
      // dependency-stage diagnostics, `invalidContent`, and its dry run raises that refusal.)
      const dry = await content.save({
        dryRun: true,
        actor: alice,
        documentId: id,
        input: {
          expectedRevisionId: (await row(id)).head_revision_id,
          yaml: partError,
          schemaVersion: "1",
          summary: "Autosave",
        },
        ifMatch: await etagOf(id),
        requestId: randomUUID(),
      });
      assert.equal(dry.valid, false);
      const sentError = dry.diagnostics.find((d) => d.code === "not-in-enum");
      assert.ok(sentError?.range, JSON.stringify(dry.diagnostics));
      assert.equal(
        partError.slice(...sentError.range),
        "type: Research Output",
      );
      await saveDoc(alice, id, partError);
      const head = (await row(id)).head_revision_id;
      const rev = await revisionRow(head);
      assert.equal(rev.valid, false);
      // DG-317: the sent text lost the head's ids; the save gives each
      // heading back the id it had, in order.
      assertStoredWithIds(rev.text, partError);
      assert.deepEqual(headingIds(rev.text), headingIds(copyText));
      const stored = (
        await db.query("SELECT diagnostics FROM revisions WHERE id=$1", [head])
      ).rows[0].diagnostics;
      // Stored as the server returns diagnostics: scoped (no path, a generic message), the
      // range on the part's `type` line.
      assert.deepEqual(
        stored.map((d) => [
          d.stage,
          d.code,
          d.severity,
          Object.hasOwn(d, "path"),
        ]),
        [["dialect", "not-in-enum", "error", false]],
      );
      assert.equal(rev.text.slice(...stored[0].range), "type: Research Output");
      const read = await history.revision({
        actor: alice,
        documentId: id,
        revisionId: head,
      });
      assert.equal(read.valid, false);
      assert.deepEqual(read.diagnostics, stored);
    },
  );

  await t.test(
    "a copy of a publication with an id-less heading has every heading's id; the source revision stays as it was",
    async () => {
      // DG-317: every write path now stores ids, so an older, id-less publication is made here
      // by writing its revision's bytes directly (revisions are immutable: replica role).
      const older =
        "# Older runbook\n\nThe steps.\n\n## Rollback\n\nUndo them.\n";
      const source = (
        await createDoc(
          alice,
          personal["personal-diagrams"],
          "Older runbook",
          older,
        )
      ).value;
      const sourceHead = (await row(source.id)).head_revision_id;
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(
        "UPDATE revisions SET source_bytes=convert_to($1,'UTF8'),content_hash=$2 WHERE id=$3",
        [older, `sha256:${sha(older)}`, sourceHead],
      );
      await db.query("COMMIT");
      const published = await publishFolderProposal(
        source.id,
        "Share the older runbook.",
      );
      // DG-434: the approval gives each heading an id (the Public document's
      // id derives it, `publishFolderProposal`), every other byte as sent.
      const publishedText = (await revisionRow(published.revision_id)).text;
      assertStoredWithIds(
        publishedText,
        older,
        "the publication stores every heading with its id",
      );
      assert.equal(headingIds(publishedText).length, 2);
      // A publication made before DG-434 holds the id-less text: written here
      // directly, as the source's head above.
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(
        "UPDATE revisions SET source_bytes=convert_to($1,'UTF8'),content_hash=$2 WHERE id=$3",
        [older, `sha256:${sha(older)}`, published.revision_id],
      );
      await db.query("COMMIT");
      assert.equal(
        (await revisionRow(published.revision_id)).text,
        older,
        "the publication holds the id-less text",
      );
      const copied = await content.copy({
        actor: alice,
        input: {
          sourcePublicationId: published.id,
          destinationFolderId: personal["personal-diagrams"],
        },
        destinationFolderId: personal["personal-diagrams"],
        requestId: randomUUID(),
      });
      const copyHead = (await row(copied.value.documentId)).head_revision_id;
      assert.notEqual(copyHead, published.revision_id);
      assertStoredWithIds(
        (await revisionRow(copyHead)).text,
        older,
        "the copy stores every heading with its id",
      );
      assert.equal(
        (await revisionRow(published.revision_id)).text,
        older,
        "the source revision is unchanged",
      );
    },
  );

  await t.test(
    "DG-434: the database takes an approval into Public with heading ids inserted, and nothing else changed",
    async () => {
      // Migration 097: the created revision may differ from the submitted one
      // only by ` {#s-…}` runs at the end of lines. The service's own check
      // (`assertRewriteOnly`) runs before the write, so the bytes are changed
      // as the repository writes them, past it.
      const bind = (target, key) => {
        const value = target[key];
        return typeof value === "function" ? value.bind(target) : value;
      };
      const tampering = (change) =>
        createReviewServices({
          ...settings,
          administratorEvidence,
          store: new Proxy(store, {
            get(target, key) {
              if (key !== "transaction") return bind(target, key);
              return (fn, options) =>
                target.transaction(
                  (tx) =>
                    fn(
                      new Proxy(tx, {
                        get(t, k) {
                          if (k !== "documents") return bind(t, k);
                          return new Proxy(t.documents, {
                            get(d, m) {
                              if (m !== "createWithRevision") return bind(d, m);
                              return (input, ...rest) =>
                                d.createWithRevision(
                                  {
                                    ...input,
                                    revision: {
                                      ...input.revision,
                                      sourceBytes: new Uint8Array(
                                        Buffer.from(
                                          change(
                                            Buffer.from(
                                              input.revision.sourceBytes,
                                            ).toString("utf8"),
                                          ),
                                          "utf8",
                                        ),
                                      ),
                                    },
                                  },
                                  ...rest,
                                );
                            },
                          });
                        },
                      }),
                    ),
                  options,
                );
            },
          }),
        });
      const idless =
        "# Pager duty\n\nWho answers.\n\n## Handover\n\nAt nine.\n";
      const idlessDoc = async (title) => {
        const created = (
          await createDoc(alice, personal["personal-diagrams"], title, idless)
        ).value;
        const head = (await row(created.id)).head_revision_id;
        await db.query("BEGIN");
        await db.query("SET LOCAL session_replication_role = replica");
        await db.query(
          "UPDATE revisions SET source_bytes=convert_to($1,'UTF8'),content_hash=$2 WHERE id=$3",
          [idless, `sha256:${sha(idless)}`, head],
        );
        await db.query("COMMIT");
        return created.id;
      };
      const publications = async () =>
        (await db.query("SELECT count(*)::int AS n FROM publications")).rows[0]
          .n;
      // Ids inserted and one byte changed elsewhere, on a line without an id
      // or on a line with one; ids inserted and a line added: refused, and
      // nothing is published.
      const changes = [
        (text) => text.replace("At nine.", "At ten."),
        (text) => text.replace("# Pager duty {#", "# Pager duties {#"),
        (text) => `${text}\n`,
      ];
      for (const [n, change] of changes.entries()) {
        const id = await idlessDoc(`Pager duty ${n}`);
        const before = await publications();
        // Refused by migration 097's trigger, not by anything before it.
        await assert.rejects(
          publishFolderProposal(id, "Share pager duty.", tampering(change)),
          (error) => {
            assert.equal(error.code, "invalid-input");
            let cause = error.cause;
            while (
              cause &&
              !(
                cause.code === "23514" &&
                /exact approved publication required in transaction/.test(
                  cause.message ?? "",
                )
              )
            )
              cause = cause.cause;
            assert.ok(cause, "the database's approval check refused it");
            return true;
          },
        );
        assert.equal(await publications(), before);
      }
      // The control: through the same wrapper, untampered, the text is
      // published with its ids (`publishFolderProposal` compares them with
      // the derived ones).
      const published = await publishFolderProposal(
        await idlessDoc("Pager duty"),
        "Share pager duty.",
        tampering((text) => text),
      );
      assertStoredWithIds(
        (await revisionRow(published.revision_id)).text,
        idless,
      );
    },
  );

  await t.test(
    "DG-434: an update approved from the Personal original stores the ids the Public document's id derives, also with a part published along",
    async () => {
      // An update from the Personal original of a Public copy is appended
      // to the Public document (`appendSwitched`); a legacy head without
      // ids (written directly, as above) gets the derived ids there.
      const original = (
        await createDoc(
          alice,
          personal["personal-diagrams"],
          "Escalation",
          "# Escalation\n\nCall the lead.\n",
        )
      ).value;
      const publicId = (
        await publishFolderProposal(original.id, "Share escalation.")
      ).document_id;
      const publishedAs = async (id) =>
        (await db.query("SELECT published_as FROM documents WHERE id=$1", [id]))
          .rows[0].published_as;
      assert.equal(await publishedAs(original.id), publicId);
      const latestPublication = async () =>
        (
          await db.query(
            "SELECT id FROM publications WHERE document_id=$1 ORDER BY number DESC LIMIT 1",
            [publicId],
          )
        ).rows[0].id;
      const approveUpdate = async (text) => {
        // A save inherits its head's review base; after an approved update
        // that base is out of date, so each update names the latest one.
        await saveDoc(alice, original.id, text, {
          reviewBasePublicationId: await latestPublication(),
        });
        const head = (await row(original.id)).head_revision_id;
        await db.query("BEGIN");
        await db.query("SET LOCAL session_replication_role = replica");
        await db.query(
          "UPDATE revisions SET source_bytes=convert_to($1,'UTF8'),content_hash=$2 WHERE id=$3",
          [text, `sha256:${sha(text)}`, head],
        );
        await db.query("COMMIT");
        assert.equal((await revisionRow(head)).text, text);
        const expectedPublicationId = await latestPublication();
        const proposal = await review.submit({
          actor: alice,
          input: {
            targetDocumentId: publicId,
            submittedDocumentId: original.id,
            submittedRevisionId: head,
            expectedPublicationId,
            summary: "Update escalation.",
          },
          requestId: randomUUID(),
        });
        const current = await review.proposal({
          actor: erin,
          proposalId: proposal.id,
        });
        await review.approve({
          actor: erin,
          proposalId: proposal.id,
          input: {
            expectedPublicationId,
            submittedRevisionId: head,
            comment: "Approved.",
          },
          ifMatch: current.etag,
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        });
        return (await revisionRow((await row(publicId)).head_revision_id)).text;
      };
      const derived = (text) =>
        storedHeadingIds("doc", text, undefined, copyHeadingIds(publicId)).text;
      // No part: the Public head is the submitted text with derived ids.
      const plain =
        "# Escalation\n\nCall the lead.\n\n## After hours\n\nPage the on-call.\n";
      const head = await approveUpdate(plain);
      assert.equal(head, derived(plain));
      assertStoredWithIds(head, plain);
      // A part (an unpublished Personal document it includes) is published
      // along, so the text names the part's Public copy (`publicRevision`)
      // and gets its ids after that. DG-437: migration 098's acceptance on
      // an update, both at once (the submitted head has no heading ids and
      // names the part's source; the stored bytes, checked below, have the
      // ids and name the copy).
      const part = (
        await createDoc(
          alice,
          personal["personal-diagrams"],
          "Escalation contacts",
          "# Contacts {#s-one}\n\nThe list.\n",
        )
      ).value;
      const withPart = `${plain}\n::include{ref=ws/${part.id} section=s-one}\n`;
      const partHead = await approveUpdate(withPart);
      const partCopy = await publishedAs(part.id);
      assert.ok(partCopy, "the part was published along");
      assert.notEqual(partCopy, part.id);
      assert.equal(
        partHead,
        derived(withPart.replace(`ws/${part.id}`, `ws/${partCopy}`)),
      );
      // The unchanged headings keep the ids the first update gave them.
      assert.deepEqual(headingIds(partHead), headingIds(head));
    },
  );

  // DG-437 (migration 098): an update approved into a Public document
  // stores the approved bytes, with only the plan's `ws/` ids rewritten and
  // heading ids inserted. The service's own check (`checkedUpdate`) runs
  // before the write, so the bytes are changed as the repository appends
  // them to `documentId`, past it.
  const bindTo = (target, key) => {
    const value = target[key];
    return typeof value === "function" ? value.bind(target) : value;
  };
  const appending = (documentId, change) =>
    createReviewServices({
      ...settings,
      administratorEvidence,
      store: new Proxy(store, {
        get(target, key) {
          if (key !== "transaction") return bindTo(target, key);
          return (fn, options) =>
            target.transaction(
              (tx) =>
                fn(
                  new Proxy(tx, {
                    get(t, k) {
                      if (k !== "documents") return bindTo(t, k);
                      return new Proxy(t.documents, {
                        get(d, m) {
                          if (m !== "append") return bindTo(d, m);
                          return (input, ...rest) =>
                            d.append(
                              input.documentId !== documentId
                                ? input
                                : {
                                    ...input,
                                    revision: {
                                      ...input.revision,
                                      sourceBytes: new Uint8Array(
                                        Buffer.from(
                                          change(
                                            Buffer.from(
                                              input.revision.sourceBytes,
                                            ).toString("utf8"),
                                          ),
                                          "utf8",
                                        ),
                                      ),
                                    },
                                  },
                              ...rest,
                            );
                        },
                      });
                    },
                  }),
                ),
              options,
            );
        },
      }),
    });
  const refusedByUpdateCheck = (error) => {
    assert.equal(error.code, "invalid-input");
    let cause = error.cause;
    while (
      cause &&
      !(
        cause.code === "23514" &&
        /exact approved publication required in transaction/.test(
          cause.message ?? "",
        )
      )
    )
      cause = cause.cause;
    assert.ok(cause, "the database's approval check refused it");
    return true;
  };
  const updateChanges = [
    (text) => text.replace("Who is on.", "Who is off."),
    (text) => text.replace("# Rota {#", "# Rotas {#"),
    (text) => `${text}\n`,
  ];
  const publicState = async (id) =>
    (
      await db.query(
        "SELECT d.head_revision_id,d.publication_id,(SELECT count(*)::int FROM publications p WHERE p.document_id=d.id) AS publications FROM documents d WHERE d.id=$1",
        [id],
      )
    ).rows[0];
  const publishedAsOf = async (id) =>
    (await db.query("SELECT published_as FROM documents WHERE id=$1", [id]))
      .rows[0].published_as;
  const latestPublicationOf = async (id) =>
    (
      await db.query(
        "SELECT id FROM publications WHERE document_id=$1 ORDER BY number DESC LIMIT 1",
        [id],
      )
    ).rows[0].id;
  const submitUpdate = async (originalId, publicId) => {
    const head = (await row(originalId)).head_revision_id,
      expectedPublicationId = await latestPublicationOf(publicId);
    const proposal = await review.submit({
      actor: alice,
      input: {
        targetDocumentId: publicId,
        submittedDocumentId: originalId,
        submittedRevisionId: head,
        expectedPublicationId,
        summary: "Update the rota.",
      },
      requestId: randomUUID(),
    });
    return { id: proposal.id, head, expectedPublicationId };
  };
  const approveWith = async (approver, proposalId, input) =>
    approver.approve({
      actor: erin,
      proposalId,
      input: { ...input, comment: "Approved." },
      ifMatch: (await approver.proposal({ actor: erin, proposalId })).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  const rota = (line) =>
    `# Rota {#s-rota}\n\nWho is on.\n\n## Handover {#s-hand}\n\n${line}\n`;

  await t.test(
    "DG-437: the database takes an update approved from the Personal original only as the submitted bytes with heading ids inserted",
    async () => {
      // The switched append (`appendSwitched`): the Personal original's
      // head, appended to its Public copy.
      const original = (
        await createDoc(
          alice,
          personal["personal-diagrams"],
          "Rota",
          rota("At eight."),
        )
      ).value;
      const publicId = (await publishFolderProposal(original.id, "Share rota."))
        .document_id;
      assert.equal(await publishedAsOf(original.id), publicId);
      // A save inherits its head's review base; the update names the latest
      // publication explicitly.
      await saveDoc(alice, original.id, rota("At nine."), {
        reviewBasePublicationId: await latestPublicationOf(publicId),
      });
      const update = await submitUpdate(original.id, publicId);
      const input = {
        expectedPublicationId: update.expectedPublicationId,
        submittedRevisionId: update.head,
      };
      const before = await publicState(publicId);
      for (const change of updateChanges) {
        // Refused by migration 098's check, not by anything before it.
        await assert.rejects(
          approveWith(appending(publicId, change), update.id, input),
          refusedByUpdateCheck,
        );
        assert.deepEqual(await publicState(publicId), before);
      }
      // The control: through the same wrapper, untampered, the approval
      // appends the submitted bytes (every heading has its id already).
      await approveWith(
        appending(publicId, (text) => text),
        update.id,
        input,
      );
      const after = await publicState(publicId);
      assert.equal(after.publications, before.publications + 1);
      assert.notEqual(after.head_revision_id, before.head_revision_id);
      assert.equal(
        (await revisionRow(after.head_revision_id)).text,
        (await revisionRow(update.head)).text,
      );
    },
  );

  await t.test(
    "DG-437: the database takes a part updated along on top of a newer publication only as its head's bytes",
    async () => {
      // The on-top append (`updatedAlong`): a document approved into Public
      // includes a Personal part already published there, whose head is
      // based on an older publication of the part's Public document than
      // its current one, which the part itself delivered.
      const part = (
        await createDoc(
          alice,
          personal["personal-diagrams"],
          "Rota part",
          rota("At eight."),
        )
      ).value;
      const partCopy = (await publishFolderProposal(part.id, "Share the part."))
        .document_id;
      const first = await latestPublicationOf(partCopy);
      await saveDoc(alice, part.id, rota("At nine."), {
        reviewBasePublicationId: first,
      });
      const update = await submitUpdate(part.id, partCopy);
      await approveWith(review, update.id, {
        expectedPublicationId: update.expectedPublicationId,
        submittedRevisionId: update.head,
      });
      const second = await latestPublicationOf(partCopy);
      assert.notEqual(second, first);
      // The next save inherits the first publication as its review base.
      await saveDoc(alice, part.id, rota("At half past nine."));
      const partHead = (await row(part.id)).head_revision_id;
      assert.equal(
        (
          await db.query(
            "SELECT review_base_publication_id FROM revisions WHERE id=$1",
            [partHead],
          )
        ).rows[0].review_base_publication_id,
        first,
        "the part's head is based on the older publication",
      );
      const including = (
        await createDoc(
          alice,
          personal["personal-diagrams"],
          "Rota overview",
          `# Rota overview {#s-over}\n\n::include{ref=ws/${part.id} section=s-hand}\n`,
        )
      ).value;
      const head = (await row(including.id)).head_revision_id;
      const proposal = await review.submit({
        actor: alice,
        input: {
          targetFolderId: pub["public-assets"],
          submittedDocumentId: including.id,
          submittedRevisionId: head,
          expectedPublicationId: null,
          summary: "Share the overview.",
        },
        requestId: randomUUID(),
      });
      const input = { expectedPublicationId: null, submittedRevisionId: head };
      const before = await publicState(partCopy);
      for (const change of updateChanges) {
        await assert.rejects(
          approveWith(appending(partCopy, change), proposal.id, input),
          refusedByUpdateCheck,
        );
        assert.deepEqual(await publicState(partCopy), before);
        assert.equal(await publishedAsOf(including.id), null);
      }
      // The control: untampered, the part's head is appended on top of the
      // second publication and published, and the overview names the copy.
      await approveWith(
        appending(partCopy, (text) => text),
        proposal.id,
        input,
      );
      const after = await publicState(partCopy);
      assert.equal(after.publications, before.publications + 1);
      assert.equal(
        (await revisionRow(after.head_revision_id)).text,
        (await revisionRow(partHead)).text,
      );
      const overview = await publishedAsOf(including.id);
      assert.ok(overview, "the overview was published");
      assert.match(
        (await revisionRow((await row(overview)).head_revision_id)).text,
        new RegExp(`ws/${partCopy} section=s-hand`),
      );
    },
  );

  await t.test(
    "DG-437: an update approved from the Personal original whose part rewrite changes another byte is refused before anything is written",
    async () => {
      // The service's own check (`checkedUpdate`) on the switched append:
      // a content engine whose forward rewrite (source to Public copy, as
      // `publicRevision` asks) also changes one other byte makes the
      // approval an internal failure (`unavailable`) before the append, so
      // the database is never asked.
      const engine = await import("../../.managed/content-engine.mjs");
      let faulted = 0;
      const faulty = createReviewServices({
        ...settings,
        administratorEvidence,
        loadEngine: async () => ({
          ...engine,
          rewriteWsRefs(text, map) {
            const out = engine.rewriteWsRefs(text, map);
            const forward = Object.entries(map).every(
              ([from, to]) => from.toLowerCase() !== to.toLowerCase(),
            );
            if (!forward || !out.count || !/\n[^\n]*\./.test(out.text))
              return out;
            faulted++;
            return { ...out, text: out.text.replace(/(\n[^\n]*)\./, "$1;") };
          },
        }),
      });
      const part = (
        await createDoc(
          alice,
          personal["personal-diagrams"],
          "Faulty rota part",
          "# Contacts {#s-one}\n\nThe list.\n",
        )
      ).value;
      const withPart = (line) =>
        `${rota(line)}\n::include{ref=ws/${part.id} section=s-one}\n`;
      // Published first without the part; the update includes it, so the
      // part is published along and its reference rewritten (`publicRevision`).
      const original = (
        await createDoc(
          alice,
          personal["personal-diagrams"],
          "Faulty rota",
          rota("At eight."),
        )
      ).value;
      const publicId = (
        await publishFolderProposal(original.id, "Share the faulty rota.")
      ).document_id;
      await saveDoc(alice, original.id, withPart("At nine."), {
        reviewBasePublicationId: await latestPublicationOf(publicId),
      });
      const update = await submitUpdate(original.id, publicId);
      const input = {
        expectedPublicationId: update.expectedPublicationId,
        submittedRevisionId: update.head,
      };
      const before = await publicState(publicId);
      await assert.rejects(approveWith(faulty, update.id, input), (error) => {
        assert.equal(error.code, "unavailable");
        return true;
      });
      assert.ok(faulted > 0, "the faulty rewrite ran");
      assert.deepEqual(await publicState(publicId), before);
      // The control: the composed engine publishes the update, the part
      // named by its Public copy and nothing else changed.
      await approveWith(review, update.id, input);
      const after = await publicState(publicId);
      assert.equal(after.publications, before.publications + 1);
      const partCopy = await publishedAsOf(part.id);
      assert.ok(partCopy, "the part was published along");
      assert.equal(
        (await revisionRow(after.head_revision_id)).text,
        withPart("At nine.").replace(`ws/${part.id}`, `ws/${partCopy}`),
      );
    },
  );

  await t.test(
    "a topic status outside the choices saves as shared and publishes",
    async () => {
      const outside = bundle.replace("status: active", "status: draft");
      const created = (
        await createDoc(
          alice,
          personal["personal-diagrams"],
          "Outside",
          outside,
        )
      ).value;
      const stored = await row(created.id);
      assert.equal(stored.visibility, "shared");
      const rev = await revisionRow(stored.head_revision_id);
      assert.equal(rev.valid, true);
      assertStoredWithIds(rev.text, outside);
      const read = await history.revision({
        actor: alice,
        documentId: created.id,
        revisionId: stored.head_revision_id,
      });
      assert.deepEqual(
        read.diagnostics.map((d) => [d.code, d.severity]),
        [["not-in-enum", "warning"]],
      );
      // A kind diagnostic, over the topic's front matter.
      assert.equal(read.diagnostics[0].range[0], 0);
      // A later shared save keeps the warning and stays valid.
      const again = outside.replace("Text.\n", "More text.\n");
      await saveDoc(alice, created.id, again);
      const againRev = await revisionRow(
        (await row(created.id)).head_revision_id,
      );
      assert.equal(againRev.valid, true);
      // DG-317: the save without ids keeps the ids the head gave each heading.
      assertStoredWithIds(againRev.text, again);
      assert.deepEqual(headingIds(againRev.text), headingIds(rev.text));
      await publishFolderProposal(created.id, "Share the outside status.");
    },
  );
});
