import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";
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
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import {
  MAX_FOLDER_PUBLICATION_DOCUMENTS,
  MAX_FOLDER_PUBLICATION_FOLDERS,
  createFolderPublicationServices,
} from "../../server/managed/folder-publication-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  requestCost,
  withRequestCost,
} from "../../server/managed/request-cost.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import {
  approverShape,
  runHandBack,
} from "./publisher-owns-copy-hand-back.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

// DG-317: the server gives every stored heading a generated comment id, so a
// published or copied text carries `{#s-…}` on its heading. Compare the rest
// exactly and require the id to be there.
function assertStampedText(actual, expected) {
  const id = /^#[^\n]* \{#(s-[a-z0-9]{3,8})\}\n/.exec(actual)?.[1];
  assert.ok(id, `expected a generated heading id in ${JSON.stringify(actual)}`);
  assert.equal(actual, expected.replace(/^(#[^\n]*)\n/, `$1 {#${id}}\n`));
}

/**
 * DG-181 folder publications on PostgreSQL (owner decisions 2026-10-19).
 * Alice publishes a folder of her Personal area into Dana's Public folder:
 * the preview plans it without writing; anyone may request; only Dana (an
 * owner of the destination) and an administrator approve or reject, never
 * the requester herself nor a stranger (both 404); approval needs the
 * current If-Match (stale 412) and replays one Idempotency-Key; everything
 * publishes in one transaction, each copy naming its siblings' copies and
 * its pictures filed in the copy's Media. A republication adds versions,
 * new documents and new sub-folders, and reports the copies that stay in
 * Public although their source left. Dana publishes her own folder directly.
 * Outside unpublished references, refused kinds and the caps block. A
 * single-document proposal of a published folder's document switches its
 * references to the Public copies (owner decision 4). Both writes of a new
 * revision into a Public copy, the republication and the switching
 * approval, are 409 `locked` naming the holder while someone other than
 * the revision's author holds a live draft lock on that copy (DG-204, owner
 * decision 2026-10-25), and succeed once it is released.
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

function pngChunk(type, data = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length,
  );
  return chunk;
}
/** A one-pixel PNG; `red` varies the bytes. */
function png(red = 255) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, red & 255, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
}
function multipart(parts, boundary = `atlas-${randomUUID()}`) {
  const chunks = [];
  for (const part of parts) {
    const headers = [
      `Content-Disposition: form-data; name="${part.name}"${part.filename === undefined ? "" : `; filename="${part.filename}"`}`,
      ...(part.type ? [`Content-Type: ${part.type}`] : []),
    ];
    chunks.push(
      Buffer.from(`--${boundary}\r\n${headers.join("\r\n")}\r\n\r\n`),
      Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value),
      Buffer.from("\r\n"),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-folder-publications-db-"));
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

test("folder publications on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_folder_pub_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-folder-pub-engine-"));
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
  // Alice requests; Dana owns the destination; Bob is a stranger; Erin is
  // an administrator.
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    dana = await employee("Dana"),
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
  const publications = createFolderPublicationServices({
    ...settings,
    loadEngine,
    reviewServices: review,
    people: folders.people,
  });

  // The real composition and server, for the routes and the Media upload.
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
  assert.equal(
    typeof composed.dependencies.folderPublications?.approveFolderPublication,
    "function",
  );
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
  const unsafe = (who, extra = {}) => ({
    ...cookie(who),
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const getHttp = (who, path) => call(port, path, { headers: cookie(who) });
  const postJson = (who, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: unsafe(who, {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      }),
      body: text,
    });
  };
  const uploaded = async (who, documentId, red) => {
    const form = multipart([
      { name: "contentType", value: "image/png" },
      { name: "name", value: "Figure" },
      {
        name: "file",
        filename: "figure.png",
        type: "application/octet-stream",
        value: png(red),
      },
    ]);
    const response = await call(
      port,
      `/api/v1/documents/${documentId}/media/items`,
      {
        method: "POST",
        headers: unsafe(who, {
          "Content-Type": form.contentType,
          "Content-Length": String(form.body.length),
        }),
        body: form.body,
      },
    );
    assert.equal(response.status, 201, response.body);
    return response.json;
  };

  // Areas and folders.
  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  // DG-299: the Catalog is its own area beside Public.
  pub.catalog = (
    await folders.ensureCatalogArea({
      actor: erin.actor,
      requestId: randomUUID(),
    })
  ).value.id;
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
  const alicePersonal = await personal(alice),
    danaPersonal = await personal(dana);
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const newFolder = async (who, parentId, folderName, options = {}) =>
    (
      await folders.create({
        actor: who.actor,
        input: {
          parentId,
          name: folderName,
          accessMode: options.accessMode ?? "inherited",
          owners: [selection(options.owner ?? who)],
          grants: options.grants ?? [
            {
              principal: selection(options.owner ?? who),
              role: "folder-owner",
            },
          ],
        },
        requestId: randomUUID(),
      })
    ).value;
  // Dana's Public folder, made by an administrator. (Public has no
  // restricted folders: everyone signed in reads all of it, DG-126.)
  const teamSpace = await newFolder(erin, pub["public-assets"], "Team", {
    owner: dana,
  });

  const row = async (id) =>
    (
      await db.query(
        "SELECT id,kind,folder_id,owner_id,title,visibility,head_revision_id,publication_id,published_as,version,deleted_at FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const headText = async (id) =>
    (
      await db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].text;
  const publishedText = async (id) =>
    (
      await db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].text;
  const pinsOf = async (revisionId) =>
    (
      await db.query(
        "SELECT reference,document_id,dependency_revision_id,source_publication_id,source_target_document_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const folderRow = async (id) =>
    (
      await db.query(
        "SELECT id,parent_id,name,access_mode FROM folders WHERE id=$1",
        [id],
      )
    ).rows[0];
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM publications) AS publications,(SELECT count(*)::int FROM proposals) AS proposals,(SELECT count(*)::int FROM folder_publications) AS folder_publications,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM idempotency_results) AS keys",
      )
    ).rows[0];
  const documentEtag = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const create = async (who, folderId, title, kind, text) =>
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
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (who, id, text) =>
    content.save({
      actor: who.actor,
      documentId: id,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
      },
      ifMatch: await documentEtag(id),
      requestId: randomUUID(),
    });
  /** A document that shows a chart of its own (DG-574): two files to publish. */
  const withChart = async (who, folderId, title) => {
    const text = `# ${title}\n`;
    const document = await create(who, folderId, title, "doc", text);
    const chart = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: who.actor.id,
        title: `${title} chart`,
        kind: "chart",
        visibility: "shared",
        parentDocumentId: document.id,
        revision: {
          sourceBytes: Buffer.from(
            `${CHART_STARTERS["chart-only"].trimEnd()}\n`,
          ),
          actorId: who.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: who.actor.id,
          action: "document.create",
          requestId: randomUUID(),
        },
      }),
    );
    await save(
      who,
      document.id,
      `${text}\n::chart-asset{ref=ws/${chart.id}}\n`,
    );
  };
  const diagram = (title) =>
    `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n  - id: b\n`;
  const part = (id) => `::diagram{ref=ws/${id}}`;
  const preview = (who, folderId, input = {}) =>
    publications.preview({
      actor: who.actor,
      folderId,
      input,
      requestId: randomUUID(),
    });
  const request_ = (who, sourceFolderId, destinationFolderId, summary) =>
    publications.create({
      actor: who.actor,
      input: {
        sourceFolderId,
        ...(destinationFolderId ? { destinationFolderId } : {}),
        ...(summary === undefined ? {} : { summary }),
      },
      requestId: randomUUID(),
    });
  const approve = (who, created, key = randomUUID(), comment = "Approved.") =>
    publications.approve({
      actor: who.actor,
      folderPublicationId: created.value.id,
      input: { comment },
      ifMatch: created.etag,
      idempotencyKey: key,
      requestId: randomUUID(),
    });
  const decide = (who, created, decision, ifMatch = created.etag) =>
    publications.decide({
      actor: who.actor,
      folderPublicationId: created.value.id,
      input: { decision, comment: "No." },
      ifMatch,
      requestId: randomUUID(),
    });
  const staleTag = (id) =>
    aggregateEtag({ tenantId, kind: "folder-publication", id, version: "99" });

  // Alice's Project: diagram A, a document B that shows A, a document P
  // with a picture, and Sub with diagram C.
  const project = await newFolder(
    alice,
    alicePersonal["personal-diagrams"],
    "Project",
  );
  const sub = await newFolder(alice, project.id, "Sub");
  const a = await create(
    alice,
    project.id,
    "A diagram",
    "diagram",
    diagram("A"),
  );
  const b = await create(
    alice,
    project.id,
    "B document",
    "doc",
    `# B\n\n${part(a.id)}\n`,
  );
  const c = await create(alice, sub.id, "C diagram", "diagram", diagram("C"));
  const p = await create(alice, project.id, "P pictures", "doc", "# P\n");
  const picture = await uploaded(alice, p.id, 7);
  await save(alice, p.id, `# P\n\n![figure](asset:${picture.assetId})\n`);
  const e = await create(
    alice,
    project.id,
    "E leaves",
    "diagram",
    diagram("E"),
  );

  let first, firstApproved;
  await t.test(
    "the preview plans a first publication without writing, and hides what the caller cannot read",
    async () => {
      const before = await counts();
      const plan = await preview(alice, project.id, {
        destinationFolderId: teamSpace.id,
      });
      validateManagedModel("FolderPublicationPreview", plan);
      assert.equal(plan.mode, "request");
      assert.equal(plan.republish, false);
      assert.equal(plan.publicFolderId, null);
      assert.deepEqual(plan.blockers, []);
      assert.deepEqual(
        plan.folders.map((f) => [f.name, f.depth, f.action]),
        [
          ["Project", 0, "create"],
          ["Sub", 1, "create"],
        ],
      );
      assert.deepEqual(plan.items.map((i) => [i.title, i.action]).sort(), [
        ["A diagram", "create"],
        ["B document", "create"],
        ["C diagram", "create"],
        ["E leaves", "create"],
        ["P pictures", "create"],
      ]);
      // B shows A: A publishes first.
      const order = plan.items.map((i) => i.sourceDocumentId);
      assert.ok(order.indexOf(a.id) < order.indexOf(b.id));
      assert.deepEqual(plan.removed, []);
      // Dana owns the destination: she would publish directly.
      const owner = await preview(dana, project.id, {
        destinationFolderId: teamSpace.id,
      }).catch((error) => error);
      // Dana cannot read Alice's Personal folder.
      assert.equal(owner.code, "not-found");
      // A stranger cannot see the folder; an unknown destination is the
      // same 404.
      await rejectsWith(
        preview(bob, project.id, { destinationFolderId: teamSpace.id }),
        ["not-found"],
      );
      await rejectsWith(
        preview(alice, project.id, { destinationFolderId: randomUUID() }),
        ["not-found"],
      );
      // A destination outside Public, the Personal root itself as the
      // source and a fixed folder as the destination are refused. DG-297:
      // Personal has no fixed folders any more, so the source refusal is
      // checked on the Personal root (before: Personal › Diagrams).
      await rejectsWith(
        preview(alice, project.id, {
          destinationFolderId: alicePersonal["personal-documents"],
        }),
        ["invalid-input"],
      );
      const aliceRoot = (
        await folders.ensurePersonalArea({
          actor: alice.actor,
          requestId: randomUUID(),
        })
      ).value.id;
      await rejectsWith(
        preview(alice, aliceRoot, {
          destinationFolderId: teamSpace.id,
        }),
        ["invalid-input"],
      );
      await rejectsWith(
        preview(alice, project.id, {
          destinationFolderId: pub.catalog,
        }),
        ["invalid-input"],
      );
      assert.deepEqual(await counts(), before);
    },
  );

  await t.test(
    "a request is decided only by the destination's owners or an administrator",
    async () => {
      first = await request_(alice, project.id, teamSpace.id, "First cut");
      validateManagedModel("FolderPublication", first.value);
      assert.equal(first.value.mode, "request");
      assert.equal(first.value.status, "submitted");
      assert.equal(first.value.summary, "First cut");
      assert.equal(first.value.items.length, 5);
      // Nothing is in Public yet.
      assert.equal(await folderRow(first.value.publicFolderId), undefined);
      // The requester herself, and a stranger, cannot approve or see it.
      const before = await counts();
      await rejectsWith(approve(alice, first), ["not-found"]);
      await rejectsWith(approve(bob, first), ["not-found"]);
      await rejectsWith(decide(alice, first, "reject"), ["not-found"]);
      await rejectsWith(decide(bob, first, "withdraw"), ["not-found"]);
      await rejectsWith(
        publications.get({
          actor: bob.actor,
          folderPublicationId: first.value.id,
        }),
        ["not-found"],
      );
      await rejectsWith(
        publications.itemSnapshot({
          actor: bob.actor,
          folderPublicationId: first.value.id,
          documentId: b.id,
        }),
        ["not-found"],
      );
      assert.deepEqual(await counts(), before);
      // Lists: Alice sees her request, Dana and Erin as reviewers, Bob none.
      const mine = await publications.list({
        actor: alice.actor,
        role: "requester",
      });
      assert.deepEqual(
        mine.items.map((i) => [i.id, i.name, i.itemCount]),
        [[first.value.id, "Project", 5]],
      );
      for (const [who, ids] of [
        [dana, [first.value.id]],
        [erin, [first.value.id]],
        [bob, []],
        [alice, []],
      ])
        assert.deepEqual(
          (
            await publications.list({ actor: who.actor, role: "reviewer" })
          ).items.map((i) => i.id),
          ids,
        );
      // Dana reads the request and the text one item would publish: B names
      // A's future copy, never Alice's draft.
      const seen = await publications.get({
        actor: dana.actor,
        folderPublicationId: first.value.id,
      });
      assert.equal(seen.etag, first.etag);
      const aItem = first.value.items.find((i) => i.sourceDocumentId === a.id);
      const snapshot = await publications.itemSnapshot({
        actor: dana.actor,
        folderPublicationId: first.value.id,
        documentId: b.id,
      });
      assertStampedText(
        snapshot.text,
        `# B\n\n${part(aItem.publicDocumentId)}\n`,
      );
      // One open request per folder.
      await rejectsWith(request_(alice, project.id, teamSpace.id), [
        "conflict",
      ]);
      const blocked = await preview(alice, project.id, {
        destinationFolderId: teamSpace.id,
      });
      assert.deepEqual(
        blocked.blockers.map((x) => x.code),
        ["open-request"],
      );
    },
  );

  await t.test(
    "approval needs the current If-Match, publishes all in one transaction and replays its key",
    async () => {
      const before = await counts();
      await rejectsWith(
        approve(dana, { ...first, etag: staleTag(first.value.id) }),
        ["precondition-failed"],
      );
      assert.deepEqual(await counts(), before);
      // DG-319: tags travel with the publication: the source folder's and a
      // file's tags, as they are when the publication is approved.
      await db.query(
        "INSERT INTO folder_tags(folder_id,label,position) VALUES ($1,'Gateway',0),($1,'Ops',1)",
        [sub.id],
      );
      await db.query(
        "INSERT INTO document_tags(document_id,label,position) VALUES ($1,'Draft',0)",
        [a.id],
      );
      const key = randomUUID();
      firstApproved = await approve(dana, first, key);
      validateManagedModel("FolderPublication", firstApproved.value);
      assert.equal(firstApproved.value.status, "approved");
      assert.equal(firstApproved.value.decisionActorId, dana.actor.id);
      assert.notEqual(firstApproved.etag, first.etag);
      const after = await counts();
      // Two folders, five copies with one publication each.
      assert.equal(after.folders, before.folders + 2);
      assert.equal(after.documents, before.documents + 5);
      assert.equal(after.publications, before.publications + 5);
      // The Public folders, where the snapshot put them.
      const root = await folderRow(first.value.publicFolderId);
      assert.deepEqual(
        [root.parent_id, root.name, root.access_mode],
        [teamSpace.id, "Project", "inherited"],
      );
      const subCopy = first.value.folders.find((f) => f.depth === 1);
      assert.equal(
        (await folderRow(subCopy.publicFolderId)).parent_id,
        root.id,
      );
      // Alice asked, so Alice owns the new Public folders, not Dana who
      // approved them (owner decision 2026-11-06); Dana keeps managing them
      // through the folder above.
      const folderOwnedBy = async (id, who) => {
        assert.deepEqual(
          (
            await db.query(
              "SELECT subject_id FROM folder_owners WHERE folder_id=$1",
              [id],
            )
          ).rows.map((r) => r.subject_id),
          [who.actor.id],
        );
        assert.deepEqual(
          (
            await db.query(
              "SELECT object_id,role FROM folder_grants WHERE folder_id=$1 AND principal_type='user'",
              [id],
            )
          ).rows,
          [{ object_id: who.actor.objectId, role: "folder-owner" }],
        );
      };
      const newFolders = [root.id, subCopy.publicFolderId];
      for (const id of newFolders) await folderOwnedBy(id, alice);
      const copyOf = (id) =>
        firstApproved.value.items.find((i) => i.sourceDocumentId === id)
          .publicDocumentId;
      const labelsOf = async (table, column, id) =>
        (
          await db.query(
            `SELECT label FROM ${table} WHERE ${column}=$1 ORDER BY position`,
            [id],
          )
        ).rows.map((r) => r.label);
      assert.deepEqual(
        await labelsOf("folder_tags", "folder_id", subCopy.publicFolderId),
        ["Gateway", "Ops"],
      );
      assert.deepEqual(await labelsOf("folder_tags", "folder_id", root.id), []);
      assert.deepEqual(
        await labelsOf("document_tags", "document_id", copyOf(a.id)),
        ["Draft"],
      );
      assert.deepEqual(
        await labelsOf("document_tags", "document_id", copyOf(b.id)),
        [],
      );
      for (const source of [a, b, c, p, e]) {
        const copy = await row(copyOf(source.id));
        assert.equal(copy.visibility, "shared");
        // Alice published it, so Alice owns the copy, not Dana who
        // approved it (owner report 2026-11-06).
        assert.equal(copy.owner_id, alice.actor.id);
        assert.ok(copy.publication_id);
        assert.equal(copy.published_as, null);
        // The Personal document stays the draft and now drafts its copy.
        const draft = await row(source.id);
        assert.equal(draft.published_as, copy.id);
        assert.equal(draft.folder_id, source.folderId);
      }
      // Migration 074 hands back what approvals before it gave the
      // approver: the copies and the new folders, shaped as they were then
      // (Dana's), go back to Alice; a second run changes nothing.
      const copies = [a, b, c, p, e].map((source) => copyOf(source.id));
      await approverShape(db, {
        approver: dana.actor,
        documentIds: copies,
        folderIds: newFolders,
      });
      assert.equal((await row(copies[0])).owner_id, dana.actor.id);
      await folderOwnedBy(root.id, dana);
      await runHandBack(db);
      for (const id of copies)
        assert.equal((await row(id)).owner_id, alice.actor.id);
      for (const id of newFolders) await folderOwnedBy(id, alice);
      const versions = async () =>
        (
          await db.query(
            "SELECT id,version FROM documents WHERE id=ANY($1::uuid[]) UNION ALL SELECT id,version FROM folders WHERE id=ANY($2::uuid[]) ORDER BY id",
            [copies, newFolders],
          )
        ).rows;
      const handedBack = await versions();
      await runHandBack(db);
      assert.deepEqual(await versions(), handedBack);
      assert.equal((await row(copyOf(c.id))).folder_id, subCopy.publicFolderId);
      // B's copy names A's copy, pinned on A's publication.
      const bCopy = await row(copyOf(b.id));
      assertStampedText(
        await publishedText(bCopy.id),
        `# B\n\n${part(copyOf(a.id))}\n`,
      );
      const aCopy = await row(copyOf(a.id));
      assert.deepEqual(
        (await pinsOf(bCopy.head_revision_id)).map((pin) => [
          pin.reference,
          pin.document_id,
          pin.source_publication_id,
          pin.source_target_document_id,
        ]),
        [[`ws/${aCopy.id}`, aCopy.id, aCopy.publication_id, aCopy.id]],
      );
      // P's picture is filed in its copy's Media.
      const filed = (
        await db.query(
          "SELECT asset_id FROM document_media_items WHERE document_id=$1",
          [copyOf(p.id)],
        )
      ).rows.map((r) => r.asset_id);
      assert.deepEqual(filed, [picture.assetId]);
      // The same key replays the same result and writes nothing.
      const settled = await counts();
      const replay = await approve(dana, first, key);
      assert.deepEqual(replay, firstApproved);
      assert.deepEqual(await counts(), settled);
      // Another payload under that key is refused; a new key is a conflict.
      await rejectsWith(approve(dana, first, key, "Other"), ["conflict"]);
      await rejectsWith(approve(dana, firstApproved), ["conflict"]);
      await rejectsWith(decide(dana, firstApproved, "reject"), ["conflict"]);
      assert.deepEqual(await counts(), settled);
    },
  );

  await t.test(
    "a republication adds versions, new documents and folders, and keeps removed copies",
    async () => {
      const copyOf = (id) =>
        firstApproved.value.items.find((i) => i.sourceDocumentId === id)
          .publicDocumentId;
      const cCopy = await row(copyOf(c.id));
      await save(alice, c.id, diagram("C two"));
      const sub2 = await newFolder(alice, project.id, "Sub two");
      const d = await create(
        alice,
        sub2.id,
        "D diagram",
        "diagram",
        diagram("D"),
      );
      await deletion.deleteDocument({
        actor: alice.actor,
        documentId: e.id,
        ifMatch: await documentEtag(e.id),
        requestId: randomUUID(),
      });
      // The destination follows the earlier publication.
      const plan = await preview(alice, project.id);
      assert.equal(plan.republish, true);
      assert.equal(plan.publicFolderId, first.value.publicFolderId);
      assert.equal(plan.destinationFolderId, teamSpace.id);
      assert.deepEqual(plan.blockers, []);
      assert.deepEqual(
        plan.folders.map((f) => [f.name, f.action]),
        [
          ["Project", "existing"],
          ["Sub", "existing"],
          ["Sub two", "create"],
        ],
      );
      assert.deepEqual(plan.items.map((i) => [i.title, i.action]).sort(), [
        ["A diagram", "unchanged"],
        ["B document", "unchanged"],
        ["C diagram", "update"],
        ["D diagram", "create"],
        ["P pictures", "unchanged"],
      ]);
      assert.deepEqual(plan.removed, [
        { documentId: copyOf(e.id), title: "E leaves" },
      ]);
      // A different destination is refused: the copy decides where it goes.
      await rejectsWith(
        preview(alice, project.id, {
          destinationFolderId: pub["public-examples"],
        }),
        ["invalid-input"],
      );
      // Owner report 2026-11-06 (production defect): Alice published the
      // folder, so she owns its Public copy, and her republication goes
      // live at once, without review.
      assert.equal(plan.mode, "direct");
      // DG-204: Dana holds a live draft lock on C's Public copy; the
      // republication would append Alice's revision to it and is refused.
      const locks = composed.dependencies.locks;
      await locks.acquire({
        actor: dana.actor,
        documentId: cCopy.id,
        requestId: randomUUID(),
      });
      const lockedOut = await counts();
      const refused = await rejectsWith(request_(alice, project.id), [
        "locked",
      ]);
      assert.equal(refused.holderName, "Dana");
      assert.deepEqual(await counts(), lockedOut, "nothing written");
      await locks.release({ actor: dana.actor, documentId: cCopy.id });
      const before = await counts();
      const done = await request_(alice, project.id);
      assert.equal(done.value.status, "approved");
      assert.equal(done.value.mode, "direct");
      assert.equal(done.value.decisionActorId, alice.actor.id);
      const after = await counts();
      assert.equal(after.folders, before.folders + 1);
      assert.equal(after.documents, before.documents + 1);
      assert.equal(after.publications, before.publications + 2);
      const cNow = await row(cCopy.id);
      assert.notEqual(cNow.publication_id, cCopy.publication_id);
      assert.equal(await publishedText(cCopy.id), diagram("C two"));
      // The removed copy stays in Public.
      const eCopy = await row(copyOf(e.id));
      assert.equal(eCopy.deleted_at, null);
      const dItem = done.value.items.find((i) => i.sourceDocumentId === d.id);
      const sub2Copy = done.value.folders.find((f) => f.name === "Sub two");
      assert.equal(
        (await row(dItem.publicDocumentId)).folder_id,
        sub2Copy.publicFolderId,
      );
      // Nothing left to publish.
      assert.deepEqual(
        (await preview(alice, project.id)).blockers.map((x) => x.code),
        ["nothing-to-publish"],
      );
    },
  );

  await t.test(
    "a single-document proposal switches its references to the Public copies (owner decision 4)",
    async () => {
      const copyOf = (id) =>
        firstApproved.value.items.find((i) => i.sourceDocumentId === id)
          .publicDocumentId;
      const bCopy = await row(copyOf(b.id));
      const aCopy = await row(copyOf(a.id));
      await save(alice, b.id, `# B\n\nMore.\n\n${part(a.id)}\n`);
      const head = (await row(b.id)).head_revision_id;
      const proposal = await review.submit({
        actor: alice.actor,
        input: {
          targetDocumentId: bCopy.id,
          submittedDocumentId: b.id,
          submittedRevisionId: head,
          expectedPublicationId: bCopy.publication_id,
          summary: "More.",
        },
        requestId: randomUUID(),
      });
      const approveIt = async () =>
        review.approve({
          actor: dana.actor,
          proposalId: proposal.id,
          input: {
            expectedPublicationId: bCopy.publication_id,
            submittedRevisionId: head,
            comment: "Yes.",
          },
          ifMatch: (
            await review.proposal({
              actor: dana.actor,
              proposalId: proposal.id,
            })
          ).etag,
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        });
      // DG-204: the approval appends a switched revision to B's Public
      // copy, so Dana's live draft lock on that copy refuses it.
      const locks = composed.dependencies.locks;
      await locks.acquire({
        actor: dana.actor,
        documentId: bCopy.id,
        requestId: randomUUID(),
      });
      const lockedOut = await counts();
      const refused = await rejectsWith(approveIt(), ["locked"]);
      assert.equal(refused.holderName, "Dana");
      assert.deepEqual(await counts(), lockedOut, "nothing written");
      assert.deepEqual(await row(bCopy.id), bCopy);
      await locks.release({ actor: dana.actor, documentId: bCopy.id });
      await approveIt();
      const now_ = await row(bCopy.id);
      assert.notEqual(now_.publication_id, bCopy.publication_id);
      assertStampedText(
        await publishedText(bCopy.id),
        `# B\n\nMore.\n\n${part(aCopy.id)}\n`,
      );
      // Alice's draft keeps naming her own A.
      assertStampedText(
        await headText(b.id),
        `# B\n\nMore.\n\n${part(a.id)}\n`,
      );
    },
  );

  await t.test(
    "an owner of the destination publishes directly; an administrator approves",
    async () => {
      const own = await newFolder(
        dana,
        danaPersonal["personal-diagrams"],
        "Dana's",
      );
      await create(dana, own.id, "Dana diagram", "diagram", diagram("Dana"));
      assert.equal(
        (await preview(dana, own.id, { destinationFolderId: teamSpace.id }))
          .mode,
        "direct",
      );
      const direct = await request_(dana, own.id, teamSpace.id);
      assert.equal(direct.value.mode, "direct");
      assert.equal(direct.value.status, "approved");
      assert.equal(direct.value.decisionActorId, dana.actor.id);
      assert.ok(await folderRow(direct.value.publicFolderId));
      // A request of Alice's, approved by an administrator.
      const second = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Second",
      );
      await create(alice, second.id, "S diagram", "diagram", diagram("S"));
      const asked = await request_(alice, second.id, teamSpace.id);
      assert.equal(asked.value.mode, "request");
      assert.equal((await approve(erin, asked)).value.status, "approved");
    },
  );

  await t.test(
    "the requester withdraws, an approver rejects, a stale If-Match is 412",
    async () => {
      const third = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Third",
      );
      await create(alice, third.id, "T diagram", "diagram", diagram("T"));
      const asked = await request_(alice, third.id, teamSpace.id);
      await rejectsWith(
        decide(alice, asked, "withdraw", staleTag(asked.value.id)),
        ["precondition-failed"],
      );
      const withdrawn = await decide(alice, asked, "withdraw");
      assert.equal(withdrawn.value.status, "withdrawn");
      await rejectsWith(approve(dana, asked), ["conflict"]);
      const again = await request_(alice, third.id, teamSpace.id);
      await rejectsWith(decide(dana, again, "withdraw"), ["not-found"]);
      const rejected = await decide(dana, again, "reject");
      assert.equal(rejected.value.status, "rejected");
      assert.equal(rejected.value.decisionActorId, dana.actor.id);
      assert.equal(await folderRow(again.value.publicFolderId), undefined);
    },
  );

  await t.test(
    "outside unpublished references, refused kinds and the caps block",
    async () => {
      const before = await counts();
      // A reference to Alice's own draft outside the folder blocks and is
      // named; one to a published Public document does not.
      const loose = await create(
        alice,
        alicePersonal["personal-diagrams"],
        "Loose diagram",
        "diagram",
        diagram("Loose"),
      );
      const fourth = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Fourth",
      );
      const copyOf = (id) =>
        firstApproved.value.items.find((i) => i.sourceDocumentId === id)
          .publicDocumentId;
      const outside = await create(
        alice,
        fourth.id,
        "Outside",
        "doc",
        `# O\n\n${part(loose.id)}\n`,
      );
      const publicPart = await create(
        alice,
        fourth.id,
        "Public part",
        "doc",
        `# Q\n\n${part(copyOf(a.id))}\n`,
      );
      // DG-315 (owner decision 2026-11-05): Alice's own draft outside the
      // folder goes to Public with it, into the folder's Public copy.
      const along = await preview(alice, fourth.id, {
        destinationFolderId: teamSpace.id,
      });
      assert.deepEqual(along.blockers, []);
      assert.deepEqual(
        along.items
          .map((i) => [i.sourceDocumentId, i.title, i.action])
          .sort(([, a], [, b]) => (a < b ? -1 : a > b ? 1 : 0)),
        [
          [loose.id, "Loose diagram", "create"],
          [outside.id, "Outside", "create"],
          [publicPart.id, "Public part", "create"],
        ],
      );
      // A component refused by its destination. DG-298: Public's Assets
      // section takes every ordinary kind, so the refusal comes from
      // Public/Projects, where only a project folder lands.
      const parts = await newFolder(
        alice,
        alicePersonal["personal-components"],
        "Parts",
      );
      const component = await create(
        alice,
        parts.id,
        "Gear",
        "component",
        diagram("Gear"),
      );
      assert.deepEqual(
        (
          await preview(alice, parts.id, {
            destinationFolderId: pub["public-projects"],
          })
        ).blockers,
        [
          {
            code: "refused-kind",
            documentId: component.id,
            title: "Gear",
            sourceFolderId: parts.id,
            kept: false,
          },
          // Left out, nothing else would go.
          { code: "nothing-to-publish" },
        ],
      );
      // The caps.
      const many = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Many",
      );
      for (let i = 0; i <= MAX_FOLDER_PUBLICATION_DOCUMENTS; i += 1)
        await create(alice, many.id, `M${i}`, "diagram", diagram(`M${i}`));
      assert.deepEqual(
        (
          await preview(alice, many.id, { destinationFolderId: teamSpace.id })
        ).blockers.map((x) => x.code),
        ["too-many-documents"],
      );
      // The limit reached through the documents' own charts: 501 documents
      // that each show one are 1002 files, answered with no file listed.
      const charted = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Charted",
      );
      for (let i = 0; i <= MAX_FOLDER_PUBLICATION_DOCUMENTS / 2; i += 1)
        await withChart(alice, charted.id, `C${i}`);
      const full = await preview(alice, charted.id, {
        destinationFolderId: teamSpace.id,
      });
      assert.deepEqual(
        full.blockers.map((x) => x.code),
        ["too-many-documents"],
      );
      assert.deepEqual(full.items, []);
      await rejectsWith(request_(alice, charted.id, teamSpace.id), [
        "conflict",
      ]);
      const wide = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Wide",
      );
      for (let i = 0; i < MAX_FOLDER_PUBLICATION_FOLDERS; i += 1)
        await newFolder(alice, wide.id, `W${i}`);
      assert.deepEqual(
        (
          await preview(alice, wide.id, { destinationFolderId: teamSpace.id })
        ).blockers.map((x) => x.code),
        ["too-many-folders"],
      );
      await rejectsWith(request_(alice, wide.id, teamSpace.id), ["conflict"]);
      const settled = await counts();
      assert.equal(settled.folder_publications, before.folder_publications);
      assert.equal(settled.publications, before.publications);
    },
  );

  await t.test(
    "the routes: preview, create, approve with If-Match and Idempotency-Key",
    async () => {
      const fifth = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Fifth",
      );
      await create(alice, fifth.id, "F diagram", "diagram", diagram("F"));
      const previewed = await postJson(
        alice,
        `/api/v1/folders/${fifth.id}/publish-preview`,
        { destinationFolderId: teamSpace.id },
      );
      assert.equal(previewed.status, 200, previewed.body);
      assert.equal(previewed.json.mode, "request");
      const hidden = await postJson(
        bob,
        `/api/v1/folders/${fifth.id}/publish-preview`,
        { destinationFolderId: teamSpace.id },
      );
      assert.equal(hidden.status, 404, hidden.body);
      const created = await postJson(alice, "/api/v1/folder-publications", {
        sourceFolderId: fifth.id,
        destinationFolderId: teamSpace.id,
      });
      assert.equal(created.status, 201, created.body);
      const id = created.json.id;
      assert.ok(created.headers.etag);
      const path = `/api/v1/folder-publications/${id}`;
      assert.equal((await getHttp(alice, path)).status, 200);
      assert.equal((await getHttp(bob, path)).status, 404);
      const listed = await getHttp(
        dana,
        "/api/v1/folder-publications?role=reviewer",
      );
      assert.equal(listed.status, 200, listed.body);
      assert.ok(listed.json.items.some((i) => i.id === id));
      const body = { comment: "Ok." };
      const missing = await postJson(dana, `${path}/approve`, body, {
        "Idempotency-Key": randomUUID(),
      });
      assert.equal(missing.status, 428, missing.body);
      const noKey = await postJson(dana, `${path}/approve`, body, {
        "If-Match": created.headers.etag,
      });
      assert.equal(noKey.status, 400, noKey.body);
      const stale = await postJson(dana, `${path}/approve`, body, {
        "If-Match": staleTag(id),
        "Idempotency-Key": randomUUID(),
      });
      assert.equal(stale.status, 412, stale.body);
      const own = await postJson(alice, `${path}/approve`, body, {
        "If-Match": created.headers.etag,
        "Idempotency-Key": randomUUID(),
      });
      assert.equal(own.status, 404, own.body);
      const key = randomUUID();
      const approved = await postJson(dana, `${path}/approve`, body, {
        "If-Match": created.headers.etag,
        "Idempotency-Key": key,
      });
      assert.equal(approved.status, 201, approved.body);
      assert.equal(approved.json.status, "approved");
      const replay = await postJson(dana, `${path}/approve`, body, {
        "If-Match": created.headers.etag,
        "Idempotency-Key": key,
      });
      assert.equal(replay.status, 201, replay.body);
      assert.deepEqual(replay.json, approved.json);
      assert.equal(replay.headers.etag, approved.headers.etag);
    },
  );

  // GitHub #16: what is in the Trash never looks live to folder publishing.
  const trash = async (who, folderId) =>
    folders.deleteFolder({
      actor: who.actor,
      folderId,
      ifMatch: aggregateEtag({
        tenantId,
        kind: "folder",
        id: folderId,
        version: (
          await db.query(
            "SELECT version::text AS version FROM folders WHERE id=$1",
            [folderId],
          )
        ).rows[0].version,
      }),
      requestId: randomUUID(),
    });
  const trashDestination = await newFolder(
    erin,
    pub["public-assets"],
    "Team two",
    { owner: dana },
  );

  await t.test(
    "GitHub #16: a subfolder in the Trash is left out of the publication plan",
    async () => {
      const seventh = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Seventh",
      );
      await create(alice, seventh.id, "G diagram", "diagram", diagram("G"));
      const binned = await newFolder(alice, seventh.id, "Binned");
      await create(alice, binned.id, "H diagram", "diagram", diagram("H"));
      await trash(alice, binned.id);
      const plan = await preview(alice, seventh.id, {
        destinationFolderId: trashDestination.id,
      });
      assert.deepEqual(
        plan.folders.map((f) => [f.name, f.depth, f.action]),
        [["Seventh", 0, "create"]],
      );
      assert.deepEqual(
        plan.items.map((i) => i.title),
        ["G diagram"],
      );
    },
  );

  await t.test(
    "GitHub #16: an open request blocks deleting its source, a folder above it and its destination; withdrawn, they go",
    async () => {
      const openBlock = (e) =>
        e.code === "folder-blocked" &&
        e.blockers.restoring === false &&
        e.blockers.openPublications === 1;
      const destination = await newFolder(
        erin,
        pub["public-assets"],
        "Team three",
        { owner: dana },
      );
      const outer = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Ninth area",
      );
      const ninth = await newFolder(alice, outer.id, "Ninth");
      await create(alice, ninth.id, "N diagram", "diagram", diagram("N"));
      const asked = await request_(alice, ninth.id, destination.id);
      const before = await counts();
      for (const [who, id] of [
        [alice, ninth.id],
        [alice, outer.id],
        [dana, destination.id],
      ])
        await assert.rejects(trash(who, id), openBlock);
      assert.deepEqual(await counts(), before);
      await decide(alice, asked, "withdraw");
      await trash(alice, outer.id);
      await trash(dana, destination.id);
    },
  );

  await t.test(
    "GitHub #16: a Public copy in the Trash is missing: publishing again is the public-folder-missing blocker, not a 404",
    async () => {
      const eighth = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Eighth",
      );
      await create(alice, eighth.id, "I diagram", "diagram", diagram("I"));
      const done = await approve(
        dana,
        await request_(alice, eighth.id, trashDestination.id),
      );
      assert.equal(done.value.status, "approved");
      await trash(dana, done.value.publicFolderId);
      assert.deepEqual(
        (await preview(alice, eighth.id)).blockers.map((x) => x.code),
        ["public-folder-missing", "copy-deleted"],
      );
    },
  );
  await t.test(
    "owner request 2026-11-06: a folder published for chosen people is a hidden Public folder they, its owners and administrators see",
    async () => {
      const frank = await employee("Frank");
      const hiddenSource = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Secret plans",
      );
      const q = await create(
        alice,
        hiddenSource.id,
        "Q diagram",
        "diagram",
        diagram("Q"),
      );
      const first = await preview(alice, hiddenSource.id, {
        destinationFolderId: teamSpace.id,
      });
      assert.equal(first.accessChoice, true);
      assert.equal(first.access, "everyone");
      assert.deepEqual(first.people, []);
      // Products and Projects are seen by everyone: no choice there.
      assert.equal(
        (
          await preview(alice, hiddenSource.id, {
            destinationFolderId: pub["public-products"],
          })
        ).accessChoice,
        false,
      );
      await rejectsWith(
        preview(alice, hiddenSource.id, {
          destinationFolderId: pub["public-products"],
          access: "people",
        }),
        ["invalid-input"],
      );
      const ask = (readers, access = "people") =>
        publications.create({
          actor: alice.actor,
          input: {
            sourceFolderId: hiddenSource.id,
            destinationFolderId: teamSpace.id,
            access,
            ...(readers === undefined ? {} : { readers }),
          },
          requestId: randomUUID(),
        });
      // Gina is in the directory but has never signed in: the people search
      // finds her without an Atlas account, and she can still be chosen.
      const gina = randomUUID();
      evidence.set(gina, {
        tenantId,
        objectId: gina,
        displayName: "Gina",
        eligible: true,
        complete: true,
        groupIds: [],
        identityVersion: "1",
        verifiedAt: now - 1,
        expiresAt: now + 600000,
      });
      const before = await counts();
      // People are chosen by directory object ID, as the search finds them.
      for (const readers of [
        undefined,
        [alice.actor.objectId],
        [frank.actor.objectId, frank.actor.objectId],
        [randomUUID()],
        [frank.actor.id],
      ])
        await rejectsWith(ask(readers), ["invalid-input"]);
      await rejectsWith(ask([frank.actor.objectId], "everyone"), [
        "invalid-input",
      ]);
      assert.deepEqual(await counts(), before);

      const asked = await ask([frank.actor.objectId, gina]);
      assert.equal(asked.value.access, "people");
      const ginaSubject = (
        await db.query("SELECT id FROM subjects WHERE object_id=$1", [gina])
      ).rows[0]?.id;
      assert.ok(ginaSubject, "the chosen colleague now has an Atlas record");
      assert.deepEqual(asked.value.people, [
        {
          subjectId: frank.actor.id,
          objectId: frank.actor.objectId,
          displayName: "Frank",
        },
        { subjectId: ginaSubject, objectId: gina, displayName: "Gina" },
      ]);
      const done = await approve(dana, asked);
      assert.equal(done.value.status, "approved");
      assert.equal(done.value.access, "people");
      const hidden = done.value.publicFolderId;
      assert.equal((await folderRow(hidden)).access_mode, "restricted");
      // The publisher owns it, the owner of the Public folder above stays
      // a co-owner, and the chosen person reads it.
      const owners = (
        await db.query(
          "SELECT s.display_name FROM folder_owners o JOIN subjects s ON s.id=o.subject_id WHERE o.folder_id=$1 ORDER BY 1",
          [hidden],
        )
      ).rows.map((r) => r.display_name);
      assert.deepEqual(owners, ["Alice", "Dana"]);
      const grants = (
        await db.query(
          "SELECT s.display_name,g.role FROM folder_grants g JOIN subjects s ON s.tenant_id=g.tenant_id AND s.object_id=g.object_id WHERE g.folder_id=$1 ORDER BY 1",
          [hidden],
        )
      ).rows.map((r) => [r.display_name, r.role]);
      assert.deepEqual(grants, [
        ["Alice", "folder-owner"],
        ["Dana", "folder-owner"],
        ["Frank", "reader"],
        ["Gina", "reader"],
      ]);
      const copy = done.value.items[0].publicDocumentId;
      assert.equal((await row(copy)).owner_id, alice.actor.id);
      const copyPublication = (
        await db.query(
          "SELECT id FROM publications WHERE document_id=$1 ORDER BY number DESC LIMIT 1",
          [copy],
        )
      ).rows[0].id;
      for (const [who, status] of [
        [alice, 200],
        [dana, 200],
        [erin, 200],
        [frank, 200],
        [bob, 404],
      ]) {
        assert.equal(
          (await getHttp(who, `/api/v1/folders/${hidden}`)).status,
          status,
          `${who.actor.displayName} folder`,
        );
        // A reader opens the copy as published, as everyone does in Public.
        assert.equal(
          (await getHttp(who, `/api/v1/publications/${copyPublication}`))
            .status,
          status,
          `${who.actor.displayName} document`,
        );
      }
      // A republication keeps who sees it; it cannot choose again.
      const again = await preview(alice, hiddenSource.id);
      assert.equal(again.accessChoice, false);
      assert.equal(again.access, "people");
      assert.deepEqual(
        again.people.map((x) => x.displayName),
        ["Frank", "Gina"],
      );
      await rejectsWith(preview(alice, hiddenSource.id, { access: "people" }), [
        "invalid-input",
      ]);
      // Its owners manage it, but cannot drop the co-owner from above: the
      // same change keeping Dana is accepted, so the refusal is about Dana.
      const folderTag = async () =>
        aggregateEtag({
          tenantId,
          kind: "folder",
          id: hidden,
          version: String(
            (
              await db.query("SELECT version FROM folders WHERE id=$1", [
                hidden,
              ])
            ).rows[0].version,
          ),
        });
      const regrant = async (owners) =>
        folders.setGrants({
          actor: alice.actor,
          folderId: hidden,
          input: {
            accessMode: "restricted",
            owners: owners.map(selection),
            grants: [
              ...owners.map((o) => ({
                principal: selection(o),
                role: "folder-owner",
              })),
              { principal: selection(frank), role: "reader" },
            ],
          },
          ifMatch: await folderTag(),
          requestId: randomUUID(),
        });
      await regrant([alice, dana]);
      await rejectsWith(regrant([alice]), ["forbidden", "not-found"]);
      // A folder published for everyone may not show what only Frank sees.
      const open = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Open notes",
      );
      await create(alice, open.id, "R doc", "doc", `# R\n\n${part(copy)}\n`);
      assert.deepEqual(
        (
          await preview(alice, open.id, { destinationFolderId: teamSpace.id })
        ).blockers.map((x) => x.code),
        ["unpublished-reference", "nothing-to-publish"],
      );
      assert.ok(q.id);
    },
  );

  await t.test(
    "owner request 2026-11-06: a folder publishes without the files that cannot go; a private draft goes once it has no errors and stays private",
    async () => {
      const destination = await newFolder(
        erin,
        pub["public-assets"],
        "Team four",
        { owner: dana },
      );
      const mixed = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Mixed",
      );
      const inner = await newFolder(alice, mixed.id, "Inner");
      const good = await create(
        alice,
        mixed.id,
        "Good diagram",
        "diagram",
        diagram("Good"),
      );
      // A private draft with two errors and a warning, as an import or an
      // unfinished edit leaves it in Personal.
      const draft = await store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: inner.id,
          ownerId: alice.actor.id,
          title: "Draft diagram",
          kind: "diagram",
          visibility: "private",
          catalogSource: null,
          revision: {
            sourceBytes: Buffer.from(
              'diagram: "1"\ntitle: Draft\nnodes: 7\n',
              "utf8",
            ),
            actorId: alice.actor.id,
            valid: false,
            diagnostics: [
              { severity: "error", message: "nodes must be a list" },
              { severity: "error", message: "a node needs an id" },
              { severity: "warning", message: "no edges" },
            ],
            schemaVersion: "1",
            rendererVersion: "fixture",
          },
          audit: {
            actorId: alice.actor.id,
            action: "document.create",
            requestId: randomUUID(),
          },
        }),
      );
      const first = await preview(alice, mixed.id, {
        destinationFolderId: destination.id,
      });
      // The tree: every folder names its parent, every file its folder.
      assert.deepEqual(
        first.folders.map((f) => [f.name, f.sourceFolderId, f.sourceParentId]),
        [
          ["Mixed", mixed.id, null],
          ["Inner", inner.id, mixed.id],
        ],
      );
      assert.deepEqual(
        first.items.map((i) => [i.title, i.sourceFolderId, i.action]),
        [["Good diagram", mixed.id, "create"]],
      );
      assert.deepEqual(first.blockers, [
        {
          code: "draft-errors",
          documentId: draft.id,
          title: "Draft diagram",
          count: 2,
          sourceFolderId: inner.id,
          kept: false,
        },
      ]);
      const ask = (leaveOut) =>
        publications.create({
          actor: alice.actor,
          input: {
            sourceFolderId: mixed.id,
            destinationFolderId: destination.id,
            ...(leaveOut ? { leaveOut: true } : {}),
          },
          requestId: randomUUID(),
        });
      // Without leaving it out the whole folder is refused, as before.
      const before = await counts();
      await rejectsWith(ask(false), ["conflict"]);
      assert.deepEqual(await counts(), before);
      // Left out, the rest goes.
      const leftOutDone = await approve(dana, await ask(true));
      assert.equal(leftOutDone.value.status, "approved");
      assert.deepEqual(
        leftOutDone.value.items.map((i) => i.sourceDocumentId),
        [good.id],
      );
      assert.ok((await row(good.id)).published_as);
      assert.equal((await row(draft.id)).published_as, null);

      // Fixed, the draft goes; its Public copy is shared, the draft itself
      // stays private in Personal and is linked to that copy.
      await save(alice, draft.id, diagram("Draft"));
      const fixed = await preview(alice, mixed.id);
      assert.deepEqual(fixed.blockers, []);
      assert.deepEqual(fixed.items.map((i) => [i.title, i.action]).sort(), [
        ["Draft diagram", "create"],
        ["Good diagram", "unchanged"],
      ]);
      // Alice owns the Public copies now, so publishing again is direct;
      // a request still waiting goes to Dana.
      const settle = async (created) =>
        created.value.status === "submitted" ? approve(dana, created) : created;
      const fixedDone = await settle(await request_(alice, mixed.id));
      assert.equal(fixedDone.value.status, "approved");
      const draftRow = await row(draft.id);
      assert.equal(draftRow.visibility, "private");
      const draftCopy = fixedDone.value.items.find(
        (i) => i.sourceDocumentId === draft.id,
      ).publicDocumentId;
      assert.equal(draftRow.published_as, draftCopy);
      const draftCopyRow = await row(draftCopy);
      assert.equal(draftCopyRow.visibility, "shared");
      assert.equal(await publishedText(draftCopy), diagram("Draft"));

      // Broken again, it is left out and its Public copy is kept as it
      // was; a file that shows a left-out file is left out with it.
      await save(alice, draft.id, 'diagram: "1"\ntitle: Draft\nnodes: 7\n');
      assert.equal((await row(draft.id)).visibility, "private");
      const goodCopy = (await row(good.id)).published_as;
      await deletion.deleteDocument({
        actor: alice.actor,
        documentId: goodCopy,
        ifMatch: await documentEtag(goodCopy),
        requestId: randomUUID(),
      });
      const notes = await create(
        alice,
        mixed.id,
        "Notes",
        "doc",
        `# Notes\n\n${part(good.id)}\n`,
      );
      const plan = await preview(alice, mixed.id);
      const byCode = (list) =>
        [...list].sort((x, y) => (x.code < y.code ? -1 : 1));
      assert.deepEqual(
        byCode(plan.blockers.filter((b) => b.documentId)).map((b) => ({
          ...b,
          count: undefined,
        })),
        byCode([
          {
            code: "copy-deleted",
            documentId: good.id,
            title: "Good diagram",
            sourceFolderId: mixed.id,
            kept: false,
          },
          {
            code: "draft-errors",
            documentId: draft.id,
            title: "Draft diagram",
            sourceFolderId: inner.id,
            kept: true,
          },
          {
            code: "uses-left-out",
            documentId: notes.id,
            title: "Notes",
            uses: "Good diagram",
            sourceFolderId: mixed.id,
            kept: false,
          },
        ]).map((b) => ({ ...b, count: undefined })),
      );
      // Nothing else changes: even leaving them out there is nothing to
      // publish, and a folder-level blocker is never skipped.
      assert.ok(plan.blockers.some((b) => b.code === "nothing-to-publish"));
      await rejectsWith(ask(true), ["conflict"]);
      // A new file goes without the three; the kept copy stays as it was.
      const added = await create(
        alice,
        inner.id,
        "Added diagram",
        "diagram",
        diagram("Added"),
      );
      const lastDone = await settle(
        await publications.create({
          actor: alice.actor,
          input: { sourceFolderId: mixed.id, leaveOut: true },
          requestId: randomUUID(),
        }),
      );
      assert.deepEqual(
        lastDone.value.items.map((i) => i.sourceDocumentId),
        [added.id],
      );
      assert.equal(await publishedText(draftCopy), diagram("Draft"));
      assert.equal((await row(draftCopy)).deleted_at, null);
      assert.equal((await row(notes.id)).published_as, null);
    },
  );

  await t.test(
    "DG-525: a document with a legacy title over 512 characters is left out with its blocker; the rest publishes",
    async () => {
      const destination = await newFolder(
        erin,
        pub["public-assets"],
        "Team legacy",
        { owner: dana },
      );
      const folder = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Legacy titles",
      );
      const fine = await create(
        alice,
        folder.id,
        "Fine diagram",
        "diagram",
        diagram("Fine"),
      );
      const long = await create(
        alice,
        folder.id,
        "Long diagram",
        "diagram",
        diagram("Long"),
      );
      // Written directly, as Atlas wrote titles before it capped them: the
      // version advances and the audit row is in the same transaction.
      const legacyTitle = (id, title, actorId) =>
        store.transaction(async (tx) => {
          const { rows } = await tx.query(
            "UPDATE documents SET title=$2,version=version+1 WHERE id=$1 RETURNING version",
            [id, title],
          );
          await tx.audit.append({
            actorId,
            action: "legacy-title.fixture",
            requestId: randomUUID(),
            resourceId: id,
            resourceVersion: String(rows[0].version),
          });
        });
      const longTitle = `Long ${"l".repeat(600)}`;
      await legacyTitle(long.id, longTitle, alice.actor.id);
      const plan = await preview(alice, folder.id, {
        destinationFolderId: destination.id,
      });
      assert.deepEqual(
        plan.items.map((i) => [i.title, i.action]),
        [["Fine diagram", "create"]],
      );
      // The blocker names it by its shown title, never the stored one.
      assert.deepEqual(plan.blockers, [
        {
          code: "title-too-long",
          documentId: long.id,
          title: `Long ${"l".repeat(506)}…`,
          sourceFolderId: folder.id,
          kept: false,
        },
      ]);
      const ask = (leaveOut) =>
        publications.create({
          actor: alice.actor,
          input: {
            sourceFolderId: folder.id,
            destinationFolderId: destination.id,
            ...(leaveOut ? { leaveOut: true } : {}),
          },
          requestId: randomUUID(),
        });
      // Without leaving it out the whole folder is refused.
      const before = await counts();
      await rejectsWith(ask(false), ["conflict"]);
      assert.deepEqual(await counts(), before);
      // Left out, the rest goes; the legacy document is untouched.
      const done = await approve(dana, await ask(true));
      assert.equal(done.value.status, "approved");
      assert.deepEqual(
        done.value.items.map((i) => i.sourceDocumentId),
        [fine.id],
      );
      assert.ok((await row(fine.id)).published_as);
      assert.equal((await row(long.id)).published_as, null);
      assert.equal(
        (await db.query("SELECT title FROM documents WHERE id=$1", [long.id]))
          .rows[0].title,
        longTitle,
      );
    },
  );

  // DG-341 (owner decision 2026-11-10): a big folder publishes in batches.
  // Small batches here (12 units: 12 created folders, or 4 changed
  // documents) and at most 2 batches per call, so about 60 documents in
  // 30 folders take several calls.
  const batched = createFolderPublicationServices({
    ...settings,
    loadEngine,
    reviewServices: review,
    people: folders.people,
    folderPublicationBatch: { units: 12, callBatches: 2 },
  });
  const goOn = (who, id) =>
    batched.continue({
      actor: who.actor,
      folderPublicationId: id,
      input: {},
      requestId: randomUUID(),
    });
  const sourceIds = async (pubId, column) =>
    (
      await db.query(
        `SELECT i.source_document_id AS id,d.published_as FROM folder_publication_items i JOIN documents d ON d.id=i.source_document_id WHERE i.folder_publication_id=$1 ORDER BY i.position`,
        [pubId],
      )
    ).rows.map((r) => (column ? r[column] : r));
  const fpRow = async (id) =>
    (
      await db.query(
        "SELECT status,version::text AS version,folders_done,published_count,batch_count,failure_code,failure_position FROM folder_publications WHERE id=$1",
        [id],
      )
    ).rows[0];
  // A raw update of a folder publication row, which the database refuses
  // whatever the services do: in its own transaction, with the audit row
  // the deferred audit check wants, so the refusal is `message`'s check.
  const forged = async (id, set, message) => {
    const before = await fpRow(id);
    await db.query("BEGIN");
    try {
      await db.query(
        "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id) SELECT gen_random_uuid(),requester_id,'test.forged',id,version+1,'r' FROM folder_publications WHERE id=$1",
        [id],
      );
      await assert.rejects(
        (async () => {
          await db.query(
            `UPDATE folder_publications SET ${set},version=version+1 WHERE id=$1`,
            [id],
          );
          await db.query("COMMIT");
        })(),
        (error) => {
          assert.equal(error.message, message);
          return true;
        },
      );
    } finally {
      await db.query("ROLLBACK");
    }
    assert.deepEqual(await fpRow(id), before);
  };
  const teamGrants = async (owner) =>
    folders.setGrants({
      actor: erin.actor,
      folderId: teamSpace.id,
      input: {
        accessMode: "inherited",
        owners: [selection(owner)],
        grants: [{ principal: selection(owner), role: "folder-owner" }],
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "folder",
        id: teamSpace.id,
        version: String(
          (
            await db.query("SELECT version FROM folders WHERE id=$1", [
              teamSpace.id,
            ])
          ).rows[0].version,
        ),
      }),
      requestId: randomUUID(),
    });

  await t.test(
    "a folder of 60 documents in 30 folders publishes in batches across several calls, keeps its finished batches through a failed one and resumes",
    async () => {
      const big = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Big",
      );
      const bigFolders = [big];
      for (let i = 1; i < 30; i += 1)
        bigFolders.push(await newFolder(alice, big.id, `Big ${i}`));
      // Every folder holds a diagram and a document; each document shows
      // the top folder's diagram, so most of them name a copy an earlier
      // batch published.
      const top = await create(
        alice,
        big.id,
        "Big diagram 0",
        "diagram",
        diagram("Big 0"),
      );
      const shows = [];
      for (const [i, f] of bigFolders.entries()) {
        if (i > 0)
          await create(
            alice,
            f.id,
            `Big diagram ${i}`,
            "diagram",
            diagram(`Big ${i}`),
          );
        shows.push(
          await create(
            alice,
            f.id,
            `Big doc ${i}`,
            "doc",
            `# ${i}\n\n${part(top.id)}\n`,
          ),
        );
      }
      const plan = await preview(alice, big.id, {
        destinationFolderId: teamSpace.id,
      });
      assert.deepEqual(plan.blockers, []);
      assert.equal(plan.folders.length, 30);
      assert.equal(plan.items.length, 60);
      assert.equal(plan.mode, "request");
      const asked = await batched.create({
        actor: alice.actor,
        input: { sourceFolderId: big.id, destinationFolderId: teamSpace.id },
        requestId: randomUUID(),
      });
      assert.equal(asked.value.status, "submitted");
      validateManagedModel("FolderPublication", asked.value);
      assert.deepEqual(asked.value.progress, {
        folders: 30,
        foldersDone: 0,
        documents: 60,
        documentsDone: 0,
        batches: 0,
        failure: null,
        stoppedActorId: null,
        stoppedAt: null,
      });
      // Nothing to continue before the decision; the requester and a
      // stranger never may.
      await rejectsWith(goOn(dana, asked.value.id), ["conflict"]);
      await rejectsWith(goOn(alice, asked.value.id), ["not-found"]);
      await rejectsWith(goOn(bob, asked.value.id), ["not-found"]);

      // Dana approves: the decision and the first two batches (the first
      // 24 folders, 12 each) commit; the rest waits.
      const key = randomUUID();
      const approved = await batched.approve({
        actor: dana.actor,
        folderPublicationId: asked.value.id,
        input: { comment: "Approved." },
        ifMatch: asked.etag,
        idempotencyKey: key,
        requestId: randomUUID(),
      });
      validateManagedModel("FolderPublication", approved.value);
      assert.equal(approved.value.status, "publishing");
      assert.equal(approved.value.decisionActorId, dana.actor.id);
      assert.equal(approved.value.progress.batches, 2);
      assert.equal(approved.value.progress.foldersDone, 24);
      assert.equal(approved.value.progress.documentsDone, 0);
      // Committed batches are real Public content: the folders exist.
      const createdFolders = approved.value.folders.slice(0, 24);
      for (const f of createdFolders)
        assert.ok(await folderRow(f.publicFolderId), f.name);
      assert.equal(
        await folderRow(approved.value.folders[29].publicFolderId),
        undefined,
      );
      // While it publishes, the folder cannot be asked for again.
      assert.ok(
        (
          await preview(alice, big.id, { destinationFolderId: teamSpace.id })
        ).blockers.some((b) => b.code === "publishing"),
      );
      await rejectsWith(
        batched.create({
          actor: alice.actor,
          input: { sourceFolderId: big.id, destinationFolderId: teamSpace.id },
          requestId: randomUUID(),
        }),
        ["conflict"],
      );

      // A non-manager never continues, the requester included; nothing
      // changes.
      const held = await fpRow(asked.value.id);
      await rejectsWith(goOn(bob, asked.value.id), ["not-found"]);
      await rejectsWith(goOn(alice, asked.value.id), ["not-found"]);
      assert.deepEqual(await fpRow(asked.value.id), held);

      // Replaying the approval's key while it publishes runs the next
      // batches, as continue does: the last 6 folders, then documents.
      const replayed = await batched.approve({
        actor: dana.actor,
        folderPublicationId: asked.value.id,
        input: { comment: "Approved." },
        ifMatch: asked.etag,
        idempotencyKey: key,
        requestId: randomUUID(),
      });
      assert.equal(replayed.value.status, "publishing");
      assert.equal(replayed.value.decisionActorId, dana.actor.id);
      assert.equal(replayed.value.progress.batches, 4);
      assert.equal(replayed.value.progress.foldersDone, 30);

      // A source in a later batch is deleted mid-run: its batch rolls back
      // alone and records why; the earlier batches stay published.
      const victim = approved.value.items[40];
      await deletion.deleteDocument({
        actor: alice.actor,
        documentId: victim.sourceDocumentId,
        ifMatch: await documentEtag(victim.sourceDocumentId),
        requestId: randomUUID(),
      });
      let step = replayed,
        calls = 0;
      while (
        step.value.status === "publishing" &&
        !step.value.progress.failure
      ) {
        step = await goOn(dana, asked.value.id);
        calls += 1;
        assert.ok(step.value.progress.batches <= 4 + 2 * calls);
      }
      assert.ok(calls >= 2, `continued ${calls} times`);
      validateManagedModel("FolderPublication", step.value);
      assert.equal(step.value.status, "publishing");
      const failed = step.value.progress;
      assert.equal(failed.failure.code, "conflict");
      assert.equal(failed.failure.position, 40);
      assert.equal(failed.failure.documentId, victim.sourceDocumentId);
      assert.equal(failed.foldersDone, 30);
      assert.ok(failed.documentsDone > 0 && failed.documentsDone <= 40);
      const links = await sourceIds(asked.value.id, "published_as");
      assert.equal(links.length, 60);
      links.forEach((link, position) =>
        position < failed.documentsDone
          ? assert.notEqual(link, null, `position ${position}`)
          : assert.equal(link, null, `position ${position}`),
      );
      const audits = async (action) =>
        Number(
          (
            await db.query(
              "SELECT count(*)::int AS n FROM audit WHERE action=$1",
              [action],
            )
          ).rows[0].n,
        );
      assert.equal(await audits("folder-publication.batch-failed"), 1);
      // Continuing while the source is still deleted fails the same way and
      // publishes nothing more.
      const again = await goOn(dana, asked.value.id);
      assert.equal(again.value.status, "publishing");
      assert.equal(again.value.progress.documentsDone, failed.documentsDone);
      assert.equal(again.value.progress.failure.position, 40);

      // The source comes back from the Trash: continuing resumes from the
      // failed batch and finishes.
      const tombstone = await deletion.deletedDocument({
        actor: alice.actor,
        documentId: victim.sourceDocumentId,
      });
      await deletion.restoreDeleted({
        actor: alice.actor,
        documentId: victim.sourceDocumentId,
        input: {},
        ifMatch: tombstone.etag,
        requestId: randomUUID(),
      });
      step = again;
      for (let n = 0; step.value.status === "publishing"; n += 1) {
        assert.ok(n < 20, "finishes");
        step = await goOn(dana, asked.value.id);
      }
      validateManagedModel("FolderPublication", step.value);
      assert.equal(step.value.status, "approved");
      assert.deepEqual(
        {
          ...step.value.progress,
          batches: undefined,
        },
        {
          folders: 30,
          foldersDone: 30,
          documents: 60,
          documentsDone: 60,
          batches: undefined,
          failure: null,
          stoppedActorId: null,
          stoppedAt: null,
        },
      );
      for (const link of await sourceIds(asked.value.id, "published_as"))
        assert.notEqual(link, null);
      // Each document names the top diagram's Public copy, also when that
      // copy came from an earlier batch.
      const copyOf = (id) =>
        step.value.items.find((i) => i.sourceDocumentId === id)
          .publicDocumentId;
      const topCopy = copyOf(top.id);
      for (const doc of shows) {
        const text = await publishedText(copyOf(doc.id));
        assert.ok(text.includes(`ws/${topCopy}`), text);
        assert.ok(!text.includes(`ws/${top.id}`), text);
      }

      // Idempotent repeats: continuing a finished publication, or replaying
      // the approval's key, answers it as it is and writes nothing.
      const settled = await counts();
      const repeat = await goOn(dana, asked.value.id);
      assert.equal(repeat.value.status, "approved");
      assert.equal(repeat.etag, step.etag);
      const replay = await batched.approve({
        actor: dana.actor,
        folderPublicationId: asked.value.id,
        input: { comment: "Approved." },
        ifMatch: asked.etag,
        idempotencyKey: key,
        requestId: randomUUID(),
      });
      assert.equal(replay.value.status, "approved");
      assert.equal(replay.etag, step.etag);
      assert.deepEqual(await counts(), settled);
      // Stopping a finished publication is a conflict.
      await rejectsWith(
        batched.decide({
          actor: dana.actor,
          folderPublicationId: asked.value.id,
          input: { decision: "stop" },
          ifMatch: step.etag,
          requestId: randomUUID(),
        }),
        ["conflict"],
      );
    },
  );

  await t.test(
    "concurrent continues serialize on the row and never publish a batch twice",
    async () => {
      const pair = await newFolder(
        dana,
        danaPersonal["personal-diagrams"],
        "Pair",
      );
      for (let i = 0; i < 12; i += 1)
        await create(
          dana,
          pair.id,
          `Pair ${i}`,
          "diagram",
          diagram(`Pair ${i}`),
        );
      const one = createFolderPublicationServices({
        ...settings,
        loadEngine,
        reviewServices: review,
        people: folders.people,
        folderPublicationBatch: { units: 6, callBatches: 1 },
      });
      // Dana manages the destination: she publishes directly, and the
      // first batch commits with the creation.
      const made = await one.create({
        actor: dana.actor,
        input: { sourceFolderId: pair.id, destinationFolderId: teamSpace.id },
        requestId: randomUUID(),
      });
      assert.equal(made.value.status, "publishing");
      assert.equal(made.value.mode, "direct");
      const run = () =>
        one.continue({
          actor: dana.actor,
          folderPublicationId: made.value.id,
          input: {},
          requestId: randomUUID(),
        });
      const answers = await Promise.all([run(), run(), run()]);
      const batches = answers.map((a) => a.value.progress.batches).sort();
      // Each call ran exactly one batch after the one before it.
      assert.deepEqual(batches, [
        made.value.progress.batches + 1,
        made.value.progress.batches + 2,
        made.value.progress.batches + 3,
      ]);
      const row_ = await fpRow(made.value.id);
      assert.equal(row_.batch_count, made.value.progress.batches + 3);
      assert.equal(row_.failure_code, null);
      const documents = (
        await db.query(
          "SELECT count(*)::int AS n FROM documents WHERE folder_id=$1 AND deleted_at IS NULL",
          [made.value.folders[0].publicFolderId],
        )
      ).rows[0].n;
      assert.equal(documents, row_.published_count);

      // Dana stops managing the destination mid-run: she is refused and
      // nothing changes; an administrator continues, and so would the new
      // owner.
      await teamGrants(erin);
      const kept = await fpRow(made.value.id);
      await rejectsWith(run(), ["not-found"]);
      assert.deepEqual(await fpRow(made.value.id), kept);
      const byErin = await one.continue({
        actor: erin.actor,
        folderPublicationId: made.value.id,
        input: {},
        requestId: randomUUID(),
      });
      assert.equal(byErin.value.status, "publishing");
      assert.equal(byErin.value.progress.batches, row_.batch_count + 1);
      assert.ok(byErin.value.progress.documentsDone > row_.published_count);
      await teamGrants(dana);

      // An earlier batch's copy is trashed in Public: the later batches,
      // which name none of it, go on.
      const gone = made.value.items[0].publicDocumentId;
      await deletion.deleteDocument({
        actor: dana.actor,
        documentId: gone,
        ifMatch: await documentEtag(gone),
        requestId: randomUUID(),
      });
      const past = await run();
      assert.equal(past.value.status, "publishing");
      assert.equal(past.value.progress.failure, null);
      assert.equal(
        past.value.progress.batches,
        byErin.value.progress.batches + 1,
      );
      assert.ok(
        past.value.progress.documentsDone > byErin.value.progress.documentsDone,
      );

      // The database refuses what the services never write, on its own.
      await forged(
        made.value.id,
        "status='rejected'",
        "invalid folder publication transition",
      );
      await forged(
        made.value.id,
        "published_count=published_count-1",
        "folder publication progress only advances",
      );
      await forged(
        made.value.id,
        "status='stopped',stopped_actor_id=requester_id,stopped_at=now(),batch_count=batch_count+1",
        "folder publication stops where it is",
      );
      // One more document counted than has a copy.
      await forged(
        made.value.id,
        "published_count=published_count+1",
        "folder publication outcome required in transaction",
      );
    },
  );

  await t.test(
    "stop ends a publishing publication, keeps what it published and lets the folder be published again",
    async () => {
      const halt = await newFolder(
        dana,
        danaPersonal["personal-diagrams"],
        "Halt",
      );
      const haltSub = await newFolder(dana, halt.id, "Halt sub");
      const docs = [];
      for (let i = 0; i < 4; i += 1)
        docs.push(
          await create(
            dana,
            i < 2 ? halt.id : haltSub.id,
            `Halt ${i}`,
            "diagram",
            diagram(`Halt ${i}`),
          ),
        );
      // One batch per call: the folders and the first document, then one
      // or two documents a batch.
      const slow = createFolderPublicationServices({
        ...settings,
        loadEngine,
        reviewServices: review,
        people: folders.people,
        folderPublicationBatch: { units: 6, callBatches: 1 },
      });
      const made = await slow.create({
        actor: dana.actor,
        input: { sourceFolderId: halt.id, destinationFolderId: teamSpace.id },
        requestId: randomUUID(),
      });
      assert.equal(made.value.status, "publishing");
      const doneBefore = made.value.progress.documentsDone;
      assert.ok(doneBefore < 4);
      assert.ok(
        (
          await preview(dana, halt.id, { destinationFolderId: teamSpace.id })
        ).blockers.some((b) => b.code === "publishing"),
      );
      // A stranger cannot stop it; a stale tag is refused.
      await rejectsWith(
        slow.decide({
          actor: bob.actor,
          folderPublicationId: made.value.id,
          input: { decision: "stop" },
          ifMatch: made.etag,
          requestId: randomUUID(),
        }),
        ["not-found"],
      );
      await rejectsWith(
        slow.decide({
          actor: dana.actor,
          folderPublicationId: made.value.id,
          input: { decision: "stop" },
          ifMatch: staleTag(made.value.id),
          requestId: randomUUID(),
        }),
        ["precondition-failed"],
      );
      const stopped = await slow.decide({
        actor: dana.actor,
        folderPublicationId: made.value.id,
        input: { decision: "stop" },
        ifMatch: made.etag,
        requestId: randomUUID(),
      });
      validateManagedModel("FolderPublication", stopped.value);
      assert.equal(stopped.value.status, "stopped");
      assert.equal(stopped.value.progress.stoppedActorId, dana.actor.id);
      assert.equal(stopped.value.progress.documentsDone, doneBefore);
      // Continuing a stopped publication answers it and writes nothing.
      const before = await counts();
      const after = await slow.continue({
        actor: dana.actor,
        folderPublicationId: made.value.id,
        input: {},
        requestId: randomUUID(),
      });
      assert.equal(after.value.status, "stopped");
      assert.deepEqual(await counts(), before);
      // A stopped row never changes again, its counters included.
      await forged(
        made.value.id,
        "batch_count=batch_count+1",
        "invalid folder publication transition",
      );
      await forged(
        made.value.id,
        "published_count=published_count+1",
        "invalid folder publication transition",
      );
      // What the finished batches published stays; the folder publishes
      // again, planning only what is missing.
      const links = await sourceIds(made.value.id, "published_as");
      links.forEach((link, position) =>
        position < doneBefore
          ? assert.notEqual(link, null)
          : assert.equal(link, null),
      );
      const plan = await preview(dana, halt.id);
      assert.deepEqual(plan.blockers, []);
      assert.equal(plan.republish, true);
      assert.deepEqual(
        plan.folders.map((f) => f.action),
        ["existing", "existing"],
      );
      assert.equal(
        plan.items.filter((i) => i.action === "create").length,
        4 - doneBefore,
      );
      let next = await batched.create({
        actor: dana.actor,
        input: { sourceFolderId: halt.id },
        requestId: randomUUID(),
      });
      for (let n = 0; next.value.status === "publishing"; n += 1) {
        assert.ok(n < 10, "finishes");
        next = await goOn(dana, next.value.id);
      }
      assert.equal(next.value.status, "approved");
      for (const doc of docs)
        assert.notEqual((await row(doc.id)).published_as, null);
    },
  );

  await t.test(
    "the statements a preview, a creation and a batch cost, and how they grow with the folder (DG-336 counter)",
    async (tt) => {
      const cost = (fn) =>
        withRequestCost(async () => {
          const value = await fn();
          return { value, ...requestCost() };
        });
      const folderOf = async (name, n) => {
        const folder = await newFolder(
          dana,
          danaPersonal["personal-diagrams"],
          name,
        );
        const ids = [];
        for (let i = 0; i < n; i += 1)
          ids.push(
            (
              await create(
                dana,
                folder.id,
                `${name} ${i}`,
                i % 2 ? "doc" : "diagram",
                i % 2 ? `# ${i}\n\n${part(ids[i - 1])}\n` : diagram(`M ${i}`),
              )
            ).id,
          );
        return folder;
      };
      // A first batch of one unit (the root folder) keeps the creation's
      // own cost, the plan and the snapshot, apart from publishing.
      const tiny = createFolderPublicationServices({
        ...settings,
        loadEngine,
        reviewServices: review,
        people: folders.people,
        folderPublicationBatch: { units: 1, callBatches: 1 },
      });
      const at = new Map();
      for (const n of [24, 200]) {
        const folder = await folderOf(`Measured ${n}`, n);
        const planned = await cost(() =>
          preview(dana, folder.id, { destinationFolderId: teamSpace.id }),
        );
        assert.deepEqual(planned.value.blockers, []);
        assert.equal(planned.value.items.length, n);
        const made = await cost(() =>
          tiny.create({
            actor: dana.actor,
            input: {
              sourceFolderId: folder.id,
              destinationFolderId: teamSpace.id,
            },
            requestId: randomUUID(),
          }),
        );
        assert.equal(made.value.value.status, "publishing");
        assert.equal(made.value.value.progress.foldersDone, 1);
        assert.equal(made.value.value.progress.documentsDone, 0);
        at.set(n, { folder, planned, made });
      }
      const small = at.get(24),
        big = at.get(200),
        slope = (key) =>
          (big[key].dbStatements - small[key].dbStatements) / (200 - 24),
        previewSlope = slope("planned"),
        createSlope = slope("made");
      // Default batches (12 units: the rest of the folders, then 4 changed
      // documents a batch), one batch per call.
      const single = createFolderPublicationServices({
        ...settings,
        loadEngine,
        reviewServices: review,
        people: folders.people,
        folderPublicationBatch: { callBatches: 1 },
      });
      const goSingle = () =>
        cost(() =>
          single.continue({
            actor: dana.actor,
            folderPublicationId: small.made.value.value.id,
            input: {},
            requestId: randomUUID(),
          }),
        );
      const first = await goSingle();
      const batch = await goSingle();
      const batchDocs =
        batch.value.value.progress.documentsDone -
        first.value.value.progress.documentsDone;
      assert.equal(batchDocs, 4);
      const perDocument = batch.dbStatements / batchDocs;
      tt.diagnostic(
        `DG-341 cost: preview of 24 documents ${small.planned.dbStatements} statements (${small.planned.dbMs} ms), of 200 ${big.planned.dbStatements} (${big.planned.dbMs} ms), ${previewSlope.toFixed(2)} per document; creation of 24 ${small.made.dbStatements} statements (${small.made.dbMs} ms), of 200 ${big.made.dbStatements} (${big.made.dbMs} ms), ${createSlope.toFixed(2)} per document; one batch of ${batchDocs} documents ${batch.dbStatements} statements (${batch.dbMs} ms), ${Math.round(perDocument)} per document`,
      );
      // The plan reads each table once for all documents: a document adds
      // at most half a statement to a preview, so 1000 documents plan in
      // the 24-document cost plus at most 500 statements (well inside a
      // call's 5000, and about 1 s at production's 2.2 ms a statement).
      assert.ok(previewSlope <= 0.5, `preview ${previewSlope} per document`);
      assert.ok(
        small.planned.dbStatements + 976 * previewSlope <= 1000,
        "1000 documents preview inside about 2 s",
      );
      // A creation plans twice (once outside the policy lock, once inside)
      // and reads the snapshot's bytes in one statement: at most one
      // statement per document, so the locked plan and insert of 1000
      // documents cost what one batch does.
      assert.ok(createSlope <= 1, `creation ${createSlope} per document`);
      // A changed document costs about 128 statements to publish (measured
      // 2026-11-10); 150 keeps a 4-document batch near 600 statements,
      // about 1.3 s under the policy lock in production.
      assert.ok(perDocument <= 150, `batch ${perDocument} per document`);
    },
  );

  await t.test(
    "DG-588: a table, and a document that holds one, stay out of a folder publication",
    async () => {
      const destination = await newFolder(
        erin,
        pub["public-assets"],
        "Team tables",
        { owner: dana },
      );
      const folder = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "With tables",
      );
      const tableText =
        "table: 1\ntitle: Vendors\none: vendor\ncolumns:\n  - { key: name, label: Name, type: text }\nviews:\n  - { id: all, name: All, kind: grid }\n";
      const fine = await create(
        alice,
        folder.id,
        "Plain diagram",
        "diagram",
        diagram("Plain"),
      );
      const plainDoc = await create(
        alice,
        folder.id,
        "Plain notes",
        "doc",
        "# Notes\n",
      );
      const table = await create(
        alice,
        folder.id,
        "Vendors",
        "table",
        tableText,
      );
      const holder = await create(
        alice,
        folder.id,
        "Notes with a table",
        "doc",
        "# Notes\n",
      );
      await content.addTables({
        actor: alice.actor,
        documentId: holder.id,
        input: { rows: "empty", tables: [{ key: "inside", yaml: tableText }] },
        requestId: randomUUID(),
      });
      const plan = await preview(alice, folder.id, {
        destinationFolderId: destination.id,
      });
      assert.deepEqual(plan.items.map((i) => i.title).sort(), [
        "Plain diagram",
        "Plain notes",
      ]);
      assert.deepEqual(
        plan.blockers.map((b) => [b.code, b.documentId]).sort(),
        [
          ["holds-tables", holder.id],
          ["holds-tables", table.id],
        ].sort(),
      );
      const done = await approve(
        dana,
        await publications.create({
          actor: alice.actor,
          input: {
            sourceFolderId: folder.id,
            destinationFolderId: destination.id,
            leaveOut: true,
          },
          requestId: randomUUID(),
        }),
      );
      assert.deepEqual(
        done.value.items.map((i) => i.sourceDocumentId).sort(),
        [fine.id, plainDoc.id].sort(),
      );
      for (const { id } of [table, holder])
        assert.equal((await row(id)).published_as, null);
    },
  );

  await t.test(
    "DG-425: a folder publication's copy stores every id-less heading with an id, its snapshot's exact bytes",
    async () => {
      const folder = await newFolder(
        alice,
        alicePersonal["personal-diagrams"],
        "Ids",
      );
      // A head stored before DG-317 gave every heading an id: an internal save
      // that adds none.
      const idless = async (id, text) => {
        const handle = await content.preparedCommands.prepareSave({
          actor: alice.actor,
          documentId: id,
          input: {
            expectedRevisionId: (await row(id)).head_revision_id,
            yaml: text,
            schemaVersion: "1",
            summary: "Before ids",
          },
          ifMatch: await documentEtag(id),
          requestId: randomUUID(),
        });
        await store.transaction(
          (tx) =>
            content.preparedCommands.execute(tx, {
              actor: alice.actor,
              prepared: handle,
            }),
          {
            policyMutation:
              content.preparedCommands.requiresPolicyMutation(handle),
          },
        );
        assert.equal(await headText(id), text);
      };
      const ID = / \{#(s-[a-z0-9]{3,8})\}$/gm;
      const ids = (text) => [...text.matchAll(ID)].map((m) => m[1]);
      const withoutIds = (text) => text.replace(ID, "");
      // Migration 084 checks at commit that each copy's publication holds the
      // snapshot's exact bytes (content_hash = the item's): the snapshot has
      // the ids, so the copy does, and the reviewer's snapshot shows them.
      const first = "# Old\n\nOne.\n\n## Later\n\nTwo.\n";
      const old = await create(alice, folder.id, "Old", "doc", "x\n");
      await idless(old.id, first);
      // A document saved since DG-317 already has its ids: the copy keeps them.
      const fresh = await create(
        alice,
        folder.id,
        "Fresh",
        "doc",
        "# Fresh\n\nThree.\n",
      );
      const freshText = await headText(fresh.id);
      assert.equal(ids(freshText).length, 1);
      const requested = await request_(alice, folder.id, teamSpace.id);
      const snapshotOf = async (id) =>
        (
          await publications.itemSnapshot({
            actor: dana.actor,
            folderPublicationId: requested.value.id,
            documentId: id,
          })
        ).text;
      const shown = await snapshotOf(old.id);
      assert.equal(ids(shown).length, 2);
      assert.equal(withoutIds(shown), first);
      // The snapshot is a function of the copy and its headings: shown again,
      // it is the same text.
      assert.equal(await snapshotOf(old.id), shown);
      const done = await approve(dana, requested);
      assert.equal(done.value.status, "approved");
      const copyOf = (id) =>
        done.value.items.find((i) => i.sourceDocumentId === id)
          .publicDocumentId;
      assert.equal(await headText(copyOf(old.id)), shown);
      assert.equal(await publishedText(copyOf(old.id)), shown);
      // The Personal draft stays exactly as Alice wrote it.
      assert.equal(await headText(old.id), first);
      assert.equal(await headText(copyOf(fresh.id)), freshText);
      // A republication of a changed id-less source (direct: Alice owns the
      // copies) gives the new heading an id and keeps the ids of the headings
      // that kept their level and text, so comments on them stay.
      const [oldId, laterId] = ids(shown);
      const second = "# Old\n\nOne more.\n\n## Later\n\nTwo.\n\n## New\n";
      await idless(old.id, second);
      const again = await request_(alice, folder.id);
      assert.equal(again.value.status, "approved");
      const republished = await headText(copyOf(old.id));
      assert.equal(withoutIds(republished), second);
      const [oldAgain, laterAgain, added] = ids(republished);
      assert.deepEqual([oldAgain, laterAgain], [oldId, laterId]);
      assert.ok(added && ![oldId, laterId].includes(added));
      assert.equal(await publishedText(copyOf(old.id)), republished);
    },
  );

  // DG-610: the workspace's brand settings, as an administrator saved them (both off is the
  // default); every case below leaves them off.
  const allowInPublic = (offBrandPublic, folderSystemsPublic = false) =>
    db.query(
      "INSERT INTO brand_settings(tenant_id,off_brand_public,folder_systems_public,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT (tenant_id) DO UPDATE SET off_brand_public=$2,folder_systems_public=$3,updated_by=$4,version=brand_settings.version+1,updated_at=clock_timestamp()",
      [tenantId, offBrandPublic, folderSystemsPublic, erin.actor.id],
    );

  await t.test(
    "DG-610: the setting switched off after the first batch refuses the next; it can be stopped, or continued once it is on again",
    async () => {
      // One batch per call, as the stop case above.
      const slow = createFolderPublicationServices({
        ...settings,
        loadEngine,
        reviewServices: review,
        people: folders.people,
        folderPublicationBatch: { units: 6, callBatches: 1 },
      });
      const started = async (folderName) => {
        const source = await newFolder(
          dana,
          danaPersonal["personal-diagrams"],
          folderName,
        );
        const docs = [];
        for (let i = 0; i < 4; i += 1)
          docs.push(
            await create(
              dana,
              source.id,
              `${folderName} ${i}`,
              "diagram",
              `brand: off\n${diagram(`${folderName} ${i}`)}`,
            ),
          );
        await allowInPublic(true);
        const made = await slow.create({
          actor: dana.actor,
          input: {
            sourceFolderId: source.id,
            destinationFolderId: teamSpace.id,
          },
          requestId: randomUUID(),
        });
        await allowInPublic(false);
        assert.equal(made.value.status, "publishing");
        assert.ok(made.value.progress.documentsDone < 4);
        return { made, docs };
      };
      const goOnWith = (id) =>
        slow.continue({
          actor: dana.actor,
          folderPublicationId: id,
          input: {},
          requestId: randomUUID(),
        });
      const refusedBatch = async (id) => {
        const before = { row: await fpRow(id), counts: await counts() };
        const error = await rejectsWith(goOnWith(id), ["invalid-input"]);
        assert.equal(error.rule, "off-brand-public");
        assert.equal(before.row.status, "publishing");
        assert.equal(before.row.failure_code, null);
        assert.deepEqual(
          { row: await fpRow(id), counts: await counts() },
          before,
        );
      };

      const halted = await started("Brand halt");
      await refusedBatch(halted.made.value.id);
      const stopped = await slow.decide({
        actor: dana.actor,
        folderPublicationId: halted.made.value.id,
        input: { decision: "stop" },
        ifMatch: halted.made.etag,
        requestId: randomUUID(),
      });
      assert.equal(stopped.value.status, "stopped");

      const resumed = await started("Brand resume");
      await refusedBatch(resumed.made.value.id);
      await allowInPublic(true);
      let next = resumed.made;
      for (let n = 0; next.value.status === "publishing"; n += 1) {
        assert.ok(n < 10, "finishes");
        next = await goOnWith(resumed.made.value.id);
      }
      await allowInPublic(false);
      assert.equal(next.value.status, "approved");
      for (const doc of resumed.docs)
        assert.notEqual((await row(doc.id)).published_as, null);
    },
  );
});
