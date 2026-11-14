import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { crc32, deflateSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { stringify } from "yaml";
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
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { inspectProfileDescriptor } from "../../server/managed/profile-descriptor.mjs";
import { profileMessages } from "../../server/managed/profile-checks.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-256 products on PostgreSQL (RS-22 contract §3, §5 and §6), through the
 * real composition and the `/api/v1/products` routes. Erin (an
 * administrator) creates Acme Cloud in Public › Products, its sub-product
 * Analytics and its sub-sub-product Insight (201 each, the folder named for
 * the product, the caller its only owner); the list reads the tree back
 * (`depth`, `root`, no cursor) and the product page names the parent and
 * the children. A parent outside the homes is 400, a taken Public slug 409,
 * someone else's folder 404; a group (a plain folder) sits in Public ›
 * Products. One test per row of the §3 check table: the kind of each
 * default (an SVG icon, an illustration, a Markdown documentation, a
 * presentation, gallery images), below the product but not in a
 * sub-product, readable, not itself, people known, `children` direct
 * sub-products (a warning, not a refusal); the name renames the folder and
 * the folder's own rename is refused; one product file per folder at create,
 * move, restore, copy, submission and approval; a product file moved alone
 * is refused; a Public slug is free at submission; a default is published
 * at approval; moving a sub-product updates both parents' `children`.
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
/** A one-pixel RGBA PNG; `red` varies the bytes, so each object is distinct. */
function png(red = 255) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, red, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
}
function multipart(parts, boundary = `atlas-${randomUUID()}`) {
  const chunks = [];
  for (const part of parts) {
    const headers = [
      `Content-Disposition: form-data; name="${part.name}"${part.filename ? `; filename="${part.filename}"` : ""}`,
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-products-db-"));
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

test("products on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_products_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-products-engine-"));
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
  // Alice and Bob own Personal products; Erin is an administrator.
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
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
  // Test seams on the composed services (DG-311): `skew` moves their clock
  // ahead, and `afterPrepare` is a one-shot hook run after a promote's
  // usability check and create preparation, before its write transaction.
  let skew = 0;
  let afterPrepare = null;
  const withPrepareHook = (services) =>
    Object.freeze({
      ...services,
      preparedCommands: Object.freeze({
        ...services.preparedCommands,
        async prepareCreateImage(args) {
          const handle =
            await services.preparedCommands.prepareCreateImage(args);
          const hook = afterPrepare;
          afterPrepare = null;
          if (hook) await hook();
          return handle;
        },
      }),
    });
  const folders = createFolderServices({ ...settings, directory });
  const content = createContentServices(settings);
  const review = createReviewServices({ ...settings, loadEngine });
  // Public saves that did not publish (composition.mjs logs them).
  const publishFailures = [];
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    clock: () => Date.now() + skew,
    logger: (event) => {
      if (event?.event === "public-auto-publish-failed")
        publishFailures.push(event);
    },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence,
      loadEngine,
      createContentServices: (config) =>
        withPrepareHook(createContentServices({ ...config, ...compatibility })),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility, loadEngine }),
    },
  });
  t.after(() => composed.close());
  // The composition wires the product services (contract §6).
  const products = composed.dependencies.products;
  for (const method of ["listProducts", "getProduct", "createProduct"])
    assert.equal(typeof products?.[method], "function", method);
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
  const getHttp = (who, path, extra = {}) =>
    call(port, path, { headers: { ...cookie(who), ...extra } });
  const sendJson =
    (method) =>
    (who, path, body, extra = {}) => {
      const text = JSON.stringify(body);
      return call(port, path, {
        method,
        headers: unsafe(who, {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(text),
          ...extra,
        }),
        body: text,
      });
    };
  const postJson = sendJson("POST");
  const assertError = (response, status, code) => {
    assert.equal(response.status, status, response.body);
    assert.equal(response.json?.code, code, response.body);
  };

  // Areas.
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
  const alicePersonal = await personal(alice),
    bobPersonal = await personal(bob);
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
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
  const folderRow = async (id) =>
    (
      await db.query(
        "SELECT id,parent_id,name,slot,version::text AS version FROM folders WHERE id=$1",
        [id],
      )
    ).rows[0];
  const grantsOf = async (folderId) =>
    (
      await db.query(
        "SELECT object_id,role FROM folder_grants WHERE folder_id=$1 ORDER BY role,object_id",
        [folderId],
      )
    ).rows.map((g) => [g.object_id, g.role]);
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions",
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
  // `extra` adds save input (a published file's `reviewBasePublicationId`).
  // These services carry no automatic publish, but a product the routes
  // create in Public is published at once (owner decision 2026-11-04), so a
  // save of a published original starts from its publication, as the
  // editor's does.
  const save = async (who, id, text, extra = {}) => {
    const current = await row(id);
    const base =
      current.publication_id &&
      current.visibility === "shared" &&
      !current.published_as
        ? { reviewBasePublicationId: current.publication_id }
        : {};
    return content.save({
      actor: who.actor,
      documentId: id,
      input: {
        expectedRevisionId: current.head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        ...base,
        ...extra,
      },
      ifMatch: await documentEtag(id),
      requestId: randomUUID(),
    });
  };
  // An Image asset as the upload path stores its object (DG-145); `bytes`
  // are random unless given (a real SVG for the catalog projection).
  async function imageAsset(
    who,
    folderId,
    title,
    type = "image/png",
    bytes = randomBytes(64),
    more = "",
  ) {
    const objectId = randomUUID(),
      objectKey = `image/${randomUUID()}`,
      hash = `sha256:${sha(bytes)}`;
    await db.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,$5,'validated')",
      [objectId, objectKey, hash, bytes.length, type],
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
        descriptor: `asset: ${hash}\ntitle: ${title}\nalt: ${title} picture\n${more}`,
        assetId: objectId,
        requestId: randomUUID(),
      })
    ).value;
  }
  const createMoves = () =>
    createMoveServices({ ...settings, administratorEvidence, content });
  const moves = createMoves();
  const deletion = createDeletionServices(settings);
  const ws = (id) => `ws/${id}`;
  const M = profileMessages("product");
  const errorsOf = (error) =>
    (error.diagnostics ?? []).map((d) => [d.code, d.message]);
  const headDiagnostics = async (id) =>
    (
      await db.query(
        "SELECT r.diagnostics FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].diagnostics
      .filter((d) => d.stage === "dependency")
      .map((d) => [d.severity, d.code, d.message]);
  const headSummary = async (id) =>
    (
      await db.query(
        "SELECT r.summary FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].summary;
  const saveRefused = async (who, id, text) =>
    errorsOf(await rejectsWith(save(who, id, text), ["invalid-content"]));
  const PRODUCTS = "/api/v1/products";
  const createProduct = (who, input) => postJson(who, PRODUCTS, input);
  const made = async (who, input) => {
    const response = await createProduct(who, input);
    assert.equal(response.status, 201, response.body);
    validateManagedModel("ProductCreated", response.json);
    assert.equal(response.json.document.kind, "product");
    assert.equal(response.json.document.folderId, response.json.folder.id);
    return {
      id: response.json.document.id,
      folderId: response.json.folder.id,
    };
  };
  const plainFolder = async (who, parentId, folderName) =>
    (
      await folders.create({
        actor: who.actor,
        input: {
          parentId,
          name: folderName,
          accessMode: "inherited",
          owners: [selection(who)],
          grants: [{ principal: selection(who), role: "folder-owner" }],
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
  const approve = async (who, proposal, expectedPublicationId = null) =>
    review.approve({
      actor: who.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: who.actor, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  // Publishes document `id` in place (a self-approved proposal). Owner
  // decision 2026-11-04: an owner's create or save in Public publishes
  // itself, so a head that is already the publication is left as it is.
  const publish = async (who, id) => {
    const before = await row(id);
    if (
      before.publication_id &&
      (
        await db.query("SELECT revision_id FROM publications WHERE id=$1", [
          before.publication_id,
        ])
      ).rows[0].revision_id === before.head_revision_id
    )
      return null;
    const proposal = await submit(who, {
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: before.head_revision_id,
      expectedPublicationId: before.publication_id,
    });
    await approve(who, proposal, before.publication_id);
    return proposal;
  };
  const productText = (fields) => stringify(fields);

  let cloud, analytics, insight;
  await t.test(
    "createProduct makes a product, its sub-product and its sub-sub-product; the list and the product page read them back",
    async () => {
      // Contract §5: the Products slot of the Public area, named Products.
      assert.equal(publicArea.children["public-products"]?.name, "Products");
      const before = await counts();
      cloud = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "Acme Cloud",
        slug: "acme-cloud",
        summary: "One platform",
      });
      const folder = await folderRow(cloud.folderId);
      assert.deepEqual(
        [folder.parent_id, folder.name, folder.slot],
        [pub["public-products"], "Acme Cloud", null],
      );
      assert.deepEqual(await grantsOf(cloud.folderId), [
        [erin.actor.objectId, "folder-owner"],
      ]);
      const stored = await row(cloud.id);
      assert.deepEqual(
        [stored.kind, stored.title, stored.owner_id],
        ["product", "Acme Cloud", erin.actor.id],
      );
      const inspected = inspectProfileDescriptor(
        "product",
        await headText(cloud.id),
      );
      assert.equal(inspected.valid, true);
      assert.deepEqual(inspected.profile, {
        name: "Acme Cloud",
        slug: "acme-cloud",
        summary: "One platform",
      });
      analytics = await made(erin, {
        parentFolderId: cloud.folderId,
        name: "Analytics",
        slug: "analytics",
      });
      insight = await made(erin, {
        parentFolderId: analytics.folderId,
        name: "Insight",
        slug: "insight",
      });
      const after = await counts();
      assert.equal(after.folders, before.folders + 3);
      assert.equal(after.documents, before.documents + 3);

      const shape = (nodes) =>
        nodes.map((n) => [
          n.name,
          n.group ? "group" : n.documentId,
          shape(n.children),
        ]);
      const listed = await getHttp(erin, PRODUCTS);
      assert.equal(listed.status, 200, listed.body);
      validateManagedModel("ProductTree", listed.json);
      assert.deepEqual(shape(listed.json.tree), [
        [
          "Acme Cloud",
          cloud.id,
          [["Analytics", analytics.id, [["Insight", insight.id, []]]]],
        ],
      ]);
      const shallow = await getHttp(erin, `${PRODUCTS}?depth=1`);
      assert.equal(shallow.status, 200, shallow.body);
      assert.deepEqual(shape(shallow.json.tree), [
        ["Acme Cloud", cloud.id, []],
      ]);
      const below = await getHttp(
        erin,
        `${PRODUCTS}?root=${analytics.folderId}`,
      );
      assert.equal(below.status, 200, below.body);
      assert.deepEqual(shape(below.json.tree), [["Insight", insight.id, []]]);
      assertError(
        await getHttp(erin, `${PRODUCTS}?cursor=x`),
        400,
        "invalid-request",
      );

      const page = await getHttp(erin, `${PRODUCTS}/${analytics.id}`);
      assert.equal(page.status, 200, page.body);
      validateManagedModel("ProductResolved", page.json);
      // DG-338: the body's etag is the edits' If-Match token, the header the read tag.
      assert.equal(page.json.etag, await documentEtag(analytics.id));
      assert.match(page.headers.etag, /^"[a-f0-9]{64}"$/);
      assert.equal(
        (
          await getHttp(erin, `${PRODUCTS}/${analytics.id}`, {
            "If-None-Match": page.headers.etag,
          })
        ).status,
        304,
      );
      assert.equal(page.json.product.name, "Analytics");
      assert.equal(page.json.product.parent.documentId, cloud.id);
      assert.deepEqual(
        page.json.product.children.map((c) => c.documentId),
        [insight.id],
      );
      // A document that is no product file is not a product.
      const note = await create(erin, cloud.folderId, "Notes", "doc", "# N\n");
      assertError(
        await getHttp(erin, `${PRODUCTS}/${note.id}`),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "a product is created only in its homes, with a free Public slug (contract §3 placement and slug, §5)",
    async () => {
      const before = await counts();
      // Not in a fixed folder other than its homes.
      assertError(
        await createProduct(erin, {
          parentFolderId: pub["public-assets"],
          name: "Stray",
          slug: "stray",
        }),
        400,
        "invalid-request",
      );
      // A slug another Public product has.
      assertError(
        await createProduct(erin, {
          parentFolderId: pub["public-products"],
          name: "Twin",
          slug: "acme-cloud",
        }),
        409,
        "conflict",
      );
      // Someone else's Personal › Documents is not found.
      assertError(
        await createProduct(alice, {
          parentFolderId: bobPersonal["personal-documents"],
          name: "Stray",
          slug: "stray",
        }),
        404,
        "not-found",
      );
      assert.deepEqual(await counts(), before);
      // A Personal product may share a Public product's slug.
      const own = await made(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "My cloud",
        slug: "acme-cloud",
      });
      assert.equal(
        (await folderRow(own.folderId)).parent_id,
        alicePersonal["personal-documents"],
      );
      // Only createProduct makes a product file, always in its own new
      // folder: the generic create refuses the kind anywhere (as DG-260's
      // project files), so no product file lands directly in a fixed folder.
      await rejectsWith(
        content.create({
          actor: alice.actor,
          input: {
            folderId: alicePersonal["personal-documents"],
            title: "Loose",
            kind: "product",
            yaml: productText({ name: "Loose", slug: "loose" }),
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        }),
        ["invalid-input"],
      );
      // A group: a plain folder in Public › Products is allowed, and the
      // list shows it as a group around its products.
      const group = await plainFolder(erin, pub["public-products"], "Platform");
      const grouped = await made(erin, {
        parentFolderId: group.id,
        name: "Automation",
        slug: "automation",
      });
      const listed = await getHttp(erin, PRODUCTS);
      const node = listed.json.tree.find((n) => n.folderId === group.id);
      assert.equal(node.group, true);
      assert.deepEqual(
        node.children.map((n) => n.documentId),
        [grouped.id],
      );
    },
  );

  let alpha, alphaSub, alphaSubSub;
  await t.test(
    "every reference rule of a product file (contract §3) refuses with its own message, and nothing is stored",
    async () => {
      alpha = await made(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "Alpha",
        slug: "alpha",
      });
      alphaSub = await made(alice, {
        parentFolderId: alpha.folderId,
        name: "Alpha Sub",
        slug: "alpha-sub",
      });
      alphaSubSub = await made(alice, {
        parentFolderId: alphaSub.folderId,
        name: "Alpha Sub Sub",
        slug: "alpha-sub-sub",
      });
      const A = alpha.id;
      const svg = await imageAsset(
        alice,
        alpha.folderId,
        "Logo",
        "image/svg+xml",
      );
      const png = await imageAsset(alice, alpha.folderId, "Photo");
      // DG-314: a picture with a credit, which the full-size viewer shows.
      const credited = await imageAsset(
        alice,
        alpha.folderId,
        "Credited",
        "image/png",
        randomBytes(64),
        "credit: Photo by Ada Example\n",
      );
      const outside = await imageAsset(
        alice,
        alicePersonal["personal-documents"],
        "Outside",
        "image/svg+xml",
      );
      const subPicture = await imageAsset(
        alice,
        alphaSub.folderId,
        "Sub photo",
      );
      const guide = await create(
        alice,
        alpha.folderId,
        "Guide",
        "doc",
        "# Guide\n",
      );
      const flow = await create(
        alice,
        alpha.folderId,
        "Flow",
        "diagram",
        DIAGRAM,
      );
      const hidden = await imageAsset(
        bob,
        bobPersonal["personal-documents"],
        "Hidden",
      );
      const quoting = (message, id, kind) =>
        `${message} Reference: "ws/${id}". To find one you may use, use find with kind=${kind}.`;
      const text = (extra) =>
        productText({ name: "Alpha", slug: "alpha", ...extra });
      const rows = [
        // Default kinds.
        [
          { defaults: { icon: ws(png.id) } },
          [
            [
              "ref-invalid",
              quoting(M.notSvg("defaults.icon"), png.id, "image"),
            ],
          ],
        ],
        [
          { defaults: { icon: ws(guide.id) } },
          [
            [
              "ref-invalid",
              quoting(
                M.wrongKind("defaults.icon", ["image"]),
                guide.id,
                "image",
              ),
            ],
          ],
        ],
        [
          { defaults: { illustration: ws(flow.id) } },
          [
            [
              "ref-invalid",
              quoting(
                M.notIllustration("defaults.illustration"),
                flow.id,
                "any",
              ),
            ],
          ],
        ],
        [
          { defaults: { illustration: ws(guide.id) } },
          [
            [
              "ref-invalid",
              quoting(
                M.wrongKind("defaults.illustration", ["diagram", "image"]),
                guide.id,
                "any",
              ),
            ],
          ],
        ],
        [
          { defaults: { documentation: ws(png.id) } },
          [
            [
              "ref-invalid",
              quoting(
                M.wrongKind("defaults.documentation", ["doc"]),
                png.id,
                "include",
              ),
            ],
          ],
        ],
        [
          { defaults: { presentation: ws(guide.id) } },
          [
            [
              "ref-invalid",
              quoting(
                M.wrongKind("defaults.presentation", ["story"]),
                guide.id,
                "any",
              ),
            ],
          ],
        ],
        [
          { gallery: [ws(guide.id)] },
          [
            [
              "ref-invalid",
              quoting(M.wrongKind("gallery[0]", ["image"]), guide.id, "image"),
            ],
          ],
        ],
        // Below the product, never in a sub-product.
        [
          { defaults: { icon: ws(outside.id) } },
          [
            [
              "ref-invalid",
              quoting(M.notBelow("defaults.icon"), outside.id, "image"),
            ],
          ],
        ],
        [
          { gallery: [ws(subPicture.id)] },
          [
            [
              "ref-invalid",
              quoting(M.inSubProduct("gallery[0]"), subPicture.id, "image"),
            ],
          ],
        ],
        // Readable.
        [
          { gallery: [ws(hidden.id)] },
          [
            [
              "ref-missing",
              quoting(M.missing("gallery[0]"), hidden.id, "image"),
            ],
          ],
        ],
        [
          { defaults: { icon: ws(A) } },
          [["ref-cycle", M.self("defaults.icon")]],
        ],
        // People.
        [
          { people: { specialist: [{ subject: randomUUID() }] } },
          [["ref-invalid", M.person("people.specialist[0].subject")]],
        ],
      ];
      const before = await counts();
      for (const [extra, expected] of rows)
        assert.deepEqual(
          await saveRefused(alice, A, text(extra)),
          expected,
          JSON.stringify(extra),
        );
      assert.deepEqual(await counts(), before);
      assert.equal((await row(A)).title, "Alpha");

      // What the rules allow, all at once: no diagnostic.
      await save(
        alice,
        A,
        text({
          defaults: {
            icon: ws(svg.id),
            illustration: ws(png.id),
            documentation: ws(guide.id),
          },
          gallery: [ws(png.id), ws(credited.id)],
          children: [ws(alphaSub.id)],
          people: { "product-manager": [{ subject: alice.actor.id }] },
          attributes: { lifecycle: "GA" },
        }),
      );
      assert.deepEqual(await headDiagnostics(A), []);
      const page = await getHttp(alice, `${PRODUCTS}/${A}`);
      assert.equal(page.status, 200, page.body);
      assert.equal(page.json.product.defaults.icon.documentId, svg.id);
      // DG-314: each gallery picture carries its descriptor's alt text and
      // credit (null without one).
      assert.deepEqual(
        page.json.product.gallery.map((p) => [p.documentId, p.alt, p.credit]),
        [
          [png.id, "Photo picture", null],
          [credited.id, "Credited picture", "Photo by Ada Example"],
        ],
      );
      assert.equal(page.json.product.people["product-manager"].length, 1);
      assert.deepEqual(
        page.json.product.children.map((c) => c.documentId),
        [alphaSub.id],
      );
      // A child that is no direct sub-product is a warning on the saved
      // revision (contract §3 "children"), not a refusal.
      await save(
        alice,
        A,
        text({ children: [ws(alphaSub.id), ws(alphaSubSub.id)] }),
      );
      assert.deepEqual(await headDiagnostics(A), [
        [
          "warning",
          "ref-invalid",
          `${M.notDirectChild("children[1]")} Reference: "ws/${alphaSubSub.id}". To find one you may use, use find with kind=product.`,
        ],
      ]);
    },
  );

  await t.test(
    "the product's name renames its folder; the folder's own rename and the file's rename are refused",
    async () => {
      await save(
        alice,
        alpha.id,
        productText({ name: "Alpha Two", slug: "alpha" }),
      );
      assert.equal((await row(alpha.id)).title, "Alpha Two");
      assert.equal((await folderRow(alpha.folderId)).name, "Alpha Two");
      const before = await counts();
      await rejectsWith(
        folders.rename({
          actor: alice.actor,
          folderId: alpha.folderId,
          input: { name: "Other" },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "folder",
            id: alpha.folderId,
            version: (await folderRow(alpha.folderId)).version,
          }),
          requestId: randomUUID(),
        }),
        ["product-rename"],
      );
      await rejectsWith(
        content.rename({
          actor: alice.actor,
          documentId: alpha.id,
          input: { title: "Other" },
          ifMatch: await documentEtag(alpha.id),
          requestId: randomUUID(),
        }),
        ["product-rename"],
      );
      assert.equal((await folderRow(alpha.folderId)).name, "Alpha Two");
      assert.deepEqual(await counts(), before);
    },
  );

  await t.test(
    "one product file per folder: refused at create, move, restore, copy, submission and approval",
    async () => {
      // Create: only createProduct makes a product file, and always in a
      // new folder of its own; the generic create refuses the kind, also
      // into a folder that holds one.
      await rejectsWith(
        content.create({
          actor: alice.actor,
          input: {
            folderId: alpha.folderId,
            title: "Second",
            kind: "product",
            yaml: productText({ name: "Second", slug: "second" }),
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        }),
        ["invalid-input"],
      );
      // A product file moved alone out of a folder holding more: move the
      // product folder instead.
      const elsewhere = await plainFolder(
        alice,
        alicePersonal["personal-documents"],
        "Elsewhere",
      );
      await rejectsWith(moveTo(alice, "document", alpha.id, elsewhere.id), [
        "product-file-move",
      ]);
      // A product file alone in its folder moves, but not into a folder
      // that holds one.
      const loose = await made(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "Loose",
        slug: "loose",
      });
      await rejectsWith(moveTo(alice, "document", loose.id, alpha.folderId), [
        "product-file-taken",
      ]);
      assert.equal((await row(loose.id)).folder_id, loose.folderId);
      // Restore: a deleted product file whose folder now holds another.
      await deletion.deleteDocument({
        actor: alice.actor,
        documentId: loose.id,
        ifMatch: await documentEtag(loose.id),
        requestId: randomUUID(),
      });
      const spare = await made(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "Spare",
        slug: "spare",
      });
      await moveTo(alice, "document", spare.id, loose.folderId);
      assert.equal((await row(spare.id)).folder_id, loose.folderId);
      const tombstone = await deletion.deletedDocument({
        actor: alice.actor,
        documentId: loose.id,
      });
      await rejectsWith(
        deletion.restoreDeleted({
          actor: alice.actor,
          documentId: loose.id,
          input: {},
          ifMatch: tombstone.etag,
          requestId: randomUUID(),
        }),
        ["product-file-taken"],
      );
      assert.ok((await row(loose.id)).deleted_at);

      // Copy: the published Acme Cloud into Alice's Alpha, which holds one
      // (a copy goes only into the copier's own Personal area).
      await publish(erin, cloud.id);
      const published = (await row(cloud.id)).publication_id;
      assert.ok(published);
      await rejectsWith(
        content.copy({
          actor: alice.actor,
          input: {
            sourcePublicationId: published,
            destinationFolderId: alpha.folderId,
          },
          destinationFolderId: alpha.folderId,
          requestId: randomUUID(),
        }),
        ["product-file-taken"],
      );
      // Submission into a Public product folder that holds one.
      const replacement = await row(spare.id);
      await rejectsWith(
        submit(alice, {
          targetFolderId: cloud.folderId,
          submittedDocumentId: spare.id,
          submittedRevisionId: replacement.head_revision_id,
          expectedPublicationId: null,
        }),
        ["product-file-taken"],
      );
      // Approval into a group that gained a product file after the
      // submission (a product file moved there alone).
      const shelf = await plainFolder(erin, pub["public-products"], "Shelf");
      const proposal = await submit(alice, {
        targetFolderId: shelf.id,
        submittedDocumentId: spare.id,
        submittedRevisionId: replacement.head_revision_id,
        expectedPublicationId: null,
      });
      const filler = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "Filler",
        slug: "filler",
      });
      await moveTo(erin, "document", filler.id, shelf.id);
      await rejectsWith(approve(erin, proposal), ["product-file-taken"]);
      assert.equal((await row(spare.id)).publication_id, null);
    },
  );

  await t.test(
    "a Public product's slug is free at submission, and its draft defaults are published with it at approval (contract §3, DG-315)",
    async () => {
      // A Personal product with a Public product's slug is refused there.
      const twin = await made(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "Twin",
        slug: "analytics",
      });
      const twinRow = await row(twin.id);
      const group = await plainFolder(erin, pub["public-products"], "Twins");
      await rejectsWith(
        submit(alice, {
          targetFolderId: group.id,
          submittedDocumentId: twin.id,
          submittedRevisionId: twinRow.head_revision_id,
          expectedPublicationId: null,
        }),
        ["product-slug-taken"],
      );
      // Draft default: Acme Cloud names its draft logo.
      const logo = await imageAsset(
        erin,
        cloud.folderId,
        "Cloud logo",
        "image/svg+xml",
      );
      // Acme Cloud is published (the copy above): the save starts from it.
      await save(
        erin,
        cloud.id,
        productText({
          name: "Acme Cloud",
          slug: "acme-cloud",
          summary: "One platform",
          defaults: { icon: ws(logo.id) },
        }),
        { reviewBasePublicationId: (await row(cloud.id)).publication_id },
      );
      assert.deepEqual(await headDiagnostics(cloud.id), []);
      const current = await row(cloud.id);
      const proposal = await submit(erin, {
        targetDocumentId: cloud.id,
        submittedDocumentId: cloud.id,
        submittedRevisionId: current.head_revision_id,
        expectedPublicationId: current.publication_id,
      });
      // DG-315 (owner decision 2026-11-05: a product is published with
      // what it contains): Erin may publish the draft logo (in Public, her
      // own), so the approval publishes it with the product, and the
      // product's publication pins the logo's. Before, this approval was
      // refused (product-draft-default) until the logo was published and
      // the product saved again.
      await approve(erin, proposal, current.publication_id);
      const logoNow = await row(logo.id);
      assert.notEqual(logoNow.publication_id, null);
      const cloudNow = await row(cloud.id);
      assert.notEqual(cloudNow.publication_id, current.publication_id);
      const pinned = (
        await db.query(
          "SELECT d.source_publication_id FROM publications p JOIN revision_dependencies d ON d.revision_id=p.revision_id WHERE p.id=$1 AND d.reference=$2",
          [cloudNow.publication_id, ws(logo.id)],
        )
      ).rows[0];
      assert.equal(pinned.source_publication_id, logoNow.publication_id);
    },
  );

  await t.test(
    "moving a sub-product to another product updates both parents' children (contract §5)",
    async () => {
      const data = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "Data",
        slug: "data",
      });
      const cloudText = productText({
        name: "Acme Cloud",
        slug: "acme-cloud",
        summary: "One platform",
        children: [ws(analytics.id)],
      });
      await save(erin, cloud.id, cloudText);
      assert.deepEqual(await headDiagnostics(cloud.id), []);
      await moveTo(erin, "folder", analytics.folderId, data.folderId);
      assert.equal(
        (await folderRow(analytics.folderId)).parent_id,
        data.folderId,
      );
      const cloudAfter = inspectProfileDescriptor(
        "product",
        await headText(cloud.id),
      );
      assert.equal(cloudAfter.profile.children, undefined);
      assert.equal(await headSummary(cloud.id), "Sub-product moved");
      const dataAfter = inspectProfileDescriptor(
        "product",
        await headText(data.id),
      );
      assert.deepEqual(dataAfter.profile.children, [ws(analytics.id)]);
      assert.equal(await headSummary(data.id), "Sub-product moved");
      assert.deepEqual(await headDiagnostics(data.id), []);
      const page = await getHttp(erin, `${PRODUCTS}/${analytics.id}`);
      assert.equal(page.json.product.parent.documentId, data.id);
      // A product folder moved out of its homes is refused: Public ›
      // Documents refuses the kind (the registry's refusedSlots, 400 as
      // the contract's placement row).
      await rejectsWith(
        moveTo(erin, "folder", analytics.folderId, pub["public-assets"]),
        ["invalid-input"],
      );
      assert.equal(
        (await folderRow(analytics.folderId)).parent_id,
        data.folderId,
      );
    },
  );
  await t.test(
    "a Public product binds one Public catalog entry: unique both ways, missing entries refused, its icon projected on approval and kept on unbinding and trash (contract §3, §9)",
    async () => {
      // Seed the release catalog; Erin's Public reads convert every file.
      assert.equal((await composed.seedCatalog()).seeded, true);
      const unconverted = () =>
        store.read((tx) => tx.hostedCatalog.unconvertedSources({ tenantId }));
      for (let visit = 0; visit < 10 && (await unconverted()).length; visit++)
        assert.equal((await getHttp(erin, "/api/v1/public")).status, 200);
      assert.deepEqual(await unconverted(), []);
      const entry = async (who, slug) => {
        const all = await getHttp(who, "/api/catalog/all");
        assert.equal(all.status, 200, all.body);
        return all.json.entries.find(
          (e) => e.vendor === "aws" && e.slug === slug && !e.part,
        );
      };
      const before = await entry(erin, "lambda");
      assert.equal(before.product, undefined);
      // The entry sits in a catalog folder: its name is the folder path,
      // its legacy name `aws/lambda`; either spelling binds it.
      assert.notEqual(before.name, "aws/lambda");
      assert.equal(before.legacyName, "aws/lambda");
      const holder = await store.read((tx) =>
        tx.catalogs.holder({
          format: "atlas-catalog-v1",
          role: "vendor",
          vendor: "aws",
        }),
      );
      assert.equal(typeof holder, "string");
      const svg = (fill) =>
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="${fill}"/></svg>`,
        );
      const iconName = (slug, bytes) =>
        `custom/product-${slug}-${sha(bytes).slice(0, 12)}`;
      const logoOf = async (product, title, bytes) => {
        const logo = await imageAsset(
          erin,
          product.folderId,
          title,
          "image/svg+xml",
          bytes,
        );
        await publish(erin, logo.id);
        return logo;
      };
      const bindText = (fields, catalog, icon) =>
        productText({
          ...fields,
          ...(catalog ? { catalog } : {}),
          ...(icon ? { defaults: { icon: ws(icon.id) } } : {}),
        });

      // First binding: approval projects the icon into the entry, through a
      // publication of the aws catalog file on Erin's behalf.
      const mcp = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "Acme MCP",
        slug: "acme-mcp",
        summary: "Governed data for AI assistants",
      });
      const mcpFields = {
        name: "Acme MCP",
        slug: "acme-mcp",
        summary: "Governed data for AI assistants",
      };
      const green = svg("#009845");
      const logo = await logoOf(mcp, "MCP logo", green);
      await save(
        erin,
        mcp.id,
        bindText(mcpFields, `catalog/${before.name}`, logo),
      );
      assert.deepEqual(await headDiagnostics(mcp.id), []);
      const catalogBefore = await row(holder);
      await publish(erin, mcp.id);
      const first = await entry(erin, "lambda");
      assert.equal(first.icon, iconName("acme-mcp", green));
      assert.deepEqual(first.product, { documentId: mcp.id, name: "Acme MCP" });
      // The entry's own name and description stay; only empty ones fill.
      assert.equal(first.description, before.description);
      assert.equal(first.label, before.label);
      const catalogAfter = await row(holder);
      assert.notEqual(
        catalogAfter.publication_id,
        catalogBefore.publication_id,
      );
      assert.equal(await headSummary(holder), "Icon from product Acme MCP");
      // Every write of the server's publication (the revision, its
      // proposal, the decision, the publication) is Erin's approval, with
      // the product named; the catalog file and its new publication are
      // among them.
      const audits = (
        await db.query(
          "SELECT actor_id,action,resource_id,details FROM audit WHERE details->>'productDocumentId'=$1",
          [mcp.id],
        )
      ).rows;
      assert.ok(audits.length > 0);
      for (const audit of audits) {
        assert.equal(audit.action, "publication.approve");
        assert.equal(audit.actor_id, erin.actor.id);
        assert.deepEqual(audit.details, {
          from: "product",
          productDocumentId: mcp.id,
          onBehalfOf: erin.actor.id,
        });
      }
      const audited = audits.map((audit) => audit.resource_id);
      assert.ok(audited.includes(holder), audited.join(" "));
      assert.ok(
        audited.includes(catalogAfter.publication_id),
        audited.join(" "),
      );
      const stored = await getHttp(
        bob,
        `/icons/${iconName("acme-mcp", green)}.svg`,
      );
      assert.equal(stored.status, 200, stored.body);
      assert.equal(stored.body, green.toString());
      const page = await getHttp(erin, `${PRODUCTS}/${mcp.id}`);
      assert.equal(page.status, 200, page.body);
      validateManagedModel("ProductResolved", page.json);
      assert.deepEqual(page.json.product.catalog, {
        reference: `catalog/${before.name}`,
        bound: true,
        iconInSync: true,
      });
      // catalog_get names the product on the entry, by either spelling.
      for (const name of [before.name, "aws/lambda"])
        assert.deepEqual(
          (
            await composed.dependencies.catalog.readEntry({
              actor: bob.actor,
              name,
              scope: "mine",
            })
          ).product,
          { documentId: mcp.id, name: "Acme MCP" },
        );

      // Unique both ways: Bob's product may not bind the bound entry, by its
      // legacy spelling either (409, the holder named to a reader).
      const bobs = await made(bob, {
        parentFolderId: bobPersonal["personal-documents"],
        name: "Bob MCP",
        slug: "bob-mcp",
      });
      const bobFields = { name: "Bob MCP", slug: "bob-mcp" };
      const named = await rejectsWith(
        save(bob, bobs.id, bindText(bobFields, "catalog/aws/lambda")),
        ["product-catalog-bound"],
      );
      assert.equal(named.productName, "Acme MCP");
      const refusedHttp = await postJson(
        bob,
        `/api/v1/documents/${bobs.id}/revisions`,
        {
          expectedRevisionId: (await row(bobs.id)).head_revision_id,
          yaml: bindText(bobFields, "catalog/aws/lambda"),
          schemaVersion: "1",
          summary: "Bind",
        },
        { "If-Match": await documentEtag(bobs.id) },
      );
      assertError(refusedHttp, 409, "conflict");
      assert.equal(
        refusedHttp.json.error,
        "catalog/aws/lambda is bound to the product Acme MCP.",
      );
      // A holder Bob may not read is not named: Erin's unpublished draft.
      // An administrator's create in Public publishes itself (owner decision
      // 2026-11-04), so the draft is made in her Personal area and moved in;
      // a move publishes nothing.
      const draft = await made(erin, {
        parentFolderId: (await personal(erin))["personal-documents"],
        name: "Acme Automate",
        slug: "acme-automate",
      });
      await moveTo(erin, "folder", draft.folderId, pub["public-products"]);
      await save(
        erin,
        draft.id,
        bindText(
          { name: "Acme Automate", slug: "acme-automate" },
          "catalog/aws/sagemaker",
        ),
      );
      assert.deepEqual(await headDiagnostics(draft.id), []);
      assert.equal((await row(draft.id)).publication_id, null);
      assert.equal((await getHttp(bob, `${PRODUCTS}/${draft.id}`)).status, 404);
      const hidden = await postJson(
        bob,
        `/api/v1/documents/${bobs.id}/revisions`,
        {
          expectedRevisionId: (await row(bobs.id)).head_revision_id,
          yaml: bindText(bobFields, "catalog/aws/sagemaker"),
          schemaVersion: "1",
          summary: "Bind",
        },
        { "If-Match": await documentEtag(bobs.id) },
      );
      assertError(hidden, 409, "conflict");
      assert.equal(
        hidden.json.error,
        "catalog/aws/sagemaker is bound to another product.",
      );

      // An entry the Public catalog lacks is `ref-missing` at `catalog`,
      // and so is a folder path that names none.
      for (const missing of [
        "catalog/aws/no-such-entry",
        "catalog/aws/no-such-folder/lambda",
      ])
        assert.deepEqual(
          await saveRefused(
            erin,
            draft.id,
            bindText({ name: "Acme Automate", slug: "acme-automate" }, missing),
          ),
          [
            [
              "ref-missing",
              `\`catalog\` names no entry of the Public catalog. Reference: "${missing}". To find one you may use, use find with verb catalog.`,
            ],
          ],
        );

      // A new icon re-projects: the entry draws the new image.
      const blue = svg("#3b82f6");
      const logo2 = await logoOf(mcp, "MCP logo 2", blue);
      const over = async (id) => ({
        reviewBasePublicationId: (await row(id)).publication_id,
      });
      await save(
        erin,
        mcp.id,
        bindText(mcpFields, `catalog/${before.name}`, logo2),
        await over(mcp.id),
      );
      const beforeChange = (await row(holder)).publication_id;
      await publish(erin, mcp.id);
      assert.equal(
        (await entry(erin, "lambda")).icon,
        iconName("acme-mcp", blue),
      );
      assert.notEqual((await row(holder)).publication_id, beforeChange);

      // Unbinding leaves the entry as it is and releases it.
      await save(
        erin,
        mcp.id,
        bindText(mcpFields, null, logo2),
        await over(mcp.id),
      );
      const beforeUnbind = (await row(holder)).publication_id;
      await publish(erin, mcp.id);
      assert.equal((await row(holder)).publication_id, beforeUnbind);
      const unbound = await entry(erin, "lambda");
      assert.equal(unbound.icon, iconName("acme-mcp", blue));
      assert.equal(unbound.product, undefined);
      assert.equal(
        (await getHttp(erin, `${PRODUCTS}/${mcp.id}`)).json.product.catalog,
        null,
      );
      const next = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "MCP Gateway",
        slug: "mcp-gateway",
      });
      const nextFields = { name: "MCP Gateway", slug: "mcp-gateway" };
      const orange = svg("#f97316");
      const nextLogo = await logoOf(next, "Gateway logo", orange);
      await save(
        erin,
        next.id,
        bindText(nextFields, "catalog/aws/lambda", nextLogo),
      );
      assert.deepEqual(await headDiagnostics(next.id), []);
      await publish(erin, next.id);
      assert.equal(
        (await entry(erin, "lambda")).icon,
        iconName("mcp-gateway", orange),
      );

      // Trashing the product leaves the entry as it is and releases it.
      const beforeTrash = (await row(holder)).publication_id;
      await deletion.deleteDocument({
        actor: erin.actor,
        documentId: next.id,
        ifMatch: await documentEtag(next.id),
        requestId: randomUUID(),
      });
      assert.equal((await row(holder)).publication_id, beforeTrash);
      const trashed = await entry(erin, "lambda");
      assert.equal(trashed.icon, iconName("mcp-gateway", orange));
      assert.equal(trashed.product, undefined);
      await save(bob, bobs.id, bindText(bobFields, "catalog/aws/lambda"));
      assert.deepEqual(await headDiagnostics(bobs.id), []);
    },
  );

  await t.test(
    "a product lists where it is used: its embeds, its bound entry by either spelling and its files, outside its folder, readable sources only, sub-products on request, counted and paged (contract §6, listProductUses)",
    async () => {
      const uses = (id, query = "") =>
        `${PRODUCTS}/${id}/uses${query ? `?${query}` : ""}`;
      const listed = async (who, id, query) => {
        const response = await getHttp(who, uses(id, query));
        assert.equal(response.status, 200, response.body);
        validateManagedModel("ProductUses", response.json);
        return response.json;
      };
      const shape = (items) =>
        items.map((i) => [i.title, i.via, i.productDocumentId]);
      const drawing = (title, reference) =>
        `diagram: "1"\ntitle: ${JSON.stringify(title)}\nkind: architecture\nnodes:\n  - id: a\n    ref: ${reference}\n`;
      const pinsOf = async (id) =>
        (
          await db.query(
            "SELECT role,reference FROM catalog_reference_edges WHERE source_document_id=$1 ORDER BY role,reference",
            [id],
          )
        ).rows.map((r) => [r.role, r.reference]);
      const mcpName = (
        await getHttp(erin, "/api/catalog/all")
      ).json.entries.find(
        (e) => e.vendor === "aws" && e.slug === "lambda" && !e.part,
      ).name;
      assert.notEqual(mcpName, "aws/lambda");

      // Erin's published Public product binds aws/lambda (released by the
      // test above); a published map is its file; Uses Sub is a published
      // sub-product; Uses Draft is a sub-product Bob may not read, with a
      // published map of its own.
      const root = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "Uses Root",
        slug: "uses-root",
      });
      await save(
        erin,
        root.id,
        productText({
          name: "Uses Root",
          slug: "uses-root",
          catalog: "catalog/aws/lambda",
        }),
      );
      assert.deepEqual(await headDiagnostics(root.id), []);
      await publish(erin, root.id);
      const sub = await made(erin, {
        parentFolderId: root.folderId,
        name: "Uses Sub",
        slug: "uses-sub",
      });
      await publish(erin, sub.id);
      // An administrator's create in Public publishes itself (owner decision
      // 2026-11-04), so the unpublished sub-product is made in her Personal
      // area and moved in; a move publishes nothing.
      const draft = await made(erin, {
        parentFolderId: (await personal(erin))["personal-documents"],
        name: "Uses Draft",
        slug: "uses-draft",
      });
      await moveTo(erin, "folder", draft.folderId, root.folderId);
      assert.equal((await row(draft.id)).publication_id, null);
      assert.equal((await getHttp(bob, `${PRODUCTS}/${draft.id}`)).status, 404);
      const map = await create(
        erin,
        root.folderId,
        "Root map",
        "diagram",
        DIAGRAM,
      );
      await publish(erin, map.id);
      const hiddenMap = await create(
        erin,
        draft.folderId,
        "Draft map",
        "diagram",
        DIAGRAM,
      );
      await publish(erin, hiddenMap.id);
      // Inside the product's folder a use is the product's own: not listed.
      await create(
        erin,
        root.folderId,
        "Inside page",
        "doc",
        `# Inside\n\n::product{ref="ws/${root.id}"}\n`,
      );

      // Bob's sources: the entry by its legacy and its folder spelling, the
      // product and its file in one page, the product, the file, the
      // sub-product.
      const bobDiagrams = bobPersonal["personal-diagrams"],
        bobDocs = bobPersonal["personal-documents"];
      const legacy = await create(
        bob,
        bobDiagrams,
        "Legacy pin",
        "diagram",
        drawing("Legacy pin", "catalog/aws/lambda"),
      );
      const folderPin = await create(
        bob,
        bobDiagrams,
        "Folder pin",
        "diagram",
        drawing("Folder pin", `catalog/${mcpName}`),
      );
      const both = await create(
        bob,
        bobDocs,
        "Both ways",
        "doc",
        `# Both\n\n::product{ref="ws/${root.id}"}\n\n::diagram{ref="ws/${map.id}"}\n`,
      );
      await create(
        bob,
        bobDocs,
        "Product page",
        "doc",
        `# Page\n\n::product{ref="ws/${root.id}"}\n`,
      );
      await create(
        bob,
        bobDocs,
        "Asset page",
        "doc",
        `# Asset\n\n::diagram{ref="ws/${map.id}"}\n`,
      );
      await create(
        bob,
        bobDocs,
        "Sub page",
        "doc",
        `# Sub\n\n::product{ref="ws/${sub.id}"}\n`,
      );
      // Alice's diagram pins the entry: Bob may not read it.
      const alices = await create(
        alice,
        alicePersonal["personal-diagrams"],
        "Alice pin",
        "diagram",
        drawing("Alice pin", "catalog/aws/lambda"),
      );
      // Erin's published Public page embeds the draft sub-product's map: Bob
      // may read the page and the map, not the sub-product.
      const viaDraft = await create(
        erin,
        pub["public-assets"],
        "Draft use",
        "doc",
        `# Draft use\n\n::diagram{ref="ws/${hiddenMap.id}"}\n`,
      );
      await publish(erin, viaDraft.id);

      // The catalog pin index holds each head's canonical reference.
      for (const id of [legacy.id, folderPin.id, alices.id])
        assert.deepEqual(
          (await pinsOf(id)).map(([role]) => role),
          ["head"],
        );
      assert.deepEqual(await pinsOf(both.id), []);

      const ROOT = [
        ["Asset page", "asset", root.id],
        ["Both ways", "product", root.id],
        ["Both ways", "asset", root.id],
        ["Folder pin", "catalog", root.id],
        ["Legacy pin", "catalog", root.id],
        ["Product page", "product", root.id],
      ];
      const first = await listed(bob, root.id);
      assert.deepEqual(shape(first.items), ROOT);
      assert.equal(first.nextCursor, null);
      assert.deepEqual(first.counts, {
        product: { count: 2, capped: false },
        catalog: { count: 2, capped: false },
        asset: { count: 2, capped: false },
      });
      // Each item is Bob's own head, as Used in lists it.
      const legacyItem = first.items.find((i) => i.documentId === legacy.id);
      assert.equal(legacyItem.kind, "diagram");
      assert.equal(legacyItem.latest, true);
      assert.equal(legacyItem.published, false);
      // Alice's diagram is Alice's alone, never named to Bob.
      assert.ok(!JSON.stringify(first).includes(alices.id));
      assert.deepEqual(shape((await listed(alice, root.id)).items), [
        ["Alice pin", "catalog", root.id],
      ]);

      // via keeps one kind; counts still cover all three.
      const catalogOnly = await listed(bob, root.id, "via=catalog");
      assert.deepEqual(
        shape(catalogOnly.items),
        ROOT.filter(([, via]) => via === "catalog"),
      );
      assert.deepEqual(catalogOnly.counts, first.counts);

      // Sub-products on request, each under its own id; the draft
      // sub-product contributes nothing to Bob and is never named. Erin, who
      // may read it, gets its use.
      const withSubs = await listed(bob, root.id, "subproducts=true");
      assert.deepEqual(shape(withSubs.items), [
        ...ROOT,
        ["Sub page", "product", sub.id],
      ]);
      assert.equal(withSubs.counts.product.count, 3);
      assert.ok(!JSON.stringify(withSubs).includes(draft.id));
      assert.ok(!JSON.stringify(withSubs).includes(viaDraft.id));
      assert.deepEqual(
        shape((await listed(erin, root.id, "subproducts=true")).items),
        [["Draft use", "asset", draft.id]],
      );
      assert.deepEqual((await listed(erin, root.id)).items, []);
      const erinsDraftUse = (await listed(erin, draft.id)).items;
      assert.deepEqual(shape(erinsDraftUse), [
        ["Draft use", "asset", draft.id],
      ]);
      // Erin authors the page: its head and its publication.
      assert.equal(erinsDraftUse[0].latest, true);
      assert.equal(erinsDraftUse[0].published, true);

      // Pages of two: the same items in order, counts on the first page
      // only, the cursor bound to the product, sub-products and via.
      const pages = [];
      let cursor = null;
      do {
        const next = await listed(
          bob,
          root.id,
          `subproducts=true&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        assert.equal("counts" in next, pages.length === 0);
        pages.push(next);
        cursor = next.nextCursor;
      } while (cursor !== null);
      assert.equal(pages.length, 4);
      assert.deepEqual(
        pages.flatMap((p) => p.items),
        withSubs.items,
      );
      const bound = encodeURIComponent(pages[0].nextCursor);
      for (const [id, query] of [
        [root.id, `limit=2&cursor=${bound}`],
        [root.id, `subproducts=true&via=product&limit=2&cursor=${bound}`],
        [sub.id, `subproducts=true&limit=2&cursor=${bound}`],
      ])
        assertError(await getHttp(bob, uses(id, query)), 400, "invalid-cursor");

      // Refusals: a product Bob may not read, a file that is no product and
      // an unknown id are the same 404; bad query values are 400.
      for (const id of [draft.id, map.id, randomUUID()])
        assertError(await getHttp(bob, uses(id)), 404, "not-found");
      for (const query of [
        "via=diagram",
        "subproducts=1",
        "limit=101",
        "scope=all",
      ])
        assertError(
          await getHttp(bob, uses(root.id, query)),
          400,
          "invalid-request",
        );

      // A save keeps the head's catalog pins (retained, as for rendering), so
      // the index row follows the new head; a repin that selects nothing
      // drops the row and the use. A trashed source keeps its rows and is
      // not listed.
      const pinned = await pinsOf(folderPin.id);
      await save(bob, folderPin.id, DIAGRAM);
      assert.deepEqual(await pinsOf(folderPin.id), pinned);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM catalog_reference_edges e JOIN documents d ON d.id=e.source_document_id AND e.revision_id=d.head_revision_id WHERE d.id=$1",
            [folderPin.id],
          )
        ).rows[0].n,
        1,
      );
      await save(bob, folderPin.id, DIAGRAM, { dependencySelections: [] });
      assert.deepEqual(await pinsOf(folderPin.id), []);
      await deletion.deleteDocument({
        actor: bob.actor,
        documentId: legacy.id,
        ifMatch: await documentEtag(legacy.id),
        requestId: randomUUID(),
      });
      assert.deepEqual(
        (await pinsOf(legacy.id)).map(([role]) => role),
        ["head"],
      );
      const after = await listed(bob, root.id, "via=catalog");
      assert.deepEqual(after.items, []);
      assert.deepEqual(after.counts.catalog, { count: 0, capped: false });

      // A publication pins too: Erin's published Public diagram names the
      // entry; after its head drops the pin, Bob still reads its publication.
      const shown = await create(
        erin,
        pub["public-assets"],
        "Shown pin",
        "diagram",
        drawing("Shown pin", `catalog/${mcpName}`),
      );
      await publish(erin, shown.id);
      assert.deepEqual(
        (await pinsOf(shown.id)).map(([role]) => role),
        ["head", "publication"],
      );
      await save(erin, shown.id, DIAGRAM, {
        reviewBasePublicationId: (await row(shown.id)).publication_id,
        dependencySelections: [],
      });
      assert.deepEqual(
        (await pinsOf(shown.id)).map(([role]) => role),
        ["publication"],
      );
      const published = await listed(bob, root.id, "via=catalog");
      assert.deepEqual(shape(published.items), [
        ["Shown pin", "catalog", root.id],
      ]);
      assert.equal(published.items[0].latest, false);
      assert.equal(published.items[0].published, true);

      // Counts stop at 100: 101 pages embed a product of their own.
      const many = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "Uses Many",
        slug: "uses-many",
      });
      await publish(erin, many.id);
      for (let n = 0; n < 101; n++)
        await create(
          bob,
          bobDocs,
          `Many ${String(n).padStart(3, "0")}`,
          "doc",
          `::product{ref="ws/${many.id}"}\n`,
        );
      const full = await listed(bob, many.id, "limit=100");
      assert.equal(full.items.length, 100);
      assert.deepEqual(full.counts, {
        product: { count: 100, capped: true },
        catalog: { count: 0, capped: false },
        asset: { count: 0, capped: false },
      });
      const rest = await listed(
        bob,
        many.id,
        `limit=100&cursor=${encodeURIComponent(full.nextCursor)}`,
      );
      assert.deepEqual(
        rest.items.map((i) => i.title),
        ["Many 100"],
      );
      assert.equal(rest.nextCursor, null);
      assert.equal(rest.counts, undefined);
    },
  );

  await t.test(
    "DG-256: search finds a product by name and summary as kind product, only for its readers",
    async () => {
      const product = await made(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "Quokka Suite",
        slug: "quokka-suite",
      });
      await save(
        alice,
        product.id,
        productText({
          name: "Quokka Suite",
          slug: "quokka-suite",
          summary: "Marsupial analytics",
        }),
      );
      const hits = async (who, query) => {
        const response = await getHttp(
          who,
          `/api/v1/search?query=${encodeURIComponent(query)}`,
        );
        assert.equal(response.status, 200, response.body);
        validateManagedModel("SearchPage", response.json);
        return response.json.items
          .filter((i) => i.id === product.id)
          .map((i) => [i.kind, i.folderId]);
      };
      for (const query of ["Quokka", "marsupial"])
        assert.deepEqual(
          await hits(alice, query),
          [["product", product.folderId]],
          query,
        );
      // Another person's private product is never a hit.
      assert.deepEqual(await hits(bob, "Quokka"), []);
    },
  );

  await t.test(
    "DG-256: an Image asset's Used in lists the product whose defaults pin it, as kind product",
    async () => {
      const product = await made(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "Pinned Icon",
        slug: "pinned-icon",
      });
      // A product icon is an SVG Image asset (DG-256's notSvg rule).
      const icon = await imageAsset(
        alice,
        product.folderId,
        "Pinned icon logo",
        "image/svg+xml",
      );
      const usedIn = (who) =>
        getHttp(who, `/api/v1/documents/${icon.id}/used-in`);
      const before = await usedIn(alice);
      assert.equal(before.status, 200, before.body);
      assert.deepEqual(before.json.items, []);
      await save(
        alice,
        product.id,
        productText({
          name: "Pinned Icon",
          slug: "pinned-icon",
          defaults: { icon: ws(icon.id) },
        }),
      );
      const after = await usedIn(alice);
      assert.equal(after.status, 200, after.body);
      validateManagedModel("DocumentUsedIn", after.json);
      assert.deepEqual(after.json.items, [
        {
          documentId: product.id,
          kind: "product",
          title: (await row(product.id)).title,
          latest: true,
          published: false,
        },
      ]);
      assert.equal(after.json.nextCursor, null);
      // A person who cannot read the asset gets the same 404 as for any
      // unreadable document.
      assert.equal((await usedIn(bob)).status, 404);
    },
  );

  await t.test(
    "Add person… names a colleague by directory identity, also one who never signed in; one the directory refuses, of another tenant or picked without edit rights changes nothing (DG-257, setProductPeople)",
    async () => {
      const putJson = sendJson("PUT");
      const people = (id, body, who = alice, etag) =>
        putJson(who, `${PRODUCTS}/${id}/people`, body, {
          "If-Match": etag,
        });
      const subjectOf = async (objectId) =>
        (
          await db.query(
            "SELECT id,display_name FROM subjects WHERE tenant_id=$1 AND object_id=$2",
            [tenantId, objectId],
          )
        ).rows[0] ?? null;
      // Dana is an eligible colleague in the directory who never signed in:
      // no Atlas subject and no session yet.
      const verifiedAt = Date.now() - 1;
      const directoryOnly = (displayName) => {
        const objectId = randomUUID();
        evidence.set(objectId, {
          tenantId,
          objectId,
          displayName,
          eligible: true,
          complete: true,
          groupIds: [],
          verifiedAt,
          expiresAt: verifiedAt + 600000,
          identityVersion: "1",
        });
        return { type: "user", tenantId, objectId };
      };
      const dana = directoryOnly("Dana");
      assert.equal(await subjectOf(dana.objectId), null);
      const product = await made(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "Directory people",
        slug: "directory-people",
      });

      const added = await people(
        product.id,
        { category: "specialist", subjects: [dana] },
        alice,
        await documentEtag(product.id),
      );
      assert.equal(added.status, 200, added.body);
      validateManagedModel("ProductResolved", added.json);
      const danaSubject = await subjectOf(dana.objectId);
      assert.equal(danaSubject?.display_name, "Dana");
      assert.equal(added.headers.etag, await documentEtag(product.id));
      assert.deepEqual(
        added.json.product.people.specialist.map((p) => [p.id, p.displayName]),
        [[danaSubject.id, "Dana"]],
      );
      assert.equal(
        inspectProfileDescriptor("product", await headText(product.id)).profile
          .people.specialist[0].subject,
        danaSubject.id,
      );

      // Subject ids and selections mix; a person named twice is written once,
      // where first named (the caller's own selection is the caller).
      const mixed = await people(
        product.id,
        {
          category: "specialist",
          subjects: [alice.actor.id, dana, selection(alice)],
        },
        alice,
        added.headers.etag,
      );
      assert.equal(mixed.status, 200, mixed.body);
      assert.deepEqual(
        mixed.json.product.people.specialist.map((p) => p.id),
        [alice.actor.id, danaSubject.id],
      );

      // Refusals change nothing: no revision, no subject.
      const before = await counts();
      const etag = await documentEtag(product.id);
      const unknown = { type: "user", tenantId, objectId: randomUUID() };
      assertError(
        await people(
          product.id,
          { category: "specialist", subjects: [unknown] },
          alice,
          etag,
        ),
        404,
        "not-found",
      );
      assert.equal(await subjectOf(unknown.objectId), null);
      assertError(
        await people(
          product.id,
          {
            category: "specialist",
            subjects: [{ ...directoryOnly("Ola"), tenantId: randomUUID() }],
          },
          alice,
          etag,
        ),
        400,
        "invalid-request",
      );
      // Bob cannot read Alice's Personal product: the directory is not asked
      // for his pick, and Fay does not become an Atlas person.
      const fay = directoryOnly("Fay");
      assertError(
        await people(
          product.id,
          { category: "specialist", subjects: [fay] },
          bob,
          etag,
        ),
        404,
        "not-found",
      );
      assert.equal(await subjectOf(fay.objectId), null);
      assert.deepEqual(await counts(), before);
      assert.equal(await documentEtag(product.id), etag);
    },
  );

  await t.test(
    "a project's products resolve to their names, logo and catalog entry, and a reader never sees a product they cannot open (DG-311)",
    async () => {
      const putJson = sendJson("PUT");
      const erinPersonal = await personal(erin);
      // A published Public product that binds catalog/aws/glue
      // and has a logo of its own; a private product in Erin's Personal.
      const shown = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "Web Connectors",
        slug: "dg311-web-connectors",
      });
      const logo = await imageAsset(
        erin,
        shown.folderId,
        "WC logo",
        "image/svg+xml",
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#0ea5e9"/></svg>',
        ),
      );
      await publish(erin, logo.id);
      await save(
        erin,
        shown.id,
        productText({
          name: "Acme Web Connectors",
          slug: "dg311-web-connectors",
          catalog: "catalog/aws/glue",
          defaults: { icon: ws(logo.id) },
        }),
      );
      assert.deepEqual(await headDiagnostics(shown.id), []);
      await publish(erin, shown.id);
      const hidden = await made(erin, {
        parentFolderId: erinPersonal["personal-documents"],
        name: "Secret Product",
        slug: "dg311-secret",
      });
      assert.equal(
        (await getHttp(bob, `${PRODUCTS}/${hidden.id}`)).status,
        404,
      );

      // Erin's project sits in a Personal folder Bob may read, and names both.
      const shared = await plainFolder(
        erin,
        erinPersonal["personal-documents"],
        "Shared with Bob",
      );
      await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: shared.id,
            tenantId,
            principalType: "user",
            objectId: bob.actor.objectId,
            role: "reader",
          }),
        { policyMutation: true },
      );
      const created = await postJson(erin, "/api/v1/projects", {
        parentFolderId: shared.id,
        name: "Connector rollout",
        slug: "dg311-connector-rollout",
        type: "demo",
      });
      assert.equal(created.status, 201, created.body);
      const project = created.json.document.id;
      const set = await putJson(
        erin,
        `/api/v1/projects/${project}`,
        { products: [ws(shown.id), ws(hidden.id)] },
        { "If-Match": await documentEtag(project) },
      );
      assert.equal(set.status, 200, set.body);

      const productsOf = async (who) => {
        const response = await getHttp(who, `/api/v1/projects/${project}`);
        assert.equal(response.status, 200, response.body);
        validateManagedModel("ProjectResolved", response.json);
        return response.json.project.products;
      };
      // The title a published asset shows: its publication's recorded display title.
      const logoPublication = (await row(logo.id)).publication_id;
      const display = (
        await db.query(
          "SELECT status,title FROM publication_display_metadata WHERE publication_id=$1",
          [logoPublication],
        )
      ).rows[0];
      assert.equal(display?.status, "recorded");
      // DG-338: the logo as the reader may see it, at the version the page reads it in one
      // request (contract 1.6.0).
      const web = {
        documentId: shown.id,
        name: "Acme Web Connectors",
        iconDocumentId: logo.id,
        catalog: "catalog/aws/glue",
        icon: {
          documentId: logo.id,
          kind: "image",
          title: display.title,
          status: "published",
          publicationId: logoPublication,
          headRevisionId: null,
        },
      };
      // Erin reads both: the name and logo come from each product file.
      assert.deepEqual(await productsOf(erin), [
        web,
        {
          documentId: hidden.id,
          name: "Secret Product",
          iconDocumentId: null,
          catalog: null,
          icon: null,
        },
      ]);
      // Bob reads the project too: the product he cannot open is left out, so
      // its name never reaches him.
      assert.deepEqual(await productsOf(bob), [web]);

      // DG-338: a product Bob may read (in the folder Erin shares with him) whose icon he may
      // not read, and its sub-product likewise. A product's default lies below the product's
      // own folder and outside its sub-products' (DG-256), so each icon is the product's own,
      // a draft in a restricted folder below that product's folder, which only Erin may read
      // (a Personal tree publishes nothing by itself). Erin sees each icon's draft; Bob sees it
      // restricted, with no kind or title, on the project's products and on the product page's
      // children alike.
      const svgIcon = (fill) =>
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="${fill}"/></svg>`,
        );
      const privateIcon = async (product, title, fill) => {
        const fenced = (
          await folders.create({
            actor: erin.actor,
            input: {
              parentId: product.folderId,
              name: `${title} folder`,
              accessMode: "restricted",
              owners: [selection(erin)],
              grants: [{ principal: selection(erin), role: "folder-owner" }],
            },
            requestId: randomUUID(),
          })
        ).value;
        const icon = await imageAsset(
          erin,
          fenced.id,
          title,
          "image/svg+xml",
          svgIcon(fill),
        );
        assert.equal(
          (await getHttp(bob, `/api/v1/documents/${icon.id}`)).status,
          404,
        );
        return icon;
      };
      const lent = await made(erin, {
        parentFolderId: shared.id,
        name: "Lent Product",
        slug: "dg338-lent",
      });
      const lentChild = await made(erin, {
        parentFolderId: lent.folderId,
        name: "Lent Part",
        slug: "dg338-lent-part",
      });
      const secretLogo = await privateIcon(lent, "Secret logo", "#334155");
      const partLogo = await privateIcon(lentChild, "Part logo", "#64748b");
      await save(
        erin,
        lent.id,
        productText({
          name: "Lent Product",
          slug: "dg338-lent",
          defaults: { icon: ws(secretLogo.id) },
        }),
      );
      await save(
        erin,
        lentChild.id,
        productText({
          name: "Lent Part",
          slug: "dg338-lent-part",
          defaults: { icon: ws(partLogo.id) },
        }),
      );
      const lentSet = await putJson(
        erin,
        `/api/v1/projects/${project}`,
        { products: [ws(lent.id)] },
        { "If-Match": await documentEtag(project) },
      );
      assert.equal(lentSet.status, 200, lentSet.body);
      validateManagedModel("ProjectResolved", lentSet.json);
      const draftIcon = {
        documentId: secretLogo.id,
        kind: "image",
        title: "Secret logo",
        status: "draft",
        publicationId: null,
        headRevisionId: (await row(secretLogo.id)).head_revision_id,
      };
      const restrictedIcon = {
        documentId: secretLogo.id,
        kind: null,
        title: null,
        status: "restricted",
        publicationId: null,
        headRevisionId: null,
      };
      // The sub-product's own icon, as each reader sees it.
      const partDraftIcon = {
        documentId: partLogo.id,
        kind: "image",
        title: "Part logo",
        status: "draft",
        publicationId: null,
        headRevisionId: (await row(partLogo.id)).head_revision_id,
      };
      const partRestrictedIcon = { ...restrictedIcon, documentId: partLogo.id };
      const lentChip = (icon) => ({
        documentId: lent.id,
        name: "Lent Product",
        iconDocumentId: secretLogo.id,
        catalog: null,
        icon,
      });
      // The PUT answers the resolved project with the same icon.
      assert.deepEqual(lentSet.json.project.products, [lentChip(draftIcon)]);
      assert.deepEqual(await productsOf(erin), [lentChip(draftIcon)]);
      assert.deepEqual(await productsOf(bob), [lentChip(restrictedIcon)]);
      const childrenOf = async (who) => {
        const response = await getHttp(who, `${PRODUCTS}/${lent.id}`);
        assert.equal(response.status, 200, response.body);
        validateManagedModel("ProductResolved", response.json);
        return response.json.product.children.map((c) => [
          c.documentId,
          c.icon,
        ]);
      };
      assert.deepEqual(await childrenOf(erin), [[lentChild.id, partDraftIcon]]);
      assert.deepEqual(await childrenOf(bob), [
        [lentChild.id, partRestrictedIcon],
      ]);
    },
  );

  await t.test(
    "the icon may name a Public catalog entry through PUT …/defaults: read back as iconCatalog, a missing entry or a bad body refused, cleared like a document (DG-311, setProductDefault)",
    async () => {
      // The binding subtest seeded and converted the release catalog.
      const putJson = sendJson("PUT");
      const defaults = async (id, body, who = erin) =>
        putJson(who, `${PRODUCTS}/${id}/defaults`, body, {
          "If-Match": await documentEtag(id),
        });
      const product = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "Catalog Icon",
        slug: "catalog-icon",
      });
      const before = await headText(product.id);

      // A bad body changes nothing: catalog with another kind, both fields,
      // neither, a malformed or Lucide reference.
      for (const body of [
        { kind: "illustration", catalog: "catalog/aws/sagemaker" },
        {
          kind: "icon",
          catalog: "catalog/aws/sagemaker",
          documentId: null,
        },
        { kind: "icon" },
        { kind: "icon", catalog: "foo/bar" },
        { kind: "icon", catalog: "catalog/aws/ai/sagemaker" },
        { kind: "icon", catalog: "catalog/lucide/database" },
      ])
        assertError(await defaults(product.id, body), 400, "invalid-request");
      assert.equal(await headText(product.id), before);

      // An entry the Public catalog lacks is refused by the save's check.
      const missing = await defaults(product.id, {
        kind: "icon",
        catalog: "catalog/aws/no-such-entry",
      });
      assertError(missing, 422, "validation-failed");
      assert.equal(await headText(product.id), before);

      // An existing entry is written and read back as iconCatalog.
      const set = await defaults(product.id, {
        kind: "icon",
        catalog: "catalog/aws/sagemaker",
      });
      assert.equal(set.status, 200, set.body);
      validateManagedModel("ProductResolved", set.json);
      assert.equal(set.headers.etag, await documentEtag(product.id));
      assert.equal(set.json.product.iconCatalog, "catalog/aws/sagemaker");
      assert.equal(set.json.product.defaults.icon, null);
      assert.match(
        await headText(product.id),
        /\n {2}icon: catalog\/aws\/sagemaker\n/,
      );
      assert.deepEqual(await headDiagnostics(product.id), []);
      const page = await getHttp(erin, `${PRODUCTS}/${product.id}`);
      assert.equal(page.status, 200, page.body);
      validateManagedModel("ProductResolved", page.json);
      assert.equal(page.json.product.iconCatalog, "catalog/aws/sagemaker");
      const listed = await getHttp(erin, PRODUCTS);
      assert.equal(listed.status, 200, listed.body);
      validateManagedModel("ProductTree", listed.json);
      const node = listed.json.tree.find((n) => n.documentId === product.id);
      assert.equal(node.iconCatalog, "catalog/aws/sagemaker");
      assert.equal(node.iconDocumentId, null);

      // documentId null clears it, as for a document icon.
      const cleared = await defaults(product.id, {
        kind: "icon",
        documentId: null,
      });
      assert.equal(cleared.status, 200, cleared.body);
      validateManagedModel("ProductResolved", cleared.json);
      assert.equal(cleared.json.product.iconCatalog, null);
      assert.doesNotMatch(await headText(product.id), /icon:/);
    },
  );

  await t.test(
    "a folder reader may open a product but not change its icon: PUT …/defaults with a picture or a catalog entry is 403 and the file stays (DG-311, setProductDefault)",
    async () => {
      const putJson = sendJson("PUT");
      const erinPersonal = await personal(erin);
      const shared = await plainFolder(
        erin,
        erinPersonal["personal-documents"],
        "Bob reads this product",
      );
      await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: shared.id,
            tenantId,
            principalType: "user",
            objectId: bob.actor.objectId,
            role: "reader",
          }),
        { policyMutation: true },
      );
      const product = await made(erin, {
        parentFolderId: shared.id,
        name: "Read Only Icon",
        slug: "dg311-read-only-icon",
      });
      const logo = await imageAsset(erin, product.folderId, "Read only logo");
      await publish(erin, logo.id);
      await publish(erin, product.id);
      const opened = await getHttp(bob, `${PRODUCTS}/${product.id}`);
      assert.equal(opened.status, 200, opened.body);
      const before = await headText(product.id);
      for (const body of [
        { kind: "icon", documentId: logo.id },
        { kind: "icon", catalog: "catalog/aws/sagemaker" },
      ]) {
        const refused = await putJson(
          bob,
          `${PRODUCTS}/${product.id}/defaults`,
          body,
          { "If-Match": await documentEtag(product.id) },
        );
        assertError(refused, 403, "forbidden");
      }
      assert.equal(await headText(product.id), before);
    },
  );

  await t.test(
    "DG-311: a picture uploaded on a product or project page is promoted from that profile file, only as the uploader's own unexpired staging there; a reader, another person's or an expired staging and one staged elsewhere are one 404, a copy 409, another kind 400; a draft lock meets the defaults write",
    async () => {
      const putJson = sendJson("PUT");
      // An upload as a profile page makes it (profile-upload.ts): staged
      // on the profile file, then promoted into its folder.
      // `svg`: a product's icon must be an SVG Image asset (DG-256 §3); a PNG fits elsewhere.
      const stage = async (who, documentId, red, svg = false) => {
        const type = svg ? "image/svg+xml" : "image/png";
        const form = multipart([
          {
            name: "expectedRevisionId",
            value: (await row(documentId)).head_revision_id,
          },
          { name: "contentType", value: type },
          {
            name: "file",
            filename: svg ? "logo.svg" : "logo.png",
            type,
            value: svg
              ? Buffer.from(
                  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="rgb(${red},0,0)"/></svg>`,
                )
              : png(red),
          },
        ]);
        const response = await call(
          port,
          `/api/v1/documents/${documentId}/assets`,
          {
            method: "POST",
            headers: unsafe(who, {
              "If-Match": await documentEtag(documentId),
              "Content-Type": form.contentType,
              "Content-Length": String(form.body.length),
            }),
            body: form.body,
          },
        );
        assert.equal(response.status, 201, response.body);
        return response.json.id;
      };
      const promote = (who, documentId, assetId, folderId) =>
        postJson(
          who,
          `/api/v1/documents/${documentId}/image-assets`,
          { assetId, folderId, title: "Logo" },
          { "Idempotency-Key": randomUUID() },
        );

      const erinPersonal = await personal(erin);
      const group = await plainFolder(
        erin,
        erinPersonal["personal-documents"],
        "Profile uploads",
      );
      await store.transaction(
        async (tx) => {
          for (const [who, role] of [
            [alice, "contributor"],
            [bob, "reader"],
          ])
            await tx.grants.add({
              folderId: group.id,
              tenantId,
              principalType: "user",
              objectId: who.actor.objectId,
              role,
            });
        },
        { policyMutation: true },
      );
      const product = await made(erin, {
        parentFolderId: group.id,
        name: "Upload Logo",
        slug: "dg311-upload-logo",
      });

      // The owner's own staging: 201, an Image asset in the product's
      // folder linking that very object; the product file is not changed.
      const own = await stage(erin, product.id, 21);
      const textBefore = await headText(product.id);
      const promoted = await promote(erin, product.id, own, product.folderId);
      assert.equal(promoted.status, 201, promoted.body);
      assert.equal(promoted.json.kind, "image");
      assert.equal((await row(promoted.json.id)).folder_id, product.folderId);
      assert.deepEqual(
        (
          await db.query(
            "SELECT ra.asset_id FROM documents d JOIN revision_assets ra ON ra.revision_id=d.head_revision_id WHERE d.id=$1",
            [promoted.json.id],
          )
        ).rows.map((r) => r.asset_id),
        [own],
      );
      assert.equal(await headText(product.id), textBefore);

      // A project page's logo and gallery upload the same way.
      const projectCreated = await postJson(erin, "/api/v1/projects", {
        parentFolderId: group.id,
        name: "Upload Project",
        slug: "dg311-upload-project",
        type: "demo",
      });
      assert.equal(projectCreated.status, 201, projectCreated.body);
      const project = {
        id: projectCreated.json.document.id,
        folderId: projectCreated.json.folder.id,
      };
      const projectLogo = await stage(erin, project.id, 22);
      const fromProject = await promote(
        erin,
        project.id,
        projectLogo,
        project.folderId,
      );
      assert.equal(fromProject.status, 201, fromProject.body);

      // Refusals: each one 404 with an unknown id's body, nothing written.
      const unknown = await promote(
        erin,
        product.id,
        randomUUID(),
        product.folderId,
      );
      assertError(unknown, 404, "not-found");
      // Alice may write the product too; her staging is still hers alone,
      // although the upload filed it in the product's Media.
      const alices = await stage(alice, product.id, 23);
      // Staged by Erin on the project, not on this product.
      const elsewhere = await stage(erin, project.id, 24);
      // An expired staging of Erin's on the product (the table refuses
      // UPDATE, so it is inserted already past).
      const expired = randomUUID();
      const bytes = png(25);
      const objectKey = `image/${randomUUID()}`;
      await db.query(
        "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
        [expired, objectKey, `sha256:${sha(bytes)}`, bytes.length],
      );
      await db.query(
        "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
        [objectKey, bytes],
      );
      await db.query(
        "INSERT INTO asset_uploads(asset_id,document_id,subject_id,expected_revision_id,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6)",
        [
          expired,
          product.id,
          erin.actor.id,
          (await row(product.id)).head_revision_id,
          new Date(Date.now() - 2 * 3600000),
          new Date(Date.now() - 3600000),
        ],
      );
      // Bob may not write the product: any staging is refused to him.
      const forBob = await stage(alice, product.id, 26);
      // A diagram in the product folder, for the 400 below.
      const diagram = await create(
        erin,
        product.folderId,
        "Profile diagram",
        "diagram",
        'diagram: "1"\nnodes:\n  - id: a\nedges: []\n',
      );
      const before = await counts();
      for (const [label, who, assetId] of [
        ["a folder reader", bob, forBob],
        ["another person's staging", erin, alices],
        ["an expired staging", erin, expired],
        ["staged on another document", erin, elsewhere],
      ]) {
        const refused = await promote(
          who,
          product.id,
          assetId,
          product.folderId,
        );
        assertError(refused, 404, "not-found");
        assert.deepEqual(
          { ...refused.json, requestId: null },
          { ...unknown.json, requestId: null },
          label,
        );
      }
      // Another kind the caller may write stays 400 (an Image asset, a
      // diagram), as before.
      for (const source of [promoted.json.id, diagram.id]) {
        const refused = await promote(erin, source, own, product.folderId);
        assert.equal(refused.status, 400, refused.body);
      }
      assert.deepEqual(await counts(), before, "nothing written");

      // A staging that expires between the usability check and the write
      // transaction: the write transaction's own check refuses it, the same
      // 404, nothing written. Erin's staging expires 30 s from now; once the
      // read side has passed, the services' clock moves 60 s ahead.
      const expiring = randomUUID();
      const expiringBytes = png(29);
      const expiringKey = `image/${randomUUID()}`;
      await db.query(
        "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
        [
          expiring,
          expiringKey,
          `sha256:${sha(expiringBytes)}`,
          expiringBytes.length,
        ],
      );
      await db.query(
        "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
        [expiringKey, expiringBytes],
      );
      await db.query(
        "INSERT INTO asset_uploads(asset_id,document_id,subject_id,expected_revision_id,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6)",
        [
          expiring,
          product.id,
          erin.actor.id,
          (await row(product.id)).head_revision_id,
          new Date(Date.now()),
          new Date(Date.now() + 30000),
        ],
      );
      const beforeExpiry = await counts();
      let readPassed = false;
      afterPrepare = async () => {
        readPassed = true;
        skew = 60000;
      };
      let expiredMeanwhile;
      try {
        expiredMeanwhile = await promote(
          erin,
          product.id,
          expiring,
          product.folderId,
        );
      } finally {
        afterPrepare = null;
        skew = 0;
      }
      assert.ok(readPassed, "the read-side check accepted the staging");
      assertError(expiredMeanwhile, 404, "not-found");
      assert.deepEqual(
        { ...expiredMeanwhile.json, requestId: null },
        { ...unknown.json, requestId: null },
      );
      assert.deepEqual(await counts(), beforeExpiry, "nothing written");

      // DG-204: Alice holds a live draft lock on the product. The promote
      // leaves the product's text alone, so it succeeds; the write that
      // names the picture, PUT …/defaults through the save, is 409 locked.
      const locks = composed.dependencies.locks;
      await locks.acquire({
        actor: alice.actor,
        documentId: product.id,
        requestId: randomUUID(),
      });
      const underLock = await stage(erin, product.id, 28, true);
      const lockedPromote = await promote(
        erin,
        product.id,
        underLock,
        product.folderId,
      );
      assert.equal(lockedPromote.status, 201, lockedPromote.body);
      const textLocked = await headText(product.id);
      // Published first, so the product's revision pins the icon's
      // publication, as the product's own approval below requires.
      await publish(erin, lockedPromote.json.id);
      const lockedDefault = await putJson(
        erin,
        `${PRODUCTS}/${product.id}/defaults`,
        { kind: "icon", documentId: lockedPromote.json.id },
        { "If-Match": await documentEtag(product.id) },
      );
      assertError(lockedDefault, 409, "locked");
      assert.equal(await headText(product.id), textLocked);
      await locks.release({ actor: alice.actor, documentId: product.id });
      const iconSet = await putJson(
        erin,
        `${PRODUCTS}/${product.id}/defaults`,
        { kind: "icon", documentId: lockedPromote.json.id },
        { "If-Match": await documentEtag(product.id) },
      );
      assert.equal(iconSet.status, 200, iconSet.body);

      // A private copy of the product is refused before its image is looked
      // at: 409, as a copied Markdown document.
      await publish(erin, product.id);
      const copyInto = await plainFolder(
        erin,
        erinPersonal["personal-documents"],
        "Copied product",
      );
      const copied = await content.copy({
        actor: erin.actor,
        input: {
          sourcePublicationId: (await row(product.id)).publication_id,
          destinationFolderId: copyInto.id,
        },
        destinationFolderId: copyInto.id,
        requestId: randomUUID(),
      });
      const copyId = copied.value.documentId;
      assert.equal((await row(copyId)).visibility, "private");
      const copyStaged = await stage(erin, copyId, 27);
      const fromCopy = await promote(erin, copyId, copyStaged, copyInto.id);
      assertError(fromCopy, 409, "conflict");
    },
  );

  await t.test(
    "DG-314: attributes and the catalog binding are set key by key through PUT and MCP: comments and order kept, merge null removes, dryRun and a repeat write nothing, every refusal named by its path",
    async () => {
      const putJson = sendJson("PUT");
      const revisionsOf = async (id) =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
            [id],
          )
        ).rows[0].n;
      const auditsOf = async (id) =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM audit WHERE resource_id=$1",
            [id],
          )
        ).rows[0].n;
      const footprint = async (id) => ({
        text: await headText(id),
        version: (await row(id)).version,
        revisions: await revisionsOf(id),
        audits: await auditsOf(id),
      });
      const put = async (id, key, body, who = erin) =>
        putJson(who, `${PRODUCTS}/${id}/${key}`, body, {
          "If-Match": await documentEtag(id),
        });
      const product = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "Facts Product",
        slug: "dg314-facts",
      });
      // An author's file with comments and an order of their own.
      const authored = `# Kept by the platform team.
name: Facts Product # the brand
slug: dg314-facts
attributes:
  # Facts sales quotes.
  lifecycle: ga # since 2019
  regions:
    - eu
summary: Facts.
`;
      await save(erin, product.id, authored);
      assert.equal(await headText(product.id), authored);

      // Merge: a new key is appended, a changed one replaced in place, and
      // comments stay; the answer is the resolved product with the new etag.
      const merged = await put(product.id, "attributes", {
        attributes: { regions: ["eu", "us"], tier: 3, ga: true },
        merge: true,
      });
      assert.equal(merged.status, 200, merged.body);
      validateManagedModel("ProductResolved", merged.json);
      assert.equal(merged.headers.etag, await documentEtag(product.id));
      assert.deepEqual(merged.json.product.attributes, {
        lifecycle: "ga",
        regions: ["eu", "us"],
        tier: 3,
        ga: true,
      });
      const mergedText = await headText(product.id);
      for (const kept of [
        "# Kept by the platform team.",
        "name: Facts Product # the brand",
        "# Facts sales quotes.",
        "lifecycle: ga # since 2019",
      ])
        assert.ok(mergedText.includes(kept), kept);
      assert.ok(
        mergedText.indexOf("tier: 3") < mergedText.indexOf("summary: Facts."),
      );
      assert.ok(mergedText.indexOf("regions:") < mergedText.indexOf("tier: 3"));

      // The same request again writes nothing and answers the same etag.
      const settled = await footprint(product.id);
      const again = await put(product.id, "attributes", {
        attributes: { regions: ["eu", "us"], tier: 3, ga: true },
        merge: true,
      });
      assert.equal(again.status, 200, again.body);
      assert.equal(again.headers.etag, await documentEtag(product.id));
      assert.deepEqual(await footprint(product.id), settled);

      // dryRun answers the would-be product and writes nothing; its etag
      // stays the head's.
      const dry = await put(product.id, "attributes", {
        attributes: { tier: null },
        merge: true,
        dryRun: true,
      });
      assert.equal(dry.status, 200, dry.body);
      validateManagedModel("ProductResolved", dry.json);
      assert.equal("tier" in dry.json.product.attributes, false);
      assert.equal(dry.headers.etag, await documentEtag(product.id));
      assert.deepEqual(await footprint(product.id), settled);

      // Refusals change nothing: a stale etag, a bad key or value (named by
      // its pointer), null without merge, more than 64 keys after a merge.
      const stale = await putJson(
        erin,
        `${PRODUCTS}/${product.id}/attributes`,
        { attributes: { tier: 4 }, merge: true },
        {
          "If-Match": aggregateEtag({
            tenantId,
            kind: "document",
            id: product.id,
            version: String(Number((await row(product.id)).version) - 1),
          }),
        },
      );
      assertError(stale, 412, "precondition-failed");
      const staleDry = await putJson(
        erin,
        `${PRODUCTS}/${product.id}/attributes`,
        { attributes: { tier: 4 }, merge: true, dryRun: true },
        {
          "If-Match": aggregateEtag({
            tenantId,
            kind: "document",
            id: product.id,
            version: String(Number((await row(product.id)).version) - 1),
          }),
        },
      );
      assertError(staleDry, 412, "precondition-failed");
      for (const [body, pointer] of [
        [{ attributes: { Tier: 1 }, merge: true }, "/attributes/Tier"],
        [
          { attributes: { tier: "x".repeat(2001) }, merge: true },
          "/attributes/tier",
        ],
        [
          { attributes: { regions: ["eu", { a: 1 }] } },
          "/attributes/regions/1",
        ],
        [{ attributes: { tier: null } }, "/attributes/tier"],
        [
          {
            attributes: Object.fromEntries(
              Array.from({ length: 61 }, (_, i) => [`k${i}`, i]),
            ),
            merge: true,
          },
          "/attributes",
        ],
        [
          { attributes: { Tier: 1 }, merge: true, dryRun: true },
          "/attributes/Tier",
        ],
      ]) {
        const refused = await put(product.id, "attributes", body);
        assertError(refused, 422, "validation-failed");
        assert.ok(
          refused.json.error.includes(`${pointer}: `),
          refused.json.error,
        );
      }
      for (const body of [
        { attributes: [] },
        { attributes: {}, extra: 1 },
        { attributes: {}, merge: "yes" },
        { merge: true },
      ])
        assertError(
          await put(product.id, "attributes", body),
          400,
          "invalid-request",
        );
      assert.deepEqual(await footprint(product.id), settled);

      // Merge null removes a key; replace keeps only what is sent, in the
      // file's order; {} removes attributes.
      const removed = await put(product.id, "attributes", {
        attributes: { ga: null },
        merge: true,
      });
      assert.equal(removed.status, 200, removed.body);
      assert.equal("ga" in removed.json.product.attributes, false);
      const replaced = await put(product.id, "attributes", {
        attributes: { tier: 5, lifecycle: "ga" },
      });
      assert.equal(replaced.status, 200, replaced.body);
      assert.deepEqual(Object.keys(replaced.json.product.attributes), [
        "lifecycle",
        "tier",
      ]);
      assert.ok(
        (await headText(product.id)).includes("lifecycle: ga # since 2019"),
      );

      // product_list include carries the file's attributes, gallery and
      // defaults as ids; without include the node is unchanged.
      const plain = await getHttp(erin, PRODUCTS);
      assert.equal(plain.status, 200, plain.body);
      const plainNode = plain.json.tree.find(
        (n) => n.documentId === product.id,
      );
      for (const key of ["attributes", "gallery", "defaults"])
        assert.equal(key in plainNode, false, key);
      const withFacts = await getHttp(
        erin,
        `${PRODUCTS}?include=attributes,gallery,defaults`,
      );
      assert.equal(withFacts.status, 200, withFacts.body);
      validateManagedModel("ProductTree", withFacts.json);
      const node = withFacts.json.tree.find((n) => n.documentId === product.id);
      assert.deepEqual(node.attributes, { lifecycle: "ga", tier: 5 });
      assert.deepEqual(node.gallery, []);
      assert.deepEqual(node.defaults, {
        icon: null,
        illustration: null,
        documentation: null,
        presentation: null,
      });
      for (const query of ["include=people", "include=gallery,gallery"])
        assertError(
          await getHttp(erin, `${PRODUCTS}?${query}`),
          400,
          "invalid-request",
        );

      // The catalog binding: an unknown entry is ref-missing at /catalog,
      // Lucide or a malformed reference is refused at /catalog; nothing is
      // written by any of them.
      const beforeCatalog = await footprint(product.id);
      for (const [catalog, said] of [
        ["catalog/aws/no-such-entry", "No Public catalog entry"],
        ["catalog/lucide/database", "never binds a catalog/lucide/ entry"],
        ["catalog/aws", "is catalog/<pack>/<entry>"],
        ["catalog/AWS/athena", "is catalog/<pack>/<entry>"],
      ]) {
        const refused = await put(product.id, "catalog", { catalog });
        assertError(refused, 422, "validation-failed");
        assert.ok(
          refused.json.error.includes("/catalog: ") &&
            refused.json.error.includes(said),
          refused.json.error,
        );
      }
      assert.deepEqual(await footprint(product.id), beforeCatalog);
      const bound = await put(product.id, "catalog", {
        catalog: "catalog/aws/athena",
      });
      assert.equal(bound.status, 200, bound.body);
      validateManagedModel("ProductResolved", bound.json);
      assert.equal(bound.json.product.catalog.reference, "catalog/aws/athena");
      assert.match(
        await headText(product.id),
        /\ncatalog: catalog\/aws\/athena\n/,
      );
      const boundOnce = await footprint(product.id);
      const repeat = await put(product.id, "catalog", {
        catalog: "catalog/aws/athena",
      });
      assert.equal(repeat.status, 200, repeat.body);
      assert.deepEqual(await footprint(product.id), boundOnce);
      const catalogDry = await put(product.id, "catalog", {
        catalog: null,
        dryRun: true,
      });
      assert.equal(catalogDry.status, 200, catalogDry.body);
      assert.equal(catalogDry.json.product.catalog, null);
      assert.deepEqual(await footprint(product.id), boundOnce);

      // Another Public product may not bind the same entry.
      const other = await made(erin, {
        parentFolderId: pub["public-products"],
        name: "Other Facts",
        slug: "dg314-other-facts",
      });
      const taken = await put(other.id, "catalog", {
        catalog: "catalog/aws/athena",
      });
      assertError(taken, 409, "conflict");
      assert.match(taken.json.error, /Facts Product/);

      // A reader may not set either (403), and the file stays.
      const shared = await plainFolder(
        erin,
        (await personal(erin))["personal-documents"],
        "Bob reads these facts",
      );
      await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: shared.id,
            tenantId,
            principalType: "user",
            objectId: bob.actor.objectId,
            role: "reader",
          }),
        { policyMutation: true },
      );
      const readOnly = await made(erin, {
        parentFolderId: shared.id,
        name: "Read Only Facts",
        slug: "dg314-read-only-facts",
      });
      await publish(erin, readOnly.id);
      const readOnlyBefore = await footprint(readOnly.id);
      assertError(
        await put(readOnly.id, "attributes", { attributes: { a: 1 } }, bob),
        403,
        "forbidden",
      );
      assertError(
        await put(
          readOnly.id,
          "catalog",
          { catalog: "catalog/aws/redshift" },
          bob,
        ),
        403,
        "forbidden",
      );
      assert.deepEqual(await footprint(readOnly.id), readOnlyBefore);

      // MCP: the tools over the same services store an mcp revision, and a
      // refusal carries the path; null unbinds.
      const tools = new Map(
        createManagedTools({ products, appOrigin: ORIGIN }).map((tool) => [
          tool.name,
          tool,
        ]),
      );
      const run = async (name, args, state = {}) =>
        tools.get(name).run({
          actor: erin.actor,
          args,
          requestId: randomUUID(),
          state,
        });
      const viaMcp = await run("product_attributes_set", {
        documentId: product.id,
        etag: await documentEtag(product.id),
        attributes: { channel: "mcp" },
        merge: true,
      });
      assert.equal(viaMcp.etag, await documentEtag(product.id));
      assert.equal(viaMcp.product.attributes.channel, "mcp");
      assert.equal(
        (
          await db.query(
            "SELECT r.revision_kind FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
            [product.id],
          )
        ).rows[0].revision_kind,
        "mcp",
      );
      const state = {};
      const mcpRefused = await run(
        "product_attributes_set",
        {
          documentId: product.id,
          etag: await documentEtag(product.id),
          attributes: { channel: ["ok", { nested: 1 }] },
          merge: true,
        },
        state,
      ).catch((error) => error);
      assert.equal(mcpRefused.code, "invalid-content");
      const mapped = tools.get("product_attributes_set").mapError(mcpRefused);
      assert.equal(mapped.code, "validation-failed");
      assert.deepEqual(tools.get("product_attributes_set").errorExtra(state), {
        path: "/attributes/channel/1",
        diagnostics: [
          {
            code: "wrong-field-type",
            severity: "error",
            path: "/attributes/channel/1",
            message:
              "A value is text, a number, true or false, or a list of them.",
          },
        ],
      });
      const unbound = await run("product_catalog_set", {
        documentId: product.id,
        etag: await documentEtag(product.id),
        catalog: null,
      });
      assert.equal(unbound.product.catalog, null);
      assert.doesNotMatch(await headText(product.id), /\ncatalog:/);
      const missingState = {};
      const missing = await run(
        "product_catalog_set",
        {
          documentId: product.id,
          etag: await documentEtag(product.id),
          catalog: "catalog/aws/no-such-entry",
        },
        missingState,
      ).catch((error) => error);
      assert.equal(missing.code, "invalid-content");
      assert.equal(
        tools.get("product_catalog_set").errorExtra(missingState).diagnostics[0]
          .code,
        "ref-missing",
      );
    },
  );

  await t.test(
    "DG-313/DG-314 acceptance: through MCP an AI client sets a product's facts, binds its catalog entry, uploads two pictures, sets the gallery and reads it all back; a stale etag, a bad value and a repeat are answered as the contract says",
    async () => {
      // A valid 1x1 PNG.
      const PIXEL_PNG_BASE64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      // The real tool protocol over the composed services, as /mcp serves it.
      const protocol = createMcpProtocol({
        tools: createManagedTools({
          products,
          images: composed.dependencies.imageAssets,
          appOrigin: ORIGIN,
        }),
      });
      let rpcId = 1;
      const call = async (name, args) => {
        const response = await protocol.request(
          {
            jsonrpc: "2.0",
            id: rpcId++,
            method: "tools/call",
            params: { name, arguments: args },
          },
          {
            actor: erin.actor,
            bodyBytes: 1024,
            requestId: randomUUID(),
            logger: { info() {}, error() {} },
          },
        );
        const result = response.result;
        assert.ok(result, JSON.stringify(response));
        return {
          ok: result.isError !== true,
          value: JSON.parse(result.content[0].text),
        };
      };
      const ok = async (name, args) => {
        const result = await call(name, args);
        assert.equal(
          result.ok,
          true,
          `${name}: ${JSON.stringify(result.value)}`,
        );
        return result.value;
      };
      const refused = async (name, args, code) => {
        const result = await call(name, args);
        assert.equal(result.ok, false, `${name} should be refused`);
        assert.equal(result.value.code, code, JSON.stringify(result.value));
        return result.value;
      };

      // Every tool is in authoring_capabilities with the contract version.
      const capabilities = await ok("authoring_capabilities", {});
      for (const name of [
        "product_attributes_set",
        "product_catalog_set",
        "image_create",
        "product_gallery_set",
        "product_get",
        "product_list",
      ])
        assert.ok(
          capabilities.operations.some(
            (operation) =>
              operation.name === name &&
              /^\d+\.\d+\.\d+$/.test(operation.version),
          ),
          name,
        );

      const created = await ok("product_create", {
        parentFolderId: pub["public-products"],
        name: "Acceptance Product",
        slug: "dg313-acceptance",
      });
      const documentId = created.document.id;
      const folderId = created.folder.id;
      const firstEtag = (await ok("product_get", { documentId })).etag;
      let etag = firstEtag;

      // Facts.
      const facts = {
        lifecycle: "ga",
        tier: 2,
        managed: true,
        regions: ["eu", "us"],
      };
      const withFacts = await ok("product_attributes_set", {
        documentId,
        etag,
        attributes: facts,
      });
      assert.deepEqual(withFacts.product.attributes, facts);
      etag = withFacts.etag;

      // The same input again changes nothing: same etag, no new revision.
      const revisions = async () =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
            [documentId],
          )
        ).rows[0].n;
      const settled = await revisions();
      const repeat = await ok("product_attributes_set", {
        documentId,
        etag,
        attributes: facts,
      });
      assert.equal(repeat.etag, etag);
      assert.equal(await revisions(), settled);

      // A stale etag is precondition-failed; a bad value is
      // validation-failed with its path. Neither writes.
      await refused(
        "product_attributes_set",
        {
          documentId,
          etag: firstEtag,
          attributes: { tier: 3 },
          merge: true,
        },
        "precondition-failed",
      );
      const bad = await refused(
        "product_attributes_set",
        {
          documentId,
          etag,
          attributes: { regions: ["eu", { a: 1 }] },
          merge: true,
        },
        "validation-failed",
      );
      assert.equal(bad.path, "/attributes/regions/1");
      assert.equal(await revisions(), settled);

      // The catalog entry.
      const bound = await ok("product_catalog_set", {
        documentId,
        etag,
        catalog: "catalog/aws/redshift",
      });
      assert.equal(bound.product.catalog.reference, "catalog/aws/redshift");
      etag = bound.etag;
      const boundAgain = await ok("product_catalog_set", {
        documentId,
        etag,
        catalog: "catalog/aws/redshift",
      });
      assert.equal(boundAgain.etag, etag);

      // Two pictures into the product's own folder, one from data with a
      // credit; the same idempotency key answers the same picture.
      const upload = (title, extra = {}) => ({
        folderId,
        title,
        alt: `${title} picture`,
        data: PIXEL_PNG_BASE64,
        mediaType: "image/png",
        ...extra,
      });
      const key = randomUUID();
      const first = await ok(
        "image_create",
        upload("Front", {
          credit: "Photo by Ada Example",
          idempotencyKey: key,
        }),
      );
      const replay = await ok(
        "image_create",
        upload("Front", {
          credit: "Photo by Ada Example",
          idempotencyKey: key,
        }),
      );
      assert.equal(replay.documentId, first.documentId);
      const second = await ok("image_create", upload("Back"));
      assert.notEqual(second.documentId, first.documentId);

      // The gallery.
      const gallery = await ok("product_gallery_set", {
        documentId,
        etag,
        documentIds: [first.documentId, second.documentId],
      });
      etag = gallery.etag;

      // GitHub #25: every one of these saves is an administrator's save in
      // Public, so it is published (owner decision 2026-11-04), and the
      // pictures the gallery pins are published along with it: a reader
      // sees the product as its owner last saved it, pictures included.
      const publishedHead = async (id) =>
        (
          await db.query(
            "SELECT p.revision_id = d.head_revision_id AS published FROM documents d LEFT JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
            [id],
          )
        ).rows[0].published === true;
      assert.deepEqual(publishFailures, []);
      for (const id of [documentId, first.documentId, second.documentId])
        assert.equal(await publishedHead(id), true, id);

      // Everything reads back with product_get.
      const read = await ok("product_get", { documentId });
      assert.equal(read.etag, etag);
      assert.deepEqual(read.product.attributes, facts);
      assert.equal(read.product.catalog.reference, "catalog/aws/redshift");
      assert.deepEqual(
        read.product.gallery.map((picture) => [
          picture.documentId,
          picture.alt,
          picture.credit,
        ]),
        [
          [first.documentId, "Front picture", "Photo by Ada Example"],
          [second.documentId, "Back picture", null],
        ],
      );
      // The bulk read carries the same facts and gallery.
      const listed = await ok("product_list", {
        include: ["attributes", "gallery"],
      });
      const node = JSON.stringify(listed);
      assert.ok(node.includes(documentId), node.slice(0, 400));
      assert.ok(node.includes(first.documentId));
    },
  );

  await t.test(
    "GitHub #16: a subfolder in the Trash does not keep a product file from moving out of its folder",
    async () => {
      const product = await made(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "Binned holder",
        slug: "binned-holder",
      });
      const binned = await plainFolder(alice, product.folderId, "Binned");
      const elsewhere = await plainFolder(
        alice,
        alicePersonal["personal-documents"],
        "Elsewhere for the binned",
      );
      // A live subfolder keeps it in place.
      await rejectsWith(moveTo(alice, "document", product.id, elsewhere.id), [
        "product-file-move",
      ]);
      await folders.deleteFolder({
        actor: alice.actor,
        folderId: binned.id,
        ifMatch: aggregateEtag({
          tenantId,
          kind: "folder",
          id: binned.id,
          version: (
            await db.query(
              "SELECT version::text AS version FROM folders WHERE id=$1",
              [binned.id],
            )
          ).rows[0].version,
        }),
        requestId: randomUUID(),
      });
      await moveTo(alice, "document", product.id, elsewhere.id);
      assert.equal((await row(product.id)).folder_id, elsewhere.id);
    },
  );

  await t.test(
    "DG-337: folder tags with project and product profiles in one read deep-equal the separate reads",
    async () => {
      const parentFolderId = alicePersonal["personal-documents"];
      const product = await made(alice, {
        parentFolderId,
        name: "Merged profiles",
        slug: "dg337-merged-profiles",
      });
      const created = await postJson(alice, "/api/v1/projects", {
        parentFolderId,
        name: "Merged project",
        slug: "dg337-merged-project",
        type: "demo",
      });
      assert.equal(created.status, 201, created.body);
      const projectFolder = created.json.folder.id;
      const tagged = await plainFolder(alice, parentFolderId, "Tagged");
      await store.transaction(async (tx) => {
        await tx.tags.replaceFolder(tagged.id, ["Zeta", "alpha", "Mid"]);
        await tx.tags.replaceFolder(product.folderId, ["Product tag"]);
        await tx.tags.replaceFolder(projectFolder, ["b", "a"]);
      });
      const ids = [tagged.id, product.folderId, projectFolder, randomUUID()];
      const merged = await store.read((tx) =>
        tx.projects.profilesAndFolderTags(ids),
      );
      // The two reads it replaced: both profile kinds, and the tags.
      const separate = await store.read(async (tx) => ({
        ...(await tx.projects.profilesByKind(ids)),
        tags: await tx.tags.folderTags(ids),
      }));
      assert.deepEqual(merged, separate);
      assert.deepEqual(
        merged.project.map((f) => f.folderId),
        [projectFolder],
      );
      assert.deepEqual(
        merged.product.map((f) => f.documentId),
        [product.id],
      );
      assert.deepEqual(merged.tags[tagged.id], ["Zeta", "alpha", "Mid"]);
      assert.deepEqual(merged.tags[projectFolder], ["b", "a"]);
    },
  );
});
