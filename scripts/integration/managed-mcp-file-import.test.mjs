/**
 * DG-388 milestone 5 (DG-453's design, owner decision 2026-11-24): MCP `file_import` and
 * `file_import_status` on PostgreSQL through the real composition and a fake convert service
 * (protocol v1 on 127.0.0.1). A file sent as base64 data starts a job that answers at once and
 * ends done: the private draft, its revision, the import report, the kept source file and the
 * `document.create` audit are the web import's, and the job row holds no file bytes. The same
 * idempotency key answers the same job again; the same key with another file is conflict.
 * Another person reading the job, and an unknown id, are the same not-found. Refusals before any
 * job exists write nothing: a type Atlas does not import (415), a Reader's folder (403), a
 * folder the person cannot see (404) and a deployment without a convert service (503
 * convert-unavailable, not retryable). A file by address goes through the composition's
 * `createFileFetch` seam (the guarded download is unit-tested in managed-image-fetch.test.mjs):
 * while it hangs the job is running, a fourth running job of the person is 429, and a job whose
 * lease ended is answered failed `interrupted` and stays so when its process finishes late. A
 * failed download is the job's public error.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import {
  ImageFetchError,
  createImageFetch,
} from "../../server/managed/image-fetch.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { startFakeConvertService } from "../tests/helpers/fake-convert-service.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 23).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const apiKeySecret = () => `atlas_${randomBytes(48).toString("base64url")}`;
const sha = (value) => createHash("sha256").update(value).digest("hex");
const CONVERT_TOKEN = `convert-${"m".repeat(40)}`;

/** A PDF as far as the protocol checks, with a marker no job row may hold. */
const SOURCE_MARKER = `source-${randomUUID()}`;
const PDF = Buffer.from(`%PDF-1.7\n% ${SOURCE_MARKER}\n%%EOF\n`);
const PDF_BASE64 = PDF.toString("base64");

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

