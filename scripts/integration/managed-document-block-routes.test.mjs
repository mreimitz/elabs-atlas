import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { BLOCK_AUDIT_ACTIONS } from "../../server/managed/block-services.mjs";
import {
  BLOCK_LIMITS,
  NEW_CHART_BLOCK_MESSAGE,
} from "../../server/managed/block-kinds.mjs";
import { BLOCK_MESSAGES } from "../../server/managed/routes/blocks.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-165 part 2: the document Blocks routes on PostgreSQL, through the real
 * managed server and composition. A writer lists, creates, reads, updates
 * (a new block revision, no document revision), renames and deletes a
 * block, each change under the block's ETag (412 stale, 428 missing); a
 * definition its kind refuses is 422 with its problems; a taken title and
 * a block the head still uses are 409; a document revision keeps showing
 * the block revision it pins, also after the block is deleted
 * (`?revisionId=`); a reader sees only what the current publication pins;
 * a reader and a non-member are refused every write with the same 404 as
 * an unknown document, and nothing is written.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
// DG-557 slice 1: a new chart is a chart asset, so these routes make data tables.
const TABLE =
  "caption: Revenue\ndata: |\n  Quarter,Revenue\n  Q1,10\n  Q2,12\n";
const TABLE_2 =
  "caption: Revenue\ndata: |\n  Quarter,Revenue\n  Q1,11\n  Q2,15\n";
const HERO = "title: Launch\nlead: The plan in one line.\n";
const uses = (...ids) =>
  `# Guide\n\n${ids.map((id) => `::block{ref="blk/${id}"}`).join("\n\n")}\n`;

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-blocks-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          const json = /^application\/json/.test(
            res.headers["content-type"] ?? "",
          );
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: bytes.toString(),
            json: json && bytes.length ? JSON.parse(bytes) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers.etag, undefined);
}
function assertSameRefusal(a, b) {
  assert.equal(a.status, b.status, a.body);
  for (const header of ["content-type", "content-length", "cache-control"])
    assert.equal(a.headers[header], b.headers[header], header);
  assert.deepEqual(
    { ...a.json, requestId: null },
    { ...b.json, requestId: null },
  );
}

