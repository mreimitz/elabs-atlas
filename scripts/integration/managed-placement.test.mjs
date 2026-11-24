import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import "../register-css-test-loader.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-343 placement (owner decision 2026-11-12) on PostgreSQL, through the
 * real services and routes: the top of Public › Projects takes only a
 * project. Every other kind is refused there, naming the rule (`invalid-input`
 * with `rule` `public-projects-only`; HTTP 400 `invalid-request`), at
 * create, move, proposal submit and approval (a copy never reaches Public:
 * its policy takes only the copier's own Personal area, so the copy path's
 * named refusal is the unit suite's), while a project is still created
 * there, a project folder still moves there with its documents, and the
 * project folders below take any kind. A revision already
 * in an open proposal is refused a second one (`conflict` with `rule`
 * `revision-already-proposed`), also when two submits race, and may be
 * proposed again once its proposal is decided.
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
const cursorKeys = `it:${Buffer.alloc(32, 5).toString("base64url")}`;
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
const DIAGRAM =
  'diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n  - id: a\n';

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-placement-db-"));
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

const COMPONENT = 'diagram: "1"\nnodes:\n  - id: gear\nedges: []\n';
const DOC = "# Notes\n\nCustomer A.\n";

test("DG-343 placement on PostgreSQL: the top of Public › Projects takes only a project; one open proposal per revision", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_placement_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-placement-"));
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
  const sessions = new Map();
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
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
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    sessions.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  // Alice works in her Personal area; Erin is an administrator.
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
  const content = createContentServices(settings);
  const review = createReviewServices({ ...settings, loadEngine });
  const deletion = createDeletionServices(settings);
  const moves = createMoveServices({
    ...settings,
    administratorEvidence,
    content,
  });
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence,
      loadEngine,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility, loadEngine }),
    },
  });
  t.after(() => composed.close());
  const port = await serve(t, {
    ...composed.dependencies,
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = sessions.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
  });
  const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who.token}` });
  const postJson = (who, path, body) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: {
        ...cookie(who),
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };

  const row = async (id) =>
    (
      await db.query(
        "SELECT id,kind,folder_id,owner_id,publication_id,head_revision_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const create = async (who, folderId, title, kind, text, extra = {}) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
          ...extra,
        },
        requestId: randomUUID(),
      })
    ).value;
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
        actor: who.actor,
        folderId,
        title,
        descriptor: `asset: ${hash}\ntitle: ${title}\nalt: ${title} picture\n`,
        assetId: objectId,
        requestId: randomUUID(),
      })
    ).value;
  }
  // Outside a Personal tree a create names its owners: `who` alone.
  const ownerSelection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const plainFolder = async (who, parentId, folderName, extra = {}) =>
    (
      await folders.create({
        actor: who.actor,
        input: {
          parentId,
          name: folderName,
          accessMode: "inherited",
          owners: [ownerSelection(who)],
          grants: [{ principal: ownerSelection(who), role: "folder-owner" }],
          ...extra,
        },
        requestId: randomUUID(),
      })
    ).value;
  const moveTo = async (who, kind, resourceId, destinationFolderId) => {
    const preview = await moves.preview({
      actor: who.actor,
      kind,
      resourceId,
      destinationFolderId,
      requestId: randomUUID(),
    });
    return moves.commit({
      actor: who.actor,
      kind,
      resourceId,
      input: {
        previewId: preview.id,
        destinationFolderId,
        expectedDestinationEtag: preview.destinationEtag,
        acknowledgeExposure: preview.broadensAccess,
      },
      ifMatch: preview.sourceEtag,
      requestId: randomUUID(),
    });
  };
  const submit = (who, input) =>
    review.submit({
      actor: who.actor,
      input: { summary: "Publish", ...input },
      requestId: randomUUID(),
    });
  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  const area = await folders.ensurePersonalArea({
    actor: alice.actor,
    requestId: randomUUID(),
  });
  const root = area.value.id;
  // Proposes Alice's document `id` into Public folder `targetFolderId`.
  const propose = async (who, id, targetFolderId) => {
    const before = await row(id);
    return submit(who, {
      targetFolderId,
      submittedDocumentId: id,
      submittedRevisionId: before.head_revision_id,
      expectedPublicationId: null,
    });
  };
  const approve = async (who, proposal) =>
    review.approve({
      actor: who.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: who.actor, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });

  const top = pub["public-projects"];
  const placementRefusal = (error) => {
    assert.equal(error?.name, "StoreError", String(error?.stack ?? error));
    assert.equal(error.code, "invalid-input");
    assert.equal(error.rule, "public-projects-only");
    return true;
  };
  const project = async (who, parentFolderId, label) => {
    const slug = `${label.toLowerCase().replaceAll(" ", "-")}`;
    const made = await postJson(who, "/api/v1/projects", {
      parentFolderId,
      name: label,
      slug,
      type: "software",
    });
    assert.equal(made.status, 201, made.body);
    return made.json;
  };
  const publicationOf = async (id) => (await row(id)).publication_id;
  const copyTo = (who, sourcePublicationId, destinationFolderId) =>
    content.copy({
      actor: who.actor,
      input: { sourcePublicationId, destinationFolderId },
      destinationFolderId,
      requestId: randomUUID(),
    });

  // A project at the top of Public › Projects: still accepted.
  const rollout = await project(erin, top, "Atlas rollout");
  const projectFolder = rollout.folder.id;

  await t.test(
    "create: every kind but a project is refused at the top, naming the rule; a project folder below takes them",
    async () => {
      for (const [kind, text] of [
        ["diagram", DIAGRAM],
        ["component", COMPONENT],
        ["doc", DOC],
      ]) {
        await assert.rejects(
          create(erin, top, `Stray ${kind}`, kind, text),
          placementRefusal,
        );
        const below = await create(
          erin,
          projectFolder,
          `Rollout ${kind}`,
          kind,
          text,
        );
        assert.equal((await row(below.id)).folder_id, projectFolder, kind);
      }
      await assert.rejects(
        imageAsset(erin, top, "Stray picture"),
        placementRefusal,
      );
      const picture = await imageAsset(erin, projectFolder, "Rollout picture");
      assert.equal((await row(picture.id)).folder_id, projectFolder);
      // Nothing was created at the top.
      assert.deepEqual(
        (
          await db.query(
            "SELECT id FROM documents WHERE folder_id=$1 AND deleted_at IS NULL",
            [top],
          )
        ).rows,
        [],
      );
      // The HTTP create answers 400 invalid-request, as before.
      const http = await postJson(erin, "/api/v1/documents", {
        folderId: top,
        title: "Stray over HTTP",
        kind: "diagram",
        yaml: DIAGRAM,
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(http.status, 400, http.body);
      assert.equal(http.json.code, "invalid-request", http.body);
      // DG-343 (D4b): the body names the rule.
      assert.equal(http.json.rule, "public-projects-only", http.body);
      // A project is still created at the top.
      await project(erin, top, "Second rollout");
    },
  );

  // A Public diagram in Assets, to move.
  const assetsDiagram = await create(
    erin,
    pub["public-assets"],
    "Assets flow",
    "diagram",
    DIAGRAM,
  );

  await t.test(
    "copy: a copy never reaches the top (copies go only into the copier's own Personal area), and writes nothing",
    async () => {
      // A published Public diagram to copy from: Alice's, approved into Assets.
      const approved = await approve(
        erin,
        await propose(
          alice,
          (await create(alice, root, "Alice shared", "diagram", DIAGRAM)).id,
          pub["public-assets"],
        ),
      );
      const source = await publicationOf(approved.value.documentId);
      assert.ok(source, "the approved diagram is published");
      const count = async () =>
        (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
      const before = await count();
      // The copy policy refuses any Public destination before placement is
      // read (forbidden, answered as not-found), so the placement refusal
      // the copy path carries (DG-343) is proven by the unit suite
      // scripts/tests/managed-placement-rules.test.mjs.
      for (const folderId of [top, projectFolder])
        await rejectsWith(copyTo(erin, source, folderId), ["not-found"]);
      assert.equal(await count(), before);
      // Into the copier's own Personal area it is made.
      const made = await copyTo(alice, source, root);
      assert.equal((await row(made.value.documentId)).folder_id, root);
    },
  );

  await t.test(
    "move: a document moved to the top is refused naming the rule; a project folder still moves there with its documents",
    async () => {
      await assert.rejects(
        moveTo(erin, "document", assetsDiagram.id, top),
        placementRefusal,
      );
      assert.equal(
        (await row(assetsDiagram.id)).folder_id,
        pub["public-assets"],
      );
      await moveTo(erin, "document", assetsDiagram.id, projectFolder);
      assert.equal((await row(assetsDiagram.id)).folder_id, projectFolder);
      // Erin's Personal project folder, holding a diagram, moves to the top:
      // the folder rules decide (a project folder), and its diagram keeps
      // its own folder.
      const erinRoot = (
        await folders.ensurePersonalArea({
          actor: erin.actor,
          requestId: randomUUID(),
        })
      ).value.id;
      const draft = await project(erin, erinRoot, "Erin draft");
      const inside = await create(
        erin,
        draft.folder.id,
        "Draft flow",
        "diagram",
        DIAGRAM,
      );
      await moveTo(erin, "folder", draft.folder.id, top);
      assert.equal(
        (
          await db.query("SELECT parent_id FROM folders WHERE id=$1", [
            draft.folder.id,
          ])
        ).rows[0].parent_id,
        top,
      );
      assert.equal((await row(inside.id)).folder_id, draft.folder.id);
      // A plain folder is still refused there by the folder rules.
      const plain = await plainFolder(erin, erinRoot, "Loose notes");
      await rejectsWith(moveTo(erin, "folder", plain.id, top), [
        "project-placement",
      ]);
    },
  );

  await t.test(
    "proposal submit: a new document proposed to the top is refused naming the rule; one proposed into a project folder is approved",
    async () => {
      for (const [kind, text] of [
        ["diagram", DIAGRAM],
        ["doc", DOC],
        ["component", COMPONENT],
      ]) {
        const draft = await create(alice, root, `Alice ${kind}`, kind, text);
        await assert.rejects(propose(alice, draft.id, top), placementRefusal);
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int AS n FROM proposals WHERE submitted_document_id=$1",
              [draft.id],
            )
          ).rows[0].n,
          0,
          kind,
        );
        const proposal = await propose(alice, draft.id, projectFolder);
        const approved = await approve(erin, proposal);
        assert.equal(
          (await row(approved.value.documentId)).folder_id,
          projectFolder,
          kind,
        );
      }
      // The HTTP submit answers 400 invalid-request, as before.
      const draft = await create(alice, root, "Alice http", "diagram", DIAGRAM);
      const http = await postJson(alice, "/api/v1/proposals", {
        targetFolderId: top,
        submittedDocumentId: draft.id,
        submittedRevisionId: (await row(draft.id)).head_revision_id,
        expectedPublicationId: null,
        summary: "Publish",
      });
      assert.equal(http.status, 400, http.body);
      assert.equal(http.json.code, "invalid-request", http.body);
    },
  );

  await t.test(
    "approval: a proposal to the top stored before the rule is refused naming the rule and publishes nothing",
    async () => {
      const draft = await create(alice, root, "Alice old", "diagram", DIAGRAM);
      const head = (await row(draft.id)).head_revision_id;
      // As a proposal submitted before DG-343 was stored (the 2026-11-12
      // review approved one such diagram into the top).
      const id = await store.transaction(async (tx) => {
        const p = await tx.proposals.insert({
          targetFolderId: top,
          submittedDocumentId: draft.id,
          submittedRevisionId: head,
          expectedPublicationId: null,
          authorId: alice.actor.id,
          tenantId,
          submittedTitle: "Alice old",
          submittedKind: "diagram",
          submissionSummary: "Before the rule",
          audit: {
            actorId: alice.actor.id,
            action: "proposal.submit",
            requestId: randomUUID(),
          },
        });
        return p.id;
      });
      await assert.rejects(
        approve(erin, { id, submittedRevisionId: head }),
        placementRefusal,
      );
      const after = await db.query(
        "SELECT status,created_document_id FROM proposals WHERE id=$1",
        [id],
      );
      assert.deepEqual(after.rows[0], {
        status: "submitted",
        created_document_id: null,
      });
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM documents WHERE folder_id=$1 AND deleted_at IS NULL",
            [top],
          )
        ).rows[0].n,
        0,
      );
    },
  );

  await t.test(
    "restore: a document trashed from the top, stored there before the rule, is refused naming the rule",
    async () => {
      const stray = await create(
        erin,
        projectFolder,
        "Stray restored",
        "diagram",
        DIAGRAM,
      );
      await deletion.deleteDocument({
        actor: erin.actor,
        documentId: stray.id,
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: stray.id,
          version: String((await row(stray.id)).version),
        }),
        requestId: randomUUID(),
      });
      // As a diagram that sat at the top before DG-343 and was trashed there.
      // One statement, so the audit row the document trigger demands lands
      // in the same transaction as the move.
      await db.query(
        "WITH moved AS (UPDATE documents SET folder_id=$1, version=version+1 WHERE id=$2 RETURNING id,version,owner_id) INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id) SELECT $3,owner_id,'legacy.fixture',id,version,$4 FROM moved",
        [top, stray.id, randomUUID(), randomUUID()],
      );
      const restore = async () =>
        deletion.restoreDeleted({
          actor: erin.actor,
          documentId: stray.id,
          input: {},
          ifMatch: (
            await deletion.deletedDocument({
              actor: erin.actor,
              documentId: stray.id,
            })
          ).etag,
          requestId: randomUUID(),
        });
      await assert.rejects(restore(), placementRefusal);
      const after = await db.query(
        "SELECT folder_id,deleted_at IS NOT NULL AS trashed FROM documents WHERE id=$1",
        [stray.id],
      );
      assert.deepEqual(after.rows[0], { folder_id: top, trashed: true });
    },
  );

  await t.test(
    "a revision already in an open proposal is refused a second one, also when two submits race, and is proposed again once decided",
    async () => {
      const draft = await create(
        alice,
        root,
        "Alice twice",
        "diagram",
        DIAGRAM,
      );
      const head = (await row(draft.id)).head_revision_id;
      const into = (targetFolderId) =>
        submit(alice, {
          targetFolderId,
          submittedDocumentId: draft.id,
          submittedRevisionId: head,
          expectedPublicationId: null,
        });
      const first = await into(pub["public-assets"]);
      const duplicate = (error) => {
        assert.equal(error?.name, "StoreError", String(error?.stack ?? error));
        assert.equal(error.code, "conflict");
        assert.equal(error.rule, "revision-already-proposed");
        return true;
      };
      // Another folder, or the same one again: refused while it is open.
      await assert.rejects(into(pub["public-templates"]), duplicate);
      await assert.rejects(into(pub["public-assets"]), duplicate);
      const open = async () =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM proposals WHERE submitted_revision_id=$1 AND status='submitted'",
            [head],
          )
        ).rows[0].n;
      assert.equal(await open(), 1);
      // The HTTP submit answers 409 conflict.
      const http = await postJson(alice, "/api/v1/proposals", {
        targetFolderId: pub["public-examples"],
        submittedDocumentId: draft.id,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary: "Again",
      });
      assert.equal(http.status, 409, http.body);
      assert.equal(http.json.code, "conflict", http.body);
      // DG-343 (D4b): the body names the rule.
      assert.equal(http.json.rule, "revision-already-proposed", http.body);
      // Once decided (rejected), the revision may be proposed again.
      await review.decide({
        actor: erin.actor,
        proposalId: first.id,
        input: { decision: "reject", comment: "Not yet." },
        ifMatch: (
          await review.proposal({ actor: erin.actor, proposalId: first.id })
        ).etag,
        requestId: randomUUID(),
      });
      await into(pub["public-templates"]);
      assert.equal(await open(), 1);

      // Two submits of one fresh revision at once: exactly one is stored.
      const racer = await create(alice, root, "Alice race", "diagram", DIAGRAM);
      const racerHead = (await row(racer.id)).head_revision_id;
      const settled = await Promise.allSettled(
        [pub["public-assets"], pub["public-examples"]].map((targetFolderId) =>
          submit(alice, {
            targetFolderId,
            submittedDocumentId: racer.id,
            submittedRevisionId: racerHead,
            expectedPublicationId: null,
          }),
        ),
      );
      assert.equal(
        settled.filter((s) => s.status === "fulfilled").length,
        1,
        JSON.stringify(settled.map((s) => s.reason?.code ?? s.status)),
      );
      const lost = settled.find((s) => s.status === "rejected");
      duplicate(lost.reason);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM proposals WHERE submitted_revision_id=$1",
            [racerHead],
          )
        ).rows[0].n,
        1,
      );

      // The rule is per revision, not per document or base: a later
      // revision of the same document gets its own open proposal beside the
      // first, and is then itself refused a second one.
      const before = await row(racer.id);
      await content.save({
        actor: alice.actor,
        documentId: racer.id,
        input: {
          expectedRevisionId: racerHead,
          yaml: `${DIAGRAM}\n# later\n`,
          schemaVersion: "1",
          summary: "Later",
        },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: racer.id,
          version: String(before.version),
        }),
        requestId: randomUUID(),
      });
      const laterHead = (await row(racer.id)).head_revision_id;
      assert.notEqual(laterHead, racerHead);
      const proposeLater = (targetFolderId) =>
        submit(alice, {
          targetFolderId,
          submittedDocumentId: racer.id,
          submittedRevisionId: laterHead,
          expectedPublicationId: null,
        });
      await proposeLater(pub["public-templates"]);
      const openOfRacer = (
        await db.query(
          "SELECT submitted_revision_id AS revision FROM proposals WHERE submitted_document_id=$1 AND status='submitted' ORDER BY created_at",
          [racer.id],
        )
      ).rows.map((r) => r.revision);
      assert.deepEqual(openOfRacer, [racerHead, laterHead]);
      await assert.rejects(proposeLater(pub["public-examples"]), duplicate);
    },
  );

  await t.test(
    "a keyed submit (MCP proposal_submit) replays its first proposal; another request under the key is conflict",
    async () => {
      const draft = await create(
        alice,
        root,
        "Alice keyed",
        "diagram",
        DIAGRAM,
      );
      const head = (await row(draft.id)).head_revision_id;
      const key = randomUUID();
      const keyed = (targetFolderId, idempotencyKey = key) =>
        review.submit({
          actor: alice.actor,
          input: {
            summary: "Publish",
            targetFolderId,
            submittedDocumentId: draft.id,
            submittedRevisionId: head,
            expectedPublicationId: null,
          },
          requestId: randomUUID(),
          idempotencyKey,
        });
      const counts = async () =>
        (
          await db.query(
            "SELECT (SELECT count(*)::int FROM proposals WHERE submitted_revision_id=$1) AS proposals,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM idempotency_results WHERE key=$2) AS keys",
            [head, key],
          )
        ).rows[0];
      const first = await keyed(pub["public-assets"]);
      const after = await counts();
      assert.deepEqual(
        { proposals: after.proposals, keys: after.keys },
        { proposals: 1, keys: 1 },
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT actor_id,operation,result FROM idempotency_results WHERE key=$1",
            [key],
          )
        ).rows,
        [
          {
            actor_id: alice.actor.id,
            operation: "proposal.submit",
            result: { version: 1, proposalId: first.id },
          },
        ],
      );
      // The same key and request: the first proposal again, nothing written
      // (without the key it would be revision-already-proposed).
      const again = await keyed(pub["public-assets"]);
      assert.equal(again.id, first.id);
      assert.equal(again.status, first.status);
      assert.deepEqual(await counts(), after);
      // Another request under the key: conflict, without the rule.
      await assert.rejects(keyed(pub["public-templates"]), (error) => {
        assert.equal(error.code, "conflict");
        assert.equal(error.rule, undefined);
        return true;
      });
      assert.deepEqual(await counts(), after);
      // Another person's same key is their own: Erin's replay finds nothing
      // of hers, and her submit of Alice's revision is refused as without a
      // key (stores nothing).
      await assert.rejects(
        review.submit({
          actor: erin.actor,
          input: {
            summary: "Publish",
            targetFolderId: pub["public-assets"],
            submittedDocumentId: draft.id,
            submittedRevisionId: head,
            expectedPublicationId: null,
          },
          requestId: randomUUID(),
          idempotencyKey: key,
        }),
      );
      assert.equal((await counts()).keys, 1);
    },
  );
});
