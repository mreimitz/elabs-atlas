import { personalFolders } from "./personal-folders.mjs";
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
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import {
  PAGE_TEXTS_SQL,
  createProjectServices,
} from "../../server/managed/project-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { inspectProfileDescriptor } from "../../server/managed/profile-descriptor.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { perItemStore } from "./per-item-store.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-260 projects on PostgreSQL (RS-23 contract §2, §3, §4 and §12), through
 * the real composition and the `/api/v1/projects` routes. Alice creates a
 * project in her Personal › Documents (201, the folder hers alone, the file
 * at stage planning with her as owner); a parent outside a home is 400, a
 * parent inside a project 409, someone else's folder 404. In Public ›
 * Projects only an administrator (Erin) creates (Bob 403), the slug must be
 * free there (409), and no plain folder is made there (400). setProject
 * needs If-Match (428, stale 412), refuses `contributors` naming it and
 * `stage` (400), is 404 for someone who cannot read the project and 403 for
 * a reader of its publication alone; its references follow the contract §2
 * rows (ref-invalid outside the folder, of the wrong kind, a releases
 * document without `kind: release-notes`, an owner who is nobody; ref-missing
 * for what the saver cannot read); only the owner or an administrator
 * changes `owner` (a co-owner is 403, DG-262), and the new owner gains the
 * folder-owner grant;
 * the title and the folder follow `name`. The list shows published projects
 * by default, the caller's own drafts under scope mine and never another
 * person's draft, with its filters and archived left out by default. The
 * uses route lists documents outside the project that pin into it. A
 * folder publication of the project folder into Public › Projects rewrites
 * the project file's references to the Public copies; a taken slug is 409
 * and a plain folder's documents are refused there.
 *
 * DG-261 (contract §4, §5, §8): PUT …/stage needs If-Match (428, stale
 * 412), is 403 for a reader who may not move it and 404 for someone who
 * cannot read it, takes one of five stages and a reason only with archived
 * (400 otherwise or past 500 characters), writes archivedReason and drops
 * it on leaving archived. A Personal or never-published project gets one
 * revision "Moved to <Stage>"; a published Public project is published at
 * it in the same transaction (a self-approved proposal, audited
 * project.stage), and a fault in that publish writes nothing. Its members
 * except the mover get a project-stage inbox entry, unless they muted it. A
 * card's etag is usable for the move. A document's ::project pins a project
 * file under pin kind project; any other kind is ref-invalid.
 *
 * DG-262 (contract §4, §5, §6), on the published Public copy: an
 * application is 201 and one open per applicant (409 again, 409 for a
 * member or manager), withdrawn only by its applicant and decided only by a
 * manager (403 otherwise, 404 for anyone else), once (409); it notifies the
 * owner and the folder's owners, a decline the applicant. An approval
 * writes the contributor, the decision and the folder-owner grant in one
 * transaction: an injected fault on the grant leaves none of them. The
 * hand-over is the owner's (to a co-owner only, 409 otherwise) or an
 * administrator's; a co-owner is 403. A follower and each member get one
 * project-stage entry per published move and one project-release entry per
 * publication of the releases document; none after unfollowing; a member
 * cannot unfollow (409).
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
const cursorKeys = `it:${Buffer.alloc(32, 5).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const rejectsWith = async (promise, codes) => {
  let caught;
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `${error.name}:${error.code}`);
    caught = error;
    return true;
  });
  return caught;
};
const RELEASES = [
  "---",
  "kind: release-notes",
  "title: Releases",
  "---",
  "",
  "## 1.0.0 — 2026-10-01",
  "",
  "- **New** First release",
  "",
].join("\n");

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-projects-db-"));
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

test("projects on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_projects_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-projects-engine-"));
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
  // Alice and Bob own Personal projects; Carol contributes to Erin's
  // Public project; Erin is an administrator.
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
    carol = await employee("Carol"),
    erin = await employee("Erin", [adminGroup]);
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
  const review = createReviewServices({ ...settings, loadEngine });
  const publications = createFolderPublicationServices({
    ...settings,
    loadEngine,
    reviewServices: review,
  });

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
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility, loadEngine }),
    },
  });
  t.after(() => composed.close());
  // The composition wires the project services (contract §4).
  const projects = composed.dependencies.projects;
  for (const method of [
    "listProjects",
    "getProject",
    "createProject",
    "setProject",
    "projectUses",
    "setProjectStage",
    "setProjectContributors",
    "setProjectOwner",
    "applyToProject",
    "listApplications",
    "decideApplication",
    "followProject",
    "unfollowProject",
    "addProjectRelease",
  ])
    assert.equal(typeof projects?.[method], "function", method);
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
  const unsafe = (who, extra = {}) => ({
    ...cookie(who),
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const getHttp = (who, path, extra = {}) =>
    call(port, path, { headers: { ...cookie(who), ...extra } });
  const sendJson =
    (method) =>
    (who, path, body, extra = {}) => {
      const text = JSON.stringify(body);
      return call(port, path, {
        method,
        headers: unsafe(who, {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(text),
          ...extra,
        }),
        body: text,
      });
    };
  const postJson = sendJson("POST"),
    putJson = sendJson("PUT");
  const assertError = (response, status, code) => {
    assert.equal(response.status, status, response.body);
    assert.equal(response.json?.code, code, response.body);
  };

  // Areas.
  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  // Contract §3: the Projects slot, named Projects.
  assert.equal(publicArea.children["public-projects"]?.name, "Projects");
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  const personal = async (who) =>
    Object.fromEntries(
      Object.entries(
        (
          await personalFolders(folders, {
            actor: who.actor,
            requestId: randomUUID(),
          })
        ).children,
      ).map(([slot, f]) => [slot, f.id]),
    );
  const alicePersonal = await personal(alice),
    bobPersonal = await personal(bob);
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });

  const row = async (id) =>
    (
      await db.query(
        "SELECT id,kind,folder_id,owner_id,title,visibility,head_revision_id,publication_id,published_as,version,deleted_at FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const headText = async (id) =>
    (
      await db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].text;
  const publishedText = async (id) =>
    (
      await db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].text;
  const folderRow = async (id) =>
    (
      await db.query(
        "SELECT id,parent_id,name,slot,version::text AS version FROM folders WHERE id=$1",
        [id],
      )
    ).rows[0];
  const grantsOf = async (folderId) =>
    (
      await db.query(
        "SELECT object_id,role FROM folder_grants WHERE folder_id=$1 ORDER BY role,object_id",
        [folderId],
      )
    ).rows.map((g) => [g.object_id, g.role]);
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions",
      )
    ).rows[0];
  const documentEtag = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const create = async (who, folderId, title, kind, text) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (who, id, text) =>
    content.save({
      actor: who.actor,
      documentId: id,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
      },
      ifMatch: await documentEtag(id),
      requestId: randomUUID(),
    });
  // An Image asset as the upload path stores its object (DG-145).
  async function imageAsset(who, folderId, title) {
    const objectId = randomUUID(),
      objectKey = `image/${randomUUID()}`,
      bytes = randomBytes(64),
      hash = `sha256:${sha(bytes)}`;
    await db.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
      [objectId, objectKey, hash, bytes.length],
    );
    await db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
      objectKey,
      bytes,
    ]);
    return (
      await content.createImage({
        actor: who.actor,
        folderId,
        title,
        descriptor: `asset: ${hash}\ntitle: ${title}\nalt: ${title} picture\n`,
        assetId: objectId,
        requestId: randomUUID(),
      })
    ).value;
  }
  const createProject = (who, input) =>
    postJson(who, "/api/v1/projects", input);
  const projectOf = (id) => `/api/v1/projects/${id}`;
  const list = async (who, query = "") => {
    const response = await getHttp(who, `/api/v1/projects${query}`);
    assert.equal(response.status, 200, response.body);
    return response.json.items;
  };
  const listed = async (who, query, id) =>
    (await list(who, query)).find((card) => card.documentId === id);
  // The project service's own refusal, for the diagnostics the HTTP error
  // does not carry.
  const setRefused = async (who, documentId, input) => {
    const error = await rejectsWith(
      projects.setProject({
        actor: who.actor,
        documentId,
        input,
        ifMatch: await documentEtag(documentId),
        requestId: randomUUID(),
      }),
      ["invalid-content"],
    );
    return (error.diagnostics ?? []).map((d) => [d.code, d.message]);
  };
  const ws = (id) => `ws/${id}`;
  /** DG-331: a profile refusal quotes the reference and names the finder call. */
  const quoting = (message, id, kind) =>
    `${message} Reference: "ws/${id}". To find one you may use, use find with kind=${kind}.`;

  let alpha, alphaFolder;
  await t.test(
    "createProject in the caller's Personal › Documents makes the folder and the file in one step",
    async () => {
      const before = await counts();
      const response = await createProject(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "Alpha",
        slug: "alpha",
        type: "software",
        summary: "Maps from YAML",
      });
      assert.equal(response.status, 201, response.body);
      validateManagedModel("ProjectCreated", response.json);
      alpha = response.json.document;
      alphaFolder = response.json.folder;
      assert.equal(alpha.kind, "project");
      assert.equal(alpha.folderId, alphaFolder.id);
      assert.equal(response.headers.etag, await documentEtag(alpha.id));
      const after = await counts();
      assert.equal(after.folders, before.folders + 1);
      assert.equal(after.documents, before.documents + 1);
      // The folder: named for the project, below Personal › Documents, the
      // caller its only owner with the matching folder-owner grant.
      const folder = await folderRow(alphaFolder.id);
      assert.deepEqual(
        [folder.parent_id, folder.name, folder.slot],
        [alicePersonal["personal-documents"], "Alpha", null],
      );
      assert.deepEqual(await grantsOf(alphaFolder.id), [
        [alice.actor.objectId, "folder-owner"],
      ]);
      // The file: stage planning, owner the caller, titled by the name.
      const stored = await row(alpha.id);
      assert.equal(stored.title, "Alpha");
      assert.equal(stored.owner_id, alice.actor.id);
      const inspected = inspectProfileDescriptor(
        "project",
        await headText(alpha.id),
      );
      assert.equal(inspected.valid, true);
      assert.deepEqual(inspected.profile, {
        name: "Alpha",
        slug: "alpha",
        type: "software",
        stage: "planning",
        summary: "Maps from YAML",
        owner: { subject: alice.actor.id },
      });
      // getProject: the resolved project; the body's etag is the edits'
      // If-Match token, the header the read tag (DG-338, contract 1.3.0).
      const read = await getHttp(alice, projectOf(alpha.id));
      assert.equal(read.status, 200, read.body);
      validateManagedModel("ProjectResolved", read.json);
      assert.equal(read.json.etag, await documentEtag(alpha.id));
      assert.match(read.headers.etag, /^"[a-f0-9]{64}"$/);
      assert.equal(read.headers["cache-control"], "no-store");
      const unchanged = await getHttp(alice, projectOf(alpha.id), {
        "If-None-Match": read.headers.etag,
      });
      assert.equal(unchanged.status, 304, unchanged.body);
      assert.equal(unchanged.body, "");
      assert.equal(unchanged.headers.etag, read.headers.etag);
      // Bob may not read the draft: his matching tag gets the refusal, never 304.
      assertError(
        await getHttp(bob, projectOf(alpha.id), {
          "If-None-Match": read.headers.etag,
        }),
        404,
        "not-found",
      );
      assert.equal(read.json.project.name, "Alpha");
      assert.equal(read.json.project.stage, "planning");
      assert.deepEqual(read.json.project.owner, {
        id: alice.actor.id,
        displayName: "Alice",
      });
      assert.equal(read.json.publicationId, null);
      // Nobody else reads Alice's draft: 404, as for no project at all.
      assertError(await getHttp(bob, projectOf(alpha.id)), 404, "not-found");
      assertError(
        await getHttp(alice, projectOf(randomUUID())),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "a project goes only below a home, never inside another project, never in someone else's area",
    async () => {
      const before = await counts();
      const input = (parentFolderId, slug) => ({
        parentFolderId,
        name: "Misplaced",
        slug,
        type: "demo",
      });
      // A Public folder outside Public › Projects is no home of a project,
      // not even for an administrator. DG-297: every folder of one's own
      // Personal area is a home now (managed-free-personal proves it), so
      // the former refusals there (Personal › Diagrams and the Personal
      // root) became this refusal outside the Public home.
      assertError(
        await createProject(erin, input(pub["public-assets"], "misplaced")),
        400,
        "invalid-request",
      );
      // Inside a project folder: no nesting (contract §2, 409).
      assertError(
        await createProject(alice, input(alphaFolder.id, "inner")),
        409,
        "conflict",
      );
      // Bob cannot see Alice's Personal › Documents.
      assertError(
        await createProject(
          bob,
          input(alicePersonal["personal-documents"], "intruder"),
        ),
        404,
        "not-found",
      );
      assert.deepEqual(await counts(), before);
    },
  );

  let gamma, gammaFolder;
  await t.test(
    "in Public › Projects only an administrator creates, with a free slug, and no plain folder is made there",
    async () => {
      const before = await counts();
      const input = (slug) => ({
        parentFolderId: pub["public-projects"],
        name: "Gamma",
        slug,
        type: "research",
      });
      assertError(await createProject(bob, input("gamma")), 403, "forbidden");
      assert.deepEqual(await counts(), before);
      const response = await createProject(erin, input("gamma"));
      assert.equal(response.status, 201, response.body);
      gamma = response.json.document;
      gammaFolder = response.json.folder;
      assert.equal(
        (await folderRow(gammaFolder.id)).parent_id,
        pub["public-projects"],
      );
      assert.equal((await row(gamma.id)).visibility, "shared");
      // A second Public project with the same slug: 409, nothing written.
      const taken = await counts();
      assertError(
        await createProject(erin, { ...input("gamma"), name: "Gamma two" }),
        409,
        "conflict",
      );
      assert.deepEqual(await counts(), taken);
      // A Personal project may reuse a Public slug (only Public is unique).
      const reuse = await createProject(bob, {
        parentFolderId: bobPersonal["personal-documents"],
        name: "Bob's gamma",
        slug: "gamma",
        type: "demo",
      });
      assert.equal(reuse.status, 201, reuse.body);
      // POST /api/v1/folders below Public › Projects: 400, even for an
      // administrator (contract §3: groups do not exist).
      const folders0 = (await counts()).folders;
      assertError(
        await postJson(erin, "/api/v1/folders", {
          parentId: pub["public-projects"],
          name: "Group",
          accessMode: "inherited",
          owners: [selection(erin)],
          grants: [{ principal: selection(erin), role: "folder-owner" }],
        }),
        400,
        "invalid-request",
      );
      assert.equal((await counts()).folders, folders0);
    },
  );

  // Alpha's documents: an about page, a releases document, notes without
  // the release-notes front matter, a picture and a diagram inside; a page
  // and a picture outside, in Alice's Personal › Documents; Bob's private
  // page, which Alice cannot read.
  let about, releases, notes, picture, flow, outsidePage, outsidePicture;
  let bobPage;
  await t.test(
    "setProject needs If-Match and refuses contributors and stage",
    async () => {
      flow = await create(
        alice,
        alphaFolder.id,
        "Flow",
        "diagram",
        'diagram: "1"\ntitle: Flow\nnodes:\n  - id: a\n  - id: b\n',
      );
      about = await create(
        alice,
        alphaFolder.id,
        "About",
        "doc",
        `# About\n\n::diagram{ref=ws/${flow.id}}\n`,
      );
      releases = await create(
        alice,
        alphaFolder.id,
        "Releases",
        "doc",
        RELEASES,
      );
      notes = await create(alice, alphaFolder.id, "Notes", "doc", "# Notes\n");
      picture = await imageAsset(alice, alphaFolder.id, "Logo");
      outsidePage = await create(
        alice,
        alicePersonal["personal-documents"],
        "Talk",
        "doc",
        `# Talk\n\n::diagram{ref=ws/${flow.id}}\n`,
      );
      outsidePicture = await imageAsset(
        alice,
        alicePersonal["personal-documents"],
        "Elsewhere",
      );
      bobPage = await create(
        bob,
        bobPersonal["personal-documents"],
        "Bob's page",
        "doc",
        "# Bob\n",
      );

      const path = projectOf(alpha.id);
      const before = await counts();
      assertError(
        await putJson(alice, path, { summary: "x" }),
        428,
        "precondition-required",
      );
      const stale = aggregateEtag({
        tenantId,
        kind: "document",
        id: alpha.id,
        version: "999",
      });
      assertError(
        await putJson(alice, path, { summary: "x" }, { "If-Match": stale }),
        412,
        "precondition-failed",
      );
      const current = { "If-Match": await documentEtag(alpha.id) };
      const contributors = await putJson(
        alice,
        path,
        { contributors: [{ subject: bob.actor.id, since: "2026-10-01" }] },
        current,
      );
      assertError(contributors, 400, "invalid-request");
      assert.match(contributors.json.error, /contributors/);
      assertError(
        await putJson(alice, path, { stage: "building" }, current),
        400,
        "invalid-request",
      );
      assertError(
        await putJson(alice, path, { nickname: "x" }, current),
        400,
        "invalid-request",
      );
      // Someone who cannot read the project: 404.
      assertError(
        await putJson(bob, path, { summary: "x" }, current),
        404,
        "not-found",
      );
      assert.deepEqual(await counts(), before);
    },
  );

  await t.test("setProject checks the references of contract §2", async () => {
    const before = await counts();
    // image, about, releases and gallery name assets below the folder.
    const outsideAbout = await setRefused(alice, alpha.id, {
      about: ws(outsidePage.id),
    });
    assert.deepEqual(outsideAbout, [
      [
        "ref-invalid",
        quoting(
          "`about` names a document that is not in this project's folder or below it.",
          outsidePage.id,
          "include",
        ),
      ],
    ]);
    assert.deepEqual(
      await setRefused(alice, alpha.id, {
        gallery: [ws(picture.id), ws(outsidePicture.id)],
      }),
      [
        [
          "ref-invalid",
          quoting(
            "`gallery[1]` names a document that is not in this project's folder or below it.",
            outsidePicture.id,
            "image",
          ),
        ],
      ],
    );
    assert.deepEqual(
      await setRefused(alice, alpha.id, { image: ws(outsidePicture.id) }),
      [
        [
          "ref-invalid",
          quoting(
            "`image` names a document that is not in this project's folder or below it.",
            outsidePicture.id,
            "image",
          ),
        ],
      ],
    );
    // Of the wrong kind.
    assert.deepEqual(
      await setRefused(alice, alpha.id, { image: ws(about.id) }),
      [
        [
          "ref-invalid",
          quoting(
            "`image` names a document that is not an Image asset.",
            about.id,
            "image",
          ),
        ],
      ],
    );
    // releases needs the release-notes front matter.
    assert.deepEqual(
      await setRefused(alice, alpha.id, { releases: ws(notes.id) }),
      [
        [
          "ref-invalid",
          quoting(
            "`releases` names a document whose front matter is not `kind: release-notes`.",
            notes.id,
            "include",
          ),
        ],
      ],
    );
    // products and related name what the saver may read: Bob's page and
    // no document at all are ref-missing.
    assert.deepEqual(
      await setRefused(alice, alpha.id, { related: [ws(bobPage.id)] }),
      [
        [
          "ref-missing",
          quoting(
            "`related[0]` names a document you cannot read, or none.",
            bobPage.id,
            "any",
          ),
        ],
      ],
    );
    const unknownProduct = randomUUID();
    assert.deepEqual(
      await setRefused(alice, alpha.id, { products: [ws(unknownProduct)] }),
      [
        [
          "ref-missing",
          quoting(
            "`products[0]` names a document you cannot read, or none.",
            unknownProduct,
            "product",
          ),
        ],
      ],
    );
    // Over HTTP the same refusal is 422.
    assertError(
      await putJson(
        alice,
        projectOf(alpha.id),
        { about: ws(outsidePage.id) },
        { "If-Match": await documentEtag(alpha.id) },
      ),
      422,
      "validation-failed",
    );
    assert.deepEqual(await counts(), before);

    // A valid change: the title and the folder follow the name; anything
    // outside the folder may be related; comments and other keys stay.
    const response = await putJson(
      alice,
      projectOf(alpha.id),
      {
        name: "Alpha One",
        image: ws(picture.id),
        about: ws(about.id),
        releases: ws(releases.id),
        gallery: [ws(picture.id)],
        related: [ws(outsidePage.id)],
        tags: ["maps"],
      },
      { "If-Match": await documentEtag(alpha.id) },
    );
    assert.equal(response.status, 200, response.body);
    validateManagedModel("ProjectResolved", response.json);
    assert.equal(response.headers.etag, await documentEtag(alpha.id));
    assert.deepEqual(response.json.diagnostics, []);
    const project = response.json.project;
    assert.equal(project.name, "Alpha One");
    assert.equal(project.image.documentId, picture.id);
    assert.equal(project.image.status, "draft");
    assert.equal(project.about.documentId, about.id);
    assert.equal(project.releases.documentId, releases.id);
    assert.deepEqual(
      project.related.map((a) => a.documentId),
      [outsidePage.id],
    );
    assert.equal((await row(alpha.id)).title, "Alpha One");
    assert.equal((await folderRow(alphaFolder.id)).name, "Alpha One");
    const text = await headText(alpha.id);
    assert.equal(inspectProfileDescriptor("project", text).valid, true);
    assert.match(text, /^stage: planning$/m);
    // Its references are pinned like a document's (`references: follow`).
    const pinned = (
      await db.query(
        "SELECT p.document_id FROM documents d JOIN revision_dependencies p ON p.revision_id=d.head_revision_id WHERE d.id=$1",
        [alpha.id],
      )
    ).rows.map((r) => r.document_id);
    for (const id of [picture.id, about.id, releases.id, outsidePage.id])
      assert.ok(pinned.includes(id), `${id} pinned`);
    // The revision is the ordinary save's: one more, nothing else.
    const after = await counts();
    assert.equal(after.revisions, before.revisions + 1);
    assert.equal(after.documents, before.documents);

    // Only the project renames: the folder's own rename and the project
    // file's document rename are refused, and nothing changes.
    await rejectsWith(
      folders.rename({
        actor: alice.actor,
        folderId: alphaFolder.id,
        input: { name: "Alpha Two" },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "folder",
          id: alphaFolder.id,
          version: (await folderRow(alphaFolder.id)).version,
        }),
        requestId: randomUUID(),
      }),
      ["project-rename"],
    );
    await rejectsWith(
      content.rename({
        actor: alice.actor,
        documentId: alpha.id,
        input: { title: "Alpha Two" },
        ifMatch: await documentEtag(alpha.id),
        requestId: randomUUID(),
      }),
      ["project-rename"],
    );
    assert.equal((await row(alpha.id)).title, "Alpha One");
    assert.equal((await folderRow(alphaFolder.id)).name, "Alpha One");
    assert.deepEqual(await counts(), after);
  });

  await t.test(
    "only the owner or an administrator changes owner; the new owner gains the folder-owner grant",
    async () => {
      // Alice makes Bob a co-owner and Carol a contributor of Alpha's
      // folder. (A folder in Public takes co-owner grants only, so the
      // contributor case needs a Personal project.)
      const setAlphaGrants = async (coOwners, contributors) =>
        folders.setGrants({
          actor: alice.actor,
          folderId: alphaFolder.id,
          input: {
            accessMode: "inherited",
            owners: coOwners.map(selection),
            grants: [
              ...coOwners.map((who) => ({
                principal: selection(who),
                role: "folder-owner",
              })),
              ...contributors.map((who) => ({
                principal: selection(who),
                role: "contributor",
              })),
            ],
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "folder",
            id: alphaFolder.id,
            version: (await folderRow(alphaFolder.id)).version,
          }),
          requestId: randomUUID(),
        });
      await setAlphaGrants([alice, bob], [carol]);
      const alphaPath = projectOf(alpha.id);
      // Owner decision 2026-10-26 (DG-262): a co-owner who is not the
      // owner may not hand the project over, through setProject or the
      // owner route; nothing is written.
      const frozen = await counts();
      const headBefore = await headText(alpha.id);
      assertError(
        await putJson(
          bob,
          alphaPath,
          { owner: { subject: bob.actor.id } },
          { "If-Match": await documentEtag(alpha.id) },
        ),
        403,
        "forbidden",
      );
      assert.deepEqual(await counts(), frozen);
      assert.equal(await headText(alpha.id), headBefore);
      // The owner hands it to her co-owner Bob, and Bob, now the owner,
      // hands it back.
      for (const [from, to] of [
        [alice, bob],
        [bob, alice],
      ]) {
        const handed = await putJson(
          from,
          alphaPath,
          { owner: { subject: to.actor.id } },
          { "If-Match": await documentEtag(alpha.id) },
        );
        assert.equal(handed.status, 200, handed.body);
        assert.equal(handed.json.project.owner.id, to.actor.id);
      }
      await setAlphaGrants([alice], [carol]);
      // Carol edits the project but may not hand it over.
      const before = await counts();
      assertError(
        await putJson(
          carol,
          alphaPath,
          { owner: { subject: carol.actor.id } },
          { "If-Match": await documentEtag(alpha.id) },
        ),
        403,
        "forbidden",
      );
      assert.deepEqual(await counts(), before);
      const edit = await putJson(
        carol,
        alphaPath,
        { summary: "Carol's words" },
        { "If-Match": await documentEtag(alpha.id) },
      );
      assert.equal(edit.status, 200, edit.body);
      assert.equal(edit.json.project.summary, "Carol's words");
      assert.equal(edit.json.project.owner.id, alice.actor.id);
      const path = projectOf(gamma.id);
      // An owner who is nobody: ref-invalid, refused in a shared file.
      assert.deepEqual(
        await setRefused(erin, gamma.id, { owner: { subject: randomUUID() } }),
        [
          [
            "ref-invalid",
            "`owner.subject` names no active person of this organization.",
          ],
        ],
      );
      // Erin, an administrator, hands it to Carol: Carol becomes a
      // co-owner of the folder.
      const handed = await putJson(
        erin,
        path,
        { owner: { subject: carol.actor.id } },
        { "If-Match": await documentEtag(gamma.id) },
      );
      assert.equal(handed.status, 200, handed.body);
      assert.deepEqual(handed.json.project.owner, {
        id: carol.actor.id,
        displayName: "Carol",
      });
      assert.deepEqual(
        (await grantsOf(gammaFolder.id)).filter(
          ([objectId]) => objectId === carol.actor.objectId,
        ),
        [[carol.actor.objectId, "folder-owner"]],
      );
    },
  );

  let bobby;
  await t.test(
    "listProjects: published by default, the caller's own drafts under mine, filters and archived",
    async () => {
      bobby = (
        await createProject(bob, {
          parentFolderId: bobPersonal["personal-documents"],
          name: "Bobby",
          slug: "bobby",
          type: "demo",
        })
      ).json.document;
      // By default a Personal draft is never listed, not even to its owner.
      assert.equal(await listed(alice, "", alpha.id), undefined);
      assert.equal(await listed(bob, "", bobby.id), undefined);
      // Gamma, which Erin created in Public, was published at once
      // (owner decision 2026-11-04): everyone lists it.
      assert.equal((await listed(bob, "", gamma.id))?.draft, false);
      const gammaCard = await listed(erin, "", gamma.id);
      assert.equal(gammaCard?.draft, false);
      // Scope mine: the caller's own drafts, never another person's.
      const mine = await list(alice, "?scope=mine");
      const card = mine.find((c) => c.documentId === alpha.id);
      validateManagedModel("ProjectCard", card);
      assert.equal(card.draft, true);
      assert.equal(card.name, "Alpha One");
      assert.equal(card.etag, await documentEtag(alpha.id));
      assert.equal(card.iconDocumentId, picture.id);
      assert.equal(card.permissions.setStage, true);
      assert.deepEqual(card.owner, {
        id: alice.actor.id,
        displayName: "Alice",
      });
      assert.ok(!mine.some((c) => c.documentId === bobby.id));
      assert.ok(
        (await list(bob, "?scope=mine")).some((c) => c.documentId === bobby.id),
      );
      assert.ok(
        !(await list(bob, "?scope=mine")).some(
          (c) => c.documentId === alpha.id,
        ),
      );
      // Filters.
      const has = async (query, id = alpha.id) =>
        (await list(alice, query)).some((c) => c.documentId === id);
      assert.equal(await has("?scope=mine&type=software"), true);
      assert.equal(await has("?scope=mine&type=demo"), false);
      assert.equal(await has("?scope=mine&stage=planning"), true);
      assert.equal(await has("?scope=mine&stage=building"), false);
      assert.equal(await has("?scope=mine&tag=maps"), true);
      assert.equal(await has("?scope=mine&tag=other"), false);
      assert.equal(await has(`?scope=mine&owner=${alice.actor.id}`), true);
      assert.equal(await has(`?scope=mine&owner=${bob.actor.id}`), false);
      assert.equal(await has("?scope=mine&q=alpha"), true);
      assert.equal(await has("?scope=mine&q=maps"), true);
      assert.equal(await has("?scope=mine&q=zebra"), false);
      assert.equal(await has("?scope=contributing"), false);
      // Archived projects are left out unless asked for. The stage moves
      // through its own flow (DG-261); here a text save archives Bobby.
      await save(
        bob,
        bobby.id,
        (await headText(bobby.id)).replace(
          /^stage: planning$/m,
          "stage: archived",
        ),
      );
      const bobHas = async (query) =>
        (await list(bob, query)).some((c) => c.documentId === bobby.id);
      assert.equal(await bobHas("?scope=mine"), false);
      assert.equal(await bobHas("?scope=mine&archived=true"), true);
      assert.equal(await bobHas("?scope=mine&stage=archived"), true);
      // Paging: one card a page, a sealed cursor bound to its filters.
      const first = await getHttp(alice, "/api/v1/projects?scope=mine&limit=1");
      assert.equal(first.status, 200, first.body);
      assert.equal(first.json.items.length, 1);
      // Bad filters are 400 before the service.
      assertError(
        await getHttp(alice, "/api/v1/projects?scope=everyone"),
        400,
        "invalid-request",
      );
    },
  );

  await t.test(
    "the uses route lists documents outside the project that pin into it",
    async () => {
      const uses = await getHttp(alice, `${projectOf(alpha.id)}/uses`);
      assert.equal(uses.status, 200, uses.body);
      validateManagedModel("DocumentUsedIn", uses.json);
      const ids = uses.json.items.map((i) => i.documentId);
      // Talk shows Flow from outside; About shows it from inside.
      assert.ok(ids.includes(outsidePage.id), uses.body);
      assert.ok(!ids.includes(about.id), uses.body);
      assertError(
        await getHttp(bob, `${projectOf(alpha.id)}/uses`),
        404,
        "not-found",
      );
      // Not a project: 404.
      assertError(
        await getHttp(alice, `${projectOf(outsidePage.id)}/uses`),
        404,
        "not-found",
      );
    },
  );

  let alphaPublic;
  await t.test(
    "a folder publication of the project folder rewrites its references to the Public copies",
    async () => {
      // Talk stays in Alice's Personal area: related may not name an
      // unpublished document outside the folder in Public.
      const cleared = await putJson(
        alice,
        projectOf(alpha.id),
        { related: null },
        { "If-Match": await documentEtag(alpha.id) },
      );
      assert.equal(cleared.status, 200, cleared.body);
      const plan = await publications.preview({
        actor: alice.actor,
        folderId: alphaFolder.id,
        input: { destinationFolderId: pub["public-projects"] },
        requestId: randomUUID(),
      });
      assert.deepEqual(plan.blockers, []);
      assert.equal(plan.mode, "request");
      const requested = await publications.create({
        actor: alice.actor,
        input: {
          sourceFolderId: alphaFolder.id,
          destinationFolderId: pub["public-projects"],
        },
        requestId: randomUUID(),
      });
      const approved = await publications.approve({
        actor: erin.actor,
        folderPublicationId: requested.value.id,
        input: { comment: "Welcome." },
        ifMatch: requested.etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      assert.equal(approved.value.status, "approved");
      const copyOf = (id) =>
        approved.value.items.find((i) => i.sourceDocumentId === id)
          .publicDocumentId;
      const copy = await row(copyOf(alpha.id));
      alphaPublic = copy;
      assert.equal(copy.kind, "project");
      assert.ok(copy.publication_id);
      assert.equal(
        (await folderRow(copy.folder_id)).parent_id,
        pub["public-projects"],
      );
      // Every ws/ reference of the copy names a Public copy, none Alice's
      // drafts; the other keys are as written.
      const text = await publishedText(copy.id);
      const profile = inspectProfileDescriptor("project", text).profile;
      assert.deepEqual(
        {
          image: profile.image,
          about: profile.about,
          releases: profile.releases,
          gallery: profile.gallery,
        },
        {
          image: ws(copyOf(picture.id)),
          about: ws(copyOf(about.id)),
          releases: ws(copyOf(releases.id)),
          gallery: [ws(copyOf(picture.id))],
        },
      );
      for (const source of [picture, about, releases, flow])
        assert.ok(!text.includes(source.id), source.id);
      assert.equal(profile.slug, "alpha");
      assert.deepEqual(profile.owner, { subject: alice.actor.id });

      // Bob reads only the publication: listed by default, no ETag, the
      // copy's picture and last release.
      const card = await listed(bob, "", copy.id);
      validateManagedModel("ProjectCard", card);
      assert.equal(card.draft, false);
      assert.equal(card.publicationId, copy.publication_id);
      assert.equal(card.etag, null);
      assert.equal(card.iconDocumentId, copyOf(picture.id));
      assert.deepEqual(card.lastRelease, {
        version: "1.0.0",
        date: "2026-10-01",
      });
      assert.equal(card.permissions.setStage, false);
      const read = await getHttp(bob, projectOf(copy.id));
      assert.equal(read.status, 200, read.body);
      assert.equal(read.json.etag, null);
      // DG-338: a publication-only reader gets a read tag, never a write token.
      assert.match(read.headers.etag, /^"[a-f0-9]{64}"$/);
      assert.equal(
        (
          await getHttp(bob, projectOf(copy.id), {
            "If-None-Match": read.headers.etag,
          })
        ).status,
        304,
      );
      assert.equal(read.json.publicationId, copy.publication_id);
      assert.equal(read.json.project.image.status, "published");
      // ... and may not change it: 403.
      assertError(
        await putJson(
          bob,
          projectOf(copy.id),
          { summary: "Mine now" },
          { "If-Match": await documentEtag(copy.id) },
        ),
        403,
        "forbidden",
      );
      // Alice's draft still lists only under mine.
      assert.equal(await listed(bob, "", alpha.id), undefined);
      assert.equal((await listed(alice, "?scope=mine", alpha.id))?.draft, true);
      // One project file per folder: a copy of the published one into
      // Alpha's folder is refused (409), and nothing is written.
      const held = await counts();
      await rejectsWith(
        content.copy({
          actor: alice.actor,
          input: {
            sourcePublicationId: copy.publication_id,
            destinationFolderId: alphaFolder.id,
          },
          destinationFolderId: alphaFolder.id,
          requestId: randomUUID(),
        }),
        ["project-file-taken"],
      );
      assert.deepEqual(await counts(), held);

      // A second project with the same slug cannot be published there.
      const twin = (
        await createProject(alice, {
          parentFolderId: alicePersonal["personal-documents"],
          name: "Alpha twin",
          slug: "alpha",
          type: "software",
        })
      ).json;
      await rejectsWith(
        publications.preview({
          actor: alice.actor,
          folderId: twin.folder.id,
          input: { destinationFolderId: pub["public-projects"] },
          requestId: randomUUID(),
        }),
        ["project-slug-taken"],
      );
      // A plain folder's documents are refused directly in Public › Projects.
      const loose = (
        await folders.create({
          actor: alice.actor,
          input: {
            parentId: alicePersonal["personal-documents"],
            name: "Loose",
            accessMode: "inherited",
            owners: [selection(alice)],
            grants: [{ principal: selection(alice), role: "folder-owner" }],
          },
          requestId: randomUUID(),
        })
      ).value;
      const page = await create(alice, loose.id, "Loose page", "doc", "# L\n");
      const refused = await publications.preview({
        actor: alice.actor,
        folderId: loose.id,
        input: { destinationFolderId: pub["public-projects"] },
        requestId: randomUUID(),
      });
      // A folder whose only file cannot go has nothing left to publish
      // (37610745f: publishing without the refused files).
      assert.deepEqual(
        refused.blockers.map((b) => [b.code, b.documentId]),
        [
          ["refused-kind", page.id],
          ["nothing-to-publish", undefined],
        ],
      );
    },
  );

  // DG-261: the stage move.
  const stagePath = (id) => `${projectOf(id)}/stage`;
  const moveStage = async (who, id, body, etag) =>
    putJson(who, stagePath(id), body, {
      "If-Match": etag ?? (await documentEtag(id)),
    });
  const written = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM proposals) AS proposals,(SELECT count(*)::int FROM publications) AS publications,(SELECT count(*)::int FROM notification_entries) AS notes,(SELECT count(*)::int FROM audit WHERE action='project.stage') AS audits",
      )
    ).rows[0];
  const headSummary = async (id) =>
    (
      await db.query(
        "SELECT r.summary FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].summary;
  const profileNow = async (id) =>
    inspectProfileDescriptor("project", await headText(id)).profile;
  const inboxOf = async (who) => {
    const response = await getHttp(who, "/api/v1/me/inbox");
    assert.equal(response.status, 200, response.body);
    validateManagedModel("InboxPage", response.json);
    return response.json.items.filter((e) => e.event === "project-stage");
  };

  await t.test(
    "setProjectStage needs If-Match, refuses another reader (403) and a non-reader (404), and checks stage and reason",
    async () => {
      const before = await written();
      // 428 without If-Match, 412 when stale; nothing written.
      const bare = await putJson(alice, stagePath(alpha.id), {
        stage: "building",
      });
      assertError(bare, 428, "precondition-required");
      const stale = aggregateEtag({
        tenantId,
        kind: "document",
        id: alpha.id,
        version: "999",
      });
      assertError(
        await moveStage(alice, alpha.id, { stage: "building" }, stale),
        412,
        "precondition-failed",
      );
      // Carol contributes to Alpha's folder: she reads the head but may not
      // move it (only the owner, a co-owner or an administrator may).
      assert.equal((await getHttp(carol, projectOf(alpha.id))).status, 200);
      assertError(
        await moveStage(carol, alpha.id, { stage: "building" }),
        403,
        "forbidden",
      );
      // Bob reads only the Public copy's publication: 403 there.
      assertError(
        await moveStage(bob, alphaPublic.id, { stage: "building" }),
        403,
        "forbidden",
      );
      // Bob cannot read Alice's draft at all: 404, as for no project.
      assertError(
        await moveStage(bob, alpha.id, { stage: "building" }),
        404,
        "not-found",
      );
      const unknown = randomUUID();
      assertError(
        await moveStage(
          alice,
          unknown,
          { stage: "building" },
          aggregateEtag({
            tenantId,
            kind: "document",
            id: unknown,
            version: "1",
          }),
        ),
        404,
        "not-found",
      );
      // Not a project: 404.
      assertError(
        await moveStage(alice, outsidePage.id, { stage: "building" }),
        404,
        "not-found",
      );
      // Stage and reason.
      for (const body of [
        { stage: "done" },
        { stage: "Building" },
        {},
        { stage: "building", reason: "Why not" },
        { stage: "archived", reason: "x".repeat(501) },
        { stage: "archived", reason: 7 },
        { stage: "archived", extra: true },
      ])
        assertError(
          await moveStage(alice, alpha.id, body),
          400,
          "invalid-request",
        );
      assert.deepEqual(await written(), before);
    },
  );

  await t.test(
    'a Personal project gets one revision "Moved to <Stage>", archivedReason written, kept and removed',
    async () => {
      const before = await written();
      const was = await row(alpha.id);
      const moved = await moveStage(alice, alpha.id, { stage: "building" });
      assert.equal(moved.status, 200, moved.body);
      validateManagedModel("ProjectResolved", moved.json);
      assert.equal(moved.json.project.stage, "building");
      assert.equal(moved.headers.etag, await documentEtag(alpha.id));
      assert.equal(moved.json.etag, moved.headers.etag);
      assert.equal(await headSummary(alpha.id), "Moved to Building");
      const now = await row(alpha.id);
      assert.notEqual(now.head_revision_id, was.head_revision_id);
      assert.equal(now.publication_id, null);
      // One revision, no proposal or publication, no note; audited.
      assert.deepEqual(await written(), {
        ...before,
        revisions: before.revisions + 1,
        audits: before.audits + 1,
      });
      // The rest of the file is as written.
      const profile = await profileNow(alpha.id);
      assert.equal(profile.name, "Alpha One");
      assert.equal(profile.slug, "alpha");
      // Archived with a reason, again without one (kept), then out (gone).
      const archived = await moveStage(alice, alpha.id, {
        stage: "archived",
        reason: "Replaced by Beta",
      });
      assert.equal(archived.status, 200, archived.body);
      assert.equal(archived.json.project.stage, "archived");
      assert.equal(
        (await profileNow(alpha.id)).archivedReason,
        "Replaced by Beta",
      );
      assert.equal(await headSummary(alpha.id), "Moved to Archived");
      const again = await moveStage(alice, alpha.id, { stage: "archived" });
      assert.equal(again.status, 200, again.body);
      assert.equal(
        (await profileNow(alpha.id)).archivedReason,
        "Replaced by Beta",
      );
      const back = await moveStage(alice, alpha.id, { stage: "testing" });
      assert.equal(back.status, 200, back.body);
      assert.equal((await profileNow(alpha.id)).archivedReason, undefined);
      assert.ok(!(await headText(alpha.id)).includes("archivedReason"));
      // A retry under the same If-Match is 412: it never writes twice.
      const etag = await documentEtag(alpha.id);
      assert.equal(
        (await moveStage(alice, alpha.id, { stage: "released" }, etag)).status,
        200,
      );
      assertError(
        await moveStage(alice, alpha.id, { stage: "released" }, etag),
        412,
        "precondition-failed",
      );
    },
  );

  await t.test(
    "a Public project an owner created was published at once, so an administrator's move publishes it again",
    async () => {
      // Owner decision 2026-11-04: Erin's create in Public published Gamma.
      const before = await written();
      const was = await row(gamma.id);
      assert.notEqual(was.publication_id, null);
      const moved = await moveStage(erin, gamma.id, { stage: "testing" });
      assert.equal(moved.status, 200, moved.body);
      const now = await row(gamma.id);
      assert.notEqual(now.publication_id, was.publication_id);
      assert.equal(moved.json.publicationId, now.publication_id);
      assert.equal(await headSummary(gamma.id), "Moved to Testing");
      const after = await written();
      assert.equal(after.revisions, before.revisions + 1);
      assert.equal(after.proposals, before.proposals + 1);
      assert.equal(after.publications, before.publications + 1);
    },
  );

  await t.test(
    "a published Public project is published at the move in the same transaction; a publish fault writes nothing",
    async () => {
      // An injected fault after the publish core ran: the whole move rolls
      // back, so no revision, proposal, publication or note is left.
      const faulty = createProjectServices({
        ...settings,
        content,
        folders,
        loadEngine,
        reviewServices: {
          async publishDocumentProposal(...args) {
            await review.publishDocumentProposal(...args);
            throw new Error("injected publish fault");
          },
        },
      });
      const before = await written();
      const was = await row(alphaPublic.id);
      await assert.rejects(
        faulty.setProjectStage({
          actor: erin.actor,
          documentId: alphaPublic.id,
          input: { stage: "building" },
          ifMatch: await documentEtag(alphaPublic.id),
          requestId: randomUUID(),
        }),
        // The store answers an unknown error in a transaction as
        // `store-unavailable` after its rollback, the fault as its cause.
        (error) =>
          error.code === "store-unavailable" &&
          /injected publish fault/.test(String(error.cause)),
      );
      assert.deepEqual(await written(), before);
      assert.deepEqual(await row(alphaPublic.id), was);

      // Erin, an administrator, moves it: one revision, published.
      const moved = await moveStage(erin, alphaPublic.id, {
        stage: "building",
      });
      assert.equal(moved.status, 200, moved.body);
      const now = await row(alphaPublic.id);
      assert.notEqual(now.publication_id, was.publication_id);
      assert.equal(moved.json.publicationId, now.publication_id);
      const stage = inspectProfileDescriptor(
        "project",
        await publishedText(alphaPublic.id),
      ).profile.stage;
      assert.equal(stage, "building");
      const { rows: publication } = await db.query(
        "SELECT revision_id FROM publications WHERE id=$1",
        [now.publication_id],
      );
      assert.equal(publication[0].revision_id, now.head_revision_id);
      assert.equal(await headSummary(alphaPublic.id), "Moved to Building");
      // A self-approved proposal of that revision, its summary the move's.
      const { rows: proposals } = await db.query(
        "SELECT p.author_id,p.submitted_revision_id,m.submission_summary,p.status FROM proposals p JOIN proposal_display_metadata m ON m.proposal_id=p.id WHERE p.target_document_id=$1 ORDER BY p.created_at DESC LIMIT 1",
        [alphaPublic.id],
      );
      assert.deepEqual(proposals[0], {
        author_id: erin.actor.id,
        submitted_revision_id: now.head_revision_id,
        submission_summary: "Moved to Building",
        status: "approved",
      });
      const after = await written();
      assert.equal(after.revisions, before.revisions + 1);
      assert.equal(after.proposals, before.proposals + 1);
      assert.equal(after.publications, before.publications + 1);
      assert.ok(after.audits >= before.audits + 2, JSON.stringify(after));
      // Bob reads the new stage on the card.
      assert.equal((await listed(bob, "", alphaPublic.id))?.stage, "building");
    },
  );

  await t.test(
    "project-stage reaches the members except the mover, and not a member who muted the project",
    async () => {
      // Alice owns the Public copy's profile: Erin's move above notified
      // her, with the stage that publication holds.
      const [entry] = await inboxOf(alice);
      assert.ok(entry, "Alice has a project-stage entry");
      assert.equal(entry.document.documentId, alphaPublic.id);
      assert.equal(entry.actor.id, erin.actor.id);
      assert.equal(entry.stage, "building");
      // Erin moved it; Bob and Carol are no members. (Carol owns Gamma,
      // whose move above told her.)
      const about = async (who) =>
        (await inboxOf(who)).filter(
          (e) => e.document.documentId === alphaPublic.id,
        );
      assert.deepEqual(await about(erin), []);
      assert.deepEqual(await about(bob), []);
      assert.deepEqual(await about(carol), []);
      const { rows: stored } = await db.query(
        "SELECT recipient_id,publication_id,part_document_id,thread_id,proposal_id FROM notification_entries WHERE event='project-stage' AND document_id=$1",
        [alphaPublic.id],
      );
      assert.deepEqual(stored, [
        {
          recipient_id: alice.actor.id,
          publication_id: (await row(alphaPublic.id)).publication_id,
          part_document_id: null,
          thread_id: null,
          proposal_id: null,
        },
      ]);
      // Migration 049: a project-stage row names its publication and mover,
      // and no part, thread or proposal.
      for (const [publicationId, actorId, threadId] of [
        [null, erin.actor.id, null],
        [stored[0].publication_id, null, null],
      ])
        await assert.rejects(
          db.query(
            "INSERT INTO notification_entries(id,recipient_id,document_id,event,publication_id,actor_id,thread_id) VALUES($1,$2,$3,'project-stage',$4,$5,$6)",
            [
              randomUUID(),
              bob.actor.id,
              alphaPublic.id,
              publicationId,
              actorId,
              threadId,
            ],
          ),
          (error) => error.code === "23514",
        );
      // Alice mutes the project: Erin's next move notifies nobody.
      const mute = await putJson(
        alice,
        `/api/v1/documents/${alphaPublic.id}/watch`,
        { state: "mute" },
      );
      assert.equal(mute.status, 200, mute.body);
      const muted = await moveStage(erin, alphaPublic.id, { stage: "testing" });
      assert.equal(muted.status, 200, muted.body);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM notification_entries WHERE event='project-stage' AND document_id=$1",
            [alphaPublic.id],
          )
        ).rows[0].n,
        1,
      );
    },
  );

  await t.test(
    "a card's permissions.setStage and etag move the stage",
    async () => {
      const card = await listed(erin, "", alphaPublic.id);
      validateManagedModel("ProjectCard", card);
      assert.equal(card.permissions.setStage, true);
      assert.equal(card.etag, await documentEtag(alphaPublic.id));
      const moved = await moveStage(
        erin,
        alphaPublic.id,
        { stage: "released" },
        card.etag,
      );
      assert.equal(moved.status, 200, moved.body);
      assert.equal(moved.json.project.stage, "released");
      // A reader's card says no and carries no etag.
      const read = await listed(bob, "", alphaPublic.id);
      assert.equal(read.permissions.setStage, false);
      assert.equal(read.etag, null);
    },
  );

  await t.test(
    "::project pins a project file under pin kind project; any other kind is ref-invalid",
    async () => {
      const page = await create(
        alice,
        alicePersonal["personal-documents"],
        "Board page",
        "doc",
        `# Board\n\n::project{ref="ws/${alphaPublic.id}" show=name}\n`,
      );
      const { rows } = await db.query(
        "SELECT kind,document_id FROM revision_dependencies WHERE revision_id=$1",
        [(await row(page.id)).head_revision_id],
      );
      assert.deepEqual(rows, [
        { kind: "project", document_id: alphaPublic.id },
      ]);
      const error = await rejectsWith(
        content.create({
          actor: alice.actor,
          input: {
            folderId: alicePersonal["personal-documents"],
            title: "Wrong kind",
            kind: "doc",
            yaml: `# W\n\n::project{ref="ws/${outsidePage.id}"}\n`,
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        }),
        ["invalid-content"],
      );
      assert.deepEqual(
        (error.diagnostics ?? []).map((d) => [d.code, d.message]),
        [
          [
            "ref-invalid",
            `Directive 0 (::project ref="ws/${outsidePage.id}"): ::project takes a project file, not this kind of item. To find one you may use, use find with kind=project.`,
          ],
        ],
      );
    },
  );
  // DG-262: applications, follows, releases and the owner hand-over, on
  // the published Public copy of Alpha (Alice its owner, Erin an
  // administrator who manages every Public project).
  const appsPath = (id) => `${projectOf(id)}/applications`;
  const decisionPath = (id, applicationId) =>
    `${appsPath(id)}/${applicationId}/decision`;
  const followPath = (id) => `${projectOf(id)}/follow`;
  const deleteHttp = (who, path) =>
    call(port, path, { method: "DELETE", headers: unsafe(who) });
  const putBare = (who, path) =>
    call(port, path, { method: "PUT", headers: unsafe(who) });
  const entriesOf = async (who, event) => {
    const response = await getHttp(who, "/api/v1/me/inbox?limit=100");
    assert.equal(response.status, 200, response.body);
    validateManagedModel("InboxPage", response.json);
    return response.json.items.filter((e) => e.event === event);
  };
  const notesOf = async (event, extra = "", values = []) =>
    (
      await db.query(
        `SELECT recipient_id,application_id,publication_id,part_document_id FROM notification_entries WHERE event=$1 ${extra} ORDER BY recipient_id`,
        [event, ...values],
      )
    ).rows;
  const applicationRow = async (id) =>
    (
      await db.query(
        "SELECT status,decided_by,comment FROM project_applications WHERE id=$1",
        [id],
      )
    ).rows[0];
  // A folder's owners: its explicit owners and user folder-owner grants.
  const ownersOf = async (folderId) =>
    (
      await db.query(
        "SELECT subject_id AS id FROM folder_owners WHERE folder_id=$1 UNION SELECT s.id FROM folder_grants g JOIN subjects s ON s.object_id=g.object_id AND s.tenant_id=g.tenant_id WHERE g.folder_id=$1 AND g.principal_type='user' AND g.role='folder-owner' ORDER BY 1",
        [folderId],
      )
    ).rows.map((r) => r.id);
  const sorted = (ids) => [...new Set(ids)].sort();
  let bobApplication;

  await t.test(
    "applications: apply, list, withdraw, decline and their 409s",
    async () => {
      // Alice listens again (she muted the project above).
      const unmute = await putJson(
        alice,
        `/api/v1/documents/${alphaPublic.id}/watch`,
        { state: "default" },
      );
      assert.equal(unmute.status, 200, unmute.body);
      const path = appsPath(alphaPublic.id);
      // Bob, a reader of the publication, applies: 201 Application.
      const applied = await postJson(bob, path, { note: "I can help." });
      assert.equal(applied.status, 201, applied.body);
      validateManagedModel("Application", applied.json);
      assert.equal(applied.json.status, "open");
      assert.equal(applied.json.applicant.id, bob.actor.id);
      assert.equal(applied.json.note, "I can help.");
      assert.equal(applied.json.decidedBy, null);
      bobApplication = applied.json;
      // A second open application is 409; so are the owner's and an
      // administrator's (members and managers need not apply). Nothing new.
      const rows = async () =>
        (await db.query("SELECT count(*)::int AS n FROM project_applications"))
          .rows[0].n;
      const held = await rows();
      assertError(
        await postJson(bob, path, { note: "Again" }),
        409,
        "conflict",
      );
      assertError(await postJson(alice, path, { note: "" }), 409, "conflict");
      assertError(await postJson(erin, path, { note: "" }), 409, "conflict");
      assert.equal(await rows(), held);
      // A closed body; If-Match is refused.
      for (const body of [{}, { note: "x".repeat(1001) }, { note: "a", x: 1 }])
        assertError(await postJson(carol, path, body), 400, "invalid-request");
      assert.equal(
        (
          await postJson(
            carol,
            path,
            { note: "a" },
            { "If-Match": await documentEtag(alphaPublic.id) },
          )
        ).status,
        400,
      );
      // The owner and the folder's owners get one project-application
      // entry each with the application and its note; Bob none.
      const expected = sorted([
        alice.actor.id,
        ...(await ownersOf(alphaPublic.folder_id)),
      ]).filter((id) => id !== bob.actor.id);
      assert.deepEqual(
        (await notesOf("project-application")).map((r) => r.recipient_id),
        expected,
      );
      const [toAlice] = await entriesOf(alice, "project-application");
      assert.equal(toAlice.applicationId, bobApplication.id);
      assert.equal(toAlice.note, "I can help.");
      assert.equal(toAlice.actor.id, bob.actor.id);
      assert.equal(toAlice.document.documentId, alphaPublic.id);
      assert.deepEqual(await entriesOf(bob, "project-application"), []);

      // Carol applies and withdraws; a second withdrawal is 409.
      const carols = await postJson(carol, path, { note: "Me too" });
      assert.equal(carols.status, 201, carols.body);
      const id = carols.json.id;
      // Erin may not withdraw it (403), Carol may not approve it (403),
      // Bob, neither its applicant nor a manager, does not see it (404).
      assertError(
        await postJson(erin, decisionPath(alphaPublic.id, id), {
          decision: "withdraw",
        }),
        403,
        "forbidden",
      );
      assertError(
        await postJson(carol, decisionPath(alphaPublic.id, id), {
          decision: "approve",
        }),
        403,
        "forbidden",
      );
      assertError(
        await postJson(bob, decisionPath(alphaPublic.id, id), {
          decision: "withdraw",
        }),
        404,
        "not-found",
      );
      // Another project's path for the application: 404.
      assertError(
        await postJson(carol, decisionPath(gamma.id, id), {
          decision: "withdraw",
        }),
        404,
        "not-found",
      );
      const withdrawn = await postJson(
        carol,
        decisionPath(alphaPublic.id, id),
        {
          decision: "withdraw",
        },
      );
      assert.equal(withdrawn.status, 200, withdrawn.body);
      validateManagedModel("Application", withdrawn.json);
      assert.equal(withdrawn.json.status, "withdrawn");
      assert.equal(withdrawn.json.decidedBy.id, carol.actor.id);
      assertError(
        await postJson(carol, decisionPath(alphaPublic.id, id), {
          decision: "withdraw",
        }),
        409,
        "conflict",
      );
      assertError(
        await postJson(erin, decisionPath(alphaPublic.id, id), {
          decision: "approve",
        }),
        409,
        "conflict",
      );
      // A withdrawal notifies nobody.
      assert.deepEqual(await notesOf("project-application-approved"), []);
      assert.deepEqual(await notesOf("project-application-declined"), []);
      // Carol applies again (no open one left); Erin declines with a reason.
      const again = await postJson(carol, path, { note: "Second try" });
      assert.equal(again.status, 201, again.body);
      const declined = await postJson(
        erin,
        decisionPath(alphaPublic.id, again.json.id),
        { decision: "decline", comment: "Not this release." },
      );
      assert.equal(declined.status, 200, declined.body);
      assert.equal(declined.json.status, "declined");
      assert.equal(declined.json.comment, "Not this release.");
      assert.deepEqual(await applicationRow(again.json.id), {
        status: "declined",
        decided_by: erin.actor.id,
        comment: "Not this release.",
      });
      const [toCarol] = await entriesOf(carol, "project-application-declined");
      assert.equal(toCarol.applicationId, again.json.id);
      assert.equal(toCarol.comment, "Not this release.");
      assert.equal(
        (await notesOf("project-application-declined")).length,
        1,
        "only the applicant",
      );

      // The list: every application for a manager, newest first; the
      // caller's own otherwise; a status filter; nothing else.
      const all = await getHttp(erin, path);
      assert.equal(all.status, 200, all.body);
      validateManagedModel("ApplicationList", all.json);
      assert.equal(all.json.nextCursor, null);
      assert.deepEqual(
        all.json.items.map((a) => [a.applicant.id, a.status]),
        [
          [carol.actor.id, "declined"],
          [carol.actor.id, "withdrawn"],
          [bob.actor.id, "open"],
        ],
      );
      const own = await getHttp(carol, path);
      assert.deepEqual(
        own.json.items.map((a) => a.status),
        ["declined", "withdrawn"],
      );
      const open = await getHttp(erin, `${path}?status=open`);
      assert.deepEqual(
        open.json.items.map((a) => a.id),
        [bobApplication.id],
      );
      assertError(
        await getHttp(erin, `${path}?status=done`),
        400,
        "invalid-request",
      );
      assertError(await getHttp(erin, `${path}?x=1`), 400, "invalid-request");
      // ProjectResolved: the open applications for a manager only.
      const managed = await getHttp(erin, projectOf(alphaPublic.id));
      assert.deepEqual(
        managed.json.applications.open.map((a) => a.id),
        [bobApplication.id],
      );
      const read = await getHttp(carol, projectOf(alphaPublic.id));
      assert.deepEqual(read.json.applications.open, []);
      // Migration 051: one open application per project and applicant,
      // and a decided row carries its decider.
      await assert.rejects(
        db.query(
          "INSERT INTO project_applications(id,project_document_id,applicant_subject_id,note) VALUES($1,$2,$3,'dup')",
          [randomUUID(), alphaPublic.id, bob.actor.id],
        ),
        (error) => error.code === "23505",
      );
      await assert.rejects(
        db.query(
          "UPDATE project_applications SET status='approved' WHERE id=$1",
          [bobApplication.id],
        ),
        (error) => error.code === "23514",
      );
    },
  );

  await t.test(
    "an approval writes the contributor, the decision and the grant in one transaction: a fault leaves none",
    async () => {
      const folderId = alphaPublic.folder_id;
      const path = decisionPath(alphaPublic.id, bobApplication.id);
      // A fault on Bob's folder grant, the last write of the approval.
      await db.query(`CREATE FUNCTION dg262_refuse_grant() RETURNS trigger LANGUAGE plpgsql AS $f$
        BEGIN RAISE EXCEPTION 'injected grant fault'; END $f$`);
      await db.query(
        `CREATE TRIGGER dg262_refuse_grant BEFORE INSERT ON folder_grants FOR EACH ROW WHEN (NEW.object_id = '${bob.actor.objectId}') EXECUTE FUNCTION dg262_refuse_grant()`,
      );
      const before = await written();
      const head = await headText(alphaPublic.id);
      const grants = await grantsOf(folderId);
      const owners = await ownersOf(folderId);
      const publicationId = (await row(alphaPublic.id)).publication_id;
      let faulted;
      try {
        faulted = await postJson(erin, path, { decision: "approve" });
      } finally {
        await db.query("DROP TRIGGER dg262_refuse_grant ON folder_grants");
        await db.query("DROP FUNCTION dg262_refuse_grant()");
      }
      assert.ok(faulted.status >= 500, faulted.body);
      assert.deepEqual(await written(), before);
      assert.equal(await headText(alphaPublic.id), head);
      assert.deepEqual(await grantsOf(folderId), grants);
      assert.deepEqual(await ownersOf(folderId), owners);
      assert.deepEqual(await applicationRow(bobApplication.id), {
        status: "open",
        decided_by: null,
        comment: null,
      });
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM audit WHERE action='project.application.approve'",
          )
        ).rows[0].n,
        0,
      );
      assert.deepEqual(await notesOf("project-application-approved"), []);

      // Without the fault: all three land, and Bob is told.
      const approved = await postJson(erin, path, {
        decision: "approve",
        comment: "Welcome aboard.",
      });
      assert.equal(approved.status, 200, approved.body);
      validateManagedModel("Application", approved.json);
      assert.equal(approved.json.status, "approved");
      assert.equal(approved.json.decidedBy.id, erin.actor.id);
      const profile = await profileNow(alphaPublic.id);
      assert.deepEqual(
        profile.contributors.map((p) => p.subject),
        [bob.actor.id],
      );
      assert.match(profile.contributors[0].since, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(
        (await grantsOf(folderId)).some(
          ([objectId, role]) =>
            objectId === bob.actor.objectId && role === "folder-owner",
        ),
      );
      assert.ok((await ownersOf(folderId)).includes(bob.actor.id));
      assert.equal((await written()).revisions, before.revisions + 1);
      // Erin's approval saves the profile in Public, so it is published at
      // once (owner decision 2026-11-04).
      const approvedRow = await row(alphaPublic.id);
      assert.notEqual(approvedRow.publication_id, publicationId);
      assert.equal(
        (
          await db.query("SELECT revision_id FROM publications WHERE id=$1", [
            approvedRow.publication_id,
          ])
        ).rows[0].revision_id,
        approvedRow.head_revision_id,
      );
      const [toBob] = await entriesOf(bob, "project-application-approved");
      assert.equal(toBob.applicationId, bobApplication.id);
      assert.equal(toBob.comment, "Welcome aboard.");
      assertError(
        await postJson(erin, path, { decision: "approve" }),
        409,
        "conflict",
      );
      // Bob, now a contributor and co-owner, needs not apply again.
      assertError(
        await postJson(bob, appsPath(alphaPublic.id), { note: "" }),
        409,
        "conflict",
      );
    },
  );

  await t.test(
    "the owner hand-over: a co-owner is 403, the owner hands to a co-owner only, an administrator to anyone",
    async () => {
      const path = `${projectOf(alphaPublic.id)}/owner`;
      const before = await written();
      // Bob co-owns the folder since his approval but is not the owner.
      assertError(
        await putJson(
          bob,
          path,
          { subject: bob.actor.id },
          { "If-Match": await documentEtag(alphaPublic.id) },
        ),
        403,
        "forbidden",
      );
      assertError(
        await putJson(alice, path, { subject: bob.actor.id }),
        428,
        "precondition-required",
      );
      // Carol contributes to Alpha's folder but does not co-own it: its
      // owner Alice may not hand it to her (409).
      assertError(
        await putJson(
          alice,
          `${projectOf(alpha.id)}/owner`,
          { subject: carol.actor.id },
          { "If-Match": await documentEtag(alpha.id) },
        ),
        409,
        "conflict",
      );
      assert.deepEqual(await written(), before);
      // Erin, an administrator, hands it to Bob and back to Alice.
      for (const to of [bob, alice]) {
        const handed = await putJson(
          erin,
          path,
          { subject: to.actor.id },
          { "If-Match": await documentEtag(alphaPublic.id) },
        );
        assert.equal(handed.status, 200, handed.body);
        validateManagedModel("ProjectResolved", handed.json);
        assert.equal(handed.json.project.owner.id, to.actor.id);
        assert.equal(handed.headers.etag, await documentEtag(alphaPublic.id));
      }
      // The new owner leaves contributors; Bob's place went with the
      // hand-over, so Erin writes it back.
      const restored = await putJson(
        erin,
        `${projectOf(alphaPublic.id)}/contributors`,
        { subjects: [bob.actor.id] },
        { "If-Match": await documentEtag(alphaPublic.id) },
      );
      assert.equal(restored.status, 200, restored.body);
      assert.deepEqual(
        (await profileNow(alphaPublic.id)).contributors.map((p) => p.subject),
        [bob.actor.id],
      );
    },
  );

  await t.test(
    "follows: each follower and member gets one entry per stage move and per release, none after unfollowing; members cannot unfollow",
    async () => {
      const path = followPath(alphaPublic.id);
      // Carol follows; a second follow changes nothing. She reads the
      // publication, which names Alice and Bob (Erin's saves in Public are
      // published at once, owner decision 2026-11-04): Alice, Bob and Carol.
      for (let i = 0; i < 2; i++) {
        const followed = await putBare(carol, path);
        assert.equal(followed.status, 200, followed.body);
        validateManagedModel("ProjectFollow", followed.json);
        assert.deepEqual(followed.json, { following: true, followerCount: 3 });
      }
      // Bob, a member of the head he reads, follows implicitly: no row, and
      // he cannot unfollow.
      const member = await putBare(bob, path);
      assert.deepEqual(member.json, { following: true, followerCount: 3 });
      assertError(await deleteHttp(bob, path), 409, "conflict");
      assert.deepEqual(
        (
          await db.query(
            "SELECT subject_id FROM project_follows WHERE project_document_id=$1",
            [alphaPublic.id],
          )
        ).rows,
        [{ subject_id: carol.actor.id }],
      );
      // A body or If-Match is refused; someone who cannot read is 404.
      assert.equal(
        (
          await call(port, path, {
            method: "PUT",
            headers: unsafe(carol, {
              "If-Match": await documentEtag(alphaPublic.id),
            }),
          })
        ).status,
        400,
      );
      assertError(await putBare(bob, followPath(alpha.id)), 404, "not-found");
      // The card counts it and says the caller follows, scope=following
      // lists it, and the project says so.
      const shown = await listed(carol, "", alphaPublic.id);
      assert.equal(shown?.followerCount, 3);
      assert.equal(shown?.following, true);
      assert.equal(
        (await listed(carol, "?scope=following", alphaPublic.id))
          ?.followerCount,
        3,
      );
      const resolved = await getHttp(carol, projectOf(alphaPublic.id));
      assert.equal(resolved.json.following, true);
      assert.equal(resolved.json.followerCount, 3);

      // A stage move: Alice, Bob and Carol once each, never Erin.
      const audience = sorted([alice.actor.id, bob.actor.id, carol.actor.id]);
      const stageOnce = async (stage) => {
        const moved = await moveStage(erin, alphaPublic.id, { stage });
        assert.equal(moved.status, 200, moved.body);
        return (
          await notesOf("project-stage", "AND publication_id=$2", [
            moved.json.publicationId,
          ])
        ).map((r) => r.recipient_id);
      };
      assert.deepEqual(await stageOnce("testing"), audience);
      // A release: published through a proposal of the releases document.
      const releasesId = (await profileNow(alphaPublic.id)).releases.slice(3);
      // Owner decision 2026-11-04: Erin's release in the Public area is
      // published at its save, with its release note.
      const release = async (version) => {
        const expectedPublicationId = (await row(releasesId)).publication_id;
        const added = await projects.addProjectRelease({
          actor: erin.actor,
          documentId: alphaPublic.id,
          input: { version, changes: [{ type: "new", text: `In ${version}` }] },
          requestId: randomUUID(),
        });
        assert.equal(added.documentId, releasesId);
        assert.equal(added.created, false);
        assert.equal(added.version, version);
        const publicationId = (await row(releasesId)).publication_id;
        assert.notEqual(publicationId, expectedPublicationId);
        assert.equal(
          (
            await db.query("SELECT revision_id FROM publications WHERE id=$1", [
              publicationId,
            ])
          ).rows[0].revision_id,
          added.revisionId,
        );
        const rows = await notesOf("project-release", "AND publication_id=$2", [
          publicationId,
        ]);
        for (const r of rows) assert.equal(r.part_document_id, releasesId);
        return rows.map((r) => r.recipient_id);
      };
      assert.deepEqual(await release("1.1.0"), audience);
      const [note] = await entriesOf(carol, "project-release");
      assert.equal(note.version, "1.1.0");
      assert.equal(note.document.documentId, alphaPublic.id);
      assert.equal(note.actor.id, erin.actor.id);
      assert.equal(note.applicationId, undefined);

      // Carol unfollows (twice: idempotent): no further entries for her.
      for (let i = 0; i < 2; i++) {
        const left = await deleteHttp(carol, path);
        assert.equal(left.status, 200, left.body);
        assert.deepEqual(left.json, { following: false, followerCount: 2 });
      }
      assert.equal(
        await listed(carol, "?scope=following", alphaPublic.id),
        undefined,
      );
      const members = sorted([alice.actor.id, bob.actor.id]);
      assert.deepEqual(await stageOnce("released"), members);
      assert.deepEqual(await release("1.2.0"), members);
      // Carol's entries about Alpha (she also owns Gamma, whose move told her).
      const onAlpha = async (event) =>
        (await entriesOf(carol, event)).filter(
          (e) => e.document.documentId === alphaPublic.id,
        ).length;
      assert.equal(await onAlpha("project-stage"), 1);
      assert.equal(await onAlpha("project-release"), 1);
    },
  );

  await t.test(
    "DG-445: a first release creates its releases document and links it in one transaction; a stale link leaves none",
    async () => {
      const made = await createProject(alice, {
        parentFolderId: alicePersonal["personal-documents"],
        name: "Relay",
        slug: "relay",
        type: "software",
        summary: "Release notes",
      });
      assert.equal(made.status, 201, made.body);
      const relay = made.json.document;
      const releasesDocuments = async () =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM documents WHERE folder_id=$1 AND title='Relay releases'",
            [relay.folderId],
          )
        ).rows[0].n;
      // Another save of the project file lands after the release read it and before the link:
      // the link's If-Match is stale. Before DG-445 the create committed first; now the race
      // runs before the one transaction of the create and the link opens.
      let raced = false;
      const race = async () => {
        if (raced) return;
        raced = true;
        await save(alice, relay.id, `${await headText(relay.id)}# Moved on\n`);
      };
      const racing = createProjectServices({
        ...settings,
        content: {
          ...content,
          async create(args) {
            await race();
            return content.create(args);
          },
          preparedCommands: {
            ...content.preparedCommands,
            async prepareCreate(...args) {
              await race();
              return content.preparedCommands.prepareCreate(...args);
            },
          },
        },
        folders,
        loadEngine,
        reviewServices: review,
      });
      const before = await counts();
      await assert.rejects(
        racing.addProjectRelease({
          actor: alice.actor,
          documentId: relay.id,
          input: { version: "1.0.0" },
          requestId: randomUUID(),
        }),
        (error) => error.code === "precondition-failed",
      );
      assert.equal(raced, true);
      // No releases document, not even in the Trash: only the racing save's revision is new.
      const after = await counts();
      assert.equal(after.documents, before.documents);
      assert.equal(after.revisions, before.revisions + 1);
      assert.equal(await releasesDocuments(), 0);
      assert.equal((await profileNow(relay.id)).releases, undefined);

      // The release asked again: the releases document, its link and the release.
      const added = await projects.addProjectRelease({
        actor: alice.actor,
        documentId: relay.id,
        input: { version: "1.0.0", changes: [{ type: "new", text: "First" }] },
        requestId: randomUUID(),
      });
      assert.equal(added.created, true);
      assert.equal(added.version, "1.0.0");
      const releases = await row(added.documentId);
      assert.equal(releases.kind, "doc");
      assert.equal(releases.folder_id, relay.folderId);
      assert.equal(releases.title, "Relay releases");
      assert.equal(releases.deleted_at, null);
      assert.equal(releases.head_revision_id, added.revisionId);
      assert.equal((await profileNow(relay.id)).releases, ws(added.documentId));
      const text = await headText(added.documentId);
      assert.match(text, /kind: release-notes/);
      assert.ok(text.includes("1.0.0") && text.includes("First"), text);
      const kinds = async (id) =>
        (
          await db.query(
            "SELECT revision_kind FROM revisions WHERE document_id=$1",
            [id],
          )
        ).rows.map((r) => r.revision_kind);
      assert.deepEqual(await kinds(added.documentId), ["mcp", "mcp"]);
      assert.equal(
        (
          await db.query(
            "SELECT r.revision_kind FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
            [relay.id],
          )
        ).rows[0].revision_kind,
        "mcp",
      );
      const grown = await counts();
      assert.equal(grown.documents, after.documents + 1);
      // The releases document's first revision, the project file's link, the release.
      assert.equal(grown.revisions, after.revisions + 3);
      assert.equal(await releasesDocuments(), 1);
    },
  );

  await t.test(
    "a Public project whose owner is suspended is in the administrators' orphaned list, separation of duties kept",
    async () => {
      // A second administrator, so one suspends and the other recovers.
      const gail = await employee("Gail", [adminGroup]);
      const orphans = async (who) => {
        const page = await getHttp(
          who,
          "/api/v1/admin/orphaned-folders?limit=100",
        );
        assert.equal(page.status, 200, page.body);
        validateManagedModel("OrphanedFolderPage", page.json);
        return page.json.items;
      };
      const userPath = `/api/v1/admin/users/${alice.actor.id}`;
      const userEtag = async () => (await getHttp(erin, userPath)).headers.etag;
      const folderId = alphaPublic.folder_id;
      assert.equal(
        (await profileNow(alphaPublic.id)).owner.subject,
        alice.actor.id,
      );
      for (const who of [erin, gail])
        assert.equal(
          (await orphans(who)).find((o) => o.id === folderId),
          undefined,
        );
      const suspended = await postJson(
        erin,
        `${userPath}/suspension`,
        { reason: "Left the team" },
        { "If-Match": await userEtag() },
      );
      assert.equal(suspended.status, 200, suspended.body);
      // Erin suspended Alice, so Erin may not hand the project on.
      assert.equal(
        (await orphans(erin)).find((o) => o.id === folderId),
        undefined,
      );
      // Gail sees it, naming the project file; Alice's Personal project
      // folder never appears.
      const items = await orphans(gail);
      const item = items.find((o) => o.id === folderId);
      assert.ok(item, JSON.stringify(items));
      assert.equal(item.projectDocumentId, alphaPublic.id);
      assert.deepEqual(item.formerOwners, [{ displayName: "Alice" }]);
      assert.equal(
        items.find((o) => o.id === alphaFolder.id),
        undefined,
      );
      const back = await call(port, `${userPath}/suspension`, {
        method: "DELETE",
        headers: unsafe(erin, { "If-Match": await userEtag() }),
      });
      assert.equal(back.status, 200, back.body);
      assert.equal(
        (await orphans(gail)).find((o) => o.id === folderId),
        undefined,
      );
    },
  );

  await t.test(
    "Add person… and Transfer… name a colleague by directory identity, also one who never signed in; a refused one changes nothing (setProjectContributors, setProjectOwner)",
    async () => {
      // A person of her own: Alice's session ended with her suspension above.
      const hana = await employee("Hana");
      const subjectOf = async (objectId) =>
        (
          await db.query(
            "SELECT id,display_name FROM subjects WHERE tenant_id=$1 AND object_id=$2",
            [tenantId, objectId],
          )
        ).rows[0] ?? null;
      // A colleague the directory knows who never signed in to Atlas: no
      // subject row, no session.
      const directoryOnly = (displayName) => {
        const objectId = randomUUID();
        evidence.set(objectId, {
          tenantId,
          objectId,
          displayName,
          eligible: true,
          complete: true,
          groupIds: [],
          verifiedAt: Date.now() - 1,
          expiresAt: Date.now() + 600000,
          identityVersion: "1",
        });
        return { type: "user", tenantId, objectId };
      };
      const created = await createProject(hana, {
        parentFolderId: (await personal(hana))["personal-documents"],
        name: "Directory people",
        slug: "directory-people",
        type: "software",
      });
      assert.equal(created.status, 201, created.body);
      const project = created.json.document;
      const folderId = created.json.folder.id;
      const path = `${projectOf(project.id)}/contributors`;

      const ivy = directoryOnly("Ivy");
      assert.equal(await subjectOf(ivy.objectId), null);
      const added = await putJson(
        hana,
        path,
        { subjects: [ivy] },
        { "If-Match": await documentEtag(project.id) },
      );
      assert.equal(added.status, 200, added.body);
      validateManagedModel("ProjectResolved", added.json);
      const ivyId = (await subjectOf(ivy.objectId))?.id;
      assert.equal((await subjectOf(ivy.objectId))?.display_name, "Ivy");
      assert.equal(added.headers.etag, await documentEtag(project.id));
      assert.deepEqual(
        (await profileNow(project.id)).contributors.map((p) => p.subject),
        [ivyId],
      );
      assert.deepEqual(
        added.json.project.contributors.map((p) => [p.id, p.displayName]),
        [[ivyId, "Ivy"]],
      );
      assert.ok((await ownersOf(folderId)).includes(ivyId));
      // Kept by id and chosen again from the directory: written once.
      const again = await putJson(
        hana,
        path,
        { subjects: [ivyId, ivy] },
        { "If-Match": await documentEtag(project.id) },
      );
      assert.equal(again.status, 200, again.body);
      assert.deepEqual(
        (await profileNow(project.id)).contributors.map((p) => p.subject),
        [ivyId],
      );

      // Refusals write nothing, and make nobody a person.
      const before = await counts();
      const etag = await documentEtag(project.id);
      const unknown = { type: "user", tenantId, objectId: randomUUID() };
      assertError(
        await putJson(
          hana,
          path,
          { subjects: [unknown] },
          { "If-Match": etag },
        ),
        404,
        "not-found",
      );
      assert.equal(await subjectOf(unknown.objectId), null);
      assertError(
        await putJson(
          hana,
          path,
          {
            subjects: [
              { type: "user", tenantId: randomUUID(), objectId: randomUUID() },
            ],
          },
          { "If-Match": etag },
        ),
        400,
        "invalid-request",
      );
      // The owner, chosen from the directory, is not a contributor.
      assertError(
        await putJson(
          hana,
          path,
          { subjects: [selection(hana)] },
          { "If-Match": etag },
        ),
        400,
        "invalid-request",
      );
      // Bob may not read Hana's Personal project: the colleague he names
      // does not become a person.
      const jay = directoryOnly("Jay");
      assertError(
        await putJson(bob, path, { subjects: [jay] }, { "If-Match": etag }),
        404,
        "not-found",
      );
      assert.equal(await subjectOf(jay.objectId), null);
      assert.deepEqual(await counts(), before);
      assert.equal(await documentEtag(project.id), etag);

      // Transfer…: the owner hands to her co-owner Ivy by directory
      // identity; an administrator hands Alpha (Public) to Kim, who never
      // signed in, then to Bob, chosen the same way.
      const handed = await putJson(
        hana,
        `${projectOf(project.id)}/owner`,
        { subject: ivy },
        { "If-Match": etag },
      );
      assert.equal(handed.status, 200, handed.body);
      assert.equal(handed.json.project.owner.id, ivyId);
      const publicPath = `${projectOf(alphaPublic.id)}/owner`;
      const kim = directoryOnly("Kim");
      const toKim = await putJson(
        erin,
        publicPath,
        { subject: kim },
        { "If-Match": await documentEtag(alphaPublic.id) },
      );
      assert.equal(toKim.status, 200, toKim.body);
      const kimId = (await subjectOf(kim.objectId))?.id;
      assert.deepEqual(toKim.json.project.owner, {
        id: kimId,
        displayName: "Kim",
      });
      assert.ok((await ownersOf(alphaPublic.folder_id)).includes(kimId));
      const toBob = await putJson(
        erin,
        publicPath,
        { subject: selection(bob) },
        { "If-Match": await documentEtag(alphaPublic.id) },
      );
      assert.equal(toBob.status, 200, toBob.body);
      assert.equal(toBob.json.project.owner.id, bob.actor.id);
    },
  );

  await t.test(
    "GitHub #16: an empty project or product folder goes to the Trash with its file and comes back",
    async () => {
      const deleteHttp = (who, path, ifMatch) =>
        call(port, path, {
          method: "DELETE",
          headers: unsafe(who, { "If-Match": ifMatch }),
        });
      for (const [path, name, slug, extra] of [
        [
          "/api/v1/projects",
          "Empty project",
          "empty-project",
          { type: "software" },
        ],
        ["/api/v1/products", "Empty product", "empty-product", {}],
      ]) {
        const created = await postJson(bob, path, {
          parentFolderId: bobPersonal["personal-documents"],
          name,
          slug,
          ...extra,
        });
        assert.equal(created.status, 201, created.body);
        const folderId = created.json.folder.id,
          fileId = created.json.document.id;
        // The folder shows nothing but holds the hidden profile file: it is
        // deleted all the same (GitHub #16 reported "The folder is not
        // empty." here), the file going with it.
        const tag = (await getHttp(bob, `/api/v1/folders/${folderId}`)).headers
          .etag;
        const deleted = await deleteHttp(
          bob,
          `/api/v1/folders/${folderId}`,
          tag,
        );
        assert.equal(deleted.status, 204, `${name}: ${deleted.body}`);
        assert.notEqual((await row(fileId)).deleted_at, null);
        assertError(
          await getHttp(bob, `/api/v1/folders/${folderId}`),
          404,
          "not-found",
        );
        // The file is part of the folder's Trash entry, not one of its own.
        const trash = await getHttp(bob, "/api/v1/deleted-documents");
        assert.equal(trash.status, 200, trash.body);
        assert.ok(!trash.json.items.some((d) => d.id === fileId));
        const folders = await getHttp(bob, "/api/v1/deleted-folders");
        assert.equal(folders.status, 200, folders.body);
        validateManagedModel("DeletedFolderPage", folders.json);
        assert.deepEqual(
          folders.json.items
            .filter((f) => f.id === folderId)
            .map((f) => [f.name, f.deletedBy.id, f.restore.allowed]),
          [[name, bob.actor.id, true]],
        );
        // Nobody else sees it in the Trash (Alice is suspended by now).
        assertError(
          await getHttp(carol, `/api/v1/deleted-folders/${folderId}`),
          404,
          "not-found",
        );
        const entry = await getHttp(bob, `/api/v1/deleted-folders/${folderId}`);
        assert.equal(entry.status, 200, entry.body);
        const restored = await postJson(
          bob,
          `/api/v1/folders/${folderId}/restore-deleted`,
          {},
          { "If-Match": entry.headers.etag },
        );
        assert.equal(restored.status, 200, restored.body);
        validateManagedModel("Folder", restored.json);
        assert.equal(
          restored.headers.etag,
          (await getHttp(bob, `/api/v1/folders/${folderId}`)).headers.etag,
        );
        assert.equal((await row(fileId)).deleted_at, null);
        const kind = path.endsWith("projects") ? "project" : "product";
        assert.equal((await row(fileId)).kind, kind);
      }
    },
  );

  await t.test(
    "DG-337: the project list and every project page answer the same with set reads on and off",
    async () => {
      const deleteHttp = (who, path, ifMatch) =>
        call(port, path, {
          method: "DELETE",
          headers: unsafe(who, { "If-Match": ifMatch }),
        });
      // Bob's Personal project, which Carol reads as a contributor of its
      // folder. It relates a published Public page, a page of Bob's that
      // Carol may not read, a page deleted afterwards and a draft in the
      // project's own folder.
      const created = await createProject(bob, {
        parentFolderId: bobPersonal["personal-documents"],
        name: "Set reads",
        slug: "set-reads",
        type: "software",
      });
      assert.equal(created.status, 201, created.body);
      const folderId = created.json.folder.id,
        projectId = created.json.document.id;
      const publicAbout = inspectProfileDescriptor(
        "project",
        await publishedText(alphaPublic.id),
      ).profile.about.replace(/^ws\//, "");
      assert.ok((await row(publicAbout)).publication_id, "a published page");
      const hidden = await create(
          bob,
          bobPersonal["personal-documents"],
          "Not for Carol",
          "doc",
          "# Hidden\n",
        ),
        doomed = await create(
          bob,
          bobPersonal["personal-documents"],
          "Doomed",
          "doc",
          "# Doomed\n",
        ),
        about = await create(bob, folderId, "About", "doc", "# About\n"),
        releases = await create(bob, folderId, "Releases", "doc", RELEASES),
        draft = await create(bob, folderId, "Draft", "doc", "# Draft\n"),
        picture = await imageAsset(bob, folderId, "Cover");
      const related = [publicAbout, hidden.id, doomed.id, draft.id];
      const setRefs = async (list) => {
        const put = await putJson(
          bob,
          projectOf(projectId),
          {
            about: ws(about.id),
            releases: ws(releases.id),
            image: ws(picture.id),
            gallery: [ws(picture.id)],
            related: list.map(ws),
          },
          { "If-Match": await documentEtag(projectId) },
        );
        assert.equal(put.status, 200, put.body);
      };
      await setRefs(related);
      const granted = await folders.setGrants({
        actor: bob.actor,
        folderId,
        input: {
          accessMode: "inherited",
          owners: [selection(bob)],
          grants: [
            { principal: selection(bob), role: "folder-owner" },
            { principal: selection(carol), role: "contributor" },
          ],
        },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "folder",
          id: folderId,
          version: (await folderRow(folderId)).version,
        }),
        requestId: randomUUID(),
      });
      assert.ok(granted);
      const gone = await deleteHttp(
        bob,
        `/api/v1/documents/${doomed.id}`,
        await documentEtag(doomed.id),
      );
      assert.equal(gone.status, 204, gone.body);

      const build = (over) =>
        createProjectServices({
          ...settings,
          store: over,
          content,
          folders,
          loadEngine,
          reviewServices: review,
        });
      // One by one: without any set read (`perItemStore`), each document
      // a project references is read on its own.
      const sets = build(store),
        oneByOne = build(perItemStore(store));
      const outcome = (promise) =>
        promise.then(
          (value) => ({ json: JSON.parse(JSON.stringify(value)) }),
          (e) => ({ error: e?.code ?? String(e?.message ?? e) }),
        );

      // Before its decision the page loads a published project's two texts
      // only when together they fit the bound, else neither.
      const sizes = (
        await db.query(
          "SELECT octet_length(h.source_bytes)::int AS head,octet_length(r.source_bytes)::int AS published FROM documents d JOIN revisions h ON h.id=d.head_revision_id JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
          [alphaPublic.id],
        )
      ).rows[0];
      const texts = async (bound) =>
        (
          await db.query(PAGE_TEXTS_SQL, [alphaPublic.id, String(bound)])
        ).rows.map((r) => [
          r.head_bytes !== null,
          r.publication_bytes !== null,
        ]);
      const sum = sizes.head + sizes.published;
      assert.deepEqual(await texts(sum), [[true, true]]);
      assert.deepEqual(await texts(sum - 1), [[false, false]]);
      assert.deepEqual(
        await texts(Math.max(sizes.head, sizes.published)),
        [[false, false]],
        "one text per budget is not enough",
      );

      // The fixture is what it claims: for Carol the hidden page and the
      // deleted one are restricted, the Public page is published.
      const statuses = async (who) =>
        (
          await sets.getProject({ actor: who.actor, documentId: projectId })
        ).value.project.related.map((a) => a.status);
      assert.deepEqual(await statuses(carol), [
        "published",
        "restricted",
        "restricted",
        "draft",
      ]);
      assert.deepEqual(await statuses(bob), [
        "published",
        "draft",
        "restricted",
        "draft",
      ]);
      await rejectsWith(
        sets.getProject({ actor: erin.actor, documentId: projectId }),
        ["not-found"],
      );

      const projectIds = (
        await db.query(
          "SELECT id FROM documents WHERE kind='project' ORDER BY id",
        )
      ).rows.map((r) => r.id);
      assert.ok(projectIds.length >= 5, `projects ${projectIds.length}`);
      let compared = 0;
      for (const [name, who] of Object.entries({ alice, bob, carol, erin })) {
        for (const documentId of [...projectIds, randomUUID()]) {
          const input = { actor: who.actor, documentId };
          assert.deepEqual(
            await outcome(sets.getProject(input)),
            await outcome(oneByOne.getProject(input)),
            `${name} reads ${documentId}`,
          );
          compared++;
        }
        for (const scope of ["all", "mine", "contributing", "following"])
          for (const filters of [{ scope }, { scope, archived: true }]) {
            const input = { actor: who.actor, filters, limit: 100 };
            assert.deepEqual(
              await outcome(sets.listProjects(input)),
              await outcome(oneByOne.listProjects(input)),
              `${name} lists ${JSON.stringify(filters)}`,
            );
          }
      }
      t.diagnostic(`compared ${compared} project reads`);

      // The page's statements do not grow with its references: four more
      // related pages cost the set read nothing, one by one they do.
      const statements = async (services) => {
        const sent = [];
        const query = pg.Client.prototype.query;
        pg.Client.prototype.query = function (...args) {
          sent.push(typeof args[0] === "string" ? args[0] : args[0]?.text);
          return query.apply(this, args);
        };
        try {
          await services.getProject({
            actor: bob.actor,
            documentId: projectId,
          });
        } finally {
          pg.Client.prototype.query = query;
        }
        return sent;
      };
      const before = {
        sets: await statements(sets),
        oneByOne: await statements(oneByOne),
      };
      const more = [];
      for (let i = 0; i < 4; i++)
        more.push(
          (await create(bob, folderId, `More ${i}`, "doc", `# More ${i}\n`)).id,
        );
      await setRefs([...related, ...more]);
      const after = {
        sets: await statements(sets),
        oneByOne: await statements(oneByOne),
      };
      const grouped = (sent) =>
        Object.entries(
          sent.reduce((m, sql) => {
            const key = String(sql).slice(0, 90);
            m[key] = (m[key] ?? 0) + 1;
            return m;
          }, {}),
        )
          .sort((a, b) => b[1] - a[1])
          .map(([sql, n]) => `${n} x ${sql}`)
          .join("\n");
      t.diagnostic(
        `project page statements: sets ${before.sets.length} -> ${after.sets.length}, one by one ${before.oneByOne.length} -> ${after.oneByOne.length}\n${grouped(after.sets)}`,
      );
      assert.ok(
        !after.sets.some((sql) =>
          /^SELECT kind,head_revision_id,publication_id FROM documents WHERE id=\$1/.test(
            sql,
          ),
        ),
        "no reference row is read on its own",
      );
      assert.ok(
        after.oneByOne.length > before.oneByOne.length,
        "one by one, each reference costs statements",
      );
      assert.equal(
        after.sets.length,
        before.sets.length,
        "with set reads, more references cost no statement",
      );
    },
  );

  await t.test(
    "DG-337: the list's merged reads deep-equal the reads they replaced",
    async () => {
      // Two published Public projects with folder tags and explicit
      // followers.
      const listed = (
        await store.read((tx) => tx.projects.candidates({ limit: 1001 }))
      ).filter((r) => r.publicationId !== null);
      assert.ok(listed.length >= 2, `published candidates ${listed.length}`);
      const [a, b] = listed;
      await store.transaction((tx) =>
        tx.tags.replaceFolder(a.folderId, ["Zeta", "alpha"]),
      );
      await store.transaction((tx) =>
        tx.tags.replaceFolder(b.folderId, ["Beta"]),
      );
      for (const [doc, who] of [
        [a.documentId, erin],
        [a.documentId, carol],
        [b.documentId, carol],
      ])
        await db.query(
          "INSERT INTO project_follows(project_document_id,subject_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
          [doc, who.actor.id],
        );

      // The candidates' tags and adoption state, and the two reads of them.
      const separate = await store.read(async (tx) => {
        const rows = await tx.projects.candidates({ limit: 1001 });
        return {
          rows,
          tags: await tx.tags.folderTags(rows.map((r) => r.folderId)),
          adopted: (
            await tx.query(
              "SELECT adopted_at IS NOT NULL AS done FROM tag_adoption_state WHERE singleton",
            )
          ).rows[0].done,
        };
      });
      assert.deepEqual(
        Object.fromEntries(
          separate.rows.map((r) => [r.folderId, r.folderTags]),
        ),
        separate.tags,
      );
      assert.ok(separate.rows.every((r) => r.tagsAdopted === separate.adopted));
      const tagsOf = (rows, id) =>
        rows.find((r) => r.documentId === id).folderTags;
      assert.deepEqual(tagsOf(separate.rows, a.documentId), ["Zeta", "alpha"]);
      assert.deepEqual(tagsOf(separate.rows, b.documentId), ["Beta"]);
      // Both adoption states, as the statement reads them.
      const adoptedAt = (
        await db.query(
          "SELECT adopted_at FROM tag_adoption_state WHERE singleton",
        )
      ).rows[0].adopted_at;
      for (const at of [null, new Date()]) {
        await db.query(
          "UPDATE tag_adoption_state SET adopted_at=$1 WHERE singleton",
          [at],
        );
        const rows = await store.read((tx) =>
          tx.projects.candidates({ limit: 1001 }),
        );
        assert.ok(rows.every((r) => r.tagsAdopted === (at !== null)));
      }
      await db.query(
        "UPDATE tag_adoption_state SET adopted_at=$1 WHERE singleton",
        [adoptedAt],
      );

      // The followers and the people in one statement.
      const docs = [a.documentId, b.documentId, randomUUID()],
        subjects = [carol.actor.id, erin.actor.id, bob.actor.id, randomUUID()];
      const both = await store.read(async (tx) => ({
        merged: await tx.projects.followersAndPeople(docs, subjects),
        followers: await tx.projects.followersOf(docs),
        people: (await tx.comments.people(subjects)).map((p) => ({
          id: p.id,
          displayName: p.displayName,
        })),
      }));
      assert.deepEqual(both.merged, {
        followers: both.followers,
        people: both.people,
      });
      assert.deepEqual(both.followers.get(a.documentId), [
        erin.actor.id,
        carol.actor.id,
      ]);
      assert.equal(both.people.length, 3);

      // The releases' rows the facts prefetch holds, against their
      // statement: a live document, a deleted one and an unknown id.
      const live = (
        await db.query(
          "SELECT id FROM documents WHERE deleted_at IS NULL AND kind<>'project' ORDER BY id LIMIT 2",
        )
      ).rows.map((r) => r.id);
      const deleted = (
        await db.query(
          "SELECT id FROM documents WHERE deleted_at IS NOT NULL ORDER BY id LIMIT 1",
        )
      ).rows.map((r) => r.id);
      assert.equal(live.length + deleted.length, 3);
      const unknown = randomUUID(),
        ids = [...live, ...deleted, unknown];
      const held = await store.read(async (tx) => {
        const reads = tx.readModels.withMetadataBudget({
          maxBytes: String(64 * 1024 * 1024),
          repeatable: true,
          shared: true,
        });
        await reads.documents.prefetchRecords({
          tenantId,
          ids: ids.slice(0, 3),
          budget: Object.fromEntries(
            [
              "nodes",
              "edges",
              "rawBytes",
              "catalogMetadataBytes",
              "metadataBytes",
              "assetBytes",
            ].map((k) => [k, String(64 * 1024 * 1024)]),
          ),
        });
        const sql = (
          await tx.query(
            "SELECT id,kind,head_revision_id,publication_id FROM documents WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL",
            [ids],
          )
        ).rows;
        return { found: reads.documents.prefetchedRows(ids), sql };
      });
      assert.deepEqual(held.found.unanswered, [unknown]);
      assert.deepEqual(
        new Map(held.sql.map((r) => [r.id, { ...r }])),
        new Map([...held.found.rows].map(([id, r]) => [id, { ...r }])),
      );
      assert.deepEqual([...held.found.rows.keys()].sort(), [...live].sort());

      // The list sends none of the replaced statements.
      const sent = [];
      const query = pg.Client.prototype.query;
      pg.Client.prototype.query = function (...args) {
        sent.push(
          String(typeof args[0] === "string" ? args[0] : args[0]?.text),
        );
        return query.apply(this, args);
      };
      let page;
      try {
        page = await projects.listProjects({ actor: bob.actor, limit: 100 });
      } finally {
        pg.Client.prototype.query = query;
      }
      const shown = new Map(page.items.map((i) => [i.documentId, i.tags]));
      assert.deepEqual(shown.get(a.documentId), ["Zeta", "alpha"]);
      assert.deepEqual(shown.get(b.documentId), ["Beta"]);
      const replaced = [
        "SELECT folder_id AS id,label FROM folder_tags",
        "SELECT adopted_at IS NOT NULL AS done FROM tag_adoption_state",
        "SELECT project_document_id,subject_id FROM project_follows",
        "SELECT id, display_name, marker_color FROM public.subjects",
        "SELECT id,kind,head_revision_id,publication_id FROM documents",
      ];
      assert.deepEqual(
        sent.filter((sql) => replaced.some((r) => sql.startsWith(r))),
        [],
      );
    },
  );
});
