import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { createExportRecords } from "../../server/managed/export-records.mjs";
import { exportPartSet } from "../../server/managed/export-record-parts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  exportRecordRoutes,
  exportRecordsAdapter,
} from "../../server/managed/routes/export-records.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-141 step 1 on PostgreSQL: POST /api/v1/documents/{documentId}/export-records
 * records one document export with its parts and an audit row. Each format,
 * audience and view; nested include parts; a restricted part stored without
 * ids; the customer and audience read from the exported revision's front
 * matter; a part set that differs from the server's own resolution (409) and
 * an unreadable document or publication (404) write nothing; record rows and
 * parts refuse UPDATE and DELETE while a materialization row keeps its
 * schema 1 shape; a read-only session, a refused CSRF check and a missing
 * session write nothing; malformed bodies are 400.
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
const component = (title) =>
  `diagram: "1"\ntitle: ${title}\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`;

test("document export records on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_exports_${randomUUID().replaceAll("-", "")}`;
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
  const evidence = new Map();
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
    const actor = {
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
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  // Pat authors the parts, Dave approves; Ann owns the documents and reads
  // the vault; Eve reads the parts and Ann's publications, not the vault;
  // Mal reads nothing.
  const ann = await employee("Ann"),
    pat = await employee("Pat"),
    dave = await employee("Dave"),
    eve = await employee("Eve"),
    mal = await employee("Mal");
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
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const serviceConfig = {
    ...settings,
    administratorEvidence,
    directory,
    ...compatibility,
  };
  const records = createExportRecords(serviceConfig);
  const resolution = createDocumentResolution(serviceConfig);

  const grant = (tx, folderId, actor, role) =>
    tx.grants.add({
      folderId,
      tenantId,
      principalType: "user",
      objectId: actor.objectId,
      role,
    });
  /** A restricted folder Pat and Dave own, with further grants. */
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [pat.id, dave.id],
          accessMode: "restricted",
          audit: { actorId: pat.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          [pat, "folder-owner"],
          [dave, "folder-owner"],
          ...people,
        ])
          await grant(tx, f.id, actor, role);
        return f;
      },
      { policyMutation: true },
    );
  const partsFolder = await folder("Parts", [
      [ann, "contributor"],
      [eve, "reader"],
    ]),
    vault = await folder("Vault", [[ann, "reader"]]),
    desk = await folder("Desk", [
      [ann, "contributor"],
      [eve, "reader"],
    ]);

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
      version: (await row(id)).version,
    });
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
  const save = async (actor, id, text) =>
    content.save({
      actor,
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
  /** `by` (the head's author) proposes `documentId`'s head in place, Dave approves; the publication id. */
  async function publish(documentId, by = pat) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
      actor: by,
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
    return (await row(documentId)).publication_id;
  }
  const counts = async () =>
    (
      await db.query(
        `SELECT (SELECT count(*) FROM exports)::int AS exports,
                (SELECT count(*) FROM export_parts)::int AS parts,
                (SELECT count(*) FROM audit WHERE action='export.record')::int AS audits`,
      )
    ).rows[0];

  // The parts: a component in Parts, one in the vault, and a document in
  // Parts that embeds the first. Ann's customer document embeds the first
  // part, includes the document and embeds the vault part; her internal
  // document has no front matter.
  const part = await create(
      pat,
      partsFolder.id,
      "Part",
      "component",
      component("Part"),
    ),
    secret = await create(
      pat,
      vault.id,
      "Vault part",
      "component",
      component("Vault part"),
    );
  const partPub1 = await publish(part.id),
    secretPub = await publish(secret.id);
  const mid = await create(
    pat,
    partsFolder.id,
    "Middle",
    "doc",
    `# Middle\n\n::diagram{ref=ws/${part.id}}\n`,
  );
  const midPub = await publish(mid.id);
  const customerText = [
    "---",
    "kind: solution-design",
    "title: Acme design",
    "customer: Acme Corp",
    "audience: customer",
    "---",
    "# Acme design",
    "",
    `::diagram{ref=ws/${part.id}}`,
    "",
    `::include{ref=ws/${mid.id}}`,
    "",
    `::diagram{ref=ws/${secret.id}}`,
    "",
  ].join("\n");
  const annDoc = await create(ann, desk.id, "Acme design", "doc", customerText);
  const annPub = await publish(annDoc.id, ann);
  const annHead = (await row(annDoc.id)).head_revision_id;
  const notes = await create(
    ann,
    desk.id,
    "Ann notes",
    "doc",
    `# Ann notes\n\n::diagram{ref=ws/${part.id}}\n`,
  );
  const notesHead = (await row(notes.id)).head_revision_id;

  /** The part set `actor` sees for `source`, as the browser computes it. */
  async function partsFor(actor, source, audience, view = "live") {
    const references = source.publicationId
      ? await resolution.publicationReferences({
          actor,
          publicationId: source.publicationId,
          view,
        })
      : await resolution.revisionReferences({
          actor,
          documentId: source.documentId,
          revisionId: source.revisionId,
          view,
        });
    return exportPartSet(references, { audience });
  }

  const routes = compileRoutes([exportRecordRoutes]);
  const adapter = exportRecordsAdapter({ records });
  /** One POST through the mounted route: `{ status, body }` or the public error. */
  async function call(actor, documentId, payload, headers = {}, identity = {}) {
    const path = `/api/v1/documents/${documentId}/export-records`;
    const route = routes(path, "POST");
    assert.ok(route, path);
    const raw =
      typeof payload === "string" ? payload : JSON.stringify(payload ?? {});
    const req = Object.assign(Readable.from([Buffer.from(raw)]), {
      method: "POST",
      url: path,
      headersDistinct: {
        cookie: [`__Host-atlas_session=${"S".repeat(43)}`],
        origin: ["https://atlas.test"],
        "x-csrf-token": ["C".repeat(43)],
        "content-type": ["application/json"],
        ...headers,
      },
    });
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
        params: { documentId },
        requestId: "test-request",
        bodyLimit: route.maxBodyBytes,
        dependencies: {
          identity: {
            authenticate: async () => actor,
            authenticateUnsafe(input) {
              return unsafeThenAuthenticate(this, input);
            },
            assertUnsafe: async () => {},
            ...identity,
          },
          exportRecords: adapter,
        },
      });
      return { status: res.status, body: JSON.parse(res.body) };
    } catch (error) {
      return publicError(error);
    }
  }
  /** A call that must be refused and write nothing: `[status, code]`. */
  async function refused(...args) {
    const before = await counts();
    const r = await call(...args);
    assert.deepEqual(await counts(), before, "nothing written");
    return [r.status, r.code];
  }
  /** A record that must be created: the validated body; one audit row more. */
  async function recorded(actor, documentId, payload) {
    const before = await counts();
    const r = await call(actor, documentId, payload);
    assert.equal(r.status, 201, JSON.stringify(r));
    validateManagedModel("ExportRecord", r.body);
    const after = await counts();
    assert.deepEqual(after, {
      exports: before.exports + 1,
      parts: before.parts + r.body.parts.length,
      audits: before.audits + 1,
    });
    return r.body;
  }
  const storedParts = async (exportId) =>
    (
      await db.query(
        `SELECT depth, name, status, document_id AS "documentId",
                revision_id AS "revisionId", publication_id AS "publicationId"
           FROM export_parts WHERE export_id=$1 ORDER BY ordinal`,
        [exportId],
      )
    ).rows;
  const publicationRow = async (id) =>
    (await db.query("SELECT revision_id FROM publications WHERE id=$1", [id]))
      .rows[0];
  let customerRecordId;

  await t.test(
    "a revision export records its nested parts, audience and customer",
    async () => {
      const source = { documentId: annDoc.id, revisionId: annHead };
      const parts = await partsFor(ann, source, "customer");
      const p1 = await publicationRow(partPub1),
        m1 = await publicationRow(midPub),
        s1 = await publicationRow(secretPub);
      // Pre-order: the part, the include, the include's part one level
      // deeper, the vault part (Ann reads the vault).
      assert.deepEqual(parts, [
        {
          depth: 0,
          name: "diagram",
          status: "published",
          documentId: part.id,
          revisionId: p1.revision_id,
          publicationId: partPub1,
        },
        {
          depth: 0,
          name: "include",
          status: "published",
          documentId: mid.id,
          revisionId: m1.revision_id,
          publicationId: midPub,
        },
        {
          depth: 1,
          name: "diagram",
          status: "published",
          documentId: part.id,
          revisionId: p1.revision_id,
          publicationId: partPub1,
        },
        {
          depth: 0,
          name: "diagram",
          status: "published",
          documentId: secret.id,
          revisionId: s1.revision_id,
          publicationId: secretPub,
        },
      ]);
      const body = await recorded(ann, annDoc.id, {
        acknowledgeUngoverned: true,
        format: "markdown",
        audience: "customer",
        revisionId: annHead,
        parts,
      });
      customerRecordId = body.id;
      assert.deepEqual(
        { ...body, id: undefined, createdAt: undefined },
        {
          id: undefined,
          documentId: annDoc.id,
          format: "markdown",
          audience: "customer",
          view: "revision",
          partsView: "live",
          revisionId: annHead,
          publicationId: null,
          customer: "Acme Corp",
          createdAt: undefined,
          parts,
        },
      );
      assert.deepEqual(await storedParts(body.id), parts);
      const stored = (
        await db.query(
          `SELECT document_id, revision_id, subject_id, asset_id, expires_at,
                  format, audience, source_kind, parts_view, publication_id,
                  publication_document_id, customer, created_at
             FROM exports WHERE id=$1`,
          [body.id],
        )
      ).rows[0];
      assert.deepEqual(
        { ...stored, created_at: stored.created_at.toISOString() },
        {
          document_id: annDoc.id,
          revision_id: annHead,
          subject_id: ann.id,
          asset_id: null,
          expires_at: null,
          format: "markdown",
          audience: "customer",
          source_kind: "revision",
          parts_view: "live",
          publication_id: null,
          publication_document_id: null,
          customer: "Acme Corp",
          created_at: body.createdAt,
        },
      );
      const audit = (
        await db.query(
          "SELECT actor_id, resource_id, details FROM audit WHERE action='export.record' AND resource_id=$1",
          [body.id],
        )
      ).rows;
      assert.equal(audit.length, 1);
      assert.equal(audit[0].actor_id, ann.id);
      assert.deepEqual(audit[0].details, {
        documentId: annDoc.id,
        format: "markdown",
        audience: "customer",
        view: "revision",
        partsView: "live",
        revisionId: annHead,
        publicationId: null,
        parts: 4,
      });
      // The pinned view records its own set the same way.
      const pinned = await partsFor(ann, source, "customer", "pinned");
      const pinnedBody = await recorded(ann, annDoc.id, {
        acknowledgeUngoverned: true,
        format: "pdf",
        audience: "customer",
        revisionId: annHead,
        partsView: "pinned",
        parts: pinned,
      });
      assert.equal(pinnedBody.partsView, "pinned");
      assert.deepEqual(pinnedBody.parts, pinned);
    },
  );

  await t.test(
    "a publication export keeps a restricted part without ids",
    async () => {
      const parts = await partsFor(eve, { publicationId: annPub }, "customer");
      // Eve cannot read the vault part: only its status is recorded.
      assert.deepEqual(parts.at(-1), {
        depth: 0,
        name: "diagram",
        status: "restricted",
        documentId: null,
        revisionId: null,
        publicationId: null,
      });
      assert.equal(parts.length, 4);
      const body = await recorded(eve, annDoc.id, {
        acknowledgeUngoverned: true,
        format: "pdf",
        audience: "customer",
        publicationId: annPub,
        parts,
      });
      assert.equal(body.view, "publication");
      assert.equal(body.publicationId, annPub);
      assert.equal(body.revisionId, (await publicationRow(annPub)).revision_id);
      assert.equal(body.customer, "Acme Corp");
      assert.deepEqual(await storedParts(body.id), parts);
      const stored = (
        await db.query(
          "SELECT document_id, revision_id, publication_id, publication_document_id, source_kind FROM exports WHERE id=$1",
          [body.id],
        )
      ).rows[0];
      assert.deepEqual(stored, {
        document_id: annDoc.id,
        revision_id: body.revisionId,
        publication_id: annPub,
        publication_document_id: annDoc.id,
        source_kind: "publication",
      });
      // Nothing of the vault part reaches the record.
      const text = JSON.stringify(await storedParts(body.id));
      assert.ok(!text.includes(secret.id) && !text.includes(secretPub));
      // The approved view of the publication.
      const approved = await partsFor(
        eve,
        { publicationId: annPub },
        "customer",
        "approved",
      );
      const approvedBody = await recorded(eve, annDoc.id, {
        acknowledgeUngoverned: true,
        format: "markdown",
        audience: "customer",
        publicationId: annPub,
        partsView: "approved",
        parts: approved,
      });
      assert.equal(approvedBody.partsView, "approved");
    },
  );

  await t.test(
    "an internal document records audience internal and no customer",
    async () => {
      const source = { documentId: notes.id, revisionId: notesHead };
      const parts = await partsFor(ann, source, "internal");
      for (const format of ["pdf", "markdown"]) {
        const body = await recorded(ann, notes.id, {
          acknowledgeUngoverned: true,
          format,
          audience: "internal",
          revisionId: notesHead,
          parts,
        });
        assert.equal(body.audience, "internal");
        assert.equal(body.customer, null);
        assert.equal(body.format, format);
        assert.equal(body.parts.length, 1);
      }
      // The audience is the front matter's, never the caller's choice.
      assert.deepEqual(
        await refused(ann, notes.id, {
          acknowledgeUngoverned: true,
          format: "pdf",
          audience: "customer",
          revisionId: notesHead,
          parts,
        }),
        [400, "invalid-request"],
      );
    },
  );

  await t.test("a differing part set is 409 and writes nothing", async () => {
    const source = { documentId: annDoc.id, revisionId: annHead };
    const parts = await partsFor(ann, source, "customer");
    const body = (list) => ({
      acknowledgeUngoverned: true,
      format: "pdf",
      audience: "customer",
      revisionId: annHead,
      parts: list,
    });
    for (const list of [
      parts.slice(1),
      [...parts].reverse(),
      [...parts, parts[0]],
      parts.map((p, i) =>
        i === 3
          ? {
              ...p,
              status: "restricted",
              documentId: null,
              revisionId: null,
              publicationId: null,
            }
          : p,
      ),
    ])
      assert.deepEqual(await refused(ann, annDoc.id, body(list)), [
        409,
        "export-parts-changed",
      ]);
    // A part republished after the browser rendered: 409, then the new set.
    await save(pat, part.id, component("Part two"));
    const partPub2 = await publish(part.id);
    assert.deepEqual(await refused(ann, annDoc.id, body(parts)), [
      409,
      "export-parts-changed",
    ]);
    const fresh = await partsFor(ann, source, "customer");
    assert.equal(fresh[0].publicationId, partPub2);
    await recorded(ann, annDoc.id, body(fresh));
  });

  await t.test(
    "an unreadable document or publication is 404 and writes nothing",
    async () => {
      const parts = await partsFor(
        ann,
        { documentId: annDoc.id, revisionId: annHead },
        "customer",
      );
      const byRevision = {
        acknowledgeUngoverned: true,
        format: "pdf",
        audience: "customer",
        revisionId: annHead,
        parts,
      };
      assert.deepEqual(await refused(mal, annDoc.id, byRevision), [
        404,
        "not-found",
      ]);
      assert.deepEqual(
        await refused(mal, annDoc.id, {
          ...byRevision,
          revisionId: undefined,
          publicationId: annPub,
        }),
        [404, "not-found"],
      );
      assert.deepEqual(await refused(ann, randomUUID(), byRevision), [
        404,
        "not-found",
      ]);
      // A revision of another document, a publication of another document.
      assert.deepEqual(await refused(ann, notes.id, byRevision), [
        404,
        "not-found",
      ]);
      assert.deepEqual(
        await refused(ann, notes.id, {
          ...byRevision,
          revisionId: undefined,
          publicationId: annPub,
        }),
        [404, "not-found"],
      );
      // A personal API key is not a browser session.
      assert.deepEqual(
        await refused(
          { ...ann, credential: { kind: "api-key", id: randomUUID() } },
          annDoc.id,
          byRevision,
        ),
        [404, "not-found"],
      );
    },
  );

  await t.test(
    "a read-only session, a refused CSRF check or no session writes nothing",
    async () => {
      const parts = await partsFor(
        ann,
        { documentId: annDoc.id, revisionId: annHead },
        "customer",
      );
      const payload = {
        acknowledgeUngoverned: true,
        format: "pdf",
        audience: "customer",
        revisionId: annHead,
        parts,
      };
      // Directory-outage grace: the session may read, not write.
      assert.deepEqual(
        await refused(
          { ...ann, writableUntil: Date.now() - 1 },
          annDoc.id,
          payload,
        ),
        [503, "session-read-only"],
      );
      assert.deepEqual(
        await refused(
          ann,
          annDoc.id,
          payload,
          {},
          {
            assertUnsafe: async () => {
              throw new IdentityError("csrf-invalid");
            },
          },
        ),
        [403, "csrf-invalid"],
      );
      assert.deepEqual(await refused(ann, annDoc.id, payload, { cookie: [] }), [
        401,
        "authentication-required",
      ]);
      assert.deepEqual(
        await refused(ann, annDoc.id, payload, {
          "idempotency-key": [randomUUID()],
        }),
        [400, "invalid-request"],
      );
    },
  );

  await t.test("malformed bodies are 400 and write nothing", async () => {
    const parts = await partsFor(
      ann,
      { documentId: annDoc.id, revisionId: annHead },
      "customer",
    );
    const good = {
      acknowledgeUngoverned: true,
      format: "pdf",
      audience: "customer",
      revisionId: annHead,
      parts,
    };
    const without = (key) =>
      Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));
    for (const payload of [
      without("acknowledgeUngoverned"),
      { ...good, acknowledgeUngoverned: "yes" },
      { ...good, format: "docx" },
      { ...good, audience: "public" },
      { ...good, publicationId: annPub },
      without("revisionId"),
      { ...good, revisionId: "not-a-uuid" },
      { ...good, partsView: "approved" },
      { ...good, partsView: null },
      { ...good, partsView: 1 },
      { ...good, extra: 1 },
      without("parts"),
      { ...good, parts: [{ ...parts[0], extra: 1 }] },
      { ...good, parts: [{ ...parts[0], status: "restricted" }] },
      "[]",
      "not json",
    ])
      assert.deepEqual(await refused(ann, annDoc.id, payload), [
        400,
        "invalid-request",
      ]);
  });

  /** Ann's private copy of her design's current publication. */
  const copyOfDesign = async () =>
    (
      await content.copy({
        actor: ann,
        input: {
          sourcePublicationId: (await row(annDoc.id)).publication_id,
        },
        requestId: randomUUID(),
      })
    ).value.documentId;
  const saveCopy = async (id, text) =>
    content.save({
      actor: ann,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });

  await t.test(
    "a publication approved from a private copy records the copy's revision and the published document",
    async () => {
      const copyId = await copyOfDesign();
      await saveCopy(
        copyId,
        customerText.replace("customer: Acme Corp", "customer: Acme Copy Ltd"),
      );
      const copyHead = (await row(copyId)).head_revision_id;
      const expectedPublicationId = (await row(annDoc.id)).publication_id;
      const proposal = await review.submit({
        actor: ann,
        input: {
          targetDocumentId: annDoc.id,
          submittedDocumentId: copyId,
          submittedRevisionId: copyHead,
          expectedPublicationId,
          summary: "From the copy.",
        },
        requestId: randomUUID(),
      });
      await review.approve({
        actor: dave,
        proposalId: proposal.id,
        input: {
          expectedPublicationId,
          submittedRevisionId: copyHead,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({ actor: dave, proposalId: proposal.id })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      const fromCopy = (await row(annDoc.id)).publication_id;
      assert.notEqual(fromCopy, expectedPublicationId);
      const source = (
        await db.query(
          "SELECT document_id, revision_document_id, revision_id FROM publications WHERE id=$1",
          [fromCopy],
        )
      ).rows[0];
      assert.deepEqual(source, {
        document_id: annDoc.id,
        revision_document_id: copyId,
        revision_id: copyHead,
      });
      // Eve reads the published document, not Ann's private copy.
      const parts = await partsFor(
        eve,
        { publicationId: fromCopy },
        "customer",
      );
      const body = await recorded(eve, annDoc.id, {
        acknowledgeUngoverned: true,
        format: "markdown",
        audience: "customer",
        publicationId: fromCopy,
        parts,
      });
      assert.deepEqual(
        { ...body, id: undefined, createdAt: undefined },
        {
          id: undefined,
          documentId: annDoc.id,
          format: "markdown",
          audience: "customer",
          view: "publication",
          partsView: "live",
          revisionId: copyHead,
          publicationId: fromCopy,
          customer: "Acme Copy Ltd",
          createdAt: undefined,
          parts,
        },
      );
      const stored = (
        await db.query(
          "SELECT document_id, revision_id, publication_id, publication_document_id, source_kind, customer FROM exports WHERE id=$1",
          [body.id],
        )
      ).rows[0];
      assert.deepEqual(stored, {
        document_id: copyId,
        revision_id: copyHead,
        publication_id: fromCopy,
        publication_document_id: annDoc.id,
        source_kind: "publication",
        customer: "Acme Copy Ltd",
      });
      // The copy's own id is not a document this publication belongs to.
      assert.deepEqual(
        await refused(eve, copyId, {
          acknowledgeUngoverned: true,
          format: "markdown",
          audience: "customer",
          publicationId: fromCopy,
          parts,
        }),
        [404, "not-found"],
      );
    },
  );

  await t.test(
    "a resolution of more than 2000 parts is 400 and writes nothing",
    async () => {
      // A private draft keeps up to 2000 directives past the embed budget;
      // the include's own part takes the resolution to 2001 parts.
      const copyId = await copyOfDesign();
      await saveCopy(
        copyId,
        [
          "# Big",
          "",
          `::include{ref=ws/${mid.id}}`,
          ...Array.from({ length: 1999 }, () => `::diagram{ref=ws/${part.id}}`),
          "",
        ].join("\n"),
      );
      const copyHead = (await row(copyId)).head_revision_id;
      const references = await resolution.revisionReferences({
        actor: ann,
        documentId: copyId,
        revisionId: copyHead,
        view: "live",
      });
      assert.equal(references.embeds.length, 2000);
      assert.equal(references.embeds[0].embeds.length, 1);
      assert.throws(
        () => exportPartSet(references, { audience: "internal" }),
        RangeError,
      );
      assert.deepEqual(
        await refused(ann, copyId, {
          acknowledgeUngoverned: true,
          format: "pdf",
          audience: "internal",
          revisionId: copyHead,
          parts: [],
        }),
        [400, "invalid-request"],
      );
    },
  );

  await t.test(
    "records and parts refuse UPDATE and DELETE; a materialization row keeps its shape",
    async () => {
      assert.ok(customerRecordId);
      for (const sql of [
        "UPDATE exports SET format='pdf' WHERE id=$1",
        "UPDATE exports SET customer=NULL WHERE id=$1",
        "DELETE FROM exports WHERE id=$1",
        "UPDATE export_parts SET depth=depth WHERE export_id=$1",
        "DELETE FROM export_parts WHERE export_id=$1",
      ])
        await assert.rejects(db.query(sql, [customerRecordId]), (error) => {
          assert.equal(error.code, "23514", `${sql}: ${error.message}`);
          return true;
        });
      // Parts are sealed to the record's creation transaction: a later
      // transaction adds no part, even a well-formed one; a record cannot
      // claim another transaction; neither table may be truncated.
      const sealed = (pattern) => (error) => {
        assert.equal(error.code, "23514", error.message);
        assert.match(error.message, pattern);
        return true;
      };
      await assert.rejects(
        db.query(
          `INSERT INTO export_parts (export_id, ordinal, depth, name, status)
           VALUES ($1, 50, 0, 'diagram', 'restricted')`,
          [customerRecordId],
        ),
        sealed(/export parts sealed/),
      );
      await assert.rejects(
        db.query(
          `INSERT INTO exports (id, document_id, revision_id, subject_id, format, audience, source_kind, parts_view, created_at, creation_xid)
           VALUES ($1, $2, $3, $4, 'pdf', 'internal', 'revision', 'live', now(), '1'::xid8)`,
          [randomUUID(), notes.id, notesHead, ann.id],
        ),
        sealed(/creation transaction/),
      );
      for (const sql of [
        "TRUNCATE export_parts",
        "TRUNCATE export_part_seals",
        "TRUNCATE exports, export_parts, export_part_seals",
      ])
        await assert.rejects(db.query(sql), sealed(/./));
      // Within one transaction a record and its parts are written together.
      await db.query("BEGIN");
      try {
        const own = randomUUID();
        await db.query(
          `INSERT INTO exports (id, document_id, revision_id, subject_id, format, audience, source_kind, parts_view, created_at)
           VALUES ($1, $2, $3, $4, 'pdf', 'internal', 'revision', 'live', now())`,
          [own, notes.id, notesHead, ann.id],
        );
        await db.query(
          `INSERT INTO export_parts (export_id, ordinal, depth, name, status)
           VALUES ($1, 0, 0, 'diagram', 'restricted')`,
          [own],
        );
      } finally {
        await db.query("ROLLBACK");
      }
      // A schema 1 materialization row: expires_at required, no record
      // column, and still mutable.
      const materialization = randomUUID();
      await db.query(
        `INSERT INTO exports (id, document_id, revision_id, subject_id, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '1 hour')`,
        [materialization, notes.id, notesHead, ann.id],
      );
      await db.query(
        "UPDATE exports SET expires_at = expires_at + interval '1 minute' WHERE id=$1",
        [materialization],
      );
      await db.query("DELETE FROM exports WHERE id=$1", [materialization]);
      for (const [sql, values] of [
        // A materialization row without an expiry.
        [
          "INSERT INTO exports (id, document_id, revision_id, subject_id) VALUES ($1, $2, $3, $4)",
          [randomUUID(), notes.id, notesHead, ann.id],
        ],
        // A record with an expiry.
        [
          `INSERT INTO exports (id, document_id, revision_id, subject_id, expires_at, format, audience, source_kind, parts_view, created_at)
           VALUES ($1, $2, $3, $4, now(), 'pdf', 'internal', 'revision', 'live', now())`,
          [randomUUID(), notes.id, notesHead, ann.id],
        ],
        // A publication record without its publication.
        [
          `INSERT INTO exports (id, document_id, revision_id, subject_id, format, audience, source_kind, parts_view, created_at)
           VALUES ($1, $2, $3, $4, 'pdf', 'internal', 'publication', 'live', now())`,
          [randomUUID(), notes.id, notesHead, ann.id],
        ],
        // A restricted part with an id.
        [
          `INSERT INTO export_parts (export_id, ordinal, depth, name, status, document_id)
           VALUES ($1, 99, 0, 'diagram', 'restricted', $2)`,
          [customerRecordId, part.id],
        ],
        // A draft part with a publication.
        [
          `INSERT INTO export_parts (export_id, ordinal, depth, name, status, document_id, revision_id, publication_id)
           VALUES ($1, 98, 0, 'diagram', 'draft', $2, $3, $4)`,
          [
            customerRecordId,
            part.id,
            (await publicationRow(partPub1)).revision_id,
            partPub1,
          ],
        ],
      ])
        await assert.rejects(db.query(sql, values), (error) => {
          assert.equal(error.code, "23514", `${sql}: ${error.message}`);
          return true;
        });
      // A publication record whose revision is not the publication's.
      await assert.rejects(
        db.query(
          `INSERT INTO exports (id, document_id, revision_id, subject_id, format, audience, source_kind, parts_view, publication_id, publication_document_id, created_at)
           VALUES ($1, $2, $3, $4, 'pdf', 'internal', 'publication', 'live', $5, $6, now())`,
          [randomUUID(), notes.id, notesHead, ann.id, annPub, annDoc.id],
        ),
        (error) => {
          assert.equal(error.code, "23503", error.message);
          return true;
        },
      );
    },
  );

  // The statements below run as the schema's owner (the role that ran the
  // migrations), so a trigger or a key refuses them, never a missing grant.
  const refusedBy = (code, test) => (error) => {
    assert.equal(error.code, code, error.message);
    if (test instanceof RegExp) assert.match(error.message, test);
    else assert.equal(error.constraint, test, error.message);
    return true;
  };
  const insertRecord = (id) =>
    db.query(
      `INSERT INTO exports (id, document_id, revision_id, subject_id, format, audience, source_kind, parts_view, created_at)
       VALUES ($1, $2, $3, $4, 'pdf', 'internal', 'revision', 'live', now())`,
      [id, notes.id, notesHead, ann.id],
    );
  const restrictedPart = (client, id, ordinal) =>
    client.query(
      `INSERT INTO export_parts (export_id, ordinal, depth, name, status)
       VALUES ($1, $2, 0, 'diagram', 'restricted')`,
      [id, ordinal],
    );
  const ownsExports = async () =>
    (
      await db.query(
        "SELECT tableowner = current_user AS owner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'exports'",
      )
    ).rows[0].owner;

  await t.test(
    "an UPDATE never makes a materialization row a record, nor changes its creation_xid",
    async () => {
      assert.equal(await ownsExports(), true);
      const id = randomUUID();
      await db.query(
        `INSERT INTO exports (id, document_id, revision_id, subject_id, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '1 hour')`,
        [id, notes.id, notesHead, ann.id],
      );
      // Every record column at once, so the record shape CHECK holds and
      // only the trigger can refuse.
      await assert.rejects(
        db.query(
          `UPDATE exports SET format='pdf', audience='internal', source_kind='revision',
                  parts_view='live', created_at=now(), expires_at=NULL
            WHERE id=$1`,
          [id],
        ),
        refusedBy("23514", /written only by insert/),
      );
      await assert.rejects(
        db.query("UPDATE exports SET creation_xid='1'::xid8 WHERE id=$1", [id]),
        refusedBy("23514", /creation_xid is immutable/),
      );
      const kept = (
        await db.query(
          "SELECT format, creation_xid <> '1'::xid8 AS xid FROM exports WHERE id=$1",
          [id],
        )
      ).rows[0];
      assert.deepEqual(kept, { format: null, xid: true });
      // Its schema 1 columns stay mutable, and it may still be deleted.
      await db.query(
        "UPDATE exports SET expires_at = expires_at + interval '1 minute', creation_xid = creation_xid WHERE id=$1",
        [id],
      );
      await db.query("DELETE FROM exports WHERE id=$1", [id]);
    },
  );

  await t.test(
    "a committed record takes no part, even in a transaction that reuses its creation xid",
    async () => {
      assert.equal(await ownsExports(), true);
      const id = randomUUID();
      await db.query("BEGIN");
      try {
        await insertRecord(id);
        await restrictedPart(db, id, 0);
        await db.query("COMMIT");
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      }
      // xids repeat after a logical restore into a fresh cluster. Stand-in:
      // a later transaction's xid is written onto the committed record (in
      // replica mode, past the record's immutability trigger), so the
      // record claims that transaction.
      const later = new pg.Client({ connectionString: url.href });
      await later.connect();
      try {
        await later.query("BEGIN");
        const { xid } = (
          await later.query("SELECT pg_current_xact_id()::text AS xid")
        ).rows[0];
        await db.query("BEGIN");
        try {
          await db.query("SET LOCAL session_replication_role = replica");
          await db.query(
            "UPDATE exports SET creation_xid = $2::xid8 WHERE id=$1",
            [id, xid],
          );
          await db.query("COMMIT");
        } catch (error) {
          await db.query("ROLLBACK");
          throw error;
        }
        assert.equal(
          (
            await later.query(
              "SELECT creation_xid = pg_current_xact_id() AS reused FROM exports WHERE id=$1",
              [id],
            )
          ).rows[0].reused,
          true,
        );
        await assert.rejects(
          restrictedPart(later, id, 1),
          refusedBy("23514", /export parts sealed/),
        );
        await later.query("ROLLBACK");
      } finally {
        await later.end();
      }
      assert.deepEqual(
        (
          await db.query(
            "SELECT ordinal FROM export_parts WHERE export_id=$1 ORDER BY ordinal",
            [id],
          )
        ).rows,
        [{ ordinal: 0 }],
      );
      // The seal was closed by the commit, not before it, and stays closed.
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM export_part_seals WHERE export_id=$1",
            [id],
          )
        ).rows[0].n,
        1,
      );
      await db.query("BEGIN");
      try {
        const open = randomUUID();
        await insertRecord(open);
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int AS n FROM export_part_seals WHERE export_id=$1",
              [open],
            )
          ).rows[0].n,
          0,
        );
      } finally {
        await db.query("ROLLBACK");
      }
      for (const sql of [
        "UPDATE export_part_seals SET export_id = export_id WHERE export_id=$1",
        "DELETE FROM export_part_seals WHERE export_id=$1",
      ])
        await assert.rejects(
          db.query(sql, [id]),
          refusedBy("23514", /immutable/),
        );
      // A seal is written only in its record's creation transaction.
      await assert.rejects(
        db.query("INSERT INTO export_part_seals (export_id) VALUES ($1)", [
          customerRecordId,
        ]),
        refusedBy("23514", /seal requires creation transaction/),
      );
    },
  );

  await t.test(
    "a part names the revision of its own publication, or of its own document for a draft",
    async () => {
      assert.equal(await ownsExports(), true);
      const p1 = await publicationRow(partPub1);
      const partHead = (await row(part.id)).head_revision_id;
      await db.query("BEGIN");
      try {
        const id = randomUUID();
        await insertRecord(id);
        let ordinal = 0;
        const insertPart = (status, documentId, revisionId, publicationId) =>
          db.query(
            `INSERT INTO export_parts (export_id, ordinal, depth, name, status, document_id, revision_id, publication_id)
             VALUES ($1, $2, 0, 'diagram', $3, $4, $5, $6)`,
            [id, ordinal++, status, documentId, revisionId, publicationId],
          );
        // The exact identities are accepted.
        await insertPart("published", part.id, p1.revision_id, partPub1);
        await insertPart("withdrawn", part.id, p1.revision_id, partPub1);
        await insertPart("draft", part.id, partHead, null);
        for (const [status, documentId, revisionId, publicationId, key] of [
          // A revision that is not the publication's (another document's).
          [
            "published",
            part.id,
            notesHead,
            partPub1,
            "export_part_publication",
          ],
          [
            "withdrawn",
            part.id,
            notesHead,
            partPub1,
            "export_part_publication",
          ],
          // The publication under another document.
          [
            "published",
            notes.id,
            p1.revision_id,
            partPub1,
            "export_part_publication",
          ],
          // A draft whose revision belongs to another document.
          ["draft", part.id, notesHead, null, "export_part_draft_revision"],
          ["draft", notes.id, partHead, null, "export_part_draft_revision"],
        ]) {
          await db.query("SAVEPOINT part");
          await assert.rejects(
            insertPart(status, documentId, revisionId, publicationId),
            refusedBy("23503", key),
          );
          await db.query("ROLLBACK TO SAVEPOINT part");
        }
      } finally {
        await db.query("ROLLBACK");
      }
    },
  );

  await t.test(
    "DG-145: a document's `ws/` images are recorded as image parts, in canonical order",
    async () => {
      // An image object as the upload path stores it, and a published Image
      // asset (Pat's, Dave approves) linking it.
      async function imageAsset(folderId, title) {
        const objectId = randomUUID(),
          objectKey = `image/${randomUUID()}`,
          bytes = randomBytes(64),
          hash = `sha256:${sha(bytes)}`;
        await db.query(
          "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
          [objectId, objectKey, hash, bytes.length],
        );
        await db.query(
          "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
          [objectKey, bytes],
        );
        const created = (
          await content.createImage({
            actor: pat,
            folderId,
            title,
            descriptor: `asset: ${hash}\ntitle: ${title}\nalt: ${title} picture\n`,
            assetId: objectId,
            requestId: randomUUID(),
          })
        ).value;
        return { id: created.id, publicationId: await publish(created.id) };
      }
      const shown = await imageAsset(partsFolder.id, "Shown"),
        inner = await imageAsset(partsFolder.id, "Inner"),
        hidden = await imageAsset(vault.id, "Hidden");
      const figure = await create(
        pat,
        partsFolder.id,
        "Figure",
        "component",
        component("Figure"),
      );
      const figurePub = await publish(figure.id);
      // An included document whose own text shows an image.
      const chapter = await create(
        pat,
        partsFolder.id,
        "Chapter",
        "doc",
        `# Chapter\n\n![Inner](ws/${inner.id})\n\n::diagram{ref=ws/${figure.id}}\n`,
      );
      const chapterPub = await publish(chapter.id);
      // Ann's document: the vault image first, then the include, a second
      // use of the same image (listed once), the Parts image and a figure.
      const text = [
        "---",
        "kind: solution-design",
        "title: Pictures",
        "customer: Acme Corp",
        "audience: internal",
        "---",
        "# Pictures",
        "",
        `![Hidden](ws/${hidden.id})`,
        "",
        `::include{ref=ws/${chapter.id}}`,
        "",
        `![Hidden again](ws/${hidden.id}) and ![Shown](ws/${shown.id})`,
        "",
        `::diagram{ref=ws/${figure.id}}`,
        "",
      ].join("\n");
      const pictures = await create(ann, desk.id, "Pictures", "doc", text);
      const picturesPub = await publish(pictures.id, ann);
      const picturesHead = (await row(pictures.id)).head_revision_id;
      const readable = async (depth, name, documentId, publicationId) => ({
        depth,
        name,
        status: "published",
        documentId,
        revisionId: (await publicationRow(publicationId)).revision_id,
        publicationId,
      });
      const unreadable = (depth, name) => ({
        depth,
        name,
        status: "restricted",
        documentId: null,
        revisionId: null,
        publicationId: null,
      });
      // Each text's embeds first, in pre-order; then its own images: the
      // chapter's at depth 1 after its figure, the document's at depth 0
      // after every embed, in order of first use.
      const head = [
        await readable(0, "include", chapter.id, chapterPub),
        await readable(1, "diagram", figure.id, figurePub),
        await readable(1, "image", inner.id, inner.publicationId),
        await readable(0, "diagram", figure.id, figurePub),
      ];
      const shownPart = await readable(
        0,
        "image",
        shown.id,
        shown.publicationId,
      );

      // Ann reads the vault: every image is readable. A Markdown export of
      // her revision.
      const annParts = [
        ...head,
        await readable(0, "image", hidden.id, hidden.publicationId),
        shownPart,
      ];
      assert.deepEqual(
        await partsFor(
          ann,
          { documentId: pictures.id, revisionId: picturesHead },
          "internal",
        ),
        annParts,
      );
      const annBody = await recorded(ann, pictures.id, {
        acknowledgeUngoverned: true,
        format: "markdown",
        audience: "internal",
        revisionId: picturesHead,
        parts: annParts,
      });
      assert.deepEqual(annBody.parts, annParts);
      assert.deepEqual(await storedParts(annBody.id), annParts);

      // Eve does not read the vault: its image is a restricted part, with
      // no id, in its place. A Markdown and a PDF export of the publication.
      const eveParts = [...head, unreadable(0, "image"), shownPart];
      assert.deepEqual(
        await partsFor(eve, { publicationId: picturesPub }, "internal"),
        eveParts,
      );
      for (const format of ["markdown", "pdf"]) {
        const body = await recorded(eve, pictures.id, {
          acknowledgeUngoverned: true,
          format,
          audience: "internal",
          publicationId: picturesPub,
          parts: eveParts,
        });
        assert.deepEqual(await storedParts(body.id), eveParts);
        const stored = JSON.stringify(await storedParts(body.id));
        assert.ok(
          !stored.includes(hidden.id) && !stored.includes(hidden.publicationId),
        );
      }
      // The same parts without the images (as before DG-145), or with the
      // document's images before its embeds, are a different set: 409.
      for (const parts of [
        eveParts.filter((part) => part.name !== "image"),
        [...eveParts.slice(4), ...eveParts.slice(0, 4)],
      ])
        assert.deepEqual(
          await refused(eve, pictures.id, {
            acknowledgeUngoverned: true,
            format: "pdf",
            audience: "internal",
            publicationId: picturesPub,
            parts,
          }),
          [409, "export-parts-changed"],
        );
    },
  );

  await t.test(
    "DG-58: a diagram download is recorded as internal, by its pins, with no parts",
    async () => {
      const diagram = await create(
        ann,
        desk.id,
        "Ann picture",
        "component",
        component("Ann picture"),
      );
      const diagramHead = (await row(diagram.id)).head_revision_id;
      const diagramPub = await publish(diagram.id, ann);
      for (const format of ["png", "svg", "html"])
        for (const [source, view] of [
          [{ revisionId: diagramHead }, "pinned"],
          [{ publicationId: diagramPub }, "approved"],
        ]) {
          const body = await recorded(ann, diagram.id, {
            acknowledgeUngoverned: true,
            format,
            ...source,
          });
          assert.equal(body.format, format);
          assert.equal(body.audience, "internal");
          assert.equal(body.partsView, view);
          assert.equal(body.customer, null);
          assert.deepEqual(body.parts, []);
          const stored = (
            await db.query(
              "SELECT format, audience, parts_view, source_kind FROM exports WHERE id=$1",
              [body.id],
            )
          ).rows[0];
          assert.deepEqual(stored, {
            format,
            audience: "internal",
            parts_view: view,
            source_kind: source.revisionId ? "revision" : "publication",
          });
          assert.deepEqual(await storedParts(body.id), []);
        }
      const picture = {
        acknowledgeUngoverned: true,
        format: "svg",
        revisionId: diagramHead,
      };
      // A Markdown document is not a picture; a picture takes no audience,
      // parts or partsView; nor an unacknowledged one.
      assert.deepEqual(
        await refused(ann, annDoc.id, { ...picture, revisionId: annHead }),
        [400, "invalid-request"],
      );
      for (const extra of [
        { audience: "internal" },
        { parts: [] },
        { partsView: "pinned" },
        { acknowledgeUngoverned: false },
      ])
        assert.deepEqual(
          await refused(ann, diagram.id, { ...picture, ...extra }),
          [400, "invalid-request"],
        );
      // Mal does not read Ann's desk; another document's revision is not found.
      assert.deepEqual(await refused(mal, diagram.id, picture), [
        404,
        "not-found",
      ]);
      assert.deepEqual(
        await refused(ann, diagram.id, { ...picture, revisionId: annHead }),
        [404, "not-found"],
      );
      // DG-560: a PDF without an audience is a chart's alone.
      for (const [documentId, revisionId] of [
        [diagram.id, diagramHead],
        [annDoc.id, annHead],
      ])
        assert.deepEqual(
          await refused(ann, documentId, {
            ...picture,
            format: "pdf",
            revisionId,
          }),
          [400, "invalid-request"],
        );
    },
  );

  await t.test(
    "DG-560: a chart download is recorded as a diagram's is, and may be a PDF",
    async () => {
      const chart = await create(
        ann,
        desk.id,
        "Ann chart",
        "chart",
        CHART_STARTERS["chart-only"],
      );
      const chartHead = (await row(chart.id)).head_revision_id;
      const chartPub = await publish(chart.id, ann);
      for (const format of ["png", "svg", "html", "pdf"])
        for (const [source, view] of [
          [{ revisionId: chartHead }, "pinned"],
          [{ publicationId: chartPub }, "approved"],
        ]) {
          const body = await recorded(ann, chart.id, {
            acknowledgeUngoverned: true,
            format,
            ...source,
          });
          assert.equal(body.format, format);
          assert.equal(body.audience, "internal");
          assert.equal(body.partsView, view);
          assert.deepEqual(body.parts, []);
        }
      const pdf = {
        acknowledgeUngoverned: true,
        format: "pdf",
        revisionId: chartHead,
      };
      // Mal does not read Ann's desk; another document's revision is not found.
      assert.deepEqual(await refused(mal, chart.id, pdf), [404, "not-found"]);
      assert.deepEqual(
        await refused(ann, chart.id, { ...pdf, revisionId: annHead }),
        [404, "not-found"],
      );
      // A document's PDF body is not a chart's.
      assert.deepEqual(
        await refused(ann, chart.id, { ...pdf, audience: "internal" }),
        [400, "invalid-request"],
      );
    },
  );
});
