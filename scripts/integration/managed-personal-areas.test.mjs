import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  createFolderServices,
  PERSONAL_ROOT_AUDIT_ACTION,
} from "../../server/managed/folder-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const cursorKeys = `it:${Buffer.alloc(32, 9).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const rejectsWith = async (promise, codes) => {
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `${error.name}:${error.code}`);
    return true;
  });
};

const ORIGIN = configInput.origin;

/**
 * Serves the real managed server (createManagedServer with the mounted route
 * table from routes/index.mjs) over the composed dependencies.
 */
async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-personal-db-"));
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
function call(port, path, headers = {}, { method = "GET", body } = {}) {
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

test("Personal and Shared areas on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_personal_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-personal-engine-"));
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
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    carol = await employee("Carol"),
    erin = await employee("Erin", [adminGroup]);

  // Leavers get the directory's definitive refusal; an outage is any other
  // failure.
  const leavers = new Set(),
    outages = new Set();
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      if (outages.has(objectId)) throw new Error("directory unavailable");
      if (leavers.has(objectId))
        throw new IdentityError("authentication-required");
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const settings = { store, tenantId, clock: Date.now };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence: createGroupAdministratorEvidence({
      tenantId,
      groupObjectId: adminGroup,
    }),
  });
  const reads = createManagedReadServices(settings);
  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const content = createContentServices({ ...settings, ...compatibility });

  // The real composition and createManagedServer over this database, started
  // once on first use. Only the administrator evidence, the directory and
  // the content compatibility profiles are seams; Origin and CSRF go through
  // the composed identity against PostgreSQL.
  let httpPort;
  const http = async () => {
    if (httpPort) return httpPort;
    const composed = composeManagedServices({
      services: { store: null, identity: configInput, cursorKeys },
      seams: {
        store,
        oidcConfigurationFactory: async () => {
          throw new Error("no provider in this suite");
        },
        directory,
        administratorEvidence: createGroupAdministratorEvidence({
          tenantId,
          groupObjectId: adminGroup,
        }),
        createContentServices: (config) =>
          createContentServices({ ...config, ...compatibility }),
      },
    });
    t.after(() => composed.close());
    httpPort = await serve(t, {
      ...composed.dependencies,
      // Eligibility rechecks are covered by the auth-routes suites. Here the
      // cookie maps to the stored session; every service rechecks the
      // session row and evaluates policy in its own transaction.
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
    return httpPort;
  };
  const get = async (path, who) =>
    call(await http(), path, { Cookie: `__Host-atlas_session=${who.token}` });
  const post = async (path, who, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(
      await http(),
      path,
      {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      },
      { method: "POST", body: text },
    );
  };

  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const grant = (who, role) => ({
    principal: { type: "user", tenantId, objectId: who.actor.objectId },
    role,
  });
  const epoch = async () =>
    (await db.query("SELECT epoch FROM policy_state")).rows[0].epoch;
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM folder_grants) AS grants,(SELECT count(*)::int FROM folder_owners) AS owners,(SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM event_outbox) AS events,(SELECT epoch FROM policy_state) AS epoch",
      )
    ).rows[0];
  const ensure = (who) =>
    folders.ensurePersonalRoot({ actor: who.actor, requestId: randomUUID() });
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "folder",
      id,
      version: (await db.query("SELECT version FROM folders WHERE id=$1", [id]))
        .rows[0].version,
    });
  const setGrants = async (who, id, owners, grants, accessMode) =>
    folders.setGrants({
      actor: who.actor,
      folderId: id,
      input: { accessMode, owners: owners.map(selection), grants },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  const child = (who, parentId, folderName, accessMode, owners = [who]) =>
    folders.create({
      actor: who.actor,
      input: {
        parentId,
        name: folderName,
        accessMode,
        owners: owners.map(selection),
        grants: owners.map((o) => grant(o, "folder-owner")),
      },
      requestId: randomUUID(),
    });
  const sharedIds = async (who, limit = 100) => {
    const ids = [];
    let position = null;
    for (;;) {
      const page = await reads.shared({ actor: who.actor, position, limit });
      for (const item of page.items) validateManagedModel("Folder", item);
      ids.push(...page.items.map((f) => f.id));
      if (page.exhausted) return ids;
      position = page.nextPosition;
    }
  };

  let aliceRoot;
  await t.test(
    "provisioning is lazy, idempotent under concurrency and audited once",
    async () => {
      const before = await snapshot();
      await rejectsWith(
        reads.personal({ actor: alice.actor, position: null, limit: 10 }),
        ["not-found"],
      );
      const results = await Promise.all(
        Array.from({ length: 6 }, () => ensure(alice)),
      );
      const ids = new Set(results.map((r) => r.value.id));
      assert.equal(ids.size, 1);
      assert.equal(results.filter((r) => r.created).length, 1);
      aliceRoot = results[0].value;
      validateManagedModel("Folder", aliceRoot);
      assert.deepEqual(
        {
          parentId: aliceRoot.parentId,
          name: aliceRoot.name,
          accessMode: aliceRoot.accessMode,
          ownerIds: aliceRoot.ownerIds,
        },
        {
          parentId: null,
          name: "Personal",
          accessMode: "restricted",
          ownerIds: [alice.actor.id],
        },
      );
      const after = await snapshot();
      assert.equal(after.folders, before.folders + 1);
      assert.equal(after.audit, before.audit + 1);
      assert.equal(after.events, before.events + 1);
      assert.equal(BigInt(after.epoch), BigInt(before.epoch) + 1n);
      const audits = (
        await db.query("SELECT actor_id,details FROM audit WHERE action=$1", [
          PERSONAL_ROOT_AUDIT_ACTION,
        ])
      ).rows;
      assert.deepEqual(audits, [
        { actor_id: alice.actor.id, details: { kind: "personal-root" } },
      ]);
      // Repeats are read-only.
      const again = await ensure(alice);
      assert.equal(again.created, false);
      assert.equal(again.value.id, aliceRoot.id);
      assert.deepEqual(await snapshot(), after);
      // Concurrent first provisioning for two users creates one root each.
      const both = await Promise.all([ensure(bob), ensure(bob), ensure(carol)]);
      assert.equal(both[0].value.id, both[1].value.id);
      assert.notEqual(both[0].value.id, both[2].value.id);
      const page = await reads.personal({
        actor: alice.actor,
        position: null,
        limit: 10,
      });
      assert.equal(page.root.value.id, aliceRoot.id);
      assert.deepEqual(page.items, []);
      assert.equal(page.exhausted, true);
    },
  );

  await t.test(
    "the database keeps a Personal root permanent, owned and unique",
    async () => {
      const before = await snapshot();
      const refused = async (sql, values) => {
        const c = new pg.Client({ connectionString: url.href });
        await c.connect();
        try {
          await c.query("BEGIN");
          await assert.rejects(
            (async () => {
              await c.query(sql, values);
              await c.query("COMMIT");
            })(),
            (e) => ["23514", "23505", "23503"].includes(e.code),
          );
        } finally {
          await c.query("ROLLBACK").catch(() => {});
          await c.end();
        }
      };
      await refused("DELETE FROM folder_owners WHERE folder_id=$1", [
        aliceRoot.id,
      ]);
      await refused(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND role='folder-owner'",
        [aliceRoot.id],
      );
      await refused("UPDATE folders SET name='Team' WHERE id=$1", [
        aliceRoot.id,
      ]);
      await refused("UPDATE folders SET personal_owner_id=$2 WHERE id=$1", [
        aliceRoot.id,
        bob.actor.id,
      ]);
      await refused(
        "UPDATE folders SET access_mode='inherited',version=version+1 WHERE id=$1",
        [aliceRoot.id],
      );
      await refused("DELETE FROM folders WHERE id=$1", [aliceRoot.id]);
      await refused(
        "INSERT INTO folders(id,parent_id,name,access_mode,policy_revision,personal_owner_id) VALUES($1,NULL,'Personal','restricted',$2,$3)",
        [randomUUID(), randomUUID(), alice.actor.id],
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  let plans, secret;
  await t.test(
    "the owner structures the area; sharing follows the normal grants",
    async () => {
      plans = (await child(alice, aliceRoot.id, "Plans", "inherited")).value;
      secret = (await child(alice, aliceRoot.id, "Secret", "restricted")).value;
      const nested = (await child(alice, plans.id, "Drafts", "inherited"))
        .value;
      // Personal content is private until shared.
      for (const who of [bob, carol, erin]) {
        for (const id of [aliceRoot.id, plans.id, secret.id, nested.id])
          await rejectsWith(reads.folder({ actor: who.actor, folderId: id }), [
            "not-found",
          ]);
        const shared = await sharedIds(who);
        for (const id of [aliceRoot.id, plans.id, secret.id, nested.id])
          assert.equal(shared.includes(id), false);
      }
      // The owner's own tree never appears in their Shared area.
      assert.deepEqual(await sharedIds(alice), []);
      // Sharing a Personal subfolder puts exactly it in Bob's Shared area.
      await setGrants(
        alice,
        plans.id,
        [alice],
        [grant(alice, "folder-owner"), grant(bob, "reader")],
        "inherited",
      );
      const bobShared = await sharedIds(bob);
      assert.deepEqual(bobShared, [plans.id]);
      const seen = await reads.folder({ actor: bob.actor, folderId: plans.id });
      // The parent (Alice's root) stays hidden from Bob.
      assert.equal(seen.value.parentId, null);
      // Drafts inherits the share and is listed under Plans, not in Shared.
      assert.equal(
        (await reads.folder({ actor: bob.actor, folderId: nested.id })).value
          .parentId,
        plans.id,
      );
      await rejectsWith(
        reads.folder({ actor: bob.actor, folderId: secret.id }),
        ["not-found"],
      );
      assert.deepEqual(await sharedIds(alice), []);
      assert.deepEqual(await sharedIds(carol), []);
      // Unsharing (revocation) hides it from Shared and from direct reads.
      await setGrants(
        alice,
        plans.id,
        [alice],
        [grant(alice, "folder-owner")],
        "inherited",
      );
      assert.deepEqual(await sharedIds(bob), []);
      await rejectsWith(
        reads.folder({ actor: bob.actor, folderId: plans.id }),
        ["not-found"],
      );
      // Sharing the root itself lists the root, not its children.
      await setGrants(
        alice,
        aliceRoot.id,
        [alice],
        [grant(alice, "folder-owner"), grant(carol, "contributor")],
        "restricted",
      );
      assert.deepEqual(await sharedIds(carol), [aliceRoot.id]);
      // A restricted Personal subfolder stays hidden from the root's grantees.
      await rejectsWith(
        reads.folder({ actor: carol.actor, folderId: secret.id }),
        ["not-found"],
      );
    },
  );

  await t.test(
    "the owner can never be removed from or fenced out of their area",
    async () => {
      // Bob becomes co-owner of Alice's root.
      await setGrants(
        alice,
        aliceRoot.id,
        [alice, bob],
        [grant(alice, "folder-owner"), grant(bob, "folder-owner")],
        "restricted",
      );
      assert.deepEqual(await sharedIds(bob), [aliceRoot.id]);
      const before = await snapshot();
      // Removing Alice from her own root, or un-restricting it, is refused.
      await rejectsWith(
        setGrants(
          bob,
          aliceRoot.id,
          [bob],
          [grant(bob, "folder-owner")],
          "restricted",
        ),
        ["not-found"],
      );
      await rejectsWith(
        setGrants(
          alice,
          aliceRoot.id,
          [alice, bob],
          [grant(alice, "folder-owner"), grant(bob, "folder-owner")],
          "inherited",
        ),
        ["not-found"],
      );
      // A co-owner cannot fence Alice out with a restricted subfolder.
      await rejectsWith(child(bob, aliceRoot.id, "Bob only", "restricted"), [
        "not-found",
      ]);
      await rejectsWith(
        setGrants(
          bob,
          plans.id,
          [bob],
          [grant(bob, "folder-owner")],
          "restricted",
        ),
        ["not-found"],
      );
      assert.deepEqual(await snapshot(), before);
      // Restricted children that keep Alice as an owner are fine.
      const joint = await child(bob, aliceRoot.id, "Joint", "restricted", [
        alice,
        bob,
      ]);
      assert.deepEqual(
        [...joint.value.ownerIds].sort(),
        [alice.actor.id, bob.actor.id].sort(),
      );
      // Nobody can provision someone else's root; an owner of a team root
      // with no Personal area of their own still gets exactly one.
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM folders WHERE personal_owner_id=$1",
            [alice.actor.id],
          )
        ).rows[0].n,
        1,
      );
    },
  );

  await t.test(
    "an administrator gains nothing over Personal areas",
    async () => {
      const before = await snapshot();
      assert.deepEqual(await sharedIds(erin), []);
      await rejectsWith(
        reads.folder({ actor: erin.actor, folderId: aliceRoot.id }),
        ["not-found"],
      );
      await rejectsWith(
        folders.reassignOrphanOwner({
          actor: erin.actor,
          folderId: aliceRoot.id,
          input: {
            reason: "offboarding",
            ticketReference: "T-1",
            newOwnerId: carol.actor.id,
          },
          ifMatch: await etagOf(aliceRoot.id),
          requestId: randomUUID(),
        }),
        ["not-found"],
      );
      // An administrator root bootstrap is a team root, never a Personal one.
      const team = await folders.create({
        actor: erin.actor,
        input: {
          parentId: null,
          name: "Team",
          accessMode: "restricted",
          owners: [selection(carol)],
          grants: [grant(carol, "folder-owner"), grant(bob, "reader")],
        },
        requestId: randomUUID(),
      });
      assert.equal(
        (
          await db.query("SELECT personal_owner_id FROM folders WHERE id=$1", [
            team.value.id,
          ])
        ).rows[0].personal_owner_id,
        null,
      );
      assert.equal((await snapshot()).folders, before.folders + 1);
      assert.deepEqual(await sharedIds(erin), []);
      assert.ok((await sharedIds(bob)).includes(team.value.id));
      assert.ok((await sharedIds(carol)).includes(team.value.id));
    },
  );

  await t.test(
    "Shared pages are count-safe with limit=1 and bound to the policy epoch",
    async () => {
      // Visible top-most folders for Dana among many skipped candidates:
      // granted children of readable parents and Dana's own Personal tree.
      const dana = await employee("Dana");
      const danaRoot = (await ensure(dana)).value;
      for (let i = 0; i < 4; i++)
        await child(dana, danaRoot.id, `Mine ${i}`, "inherited");
      const visible = [];
      for (let i = 0; i < 3; i++) {
        const root = await folders.create({
          actor: erin.actor,
          input: {
            parentId: null,
            name: `Team ${i}`,
            accessMode: "restricted",
            owners: [selection(dana)],
            grants: [grant(dana, "folder-owner")],
          },
          requestId: randomUUID(),
        });
        visible.push(root.value.id);
        for (let j = 0; j < 3; j++)
          await child(dana, root.value.id, `Child ${i}.${j}`, "inherited");
      }
      visible.sort();
      const pages = [];
      let position = null;
      for (;;) {
        const page = await reads.shared({
          actor: dana.actor,
          position,
          limit: 1,
        });
        pages.push(page);
        if (page.exhausted) break;
        position = page.nextPosition;
        assert.ok(pages.length < 20);
      }
      // One item per page; the last visible item's page is final, so hidden
      // and skipped candidates add neither pages nor empty continuations.
      assert.deepEqual(
        pages.map((p) => p.items.length),
        visible.map(() => 1),
      );
      assert.deepEqual(
        pages.flatMap((p) => p.items.map((f) => f.id)),
        visible,
      );
      assert.equal(pages.at(-1).nextPosition, null);
      const epochs = new Set(pages.map((p) => p.policyVersion));
      assert.equal(epochs.size, 1);

      // Personal children page the same way.
      const children = [];
      position = null;
      for (;;) {
        const page = await reads.personal({
          actor: dana.actor,
          position,
          limit: 1,
        });
        assert.equal(page.root.value.id, danaRoot.id);
        assert.equal(page.items.length, 1);
        children.push(page.items[0].id);
        if (page.exhausted) break;
        position = page.nextPosition;
      }
      assert.equal(children.length, 4);

      // Over HTTP (the real server): sealed cursors bound to the evaluated
      // policy epoch.
      const port = await http();
      const first = await get("/api/v1/shared?limit=1", dana);
      assert.equal(first.status, 200, first.body);
      assert.equal(first.headers["cache-control"], "no-store");
      validateManagedModel("FolderPage", first.json);
      assert.deepEqual(
        first.json.items.map((f) => f.id),
        [visible[0]],
      );
      assert.equal(typeof first.json.nextCursor, "string");
      assert.equal(first.json.nextCursor.includes(visible[1]), false);
      const second = await get(
        `/api/v1/shared?cursor=${encodeURIComponent(first.json.nextCursor)}&limit=1`,
        dana,
      );
      assert.deepEqual(
        second.json.items.map((f) => f.id),
        [visible[1]],
      );
      // Another user's cursor and a tampered cursor are refused.
      for (const response of [
        await get(
          `/api/v1/shared?cursor=${encodeURIComponent(first.json.nextCursor)}&limit=1`,
          bob,
        ),
        await get(`/api/v1/shared?cursor=${"A".repeat(80)}&limit=1`, dana),
      ]) {
        assert.equal(response.status, 400, response.body);
        assert.equal(response.json.code, "invalid-cursor");
      }
      // A policy change invalidates an outstanding cursor.
      await child(dana, danaRoot.id, "Later", "inherited");
      const stale = await get(
        `/api/v1/shared?cursor=${encodeURIComponent(second.json.nextCursor)}&limit=1`,
        dana,
      );
      assert.equal(stale.status, 400, stale.body);
      assert.equal(stale.json.code, "invalid-cursor");
      // GET /personal provisions on first use and returns the root and its
      // children. DG-297: a new area has no children any more (before: the
      // fixed Diagrams, Components, Catalog and Documents folders, DG-126,
      // DG-129, DG-180).
      const newcomer = await employee("Newcomer");
      const personal = await get("/api/v1/personal?limit=10", newcomer);
      assert.equal(personal.status, 200, personal.body);
      validateManagedModel("Folder", personal.json.root);
      validateManagedModel("FolderPage", personal.json.children);
      assert.equal(personal.json.root.name, "Personal");
      assert.deepEqual(personal.json.root.ownerIds, [newcomer.actor.id]);
      assert.deepEqual(personal.json.children.items, []);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM folders WHERE parent_id=$1",
            [personal.json.root.id],
          )
        ).rows[0].n,
        0,
      );
      assert.equal(personal.json.children.nextCursor, null);
      assert.equal(personal.headers.etag, await etagOf(personal.json.root.id));
      const repeat = await get("/api/v1/personal", newcomer);
      assert.equal(repeat.json.root.id, personal.json.root.id);
      const danaPage = await get("/api/v1/personal?limit=2", dana);
      assert.equal(danaPage.json.root.id, danaRoot.id);
      assert.equal(danaPage.json.children.items.length, 2);
      assert.equal(typeof danaPage.json.children.nextCursor, "string");
      const anonymous = await call(port, "/api/v1/shared");
      assert.equal(anonymous.status, 401);
      const unknownQuery = await get("/api/v1/shared?folderId=x", dana);
      assert.equal(unknownQuery.status, 400);
    },
  );

  await t.test(
    "private copies land in the copier's Personal area and nowhere else",
    async () => {
      // A published diagram in a team folder Bob and Carol can read.
      const team = await folders.create({
        actor: erin.actor,
        input: {
          parentId: null,
          name: "Published team",
          accessMode: "restricted",
          owners: [selection(alice)],
          grants: [
            grant(alice, "folder-owner"),
            grant(bob, "reader"),
            grant(carol, "reader"),
          ],
        },
        requestId: randomUUID(),
      });
      const created = (
        await content.create({
          actor: alice.actor,
          input: {
            folderId: team.value.id,
            title: "Source",
            kind: "diagram",
            yaml: 'diagram: "1"\nnodes:\n  - id: a\nedges: []\n',
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const audit = () => ({
        actorId: alice.actor.id,
        action: "personal-areas.fixture",
        requestId: randomUUID(),
      });
      const publication = await store.transaction(async (tx) => {
        const p = await tx.proposals.insert({
          tenantId,
          targetDocumentId: created.id,
          submittedDocumentId: created.id,
          submittedRevisionId: created.headRevisionId,
          expectedPublicationId: null,
          authorId: alice.actor.id,
          submittedTitle: "Source",
          submittedKind: "diagram",
          submissionSummary: "",
          audit: audit(),
        });
        await tx.query(
          "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=$3,version=version+1 WHERE id=$1",
          [p.id, alice.actor.id, new Date(now)],
        );
        await tx.audit.append({
          ...audit(),
          resourceId: p.id,
          resourceVersion: "2",
        });
        const pub = await tx.publications.insert({
          tenantId,
          documentId: created.id,
          number: 1,
          revisionDocumentId: created.id,
          revisionId: created.headRevisionId,
          proposalId: p.id,
          authorId: alice.actor.id,
          approverId: alice.actor.id,
          rendererVersion: "fixture",
          audit: audit(),
        });
        await tx.query(
          "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
          [created.id, pub.id],
        );
        await tx.audit.append({
          ...audit(),
          resourceId: created.id,
          resourceVersion: (await tx.documents.get(created.id)).version,
        });
        return pub;
      });
      const folderOf = async (id) =>
        (await db.query("SELECT folder_id FROM documents WHERE id=$1", [id]))
          .rows[0].folder_id;
      const bobRoot = (await ensure(bob)).value;
      const copy = await content.copy({
        actor: bob.actor,
        input: { sourcePublicationId: publication.id },
        requestId: randomUUID(),
      });
      assert.equal(await folderOf(copy.value.documentId), bobRoot.id);
      const bobSub = (await child(bob, bobRoot.id, "Copies", "inherited"))
        .value;
      const placed = await content.copy({
        actor: bob.actor,
        input: { sourcePublicationId: publication.id },
        destinationFolderId: bobSub.id,
        requestId: randomUUID(),
      });
      assert.equal(await folderOf(placed.value.documentId), bobSub.id);
      // Not a team folder, not someone else's Personal folder, even as co-owner.
      const before = await snapshot();
      for (const destinationFolderId of [team.value.id, aliceRoot.id, plans.id])
        await rejectsWith(
          content.copy({
            actor: bob.actor,
            input: { sourcePublicationId: publication.id },
            destinationFolderId,
            requestId: randomUUID(),
          }),
          ["not-found"],
        );
      assert.deepEqual(await snapshot(), before);
      // DG-109: the same rules over HTTP through the mounted route, from the
      // contract's CreateCopy.destinationFolderId; the server decides it.
      const viaRoute = await post("/api/v1/copies", bob, {
        sourcePublicationId: publication.id,
        destinationFolderId: bobSub.id,
      });
      assert.equal(viaRoute.status, 201, viaRoute.body);
      assert.equal(viaRoute.json.authorId, bob.actor.id);
      assert.equal(await folderOf(viaRoute.json.documentId), bobSub.id);
      // No field: the copier's Personal root.
      const toRoot = await post("/api/v1/copies", bob, {
        sourcePublicationId: publication.id,
      });
      assert.equal(toRoot.status, 201, toRoot.body);
      assert.equal(await folderOf(toRoot.json.documentId), bobRoot.id);
      // A team folder, another person's Personal root and subfolder, and a
      // missing folder are one identical 404; nothing is written.
      const quietRoute = await snapshot();
      const refusals = [];
      for (const destinationFolderId of [
        team.value.id,
        aliceRoot.id,
        plans.id,
        randomUUID(),
      ]) {
        const response = await post(
          "/api/v1/copies",
          bob,
          { sourcePublicationId: publication.id, destinationFolderId },
          { "X-Request-Id": "copy-destination" },
        );
        assert.equal(response.status, 404, response.body);
        assert.equal(response.json.code, "not-found");
        refusals.push(response.body);
      }
      assert.equal(new Set(refusals).size, 1);
      // A malformed destination fails the strict CreateCopy model.
      const malformed = await post("/api/v1/copies", bob, {
        sourcePublicationId: publication.id,
        destinationFolderId: "not-a-uuid",
      });
      assert.equal(malformed.status, 400, malformed.body);
      assert.equal(malformed.json.code, "invalid-request");
      assert.deepEqual(await snapshot(), quietRoute);
      // The copy stays private to Bob even when his Personal root is shared.
      await setGrants(
        bob,
        bobRoot.id,
        [bob],
        [grant(bob, "folder-owner"), grant(carol, "reader")],
        "restricted",
      );
      await rejectsWith(
        reads.authoringDocument({
          actor: carol.actor,
          documentId: copy.value.documentId,
        }),
        ["not-found"],
      );
      // Revoking source access hides the copy from its own author.
      await setGrants(
        alice,
        team.value.id,
        [alice],
        [grant(alice, "folder-owner"), grant(carol, "reader")],
        "restricted",
      );
      await rejectsWith(
        reads.authoringDocument({
          actor: bob.actor,
          documentId: copy.value.documentId,
        }),
        ["not-found"],
      );
      // A stranger's refused copy provisions nothing.
      const stranger = await employee("Stranger");
      const quiet = await snapshot();
      await rejectsWith(
        content.copy({
          actor: stranger.actor,
          input: { sourcePublicationId: publication.id },
          requestId: randomUUID(),
        }),
        ["not-found"],
      );
      assert.deepEqual(await snapshot(), quiet);
    },
  );

  await t.test(
    "only a Personal area's owner moves content out of or into it",
    async () => {
      const moves = createMoveServices(settings);
      const preview = (who, kind, resourceId, destinationFolderId) =>
        moves.preview({
          actor: who.actor,
          kind,
          resourceId,
          destinationFolderId,
          requestId: randomUUID(),
        });
      const bobRoot = (await ensure(bob)).value,
        carolRoot = (await ensure(carol)).value;
      // Bob co-owns Alice's root. A shared document in her Plans folder.
      const doc = (
        await content.create({
          actor: bob.actor,
          input: {
            folderId: plans.id,
            title: "Plan",
            kind: "diagram",
            yaml: 'diagram: "1"\nnodes:\n  - id: a\nedges: []\n',
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const before = await snapshot();
      // Out of Alice's area into Bob's own: narrowing, but refused.
      await rejectsWith(preview(bob, "folder", plans.id, bobRoot.id), [
        "not-found",
      ]);
      await rejectsWith(preview(bob, "document", doc.id, bobRoot.id), [
        "not-found",
      ]);
      // Into Alice's area by a co-owner: refused even when not broadening.
      const bobTeam = await folders.create({
        actor: erin.actor,
        input: {
          parentId: null,
          name: "Bob team",
          accessMode: "restricted",
          owners: [selection(bob)],
          grants: [grant(bob, "folder-owner"), grant(alice, "reader")],
        },
        requestId: randomUUID(),
      });
      const bobChild = (
        await child(bob, bobTeam.value.id, "Bob child", "inherited")
      ).value;
      const settled = await snapshot();
      await rejectsWith(preview(bob, "folder", bobChild.id, aliceRoot.id), [
        "not-found",
      ]);
      assert.deepEqual(await snapshot(), settled);
      assert.equal(settled.documents, before.documents);
      // Within Alice's area her ordinary folder rules apply.
      const joint = (
        await db.query(
          "SELECT id FROM folders WHERE parent_id=$1 AND name='Joint'",
          [aliceRoot.id],
        )
      ).rows[0].id;
      const inside = await preview(alice, "folder", plans.id, joint);
      validateManagedModel("MovePreview", inside);
      // A team owner may still move team content into their own Personal
      // area under the existing narrowing rule (documented behaviour).
      const team = (
        await db.query(
          "SELECT id FROM folders WHERE parent_id IS NULL AND name='Team'",
        )
      ).rows[0].id;
      const teamChild = (await child(carol, team, "Team child", "inherited"))
        .value;
      validateManagedModel(
        "MovePreview",
        await preview(carol, "folder", teamChild.id, carolRoot.id),
      );
    },
  );

  await t.test(
    "leaver rule: co-owners keep managing a shared Personal folder; unshared content stays locked",
    async () => {
      // Alice's root is co-owned by Bob; her Secret folder is hers alone.
      leavers.add(alice.actor.objectId);
      const managed = await setGrants(
        bob,
        aliceRoot.id,
        [alice, bob],
        [
          grant(alice, "folder-owner"),
          grant(bob, "folder-owner"),
          grant(carol, "reader"),
        ],
        "restricted",
      );
      assert.deepEqual(
        [...managed.value.ownerIds].sort(),
        [alice.actor.id, bob.actor.id].sort(),
      );
      assert.ok((await sharedIds(carol)).includes(aliceRoot.id));
      // Removing access works the same way.
      await setGrants(
        bob,
        aliceRoot.id,
        [alice, bob],
        [grant(alice, "folder-owner"), grant(bob, "folder-owner")],
        "restricted",
      );
      assert.equal((await sharedIds(carol)).includes(aliceRoot.id), false);
      const before = await snapshot();
      // The leaver stays listed: removing her is still refused.
      await rejectsWith(
        setGrants(
          bob,
          aliceRoot.id,
          [bob],
          [grant(bob, "folder-owner")],
          "restricted",
        ),
        ["not-found"],
      );
      // Unshared Personal content stays locked for everyone.
      for (const who of [bob, carol, erin])
        await rejectsWith(
          reads.folder({ actor: who.actor, folderId: secret.id }),
          ["not-found"],
        );
      await rejectsWith(
        setGrants(
          bob,
          secret.id,
          [alice, bob],
          [grant(alice, "folder-owner"), grant(bob, "folder-owner")],
          "restricted",
        ),
        ["not-found"],
      );
      await rejectsWith(
        folders.reassignOrphanOwner({
          actor: erin.actor,
          folderId: secret.id,
          input: {
            reason: "leaver",
            ticketReference: "T-2",
            newOwnerId: carol.actor.id,
          },
          ifMatch: await etagOf(secret.id),
          requestId: randomUUID(),
        }),
        ["not-found"],
      );
      assert.deepEqual(await snapshot(), before);
      // An outage is not a departure: the change fails closed.
      leavers.delete(alice.actor.objectId);
      outages.add(alice.actor.objectId);
      await rejectsWith(
        setGrants(
          bob,
          aliceRoot.id,
          [alice, bob],
          [
            grant(alice, "folder-owner"),
            grant(bob, "folder-owner"),
            grant(carol, "reader"),
          ],
          "restricted",
        ),
        ["unavailable"],
      );
      assert.deepEqual(await snapshot(), before);
      outages.delete(alice.actor.objectId);
    },
  );

  await t.test(
    "real server: Personal default owner, Shared owner labels and revision authors",
    async () => {
      const frank = await employee("Frank"),
        gina = await employee("Gina"),
        ivan = await employee("Ivan");
      const frankRoot = (await ensure(frank)).value;
      // CreateFolder without owners inside the caller's own Personal tree:
      // the caller becomes the only owner with the matching grant.
      const plans = await post("/api/v1/folders", frank, {
        parentId: frankRoot.id,
        name: "Plans",
        accessMode: "restricted",
        grants: [grant(gina, "contributor")],
      });
      assert.equal(plans.status, 201, plans.body);
      validateManagedModel("Folder", plans.json);
      assert.deepEqual(plans.json.ownerIds, [frank.actor.id]);
      assert.equal(plans.json.ownerDisplay, undefined);
      assert.deepEqual(
        (
          await db.query(
            "SELECT object_id,role FROM folder_grants WHERE folder_id=$1 ORDER BY role",
            [plans.json.id],
          )
        ).rows,
        [
          { object_id: gina.actor.objectId, role: "contributor" },
          { object_id: frank.actor.objectId, role: "folder-owner" },
        ],
      );
      // A deeper Personal folder may omit owners as well, and an explicit
      // folder-owner grant for the caller is not duplicated.
      const deeper = await post("/api/v1/folders", frank, {
        parentId: plans.json.id,
        name: "Deeper",
        accessMode: "inherited",
        grants: [grant(frank, "folder-owner")],
      });
      assert.equal(deeper.status, 201, deeper.body);
      assert.deepEqual(deeper.json.ownerIds, [frank.actor.id]);

      // After a restart the server holds no directory token for the caller,
      // so the directory cannot answer about them. Their own session
      // evidence names them as owner: creating in their own Personal tree
      // still works, with owners omitted (the "New folder" dialog) or named.
      outages.add(frank.actor.objectId);
      const afterRestart = await post("/api/v1/folders", frank, {
        parentId: plans.json.id,
        name: "After restart",
        accessMode: "inherited",
        grants: [],
      });
      assert.equal(afterRestart.status, 201, afterRestart.body);
      assert.deepEqual(afterRestart.json.ownerIds, [frank.actor.id]);
      const named = await child(frank, plans.json.id, "Named", "inherited");
      assert.deepEqual(named.value.ownerIds, [frank.actor.id]);
      // A colleague the directory cannot answer about still fails closed.
      outages.add(gina.actor.objectId);
      await rejectsWith(
        child(frank, plans.json.id, "With Gina", "inherited", [frank, gina]),
        ["unavailable"],
      );
      outages.delete(gina.actor.objectId);
      outages.delete(frank.actor.objectId);

      // Everywhere else owners stay required, and nothing is written.
      const team = await folders.create({
        actor: erin.actor,
        input: {
          parentId: null,
          name: "Gina team",
          accessMode: "restricted",
          owners: [selection(gina)],
          grants: [grant(gina, "folder-owner")],
        },
        requestId: randomUUID(),
      });
      const before = await snapshot();
      const refusals = [
        // A team folder the caller owns: 400.
        [gina, team.value.id, 400, "invalid-request"],
        // A colleague's Personal folder the caller contributes to: the
        // caller cannot create there at all (404, not a 400 hint).
        [gina, plans.json.id, 404, "not-found"],
        // A colleague's Personal root the caller cannot read: 404.
        [gina, frankRoot.id, 404, "not-found"],
        [ivan, plans.json.id, 404, "not-found"],
        // A root bootstrap always names its owners.
        [erin, null, 400, "invalid-request"],
      ];
      for (const [who, parentId, status, code] of refusals) {
        const response = await post("/api/v1/folders", who, {
          parentId,
          name: "Nope",
          accessMode: "inherited",
          grants: [],
        });
        assert.equal(response.status, status, response.body);
        assert.equal(response.json.code, code);
      }
      assert.deepEqual(await snapshot(), before);
      // Explicit owners keep working in a team folder.
      const explicit = await post("/api/v1/folders", gina, {
        parentId: team.value.id,
        name: "Explicit",
        accessMode: "inherited",
        owners: [selection(gina)],
        grants: [grant(gina, "folder-owner")],
      });
      assert.equal(explicit.status, 201, explicit.body);

      // Shared: a colleague's Personal folder carries the area owner's
      // display name; a team folder carries none; the owner's own tree is
      // not listed for the owner.
      const ginaShared = [];
      let cursor = null;
      do {
        const page = await get(
          `/api/v1/shared?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
          gina,
        );
        assert.equal(page.status, 200, page.body);
        validateManagedModel("FolderPage", page.json);
        ginaShared.push(...page.json.items);
        cursor = page.json.nextCursor;
      } while (cursor);
      const byId = new Map(ginaShared.map((f) => [f.id, f]));
      assert.equal(byId.get(plans.json.id)?.ownerDisplay, "Frank");
      assert.equal(byId.has(team.value.id), true);
      assert.equal(byId.get(team.value.id).ownerDisplay, undefined);
      assert.equal(byId.has(frankRoot.id), false);
      assert.equal(byId.has(deeper.json.id), false);
      for (const item of ginaShared)
        if (item.ownerDisplay !== undefined)
          assert.equal(item.ownerDisplay, "Frank");
      const frankShared = await get("/api/v1/shared", frank);
      assert.equal(
        frankShared.json.items.some((f) => f.ownerDisplay !== undefined),
        false,
      );
      const ivanShared = await get("/api/v1/shared", ivan);
      assert.deepEqual(ivanShared.json, { items: [], nextCursor: null });
      // The Personal area itself never carries the label.
      const frankArea = await get("/api/v1/personal", frank);
      assert.equal(frankArea.json.root.ownerDisplay, undefined);
      assert.ok(
        frankArea.json.children.items.every(
          (f) => f.ownerDisplay === undefined,
        ),
      );

      // Revision authors: Frank creates, Gina (contributor) saves.
      const yaml = 'diagram: "1"\nnodes:\n  - id: a\nedges: []\n';
      const created = await post("/api/v1/documents", frank, {
        folderId: plans.json.id,
        title: "Plan",
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(created.status, 201, created.body);
      const documentId = created.json.id;
      const etag = (await get(`/api/v1/documents/${documentId}`, gina)).headers
        .etag;
      const saved = await post(
        `/api/v1/documents/${documentId}/revisions`,
        gina,
        {
          expectedRevisionId: created.json.headRevisionId,
          yaml: `${yaml}# second\n`,
          schemaVersion: "1",
          summary: "Second",
        },
        { "If-Match": etag },
      );
      assert.equal(saved.status, 201, saved.body);
      // Command responses carry no author display.
      assert.equal(saved.json.author, undefined);
      const list = await get(`/api/v1/documents/${documentId}/revisions`, gina);
      assert.equal(list.status, 200, list.body);
      validateManagedModel("RevisionPage", list.json);
      const authors = Object.fromEntries(
        list.json.items.map((r) => [r.id, r.author]),
      );
      assert.deepEqual(authors, {
        [created.json.headRevisionId]: {
          id: frank.actor.id,
          displayName: "Frank",
        },
        [saved.json.id]: { id: gina.actor.id, displayName: "Gina" },
      });
      for (const r of list.json.items) assert.equal(r.author.id, r.actorId);
      const one = await get(
        `/api/v1/documents/${documentId}/revisions/${saved.json.id}`,
        frank,
      );
      assert.equal(one.status, 200, one.body);
      validateManagedModel("Revision", one.json);
      assert.deepEqual(one.json.author, {
        id: gina.actor.id,
        displayName: "Gina",
      });
      // No author for a caller who cannot read the history: one 404.
      for (const path of [
        `/api/v1/documents/${documentId}/revisions`,
        `/api/v1/documents/${documentId}/revisions/${saved.json.id}`,
      ]) {
        const denied = await get(path, ivan);
        assert.equal(denied.status, 404, denied.body);
        assert.deepEqual(Object.keys(denied.json), [
          "error",
          "code",
          "requestId",
        ]);
        assert.equal(denied.body.includes("Frank"), false);
        assert.equal(denied.body.includes("Gina"), false);
      }
    },
  );

  await t.test(
    "real server: a reader of a shared Personal folder reads its documents, changes nothing",
    async () => {
      // Owner decision 2026-10-24: Luca shared a Personal folder with a
      // colleague as reader, who saw its subfolders but "No diagrams".
      const luca = await employee("Luca"),
        mira = await employee("Mira");
      const lucaRoot = (await ensure(luca)).value;
      const project = (await child(luca, lucaRoot.id, "TDC-MCP", "inherited"))
        .value;
      const docs = (await child(luca, project.id, "Documentation", "inherited"))
        .value;
      await setGrants(
        luca,
        project.id,
        [luca],
        [grant(luca, "folder-owner"), grant(mira, "reader")],
        "inherited",
      );
      const yaml = 'diagram: "1"\nnodes:\n  - id: a\nedges: []\n';
      const created = await post("/api/v1/documents", luca, {
        folderId: docs.id,
        title: "Overview",
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(created.status, 201, created.body);
      const documentId = created.json.id,
        head = created.json.headRevisionId;
      // The subfolder lists the draft, marked read-only for the reader.
      const listed = await get(
        `/api/v1/documents?view=shared-drafts&folderId=${docs.id}`,
        mira,
      );
      assert.equal(listed.status, 200, listed.body);
      validateManagedModel("DocumentPage", listed.json);
      assert.deepEqual(
        listed.json.items.map((d) => [d.id, d.canEdit]),
        [[documentId, false]],
      );
      // It opens: the document and its head revision's exact YAML.
      const opened = await get(`/api/v1/documents/${documentId}`, mira);
      assert.equal(opened.status, 200, opened.body);
      validateManagedModel("Document", opened.json);
      assert.equal(opened.json.canEdit, false);
      const revision = await get(
        `/api/v1/documents/${documentId}/revisions/${head}`,
        mira,
      );
      assert.equal(revision.status, 200, revision.body);
      assert.equal(revision.json.yaml, yaml);
      // Its author sees no flag.
      const own = await get(`/api/v1/documents/${documentId}`, luca);
      assert.equal(own.status, 200, own.body);
      assert.equal("canEdit" in own.json, false);
      // The reader still changes nothing.
      const before = await snapshot();
      const refused = await post(
        `/api/v1/documents/${documentId}/revisions`,
        mira,
        {
          expectedRevisionId: head,
          yaml: `${yaml}# mine\n`,
          schemaVersion: "1",
          summary: "Mine",
        },
        { "If-Match": opened.headers.etag },
      );
      assert.ok([403, 404].includes(refused.status), refused.body);
      const created2 = await post("/api/v1/documents", mira, {
        folderId: docs.id,
        title: "Mine",
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.ok([403, 404].includes(created2.status), created2.body);
      assert.deepEqual(await snapshot(), before);
      // Revoking the share hides the document again.
      await setGrants(
        luca,
        project.id,
        [luca],
        [grant(luca, "folder-owner")],
        "inherited",
      );
      assert.equal(
        (await get(`/api/v1/documents/${documentId}`, mira)).status,
        404,
      );

      // A team folder keeps today's rule: readers see published only.
      const team = await folders.create({
        actor: erin.actor,
        input: {
          parentId: null,
          name: "Luca team",
          accessMode: "restricted",
          owners: [selection(luca)],
          grants: [grant(luca, "folder-owner"), grant(mira, "reader")],
        },
        requestId: randomUUID(),
      });
      const teamDoc = await post("/api/v1/documents", luca, {
        folderId: team.value.id,
        title: "Team draft",
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(teamDoc.status, 201, teamDoc.body);
      assert.equal(
        (await get(`/api/v1/documents/${teamDoc.json.id}`, mira)).status,
        404,
      );
      const teamList = await get(
        `/api/v1/documents?view=shared-drafts&folderId=${team.value.id}`,
        mira,
      );
      assert.deepEqual(teamList.json.items, []);
    },
  );
  await t.test(
    "DG-508: Personal listings carry the sharing summary, named by one people read",
    async () => {
      const olive = await employee("Olive"),
        dana = await employee("Dana"),
        priya = await employee("Priya"),
        max = await employee("Max"),
        sam = await employee("Sam");
      // Read services over the same store that count the batched name reads.
      let nameReads = 0;
      const bound = (target) =>
        new Proxy(target, {
          get(object, key) {
            const value = Reflect.get(object, key, object);
            return typeof value === "function" ? value.bind(object) : value;
          },
        });
      const counted = createManagedReadServices({
        ...settings,
        store: {
          read: (fn) =>
            store.read((tx) =>
              fn(
                new Proxy(tx, {
                  get(object, key) {
                    const value = Reflect.get(object, key, object);
                    if (key !== "readModels")
                      return typeof value === "function"
                        ? value.bind(object)
                        : value;
                    return new Proxy(value, {
                      get(models, name) {
                        const inner = Reflect.get(models, name, models);
                        if (name !== "subjects")
                          return typeof inner === "function"
                            ? inner.bind(models)
                            : inner;
                        return {
                          ...bound(inner),
                          displayNames: (input) => {
                            nameReads++;
                            return inner.displayNames(input);
                          },
                        };
                      },
                    });
                  },
                }),
              ),
            ),
        },
      });
      const root = (await ensure(olive)).value;
      const plan = (await child(olive, root.id, "Plan", "inherited")).value;
      const extra = (await child(olive, plan.id, "Extra", "inherited")).value;
      const quiet = (await child(olive, root.id, "Quiet", "inherited")).value;
      await setGrants(
        olive,
        plan.id,
        [olive],
        [
          grant(olive, "folder-owner"),
          grant(dana, "reader"),
          grant(priya, "reader"),
          grant(max, "reader"),
        ],
        "inherited",
      );
      await setGrants(
        olive,
        extra.id,
        [olive],
        [grant(olive, "folder-owner"), grant(sam, "reader")],
        "inherited",
      );
      const yaml = 'diagram: "1"\nnodes:\n  - id: a\nedges: []\n';
      const created = await post("/api/v1/documents", olive, {
        folderId: plan.id,
        title: "Plan overview",
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(created.status, 201, created.body);

      // The Personal area: one name read for the root and every child.
      const area = await counted.personal({
        actor: olive.actor,
        position: null,
        limit: 10,
      });
      assert.equal(nameReads, 1);
      const byId = new Map(area.items.map((item) => [item.id, item]));
      for (const item of area.items) validateManagedModel("Folder", item);
      // The names are two distinct people of the item, its own grants before
      // inherited ones. Which two of equal standing is not asserted: the store
      // orders grants by id, not by when they were added.
      const folderPeople = ["Dana", "Priya", "Max"];
      const twoOf = (sharing, first, rest) => {
        const { names, ...counts } = sharing;
        assert.equal(names.length, 2, JSON.stringify(names));
        assert.notEqual(names[0], names[1]);
        assert.ok(first.includes(names[0]), JSON.stringify(names));
        assert.ok(rest.includes(names[1]), JSON.stringify(names));
        return counts;
      };
      assert.deepEqual(area.root.value.sharing, {
        people: 0,
        everyone: false,
        own: 0,
        inherited: false,
      });
      assert.deepEqual(
        twoOf(byId.get(plan.id).sharing, folderPeople, folderPeople),
        { people: 3, everyone: false, own: 3, inherited: false },
      );
      assert.equal(byId.get(quiet.id).sharing.people, 0);
      assert.equal(byId.get(quiet.id).sharing.names, undefined);

      // The flat folder list: again one read; Extra adds Sam of its own.
      const all = await counted.scan({
        actor: olive.actor,
        collection: "folders",
        filters: {},
        position: null,
        limit: 100,
      });
      assert.equal(nameReads, 2);
      assert.deepEqual(
        twoOf(
          all.items.find((f) => f.id === extra.id).sharing,
          ["Sam"],
          folderPeople,
        ),
        { people: 4, everyone: false, own: 1, inherited: true },
      );

      // A folder's documents: a shared draft inherits the folder's people.
      const docs = await counted.scan({
        actor: olive.actor,
        collection: "documents",
        filters: { folderId: plan.id },
        position: null,
        limit: 100,
      });
      assert.equal(nameReads, 3);
      assert.deepEqual(
        twoOf(docs.items[0].sharing, folderPeople, folderPeople),
        { people: 3, everyone: false, own: 0, inherited: true },
      );

      // Over HTTP: the owner's Personal answer carries it; a reader who may
      // not change the sharing never sees it.
      const personal = await get("/api/v1/personal", olive);
      assert.equal(personal.status, 200, personal.body);
      validateManagedModel("PersonalArea", personal.json);
      assert.deepEqual(
        twoOf(
          personal.json.children.items.find((f) => f.id === plan.id).sharing,
          folderPeople,
          folderPeople,
        ),
        { people: 3, everyone: false, own: 3, inherited: false },
      );
      const asReader = await get(`/api/v1/folders/${plan.id}`, dana);
      assert.equal(asReader.status, 200, asReader.body);
      assert.equal(asReader.json.sharing, undefined);
      const asOwner = await get(`/api/v1/folders/${plan.id}`, olive);
      assert.equal(asOwner.json.sharing.people, 3);
    },
  );
  await t.test(
    "DG-510: a Personal page of a shared root and 100 shared children names every one (202 people, read in batches of 200)",
    async () => {
      const una = await employee("Una");
      const people = [];
      for (let i = 0; i < 202; i++) people.push(await employee(`Person ${i}`));
      const root = (await ensure(una)).value;
      await setGrants(
        una,
        root.id,
        [una],
        [
          grant(una, "folder-owner"),
          grant(people[200], "reader"),
          grant(people[201], "reader"),
        ],
        "restricted",
      );
      const expected = new Map();
      for (let i = 0; i < 100; i++) {
        const made = await folders.create({
          actor: una.actor,
          input: {
            parentId: root.id,
            name: `Shared ${String(i).padStart(3, "0")}`,
            accessMode: "restricted",
            owners: [selection(una)],
            grants: [
              grant(una, "folder-owner"),
              grant(people[2 * i], "reader"),
              grant(people[2 * i + 1], "reader"),
            ],
          },
          requestId: randomUUID(),
        });
        expected.set(made.value.id, [`Person ${2 * i}`, `Person ${2 * i + 1}`]);
      }
      const personal = await get("/api/v1/personal?limit=100", una);
      assert.equal(personal.status, 200, personal.body);
      validateManagedModel("PersonalArea", personal.json);
      // Before DG-510 the one read of 202 people was refused and every item
      // on the page lost its names silently.
      assert.deepEqual(personal.json.root.sharing.names.toSorted(), [
        "Person 200",
        "Person 201",
      ]);
      const items = personal.json.children.items;
      assert.equal(items.length, 100);
      for (const item of items)
        assert.deepEqual(
          item.sharing.names.toSorted(),
          expected.get(item.id),
          item.name,
        );
    },
  );
});
