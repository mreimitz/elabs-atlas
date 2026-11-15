import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import {
  layeredStarterRoot,
  noPackContent,
  packExpectations,
} from "./helpers/active-pack.mjs";

// The development identity loads only with its flag, before the module is imported.
process.env.ATLAS_DEV_IDENTITY = "1";
const { createDevelopmentIdentityProvider } =
  await import("../../server/managed/dev-identity.mjs");
const { composeManagedServices } =
  await import("../../server/managed/composition.mjs");
// The local stack's call of the shared seed (server/managed/starter-seed.mjs).
const { LOCAL_OWNER, seedLocalStarterContent: seedLocalContent } =
  await import("../../infra/local/start-local.mjs");

const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Disposable harness required");

// The repository engine the default services load (.managed/).
await buildManagedEngine();
// The engine build leaves NODE_ENV=production; the local image runs the provider as development.
process.env.NODE_ENV = "development";

// The starter content as the image stages it: the base workspace/ with the active pack's
// starter folder layered over it (DG-348).
const workspaceRoot = await layeredStarterRoot(
  await mkdtemp(join(tmpdir(), "atlas-local-seed-content-")),
);
after(() => rm(workspaceRoot, { recursive: true, force: true }));
// What the active pack's starter content seeds; a pack without the file seeds only the base.
const EXPECT = packExpectations("local-seed");
const PUBLISHED = EXPECT?.published ?? ["examples/lakehouse-aws.yaml"];
const TEMPLATE = EXPECT?.editedTemplate ?? null;
const NO_TEMPLATE = noPackContent("YAML template with a component link");
const key = () => randomBytes(32).toString("base64url");

