import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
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
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { pruneAccessMarks } from "../../server/managed/access-mark-prune.mjs";
import { DEFAULT_CURSOR_TTL_MS } from "../../server/managed/cursors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

// DG-338: the change stream `GET /api/v1/events` over HTTP and PostgreSQL.
// Every event a stream sends passed the reader's own `event.subscribe`
// check at delivery time: another person's document never arrives, a
// reader whose grant was removed stops receiving, withheld types never
// arrive, a resume ID catches up, heartbeats keep the socket past its 15 s
// timeout, and a revoked or expired session ends the stream.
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
// Short bounds so the suite runs in seconds; the heartbeat stays the real
// guard of the server's 15 s socket timeout.
const LIMITS = {
  heartbeatMs: 2000,
  tailMs: 100,
  fallbackMs: 5000,
  recheckMs: 500,
};

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-events-db-"));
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

/** An open SSE connection: its parsed frames, and whether it has ended. */
function open(port, token, { lastEventId } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {
      Accept: "text/event-stream",
      ...(token ? { Cookie: `__Host-atlas_session=${token}` } : {}),
      ...(lastEventId ? { "Last-Event-ID": lastEventId } : {}),
    };
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path: "/api/v1/events",
        headers,
        agent: false,
      },
      (res) => {
        let text = "";
        const conn = {
          status: res.statusCode,
          headers: res.headers,
          ended: false,
          error: null,
          get text() {
            return text;
          },
          frames() {
            return text
              .split("\n\n")
              .slice(0, -1)
              .map((block) => {
                const frame = { comments: [] };
                for (const line of block.split("\n")) {
                  if (line.startsWith(":"))
                    frame.comments.push(line.slice(1).trim());
                  else {
                    const at = line.indexOf(": ");
                    frame[line.slice(0, at)] = line.slice(at + 2);
                  }
                }
                return frame;
              });
          },
          events() {
            return this.frames()
              .filter((f) => f.event)
              .map((f) => ({ sseId: f.id, ...JSON.parse(f.data) }));
          },
          lastId() {
            return this.frames()
              .filter((f) => f.id)
              .at(-1)?.id;
          },
          close() {
            req.destroy();
          },
          async until(predicate, ms, what) {
            const end = Date.now() + ms;
            while (!predicate(this)) {
              if (Date.now() > end)
                throw new Error(`Timed out waiting for ${what}: ${text}`);
              await new Promise((r) => setTimeout(r, 25));
            }
          },
        };
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => (conn.ended = true));
        res.on("close", () => (conn.ended = true));
        res.on("error", (error) => (conn.error = error));
        resolve(conn);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test("the change stream delivers only what each reader may read now, over PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_events_${randomUUID().replaceAll("-", "")}`;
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
  // owner: folder owner of Team. colleague: contributor of Team.
  // outsider: no access to Team at all.
  const owner = await employee("Owner"),
    colleague = await employee("Colleague"),
    outsider = await employee("Outsider");
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const grant = (who, role) => ({ principal: selection(who), role });
  const audit = () => ({
    actorId: owner.actor.id,
    action: "events.fixture",
    requestId: randomUUID(),
  });
  const team = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: audit(),
        name: "Team",
        ownerIds: [owner.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [colleague, "contributor"],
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
  const doc = (visibility) =>
    store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: team.id,
        ownerId: owner.actor.id,
        title: "Streamed",
        kind: "diagram",
        visibility,
        revision: {
          sourceBytes: Buffer.from("diagram: test\n"),
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: audit(),
      }),
    );
  const teamDoc = await doc("shared"),
    privateDoc = await doc("private");
  // One committed outbox event, as every command writes them.
  const emit = (type, resourceId) =>
    store.transaction((tx) =>
      tx.outbox.enqueue({ type, resourceId, requestId: randomUUID() }),
    );

  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const compose = (services, releaseVersion = null) =>
    composeManagedServices({
      services: { store: null, identity: configInput, cursorKeys, ...services },
      releaseVersion,
      seams: {
        store,
        oidcConfigurationFactory: async () => {
          throw new Error("no provider in this suite");
        },
        directory,
        eventStreamLimits: LIMITS,
      },
    });
  const identityOf = (composed) => ({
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
  });

  await t.test(
    "off by default: no setting, no hub, and the route answers 503 events-disabled",
    async (t) => {
      const off = compose({});
      t.after(() => off.close());
      assert.equal(off.dependencies.events, undefined);
      const port = await serve(t, {
        ...off.dependencies,
        identity: identityOf(off),
      });
      const response = await call(port, "/api/v1/events", {
        headers: { Cookie: `__Host-atlas_session=${owner.token}` },
      });
      assert.equal(response.status, 503, response.body);
      assert.equal(response.json.code, "events-disabled");
    },
  );

  const composed = compose({ eventStreamEnabled: true });
  t.after(() => composed.close());
  assert.equal(typeof composed.dependencies.events?.open, "function");
  const port = await serve(t, {
    ...composed.dependencies,
    identity: identityOf(composed),
  });
  const streams = [];
  const stream = async (who, options) => {
    const conn = await open(port, who?.token, options);
    streams.push(conn);
    t.after(() => conn.close());
    return conn;
  };
  const opened = (conn) =>
    conn.until((c) => c.frames().length >= 1, 5000, "the open frame");

  await t.test(
    "another person's document never reaches the stream; withheld types never arrive",
    async () => {
      const ownerStream = await stream(owner);
      const colleagueStream = await stream(colleague);
      const outsiderStream = await stream(outsider);
      for (const conn of [ownerStream, colleagueStream, outsiderStream]) {
        assert.equal(conn.status, 200);
        assert.match(conn.headers["content-type"], /^text\/event-stream/);
        await opened(conn);
      }
      await emit("document.changed", privateDoc.id);
      await emit("folder.policy.changed", team.id);
      await emit("access.revoked", teamDoc.id);
      await emit("document.changed", teamDoc.id);
      await ownerStream.until(
        (c) => c.events().length >= 2,
        5000,
        "the owner's two events",
      );
      await colleagueStream.until(
        (c) => c.events().length >= 1,
        5000,
        "the colleague's event",
      );
      // A full fallback interval more: anything else would have arrived.
      await pause(LIMITS.fallbackMs + 500);
      assert.deepEqual(
        ownerStream.events().map((e) => [e.type, e.resourceId]),
        [
          ["document.changed", privateDoc.id],
          ["document.changed", teamDoc.id],
        ],
      );
      assert.deepEqual(
        colleagueStream.events().map((e) => [e.type, e.resourceId]),
        [["document.changed", teamDoc.id]],
      );
      assert.deepEqual(outsiderStream.events(), []);
      for (const conn of [ownerStream, colleagueStream, outsiderStream]) {
        assert.doesNotMatch(
          conn.text,
          /folder\.policy\.changed|access\.revoked/,
        );
        if (conn !== ownerStream)
          assert.ok(!conn.text.includes(privateDoc.id), "a private document");
        // Resume IDs are sealed, never outbox sequences.
        for (const frame of conn.frames())
          if (frame.id) assert.doesNotMatch(frame.id, /^\d+$/);
      }
      for (const conn of [ownerStream, colleagueStream, outsiderStream])
        conn.close();
    },
  );

  await t.test(
    "DG-339: inbox.changed reaches only the person it names; naming no one, no one",
    async () => {
      const ownerStream = await stream(owner);
      const colleagueStream = await stream(colleague);
      const outsiderStream = await stream(outsider);
      for (const conn of [ownerStream, colleagueStream, outsiderStream])
        await opened(conn);
      await emit("inbox.changed", colleague.actor.id);
      await emit("inbox.changed", null);
      await emit("inbox.changed", outsider.actor.id);
      await colleagueStream.until(
        (c) => c.events().length >= 1,
        5000,
        "the colleague's inbox notice",
      );
      await outsiderStream.until(
        (c) => c.events().length >= 1,
        5000,
        "the outsider's inbox notice",
      );
      // A full fallback interval more: anything else would have arrived.
      await pause(LIMITS.fallbackMs + 500);
      assert.deepEqual(
        colleagueStream.events().map((e) => [e.type, e.resourceId]),
        [["inbox.changed", colleague.actor.id]],
      );
      assert.deepEqual(
        outsiderStream.events().map((e) => [e.type, e.resourceId]),
        [["inbox.changed", outsider.actor.id]],
      );
      // The owner of the folder and documents is nobody's inbox but theirs.
      assert.deepEqual(ownerStream.events(), []);
      assert.match(colleagueStream.text, /event: inbox\.changed\n/);
      assert.ok(!colleagueStream.text.includes(outsider.actor.id));
      assert.ok(!outsiderStream.text.includes(colleague.actor.id));
      for (const conn of [ownerStream, colleagueStream, outsiderStream])
        conn.close();
    },
  );

  await t.test(
    "a resume ID catches up after the last delivered event; a foreign or forged one is 400",
    async () => {
      const first = await stream(colleague);
      await opened(first);
      await emit("document.changed", teamDoc.id);
      await first.until((c) => c.events().length >= 1, 5000, "one event");
      const resumeId = first.lastId();
      first.close();
      await emit("document.changed", teamDoc.id);
      await emit("document.changed", privateDoc.id);
      await emit("document.changed", teamDoc.id);
      const resumed = await stream(colleague, { lastEventId: resumeId });
      assert.equal(resumed.status, 200);
      await resumed.until((c) => c.events().length >= 2, 5000, "catch-up");
      await pause(500);
      assert.deepEqual(
        resumed.events().map((e) => e.resourceId),
        [teamDoc.id, teamDoc.id],
      );
      resumed.close();
      // Another person's resume ID, and a forged one, are refused.
      const foreign = await call(port, "/api/v1/events", {
        headers: {
          Cookie: `__Host-atlas_session=${outsider.token}`,
          "Last-Event-ID": resumeId,
        },
      });
      assert.equal(foreign.status, 400, foreign.body);
      assert.equal(foreign.json.code, "invalid-cursor");
      const forged = await call(port, "/api/v1/events", {
        headers: {
          Cookie: `__Host-atlas_session=${colleague.token}`,
          "Last-Event-ID": "12",
        },
      });
      assert.equal(forged.status, 400, forged.body);
      assert.equal(forged.json.code, "invalid-cursor");
      const anonymous = await call(port, "/api/v1/events");
      assert.equal(anonymous.status, 401);
    },
  );

  await t.test(
    "heartbeats keep a quiet stream open past the 15 s socket timeout",
    async () => {
      const quiet = await stream(outsider);
      await opened(quiet);
      await pause(16500);
      assert.equal(quiet.ended, false, "the stream is still open");
      const beats = quiet
        .frames()
        .filter((f) => f.comments.includes("heartbeat"));
      assert.ok(beats.length >= 7, `heartbeats: ${beats.length}`);
      quiet.close();
    },
  );

  await t.test(
    "a reader whose grant is removed stops receiving at the next event",
    async () => {
      const ownerStream = await stream(owner);
      const colleagueStream = await stream(colleague);
      await opened(ownerStream);
      await opened(colleagueStream);
      await emit("document.changed", teamDoc.id);
      await colleagueStream.until(
        (c) => c.events().length >= 1,
        5000,
        "the event before revocation",
      );
      // DG-339: the grant change below withholds every older event from
      // every reader, so the owner's copy must have arrived before it.
      await ownerStream.until(
        (c) => c.events().length >= 1,
        5000,
        "the owner's event before revocation",
      );
      const folder = await store.read((tx) => tx.folders.get(team.id));
      const revoked = await call(port, `/api/v1/folders/${team.id}/grants`, {
        method: "PUT",
        headers: {
          Cookie: `__Host-atlas_session=${owner.token}`,
          Origin: ORIGIN,
          "X-CSRF-Token": owner.csrf,
          "Content-Type": "application/json",
          "If-Match": aggregateEtag({
            tenantId,
            kind: "folder",
            id: folder.id,
            version: String(folder.version),
          }),
        },
        body: JSON.stringify({
          accessMode: "restricted",
          owners: [selection(owner)],
          grants: [grant(owner, "folder-owner")],
        }),
      });
      assert.equal(revoked.status, 200, revoked.body);
      await emit("document.changed", teamDoc.id);
      await ownerStream.until(
        (c) => c.events().length >= 2,
        5000,
        "the owner's event after revocation",
      );
      await pause(LIMITS.fallbackMs + 500);
      assert.equal(
        colleagueStream.events().length,
        1,
        "nothing after the grant was removed",
      );
      assert.doesNotMatch(colleagueStream.text, /folder\.policy\.changed/);
      assert.doesNotMatch(ownerStream.text, /folder\.policy\.changed/);
      ownerStream.close();
      colleagueStream.close();
    },
  );

  // DG-339 (event time, owner decision 2026-11-12): a reader is shown only
  // events written after their access began, live and on resume.
  const tagged = async (resourceId) => {
    const requestId = randomUUID();
    await store.transaction((tx) =>
      tx.outbox.enqueue({
        type: "document.changed",
        resourceId,
        requestId,
      }),
    );
    return requestId;
  };
  /** A restricted folder only `owner` holds, with one shared document. */
  const lateFolder = async (name) => {
    const folder = await store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: audit(),
          name,
          ownerIds: [owner.actor.id],
          accessMode: "restricted",
        });
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: owner.actor.objectId,
          role: "folder-owner",
        });
        return f;
      },
      { policyMutation: true },
    );
    const document = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: folder.id,
        ownerId: owner.actor.id,
        title: "Late",
        kind: "diagram",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from("diagram: late\n"),
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: audit(),
      }),
    );
    return { folder, document };
  };
  const addGrant = (tx, folderId, principalType, objectId) =>
    tx.grants.add({
      folderId,
      tenantId,
      principalType,
      objectId,
      role: "contributor",
    });
  const requestIds = (conn) => conn.events().map((e) => e.requestId);

  await t.test(
    "event time: a resume ID taken before a grant replays no event from before it",
    async () => {
      const newcomer = await employee("Newcomer");
      const { folder, document } = await lateFolder("Late resume");
      const first = await stream(newcomer);
      await opened(first);
      const resumeId = first.lastId();
      first.close();
      const before = await tagged(document.id);
      await store.transaction(
        (tx) => addGrant(tx, folder.id, "user", newcomer.actor.objectId),
        { policyMutation: true },
      );
      const after = await tagged(document.id);
      const resumed = await stream(newcomer, { lastEventId: resumeId });
      assert.equal(resumed.status, 200);
      // The catch-up is one ascending scan: the older event would come
      // first, so once the newer one is here nothing older is pending.
      await resumed.until(
        (c) => requestIds(c).includes(after),
        5000,
        "the event after the grant",
      );
      await pause(500);
      assert.deepEqual(requestIds(resumed), [after]);
      assert.ok(!resumed.text.includes(before), "the event before the grant");
      resumed.close();
    },
  );

  await t.test(
    "event time: a stream open before a grant receives no event committed before it",
    async () => {
      const newcomer = await employee("Live newcomer");
      const { folder, document } = await lateFolder("Late live");
      const live = await stream(newcomer);
      await opened(live);
      // The event commits while the grant's policy transaction holds the
      // policy state lock: every scan that can see it waits for the grant
      // to commit, so it is judged with the grant in place.
      const before = randomUUID();
      await store.transaction(
        async (tx) => {
          await addGrant(tx, folder.id, "user", newcomer.actor.objectId);
          const written = await db.query(
            "WITH c AS (UPDATE event_clock SET sequence=sequence+1 WHERE singleton=true RETURNING sequence) INSERT INTO event_outbox(sequence,id,type,resource_id,request_id) SELECT c.sequence,$1,'document.changed',$2,$3 FROM c RETURNING sequence",
            [randomUUID(), document.id, before],
          );
          assert.equal(written.rowCount, 1);
        },
        { policyMutation: true },
      );
      const after = await tagged(document.id);
      await live.until(
        (c) => requestIds(c).includes(after),
        5000,
        "the event after the grant",
      );
      await pause(500);
      assert.deepEqual(requestIds(live), [after]);
      assert.ok(!live.text.includes(before), "the event before the grant");
      live.close();
    },
  );

  await t.test(
    "event time: new directory group evidence replays no event from before it",
    async () => {
      const member = await employee("Group member");
      const group = randomUUID();
      const { folder, document } = await lateFolder("Late group");
      await store.transaction((tx) => addGrant(tx, folder.id, "group", group), {
        policyMutation: true,
      });
      const first = await stream(member);
      await opened(first);
      const resumeId = first.lastId();
      first.close();
      const before = await tagged(document.id);
      // The identity's re-check stores the new group evidence on the session
      // (outside the policy epoch); the session's actor carries it from then.
      await db.query(
        "UPDATE sessions SET eligibility_checked_at=now(),eligibility_identity_version='1',eligibility_group_ids=$1::jsonb WHERE id=$2",
        [JSON.stringify([group]), member.actor.sessionId],
      );
      member.actor.groupIds = [group];
      const after = await tagged(document.id);
      const resumed = await stream(member, { lastEventId: resumeId });
      assert.equal(resumed.status, 200);
      await resumed.until(
        (c) => requestIds(c).includes(after),
        5000,
        "the event after the group evidence",
      );
      await pause(500);
      assert.deepEqual(requestIds(resumed), [after]);
      assert.ok(!resumed.text.includes(before), "the event before the group");
      resumed.close();
    },
  );

  await t.test(
    "event time: the per-person session mark concerns only that person",
    async () => {
      // A new session row writes a mark for its own person only, so it
      // withholds nothing from another reader. (A real sign-in also moves
      // the policy epoch, whose mark concerns everyone.)
      const first = await stream(owner);
      await opened(first);
      const resumeId = first.lastId();
      first.close();
      const before = await tagged(teamDoc.id);
      await employee("Bystander");
      const after = await tagged(teamDoc.id);
      const resumed = await stream(owner, { lastEventId: resumeId });
      await resumed.until(
        (c) => requestIds(c).includes(after),
        5000,
        "both events",
      );
      await pause(500);
      assert.deepEqual(requestIds(resumed), [before, after]);
      resumed.close();
    },
  );

  await t.test(
    "event time: pruning access marks changes no reader's events at a resume ID",
    async () => {
      // DG-339 (event-time refinements): marks that are not the newest of
      // their group are deleted; the newest tenant-wide mark and each
      // person's newest stay, so every fence is unchanged.
      const reader = await employee("Pruned reader");
      const { folder, document } = await lateFolder("Pruned");
      await store.transaction(
        (tx) => addGrant(tx, folder.id, "user", reader.actor.objectId),
        { policyMutation: true },
      );
      const resumeIdOf = async (who) => {
        const conn = await stream(who);
        await opened(conn);
        const id = conn.lastId();
        conn.close();
        return id;
      };
      const readerResume = await resumeIdOf(reader),
        ownerResume = await resumeIdOf(owner);
      // A person mark: a new session of that person (a sign-in's own row).
      const personMark = (who) =>
        store.transaction((tx) =>
          tx.sessions.create({
            subjectId: who.actor.id,
            tokenHash: sha(opaque()),
            csrfHash: sha(opaque()),
            absoluteExpiresAt: new Date(Date.now() + 3600000),
            idleExpiresAt: new Date(Date.now() + 3600000),
          }),
        );
      // A tenant-wide mark: a policy epoch advance (a new folder; it writes
      // no event a reader is sent).
      const tenantMark = (name) =>
        store.transaction(
          (tx) =>
            tx.folders.create({
              audit: audit(),
              name,
              ownerIds: [owner.actor.id],
              accessMode: "restricted",
            }),
          { policyMutation: true },
        );
      const e1 = await tagged(document.id);
      await tenantMark("Prune mark 1");
      const e2 = await tagged(document.id);
      await personMark(reader);
      const e3 = await tagged(document.id);
      await tenantMark("Prune mark 2");
      const e4 = await tagged(document.id);
      await personMark(reader);
      const e5 = await tagged(document.id);
      await employee("Prune bystander");
      const e6 = await tagged(document.id);
      const replay = async (who, resumeId) => {
        const conn = await stream(who, { lastEventId: resumeId });
        assert.equal(conn.status, 200);
        await conn.until(
          (c) => requestIds(c).includes(e6),
          5000,
          "the newest event",
        );
        await pause(500);
        conn.close();
        return requestIds(conn);
      };
      // The reader's newest mark (after e4) is newer than the newest
      // tenant-wide one (after e3); the owner's newest is its first session.
      const readerBefore = await replay(reader, readerResume),
        ownerBefore = await replay(owner, ownerResume);
      assert.deepEqual(readerBefore, [e5, e6]);
      assert.deepEqual(ownerBefore, [e4, e5, e6]);
      assert.ok(![e1, e2, e3].some((id) => readerBefore.includes(id)));

      const marks = async () =>
        (
          await db.query(
            "SELECT id,clock_sequence::text AS clock,subject_id FROM access_marks ORDER BY clock_sequence,id",
          )
        ).rows;
      const all = await marks();
      const newest = new Map();
      for (const mark of all) {
        const group = mark.subject_id ?? "tenant";
        const held = newest.get(group);
        if (
          !held ||
          BigInt(mark.clock) > BigInt(held.clock) ||
          (BigInt(mark.clock) === BigInt(held.clock) && mark.id > held.id)
        )
          newest.set(group, mark);
      }
      assert.ok(all.length > newest.size + 3, "old marks to prune");
      // Every mark is older than the cutoff here, so only the newest of
      // each group may stay.
      const result = await pruneAccessMarks({
        store,
        clock: () => Date.now() + 2 * DEFAULT_CURSOR_TTL_MS,
      });
      assert.equal(result.pruned, all.length - newest.size);
      const kept = await marks();
      assert.deepEqual(
        kept.map((m) => m.id).sort(),
        [...newest.values()].map((m) => m.id).sort(),
      );
      // Nothing more to prune.
      assert.deepEqual(
        await pruneAccessMarks({
          store,
          clock: () => Date.now() + 2 * DEFAULT_CURSOR_TTL_MS,
        }),
        { pruned: 0 },
      );
      // The same resume IDs, still presentable, replay the same events.
      assert.deepEqual(await replay(reader, readerResume), readerBefore);
      assert.deepEqual(await replay(owner, ownerResume), ownerBefore);
      // A mark recorded within a resume ID's lifetime is kept.
      await personMark(reader);
      assert.deepEqual(await pruneAccessMarks({ store }), { pruned: 0 });
      // The database keeps the newest mark of every group and still
      // refuses changing or truncating marks.
      await assert.rejects(
        db.query("DELETE FROM access_marks WHERE subject_id IS NULL"),
        /newest access mark/,
      );
      await assert.rejects(
        db.query("DELETE FROM access_marks WHERE subject_id=$1", [
          owner.actor.id,
        ]),
        /newest access mark/,
      );
      await assert.rejects(
        db.query("UPDATE access_marks SET clock_sequence=0"),
        /immutable record/,
      );
      await assert.rejects(
        db.query("TRUNCATE access_marks"),
        /immutable record/,
      );
      assert.equal((await marks()).length, kept.length + 1);
    },
  );

  await t.test(
    "DG-339: a release is announced once, to every signed-in reader, however often and on however many servers it starts",
    async () => {
      const announced = async () =>
        (
          await db.query(
            "SELECT version FROM release_announcements ORDER BY announced_at,version",
          )
        ).rows.map((r) => r.version);
      const releaseEvents = async () =>
        (
          await db.query(
            "SELECT resource_id FROM event_outbox WHERE type='release.available' ORDER BY sequence",
          )
        ).rows;
      // One server start of `version`: composing, then the start's
      // background announcement (start.mjs).
      const start = async (version) => {
        const server = compose({}, version);
        try {
          return await server.announceRelease();
        } finally {
          await server.close();
        }
      };
      const readers = [
        await stream(owner),
        await stream(colleague),
        await stream(outsider),
      ];
      for (const conn of readers) await opened(conn);
      assert.deepEqual(await announced(), []);
      // Without a release name (development) nothing is announced.
      assert.deepEqual(await start(null), {
        announced: false,
        skipped: "unconfigured",
      });
      assert.deepEqual(await releaseEvents(), []);
      // Two starts of one version: one record, one event.
      assert.deepEqual(await start("1.261112.1"), { announced: true });
      assert.deepEqual(await start("1.261112.1"), { announced: false });
      assert.deepEqual(await announced(), ["1.261112.1"]);
      assert.equal((await releaseEvents()).length, 1);
      // Two replicas starting a new version at the same time: one more.
      const both = await Promise.all([
        start("1.261112.2"),
        start("1.261112.2"),
      ]);
      assert.deepEqual(
        both.map((r) => r.announced).sort(),
        [false, true],
        JSON.stringify(both),
      );
      assert.deepEqual(await announced(), ["1.261112.1", "1.261112.2"]);
      assert.deepEqual(await releaseEvents(), [
        { resource_id: null },
        { resource_id: null },
      ]);
      // An announced release is a permanent record.
      await assert.rejects(
        db.query("DELETE FROM release_announcements"),
        /immutable record/,
      );
      // Every signed-in reader, with or without access to anything, gets
      // both notices, naming no resource and carrying nothing else.
      for (const conn of readers)
        await conn.until(
          (c) => c.events().length >= 2,
          5000,
          "both release notices",
        );
      await pause(LIMITS.fallbackMs + 500);
      for (const conn of readers) {
        const events = conn.events();
        assert.deepEqual(
          events.map((e) => [e.type, e.resourceId]),
          [
            ["release.available", null],
            ["release.available", null],
          ],
        );
        for (const { sseId, ...event } of events) {
          assert.ok(sseId);
          assert.deepEqual(Object.keys(event).sort(), [
            "id",
            "occurredAt",
            "requestId",
            "resourceId",
            "type",
          ]);
        }
        conn.close();
      }
    },
  );

  // DG-339 (owner decisions 2026-11-13, "Live lock notice" and "Only
  // editors"): every change of a document's lock holder is announced as
  // lock.changed, only to the people who see the holder in GET .../lock (its
  // editors); a renewal (the holder's heartbeat), a read of the lock and a
  // takeover request announce nothing.
  await t.test(
    "lock.changed reaches the document's editors on acquire, release, hand-over and takeover; a renewal writes none; readers, an outsider and a removed or demoted editor get nothing",
    async () => {
      const { folder, document } = await lateFolder("Locks");
      const first = await employee("First editor"),
        second = await employee("Second editor"),
        leaving = await employee("Leaving editor"),
        demoted = await employee("Demoted editor"),
        reader = await employee("Folder reader"),
        sharer = await employee("Asset reader");
      const documentId = document.id;
      await store.transaction(
        async (tx) => {
          for (const who of [first, second, leaving, demoted])
            await addGrant(tx, folder.id, "user", who.actor.objectId);
          // A plain folder reader: outside a Personal area they read only
          // what is published.
          await tx.grants.add({
            folderId: folder.id,
            tenantId,
            principalType: "user",
            objectId: reader.actor.objectId,
            role: "reader",
          });
          // A reader through the document's own grant (DG-301), who reads
          // its drafts but may not edit it.
          await tx.query(
            "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'reader')",
            [randomUUID(), documentId, tenantId, sharer.actor.objectId],
          );
          await tx.query(
            "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
            [documentId, tenantId],
          );
        },
        { policyMutation: true },
      );
      const locks = composed.dependencies.locks;
      const notices = (conn) =>
        conn
          .events()
          .filter(
            (e) => e.type === "lock.changed" && e.resourceId === documentId,
          );
      const written = async () =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM event_outbox WHERE type = 'lock.changed' AND resource_id = $1",
            [documentId],
          )
        ).rows[0].n;
      const reach = (conn, n, what) =>
        conn.until((c) => notices(c).length >= n, 5000, what);

      const ownerStream = await stream(owner);
      const outsiderStream = await stream(outsider);
      const leavingStream = await stream(leaving);
      const demotedStream = await stream(demoted);
      const readerStream = await stream(reader);
      const sharerStream = await stream(sharer);
      for (const conn of [
        ownerStream,
        outsiderStream,
        leavingStream,
        demotedStream,
        readerStream,
        sharerStream,
      ])
        await opened(conn);

      // Acquire: one notice.
      await locks.acquire({
        actor: first.actor,
        documentId,
        requestId: randomUUID(),
      });
      assert.equal(await written(), 1, "the acquire wrote one notice");
      await reach(ownerStream, 1, "the owner's acquire notice");
      await reach(leavingStream, 1, "an editor's acquire notice");

      // Renewal (the heartbeat) and a read of the lock: nothing.
      await locks.acquire({
        actor: first.actor,
        documentId,
        requestId: randomUUID(),
      });
      await locks.get({ actor: owner.actor, documentId });
      assert.equal(await written(), 1, "a renewal and a read wrote nothing");

      // Release: one notice.
      await locks.release({ actor: first.actor, documentId });
      assert.equal(await written(), 2, "the release wrote one notice");

      // Hand-over: the request writes nothing, the hand-over one notice.
      await locks.acquire({
        actor: first.actor,
        documentId,
        requestId: randomUUID(),
      });
      await locks.requestTakeover({ actor: second.actor, documentId });
      assert.equal(await written(), 3, "a takeover request wrote nothing");
      await locks.answer({
        actor: first.actor,
        documentId,
        requestedBy: second.actor.id,
        handOver: true,
        requestId: randomUUID(),
      });
      assert.equal(await written(), 4, "the hand-over wrote one notice");

      // Takeover of the second editor's lapsed lock: one notice.
      await db.query(
        "UPDATE editing_locks SET acquired_at = now() - make_interval(secs => 300), heartbeat_at = now() - make_interval(secs => 180), expires_at = now() - make_interval(secs => 60) WHERE document_id = $1",
        [documentId],
      );
      await locks.takeover({
        actor: first.actor,
        documentId,
        requestId: randomUUID(),
      });
      assert.equal(await written(), 5, "the takeover wrote one notice");

      for (const conn of [ownerStream, leavingStream, demotedStream])
        await reach(conn, 5, "an editor's five notices");
      // The asset reader reads the draft (a document.changed reaches them),
      // yet sees no holder in GET .../lock, so got no lock.changed.
      await emit("document.changed", documentId);
      await sharerStream.until(
        (c) =>
          c
            .events()
            .some(
              (e) =>
                e.type === "document.changed" && e.resourceId === documentId,
            ),
        5000,
        "the asset reader's document.changed",
      );
      // DG-339: the grant change below withholds every older event from
      // every reader, so the owner's copy must have arrived before it.
      await ownerStream.until(
        (c) => c.events().some((e) => e.type === "document.changed"),
        5000,
        "the owner's document.changed",
      );

      // One editor loses access, another becomes a reader; the next change
      // reaches the remaining editors only.
      const current = await store.read((tx) => tx.folders.get(folder.id));
      const changed = await call(port, `/api/v1/folders/${folder.id}/grants`, {
        method: "PUT",
        headers: {
          Cookie: `__Host-atlas_session=${owner.token}`,
          Origin: ORIGIN,
          "X-CSRF-Token": owner.csrf,
          "Content-Type": "application/json",
          "If-Match": aggregateEtag({
            tenantId,
            kind: "folder",
            id: current.id,
            version: String(current.version),
          }),
        },
        body: JSON.stringify({
          accessMode: "restricted",
          owners: [selection(owner)],
          grants: [
            grant(owner, "folder-owner"),
            grant(first, "contributor"),
            grant(second, "contributor"),
            grant(demoted, "reader"),
            grant(reader, "reader"),
          ],
        }),
      });
      assert.equal(changed.status, 200, changed.body);
      await locks.release({ actor: first.actor, documentId });
      assert.equal(await written(), 6, "the last release wrote one notice");
      await reach(ownerStream, 6, "the owner's notice after the change");
      await pause(LIMITS.fallbackMs + 500);
      assert.equal(notices(ownerStream).length, 6, "one notice per change");
      assert.equal(
        notices(leavingStream).length,
        5,
        "nothing after the editor's grant was removed",
      );
      assert.equal(
        notices(demotedStream).length,
        5,
        "nothing after the editor became a reader",
      );
      assert.deepEqual(notices(readerStream), [], "nothing to a reader");
      assert.deepEqual(
        notices(sharerStream),
        [],
        "nothing to a reader of the drafts",
      );
      assert.deepEqual(notices(outsiderStream), [], "nothing to an outsider");
      for (const conn of [
        ownerStream,
        outsiderStream,
        leavingStream,
        demotedStream,
        readerStream,
        sharerStream,
      ])
        conn.close();
    },
  );

  await t.test("a revoked session ends the stream", async () => {
    const leaver = await employee("Leaver");
    const conn = await stream(leaver);
    await opened(conn);
    actors.delete(leaver.token);
    await db.query("UPDATE sessions SET revoked_at=now() WHERE id=$1", [
      leaver.actor.sessionId,
    ]);
    await conn.until((c) => c.ended, 5000, "the stream to end");
    // Reconnecting is refused and the cookie cleared.
    const again = await call(port, "/api/v1/events", {
      headers: { Cookie: `__Host-atlas_session=${leaver.token}` },
    });
    assert.equal(again.status, 401);
    assert.match(String(again.headers["set-cookie"]), /atlas_session=;/);
  });

  await t.test(
    "the stream ends when the session evidence expires",
    async () => {
      const brief = await employee("Brief");
      brief.actor.expiresAt = Date.now() + 2500;
      brief.actor.writableUntil = brief.actor.expiresAt;
      const conn = await stream(brief);
      await opened(conn);
      assert.equal(conn.ended, false);
      await conn.until((c) => c.ended, 6000, "the stream to end at expiry");
    },
  );

  // Every closed connection released its stream slot.
  for (const conn of streams) conn.close();
  const deadline = Date.now() + 5000;
  while (composed.dependencies.events.size().reserved && Date.now() < deadline)
    await pause(25);
  assert.deepEqual(composed.dependencies.events.size(), {
    streams: 0,
    reserved: 0,
  });
});
