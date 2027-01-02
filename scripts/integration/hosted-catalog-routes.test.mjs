// The hosted catalog through the composed and mounted managed server on PostgreSQL (DG-108):
// startup seeding from the release, local mode's /api/catalog/* routes over the database catalog
// for an administrator and a non-administrator, version and history, and content validation
// reading the database catalog (a diagram may reference an entry only the database knows).
// DG-129: an administrator's first Public read converts every catalog file into a published
// Catalog-area document (DG-299: the Catalog root), and an administrator's write publishes a new version of one.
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
import { sourceRevision } from "../../server/managed/repositories/hosted-catalog.mjs";
import { mergeCatalog, search } from "../../server/catalog-core.mjs";
import { createHostedCatalogServices } from "../../server/managed/catalog-services.mjs";
import { designCatalogOf } from "../../server/managed/design-catalog.mjs";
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

test("hosted catalog routes: seed, read, administrator writes, validation from the database", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_catalog_routes_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  const dir = await mkdtemp(join(tmpdir(), "atlas-catalog-routes-"));
  t.after(async () => {
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
  const state = { commits: 0, failProjections: 0 };
  // `state.failProjections` fails that many hosted catalog projections (an approval's last step).
  const bound = (target, value) =>
    typeof value === "function" ? value.bind(target) : value;
  const failing = (tx) =>
    new Proxy(tx, {
      get(target, key) {
        const value = bound(target, Reflect.get(target, key));
        if (key !== "hostedCatalog" || state.failProjections === 0)
          return value;
        return new Proxy(value, {
          get(repository, name) {
            const method = bound(repository, Reflect.get(repository, name));
            if (name !== "project") return method;
            return async (...args) => {
              if (state.failProjections > 0) {
                state.failProjections--;
                throw new Error("Injected projection failure.");
              }
              return method(...args);
            };
          },
        });
      },
    });
  const store = {
    state,
    read: (fn) => pgStore.read(fn),
    ready: () => pgStore.ready(),
    transaction: async (fn, options) => {
      const result = await pgStore.transaction(
        (tx) => fn(failing(tx)),
        options,
      );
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
      headers: who ? { Cookie: `__Host-atlas_session=${who.token}` } : {},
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
  const catalogVersion = () =>
    pgStore.read((tx) => tx.hostedCatalog.version({ tenantId }));
  const history = () =>
    pgStore.read((tx) => tx.hostedCatalog.history({ tenantId, limit: 500 }));

  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  const bob = await employee("Bob");

  // Before seeding, a signed-in person reads the release catalog and nothing can be written.
  const release = engine.RELEASE_CATALOG;
  // DG-168: the response also carries the release's Design family, the same in every scope.
  const expected = () => {
    const iconNames = new Set(
      [...engine.ICON_NAMES].filter((n) => !n.startsWith("custom/")),
    );
    return JSON.parse(
      JSON.stringify({
        ...mergeCatalog({
          index: engine.ICON_INDEX,
          iconNames,
          vendors: new Map(Object.entries(release.vendors)),
          parts: new Map(Object.entries(release.parts)),
          hierarchyText: release.hierarchy ?? null,
        }),
        design: designCatalogOf(engine),
      }),
    );
  };
  assert.equal(await catalogVersion(), null);
  const unseeded = await get(bob, "/api/catalog/all");
  assert.equal(unseeded.status, 200, unseeded.body);
  // `files` names the document behind each catalog file: none before seeding.
  assert.deepEqual(unseeded.json, { ...expected(), files: [] });
  assert.equal(
    (
      await send(gail, "PUT", "/api/catalog/entry", {
        vendor: "snowflake",
        slug: "database",
        part: true,
        fields: { description: "Edited." },
      })
    ).status,
    503,
  );

  // Startup seeding: once.
  assert.deepEqual(await composed.seedCatalog(), {
    seeded: true,
    version: "1",
  });
  assert.equal((await composed.seedCatalog()).seeded, false);
  assert.equal(await catalogVersion(), "1");

  // Anonymous 401; any signed-in person reads, with local mode's response shape.
  assert.equal((await get(null, "/api/catalog/all")).status, 401);
  const all = await get(bob, "/api/catalog/all");
  assert.equal(all.status, 200, all.body);
  assert.deepEqual(
    Object.keys(all.json).sort(),
    [
      "entries",
      "problems",
      "folders",
      "roots",
      "labels",
      "revision",
      "images",
      "files",
      "design",
    ].sort(),
  );
  assert.deepEqual(all.json, { ...expected(), files: [] });
  // The cheap probe: any session, the version only; it follows every committed change.
  assert.equal((await get(null, "/api/catalog/revision")).status, 401);
  const probe1 = await get(bob, "/api/catalog/revision");
  assert.equal(probe1.status, 200, probe1.body);
  assert.deepEqual(probe1.json, { revision: "1" });
  // A longer image file name than any stored name is a clean 404, not a server error.
  assert.equal(
    (await get(bob, `/icons/custom/a${"b".repeat(70)}.png`)).status,
    404,
  );
  const part = all.json.entries.find(
    (e) => e.vendor === "snowflake" && e.slug === "database",
  );
  assert.ok(part?.part);

  // A non-administrator cannot write anything: 403, no change, no history.
  const before = (await history()).length;
  for (const [method, path, body] of [
    [
      "PUT",
      "/api/catalog/entry",
      {
        vendor: "snowflake",
        slug: "database",
        part: true,
        fields: { description: "Nope." },
      },
    ],
    [
      "DELETE",
      "/api/catalog/entry",
      { vendor: "snowflake", slug: "database", part: true },
    ],
    [
      "POST",
      "/api/catalog/folders",
      { parent: "aws", name: "Nope", revision: all.json.revision },
    ],
    [
      "POST",
      "/api/catalog/image",
      { name: "nope", data: "data:image/png;base64,iVBORw0KGgo=" },
    ],
    [
      "PUT",
      "/api/catalog/documentation",
      {
        ref: "catalog/snowflake/database",
        documentation: "x",
        revision: "0".repeat(64),
      },
    ],
  ]) {
    const refused = await send(bob, method, path, body);
    assert.equal(refused.status, 403, `${method} ${path}: ${refused.body}`);
    assert.deepEqual(Object.keys(refused.json), ["error", "code", "requestId"]);
    assert.equal(refused.json.code, "forbidden");
  }
  assert.equal(await catalogVersion(), "1");
  assert.equal((await history()).length, before);

  // DG-129 conversion (owner decision 2026-10-11): a non-administrator's Public read converts
  // nothing; an administrator's first one turns every catalog file into one published
  // Catalog-area document with the same text, so nothing looks different.
  const unclaimed = () =>
    pgStore.read((tx) => tx.hostedCatalog.unconvertedSources({ tenantId }));
  const sourceCount = (await unclaimed()).length;
  assert.ok(sourceCount > 10, String(sourceCount));
  await get(bob, "/api/v1/public");
  assert.equal((await unclaimed()).length, sourceCount);
  // The conversion runs inside the administrator's request and stops while its write window
  // has room and once its budget has passed (DG-220: all files in one read ran past the MCP
  // call budget), so it takes several visits; every visit answers normally. Here each visit
  // converts one file. The first file's approval fails: its document stays registered but
  // unpublished, and a later visit approves that document rather than skipping the file.
  state.failProjections = 1;
  const halfConverted = new Map();
  for (let visit = 0, before = sourceCount; visit < sourceCount + 2; visit++) {
    const area = await get(gail, "/api/v1/public");
    assert.equal(area.status, 200, area.body);
    const left = await unclaimed();
    assert.ok(
      before - left.length <= 1,
      `visit ${visit} converted ${before - left.length} files`,
    );
    before = left.length;
    for (const s of left)
      if (s.holder) halfConverted.set(`${s.role}:${s.vendor}`, s.holder);
    if (!left.length) break;
  }
  assert.equal(state.failProjections, 0);
  assert.equal(halfConverted.size, 1, [...halfConverted.keys()].join());
  assert.deepEqual(await unclaimed(), []);
  assert.equal(await catalogVersion(), "1");
  assert.equal((await history()).length, before);
  const { files: convertedFiles, ...convertedView } = (
    await get(bob, "/api/catalog/all")
  ).json;
  assert.deepEqual(convertedView, expected());
  assert.equal(convertedFiles.length, sourceCount);
  const [[resumedSlot, resumedHolder]] = halfConverted;
  assert.equal(
    convertedFiles.find((f) => `${f.role}:${f.vendor}` === resumedSlot)
      ?.documentId,
    resumedHolder,
  );
  for (const file of convertedFiles) {
    assert.equal(file.origin, "public", file.title);
    assert.equal(typeof file.documentId, "string", file.title);
    assert.equal(typeof file.publicationId, "string", file.title);
  }
  const governed = await pgStore.read(
    async (tx) =>
      (
        await tx.query(
          "SELECT r.role,r.vendor,d.title,d.owner_id,d.publication_id IS NOT NULL AS published,f.slot FROM catalog_registrations r JOIN documents d ON d.id=r.document_id JOIN folders f ON f.id=d.folder_id ORDER BY r.role,r.vendor NULLS FIRST",
        )
      ).rows,
  );
  assert.equal(governed.length, sourceCount);
  for (const row of governed) {
    assert.equal(row.slot, "catalog-root", row.title);
    assert.equal(row.published, true, row.title);
    assert.equal(row.owner_id, gail.id, row.title);
  }
  assert.ok(
    governed.some(
      (r) =>
        r.role === "parts" &&
        r.vendor === "snowflake" &&
        r.title === "Parts: snowflake",
    ),
  );
  assert.ok(
    governed.some((r) => r.role === "hierarchy" && r.title === "Folder tree"),
  );
  const publications = (role, vendor) =>
    pgStore.read(
      async (tx) =>
        (
          await tx.query(
            "SELECT count(p.id)::int AS n FROM catalog_registrations r JOIN publications p ON p.document_id=r.document_id WHERE r.role=$1 AND r.vendor IS NOT DISTINCT FROM $2",
            [role, vendor],
          )
        ).rows[0].n,
    );
  assert.equal(await publications("parts", "snowflake"), 1);

  // An administrator edits an entry: visible in GET all, version bumped, history names the actor.
  const edited = await send(gail, "PUT", "/api/catalog/entry", {
    vendor: "snowflake",
    slug: "database",
    part: true,
    fields: { description: "Edited by the administrator." },
  });
  assert.equal(edited.status, 200, edited.body);
  assert.deepEqual(edited.json, {
    vendor: "snowflake",
    slug: "database",
    file: "catalog/parts/snowflake.yaml",
  });
  assert.equal(await catalogVersion(), "2");
  assert.deepEqual((await get(bob, "/api/catalog/revision")).json, {
    revision: "2",
  });
  const after = await get(bob, "/api/catalog/all");
  assert.equal(
    after.json.entries.find(
      (e) => e.vendor === "snowflake" && e.slug === "database",
    ).description,
    "Edited by the administrator.",
  );
  const [latest] = await history();
  assert.equal(latest.action, "write");
  assert.equal(latest.role, "parts");
  assert.equal(latest.vendor, "snowflake");
  assert.equal(latest.actorId, gail.id);
  assert.equal(latest.version, "2");
  // The change is a new published version of the "Parts: snowflake" document.
  assert.equal(await publications("parts", "snowflake"), 2);

  // Documentation: read, revision-checked write, a stale revision is 409.
  const ref = `catalog/${part.name}`;
  const doc0 = await get(bob, `/api/catalog/documentation?ref=${ref}`);
  assert.equal(doc0.status, 200, doc0.body);
  assert.equal(doc0.json.documentation, "");
  const written = await send(gail, "PUT", "/api/catalog/documentation", {
    ref,
    documentation: "# Gateway\n\nNotes.\n",
    revision: doc0.json.revision,
  });
  assert.equal(written.status, 200, written.body);
  assert.equal(written.json.documentation, "# Gateway\n\nNotes.\n");
  const stale = await send(gail, "PUT", "/api/catalog/documentation", {
    ref,
    documentation: "# Other\n",
    revision: doc0.json.revision,
  });
  assert.equal(stale.status, 409, stale.body);
  assert.equal(stale.json.code, "conflict");
  assert.equal(await catalogVersion(), "3");
  assert.equal(
    (await get(bob, `/api/catalog/documentation?ref=${ref}`)).json
      .documentation,
    "# Gateway\n\nNotes.\n",
  );

  // Folders: a subfolder is created and visible; the old hierarchy revision is then stale (409).
  const folderBase = (await get(bob, "/api/catalog/all")).json;
  const folder = await send(gail, "POST", "/api/catalog/folders", {
    parent: "aws",
    name: "Gateways",
    revision: folderBase.revision,
  });
  assert.equal(folder.status, 201, folder.body);
  assert.deepEqual(folder.json, { path: "aws/gateways", label: "Gateways" });
  assert.equal(await publications("hierarchy", null), 2);
  const withFolder = (await get(bob, "/api/catalog/all")).json;
  assert.equal(withFolder.folders["aws/gateways"], "Gateways");
  assert.equal(
    (
      await send(gail, "POST", "/api/catalog/folders", {
        parent: "aws",
        name: "Gateways Two",
        revision: folderBase.revision,
      })
    ).status,
    409,
  );
  assert.equal(await catalogVersion(), "4");

  // Removing an entry that does not exist is 404 with the core's message.
  const gone = await send(gail, "DELETE", "/api/catalog/entry", {
    vendor: "snowflake",
    slug: "no-such-part",
    part: true,
  });
  assert.equal(gone.status, 404, gone.body);

  // Images: stored in the database, listed in GET all, served to a session as an inert image.
  const png = `data:image/png;base64,${Buffer.from("89504e470d0a1a0a0000", "hex").toString("base64")}`;
  const image = await send(gail, "POST", "/api/catalog/image", {
    name: "logo-x",
    data: png,
  });
  assert.equal(image.status, 201, image.body);
  assert.deepEqual(image.json, {
    name: "custom/logo-x",
    path: "/icons/custom/logo-x.png",
    label: "Logo X",
  });
  assert.equal(
    (
      await send(gail, "POST", "/api/catalog/image", {
        name: "logo-x",
        data: png,
      })
    ).status,
    409,
  );
  assert.ok((await get(bob, "/api/catalog/all")).json.images["custom/logo-x"]);
  assert.equal((await get(null, "/icons/custom/logo-x.png")).status, 401);
  const served = await get(bob, "/icons/custom/logo-x.png");
  assert.equal(served.status, 200);
  assert.equal(served.headers["content-type"], "image/png");
  assert.equal(served.headers["x-content-type-options"], "nosniff");
  assert.equal(served.raw.toString("hex"), "89504e470d0a1a0a0000");
  assert.equal((await get(bob, "/icons/custom/logo-x.svg")).status, 404);
  assert.equal((await get(bob, "/icons/custom/missing.png")).status, 404);

  // Owner 2026-10-28, the explorer's "Upload icon…": a new item drawn by an uploaded picture,
  // filed in a vendor's folder. Administrators only; a taken name is 409 and stores nothing.
  const answers = {
    vendor: "aws",
    folder: "aws/gateways",
    name: "Acme Answers",
    data: png,
  };
  assert.equal(
    (await send(bob, "POST", "/api/catalog/entry", answers)).status,
    403,
  );
  const vendorBefore = await publications("vendor", "aws");
  const added = await send(gail, "POST", "/api/catalog/entry", answers);
  assert.equal(added.status, 201, added.body);
  assert.deepEqual(added.json, {
    name: "aws/gateways/acme-answers",
    folder: "aws/gateways",
    label: "Acme Answers",
    icon: "custom/aws-acme-answers",
  });
  assert.equal(await publications("vendor", "aws"), vendorBefore + 1);
  const withItem = (await get(bob, "/api/catalog/all")).json;
  const item = withItem.entries.find(
    (entry) => entry.vendor === "aws" && entry.slug === "acme-answers",
  );
  assert.equal(item?.name, "aws/gateways/acme-answers");
  assert.equal(item.label, "Acme Answers");
  assert.equal(item.icon, "custom/aws-acme-answers");
  assert.ok(withItem.images["custom/aws-acme-answers"]);
  const versionAfterItem = await catalogVersion();
  const again = await send(gail, "POST", "/api/catalog/entry", answers);
  assert.equal(again.status, 409, again.body);
  assert.equal(await catalogVersion(), versionAfterItem);
  assert.equal(
    (
      await send(gail, "POST", "/api/catalog/entry", {
        ...answers,
        folder: "acme",
      })
    ).status,
    400,
  );

  // Validation reads the database catalog: a part only the database knows is a valid reference,
  // and one it does not know is refused.
  const personal = await get(bob, "/api/v1/personal");
  assert.equal(personal.status, 200, personal.body);
  const create = (reference) =>
    send(bob, "POST", "/api/v1/documents", {
      folderId: personal.json.root.id,
      title: "Uses the database catalog",
      kind: "diagram",
      yaml: `diagram: "1"\nnodes:\n  - id: a\n    ref: ${reference}\nedges: []\n`,
      schemaVersion: "1",
      dependencySelections: [],
    });
  const unknown = await create("catalog/acme/db-only-part");
  assert.notEqual(unknown.status, 201, unknown.body);
  const partsText =
    "# Atlas parts — acme\ndb-only-part:\n  name: Database only part\n  icon: lucide/box\n  kind: service\n  curated: true\n";
  await pgStore.transaction((tx) =>
    tx.hostedCatalog.writeSource({
      tenantId,
      role: "parts",
      vendor: "acme",
      text: partsText,
      expectedRevision: sourceRevision(null),
      actorId: gail.id,
    }),
  );
  const created = await create("catalog/acme/db-only-part");
  assert.equal(created.status, 201, created.body);

  // DG-129 "Mine" scope (owner decision 2026-10-11): the Public catalog, then catalog files
  // shared with the person for slots Public leaves free, then their own Personal/Catalog files,
  // which replace the Public file. Only their own files take Mine-scope changes, saved as new
  // revisions of their document: Public, its version and its history do not change.
  const cara = await employee("Cara");
  const dan = await employee("Dan");
  const mine = async (who) => {
    const answer = await get(who, "/api/catalog/all?scope=mine");
    assert.equal(answer.status, 200, answer.body);
    return answer.json;
  };
  assert.equal((await get(bob, "/api/catalog/all?scope=other")).status, 400);
  assert.equal((await get(null, "/api/catalog/all?scope=mine")).status, 401);
  const publicView = (await get(bob, "/api/catalog/all")).json;
  const partsFile = publicView.files.find(
    (f) => f.role === "parts" && f.vendor === "snowflake",
  );
  assert.equal(partsFile.origin, "public");
  assert.equal(partsFile.title, "Parts: snowflake");
  // DG-299: Bob curates no Catalog folder and is no administrator: not editable in Public.
  assert.equal(partsFile.editable, false);
  // With nothing of their own, Mine is Public.
  assert.deepEqual(await mine(dan), publicView);
  const clone = await send(bob, "POST", "/api/v1/copies", {
    sourcePublicationId: partsFile.publicationId,
  });
  assert.equal(clone.status, 201, clone.body);
  const bobMine = await mine(bob);
  const ownFile = bobMine.files.find(
    (f) => f.role === "parts" && f.vendor === "snowflake",
  );
  assert.equal(ownFile.origin, "own");
  assert.equal(ownFile.documentId, clone.json.documentId);
  assert.equal(ownFile.publicationId, null);
  // DG-299: in the Mine view a person's own file is editable.
  assert.equal(ownFile.editable, true);
  const description = (view) =>
    view.entries.find((e) => e.vendor === "snowflake" && e.slug === "database")
      .description;
  const versionBefore = await catalogVersion(),
    historyBefore = (await history()).length;
  const ownEdit = await send(bob, "PUT", "/api/catalog/entry?scope=mine", {
    vendor: "snowflake",
    slug: "database",
    part: true,
    fields: { description: "Bob's own." },
  });
  assert.equal(ownEdit.status, 200, ownEdit.body);
  assert.equal(description(await mine(bob)), "Bob's own.");
  assert.equal(
    description((await get(bob, "/api/catalog/all")).json),
    "Edited by the administrator.",
  );
  assert.equal(description(await mine(dan)), "Edited by the administrator.");
  assert.equal(await catalogVersion(), versionBefore);
  assert.equal((await history()).length, historyBefore);
  // A file that is not the person's own is 409 in Mine scope; Public stays administrators only.
  const icon = publicView.entries.find((e) => e.vendor === "aws" && !e.part);
  const notOwn = await send(bob, "PUT", "/api/catalog/entry?scope=mine", {
    vendor: "aws",
    slug: icon.slug,
    part: false,
    fields: { description: "Nope." },
  });
  assert.equal(notOwn.status, 409, notOwn.body);
  assert.match(notOwn.json.error, /not in your Personal catalog/);
  assert.equal(
    (
      await send(bob, "PUT", "/api/catalog/entry", {
        vendor: "snowflake",
        slug: "database",
        part: true,
        fields: { description: "Nope." },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await send(bob, "POST", "/api/catalog/image?scope=mine", {
        name: "nope",
        data: png,
      })
    ).status,
    403,
  );

  // Cara shares a Personal folder holding a catalog file for a slot Public leaves free (aws has icons but no parts file): Bob
  // (contributor) sees her current text in his Mine view; so does Dan (reader), because a reader
  // of a folder in someone's Personal area reads its documents at any revision (owner decision
  // 2026-10-24, docs/managed-policy.md); Gail (no access) never sees it, and neither does Public.
  const caraPersonal = await get(cara, "/api/v1/personal");
  assert.equal(caraPersonal.status, 200, caraPersonal.body);
  const user = (who) => ({ type: "user", tenantId, objectId: who.objectId });
  const sharedFolder = await send(cara, "POST", "/api/v1/folders", {
    parentId: caraPersonal.json.root.id,
    name: "Shared catalog",
    accessMode: "restricted",
    owners: [user(cara)],
    grants: [
      { principal: user(cara), role: "folder-owner" },
      { principal: user(bob), role: "contributor" },
      { principal: user(dan), role: "reader" },
    ],
  });
  assert.equal(sharedFolder.status, 201, sharedFolder.body);
  const sharedText =
    "# Atlas parts — aws\nshared-part:\n  name: Shared part\n  icon: lucide/box\n  kind: service\n  curated: true\n";
  const sharedDoc = await send(cara, "POST", "/api/v1/documents", {
    folderId: sharedFolder.json.id,
    title: "Parts: aws",
    kind: "catalog-entry",
    yaml: sharedText,
    schemaVersion: "1",
    dependencySelections: [],
    catalogSource: {
      format: "atlas-catalog-v1",
      role: "parts",
      vendor: "aws",
    },
  });
  assert.equal(sharedDoc.status, 201, sharedDoc.body);
  const hasShared = (view) =>
    view.entries.some((e) => e.vendor === "aws" && e.slug === "shared-part") ||
    view.files.some((f) => f.role === "parts" && f.vendor === "aws");
  const sharedFile = (view) =>
    view.files.find((f) => f.role === "parts" && f.vendor === "aws");
  const expectedFile = (publicationId) => ({
    role: "parts",
    vendor: "aws",
    documentId: sharedDoc.json.id,
    publicationId,
    title: "Parts: aws",
    origin: "shared",
    // DG-299: the Mine view marks each file editable only when it is the person's own; a
    // colleague's shared file is not, whatever the grant (the write refuses it, 409).
    editable: false,
  });
  const bobWithShared = await mine(bob);
  assert.ok(
    bobWithShared.entries.some(
      (e) => e.vendor === "aws" && e.slug === "shared-part",
    ),
  );
  assert.deepEqual(sharedFile(bobWithShared), expectedFile(null));
  const danBeforePublish = await mine(dan);
  assert.ok(
    danBeforePublish.entries.some(
      (e) => e.vendor === "aws" && e.slug === "shared-part",
    ),
  );
  assert.deepEqual(sharedFile(danBeforePublish), expectedFile(null));
  assert.equal(hasShared(await mine(gail)), false);
  assert.equal(hasShared((await get(bob, "/api/catalog/all")).json), false);
  // Cara publishes it in her folder (her own review, as its folder owner): Dan's file now
  // carries that publication; it registers no catalog slot, so Public still has none of it.
  const submitted = await send(cara, "POST", "/api/v1/proposals", {
    targetDocumentId: sharedDoc.json.id,
    submittedDocumentId: sharedDoc.json.id,
    submittedRevisionId: sharedDoc.json.headRevisionId,
    expectedPublicationId: null,
    summary: "Share the aws parts.",
  });
  assert.equal(submitted.status, 201, submitted.body);
  const proposal = await get(cara, `/api/v1/proposals/${submitted.json.id}`);
  assert.equal(proposal.status, 200, proposal.body);
  const approved = await send(
    cara,
    "POST",
    `/api/v1/proposals/${submitted.json.id}/approve`,
    {
      expectedPublicationId: null,
      submittedRevisionId: sharedDoc.json.headRevisionId,
      comment: "",
    },
    { "If-Match": proposal.headers.etag, "Idempotency-Key": randomUUID() },
  );
  assert.equal(approved.status, 201, approved.body);
  const published = (await get(cara, `/api/v1/documents/${sharedDoc.json.id}`))
    .json.publicationId;
  assert.equal(typeof published, "string");
  const danWithShared = await mine(dan);
  assert.ok(
    danWithShared.entries.some(
      (e) => e.vendor === "aws" && e.slug === "shared-part",
    ),
  );
  assert.deepEqual(sharedFile(danWithShared), expectedFile(published));
  assert.equal(hasShared(await mine(gail)), false);
  assert.equal(hasShared((await get(dan, "/api/catalog/all")).json), false);
  // Cara saves a newer draft on top: Bob (contributor) and Dan (Personal-folder reader) both read
  // the draft; Dan's file still names the publication.
  const sharedNow = await get(cara, `/api/v1/documents/${sharedDoc.json.id}`);
  const draft = await send(
    cara,
    "POST",
    `/api/v1/documents/${sharedDoc.json.id}/revisions`,
    {
      expectedRevisionId: sharedNow.json.headRevisionId,
      yaml: sharedText.replace("Shared part", "Shared draft"),
      schemaVersion: "1",
      summary: "Draft.",
    },
    { "If-Match": sharedNow.headers.etag },
  );
  assert.equal(draft.status, 201, draft.body);
  const sharedLabel = (view) =>
    view.entries.find((e) => e.vendor === "aws" && e.slug === "shared-part")
      ?.label;
  assert.equal(sharedLabel(await mine(bob)), "Shared draft");
  const danAfterDraft = await mine(dan);
  assert.equal(sharedLabel(danAfterDraft), "Shared draft");
  assert.deepEqual(sharedFile(danAfterDraft), expectedFile(published));
  // A shared file is read-only in Bob's Mine scope.
  const sharedEdit = await send(bob, "PUT", "/api/catalog/entry?scope=mine", {
    vendor: "aws",
    slug: "shared-part",
    part: true,
    fields: { description: "Nope." },
  });
  assert.equal(sharedEdit.status, 409, sharedEdit.body);

  // DG-129 D1: a catalog file in a Personal tree claims no tenant-wide slot. Dan and Cara each
  // propose their own file for the same free slot (aws has icons but no parts file) into
  // the Catalog root. The first approval registers it and refreshes the Public catalog in the
  // same step; the second is refused because the slot is taken. A follow-up proposal updates the
  // Public catalog, trashing the file removes it, and restoring it brings it back.
  const holder = () =>
    pgStore.read((tx) =>
      tx.catalogs.holder({
        format: "atlas-catalog-v1",
        role: "parts",
        vendor: "aws",
      }),
    );
  assert.equal(await holder(), null);
  // DG-299: the Catalog is its own area; its root is the former section.
  const catalogArea = await get(gail, "/api/v1/catalog-area");
  assert.equal(catalogArea.status, 200, catalogArea.body);
  assert.equal(catalogArea.json.root.slot, "catalog-root");
  const publicCatalog = catalogArea.json.root.id;
  const proposedText = (label) =>
    `# Atlas parts — aws\nproposed-part:\n  name: ${label}\n  icon: lucide/box\n  kind: service\n`;
  const ownParts = async (who, label) => {
    const area = await get(who, "/api/v1/personal");
    assert.equal(area.status, 200, area.body);
    const doc = await send(who, "POST", "/api/v1/documents", {
      folderId: area.json.root.id,
      title: "Parts: aws",
      kind: "catalog-entry",
      yaml: proposedText(label),
      schemaVersion: "1",
      dependencySelections: [],
      catalogSource: {
        format: "atlas-catalog-v1",
        role: "parts",
        vendor: "aws",
      },
    });
    assert.equal(doc.status, 201, doc.body);
    return doc.json;
  };
  const danParts = await ownParts(dan, "Dan's part");
  const caraParts = await ownParts(cara, "Cara's part");
  assert.equal(await holder(), null);
  const proposeToPublic = (who, doc) =>
    send(who, "POST", "/api/v1/proposals", {
      targetFolderId: publicCatalog,
      submittedDocumentId: doc.id,
      submittedRevisionId: doc.headRevisionId,
      expectedPublicationId: null,
      summary: "Add an aws part.",
    });
  const danProposal = await proposeToPublic(dan, danParts);
  assert.equal(danProposal.status, 201, danProposal.body);
  const caraProposal = await proposeToPublic(cara, caraParts);
  assert.equal(caraProposal.status, 201, caraProposal.body);
  const approveAs = async (
    who,
    proposalId,
    submittedRevisionId,
    expectedPublicationId = null,
  ) => {
    const view = await get(who, `/api/v1/proposals/${proposalId}`);
    assert.equal(view.status, 200, view.body);
    return send(
      who,
      "POST",
      `/api/v1/proposals/${proposalId}/approve`,
      { expectedPublicationId, submittedRevisionId, comment: "" },
      { "If-Match": view.headers.etag, "Idempotency-Key": randomUUID() },
    );
  };
  const publicNow = async () => (await get(bob, "/api/catalog/all")).json;
  const partLabel = (view) =>
    view.entries.find((e) => e.vendor === "aws" && e.slug === "proposed-part")
      ?.label;
  const partsFileOf = (view) =>
    view.files.find((f) => f.role === "parts" && f.vendor === "aws");
  const versionBeforeApproval = await catalogVersion();
  const danApproved = await approveAs(
    gail,
    danProposal.json.id,
    danParts.headRevisionId,
  );
  assert.equal(danApproved.status, 201, danApproved.body);
  const publicFile = (
    await get(dan, `/api/v1/proposals/${danProposal.json.id}`)
  ).json.createdDocumentId;
  assert.equal(typeof publicFile, "string");
  assert.equal(await holder(), publicFile);
  const approvedView = await publicNow();
  assert.equal(partLabel(approvedView), "Dan's part");
  assert.deepEqual(partsFileOf(approvedView), {
    role: "parts",
    vendor: "aws",
    documentId: publicFile,
    publicationId: danApproved.json.id,
    title: "Parts: aws",
    origin: "public",
    // DG-299: Bob is neither an administrator nor the owner of the Catalog folder holding it.
    editable: false,
  });
  assert.notEqual(await catalogVersion(), versionBeforeApproval);

  // Cara's approval is refused and changes nothing; so is a new proposal for the taken slot.
  const versionAfterApproval = await catalogVersion();
  const caraRefused = await approveAs(
    gail,
    caraProposal.json.id,
    caraParts.headRevisionId,
  );
  assert.equal(caraRefused.status, 409, caraRefused.body);
  assert.match(caraRefused.json.error, /already provides this catalog file/);
  assert.equal(await holder(), publicFile);
  assert.equal(partLabel(await publicNow()), "Dan's part");
  assert.equal(await catalogVersion(), versionAfterApproval);
  const caraView = await get(cara, `/api/v1/proposals/${caraProposal.json.id}`);
  assert.equal(caraView.json.status, "submitted");
  const withdrawn = await send(
    cara,
    "POST",
    `/api/v1/proposals/${caraProposal.json.id}/decision`,
    { decision: "withdraw", comment: "Taken." },
    { "If-Match": caraView.headers.etag },
  );
  assert.equal(withdrawn.status, 200, withdrawn.body);
  const caraAgain = await proposeToPublic(cara, caraParts);
  assert.equal(caraAgain.status, 409, caraAgain.body);
  assert.match(caraAgain.json.error, /already provides this catalog file/);

  // Dan's next revision proposes to the Public file; its approval updates the Public catalog.
  const danNow = await get(dan, `/api/v1/documents/${danParts.id}`);
  assert.equal(danNow.json.publishedAs, publicFile);
  const revised = await send(
    dan,
    "POST",
    `/api/v1/documents/${danParts.id}/revisions`,
    {
      expectedRevisionId: danNow.json.headRevisionId,
      yaml: proposedText("Dan's revised part"),
      schemaVersion: "1",
      summary: "Rename.",
    },
    { "If-Match": danNow.headers.etag },
  );
  assert.equal(revised.status, 201, revised.body);
  const followUp = await send(dan, "POST", "/api/v1/proposals", {
    targetDocumentId: publicFile,
    submittedDocumentId: danParts.id,
    submittedRevisionId: revised.json.id,
    expectedPublicationId: danApproved.json.id,
    summary: "Rename.",
  });
  assert.equal(followUp.status, 201, followUp.body);
  const followApproved = await approveAs(
    gail,
    followUp.json.id,
    revised.json.id,
    danApproved.json.id,
  );
  assert.equal(followApproved.status, 201, followApproved.body);
  const updatedView = await publicNow();
  assert.equal(partLabel(updatedView), "Dan's revised part");
  assert.equal(partsFileOf(updatedView).publicationId, followApproved.json.id);

  // Trashing the Public file frees its slot and removes it from the Public catalog; restoring
  // it takes the slot back with its published version.
  const head = await get(gail, `/api/v1/documents/${publicFile}`);
  assert.equal(head.status, 200, head.body);
  const trashed = await call(port, `/api/v1/documents/${publicFile}`, {
    method: "DELETE",
    headers: {
      Cookie: `__Host-atlas_session=${gail.token}`,
      Origin: ORIGIN,
      "X-CSRF-Token": gail.csrf,
      "If-Match": head.headers.etag,
    },
  });
  assert.equal(trashed.status, 204, trashed.body);
  assert.equal(await holder(), null);
  const trashedView = await publicNow();
  assert.equal(partLabel(trashedView), undefined);
  assert.equal(partsFileOf(trashedView), undefined);
  const tombstone = await get(gail, `/api/v1/deleted-documents/${publicFile}`);
  assert.equal(tombstone.status, 200, tombstone.body);
  const restored = await send(
    gail,
    "POST",
    `/api/v1/documents/${publicFile}/restore-deleted`,
    {},
    { "If-Match": tombstone.headers.etag },
  );
  assert.equal(restored.status, 200, restored.body);
  assert.equal(await holder(), publicFile);
  const restoredView = await publicNow();
  assert.equal(partLabel(restoredView), "Dan's revised part");
  assert.equal(partsFileOf(restoredView).publicationId, followApproved.json.id);

  // The approved suggestion came from Dan's document, so the Public file's own head still holds
  // its first text. An administrator's catalog change is made from what Public shows and goes
  // through (it was 409 "The catalog changed" on every try, the hosted walk's catalog upload
  // after catalogScopeWalk); a draft saved on the file afterwards still refuses it.
  const afterSuggestion = await send(gail, "PUT", "/api/catalog/entry", {
    vendor: "aws",
    slug: "proposed-part",
    part: true,
    fields: { description: "Edited after the suggestion." },
  });
  assert.equal(afterSuggestion.status, 200, afterSuggestion.body);
  const editedView = await publicNow();
  assert.equal(
    editedView.entries.find(
      (e) => e.vendor === "aws" && e.slug === "proposed-part",
    )?.description,
    "Edited after the suggestion.",
  );
  assert.equal(partLabel(editedView), "Dan's revised part");
  const publicHead = await get(gail, `/api/v1/documents/${publicFile}`);
  assert.equal(publicHead.status, 200, publicHead.body);
  const draftOnPublic = await send(
    gail,
    "POST",
    `/api/v1/documents/${publicFile}/revisions`,
    {
      expectedRevisionId: publicHead.json.headRevisionId,
      yaml: proposedText("Gail's unpublished draft"),
      schemaVersion: "1",
      summary: "Draft.",
    },
    { "If-Match": publicHead.headers.etag },
  );
  assert.equal(draftOnPublic.status, 201, draftOnPublic.body);
  const overDraft = await send(gail, "PUT", "/api/catalog/entry", {
    vendor: "aws",
    slug: "proposed-part",
    part: true,
    fields: { description: "Over the draft." },
  });
  assert.equal(overDraft.status, 409, overDraft.body);
  assert.equal(partLabel(await publicNow()), "Dan's revised part");

  // DG-245: the merged catalog is reused until its inputs change. A second services instance
  // over the same database counts its merges; permissions still run on every read.
  const merges = [];
  const probe = createHostedCatalogServices({
    store,
    tenantId,
    administratorEvidence: createGroupAdministratorEvidence({
      tenantId,
      groupObjectId: adminGroup,
    }),
    loadEngine: () => engine,
    merge: (input) => {
      merges.push(input);
      return mergeCatalog(input);
    },
  });
  const actorOf = (who) => identity.authenticate({ sessionToken: who.token });
  const erin = await employee("Erin");
  const [bobActor, danActor, erinActor, gailActor] = await Promise.all(
    [bob, dan, erin, gail].map(actorOf),
  );
  const readMine = (actor) => probe.readAll({ actor, scope: "mine" });
  // Timing: the first read merges, the next ones reuse it (the server work of find's
  // catalog verb, catalog_search before DG-331: the read, then the search over its entries).
  const timed = async (work) => {
    const started = process.hrtime.bigint();
    await work();
    return Number(process.hrtime.bigint() - started) / 1e6;
  };
  const searchOnce = async () =>
    search((await readMine(bobActor)).entries, "database", { limit: 20 });
  const cold = await timed(searchOnce);
  const warm = [];
  for (let i = 0; i < 20; i++) warm.push(await timed(searchOnce));
  warm.sort((a, b) => a - b);
  console.log(
    `DG-245 find catalog work: cold ${cold.toFixed(1)} ms, warm median ${warm[10].toFixed(1)} ms, warm max ${warm[19].toFixed(1)} ms`,
  );
  assert.equal(merges.length, 1, "21 identical reads merge once");
  const bobView = await readMine(bobActor);
  assert.equal(description(bobView), "Bob's own.");
  const gateway = bobView.entries.find(
    (e) => e.vendor === "snowflake" && e.slug === "database",
  );
  const bobEntry = await probe.readEntry({
    actor: bobActor,
    name: gateway.name,
    scope: "mine",
  });
  assert.equal(bobEntry.description, "Bob's own.");
  assert.equal(merges.length, 1, "catalog_get reuses the same merge");
  // What the cache hands out cannot be changed by a caller.
  assert.ok(Object.isFrozen(bobView.entries) && Object.isFrozen(gateway));
  assert.throws(() => {
    gateway.description = "Changed by a caller.";
  }, TypeError);
  // Erin has no catalog file of her own and none shared with her: her view never carries Bob's
  // own entry, though his merge is cached; Gail's and every Public read share hers.
  const erinView = await readMine(erinActor);
  assert.equal(merges.length, 2);
  assert.equal(description(erinView), "Edited by the administrator.");
  assert.ok(!erinView.files.some((f) => f.origin === "own"));
  assert.deepEqual(
    erinView.files,
    (await get(erin, "/api/catalog/all")).json.files,
  );
  await readMine(gailActor);
  await probe.readAll({ actor: bobActor });
  await probe.readAll({ actor: erinActor });
  assert.equal(merges.length, 2, "the same (empty) overlay shares one merge");
  // Dan's view: his own merge when he has an own or shared file in it, never Bob's entry.
  let count = merges.length;
  const danView = await readMine(danActor);
  const danOverlay = danView.files.some((f) => f.origin !== "public");
  assert.equal(merges.length, count + (danOverlay ? 1 : 0));
  assert.equal(description(danView), "Edited by the administrator.");
  // A caller whose session does not check out is refused before any cached value is reached.
  count = merges.length;
  await assert.rejects(
    probe.readAll({ actor: { ...erinActor, sessionId: randomUUID() } }),
  );
  assert.equal(merges.length, count);
  // A new revision of Bob's own file is a new input; nobody else merges again.
  const ownAgain = await send(bob, "PUT", "/api/catalog/entry?scope=mine", {
    vendor: "snowflake",
    slug: "database",
    part: true,
    fields: { description: "Bob's second." },
  });
  assert.equal(ownAgain.status, 200, ownAgain.body);
  assert.equal(description(await readMine(bobActor)), "Bob's second.");
  assert.equal(merges.length, count + 1);
  await readMine(erinActor);
  await readMine(danActor);
  assert.equal(merges.length, count + 1);
  // A new catalog version (an administrator's Public change) is a new input for everyone.
  const publicAgain = await send(gail, "PUT", "/api/catalog/entry", {
    vendor: "snowflake",
    slug: "database",
    part: true,
    fields: { description: "Edited again." },
  });
  assert.equal(publicAgain.status, 200, publicAgain.body);
  count = merges.length;
  assert.equal(description(await readMine(erinActor)), "Edited again.");
  assert.equal(merges.length, count + 1);
  const erinInput = merges.at(-1);
  assert.equal(description(await readMine(bobActor)), "Bob's second.");
  assert.equal(merges.length, count + 2);
  // The cached, frozen merge answers exactly what a fresh merge of the same input answers.
  const {
    files: _files,
    design: _design,
    ...cachedErin
  } = await readMine(erinActor);
  assert.equal(merges.length, count + 2);
  assert.deepEqual(
    JSON.parse(JSON.stringify(cachedErin)),
    JSON.parse(JSON.stringify(mergeCatalog(erinInput))),
  );

  // A Public change whose approval fails after its revision was saved leaves that revision as
  // the file's head, unpublished. It is the administrator's own failed attempt, not someone's
  // draft: the same change sent again publishes it, and so does a different change (it was
  // 409 "The catalog changed" on every later try). A draft saved on top of it still refuses.
  const snowflakeHead = () =>
    pgStore.read(
      async (tx) =>
        (
          await tx.query(
            "SELECT d.id, d.head_revision_id AS head, p.revision_id AS published, convert_from(h.source_bytes,'UTF8') AS yaml FROM catalog_registrations r JOIN documents d ON d.id=r.document_id JOIN publications p ON p.id=d.publication_id JOIN revisions h ON h.id=d.head_revision_id WHERE r.role='parts' AND r.vendor='snowflake'",
          )
        ).rows[0],
    );
  const snowflakeDescription = async () =>
    (await get(bob, "/api/catalog/all")).json.entries.find(
      (e) => e.vendor === "snowflake" && e.slug === "database",
    ).description;
  const describe = (description) =>
    send(gail, "PUT", "/api/catalog/entry", {
      vendor: "snowflake",
      slug: "database",
      part: true,
      fields: { description },
    });
  /** `description` saved but not approved: returns the stranded head. */
  const strand = async (description) => {
    const version = await catalogVersion();
    state.failProjections = 1;
    const failed = await describe(description);
    assert.equal(state.failProjections, 0);
    assert.notEqual(failed.status, 200, failed.body);
    const head = await snowflakeHead();
    assert.notEqual(head.head, head.published, "a saved, unpublished head");
    assert.ok(head.yaml.includes(description));
    assert.equal(await catalogVersion(), version);
    return head;
  };
  const strandedPublications = await publications("parts", "snowflake");
  // The same change again.
  await strand("Published after a failed approval.");
  for (const attempt of [1, 2]) {
    const again = await describe("Published after a failed approval.");
    assert.equal(again.status, 200, `attempt ${attempt}: ${again.body}`);
  }
  assert.equal(
    await publications("parts", "snowflake"),
    strandedPublications + 1,
  );
  let recovered = await snowflakeHead();
  assert.equal(recovered.head, recovered.published);
  assert.equal(
    await snowflakeDescription(),
    "Published after a failed approval.",
  );
  // A different change.
  await strand("A change that never published.");
  const different = await describe("A different change.");
  assert.equal(different.status, 200, different.body);
  assert.equal(
    await publications("parts", "snowflake"),
    strandedPublications + 2,
  );
  recovered = await snowflakeHead();
  assert.equal(recovered.head, recovered.published);
  assert.ok(!recovered.yaml.includes("A change that never published."));
  assert.equal(await snowflakeDescription(), "A different change.");
  // A draft saved on top of a stranded head is someone's work again.
  const strandedHead = await strand("Stranded under a draft.");
  const document = await get(gail, `/api/v1/documents/${strandedHead.id}`);
  assert.equal(document.status, 200, document.body);
  const onTop = await send(
    gail,
    "POST",
    `/api/v1/documents/${strandedHead.id}/revisions`,
    {
      expectedRevisionId: strandedHead.head,
      yaml: strandedHead.yaml.replace(
        "Stranded under a draft.",
        "A draft on top.",
      ),
      schemaVersion: "1",
      summary: "Draft.",
    },
    { "If-Match": document.headers.etag },
  );
  assert.equal(onTop.status, 201, onTop.body);
  const overStranded = await describe("Over the draft.");
  assert.equal(overStranded.status, 409, overStranded.body);
  assert.equal(overStranded.json.code, "conflict");
  assert.equal(await snowflakeDescription(), "A different change.");

  // DG-593: a rename publishes nothing, so a catalog file keeps the title recorded with its
  // publication for everyone who reads it from the Public list. These cases rename documents
  // and stay at the end of the test.
  const rename = async (documentId, title) => {
    const current = await get(gail, `/api/v1/documents/${documentId}`);
    assert.equal(current.status, 200, current.body);
    const renamed = await send(
      gail,
      "PATCH",
      `/api/v1/documents/${documentId}`,
      { title },
      { "If-Match": current.headers.etag },
    );
    assert.equal(renamed.status, 200, renamed.body);
    assert.equal(renamed.json.title, title);
  };
  const fileOf = async (who, query, role, vendor) => {
    const answer = await get(who, `/api/catalog/all${query}`);
    assert.equal(answer.status, 200, answer.body);
    return answer.json.files.find(
      (f) => f.role === role && f.vendor === vendor,
    );
  };
  const snowflakeFile = await fileOf(gail, "", "parts", "snowflake");
  assert.equal(snowflakeFile.title, "Parts: snowflake");
  await rename(snowflakeFile.documentId, "Renamed, not published");
  // Erin reads the publication only, and has no catalog file of their own for the slot.
  assert.equal(
    (await get(erin, `/api/v1/documents/${snowflakeFile.documentId}`)).status,
    404,
  );
  for (const [who, query] of [
    [erin, ""],
    [erin, "?scope=mine"],
    // The administrator reads the draft and gets the recorded title all the same.
    [gail, ""],
    [gail, "?scope=mine"],
  ]) {
    const file = await fileOf(who, query, "parts", "snowflake");
    assert.equal(file.origin, "public", query);
    assert.equal(file.title, "Parts: snowflake", query);
  }

  // A shared file outside every Personal area, whose readers read publications only.
  const teamFolder = await send(gail, "POST", "/api/v1/folders", {
    parentId: null,
    name: "Team catalog",
    accessMode: "restricted",
    owners: [user(gail)],
    grants: [
      { principal: user(gail), role: "folder-owner" },
      { principal: user(dan), role: "reader" },
    ],
  });
  assert.equal(teamFolder.status, 201, teamFolder.body);
  // Public has no Azure parts file, so the slot is free for a shared one.
  const teamDoc = await send(gail, "POST", "/api/v1/documents", {
    folderId: teamFolder.json.id,
    title: "Parts: azure",
    kind: "catalog-entry",
    yaml: "# Atlas parts — azure\nteam-part:\n  name: Team part\n  icon: lucide/box\n  kind: service\n  curated: true\n",
    schemaVersion: "1",
    dependencySelections: [],
    catalogSource: {
      format: "atlas-catalog-v1",
      role: "parts",
      vendor: "azure",
    },
  });
  assert.equal(teamDoc.status, 201, teamDoc.body);
  const teamProposal = await send(gail, "POST", "/api/v1/proposals", {
    targetDocumentId: teamDoc.json.id,
    submittedDocumentId: teamDoc.json.id,
    submittedRevisionId: teamDoc.json.headRevisionId,
    expectedPublicationId: null,
    summary: "Publish the team parts.",
  });
  assert.equal(teamProposal.status, 201, teamProposal.body);
  const teamApproved = await approveAs(
    gail,
    teamProposal.json.id,
    teamDoc.json.headRevisionId,
  );
  assert.equal(teamApproved.status, 201, teamApproved.body);
  await rename(teamDoc.json.id, "Renamed, not published either");
  assert.equal(
    (await get(dan, `/api/v1/documents/${teamDoc.json.id}`)).status,
    404,
  );
  const teamFile = (title) => ({
    role: "parts",
    vendor: "azure",
    documentId: teamDoc.json.id,
    publicationId: teamApproved.json.id,
    title,
    origin: "shared",
    editable: false,
  });
  const assertTeamTitles = async (situation) => {
    assert.deepEqual(
      await fileOf(dan, "?scope=mine", "parts", "azure"),
      teamFile("Parts: azure"),
      situation,
    );
    // Whoever may read the draft gets the current title.
    assert.deepEqual(
      await fileOf(gail, "?scope=mine", "parts", "azure"),
      teamFile("Renamed, not published either"),
      situation,
    );
  };
  // Only renamed: the head is still the published revision, which Dan may read.
  await assertTeamTitles("only renamed");
  const renamedDoc = await get(gail, `/api/v1/documents/${teamDoc.json.id}`);
  assert.equal(renamedDoc.status, 200, renamedDoc.body);
  const teamDraft = await send(
    gail,
    "POST",
    `/api/v1/documents/${teamDoc.json.id}/revisions`,
    {
      expectedRevisionId: teamDoc.json.headRevisionId,
      yaml: "# Atlas parts — azure\nteam-part:\n  name: Team part, draft\n  icon: lucide/box\n  kind: service\n  curated: true\n",
      schemaVersion: "1",
      summary: "Draft.",
    },
    { "If-Match": renamedDoc.headers.etag },
  );
  assert.equal(teamDraft.status, 201, teamDraft.body);
  await assertTeamTitles("renamed, with a newer draft");
});
