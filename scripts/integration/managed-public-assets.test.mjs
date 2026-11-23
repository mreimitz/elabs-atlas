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
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * Public's five sections (DG-298, owner decision 2026-11-01) on
 * PostgreSQL, through the real services and routes. A fresh Public area
 * holds exactly the fixed children Products, Assets, Projects, Templates,
 * Examples and Catalog, and no former Diagrams, Documents or Components
 * section. A product is created only below Public › Products and a project
 * only below Public › Projects: created, proposed or moved into Assets,
 * Templates or Examples (or a folder below them) both are refused with 400
 * `invalid-request`. Assets, Templates and Examples take every other kind
 * in any folder structure. A component Alice proposes into Public ›
 * Templates and one she proposes into a nested Assets folder are both
 * approved and both appear in the Library listing (`GET /api/v1/library`)
 * as components, wherever they sit.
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-public-assets-db-"));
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

test("Public's sections on PostgreSQL: placement by kind and section, components found anywhere", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_public_assets_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-public-assets-"));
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
          rendererVersion: "fixture",
        },
        audit: {
          actorId: who.actor.id,
          action: "public-assets.fixture",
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
    presentation: await presentation(who, folderId, `${label} deck`),
    image: await imageAsset(who, folderId, `${label} picture`),
  });
  // Outside a Personal tree a create names its owners: `who` alone.
  const ownerSelection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  const plainFolder = async (who, parentId, folderName, extra = {}) =>
    (
      await folders.create({
        actor: who.actor,
        input: {
          parentId,
          name: folderName,
          accessMode: "inherited",
          owners: [ownerSelection(who)],
          grants: [{ principal: ownerSelection(who), role: "folder-owner" }],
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
  const submit = (who, input) =>
    review.submit({
      actor: who.actor,
      input: { summary: "Publish", ...input },
      requestId: randomUUID(),
    });
  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  // DG-299: the Catalog is its own area beside Public.
  const catalogRoot = (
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
  const library = async (who) => {
    const items = [];
    let cursor = null;
    do {
      const response = await getHttp(
        who,
        `/api/v1/library${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      assert.equal(response.status, 200, response.body);
      items.push(...response.json.items);
      cursor = response.json.nextCursor ?? null;
    } while (cursor);
    return items;
  };
  // Proposes Alice's document `id` into Public folder `targetFolderId`.
  const propose = async (who, id, targetFolderId) => {
    const before = await row(id);
    return submit(who, {
      targetFolderId,
      submittedDocumentId: id,
      submittedRevisionId: before.head_revision_id,
      expectedPublicationId: null,
    });
  };
  const approve = async (who, proposal) =>
    review.approve({
      actor: who.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: who.actor, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });

  await t.test(
    "a fresh Public area holds exactly the five sections, and the Catalog is its own area",
    async () => {
      assert.deepEqual(Object.keys(pub).sort(), [
        "public-assets",
        "public-examples",
        "public-products",
        "public-projects",
        "public-templates",
      ]);
      assert.deepEqual(
        (await childrenOf(publicArea.value.id))
          .map((f) => [f.name, f.slot])
          .sort(),
        [
          ["Assets", "public-assets"],
          ["Examples", "public-examples"],
          ["Products", "public-products"],
          ["Projects", "public-projects"],
          ["Templates", "public-templates"],
        ],
      );
      // A visit afterwards writes nothing more.
      const again = await folders.ensurePublicArea({
        actor: erin.actor,
        requestId: randomUUID(),
      });
      assert.deepEqual(
        Object.fromEntries(
          Object.entries(again.children).map(([slot, f]) => [slot, f.id]),
        ),
        pub,
      );
    },
  );

  // Erin (an administrator) builds folders below the sections.
  const nested = await plainFolder(erin, pub["public-assets"], "Diagrams");
  const deeper = await plainFolder(erin, nested.id, "Network");
  const templatesSub = await plainFolder(
    erin,
    pub["public-templates"],
    "Patterns",
  );
  const productsGroup = await plainFolder(
    erin,
    pub["public-products"],
    "Analytics",
  );

  await t.test(
    "a product is created only below Products, a project only below Projects",
    async () => {
      const elsewhere = [
        pub["public-assets"],
        nested.id,
        deeper.id,
        pub["public-templates"],
        templatesSub.id,
        pub["public-examples"],
      ];
      for (const [index, parentFolderId] of elsewhere.entries()) {
        const product = await postJson(erin, "/api/v1/products", {
          parentFolderId,
          name: `Stray product ${index}`,
          slug: `stray-product-${index}`,
        });
        assert.equal(product.status, 400, product.body);
        assert.match(product.body, /invalid-request/);
        const project = await postJson(erin, "/api/v1/projects", {
          parentFolderId,
          name: `Stray project ${index}`,
          slug: `stray-project-${index}`,
          type: "software",
        });
        assert.equal(project.status, 400, project.body);
        assert.match(project.body, /invalid-request/);
      }
      // Products takes products in groups below it, not projects; Projects
      // takes projects, not products.
      const product = await postJson(erin, "/api/v1/products", {
        parentFolderId: productsGroup.id,
        name: "Analytics suite",
        slug: "analytics-suite",
      });
      assert.equal(product.status, 201, product.body);
      const project = await postJson(erin, "/api/v1/projects", {
        parentFolderId: pub["public-projects"],
        name: "Atlas rollout",
        slug: "atlas-rollout",
        type: "software",
      });
      assert.equal(project.status, 201, project.body);
      const crossed = await postJson(erin, "/api/v1/projects", {
        parentFolderId: pub["public-products"],
        name: "Crossed project",
        slug: "crossed-project",
        type: "software",
      });
      assert.equal(crossed.status, 400, crossed.body);
      // Moving the product's folder into Assets is refused the same way.
      await rejectsWith(
        moveTo(erin, "folder", product.json.folder.id, nested.id),
        ["invalid-input", "product-placement"],
      );
    },
  );

  await t.test(
    "a product proposed outside Products is refused with invalid-request",
    async () => {
      const draft = await postJson(alice, "/api/v1/products", {
        parentFolderId: root,
        name: "Alice product",
        slug: "alice-product",
      });
      assert.equal(draft.status, 201, draft.body);
      for (const target of [
        pub["public-assets"],
        nested.id,
        pub["public-examples"],
      ])
        await rejectsWith(propose(alice, draft.json.document.id, target), [
          "invalid-input",
        ]);
    },
  );

  await t.test(
    "Assets, Templates and Examples take every other kind in any structure",
    async () => {
      for (const folderId of [
        pub["public-assets"],
        deeper.id,
        templatesSub.id,
        pub["public-examples"],
      ]) {
        const made = await everyKind(erin, folderId, `In ${folderId}`);
        for (const [kind, item] of Object.entries(made))
          assert.equal((await row(item.id)).folder_id, folderId, kind);
      }
      // The Catalog (its own area since DG-299) still refuses a document.
      await rejectsWith(create(erin, catalogRoot, "Stray notes", "doc", DOC), [
        "invalid-input",
      ]);
    },
  );

  await t.test(
    "components approved into Templates and a nested Assets folder appear in the Library",
    async () => {
      const placed = {};
      for (const [label, target] of [
        ["Templates gear", pub["public-templates"]],
        ["Nested gear", deeper.id],
      ]) {
        const draft = await create(alice, root, label, "component", COMPONENT);
        const proposal = await propose(alice, draft.id, target);
        const approved = await approve(erin, proposal);
        const id = approved.value.documentId;
        const placedRow = await row(id);
        assert.equal(placedRow.folder_id, target, label);
        assert.equal(placedRow.kind, "component", label);
        assert.ok(placedRow.publication_id, label);
        placed[label] = id;
      }
      for (const who of [alice, bob]) {
        const components = (await library(who)).filter(
          (item) => item.kind === "component",
        );
        for (const [label, id] of Object.entries(placed))
          assert.ok(
            components.some((item) => item.id === id),
            `${label} for ${who.actor.displayName}`,
          );
      }
    },
  );
});
