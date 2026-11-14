// DG-312 announcement emails through the composed and mounted managed
// server on PostgreSQL: a non-administrator gets 404 on every route and
// writes nothing; the recipients are the signed-in and the invited people
// of the tenant, never the suspended, a cancelled invitation that never
// signed in, or an address from the request; batches of at most 99 BCC
// plus the sender; the Idempotency-Key never sends twice; a failed batch is
// retried alone; a batch is claimed by exactly one sender; the test goes to
// the sender only; the history names the sender.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import * as oidc from "openid-client";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  configInput,
  groupId,
  identityHarness,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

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
const long = { absoluteSessionMs: 6 * 3600000, idleSessionMs: 6 * 3600000 };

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
function expectError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code, response.body);
}

test("announcements on PostgreSQL: administrators only, recipients from the server, batches, idempotency, retry", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_announcements_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  // The identity harness counts commits through `store.state`.
  const state = { commits: 0 };
  const store = {
    state,
    read: (fn) => pgStore.read(fn),
    ready: () => pgStore.ready(),
    transaction: async (fn, options) => {
      const result = await pgStore.transaction(fn, options);
      state.commits++;
      return result;
    },
  };
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const dir = await mkdtemp(join(tmpdir(), "atlas-announcements-"));
  t.after(async () => {
    await db.end();
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });

  // An in-memory directory: members by object ID; `invited` admits a
  // member outside every group. sendBulkMail records each message and
  // answers with `mail.answer(call)` when set.
  const h = identityHarness({ input: long, store });
  const adminGroup = randomUUID();
  const people = new Map();
  const mail = { calls: [], answer: null };
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId, _budget, { invited = false } = {}) {
      const id = objectId.toLowerCase();
      const p = people.get(id);
      if (!p) throw new IdentityError("authentication-required");
      const groupIds = [...p.groupIds].sort(),
        inGroup = groupIds.includes(groupId);
      if (!inGroup && !invited)
        throw new IdentityError("authentication-required");
      const basis = inGroup ? "group" : "invitation",
        verifiedAt = Date.now();
      return {
        tenantId,
        objectId: id,
        displayName: p.displayName,
        groupIds,
        eligible: true,
        complete: true,
        identityVersion: eligibilityVersion(h.config, id, groupIds, basis),
        ...(basis === "invitation" ? { eligibilityBasis: "invitation" } : {}),
        verifiedAt,
        expiresAt: verifiedAt + h.config.evidenceMaxAgeMs,
      };
    },
    async inspectGroup() {
      throw new IdentityError("identity-unavailable");
    },
    async member(objectId) {
      const id = objectId.toLowerCase();
      const p = people.get(id);
      if (!p) return { status: "unknown" };
      return {
        status: "member",
        tenantId,
        objectId: id,
        displayName: p.displayName,
        mail: null,
        inGroup: p.groupIds.includes(groupId),
      };
    },
    async searchMembers() {
      return [];
    },
    async sendBulkMail(message) {
      mail.calls.push(message);
      const answer = mail.answer?.(mail.calls.length, message);
      if (answer instanceof Error) throw answer;
      return (
        answer ?? { status: "sent", addressed: message.bcc.length, skipped: 0 }
      );
    },
  };
  const composed = composeManagedServices({
    services: {
      store: null,
      identity: { ...configInput, ...long },
      cursorKeys,
    },
    seams: {
      store,
      directory,
      administratorEvidence: createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: adminGroup,
      }),
      oidcConfigurationFactory: (config) =>
        oidc.discovery(
          new URL(config.issuer),
          config.clientId,
          {
            client_secret: config.clientSecret,
            id_token_signed_response_alg: "RS256",
          },
          oidc.ClientSecretPost(config.clientSecret),
          { [oidc.customFetch]: h.transport },
        ),
    },
  });
  t.after(() => composed.close());
  assert.equal(typeof composed.dependencies.announcements?.send, "function");
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: composed.dependencies,
    logger: () => {},
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const port = server.address().port;

  const identity = composed.dependencies.identity;
  async function signIn(p) {
    const login = await identity.beginLogin({ returnPath: "/" });
    h.controls.claims = { oid: p.objectId, sub: p.objectId };
    const attempt = h.callbackFor(login);
    const result = await identity.completeLogin({
      callbackUrl: attempt.callbackUrl,
      bindingToken: attempt.bindingToken,
    });
    p.token = result.cookies[0].value;
    p.csrf = result.cookies[1].value;
    p.id = result.actor.id;
    return p;
  }
  function person(displayName, groupIds = [groupId]) {
    const p = { objectId: randomUUID(), displayName };
    people.set(p.objectId, { displayName, groupIds });
    return p;
  }
  const get = (who, path) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  function send(who, method, path, { body, ifMatch, key } = {}) {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        ...(ifMatch ? { "If-Match": ifMatch } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
      },
      body: text,
    });
  }
  const adminUser = async (who, id) => {
    const response = await get(who, `/api/v1/admin/users/${id}`);
    assert.equal(response.status, 200, response.body);
    return { value: response.json, etag: response.headers.etag };
  };
  const count = async (sql, values = []) =>
    Number((await db.query(sql, values)).rows[0].n);
  const rows = () =>
    count(
      "SELECT (SELECT count(*) FROM announcements)+(SELECT count(*) FROM announcement_batches)+(SELECT count(*) FROM announcement_tests) AS n",
    );
  const audits = (action) =>
    count("SELECT count(*)::int AS n FROM audit WHERE action=$1", [action]);

  const gail = await signIn(person("Gail Admin", [groupId, adminGroup]));
  const bob = await signIn(person("Bob Member"));
  const carol = await signIn(person("Carol Member"));
  const frank = await signIn(person("Frank Suspended"));
  // Eve is invited and never signs in; Hank's invitation is cancelled before
  // he ever signed in.
  const eve = person("Eve Invited", []);
  const hank = person("Hank Cancelled", []);
  for (const p of [eve, hank]) {
    const invited = await send(gail, "POST", "/api/v1/admin/invitations", {
      body: { person: { type: "user", tenantId, objectId: p.objectId } },
    });
    assert.equal(invited.status, 201, invited.body);
    p.id = invited.json.id ?? invited.json.subjectId ?? invited.json.user?.id;
  }
  if (!hank.id)
    hank.id = (
      await db.query("SELECT id FROM subjects WHERE object_id=$1", [
        hank.objectId,
      ])
    ).rows[0].id;
  const hankUser = await adminUser(gail, hank.id);
  const cancelled = await send(
    gail,
    "DELETE",
    `/api/v1/admin/users/${hank.id}/invitation`,
    { ifMatch: hankUser.etag },
  );
  assert.equal(cancelled.status, 200, cancelled.body);
  const frankUser = await adminUser(gail, frank.id);
  const suspended = await send(
    gail,
    "POST",
    `/api/v1/admin/users/${frank.id}/suspension`,
    { body: { reason: "Left" }, ifMatch: frankUser.etag },
  );
  assert.equal(suspended.status, 200, suspended.body);

  const draft = {
    subject: "Atlas news",
    text: "Hello **everyone**.\n\n- one\n- two",
    releaseVersion: null,
  };
  const ID = randomUUID();
  const routes = [
    ["GET", "/api/v1/admin/announcements"],
    ["POST", "/api/v1/admin/announcements/preview", draft],
    ["POST", "/api/v1/admin/announcements/test", draft],
    ["POST", "/api/v1/admin/announcements", draft, randomUUID()],
    ["POST", `/api/v1/admin/announcements/${ID}/retry`],
    // Malformed: the gate still answers first.
    ["POST", "/api/v1/admin/announcements/not-a-uuid/retry"],
    ["POST", "/api/v1/admin/announcements", { to: ["x@example.test"] }],
  ];

  await t.test(
    "a non-administrator gets 404 everywhere and writes nothing",
    async () => {
      const before = await count("SELECT count(*)::int AS n FROM audit");
      for (const [method, path, body, key] of routes) {
        const response =
          method === "GET"
            ? await get(bob, path)
            : await send(bob, method, path, { body, key });
        expectError(response, 404, "not-found");
      }
      assert.equal(await rows(), 0);
      assert.equal(await count("SELECT count(*)::int AS n FROM audit"), before);
      assert.equal(mail.calls.length, 0);
    },
  );

  const others = new Set([bob, carol, eve].map((p) => p.objectId));
  await t.test(
    "the overview counts the signed-in and invited, never the suspended or cancelled",
    async () => {
      const overview = await get(gail, "/api/v1/admin/announcements");
      assert.equal(overview.status, 200, overview.body);
      validateManagedModel("AnnouncementOverview", overview.json);
      // Gail herself, Bob, Carol and Eve.
      assert.equal(overview.json.recipients, 4);
      assert.equal(overview.json.email, true);
      assert.deepEqual(overview.json.announcements, []);
      const preview = await send(
        gail,
        "POST",
        "/api/v1/admin/announcements/preview",
        { body: draft },
      );
      assert.equal(preview.status, 200, preview.body);
      validateManagedModel("AnnouncementPreview", preview.json);
      assert.equal(preview.json.recipients, 4);
      assert.equal(preview.json.tested, false);
      assert.match(preview.json.html, /Gail Admin sent this announcement/);
    },
  );

  await t.test(
    "the test goes to the sender alone and marks this draft tested",
    async () => {
      const tested = await send(
        gail,
        "POST",
        "/api/v1/admin/announcements/test",
        {
          body: draft,
        },
      );
      assert.equal(tested.status, 200, tested.body);
      validateManagedModel("AnnouncementTestResult", tested.json);
      assert.equal(tested.json.status, "sent");
      assert.equal(mail.calls.length, 1);
      assert.deepEqual(mail.calls[0].bcc, []);
      assert.equal(mail.calls[0].subject, "[Test] Atlas news");
      assert.equal(
        await count("SELECT count(*)::int AS n FROM announcements"),
        0,
      );
      assert.equal(await audits("admin.announcements.test"), 1);
      const preview = await send(
        gail,
        "POST",
        "/api/v1/admin/announcements/preview",
        { body: draft },
      );
      assert.equal(preview.json.tested, true);
      mail.calls.length = 0;
    },
  );

  let first;
  await t.test(
    "send: one claim per batch, the addresses only from the server, never twice for a key",
    async () => {
      expectError(
        await send(gail, "POST", "/api/v1/admin/announcements", {
          body: draft,
        }),
        400,
        "invalid-request",
      );
      expectError(
        await send(gail, "POST", "/api/v1/admin/announcements", {
          body: { ...draft, bcc: [hank.objectId] },
          key: randomUUID(),
        }),
        400,
        "invalid-request",
      );
      assert.equal(mail.calls.length, 0);
      const key = randomUUID();
      const sent = await send(gail, "POST", "/api/v1/admin/announcements", {
        body: draft,
        key,
      });
      assert.equal(sent.status, 200, sent.body);
      validateManagedModel("AnnouncementSummary", sent.json);
      first = sent.json;
      assert.equal(first.status, "sent");
      assert.equal(first.recipients, 4);
      assert.deepEqual(first.sender, {
        id: gail.id,
        displayName: "Gail Admin",
      });
      assert.equal(mail.calls.length, 1);
      assert.deepEqual(new Set(mail.calls[0].bcc), others);
      assert.ok(!mail.calls[0].bcc.includes(gail.objectId));
      assert.ok(!mail.calls[0].bcc.includes(frank.objectId));
      assert.ok(!mail.calls[0].bcc.includes(hank.objectId));
      // The same key again: the same announcement, no second email.
      const replay = await send(gail, "POST", "/api/v1/admin/announcements", {
        body: draft,
        key,
      });
      assert.equal(replay.status, 200, replay.body);
      assert.equal(replay.json.id, first.id);
      const other = await send(gail, "POST", "/api/v1/admin/announcements", {
        body: { ...draft, subject: "Other" },
        key,
      });
      expectError(other, 409, "conflict");
      // The same draft under a new key within a day.
      expectError(
        await send(gail, "POST", "/api/v1/admin/announcements", {
          body: draft,
          key: randomUUID(),
        }),
        409,
        "conflict",
      );
      assert.equal(mail.calls.length, 1);
      const stored = (
        await db.query(
          "SELECT a.sender_id,a.subject,a.body,a.recipient_count,a.sent_at IS NOT NULL AS sent,b.status,b.attempts,cardinality(b.recipient_ids) AS n FROM announcements a JOIN announcement_batches b ON b.announcement_id=a.id",
        )
      ).rows;
      assert.deepEqual(stored, [
        {
          sender_id: gail.id,
          subject: "Atlas news",
          body: draft.text,
          recipient_count: 4,
          sent: true,
          status: "sent",
          attempts: 1,
          n: 3,
        },
      ]);
      assert.equal(await audits("admin.announcements.send"), 1);
      mail.calls.length = 0;
    },
  );

  await t.test(
    "a failed batch shows its people, and retry sends it alone",
    async () => {
      // 150 more signed-in colleagues: 153 others make two batches.
      for (let n = 0; n < 150; n += 1) {
        const subject = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId: randomUUID(),
            displayName: `Colleague ${n}`,
          }),
        );
        await db.query(
          "UPDATE subjects SET last_sign_in_at=now() WHERE id=$1",
          [subject.id],
        );
      }
      mail.answer = (n) => (n === 2 ? { status: "unavailable" } : undefined);
      const body = { ...draft, subject: "Second" };
      const sent = await send(gail, "POST", "/api/v1/admin/announcements", {
        body,
        key: randomUUID(),
      });
      assert.equal(sent.status, 200, sent.body);
      assert.equal(sent.json.status, "partly-failed");
      assert.equal(sent.json.batches, 2);
      assert.equal(sent.json.failedBatches, 1);
      assert.equal(sent.json.sentPeople, 100);
      assert.equal(sent.json.failedPeople, 54);
      assert.equal(sent.json.failureReason, "unavailable");
      assert.equal(mail.calls.length, 2);
      assert.equal(mail.calls[0].bcc.length, 99);
      assert.equal(mail.calls[1].bcc.length, 54);
      const firstBcc = new Set(mail.calls[0].bcc);
      const failedBcc = mail.calls[1].bcc;
      mail.calls.length = 0;
      mail.answer = null;
      // Bob may not retry.
      expectError(
        await send(
          bob,
          "POST",
          `/api/v1/admin/announcements/${sent.json.id}/retry`,
        ),
        404,
        "not-found",
      );
      const retried = await send(
        gail,
        "POST",
        `/api/v1/admin/announcements/${sent.json.id}/retry`,
      );
      assert.equal(retried.status, 200, retried.body);
      assert.equal(retried.json.status, "sent");
      assert.equal(mail.calls.length, 1);
      assert.deepEqual(mail.calls[0].bcc, failedBcc);
      assert.ok(mail.calls[0].bcc.every((id) => !firstBcc.has(id)));
      assert.deepEqual(
        (
          await db.query(
            "SELECT position,status,attempts FROM announcement_batches WHERE announcement_id=$1 ORDER BY position",
            [sent.json.id],
          )
        ).rows,
        [
          { position: 0, status: "sent", attempts: 1 },
          { position: 1, status: "sent", attempts: 2 },
        ],
      );
      assert.equal(await audits("admin.announcements.retry"), 1);
      mail.calls.length = 0;
      // A second retry sends nothing.
      const again = await send(
        gail,
        "POST",
        `/api/v1/admin/announcements/${sent.json.id}/retry`,
      );
      assert.equal(again.status, 200, again.body);
      assert.equal(mail.calls.length, 0);
    },
  );

  await t.test(
    "the history lists each announcement with its sender",
    async () => {
      const overview = await get(gail, "/api/v1/admin/announcements");
      assert.equal(overview.status, 200, overview.body);
      validateManagedModel("AnnouncementOverview", overview.json);
      assert.deepEqual(
        overview.json.announcements.map((a) => [
          a.subject,
          a.status,
          a.sender.displayName,
          a.mine,
        ]),
        [
          ["Second", "sent", "Gail Admin", true],
          ["Atlas news", "sent", "Gail Admin", true],
        ],
      );
    },
  );

  await t.test(
    "two senders racing for one batch: exactly one claim",
    async () => {
      const id = randomUUID();
      await store.transaction((tx) =>
        tx.announcements.create({
          id,
          tenantId,
          senderId: gail.id,
          idempotencyKey: randomUUID(),
          fingerprint: "f".repeat(64),
          subject: "Race",
          body: "Race",
          releaseVersion: null,
          recipientCount: 2,
          batches: [[bob.id]],
          now: new Date(),
        }),
      );
      const claim = () =>
        store.transaction((tx) =>
          tx.announcements.claimBatch({
            announcementId: id,
            position: 0,
            from: ["pending"],
            actorId: gail.id,
            at: new Date(),
          }),
        );
      const claims = await Promise.all([claim(), claim(), claim()]);
      assert.equal(claims.filter(Boolean).length, 1);
      assert.equal(
        await count(
          "SELECT attempts AS n FROM announcement_batches WHERE announcement_id=$1",
          [id],
        ),
        1,
      );
    },
  );
});
