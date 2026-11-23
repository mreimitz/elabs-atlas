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
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { yamlBoundsDiagnostics } from "../../server/managed/safe-yaml.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { personalFolders } from "./personal-folders.mjs";

/**
 * DG-443 on PostgreSQL: the publish paths a transaction double cannot reach honestly (they run
 * the whole approval, its plan of the parts a document names, and the folder publication's
 * snapshot) meet a stored revision past a YAML resource bound, as one stored before the DG-64
 * write bounds would be. Each such revision is written here directly (revisions are immutable:
 * replica role), after everything that saved it, so only the path under test reads it.
 *
 * a. `publishableHead`: a document's approval plans the Public part it names directly. The
 *    part's head (a draft above its publication) is past a bound: it is not published together
 *    (that would refuse the whole approval, 422); the document pins the part's publication.
 * b. `publicTwin` (copying along): a proposal into Public naming the author's own Personal
 *    diagram whose head is past a bound: the diagram is not copied or published, and the
 *    approval refuses as for a part nobody may publish (409, `dependency-unpublished`).
 * c. `publishServerRevision`: a server publication of a document with a stored draft past a
 *    bound above its publication publishes, and never hands that draft to its redraft edit.
 * d. A folder publication's create (`snapshotSources`): a request whose folder holds a diagram
 *    past a bound is refused, 422 with the bound's diagnostic, and nothing is stored.
 * e. DG-441 (`approve`): a proposal into a folder whose submitted revision is past a bound is
 *    refused, 422 with the bound's diagnostic, and nothing is published.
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
const diagramText = (title) =>
  `diagram: "1"\ntitle: ${title}\nkind: architecture\nnodes:\n  - id: a\n  - id: b\n`;
/** Within every bound but flow depth: 49 nested flow sequences (the bound is 48). */
const pastBound = (title) =>
  `${diagramText(title)}legacy: ${"[".repeat(49)}${"]".repeat(49)}\n`;
const part = (id) => `::diagram{ref=ws/${id}}`;
const ws = (id) => `ws/${id}`;
const rejectsWith = async (promise, codes) => {
  let caught;
  await assert.rejects(promise, (error) => {
    assert.ok(
      codes.includes(error.code),
      `${error.name}:${error.code} ${error.stack}`,
    );
    caught = error;
    return true;
  });
  return caught;
};
/** A refusal for a YAML bound: 422 with exactly the diagnostics a save of `yaml` gets. */
function assertBoundRefusal(error, kind, yaml, label) {
  assert.equal(error.code, "invalid-content", label);
  assert.equal(error.yamlLimit, true, label);
  assert.deepEqual(error.diagnostics, yamlBoundsDiagnostics(kind, yaml), label);
  assert.equal(error.diagnostics[0].code, "content-unreadable", label);
  assert.equal(publicError(writeError(error)).status, 422, label);
}

