// DG-275: ordinary actions while an administrator's Public reads convert the release catalog
// files into Public/Catalog documents (DG-129, DG-220). Each converted file is a create, a
// proposal and an approval that register the file's slot. Found in the 2026-10-28 final proof:
// those registrations advanced the policy epoch, so a Move previewed before a conversion step
// was refused at commit (409 stale-base), and a create or save that references a vendor's parts
// was refused (412 precondition-failed) when that vendor's file was registered between the
// save's capture and its recheck. A real policy change still refuses the Move.
//
// The suite drives the composed, mounted server on PostgreSQL. A conversion step runs exactly
// where the race put it: between a move's preview and its commit, and (through the store seam)
// right before the commit transaction of a create or a save, after its capture was read.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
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
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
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
            json: text.startsWith("{") ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("ordinary actions succeed while the catalog conversion runs", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_catalog_race_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const dir = await mkdtemp(join(tmpdir(), "atlas-catalog-race-"));
  t.after(async () => {
    await db.end();
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
  // `seam.beforeCommit` runs once, before the next content commit transaction (a create's or a
  // save's: the one that rechecks the capture), after that save's capture was read.
  const seam = { beforeCommit: null, ran: 0 };
  const state = { commits: 0 };
  const store = {
    state,
    read: (fn, options) => pgStore.read(fn, options),
    ready: () => pgStore.ready(),
    transaction: async (fn, options) => {
      const hook = seam.beforeCommit;
      if (hook && seam.commit(fn)) {
        seam.beforeCommit = null;
        await hook();
        seam.ran++;
      }
      const result = await pgStore.transaction(fn, options);
      state.commits++;
      return result;
    },
  };
  await buildManagedEngine({ outDir: dir });
  const engine = await import(
    pathToFileURL(join(dir, "content-engine.mjs")).href
  );

  const h = identityHarness({ input: long, store });
  const adminGroup = randomUUID();
  const people = new Map();
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId) {
      const id = objectId.toLowerCase();
      const person = people.get(id);
      if (!person) throw new IdentityError("authentication-required");
      const groupIds = [...person.groupIds].sort(),
        verifiedAt = Date.now();
      return {
        tenantId,
        objectId: id,
        displayName: person.displayName,
        groupIds,
        eligible: true,
        complete: true,
        identityVersion: eligibilityVersion(h.config, id, groupIds),
        verifiedAt,
        expiresAt: verifiedAt + h.config.evidenceMaxAgeMs,
      };
    },
    async inspectGroup() {
      throw new IdentityError("identity-unavailable");
    },
  };
  const events = [];
  const composed = composeManagedServices({
    services: {
      store: null,
      identity: { ...configInput, ...long },
      cursorKeys,
    },
    logger: (event) => events.push(event),
    seams: {
      store,
      directory,
      loadEngine: () => engine,
      catalogVersionCheckMs: 0,
      // A Public read converts one catalog file, then its budget has passed.
      catalogConvertBudgetMs: 0,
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
  async function employee(displayName, groupIds = [groupId]) {
    const person = { objectId: randomUUID(), displayName };
    people.set(person.objectId, { displayName, groupIds });
    const login = await identity.beginLogin({ returnPath: "/" });
    h.controls.claims = { oid: person.objectId, sub: person.objectId };
    const attempt = h.callbackFor(login);
    const result = await identity.completeLogin({
      callbackUrl: attempt.callbackUrl,
      bindingToken: attempt.bindingToken,
    });
    return {
      token: result.cookies[0].value,
      csrf: result.cookies[1].value,
      id: result.actor.id,
      objectId: person.objectId,
    };
  }
  const get = (who, path) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  const send = (who, method, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      },
      body: text,
    });
  };
  const epoch = async () =>
    (await db.query("SELECT epoch::text FROM policy_state")).rows[0].epoch;
  const unconverted = () =>
    pgStore.read((tx) => tx.hostedCatalog.unconvertedSources({ tenantId }));
  const holder = (role, vendor) =>
    pgStore.read((tx) =>
      tx.catalogs.holder({ format: "atlas-catalog-v1", role, vendor }),
    );
  /** The registration snapshot stored with `revisionId`'s catalog manifest. */
  const registration = async (revisionId) =>
    (
      await db.query(
        "SELECT registration_snapshot FROM revision_catalog_manifests WHERE revision_id=$1",
        [revisionId],
      )
    ).rows[0]?.registration_snapshot;

  assert.deepEqual(await composed.seedCatalog(), {
    seeded: true,
    version: "1",
  });
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  const bob = await employee("Bob");
  // One administrator Public read is one conversion step (one catalog file).
  const convertStep = async () => {
    const area = await get(gail, "/api/v1/public");
    assert.equal(area.status, 200, area.body);
  };
  /** Conversion steps until the (role, vendor) file has its Public/Catalog document. */
  const convertThrough = async (role, vendor) => {
    for (let n = 0; (await holder(role, vendor)) === null; n++) {
      assert.ok(n < 60, `${role}:${vendor} was never converted`);
      await convertStep();
    }
  };
  const total = (await unconverted()).length;
  assert.ok(total > 10, String(total));
  // Nothing is converted until an administrator reads Public.
  assert.equal(await holder("parts", "snowflake"), null);
  assert.equal(await holder("parts", "sap"), null);

  const personal = await get(bob, "/api/v1/personal");
  assert.equal(personal.status, 200, personal.body);
  const root = personal.json.root.id;
  // The first Public read also provisions the Public area (a real policy change); the race is
  // about the conversion steps after it.
  await convertStep();
  assert.equal((await unconverted()).length, total - 1);
  const diagram = (ref, id = "a") =>
    `diagram: "1"\nnodes:\n  - id: ${id}\n${ref ? `    ref: ${ref}\n` : ""}edges: []\n`;
  const create = (title, yaml) =>
    send(bob, "POST", "/api/v1/documents", {
      folderId: root,
      title,
      kind: "diagram",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
  const folder = async (name) => {
    const made = await send(bob, "POST", "/api/v1/folders", {
      parentId: root,
      name,
      accessMode: "inherited",
      grants: [],
    });
    assert.equal(made.status, 201, made.body);
    return made.json;
  };
  const preview = async (documentId, destinationFolderId) => {
    const made = await send(
      bob,
      "POST",
      `/api/v1/documents/${documentId}/move-preview`,
      { destinationFolderId },
    );
    assert.equal(made.status, 200, made.body);
    return made.json;
  };
  const commit = (documentId, p) =>
    send(
      bob,
      "POST",
      `/api/v1/documents/${documentId}/move`,
      {
        previewId: p.id,
        destinationFolderId: p.destinationFolderId,
        expectedDestinationEtag: p.destinationEtag,
        acknowledgeExposure: false,
      },
      { "If-Match": p.sourceEtag },
    );

  await t.test(
    "a Move previewed before a conversion step commits after it",
    async () => {
      const destination = await folder("Moved here");
      const doc = await create("Moves", diagram());
      assert.equal(doc.status, 201, doc.body);
      const p = await preview(doc.json.id, destination.id);
      const left = (await unconverted()).length;
      await convertStep();
      // The step converted (and registered) one more catalog file.
      assert.equal((await unconverted()).length, left - 1);
      const moved = await commit(doc.json.id, p);
      assert.equal(moved.status, 200, moved.body);
      assert.equal(moved.json.folderId, destination.id);
    },
  );

  await t.test(
    "a policy change between a Move's preview and its commit still refuses the commit",
    async () => {
      const destination = await folder("Not reached");
      const doc = await create("Stays", diagram());
      assert.equal(doc.status, 201, doc.body);
      const p = await preview(doc.json.id, destination.id);
      await convertStep();
      const before = await epoch();
      // Creating a folder is a policy change: the policy epoch advances.
      await folder("Made meanwhile");
      assert.notEqual(await epoch(), before);
      const refused = await commit(doc.json.id, p);
      assert.equal(refused.status, 409, refused.body);
      const stays = await get(bob, `/api/v1/documents/${doc.json.id}`);
      assert.equal(stays.json.folderId, root);
    },
  );

  // The create's or save's commit transaction is the one running its prepared command (run() in
  // content-services.mjs); the seam recognises its callback, not a call count.
  seam.commit = (fn) => /prepared: handle/.test(String(fn));

  // Conversion steps run vendors first, then parts by vendor name, so a step through one vendor's
  // parts also converts every earlier vendor's. The two tests use "sap" then "snowflake" (the last
  // parts file), so the second one still finds its file unconverted.
  await t.test(
    "a create that references a vendor's parts commits while that vendor's file converts",
    async () => {
      assert.equal(await holder("parts", "sap"), null);
      seam.beforeCommit = () => convertThrough("parts", "sap");
      const ran = seam.ran;
      const created = await create(
        "Uses SAP parts",
        diagram("catalog/sap/datasphere"),
      );
      assert.equal(seam.ran, ran + 1, "the conversion ran inside the create");
      const registered = await holder("parts", "sap");
      assert.notEqual(registered, null);
      assert.equal(created.status, 201, created.body);
      // The stored revision names the slot as it is now, not as the first capture saw it.
      const head = await get(bob, `/api/v1/documents/${created.json.id}`);
      const snapshot = await registration(head.json.headRevisionId);
      assert.equal(
        snapshot.slots.find(
          (s) => s.descriptor.role === "parts" && s.descriptor.vendor === "sap",
        )?.documentId,
        registered,
      );
    },
  );

  await t.test(
    "a save that references a vendor's parts commits while that vendor's file converts",
    async () => {
      assert.equal(await holder("parts", "snowflake"), null);
      // A save keeps the catalog pins its base revision already holds; the race is a save that
      // adds a reference, which is resolved against the namespace of its own capture.
      const doc = await create("Uses Snowflake parts", diagram());
      assert.equal(doc.status, 201, doc.body);
      const current = await get(bob, `/api/v1/documents/${doc.json.id}`);
      assert.equal(current.status, 200, current.body);
      seam.beforeCommit = () => convertThrough("parts", "snowflake");
      const ran = seam.ran;
      const save = (yaml) =>
        send(
          bob,
          "POST",
          `/api/v1/documents/${doc.json.id}/revisions`,
          {
            expectedRevisionId: current.json.headRevisionId,
            yaml,
            schemaVersion: "1",
            summary: "Renamed the node.",
          },
          { "If-Match": current.headers.etag },
        );
      const saved = await save(diagram("catalog/snowflake/database"));
      assert.equal(seam.ran, ran + 1, "the conversion ran inside the save");
      const registered = await holder("parts", "snowflake");
      assert.notEqual(registered, null);
      assert.equal(saved.status, 201, saved.body);
      const head = await get(bob, `/api/v1/documents/${doc.json.id}`);
      const snapshot = await registration(head.json.headRevisionId);
      assert.equal(
        snapshot.slots.find(
          (s) =>
            s.descriptor.role === "parts" &&
            s.descriptor.vendor === "snowflake",
        )?.documentId,
        registered,
      );
      // The retry is no way past a real conflict: a save on the old head is still refused.
      const stale = await save(diagram("catalog/snowflake/database", "c"));
      assert.ok([409, 412].includes(stale.status), stale.body);
    },
  );
});
