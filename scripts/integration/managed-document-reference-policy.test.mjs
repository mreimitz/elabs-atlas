import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import {
  createFactsLoader,
  createGroupAdministratorEvidence,
  normalizeFactsConfig,
} from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * A document's pins are followed references, not closure (DG-137 D4, D9,
 * D11). Reading a document revision, its history, a comparison, its
 * publication and the publication's snapshot never reads, authorizes or
 * renders its parts; a co-author who cannot read a part keeps its pin;
 * approval pins a part's publication the approver may read in place of its
 * draft (DG-315), refuses a pin it cannot resolve so (409 conflict, the
 * part named only for an approver who may read it) and otherwise seals the
 * submitted pins unchanged, without an audience proof for the parts; copy,
 * trash, restore and move of a document with pins work.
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
  let caught;
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `${error.name}:${error.code}`);
    caught = error;
    return true;
  });
  return caught;
};
/** A read must not load the content engine for a document or its parts. */
const noEngine = () => {
  throw new Error("a document must never load the content engine");
};
/**
 * The secrets of `value` other than the document's own text: which of
 * `secrets` appear anywhere in it once every string equal to `text` is gone.
 */
const leaked = (value, text, secrets) => {
  const json = JSON.stringify(value, (_, v) => (v === text ? undefined : v));
  return secrets.filter((secret) => json.includes(secret));
};

