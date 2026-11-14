import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { crc32, deflateSync } from "node:zlib";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import {
  createFeedbackServices,
  feedbackSettingsEtag,
} from "../../server/managed/feedback-services.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-308 user feedback on PostgreSQL, through the real composition, route
 * table and server, with a fake GitHub behind the `feedbackFetch` seam:
 * anonymous 401; every administration route 404 to a non-administrator
 * (also an unsafe one with a valid CSRF token) and writing nothing; the
 * settings ETag (428 without If-Match, 412 stale, the token never in a
 * response, the stored row or the audit); a submission's Idempotency-Key
 * (the same request answers the same submission, another one 409); the
 * rate limit (an eleventh within the hour 429); submissions saved while
 * unconfigured filed once settings appear, each with one commit and one
 * issue; the screenshot to its submitter and an administrator only; and a
 * resend of a filed submission filing nothing twice.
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
const cursorKeys = `it:${Buffer.alloc(32, 9).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const REPOSITORY = "example-org/atlas-feedback";
const TOKEN = "github_pat_DBSUITE-secret-token-5678";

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
            bytes,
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
  assert.equal(response.json.code, code, response.body);
}

/** A fake GitHub REST API: one repository, its refs, files, labels, issues. */
function fakeGitHub() {
  const state = {
    refs: new Map([["main", "a".repeat(40)]]),
    contents: new Map(),
    labels: new Set(),
    issues: [],
    tokens: new Set(),
  };
  const reply = (status, data = {}) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json" },
    });
  async function fetch(url, init = {}) {
    const target = new URL(url);
    const method = init.method ?? "GET";
    const path = decodeURIComponent(target.pathname);
    state.tokens.add(init.headers?.Authorization);
    if (init.headers?.Authorization !== `Bearer ${TOKEN}`)
      return reply(401, { message: "Bad credentials" });
    const base = `/repos/${REPOSITORY}`;
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (method === "GET" && path === base)
      return reply(200, { default_branch: "main", has_issues: true });
    if (path.startsWith(`${base}/git/ref/heads/`)) {
      const sha = state.refs.get(path.slice(`${base}/git/ref/heads/`.length));
      return sha ? reply(200, { object: { sha } }) : reply(404);
    }
    if (method === "POST" && path === `${base}/git/refs`) {
      const name = body.ref.replace("refs/heads/", "");
      if (state.refs.has(name)) return reply(422);
      state.refs.set(name, body.sha);
      return reply(201);
    }
    if (path.startsWith(`${base}/contents/`)) {
      const file = path.slice(`${base}/contents/`.length);
      if (method === "GET")
        return state.contents.has(file) ? reply(200) : reply(404);
      if (!body.message) return reply(422);
      if (state.contents.has(file)) return reply(422);
      state.contents.set(file, Buffer.from(body.content, "base64"));
      return reply(201);
    }
    if (path.startsWith(`${base}/labels/`))
      return state.labels.has(path.slice(`${base}/labels/`.length))
        ? reply(200)
        : reply(404);
    if (method === "POST" && path === `${base}/labels`) {
      if (!body.name) return reply(422);
      state.labels.add(body.name);
      return reply(201);
    }
    if (method === "POST" && path === `${base}/issues`) {
      const number = state.issues.length + 1;
      state.issues.push({
        number,
        html_url: `https://github.com/${REPOSITORY}/issues/${number}`,
        state: "open",
        ...body,
      });
      return reply(201, state.issues.at(-1));
    }
    if (method === "GET" && path === `${base}/issues`)
      return reply(200, state.issues);
    const issue = /\/issues\/(\d+)$/.exec(path);
    if (method === "GET" && issue) {
      const found = state.issues[Number(issue[1]) - 1];
      return found ? reply(200, found) : reply(404);
    }
    return reply(404);
  }
  return { fetch, state };
}