test("document Blocks routes on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const dbName = `atlas_block_routes_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${dbName}`);
  const url = new URL(connectionString);
  url.pathname = `/${dbName}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  assert.ok(FRESH_MIGRATION.version >= 96);
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.end();
  });

  const now = Date.now();
  const actors = new Map();
  const evidence = new Map();
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = opaque();
    const csrf = opaque();
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(token),
        csrfHash: sha(csrf),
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
    actors.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const shared = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: {
          actorId: owner.actor.id,
          action: "document-block.fixture",
          requestId: randomUUID(),
        },
        name: "Shared",
        ownerIds: [owner.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [author, "contributor"],
        [reader, "reader"],
      ])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role,
        });
      return f;
    },
    { policyMutation: true },
  );

  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory: {
        operationTimeoutMs: 1000,
        async inspect(objectId) {
          return evidence.get(objectId);
        },
        async inspectGroup() {
          return undefined;
        },
      },
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  // The composition provides the block services the routes need.
  for (const method of ["list", "get", "create", "update", "rename", "remove"])
    assert.equal(typeof composed.dependencies.blocks?.[method], "function");
  assert.ok(Object.isFrozen(composed.dependencies.blocks));
  const content = createContentServices({
    store,
    tenantId,
    clock: Date.now,
    ...compatibility,
  });
  const port = await serve(t, {
    ...composed.dependencies,
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = actors.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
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
      version: String((await row(id)).version),
    });
  const revisionCount = async (id) =>
    (
      await db.query(
        "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
        [id],
      )
    ).rows[0].n;
  // Everything a block write could change, for "nothing written".
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM revisions) AS doc_revisions,(SELECT count(*)::int FROM document_block_revisions) AS revisions,(SELECT count(*)::int FROM revision_block_pins) AS pins,(SELECT jsonb_agg(jsonb_build_array(id,title,head_revision_id,version,deleted_at) ORDER BY id) FROM document_blocks) AS blocks",
      )
    ).rows[0];
  const lastAudit = async () =>
    (
      await db.query(
        "SELECT action,actor_id,resource_id FROM audit ORDER BY created_at DESC, id DESC LIMIT 1",
      )
    ).rows[0];
  const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who.token}` });
  const unsafe = (who, extra = {}) => ({
    ...cookie(who),
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const blocksOf = (documentId, rest = "") =>
    `/api/v1/documents/${documentId}/blocks${rest}`;
  const json = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: unsafe(who, {
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": String(Buffer.byteLength(text)),
            }),
        ...extra,
      }),
      body: text,
    });
  };
  const list = (who, documentId) =>
    call(port, blocksOf(documentId), { headers: cookie(who) });
  const read = (who, documentId, blockId, revisionId) =>
    call(
      port,
      blocksOf(
        documentId,
        `/${blockId}${revisionId ? `?revisionId=${revisionId}` : ""}`,
      ),
      { headers: cookie(who) },
    );
  const createBlock = (who, documentId, body) =>
    json(who, "POST", blocksOf(documentId), body);
  const updateBlock = (who, documentId, block, definition, ifMatch) =>
    json(
      who,
      "PUT",
      blocksOf(documentId, `/${block.id}`),
      { definition },
      ifMatch === null ? {} : { "If-Match": ifMatch ?? block.etag },
    );
  const renameBlock = (who, documentId, block, title, ifMatch) =>
    json(
      who,
      "PATCH",
      blocksOf(documentId, `/${block.id}`),
      { title },
      ifMatch === null ? {} : { "If-Match": ifMatch ?? block.etag },
    );
  const deleteBlock = (who, documentId, block, ifMatch) =>
    json(
      who,
      "DELETE",
      blocksOf(documentId, `/${block.id}`),
      undefined,
      ifMatch === null ? {} : { "If-Match": ifMatch ?? block.etag },
    );
  const created = async (documentId, input, who = author) => {
    const response = await createBlock(who, documentId, input);
    assert.equal(response.status, 201, response.body);
    validateManagedModel("BlockSaved", response.json);
    assert.equal(response.headers.etag, response.json.etag);
    return response.json;
  };
  const saved = async (documentId, text, who = author) => {
    const response = await json(
      who,
      "POST",
      `/api/v1/documents/${documentId}/revisions`,
      {
        expectedRevisionId: (await row(documentId)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        reviewBasePublicationId: (await row(documentId)).publication_id,
      },
      { "If-Match": await etagOf(documentId) },
    );
    assert.equal(response.status, 201, response.body);
    return (await row(documentId)).head_revision_id;
  };
  /** The document's head proposed into itself and approved by Owner. */
  const publish = async (documentId) => {
    const { head_revision_id: revisionId, publication_id: expected } =
      await row(documentId);
    const proposal = await json(author, "POST", "/api/v1/proposals", {
      targetDocumentId: documentId,
      submittedDocumentId: documentId,
      submittedRevisionId: revisionId,
      expectedPublicationId: expected,
      summary: "Publish.",
    });
    assert.equal(proposal.status, 201, proposal.body);
    const current = await call(port, `/api/v1/proposals/${proposal.json.id}`, {
      headers: cookie(owner),
    });
    const approved = await json(
      owner,
      "POST",
      `/api/v1/proposals/${proposal.json.id}/approve`,
      {
        expectedPublicationId: expected,
        submittedRevisionId: revisionId,
        comment: "Yes.",
      },
      { "If-Match": current.headers.etag, "Idempotency-Key": randomUUID() },
    );
    assert.equal(approved.status, 201, approved.body);
    return revisionId;
  };
  const create = async (title, kind, text) =>
    (
      await content.create({
        actor: author.actor,
        input: {
          folderId: shared.id,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const guide = await create("Guide", "doc", "# Guide\n");
  const diagram = await create(
    "Diagram",
    "diagram",
    'diagram: "1"\nnodes:\n  - id: a\nedges: []\n',
  );

  await t.test(
    "a writer creates, reads, updates, renames and deletes a block, each under its ETag",
    async () => {
      const empty = await list(author, guide.id);
      assert.equal(empty.status, 200, empty.body);
      validateManagedModel("BlockListing", empty.json);
      assert.deepEqual(empty.json, {
        documentId: guide.id,
        revisionId: (await row(guide.id)).head_revision_id,
        canWrite: true,
        limits: JSON.parse(JSON.stringify(BLOCK_LIMITS)),
        blocks: [],
      });
      assert.equal(empty.headers.etag, undefined);
      assert.equal(empty.headers["cache-control"], "no-store");

      const documentBefore = await row(guide.id);
      const revisionsBefore = await revisionCount(guide.id);
      const table = await created(guide.id, {
        kind: "datatable",
        title: "Revenue",
        definition: TABLE,
      });
      assert.equal(table.ref, `blk/${table.id}`);
      assert.equal(table.revision.number, 1);
      assert.equal(table.definition, TABLE);
      assert.equal(table.pinnedInHead, false);
      assert.deepEqual(await lastAudit(), {
        action: BLOCK_AUDIT_ACTIONS.create,
        actor_id: author.actor.id,
        resource_id: table.id,
      });

      const listed = await list(author, guide.id);
      validateManagedModel("BlockListing", listed.json);
      assert.deepEqual(
        listed.json.blocks.map((b) => [b.id, b.title, b.etag]),
        [[table.id, "Revenue", table.etag]],
      );
      const got = await read(author, guide.id, table.id);
      assert.equal(got.status, 200, got.body);
      validateManagedModel("BlockDetail", got.json);
      assert.equal(got.json.definition, TABLE);
      assert.equal(got.headers.etag, table.etag);

      // An update is a new block revision under the block's If-Match.
      const missing = await updateBlock(author, guide.id, table, TABLE_2, null);
      assertError(missing, 428, "precondition-required");
      const v2 = await updateBlock(author, guide.id, table, TABLE_2);
      assert.equal(v2.status, 200, v2.body);
      validateManagedModel("BlockSaved", v2.json);
      assert.equal(v2.json.revision.number, 2);
      assert.equal(v2.json.definition, TABLE_2);
      assert.equal(v2.headers.etag, v2.json.etag);
      assert.notEqual(v2.json.etag, table.etag);
      assert.equal((await lastAudit()).action, BLOCK_AUDIT_ACTIONS.update);
      const before = await snapshot();
      assertError(
        await updateBlock(author, guide.id, table, TABLE),
        412,
        "precondition-failed",
      );
      assertError(
        await renameBlock(author, guide.id, table, "Stale"),
        412,
        "precondition-failed",
      );
      assertError(
        await deleteBlock(author, guide.id, table),
        412,
        "precondition-failed",
      );
      assert.deepEqual(await snapshot(), before);
      // Creating and updating blocks appends no document revision.
      assert.deepEqual(await row(guide.id), documentBefore);
      assert.equal(await revisionCount(guide.id), revisionsBefore);

      // A rename changes the title only, under the new ETag.
      const renamed = await renameBlock(
        author,
        guide.id,
        v2.json,
        "Revenue by quarter",
      );
      assert.equal(renamed.status, 200, renamed.body);
      validateManagedModel("BlockSummary", renamed.json);
      assert.equal(renamed.json.title, "Revenue by quarter");
      assert.equal(renamed.json.revision.number, 2);
      assert.equal(renamed.headers.etag, renamed.json.etag);
      assert.equal((await lastAudit()).action, BLOCK_AUDIT_ACTIONS.rename);
      let current = renamed.json;

      // Refusals: a taken title (ignoring case), an invalid title, a
      // definition its kind refuses and an unknown kind write nothing.
      const hero = await created(guide.id, {
        kind: "hero",
        title: "Launch",
        definition: HERO,
      });
      const quiet = await snapshot();
      const taken = await createBlock(author, guide.id, {
        kind: "hero",
        title: "LAUNCH",
        definition: HERO,
      });
      assertError(taken, 409, "block-title-taken");
      assert.equal(taken.json.error, BLOCK_MESSAGES.titleTaken);
      assertError(
        await renameBlock(author, guide.id, hero, "revenue BY quarter"),
        409,
        "block-title-taken",
      );
      for (const title of ["", " padded", "two\nlines", "x".repeat(201)])
        assertError(
          await createBlock(author, guide.id, {
            kind: "hero",
            title,
            definition: HERO,
          }),
          400,
          "invalid-request",
        );
      for (const [body, path] of [
        [{ kind: "datatable", title: "Bad", definition: "caption: [\n" }, null],
        [
          {
            kind: "chart",
            title: "Bad",
            definition: "type: bar\ndata: |\n  Quarter,Revenue\n  Q1,10\n",
          },
          "kind",
        ],
        [{ kind: "video", title: "Bad", definition: HERO }, "kind"],
      ]) {
        const refused = await createBlock(author, guide.id, body);
        assert.equal(refused.status, 422, refused.body);
        assert.deepEqual(Object.keys(refused.json), [
          "error",
          "code",
          "requestId",
          "problems",
        ]);
        assert.equal(refused.json.code, "validation-failed");
        assert.equal(refused.json.error, BLOCK_MESSAGES.invalid);
        validateManagedModel("Error", refused.json);
        assert.ok(refused.json.problems.length >= 1);
        if (path) assert.equal(refused.json.problems[0].path, path);
        // DG-557 slice 1 (revert note: without the route's chart check the
        // chart body is a valid old chart and answers 201, so this fails).
        if (body.kind === "chart")
          assert.deepEqual(refused.json.problems, [
            { path: "kind", message: NEW_CHART_BLOCK_MESSAGE },
          ]);
      }
      const badUpdate = await updateBlock(author, guide.id, current, "type: [");
      assert.equal(badUpdate.status, 422, badUpdate.body);
      assert.ok(badUpdate.json.problems.length >= 1);
      assert.deepEqual(await snapshot(), quiet);

      // The text pins the block revision it shows: a save pins v2; the
      // editor then reads v3, the saved revision still v2.
      const pinnedAt = await saved(guide.id, uses(current.id));
      const v3 = await updateBlock(author, guide.id, current, TABLE);
      assert.equal(v3.status, 200, v3.body);
      assert.equal(v3.json.revision.number, 3);
      assert.equal(v3.json.pinnedInHead, true);
      current = v3.json;
      assert.equal((await row(guide.id)).head_revision_id, pinnedAt);
      const latest = await read(author, guide.id, current.id);
      assert.equal(latest.json.revision.number, 3);
      assert.equal(latest.json.revisionId, pinnedAt);
      const atHead = await read(author, guide.id, current.id, pinnedAt);
      assert.equal(atHead.status, 200, atHead.body);
      assert.equal(atHead.json.revision.number, 2);
      assert.equal(atHead.json.definition, TABLE_2);

      // A block the head uses cannot be deleted; once the text drops it,
      // it can, and the revision that showed it still does.
      const inUse = await deleteBlock(author, guide.id, current);
      assertError(inUse, 409, "block-in-use");
      assert.equal(inUse.json.error, BLOCK_MESSAGES.inUse);
      const dropped = await saved(guide.id, "# Guide\n");
      const removed = await deleteBlock(author, guide.id, current);
      assert.equal(removed.status, 204, removed.body);
      assert.equal(removed.body, "");
      assert.equal(removed.headers.etag, undefined);
      assert.deepEqual(await lastAudit(), {
        action: BLOCK_AUDIT_ACTIONS.remove,
        actor_id: author.actor.id,
        resource_id: current.id,
      });
      assert.deepEqual(
        (await list(author, guide.id)).json.blocks.map((b) => b.id),
        [hero.id],
      );
      const unknownBlock = await read(author, guide.id, randomUUID());
      assertError(unknownBlock, 404, "not-found");
      assertSameRefusal(await read(author, guide.id, current.id), unknownBlock);
      assertSameRefusal(
        await read(author, guide.id, current.id, dropped),
        unknownBlock,
      );
      const older = await read(author, guide.id, current.id, pinnedAt);
      assert.equal(older.status, 200, older.body);
      validateManagedModel("BlockDetail", older.json);
      assert.equal(older.json.deleted, true);
      assert.equal(older.json.revision.number, 2);
      assert.equal(older.json.definition, TABLE_2);
      assert.equal(older.json.revisionId, pinnedAt);
      assert.equal(older.json.etag, undefined);
      assert.equal(older.headers.etag, undefined);
      // A deleted block takes no further change.
      assertError(
        await renameBlock(author, guide.id, current, "Back"),
        404,
        "not-found",
      );
      // A diagram has no Blocks: 400 once the caller may read it.
      assertError(await list(author, diagram.id), 400, "invalid-request");
    },
  );

  const notes = await create("Notes", "doc", "# Notes\n");
  const first = await created(notes.id, {
    kind: "datatable",
    title: "Shown",
    definition: TABLE,
  });
  const initial = await saved(notes.id, "# Notes\n\nNothing yet.\n");
  const publishedAt = await saved(notes.id, uses(first.id));
  await publish(notes.id);
  const hidden = await created(notes.id, {
    kind: "hero",
    title: "Hidden",
    definition: HERO,
  });

  await t.test(
    "a reader sees only what the current publication pins; a non-member and an unknown document are one 404",
    async () => {
      const unknown = await list(author, randomUUID());
      assertError(unknown, 404, "not-found");
      assertSameRefusal(await list(stranger, notes.id), unknown);
      // Guide has no publication: its reader cannot see its Blocks.
      assertSameRefusal(await list(reader, guide.id), unknown);

      // The writer moves on: the head's block is updated after publishing.
      const v2 = await updateBlock(author, notes.id, first, TABLE_2);
      assert.equal(v2.status, 200, v2.body);
      const theirs = await list(reader, notes.id);
      assert.equal(theirs.status, 200, theirs.body);
      validateManagedModel("BlockListing", theirs.json);
      assert.equal(theirs.json.canWrite, false);
      assert.equal(theirs.json.revisionId, publishedAt);
      assert.deepEqual(
        theirs.json.blocks.map((b) => [b.id, b.revision.number, b.etag]),
        [[first.id, 1, undefined]],
      );
      const shown = await read(reader, notes.id, first.id);
      assert.equal(shown.status, 200, shown.body);
      validateManagedModel("BlockDetail", shown.json);
      assert.equal(shown.json.definition, TABLE);
      assert.equal(shown.json.revisionId, publishedAt);
      assert.equal(shown.headers.etag, undefined);
      assert.equal(shown.json.etag, undefined);
      // Its own publication's revision named explicitly reads the same.
      assert.equal(
        (await read(reader, notes.id, first.id, publishedAt)).json.revision
          .number,
        1,
      );
      // The writer sees the latest; the reader nothing the publication
      // does not pin, nor any other revision.
      assert.equal(
        (await read(author, notes.id, first.id)).json.revision.number,
        2,
      );
      const unknownBlock = await read(author, notes.id, randomUUID());
      assertSameRefusal(await read(reader, notes.id, hidden.id), unknownBlock);
      assertSameRefusal(
        await read(reader, notes.id, first.id, initial),
        unknownBlock,
      );
      for (const path of [
        blocksOf(notes.id),
        blocksOf(notes.id, `/${first.id}`),
      ])
        assertSameRefusal(
          await call(port, path, { headers: cookie(stranger) }),
          await call(port, path.replace(notes.id, randomUUID()), {
            headers: cookie(author),
          }),
        );
    },
  );

  await t.test(
    "a reader and a non-member: every write refused with the unknown document's 404, nothing written",
    async () => {
      const block = (await list(author, notes.id)).json.blocks.find(
        (b) => b.id === first.id,
      );
      assert.ok(block?.etag);
      const writes = (who, documentId) => [
        () =>
          createBlock(who, documentId, {
            kind: "hero",
            title: "Nope",
            definition: HERO,
          }),
        () => updateBlock(who, documentId, block, TABLE, block.etag),
        () => renameBlock(who, documentId, block, "Nope", block.etag),
        () => deleteBlock(who, documentId, block, block.etag),
      ];
      const before = await snapshot();
      const elsewhere = randomUUID();
      const unknown = writes(author, elsewhere);
      for (const who of [reader, stranger]) {
        const attempts = writes(who, notes.id);
        for (const [index, attempt] of attempts.entries()) {
          const refused = await attempt();
          assertError(refused, 404, "not-found");
          assertSameRefusal(refused, await unknown[index]());
        }
        // A wrong CSRF token is 403 before anything else.
        assertError(
          await createBlock({ ...who, csrf: opaque() }, notes.id, {
            kind: "hero",
            title: "Nope",
            definition: HERO,
          }),
          403,
          "csrf-invalid",
        );
      }
      assert.deepEqual(await snapshot(), before);
    },
  );
});