test("a document's pins are followed references on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_doc_ref_policy_${randomUUID().replaceAll("-", "")}`;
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
    bob = await employee("Bob"),
    carol = await employee("Carol"),
    dave = await employee("Dave"),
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
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const review = createReviewServices({ ...settings, administratorEvidence });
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
  const deletion = createDeletionServices(settings);

  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  const alicePersonal = Object.fromEntries(
    Object.entries(
      (await personalFolders(folders, { actor: alice, requestId: "p" }))
        .children,
    ).map(([slot, f]) => [slot, f.id]),
  );
  /** A top-level restricted folder Alice owns, with further grants. */
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          // A co-owner is a recorded owner as well as an owner grant.
          ownerIds: [
            alice.id,
            ...people
              .filter(([, role]) => role === "folder-owner")
              .map(([actor]) => actor.id),
          ],
          accessMode: "restricted",
          audit: { actorId: alice.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [[alice, "folder-owner"], ...people])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  // Team: where the documents live (Bob co-authors and reads drafts, Carol
  // reads publications only). Secret:
  // parts nobody but Alice and Dave reads. Open: drafts Erin may read.
  // Archive: where a document moves, newly readable by Dave.
  const team = await folder("Team", [
      [bob, "contributor"],
      [carol, "reader"],
    ]),
    secret = await folder("Secret", [[dave, "folder-owner"]]),
    open = await folder("Open", [
      [erin, "contributor"],
      [dave, "folder-owner"],
    ]),
    archive = await folder("Archive", [[dave, "reader"]]);

  const row = async (id) =>
    (
      await db.query(
        "SELECT kind,folder_id,visibility,head_revision_id,publication_id,version,deleted_at FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const pinsOf = async (revisionId) =>
    (
      await db.query(
        "SELECT reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning,source_publication_id,source_target_document_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const sealedPinsOf = async (publicationId) =>
    (
      await db.query(
        "SELECT reference,kind,document_id,revision_id AS dependency_revision_id,content_hash,hash_meaning,source_publication_id,source_target_document_id FROM publication_dependencies WHERE publication_id=$1 ORDER BY reference",
        [publicationId],
      )
    ).rows;
  const publicationOf = async (proposalId) =>
    (
      await db.query(
        "SELECT id,document_id,revision_document_id,revision_id FROM publications WHERE proposal_id=$1",
        [proposalId],
      )
    ).rows[0];
  const create = async (actor, folderId, title, kind, yaml) =>
    (
      await content.create({
        actor,
        input: {
          folderId,
          title,
          kind,
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const save = async (actor, id, yaml) =>
    content.save({
      actor,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml,
        schemaVersion: "1",
        summary: "Save",
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  /**
   * A proposal of `documentId`'s head: a folder proposal into the folder
   * `target`, or (`target` null) a proposal into the document itself.
   */
  async function submit(actor, documentId, target) {
    const head = (await row(documentId)).head_revision_id;
    const proposal = await review.submit({
      actor,
      input: {
        ...(target === null
          ? { targetDocumentId: documentId }
          : { targetFolderId: target }),
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    return { id: proposal.id, head };
  }
  const approve = async (approver, proposal) =>
    review.approve({
      actor: approver,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: proposal.head,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: approver, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  async function publish(documentId, targetFolderId, approver) {
    const proposal = await submit(alice, documentId, targetFolderId);
    await approve(approver, proposal);
    return publicationOf(proposal.id);
  }
  const diagramText = (title) =>
    `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n`;
  const part = (id) => `::diagram{ref=ws/${id}}`;

  // Parts: Alice's draft in Secret (no reader but Alice and Dave), her draft
  // in Open (Erin reads it), and a diagram in Secret that Dave published.
  const hidden = await create(
    alice,
    secret.id,
    "Classified Topology",
    "diagram",
    diagramText("Classified Topology"),
  );
  const visible = await create(
    alice,
    open.id,
    "Visible Topology",
    "diagram",
    diagramText("Visible Topology"),
  );
  const sealedSource = await create(
    alice,
    secret.id,
    "Sealed Topology",
    "diagram",
    diagramText("Sealed Topology"),
  );
  // Published in place, in Secret: Dave co-owns it and approves.
  const sealed = await publish(sealedSource.id, null, dave);
  assert.ok(sealed, "the part is published in Secret");
  const hiddenSecrets = [
    "Classified Topology",
    secret.id,
    hidden.headRevisionId,
  ];
  const sealedSecrets = [
    "Sealed Topology",
    secret.id,
    sealed.id,
    sealed.revision_id,
    sealedSource.id,
  ];

  // A document in Team pinning the unreadable draft.
  // DG-317: as stored, with its heading's comment id.
  const restrictedText = `# Runbook {#runbook}\n\n${part(hidden.id)}\n`;
  const restricted = await create(
    alice,
    team.id,
    "Runbook",
    "doc",
    restrictedText,
  );
  const firstPins = await pinsOf(restricted.headRevisionId);
  assert.equal(firstPins.length, 1);
  assert.equal(firstPins[0].document_id, hidden.id);
  assert.equal(firstPins[0].source_publication_id, null);

  let coAuthoredText;
  await t.test(
    "a co-author who cannot read a part saves the document and keeps its pin",
    async () => {
      coAuthoredText = `${restrictedText}\nBob's note.\n`;
      await save(bob, restricted.id, coAuthoredText);
      const head = (await row(restricted.id)).head_revision_id;
      assert.notEqual(head, restricted.headRevisionId);
      assert.deepEqual(await pinsOf(head), firstPins);
    },
  );

  await t.test(
    "a co-author who cannot read a part reads the revision, its history and a comparison",
    async () => {
      const head = (await row(restricted.id)).head_revision_id;
      const read = await history.revision({
        actor: bob,
        documentId: restricted.id,
        revisionId: head,
      });
      assert.equal(read.yaml, coAuthoredText);
      assert.deepEqual(leaked(read, coAuthoredText, hiddenSecrets), []);
      const listed = await history.scan({
        actor: bob,
        documentId: restricted.id,
      });
      assert.deepEqual(leaked(listed, null, hiddenSecrets), []);
      const compared = await history.compare({
        actor: bob,
        documentId: restricted.id,
        baseRevisionId: restricted.headRevisionId,
        targetRevisionId: head,
      });
      assert.ok(compared.exactYamlDiff.includes("+Bob's note."));
      assert.deepEqual(leaked(compared, null, hiddenSecrets), []);
      const snapshot = await reads.revisionSnapshot({
        actor: bob,
        documentId: restricted.id,
        revisionId: head,
      });
      assert.deepEqual((snapshot.snapshot ?? snapshot).components, []);
      assert.deepEqual(leaked(snapshot, coAuthoredText, hiddenSecrets), []);
    },
  );

  // The proposal Erin cannot approve and cannot read the part of, and its text.
  let unnamedProposal, unnamedText;
  await t.test(
    "approval is 409 conflict while a part is a draft, named only for an approver who may read it",
    async () => {
      // Only the author of the head proposes it: Alice saves after Bob.
      unnamedText = `${coAuthoredText}\nAlice's note.\n`;
      await save(alice, restricted.id, unnamedText);
      const unnamed = await submit(alice, restricted.id, pub["public-assets"]);
      unnamedProposal = unnamed;
      const refusedUnnamed = await rejectsWith(approve(erin, unnamed), [
        "dependency-unpublished",
      ]);
      const plain = publicError(writeError(refusedUnnamed));
      assert.equal(plain.status, 409);
      assert.equal(plain.code, "conflict");
      assert.equal(plain.message, "Request conflicts with current state.");
      assert.equal(await publicationOf(unnamed.id), undefined);

      const named = await create(
        alice,
        team.id,
        "Guide",
        "doc",
        `# Guide\n\n${part(visible.id)}\n`,
      );
      const proposal = await submit(alice, named.id, pub["public-assets"]);
      const refused = await rejectsWith(approve(erin, proposal), [
        "dependency-unpublished",
      ]);
      const answer = publicError(writeError(refused));
      assert.equal(answer.status, 409);
      assert.equal(answer.code, "conflict");
      assert.match(answer.message, new RegExp(`ws/${visible.id}`));
      assert.match(answer.message, /you may not publish it/);

      // DG-315 (owner decision 2026-11-05): once the part is published (in
      // place, in Open, approved by its co-owner Dave), the same proposal
      // is approved with no new save: the publication pins the part's
      // publication instead of the saved draft.
      const visiblePublication = await publish(visible.id, null, dave);
      const draftPins = await pinsOf((await row(named.id)).head_revision_id);
      assert.equal(draftPins[0].source_publication_id, null);
      await approve(erin, proposal);
      const published = await publicationOf(proposal.id);
      assert.ok(published);
      const pins = await pinsOf(published.revision_id);
      assert.equal(pins.length, 1);
      assert.equal(pins[0].source_publication_id, visiblePublication.id);
      assert.deepEqual(await sealedPinsOf(published.id), pins);
      // The author's own document keeps the pin it saved.
      assert.deepEqual(
        await pinsOf((await row(named.id)).head_revision_id),
        draftPins,
      );
    },
  );

  await t.test(
    "an infrastructure error reading a pinned draft fails the approval instead of answering dependency-unpublished",
    async () => {
      const pinned = await create(
        alice,
        open.id,
        "Budget Topology",
        "diagram",
        diagramText("Budget Topology"),
      );
      const guide = await create(
        alice,
        team.id,
        "Budget Guide",
        "doc",
        `# Budget Guide\n\n${part(pinned.id)}\n`,
      );
      const proposal = await submit(alice, guide.id, pub["public-assets"]);
      // The ordinary service names the draft (Erin may read it).
      await rejectsWith(approve(erin, proposal), ["dependency-unpublished"]);
      // A facts loader whose load of the pinned draft's revision runs out of read budget.
      const real = createFactsLoader(normalizeFactsConfig({ tenantId }));
      const failing = createReviewServices({
        ...settings,
        administratorEvidence,
        factsLoader: {
          load(tx, request) {
            if (
              request.action === "history.read" &&
              request.resource.id === pinned.id
            )
              throw new StoreError("read-budget-exceeded");
            return real.load(tx, request);
          },
        },
      });
      const error = await rejectsWith(
        failing.approve({
          actor: erin,
          proposalId: proposal.id,
          input: {
            expectedPublicationId: null,
            submittedRevisionId: proposal.head,
            comment: "Approved.",
          },
          ifMatch: (
            await failing.proposal({ actor: erin, proposalId: proposal.id })
          ).etag,
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
        ["read-budget-exceeded"],
      );
      assert.equal(error.reference, undefined);
      assert.equal(await publicationOf(proposal.id), undefined);
    },
  );

  let sealedDocument, sealedPublication;
  // DG-317: as stored, with its heading's comment id.
  const sealedText = `# Overview {#overview}\n\n${part(sealed.document_id)}\n`;
  await t.test(
    "approval seals a part the approver cannot read, with no audience proof",
    async () => {
      sealedDocument = await create(
        alice,
        team.id,
        "Overview",
        "doc",
        sealedText,
      );
      const pins = await pinsOf(sealedDocument.headRevisionId);
      assert.equal(pins.length, 1);
      assert.equal(pins[0].source_publication_id, sealed.id);
      assert.equal(pins[0].source_target_document_id, sealed.document_id);
      const proposal = await submit(
        alice,
        sealedDocument.id,
        pub["public-assets"],
      );
      await approve(erin, proposal);
      sealedPublication = await publicationOf(proposal.id);
      assert.ok(sealedPublication);
      assert.deepEqual(await sealedPinsOf(sealedPublication.id), pins);
    },
  );

  await t.test(
    "a reader who cannot read a part reads the publication and its snapshot",
    async () => {
      for (const reader of [carol, erin, bob]) {
        const publication = await reads.publication({
          actor: reader,
          publicationId: sealedPublication.id,
        });
        assert.equal(publication.kind, "doc");
        assert.deepEqual(leaked(publication, sealedText, sealedSecrets), []);
        assert.deepEqual(
          leaked(publication, sealedText, [sealed.document_id]),
          [],
        );
        const snapshot = await reads.publicationSnapshot({
          actor: reader,
          publicationId: sealedPublication.id,
        });
        assert.equal(snapshot.snapshot.root.yaml, sealedText);
        assert.deepEqual(snapshot.snapshot.components, []);
        assert.deepEqual(snapshot.snapshot.catalog, []);
        assert.deepEqual(leaked(snapshot, sealedText, sealedSecrets), []);
      }
    },
  );

  await t.test(
    "each reader who cannot read a part gets 404 reading it directly",
    async () => {
      // The negative control of the reads above: they never needed the part.
      for (const reader of [bob, erin])
        await rejectsWith(
          history.revision({
            actor: reader,
            documentId: hidden.id,
            revisionId: hidden.headRevisionId,
          }),
          ["not-found"],
        );
      for (const reader of [carol, erin, bob]) {
        await rejectsWith(
          history.revision({
            actor: reader,
            documentId: sealed.revision_document_id,
            revisionId: sealed.revision_id,
          }),
          ["not-found"],
        );
        await rejectsWith(
          reads.publication({ actor: reader, publicationId: sealed.id }),
          ["not-found"],
        );
        await rejectsWith(
          reads.publicationSnapshot({
            actor: reader,
            publicationId: sealed.id,
          }),
          ["not-found"],
        );
      }
    },
  );

  await t.test(
    "reference.read reaches no part through a document's revision, proposal or publication scope",
    async () => {
      const failure = async (actor, scope, reference) => {
        const e = await rejectsWith(
          reads.referenceSnapshot({ actor, scope, reference }),
          ["not-found"],
        );
        return { name: e.name, code: e.code, message: e.message };
      };
      const unknown = `ws/${randomUUID()}`;
      const head = (await row(restricted.id)).head_revision_id;
      for (const [actor, scope, reference] of [
        [
          bob,
          { type: "revision", documentId: restricted.id, revisionId: head },
          `ws/${hidden.id}`,
        ],
        [
          erin,
          { type: "proposal", proposalId: unnamedProposal.id },
          `ws/${hidden.id}`,
        ],
        [
          carol,
          { type: "publication", publicationId: sealedPublication.id },
          `ws/${sealed.document_id}`,
        ],
        [
          erin,
          { type: "publication", publicationId: sealedPublication.id },
          `ws/${sealed.document_id}`,
        ],
      ])
        assert.deepEqual(
          await failure(actor, scope, reference),
          await failure(actor, scope, unknown),
          `${actor.displayName} ${scope.type}`,
        );
    },
  );

  await t.test(
    "a reviewer who cannot read a part reads the proposal's snapshot and its comparison",
    async () => {
      const proposal = await reads.proposal({
        actor: erin,
        proposalId: unnamedProposal.id,
      });
      assert.equal(proposal.submittedRevisionId, unnamedProposal.head);
      assert.deepEqual(leaked(proposal, unnamedText, hiddenSecrets), []);
      const view = await reads.review({
        actor: erin,
        proposalId: unnamedProposal.id,
      });
      assert.equal(view.submitted.root.yaml, unnamedText);
      assert.deepEqual(view.submitted.components, []);
      assert.deepEqual(view.submitted.catalog, []);
      assert.equal(view.base, null);
      assert.ok(view.comparison);
      assert.deepEqual(leaked(view, unnamedText, hiddenSecrets), []);
    },
  );

  await t.test(
    "copy, trash, restore and move of a document with pins work",
    async () => {
      const copied = await content.copy({
        actor: alice,
        input: {
          sourcePublicationId: sealedPublication.id,
          destinationFolderId: alicePersonal["personal-diagrams"],
        },
        destinationFolderId: alicePersonal["personal-diagrams"],
        requestId: randomUUID(),
      });
      const copy = await row(copied.value.documentId);
      assert.equal(copy.kind, "doc");

      const doc = await create(
        alice,
        team.id,
        "Trash me",
        "doc",
        `# Trash\n\n${part(hidden.id)}\n\n${part(sealed.document_id)}\n`,
      );
      const head = doc.headRevisionId;
      const pins = await pinsOf(head);
      assert.equal(pins.length, 2);
      await deletion.deleteDocument({
        actor: alice,
        documentId: doc.id,
        ifMatch: await etagOf(doc.id),
        requestId: randomUUID(),
      });
      assert.ok((await row(doc.id)).deleted_at);
      const tombstone = await deletion.deletedDocument({
        actor: alice,
        documentId: doc.id,
      });
      await deletion.restoreDeleted({
        actor: alice,
        documentId: doc.id,
        input: {},
        ifMatch: tombstone.etag,
        requestId: randomUUID(),
      });
      const restored = await row(doc.id);
      assert.equal(restored.deleted_at, null);
      assert.equal(restored.head_revision_id, head);

      const preview = await moves.preview({
        actor: alice,
        kind: "document",
        resourceId: doc.id,
        destinationFolderId: archive.id,
        requestId: randomUUID(),
      });
      assert.equal(preview.blockedRestrictedHistory, false);
      await moves.commit({
        actor: alice,
        kind: "document",
        resourceId: doc.id,
        input: {
          previewId: preview.id,
          destinationFolderId: archive.id,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: preview.broadensAccess,
        },
        ifMatch: preview.sourceEtag,
        requestId: randomUUID(),
      });
      const moved = await row(doc.id);
      assert.equal(moved.folder_id, archive.id);
      assert.equal(moved.head_revision_id, head);
      assert.deepEqual(await pinsOf(head), pins);
    },
  );
});
