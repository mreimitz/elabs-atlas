/**
 * DG-313: MCP `image_create` on PostgreSQL through the real composition. A
 * person adds a picture as base64 data into their product's own folder: an
 * Image asset with the descriptor's fields, its image object and bytes, and
 * the `document.create` and `image.add` audit rows. The same idempotency key
 * answers the same picture again and writes nothing; the same key with
 * another body is conflict. A Reader of a folder is refused with nothing
 * stored. A picture from an address goes through the composition's
 * `createImageFetch` seam (the guarded download itself is unit-tested in
 * managed-image-fetch.test.mjs); a refused download stores nothing. Two
 * created pictures become the product's gallery through product_gallery_set.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { ImageFetchError } from "../../server/managed/image-fetch.mjs";
import { ENVELOPE_BYTES } from "../../server/managed/mcp/tools.mjs";
import {
  IMAGE_CREATE_BODY_BYTES,
  IMAGE_DATA_MAX_CHARS,
} from "../../server/managed/mcp/image-tools.mjs";
import {
  MCP_PATH,
  flowAdapter,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 17).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const apiKeySecret = () => `atlas_${randomBytes(48).toString("base64url")}`;
const sha = (value) => createHash("sha256").update(value).digest("hex");

/** A valid 1x1 PNG. */
const PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PIXEL_BYTES = Buffer.from(PIXEL_PNG, "base64");
const PIXEL_HASH = `sha256:${sha(PIXEL_BYTES)}`;

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/** `/mcp` as managed-mcp.test.mjs serves it. */
async function serveMcp(t, dependencies) {
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    if ((req.url ?? "").split("?")[0] !== MCP_PATH) {
      res.writeHead(404);
      return res.end();
    }
    const length = req.headers["content-length"];
    if (
      req.headers["transfer-encoding"] ||
      (length !== undefined && Number(length) > 0)
    )
      res.setHeader("Connection", "close");
    const route = mcpRoutes.find((entry) => entry.method === req.method);
    await (route?.handler ?? mcpMethodNotAllowed)({
      req,
      res,
      requestId,
      dependencies,
      logger: () => {},
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

test("MCP image_create on PostgreSQL: data, address, replay, refusal and gallery", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_mcp_image_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-mcp-image-engine-"),
  );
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

  const now = Date.now();
  const bySecret = new Map();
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
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    const secret = apiKeySecret();
    bySecret.set(secret, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, secret };
  }
  const owner = await employee("Olga Owner"),
    reader = await employee("Rita Reader");

  const team = await store.transaction(
    async (tx) => {
      const created = await tx.folders.create({
        audit: {
          actorId: owner.actor.id,
          action: "mcp-image.fixture",
          requestId: randomUUID(),
        },
        name: "Team",
        ownerIds: [owner.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [reader, "reader"],
      ])
        await tx.grants.add({
          folderId: created.id,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role,
        });
      return created;
    },
    { policyMutation: true },
  );

  // The guarded download is replaced through the composition's seam; each
  // call is recorded and answers with `fetchAnswer`.
  const fetchCalls = [];
  let fetchAnswer = async () => ({
    bytes: PIXEL_BYTES,
    contentType: "image/png",
    url: "https://pictures.example.com/final.png",
  });
  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      loadEngine: () => engine,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
      createImageFetch: () => ({
        fetchImage: async (args) => {
          fetchCalls.push(args);
          return fetchAnswer(args);
        },
      }),
    },
  });
  t.after(() => composed.close());
  const mcp = mcpAdapter({
    ...composed.dependencies,
    flow: flowAdapter({ loadEngine: () => engine }),
    // DG-313: as composition.mjs passes it to /mcp.
    images: composed.dependencies.imageAssets,
    allowedOrigins: [ORIGIN],
    appOrigin: ORIGIN,
    rateLimit: {
      capacity: 10000,
      refillPerMinute: 100000,
      personCapacity: 10000,
      personRefillPerMinute: 100000,
    },
    authenticateBearer: async (key) => {
      const actor = bySecret.get(key);
      if (!actor) throw new IdentityError("authentication-required");
      return actor;
    },
  });
  const port = await serveMcp(t, { mcp });

  let id = 1;
  const rpc = (who, method, params, headers = {}) => {
    const text = JSON.stringify({ jsonrpc: "2.0", id: id++, method, params });
    return call(port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${who.secret}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...headers,
      },
      body: text,
    });
  };
  const tool = async (who, toolName, args = {}) => {
    const response = await rpc(who, "tools/call", {
      name: toolName,
      arguments: args,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    assert.ok(result, response.body);
    return {
      ok: result.isError !== true,
      text: result.content[0].text,
      value: JSON.parse(result.content[0].text),
    };
  };
  const ok = async (who, toolName, args) => {
    const result = await tool(who, toolName, args);
    assert.equal(result.ok, true, `${toolName}: ${result.text}`);
    return result.value;
  };
  const refused = async (who, toolName, args, code) => {
    const result = await tool(who, toolName, args);
    assert.equal(result.ok, false, `${toolName} should fail`);
    assert.equal(result.value.code, code, result.text);
    return result.value;
  };
  /** What a refused call must leave unchanged. */
  const counts = async () => {
    const { rows } = await db.query(
      `SELECT
         (SELECT count(*)::int FROM asset_objects) AS objects,
         (SELECT count(*)::int FROM asset_bytes) AS bytes,
         (SELECT count(*)::int FROM idempotency_results) AS keys,
         (SELECT count(*)::int FROM documents WHERE kind='image') AS images,
         (SELECT count(*)::int FROM audit WHERE action='image.add') AS adds,
         (SELECT count(*)::int FROM audit WHERE action='document.create') AS creates`,
    );
    return rows[0];
  };
  const headSource = async (documentId) =>
    (
      await db.query(
        "SELECT convert_from(r.source_bytes, 'UTF8') AS source FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [documentId],
      )
    ).rows[0]?.source;

  // The composition offers the tool with its input schema.
  // DG-334: the documents group is listed on request.
  const listed = (
    await rpc(owner, "tools/list", undefined, {
      "Atlas-Tool-Groups": "documents",
    })
  ).json.result.tools.find((entry) => entry.name === "image_create");
  assert.ok(listed, "image_create is listed");
  assert.deepEqual(listed.inputSchema.required, ["folderId", "title"]);

  // The owner's product, in their own Personal area.
  const personal = await ok(owner, "personal_get", {});
  const product = await ok(owner, "product_create", {
    parentFolderId: personal.root.id,
    name: "Pictures Demo",
    slug: "pictures-demo",
  });
  const productFolderId = product.folder.id;

  let first;
  const firstKey = randomUUID();
  const firstArgs = {
    folderId: productFolderId,
    title: "Logo",
    alt: "The demo logo",
    caption: "Our logo",
    credit: "Design team",
    sourceUrl: "https://design.example.com/logo",
    data: PIXEL_PNG,
    mediaType: "image/png",
    idempotencyKey: firstKey,
  };

  await t.test(
    "data: an Image asset with its descriptor, object, bytes and audit",
    async () => {
      const before = await counts();
      first = await ok(owner, "image_create", firstArgs);
      assert.equal(first.kind, "image");
      assert.equal(first.folderId, productFolderId);
      assert.equal(first.title, "Logo");
      assert.equal(first.idempotencyKey, firstKey);
      assert.equal(first.ref, `ws/${first.documentId}`);
      assert.equal(
        first.markdown,
        `![The demo logo](ws/${first.documentId})`,
        first.markdown,
      );
      assert.equal(typeof first.etag, "string");
      assert.deepEqual(await counts(), {
        objects: before.objects + 1,
        bytes: before.bytes + 1,
        keys: before.keys + 1,
        images: before.images + 1,
        adds: before.adds + 1,
        creates: before.creates + 1,
      });

      // The descriptor: the object's hash and the four text fields; the
      // source address is not in it.
      const source = await headSource(first.documentId);
      assert.match(source, new RegExp(`asset: "${PIXEL_HASH}"`));
      for (const text of [
        'title: "Logo"',
        'alt: "The demo logo"',
        'caption: "Our logo"',
        'credit: "Design team"',
      ])
        assert.ok(source.includes(text), `${text} in ${source}`);
      assert.doesNotMatch(source, /design\.example\.com/);

      // The stored object and its bytes.
      const object = (
        await db.query(
          "SELECT content_hash, byte_length, content_type, status FROM asset_objects WHERE content_hash=$1",
          [PIXEL_HASH],
        )
      ).rows;
      assert.equal(object.length, 1);
      assert.deepEqual(object[0], {
        content_hash: PIXEL_HASH,
        byte_length: String(PIXEL_BYTES.length),
        content_type: "image/png",
        status: "validated",
      });

      // The audit: one image.add on the new document, by the owner.
      const audit = (
        await db.query(
          "SELECT actor_id, details FROM audit WHERE action='image.add' AND resource_id=$1",
          [first.documentId],
        )
      ).rows;
      assert.equal(audit.length, 1);
      assert.equal(audit[0].actor_id, owner.actor.id);
      assert.equal(audit[0].details.source, "data");
      assert.equal(audit[0].details.folderId, productFolderId);
      assert.equal(
        audit[0].details.sourceUrl,
        "https://design.example.com/logo",
      );
      assert.equal(audit[0].details.contentHash, PIXEL_HASH);
      assert.equal(audit[0].details.contentType, "image/png");

      // document_read answers the Image asset's head as for any picture.
      const read = await ok(owner, "document_read", {
        documentId: first.documentId,
      });
      assert.equal(read.document.id, first.documentId);
      assert.equal(read.document.kind, "image");
      assert.equal(read.document.title, "Logo");
    },
  );

  await t.test(
    "the same key and arguments answer the same picture and write nothing",
    async () => {
      const before = await counts();
      const again = await ok(owner, "image_create", firstArgs);
      assert.equal(again.documentId, first.documentId);
      assert.equal(again.idempotencyKey, firstKey);
      assert.deepEqual(await counts(), before);
      // Another body with the same key is a conflict, also writing nothing.
      await refused(
        owner,
        "image_create",
        { ...firstArgs, title: "Another logo" },
        "conflict",
      );
      assert.deepEqual(await counts(), before);
    },
  );

  await t.test(
    "a Reader of the folder is refused before anything is stored or fetched",
    async () => {
      const before = await counts();
      const fetched = fetchCalls.length;
      const dataRefusal = await tool(reader, "image_create", {
        folderId: team.id,
        title: "Not mine",
        data: PIXEL_PNG,
        mediaType: "image/png",
      });
      assert.equal(dataRefusal.ok, false, dataRefusal.text);
      const urlRefusal = await tool(reader, "image_create", {
        folderId: team.id,
        title: "Not mine either",
        url: "https://pictures.example.com/a.png",
      });
      assert.equal(urlRefusal.ok, false, urlRefusal.text);
      assert.equal(urlRefusal.value.code, dataRefusal.value.code);
      assert.ok(
        ["forbidden", "not-found"].includes(dataRefusal.value.code),
        dataRefusal.text,
      );
      assert.equal(fetchCalls.length, fetched);
      assert.deepEqual(await counts(), before);
    },
  );

  // DG-313 milestone 2: the bytes route's refusals each write nothing.
  await t.test(
    "data: a declared type that is not the bytes' type is refused and writes nothing",
    async () => {
      const before = await counts();
      // A PNG declared as JPEG, and text declared as PNG.
      for (const args of [
        { data: PIXEL_PNG, mediaType: "image/jpeg" },
        {
          data: Buffer.from("not a picture").toString("base64"),
          mediaType: "image/png",
        },
      ]) {
        const refusal = await refused(
          owner,
          "image_create",
          { folderId: productFolderId, title: "Mislabelled", ...args },
          "validation-failed",
        );
        assert.equal(typeof refusal.hint, "string", JSON.stringify(refusal));
      }
      assert.deepEqual(await counts(), before);
    },
  );

  await t.test(
    "data: an oversized picture and an oversized request body are refused and write nothing",
    async () => {
      const before = await counts();
      // Past the decoded cap but inside the body cap: the argument check.
      await refused(
        owner,
        "image_create",
        {
          folderId: productFolderId,
          title: "Too big",
          data: "A".repeat(IMAGE_DATA_MAX_CHARS + 4),
          mediaType: "image/png",
        },
        "invalid-request",
      );
      // One byte past the tool's request body cap (still under the
      // transport's): refused before the arguments are read.
      const limit = IMAGE_CREATE_BODY_BYTES + ENVELOPE_BYTES;
      const message = (junk) =>
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "image_create",
            arguments: {
              folderId: productFolderId,
              title: "Far too big",
              data: "A",
              mediaType: "image/png",
              junk,
            },
          },
        });
      const text = message(
        "x".repeat(limit + 1 - Buffer.byteLength(message(""))),
      );
      assert.equal(Buffer.byteLength(text), limit + 1);
      const response = await call(port, MCP_PATH, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${owner.secret}`,
          "Content-Type": "application/json",
          "Content-Length": limit + 1,
        },
        body: text,
      });
      assert.equal(response.status, 200, response.body.slice(0, 400));
      const result = response.json.result;
      assert.equal(result.isError, true, response.body.slice(0, 400));
      const value = JSON.parse(result.content[0].text);
      assert.equal(value.code, "request-too-large", result.content[0].text);
      assert.equal(value.limitBytes, limit, result.content[0].text);
      assert.deepEqual(await counts(), before);
    },
  );

  let second;
  await t.test(
    "url: the download's bytes become a picture; a refused download stores nothing",
    async () => {
      const before = await counts();
      second = await ok(owner, "image_create", {
        folderId: productFolderId,
        title: "Screenshot",
        url: "https://pictures.example.com/start.png",
      });
      assert.equal(second.kind, "image");
      assert.equal(
        fetchCalls.at(-1).url,
        "https://pictures.example.com/start.png",
      );
      assert.equal(fetchCalls.at(-1).actor.id, owner.actor.id);
      assert.deepEqual(await counts(), {
        objects: before.objects + 1,
        bytes: before.bytes + 1,
        keys: before.keys + 1,
        images: before.images + 1,
        adds: before.adds + 1,
        creates: before.creates + 1,
      });
      const audit = (
        await db.query(
          "SELECT details FROM audit WHERE action='image.add' AND resource_id=$1",
          [second.documentId],
        )
      ).rows;
      assert.equal(audit[0].details.source, "url");
      assert.equal(
        audit[0].details.url,
        "https://pictures.example.com/start.png",
      );
      assert.equal(
        audit[0].details.fetchedUrl,
        "https://pictures.example.com/final.png",
      );

      const after = await counts();
      fetchAnswer = async () => {
        throw new ImageFetchError("not-image");
      };
      const notImage = await refused(
        owner,
        "image_create",
        {
          folderId: productFolderId,
          title: "A page",
          url: "https://pictures.example.com/page.html",
        },
        "validation-failed",
      );
      assert.equal(typeof notImage.hint, "string");
      assert.match(notImage.idempotencyKey, /^[0-9a-f-]{36}$/);
      // Bytes that are not the declared type fail the upload check.
      fetchAnswer = async () => ({
        bytes: Buffer.from("not a picture"),
        contentType: "image/png",
        url: "https://pictures.example.com/fake.png",
      });
      await refused(
        owner,
        "image_create",
        {
          folderId: productFolderId,
          title: "Fake",
          url: "https://pictures.example.com/fake.png",
        },
        "validation-failed",
      );
      assert.deepEqual(await counts(), after);
    },
  );

  await t.test("the two pictures become the product's gallery", async () => {
    const before = await ok(owner, "product_get", {
      documentId: product.document.id,
    });
    const set = await ok(owner, "product_gallery_set", {
      documentId: product.document.id,
      etag: before.etag,
      documentIds: [first.documentId, second.documentId],
    });
    const gallery = JSON.stringify(set);
    assert.ok(gallery.includes(first.documentId), gallery);
    assert.ok(gallery.includes(second.documentId), gallery);
    const read = await ok(owner, "product_get", {
      documentId: product.document.id,
    });
    const text = JSON.stringify(read);
    assert.ok(text.includes(first.documentId), text);
    assert.ok(text.includes(second.documentId), text);
    assert.deepEqual(read.diagnostics ?? [], []);
  });

  // DG-313 milestone 4: the returned markdown shows the picture in a Markdown
  // document, written with document_write as the description says.
  await t.test(
    "the picture's markdown goes into a Markdown document with document_write",
    async () => {
      const start = "# Pictures {#pictures}\n\nOur logo:\n";
      const made = await ok(owner, "document_create", {
        folderId: team.id,
        title: "Picture notes",
        from: { kind: "text", text: start },
      });
      const documentId = made.document.id;
      const read = await ok(owner, "document_read", { documentId });
      const text = `${start}\n${first.markdown}\n`;
      const written = await ok(owner, "document_write", {
        documentId,
        etag: read.etag,
        expectedRevisionId: read.document.headRevisionId,
        text,
        summary: "Add the logo",
      });
      assert.deepEqual(
        (written.diagnostics ?? []).filter((d) => d.severity === "error"),
        [],
        JSON.stringify(written),
      );
      const source = await headSource(documentId);
      assert.ok(
        source.includes(`![The demo logo](ws/${first.documentId})`),
        source,
      );
      // The document reads back with the picture as one of its references.
      const after = await ok(owner, "document_read", { documentId });
      assert.ok(
        JSON.stringify(after).includes(first.documentId),
        JSON.stringify(after).slice(0, 2000),
      );
    },
  );
});
