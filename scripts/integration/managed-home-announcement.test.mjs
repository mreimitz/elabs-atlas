// DG-494 the announcement on Home through the composed and mounted managed
// server on PostgreSQL: an administrator marks an announcement to show on
// Home until a time, with its email or as a Home-only save that sends
// nothing (email on or off); Home shows each person the newest marked one
// still before its "until", as its subject's first sentence, its subject
// and its text as blocks (never a link), until that person dismisses it.
// A Home announcement lives in its own table: a Home-only save adds no
// announcement row, so the email history, the duplicate check and the
// retry (and an older release reading them) see exactly what they saw
// before.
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
import { createMail } from "../../server/managed/mail.mjs";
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
const DAY = 24 * 60 * 60 * 1000;
const HOME = "/api/v1/home/announcement";
const SAVE_HOME = "/api/v1/admin/announcements/home";
const SEND = "/api/v1/admin/announcements";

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
const until = (ms) => new Date(Date.now() + ms).toISOString();
const draft = (subject, homeUntil) => ({
  subject,
  text: "Hello **everyone**.\n\n- one\n- two",
  releaseVersion: null,
  ...(homeUntil === undefined ? {} : { homeUntil }),
});

/**
 * A fresh migrated database and a mounted server over it. `email`: false
 * composes the mail port as `ATLAS_MAIL=none` (the deployment sends no
 * email); true sends through an in-memory directory that records messages.
 */