test("MCP file_import and file_import_status on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_mcp_file_import_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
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
    reader = await employee("Rita Reader"),
    stranger = await employee("Sam Stranger");

  const reports = await store.transaction(
    async (tx) => {
      const created = await tx.folders.create({
        audit: {
          actorId: owner.actor.id,
          action: "mcp-file-import.fixture",
          requestId: randomUUID(),
        },
        name: "Reports",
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

  // The download of a url is replaced through the composition's seam: each call is recorded
  // and answers with `fetchAnswer`. The address check is the real downloader's.
  const realFetch = createImageFetch();
  const fetchCalls = [];
  let fetchAnswer = async () => ({
    bytes: PDF,
    contentType: "application/pdf",
    url: "https://files.example.com/q3.pdf",
  });
  const convert = await startFakeConvertService({ token: CONVERT_TOKEN });
  t.after(() => convert.close());
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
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
  async function compose(convertService) {
    const composed = composeManagedServices({
      services: {
        store: null,
        identity: configInput,
        cursorKeys,
        ...(convertService ? { convertService } : {}),
      },
      seams: {
        store,
        oidcConfigurationFactory: async () => {
          throw new Error("no provider in this suite");
        },
        directory,
        createContentServices: (config) =>
          createContentServices({ ...config, ...compatibility }),
        createReviewServices: (config) =>
          createReviewServices({ ...config, ...compatibility }),
        createFileFetch: (options) => {
          // The composition builds the file downloader with the import's types.
          assert.ok(options.contentTypes.includes("application/pdf"));
          assert.ok(options.contentTypes.includes("application/octet-stream"));
          assert.equal(options.limits.maxBytes, 16 * 1024 * 1024);
          return {
            checkAddress: realFetch.checkAddress,
            fetchImage: async (args) => {
              fetchCalls.push(args);
              return fetchAnswer(args);
            },
          };
        },
      },
    });
    t.after(() => composed.close());
    // As composition.mjs passes it to /mcp.
    assert.equal(typeof composed.dependencies.fileImports.start, "function");
    const mcp = mcpAdapter({
      ...composed.dependencies,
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
    return {
      port: await serveMcp(t, { mcp }),
      fileImports: composed.dependencies.fileImports,
    };
  }
  const served = await compose({ url: convert.url, token: CONVERT_TOKEN });
  const bare = await compose(undefined);

  let id = 1;
  const rpc = (at, who, method, params, headers = {}) => {
    const text = JSON.stringify({ jsonrpc: "2.0", id: id++, method, params });
    return call(at.port, MCP_PATH, {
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
  const tool = async (who, toolName, args = {}, at = served) => {
    const response = await rpc(at, who, "tools/call", {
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
  const ok = async (who, toolName, args, at) => {
    const result = await tool(who, toolName, args, at);
    assert.equal(result.ok, true, `${toolName}: ${result.text}`);
    return result.value;
  };
  const refused = async (who, toolName, args, code, at) => {
    const result = await tool(who, toolName, args, at);
    assert.equal(result.ok, false, `${toolName} should fail: ${result.text}`);
    assert.equal(result.value.code, code, result.text);
    return result.value;
  };
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM file_import_jobs) AS jobs,(SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM document_import_sources) AS sources,(SELECT count(*)::int FROM audit WHERE action='document.create') AS creates",
      )
    ).rows[0];
  /** Asks for the job until it is no longer running (the job runs in this process). */
  const settled = async (who, jobId) => {
    await served.fileImports.idle();
    return ok(who, "file_import_status", { jobId });
  };

  // Listed with the documents group, with its input schema.
  const listed = (
    await rpc(served, owner, "tools/list", undefined, {
      "Atlas-Tool-Groups": "documents",
    })
  ).json.result.tools.filter((entry) => entry.name.startsWith("file_import"));
  assert.deepEqual(
    listed.map((entry) => entry.name),
    ["file_import", "file_import_status"],
  );
  assert.deepEqual(listed[0].inputSchema.required, ["folderId"]);

  const args = {
    folderId: reports.id,
    fileName: "Q3 review.pdf",
    data: PDF_BASE64,
  };
  let firstKey, done;

  await t.test("refusals before any job exist write nothing", async () => {
    const before = await counts();
    await refused(
      owner,
      "file_import",
      { ...args, fileName: "notes.txt" },
      "unsupported-media-type",
    );
    await refused(reader, "file_import", args, "forbidden");
    await refused(stranger, "file_import", args, "not-found");
    await refused(
      owner,
      "file_import",
      { ...args, folderId: randomUUID() },
      "not-found",
    );
    await refused(
      owner,
      "file_import",
      { ...args, url: "https://files.example.com/q3.pdf" },
      "invalid-request",
    );
    // A private address is refused by its text, before any job or download.
    const local = await refused(
      owner,
      "file_import",
      { folderId: reports.id, url: "https://127.0.0.1/q3.pdf" },
      "invalid-request",
    );
    assert.equal(typeof local.idempotencyKey, "string");
    // A deployment without a convert service: the availability read's answer.
    const unavailable = await refused(
      owner,
      "file_import",
      args,
      "convert-unavailable",
      bare,
    );
    assert.equal(unavailable.retryable ?? false, false);
    assert.deepEqual(await counts(), before);
    assert.equal(fetchCalls.length, 0);
    assert.equal(convert.requests.length, 0);
  });

  await t.test(
    "data: a job that answers at once and ends with the web import's draft",
    async () => {
      const before = await counts();
      const started = await ok(owner, "file_import", args);
      assert.equal(started.state, "running");
      assert.equal(started.folderId, reports.id);
      assert.equal(started.fileName, "Q3 review.pdf");
      assert.equal(typeof started.idempotencyKey, "string");
      assert.match(started.next, /file_import_status/);
      firstKey = started.idempotencyKey;
      done = await settled(owner, started.jobId);
      assert.equal(done.state, "done", JSON.stringify(done));
      assert.equal(done.title, "Quarterly review");
      assert.equal(typeof done.report, "object");
      assert.equal(typeof done.finishedAt, "string");
      assert.match(done.next, /document_read/);
      const sent = convert.requests.at(-1);
      assert.equal(sent.body.fileName, "Q3 review.pdf");
      assert.equal(sent.body.sha256, sha(PDF));
      assert.deepEqual(await counts(), {
        jobs: before.jobs + 1,
        documents: before.documents + 1,
        sources: before.sources + 1,
        creates: before.creates + 1,
      });
      const draft = (
        await db.query(
          "SELECT d.kind, d.owner_id, d.visibility, r.id AS revision FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
          [done.documentId],
        )
      ).rows[0];
      assert.equal(draft.kind, "doc");
      assert.equal(draft.owner_id, owner.actor.id);
      assert.equal(draft.visibility, "private");
      assert.equal(draft.revision, done.revisionId);
      // The job row holds the outcome, never the file.
      const row = (
        await db.query(
          "SELECT to_jsonb(j)::text AS text FROM file_import_jobs j WHERE id=$1",
          [started.jobId],
        )
      ).rows[0].text;
      assert.ok(!row.includes(SOURCE_MARKER));
      assert.ok(!row.includes(PDF_BASE64));
    },
  );

  await t.test(
    "the same key answers the same job; another file under it is conflict",
    async () => {
      const before = await counts();
      const replay = await ok(owner, "file_import", {
        ...args,
        idempotencyKey: firstKey,
      });
      assert.equal(replay.replayed, true);
      assert.equal(replay.jobId, done.jobId);
      assert.equal(replay.state, "done");
      assert.equal(replay.documentId, done.documentId);
      const conflict = await refused(
        owner,
        "file_import",
        { ...args, fileName: "Q4 review.pdf", idempotencyKey: firstKey },
        "conflict",
      );
      assert.equal(conflict.idempotencyKey, firstKey);
      assert.deepEqual(await counts(), before);
    },
  );

  await t.test(
    "only the person who started a job reads it; an unknown id is the same not-found",
    async () => {
      await refused(
        reader,
        "file_import_status",
        { jobId: done.jobId },
        "not-found",
      );
      await refused(
        owner,
        "file_import_status",
        { jobId: randomUUID() },
        "not-found",
      );
    },
  );

  await t.test(
    "url: running while the download hangs, the running cap, and an interrupted job",
    async () => {
      const releases = [];
      fetchAnswer = () =>
        new Promise((resolve) =>
          releases.push(() =>
            resolve({
              bytes: PDF,
              contentType: "application/pdf",
              url: "https://files.example.com/q3.pdf",
            }),
          ),
        );
      const running = [];
      for (let n = 0; n < 3; n += 1)
        running.push(
          await ok(owner, "file_import", {
            folderId: reports.id,
            url: `https://files.example.com/reports/q${n}.pdf`,
          }),
        );
      // The name came from the address's last path segment.
      assert.equal(running[0].fileName, "q0.pdf");
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(releases.length, 3);
      assert.equal(fetchCalls.at(-1).actor.id, owner.actor.id);
      const status = await ok(owner, "file_import_status", {
        jobId: running[0].jobId,
      });
      assert.equal(status.state, "running");
      const before = await counts();
      const capped = await refused(
        owner,
        "file_import",
        { folderId: reports.id, url: "https://files.example.com/q9.pdf" },
        "limit-reached",
      );
      assert.match(capped.hint, /file_import_status until one of them/);
      assert.equal(typeof capped.idempotencyKey, "string");
      assert.deepEqual(await counts(), before);

      // The process of job 0 is gone: its lease ended.
      await db.query(
        "UPDATE file_import_jobs SET lease_until=now() - interval '1 minute' WHERE id=$1",
        [running[0].jobId],
      );
      const lost = await ok(owner, "file_import_status", {
        jobId: running[0].jobId,
      });
      assert.equal(lost.state, "failed");
      assert.equal(lost.error.code, "interrupted");
      assert.equal(lost.error.retryable, true);
      assert.match(lost.next, /new idempotencyKey/);

      // A late finish changes nothing; the other two end done.
      for (const release of releases) release();
      await served.fileImports.idle();
      const again = await ok(owner, "file_import_status", {
        jobId: running[0].jobId,
      });
      assert.equal(again.state, "failed");
      assert.equal(again.error.code, "interrupted");
      for (const job of running.slice(1))
        assert.equal((await settled(owner, job.jobId)).state, "done");
    },
  );

  await t.test("url: a failed download is the job's public error", async () => {
    fetchAnswer = async () => {
      throw new ImageFetchError("not-image");
    };
    const before = await counts();
    const started = await ok(owner, "file_import", {
      folderId: reports.id,
      url: "https://files.example.com/viewer/q3.pdf",
    });
    const failed = await settled(owner, started.jobId);
    assert.equal(failed.state, "failed");
    assert.deepEqual(Object.keys(failed.error).sort(), [
      "code",
      "message",
      "retryable",
      "status",
    ]);
    assert.equal(failed.error.status, 422);
    assert.equal(failed.error.retryable, false);
    assert.match(failed.next, /cannot be imported/);
    assert.deepEqual(await counts(), { ...before, jobs: before.jobs + 1 });
  });
});