function submission(title = "Save button does nothing") {
  return JSON.stringify({
    kind: "bug",
    title,
    marks: [{ number: 1, shape: "box", comment: "Here, @octocat" }],
    context: {
      url: `${ORIGIN}/d/x`,
      route: "/d/x",
      documentId: null,
      documentTitle: null,
      viewport: { width: 1280, height: 800 },
      devicePixelRatio: 1,
      userAgent: "Mozilla/5.0 DB suite",
      theme: "dark",
      releaseVersion: "1.0.0",
    },
  });
}

test("user feedback on PostgreSQL: routes, permissions, idempotency, settings and filing", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const dbName = `atlas_feedback_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${dbName}`);
  const url = new URL(connectionString);
  url.pathname = `/${dbName}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  assert.ok(FRESH_MIGRATION.version >= 66);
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
  const adminGroup = randomUUID();
  const actors = new Map();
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
    actors.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  const ann = await employee("Ann"),
    bob = await employee("Bob"),
    carl = await employee("Carl"),
    gail = await employee("Gail Admin", [adminGroup]);

  const github = fakeGitHub();
  const logs = [];
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  let feedbackServices = null;
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      administratorEvidence: createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: adminGroup,
      }),
      feedbackFetch: github.fetch,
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
      // DG-309: the services themselves, for announceRelease (composition-internal).
      createFeedbackServices: (config) =>
        (feedbackServices = createFeedbackServices(config)),
    },
    logger: (event) => logs.push(event),
  });
  t.after(() => composed.close());
  assert.equal(typeof composed.dependencies.feedback?.submit, "function");

  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-feedback-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: {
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
    },
    logger: (event) => logs.push(event),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const port = server.address().port;

  const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who.token}` });
  const unsafe = (who, extra = {}) => ({
    ...cookie(who),
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const get = (who, path) =>
    call(port, path, { headers: who ? cookie(who) : {} });
  const send = (who, method, path, { body, headers = {} } = {}) => {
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
        ...headers,
      }),
      body: text,
    });
  };
  const submit = (
    who,
    { key = randomUUID(), text = submission(), file = png() } = {},
  ) => {
    const form = multipart([
      { name: "feedback", value: text },
      {
        name: "screenshot",
        filename: "screenshot.png",
        type: "image/png",
        value: file,
      },
    ]);
    return call(port, "/api/v1/feedback", {
      method: "POST",
      headers: unsafe(who, {
        "Content-Type": form.contentType,
        "Content-Length": String(form.body.length),
        ...(key === null ? {} : { "Idempotency-Key": key }),
      }),
      body: form.body,
    });
  };
  const count = async (sql) => Number((await db.query(sql)).rows[0].n);
  const auditCount = () => count("SELECT count(*)::int AS n FROM audit");
  async function until(check, label) {
    for (let i = 0; i < 200; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail(`timed out: ${label}`);
  }

  await t.test("anonymous callers get 401", async () => {
    assertError(
      await get(null, "/api/v1/feedback/mine"),
      401,
      "authentication-required",
    );
    assertError(
      await get(null, "/api/v1/admin/feedback-settings"),
      401,
      "authentication-required",
    );
  });

  const id = randomUUID();
  await t.test(
    "every administration route is 404 to a non-administrator and writes nothing",
    async () => {
      const before = await auditCount();
      for (const response of [
        await get(bob, "/api/v1/admin/feedback"),
        await get(bob, "/api/v1/admin/feedback-settings"),
        await send(bob, "PUT", "/api/v1/admin/feedback-settings", {
          body: { repository: REPOSITORY, token: TOKEN },
          headers: {
            "If-Match": feedbackSettingsEtag({ tenantId, version: "0" }),
          },
        }),
        await send(bob, "POST", "/api/v1/admin/feedback-settings/test"),
        await send(bob, "POST", `/api/v1/admin/feedback/${id}/resend`),
        // Even a malformed request: the gate answers before anything else.
        await send(bob, "POST", "/api/v1/admin/feedback/not-a-uuid/resend"),
      ])
        assertError(response, 404, "not-found");
      assert.equal(await auditCount(), before);
      assert.equal(
        await count("SELECT count(*)::int AS n FROM feedback_settings"),
        0,
      );
    },
  );

  let first;
  await t.test(
    "a submission is idempotent per key; the same key with another request is 409",
    async () => {
      const key = randomUUID();
      const created = await submit(ann, { key });
      assert.equal(created.status, 201, created.body);
      validateManagedModel("Feedback", created.json);
      first = created.json;
      assert.equal(first.status, "saved");
      assert.equal(first.submitter.id, ann.actor.id);
      assert.equal(first.lastError, null);
      const replay = await submit(ann, { key });
      assert.equal(replay.status, 201, replay.body);
      assert.equal(replay.json.id, first.id);
      assertError(
        await submit(ann, { key, text: submission("Another title") }),
        409,
        "conflict",
      );
      assertError(await submit(ann, { key: null }), 400, "invalid-request");
      assertError(
        await submit(ann, { file: Buffer.from("GIF89a not a png") }),
        400,
        "invalid-request",
      );
      assert.equal(await count("SELECT count(*)::int AS n FROM feedback"), 1);
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM audit WHERE action='feedback.submit'",
        ),
        1,
      );
    },
  );

  await t.test(
    "the screenshot is shown to its submitter and an administrator only",
    async () => {
      const own = await get(ann, `/api/v1/feedback/${first.id}/screenshot`);
      assert.equal(own.status, 200);
      assert.equal(own.headers["content-type"], "image/png");
      assert.equal(own.headers["x-content-type-options"], "nosniff");
      assert.equal(own.headers["cache-control"], "no-store");
      assert.deepEqual(own.bytes, png());
      const administrator = await get(
        gail,
        `/api/v1/feedback/${first.id}/screenshot`,
      );
      assert.equal(administrator.status, 200);
      assertError(
        await get(bob, `/api/v1/feedback/${first.id}/screenshot`),
        404,
        "not-found",
      );
      assertError(
        await get(ann, `/api/v1/feedback/${randomUUID()}/screenshot`),
        404,
        "not-found",
      );
      const mine = await get(ann, "/api/v1/feedback/mine");
      assert.deepEqual(
        mine.json.items.map((f) => f.id),
        [first.id],
      );
      assert.deepEqual(
        (await get(bob, "/api/v1/feedback/mine")).json.items,
        [],
      );
    },
  );

  await t.test("an eleventh submission within the hour is 429", async () => {
    for (let i = 0; i < 10; i++) assert.equal((await submit(carl)).status, 201);
    assertError(await submit(carl), 429, "capacity-exceeded");
    assert.equal(
      await count(
        `SELECT count(*)::int AS n FROM feedback WHERE submitter_id='${carl.actor.id}'`,
      ),
      10,
    );
  });

  await t.test("unconfigured: nothing reaches GitHub", async () => {
    assert.equal(github.state.issues.length, 0);
    assert.equal(github.state.tokens.size, 0);
    const tested = await send(
      gail,
      "POST",
      "/api/v1/admin/feedback-settings/test",
    );
    assert.equal(tested.status, 200, tested.body);
    assert.equal(tested.json.ok, false);
  });

  await t.test(
    "settings: If-Match required and checked; the token never comes back",
    async () => {
      const read = await get(gail, "/api/v1/admin/feedback-settings");
      assert.equal(read.status, 200, read.body);
      assert.deepEqual(read.json, {
        repository: null,
        tokenSet: false,
        tokenHint: null,
        updatedAt: null,
        updatedBy: null,
      });
      const etag0 = read.headers.etag;
      assert.equal(etag0, feedbackSettingsEtag({ tenantId, version: "0" }));
      const body = { repository: REPOSITORY, token: TOKEN };
      assertError(
        await send(gail, "PUT", "/api/v1/admin/feedback-settings", { body }),
        428,
        "precondition-required",
      );
      assertError(
        await send(gail, "PUT", "/api/v1/admin/feedback-settings", {
          body,
          headers: {
            "If-Match": feedbackSettingsEtag({ tenantId, version: "5" }),
          },
        }),
        412,
        "precondition-failed",
      );
      const saved = await send(gail, "PUT", "/api/v1/admin/feedback-settings", {
        body,
        headers: { "If-Match": etag0 },
      });
      assert.equal(saved.status, 200, saved.body);
      assert.equal(saved.json.repository, REPOSITORY);
      assert.equal(saved.json.tokenSet, true);
      assert.equal(saved.json.tokenHint, "…5678");
      assert.equal(saved.json.updatedBy.id, gail.actor.id);
      assert.notEqual(saved.headers.etag, etag0);
      assert.equal(
        (await get(gail, "/api/v1/admin/feedback-settings")).headers.etag,
        saved.headers.etag,
      );
      // The old ETag is stale now.
      assertError(
        await send(gail, "PUT", "/api/v1/admin/feedback-settings", {
          body: { repository: REPOSITORY },
          headers: { "If-Match": etag0 },
        }),
        412,
        "precondition-failed",
      );
      const stored = (await db.query("SELECT * FROM feedback_settings")).rows;
      assert.equal(stored.length, 1);
      const audit = (
        await db.query(
          "SELECT details FROM audit WHERE action='admin.feedback.settings'",
        )
      ).rows;
      assert.deepEqual(
        audit.map((r) => r.details),
        [{ repository: REPOSITORY, token: "set" }],
      );
      for (const text of [
        saved.body,
        JSON.stringify(stored),
        JSON.stringify(audit),
        JSON.stringify(logs),
      ])
        assert.ok(!text.includes(TOKEN) && !text.includes("DBSUITE"), text);
    },
  );

  await t.test(
    "submissions saved while unconfigured are filed once, one commit and one issue each",
    async () => {
      await until(
        async () =>
          (await count(
            "SELECT count(*)::int AS n FROM feedback WHERE status='filed'",
          )) === 11,
        "all eleven filed",
      );
      assert.equal(github.state.issues.length, 11);
      assert.equal(github.state.contents.size, 11);
      assert.ok(github.state.refs.has("atlas-feedback"));
      assert.deepEqual([...github.state.labels].sort(), [
        "atlas-feedback",
        "bug",
      ]);
      const issue = github.state.issues.find((i) =>
        i.body.includes(`<!-- atlas-feedback:${first.id} -->`),
      );
      assert.ok(issue);
      assert.match(issue.body, /@\u200boctocat/u);
      assert.doesNotMatch(issue.body, /@(?!\u200b)/u);
      const mine = await get(ann, "/api/v1/feedback/mine");
      assert.equal(mine.json.items[0].status, "filed");
      assert.equal(mine.json.items[0].issueNumber, issue.number);
      assert.equal(mine.json.items[0].issueUrl, issue.html_url);
    },
  );

  await t.test(
    "the administrator list pages; a resend of a filed one files nothing twice",
    async () => {
      const page = await get(gail, "/api/v1/admin/feedback?limit=5");
      assert.equal(page.status, 200, page.body);
      assert.equal(page.json.items.length, 5);
      assert.ok(page.json.nextCursor);
      // A cursor keeps its page size: later pages repeat the same limit.
      const ids = page.json.items.map((item) => item.id);
      let cursor = page.json.nextCursor;
      while (cursor) {
        const next = await get(
          gail,
          `/api/v1/admin/feedback?limit=5&cursor=${encodeURIComponent(cursor)}`,
        );
        assert.equal(next.status, 200, next.body);
        assert.ok(next.json.items.length <= 5);
        ids.push(...next.json.items.map((item) => item.id));
        cursor = next.json.nextCursor;
      }
      assert.equal(ids.length, 11);
      assert.equal(new Set(ids).size, 11);
      const resent = await send(
        gail,
        "POST",
        `/api/v1/admin/feedback/${first.id}/resend`,
      );
      assert.equal(resent.status, 200, resent.body);
      assert.equal(resent.json.status, "filed");
      assert.equal(github.state.issues.length, 11);
      assertError(
        await send(
          gail,
          "POST",
          `/api/v1/admin/feedback/${randomUUID()}/resend`,
        ),
        404,
        "not-found",
      );
      const tested = await send(
        gail,
        "POST",
        "/api/v1/admin/feedback-settings/test",
      );
      assert.equal(tested.status, 200, tested.body);
      assert.equal(tested.json.ok, true, tested.body);
      assert.ok(!JSON.stringify(logs).includes(TOKEN));
    },
  );

  await t.test(
    "a row a worker holds is not rescheduled by a resend or a settings change",
    async () => {
      // An unfiled copy of the first submission, held by a worker for five
      // minutes; the running worker cannot claim it while the lease lasts.
      const held = randomUUID();
      await db.query(
        "INSERT INTO feedback(id,tenant_id,submitter_id,idempotency_key,fingerprint,kind,title,context,marks,status,attempts,next_attempt_at,lease_until) SELECT $2,tenant_id,submitter_id,$3,fingerprint,kind,title,context,marks,'saved',1,clock_timestamp()+interval '5 minutes',clock_timestamp()+interval '5 minutes' FROM feedback WHERE id=$1",
        [first.id, held, randomUUID()],
      );
      const lease = async () =>
        (
          await db.query(
            "SELECT attempts,next_attempt_at FROM feedback WHERE id=$1",
            [held],
          )
        ).rows[0];
      const before = await lease();
      const now = new Date();
      await store.transaction((tx) =>
        tx.feedback.scheduleNow({ tenantId, id: held, now }),
      );
      await store.transaction((tx) =>
        tx.feedback.scheduleAllNow({ tenantId, now }),
      );
      assert.deepEqual(await lease(), before);
      const claimed = await store.transaction((tx) =>
        tx.feedback.claimDue({
          tenantId,
          now: new Date(before.next_attempt_at.getTime() - 1000),
          leaseUntil: new Date(Date.now() + 60_000),
          limit: 100,
        }),
      );
      assert.ok(!claimed.some((row) => row.id === held));
      await db.query("DELETE FROM feedback WHERE id=$1", [held]);
    },
  );

  await t.test(
    "DG-309: a release marks its fixed feedback once, tells each submitter and lists the notices",
    async () => {
      const version = "1.261101.120000";
      const carlsOne = (
        await db.query(
          `SELECT id FROM feedback WHERE submitter_id='${carl.actor.id}' ORDER BY created_at LIMIT 1`,
        )
      ).rows[0].id;
      const unknown = randomUUID();
      const announce = () =>
        feedbackServices.announceRelease({
          version,
          ids: [first.id, carlsOne, unknown],
        });
      // DG-339: each submitter's inbox is announced once (`inbox.changed`
      // naming only that person, with a generated request ID); a second
      // start of the release announces no one.
      const outboxHead = async () =>
        (
          await db.query(
            "SELECT coalesce(max(sequence),0)::text AS s FROM event_outbox",
          )
        ).rows[0].s;
      const inboxNotices = async (from) => {
        const { rows } = await db.query(
          "SELECT resource_id, request_id FROM event_outbox WHERE type='inbox.changed' AND sequence>$1 ORDER BY sequence",
          [from],
        );
        for (const r of rows)
          assert.match(r.request_id, /^inbox-[0-9a-f-]{36}$/);
        return rows.map((r) => r.resource_id).sort();
      };
      let mark = await outboxHead();
      assert.deepEqual(await announce(), { marked: 2, notified: 2 });
      assert.deepEqual(
        await inboxNotices(mark),
        [ann.actor.id, carl.actor.id].sort(),
      );
      // A second start of the same release marks and notifies nothing.
      mark = await outboxHead();
      assert.deepEqual(await announce(), { marked: 0, notified: 0 });
      assert.deepEqual(await inboxNotices(mark), []);
      assert.equal(
        await count(
          `SELECT count(*)::int AS n FROM feedback WHERE fixed_in_version='${version}'`,
        ),
        2,
      );
      assert.equal(
        await count(
          `SELECT count(*)::int AS n FROM notification_entries WHERE release_version='${version}'`,
        ),
        2,
      );

      const mine = await get(ann, "/api/v1/feedback/mine");
      assert.equal(mine.status, 200, mine.body);
      assert.equal(
        mine.json.items.find((f) => f.id === first.id).fixedInVersion,
        version,
      );
      const listed = await get(gail, "/api/v1/admin/feedback?limit=50");
      assert.equal(
        listed.json.items.filter((f) => f.fixedInVersion === version).length,
        2,
      );

      const inbox = await get(ann, "/api/v1/me/inbox");
      assert.equal(inbox.status, 200, inbox.body);
      const notice = inbox.json.items.find((e) => e.event === "feedback-fixed");
      assert.ok(notice, inbox.body);
      assert.deepEqual(notice.release, { version });
      assert.deepEqual(
        notice.items.map((item) => item.id),
        [first.id],
      );
      assert.equal(
        (await get(bob, "/api/v1/me/inbox")).json.items.filter(
          (e) => e.event === "feedback-fixed",
        ).length,
        0,
      );

      const notices = await get(gail, "/api/v1/admin/feedback-fix-notices");
      assert.equal(notices.status, 200, notices.body);
      validateManagedModel("FeedbackFixNotices", notices.json);
      assert.deepEqual(notices.json.releases, [
        { version, people: 2, items: 2 },
      ]);

      const before = await auditCount();
      assertError(
        await get(bob, "/api/v1/admin/feedback-fix-notices"),
        404,
        "not-found",
      );
      assertError(
        await send(bob, "POST", "/api/v1/admin/feedback-fix-notices", {
          body: { version },
        }),
        404,
        "not-found",
      );
      // This suite's directory has no mail service: nothing is claimed.
      const refused = await send(
        gail,
        "POST",
        "/api/v1/admin/feedback-fix-notices",
        { body: { version } },
      );
      assert.equal(refused.status, 503, refused.body);
      assert.equal(await auditCount(), before);
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM feedback WHERE fix_emailed_at IS NOT NULL",
        ),
        0,
      );
    },
  );
  await t.test(
    "description: unmarked details persist in PostgreSQL and legacy rows reproject without a migration",
    async () => {
      const description =
        "Steps to reproduce:\n1. Open the library.\n2. Save.\nExpected a confirmation, received an error.";
      const input = {
        ...JSON.parse(submission("Keyboard-only feedback")),
        description,
        marks: [],
      };
      const sent = await submit(bob, { text: JSON.stringify(input) });
      assert.equal(sent.status, 201, sent.body);
      assert.equal(sent.json.description, description);
      assert.deepEqual(sent.json.marks, []);
      validateManagedModel("Feedback", sent.json);
      const stored = (
        await db.query("SELECT context, marks FROM feedback WHERE id=$1", [
          sent.json.id,
        ])
      ).rows[0];
      assert.equal(
        stored.context.feedbackDescription,
        description,
        "the real JSON column retains the description",
      );
      assert.deepEqual(stored.marks, []);
      const mine = await get(bob, "/api/v1/feedback/mine");
      assert.equal(mine.status, 200, mine.body);
      assert.equal(
        mine.json.items.find((item) => item.id === sent.json.id).description,
        description,
        "a subsequent request projects the stored value",
      );

      const legacy = await submit(bob, {
        text: submission("Legacy client without description"),
      });
      assert.equal(legacy.status, 201, legacy.body);
      assert.equal(legacy.json.description, "");
      // Model a row written by the previous release, before the internal JSON field existed.
      await db.query(
        "UPDATE feedback SET context=context-'feedbackDescription' WHERE id=$1",
        [legacy.json.id],
      );
      const reread = await get(bob, "/api/v1/feedback/mine");
      assert.equal(reread.status, 200, reread.body);
      const old = reread.json.items.find((item) => item.id === legacy.json.id);
      assert.ok(old);
      assert.equal(
        old.description,
        "",
        "legacy stored rows remain readable without a backfill",
      );
      assert.ok(
        !JSON.stringify(
          (await get(ann, "/api/v1/feedback/mine")).json,
        ).includes(description),
        "details remain private to the submitter and administrators",
      );
    },
  );
});
