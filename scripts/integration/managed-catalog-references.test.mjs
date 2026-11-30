// A diagram may reference an entry of every catalog file in Public/Catalog. The composed managed
// server on PostgreSQL seeds the release catalog, an administrator's Public read converts every
// catalog file into a published Public/Catalog document (DG-129), and an ordinary person then
// saves one diagram per catalog file in their Personal area, referencing one of its entries. The
// hosted MCP diagram_create failed with invalid-request for every catalog/connectivity/... entry
// while aws/, the organization's vendor folder and generic/ saved.
//
// DG-258: the catalog pin index (catalog_reference_edges) is emptied after those saves and
// refilled by the backfill statement of the migration that adds it, which fills it from every
// head and current publication; its deferred triggers keep it equal to a recomputation from
// the snapshots through the later saves (a dry run changes nothing). Today's services cannot
// write a database at the schema before that migration (its Public slots differ), so the
// saves run on the current schema and only the backfill is replayed.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import * as oidc from "openid-client";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { createContentQueryServices } from "../../server/managed/content-query-services.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { catalogEntryNames } from "../../server/catalog-hierarchy.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { FRESH_MIGRATION, MIGRATION_FILES } from "./migration-expectations.mjs";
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

const cursorKeys = `it:${Buffer.alloc(32, 5).toString("base64url")}`;
const apiKeyPepper = Buffer.alloc(32, 8).toString("base64url");
const long = { absoluteSessionMs: 6 * 3600000, idleSessionMs: 6 * 3600000 };

// The catalog pin index (DG-258), wherever its migration sits in the order.
const INDEX = MIGRATION_FILES.findIndex((file) =>
  file.endsWith("-catalog-reference-edges.sql"),
);
assert.ok(INDEX > 0, "the catalog pin index migration exists");
/** The index recomputed from the snapshots, independently of the table. */
const RECOMPUTED = `
SELECT d.id AS source_document_id, 'head' AS role, s.reference, d.head_revision_id AS revision_id, NULL::uuid AS publication_id
  FROM documents d JOIN revision_catalog_snapshots s ON s.revision_id = d.head_revision_id
UNION
SELECT d.id, 'publication', s.reference, NULL, d.publication_id
  FROM documents d JOIN publications p ON p.id = d.publication_id
  JOIN revision_catalog_snapshots s ON s.revision_id = p.revision_id`;
const STORED =
  "SELECT source_document_id, role, reference, revision_id, publication_id FROM catalog_reference_edges";
const rowKeys = (rows) =>
  rows
    .map((r) =>
      [
        r.source_document_id,
        r.role,
        r.reference,
        r.revision_id,
        r.publication_id,
      ].join(" "),
    )
    .sort();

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

