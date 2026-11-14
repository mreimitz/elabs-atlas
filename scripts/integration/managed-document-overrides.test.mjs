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
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { createImportServices } from "../../server/managed/import-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-138 step 1 on PostgreSQL: a document revision's override bases
 * (revision_override_bases) written on create, save, restore, private copy,
 * approval into a folder and operator import by the save rule, sealed and
 * immutable, and reported by the resolver as `override: { sourceChanged,
 * basisRevisionId? | basisPublicationId? }` in the revision and publication
 * views.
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
const hashOf = (text) => `sha256:${sha(Buffer.from(text, "utf8"))}`;
const enc = (text) => new Uint8Array(Buffer.from(text, "utf8"));

test("override bases are captured on save and flagged for each reader on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_doc_overrides_${randomUUID().replaceAll("-", "")}`;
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
  const resolution = createDocumentResolution({
    ...settings,
    administratorEvidence,
  });

  const alicePersonal = Object.fromEntries(
    Object.entries(
      (await personalFolders(folders, { actor: alice, requestId: "p" }))
        .children,
    ).map(([slot, f]) => [slot, f.id]),
  )["personal-diagrams"];
  // Workshop: Alice and Dave own it (Dave approves), Carol reads publications only.
  /** A top-level restricted folder Alice and Dave own (Dave approves), with further grants. */
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [alice.id, dave.id],
          accessMode: "restricted",
          audit: { actorId: alice.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          [alice, "folder-owner"],
          [dave, "folder-owner"],
          ...people,
        ])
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
  // Workshop: Carol reads publications only. Team: Carol co-authors (reads every revision).
  const workshop = await folder("Workshop", [[carol, "reader"]]),
    team = await folder("Team", [[carol, "contributor"]]);

  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const create = async (title, kind, text, folderId = workshop.id) =>
    (
      await content.create({
        actor: alice,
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
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  /** Saved against `base` (by default the current publication), so it can be approved. */
  const save = async (id, text, against) => {
    const base =
      against === undefined ? (await row(id)).publication_id : against;
    await content.save({
      actor: alice,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        ...(base ? { reviewBasePublicationId: base } : {}),
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
    return (await row(id)).head_revision_id;
  };
  /** Alice proposes `submitted`'s head (by default the document's own) to it; Dave approves. */
  async function publish(documentId, submitted = documentId) {
    const head = (await row(submitted)).head_revision_id,
      expectedPublicationId = (await row(documentId)).publication_id;
    const proposal = await review.submit({
      actor: alice,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: submitted,
        submittedRevisionId: head,
        expectedPublicationId,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    await review.approve({
      actor: dave,
      proposalId: proposal.id,
      input: {
        expectedPublicationId,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: dave, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return (await row(documentId)).publication_id;
  }
  const rows = async (revisionId) =>
    (
      await db.query(
        "SELECT directive,reference,fragment,occurrence,body_hash,source_hash,basis_revision_id FROM revision_override_bases WHERE revision_id=$1 ORDER BY directive,reference,fragment,occurrence",
        [revisionId],
      )
    ).rows;
  const overrides = (model) =>
    model.embeds.map((e) => [e.name, e.status, e.override]);
  const revisionView = (actor, documentId, revisionId, view) =>
    resolution.revisionReferences({ actor, documentId, revisionId, view });
  const publicationView = (actor, publicationId, view) =>
    resolution.publicationReferences({ actor, publicationId, view });

  const diagramText = (stepText) =>
    [
      'diagram: "1"',
      "title: Orders",
      "nodes:",
      "  - id: a",
      "    description: Node A",
      "  - id: b",
      "flows:",
      "  - a -> b",
      "story:",
      "  steps:",
      "    - id: st-one",
      "      title: First",
      "      targets: [a]",
      `      text: ${stepText}`,
      "",
    ].join("\n");
  const part = await create("Orders", "diagram", diagramText("Then"));
  const p1 = await publish(part.id);
  const rD1 = (await row(part.id)).head_revision_id;
  const ref = `ws/${part.id}`;
  const docText = (stepBody, extra = "") =>
    [
      "# Doc",
      "",
      `::diagram{ref=${ref}}`,
      "",
      `:::story{ref=${ref} step=st-one}`,
      stepBody,
      ":::",
      "",
      `:::element{ref=${ref} node=a}`,
      "My node text",
      ":::",
      "",
      extra,
      "",
    ].join("\n");

  // An override written against publication 1: its basis is that revision.
  const doc = await create("Solution", "doc", docText("My step text"));
  const x1 = (await row(doc.id)).head_revision_id;
  const written = await rows(x1);
  assert.deepEqual(written, [
    {
      directive: "element",
      reference: ref,
      fragment: "a",
      occurrence: 0,
      body_hash: hashOf("My node text\n"),
      source_hash: hashOf("Node A"),
      basis_revision_id: rD1,
    },
    {
      directive: "story",
      reference: ref,
      fragment: "st-one",
      occurrence: 0,
      body_hash: hashOf("My step text\n"),
      source_hash: hashOf("Then"),
      basis_revision_id: rD1,
    },
  ]);
  assert.deepEqual(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM revision_override_bases o JOIN revisions r ON r.id=o.revision_id WHERE r.document_id=$1",
        [part.id],
      )
    ).rows[0].n,
    0,
    "a diagram's revisions record no override bases",
  );
  for (const view of ["live", "pinned"])
    assert.deepEqual(overrides(await revisionView(alice, doc.id, x1, view)), [
      ["diagram", "published", undefined],
      ["story", "published", { sourceChanged: false }],
      ["element", "published", { sourceChanged: false }],
    ]);

  // Publication 2 changes the overridden step text (not the node's description).
  await save(part.id, diagramText("Now"));
  const p2 = await publish(part.id);
  const rD2 = (await row(part.id)).head_revision_id;
  assert.notEqual(p2, p1);
  assert.deepEqual(overrides(await revisionView(alice, doc.id, x1, "live")), [
    ["diagram", "published", undefined],
    ["story", "published", { sourceChanged: true, basisRevisionId: rD1 }],
    ["element", "published", { sourceChanged: false }],
  ]);
  assert.deepEqual(overrides(await revisionView(alice, doc.id, x1, "pinned")), [
    ["diagram", "published", undefined],
    ["story", "published", { sourceChanged: false }],
    ["element", "published", { sourceChanged: false }],
  ]);

  // A save that leaves the override body alone keeps the flag (and the rows) though its pin moves.
  const x2 = await save(doc.id, docText("My step text", "A new paragraph."));
  assert.deepEqual(await rows(x2), written);
  const flagged = [
    ["diagram", "published", undefined],
    ["story", "published", { sourceChanged: true, basisRevisionId: rD1 }],
    ["element", "published", { sourceChanged: false }],
  ];
  for (const view of ["live", "pinned"])
    assert.deepEqual(
      overrides(await revisionView(alice, doc.id, x2, view)),
      flagged,
    );

  // The document's publication shows the same flag in its views; a reader without the
  // part's history sees the flag without the basis.
  const px = await publish(doc.id);
  for (const view of ["live", "approved"])
    assert.deepEqual(
      overrides(await publicationView(alice, px, view)),
      flagged,
    );
  // A publications-only reader reads a basis that was published (Carol may read publication 1).
  for (const view of ["live", "approved"])
    assert.deepEqual(
      overrides(await publicationView(carol, px, view)),
      flagged,
    );

  // A reader without history access to the basis gets the flag without it: a Team document
  // written against a Workshop part's unpublished draft, viewed by Carol after the part's first
  // publication (she reads the Team document's revisions but only the part's publications).
  const draftPart = await create("Draft part", "diagram", diagramText("Then"));
  const rE1 = (await row(draftPart.id)).head_revision_id;
  const draftRef = `ws/${draftPart.id}`;
  const teamDoc = await create(
    "Team doc",
    "doc",
    `# Team\n\n:::story{ref=${draftRef} step=st-one}\nMine\n:::\n`,
    team.id,
  );
  const y1 = (await row(teamDoc.id)).head_revision_id;
  assert.deepEqual(
    (await rows(y1)).map((r) => [r.source_hash, r.basis_revision_id]),
    [[hashOf("Then"), rE1]],
  );
  await save(draftPart.id, diagramText("Now"));
  await publish(draftPart.id);
  assert.deepEqual(
    overrides(await revisionView(alice, teamDoc.id, y1, "live")),
    [["story", "published", { sourceChanged: true, basisRevisionId: rE1 }]],
  );
  assert.deepEqual(
    overrides(await revisionView(carol, teamDoc.id, y1, "live")),
    [["story", "published", { sourceChanged: true }]],
  );

  // Rows cannot be updated, deleted or inserted after the revision's creation transaction.
  for (const sql of [
    "UPDATE revision_override_bases SET occurrence=occurrence WHERE revision_id=$1",
    "DELETE FROM revision_override_bases WHERE revision_id=$1",
  ])
    await assert.rejects(db.query(sql, [x1]), /immutable record/);
  await assert.rejects(
    db.query(
      "INSERT INTO revision_override_bases(revision_id,directive,reference,fragment,occurrence,body_hash,source_hash,basis_revision_id) VALUES($1,'story',$2,'st-one',1,$3,NULL,NULL)",
      [x1, ref, hashOf("late")],
    ),
    /revision manifest sealed/,
  );
  assert.equal((await rows(x1)).length, 2);

  // The read budget charges each row's canonical row JSON to metadataBytes, like a pin's.
  const consumed = async (counted) =>
    BigInt(
      (
        await store.read((tx) => {
          const query = tx.query;
          if (!counted)
            tx.query = (sql, ...args) =>
              query(
                sql.replace(
                  "FROM revision_override_bases o WHERE",
                  "FROM revision_override_bases o WHERE false AND",
                ),
                ...args,
              );
          return tx.readModels.revisions.getCompleteRecord({
            tenantId,
            documentId: doc.id,
            revisionId: x1,
            budget: {
              nodes: 10000,
              edges: 10000,
              rawBytes: 10000000,
              catalogMetadataBytes: 10000000,
              metadataBytes: 10000000,
              assetBytes: 10000000,
              depth: 100,
            },
          });
        })
      ).consumption.metadataBytes,
    );
  const rowBytes = BigInt(
    (
      await db.query(
        "SELECT sum(octet_length(canonical_catalog_json(to_jsonb(o))))::bigint AS n FROM revision_override_bases o WHERE revision_id=$1",
        [x1],
      )
    ).rows[0].n,
  );
  assert.ok(rowBytes > 0n);
  assert.equal((await consumed(true)) - (await consumed(false)), rowBytes);

  // A private copy carries the publication revision's rows unchanged.
  const copy = (
    await content.copy({
      actor: alice,
      input: { sourcePublicationId: px, destinationFolderId: alicePersonal },
      destinationFolderId: alicePersonal,
      requestId: randomUUID(),
    })
  ).value.documentId;
  assert.deepEqual(await rows((await row(copy)).head_revision_id), written);

  // A save that edits the body renews its basis to the part revision it pins: no flag.
  const x3 = await save(doc.id, docText("My step text, edited"));
  const renewed = (await rows(x3)).find((r) => r.directive === "story");
  assert.deepEqual(renewed, {
    directive: "story",
    reference: ref,
    fragment: "st-one",
    occurrence: 0,
    body_hash: hashOf("My step text, edited\n"),
    source_hash: hashOf("Now"),
    basis_revision_id: rD2,
  });
  for (const view of ["live", "pinned"])
    assert.deepEqual(overrides(await revisionView(alice, doc.id, x3, view)), [
      ["diagram", "published", undefined],
      ["story", "published", { sourceChanged: false }],
      ["element", "published", { sourceChanged: false }],
    ]);

  // A restore of x1 (its body written against publication 1, then edited in x3 against
  // publication 2) restores the basis the body was written against: the stale override shows.
  await content.restoreRevision({
    actor: alice,
    documentId: doc.id,
    input: {
      revisionId: x1,
      expectedRevisionId: x3,
      summary: "Restore",
    },
    ifMatch: await etagOf(doc.id),
    requestId: randomUUID(),
  });
  const x4 = (await row(doc.id)).head_revision_id;
  assert.notEqual(x4, x1);
  assert.deepEqual(await rows(x4), written);
  for (const view of ["live", "pinned"])
    assert.deepEqual(
      overrides(await revisionView(alice, doc.id, x4, view)),
      flagged,
    );

  // A proposal from a private copy publishes the copy's revision: a body written against that
  // publication has the copy's revision as its basis, which history.read on the part never
  // reaches, so a reader allowed to read the publication gets it as basisPublicationId.
  const partCopy = (
    await content.copy({
      actor: alice,
      input: { sourcePublicationId: p2, destinationFolderId: alicePersonal },
      destinationFolderId: alicePersonal,
      requestId: randomUUID(),
    })
  ).value.documentId;
  const rC = await save(partCopy, diagramText("Copied"), p2);
  const p3 = await publish(part.id, partCopy);
  assert.deepEqual(
    (
      await db.query(
        "SELECT revision_document_id,revision_id FROM publications WHERE id=$1",
        [p3],
      )
    ).rows,
    [{ revision_document_id: partCopy, revision_id: rC }],
  );
  const viaCopy = await create(
    "Via copy",
    "doc",
    `# Via copy\n\n:::story{ref=${ref} step=st-one}\nMine again\n:::\n`,
  );
  const z1 = (await row(viaCopy.id)).head_revision_id;
  assert.deepEqual(
    (await rows(z1)).map((r) => [r.source_hash, r.basis_revision_id]),
    [[hashOf("Copied"), rC]],
  );
  await save(part.id, diagramText("Later"));
  const p4 = await publish(part.id);
  const rD4 = (await row(part.id)).head_revision_id;
  assert.notEqual(p4, p3);
  const viaCopyFlag = [
    ["story", "published", { sourceChanged: true, basisPublicationId: p3 }],
  ];
  assert.deepEqual(
    overrides(await revisionView(alice, viaCopy.id, z1, "live")),
    viaCopyFlag,
  );
  // Carol reads the Workshop's publications only: the same through the document's publication.
  const pz = await publish(viaCopy.id);
  assert.deepEqual(
    overrides(await publicationView(carol, pz, "live")),
    viaCopyFlag,
  );

  // An approval into a folder carries the submitted revision's rows unchanged into the new
  // document's revision 1.
  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: randomUUID(),
  });
  const proposed = await create(
    "Proposed",
    "doc",
    docText("Proposed step text"),
  );
  const w1 = (await row(proposed.id)).head_revision_id;
  const w1Rows = await rows(w1);
  assert.deepEqual(
    w1Rows.map((r) => [r.directive, r.source_hash, r.basis_revision_id]),
    [
      ["element", hashOf("Node A"), rD4],
      ["story", hashOf("Later"), rD4],
    ],
  );
  const folderProposal = await review.submit({
    actor: alice,
    input: {
      targetFolderId: publicArea.children["public-assets"].id,
      submittedDocumentId: proposed.id,
      submittedRevisionId: w1,
      expectedPublicationId: null,
      summary: "Share it.",
    },
    requestId: randomUUID(),
  });
  await review.approve({
    actor: erin,
    proposalId: folderProposal.id,
    input: {
      expectedPublicationId: null,
      submittedRevisionId: w1,
      comment: "Approved.",
    },
    ifMatch: (
      await review.proposal({ actor: erin, proposalId: folderProposal.id })
    ).etag,
    idempotencyKey: randomUUID(),
    requestId: randomUUID(),
  });
  const created = (
    await db.query(
      "SELECT d.id,d.head_revision_id FROM publications p JOIN documents d ON d.id=p.document_id WHERE p.proposal_id=$1",
      [folderProposal.id],
    )
  ).rows[0];
  assert.notEqual(created.id, proposed.id);
  assert.deepEqual(await rows(created.head_revision_id), w1Rows);

  // An operator import derives its rows with its pins, as a save does.
  const imports = createImportServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
    contentServices: content,
  });
  const importedText = `# Imported\n\n:::story{ref=${ref} step=st-one}\nImported body\n:::\n`;
  const request = () => ({
    actor: alice,
    folderId: workshop.id,
    items: [{ path: "documents/imported.md", bytes: enc(importedText) }],
    requestId: randomUUID(),
  });
  const preview = await imports.preview(request());
  const applied = await imports.apply({
    ...request(),
    expectedPlanDigest: preview.planDigest,
  });
  const [made] = applied.items;
  assert.equal(made.result, "created");
  assert.deepEqual(await rows((await row(made.documentId)).head_revision_id), [
    {
      directive: "story",
      reference: ref,
      fragment: "st-one",
      occurrence: 0,
      body_hash: hashOf("Imported body\n"),
      source_hash: hashOf("Later"),
      basis_revision_id: rD4,
    },
  ]);
});