/** A disposable database, a store on it, and the local owner's provider. */
async function localHarness(t) {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_local_${randomUUID().replaceAll("-", "")}`;
  const connection = new URL(url);
  connection.pathname = `/${db}`;
  await admin.query(`CREATE DATABASE ${db}`);
  assert.ok(
    await migrateManaged({ connectionString: connection.href, ssl: false }),
  );
  const starts = [];
  // Every start is closed before the database is dropped.
  t.after(async () => {
    for (const close of starts.reverse()) await close();
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  });
  const restart = async () => {
    const started = startOn(connection);
    starts.push(started.close);
    return started;
  };
  return { ...(await restart()), restart };
}

/** What one start of the stack composes on an existing database (a new pool). */
function startOn(connection) {
  const store = createPostgresStore({
    connectionString: connection.href,
    ssl: false,
  });
  const provider = createDevelopmentIdentityProvider({
    env: { ATLAS_DEV_IDENTITY: "1" },
    listenHost: "127.0.0.1",
    origin: "http://localhost:9080",
    users: [LOCAL_OWNER],
    automatic: true,
  });
  const composed = composeManagedServices({
    services: {
      store: null,
      identity: provider.identityInput,
      cursorKeys: `k1:${key()}`,
      apiKeyPepper: key(),
      mcpEnabled: false,
    },
    logger: () => {},
    seams: {
      store,
      identityProvider: provider,
      administratorEvidence: provider.administratorEvidence,
    },
  });
  const close = async () => {
    await composed.close();
    await store.close?.();
  };
  return { store, provider, close };
}

async function everyItem(list) {
  const out = [];
  let position = null;
  do {
    const page = await list(position);
    out.push(...page.items);
    position = page.exhausted ? null : page.nextPosition;
  } while (position !== null);
  return out;
}

test("DG-104: a fresh database gets published Examples, Templates and Components; a rerun changes nothing", async (t) => {
  const { store, provider } = await localHarness(t);
  const first = await seedLocalContent({
    store,
    provider,
    root: workspaceRoot,
    logger: () => {},
  });
  assert.deepEqual(Object.keys(first.folders).sort(), [
    "Components",
    "Examples",
    "Templates",
  ]);
  t.diagnostic(JSON.stringify(first.items));
  for (const item of first.items)
    assert.ok(
      ["published", "invalid"].includes(item.result),
      JSON.stringify(item),
    );
  for (const path of PUBLISHED)
    assert.equal(
      first.items.find((i) => i.path === path)?.result,
      "published",
      path,
    );
  const second = await seedLocalContent({
    store,
    provider,
    root: workspaceRoot,
    logger: () => {},
  });
  assert.ok(
    second.items.every((i) => ["existing", "invalid"].includes(i.result)),
    JSON.stringify(second.items),
  );
});

/** Every starter folder and document as the owner sees it, in a stable order. */
async function starterState({ store, provider }) {
  const reads = createManagedReadServices({
    store,
    tenantId: provider.tenantId,
    clock: Date.now,
    administratorEvidence: provider.administratorEvidence,
  });
  const session = await provider.signIn(LOCAL_OWNER.objectId);
  try {
    const actor = await session.actor();
    // The starter folders are the fixed Public children (DG-126).
    const roots = (
      await everyItem((position) =>
        reads.public({ actor, position, limit: 50 }),
      )
    )
      .filter((f) =>
        ["public-assets", "public-examples", "public-templates"].includes(
          f.slot,
        ),
      )
      .map((f) => ({ id: f.id, name: f.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const documents = [];
    for (const folder of roots)
      for (const d of await everyItem((position) =>
        reads.scan({
          actor,
          collection: "documents",
          filters: { visibility: "shared", folderId: folder.id },
          position,
          limit: 50,
        }),
      ))
        documents.push({
          folder: folder.name,
          id: d.id,
          title: d.title,
          version: d.version,
          headRevisionId: d.headRevisionId,
          publicationId: d.publicationId,
        });
    documents.sort((a, b) => a.id.localeCompare(b.id));
    return { roots, documents };
  } finally {
    await session.signOut().catch(() => {});
  }
}

test("DG-109: a second start changes nothing, and an edited starter document survives a restart", async (t) => {
  if (!TEMPLATE) return t.skip(NO_TEMPLATE);
  const harness = await localHarness(t);
  await seedLocalContent({ ...harness, root: workspaceRoot });
  const seeded = await starterState(harness);
  assert.deepEqual(
    seeded.roots.map((f) => f.name),
    ["Assets", "Examples", "Templates"],
  );
  assert.ok(seeded.documents.length >= 6, JSON.stringify(seeded.documents));

  // A second start on the same database (a new pool and provider) creates nothing.
  const second = await harness.restart();
  const rerun = await seedLocalContent({ ...second, root: workspaceRoot });
  assert.ok(
    rerun.items.every((i) => ["existing", "invalid"].includes(i.result)),
    JSON.stringify(rerun.items),
  );
  assert.deepEqual(await starterState(second), seeded);

  // The owner edits a seeded template; the next start leaves the edit in place.
  const target = seeded.documents.find((d) => d.title === TEMPLATE.title);
  assert.ok(target, "the seeded customer-landscape template");
  const settings = {
    store: second.store,
    tenantId: second.provider.tenantId,
    clock: Date.now,
  };
  // As composed in production: the owner acts in Public through the
  // administrator evidence seam (DG-126).
  const content = createContentServices({
    ...settings,
    administratorEvidence: second.provider.administratorEvidence,
  });
  const history = createHistoryServices({
    ...settings,
    administratorEvidence: second.provider.administratorEvidence,
    contentServices: content,
  });
  const session = await second.provider.signIn(LOCAL_OWNER.objectId);
  t.after(() => session.signOut().catch(() => {}));
  const original = await readFile(`${workspaceRoot}${TEMPLATE.key}`, "utf8");
  const edited = `${original}# Edited by the owner after the seed.\n`;
  const saved = (
    await content.save({
      actor: await session.actor(),
      documentId: target.id,
      input: {
        expectedRevisionId: target.headRevisionId,
        yaml: edited,
        schemaVersion: "1",
        summary: "Owner edit",
      },
      ifMatch: aggregateEtag({
        tenantId: second.provider.tenantId,
        kind: "document",
        id: target.id,
        version: target.version,
      }),
      requestId: randomUUID(),
    })
  ).value;
  assert.equal(saved.valid, true);
  const afterEdit = await starterState(second);
  assert.notDeepEqual(afterEdit, seeded);

  const third = await harness.restart();
  const again = await seedLocalContent({ ...third, root: workspaceRoot });
  assert.ok(
    again.items.every((i) => ["existing", "invalid"].includes(i.result)),
    JSON.stringify(again.items),
  );
  const afterRestart = await starterState(third);
  assert.deepEqual(afterRestart, afterEdit);
  const head = afterRestart.documents.find((d) => d.id === target.id);
  const revision = await history.revision({
    actor: await session.actor(),
    documentId: target.id,
    revisionId: head.headRevisionId,
  });
  assert.equal(
    revision.yaml,
    edited,
    "the owner's edit is the head, byte for byte",
  );
});

