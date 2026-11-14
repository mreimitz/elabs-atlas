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
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createReaderMarks } from "../../server/managed/reader-marks-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  readerMarkRoutes,
  readerMarksAdapter,
} from "../../server/managed/routes/reader-marks.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-143 step 4 on PostgreSQL: POST /api/v1/documents/{documentId}/visit
 * compares the live view's parts with the reader's marks and replaces them.
 * A first visit changes nothing; a republished or trashed part is a change
 * once; `compare` follows the reader's history right; a part the reader
 * cannot read is never returned and keeps its mark; one reader's visits
 * never change another's; a part embedded twice counts once; a part under an
 * include is compared, and an include the reader cannot read hides its parts
 * and deletes no mark; a refused CSRF check, session or read-only session
 * writes nothing; bad bodies are 400 and unreadable documents 404.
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

test("reader change marks on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_marks_${randomUUID().replaceAll("-", "")}`;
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
  // Pat authors the parts, Dave approves; Ann owns the document using them
  // and may author the parts; Eve and Bea read the document's publication
  // and the parts' publications only.
  const ann = await employee("Ann"),
    pat = await employee("Pat"),
    dave = await employee("Dave"),
    eve = await employee("Eve"),
    bea = await employee("Bea");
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
  const deletion = createDeletionServices(settings);
  const marks = createReaderMarks({
    ...settings,
    administratorEvidence,
    directory,
    ...compatibility,
  });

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
  const parts = await folder("Parts", [
      [ann, "contributor"],
      [eve, "reader"],
      [bea, "reader"],
    ]),
    vault = await folder("Vault", [[ann, "reader"]]),
    desk = await folder("Desk", [
      [ann, "contributor"],
      [eve, "reader"],
      [bea, "reader"],
    ]);
  const revoke = async (folderId, actor) => {
    await db.query(
      "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
      [folderId, actor.objectId],
    );
    await db.query("UPDATE policy_state SET epoch=epoch+1");
  };
  const restoreGrant = (folderId, actor, role) =>
    store.transaction((tx) => grant(tx, folderId, actor, role), {
      policyMutation: true,
    });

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
  const publicationOf = async (id) =>
    (
      await db.query(
        "SELECT revision_id, number FROM publications WHERE id=$1",
        [id],
      )
    ).rows[0];
  /** Every stored mark of `who` for `documentId`, by part id (no access check). */
  const stored = async (who, documentId) =>
    Object.fromEntries(
      (
        await db.query(
          `SELECT part_document_id, status, revision_id, publication_id
             FROM reader_marks WHERE reader_id=$1 AND document_id=$2`,
          [who.id, documentId],
        )
      ).rows.map((r) => [
        r.part_document_id,
        `${r.status}:${r.revision_id}:${r.publication_id}`,
      ]),
    );
  const auditCount = async () =>
    Number((await db.query("SELECT count(*) AS n FROM audit")).rows[0].n);

  // The parts, published once; Ann's document uses both, pinned to those
  // publications, and is published for Eve and Bea.
  const part = await create(
      pat,
      parts.id,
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
    secretPub1 = await publish(secret.id);
  const docText = (...ids) =>
    `# Ann notes\n\n${ids.map((id) => `::diagram{ref=ws/${id}}\n`).join("\n")}`;
  const annDoc = await create(
    ann,
    desk.id,
    "Ann notes",
    "doc",
    docText(part.id, secret.id),
  );
  const annPub = await publish(annDoc.id, ann);
  const annHead = (await row(annDoc.id)).head_revision_id;

  const routes = compileRoutes([readerMarkRoutes]);
  const adapter = readerMarksAdapter({ marks });
  /** One POST through the mounted route: `{ status, body, text }` or the public error. */
  async function call(actor, documentId, payload, headers = {}, identity = {}) {
    const path = `/api/v1/documents/${documentId}/visit`;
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
          readerMarks: adapter,
        },
      });
      return { status: res.status, body: JSON.parse(res.body), text: res.body };
    } catch (error) {
      return publicError(error);
    }
  }
  /** A visit that must succeed and write no audit row; its validated `DocumentVisit` and raw text. */
  async function visit(actor, source, documentId = annDoc.id) {
    const audits = await auditCount();
    const r = await call(actor, documentId, source);
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(await auditCount(), audits, "no audit row");
    validateManagedModel("DocumentVisit", r.body);
    return r;
  }
  const asAnn = () => visit(ann, { revisionId: annHead }),
    asEve = () => visit(eve, { publicationId: annPub }),
    asBea = () => visit(bea, { publicationId: annPub });

  await t.test("a first visit returns first and nothing", async () => {
    assert.deepEqual((await asAnn()).body, { first: true, changes: [] });
    assert.deepEqual((await asEve()).body, { first: true, changes: [] });
    assert.deepEqual((await asBea()).body, { first: true, changes: [] });
    const p1 = await publicationOf(partPub1),
      s1 = await publicationOf(secretPub1);
    assert.deepEqual(await stored(ann, annDoc.id), {
      [part.id]: `published:${p1.revision_id}:${partPub1}`,
      [secret.id]: `published:${s1.revision_id}:${secretPub1}`,
    });
    // Eve cannot read the vault part, so nothing of it is stored for her.
    assert.deepEqual(await stored(eve, annDoc.id), {
      [part.id]: `published:${p1.revision_id}:${partPub1}`,
    });
    assert.deepEqual((await asAnn()).body, { first: false, changes: [] });
  });

  await t.test(
    "a republished part is a change once, compare follows history access",
    async () => {
      await save(pat, part.id, component("Part two"));
      const partPub2 = await publish(part.id);
      const p1 = await publicationOf(partPub1),
        p2 = await publicationOf(partPub2);
      // Bea's visit consumes only Bea's change.
      const bea1 = (await asBea()).body;
      assert.equal(bea1.changes.length, 1);
      assert.equal(bea1.changes[0].compare, false);
      const expected = (compare) => ({
        first: false,
        changes: [
          {
            documentId: part.id,
            kind: "component",
            title: bea1.changes[0].title,
            from: {
              status: "published",
              revisionId: p1.revision_id,
              publicationId: partPub1,
              publicationNumber: 1,
            },
            to: {
              status: "published",
              revisionId: p2.revision_id,
              publicationId: partPub2,
              publicationNumber: 2,
            },
            compare,
          },
        ],
      });
      assert.deepEqual(bea1, expected(false));
      // Ann may author the part: compare. Eve reads publications only.
      assert.deepEqual((await asAnn()).body, expected(true));
      assert.deepEqual((await asEve()).body, expected(false));
      // A third visit returns nothing.
      assert.deepEqual((await asAnn()).body, { first: false, changes: [] });
      assert.deepEqual((await asEve()).body, { first: false, changes: [] });
      assert.deepEqual((await asBea()).body, { first: false, changes: [] });
    },
  );

  await t.test(
    "a part the reader cannot read is never returned and keeps its mark",
    async () => {
      const s1 = await publicationOf(secretPub1);
      const before = (await stored(ann, annDoc.id))[secret.id];
      assert.equal(before, `published:${s1.revision_id}:${secretPub1}`);
      await revoke(vault.id, ann);
      await save(pat, secret.id, component("Vault part two"));
      const secretPub2 = await publish(secret.id);
      const s2 = await publicationOf(secretPub2);
      const hidden = await asAnn();
      assert.deepEqual(hidden.body, { first: false, changes: [] });
      for (const leak of [
        secret.id,
        secretPub1,
        secretPub2,
        s1.revision_id,
        s2.revision_id,
        "Vault part",
      ])
        assert.ok(!hidden.text.includes(leak), leak);
      assert.equal((await stored(ann, annDoc.id))[secret.id], before);
      // Eve never could read it: never returned, never stored.
      const eveVisit = await asEve();
      assert.ok(!eveVisit.text.includes(secret.id));
      assert.equal((await stored(eve, annDoc.id))[secret.id], undefined);
      // Regaining access shows the change the kept mark recorded; Ann only
      // reads the vault, so no compare.
      await restoreGrant(vault.id, ann, "reader");
      const back = (await asAnn()).body;
      assert.equal(back.changes.length, 1);
      assert.deepEqual(
        {
          documentId: back.changes[0].documentId,
          from: back.changes[0].from,
          to: back.changes[0].to,
          compare: back.changes[0].compare,
        },
        {
          documentId: secret.id,
          from: {
            status: "published",
            revisionId: s1.revision_id,
            publicationId: secretPub1,
            publicationNumber: 1,
          },
          to: {
            status: "published",
            revisionId: s2.revision_id,
            publicationId: secretPub2,
            publicationNumber: 2,
          },
          compare: false,
        },
      );
    },
  );

  await t.test("a trashed part is a withdrawn change", async () => {
    const current = (await row(part.id)).publication_id;
    await deletion.deleteDocument({
      actor: pat,
      documentId: part.id,
      ifMatch: await etagOf(part.id),
      requestId: randomUUID(),
    });
    for (const visitAs of [asAnn, asEve]) {
      const { body } = await visitAs();
      assert.equal(body.changes.length, 1, JSON.stringify(body));
      const [change] = body.changes;
      assert.equal(change.documentId, part.id);
      assert.equal(change.from.status, "published");
      assert.equal(change.from.publicationId, current);
      assert.equal(change.from.publicationNumber, 2);
      assert.equal(change.to.status, "withdrawn");
      // The withdrawn part shows the publication the document pins.
      assert.equal(change.to.publicationId, partPub1);
      assert.equal(change.to.publicationNumber, 1);
      assert.equal((await visitAs()).body.changes.length, 0);
    }
  });

  await t.test("a part no longer embedded loses its mark", async () => {
    await save(ann, annDoc.id, docText(part.id));
    const head = (await row(annDoc.id)).head_revision_id;
    assert.deepEqual((await visit(ann, { revisionId: head })).body, {
      first: false,
      changes: [],
    });
    assert.deepEqual(Object.keys(await stored(ann, annDoc.id)), [part.id]);
    // Eve's marks are her own.
    assert.deepEqual(Object.keys(await stored(eve, annDoc.id)), [part.id]);
  });

  // A part embedded twice, a draft at first: Ann's "Ann twice" uses it.
  const twice = await create(
    pat,
    parts.id,
    "Twice part",
    "component",
    component("Twice part"),
  );
  const twiceDoc = await create(
    ann,
    desk.id,
    "Ann twice",
    "doc",
    docText(twice.id, twice.id),
  );
  const twiceHead = (await row(twiceDoc.id)).head_revision_id;
  const asAnnTwice = () => visit(ann, { revisionId: twiceHead }, twiceDoc.id);

  await t.test(
    "a part embedded twice is stored once; draft to published is one change",
    async () => {
      assert.deepEqual((await asAnnTwice()).body, {
        first: true,
        changes: [],
      });
      const draftHead = (await row(twice.id)).head_revision_id;
      assert.deepEqual(await stored(ann, twiceDoc.id), {
        [twice.id]: `draft:${draftHead}:null`,
      });
      const twicePub = await publish(twice.id);
      const t1 = await publicationOf(twicePub);
      const { body } = await asAnnTwice();
      assert.deepEqual(body, {
        first: false,
        changes: [
          {
            documentId: twice.id,
            kind: "component",
            title: body.changes[0]?.title,
            from: {
              status: "draft",
              revisionId: draftHead,
              publicationId: null,
              publicationNumber: null,
            },
            to: {
              status: "published",
              revisionId: t1.revision_id,
              publicationId: twicePub,
              publicationNumber: 1,
            },
            compare: true,
          },
        ],
      });
      assert.deepEqual(await stored(ann, twiceDoc.id), {
        [twice.id]: `published:${t1.revision_id}:${twicePub}`,
      });
      assert.deepEqual((await asAnnTwice()).body, {
        first: false,
        changes: [],
      });
    },
  );

  // An include: Ann's "Ann overview" includes the "Middle" note, which
  // embeds the "Deep part". Ann reads the note through the Middle folder only.
  const middle = await folder("Middle", [[ann, "reader"]]);
  const deep = await create(
    pat,
    parts.id,
    "Deep part",
    "component",
    component("Deep part"),
  );
  const deepPub1 = await publish(deep.id);
  const mid = await create(
    pat,
    middle.id,
    "Middle",
    "doc",
    `# Middle\n\n::diagram{ref=ws/${deep.id}}\n`,
  );
  const midPub = await publish(mid.id);
  const overview = await create(
    ann,
    desk.id,
    "Ann overview",
    "doc",
    `# Ann overview\n\n::include{ref=ws/${mid.id}}\n`,
  );
  const overviewHead = (await row(overview.id)).head_revision_id;
  const asAnnOverview = () =>
    visit(ann, { revisionId: overviewHead }, overview.id);
  /** Each change as [part, from number, to number, to revision, compare]. */
  const brief = (body) =>
    body.changes.map((c) => [
      c.documentId,
      c.from.publicationNumber,
      c.to.publicationNumber,
      c.to.revisionId,
      c.compare,
    ]);
  let deepPub2;

  await t.test(
    "a part under a readable include is stored and compared",
    async () => {
      assert.deepEqual((await asAnnOverview()).body, {
        first: true,
        changes: [],
      });
      const d1 = await publicationOf(deepPub1),
        m1 = await publicationOf(midPub);
      assert.deepEqual(await stored(ann, overview.id), {
        [mid.id]: `published:${m1.revision_id}:${midPub}`,
        [deep.id]: `published:${d1.revision_id}:${deepPub1}`,
      });
      await save(pat, deep.id, component("Deep part two"));
      deepPub2 = await publish(deep.id);
      const d2 = await publicationOf(deepPub2);
      // Ann may author the part, so compare.
      assert.deepEqual(brief((await asAnnOverview()).body), [
        [deep.id, 1, 2, d2.revision_id, true],
      ]);
      assert.equal(
        (await stored(ann, overview.id))[deep.id],
        `published:${d2.revision_id}:${deepPub2}`,
      );
    },
  );

  await t.test(
    "an include the reader cannot read hides its parts and deletes no mark",
    async () => {
      const before = await stored(ann, overview.id);
      assert.deepEqual(Object.keys(before).sort(), [mid.id, deep.id].sort());
      await revoke(middle.id, ann);
      await save(pat, deep.id, component("Deep part three"));
      const deepPub3 = await publish(deep.id);
      const d2 = await publicationOf(deepPub2),
        d3 = await publicationOf(deepPub3);
      const hidden = await asAnnOverview();
      assert.deepEqual(hidden.body, { first: false, changes: [] });
      for (const leak of [mid.id, deep.id, deepPub3, d3.revision_id])
        assert.ok(!hidden.text.includes(leak), leak);
      // Neither the include's mark nor the hidden part's is changed or dropped.
      assert.deepEqual(await stored(ann, overview.id), before);
      // Regaining the include shows the change the kept mark recorded.
      await restoreGrant(middle.id, ann, "reader");
      assert.deepEqual(brief((await asAnnOverview()).body), [
        [deep.id, 2, 3, d3.revision_id, true],
      ]);
      assert.equal(
        (await stored(ann, overview.id))[deep.id],
        `published:${d3.revision_id}:${deepPub3}`,
      );
      assert.equal(before[deep.id], `published:${d2.revision_id}:${deepPub2}`);
    },
  );

  await t.test(
    "a refused CSRF check, session or read-only session changes no mark",
    async () => {
      const head = (await row(annDoc.id)).head_revision_id;
      const all = async () =>
        (
          await db.query(
            `SELECT reader_id, document_id, part_document_id, status,
                    revision_id, publication_id, visited_at
               FROM reader_marks ORDER BY 1, 2, 3`,
          )
        ).rows;
      const before = await all();
      assert.ok(before.length > 0);
      const refused = async (...args) => {
        const r = await call(...args);
        return [r.status, r.body?.code ?? r.code];
      };
      assert.deepEqual(
        await refused(
          ann,
          annDoc.id,
          { revisionId: head },
          {},
          {
            assertUnsafe: async () => {
              throw new IdentityError("csrf-invalid");
            },
          },
        ),
        [403, "csrf-invalid"],
      );
      assert.deepEqual(
        await refused(ann, annDoc.id, { revisionId: head }, { cookie: [] }),
        [401, "authentication-required"],
      );
      // Directory-outage grace: the session may read, not write.
      assert.deepEqual(
        await refused({ ...ann, writableUntil: Date.now() - 1 }, annDoc.id, {
          revisionId: head,
        }),
        [503, "session-read-only"],
      );
      assert.deepEqual(await all(), before);
    },
  );

  await t.test("a body with both, neither or a bad id is 400", async () => {
    const id = annHead;
    for (const body of [
      { revisionId: id, publicationId: annPub },
      {},
      { revisionId: id, extra: 1 },
      { revisionId: "not-a-uuid" },
      { revisionId: id.toUpperCase() },
      { revisionId: 7 },
      [id],
      "{",
    ]) {
      const r = await call(ann, annDoc.id, body);
      assert.equal(r.status, 400, JSON.stringify([body, r]));
    }
    const typed = await call(
      ann,
      annDoc.id,
      { revisionId: id },
      { "content-type": ["text/plain"] },
    );
    assert.equal(typed.status, 400);
    const ifMatch = await call(
      ann,
      annDoc.id,
      { revisionId: id },
      { "if-match": ['"x"'] },
    );
    assert.equal(ifMatch.status, 400);
  });

  await t.test("an unreadable or unknown document is 404", async () => {
    const head = (await row(annDoc.id)).head_revision_id,
      zoe = await employee("Zoe");
    for (const [actor, documentId, body] of [
      // Unknown document and revision; unknown publication.
      [ann, randomUUID(), { revisionId: randomUUID() }],
      [ann, annDoc.id, { publicationId: randomUUID() }],
      // Eve reads the publication only, never the history.
      [eve, annDoc.id, { revisionId: head }],
      // A publication or a revision of another document.
      [ann, secret.id, { publicationId: annPub }],
      [ann, annDoc.id, { revisionId: (await row(secret.id)).head_revision_id }],
      // A personal API key never reaches the marks.
      [
        { ...ann, credential: { id: randomUUID() } },
        annDoc.id,
        { revisionId: head },
      ],
      // Zoe has no grant at all.
      [zoe, annDoc.id, { publicationId: annPub }],
      [zoe, annDoc.id, { revisionId: head }],
    ]) {
      const r = await call(actor, documentId, body);
      assert.deepEqual(
        [r.status, r.body?.code ?? r.code],
        [404, "not-found"],
        JSON.stringify(r),
      );
    }
  });
});
