import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import {
  alex,
  tenantId as DEVELOPMENT_TENANT_ID,
} from "../tests/helpers/managed-shutdown-fixture.mjs";
import {
  waitForExit,
  waitForServerStarted,
} from "../tests/helpers/spawned-server.mjs";

/**
 * DG-57: shutdown and connection loss never report an uncommitted write as
 * saved. A real managed server process (the lifecycle `start.mjs` installs)
 * runs against real PostgreSQL. The in-flight window is made deterministic by
 * a second connection holding SHARE ROW EXCLUSIVE on `revisions`: the save
 * transaction blocks inside its INSERT, uncommitted, until the test releases
 * the lock or breaks the connection. The invariant checked in every scenario:
 * a 2xx response implies the revision is durably present afterwards; no 2xx
 * implies nothing is claimed (and the revision is absent unless it committed).
 */

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const child = fileURLToPath(
  new URL("../tests/helpers/managed-shutdown-child.mjs", import.meta.url),
);
const sha = (value) => createHash("sha256").update(value).digest("hex");
const opaque = () => randomBytes(32).toString("base64url");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/** One request on a fresh connection; resolves `{ status, body }` or `{ error }`. */
function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          let json;
          try {
            json = text ? JSON.parse(text) : undefined;
          } catch {
            // not JSON
          }
          resolve({ status: res.statusCode, body: text, json });
        });
        res.on("error", (error) => resolve({ error: error.code ?? "error" }));
        res.on("aborted", () => resolve({ error: "aborted" }));
      },
    );
    req.on("error", (error) => resolve({ error: error.code ?? "error" }));
    req.end(body);
  });
}

