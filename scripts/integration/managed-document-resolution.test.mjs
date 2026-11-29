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
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import {
  BUDGET_MESSAGES,
  createDocumentResolution,
} from "../../server/managed/document-resolution.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { REFERENCE_MESSAGES } from "../../server/managed/document-pins.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  referenceRoutes,
  referencesAdapter,
} from "../../server/managed/routes/references.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { domainError } from "../../server/managed/routes/domain.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { assertStoredWithIds } from "../tests/helpers/stored-heading-ids.mjs";

/**
 * DG-137 D5 on PostgreSQL: a document's parts resolved for one reader as
 * statuses and exact identities (published, draft, restricted, withdrawn,
 * cycle, too-deep, over-budget) in the revision live and pinned views and
 * the publication live and approved views; save-time ref-cycle, ref-depth
 * and out-of-range; and 404 with the existing error shape for an unknown,
 * unreadable or wrong-kind root.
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
const statuses = (embeds) =>
  embeds.map((e) => (e.embeds ? [e.status, statuses(e.embeds)] : e.status));

test("a document's parts resolve for each reader on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_doc_resolution_${randomUUID().replaceAll("-", "")}`;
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
    frank = await employee("Frank");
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
  const deletion = createDeletionServices(settings);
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
  /** A top-level restricted folder Alice owns, with further grants. */
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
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
  // Team: Dave co-owns and approves, Bob and Carol co-author. Workshop:
  // Bob co-authors, Carol reads publications only. Secret: Alice and Dave
  // only. Frank reads nothing.
  const team = await folder("Team", [
      [dave, "folder-owner"],
      [bob, "contributor"],
      [carol, "contributor"],
    ]),
    workshop = await folder("Workshop", [
      [bob, "contributor"],
      [carol, "reader"],
    ]),
    secret = await folder("Secret", [[dave, "folder-owner"]]);
  /** A private copy in Alice's Personal Diagrams: invalid saves keep. */
  let seedPublication;
  async function privateCopy() {
    seedPublication ??= await publish(
      (await create(alice, team.id, "Seed", "doc", docText("Seed."))).id,
    );
    return (
      await content.copy({
        actor: alice,
        input: {
          sourcePublicationId: seedPublication.id,
          destinationFolderId: alicePersonal,
        },
        destinationFolderId: alicePersonal,
        requestId: randomUUID(),
      })
    ).value.documentId;
  }

  const row = async (id) =>
    (
      await db.query(
        "SELECT kind,head_revision_id,publication_id,version,deleted_at FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const revisionRow = async (id) =>
    (
      await db.query(
        "SELECT valid,diagnostics,convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id=$1",
        [id],
      )
    ).rows[0];
  const publicationRow = async (id) =>
    (
      await db.query(
        "SELECT id,document_id,revision_document_id,revision_id FROM publications WHERE id=$1",
        [id],
      )
    ).rows[0];
  const create = async (actor, folderId, title, kind, text) =>
    (
      await content.create({
        actor,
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
  const save = async (actor, id, text, extra = {}) => {
    await content.save({
      actor,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        ...extra,
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
    return (await row(id)).head_revision_id;
  };
  /** Publishes `documentId`'s head in place (Dave approves); the publication row. */
  async function publish(documentId, expectedPublicationId = null) {
    const head = (await row(documentId)).head_revision_id;
    const proposal = await review.submit({
      actor: alice,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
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
    return publicationRow((await row(documentId)).publication_id);
  }
  const trash = async (id) =>
    deletion.deleteDocument({
      actor: alice,
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  const diagramText = (title) =>
    `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n`;
  const diagram = (id) => `::diagram{ref=ws/${id}}`;
  const include = (id) => `::include{ref=ws/${id}}`;
  const docText = (...lines) => `# Doc\n\n${lines.join("\n\n")}\n`;
  const revisionView = (actor, documentId, revisionId, view) =>
    resolution.revisionReferences({ actor, documentId, revisionId, view });
  const publicationView = (actor, publicationId, view) =>
    resolution.publicationReferences({ actor, publicationId, view });
  const routes = compileRoutes([referenceRoutes]);
  const adapter = referencesAdapter({ resolution });
  /** One GET through the mounted route: `{ status, body }` or the public error. */
  async function get(actor, target) {
    const path = target.split("?")[0];
    const route = routes(path, "GET");
    assert.ok(route, path);
    const req = {
      method: "GET",
      url: target,
      headersDistinct: { cookie: [`__Host-atlas_session=${"S".repeat(43)}`] },
    };
    const res = {
      setHeader() {},
      writeHead(status) {
        this.status = status;
      },
      end(body) {
        this.body = body;
      },
    };
    try {
      await route.handler({
        req,
        res,
        dependencies: {
          identity: { authenticate: async () => actor },
          references: adapter,
        },
      });
      return { status: res.status, body: JSON.parse(res.body) };
    } catch (error) {
      return publicError(error);
    }
  }

  // Parts in Team: a published diagram, a draft diagram, a published
  // diagram that will be trashed. In Secret: a draft and a published
  // diagram that will be trashed.
  const published = await create(
    alice,
    team.id,
    "Published Topology",
    "diagram",
    diagramText("Published Topology"),
  );
  const publishedPublication = await publish(published.id);
  const teamDraft = await create(
    alice,
    workshop.id,
    "Team Draft",
    "diagram",
    diagramText("Team Draft"),
  );
  const hidden = await create(
    alice,
    secret.id,
    "Classified Topology",
    "diagram",
    diagramText("Classified Topology"),
  );
  const doomed = await create(
    alice,
    team.id,
    "Doomed Topology",
    "diagram",
    diagramText("Doomed Topology"),
  );
  const doomedPublication = await publish(doomed.id);
  const secretDoomed = await create(
    alice,
    secret.id,
    "Secret Doomed",
    "diagram",
    diagramText("Secret Doomed"),
  );
  const secretDoomedPublication = await publish(secretDoomed.id);

  const rootText = docText(
    diagram(published.id),
    diagram(teamDraft.id),
    diagram(hidden.id),
    diagram(doomed.id),
    diagram(secretDoomed.id),
    "::catalog{ref=catalog/aws/s3}",
  );
  const root = await create(alice, team.id, "Runbook", "doc", rootText);
  const rootRevision = root.headRevisionId;

  await t.test(
    "revision live: published, draft for a co-author, restricted for a reader",
    async () => {
      const forBob = await revisionView(bob, root.id, rootRevision);
      assert.equal(forBob.view, "live");
      assert.equal(forBob.documentId, root.id);
      assert.equal(forBob.revisionId, rootRevision);
      assert.equal(forBob.publicationId, null);
      assert.equal(forBob.changedSinceApproval, 0);
      assert.deepEqual(statuses(forBob.embeds), [
        "published",
        "draft",
        "restricted",
        "published",
        "restricted",
      ]);
      assert.deepEqual(forBob.embeds[0], {
        directive: 0,
        name: "diagram",
        reference: `ws/${published.id}`,
        status: "published",
        target: {
          documentId: published.id,
          kind: "diagram",
          title: "Published Topology",
          revisionId: publishedPublication.revision_id,
          publicationId: publishedPublication.id,
        },
      });
      assert.deepEqual(forBob.embeds[1].target, {
        documentId: teamDraft.id,
        kind: "diagram",
        title: "Team Draft",
        revisionId: teamDraft.headRevisionId,
        publicationId: null,
      });
      const forCarol = await revisionView(carol, root.id, rootRevision);
      assert.deepEqual(statuses(forCarol.embeds), [
        "published",
        "restricted",
        "restricted",
        "published",
        "restricted",
      ]);
      // Restricted carries the directive and nothing of the part.
      assert.deepEqual(forCarol.embeds[1], {
        directive: 1,
        name: "diagram",
        reference: `ws/${teamDraft.id}`,
        status: "restricted",
      });
      const json = JSON.stringify(forCarol);
      for (const secretValue of [
        "Team Draft",
        "Classified Topology",
        teamDraft.headRevisionId,
        hidden.headRevisionId,
        secret.id,
      ])
        assert.ok(!json.includes(secretValue), secretValue);
      // Through the mounted route, with the default view.
      const routed = await get(
        carol,
        `/api/v1/documents/${root.id}/revisions/${rootRevision}/references`,
      );
      assert.equal(routed.status, 200);
      assert.deepEqual(routed.body, forCarol);
    },
  );

  await t.test(
    "revision pinned: the revision's own pins, a direct pin a draft only for an author",
    async () => {
      // The draft moves on; the pinned view keeps the pinned revision.
      const newHead = await save(
        alice,
        teamDraft.id,
        diagramText("Team Draft Two"),
      );
      const live = await revisionView(bob, root.id, rootRevision, "live");
      assert.equal(live.embeds[1].target.revisionId, newHead);
      const pinned = await revisionView(bob, root.id, rootRevision, "pinned");
      assert.equal(pinned.view, "pinned");
      assert.equal(pinned.embeds[1].status, "draft");
      assert.equal(
        pinned.embeds[1].target.revisionId,
        teamDraft.headRevisionId,
      );
      assert.deepEqual(statuses(pinned.embeds), statuses(live.embeds));
      const forCarol = await revisionView(
        carol,
        root.id,
        rootRevision,
        "pinned",
      );
      assert.deepEqual(statuses(forCarol.embeds), [
        "published",
        "restricted",
        "restricted",
        "published",
        "restricted",
      ]);
      const routed = await get(
        bob,
        `/api/v1/documents/${root.id}/revisions/${rootRevision}/references?view=pinned`,
      );
      assert.deepEqual(routed.body, pinned);
    },
  );

  await t.test(
    "restricted is byte-identical for an unknown and an unreadable part",
    async () => {
      const unknown = randomUUID();
      const davePersonal = Object.fromEntries(
        Object.entries(
          (await personalFolders(folders, { actor: dave, requestId: "p" }))
            .children,
        ).map(([slot, f]) => [slot, f.id]),
      )["personal-diagrams"];
      const daves = await create(
        dave,
        davePersonal,
        "Dave Private Topology",
        "diagram",
        diagramText("Dave Private Topology"),
      );
      const personal = { id: await privateCopy() };
      // A private copy saves with its reference errors kept.
      const head = await save(
        alice,
        personal.id,
        docText(diagram(unknown), diagram(daves.id)),
      );
      const forAlice = await revisionView(alice, personal.id, head);
      // Dave cannot read Alice's private document at all.
      await rejectsWith(revisionView(dave, personal.id, head), ["not-found"]);
      const [a, b] = forAlice.embeds;
      assert.deepEqual(
        [a.status, b.status, a.directive, b.directive],
        ["restricted", "restricted", 0, 1],
      );
      const strip = (entry, id) =>
        JSON.stringify({ ...entry, directive: 0 }).replaceAll(id, "X");
      assert.equal(strip(a, unknown), strip(b, daves.id));
      assert.deepEqual(Object.keys(b), [
        "directive",
        "name",
        "reference",
        "status",
      ]);
      assert.ok(!JSON.stringify(forAlice).includes("Dave Private"));
      // Pinned view: the same two entries.
      assert.deepEqual(
        (await revisionView(alice, personal.id, head, "pinned")).embeds,
        forAlice.embeds,
      );
    },
  );

  let withdrawnRoot;
  await t.test(
    "withdrawn: a trashed part shows from its pinned publication, restricted without access",
    async () => {
      withdrawnRoot = await create(
        alice,
        team.id,
        "Archive notes",
        "doc",
        docText(diagram(doomed.id), diagram(secretDoomed.id)),
      );
      await trash(doomed.id);
      await trash(secretDoomed.id);
      assert.ok((await row(doomed.id)).deleted_at);
      const forCarol = await revisionView(
        carol,
        withdrawnRoot.id,
        withdrawnRoot.headRevisionId,
      );
      assert.deepEqual(statuses(forCarol.embeds), ["withdrawn", "restricted"]);
      assert.deepEqual(forCarol.embeds[0].target, {
        documentId: doomed.id,
        kind: "diagram",
        title: "Doomed Topology",
        revisionId: doomedPublication.revision_id,
        publicationId: doomedPublication.id,
      });
      assert.ok(!JSON.stringify(forCarol).includes("Secret Doomed"));
      const forAlice = await revisionView(
        alice,
        withdrawnRoot.id,
        withdrawnRoot.headRevisionId,
      );
      assert.deepEqual(statuses(forAlice.embeds), ["withdrawn", "withdrawn"]);
      assert.equal(
        forAlice.embeds[1].target.publicationId,
        secretDoomedPublication.id,
      );
      const pinned = await revisionView(
        carol,
        withdrawnRoot.id,
        withdrawnRoot.headRevisionId,
        "pinned",
      );
      assert.deepEqual(statuses(pinned.embeds), ["withdrawn", "restricted"]);
      // The root's own earlier revision pinned them live too.
      const before = await revisionView(carol, root.id, rootRevision);
      assert.deepEqual(statuses(before.embeds).slice(3), [
        "withdrawn",
        "restricted",
      ]);
    },
  );

  await t.test(
    "DG-331: a save naming a trashed part says it is in the Trash only to a reader of its publication",
    async () => {
      const unknown = randomUUID();
      const text = docText(
        diagram(doomed.id),
        diagram(secretDoomed.id),
        diagram(unknown),
      );
      const refusal = async (actor) =>
        (
          await rejectsWith(create(actor, team.id, "Trash refs", "doc", text), [
            "invalid-content",
          ])
        ).diagnostics
          .filter((d) => d.stage === "dependency")
          .map((d) => [d.code, d.message]);
      const said = (index, id, message) =>
        `Directive ${index} (::diagram ref="ws/${id}"): ${message} To find one you may use, use find with kind=diagram.`;
      // Carol read Doomed's publication, not Secret Doomed's: the second reads as unknown.
      assert.deepEqual(await refusal(carol), [
        ["ref-missing", said(0, doomed.id, REFERENCE_MESSAGES.trashed)],
        ["ref-missing", said(1, secretDoomed.id, REFERENCE_MESSAGES.missing)],
        ["ref-missing", said(2, unknown, REFERENCE_MESSAGES.missing)],
      ]);
      // Alice read both publications.
      assert.deepEqual(await refusal(alice), [
        ["ref-missing", said(0, doomed.id, REFERENCE_MESSAGES.trashed)],
        ["ref-missing", said(1, secretDoomed.id, REFERENCE_MESSAGES.trashed)],
        ["ref-missing", said(2, unknown, REFERENCE_MESSAGES.missing)],
      ]);
    },
  );

  await t.test(
    "publication live flags a part changed since approval; approved returns the sealed pins",
    async () => {
      const part = await create(
        alice,
        team.id,
        "Moving Topology",
        "diagram",
        diagramText("Moving Topology"),
      );
      const first = await publish(part.id);
      const inner = await create(
        alice,
        team.id,
        "Inner",
        "doc",
        docText(diagram(part.id)),
      );
      const innerPublication = await publish(inner.id);
      const outer = await create(
        alice,
        team.id,
        "Outer",
        "doc",
        docText(include(inner.id), diagram(part.id), diagram(published.id)),
      );
      const outerPublication = await publish(outer.id);
      // The part moves on: saved against its publication and approved again.
      await save(alice, part.id, diagramText("Moving Topology Two"), {
        reviewBasePublicationId: first.id,
      });
      const second = await publish(part.id, first.id);
      assert.notEqual(second.revision_id, first.revision_id);

      const live = await publicationView(carol, outerPublication.id);
      assert.equal(live.view, "live");
      assert.equal(live.publicationId, outerPublication.id);
      assert.equal(live.documentId, outer.id);
      assert.equal(live.revisionId, outerPublication.revision_id);
      assert.equal(live.changedSinceApproval, 2);
      assert.deepEqual(statuses(live.embeds), [
        ["published", ["published"]],
        "published",
        "published",
      ]);
      assert.equal(live.embeds[0].target.changedSinceApproval, false);
      assert.equal(live.embeds[0].target.publicationId, innerPublication.id);
      for (const changed of [live.embeds[0].embeds[0], live.embeds[1]]) {
        assert.equal(changed.target.revisionId, second.revision_id);
        assert.equal(changed.target.publicationId, second.id);
        assert.equal(changed.target.changedSinceApproval, true);
      }
      assert.equal(live.embeds[2].target.changedSinceApproval, false);

      const approved = await publicationView(
        carol,
        outerPublication.id,
        "approved",
      );
      assert.equal(approved.changedSinceApproval, 0);
      for (const sealed of [approved.embeds[0].embeds[0], approved.embeds[1]]) {
        assert.deepEqual(sealed.target, {
          documentId: part.id,
          kind: "diagram",
          title: "Moving Topology",
          revisionId: first.revision_id,
          publicationId: first.id,
        });
      }
      // Never a draft in a publication view, even for a co-author whose
      // draft of the part is newer.
      await save(alice, part.id, diagramText("Moving Topology Three"), {
        reviewBasePublicationId: second.id,
      });
      for (const view of ["live", "approved"]) {
        const forBob = await publicationView(bob, outerPublication.id, view);
        assert.ok(!JSON.stringify(forBob).includes('"draft"'), view);
        assert.ok(!JSON.stringify(forBob).includes("Three"), view);
      }
      const routed = await get(
        carol,
        `/api/v1/publications/${outerPublication.id}/references?view=approved`,
      );
      assert.equal(routed.status, 200);
      assert.deepEqual(routed.body, approved);
    },
  );

  await t.test(
    "cycle, depth and the embed budget: statuses and save-time diagnostics",
    async () => {
      const personal = (title, text) =>
        create(alice, alicePersonal, title, "doc", text);
      // A to B to A, in private copies where invalid saves keep.
      const a = { id: await privateCopy() };
      const b = { id: await privateCopy() };
      await save(alice, b.id, docText(include(a.id)));
      const aHead = await save(alice, a.id, docText(include(b.id)));
      const aRevision = await revisionRow(aHead);
      assert.equal(aRevision.valid, false);
      // DG-317: a save stores the heading with an id, so the stored
      // diagnostics are offsets in the stored text.
      const aText = aRevision.text;
      assertStoredWithIds(aText, docText(include(b.id)));
      assert.deepEqual(
        aRevision.diagnostics
          .filter((d) => d.stage === "dependency")
          .map((d) => [d.code, d.message, d.range[0]]),
        [["ref-cycle", BUDGET_MESSAGES.cycle, aText.indexOf(include(b.id))]],
      );
      const cyc = await revisionView(alice, a.id, aHead);
      assert.deepEqual(statuses(cyc.embeds), [["draft", ["cycle"]]]);
      // A document including itself is a cycle at once.
      const selfHead = await save(alice, b.id, docText(include(b.id)));
      assert.deepEqual(
        statuses((await revisionView(alice, b.id, selfHead)).embeds),
        ["cycle"],
      );

      // Depth: an include inside a document at depth 3.
      const l4 = await personal("L4", docText("Leaf."));
      const l3 = await personal("L3", docText(include(l4.id)));
      const l2 = await personal("L2", docText(include(l3.id)));
      const l1 = await personal("L1", docText(include(l2.id)));
      const deep = { id: await privateCopy() };
      const deepText = docText(include(l1.id));
      const deepHead = await save(alice, deep.id, deepText);
      assert.deepEqual(
        statuses((await revisionView(alice, deep.id, deepHead)).embeds),
        [["draft", [["draft", [["draft", ["too-deep"]]]]]]],
      );
      const deepRevision = await revisionRow(deepHead);
      assertStoredWithIds(deepRevision.text, deepText);
      assert.deepEqual(
        deepRevision.diagnostics
          .filter((d) => d.stage === "dependency")
          .map((d) => [d.code, d.message, d.range[0]]),
        [
          [
            "ref-depth",
            BUDGET_MESSAGES.depth,
            deepRevision.text.indexOf(include(l1.id)),
          ],
        ],
      );

      // Budget: 1 include of 40 embeds, then 30 more: the 61st on is over.
      const forty = Array.from({ length: 40 }, () => diagram(published.id));
      const many = await personal("Many", docText(...forty));
      const big = { id: await privateCopy() };
      const thirty = Array.from({ length: 30 }, () => diagram(published.id));
      const bigText = docText(include(many.id), ...thirty);
      const bigHead = await save(alice, big.id, bigText);
      const over = await revisionView(alice, big.id, bigHead);
      assert.deepEqual(statuses(over.embeds), [
        ["draft", Array(40).fill("published")],
        ...Array(19).fill("published"),
        ...Array(11).fill("over-budget"),
      ]);
      assert.deepEqual(Object.keys(over.embeds[20]), [
        "directive",
        "name",
        "reference",
        "status",
      ]);
      // Reported once, at the first root directive past the budget: the
      // 20th diagram after the include (41 + 19 = 60 embeds before it).
      const bigRevision = await revisionRow(bigHead);
      assertStoredWithIds(bigRevision.text, bigText);
      let twentieth = -1;
      for (let i = 0; i < 20; i++)
        twentieth = bigRevision.text.indexOf(
          diagram(published.id),
          twentieth + 1,
        );
      assert.deepEqual(
        bigRevision.diagnostics
          .filter((d) => d.stage === "dependency")
          .map((d) => [d.code, d.message, d.range[0]]),
        [["out-of-range", BUDGET_MESSAGES.size, twentieth]],
      );

      // A shared document is refused with the same diagnostic.
      const shared = await create(
        alice,
        team.id,
        "Shared top",
        "doc",
        docText("Top."),
      );
      const sharedLeaf = await create(
        alice,
        team.id,
        "Shared leaf",
        "doc",
        docText(include(shared.id)),
      );
      const refused = await rejectsWith(
        save(alice, shared.id, docText(include(sharedLeaf.id))),
        ["invalid-content"],
      );
      assert.deepEqual(
        refused.diagnostics.map((d) => d.code),
        ["ref-cycle"],
      );
    },
  );

  await t.test(
    "DG-142 section includes: only the section is walked and counted, at read and at save",
    async () => {
      const sectionInclude = (id, section) =>
        `::include{ref=ws/${id} section=${section}}`;
      // Section one holds a draft Bob may read; section two a published
      // diagram and a part only Alice and Dave may read.
      const sectioned = await create(
        alice,
        team.id,
        "Sectioned",
        "doc",
        [
          "# One {#one}",
          diagram(teamDraft.id),
          "# Two {#two}",
          diagram(published.id),
          diagram(hidden.id),
        ].join("\n\n") + "\n",
      );
      const host = await create(
        alice,
        team.id,
        "Section host",
        "doc",
        docText(sectionInclude(sectioned.id, "two")),
      );
      const forBob = await revisionView(bob, host.id, host.headRevisionId);
      assert.deepEqual(statuses(forBob.embeds), [
        ["draft", ["published", "restricted"]],
      ]);
      const [shown, restricted] = forBob.embeds[0].embeds;
      // Indices into the included document's whole text; section one is left out.
      assert.equal(shown.directive, 1);
      assert.equal(shown.target.revisionId, publishedPublication.revision_id);
      assert.deepEqual(restricted, {
        directive: 2,
        name: "diagram",
        reference: `ws/${hidden.id}`,
        status: "restricted",
      });
      const json = JSON.stringify(forBob);
      assert.ok(!json.includes("Classified") && !json.includes(teamDraft.id));

      // A missing section walks nothing; the include keeps its status.
      const gone = await create(
        alice,
        team.id,
        "Gone host",
        "doc",
        docText(sectionInclude(sectioned.id, "gone")),
      );
      assert.deepEqual(
        statuses(
          (await revisionView(bob, gone.id, gone.headRevisionId)).embeds,
        ),
        [["draft", []]],
      );

      // Save-time budgets count only the section's embeds: 1 + 1 + 30 fit,
      // the whole document (1 + 41 + 30) does not.
      const crowded = await create(
        alice,
        alicePersonal,
        "Crowded",
        "doc",
        [
          "# Lots {#lots}",
          ...Array.from({ length: 40 }, () => diagram(published.id)),
          "# Few {#few}",
          diagram(published.id),
        ].join("\n\n") + "\n",
      );
      const holder = { id: await privateCopy() };
      const thirty = Array.from({ length: 30 }, () => diagram(published.id));
      const fewHead = await save(
        alice,
        holder.id,
        docText(sectionInclude(crowded.id, "few"), ...thirty),
      );
      assert.deepEqual(
        (await revisionRow(fewHead)).diagnostics.filter(
          (d) => d.stage === "dependency",
        ),
        [],
      );
      assert.deepEqual(
        statuses((await revisionView(alice, holder.id, fewHead)).embeds),
        [["draft", ["published"]], ...Array(30).fill("published")],
      );
      const allHead = await save(
        alice,
        holder.id,
        docText(include(crowded.id), ...thirty),
      );
      assert.deepEqual(
        (await revisionRow(allHead)).diagnostics
          .filter((d) => d.stage === "dependency")
          .map((d) => [d.code, d.message]),
        [["out-of-range", BUDGET_MESSAGES.size]],
      );

      // A section holding a nested include: the nested document is walked
      // under it; the section after it (a part Bob may not read) is not.
      const inner = await create(
        alice,
        team.id,
        "Inner",
        "doc",
        docText(diagram(published.id)),
      );
      const nesting = await create(
        alice,
        team.id,
        "Nesting",
        "doc",
        [
          "# One {#one}",
          include(inner.id),
          "# Two {#two}",
          diagram(hidden.id),
        ].join("\n\n") + "\n",
      );
      const nestHost = await create(
        alice,
        team.id,
        "Nest host",
        "doc",
        docText(sectionInclude(nesting.id, "one")),
      );
      const nested = await revisionView(
        bob,
        nestHost.id,
        nestHost.headRevisionId,
      );
      assert.deepEqual(statuses(nested.embeds), [
        ["draft", [["draft", ["published"]]]],
      ]);
      assert.equal(nested.embeds[0].embeds[0].directive, 0);
      assert.equal(nested.embeds[0].embeds[0].target.documentId, inner.id);
      assert.ok(!JSON.stringify(nested).includes(hidden.id));

      // Bytes: the whole document leads past the budget with the host, its
      // small section does not, at read and at save.
      const filler = (bytes) => `${"x".repeat(99)}\n`.repeat(bytes / 100);
      const large = await create(
        alice,
        alicePersonal,
        "Large",
        "doc",
        `# Small {#small}\n\nA little.\n\n# Big {#big}\n\n${filler(1_990_000)}`,
      );
      const hostFill = filler(20_000);
      const smallHead = await save(
        alice,
        holder.id,
        docText(sectionInclude(large.id, "small"), hostFill),
      );
      assert.deepEqual(
        (await revisionRow(smallHead)).diagnostics.filter(
          (d) => d.stage === "dependency",
        ),
        [],
      );
      assert.deepEqual(
        statuses((await revisionView(alice, holder.id, smallHead)).embeds),
        [["draft", []]],
      );
      const largeHead = await save(
        alice,
        holder.id,
        docText(include(large.id), hostFill),
      );
      assert.deepEqual(
        statuses((await revisionView(alice, holder.id, largeHead)).embeds),
        ["over-budget"],
      );
      assert.deepEqual(
        (await revisionRow(largeHead)).diagnostics
          .filter((d) => d.stage === "dependency")
          .map((d) => [d.code, d.message]),
        [["out-of-range", BUDGET_MESSAGES.size]],
      );

      // The source budget: finding a section parses the whole included
      // text, so three distinct documents of about 2,000,000 bytes pass the
      // 4,000,000-byte cap at the third, however small their sections.
      const largeText = `# Small {#small}\n\nA little.\n\n# Big {#big}\n\n${filler(1_990_000)}`;
      const second = await create(
        alice,
        alicePersonal,
        "Large two",
        "doc",
        largeText,
      );
      const third = await create(
        alice,
        alicePersonal,
        "Large three",
        "doc",
        largeText,
      );
      const sourceHead = await save(
        alice,
        holder.id,
        docText(
          sectionInclude(large.id, "small"),
          sectionInclude(second.id, "small"),
          sectionInclude(third.id, "small"),
        ),
      );
      assert.deepEqual(
        statuses((await revisionView(alice, holder.id, sourceHead)).embeds),
        [["draft", []], ["draft", []], "over-budget"],
      );
      assert.deepEqual(
        (await revisionRow(sourceHead)).diagnostics
          .filter((d) => d.stage === "dependency")
          .map((d) => [d.code, d.message]),
        [["out-of-range", BUDGET_MESSAGES.size]],
      );
    },
  );

  await t.test(
    "DG-146 part includes: only the part is walked and counted, at read and at save",
    async () => {
      const partInclude = (id, path) => `::include{ref=ws/${id} part=${path}}`;
      /** A research bundle: a topic, then each `[path, ...body lines]` as a part. */
      const bundleText = (...parts) =>
        [
          "---",
          "kind: research",
          "type: Research Topic",
          "title: Bundle",
          "description: One line",
          "tags: [okf]",
          "status: active",
          "---",
          "# Topic {#topic}",
          "",
          ...parts.flatMap(([path, ...body]) => [
            `::part{path="${path}"}`,
            "---",
            "type: Research Note",
            `title: ${path}`,
            "description: One note.",
            "tags: [a]",
            "status: draft",
            "---",
            ...body.flatMap((line) => [line, ""]),
          ]),
        ].join("\n");
      /** The directive indices of `id`'s references in a bundle's whole text. */
      const indicesIn = (text, id) =>
        parseDocumentBody(text, documentBodyStart(text))
          .directives.map((d, index) =>
            d.attributes.ref === `ws/${id}` ? index : -1,
          )
          .filter((index) => index >= 0);
      const indexIn = (text, id) => indicesIn(text, id)[0];
      // Parts notes/a and notes/b/c hold a draft Bob may read; notes/b a
      // published diagram and a part only Alice and Dave may read.
      const sharedText = bundleText(
        ["notes/a", "# A", diagram(teamDraft.id)],
        ["notes/b", "# B", diagram(published.id), diagram(hidden.id)],
        ["notes/b/c", "# C", diagram(teamDraft.id)],
      );
      const shared = await create(alice, team.id, "Bundle", "doc", sharedText);
      const host = await create(
        alice,
        team.id,
        "Part host",
        "doc",
        docText(partInclude(shared.id, "notes/b")),
      );
      const forBob = await revisionView(bob, host.id, host.headRevisionId);
      assert.deepEqual(statuses(forBob.embeds), [
        ["draft", ["published", "restricted"]],
      ]);
      const [shown, restricted] = forBob.embeds[0].embeds;
      // Indices into the bundle's whole text; notes/a and notes/b/c are left out.
      assert.equal(shown.directive, indexIn(sharedText, published.id));
      assert.equal(shown.target.revisionId, publishedPublication.revision_id);
      assert.deepEqual(restricted, {
        directive: indexIn(sharedText, hidden.id),
        name: "diagram",
        reference: `ws/${hidden.id}`,
        status: "restricted",
      });
      const json = JSON.stringify(forBob);
      assert.ok(!json.includes("Classified") && !json.includes(teamDraft.id));

      // A nested path walks only its own part.
      const nestedHost = await create(
        alice,
        team.id,
        "Nested part host",
        "doc",
        docText(partInclude(shared.id, "notes/b/c")),
      );
      const nested = await revisionView(
        bob,
        nestedHost.id,
        nestedHost.headRevisionId,
      );
      assert.deepEqual(
        nested.embeds[0].embeds.map((e) => [e.directive, e.reference]),
        [[indicesIn(sharedText, teamDraft.id)[1], `ws/${teamDraft.id}`]],
      );

      // A missing part walks nothing; the include keeps its status.
      const gone = await create(
        alice,
        team.id,
        "Gone part host",
        "doc",
        docText(partInclude(shared.id, "notes/gone")),
      );
      assert.deepEqual(
        statuses(
          (await revisionView(bob, gone.id, gone.headRevisionId)).embeds,
        ),
        [["draft", []]],
      );

      // A whole include of the bundle walks every part.
      const whole = await create(
        alice,
        team.id,
        "Whole bundle host",
        "doc",
        docText(include(shared.id)),
      );
      assert.deepEqual(
        statuses(
          (await revisionView(bob, whole.id, whole.headRevisionId)).embeds,
        ),
        [["draft", ["draft", "published", "restricted", "draft"]]],
      );

      // A bundle Bob may not read is restricted and carries nothing else,
      // whichever part the include names.
      const secretBundle = await create(
        alice,
        secret.id,
        "Secret bundle",
        "doc",
        sharedText,
      );
      const secretHost = await create(
        alice,
        team.id,
        "Secret part host",
        "doc",
        docText(partInclude(secretBundle.id, "notes/b")),
      );
      assert.deepEqual(
        (await revisionView(bob, secretHost.id, secretHost.headRevisionId))
          .embeds,
        [
          {
            directive: 0,
            name: "include",
            reference: `ws/${secretBundle.id}`,
            status: "restricted",
          },
        ],
      );

      // Bytes: a large part leads past the budget with the host, a small
      // part of the same bundle does not, at read and at save.
      const filler = (bytes) => `${"x".repeat(99)}\n`.repeat(bytes / 100);
      const large = await create(
        alice,
        alicePersonal,
        "Large bundle",
        "doc",
        bundleText(
          ["notes/small", "A little."],
          ["notes/big", filler(1_990_000)],
        ),
      );
      const holder = { id: await privateCopy() };
      const hostFill = filler(20_000);
      const smallHead = await save(
        alice,
        holder.id,
        docText(partInclude(large.id, "notes/small"), hostFill),
      );
      assert.deepEqual(
        (await revisionRow(smallHead)).diagnostics.filter(
          (d) => d.stage === "dependency",
        ),
        [],
      );
      assert.deepEqual(
        statuses((await revisionView(alice, holder.id, smallHead)).embeds),
        [["draft", []]],
      );
      const bigHead = await save(
        alice,
        holder.id,
        docText(partInclude(large.id, "notes/big"), hostFill),
      );
      assert.deepEqual(
        statuses((await revisionView(alice, holder.id, bigHead)).embeds),
        ["over-budget"],
      );
      assert.deepEqual(
        (await revisionRow(bigHead)).diagnostics
          .filter((d) => d.stage === "dependency")
          .map((d) => [d.code, d.message]),
        [["out-of-range", BUDGET_MESSAGES.size]],
      );
    },
  );

  await t.test(
    "404 with the existing error shape for an unknown, unreadable or wrong-kind root; 400 for a bad view",
    async () => {
      const notFound = {
        status: 404,
        code: "not-found",
        message: "Resource was not found.",
      };
      const unknown = await get(
        alice,
        `/api/v1/documents/${root.id}/revisions/${randomUUID()}/references`,
      );
      assert.deepEqual(unknown, notFound);
      const unreadable = await get(
        frank,
        `/api/v1/documents/${root.id}/revisions/${rootRevision}/references`,
      );
      assert.deepEqual(unreadable, notFound);
      const wrongKind = await get(
        alice,
        `/api/v1/documents/${published.id}/revisions/${published.headRevisionId}/references`,
      );
      assert.deepEqual(wrongKind, notFound);
      assert.deepEqual(
        await get(alice, `/api/v1/publications/${randomUUID()}/references`),
        notFound,
      );
      assert.deepEqual(
        await get(
          frank,
          `/api/v1/publications/${publishedPublication.id}/references`,
        ),
        notFound,
      );
      // A diagram's publication is the wrong kind too.
      assert.deepEqual(
        await get(
          alice,
          `/api/v1/publications/${publishedPublication.id}/references`,
        ),
        notFound,
      );
      const badView = await get(
        alice,
        `/api/v1/documents/${root.id}/revisions/${rootRevision}/references?view=approved`,
      );
      assert.equal(badView.status, 400);
      assert.equal(badView.code, "invalid-request");
      // The service errors map the same way.
      const direct = await rejectsWith(
        revisionView(frank, root.id, rootRevision),
        ["not-found"],
      );
      assert.deepEqual(publicError(domainError(direct)), notFound);
    },
  );

  await t.test(
    "DG-469: stale pins for a writer, the re-pin save, its authorization and the review",
    async () => {
      // Review: Alice and Dave own it, Bob co-authors (he cannot read Secret), Carol reads
      // publications only.
      const reviewFolder = await folder("Review", [
        [dave, "folder-owner"],
        [bob, "contributor"],
        [carol, "reader"],
      ]);
      const moving = await create(
        alice,
        team.id,
        "Moving Topology",
        "diagram",
        diagramText("Moving Topology"),
      );
      await publish(moving.id);
      const secretDraft = await create(
        alice,
        secret.id,
        "Secret Draft",
        "diagram",
        diagramText("Secret Draft"),
      );
      const steady = await create(
        alice,
        team.id,
        "Steady Topology",
        "diagram",
        diagramText("Steady Topology"),
      );
      const text = docText(
        diagram(moving.id),
        diagram(secretDraft.id),
        diagram(steady.id),
      );
      const host = await create(alice, reviewFolder.id, "Host", "doc", text);
      const pinnedAt = host.headRevisionId;
      // Nothing has moved yet: a writer gets an empty list.
      assert.deepEqual(
        (await revisionView(alice, host.id, pinnedAt, "live")).stalePins,
        [],
      );
      // The published diagram gets a new publication; the Secret draft a new head.
      const pinnedMoving = (await row(moving.id)).publication_id;
      await save(alice, moving.id, diagramText("Moved Topology"), {
        reviewBasePublicationId: pinnedMoving,
      });
      const movedPublication = await publish(moving.id, pinnedMoving);
      const pinnedSecret = (await row(secretDraft.id)).head_revision_id;
      const secretHead = await save(
        alice,
        secretDraft.id,
        diagramText("Secret Draft 2"),
      );
      const pinnedMovingRevision = (await publicationRow(pinnedMoving))
        .revision_id;

      const aliceAnswer = await revisionView(alice, host.id, pinnedAt, "live");
      assert.deepEqual(
        aliceAnswer.stalePins.map((p) => [
          p.reference,
          p.kind,
          p.pinned.revisionId,
          p.pinned.publicationId,
          p.head.status,
          p.head.revisionId,
          p.head.publicationId,
        ]),
        [
          [
            `ws/${moving.id}`,
            "diagram",
            pinnedMovingRevision,
            pinnedMoving,
            "published",
            movedPublication.revision_id,
            movedPublication.id,
          ],
          [
            `ws/${secretDraft.id}`,
            "diagram",
            pinnedSecret,
            null,
            "draft",
            secretHead,
            null,
          ],
          // Listed by target document id, not by place in the text.
        ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
      );
      for (const p of aliceAnswer.stalePins)
        assert.ok(
          Date.parse(p.pinned.createdAt) < Date.parse(p.head.createdAt),
        );
      // The pinned view lists the same: the stale pins belong to the revision.
      assert.deepEqual(
        (await revisionView(alice, host.id, pinnedAt, "pinned")).stalePins,
        aliceAnswer.stalePins,
      );

      // Bob may save the host but not read Secret: no row names the Secret draft.
      const bobAnswer = await revisionView(bob, host.id, pinnedAt, "live");
      assert.deepEqual(
        bobAnswer.stalePins.map((p) => p.documentId),
        [moving.id],
      );
      assert.ok(!JSON.stringify(bobAnswer.stalePins).includes(secretDraft.id));
      assert.ok(!JSON.stringify(bobAnswer.stalePins).includes(secretHead));
      // Through the mounted route, the same answer.
      const routed = await get(
        bob,
        `/api/v1/documents/${host.id}/revisions/${pinnedAt}/references`,
      );
      assert.equal(routed.status, 200);
      assert.deepEqual(routed.body.stalePins, bobAnswer.stalePins);
      // Carol reads publications only, Frank nothing: the revision is not found for them.
      await rejectsWith(revisionView(carol, host.id, pinnedAt, "live"), [
        "not-found",
      ]);
      await rejectsWith(revisionView(frank, host.id, pinnedAt, "live"), [
        "not-found",
      ]);

      // Update pins: the head revision's stored text saved again unchanged, as one new
      // revision, pins the heads. The stored text carries the heading id the first save
      // added, and the re-save keeps it.
      const headText = async () =>
        (await revisionRow((await row(host.id)).head_revision_id)).text;
      const stored = await headText();
      assert.match(stored, /^# Doc \{#[^}]+\}$/m);
      const staleEtag = await etagOf(host.id);
      const repinned = await save(alice, host.id, stored);
      assert.notEqual(repinned, pinnedAt);
      assert.equal((await revisionRow(repinned)).text, stored);
      assert.deepEqual(
        (await revisionView(alice, host.id, repinned, "live")).stalePins,
        [],
      );
      const pinnedView = await revisionView(alice, host.id, repinned, "pinned");
      assert.deepEqual(
        pinnedView.embeds.map((e) => [e.status, e.target?.revisionId]),
        [
          ["published", movedPublication.revision_id],
          ["draft", secretHead],
          ["draft", steady.headRevisionId],
        ],
      );
      // The old revision still lists its stale pins: history is not rewritten.
      assert.equal(
        (await revisionView(alice, host.id, pinnedAt, "live")).stalePins.length,
        2,
      );
      // A save on the replaced ETag is the precondition failure the author reloads after.
      await rejectsWith(
        content.save({
          actor: alice,
          input: {
            expectedRevisionId: repinned,
            yaml: stored,
            schemaVersion: "1",
            summary: "Update pins",
          },
          documentId: host.id,
          ifMatch: staleEtag,
          requestId: randomUUID(),
        }),
        ["precondition-failed"],
      );

      // The review: submitted now, the moving diagram published again before approval. An
      // approval refuses a document that pins an unpublished draft (dependency-unpublished),
      // so the proposed text embeds the published diagram alone.
      const submitted = await save(alice, host.id, docText(diagram(moving.id)));
      const proposal = await review.submit({
        actor: alice,
        input: {
          targetDocumentId: host.id,
          submittedDocumentId: host.id,
          submittedRevisionId: submitted,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      assert.deepEqual(
        await resolution.proposalStalePins({
          actor: dave,
          proposalId: proposal.id,
        }),
        [],
      );
      await save(alice, moving.id, diagramText("Moved Again"), {
        reviewBasePublicationId: movedPublication.id,
      });
      const again = await publish(moving.id, movedPublication.id);
      const listed = await resolution.proposalStalePins({
        actor: dave,
        proposalId: proposal.id,
      });
      assert.deepEqual(
        listed.map((p) => [
          p.documentId,
          p.pinned.revisionId,
          p.head.revisionId,
        ]),
        [[moving.id, movedPublication.revision_id, again.revision_id]],
      );
      // Approved: a reader of the publication gets its references without any stale list.
      await review.approve({
        actor: dave,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: submitted,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({ actor: dave, proposalId: proposal.id })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      const hostPublication = (await row(host.id)).publication_id;
      assert.ok(hostPublication);
      const forCarol = await publicationView(carol, hostPublication, "live");
      assert.equal(Object.hasOwn(forCarol, "stalePins"), false);
      assert.equal(forCarol.embeds.length, 1);
      // Someone who may not read the proposal learns nothing of it.
      await rejectsWith(
        resolution.proposalStalePins({ actor: frank, proposalId: proposal.id }),
        ["not-found"],
      );

      // Update pins on the published host: its approved head pins the publication replaced since.
      assert.deepEqual(
        (await revisionView(alice, host.id, submitted, "live")).stalePins.map(
          (p) => p.documentId,
        ),
        [moving.id],
      );
      const propose = (revisionId) =>
        review.submit({
          actor: alice,
          input: {
            targetDocumentId: host.id,
            submittedDocumentId: host.id,
            submittedRevisionId: revisionId,
            expectedPublicationId: hostPublication,
            summary: "Update pins.",
          },
          requestId: randomUUID(),
        });
      // Saved without a base, the revision keeps its parent's (none): it cannot be proposed
      // against the current publication.
      const publishedText = await headText();
      const unbased = await save(alice, host.id, publishedText);
      await rejectsWith(propose(unbased), ["invalid-input"]);
      // Saved as the editor saves it, on the current publication: it can.
      const rebased = await save(alice, host.id, publishedText, {
        reviewBasePublicationId: hostPublication,
      });
      assert.equal((await revisionRow(rebased)).text, publishedText);
      assert.deepEqual(
        (await revisionView(alice, host.id, rebased, "live")).stalePins,
        [],
      );
      const repinProposal = await propose(rebased);
      assert.ok(repinProposal.id);
      assert.deepEqual(
        await resolution.proposalStalePins({
          actor: dave,
          proposalId: repinProposal.id,
        }),
        [],
      );
    },
  );
});
