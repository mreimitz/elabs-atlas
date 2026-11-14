import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import "../register-css-test-loader.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { adoptProjectTags } from "../../server/managed/tag-adoption.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { personalFolders } from "./personal-folders.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-319 tags on every asset, through the composed and mounted managed
 * server on PostgreSQL (migration 077):
 *
 * - PATCH …/documents/{id}/tags and …/folders/{id}/tags replace ({tags}) or
 *   add/remove; labels are normalised (trimmed, one space), matched ignoring
 *   case with the first spelling kept; more than 32, a 41-character tag or a
 *   body with both forms is 400 and writes nothing; If-Match is refused.
 * - A change writes no revision and no version (the document's ETag stays),
 *   one audit row with the new and previous tags; an unchanged list writes
 *   nothing.
 * - Rights: whoever may save the document (or own the folder) changes its
 *   tags; a reader is 403 on the folder; someone who cannot read it is 404
 *   on read and write alike; a CSRF-less write is refused. A Personal root
 *   carries no tags (409).
 * - Listings carry the tags (folder children, documents scan).
 * - Suggestions come only from items the caller may read: a colleague's
 *   private folder's tags are never suggested, a shared folder's are, most
 *   used first in the common spelling.
 * - Project tags are the project folder's tags: setProject writes them there
 *   (no revision when only tags change) and the card shows them; the start
 *   adoption copies a project file's YAML tags onto its folder once.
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
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-tags-db-"));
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
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(parts).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json:
              text && /json/.test(res.headers["content-type"] ?? "")
                ? JSON.parse(text)
                : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("tags on documents, folders and projects on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_tags_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-tags-engine-"));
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
  const loadEngine = () => engine;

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
  // Alice owns the folders; Bob contributes to "Team" and reads "Board";
  // Eve has no grant anywhere.
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    eve = await employee("Eve");
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const compatibility = {
    contentCompatibility: createContentCompatibility({ loadEngine }),
    catalogCompatibility: createCatalogCompatibility({ loadEngine }),
  };
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
  };
  const folders = createFolderServices({ ...settings, directory });
  const content = createContentServices(settings);
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence,
      loadEngine,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  assert.equal(typeof composed.dependencies.tags?.getDocumentTags, "function");
  const port = await serve(t, {
    ...composed.dependencies,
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
  const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who.token}` });
  const get = (who, path) => call(port, path, { headers: cookie(who) });
  const patch = (who, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "PATCH",
      headers: {
        ...cookie(who),
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      },
      body: text,
    });
  };
  const put = (who, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "PUT",
      headers: {
        ...cookie(who),
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      },
      body: text,
    });
  };
  const post = (who, path, body) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: {
        ...cookie(who),
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const assertError = (response, status, code) => {
    assert.equal(response.status, status, response.body);
    if (code) assert.equal(response.json?.code, code, response.body);
  };
  const count = async (sql, values = []) =>
    Number((await db.query(sql, values)).rows[0].n);
  const audits = (action) =>
    count("SELECT count(*)::int AS n FROM audit WHERE action=$1", [action]);
  const tagRows = () =>
    count(
      "SELECT (SELECT count(*) FROM document_tags)+(SELECT count(*) FROM folder_tags) AS n",
    );
  const row = async (id) =>
    (
      await db.query(
        "SELECT version::text AS version,head_revision_id FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const revisions = (id) =>
    count("SELECT count(*)::int AS n FROM revisions WHERE document_id=$1", [
      id,
    ]);
  const documentEtag = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const folder = async (who, parentId, folderName, extra = {}) =>
    (
      await folders.create({
        actor: who.actor,
        input: {
          parentId,
          name: folderName,
          accessMode: "inherited",
          grants: [],
          ...extra,
        },
        requestId: randomUUID(),
      })
    ).value;
  const create = async (who, folderId, title) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind: "diagram",
          yaml: `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;

  const aliceArea = await personalFolders(folders, {
    actor: alice.actor,
    requestId: randomUUID(),
  });
  const bobArea = await personalFolders(folders, {
    actor: bob.actor,
    requestId: randomUUID(),
  });
  const aliceRoot = aliceArea.value.id;
  const privateFolder = await folder(alice, aliceRoot, "Private");
  const team = await folder(alice, aliceRoot, "Team", {
    accessMode: "restricted",
    owners: [selection(alice)],
    grants: [
      { principal: selection(alice), role: "folder-owner" },
      { principal: selection(bob), role: "contributor" },
    ],
  });
  const board = await folder(alice, aliceRoot, "Board", {
    accessMode: "restricted",
    owners: [selection(alice)],
    grants: [
      { principal: selection(alice), role: "folder-owner" },
      { principal: selection(bob), role: "reader" },
    ],
  });
  const secret = await create(alice, privateFolder.id, "Secret");
  const plan = await create(alice, team.id, "Plan");
  const docTags = (id) => `/api/v1/documents/${id}/tags`;
  const folderTags = (id) => `/api/v1/folders/${id}/tags`;

  await t.test(
    "a document's tags: normalised, case-insensitive, metadata only, audited",
    async () => {
      const empty = await get(alice, docTags(plan.id));
      assert.equal(empty.status, 200, empty.body);
      validateManagedModel("ItemTags", empty.json);
      assert.deepEqual(empty.json, { tags: [], editable: true });
      const before = {
        etag: await documentEtag(plan.id),
        revisions: await revisions(plan.id),
      };
      const set = await patch(alice, docTags(plan.id), {
        tags: ["  Roadmap   2027 ", "ops", "OPS", "Team <b>"],
      });
      assert.equal(set.status, 200, set.body);
      assert.deepEqual(set.json, {
        tags: ["Roadmap 2027", "ops", "Team <b>"],
        editable: true,
      });
      // No revision and no version: the document's ETag stays.
      assert.equal(await documentEtag(plan.id), before.etag);
      assert.equal(await revisions(plan.id), before.revisions);
      assert.equal(await audits("document.tags.set"), 1);
      const audit = (
        await db.query(
          "SELECT details FROM audit WHERE action='document.tags.set'",
        )
      ).rows[0].details;
      assert.deepEqual(audit.tags, ["Roadmap 2027", "ops", "Team <b>"]);
      assert.deepEqual(audit.was, []);
      // add/remove: remove matches ignoring case, add keeps the first spelling.
      const changed = await patch(alice, docTags(plan.id), {
        remove: ["ROADMAP 2027"],
        add: ["Ops", "Q3"],
      });
      assert.equal(changed.status, 200, changed.body);
      assert.deepEqual(changed.json.tags, ["ops", "Team <b>", "Q3"]);
      assert.equal(await audits("document.tags.set"), 2);
      // Unchanged: nothing written.
      const same = await patch(alice, docTags(plan.id), { add: ["q3"] });
      assert.equal(same.status, 200, same.body);
      assert.equal(await audits("document.tags.set"), 2);
    },
  );

  await t.test("bad tag changes are 400 and write nothing", async () => {
    const rows = await tagRows();
    const audited = await audits("document.tags.set");
    const tooMany = Array.from({ length: 33 }, (_, i) => `t${i}`);
    for (const body of [
      { tags: tooMany },
      { tags: ["x".repeat(41)] },
      { tags: ["   "] },
      { tags: ["a"], add: ["b"] },
      {},
      { tags: [1] },
    ])
      assertError(await patch(alice, docTags(plan.id), body), 400);
    // Tags are metadata: If-Match is refused.
    assertError(
      await patch(
        alice,
        docTags(plan.id),
        { add: ["z"] },
        {
          "If-Match": await documentEtag(plan.id),
        },
      ),
      400,
    );
    // No CSRF token: refused, nothing written.
    const text = JSON.stringify({ add: ["z"] });
    const noCsrf = await call(port, docTags(plan.id), {
      method: "PATCH",
      headers: {
        ...cookie(alice),
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
    assert.ok([400, 403].includes(noCsrf.status), noCsrf.body);
    assert.equal(await tagRows(), rows);
    assert.equal(await audits("document.tags.set"), audited);
  });

  await t.test(
    "rights: edit right to change, read right to see, else 404",
    async () => {
      // Bob contributes to Team: he may save Plan, so he may tag it.
      const bobRead = await get(bob, docTags(plan.id));
      assert.equal(bobRead.status, 200, bobRead.body);
      assert.equal(bobRead.json.editable, true);
      const bobSet = await patch(bob, docTags(plan.id), { add: ["bob"] });
      assert.equal(bobSet.status, 200, bobSet.body);
      // Eve and Bob cannot read Alice's private folder's document: 404 both ways.
      for (const who of [eve, bob]) {
        assertError(await get(who, docTags(secret.id)), 404);
        assertError(await patch(who, docTags(secret.id), { add: ["x"] }), 404);
      }
      assertError(await get(eve, docTags(plan.id)), 404);
      assertError(await patch(eve, docTags(plan.id), { add: ["x"] }), 404);
      assertError(await get(alice, docTags(randomUUID())), 404);
      // Folders: Alice owns Board; Bob reads it (403 on change); Eve 404.
      const boardSet = await patch(alice, folderTags(board.id), {
        tags: ["Governance"],
      });
      assert.equal(boardSet.status, 200, boardSet.body);
      assert.deepEqual(boardSet.json, { tags: ["Governance"], editable: true });
      const bobBoard = await get(bob, folderTags(board.id));
      assert.equal(bobBoard.status, 200, bobBoard.body);
      assert.deepEqual(bobBoard.json, {
        tags: ["Governance"],
        editable: false,
      });
      assertError(
        await patch(bob, folderTags(board.id), { add: ["x"] }),
        403,
        "forbidden",
      );
      assertError(await get(eve, folderTags(board.id)), 404);
      assertError(await patch(eve, folderTags(board.id), { add: ["x"] }), 404);
      // A Personal root carries no tags.
      assertError(
        await patch(alice, folderTags(aliceRoot), { add: ["x"] }),
        409,
        "conflict",
      );
      assert.equal(await audits("folder.tags.set"), 1);
    },
  );

  await t.test("listings carry the tags", async () => {
    await patch(alice, folderTags(team.id), { tags: ["Delivery"] });
    const children = await get(alice, "/api/v1/folders?limit=100");
    assert.equal(children.status, 200, children.body);
    const listedFolder = children.json.items.find((f) => f.id === team.id);
    assert.deepEqual(listedFolder?.tags, ["Delivery"]);
    const untagged = children.json.items.find((f) => f.id === privateFolder.id);
    assert.ok(untagged, "the untagged folder is listed");
    assert.equal(untagged.tags, undefined);
    const documents = await get(
      alice,
      `/api/v1/documents?view=shared-drafts&folderId=${team.id}&limit=50`,
    );
    assert.equal(documents.status, 200, documents.body);
    const listed = documents.json.items.find((d) => d.id === plan.id);
    assert.deepEqual(listed?.tags, ["ops", "Team <b>", "Q3", "bob"]);
    const folderRead = await get(alice, `/api/v1/folders/${team.id}`);
    assert.equal(folderRead.status, 200, folderRead.body);
    assert.deepEqual(folderRead.json.tags, ["Delivery"]);
  });

  await t.test("suggestions only from items the caller may read", async () => {
    await patch(alice, docTags(secret.id), { tags: ["Secret Plan", "ops"] });
    const bobsOwn = await create(bob, bobArea.value.id, "Bob's");
    await patch(bob, docTags(bobsOwn.id), { tags: ["OPS", "Mine"] });
    const bobAll = await get(bob, "/api/v1/tags");
    assert.equal(bobAll.status, 200, bobAll.body);
    validateManagedModel("TagSuggestions", bobAll.json);
    const labels = bobAll.json.tags.map((s) => s.label);
    assert.ok(!labels.includes("Secret Plan"), labels.join());
    assert.ok(labels.includes("Mine"), labels.join());
    assert.ok(labels.includes("Governance"), labels.join());
    // ops: Plan (Team) and Bob's own; never Alice's private Secret.
    const ops = bobAll.json.tags.find((s) => s.label.toLowerCase() === "ops");
    assert.equal(ops.uses, 2);
    const query = await get(bob, "/api/v1/tags?query=GOV");
    assert.deepEqual(
      query.json.tags.map((s) => s.label),
      ["Governance"],
    );
    const eveAll = await get(eve, "/api/v1/tags");
    assert.equal(eveAll.status, 200, eveAll.body);
    assert.ok(
      !eveAll.json.tags.some((s) =>
        ["Secret Plan", "Governance", "Delivery"].includes(s.label),
      ),
      eveAll.body,
    );
    assertError(await get(bob, `/api/v1/tags?query=${"x".repeat(201)}`), 400);
  });

  await t.test(
    "search: tag: terms select by tag, only readable hits",
    async () => {
      const search = (who, query) =>
        get(who, `/api/v1/search?query=${encodeURIComponent(query)}&limit=50`);
      const ids = (response) => {
        assert.equal(response.status, 200, response.body);
        for (const hit of response.json.items)
          validateManagedModel("SearchHit", hit);
        return response.json.items.map((hit) => hit.id).sort();
      };
      // ops: Plan (Team, Bob contributes) and Alice's private Secret.
      assert.deepEqual(
        ids(await search(alice, "tag:ops")),
        [plan.id, secret.id].sort(),
      );
      // Bob never finds Alice's private document, by tag or otherwise.
      const bobOps = await search(bob, "tag:OPS");
      assert.ok(!ids(bobOps).includes(secret.id), bobOps.body);
      assert.ok(ids(bobOps).includes(plan.id), bobOps.body);
      const hit = bobOps.json.items.find((h) => h.id === plan.id);
      assert.deepEqual(hit.tags, ["ops", "Team <b>", "Q3", "bob"]);
      // Tags alone match no text: no ranges, no comments.
      assert.deepEqual(hit.titleRanges, []);
      assert.deepEqual(hit.matches, []);
      assert.equal(bobOps.json.comments?.length ?? 0, 0);
      assert.deepEqual(ids(await search(bob, 'tag:"secret plan"')), []);
      assert.deepEqual(ids(await search(alice, 'tag:"Secret Plan"')), [
        secret.id,
      ]);
      // Every tag term must hold; the rest is matched as text.
      assert.deepEqual(ids(await search(alice, "tag:ops tag:q3")), [plan.id]);
      assert.deepEqual(ids(await search(alice, "tag:ops Secret")), [secret.id]);
      assert.deepEqual(ids(await search(eve, "tag:ops")), []);
      // A malformed tag term is 400.
      assertError(await search(alice, `tag:${"x".repeat(41)}`), 400);
    },
  );

  await t.test("project tags are the project folder's tags", async () => {
    const created = await post(alice, "/api/v1/projects", {
      parentFolderId: aliceArea.children["personal-documents"].id,
      name: "Alpha",
      slug: "alpha",
      type: "software",
      summary: "Maps",
    });
    assert.equal(created.status, 201, created.body);
    const project = created.json.document;
    const projectFolder = created.json.folder;
    const before = await revisions(project.id);
    const set = await put(
      alice,
      `/api/v1/projects/${project.id}`,
      { tags: ["Maps", "Data Platform", "maps"] },
      { "If-Match": await documentEtag(project.id) },
    );
    assert.equal(set.status, 200, set.body);
    assert.deepEqual(set.json.project.tags, ["Maps", "Data Platform"]);
    // Tags alone save no revision; they are the folder's.
    assert.equal(await revisions(project.id), before);
    const viaFolder = await get(alice, folderTags(projectFolder.id));
    assert.deepEqual(viaFolder.json, {
      tags: ["Maps", "Data Platform"],
      editable: true,
    });
    // The folder editor changes the project's tags (a draft lists under "mine").
    await patch(alice, folderTags(projectFolder.id), { add: ["GIS"] });
    const cards = await get(
      alice,
      "/api/v1/projects?scope=mine&tag=data%20platform",
    );
    assert.equal(cards.status, 200, cards.body);
    const card = cards.json.items.find((c) => c.documentId === project.id);
    assert.deepEqual(card?.tags, ["Maps", "Data Platform", "GIS"]);
  });

  await t.test(
    "the start adoption copies a project file's YAML tags once",
    async () => {
      const created = await post(alice, "/api/v1/projects", {
        parentFolderId: aliceArea.children["personal-documents"].id,
        name: "Beta",
        slug: "beta",
        type: "software",
        summary: "Old",
      });
      assert.equal(created.status, 201, created.body);
      const project = created.json.document;
      const projectFolder = created.json.folder;
      // A file from before this release: tags only in its YAML.
      const text = (
        await db.query(
          "SELECT convert_from(r.source_bytes,'UTF8') AS t FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
          [project.id],
        )
      ).rows[0].t;
      await content.save({
        actor: alice.actor,
        documentId: project.id,
        input: {
          expectedRevisionId: (await row(project.id)).head_revision_id,
          yaml: `${text.trimEnd()}\ntags: [geo, ai]\n`,
          schemaVersion: "1",
          summary: "Save",
        },
        ifMatch: await documentEtag(project.id),
        requestId: randomUUID(),
      });
      await db.query("UPDATE tag_adoption_state SET adopted_at=NULL");
      // Before the adoption: the card shows the YAML tags.
      const early = await get(alice, `/api/v1/projects/${project.id}`);
      assert.deepEqual(early.json.project.tags, ["geo", "ai"]);
      const events = [];
      const result = await adoptProjectTags(store, {
        batch: 1,
        logger: (e) => events.push(e),
      });
      assert.equal(result.done, true);
      assert.ok(result.folders >= 1);
      assert.deepEqual(
        (await get(alice, folderTags(projectFolder.id))).json.tags,
        ["geo", "ai"],
      );
      assert.equal(events.at(-1).event, "project-tags-adoption");
      // Done once: a second run changes nothing, and the folder's tags rule.
      await patch(alice, folderTags(projectFolder.id), { remove: ["ai"] });
      const again = await adoptProjectTags(store);
      assert.deepEqual(again, { folders: 0, tags: 0, done: true });
      assert.deepEqual(
        (await get(alice, `/api/v1/projects/${project.id}`)).json.project.tags,
        ["geo"],
      );
      // A folder whose tags were all removed shows none (not the YAML's).
      await patch(alice, folderTags(projectFolder.id), { tags: [] });
      assert.deepEqual(
        (await get(alice, `/api/v1/projects/${project.id}`)).json.project.tags,
        [],
      );
    },
  );
});