test("DG-103: built-in completion on create and on an edit that adds a part next to a component link", async (t) => {
  const { store, provider } = await localHarness(t);
  await seedLocalContent({
    store,
    provider,
    root: workspaceRoot,
    logger: () => {},
  });
  const settings = { store, tenantId: provider.tenantId, clock: Date.now };
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence: provider.administratorEvidence,
  });
  const content = createContentServices({
    ...settings,
    administratorEvidence: provider.administratorEvidence,
  });
  const history = createHistoryServices({
    ...settings,
    administratorEvidence: provider.administratorEvidence,
    contentServices: content,
  });
  const session = await provider.signIn(LOCAL_OWNER.objectId);
  t.after(() => session.signOut().catch(() => {}));
  const actor = await session.actor();
  // The starter folders are the fixed Public children (DG-126).
  const folders = (await reads.public({ actor, position: null, limit: 50 }))
    .items;
  const folderId = (name) => folders.find((f) => f.name === name).id;
  const diagram = (title, nodes) =>
    `diagram: "1"\ntitle: ${title}\nnodes:\n${nodes}\n`;
  const create = (title, nodes) =>
    content.create({
      actor,
      input: {
        folderId: folderId("Examples"),
        title,
        kind: "diagram",
        yaml: diagram(title, nodes),
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    });

  const created = (
    await create(
      "Two catalog parts",
      "  - id: lake\n    ref: catalog/aws/storage/simple-storage-service\n  - id: db\n    ref: catalog/aws/databases/rds",
    )
  ).value;
  assert.equal(created.visibility, "shared");
  const head = await history.revision({
    actor,
    documentId: created.id,
    revisionId: created.headRevisionId,
  });
  assert.equal(head.valid, true);
  assert.deepEqual(head.diagnostics, []);

  await assert.rejects(
    create(
      "Typo in a catalog reference",
      "  - id: x\n    ref: catalog/aws/no-such-entry-dg103",
    ),
    (error) => error?.code === "invalid-content",
  );

  if (!TEMPLATE) return t.skip(NO_TEMPLATE);
  const templates = await everyItem((position) =>
    reads.scan({
      actor,
      collection: "documents",
      filters: { visibility: "shared", folderId: folderId("Templates") },
      position,
      limit: 50,
    }),
  );
  const seeded = templates.find((d) => d.title === TEMPLATE.title);
  assert.ok(seeded, "the seeded customer-landscape template");
  const original = await readFile(`${workspaceRoot}${TEMPLATE.key}`, "utf8");
  const edited = original.replace(
    "\nnodes:\n",
    "\nnodes:\n  - id: fn\n    ref: catalog/aws/storage/simple-storage-service\n",
  );
  assert.notEqual(edited, original);
  assert.ok(edited.includes(`ref: ${TEMPLATE.componentRef}`));
  const saved = (
    await content.save({
      actor,
      documentId: seeded.id,
      input: {
        expectedRevisionId: seeded.headRevisionId,
        yaml: edited,
        schemaVersion: "1",
        summary: "Add a catalog part",
      },
      ifMatch: aggregateEtag({
        tenantId: provider.tenantId,
        kind: "document",
        id: seeded.id,
        version: seeded.version,
      }),
      requestId: randomUUID(),
    })
  ).value;
  assert.equal(saved.valid, true);
  assert.deepEqual(saved.diagnostics, []);
});