test("a diagram saves with an entry of every Public/Catalog file", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_catalog_refs_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  // The identity harness reads `state.commits` to see that sign-in committed.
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-catalog-refs-"));
  // Clients opened later end before the database is dropped (hooks run in order).
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map((client) => client.end()));
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
  await buildManagedEngine({ outDir: dir });
  const engine = await import(
    pathToFileURL(join(dir, "content-engine.mjs")).href
  );

  const h = identityHarness({ input: long, store });
  const adminGroup = randomUUID();
  const people = new Map();
  let query;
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
      // The query services spec_validate and layout_report use exist only with /mcp on.
      apiKeyPepper,
      mcpEnabled: true,
    },
    seams: {
      store,
      directory,
      loadEngine: () => engine,
      catalogVersionCheckMs: 0,
      createContentQueryServices: (config) =>
        (query = createContentQueryServices(config)),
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
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });

  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  const bob = await employee("Bob");

  // Seed the release catalog the way a release at this schema did: the fill and the
  // corrections that existed before 058, not the later ones whose receipt columns this
  // schema does not have yet. Then let the administrator's Public reads convert every file.
  // DG-347: the pack's curated collection travels with the release, as composition.mjs passes it.
  const release = {
    ...engine.RELEASE_CATALOG,
    curation: engine.RELEASE_CURATION ?? null,
    entryUpgrade: engine.RELEASE_ENTRY_UPGRADE ?? null,
  };
  const seeded = await store.transaction(async (tx) => {
    const result = await tx.hostedCatalog.seed({ tenantId, release });
    await tx.hostedCatalog.upgradeOfficialIcons({ tenantId, release });
    await tx.hostedCatalog.upgradeOfficialCollection({ tenantId, release });
    await tx.hostedCatalog.upgradeCuratedGeneric({ tenantId, release });
    await tx.hostedCatalog.upgradeIllustrationPrimitives({ tenantId, release });
    return result;
  });
  assert.equal(seeded.seeded, true);
  const unconverted = () =>
    store.read((tx) => tx.hostedCatalog.unconvertedSources({ tenantId }));
  // A visit converts files for at most its read budget (catalog-publisher.mjs,
  // CONVERT_READ_BUDGET_MS) and always starts the first, so how many visits it takes depends
  // on the machine's speed and the pack's catalog: visit until none is left, each visit
  // converting at least one.
  for (let left = (await unconverted()).length; left > 0;) {
    const visited = await get(gail, "/api/v1/public");
    assert.equal(visited.status, 200, visited.body);
    const after = (await unconverted()).length;
    assert.ok(after < left, `a Public read converted none of ${left} files`);
    left = after;
  }
  assert.deepEqual(await unconverted(), []);

  const catalog = (await get(bob, "/api/catalog/all")).json;
  const files = catalog.files.filter((f) => f.role !== "hierarchy");
  assert.ok(
    files.some((f) => f.role === "parts" && f.vendor === "connectivity"),
    "Public/Catalog holds Parts: connectivity",
  );

  const area = await get(bob, "/api/v1/personal");
  assert.equal(area.status, 200, area.body);
  // DG-297: Personal has no fixed Diagrams folder any more; the diagram
  // goes to the Personal root (before: Personal › Diagrams).
  const diagrams = area.json.root;
  const writes = composed.dependencies.writes;
  // Directory evidence is short-lived in the harness (evidenceMaxAgeMs, 10 s): authenticate
  // again for every call. A call that outlives its evidence, as one save can on a loaded
  // machine, is refused with authentication-required and writes nothing; a client then
  // authenticates again and repeats it, and so does `asBob`. It repeats only that refusal,
  // and only when the evidence it ran with had really expired; any other answer is the
  // call's own.
  const asBob = async (run) => {
    for (let attempt = 1; ; attempt++) {
      const who = await identity.authenticate({ sessionToken: bob.token });
      try {
        return await run(who);
      } catch (error) {
        const outlived =
          error?.code === "authentication-required" &&
          who.expiresAt <= Date.now();
        if (!outlived || attempt === 3) throw error;
      }
    }
  };
  const diagram = (title, reference) =>
    `diagram: "1"\ntitle: ${JSON.stringify(title)}\nzones:\n  - id: z\n    owner: customer\n    kind: on-prem\n    title: Zone\n    children:\n      - id: n\n        ref: ${reference}\n`;
  const save = async (title, yaml, dependencySelections) =>
    (
      await asBob((actor) =>
        writes.createDocument({
          actor,
          input: {
            folderId: diagrams.id,
            title,
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections,
          },
          requestId: randomUUID(),
        }),
      )
    ).value;
  const validate = async (yaml, dependencySelections) =>
    asBob((actor) =>
      query.validate({
        actor,
        input: { yaml, schemaVersion: "1", dependencySelections },
      }),
    );
  const pin = (file) => ({
    descriptor: {
      format: "atlas-catalog-v1",
      role: file.role,
      vendor: file.role === "hierarchy" ? null : file.vendor,
    },
    source: { type: "publication", publicationId: file.publicationId },
  });

  // One diagram per catalog file, as the hosted MCP diagram_create sends it without
  // selections: the save completes the reference against the current Public/Catalog.
  const failures = [];
  const referenceOf = new Map();
  for (const file of files) {
    const entry = catalog.entries.find(
      (e) =>
        e.vendor === file.vendor &&
        Boolean(e.part) === (file.role === "parts") &&
        (!e.usableIn || e.usableIn.includes("architecture")),
    );
    if (!entry) continue;
    const reference = `catalog/${catalogEntryNames(entry)[0]}`;
    referenceOf.set(file, { entry, reference });
    try {
      const yaml = diagram(file.title, reference);
      assert.equal((await validate(yaml, [])).valid, true, reference);
      assert.equal(typeof (await save(file.title, yaml, [])).id, "string");
    } catch (error) {
      failures.push({
        file: file.title,
        reference,
        code: error?.code ?? error?.message,
        diagnostics: error?.diagnostics?.map((d) => d.message),
      });
    }
  }
  assert.deepEqual(failures, []);
  assert.ok(referenceOf.size >= files.length - 2, `${referenceOf.size} saved`);

  // The catalog pin index migration's backfill fills the emptied index from those heads:
  // exactly the recomputation, one head row per saved diagram naming its reference, nothing else.
  const index = new pg.Client({ connectionString: url.href });
  await index.connect();
  clients.push(index);
  await index.query("TRUNCATE public.catalog_reference_edges");
  assert.equal(
    (
      await index.query(
        "SELECT count(*)::int AS n FROM catalog_reference_edges",
      )
    ).rows[0].n,
    0,
  );
  const migration = await readFile(
    new URL(
      `../../server/managed/migrations/${MIGRATION_FILES[INDEX]}`,
      import.meta.url,
    ),
    "utf8",
  );
  const backfill = migration.match(
    /^INSERT INTO public\.catalog_reference_edges\([^;]*;/m,
  );
  assert.ok(backfill, "the migration backfills the index");
  await index.query(backfill[0]);
  const assertIndexExact = async (label) => {
    const stored = rowKeys((await index.query(STORED)).rows);
    assert.deepEqual(
      stored,
      rowKeys((await index.query(RECOMPUTED)).rows),
      label,
    );
    return stored;
  };
  const backfilled = (await index.query(STORED)).rows;
  await assertIndexExact("backfill");
  const savedReferences = (
    await index.query(
      "SELECT d.title, s.reference FROM documents d JOIN revision_catalog_snapshots s ON s.revision_id=d.head_revision_id WHERE d.folder_id=$1",
      [diagrams.id],
    )
  ).rows;
  assert.ok(savedReferences.length >= referenceOf.size);
  assert.equal(
    backfilled.filter((r) => r.role === "head").length,
    savedReferences.length,
  );
  assert.equal(backfilled.filter((r) => r.role === "publication").length, 0);
  for (const { reference } of referenceOf.values())
    assert.ok(
      backfilled.some((r) => r.reference === reference),
      `the index names ${reference}`,
    );

  // The reported connectivity reference, with explicit selections.
  const parts = files.find(
    (f) => f.role === "parts" && f.vendor === "connectivity",
  );
  const hierarchy = catalog.files.find((f) => f.role === "hierarchy");
  const { entry, reference } = referenceOf.get(parts);
  const yaml = diagram("Connectivity", reference);
  // Built in (sources: []) selects the current Public/Catalog files.
  assert.equal(
    typeof (
      await save("Connectivity (built in)", yaml, [
        { kind: "catalog", reference, sources: [] },
      ])
    ).id,
    "string",
  );
  // A full pin names every Public/Catalog file of the reference's context.
  const iconVendor = entry.part ? entry.icon?.split("/")[0] : undefined;
  const context = [
    hierarchy,
    ...files.filter(
      (f) => f.vendor === parts.vendor || f.vendor === iconVendor,
    ),
  ];
  assert.equal(
    typeof (
      await save("Connectivity (pinned)", yaml, [
        { kind: "catalog", reference, sources: context.map(pin) },
      ])
    ).id,
    "string",
  );
  // A pin to the parts file alone leaves out the registered folder tree: the save is
  // invalid content whose diagnostic names the reference, the source and the fix, and
  // validation answers exactly the same refusal.
  const partial = [{ kind: "catalog", reference, sources: [pin(parts)] }];
  const refused = await save("Connectivity (partial)", yaml, partial).then(
    () => assert.fail("a partial pin saved"),
    (error) => error,
  );
  assert.equal(refused.code, "invalid-content", refused.stack);
  const missing = refused.diagnostics.find(
    (d) => d.code === "catalog-source-unavailable",
  );
  assert.ok(missing, JSON.stringify(refused.diagnostics));
  assert.equal(missing.stage, "catalog");
  assert.match(missing.message, new RegExp(`^${reference}: `));
  assert.match(missing.message, /\{role: "hierarchy", vendor: null\}/);
  assert.match(missing.message, /dependencySelections/);
  assert.deepEqual(yaml.slice(...missing.range), reference);
  assert.deepEqual(await validate(yaml, partial), {
    valid: false,
    diagnostics: refused.diagnostics,
  });

  // A dry run executes the whole save, including the checks COMMIT runs, and writes nothing:
  // no document, revision, catalog snapshot, audit entry or event.
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    const counts = async () =>
      (
        await db.query(
          "SELECT (SELECT count(*) FROM documents) AS documents, (SELECT count(*) FROM revisions) AS revisions, (SELECT count(*) FROM revision_catalog_snapshots) AS snapshots, (SELECT count(*) FROM catalog_reference_edges) AS pins, (SELECT count(*) FROM audit) AS audit, (SELECT count(*) FROM event_outbox) AS events",
        )
      ).rows[0];
    const created = await asBob((actor) =>
      writes.createDocument({
        actor,
        input: {
          folderId: diagrams.id,
          title: "Connectivity (dry runs)",
          kind: "diagram",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      }),
    );
    const before = await counts();
    const dryCreate = (selections = []) =>
      asBob((who) =>
        writes.createDocument({
          actor: who,
          input: {
            folderId: diagrams.id,
            title: "Connectivity (dry run)",
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections: selections,
          },
          requestId: randomUUID(),
          dryRun: true,
        }),
      );
    assert.deepEqual(await dryCreate(), {
      dryRun: true,
      valid: true,
      diagnostics: [],
    });
    const dryRefused = await dryCreate(partial).then(
      () => assert.fail("a partial pin passed a dry run"),
      (error) => error,
    );
    assert.equal(dryRefused.code, "invalid-content");
    assert.deepEqual(dryRefused.diagnostics, refused.diagnostics);
    const edited = yaml.replace('title: "Connectivity"', "title: Edited");
    assert.notEqual(edited, yaml);
    assert.deepEqual(
      await asBob((actor) =>
        writes.saveRevision({
          actor,
          documentId: created.value.id,
          input: {
            yaml: edited,
            schemaVersion: "1",
            expectedRevisionId: created.value.headRevisionId,
            summary: "",
          },
          ifMatch: created.etag,
          requestId: randomUUID(),
          dryRun: true,
        }),
      ),
      { dryRun: true, valid: true, diagnostics: [] },
    );
    assert.deepEqual(await counts(), before);
    // The dry run's commit-time checks: a document change without its audit entry fails at
    // checkDeferredConstraints, inside the callback, not later at COMMIT.
    let reached = false;
    const deferred = await pgStore
      .transaction(async (tx) => {
        await tx.query("UPDATE documents SET version=version+1 WHERE id=$1", [
          created.value.id,
        ]);
        await tx.checkDeferredConstraints();
        reached = true;
      })
      .then(
        () => assert.fail("a document change without audit committed"),
        (error) => error,
      );
    assert.equal(deferred.code, "invalid-input", deferred.stack);
    assert.equal(deferred.stage, "callback");
    assert.equal(reached, false);
    // The same etag and head still save for real: the dry run changed nothing.
    const saved = await asBob((actor) =>
      writes.saveRevision({
        actor,
        documentId: created.value.id,
        input: {
          yaml: edited,
          schemaVersion: "1",
          expectedRevisionId: created.value.headRevisionId,
          summary: "",
        },
        ifMatch: created.etag,
        requestId: randomUUID(),
      }),
    );
    assert.equal(typeof saved.value.id, "string");
    assert.equal(
      Number((await counts()).revisions),
      Number(before.revisions) + 1,
    );
    // The triggers kept the index exact through every save after the migration; the
    // edited head moved its row to the new revision.
    await assertIndexExact("after the saves");
    const head = (
      await db.query("SELECT head_revision_id FROM documents WHERE id=$1", [
        created.value.id,
      ])
    ).rows[0].head_revision_id;
    assert.notEqual(head, created.value.headRevisionId);
    assert.deepEqual(
      (
        await index.query(
          "SELECT role, reference, revision_id FROM catalog_reference_edges WHERE source_document_id=$1",
          [created.value.id],
        )
      ).rows,
      [{ role: "head", reference, revision_id: head }],
    );
  } finally {
    await db.end();
  }

  // The database's own snapshot check accepts exactly the tile shape the catalog normalizes.
  const sql = new pg.Client({ connectionString: url.href });
  await sql.connect();
  try {
    const valid = async (catalogEntry) =>
      (
        await sql.query("SELECT valid_catalog_metadata($1::jsonb) AS valid", [
          JSON.stringify(catalogEntry),
        ])
      ).rows[0].valid;
    const entry = { name: "connectivity/sources/rdbms", label: "RDBMS" };
    for (const tile of [
      { short: "RDBMS" },
      { short: "RDBMS", caption: "Rows" },
    ])
      assert.equal(await valid({ ...entry, tile }), true, JSON.stringify(tile));
    for (const tile of [
      {},
      { caption: "Rows" },
      { short: 1 },
      { short: "RDBMS", caption: 2 },
      { short: "RDBMS", extra: "x" },
      "RDBMS",
      ["RDBMS"],
    ])
      assert.equal(
        await valid({ ...entry, tile }),
        false,
        JSON.stringify(tile),
      );
  } finally {
    await sql.end();
  }
});