test("DG-443 on PostgreSQL: publish paths meet a stored revision past a YAML bound", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_publish_yaml_bound_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-publish-yaml-bound-"));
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
    return { actor };
  }
  // Bob is an ordinary signed-in person; Erin is an administrator.
  const bob = await employee("Bob"),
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
  const compatibility = {
    contentCompatibility: createContentCompatibility({ loadEngine }),
    catalogCompatibility: createCatalogCompatibility({ loadEngine }),
  };
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
  };
  const folders = createFolderServices({ ...settings, directory });
  // No automatic publish of a save in Public: a save leaves a draft.
  const content = createContentServices(settings);
  const review = createReviewServices({ ...settings, loadEngine });
  const publications = createFolderPublicationServices({
    ...settings,
    loadEngine,
    reviewServices: review,
    people: folders.people,
  });

  const row = async (id) =>
    (
      await db.query(
        "SELECT d.id,d.folder_id,d.publication_id,d.head_revision_id,d.published_as,d.version,p.revision_id AS published_revision_id FROM documents d LEFT JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
        [id],
      )
    ).rows[0];
  const pinsOf = async (revisionId) =>
    (
      await db.query(
        "SELECT reference,document_id,dependency_revision_id,source_publication_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const pinOf = async (revisionId, reference) =>
    (await pinsOf(revisionId)).find((pin) => pin.reference === reference);
  const publicationOf = async (proposalId) =>
    (
      await db.query(
        "SELECT id,document_id,revision_id FROM publications WHERE proposal_id=$1",
        [proposalId],
      )
    ).rows[0];
  const count = async (table) =>
    Number(
      (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n,
    );
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const create = async (who, folderId, title, kind, yaml) =>
    (
      await content.create({
        actor: who.actor,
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
  const save = async (who, id, yaml) => {
    const current = await row(id);
    return content.save({
      actor: who.actor,
      documentId: id,
      input: {
        expectedRevisionId: current.head_revision_id,
        yaml,
        schemaVersion: "1",
        summary: "Save",
        ...(current.publication_id
          ? { reviewBasePublicationId: current.publication_id }
          : {}),
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  };
  /**
   * Stores `text` as revision `revisionId`'s bytes, as a revision stored before DG-64 holds
   * text past a bound (no write path stores one now). The bound is checked first, so a change
   * of the limits cannot leave a case passing for the wrong reason.
   */
  async function storePastBound(revisionId, kind, text) {
    assert.notEqual(
      yamlBoundsDiagnostics(kind, text),
      null,
      "the text is past a bound",
    );
    await db.query("BEGIN");
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query(
      "UPDATE revisions SET source_bytes=convert_to($1,'UTF8'),content_hash=$2 WHERE id=$3",
      [text, `sha256:${sha(text)}`, revisionId],
    );
    await db.query("COMMIT");
  }
  /** A proposal of `documentId`'s head into folder `target`, or to a document. */
  async function submit(who, documentId, target) {
    const head = (await row(documentId)).head_revision_id;
    const proposal = await review.submit({
      actor: who.actor,
      input: {
        targetFolderId: target,
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    return { id: proposal.id, head, expected: null };
  }
  const approve = async (who, proposal) =>
    review.approve({
      actor: who.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: proposal.expected,
        submittedRevisionId: proposal.head,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: who.actor, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  const proposalStatus = async (id) =>
    (await db.query("SELECT status FROM proposals WHERE id=$1", [id])).rows[0]
      .status;

  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  const personal = async (who) =>
    Object.fromEntries(
      Object.entries(
        (
          await personalFolders(folders, {
            actor: who.actor,
            requestId: randomUUID(),
          })
        ).children,
      ).map(([slot, f]) => [slot, f.id]),
    );
  const erinPersonal = await personal(erin),
    bobPersonal = await personal(bob);

  await t.test(
    "a: a Public part whose draft head is past a bound is not published together; the document pins its publication",
    async () => {
      // The part, a draft in Public; the guide names it while it has no
      // publication, so the guide pins its head directly.
      const partDoc = await create(
        erin,
        pub["public-assets"],
        "Bound part",
        "diagram",
        diagramText("Bound part v1"),
      );
      const guide = await create(
        erin,
        erinPersonal["personal-documents"],
        "Bound guide",
        "doc",
        `# Bound guide\n\n${part(partDoc.id)}\n`,
      );
      const v1 = (await row(partDoc.id)).head_revision_id;
      const saved = await pinOf(
        (await row(guide.id)).head_revision_id,
        ws(partDoc.id),
      );
      assert.equal(saved.source_publication_id, null, "a direct pin");
      assert.equal(saved.dependency_revision_id, v1);
      // The part is published at a later revision, then drafted again; that
      // draft (its head) is past a bound.
      await save(erin, partDoc.id, diagramText("Bound part v2"));
      await review.publishPublicHead({
        actor: erin.actor,
        documentId: partDoc.id,
        requestId: randomUUID(),
      });
      const published = await row(partDoc.id);
      assert.notEqual(published.publication_id, null);
      assert.notEqual(published.published_revision_id, v1);
      await save(erin, partDoc.id, diagramText("Bound part v3"));
      const draft = await row(partDoc.id);
      assert.notEqual(draft.head_revision_id, draft.published_revision_id);
      const proposal = await submit(erin, guide.id, pub["public-assets"]);
      await storePastBound(
        draft.head_revision_id,
        "diagram",
        pastBound("Bound part v3"),
      );

      // The pin's head is not publishable (rule 2 of `draftPlan`); the
      // part's current publication stands for it (rule 3).
      await approve(erin, proposal);
      const approved = await publicationOf(proposal.id);
      assert.ok(approved, "the guide is published");
      const pin = await pinOf(approved.revision_id, ws(partDoc.id));
      assert.equal(pin.source_publication_id, published.publication_id);
      assert.equal(pin.dependency_revision_id, published.published_revision_id);
      // The part is as it was: its draft is not published.
      const after = await row(partDoc.id);
      assert.equal(after.publication_id, published.publication_id);
      assert.equal(after.head_revision_id, draft.head_revision_id);
    },
  );

  await t.test(
    "b: the author's Personal diagram past a bound is not copied along into Public",
    async () => {
      const sketch = await create(
        bob,
        bobPersonal["personal-diagrams"],
        "Bound sketch",
        "diagram",
        diagramText("Bound sketch"),
      );
      const notes = await create(
        bob,
        bobPersonal["personal-documents"],
        "Bound notes",
        "doc",
        `# Bound notes\n\n${part(sketch.id)}\n`,
      );
      const proposal = await submit(bob, notes.id, pub["public-assets"]);
      await storePastBound(
        (await row(sketch.id)).head_revision_id,
        "diagram",
        pastBound("Bound sketch"),
      );
      const documents = await count("documents"),
        published = await count("publications");

      const refused = await rejectsWith(approve(erin, proposal), [
        "dependency-unpublished",
      ]);
      const answer = publicError(writeError(refused));
      assert.equal(answer.status, 409);
      assert.equal(answer.code, "conflict");
      // Erin may not read Bob's Personal sketch, so the refusal never names it
      // (routes/domain.mjs: named only when the approver may read the part).
      assert.equal(answer.message, "Request conflicts with current state.");
      assert.doesNotMatch(answer.message, new RegExp(ws(sketch.id)));
      // All or nothing: no copy, no publication, the proposal still open.
      assert.equal(await count("documents"), documents);
      assert.equal(await count("publications"), published);
      const sketchNow = await row(sketch.id);
      assert.equal(sketchNow.published_as, null);
      assert.equal(sketchNow.publication_id, null);
      assert.equal(await proposalStatus(proposal.id), "submitted");
    },
  );

  await t.test(
    "c: a server publication never hands a stored draft past a bound to its redraft",
    async () => {
      const file = await create(
        erin,
        pub["public-assets"],
        "Server file",
        "diagram",
        diagramText("Server file v1"),
      );
      await review.publishPublicHead({
        actor: erin.actor,
        documentId: file.id,
        requestId: randomUUID(),
      });
      await save(erin, file.id, diagramText("Server file draft"));
      const before = await row(file.id);
      assert.notEqual(before.head_revision_id, before.published_revision_id);
      const draftText = pastBound("Server file draft");
      await storePastBound(before.head_revision_id, "diagram", draftText);
      const profile = {
        content:
          await compatibility.contentCompatibility.compatibilityProfile(),
        catalog:
          await compatibility.catalogCompatibility.compatibilityProfile(),
      };

      const given = [];
      const pubNow = await store.transaction(async (tx) => {
        const c = createServiceContext({ ...settings, loadEngine });
        const state = await c.authenticate(tx, erin.actor);
        return review.publishServerRevision(tx, erin.actor, state, {
          documentId: file.id,
          text: diagramText("Server file v2"),
          summary: "Server revision",
          details: { from: "starter-products", onBehalfOf: erin.actor.id },
          changes: { catalog: false },
          requestId: randomUUID(),
          profile,
          redraft: (from) => {
            given.push(from);
            return null;
          },
        });
      });
      assert.ok(pubNow, "the server revision is published");
      assert.deepEqual(given, [], "the draft past a bound is not redrafted");
      const after = await row(file.id);
      assert.equal(after.publication_id, pubNow.id);
      assert.equal(after.head_revision_id, after.published_revision_id);
    },
  );

  await t.test(
    "c (control): a server publication hands an in-bound stored draft to its redraft",
    async () => {
      const file = await create(
        erin,
        pub["public-assets"],
        "Server file in bounds",
        "diagram",
        diagramText("In bounds v1"),
      );
      await review.publishPublicHead({
        actor: erin.actor,
        documentId: file.id,
        requestId: randomUUID(),
      });
      await save(erin, file.id, diagramText("In bounds draft"));
      const profile = {
        content:
          await compatibility.contentCompatibility.compatibilityProfile(),
        catalog:
          await compatibility.catalogCompatibility.compatibilityProfile(),
      };
      const given = [];
      await store.transaction(async (tx) => {
        const c = createServiceContext({ ...settings, loadEngine });
        const state = await c.authenticate(tx, erin.actor);
        return review.publishServerRevision(tx, erin.actor, state, {
          documentId: file.id,
          text: diagramText("In bounds v2"),
          summary: "Server revision",
          details: { from: "starter-products", onBehalfOf: erin.actor.id },
          changes: { catalog: false },
          requestId: randomUUID(),
          profile,
          redraft: (from) => {
            given.push(from);
            return null;
          },
        });
      });
      assert.equal(given.length, 1);
      assert.match(given[0], /^title: In bounds draft$/m);
    },
  );

  await t.test(
    "d: a folder publication request whose folder holds a diagram past a bound is refused, storing nothing",
    async () => {
      const pack = (
        await folders.create({
          actor: bob.actor,
          input: {
            parentId: bobPersonal["personal-documents"],
            name: "Bound pack",
            accessMode: "inherited",
            grants: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const inside = await create(
        bob,
        pack.id,
        "Pack diagram",
        "diagram",
        diagramText("Pack diagram"),
      );
      const text = pastBound("Pack diagram");
      await storePastBound(
        (await row(inside.id)).head_revision_id,
        "diagram",
        text,
      );
      const stored = await count("folder_publications");

      const refused = await rejectsWith(
        publications.create({
          actor: bob.actor,
          input: {
            sourceFolderId: pack.id,
            destinationFolderId: pub["public-assets"],
          },
          requestId: randomUUID(),
        }),
        ["invalid-content"],
      );
      assertBoundRefusal(refused, "diagram", text, "folder publication create");
      assert.equal(await count("folder_publications"), stored);
    },
  );

  await t.test(
    "e: a proposal into a folder whose submitted revision is past a bound is refused, publishing nothing",
    async () => {
      const lone = await create(
        bob,
        bobPersonal["personal-diagrams"],
        "Lone diagram",
        "diagram",
        diagramText("Lone diagram"),
      );
      const proposal = await submit(bob, lone.id, pub["public-assets"]);
      const text = pastBound("Lone diagram");
      await storePastBound(proposal.head, "diagram", text);
      const documents = await count("documents");

      const refused = await rejectsWith(approve(erin, proposal), [
        "invalid-content",
      ]);
      assertBoundRefusal(refused, "diagram", text, "folder-target approval");
      assert.equal(await publicationOf(proposal.id), undefined);
      assert.equal(await count("documents"), documents);
      assert.equal(await proposalStatus(proposal.id), "submitted");
      assert.equal((await row(lone.id)).published_as, null);
    },
  );
});