const seedRoot = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-seed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
const yamlOf = (title, body = "") =>
  `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n    ref: catalog/aws/storage/simple-storage-service\n${body}`;

test("DG-104: a document created but never published is published on the next run, and its dependents follow", async (t) => {
  const { store, provider } = await localHarness(t);
  const dir = await seedRoot(t);
  await mkdir(join(dir, "components"), { recursive: true });
  await mkdir(join(dir, "examples"), { recursive: true });
  await writeFile(join(dir, "components/base.yaml"), yamlOf("Base part"));
  await writeFile(
    join(dir, "examples/user.yaml"),
    yamlOf("Uses base", "  - id: b\n    ref: ws/components/base\n"),
  );
  // A first run that died right after create: the document exists, unpublished.
  const settings = { store, tenantId: provider.tenantId, clock: Date.now };
  const session = await provider.signIn(LOCAL_OWNER.objectId);
  t.after(() => session.signOut().catch(() => {}));
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence: provider.administratorEvidence,
  });
  const content = createContentServices(settings);
  const { createFolderServices } =
    await import("../../server/managed/folder-services.mjs");
  const folders = createFolderServices({
    ...settings,
    directory: provider.principals(),
    administratorEvidence: provider.administratorEvidence,
  });
  const actor = await session.actor();
  const me = {
    type: "user",
    tenantId: provider.tenantId,
    objectId: LOCAL_OWNER.objectId,
  };
  // That run held the starter content marker and recorded its folder (the
  // seed reuses only recorded folders, never one found by name).
  const { token } = await store.transaction((tx) =>
    tx.starterContent.claim({
      tenantId: provider.tenantId,
      ownerId: actor.id,
      now: Date.now(),
      leaseMs: 60000,
    }),
  );
  const folder = (
    await folders.create({
      actor,
      input: {
        parentId: null,
        name: "Components",
        accessMode: "restricted",
        owners: [me],
        // As the seed creates it (DG-109 2b): the example published into a
        // new Examples folder needs a source audience at least as wide.
        grants: [
          { principal: me, role: "folder-owner" },
          {
            principal: {
              type: "everyone-signed-in",
              tenantId: provider.tenantId,
              objectId: provider.tenantId,
            },
            role: "reader",
          },
        ],
      },
      requestId: randomUUID(),
    })
  ).value;
  assert.equal(
    await store.transaction((tx) =>
      tx.starterContent.recordFolder({
        tenantId: provider.tenantId,
        token,
        group: "components",
        folderId: folder.id,
      }),
    ),
    true,
  );
  // It died: its lease stays, and only the same owner resumes at once.
  assert.equal(
    await store.transaction((tx) =>
      tx.starterContent.release({ tenantId: provider.tenantId, token }),
    ),
    true,
  );
  await content.create({
    actor,
    input: {
      folderId: folder.id,
      title: "Base part",
      kind: "component",
      yaml: yamlOf("Base part"),
      schemaVersion: "1",
      dependencySelections: [],
    },
    requestId: randomUUID(),
  });
  const run = () =>
    seedLocalContent({ store, provider, root: dir, logger: () => {} });
  const result = await run();
  assert.deepEqual(
    Object.fromEntries(result.items.map((i) => [i.path, i.result])),
    { "components/base.yaml": "published", "examples/user.yaml": "published" },
  );
  const docs = await everyItem((position) =>
    reads.scan({
      actor,
      collection: "documents",
      filters: { visibility: "shared", folderId: folder.id },
      position,
      limit: 50,
    }),
  );
  assert.equal(docs.length, 1);
  assert.ok(docs[0].publicationId);
  assert.ok(
    (await run()).items.every((i) => i.result === "existing"),
    "a third run changes nothing",
  );
});

