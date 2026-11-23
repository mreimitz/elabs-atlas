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
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * Free-form Personal (DG-297, owner decision 2026-11-01) on PostgreSQL,
 * through the real services and routes. A new person's Personal area is
 * its root alone. Alice makes Personal › Customer A › Topic, two ordinary
 * nested folders, and in Topic creates one of every kind: diagram,
 * document, component, image, catalog entry, presentation, and (through
 * `POST /api/v1/products`) a product. Published Public items of each
 * copyable kind are privately copied into Topic and, without a chosen
 * folder, land at the Personal root (catalog entries included: before,
 * Personal › Catalog). One item of every kind made at the Personal root is
 * moved into Topic, and a product folder made at the root moves there too;
 * a diagram left at the root stays there on every later visit (nothing is
 * sorted by kind, no `resource.move` audit row). A catalog entry Alice owns
 * in Topic is her own catalog file ("Mine" scope `origin: "own"`) and can
 * be requested into Public › Catalog; one Bob made in a Personal folder
 * Alice shares with him is not hers (`origin: "shared"`), and not his own
 * either, since it is not in his Personal area. A project in a nested
 * Personal folder is accepted as before below Personal › Documents.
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
const DIAGRAM =
  'diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n  - id: a\n';

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-free-personal-db-"));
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

const COMPONENT = 'diagram: "1"\nnodes:\n  - id: gear\nedges: []\n';
const DOC = "# Notes\n\nCustomer A.\n";
const PRESENTATION = "title: Deck\n";
const partsText = (vendor, slug) =>
  `# Atlas parts — ${vendor}\n${slug}:\n  name: ${slug}\n  icon: lucide/box\n  kind: service\n  curated: true\n`;

