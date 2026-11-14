// Personal profile (display name and picture) through the composed and mounted managed server on
// PostgreSQL, with the Entra identity (the directory owns the name): the picture is stored, served
// and removed; a name change is refused with 403 and a stored override never reaches the session.
// The development provider's editable name is exercised on the same database through the profile
// services directly (the same code the composition wires with nameEditable: true).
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
import { createProfileServices } from "../../server/managed/profile-services.mjs";
import { sessionAdapter } from "../../server/managed/composition.mjs";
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
          const raw = Buffer.concat(chunks);
          const text = raw.toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            raw,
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

test("profile: picture and name rules on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_profile_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  const dir = await mkdtemp(join(tmpdir(), "atlas-profile-"));
  t.after(async () => {
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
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
  const composed = composeManagedServices({
    services: {
      store: null,
      identity: { ...configInput, ...long },
      cursorKeys,
    },
    seams: {
      store,
      directory,
      loadEngine: () => engine,
      catalogVersionCheckMs: 0,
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
    };
  }
  const get = (who, path) =>
    call(port, path, {
      headers: who ? { Cookie: `__Host-atlas_session=${who.token}` } : {},
    });
  const send = (who, method, path, body) => {
    if (body === undefined)
      return call(port, path, {
        method,
        headers: {
          Cookie: `__Host-atlas_session=${who.token}`,
          Origin: ORIGIN,
          "X-CSRF-Token": who.csrf,
        },
      });
    const text = JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const gail = await employee("Gail Directory");
  const bob = await employee("Bob Directory");
  const PNG = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    Buffer.from("png body"),
  ]);
  const JPEG = Buffer.from("ffd8ffe000104a464946", "hex");
  const b64 = (bytes) => bytes.toString("base64");

  // Profile before anything is set: the directory name, no picture, not editable under Entra.
  assert.equal((await get(null, "/api/me/profile")).status, 401);
  const empty = await get(gail, "/api/me/profile");
  assert.equal(empty.status, 200, empty.body);
  assert.deepEqual(empty.json, {
    displayName: "Gail Directory",
    directoryName: "Gail Directory",
    nameEditable: false,
    avatarUrl: null,
  });
  assert.equal((await get(gail, `/api/avatars/${gail.id}`)).status, 404);

  // Entra: the name cannot be changed (403) and nothing is stored.
  const refused = await send(gail, "PUT", "/api/me/profile", {
    displayName: "Bob Directory",
  });
  assert.equal(refused.status, 403, refused.body);
  assert.equal(refused.json.code, "forbidden");
  assert.equal(
    (
      await pgStore.read((tx) =>
        tx.profiles.get({ tenantId, subjectId: gail.id }),
      )
    ).displayName,
    null,
  );

  // The picture: bad input is refused, a PNG is stored and served to another signed-in person.
  for (const data of [
    b64(Buffer.from("<svg xmlns='x'/>")),
    b64(Buffer.from("GIF89a....")),
    "***",
  ])
    assert.equal(
      (await send(gail, "PUT", "/api/me/avatar", { data })).status,
      400,
    );
  // Oversize: refused before the body is read (a client may see 413 or a reset).
  await send(gail, "PUT", "/api/me/avatar", {
    data: "A".repeat(800 * 1024),
  }).then(
    (r) => assert.equal(r.status, 413),
    (e) => assert.match(e.code, /ECONNRESET|EPIPE/),
  );
  const stored = await send(gail, "PUT", "/api/me/avatar", { data: b64(PNG) });
  assert.equal(stored.status, 200, stored.body);
  assert.equal(stored.json.avatarUrl, `/api/avatars/${gail.id}?v=1`);
  const served = await get(bob, stored.json.avatarUrl);
  assert.equal(served.status, 200);
  assert.equal(served.headers["content-type"], "image/png");
  assert.equal(served.headers["x-content-type-options"], "nosniff");
  assert.match(served.headers["cache-control"], /immutable/);
  assert.deepEqual(served.raw, PNG);
  assert.equal((await get(null, stored.json.avatarUrl)).status, 401);
  // A replacement with another type advances the revision; the old URL revalidates.
  const replaced = await send(gail, "PUT", "/api/me/avatar", {
    data: b64(JPEG),
  });
  assert.equal(replaced.json.avatarUrl, `/api/avatars/${gail.id}?v=2`);
  const jpeg = await get(bob, `/api/avatars/${gail.id}?v=1`);
  assert.equal(jpeg.headers["content-type"], "image/jpeg");
  assert.equal(jpeg.headers["cache-control"], "private, no-cache");
  // The database refuses a picture over 512 KB or of another type even past the service.
  await assert.rejects(
    pgStore.transaction((tx) =>
      tx.query(
        "UPDATE subject_profiles SET avatar_media_type='image/gif' WHERE subject_id=$1",
        [gail.id],
      ),
    ),
  );
  // Removal.
  const removed = await send(gail, "DELETE", "/api/me/avatar");
  assert.equal(removed.status, 200, removed.body);
  assert.equal(removed.json.avatarUrl, null);
  assert.equal((await get(bob, `/api/avatars/${gail.id}`)).status, 404);
  assert.equal((await get(bob, "/api/avatars/not-a-uuid")).status, 404);

  // A person's picture is theirs: Bob's calls only ever touch Bob's row.
  await send(bob, "PUT", "/api/me/avatar", { data: b64(PNG) });
  assert.equal((await get(gail, "/api/me/profile")).json.avatarUrl, null);
  assert.match((await get(bob, "/api/me/profile")).json.avatarUrl, /v=1$/);

  // A stored name override (it cannot be written through Entra) never reaches the session.
  await pgStore.transaction((tx) =>
    tx.profiles.setName({
      tenantId,
      subjectId: gail.id,
      displayName: "Impostor",
    }),
  );
  assert.equal(
    (await get(gail, "/api/session")).json.subject.displayName,
    "Gail Directory",
  );
  assert.equal(
    (await get(gail, "/api/me/profile")).json.displayName,
    "Gail Directory",
  );

  // Development provider: the name is editable, trimmed and validated, and the session shows it.
  const editable = createProfileServices({
    store: pgStore,
    tenantId,
    nameEditable: true,
  });
  const actor = await identity.authenticate({ sessionToken: gail.token });
  assert.equal((await editable.read({ actor })).displayName, "Impostor");
  assert.equal((await editable.read({ actor })).nameEditable, true);
  const set = await editable.setName({ actor, displayName: "  Gail Chosen  " });
  assert.equal(set.displayName, "Gail Chosen");
  assert.equal(set.directoryName, "Gail Directory");
  for (const bad of ["", "   ", "x".repeat(129), "a<b", "a\nb", 5])
    await assert.rejects(
      editable.setName({ actor, displayName: bad }),
      (e) => e.code === "invalid-input",
    );
  assert.equal(await editable.sessionName({ actor }), "Gail Chosen");
  const readSession = sessionAdapter(
    {
      session: async () => ({
        subject: { id: actor.id, displayName: "Gail Directory" },
      }),
    },
    editable,
  );
  assert.equal(
    (await readSession.read(actor)).subject.displayName,
    "Gail Chosen",
  );
  const locked = createProfileServices({
    store: pgStore,
    tenantId,
    nameEditable: false,
  });
  assert.equal(await locked.sessionName({ actor }), null);
  await assert.rejects(
    locked.setName({ actor, displayName: "X" }),
    (e) => e.code === "forbidden",
  );

  // Delegated directory access: the company photo fills an empty picture only.
  const asked = [];
  const withPhoto = (answer) =>
    createProfileServices({
      store: pgStore,
      tenantId,
      nameEditable: false,
      directoryPhoto: async (objectId, maxBytes) => {
        asked.push([objectId, maxBytes]);
        return answer;
      },
    });
  const filling = withPhoto({ bytes: JPEG });
  await filling.clearAvatar({ actor });
  const filled = await filling.read({ actor });
  assert.match(
    filled.avatarUrl,
    new RegExp(`^/api/avatars/${actor.id}\\?v=\\d+$`),
  );
  assert.deepEqual(asked, [[actor.objectId, 524288]]);
  assert.deepEqual(
    (await filling.readAvatar({ actor, subjectId: actor.id })).bytes,
    JPEG,
  );
  // Filled once: the next read does not ask again, and after a removal the
  // company photo returns only at a later check.
  assert.equal((await filling.read({ actor })).avatarUrl, filled.avatarUrl);
  await filling.clearAvatar({ actor });
  assert.equal((await filling.read({ actor })).avatarUrl, null);
  assert.equal(asked.length, 1);
  // A fresh sign-in is a new session, which checks again at once.
  const again = await identity.beginLogin({ returnPath: "/" });
  h.controls.claims = { oid: actor.objectId, sub: actor.objectId };
  const attempt = h.callbackFor(again);
  const resigned = await identity.completeLogin({
    callbackUrl: attempt.callbackUrl,
    bindingToken: attempt.bindingToken,
  });
  const actorAgain = await identity.authenticate({
    sessionToken: resigned.cookies[0].value,
  });
  assert.notEqual(actorAgain.sessionId, actor.sessionId);
  assert.ok((await filling.read({ actor: actorAgain })).avatarUrl);
  assert.equal(asked.length, 2);
  await filling.clearAvatar({ actor });
  // No photo, an unreadable directory or bytes that are no image leave it empty.
  for (const answer of [{ none: true }, null, { bytes: Buffer.from("<svg/>") }])
    assert.equal((await withPhoto(answer).read({ actor })).avatarUrl, null);
  await assert.rejects(
    (async () => {
      const failing = createProfileServices({
        store: pgStore,
        tenantId,
        nameEditable: false,
        directoryPhoto: async () => {
          throw new Error("graph down");
        },
      });
      if ((await failing.read({ actor })).avatarUrl === null)
        throw Object.assign(new Error("empty"), { code: "empty" });
    })(),
    (e) => e.code === "empty",
  );
  // A picture the person set is never replaced; the directory is not asked.
  await filling.setAvatar({ actor, bytes: PNG });
  asked.length = 0;
  const own = await withPhoto({ bytes: JPEG }).read({ actor });
  assert.deepEqual(
    (await filling.readAvatar({ actor, subjectId: actor.id })).bytes,
    PNG,
  );
  assert.ok(own.avatarUrl);
  assert.equal(asked.length, 0);
});