test("DG-104: a completion marker stops a later run from creating anything, and is written only when nothing is left", async (t) => {
  const { store, provider } = await localHarness(t);
  const dir = await seedRoot(t);
  const statePath = join(dir, "state", "seed-complete.json");
  await mkdir(join(dir, "components"), { recursive: true });
  await writeFile(join(dir, "components/base.yaml"), yamlOf("Base part"));
  const events = [];
  const logger = (entry) => events.push(entry);
  const run = () =>
    seedLocalContent({ store, provider, root: dir, logger, statePath });
  await run();
  const marker = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(marker.version, 1);
  assert.ok(!Number.isNaN(Date.parse(marker.completedAt)));
  assert.deepEqual(marker.items, [
    { path: "components/base.yaml", result: "published" },
  ]);
  // A new file would be created by a normal run; the marker prevents it.
  await writeFile(join(dir, "components/more.yaml"), yamlOf("More"));
  events.length = 0;
  const again = await run();
  assert.deepEqual(again.items, []);
  assert.ok(
    events.some(
      (e) => e.event === "starter-seed-skipped" && e.reason === "complete",
    ),
    JSON.stringify(events),
  );
  assert.ok(!events.some((e) => e.event === "starter-seed-item"));
  // Without the marker, the next run proceeds.
  await rm(statePath);
  const third = await run();
  assert.equal(
    third.items.find((i) => i.path === "components/more.yaml")?.result,
    "published",
  );
});

test("DG-126: the start provisions the Public area before the seed, whatever the completion marker says", async (t) => {
  const { store, provider } = await localHarness(t);
  const dir = await seedRoot(t);
  // A deployment whose seed finished on an older version: the marker is complete.
  const statePath = join(dir, "state", "seed-complete.json");
  await mkdir(join(dir, "state"), { recursive: true });
  await writeFile(
    statePath,
    `${JSON.stringify({ version: 1, completedAt: new Date().toISOString(), items: [] })}\n`,
  );
  const events = [];
  const logger = (entry) => events.push(entry);
  await seedLocalContent({ store, provider, root: dir, logger, statePath });
  assert.ok(
    events.some(
      (e) => e.event === "starter-seed-skipped" && e.reason === "complete",
    ),
    JSON.stringify(events),
  );
  assert.deepEqual(
    events.filter((e) => e.event === "public-area-ready"),
    [{ event: "public-area-ready", created: true, children: 5 }],
  );
  const reads = createManagedReadServices({
    store,
    tenantId: provider.tenantId,
    clock: Date.now,
    administratorEvidence: provider.administratorEvidence,
  });
  const session = await provider.signIn(LOCAL_OWNER.objectId);
  try {
    const actor = await session.actor();
    const children = await everyItem((position) =>
      reads.public({ actor, position, limit: 50 }),
    );
    assert.deepEqual(children.map((f) => [f.name, f.slot]).sort(), [
      ["Assets", "public-assets"],
      ["Examples", "public-examples"],
      ["Products", "public-products"],
      ["Projects", "public-projects"],
      ["Templates", "public-templates"],
    ]);
  } finally {
    await session.signOut().catch(() => {});
  }
  // A second start changes nothing.
  events.length = 0;
  await seedLocalContent({ store, provider, root: dir, logger, statePath });
  assert.deepEqual(
    events.filter((e) => e.event === "public-area-ready"),
    [{ event: "public-area-ready", created: false, children: 5 }],
  );
});