async function setup(t, { email }) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_home_announcement_${randomUUID().replaceAll("-", "")}`;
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-home-announcement-"));
  t.after(async () => {
    await db.end();
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });

  const h = identityHarness({ input: long, store });
  const adminGroup = randomUUID();
  const people = new Map();
  const mail = { calls: [] };
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId) {
      const id = objectId.toLowerCase();
      const p = people.get(id);
      if (!p) throw new IdentityError("authentication-required");
      const groupIds = [...p.groupIds].sort();
      if (!groupIds.includes(groupId))
        throw new IdentityError("authentication-required");
      const verifiedAt = Date.now();
      return {
        tenantId,
        objectId: id,
        displayName: p.displayName,
        groupIds,
        eligible: true,
        complete: true,
        identityVersion: eligibilityVersion(h.config, id, groupIds, "group"),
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
      return { status: "sent", addressed: message.bcc.length, skipped: 0 };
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
      ...(email
        ? {}
        : {
            createMail: (options) =>
              createMail({ ...options, config: { adapter: "none" } }),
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
  assert.equal(
    typeof composed.dependencies.homeAnnouncement?.home,
    "function",
    "the composition provides the Home announcement",
  );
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
  async function signIn(displayName, groupIds = [groupId]) {
    const p = { objectId: randomUUID(), displayName };
    people.set(p.objectId, { displayName, groupIds });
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
  const get = (who, path) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  function send(who, method, path, { body, key, headers = {} } = {}) {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        ...(key ? { "Idempotency-Key": key } : {}),
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
        ...headers,
      },
      body: text,
    });
  }
  const count = async (sql, values = []) =>
    Number((await db.query(sql, values)).rows[0].n);
  const home = async (who) => {
    const response = await get(who, HOME);
    assert.equal(response.status, 200, response.body);
    assert.deepEqual(Object.keys(response.json), ["announcement"]);
    return response.json.announcement;
  };
  const gail = await signIn("Gail Admin", [groupId, adminGroup]);
  return { db, mail, get, send, count, home, signIn, gail };
}

test("Home announcement on PostgreSQL with email on: the newest marked wins, past its until it is gone, dismissal is per person", async (t) => {
  const { db, mail, get, send, count, home, signIn, gail } = await setup(t, {
    email: true,
  });
  const bob = await signIn("Bob Member");
  const carol = await signIn("Carol Member");
  assert.equal(await home(bob), null);

  // Everyone else 404 on the Home-only save, writing nothing.
  const denied = await send(bob, "POST", SAVE_HOME, {
    body: draft("Not yours.", until(DAY)),
    key: randomUUID(),
  });
  expectError(denied, 404, "not-found");
  assert.equal(await count("SELECT count(*)::int AS n FROM announcements"), 0);
  assert.equal(
    await count("SELECT count(*)::int AS n FROM home_announcements"),
    0,
  );

  // The send carries the Home mark: emailed and shown on Home.
  const emailed = await send(gail, "POST", SEND, {
    body: draft("Atlas 2.0 is here. Read what changed", until(7 * DAY)),
    key: randomUUID(),
  });
  assert.equal(emailed.status, 200, emailed.body);
  assert.equal(emailed.json.status, "sent");
  assert.equal(mail.calls.length, 1);
  // Its Home announcement names the email and has its own id.
  const emailedHome = (
    await db.query(
      "SELECT id FROM home_announcements WHERE announcement_id=$1",
      [emailed.json.id],
    )
  ).rows[0].id;
  assert.notEqual(emailedHome, emailed.json.id);
  const shown = await home(bob);
  assert.deepEqual(shown, {
    id: emailedHome,
    text: "Atlas 2.0 is here.",
    subject: "Atlas 2.0 is here. Read what changed",
    blocks: [
      { kind: "p", text: "Hello **everyone**." },
      { kind: "ul", start: 1, items: ["one", "two"] },
    ],
  });
  assert.equal("link" in shown, false, "never a link");

  // A malformed or past "until" is refused before anything is written.
  for (const homeUntil of ["2026-11-10", until(-DAY), until(400 * DAY)]) {
    const refused = await send(gail, "POST", SAVE_HOME, {
      body: draft("Bad until.", homeUntil),
      key: randomUUID(),
    });
    expectError(refused, 400, "invalid-request");
  }
  // The Home-only save sends nothing; the newest marked one wins.
  const key = randomUUID();
  const body = draft(
    "Maintenance tonight! Expect a short pause",
    until(3 * DAY),
  );
  const saved = await send(gail, "POST", SAVE_HOME, { body, key });
  assert.equal(saved.status, 200, saved.body);
  assert.deepEqual(Object.keys(saved.json).sort(), [
    "createdAt",
    "homeUntil",
    "id",
    "subject",
  ]);
  assert.equal(Date.parse(saved.json.homeUntil), Date.parse(body.homeUntil));
  assert.equal(mail.calls.length, 1, "no email sent");
  assert.equal(
    await count(
      "SELECT count(*)::int AS n FROM home_announcements WHERE id=$1 AND announcement_id IS NULL",
      [saved.json.id],
    ),
    1,
  );
  const replay = await send(gail, "POST", SAVE_HOME, { body, key });
  assert.equal(replay.status, 200, replay.body);
  assert.deepEqual(replay.json, saved.json);
  // Only the email is an announcement; the Home-only save adds none.
  assert.equal(await count("SELECT count(*)::int AS n FROM announcements"), 1);
  assert.equal(
    await count("SELECT count(*)::int AS n FROM home_announcements"),
    2,
  );
  assert.equal(
    await count(
      "SELECT count(*)::int AS n FROM audit WHERE action='admin.announcements.home'",
    ),
    2,
  );
  const newest = await home(carol);
  assert.equal(newest.id, saved.json.id);
  assert.equal(newest.text, "Maintenance tonight!");
  assert.deepEqual(Object.keys(newest), ["id", "text", "subject", "blocks"]);

  // The history lists the emails only and still loads; a Home-only
  // announcement has nothing to retry.
  const history = await get(gail, SEND);
  assert.equal(history.status, 200, history.body);
  assert.deepEqual(
    history.json.announcements.map((a) => a.id),
    [emailed.json.id],
  );
  expectError(
    await send(gail, "POST", `${SEND}/${saved.json.id}/retry`),
    404,
    "not-found",
  );

  // Dismissal is per person and repeatable; a second person still sees it.
  const dismiss = `${HOME}/${saved.json.id}/dismiss`;
  for (let n = 0; n < 2; n += 1) {
    const done = await send(bob, "POST", dismiss);
    assert.equal(done.status, 204, done.body);
    assert.equal(done.body, "");
  }
  assert.equal(await home(bob), null);
  assert.equal((await home(carol)).id, saved.json.id);
  assert.equal(
    await count("SELECT count(*)::int AS n FROM home_announcement_dismissals"),
    1,
  );
  expectError(
    await send(bob, "POST", dismiss, {
      headers: { "Idempotency-Key": randomUUID() },
    }),
    400,
    "invalid-request",
  );
  for (const id of [randomUUID(), emailed.json.id])
    expectError(
      await send(bob, "POST", `${HOME}/${id}/dismiss`),
      404,
      "not-found",
    );

  // Past its "until" it is gone for everyone; the older one still before
  // its own shows again. (Both times move back together, as the table
  // keeps every "until" after its creation.)
  const expire = (id) =>
    db.query(
      "UPDATE home_announcements SET created_at=created_at-interval '30 days',home_until=created_at-interval '29 days' WHERE id=$1",
      [id],
    );
  await expire(saved.json.id);
  assert.equal((await home(carol)).id, emailedHome);
  assert.equal((await home(bob)).id, emailedHome);
  await expire(emailedHome);
  assert.equal(await home(carol), null);
});

test("Home announcement on PostgreSQL with email off: the Home-only save still works and sends nothing", async (t) => {
  const { mail, send, count, home, signIn, gail } = await setup(t, {
    email: false,
  });
  const bob = await signIn("Bob Member");
  const refused = await send(gail, "POST", SEND, {
    body: draft("Atlas news. More soon", until(DAY)),
    key: randomUUID(),
  });
  expectError(refused, 409, "conflict");
  assert.equal(await count("SELECT count(*)::int AS n FROM announcements"), 0);
  const saved = await send(gail, "POST", SAVE_HOME, {
    body: draft("Atlas news. More soon", until(DAY)),
    key: randomUUID(),
  });
  assert.equal(saved.status, 200, saved.body);
  assert.equal(mail.calls.length, 0, "no email sent");
  assert.equal(await count("SELECT count(*)::int AS n FROM announcements"), 0);
  assert.deepEqual(await home(bob), {
    id: saved.json.id,
    text: "Atlas news.",
    subject: "Atlas news. More soon",
    blocks: [
      { kind: "p", text: "Hello **everyone**." },
      { kind: "ul", start: 1, items: ["one", "two"] },
    ],
  });
});

test("Home announcement on PostgreSQL: a Home-only save leaves the announcement table, its history and its duplicate check as before", async (t) => {
  const { db, mail, get, send, count, gail } = await setup(t, {
    email: true,
  });
  // The announcement table keeps exactly its earlier columns.
  assert.deepEqual(
    (
      await db.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='announcements' ORDER BY ordinal_position",
      )
    ).rows.map((row) => row.column_name),
    [
      "id",
      "tenant_id",
      "sender_id",
      "idempotency_key",
      "fingerprint",
      "subject",
      "body",
      "release_version",
      "recipient_count",
      "created_at",
      "sent_at",
    ],
  );
  const subject = "Office closed Friday. Plan ahead";
  const saved = await send(gail, "POST", SAVE_HOME, {
    body: draft(subject, until(DAY)),
    key: randomUUID(),
  });
  assert.equal(saved.status, 200, saved.body);
  assert.equal(await count("SELECT count(*)::int AS n FROM announcements"), 0);
  // The history still answers and does not list it.
  const before = await get(gail, SEND);
  assert.equal(before.status, 200, before.body);
  assert.deepEqual(before.json.announcements, []);
  // Emailing the same draft within 24 hours is not refused as a repeat.
  const emailed = await send(gail, "POST", SEND, {
    body: draft(subject),
    key: randomUUID(),
  });
  assert.equal(emailed.status, 200, emailed.body);
  assert.equal(emailed.json.status, "sent");
  assert.equal(mail.calls.length, 1);
  const after = await get(gail, SEND);
  assert.equal(after.status, 200, after.body);
  assert.deepEqual(
    after.json.announcements.map((a) => a.id),
    [emailed.json.id],
  );
  // The Home-only save's key stays its own kind for the send.
  const key = randomUUID();
  const again = await send(gail, "POST", SAVE_HOME, {
    body: draft("Another note. Soon", until(DAY)),
    key,
  });
  assert.equal(again.status, 200, again.body);
  expectError(
    await send(gail, "POST", SEND, {
      body: draft("Another note. Soon"),
      key,
    }),
    409,
    "conflict",
  );
  assert.equal(mail.calls.length, 1);
});