test("a stopped or broken server never reports an uncommitted save as saved", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_shutdown_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-shutdown-"));
  const children = new Set();
  t.after(async () => {
    for (const proc of children)
      if (proc.exitCode === null && proc.signalCode === null)
        proc.kill("SIGKILL");
    await db.end().catch(() => {});
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  await buildManagedEngine({ outDir: join(dir, "engine") });

  // Real rows: a subject, a session (the identity checks Origin and CSRF
  // against it), and a folder the subject owns.
  const token = opaque();
  const csrf = opaque();
  const now = Date.now();
  const subject = await store.transaction((tx) =>
    tx.subjects.upsert({
      tenantId: DEVELOPMENT_TENANT_ID,
      objectId: alex.objectId,
      displayName: alex.displayName,
    }),
  );
  await store.transaction((tx) =>
    tx.sessions.create({
      subjectId: subject.id,
      tokenHash: sha(token),
      csrfHash: sha(csrf),
      absoluteExpiresAt: new Date(now + 3600000),
      idleExpiresAt: new Date(now + 3600000),
    }),
  );
  const folder = await store.transaction(
    async (tx) => {
      const created = await tx.folders.create({
        audit: {
          actorId: subject.id,
          action: "shutdown.fixture",
          requestId: randomUUID(),
        },
        name: "Shutdown",
        ownerIds: [subject.id],
        accessMode: "restricted",
      });
      await tx.grants.add({
        folderId: created.id,
        tenantId: DEVELOPMENT_TENANT_ID,
        principalType: "user",
        objectId: alex.objectId,
        role: "folder-owner",
      });
      return created;
    },
    { policyMutation: true },
  );

  async function start() {
    const port = await freePort();
    const proc = spawn(process.execPath, [child], {
      env: {
        ...process.env,
        NODE_ENV: "test",
        ATLAS_DEV_IDENTITY: "1",
        ATLAS_SHUTDOWN_DB_URL: url.href,
        ATLAS_SHUTDOWN_ENGINE_DIR: join(dir, "engine"),
        ATLAS_SHUTDOWN_DIST_DIR: join(dir, "dist"),
        ATLAS_SHUTDOWN_PORT: String(port),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.add(proc);
    let output = "";
    proc.stdout.on("data", (chunk) => (output += chunk));
    proc.stderr.on("data", (chunk) => (output += chunk));
    await waitForServerStarted(proc, { output: () => output });
    return { proc, port, output: () => output };
  }
  const headers = (body) => ({
    Cookie: `__Host-atlas_session=${token}`,
    Origin: `http://127.0.0.1:${PORT_OF.current}`,
    "X-CSRF-Token": csrf,
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  const PORT_OF = { current: 0 };
  const send = (server, method, path, payload, extra = {}) => {
    PORT_OF.current = server.port;
    const body = JSON.stringify(payload);
    return call(server.port, path, {
      method,
      headers: { ...headers(body), ...extra },
      body,
    });
  };
  const read = (server, path) =>
    call(server.port, path, {
      headers: { Cookie: `__Host-atlas_session=${token}` },
    });

  let server = await start();
  const created = await send(server, "POST", "/api/v1/documents", {
    folderId: folder.id,
    title: "Shutdown document",
    kind: "diagram",
    yaml: 'diagram: "1"\nnodes:\n  - id: root\nedges: []\n',
    schemaVersion: "1",
    dependencySelections: [],
  });
  assert.equal(
    created.status,
    201,
    `${created.body || created.error}\n${server.output()}`,
  );
  const documentId = created.json.id;
  const revisionsPath = `/api/v1/documents/${documentId}/revisions`;

  const revisionCount = async () =>
    Number(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
          [documentId],
        )
      ).rows[0].n,
    );
  const revisionWith = async (marker) =>
    (
      await db.query(
        "SELECT id FROM revisions WHERE document_id=$1 AND convert_from(source_bytes,'UTF8') LIKE $2",
        [documentId, `%${marker}%`],
      )
    ).rowCount;

  /** The ETag and head revision a save must quote. */
  function etagOf(srv) {
    PORT_OF.current = srv.port;
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: srv.port,
          path: `/api/v1/documents/${documentId}`,
          headers: { Cookie: `__Host-atlas_session=${token}` },
          agent: false,
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () =>
            resolve({
              etag: res.headers.etag,
              head: JSON.parse(Buffer.concat(chunks).toString()).headRevisionId,
            }),
          );
        },
      );
      req.on("error", reject);
      req.end();
    });
  }

  /**
   * Starts a save and returns once PostgreSQL reports it waiting in its
   * INSERT under a lock held by `locker`: the uncommitted, in-flight window.
   */
  async function blockedSave(srv, marker) {
    const { etag, head } = await etagOf(srv);
    const locker = new pg.Client({ connectionString: url.href });
    await locker.connect();
    await locker.query("BEGIN");
    await locker.query("LOCK TABLE revisions IN SHARE ROW EXCLUSIVE MODE");
    const response = send(
      srv,
      "POST",
      revisionsPath,
      {
        expectedRevisionId: head,
        yaml: `diagram: "1"\nnodes:\n  - id: root\nedges: []\n# ${marker}\n`,
        schemaVersion: "1",
        summary: marker,
      },
      { "If-Match": etag },
    );
    // Deterministic: wait until PostgreSQL reports the insert waiting on a lock.
    let backend;
    for (let attempt = 0; attempt < 200 && !backend; attempt++) {
      const waiting = await db.query(
        "SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE 'INSERT INTO revisions%'",
      );
      backend = waiting.rows[0]?.pid;
      if (!backend) await sleep(25);
    }
    assert.ok(backend, "the save never reached its blocked INSERT");
    return { response, locker, backend };
  }

  const before = await revisionCount();
  assert.equal(before, 1);

  await t.test(
    "SIGTERM mid-write: the write finishes, is answered 201 and is durable; new work is refused",
    async () => {
      const marker = "graceful-sigterm";
      const { response, locker } = await blockedSave(server, marker);
      server.proc.kill("SIGTERM");
      const exited = waitForExit(server.proc, { output: server.output });
      // The listener closes at once: no new connection is accepted.
      let refused;
      for (let attempt = 0; attempt < 100 && !refused; attempt++) {
        refused = (await call(server.port, "/health/live")).error;
        if (!refused) await sleep(25);
      }
      assert.match(refused, /^(ECONNREFUSED|ECONNRESET)$/);
      // Still draining: the process has not exited with the write in flight.
      await sleep(200);
      assert.equal(server.proc.exitCode, null);
      assert.equal(await revisionWith(marker), 0);
      await locker.query("COMMIT");
      await locker.end();
      const answered = await response;
      assert.equal(answered.status, 201, answered.body || answered.error);
      assert.deepEqual(await exited, [0, null]);
      assert.match(server.output(), /server-stopping/);
      // 2xx implies durable: present after restart, readable through the API.
      assert.equal(await revisionWith(marker), 1);
      server = await start();
      const history = await read(server, revisionsPath);
      assert.equal(history.status, 200, history.body);
      assert.ok(
        history.json.items.some((r) => r.id === answered.json.id),
        "the acknowledged revision is in the history after restart",
      );
      assert.equal(await revisionCount(), before + 1);
    },
  );

  await t.test(
    "hard stop (SIGKILL) mid-write: no 2xx, and nothing is saved",
    async () => {
      const marker = "hard-stop";
      const count = await revisionCount();
      const { response, locker } = await blockedSave(server, marker);
      server.proc.kill("SIGKILL");
      const answered = await response;
      assert.equal(answered.status, undefined, answered.body);
      assert.ok(answered.error, "the client sees a connection failure");
      // The lock is released only now; the orphaned backend must not commit.
      await sleep(200);
      await locker.query("ROLLBACK");
      await locker.end();
      await sleep(300);
      assert.equal(await revisionWith(marker), 0);
      assert.equal(await revisionCount(), count);
      server = await start();
      const history = await read(server, revisionsPath);
      assert.equal(history.json.items.length, count);
    },
  );

  let survivedConnectionLoss;
  await t.test(
    "database connection lost mid-write: an error, never a 2xx, nothing saved",
    async () => {
      const marker = "connection-lost";
      const count = await revisionCount();
      const { response, locker, backend } = await blockedSave(server, marker);
      await db.query("SELECT pg_terminate_backend($1)", [backend]);
      const answered = await response;
      assert.ok(
        answered.error || answered.status >= 500,
        `expected an error, got ${answered.status}`,
      );
      await locker.query("ROLLBACK");
      await locker.end();
      assert.equal(await revisionWith(marker), 0);
      assert.equal(await revisionCount(), count);
      await sleep(500);
      survivedConnectionLoss =
        server.proc.exitCode === null && server.proc.signalCode === null;
      // Whether or not the process survived, the same save then succeeds and is durable.
      if (!survivedConnectionLoss) server = await start();
      const { etag, head } = await etagOf(server);
      const retry = await send(
        server,
        "POST",
        revisionsPath,
        {
          expectedRevisionId: head,
          yaml: `diagram: "1"\nnodes:\n  - id: root\nedges: []\n# ${marker}\n`,
          schemaVersion: "1",
          summary: marker,
        },
        { "If-Match": etag },
      );
      assert.equal(retry.status, 201, retry.body || retry.error);
      assert.equal(await revisionWith(marker), 1);
    },
  );

  // A connection that PostgreSQL ends while a request holds it emits 'error' on
  // the pg client; the store handles it, so the process stays up. No 2xx is ever
  // sent for the lost write (checked above).
  await t.test("the server process survives a lost database connection", () => {
    assert.equal(survivedConnectionLoss, true);
  });

  // The store bounds every lock wait (lock_timeout, 2 s by default; DG-152 asks
  // a policy-lock wait at most three times, about 6 s), below the 10 s shutdown
  // grace period, so a stalled write is always ended by the database first. A write that outlives the grace period (a network black
  // hole) cannot be produced deterministically here and is not covered.
  await t.test(
    "SIGTERM while a write waits past the lock timeout: 503, nothing saved, clean exit",
    async () => {
      const marker = "lock-timeout";
      const count = await revisionCount();
      const { response, locker } = await blockedSave(server, marker);
      const exited = waitForExit(server.proc, { output: server.output });
      server.proc.kill("SIGTERM");
      const answered = await response;
      assert.equal(answered.status, 503, answered.body || answered.error);
      assert.deepEqual(await exited, [0, null]);
      await locker.query("ROLLBACK");
      await locker.end();
      assert.equal(await revisionWith(marker), 0);
      assert.equal(await revisionCount(), count);
    },
  );
});