test("DG-126: a stack seeded before the database marker existed has its starter folders recorded and adopted into Public", async (t) => {
  const { store, provider } = await localHarness(t);
  const dir = await seedRoot(t);
  // The owner's Docker Desktop stack of 2026-10-06: the DG-104 seed created
  // three top-level starter folders with only the owner's grant (no everyone
  // grant, no `starter_content` row), published into them and wrote its file
  // marker. Here: Components and Templates as the seed left them, Templates
  // twice (ambiguous: left alone), no Examples; a document in Components.
  const statePath = join(dir, "state", "seed-complete.json");
  await mkdir(join(dir, "state"), { recursive: true });
  await writeFile(
    statePath,
    `${JSON.stringify({ version: 1, completedAt: new Date().toISOString(), items: [] })}\n`,
  );
  const settings = { store, clock: Date.now, tenantId: provider.tenantId };
  const { createFolderServices } =
    await import("../../server/managed/folder-services.mjs");
  const folders = createFolderServices({
    ...settings,
    directory: provider.principals(),
    administratorEvidence: provider.administratorEvidence,
  });
  const content = createContentServices(settings);
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence: provider.administratorEvidence,
  });
  const me = {
    type: "user",
    tenantId: provider.tenantId,
    objectId: LOCAL_OWNER.objectId,
  };
  const rows = async (sql, values = []) =>
    store.read(async (tx) => (await tx.query(sql, values)).rows);
  const session = await provider.signIn(LOCAL_OWNER.objectId);
  let actor = await session.actor();
  const legacyRoot = async (name) =>
    (
      await folders.create({
        actor,
        input: {
          parentId: null,
          name,
          accessMode: "restricted",
          owners: [me],
          grants: [{ principal: me, role: "folder-owner" }],
        },
        requestId: randomUUID(),
      })
    ).value;
  const components = await legacyRoot("Components");
  await legacyRoot("Templates");
  await legacyRoot("Templates");
  const part = (
    await content.create({
      actor,
      input: {
        folderId: components.id,
        title: "Base part",
        kind: "component",
        yaml: yamlOf("Base part"),
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  assert.deepEqual(await rows("SELECT 1 FROM starter_content"), []);

  const events = [];
  const logger = (entry) => events.push(entry);
  await seedLocalContent({ store, provider, root: dir, logger, statePath });
  assert.deepEqual(
    events
      .filter((e) =>
        [
          "starter-marker-recorded",
          "public-area-ready",
          "starter-seed-skipped",
        ].includes(e.event),
      )
      .map((e) => e.event),
    ["starter-marker-recorded", "public-area-ready", "starter-seed-skipped"],
    JSON.stringify(events),
  );
  assert.deepEqual(
    events.find((e) => e.event === "starter-marker-recorded").groups,
    ["components"],
  );
  // The marker is complete, recorded as the owner, naming the one folder.
  const [owner] = await rows("SELECT id FROM subjects WHERE object_id=$1", [
    LOCAL_OWNER.objectId,
  ]);
  assert.deepEqual(
    await rows(
      "SELECT owner_id,state,run_token,folder_ids FROM starter_content",
    ),
    [
      {
        owner_id: owner.id,
        state: "complete",
        run_token: null,
        folder_ids: { components: components.id },
      },
    ],
  );
  // DG-298: Components is no longer adopted into Public (the section is
  // Assets; before: adopted in place as the fixed Components child). It stays
  // a top-level restricted folder, recorded in the marker, and gained the
  // everyone grant; the document stayed. Templates got a fresh fixed child;
  // the two legacy Templates stay top-level and untouched.
  const [adopted] = await rows(
    "SELECT parent_id,slot,access_mode FROM folders WHERE id=$1",
    [components.id],
  );
  assert.deepEqual(adopted, {
    parent_id: null,
    slot: null,
    access_mode: "restricted",
  });
  assert.deepEqual(
    (
      await rows(
        "SELECT principal_type,role FROM folder_grants WHERE folder_id=$1 ORDER BY principal_type",
        [components.id],
      )
    ).map((g) => [g.principal_type, g.role]),
    [
      ["everyone-signed-in", "reader"],
      ["user", "folder-owner"],
    ],
  );
  assert.deepEqual(
    await rows("SELECT folder_id FROM documents WHERE id=$1", [part.id]),
    [{ folder_id: components.id }],
  );
  assert.deepEqual(
    await rows(
      "SELECT name,slot,access_mode FROM folders WHERE name='Templates' ORDER BY slot NULLS FIRST",
    ),
    [
      { name: "Templates", slot: null, access_mode: "restricted" },
      { name: "Templates", slot: null, access_mode: "restricted" },
      { name: "Templates", slot: "public-templates", access_mode: "inherited" },
    ],
  );
  assert.deepEqual(
    (
      await rows(
        "SELECT action,details FROM audit WHERE action='admin.starter-content.record' ORDER BY created_at",
      )
    ).map((a) => a.details),
    [
      { group: "components", grant: "everyone-signed-in" },
      { folderIds: { components: components.id } },
    ],
  );
  actor = await session.actor();
  const children = await everyItem((position) =>
    reads.public({ actor, position, limit: 50 }),
  );
  const assets = children.find((f) => f.slot === "public-assets");
  assert.ok(assets, "Public has a fresh Assets child");
  assert.notEqual(assets.id, components.id);
  await session.signOut().catch(() => {});

  // A second start records nothing more and changes nothing.
  events.length = 0;
  await seedLocalContent({ store, provider, root: dir, logger, statePath });
  assert.equal(
    events.some((e) => e.event === "starter-marker-recorded"),
    false,
  );
  assert.deepEqual(
    events.filter((e) => e.event === "public-area-ready"),
    [{ event: "public-area-ready", created: false, children: 5 }],
  );
  assert.equal((await rows("SELECT 1 FROM starter_content")).length, 1);
});

test("DG-109 2b: the start seed grants everyone signed in and records the database marker as the local owner", async (t) => {
  const { store, provider } = await localHarness(t);
  const dir = await seedRoot(t);
  await mkdir(join(dir, "components"), { recursive: true });
  await writeFile(join(dir, "components/base.yaml"), yamlOf("Base part"));
  const run = () =>
    seedLocalContent({ store, provider, root: dir, logger: () => {} });
  assert.deepEqual(
    (await run()).items.map((i) => i.result),
    ["published"],
  );
  const rows = async (sql, values = []) =>
    store.read(async (tx) => (await tx.query(sql, values)).rows);
  const [owner] = await rows("SELECT id FROM subjects WHERE object_id=$1", [
    LOCAL_OWNER.objectId,
  ]);
  // DG-126: the one top-level team folder is the Public root, readable by
  // everyone signed in; the starter folders are its fixed children. DG-299:
  // the Catalog is its own area, made by the catalog conversion, which this
  // seed does not run, so Public has no Catalog child and no Catalog root
  // exists.
  const grants = await rows(
    "SELECT f.name,f.slot,g.principal_type,g.object_id,g.role FROM folders f JOIN folder_grants g ON g.folder_id=f.id WHERE f.parent_id IS NULL AND f.personal_owner_id IS NULL ORDER BY f.name,g.principal_type",
  );
  assert.deepEqual(
    grants.map((g) => [g.name, g.slot, g.principal_type, g.role]),
    [
      ["Public", "public-root", "everyone-signed-in", "reader"],
      ["Public", "public-root", "user", "folder-owner"],
    ],
  );
  assert.equal(grants[0].object_id, provider.tenantId);
  const children = await rows(
    "SELECT f.name,f.slot,f.access_mode,(SELECT count(*)::int FROM folder_grants g WHERE g.folder_id=f.id) AS grants FROM folders f JOIN folders p ON p.id=f.parent_id WHERE p.slot='public-root' ORDER BY f.name",
  );
  assert.deepEqual(
    children,
    [
      ["Assets", "public-assets"],
      ["Examples", "public-examples"],
      ["Products", "public-products"],
      ["Projects", "public-projects"],
      ["Templates", "public-templates"],
    ].map(([name, slot]) => ({
      name,
      slot,
      access_mode: "inherited",
      grants: 1,
    })),
  );
  const marker = await rows("SELECT owner_id,state FROM starter_content");
  assert.deepEqual(marker, [{ owner_id: owner.id, state: "complete" }]);
  // A later start still runs (no file marker) and changes nothing.
  assert.deepEqual(
    (await run()).items.map((i) => i.result),
    ["existing"],
  );
  assert.deepEqual(
    await rows("SELECT owner_id,state FROM starter_content"),
    marker,
  );
});

test("DG-104: a run with a skipped dependency writes no marker", async (t) => {
  const { store, provider } = await localHarness(t);
  const dir = await seedRoot(t);
  const statePath = join(dir, "seed-complete.json");
  await mkdir(join(dir, "examples"), { recursive: true });
  await writeFile(
    join(dir, "examples/orphan.yaml"),
    yamlOf("Orphan", "  - id: b\n    ref: ws/components/missing\n"),
  );
  const result = await seedLocalContent({
    store,
    provider,
    root: dir,
    logger: () => {},
    statePath,
  });
  assert.equal(result.items[0].result, "skipped-dependency");
  await assert.rejects(readFile(statePath, "utf8"), { code: "ENOENT" });
});

test("DG-109 2b review: a same-named folder of an earlier version is never adopted and keeps its grants", async (t) => {
  const { store, provider } = await localHarness(t);
  const dir = await seedRoot(t);
  await mkdir(join(dir, "components"), { recursive: true });
  await writeFile(join(dir, "components/base.yaml"), yamlOf("Base part"));
  const { createFolderServices } =
    await import("../../server/managed/folder-services.mjs");
  const session = await provider.signIn(LOCAL_OWNER.objectId);
  t.after(() => session.signOut().catch(() => {}));
  const me = {
    type: "user",
    tenantId: provider.tenantId,
    objectId: LOCAL_OWNER.objectId,
  };
  // As an earlier version seeded it: the owner's folder, no everyone grant.
  const earlier = (
    await createFolderServices({
      store,
      tenantId: provider.tenantId,
      clock: Date.now,
      directory: provider.principals(),
      administratorEvidence: provider.administratorEvidence,
    }).create({
      actor: await session.actor(),
      input: {
        parentId: null,
        name: "Components",
        accessMode: "restricted",
        owners: [me],
        grants: [{ principal: me, role: "folder-owner" }],
      },
      requestId: randomUUID(),
    })
  ).value;
  const rows = async (sql, values = []) =>
    store.read(async (tx) => (await tx.query(sql, values)).rows);
  const grantsOf = (id) =>
    rows(
      "SELECT principal_type,object_id,role FROM folder_grants WHERE folder_id=$1 ORDER BY principal_type",
      [id],
    );
  const before = await grantsOf(earlier.id);
  const result = await seedLocalContent({
    store,
    provider,
    root: dir,
    logger: () => {},
  });
  assert.equal(result.folders.Components, "created");
  assert.deepEqual(await grantsOf(earlier.id), before);
  assert.deepEqual(
    await rows("SELECT count(*)::int AS n FROM documents WHERE folder_id=$1", [
      earlier.id,
    ]),
    [{ n: 0 }],
  );
  const [marker] = await rows("SELECT folder_ids FROM starter_content");
  assert.notEqual(marker.folder_ids.components, earlier.id);
  // The run's folder is the fixed Public child (DG-126) with the owner grant
  // only; everyone signed in reads it through the Public root's grant.
  assert.deepEqual(
    await rows(
      "SELECT f.slot,p.slot AS parent_slot FROM folders f JOIN folders p ON p.id=f.parent_id WHERE f.id=$1",
      [marker.folder_ids.components],
    ),
    [{ slot: "public-assets", parent_slot: "public-root" }],
  );
  assert.deepEqual(
    (await grantsOf(marker.folder_ids.components)).map((g) => [
      g.principal_type,
      g.role,
    ]),
    [["user", "folder-owner"]],
  );
  assert.deepEqual(
    (
      await rows(
        "SELECT g.principal_type,g.role FROM folder_grants g JOIN folders f ON f.id=g.folder_id WHERE f.slot='public-root' ORDER BY g.principal_type",
      )
    ).map((g) => [g.principal_type, g.role]),
    [
      ["everyone-signed-in", "reader"],
      ["user", "folder-owner"],
    ],
  );
});