test("free-form Personal on PostgreSQL: every kind in a nested ordinary folder", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_free_personal_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-free-personal-"));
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
  // Alice and Bob work in their Personal areas; Erin is an administrator.
  const alice = await employee("Alice"),
    bob = await employee("Bob"),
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
  const moves = createMoveServices({
    ...settings,
    administratorEvidence,
    content,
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
  const catalog = composed.dependencies.catalog;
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
  const getHttp = (who, path) => call(port, path, { headers: cookie(who) });
  const postJson = (who, path, body) => {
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

  const row = async (id) =>
    (
      await db.query(
        "SELECT id,kind,folder_id,owner_id,publication_id,head_revision_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const childrenOf = async (folderId) =>
    (
      await db.query(
        "SELECT id,name,slot FROM folders WHERE parent_id=$1 ORDER BY name",
        [folderId],
      )
    ).rows;
  const moveAudits = async (resourceId) =>
    (
      await db.query(
        "SELECT 1 FROM audit WHERE action='resource.move' AND details::text LIKE $1",
        [`%${resourceId}%`],
      )
    ).rows.length;
  const create = async (who, folderId, title, kind, text, extra = {}) =>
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
          ...extra,
        },
        requestId: randomUUID(),
      })
    ).value;
  const catalogEntry = (who, folderId, vendor, slug) =>
    create(
      who,
      folderId,
      `Parts: ${vendor}`,
      "catalog-entry",
      partsText(vendor, slug),
      {
        catalogSource: { format: "atlas-catalog-v1", role: "parts", vendor },
      },
    );
  // An Image asset as the upload path stores its object (DG-145).
  async function imageAsset(who, folderId, title) {
    const bytes = randomBytes(64),
      objectId = randomUUID(),
      objectKey = `image/${randomUUID()}`,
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
  // No service creates a Presentation yet (DG-227's story verb write will), so the fixture
  // stores one through the store's repository, as managed-template-publication does.
  const presentation = (who, folderId, title) =>
    store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: who.actor.id,
        title,
        kind: "story",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(PRESENTATION),
          actorId: who.actor.id,
          valid: true,
          schemaVersion: "1",
          // The renderer a save writes, so the Public deck below can be published.
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: who.actor.id,
          action: "free-personal.fixture",
          requestId: randomUUID(),
        },
      }),
    );
  // Every kind `create` makes in one folder (the product comes from its own route).
  const everyKind = async (who, folderId, label) => ({
    diagram: await create(
      who,
      folderId,
      `${label} diagram`,
      "diagram",
      DIAGRAM,
    ),
    doc: await create(who, folderId, `${label} notes`, "doc", DOC),
    component: await create(
      who,
      folderId,
      `${label} gear`,
      "component",
      COMPONENT,
    ),
    story: await presentation(who, folderId, `${label} deck`),
    image: await imageAsset(who, folderId, `${label} picture`),
  });
  // A folder in the caller's own Personal tree: owners may be omitted there
  // (the caller becomes the only owner), grants never may.
  const plainFolder = async (who, parentId, folderName, extra = {}) =>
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
  const moveTo = async (who, kind, resourceId, destinationFolderId) => {
    const preview = await moves.preview({
      actor: who.actor,
      kind,
      resourceId,
      destinationFolderId,
      requestId: randomUUID(),
    });
    return moves.commit({
      actor: who.actor,
      kind,
      resourceId,
      input: {
        previewId: preview.id,
        destinationFolderId,
        expectedDestinationEtag: preview.destinationEtag,
        acknowledgeExposure: preview.broadensAccess,
      },
      ifMatch: preview.sourceEtag,
      requestId: randomUUID(),
    });
  };
  const copy = (who, sourcePublicationId, destinationFolderId) =>
    content
      .copy({
        actor: who.actor,
        input: {
          sourcePublicationId,
          ...(destinationFolderId ? { destinationFolderId } : {}),
        },
        ...(destinationFolderId ? { destinationFolderId } : {}),
        requestId: randomUUID(),
      })
      .then((r) => ({ id: r.value.documentId }));
  const submit = (who, input) =>
    review.submit({
      actor: who.actor,
      input: { summary: "Publish", ...input },
      requestId: randomUUID(),
    });
  // Publishes document `id` in place (a self-approved proposal).
  const publish = async (who, id) => {
    const before = await row(id);
    const proposal = await submit(who, {
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: before.head_revision_id,
      expectedPublicationId: before.publication_id,
    });
    await review.approve({
      actor: who.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: before.publication_id,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: who.actor, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    const published = (await row(id)).publication_id;
    assert.ok(published, id);
    return published;
  };
  const mine = async (who) =>
    catalog.readAll({ actor: who.actor, scope: "mine" });
  const fileOf = (view, vendor) =>
    view.files.find((f) => f.role === "parts" && f.vendor === vendor);

  // Areas: Public with its fixed folders; a new Personal area is its root alone.
  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  // DG-299: the Catalog is its own area beside Public.
  pub.catalog = (
    await folders.ensureCatalogArea({
      actor: erin.actor,
      requestId: randomUUID(),
    })
  ).value.id;
  const area = await folders.ensurePersonalArea({
    actor: alice.actor,
    requestId: randomUUID(),
  });
  const root = area.value.id;
  assert.equal(area.value.slot ?? null, null);
  assert.deepEqual(await childrenOf(root), []);
  const personalRead = await getHttp(alice, "/api/v1/personal");
  assert.equal(personalRead.status, 200, personalRead.body);
  assert.equal(personalRead.json.root.id, root);
  assert.deepEqual(personalRead.json.children.items, []);

  const customer = await plainFolder(alice, root, "Customer A");
  const topic = await plainFolder(alice, customer.id, "Topic");
  assert.equal(topic.slot ?? null, null);
  // A client that still asks for a Personal fixed folder is refused: a
  // create names no slot (CreateFolder takes no such property).
  await rejectsWith(
    plainFolder(alice, root, "Diagrams", { slot: "personal-diagrams" }),
    ["invalid-input"],
  );

  await t.test(
    "every kind is created in a nested ordinary Personal folder",
    async () => {
      const made = await everyKind(alice, topic.id, "Topic");
      for (const [kind, item] of Object.entries(made)) {
        const stored = await row(item.id);
        assert.equal(stored.kind, kind, kind);
        assert.equal(stored.folder_id, topic.id, kind);
      }
      const entry = await catalogEntry(alice, topic.id, "aws", "topic-part");
      assert.equal((await row(entry.id)).folder_id, topic.id);
      const product = await postJson(alice, "/api/v1/products", {
        parentFolderId: topic.id,
        name: "Topic product",
        slug: "topic-product",
      });
      assert.equal(product.status, 201, product.body);
      assert.equal(product.json.document.kind, "product");
      assert.equal(product.json.folder.parentId, topic.id);
      // As before below Personal › Documents, a project may live in Personal.
      const project = await postJson(alice, "/api/v1/projects", {
        parentFolderId: topic.id,
        name: "Topic project",
        slug: "topic-project",
        type: "software",
      });
      assert.equal(project.status, 201, project.body);
      assert.equal(project.json.folder.parentId, topic.id);
      // Nothing was made or sorted beside the folders Alice created.
      assert.deepEqual(
        (await childrenOf(root)).map((f) => [f.name, f.slot]),
        [["Customer A", null]],
      );
    },
  );

  await t.test(
    "an item made at the Personal top stays there; nothing is sorted by kind",
    async () => {
      const top = await everyKind(alice, root, "Top");
      for (const visit of [
        () =>
          folders.ensurePersonalArea({
            actor: alice.actor,
            requestId: randomUUID(),
          }),
        () => getHttp(alice, "/api/v1/personal"),
      ])
        await visit();
      for (const [kind, item] of Object.entries(top)) {
        assert.equal((await row(item.id)).folder_id, root, kind);
        assert.equal(await moveAudits(item.id), 0, kind);
      }
      assert.deepEqual(
        (await childrenOf(root)).map((f) => f.name),
        ["Customer A"],
      );
    },
  );

  await t.test(
    "one item of every kind moves from the Personal top into the nested folder",
    async () => {
      const loose = await everyKind(alice, root, "Loose");
      loose["catalog-entry"] = await catalogEntry(
        alice,
        root,
        "azure",
        "loose-part",
      );
      for (const [kind, item] of Object.entries(loose)) {
        await moveTo(alice, "document", item.id, topic.id);
        assert.equal((await row(item.id)).folder_id, topic.id, kind);
      }
      const product = await postJson(alice, "/api/v1/products", {
        parentFolderId: root,
        name: "Loose product",
        slug: "loose-product",
      });
      assert.equal(product.status, 201, product.body);
      assert.equal(product.json.folder.parentId, root);
      await moveTo(alice, "folder", product.json.folder.id, topic.id);
      assert.equal((await row(product.json.document.id)).kind, "product");
      assert.equal(
        (await childrenOf(topic.id)).some(
          (f) => f.id === product.json.folder.id,
        ),
        true,
      );
    },
  );

  await t.test(
    "a private copy lands in the chosen Personal folder, else at the Personal top",
    async () => {
      // Erin publishes one item of each copyable kind in Public.
      const sources = {
        diagram: await create(
          erin,
          pub["public-assets"],
          "Public flow",
          "diagram",
          DIAGRAM,
        ),
        doc: await create(
          erin,
          pub["public-assets"],
          "Public notes",
          "doc",
          DOC,
        ),
        component: await create(
          erin,
          pub["public-assets"],
          "Public gear",
          "component",
          COMPONENT,
        ),
        story: await presentation(erin, pub["public-assets"], "Public deck"),
        image: await imageAsset(erin, pub["public-assets"], "Public picture"),
      };
      const publications = {};
      for (const [kind, item] of Object.entries(sources))
        publications[kind] = await publish(erin, item.id);
      // A Public catalog file, converted from the release catalog.
      await composed.seedCatalog();
      await composed.convertCatalog({ actor: erin.actor });
      const baseParts = fileOf(
        await catalog.readAll({ actor: erin.actor, scope: "public" }),
        "snowflake",
      );
      assert.ok(
        baseParts?.publicationId,
        "Public parts: snowflake is published",
      );
      publications["catalog-entry"] = baseParts.publicationId;
      for (const [kind, publicationId] of Object.entries(publications)) {
        const chosen = await copy(alice, publicationId, topic.id);
        assert.equal((await row(chosen.id)).folder_id, topic.id, kind);
        assert.equal((await row(chosen.id)).kind, kind, kind);
        const unchosen = await copy(alice, publicationId);
        assert.equal((await row(unchosen.id)).folder_id, root, kind);
      }
      // Still no fixed folder: the copies made none.
      assert.deepEqual(
        (await childrenOf(root)).map((f) => [f.name, f.slot]),
        [["Customer A", null]],
      );
    },
  );

  await t.test(
    "a catalog entry in a nested Personal folder is its author's own and can be requested into Public › Catalog; a colleague's entry in a shared folder is not",
    async () => {
      const selection = (who) => ({
        type: "user",
        tenantId,
        objectId: who.actor.objectId,
      });
      // Alice shares a Personal folder with Bob, who adds a catalog entry there.
      const shared = await plainFolder(alice, root, "With Bob", {
        accessMode: "restricted",
        owners: [selection(alice)],
        grants: [
          { principal: selection(alice), role: "folder-owner" },
          { principal: selection(bob), role: "contributor" },
        ],
      });
      const bobs = await catalogEntry(bob, shared.id, "gcp", "bob-part");
      assert.equal((await row(bobs.id)).owner_id, bob.actor.id);
      const aliceView = await mine(alice);
      assert.equal(fileOf(aliceView, "gcp")?.documentId, bobs.id);
      assert.equal(fileOf(aliceView, "gcp")?.origin, "shared");
      // Not Bob's own either: it is not in his Personal area.
      assert.notEqual(fileOf(await mine(bob), "gcp")?.origin, "own");
      // Alice's own entry for the same file, deep in her area, is hers.
      const own = await catalogEntry(alice, topic.id, "gcp", "alice-part");
      const after = await mine(alice);
      assert.equal(fileOf(after, "gcp")?.documentId, own.id);
      assert.equal(fileOf(after, "gcp")?.origin, "own");
      assert.ok(
        after.entries.some(
          (e) => e.vendor === "gcp" && e.slug === "alice-part",
        ),
      );
      // Bob's view keeps Public (or the shared file), never Alice's draft.
      assert.notEqual(fileOf(await mine(bob), "gcp")?.documentId, own.id);
      // The draft is requested into the Catalog root (DG-299: its own area).
      const head = await row(own.id);
      const proposal = await submit(alice, {
        targetFolderId: pub.catalog,
        submittedDocumentId: own.id,
        submittedRevisionId: head.head_revision_id,
        expectedPublicationId: null,
      });
      assert.equal(proposal.status, "submitted");
    },
  );
});
