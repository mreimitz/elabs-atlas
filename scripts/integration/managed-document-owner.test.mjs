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
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createEventServices } from "../../server/managed/event-services.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

// DG-73: the one document owner-change path over HTTP and PostgreSQL, and the
// per-reader filtering of the event it emits. DG-276: a shared document's own
// owner hands it over too (in a shared folder and in Public, where that owner
// is only a reader), and the new owner is told in the inbox.
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 6).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-owner-db-"));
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

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers.etag, undefined);
}

test("document owner changes run through one audited, filtered path on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_owner_${randomUUID().replaceAll("-", "")}`;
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
  // owner: folder owner of Team. colleague: contributor. reader: reader.
  // former: contributor who owns documents, later loses folder access.
  // outsider: no access to Team at all.
  const owner = await employee("Owner"),
    colleague = await employee("Colleague"),
    reader = await employee("Reader"),
    former = await employee("Former"),
    outsider = await employee("Outsider");
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const grant = (who, role) => ({ principal: selection(who), role });
  const audit = () => ({
    actorId: owner.actor.id,
    action: "owner.fixture",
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
        [reader, "reader"],
        [former, "contributor"],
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
  async function doc(ownerId, visibility = "shared", folderId = team.id) {
    return store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId,
        title: "Owned",
        kind: "diagram",
        visibility,
        revision: {
          sourceBytes: Buffer.from("diagram: test\n"),
          actorId: ownerId,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: audit(),
      }),
    );
  }
  const shared = await doc(former.actor.id),
    kept = await doc(former.actor.id),
    privateDoc = await doc(owner.actor.id, "private");
  // DG-276: Public and its Assets folder as ensurePublicArea provisions them
  // (a steward owns the area, everyone signed in reads it). `colleague` owns a
  // diagram there while only a reader of Public, and a diagram in Team.
  const steward = await employee("Steward");
  const diagrams = await store.transaction(
    async (tx) => {
      const stewardGrant = () => ({
        id: randomUUID(),
        role: "folder-owner",
        principal: selection(steward),
      });
      const root = await tx.folders.createPublicRoot({
        ownerId: steward.actor.id,
        grants: [
          stewardGrant(),
          {
            id: randomUUID(),
            role: "reader",
            principal: {
              tenantId,
              type: "everyone-signed-in",
              objectId: tenantId,
            },
          },
        ],
        tenantId,
        audit: audit(),
      });
      return (
        await tx.folders.createSlotChild({
          parentId: root.value.id,
          slot: "public-assets",
          name: "Assets",
          ownerId: steward.actor.id,
          grants: [stewardGrant()],
          tenantId,
          audit: audit(),
        })
      ).value;
    },
    { policyMutation: true },
  );
  const publicDoc = await doc(colleague.actor.id, "shared", diagrams.id),
    teamDoc = await doc(colleague.actor.id);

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
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
    },
  });
  t.after(() => composed.close());
  assert.equal(
    typeof composed.dependencies.writes.setDocumentOwner,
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
        const actor = actors.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
  });
  const events = createEventServices({ store, tenantId });

  const headers = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    "Content-Type": "application/json",
    ...extra,
  });
  const send = (method, path, who, body, extra = {}) => {
    const text = JSON.stringify(body);
    const all = headers(who, extra);
    for (const [key, value] of Object.entries(extra))
      if (value === undefined) delete all[key];
    return call(port, path, {
      method,
      headers: { ...all, "Content-Length": Buffer.byteLength(text) },
      body: text,
    });
  };
  const get = (path, who) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  const etag = (kind, row) =>
    aggregateEtag({ tenantId, kind, id: row.id, version: String(row.version) });
  const current = (id) => store.read((tx) => tx.documents.get(id));
  const setOwner = (who, documentId, assignee, ifMatch, extra = {}) =>
    send(
      "PUT",
      `/api/v1/documents/${documentId}/owner`,
      who,
      { owner: selection(assignee) },
      { "If-Match": ifMatch, ...extra },
    );
  async function snapshot() {
    return (
      await db.query(
        "SELECT (SELECT jsonb_agg(jsonb_build_object('id',id,'owner',owner_id,'version',version) ORDER BY id) FROM documents) AS documents,(SELECT count(*)::text FROM audit) AS audit,(SELECT count(*)::text FROM event_outbox) AS events,(SELECT epoch::text FROM policy_state) AS epoch",
      )
    ).rows[0];
  }
  const sequence = async () =>
    (await db.query("SELECT sequence::text AS s FROM event_clock")).rows[0].s;
  const remove = (who, documentId, ifMatch) => {
    const all = headers(who, { "If-Match": ifMatch });
    delete all["Content-Type"];
    return call(port, `/api/v1/documents/${documentId}`, {
      method: "DELETE",
      headers: all,
    });
  };
  const visible = async (who, after) =>
    (await events.listVisible({ actor: who.actor, after, limit: 100 })).items;

  await t.test(
    "no authority, unknown, private and unreadable documents are one non-leaking 404 that writes nothing",
    async () => {
      const before = await snapshot();
      const refusals = [];
      // `former` owns `shared` and, since DG-276, may hand it over: no refusal.
      for (const who of [colleague, reader, outsider])
        refusals.push(
          await setOwner(who, shared.id, colleague, etag("document", shared)),
        );
      refusals.push(
        await setOwner(
          owner,
          randomUUID(),
          colleague,
          etag("document", shared),
        ),
        await setOwner(
          owner,
          privateDoc.id,
          colleague,
          etag("document", privateDoc),
        ),
        // An assignee who cannot read the folder: ownership never widens access.
        await setOwner(owner, shared.id, outsider, etag("document", shared)),
      );
      for (const response of refusals) assertError(response, 404, "not-found");
      const bodies = new Set(
        refusals.map((r) => JSON.stringify({ ...r.json, requestId: 0 })),
      );
      assert.equal(bodies.size, 1, "every refusal has the same body");
      // Strict body and Origin/CSRF happen before any service.
      assertError(
        await send(
          "PUT",
          `/api/v1/documents/${shared.id}/owner`,
          owner,
          { owner: selection(colleague), extra: true },
          { "If-Match": etag("document", shared) },
        ),
        400,
        "invalid-request",
      );
      assertError(
        await setOwner(owner, shared.id, colleague, etag("document", shared), {
          Origin: "https://evil.example",
        }),
        403,
        "csrf-invalid",
      );
      assertError(
        await setOwner(owner, shared.id, colleague, etag("document", shared), {
          "X-CSRF-Token": colleague.csrf,
        }),
        403,
        "csrf-invalid",
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test("stale and missing If-Match are 412 and 428", async () => {
    const before = await snapshot();
    assertError(
      await setOwner(
        owner,
        shared.id,
        colleague,
        etag("document", { ...shared, version: Number(shared.version) + 7 }),
      ),
      412,
      "precondition-failed",
    );
    assertError(
      await setOwner(owner, shared.id, colleague, undefined),
      428,
      "precondition-required",
    );
    assert.deepEqual(await snapshot(), before);
  });

  let changeRequestId;
  await t.test(
    "the folder owner reassigns: one audit record, one change event, one inbox notice for the new owner, one epoch advance",
    async () => {
      const before = await snapshot(),
        after = await sequence();
      const response = await setOwner(
        owner,
        shared.id,
        colleague,
        etag("document", shared),
      );
      assert.equal(response.status, 200, response.body);
      validateManagedModel("Document", response.json);
      assert.equal(response.json.ownerId, colleague.actor.id);
      const fresh = await current(shared.id);
      assert.equal(response.headers.etag, etag("document", fresh));
      assert.equal(BigInt(fresh.version), BigInt(shared.version) + 1n);
      const done = await snapshot();
      assert.equal(BigInt(done.epoch), BigInt(before.epoch) + 1n);
      assert.equal(Number(done.audit), Number(before.audit) + 1);
      // The change writes one `document.changed`; DG-276 then tells the new
      // owner in the inbox, which (DG-339) writes one `inbox.changed` naming
      // only them, in its own transaction after the commit.
      assert.equal(Number(done.events), Number(before.events) + 2);
      const rows = (
        await db.query(
          "SELECT action,actor_id,resource_id,resource_version::text AS v,request_id,details FROM audit WHERE action='document.owner.manage'",
        )
      ).rows;
      assert.equal(rows.length, 1);
      assert.deepEqual(
        { ...rows[0], request_id: undefined },
        {
          action: "document.owner.manage",
          actor_id: owner.actor.id,
          resource_id: shared.id,
          v: String(fresh.version),
          request_id: undefined,
          details: { ownerId: colleague.actor.id, was: former.actor.id },
        },
      );
      changeRequestId = rows[0].request_id;
      const emitted = (
        await db.query(
          "SELECT type,resource_id,request_id FROM event_outbox WHERE sequence>$1 ORDER BY sequence",
          [after],
        )
      ).rows;
      assert.equal(emitted.length, 2, JSON.stringify(emitted));
      assert.deepEqual(emitted[0], {
        type: "document.changed",
        resource_id: shared.id,
        request_id: changeRequestId,
      });
      // The inbox notice names the new owner alone and carries a request ID
      // of its own, so it reveals neither the document nor the change.
      assert.equal(emitted[1].type, "inbox.changed");
      assert.equal(emitted[1].resource_id, colleague.actor.id);
      assert.match(emitted[1].request_id, /^inbox-[0-9a-f-]{36}$/);
      assert.deepEqual(
        (
          await db.query(
            "SELECT recipient_id,actor_id FROM notification_entries WHERE event='owner-handover' AND document_id=$1",
            [shared.id],
          )
        ).rows,
        [{ recipient_id: colleague.actor.id, actor_id: owner.actor.id }],
      );
      // The old ETag is now stale.
      assertError(
        await setOwner(owner, shared.id, reader, etag("document", shared)),
        412,
        "precondition-failed",
      );
    },
  );

  await t.test(
    "concurrent owner changes under one ETag: exactly one wins, the other is 412",
    async () => {
      const base = await current(shared.id),
        before = await snapshot();
      const results = await Promise.all([
        setOwner(owner, shared.id, reader, etag("document", base)),
        setOwner(owner, shared.id, former, etag("document", base)),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 412]);
      const winner = results.find((r) => r.status === 200),
        after = await current(shared.id);
      assert.equal(after.ownerId, winner.json.ownerId);
      assert.equal(BigInt(after.version), BigInt(base.version) + 1n);
      const done = await snapshot();
      assert.equal(Number(done.audit), Number(before.audit) + 1);
      assert.equal(BigInt(done.epoch), BigInt(before.epoch) + 1n);
    },
  );

  await t.test(
    "a document owner who lost folder access cannot read, manage or hear about the document",
    async () => {
      // `kept` is still owned by `former`; the folder owner removes their grant.
      const folder = await store.read((tx) => tx.folders.get(team.id));
      const revoked = await send(
        "PUT",
        `/api/v1/folders/${team.id}/grants`,
        owner,
        {
          accessMode: "restricted",
          owners: [selection(owner)],
          grants: [
            grant(owner, "folder-owner"),
            grant(colleague, "contributor"),
            grant(reader, "reader"),
          ],
        },
        { "If-Match": etag("folder", folder) },
      );
      assert.equal(revoked.status, 200, revoked.body);
      const stillOwned = await current(kept.id);
      assert.equal(stillOwned.ownerId, former.actor.id);
      // Ownership is no read bypass and no management bypass.
      assertError(
        await get(`/api/v1/documents/${kept.id}`, former),
        404,
        "not-found",
      );
      assertError(
        await setOwner(
          former,
          kept.id,
          colleague,
          etag("document", stillOwned),
        ),
        404,
        "not-found",
      );
      const after = await sequence();
      const moved = await setOwner(
        owner,
        kept.id,
        colleague,
        etag("document", stillOwned),
      );
      assert.equal(moved.status, 200, moved.body);
      const ownerEvent = (
        await db.query(
          "SELECT id FROM event_outbox WHERE sequence>$1 AND resource_id=$2",
          [after, kept.id],
        )
      ).rows;
      assert.equal(ownerEvent.length, 1);
      const eventId = ownerEvent[0].id;
      // Whoever can read the shared document's head now receives the
      // owner-change event: the folder owner and the contributor (new owner).
      // The new owner also hears that their own inbox changed (DG-276 tells
      // them; DG-339's `inbox.changed` reaches only the person it names).
      const notice = (
        await db.query(
          "SELECT id FROM event_outbox WHERE sequence>$1 AND type='inbox.changed'",
          [after],
        )
      ).rows;
      assert.equal(notice.length, 1);
      for (const [who, expected] of [
        [owner, [[eventId, "document.changed", kept.id]]],
        [
          colleague,
          [
            [eventId, "document.changed", kept.id],
            [notice[0].id, "inbox.changed", colleague.actor.id],
          ],
        ],
      ]) {
        const items = await visible(who, after);
        assert.deepEqual(
          items.map((e) => [e.id, e.type, e.resourceId]),
          expected,
          who.actor.displayName,
        );
        for (const item of items) validateManagedModel("Event", item);
      }
      // DG-339 (event time): a replay never shows an event older than the
      // last change that may have let the reader in (here the owner change
      // itself), so the replays below run over events written after it.
      await store.transaction((tx) => {
        for (const id of [kept.id, shared.id, privateDoc.id])
          tx.outbox.enqueue({
            type: "document.changed",
            resourceId: id,
            requestId: randomUUID(),
          });
      });
      // The former owner and an outsider do not, now or on replay. A folder
      // reader reads publications only, never the shared draft head, so the
      // draft's `document.changed` is withheld from them as well.
      for (const who of [former, outsider, reader]) {
        assert.deepEqual(await visible(who, after), [], who.actor.displayName);
        assert.equal(
          (await visible(who, "0")).some((e) =>
            [kept.id, shared.id, privateDoc.id].includes(e.resourceId),
          ),
          false,
          who.actor.displayName,
        );
      }
      // A private document's events reach nobody but its owner.
      const replay = await visible(colleague, "0");
      assert.equal(
        replay.some((e) => e.resourceId === privateDoc.id),
        false,
      );
      assert.equal(
        (await visible(owner, "0")).some((e) => e.resourceId === privateDoc.id),
        true,
      );
      // Event types without a per-resource rule yet are withheld (fail
      // closed), although the grant change above wrote one.
      const types = (
        await db.query("SELECT DISTINCT type FROM event_outbox ORDER BY type")
      ).rows.map((r) => r.type);
      assert.ok(types.includes("folder.policy.changed"), types.join());
      assert.deepEqual(
        [...new Set((await visible(owner, "0")).map((e) => e.type))],
        ["document.changed"],
      );
      // The page reports where it stopped, hidden events included.
      const page = await events.listVisible({
        actor: former.actor,
        after,
        limit: 100,
      });
      assert.equal(page.nextAfter, await sequence());
      await assert.rejects(
        events.listVisible({ actor: former.actor, after: "-1" }),
        { name: "StoreError", code: "invalid-input" },
      );
      await assert.rejects(
        events.listVisible({
          actor: former.actor,
          after: "9223372036854775808",
        }),
        { name: "StoreError", code: "invalid-input" },
      );
      await assert.rejects(
        events.listVisible({ actor: former.actor, limit: 101 }),
        { name: "StoreError", code: "invalid-input" },
      );
    },
  );

  await t.test(
    "DG-276: in Public a diagram's own owner, only a reader there, hands it over; the new owner is told; the old one keeps folder access only",
    async () => {
      const path = `/api/v1/documents/${publicDoc.id}`;
      const before = await snapshot();
      // Readers of Public who do not own the diagram are refused like anyone
      // without authority, and so is a private draft's owner.
      for (const who of [reader, outsider]) {
        assertError(await get(`${path}/owner`, who), 404, "not-found");
        assertError(
          await setOwner(
            who,
            publicDoc.id,
            reader,
            etag("document", publicDoc),
          ),
          404,
          "not-found",
        );
      }
      assertError(
        await get(`/api/v1/documents/${privateDoc.id}/owner`, owner),
        404,
        "not-found",
      );
      assert.deepEqual(await snapshot(), before);
      // The owner cannot use the authoring read in Public, so the owner read
      // gives who owns it and the ETag the change needs.
      assertError(await get(path, colleague), 404, "not-found");
      const read = await get(`${path}/owner`, colleague);
      assert.equal(read.status, 200, read.body);
      validateManagedModel("DocumentOwner", read.json);
      assert.deepEqual(read.json, {
        documentId: publicDoc.id,
        ownerId: colleague.actor.id,
      });
      assert.equal(read.headers.etag, etag("document", publicDoc));
      const changed = await setOwner(
        colleague,
        publicDoc.id,
        reader,
        read.headers.etag,
      );
      assert.equal(changed.status, 200, changed.body);
      validateManagedModel("Document", changed.json);
      assert.equal(changed.json.ownerId, reader.actor.id);
      const fresh = await current(publicDoc.id);
      assert.equal(fresh.ownerId, reader.actor.id);
      assert.equal(changed.headers.etag, etag("document", fresh));
      assert.deepEqual(
        (
          await db.query(
            "SELECT actor_id,details FROM audit WHERE action='document.owner.manage' AND resource_id=$1",
            [publicDoc.id],
          )
        ).rows,
        [
          {
            actor_id: colleague.actor.id,
            details: { ownerId: reader.actor.id, was: colleague.actor.id },
          },
        ],
      );
      // The new owner, and only they, gets one inbox entry naming who acted.
      assert.deepEqual(
        (
          await db.query(
            "SELECT recipient_id,event,actor_id,document_id FROM notification_entries WHERE event='owner-handover' AND document_id=$1",
            [publicDoc.id],
          )
        ).rows,
        [
          {
            recipient_id: reader.actor.id,
            event: "owner-handover",
            actor_id: colleague.actor.id,
            document_id: publicDoc.id,
          },
        ],
      );
      // The old owner keeps the folder (Public is readable by everyone signed
      // in) and loses every owner right: the owner read, the handover, delete.
      assert.equal(
        (await get(`/api/v1/folders/${diagrams.id}`, colleague)).status,
        200,
      );
      assertError(await get(`${path}/owner`, colleague), 404, "not-found");
      assertError(
        await setOwner(
          colleague,
          publicDoc.id,
          colleague,
          etag("document", fresh),
        ),
        404,
        "not-found",
      );
      assertError(
        await remove(colleague, publicDoc.id, etag("document", fresh)),
        404,
        "not-found",
      );
      assert.equal((await current(publicDoc.id)).ownerId, reader.actor.id);
      // The new owner holds them now.
      const theirs = await get(`${path}/owner`, reader);
      assert.equal(theirs.status, 200, theirs.body);
      assert.equal(theirs.json.ownerId, reader.actor.id);
      const gone = await remove(reader, publicDoc.id, theirs.headers.etag);
      assert.equal(gone.status, 204, gone.body);
    },
  );

  await t.test(
    "DG-276: in a shared folder a contributor hands their diagram to the folder owner, who finds it in the inbox",
    async () => {
      const read = await get(
        `/api/v1/documents/${teamDoc.id}/owner`,
        colleague,
      );
      assert.equal(read.status, 200, read.body);
      const changed = await setOwner(
        colleague,
        teamDoc.id,
        owner,
        read.headers.etag,
      );
      assert.equal(changed.status, 200, changed.body);
      assert.equal(changed.json.ownerId, owner.actor.id);
      const inbox = await get("/api/v1/me/inbox", owner);
      assert.equal(inbox.status, 200, inbox.body);
      validateManagedModel("InboxPage", inbox.json);
      assert.deepEqual(
        inbox.json.items
          .filter((item) => item.event === "owner-handover")
          .map((item) => [
            item.document.documentId,
            item.document.title,
            item.actor.id,
            item.read,
          ]),
        [[teamDoc.id, "Owned", colleague.actor.id, false]],
      );
      // The old owner, still a contributor, can no longer delete it.
      assertError(
        await remove(
          colleague,
          teamDoc.id,
          etag("document", await current(teamDoc.id)),
        ),
        404,
        "not-found",
      );
      assert.equal((await current(teamDoc.id)).ownerId, owner.actor.id);
    },
  );
});
