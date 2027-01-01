// DG-109 step 2b (owner decisions 2026-10-10, second round) on PostgreSQL,
// through the composed and mounted managed server: the built-in grant
// principal "everyone signed in to Atlas" and the administrator's one-click
// starter content (GET/POST /api/v1/admin/starter-content).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import {
  copyFile,
  cp,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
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
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createStarterContentServices } from "../../server/managed/starter-content-services.mjs";
import {
  backfillDesignPackages,
  designPackagesWaiting,
} from "../../server/managed/design-package-backfill.mjs";
import {
  FIRST_RELEASE_STARTERS,
  readStarterContent,
  republishStarterTemplates,
  republishSummary,
  seedStarterContent,
  seedStarterDesigns,
} from "../../server/managed/starter-seed.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { publishedTemplates } from "../../server/managed/story-templates.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { stageStarterContent } from "../build-managed.mjs";
import { firstRelease } from "../../server/managed/project-text.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import {
  moveStarterStoryDesigns,
  STORY_DESIGN_MOVE_AUDIT_ACTION,
} from "../../server/managed/design-story-move.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createProjectServices } from "../../server/managed/project-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createImageAssetServices } from "../../server/managed/image-asset-services.mjs";
import { createDatabaseByteStore } from "../../server/managed/byte-store.mjs";
import {
  createProductFromCatalog,
  finishProductFromCatalog,
  releaseIconReader,
  shippedIconReader,
} from "../../server/managed/product-from-catalog.mjs";
import { inspectProfileDescriptor } from "../../server/managed/profile-descriptor.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  catalogEntryText,
  hasCatalogEntry,
} from "../../server/managed/catalog-entry-text.mjs";
import { sourceRevision } from "../../server/managed/repositories/hosted-catalog.mjs";
import { parse as parseYaml } from "yaml";
import {
  configInput,
  groupId,
  identityHarness,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";
import {
  activePack,
  packExpectations,
  packFile,
  noPackContent,
  starterContentFile,
} from "./helpers/active-pack.mjs";
import { assertStoredWithIds } from "../tests/helpers/stored-heading-ids.mjs";
// DG-347: the shipped icons are the base sets and the organization pack's sets, which the
// managed build merges into one folder.
const SHIPPED_ICON_ROOTS = [
  fileURLToPath(new URL("../../public/icons", import.meta.url)),
  join(activePack.directory, "icons"),
];
// What this suite expects of the active pack's seeded content
// (pack/<id>/checks/fixtures/integration/managed-starter-content.json); null
// when the pack seeds none.
const EXPECT = packExpectations("managed-starter-content");
const PRODUCTS = EXPECT?.products;
const UPGRADE = EXPECT?.entryUpgrade;
const PRODUCTS_AND_UPGRADE = PRODUCTS && UPGRADE ? EXPECT : null;
// The corporate story design the active pack ships, whichever pack is active.
const versionOf = (text) => text.match(/^version: (\S+)$/m)?.[1];
const withVersion = (text, version) =>
  text.replace(/^version: \S+$/m, `version: ${version}`);
const SHIPPED = versionOf(
  await readFile(
    starterContentFile("templates/corporate.story-template.yaml"),
    "utf8",
  ),
);
// The upgrade cases replay the release after the shipped one: the tenant holds the shipped
// design (or an administrator's patch or a later minor of it, all in its major, as the theme
// of the same name is), and the next release ships NEXT.
const [MAJOR, MINOR, PATCH] = SHIPPED.split(/[.+-]/).map(Number);
const EARLIER = SHIPPED;
const EARLIER_PATCH = `${MAJOR}.${MINOR}.${PATCH + 1}`;
const EARLIER_MINOR = `${MAJOR}.${MINOR + 1}.1`;
const NEXT = `${MAJOR}.${MINOR + 2}.0`;
const nextRelease = (text) => withVersion(text, NEXT);
// The Atlas project's tags, as the release stages them (DG-263): the active pack's own
// project file (`projects/atlas/project.yaml` in its starters folder) when it ships one, else
// the base file, as scripts/build-managed.mjs (`projectFile`) chooses it.
const ATLAS_PROJECT_FILE = (() => {
  const folder = activePack.files["starters.folder"];
  const own = folder && join(folder, "projects/atlas/project.yaml");
  return own && existsSync(own)
    ? own
    : fileURLToPath(
        new URL(
          "../../src/settings/atlas-project/project.yaml",
          import.meta.url,
        ),
      );
})();
const ATLAS_PROJECT_TAGS = parseYaml(
  await readFile(ATLAS_PROJECT_FILE, "utf8"),
).tags;
// Whether the release stages a logo for the Atlas project: the pack's light slide logo
// (`decorations.logo.light`, DG-348).
const ATLAS_PROJECT_LOGO = Boolean(
  activePack.manifest.decorations?.logo?.light,
);
// A first-release example of the active pack (`starters.firstRelease`), or null when the
// pack has no hosted history before deliveries were recorded.
const FIRST_RELEASE_EXAMPLE =
  FIRST_RELEASE_STARTERS.find((key) => key.startsWith("examples/")) ?? null;

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

// The repository engine the default content services load (.managed/).
const nodeEnv = process.env.NODE_ENV;
await buildManagedEngine();
if (nodeEnv === undefined) delete process.env.NODE_ENV;
else process.env.NODE_ENV = nodeEnv;

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const apiKeyPepper = Buffer.alloc(32, 8).toString("base64url");
// Evidence lasts the production maximum (5 minutes): the one-time Public
// catch-up (review-services.mjs) stops once less than its 60 s actor margin
// is left, so the harness's 10 s evidence paused it on every read.
const long = {
  absoluteSessionMs: 6 * 3600000,
  idleSessionMs: 6 * 3600000,
  evidenceMaxAgeMs: 300000,
};
const EVERYONE = {
  type: "everyone-signed-in",
  tenantId,
  objectId: tenantId,
};
const yamlOf = (title, body = "") =>
  `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n    ref: catalog/aws/storage/simple-storage-service\n${body}`;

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
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
function expectError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.equal(response.json.code, code, response.body);
}

/**
 * One composed and mounted managed server on its own database. `seed`
 * (optional) wraps the composed run's seed: `(options, seedStarterContent)`.
 */
async function stack(t, { seed, batchItems, logs } = {}) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_starter_${randomUUID().replaceAll("-", "")}`;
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-starter-content-"));
  t.after(async () => {
    await db.end();
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
  // The starter release content: a component, a template using it, an example.
  const root = join(dir, "starter");
  for (const group of ["components", "templates", "examples"])
    await mkdir(join(root, group), { recursive: true });
  await writeFile(join(root, "components/base.yaml"), yamlOf("Base part"));
  await writeFile(
    join(root, "templates/uses-base.yaml"),
    yamlOf("Uses base", "  - id: b\n    ref: ws/components/base\n"),
  );
  await writeFile(join(root, "examples/plain.yaml"), yamlOf("Plain example"));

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
  const groupSeam = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const composed = composeManagedServices({
    services: {
      store: null,
      identity: { ...configInput, ...long },
      cursorKeys,
      apiKeyPepper,
      mcpEnabled: false,
    },
    // DG-259: the shipped catalog icons, as the release serves them.
    iconRoot: SHIPPED_ICON_ROOTS,
    seams: {
      store,
      directory,
      administratorEvidence: groupSeam,
      // The composed services with this suite's starter content.
      createStarterContentServices: (config) =>
        createStarterContentServices({
          ...config,
          root,
          ...(batchItems ? { batchItems } : {}),
          ...(logs ? { logger: (entry) => logs.push(entry) } : {}),
          ...(seed
            ? { seed: (options) => seed(options, seedStarterContent) }
            : {}),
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
  async function signIn(person) {
    const login = await identity.beginLogin({ returnPath: "/" });
    h.controls.claims = { oid: person.objectId, sub: person.objectId };
    const attempt = h.callbackFor(login);
    const result = await identity.completeLogin({
      callbackUrl: attempt.callbackUrl,
      bindingToken: attempt.bindingToken,
    });
    person.token = result.cookies[0].value;
    person.csrf = result.cookies[1].value;
    person.id = result.actor.id;
    return person;
  }
  async function employee(displayName, groupIds = [groupId]) {
    const person = { objectId: randomUUID(), displayName };
    people.set(person.objectId, { displayName, groupIds });
    return signIn(person);
  }
  const get = (who, path) =>
    call(port, path, {
      headers: who ? { Cookie: `__Host-atlas_session=${who.token}` } : {},
    });
  function send(who, method, path, { body, ifMatch } = {}) {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        ...(who ? { Cookie: `__Host-atlas_session=${who.token}` } : {}),
        Origin: ORIGIN,
        ...(who ? { "X-CSRF-Token": who.csrf } : {}),
        ...(ifMatch ? { "If-Match": ifMatch } : {}),
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
      },
      body: text,
    });
  }
  const PATH = "/api/v1/admin/starter-content";
  // Hosted Home's loop: after a 202 the next batch, until the run has ended.
  // A batch stops early under load (its time or evidence budget), so a run
  // the tests expect in one batch may take more.
  async function drive(who, first) {
    const answers = [first ?? (await send(who, "POST", PATH))];
    while (answers.at(-1).status === 202)
      answers.push(await send(who, "POST", PATH));
    return answers;
  }
  return {
    drive,
    store,
    db,
    pgStore,
    root,
    dir,
    directory,
    groupSeam,
    identity,
    get,
    send,
    employee,
    PATH,
    adminGroup,
    composed,
  };
}

test("DG-109 2b: everyone signed in reads the starter folders an administrator adds with one click", async (t) => {
  const {
    db,
    pgStore,
    root,
    directory,
    groupSeam,
    identity,
    get,
    send,
    employee,
    PATH,
    adminGroup,
    drive,
  } = await stack(t);

  const gail = await employee("Gail Admin", [groupId, adminGroup]),
    hank = await employee("Hank Admin", [groupId, adminGroup]),
    bob = await employee("Bob"),
    carol = await employee("Carol");

  // Administrators only: anonymous 401, anyone else 404 (also unsafe, with
  // a valid CSRF token); nothing is written for them.
  expectError(await get(null, PATH), 401, "authentication-required");
  expectError(await send(null, "POST", PATH), 401, "authentication-required");
  expectError(await get(bob, PATH), 404, "not-found");
  expectError(await send(bob, "POST", PATH), 404, "not-found");
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM starter_content")).rows[0]
      .n,
    0,
  );
  const absent = await get(gail, PATH);
  assert.equal(absent.status, 200, absent.body);
  validateManagedModel("StarterContent", absent.json);
  assert.deepEqual(absent.json, { state: "absent", canAdd: true });

  // The lease, deterministically: while Gail's run holds it, every other
  // request (hers included) is a conflict and creates nothing; a run that
  // stops early leaves `incomplete`, which only Gail may resume.
  const actorOf = (who) => identity.authenticate({ sessionToken: who.token });
  let unblock;
  const blocked = new Promise((resolve) => (unblock = resolve));
  const held = createStarterContentServices({
    store: pgStore,
    tenantId,
    directory,
    administratorEvidence: groupSeam,
    root,
    seed: async () => {
      await blocked;
      throw Object.assign(new Error("stopped"), {
        name: "StoreError",
        code: "unavailable",
      });
    },
  });
  const running = held.add({
    actor: await actorOf(gail),
    requestId: randomUUID(),
  });
  while ((await get(gail, PATH)).json.state !== "running")
    await new Promise((resolve) => setTimeout(resolve, 10));
  expectError(await send(hank, "POST", PATH), 409, "conflict");
  expectError(await send(gail, "POST", PATH), 409, "conflict");
  unblock();
  await assert.rejects(running, { code: "unavailable" });
  // Progress: nothing published yet of the release's three starters.
  const none = { published: 0, total: 3 };
  assert.deepEqual((await get(gail, PATH)).json, {
    state: "incomplete",
    canAdd: true,
    progress: none,
  });
  // Hank may not take over while Gail's lease lasts, and the GET says so.
  assert.deepEqual((await get(hank, PATH)).json, {
    state: "incomplete",
    canAdd: false,
    progress: none,
  });
  expectError(await send(hank, "POST", PATH), 409, "conflict");
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM folders WHERE personal_owner_id IS NULL",
      )
    ).rows[0].n,
    0,
  );

  // Both click at once (Gail resuming): one run, one set of folders. The
  // winner's batch answers 200 complete (the three starters fit one batch),
  // or 202 running when the batch stopped early; its next batches finish it.
  const [first, second] = await Promise.all([
    send(gail, "POST", PATH),
    send(hank, "POST", PATH),
  ]);
  const outcomes = [first, second].map((r) => [
    r.status,
    r.json?.state ?? r.json?.code,
  ]);
  const won = ([status, value]) =>
    (status === 200 && value === "complete") ||
    (status === 202 && value === "running");
  assert.ok(outcomes.some(won), JSON.stringify(outcomes));
  for (const outcome of outcomes)
    assert.ok(
      won(outcome) || (outcome[0] === 409 && outcome[1] === "conflict"),
      JSON.stringify(outcomes),
    );
  validateManagedModel("StarterContent", first.json);
  assert.equal(first.json.canAdd, false);
  const batches = won(outcomes[0]) ? await drive(gail, first) : [];
  assert.deepEqual(batches.at(-1)?.json, { state: "complete", canAdd: false });
  assert.deepEqual((await get(gail, PATH)).json, {
    state: "complete",
    canAdd: false,
  });
  // DG-126, DG-298: the starter folders are the fixed Public children Assets
  // (which takes the starter components directly), Examples and Templates under the one Public root the run provisioned.
  const publicRoot = (
    await db.query(
      "SELECT id,name,access_mode,parent_id FROM folders WHERE slot='public-root'",
    )
  ).rows[0];
  assert.deepEqual(
    {
      name: publicRoot.name,
      access_mode: publicRoot.access_mode,
      parent_id: publicRoot.parent_id,
    },
    { name: "Public", access_mode: "restricted", parent_id: null },
  );
  const roots = (
    await db.query(
      "SELECT id,name,slot,access_mode FROM folders WHERE parent_id=$1 AND slot IN ('public-assets','public-examples','public-templates') ORDER BY name",
      [publicRoot.id],
    )
  ).rows;
  assert.deepEqual(
    roots.map((r) => [r.name, r.slot, r.access_mode]),
    [
      ["Assets", "public-assets", "inherited"],
      ["Examples", "public-examples", "inherited"],
      ["Templates", "public-templates", "inherited"],
    ],
  );
  const marker = (await db.query("SELECT * FROM starter_content")).rows;
  assert.equal(marker.length, 1);
  assert.equal(marker[0].state, "complete");
  const owner = [gail, hank].find((p) => p.id === marker[0].owner_id);
  assert.ok(owner, "the marker names one of the two administrators");
  // Gail's unfinished run is hers: she resumes it, Hank's click is refused.
  assert.ok(won(outcomes[0]), JSON.stringify(outcomes));
  assert.deepEqual(outcomes[1], [409, "conflict"]);
  assert.equal(owner, gail);

  // The Public root: owned by that administrator, readable by everyone. Its
  // fixed children inherit it and carry only their creator's owner grant.
  const ownersOf = async (id) =>
    (
      await db.query(
        "SELECT subject_id FROM folder_owners WHERE folder_id=$1",
        [id],
      )
    ).rows.map((r) => r.subject_id);
  const grantsOf = async (id) =>
    (
      await db.query(
        "SELECT principal_type,object_id,role FROM folder_grants WHERE folder_id=$1 ORDER BY principal_type",
        [id],
      )
    ).rows;
  assert.deepEqual(await ownersOf(publicRoot.id), [owner.id]);
  const rootGrants = await grantsOf(publicRoot.id);
  assert.deepEqual(
    rootGrants.map((g) => [g.principal_type, g.role]),
    [
      ["everyone-signed-in", "reader"],
      ["user", "folder-owner"],
    ],
  );
  assert.equal(rootGrants[0].object_id, tenantId);
  for (const folder of roots) {
    assert.deepEqual(await ownersOf(folder.id), [owner.id]);
    assert.deepEqual(
      (await grantsOf(folder.id)).map((g) => [g.principal_type, g.role]),
      [["user", "folder-owner"]],
    );
  }

  // History is truthful: the administrator created, submitted and approved
  // every starter, and the two marker audit rows are theirs.
  const docs = (
    await db.query(
      "SELECT d.id,d.title,d.publication_id FROM documents d JOIN folders f ON f.id=d.folder_id WHERE f.id = ANY($1::uuid[]) ORDER BY d.title",
      [roots.map((r) => r.id)],
    )
  ).rows;
  assert.deepEqual(
    docs.map((d) => d.title),
    ["Base part", "Plain example", "Uses base"],
  );
  assert.ok(docs.every((d) => d.publication_id !== null));
  const actors = (
    await db.query(
      "SELECT DISTINCT r.actor_id FROM revisions r WHERE r.document_id = ANY($1::uuid[])",
      [docs.map((d) => d.id)],
    )
  ).rows.map((r) => r.actor_id);
  assert.deepEqual(actors, [owner.id]);
  const reviews = (
    await db.query(
      "SELECT p.author_id,p.status,a.approver_id FROM proposals p JOIN review_approval_receipts a ON a.proposal_id=p.id WHERE p.target_document_id = ANY($1::uuid[])",
      [docs.map((d) => d.id)],
    )
  ).rows;
  assert.equal(reviews.length, 3);
  for (const review of reviews) {
    assert.equal(review.author_id, owner.id);
    assert.equal(review.approver_id, owner.id);
    assert.equal(review.status, "approved");
  }
  const markerAudit = (
    await db.query(
      "SELECT actor_id,action FROM audit WHERE action LIKE 'admin.starter-content.%' ORDER BY created_at",
    )
  ).rows;
  // The stopped run's start, one start per batch of the resumed run, one completion.
  assert.deepEqual(markerAudit, [
    ...Array.from({ length: 1 + batches.length }, () => ({
      actor_id: owner.id,
      action: "admin.starter-content.start",
    })),
    { actor_id: owner.id, action: "admin.starter-content.complete" },
  ]);

  // Idempotent: another click by anyone changes nothing.
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM audit) AS audit",
      )
    ).rows[0];
  const before = await counts();
  for (const who of [gail, hank]) {
    const again = await send(who, "POST", PATH);
    assert.equal(again.status, 200, again.body);
    assert.deepEqual(again.json, { state: "complete", canAdd: false });
  }
  assert.deepEqual(await counts(), before);
  assert.deepEqual((await get(hank, PATH)).json, {
    state: "complete",
    canAdd: false,
  });
  expectError(await get(bob, PATH), 404, "not-found");

  // The marker is permanent in the database too.
  await assert.rejects(db.query("DELETE FROM starter_content"), {
    code: "23514",
  });
  await assert.rejects(
    db.query("UPDATE starter_content SET state='running',completed_at=NULL"),
    { code: "23514" },
  );

  // A signed-in person with no grant of their own reads the folders and the
  // published starters; an anonymous request reads nothing.
  const templates = roots.find((r) => r.name === "Templates");
  // DG-126: the Public area is not "shared with" anyone; it is read through
  // GET /api/v1/public, with its fixed children named by slot.
  const shared = await get(bob, "/api/v1/shared");
  assert.equal(shared.status, 200, shared.body);
  assert.deepEqual(shared.json.items, []);
  const area = await get(bob, "/api/v1/public");
  assert.equal(area.status, 200, area.body);
  assert.deepEqual(
    {
      id: area.json.root.id,
      name: area.json.root.name,
      slot: area.json.root.slot,
    },
    { id: publicRoot.id, name: "Public", slot: "public-root" },
  );
  assert.deepEqual(
    area.json.children.items.map((f) => [f.name, f.slot]).sort(),
    [
      ["Assets", "public-assets"],
      ["Examples", "public-examples"],
      ["Products", "public-products"],
      ["Projects", "public-projects"],
      ["Templates", "public-templates"],
    ],
  );
  const folder = await get(bob, `/api/v1/folders/${templates.id}`);
  assert.equal(folder.status, 200, folder.body);
  const usesBase = docs.find((d) => d.title === "Uses base");
  const published = await get(
    bob,
    `/api/v1/documents/${usesBase.id}/published`,
  );
  assert.equal(published.status, 200, published.body);
  expectError(
    await get(null, `/api/v1/folders/${templates.id}`),
    401,
    "authentication-required",
  );
  expectError(
    await get(null, `/api/v1/documents/${usesBase.id}/published`),
    401,
    "authentication-required",
  );
  // A forged actor without a session is not "signed in" for the services.
  const reads = createManagedReadServices({ store: pgStore, tenantId });
  await assert.rejects(
    reads.folder({
      actor: { id: bob.id, tenantId, objectId: bob.objectId },
      folderId: templates.id,
    }),
  );

  // The grant listing of the Public root shows the built-in entry; it is
  // reader only (the fixed children inherit it).
  const grants = await get(owner, `/api/v1/folders/${publicRoot.id}/grants`);
  assert.equal(grants.status, 200, grants.body);
  const everyone = grants.json.items.find(
    (g) => g.principal.type === "everyone-signed-in",
  );
  assert.deepEqual(
    { ...everyone.principal, role: everyone.role },
    {
      ...EVERYONE,
      displayName: "Everyone signed in to Atlas",
      subjectId: null,
      role: "reader",
    },
  );
  // The folder access read names it by the same const display (security
  // review item 4: it used to carry the tenant id as its display name).
  const access = await reads.folderAccess({
    actor: await identity.authenticate({ sessionToken: owner.token }),
    folderId: templates.id,
  });
  const everyoneAccess = access.effectiveGrants.find(
    (g) => g.principal.type === "everyone-signed-in",
  );
  assert.equal(
    everyoneAccess.principal.displayName,
    "Everyone signed in to Atlas",
  );
  validateManagedModel("PrincipalDisplay", everyoneAccess.principal);
  await assert.rejects(
    db.query(
      "INSERT INTO folder_grants(id,folder_id,tenant_id,principal_type,object_id,role) VALUES($1,$2,$3,'everyone-signed-in',$3,'contributor')",
      [randomUUID(), roots[0].id, tenantId],
    ),
    { code: "23514" },
  );
  await assert.rejects(
    db.query(
      "INSERT INTO folder_grants(id,folder_id,tenant_id,principal_type,object_id,role) VALUES($1,$2,$3,'everyone-signed-in',$4,'reader')",
      [randomUUID(), roots[1].id, tenantId, randomUUID()],
    ),
    { code: "23514" },
  );

  // Inside Public every folder inherits (DG-126: one access boundary, the
  // root), except a hidden Public folder whose grants name people only
  // (owner request 2026-11-06, docs/managed-policy.md "Hidden Public
  // folder"): that one is created and stays out of everyone else's sight.
  // A restricted subfolder that also grants everyone signed in is refused
  // like any policy refusal (404); an inheriting one is created and read by
  // everyone signed in.
  const me = { type: "user", tenantId, objectId: owner.objectId };
  const hidden = await send(owner, "POST", "/api/v1/folders", {
    body: {
      parentId: templates.id,
      name: "Hidden",
      accessMode: "restricted",
      owners: [me],
      grants: [{ principal: me, role: "folder-owner" }],
    },
  });
  assert.equal(hidden.status, 201, hidden.body);
  expectError(
    await get(carol, `/api/v1/folders/${hidden.json.id}`),
    404,
    "not-found",
  );
  expectError(
    await send(owner, "POST", "/api/v1/folders", {
      body: {
        parentId: templates.id,
        name: "Restricted",
        accessMode: "restricted",
        owners: [me],
        grants: [
          { principal: me, role: "folder-owner" },
          { principal: EVERYONE, role: "reader" },
        ],
      },
    }),
    404,
    "not-found",
  );
  const inherited = await send(owner, "POST", "/api/v1/folders", {
    body: {
      parentId: templates.id,
      name: "Inherited",
      accessMode: "inherited",
      owners: [me],
      grants: [{ principal: me, role: "folder-owner" }],
    },
  });
  assert.equal(inherited.status, 201, inherited.body);
  assert.equal(
    (await get(carol, `/api/v1/folders/${inherited.json.id}`)).status,
    200,
  );
  // Any role above reader for everyone signed in is refused (400), and no
  // grant replacement fences a part of Public off (404).
  const child = await get(owner, `/api/v1/folders/${inherited.json.id}`);
  const refused = await send(
    owner,
    "PUT",
    `/api/v1/folders/${inherited.json.id}/grants`,
    {
      ifMatch: child.headers.etag,
      body: {
        accessMode: "inherited",
        owners: [me],
        grants: [
          { principal: me, role: "folder-owner" },
          { principal: EVERYONE, role: "contributor" },
        ],
      },
    },
  );
  assert.equal(refused.status, 400, refused.body);
  expectError(
    await send(owner, "PUT", `/api/v1/folders/${inherited.json.id}/grants`, {
      ifMatch: child.headers.etag,
      body: {
        accessMode: "restricted",
        owners: [me],
        grants: [
          { principal: me, role: "folder-owner" },
          { principal: EVERYONE, role: "reader" },
        ],
      },
    }),
    404,
    "not-found",
  );
  // Carol reads Public but changes nothing there: only administrators do.
  const carolMe = { type: "user", tenantId, objectId: carol.objectId };
  expectError(
    await send(carol, "POST", "/api/v1/folders", {
      body: {
        parentId: inherited.json.id,
        name: "Mine",
        accessMode: "inherited",
        owners: [carolMe],
        grants: [{ principal: carolMe, role: "folder-owner" }],
      },
    }),
    404,
    "not-found",
  );

  // Revocation still applies: a suspended colleague reads nothing.
  const profile = await get(owner, `/api/v1/admin/users/${bob.id}`);
  assert.equal(profile.status, 200, profile.body);
  const suspended = await send(
    owner,
    "POST",
    `/api/v1/admin/users/${bob.id}/suspension`,
    { ifMatch: profile.headers.etag, body: { reason: "Left the team." } },
  );
  assert.equal(suspended.status, 200, suspended.body);
  expectError(
    await get(bob, `/api/v1/folders/${templates.id}`),
    401,
    "authentication-required",
  );
  // Carol, still signed in, keeps reading.
  assert.equal(
    (await get(carol, `/api/v1/folders/${templates.id}`)).status,
    200,
  );
});

test("DG-109 2b: a run is bound to its token, reuses only its recorded folders, and another administrator takes it over once its lease has ended", async (t) => {
  const s = await stack(t);
  const { db, pgStore, dir, directory, groupSeam, identity, get, send, PATH } =
    s;
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    hank = await s.employee("Hank Admin", [groupId, s.adminGroup]);
  const actorOf = (who) => identity.authenticate({ sessionToken: who.token });
  const expire = () =>
    db.query(
      "UPDATE starter_content SET lease_expires_at=clock_timestamp()-interval '1 second'",
    );
  // Only the components exist in Gail's (partial) release content.
  const partial = join(dir, "partial");
  await mkdir(join(partial, "components"), { recursive: true });
  await writeFile(join(partial, "components/base.yaml"), yamlOf("Base part"));
  const services = (seed) =>
    createStarterContentServices({
      store: pgStore,
      tenantId,
      directory,
      administratorEvidence: groupSeam,
      root: partial,
      seed,
    });

  // Item 1: Gail's own top-level "Examples" without the everyone grant is
  // never adopted by name, so no starter ever lands in it.
  const me = { type: "user", tenantId, objectId: gail.objectId };
  const own = await send(gail, "POST", "/api/v1/folders", {
    body: {
      parentId: null,
      name: "Examples",
      accessMode: "restricted",
      owners: [me],
      grants: [{ principal: me, role: "folder-owner" }],
    },
  });
  assert.equal(own.status, 201, own.body);

  // Item 2: Hank's run outlives its lease; Gail takes over; Hank's run can
  // then record and renew nothing (its token no longer holds the marker).
  let unblock;
  const blocked = new Promise((resolve) => (unblock = resolve));
  const stale = services(async ({ run }) => {
    await blocked;
    assert.equal(await run.recordFolder("examples", randomUUID()), false);
    await run.heartbeat();
  }).add({ actor: await actorOf(hank), requestId: randomUUID() });
  while ((await get(gail, PATH)).json.state !== "running")
    await new Promise((resolve) => setTimeout(resolve, 10));
  // The composed server's release carries three starters.
  const progress = (published) => ({ published, total: 3 });
  assert.deepEqual((await get(gail, PATH)).json, {
    state: "running",
    canAdd: false,
    progress: progress(0),
  });
  expectError(await send(gail, "POST", PATH), 409, "conflict");
  await expire();
  assert.deepEqual((await get(gail, PATH)).json, {
    state: "incomplete",
    canAdd: true,
    progress: progress(0),
  });
  // Gail's run creates the folders and the component, then stops early.
  const partialRun = await services((options) =>
    seedStarterContent({ ...options, completion: null }),
  ).add({ actor: await actorOf(gail), requestId: randomUUID() });
  // Its own release carries only the component, now published.
  assert.deepEqual(partialRun, {
    state: "incomplete",
    canAdd: true,
    progress: { published: 1, total: 1 },
  });
  unblock();
  await assert.rejects(stale, { code: "conflict" });
  const afterGail = (await db.query("SELECT * FROM starter_content")).rows[0];
  assert.equal(afterGail.owner_id, gail.id);
  assert.equal(afterGail.state, "running");
  assert.equal(afterGail.run_token, null);
  assert.deepEqual(Object.keys(afterGail.folder_ids).sort(), [
    "components",
    "examples",
    "templates",
  ]);
  const runFolders = Object.values(afterGail.folder_ids).sort();
  assert.ok(!runFolders.includes(own.json.id));

  // Item 3 and the takeover rule: while Gail's lease lasts only she may
  // finish; Hank's GET says so and his click is refused, writing nothing.
  assert.deepEqual((await get(hank, PATH)).json, {
    state: "incomplete",
    canAdd: false,
    progress: progress(1),
  });
  const audits = async () =>
    (await db.query("SELECT count(*)::int AS n FROM audit")).rows[0].n;
  const before = await audits();
  expectError(await send(hank, "POST", PATH), 409, "conflict");
  assert.equal(await audits(), before);
  // Once it has ended, Hank takes over and finishes with the full content.
  await expire();
  assert.deepEqual((await get(hank, PATH)).json, {
    state: "incomplete",
    canAdd: true,
    progress: progress(1),
  });
  const finished = (await s.drive(hank)).at(-1);
  assert.equal(finished.status, 200, finished.body);
  assert.deepEqual(finished.json, { state: "complete", canAdd: false });
  assert.deepEqual((await get(hank, PATH)).json, {
    state: "complete",
    canAdd: false,
  });

  // The run's folders are the fixed Public children (DG-126). No hand-over
  // grant is needed there (administrators act in Public through their
  // evidence), so they keep Gail as their one owner; no folder was created
  // twice, and Gail's own "Examples" is untouched and empty.
  const publicRoot = (
    await db.query("SELECT id FROM folders WHERE slot='public-root'")
  ).rows[0];
  const roots = (
    await db.query(
      "SELECT id,name FROM folders WHERE parent_id IS NULL AND personal_owner_id IS NULL ORDER BY name,id",
    )
  ).rows;
  assert.deepEqual(
    roots.map((r) => r.id).sort(),
    [publicRoot.id, own.json.id].sort(),
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT id FROM folders WHERE parent_id=$1 AND slot IN ('public-assets','public-examples','public-templates') ORDER BY id",
        [publicRoot.id],
      )
    ).rows.map((r) => r.id),
    runFolders,
  );
  for (const id of runFolders) {
    const owners = (
      await db.query(
        "SELECT subject_id FROM folder_owners WHERE folder_id=$1 ORDER BY subject_id",
        [id],
      )
    ).rows.map((r) => r.subject_id);
    assert.deepEqual(owners, [gail.id]);
    const grants = (
      await db.query(
        "SELECT principal_type,role FROM folder_grants WHERE folder_id=$1 ORDER BY principal_type,role",
        [id],
      )
    ).rows.map((g) => [g.principal_type, g.role]);
    assert.deepEqual(grants, [["user", "folder-owner"]]);
  }
  assert.deepEqual(
    (
      await db.query(
        "SELECT subject_id FROM folder_owners WHERE folder_id=$1",
        [own.json.id],
      )
    ).rows.map((r) => r.subject_id),
    [gail.id],
  );
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM documents WHERE folder_id=$1",
        [own.json.id],
      )
    ).rows[0].n,
    0,
  );

  // History names each actual actor: Gail wrote and approved the component
  // she published; Hank everything after his takeover.
  const docs = (
    await db.query(
      "SELECT id,title FROM documents WHERE folder_id = ANY($1::uuid[]) ORDER BY title",
      [runFolders],
    )
  ).rows;
  assert.deepEqual(
    docs.map((d) => d.title),
    ["Base part", "Plain example", "Uses base"],
  );
  for (const doc of docs) {
    const who = doc.title === "Base part" ? gail.id : hank.id;
    const revisions = (
      await db.query(
        "SELECT DISTINCT actor_id FROM revisions WHERE document_id=$1",
        [doc.id],
      )
    ).rows.map((r) => r.actor_id);
    assert.deepEqual(revisions, [who], doc.title);
    const review = (
      await db.query(
        "SELECT p.author_id,a.approver_id FROM proposals p JOIN review_approval_receipts a ON a.proposal_id=p.id WHERE p.target_document_id=$1",
        [doc.id],
      )
    ).rows;
    assert.deepEqual(review, [{ author_id: who, approver_id: who }], doc.title);
  }
  const markerAudit = (
    await db.query(
      "SELECT actor_id,action,details FROM audit WHERE action LIKE 'admin.starter-content.%' AND resource_id=$1 ORDER BY created_at",
      [tenantId],
    )
  ).rows;
  assert.deepEqual(
    markerAudit.map((a) => [a.actor_id, a.action]),
    [
      [hank.id, "admin.starter-content.start"],
      [gail.id, "admin.starter-content.takeover"],
      [hank.id, "admin.starter-content.takeover"],
      [hank.id, "admin.starter-content.complete"],
    ],
  );
  assert.equal(markerAudit[1].details.previousOwnerId, hank.id);
  assert.deepEqual(markerAudit[1].details.folderIds, []);
  assert.equal(markerAudit[2].details.previousOwnerId, gail.id);
  // Nothing is handed over (DG-126): the run's folders are fixed Public
  // children, where Hank acts through his administrator evidence, so the
  // takeover records no folder ids and no folder carries a takeover audit.
  assert.deepEqual(markerAudit[2].details.folderIds, []);
  const handed = (
    await db.query(
      "SELECT actor_id,resource_id FROM audit WHERE action='admin.starter-content.takeover' AND resource_id<>$1 ORDER BY resource_id",
      [tenantId],
    )
  ).rows;
  assert.deepEqual(handed, []);
  const marker = (await db.query("SELECT * FROM starter_content")).rows[0];
  assert.equal(marker.owner_id, hank.id);
  assert.equal(marker.state, "complete");
  assert.equal(marker.run_token, null);
  assert.deepEqual(marker.folder_ids, afterGail.folder_ids);
  // Complete is permanent: no owner, token or folder change.
  await assert.rejects(
    db.query("UPDATE starter_content SET owner_id=$1", [gail.id]),
    { code: "23514" },
  );
  await assert.rejects(
    db.query(
      "UPDATE starter_content SET folder_ids='{}'::jsonb, run_token=NULL",
    ),
    { code: "23514" },
  );
});

// A run's heartbeats: one per starter folder (3), then one per starter it writes.
const gated = (gates) => (options, seed) => {
  let beats = 0;
  return seed({
    ...options,
    run: {
      ...options.run,
      heartbeat: async () => {
        await gates.get(++beats);
        return options.run.heartbeat();
      },
    },
  });
};
const until = async (read, done) => {
  for (let tries = 0; tries < 500; tries++) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("timed out");
};

test("DG-109 2b: Add starter content publishes one batch per request, and the browser's next request continues the run until it is complete", async (t) => {
  // One starter per batch: the release's three starters take three requests.
  // The first batch waits at its first step, so the test sees it running.
  let openFirst;
  const firstStep = new Promise((resolve) => (openFirst = resolve));
  let runs = 0;
  const s = await stack(t, {
    batchItems: 1,
    seed: (options, seed) =>
      ++runs === 1
        ? gated(new Map([[1, firstStep]]))(options, seed)
        : seed(options),
  });
  const { db, get, send, PATH } = s;
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    bob = await s.employee("Bob");
  const progress = (published) => ({ published, total: 3 });

  // While a batch holds the run: running for the GET, 409 for a second
  // request (hers too), 404 for anyone else.
  const first = send(gail, "POST", PATH);
  const held = await until(
    async () => (await get(gail, PATH)).json,
    (v) => v.state === "running",
  );
  assert.deepEqual(held, {
    state: "running",
    canAdd: false,
    progress: progress(0),
  });
  expectError(await get(bob, PATH), 404, "not-found");
  expectError(await send(bob, "POST", PATH), 404, "not-found");
  expectError(await send(gail, "POST", PATH), 409, "conflict");
  openFirst();
  const one = await first;
  assert.equal(one.status, 202, one.body);
  assert.equal(one.headers["cache-control"], "no-store");
  validateManagedModel("StarterContent", one.json);
  assert.deepEqual(one.json, {
    state: "running",
    canAdd: false,
    progress: progress(1),
  });

  // Between batches nothing runs on the server: the run is released and
  // stays as it is; only Gail may continue it while its lease lasts.
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM audit) AS audit,(SELECT run_token FROM starter_content) AS token",
      )
    ).rows[0];
  const between = await snapshot();
  assert.equal(between.token, null);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(await snapshot(), between);
  assert.deepEqual((await get(gail, PATH)).json, {
    state: "incomplete",
    canAdd: true,
    progress: progress(1),
  });

  // The browser sends the next batches: one starter each, then complete.
  const two = await send(gail, "POST", PATH);
  assert.equal(two.status, 202, two.body);
  assert.deepEqual(two.json, {
    state: "running",
    canAdd: false,
    progress: progress(2),
  });
  const three = await send(gail, "POST", PATH);
  assert.equal(three.status, 200, three.body);
  assert.deepEqual(three.json, { state: "complete", canAdd: false });
  assert.deepEqual((await get(gail, PATH)).json, {
    state: "complete",
    canAdd: false,
  });
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM documents WHERE publication_id IS NOT NULL",
      )
    ).rows[0].n,
    3,
  );
  // Every batch is its own audited request; one completion.
  assert.deepEqual(
    (
      await db.query(
        "SELECT actor_id,action FROM audit WHERE action LIKE 'admin.starter-content.%' ORDER BY created_at",
      )
    ).rows,
    [
      { actor_id: gail.id, action: "admin.starter-content.start" },
      { actor_id: gail.id, action: "admin.starter-content.start" },
      { actor_id: gail.id, action: "admin.starter-content.start" },
      { actor_id: gail.id, action: "admin.starter-content.complete" },
    ],
  );
  // Idempotent once complete: 200, nothing started.
  const again = await send(gail, "POST", PATH);
  assert.equal(again.status, 200, again.body);
  assert.deepEqual(again.json, { state: "complete", canAdd: false });
});

test("DG-109 2b: a run whose browser went away is incomplete; another administrator takes it over once its lease has ended, and a batch whose lease passed changes nothing", async (t) => {
  // Gail's first batch publishes the component, then her browser goes away.
  // Her second batch stops before its starter and never continues (its
  // server is gone); `revive` lets the test end it afterwards.
  let revive, reached;
  const stopped = new Promise((resolve) => (revive = resolve));
  const atStop = new Promise((resolve) => (reached = resolve));
  // Heartbeats: three folders, then the template (the component exists).
  const stopAtTemplate = {
    get: (beat) => (beat === 4 ? (reached(), stopped) : undefined),
  };
  let runs = 0;
  const s = await stack(t, {
    batchItems: 1,
    seed: (options, seed) =>
      ++runs === 2 ? gated(stopAtTemplate)(options, seed) : seed(options),
  });
  const { db, get, send, PATH } = s;
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    hank = await s.employee("Hank Admin", [groupId, s.adminGroup]);
  const progress = (published) => ({ published, total: 3 });

  const first = await send(gail, "POST", PATH);
  assert.equal(first.status, 202, first.body);
  assert.deepEqual(first.json.progress, progress(1));
  // No further request came: incomplete, Gail's to resume, not Hank's yet.
  assert.deepEqual((await get(gail, PATH)).json, {
    state: "incomplete",
    canAdd: true,
    progress: progress(1),
  });
  assert.deepEqual((await get(hank, PATH)).json, {
    state: "incomplete",
    canAdd: false,
    progress: progress(1),
  });
  expectError(await send(hank, "POST", PATH), 409, "conflict");

  // Gail returns; her batch holds the run when its server stops.
  const lost = send(gail, "POST", PATH);
  await atStop;
  assert.equal((await get(hank, PATH)).json.state, "running");
  expectError(await send(hank, "POST", PATH), 409, "conflict");
  expectError(await send(gail, "POST", PATH), 409, "conflict");
  // The lease ends (as a stopped server's does): incomplete, open to both.
  await db.query(
    "UPDATE starter_content SET lease_expires_at=clock_timestamp()-interval '1 second'",
  );
  assert.deepEqual((await get(hank, PATH)).json, {
    state: "incomplete",
    canAdd: true,
    progress: progress(1),
  });
  const taken = await send(hank, "POST", PATH);
  assert.equal(taken.status, 202, taken.body);
  assert.deepEqual(taken.json, {
    state: "running",
    canAdd: false,
    progress: progress(2),
  });
  const done = await send(hank, "POST", PATH);
  assert.equal(done.status, 200, done.body);
  assert.deepEqual(done.json, { state: "complete", canAdd: false });

  // The stopped batch comes back: its token no longer holds the marker, so
  // it changes nothing and its request ends in 409.
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM audit) AS audit",
      )
    ).rows[0];
  const before = await counts();
  revive();
  const stale = await lost;
  assert.ok(
    (stale.status === 409 && stale.json?.code === "conflict") ||
      (stale.status === 401 && stale.json?.code === "authentication-required"),
    stale.body,
  );
  assert.deepEqual(await counts(), before);
  // History: Gail published the component, Hank the rest after his takeover.
  const docs = (
    await db.query(
      "SELECT title,owner_id,publication_id FROM documents ORDER BY title",
    )
  ).rows;
  assert.deepEqual(
    docs.map((d) => [d.title, d.owner_id, d.publication_id !== null]),
    [
      ["Base part", gail.id, true],
      ["Plain example", hank.id, true],
      ["Uses base", hank.id, true],
    ],
  );
  const audit = (
    await db.query(
      "SELECT actor_id,action,details FROM audit WHERE action LIKE 'admin.starter-content.%' AND resource_id=$1 ORDER BY created_at",
      [tenantId],
    )
  ).rows;
  assert.deepEqual(
    audit.map((a) => [a.actor_id, a.action]),
    [
      [gail.id, "admin.starter-content.start"],
      [gail.id, "admin.starter-content.start"],
      [hank.id, "admin.starter-content.takeover"],
      [hank.id, "admin.starter-content.start"],
      [hank.id, "admin.starter-content.complete"],
    ],
  );
  assert.equal(audit[2].details.previousOwnerId, gail.id);
  // DG-126: the recorded folders are fixed Public children, where administrators already act,
  // so the takeover hands none of them over.
  assert.equal(audit[2].details.folderIds.length, 0);
});

test("DG-126: the local upgrade record names only the caller's own top-level starter folders, administrators only, once", async (t) => {
  const s = await stack(t);
  const { db, pgStore, root, directory, groupSeam, identity, get, send, PATH } =
    s;
  const bob = await s.employee("Bob Reader"),
    gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    hank = await s.employee("Hank Admin", [groupId, s.adminGroup]);
  const actorOf = (who) => identity.authenticate({ sessionToken: who.token });
  const ownRoot = async (who, name) => {
    const me = { type: "user", tenantId, objectId: who.objectId };
    const made = await send(who, "POST", "/api/v1/folders", {
      body: {
        parentId: null,
        name,
        accessMode: "restricted",
        owners: [me],
        grants: [{ principal: me, role: "folder-owner" }],
      },
    });
    assert.equal(made.status, 201, made.body);
    return made.json;
  };
  // As the DG-104 seed left a stack of 2026-10-06: a top-level starter folder
  // with only its owner's grant. Gail's Examples; Hank's Components is not hers.
  const examples = await ownRoot(gail, "Examples");
  const components = await ownRoot(hank, "Components");
  const services = createStarterContentServices({
    store: pgStore,
    tenantId,
    directory,
    administratorEvidence: groupSeam,
    root,
  });
  const marker = () => db.query("SELECT * FROM starter_content");
  const grantsOf = async (id) =>
    (
      await db.query(
        "SELECT principal_type,role FROM folder_grants WHERE folder_id=$1 ORDER BY principal_type",
        [id],
      )
    ).rows.map((g) => [g.principal_type, g.role]);

  // A non-administrator is refused before anything is read or written.
  await assert.rejects(
    services.recordLegacyRun({
      actor: await actorOf(bob),
      requestId: randomUUID(),
    }),
    { code: "not-found" },
  );
  assert.equal((await marker()).rowCount, 0);

  // Gail records her own Examples; Hank's Components is never hers to record.
  const recorded = await services.recordLegacyRun({
    actor: await actorOf(gail),
    requestId: randomUUID(),
  });
  assert.deepEqual(recorded, { folderIds: { examples: examples.id } });
  const [row] = (await marker()).rows;
  assert.equal(row.owner_id, gail.id);
  assert.equal(row.state, "complete");
  assert.equal(row.run_token, null);
  assert.deepEqual(row.folder_ids, { examples: examples.id });
  assert.deepEqual(await grantsOf(examples.id), [
    ["everyone-signed-in", "reader"],
    ["user", "folder-owner"],
  ]);
  assert.deepEqual(await grantsOf(components.id), [["user", "folder-owner"]]);
  assert.deepEqual(
    (
      await db.query(
        "SELECT resource_id,details FROM audit WHERE action='admin.starter-content.record' ORDER BY created_at",
      )
    ).rows,
    [
      {
        resource_id: examples.id,
        details: { group: "examples", grant: "everyone-signed-in" },
      },
      {
        resource_id: tenantId,
        details: { folderIds: { examples: examples.id } },
      },
    ],
  );

  // With a marker the record is a no-op, for her and for Hank; the hosted
  // one-click action sees a complete marker and changes nothing.
  assert.equal(
    await services.recordLegacyRun({
      actor: await actorOf(gail),
      requestId: randomUUID(),
    }),
    null,
  );
  assert.equal(
    await services.recordLegacyRun({
      actor: await actorOf(hank),
      requestId: randomUUID(),
    }),
    null,
  );
  assert.deepEqual((await get(gail, PATH)).json, {
    state: "complete",
    canAdd: false,
  });
  assert.deepEqual((await get(hank, PATH)).json, {
    state: "complete",
    canAdd: false,
  });
  assert.deepEqual((await marker()).rows, [row]);
  assert.deepEqual(await grantsOf(components.id), [["user", "folder-owner"]]);
});

test("DG-129: once the catalog is Public/Catalog documents, a starter template that reaches catalog parts through a component is valid", async (t) => {
  if (!EXPECT?.componentClosure)
    return t.skip(
      noPackContent(
        "starter template that reaches catalog parts through a component",
      ),
    );
  const summaries = [];
  const { root, pgStore, get, employee, drive, PATH, adminGroup, composed } =
    await stack(t, {
      // One starter per request: this test is about validity, not the batch
      // budget.
      batchItems: 1,
      seed: async (options, seed) => {
        const summary = await seed(options);
        summaries.push(summary);
        return summary;
      },
    });
  // The release starters behind the e2e failure: a template whose component
  // closure (the tenant, then Answers) pins catalog parts of its own.
  // (The active pack's starter files, layered over the base workspace/.)
  for (const path of EXPECT.componentClosure) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await copyFile(starterContentFile(path), join(root, path));
  }
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await composed.seedCatalog()).seeded, true);
  // An administrator's Public reads convert every catalog file (several
  // reads when one request's write window ends first).
  const unconverted = () =>
    pgStore.read((tx) => tx.hostedCatalog.unconvertedSources({ tenantId }));
  for (let visit = 0; (await unconverted()).length > 0; visit++) {
    assert.ok(visit < 20, "the conversion never finished");
    const started = Date.now();
    const area = await get(gail, "/api/v1/public");
    assert.equal(
      area.status,
      200,
      `visit ${visit} after ${Date.now() - started} ms, ${(await unconverted()).length} left: ${area.body}`,
    );
  }

  // A second administrator adds the starter content, so its requests do not
  // depend on how long the conversion kept Gail's sign-in open (this
  // harness's evidence window is short).
  const hank = await employee("Hank Admin", [groupId, adminGroup]);
  const answers = await drive(hank);
  const results = Object.fromEntries(
    summaries.flatMap((s) => s.items).map((i) => [i.path, i.result]),
  );
  assert.equal(answers.at(-1).status, 200, answers.at(-1).body);
  assert.equal(answers.at(-1).json.state, "complete", JSON.stringify(results));
  for (const path of EXPECT.componentClosure)
    assert.ok(
      ["published", "existing"].includes(results[path]),
      `${path}: ${results[path]}`,
    );
  assert.deepEqual((await get(hank, PATH)).json, {
    state: "complete",
    canAdd: false,
  });
});

test("DG-140: the solution-design Markdown template is seeded as a published document in Public/Templates, once", async (t) => {
  const summaries = [];
  const { root, db, employee, drive, adminGroup } = await stack(t, {
    batchItems: 1,
    seed: async (options, seed) => {
      const summary = await seed(options);
      summaries.push(summary);
      return summary;
    },
  });
  const path = "templates/solution-design.md";
  await copyFile(starterContentFile(path), join(root, path));
  const text = await readFile(starterContentFile(path), "utf8");
  const hank = await employee("Hank Admin", [groupId, adminGroup]);
  const answers = await drive(hank);
  assert.equal(answers.at(-1).json.state, "complete", answers.at(-1).body);
  const items = summaries.flatMap((s) => s.items);
  assert.equal(items.find((i) => i.path === path)?.result, "published");
  const rows = async () =>
    (
      await db.query(
        `SELECT d.kind, d.visibility, d.publication_id, f.name AS folder, r.valid, r.diagnostics, r.source_bytes, r.schema_version,
                (SELECT count(*)::int FROM revision_dependencies x WHERE x.revision_id = r.id) AS dependencies
           FROM documents d JOIN folders f ON f.id = d.folder_id JOIN revisions r ON r.id = d.head_revision_id
          WHERE d.title = 'Solution design'`,
      )
    ).rows;
  const [row, ...others] = await rows();
  assert.deepEqual(others, []);
  assert.equal(row.kind, "doc");
  assert.equal(row.visibility, "shared");
  assert.equal(row.folder, "Templates");
  assert.ok(row.publication_id, "published");
  assert.equal(row.valid, true);
  assert.deepEqual(
    row.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  assert.equal(row.dependencies, 0);
  // DG-317: the seeded document stores every heading with its comment id;
  // every other byte is the shipped text.
  assertStoredWithIds(Buffer.from(row.source_bytes).toString("utf8"), text);

  // A later batch (one starter per request here) finds it again as existing
  // and writes nothing; so does another click after completion.
  const results = summaries
    .flatMap((x) => x.items)
    .filter((i) => i.path === path)
    .map((i) => i.result);
  assert.deepEqual(results.slice(0, 1), ["published"]);
  assert.ok(
    results.slice(1).every((r) => r === "existing"),
    results.join(),
  );
  assert.ok(results.length > 1, "a later batch reported it existing");
  const before = await rows();
  const again = await drive(hank);
  assert.equal(again.at(-1).status, 200);
  assert.deepEqual(await rows(), before);
});

// DG-222 step 6: the brand template manifest of workspace/templates/ is starter
// content. The seed tells it from a diagram by its shape, creates it as a
// `story-template` through the template create and publishes it through
// the normal approval, so the published template is the manifest's version.
test("DG-222: the corporate brand template manifest is seeded as a story template and published at its shipped version, once", async (t) => {
  const summaries = [];
  const { root, db, pgStore, employee, drive, adminGroup } = await stack(t, {
    batchItems: 1,
    seed: async (options, seed) => {
      const summary = await seed(options);
      summaries.push(summary);
      return summary;
    },
  });
  const path = "templates/corporate.story-template.yaml";
  await copyFile(starterContentFile(path), join(root, path));
  const text = await readFile(starterContentFile(path), "utf8");
  const ida = await employee("Ida Admin", [groupId, adminGroup]);
  const answers = await drive(ida);
  assert.equal(answers.at(-1).json.state, "complete", answers.at(-1).body);
  const results = summaries
    .flatMap((s) => s.items)
    .filter((i) => i.path === path)
    .map((i) => i.result);
  assert.deepEqual(results.slice(0, 1), ["published"], results.join());
  const rows = async () =>
    (
      await db.query(
        `SELECT d.id, d.kind, d.title, d.visibility, d.publication_id, f.name AS folder, f.slot, r.valid, r.diagnostics, r.source_bytes,
                (SELECT count(*)::int FROM publications p WHERE p.document_id = d.id) AS publications
           FROM documents d JOIN folders f ON f.id = d.folder_id JOIN revisions r ON r.id = d.head_revision_id
          WHERE d.kind = 'story-template' OR d.title LIKE 'corporate%'`,
      )
    ).rows;
  const [row, ...others] = await rows();
  assert.deepEqual(others, []);
  assert.equal(row.kind, "story-template");
  assert.equal(row.title, "corporate");
  // DG-287: the seeded database holds no former Presentation kind anywhere a
  // kind is stored, only the renamed one.
  for (const [table, column] of [
    ["documents", "kind"],
    ["proposal_display_metadata", "submitted_kind"],
    ["publication_display_metadata", "kind"],
    ["revision_dependencies", "kind"],
    ["publication_dependencies", "kind"],
    ["reference_edges", "kind"],
    ["folder_publication_items", "kind"],
  ])
    assert.equal(
      (
        await db.query(
          `SELECT count(*)::int AS n FROM ${table} WHERE ${column} IN ('presentation', 'presentation-template')`,
        )
      ).rows[0].n,
      0,
      table,
    );
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM publication_display_metadata WHERE publication_id = $1 AND kind = 'story-template'",
        [row.publication_id],
      )
    ).rows[0].n,
    1,
  );
  assert.equal(row.visibility, "shared");
  // DG-323: the release story design is seeded into Design › Story designs (was Templates).
  assert.equal(row.folder, "Story designs");
  assert.equal(row.slot, "design-stories");
  assert.equal(row.valid, true);
  assert.deepEqual(
    row.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  assert.equal(Buffer.from(row.source_bytes).toString("utf8"), text);
  assert.equal(row.publications, 1);
  // The template resolution sees exactly one publication of `corporate`: the shipped version.
  const published = await pgStore.read((tx) =>
    publishedTemplates(tx, "corporate"),
  );
  assert.deepEqual(
    published.map((p) => [p.publicationId, p.documentId, p.version, p.current]),
    [[row.publication_id, row.id, SHIPPED, true]],
  );
  assert.equal(
    (await deliveries(db))[path],
    "delivered:published",
    "recorded as delivered",
  );

  // Later batches (one starter per request here) find it existing; another
  // click after completion writes nothing.
  assert.ok(results.length > 1, "a later batch reported it existing");
  assert.ok(
    results.slice(1).every((r) => r === "existing"),
    results.join(),
  );
  const before = { rows: await rows(), counts: await contentCounts(db) };
  const again = await drive(ida);
  assert.equal(again.at(-1).status, 200);
  assert.deepEqual(
    { rows: await rows(), counts: await contentCounts(db) },
    before,
  );
});

// Owner decision 2026-10-19, "add missing ones on update": a starter a later
// release adds reaches every server once; one the owner deleted or renamed
// never comes back.
const RELEASE_TEMPLATES = [
  "templates/solution-design.md",
  "templates/whitepaper.md",
];
const FIXTURES = [
  "components/base.yaml",
  "templates/uses-base.yaml",
  "examples/plain.yaml",
];

/** A copy of `root`'s fixtures (and `extra`): the release a tenant was seeded from before deliveries were recorded. */
async function legacyRelease(root, dir, extra = []) {
  const legacy = join(dir, "legacy");
  for (const path of [...FIXTURES, ...extra]) {
    await mkdir(dirname(join(legacy, path)), { recursive: true });
    await copyFile(join(root, path), join(legacy, path));
  }
  return legacy;
}
/** This release's document templates, copied into the suite's starter root. */
async function addReleaseTemplates(root) {
  for (const path of RELEASE_TEMPLATES)
    await copyFile(starterContentFile(path), join(root, path));
}
// The seed as it ran before migration 034: from the legacy release, and
// recording no deliveries.
const legacySeed = (holder) => (options, seed) =>
  seed({
    ...options,
    root: holder.root,
    run: { ...options.run, delivered: undefined },
  });
const deliveries = async (db) =>
  Object.fromEntries(
    (
      await db.query(
        "SELECT item_key,state,outcome FROM starter_deliveries ORDER BY item_key",
      )
    ).rows.map((r) => [r.item_key, `${r.state}:${r.outcome}`]),
  );
const contentCounts = async (db) =>
  (
    await db.query(
      "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM publications) AS publications,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM starter_deliveries) AS deliveries",
    )
  ).rows[0];
// A document where an older release or someone's earlier move left it. A plain update is refused
// (a document changes only with its version and audit), and this is the state a test starts from,
// not a change under test.
const placedIn = async (db, documentId, folderId) => {
  await db.query("BEGIN");
  await db.query("SET LOCAL session_replication_role = replica");
  await db.query("UPDATE documents SET folder_id=$1 WHERE id=$2", [
    folderId,
    documentId,
  ]);
  await db.query("COMMIT");
};

// The same, for a tenant on a release before DG-323: nothing has moved it, so it has no move marker.
const placedByOlderRelease = async (db, documentId, folderId) => {
  await db.query("BEGIN");
  await db.query("SET LOCAL session_replication_role = replica");
  await db.query(
    "DELETE FROM audit WHERE action='admin.starter-design.move' AND resource_id=$1",
    [documentId],
  );
  await db.query("COMMIT");
  await placedIn(db, documentId, folderId);
};

const documentsTitled = async (db, title) =>
  (
    await db.query(
      "SELECT d.id,d.publication_id,d.owner_id,d.deleted_at,f.slot FROM documents d JOIN folders f ON f.id=d.folder_id WHERE d.title=$1",
      [title],
    )
  ).rows;

// The owner's own edits, through the API (documents change only with audit).
async function renameDocument({ get, send }, who, id, title) {
  const etag = (await get(who, `/api/v1/documents/${id}`)).headers.etag;
  const answer = await send(who, "PATCH", `/api/v1/documents/${id}`, {
    body: { title },
    ifMatch: etag,
  });
  assert.equal(answer.status, 200, answer.body);
}
async function deleteDocument({ get, send }, who, id) {
  const etag = (await get(who, `/api/v1/documents/${id}`)).headers.etag;
  const answer = await send(who, "DELETE", `/api/v1/documents/${id}`, {
    ifMatch: etag,
  });
  assert.equal(answer.status, 204, answer.body);
}

test("2026-10-19: a server whose starter content completed before the document templates shipped gets each of them once, on an administrator's Public read", async (t) => {
  const holder = {};
  const logs = [];
  const s = await stack(t, { seed: legacySeed(holder), logs });
  const { db, root, dir, get, employee, drive, adminGroup, identity, pgStore } =
    s;
  holder.root = await legacyRelease(root, dir);
  // The release now also carries the two templates and a first-release
  // starter (by its key) this tenant no longer holds.
  await addReleaseTemplates(root);
  // A pack with no first-release starters has no such history to replay.
  if (FIRST_RELEASE_EXAMPLE)
    await writeFile(
      join(root, FIRST_RELEASE_EXAMPLE),
      yamlOf("Lakehouse fixture"),
    );
  const expected = {
    "components/base.yaml": "delivered:existing",
    ...(FIRST_RELEASE_EXAMPLE
      ? { [FIRST_RELEASE_EXAMPLE]: "delivered:baseline" }
      : {}),
    "examples/plain.yaml": "delivered:existing",
    "templates/solution-design.md": "delivered:published",
    "templates/uses-base.yaml": "delivered:existing",
    "templates/whitepaper.md": "delivered:published",
  };

  const gail = await employee("Gail Admin", [groupId, adminGroup]),
    bob = await employee("Bob");
  const answers = await drive(gail);
  assert.equal(answers.at(-1).json.state, "complete", answers.at(-1).body);
  assert.deepEqual(await deliveries(db), {});
  assert.deepEqual(await documentsTitled(db, "Whitepaper"), []);
  assert.deepEqual(await documentsTitled(db, "Solution design"), []);

  // Someone who is not an administrator changes nothing.
  const before = await contentCounts(db);
  assert.equal((await get(bob, "/api/v1/public")).status, 200);
  assert.deepEqual(await contentCounts(db), before);

  // The administrator's Public read delivers (more reads when one request's
  // budget ends first).
  for (
    let visit = 0;
    Object.keys(await deliveries(db)).length < Object.keys(expected).length;
    visit++
  ) {
    assert.ok(visit < 10, JSON.stringify(await deliveries(db)));
    const area = await get(gail, "/api/v1/public");
    assert.equal(area.status, 200, area.body);
  }
  assert.deepEqual(await deliveries(db), expected);
  for (const title of ["Whitepaper", "Solution design"]) {
    const rows = await documentsTitled(db, title);
    assert.equal(rows.length, 1, title);
    assert.equal(rows[0].slot, "public-templates");
    assert.ok(rows[0].publication_id, `${title} is published`);
    assert.equal(rows[0].owner_id, gail.id);
  }
  // The first-release starter it no longer held is not created.
  assert.deepEqual(await documentsTitled(db, "Lakehouse fixture"), []);
  assert.deepEqual(
    logs
      .filter((e) => e.event === "starter-item-added")
      .map((e) => [e.path, e.folder])
      .sort(),
    [
      ["templates/solution-design.md", "Templates"],
      ["templates/whitepaper.md", "Templates"],
    ],
  );
  // Everyone signed in reads the new template.
  const [whitepaper] = await documentsTitled(db, "Whitepaper");
  assert.equal(
    (await get(bob, `/api/v1/documents/${whitepaper.id}/published`)).status,
    200,
  );

  // Later reads and a second start (a new process) add nothing.
  const after = await contentCounts(db);
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const restart = () =>
    createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root,
    });
  assert.deepEqual(await restart().deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  assert.deepEqual(await contentCounts(db), after);

  // The owner deletes one delivered template and renames the other: a new
  // process brings neither back.
  await deleteDocument(s, gail, whitepaper.id);
  const [design] = await documentsTitled(db, "Solution design");
  await renameDocument(s, gail, design.id, "Our solution design");
  const later = await contentCounts(db);
  assert.deepEqual(await restart().deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  assert.deepEqual(await contentCounts(db), later);
  assert.deepEqual(await documentsTitled(db, "Solution design"), []);
  assert.equal((await documentsTitled(db, "Whitepaper")).length, 1);

  // Delivered is permanent in the database too.
  await assert.rejects(db.query("DELETE FROM starter_deliveries"), {
    code: "23514",
  });
  await assert.rejects(
    db.query(
      "UPDATE starter_deliveries SET state='delivering',outcome=NULL,delivered_at=NULL,lease_expires_at=clock_timestamp()",
    ),
    { code: "23514" },
  );
});

test("2026-10-19: a template an older seed already created is recorded, not created again, even renamed; two servers starting at once add a new one once", async (t) => {
  const holder = {};
  const s = await stack(t, { seed: legacySeed(holder) });
  const { db, root, dir, employee, drive, adminGroup, identity, pgStore } = s;
  await addReleaseTemplates(root);
  // The tenant was seeded after the solution-design template shipped, then
  // its owner renamed it; the whitepaper is new to it.
  holder.root = await legacyRelease(root, dir, [
    "templates/solution-design.md",
  ]);
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  const designs = await documentsTitled(db, "Solution design");
  assert.equal(designs.length, 1);
  await renameDocument(s, gail, designs[0].id, "Customer solution design");

  // Two server processes at once: each item is claimed by one of them.
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const server = () =>
    createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root,
    });
  const [one, two] = [server(), server()];
  for (let round = 0; Object.keys(await deliveries(db)).length < 5; round++) {
    assert.ok(round < 10, JSON.stringify(await deliveries(db)));
    await Promise.all([one.deliverNew({ actor }), two.deliverNew({ actor })]);
  }
  assert.deepEqual(await deliveries(db), {
    "components/base.yaml": "delivered:existing",
    "examples/plain.yaml": "delivered:existing",
    "templates/solution-design.md": "delivered:existing",
    "templates/uses-base.yaml": "delivered:existing",
    "templates/whitepaper.md": "delivered:published",
  });
  assert.equal((await documentsTitled(db, "Whitepaper")).length, 1);
  assert.deepEqual(await documentsTitled(db, "Solution design"), []);
  assert.equal(
    (await documentsTitled(db, "Customer solution design")).length,
    1,
  );
});

test("2026-10-19: a new server's seed records every starter it publishes as delivered, so a later start adds nothing", async (t) => {
  const s = await stack(t);
  const { db, root, get, employee, drive, adminGroup, identity, pgStore } = s;
  await addReleaseTemplates(root);
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.deepEqual(await deliveries(db), {
    "components/base.yaml": "delivered:published",
    "examples/plain.yaml": "delivered:published",
    "templates/solution-design.md": "delivered:published",
    "templates/uses-base.yaml": "delivered:published",
    "templates/whitepaper.md": "delivered:published",
  });
  const before = await contentCounts(db);
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const restarted = createStarterContentServices({
    store: pgStore,
    tenantId,
    directory: s.directory,
    administratorEvidence: s.groupSeam,
    root,
  });
  assert.deepEqual(await restarted.deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  assert.deepEqual(await contentCounts(db), before);
  for (const title of ["Whitepaper", "Solution design"])
    assert.equal((await documentsTitled(db, title)).length, 1, title);
});

// DG-222 step 6 on a server whose starter content completed before the brand
// template shipped (a live server's path): an administrator's Public read
// delivers it once, as a presentation template published at the manifest's
// version, through the same template create and approval as the seed.
test("DG-222: a server seeded before the brand template shipped gets corporate (its shipped version) once, on an administrator's Public read", async (t) => {
  const holder = {};
  const s = await stack(t, { seed: legacySeed(holder) });
  const { db, root, dir, get, employee, drive, adminGroup, pgStore } = s;
  holder.root = await legacyRelease(root, dir);
  const path = "templates/corporate.story-template.yaml";
  await copyFile(starterContentFile(path), join(root, path));
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.deepEqual(await documentsTitled(db, "corporate"), []);

  for (let visit = 0; !(await deliveries(db))[path]; visit++) {
    assert.ok(visit < 10, JSON.stringify(await deliveries(db)));
    const area = await get(gail, "/api/v1/public");
    assert.equal(area.status, 200, area.body);
  }
  assert.equal((await deliveries(db))[path], "delivered:published");
  const [row, ...others] = await documentsTitled(db, "corporate");
  assert.deepEqual(others, []);
  // DG-323: delivered into Design › Story designs (was Public › Templates).
  assert.equal(row.slot, "design-stories");
  assert.equal(row.owner_id, gail.id);
  const published = await pgStore.read((tx) =>
    publishedTemplates(tx, "corporate"),
  );
  assert.deepEqual(
    published.map((p) => [p.publicationId, p.documentId, p.version]),
    [[row.publication_id, row.id, SHIPPED]],
  );
  // Another read adds nothing.
  const before = await contentCounts(db);
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  assert.deepEqual(await contentCounts(db), before);
});

// DG-287: a server upgraded across the story rename. Its corporate brand
// template was delivered from the release file of its time,
// templates/corporate.presentation-template.yaml (migration 078 renamed the
// stored kind); the new release ships the same manifest as
// templates/corporate.story-template.yaml, a delivery key the server has not
// recorded. The next start finds the template it holds by its title in
// Public/Templates and records the new key as existing: still exactly one
// corporate template and one publication, and only the delivery row is new.
// DG-323: this is the copy live tenants hold, so the same start moves it to
// Design › Story designs, marked under its former key.
test("DG-287: an upgraded server that holds the corporate template under its former file name still has exactly one after the renamed release starts", async (t) => {
  const holder = {};
  const s = await stack(t, { seed: legacySeed(holder) });
  const { db, root, dir, get, employee, drive, adminGroup, identity, pgStore } =
    s;
  holder.root = await legacyRelease(root, dir);
  const formerPath = "templates/corporate.presentation-template.yaml";
  const path = "templates/corporate.story-template.yaml";
  await copyFile(starterContentFile(path), join(root, formerPath));
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  for (let visit = 0; !(await deliveries(db))[formerPath]; visit++) {
    assert.ok(visit < 10, JSON.stringify(await deliveries(db)));
    const area = await get(gail, "/api/v1/public");
    assert.equal(area.status, 200, area.body);
  }
  assert.equal((await deliveries(db))[formerPath], "delivered:published");
  const [held, ...more] = await documentsTitled(db, "corporate");
  assert.deepEqual(more, []);
  assert.ok(held.publication_id);
  // DG-323: the delivery now homes a story design in Story designs; the release of the time
  // placed this one directly in Public › Templates.
  const templatesId = (
    await db.query("SELECT id FROM folders WHERE slot='public-templates'")
  ).rows[0].id;
  await placedByOlderRelease(db, held.id, templatesId);

  // The renamed release: the former file is gone, the new one is there.
  await rm(join(root, formerPath));
  await copyFile(starterContentFile(path), join(root, path));
  const before = await contentCounts(db);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const restarted = createStarterContentServices({
    store: pgStore,
    tenantId,
    directory: s.directory,
    administratorEvidence: s.groupSeam,
    root,
  });
  for (let round = 0; !(await deliveries(db))[path]; round++) {
    assert.ok(round < 10, JSON.stringify(await deliveries(db)));
    assert.equal((await restarted.deliverNew({ actor })).added, 0);
  }
  assert.equal((await deliveries(db))[path], "delivered:existing");
  assert.equal((await deliveries(db))[formerPath], "delivered:published");
  // Only the new key's delivery row is written: no document, revision or
  // publication.
  const recorded = await contentCounts(db);
  assert.deepEqual(
    [recorded.documents, recorded.revisions, recorded.publications],
    [before.documents, before.revisions, before.publications],
  );
  assert.equal(recorded.deliveries, before.deliveries + 1);
  const [row, ...others] = await documentsTitled(db, "corporate");
  assert.deepEqual(others, []);
  assert.equal(row.id, held.id);
  assert.equal(row.publication_id, held.publication_id);
  // DG-323: moved, as the document it is, once, under the key that published it.
  assert.equal(row.slot, "design-stories");
  assert.deepEqual(
    (
      await db.query(
        "SELECT resource_id,details->>'path' AS path FROM audit WHERE action='admin.starter-design.move'",
      )
    ).rows,
    [{ resource_id: held.id, path: formerPath }],
  );
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM documents WHERE kind IN ('story-template', 'presentation-template')",
      )
    ).rows[0].n,
    1,
  );
  const published = await pgStore.read((tx) =>
    publishedTemplates(tx, "corporate"),
  );
  assert.deepEqual(
    published.map((p) => [p.publicationId, p.documentId, p.version]),
    [[held.publication_id, held.id, SHIPPED]],
  );
  // A later read adds nothing either.
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  assert.deepEqual(await contentCounts(db), recorded);
});

// DG-228 D3: a server seeded with an earlier corporate (the release before the shipped
// republish) starts the release that ships the current version. The first administrator's delivery appends
// the shipped version to the same document (one new revision and publication; the earlier version and its text stay as
// they were); every later delivery, in this process or after another restart, adds nothing.
test("DG-228: a server seeded with an earlier corporate gets the shipped version appended exactly once", async (t) => {
  const holder = {};
  const s = await stack(t, { seed: legacySeed(holder) });
  const { db, root, dir, get, employee, drive, adminGroup, identity, pgStore } =
    s;
  holder.root = await legacyRelease(root, dir);
  const path = "templates/corporate.story-template.yaml";
  const shipped = nextRelease(await readFile(starterContentFile(path), "utf8"));
  assert.equal(versionOf(shipped), NEXT);
  const older = withVersion(shipped, EARLIER);
  await writeFile(join(root, path), older);
  // DG-228 D5: a starter story of the same release, which follows the corporate template.
  const deck = "templates/linear-deck.story.md";
  await copyFile(starterContentFile(deck), join(root, deck));
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  const delivered = async () => {
    const done = await deliveries(db);
    return done[path] && done[deck];
  };
  for (let visit = 0; !(await delivered()); visit++) {
    assert.ok(visit < 10, JSON.stringify(await deliveries(db)));
    const area = await get(gail, "/api/v1/public");
    assert.equal(area.status, 200, area.body);
  }
  const [held, ...more] = await documentsTitled(db, "corporate");
  assert.deepEqual(more, []);
  const versions = () =>
    pgStore
      .read((tx) => publishedTemplates(tx, "corporate"))
      .then((rows) =>
        rows.map((p) => [p.publicationId, p.documentId, p.version, p.current]),
      );
  assert.deepEqual(await versions(), [
    [held.publication_id, held.id, EARLIER, true],
  ]);
  const [story, ...moreStories] = await documentsTitled(db, "Linear deck");
  assert.deepEqual(moreStories, []);
  assert.ok(story.publication_id, "the starter story is published");
  const panel = async () => {
    const answer = await get(gail, `/api/v1/stories/${story.id}/template`);
    assert.equal(answer.status, 200, answer.body);
    return [
      answer.json.mode,
      answer.json.resolved?.version,
      answer.json.latest?.version,
    ];
  };
  assert.deepEqual(await panel(), ["latest", EARLIER, EARLIER]);

  // The release that ships the current version.
  await writeFile(join(root, path), shipped);
  const before = await contentCounts(db);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const restart = () =>
    createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root,
    });
  const restarted = restart();
  assert.deepEqual(await restarted.deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  const after = await contentCounts(db);
  assert.deepEqual(
    [after.documents, after.revisions, after.publications, after.deliveries],
    [
      before.documents,
      before.revisions + 1,
      before.publications + 1,
      before.deliveries,
    ],
  );
  const [row, ...others] = await documentsTitled(db, "corporate");
  assert.deepEqual(others, []);
  assert.equal(row.id, held.id);
  assert.notEqual(row.publication_id, held.publication_id);
  assert.deepEqual(await versions(), [
    [held.publication_id, held.id, EARLIER, false],
    [row.publication_id, held.id, NEXT, true],
  ]);
  // Each publication carries its own release's text.
  const texts = (
    await db.query(
      "SELECT p.id,convert_from(r.source_bytes,'UTF8') AS text FROM publications p JOIN revisions r ON r.id=p.revision_id WHERE p.document_id=$1",
      [held.id],
    )
  ).rows;
  assert.deepEqual(Object.fromEntries(texts.map((r) => [r.id, r.text])), {
    [held.publication_id]: older,
    [row.publication_id]: shipped,
  });

  // The seeded starter story follows: it now resolves the appended shipped version, with no edit of its own.
  assert.deepEqual(await panel(), ["latest", NEXT, NEXT]);

  // Exactly once: the same process, another restart and a Public read add nothing.
  assert.deepEqual(await restarted.deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  assert.deepEqual(await restart().deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  assert.deepEqual(await contentCounts(db), after);
});

// DG-228 D3: a server whose Templates folder holds the starter's earlier corporate (delivered by
// an earlier release), with what the republish tests act with: Gail (an administrator)
// and her session actor, her content and review services, and a restart of the delivery.
async function corporateAt100(t) {
  const holder = {};
  const logs = [];
  const s = await stack(t, { seed: legacySeed(holder), logs });
  const { db, root, dir, get, employee, drive, adminGroup, identity, pgStore } =
    s;
  holder.root = await legacyRelease(root, dir);
  const path = "templates/corporate.story-template.yaml";
  const shipped = nextRelease(await readFile(starterContentFile(path), "utf8"));
  assert.equal(versionOf(shipped), NEXT);
  const older = withVersion(shipped, EARLIER);
  await writeFile(join(root, path), older);
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  for (let visit = 0; !(await deliveries(db))[path]; visit++) {
    assert.ok(visit < 10, JSON.stringify(await deliveries(db)));
    const area = await get(gail, "/api/v1/public");
    assert.equal(area.status, 200, area.body);
  }
  const [held, ...more] = await documentsTitled(db, "corporate");
  assert.deepEqual(more, []);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const settings = { store: pgStore, tenantId };
  const administratorEvidence = s.groupSeam;
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const record = () =>
    pgStore.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id: held.id }),
    );
  // Gail's own save of `yaml` over the template's head.
  const save = async (yaml, summary) => {
    const current = await record();
    await content.save({
      actor,
      documentId: held.id,
      input: {
        expectedRevisionId: current.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary,
        reviewBasePublicationId: current.publicationId,
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: held.id,
        version: current.version,
      }),
      requestId: `it-${randomUUID()}`,
    });
    return record();
  };
  const restart = () =>
    createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence,
      root,
    });
  // The republish itself, for its per-template result.
  const republish = async () =>
    (
      await republishStarterTemplates({
        store: pgStore,
        tenantId,
        administratorEvidence,
        actor,
        files: await readStarterContent(root),
        folderIds: (
          await pgStore.read((tx) => tx.starterContent.get({ tenantId }))
        ).folderIds,
      })
    ).items.filter((item) => item.path === path);
  const versions = () =>
    pgStore
      .read((tx) => publishedTemplates(tx, "corporate"))
      .then((rows) =>
        rows.map((p) => [p.publicationId, p.documentId, p.version, p.current]),
      );
  return {
    s,
    logs,
    actor,
    path,
    shipped,
    older,
    held,
    review,
    record,
    save,
    restart,
    republish,
    versions,
  };
}

// DG-228 D3: an administrator who customized the starter's corporate template and published it
// as a patch keeps it: the release that ships the current version appends nothing over it.
test("DG-228: an administrator's published patch of the corporate template is not replaced by the shipped version", async (t) => {
  const r = await corporateAt100(t);
  const { db, root } = r.s;
  const custom = `${withVersion(r.older, EARLIER_PATCH)}# Our colours.\n`;
  const draft = await r.save(custom, "Our colours.");
  await proposeAndApprove(r.review, r.actor, draft);
  const published = await r.record();
  assert.equal(published.headRevisionId, draft.headRevisionId);
  assert.deepEqual(
    (await r.versions()).map(([, , version, current]) => [version, current]),
    [
      [EARLIER, false],
      [EARLIER_PATCH, true],
    ],
  );

  // The release that ships the current version.
  await writeFile(join(root, r.path), r.shipped);
  const before = await contentCounts(db);
  assert.deepEqual(await r.republish(), [{ path: r.path, result: "edited" }]);
  assert.deepEqual(await r.restart().deliverNew({ actor: r.actor }), {
    added: 0,
    skipped: "done",
  });
  assert.deepEqual(await contentCounts(db), before);
  const after = await r.record();
  assert.equal(after.headRevisionId, published.headRevisionId);
  assert.equal(after.publicationId, published.publicationId);
  assert.deepEqual(
    (await r.versions()).map(([, , version, current]) => [version, current]),
    [
      [EARLIER, false],
      [EARLIER_PATCH, true],
    ],
  );
});

// DG-228 D3: an unpublished draft someone saved over the starter's earlier version stays the head; the
// shipped version is not appended over it.
test("DG-228: a draft over the starter's earlier corporate is edited, nothing is appended", async (t) => {
  const r = await corporateAt100(t);
  const { db, root } = r.s;
  const draft = await r.save(`${r.older}# Work in progress.\n`, "");
  await writeFile(join(root, r.path), r.shipped);
  const before = await contentCounts(db);
  assert.deepEqual(await r.republish(), [{ path: r.path, result: "edited" }]);
  assert.deepEqual(await r.restart().deliverNew({ actor: r.actor }), {
    added: 0,
    skipped: "done",
  });
  assert.deepEqual(await contentCounts(db), before);
  const after = await r.record();
  assert.equal(after.headRevisionId, draft.headRevisionId);
  assert.equal(after.publicationId, r.held.publication_id);
  assert.deepEqual(
    (await r.versions()).map(([, , version, current]) => [version, current]),
    [[EARLIER, true]],
  );
});

// DG-228 D3: a republish whose save and submit went through but whose approval failed leaves
// the shipped draft as the head with its proposal open; the next run approves that proposal
// (no second revision or proposal) instead of reporting the template edited for ever.
test("DG-228: an interrupted republish of the corporate template is resumed by the next run", async (t) => {
  const r = await corporateAt100(t);
  const { db, root } = r.s;
  const draft = await r.save(r.shipped, republishSummary(NEXT));
  const proposal = await r.review.submit({
    actor: r.actor,
    input: {
      targetDocumentId: draft.id,
      submittedDocumentId: draft.id,
      submittedRevisionId: draft.headRevisionId,
      expectedPublicationId: draft.publicationId,
      summary: republishSummary(NEXT),
    },
    requestId: `it-${randomUUID()}`,
  });
  await writeFile(join(root, r.path), r.shipped);
  const before = await contentCounts(db);
  assert.deepEqual(await r.restart().deliverNew({ actor: r.actor }), {
    added: 0,
    skipped: "done",
  });
  const after = await contentCounts(db);
  assert.deepEqual(
    [after.documents, after.revisions, after.publications],
    [before.documents, before.revisions, before.publications + 1],
  );
  const resumed = await r.record();
  assert.equal(resumed.headRevisionId, draft.headRevisionId);
  const {
    rows: [publication],
  } = await db.query(
    "SELECT revision_id,proposal_id FROM publications WHERE id=$1",
    [resumed.publicationId],
  );
  assert.deepEqual(publication, {
    revision_id: draft.headRevisionId,
    proposal_id: proposal.id,
  });
  assert.deepEqual(
    (await r.versions()).map(([, , version, current]) => [version, current]),
    [
      [EARLIER, false],
      [NEXT, true],
    ],
  );
  // A further run adds nothing.
  assert.deepEqual(await r.republish(), [{ path: r.path, result: "current" }]);
  assert.deepEqual(await contentCounts(db), after);
});

// DG-228 D5: a republish draft whose proposal a person decided (here rejected) is not resumed:
// the next run neither resubmits nor approves it, so the shipped version never overrides the
// decision; the template stays at its earlier version with the rejected draft as its head.
test("DG-228: a rejected republish of the corporate template is left alone, not resumed", async (t) => {
  const r = await corporateAt100(t);
  const { db, root } = r.s;
  const draft = await r.save(r.shipped, republishSummary(NEXT));
  const proposal = await r.review.submit({
    actor: r.actor,
    input: {
      targetDocumentId: draft.id,
      submittedDocumentId: draft.id,
      submittedRevisionId: draft.headRevisionId,
      expectedPublicationId: draft.publicationId,
      summary: republishSummary(NEXT),
    },
    requestId: `it-${randomUUID()}`,
  });
  const open = await r.review.proposal({
    actor: r.actor,
    proposalId: proposal.id,
  });
  const decided = await r.review.decide({
    actor: r.actor,
    proposalId: proposal.id,
    input: { decision: "reject", comment: "Not this release." },
    ifMatch: open.etag,
    requestId: `it-${randomUUID()}`,
  });
  assert.equal(decided.value.status, "rejected");
  await writeFile(join(root, r.path), r.shipped);
  const before = await contentCounts(db);
  assert.deepEqual(await r.republish(), [{ path: r.path, result: "edited" }]);
  assert.deepEqual(await r.restart().deliverNew({ actor: r.actor }), {
    added: 0,
    skipped: "done",
  });
  assert.deepEqual(await contentCounts(db), before);
  const after = await r.record();
  assert.equal(after.headRevisionId, draft.headRevisionId);
  assert.equal(after.publicationId, r.held.publication_id);
  assert.deepEqual(
    (
      await db.query(
        "SELECT status FROM proposals WHERE submitted_revision_id=$1",
        [draft.headRevisionId],
      )
    ).rows,
    [{ status: "rejected" }],
  );
  assert.deepEqual(
    (await r.versions()).map(([, , version, current]) => [version, current]),
    [[EARLIER, true]],
  );
});

// DG-228 D3: after a restart with every starter delivered and no brand template newer than its
// publication, a non-administrator's first Public read ends the delivery check for the process:
// later reads touch the store no more (no repeated facts and administrator-evidence reads).
test("DG-228: with no template waiting, a non-administrator's delivery check ends after one read", async (t) => {
  const s = await stack(t);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  const bob = await s.employee("Bob Reader");
  const actor = await s.identity.authenticate({ sessionToken: bob.token });
  let reads = 0;
  const counted = new Proxy(s.pgStore, {
    get(target, prop) {
      if (prop === "read")
        return (...args) => {
          reads++;
          return target.read(...args);
        };
      const value = target[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const restarted = createStarterContentServices({
    store: counted,
    tenantId,
    directory: s.directory,
    administratorEvidence: s.groupSeam,
    root: s.root,
  });
  assert.deepEqual(await restarted.deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  const first = reads;
  assert.ok(first >= 1);
  assert.deepEqual(await restarted.deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal(reads, first);
});

// DG-323: the release's designs (designs/, staged by the managed build from
// src/themes/corporate/) copied into the suite's starter root, and with `story`
// the corporate story design that names theme corporate.
async function addStarterDesigns(root, dir, { story = false } = {}) {
  const staged = join(dir, "staged-designs");
  await stageStarterContent({
    from: fileURLToPath(new URL("../../", import.meta.url)),
    outDir: staged,
  });
  await cp(join(staged, "designs"), join(root, "designs"), { recursive: true });
  if (story)
    await copyFile(
      join(staged, "templates/corporate.story-template.yaml"),
      join(root, "templates/corporate.story-template.yaml"),
    );
}
// The store `pgStore` with its reads and transactions counted.
function countedStore(pgStore) {
  const counts = { reads: 0, transactions: 0 };
  const store = new Proxy(pgStore, {
    get(target, prop) {
      if (prop === "read" || prop === "transaction")
        return (...args) => {
          counts[prop === "read" ? "reads" : "transactions"]++;
          return target[prop](...args);
        };
      const value = target[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { store, counts };
}
const designCounts = async (db) =>
  (
    await db.query(
      "SELECT (SELECT count(*) FROM documents d WHERE d.kind IN ('theme','document-design') AND d.publication_id IS NOT NULL)::int AS published,(SELECT count(*) FROM design_defaults)::int AS defaults",
    )
  ).rows[0];
/** DG-547: every theme package version's text, oldest first. */
const packageTexts = async (db) =>
  (
    await db.query(
      "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM publications p JOIN documents d ON d.id=p.document_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='design-package' ORDER BY d.id,p.number",
    )
  ).rows.map((row) => row.text);
const themeRecordOf = async (db, publicationId) =>
  (
    await db.query(
      "SELECT theme_name,theme_version FROM content_theme_publications WHERE publication_id=$1",
      [publicationId],
    )
  ).rows[0];

// DG-323 A2: an initial run publishes the shipped theme and document designs before the corporate
// story design, which seals its theme record. A tenant whose run ended without first defaults (a
// release before the run recorded them, modelled by the run's seed below) gets them from the
// delivery: never for someone who is not an administrator, once per process by the first
// administrator's read, and not again in that process or after a restart that finds all three.
// A failed seed is logged and waits for the next start, never retried per read.
test("DG-323: the release designs are seeded once per process by the first administrator's read; a failed seed waits for the next start", async (t) => {
  const s = await stack(t, {
    seed: (options, seed) =>
      seed({
        ...options,
        designSeed: (run) => seedStarterDesigns({ ...run, defaults: false }),
      }),
  });
  await addStarterDesigns(s.root, s.dir, { story: true });
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  const bob = await s.employee("Bob Reader");
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  // The initial run published the designs; the story design sealed theme corporate 1.0.0.
  assert.deepEqual(await designCounts(s.db), { published: 3, defaults: 0 });
  const [story, ...moreStories] = await documentsTitled(s.db, "corporate");
  assert.deepEqual(moreStories, []);
  assert.deepEqual(await themeRecordOf(s.db, story.publication_id), {
    theme_name: "corporate",
    theme_version: "1.0.0",
  });
  const gailActor = await s.identity.authenticate({ sessionToken: gail.token });
  const bobActor = await s.identity.authenticate({ sessionToken: bob.token });
  const restart = (store, logs, designSeed) =>
    createStarterContentServices({
      store,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root: s.root,
      logger: (entry) => logs.push(entry),
      ...(designSeed ? { designSeed } : {}),
    });

  // Someone who is not an administrator writes nothing: a Public read and a delivery.
  const untouched = await contentCounts(s.db);
  assert.equal((await s.get(bob, "/api/v1/public")).status, 200);
  const first = countedStore(s.pgStore);
  const firstLogs = [];
  let seeds = 0;
  const firstProcess = restart(first.store, firstLogs, (options) => {
    seeds++;
    return seedStarterDesigns(options);
  });
  assert.deepEqual(await firstProcess.deliverNew({ actor: bobActor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal(first.counts.transactions, 0);
  assert.equal(seeds, 0);
  assert.deepEqual(await contentCounts(s.db), untouched);
  assert.deepEqual(await designCounts(s.db), { published: 3, defaults: 0 });

  // A seed that fails is logged once and not retried on the next read of that process.
  const failing = countedStore(s.pgStore);
  const failingLogs = [];
  let failures = 0;
  const failingProcess = restart(failing.store, failingLogs, async () => {
    failures++;
    throw new StoreError("unavailable");
  });
  assert.deepEqual(await failingProcess.deliverNew({ actor: gailActor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal(failures, 1);
  assert.deepEqual(
    failingLogs.filter((e) => e.event === "starter-designs-failed"),
    [{ event: "starter-designs-failed", code: "unavailable" }],
  );
  const afterFailure = { ...failing.counts };
  assert.deepEqual(await failingProcess.deliverNew({ actor: gailActor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal(failures, 1);
  assert.deepEqual(failing.counts, afterFailure);
  assert.equal(
    failingLogs.filter((e) => e.event === "starter-designs-failed").length,
    1,
  );
  assert.deepEqual(await designCounts(s.db), { published: 3, defaults: 0 });

  // The first administrator's read seeds once: the published designs reused, three defaults.
  assert.deepEqual(await firstProcess.deliverNew({ actor: gailActor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal(seeds, 1);
  assert.deepEqual(await designCounts(s.db), { published: 3, defaults: 3 });
  const seeded = firstLogs.filter((e) => e.event === "starter-designs-seeded");
  assert.equal(seeded.length, 1);
  assert.deepEqual(
    seeded[0].items.map((i) => i.result),
    ["existing", "existing", "existing"],
  );
  assert.deepEqual(seeded[0].defaults, {
    theme: "recorded",
    "document-design": "recorded",
    "story-template": "recorded",
  });
  // A second administrator read in that process touches the store no more.
  const afterSeed = { ...first.counts };
  assert.deepEqual(await firstProcess.deliverNew({ actor: gailActor }), {
    added: 0,
    skipped: "done",
  });
  assert.deepEqual(first.counts, afterSeed);
  assert.equal(seeds, 1);

  // A restart that finds all three defaults does no seed: one read, no write.
  const next = countedStore(s.pgStore);
  const nextLogs = [];
  let nextSeeds = 0;
  const nextProcess = restart(next.store, nextLogs, (options) => {
    nextSeeds++;
    return seedStarterDesigns(options);
  });
  assert.deepEqual(await nextProcess.deliverNew({ actor: gailActor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal(nextSeeds, 0);
  assert.deepEqual(next.counts, { reads: 1, transactions: 0 });
  assert.deepEqual(nextLogs, []);
  assert.deepEqual(await designCounts(s.db), { published: 3, defaults: 3 });
});

// DG-323 A2: a server holding the corporate story design at an earlier version starts the release that ships
// the shipped version (naming theme corporate) and the theme. While the theme is not published (the design
// seed failed, or it left the theme unpublished), the process does not republish the story
// design, whose theme record would be sealed without the theme; the next start publishes the
// theme and then appends the shipped version with its theme record.
test("DG-323: the shipped story design is republished only once its theme is published", async (t) => {
  const r = await corporateAt100(t);
  const { db, root, dir, pgStore } = r.s;
  await addStarterDesigns(root, dir);
  await writeFile(join(root, r.path), r.shipped);
  const restart = (logs, designSeed) =>
    createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: r.s.directory,
      administratorEvidence: r.s.groupSeam,
      root,
      logger: (entry) => logs.push(entry),
      ...(designSeed ? { designSeed } : {}),
    });
  const held = (logs) =>
    logs
      .filter((e) =>
        ["starter-designs-failed", "starter-templates-held"].includes(e.event),
      )
      .map((e) => e.event);

  // The seed fails: the republish is held for this process.
  const failedLogs = [];
  assert.deepEqual(
    await restart(failedLogs, async () => {
      throw new StoreError("unavailable");
    }).deliverNew({ actor: r.actor }),
    { added: 0, skipped: "done" },
  );
  assert.deepEqual(held(failedLogs), [
    "starter-designs-failed",
    "starter-templates-held",
  ]);
  assert.deepEqual(
    (await r.versions()).map(([, , version, current]) => [version, current]),
    [[EARLIER, true]],
  );
  // The seed runs but leaves the theme unpublished: held as well.
  const unpublishedLogs = [];
  assert.deepEqual(
    await restart(unpublishedLogs, async () => ({
      items: [],
      defaults: {},
      themesPublished: false,
    })).deliverNew({ actor: r.actor }),
    { added: 0, skipped: "done" },
  );
  assert.deepEqual(held(unpublishedLogs), ["starter-templates-held"]);
  assert.deepEqual(
    (await r.versions()).map(([, , version, current]) => [version, current]),
    [[EARLIER, true]],
  );

  // The next start publishes the theme, then appends the shipped version, which records it.
  const nextLogs = [];
  assert.deepEqual(await restart(nextLogs).deliverNew({ actor: r.actor }), {
    added: 0,
    skipped: "done",
  });
  assert.deepEqual(held(nextLogs), []);
  const versions = await r.versions();
  assert.deepEqual(
    versions.map(([, , version, current]) => [version, current]),
    [
      [EARLIER, false],
      [NEXT, true],
    ],
  );
  assert.deepEqual(await themeRecordOf(db, versions[1][0]), {
    theme_name: "corporate",
    theme_version: "1.0.0",
  });
  // DG-547: the release publishes the story design without a package proposal; the same
  // delivery ends with a package version that holds it.
  const packages = await packageTexts(db);
  assert.equal(packages.length, 2, packages.join("\n"));
  assert.match(packages[0], /^version: 1\.0\.0$/m);
  assert.ok(packages[0].includes(`corporate: ${EARLIER}`), packages[0]);
  assert.ok(packages[1].includes(`corporate: ${NEXT}`), packages[1]);
  assert.equal(await pgStore.read((tx) => designPackagesWaiting(tx)), false);
});

// DG-547: a theme package backfill that stopped part way is resumed by the next delivery of the
// same process; one that failed or wrote nothing waits for the next start.
test("DG-547: a delivery resumes a theme package backfill that stopped part way, and not one that failed", async (t) => {
  const s = await stack(t);
  await addStarterDesigns(s.root, s.dir, { story: true });
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  // The run publishes the designs; packages are the delivery's, after it.
  assert.deepEqual(await packageTexts(s.db), []);
  const actor = await s.identity.authenticate({ sessionToken: gail.token });
  const starting = (passes) => {
    const calls = [];
    const logs = [];
    const services = createStarterContentServices({
      store: s.pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root: s.root,
      logger: (entry) => logs.push(entry),
      packageBackfill: async (run) => {
        calls.push(run.actor.id);
        return passes[calls.length - 1](run);
      },
    });
    const deliver = async () =>
      assert.deepEqual(await services.deliverNew({ actor }), {
        added: 0,
        skipped: "done",
      });
    return { calls, logs, deliver };
  };

  const failing = starting([
    async () => {
      throw new StoreError("unavailable");
    },
  ]);
  await failing.deliver();
  await failing.deliver();
  assert.equal(failing.calls.length, 1);
  assert.deepEqual(
    failing.logs.filter((e) => e.event === "design-package-backfill-failed"),
    [{ event: "design-package-backfill-failed", code: "unavailable" }],
  );

  const partial = starting([
    // Its deadline passed after one version of another package.
    async () => ({ published: 1, complete: false, counts: {} }),
    backfillDesignPackages,
  ]);
  await partial.deliver();
  assert.equal(partial.calls.length, 1);
  assert.deepEqual(await packageTexts(s.db), []);
  await partial.deliver();
  assert.equal(partial.calls.length, 2);
  assert.equal((await packageTexts(s.db)).length, 1);
  // Complete: no further pass.
  await partial.deliver();
  assert.equal(partial.calls.length, 2);
});

// DG-263: the Atlas project the image stages (project file, about, releases
// written from the release notes, logo), copied into the suite's starter root.
async function addAtlasProject(root, dir) {
  const staged = join(dir, "staged");
  const paths = await stageStarterContent({
    from: fileURLToPath(new URL("../../", import.meta.url)),
    outDir: staged,
  });
  const files = paths.filter((p) => p.startsWith("projects/atlas/"));
  assert.ok(files.includes("projects/atlas/project.yaml"), paths.join());
  for (const path of files) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await copyFile(join(staged, path), join(root, path));
  }
  return readFile(join(staged, "projects/atlas/releases.md"), "utf8");
}
const ATLAS_KEY = "projects/atlas/project.yaml";
// The Projects board as someone signed in reads it.
async function atlasCards({ get }, who) {
  const answer = await get(who, "/api/v1/projects?archived=true");
  assert.equal(answer.status, 200, answer.body);
  return answer.json.items.filter((card) => card.slug === "atlas");
}
// The board shows Atlas, published, with its logo, tags and newest release;
// everyone signed in reads its published parts.
async function assertAtlasOnBoard(s, who, releases, ownerId) {
  const cards = await atlasCards(s, who);
  assert.equal(cards.length, 1, JSON.stringify(cards));
  const [atlas] = cards;
  assert.equal(atlas.name, "Atlas");
  assert.equal(atlas.type, "software");
  assert.equal(atlas.stage, "released");
  assert.equal(atlas.draft, false);
  assert.ok(atlas.publicationId, "the project is published");
  assert.deepEqual(atlas.tags, ATLAS_PROJECT_TAGS);
  assert.ok(atlas.lastRelease, "a newest release");
  assert.deepEqual(atlas.lastRelease, firstRelease(releases));
  // The logo is the pack's light slide logo; a pack that names none stages no logo.
  if (ATLAS_PROJECT_LOGO) {
    assert.ok(atlas.iconDocumentId, "the logo");
    const logo = await s.get(
      who,
      `/api/v1/documents/${atlas.iconDocumentId}/published`,
    );
    assert.equal(logo.status, 200, logo.body);
  } else assert.equal(atlas.iconDocumentId ?? null, null, "no logo");
  const resolved = await s.get(who, `/api/v1/projects/${atlas.documentId}`);
  assert.equal(resolved.status, 200, resolved.body);
  for (const title of [
    "About Atlas",
    "Atlas releases",
    ...(ATLAS_PROJECT_LOGO ? ["Atlas logo"] : []),
  ]) {
    const rows = await documentsTitled(s.db, title);
    assert.equal(rows.length, 1, title);
    assert.ok(rows[0].publication_id, `${title} is published`);
    assert.equal(rows[0].owner_id, ownerId, title);
  }
  // The project folder is a folder of Public › Projects.
  const { rows } = await s.db.query(
    "SELECT p.slot FROM folders f JOIN folders p ON p.id=f.parent_id WHERE f.id=$1",
    [atlas.folderId],
  );
  assert.deepEqual(rows, [{ slot: "public-projects" }]);
  return atlas;
}

test("DG-263: a new server's starter content puts Atlas on the Projects board, with its logo, tags and newest release, once", async (t) => {
  const s = await stack(t);
  const { db, root, dir, get, employee, drive, adminGroup, identity, pgStore } =
    s;
  const releases = await addAtlasProject(root, dir);
  const gail = await employee("Gail Admin", [groupId, adminGroup]),
    bob = await employee("Bob");
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.equal((await deliveries(db))[ATLAS_KEY], "delivered:published");
  await assertAtlasOnBoard(s, bob, releases, gail.id);

  // A second run, more reads and a new process add nothing.
  const before = await contentCounts(db);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  assert.deepEqual(
    await createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root,
    }).deliverNew({ actor }),
    { added: 0, skipped: "done" },
  );
  assert.deepEqual(await contentCounts(db), before);
  assert.equal((await atlasCards(s, bob)).length, 1);
});

test("DG-263: a server whose starter content completed before the Atlas project shipped gets it once, on an administrator's Public read", async (t) => {
  const holder = {};
  const logs = [];
  const s = await stack(t, { seed: legacySeed(holder), logs });
  const { db, root, dir, get, employee, drive, adminGroup, identity, pgStore } =
    s;
  holder.root = await legacyRelease(root, dir);
  const releases = await addAtlasProject(root, dir);
  const gail = await employee("Gail Admin", [groupId, adminGroup]),
    bob = await employee("Bob");
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.deepEqual(await atlasCards(s, bob), []);

  // Someone who is not an administrator changes nothing.
  const untouched = await contentCounts(db);
  assert.equal((await get(bob, "/api/v1/public")).status, 200);
  assert.deepEqual(await contentCounts(db), untouched);

  for (
    let visit = 0;
    (await deliveries(db))[ATLAS_KEY] !== "delivered:published";
    visit++
  ) {
    assert.ok(visit < 10, JSON.stringify(await deliveries(db)));
    const area = await get(gail, "/api/v1/public");
    assert.equal(area.status, 200, area.body);
  }
  await assertAtlasOnBoard(s, bob, releases, gail.id);
  assert.deepEqual(
    logs
      .filter((e) => e.event === "starter-item-added")
      .map((e) => [e.path, e.folder]),
    [[ATLAS_KEY, "Projects"]],
  );

  // Later reads and a new process add nothing.
  const before = await contentCounts(db);
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  assert.deepEqual(
    await createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root,
    }).deliverNew({ actor }),
    { added: 0, skipped: "done" },
  );
  assert.deepEqual(await contentCounts(db), before);
  assert.equal((await atlasCards(s, bob)).length, 1);
});

// DG-259: the active pack's starter products the image stages (groups, product files
// from their catalog entries, the entries' icons), copied into the suite's
// starter root.
async function addStarterProducts(root, dir) {
  const staged = join(dir, "staged-products");
  const paths = await stageStarterContent({
    from: fileURLToPath(new URL("../../", import.meta.url)),
    outDir: staged,
  });
  const files = paths.filter((p) => p.startsWith("products/"));
  for (const path of files) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await copyFile(join(staged, path), join(root, path));
  }
}
const PRODUCT_KEYS = PRODUCTS?.keys ?? [];
const productDeliveries = async (db) =>
  Object.fromEntries(
    Object.entries(await deliveries(db)).filter(([key]) =>
      key.startsWith("products/"),
    ),
  );
// The Products tree as someone signed in reads it: groups by name, products
// by slug with their entry, icon and children.
async function productTree({ get }, who) {
  const answer = await get(who, "/api/v1/products");
  assert.equal(answer.status, 200, answer.body);
  const shape = (node) =>
    node.group
      ? { group: node.name, children: node.children.map(shape) }
      : {
          slug: node.slug,
          catalog: node.catalog,
          icon: node.iconDocumentId ? "own" : null,
          children: node.children.map(shape),
        };
  return answer.json.tree.map(shape);
}
// (The automate product: its catalog icon fails the upload check, so it has
// no icon of its own and the entry's icon shows, owner 2026-10-31.)
const STARTER_PRODUCT_TREE = PRODUCTS?.tree ?? [];
// Every starter product and its own icon is published, owned by `ownerId`.
async function assertStarterProductsPublished(db, ownerId) {
  const { rows } = await db.query(
    `SELECT d.title,d.publication_id IS NOT NULL AS published,d.owner_id
       FROM documents d JOIN folders f ON f.id=d.folder_id
      WHERE d.title = ANY($1::text[]) AND d.deleted_at IS NULL ORDER BY d.title`,
    [PRODUCTS.titles],
  );
  assert.deepEqual(
    rows.map((r) => [r.title, r.published, r.owner_id === ownerId]),
    PRODUCTS.published.map((title) => [title, true, true]),
  );
}

// DG-259: an administrator's Public reads convert every catalog file into a
// Public/Catalog document (several reads when one request's write window
// ends first), so a later count measures the starter content alone.
async function convertCatalog(s, who) {
  const unconverted = () =>
    s.pgStore.read((tx) => tx.hostedCatalog.unconvertedSources({ tenantId }));
  for (let visit = 0; (await unconverted()).length > 0; visit++) {
    assert.ok(visit < 20, "the conversion never finished");
    assert.equal((await s.get(who, "/api/v1/public")).status, 200);
  }
}

test("DG-259: a new server's starter content puts the pack's starter products in Public › Products, bound to their entries, once", async (t) => {
  if (!PRODUCTS) return t.skip(noPackContent("starter products"));
  const s = await stack(t);
  // The release catalog its products bind (DG-258: a product names an entry that exists).
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  const { db, root, dir, get, employee, drive, adminGroup, identity, pgStore } =
    s;
  await addStarterProducts(root, dir);
  const gail = await employee("Gail Admin", [groupId, adminGroup]),
    bob = await employee("Bob");
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.deepEqual(
    await productDeliveries(db),
    Object.fromEntries(PRODUCT_KEYS.map((k) => [k, "delivered:published"])),
  );
  assert.deepEqual(await productTree(s, bob), STARTER_PRODUCT_TREE);
  await assertStarterProductsPublished(db, gail.id);
  // The groups and products are folders below Public › Products.
  const { rows: groups } = await db.query(
    "SELECT f.name FROM folders f JOIN folders p ON p.id=f.parent_id WHERE p.slot='public-products' ORDER BY f.name",
  );
  assert.deepEqual(
    groups.map((r) => r.name),
    PRODUCTS.groups,
  );

  // A second run, more reads and a new process deliver nothing.
  await convertCatalog(s, gail);
  const before = await contentCounts(db);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  assert.deepEqual(
    await createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root,
    }).deliverNew({ actor }),
    { added: 0, skipped: "done" },
  );
  assert.deepEqual(await contentCounts(db), before);
  assert.deepEqual(await productTree(s, bob), STARTER_PRODUCT_TREE);
});

test("DG-259: a server whose starter content completed before the products shipped gets them once, on an administrator's Public read", async (t) => {
  if (!PRODUCTS) return t.skip(noPackContent("starter products"));
  const holder = {};
  const logs = [];
  const s = await stack(t, { seed: legacySeed(holder), logs });
  // The release catalog its products bind (DG-258: a product names an entry that exists).
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  const { db, root, dir, get, employee, drive, adminGroup, identity, pgStore } =
    s;
  holder.root = await legacyRelease(root, dir);
  await addStarterProducts(root, dir);
  const gail = await employee("Gail Admin", [groupId, adminGroup]),
    bob = await employee("Bob");
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.deepEqual(await productTree(s, bob), []);

  // Someone who is not an administrator changes nothing.
  const untouched = await contentCounts(db);
  assert.equal((await get(bob, "/api/v1/public")).status, 200);
  assert.deepEqual(await contentCounts(db), untouched);

  for (
    let visit = 0;
    Object.values(await productDeliveries(db)).filter(
      (v) => v === "delivered:published",
    ).length < PRODUCT_KEYS.length;
    visit++
  ) {
    assert.ok(visit < 20, JSON.stringify(await productDeliveries(db)));
    const area = await get(gail, "/api/v1/public");
    assert.equal(area.status, 200, area.body);
  }
  assert.deepEqual(await productTree(s, bob), STARTER_PRODUCT_TREE);
  await assertStarterProductsPublished(db, gail.id);
  assert.deepEqual(
    logs
      .filter((e) => e.event === "starter-item-added")
      .map((e) => [e.path, e.folder])
      .sort(),
    PRODUCT_KEYS.map((k) => [k, "Products"]),
  );

  // Later reads and a new process add nothing.
  await convertCatalog(s, gail);
  const before = await contentCounts(db);
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  assert.deepEqual(
    await createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root,
    }).deliverNew({ actor }),
    { added: 0, skipped: "done" },
  );
  assert.deepEqual(await contentCounts(db), before);
});

// DG-259: the tenant's source of the vendor whose entry the pack's startup
// correction appends (UPGRADE.vendor), and the same source with that entry
// (UPGRADE.entry) taken out or replaced, as a catalog seeded before the
// entry shipped (or edited by its maintainers) holds it.
const vendorSource = async (db) =>
  (
    await db.query(
      "SELECT source_text FROM hosted_catalog_sources WHERE tenant_id=$1 AND role='vendor' AND vendor=$2",
      [tenantId, UPGRADE.vendor],
    )
  ).rows[0].source_text;
async function setUpgradeEntrySource(db, replacement = "") {
  const text = await vendorSource(db);
  const block = catalogEntryText(text, UPGRADE.entry);
  assert.ok(
    block,
    `the release's ${UPGRADE.vendor} file has the ${UPGRADE.entry} entry`,
  );
  const body = text.replace(block, replacement);
  await db.query(
    "UPDATE hosted_catalog_sources SET source_text=$2,revision=$3 WHERE tenant_id=$1 AND role='vendor' AND vendor=$4",
    [tenantId, body, sourceRevision(body), UPGRADE.vendor],
  );
  return body;
}
const catalogReceipt = async (db) =>
  (
    await db.query(
      "SELECT official_cloud_entry_v1_at AS at,version::text FROM hosted_catalog_versions WHERE tenant_id=$1",
      [tenantId],
    )
  ).rows[0];
const vendorUpgrades = async (db) =>
  (
    await db.query(
      "SELECT old_text,new_text FROM hosted_catalog_history WHERE tenant_id=$1 AND action='upgrade' AND role='vendor' AND vendor=$2 ORDER BY version",
      [tenantId, UPGRADE.vendor],
    )
  ).rows;
// The published Public/Catalog file of one vendor (default: the upgrade's):
// its id, revision count and published text.
async function vendorCatalogFile(db, vendor = UPGRADE.vendor) {
  const { rows } = await db.query(
    "SELECT d.id,(SELECT count(*)::int FROM revisions x WHERE x.document_id=d.id) AS revisions,convert_from(v.source_bytes,'UTF8') AS text FROM catalog_registrations g JOIN documents d ON d.id=g.document_id JOIN publications p ON p.id=d.publication_id JOIN revisions v ON v.id=p.revision_id WHERE g.role='vendor' AND g.vendor=$1",
    [vendor],
  );
  assert.equal(rows.length, 1);
  return rows[0];
}
// The upgrade entry's text in the pack's release vendor file.
const upgradeEntryBlock = async () =>
  catalogEntryText(
    await readFile(packFile(UPGRADE.vendorFile), "utf8"),
    UPGRADE.entry,
  );

test("DG-259: the startup correction gives an unconverted vendor file seeded before the pack's upgrade entry that entry once, keeps one already there, and a fresh catalog gets only its receipt", async (t) => {
  if (!UPGRADE) return t.skip(noPackContent("startup catalog entry upgrade"));
  const s = await stack(t);
  const { db } = s;
  // A fresh catalog already holds the entry: the receipt, no upgrade.
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  const fresh = await catalogReceipt(db);
  assert.ok(fresh.at);
  assert.deepEqual(await vendorUpgrades(db), []);
  assert.equal(hasCatalogEntry(await vendorSource(db), UPGRADE.entry), true);

  // A catalog seeded before it: the file without the entry, no receipt.
  const older = await setUpgradeEntrySource(db);
  await db.query(
    "UPDATE hosted_catalog_versions SET official_cloud_entry_v1_at=NULL WHERE tenant_id=$1",
    [tenantId],
  );
  assert.equal((await s.composed.seedCatalog()).seeded, false);
  const upgraded = await vendorSource(db);
  // The release text appended; every other byte as it was.
  assert.equal(upgraded, `${older}${await upgradeEntryBlock()}`);
  assert.deepEqual(await vendorUpgrades(db), [
    { old_text: older, new_text: upgraded },
  ]);
  const after = await catalogReceipt(db);
  assert.ok(after.at);
  assert.equal(BigInt(after.version), BigInt(fresh.version) + 1n);

  // A restart writes nothing.
  assert.equal((await s.composed.seedCatalog()).seeded, false);
  assert.deepEqual(await catalogReceipt(db), after);
  assert.equal(await vendorSource(db), upgraded);

  // A maintainer's own text of the entry is kept as it is.
  const custom = await setUpgradeEntrySource(db, UPGRADE.maintainerText);
  await db.query(
    "UPDATE hosted_catalog_versions SET official_cloud_entry_v1_at=NULL WHERE tenant_id=$1",
    [tenantId],
  );
  await s.composed.seedCatalog();
  assert.equal(await vendorSource(db), custom);
  assert.equal((await vendorUpgrades(db)).length, 1);
  assert.ok((await catalogReceipt(db)).at);
});

test("DG-259: on a converted catalog without the pack's upgrade entry, the starter products publish it once as the seeding administrator, and the product of that entry binds it", async (t) => {
  if (!PRODUCTS_AND_UPGRADE)
    return t.skip(noPackContent("starter products bound to an upgrade entry"));
  const s = await stack(t);
  const { db, root, dir, drive, employee, adminGroup } = s;
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  // Converted before the entry shipped: the receipt is set, the file lacks it.
  const older = await setUpgradeEntrySource(db);
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  await convertCatalog(s, gail);
  const before = await vendorCatalogFile(db);
  assert.equal(before.text, older);
  await addStarterProducts(root, dir);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.deepEqual(
    await productDeliveries(db),
    Object.fromEntries(PRODUCT_KEYS.map((k) => [k, "delivered:published"])),
  );
  // One server revision: the release text appended, nothing else changed.
  const after = await vendorCatalogFile(db);
  assert.equal(after.id, before.id);
  assert.equal(after.revisions, before.revisions + 1);
  assert.equal(after.text, `${older}${await upgradeEntryBlock()}`);
  // Every write of it is Gail's approval, marked as the starter products'.
  const audits = (
    await db.query(
      "SELECT actor_id,action,resource_id,details FROM audit WHERE details->>'from'='starter-products'",
    )
  ).rows;
  assert.ok(audits.length > 0);
  for (const audit of audits) {
    assert.equal(audit.action, "publication.approve");
    assert.equal(audit.actor_id, gail.id);
    assert.deepEqual(audit.details, {
      from: "starter-products",
      onBehalfOf: gail.id,
    });
  }
  assert.ok(audits.some((a) => a.resource_id === before.id));
  await assertStarterProductsPublished(db, gail.id);

  // Later runs write nothing.
  const counts = await contentCounts(db);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.equal((await s.get(gail, "/api/v1/public")).status, 200);
  assert.deepEqual(await contentCounts(db), counts);
  assert.equal((await vendorCatalogFile(db)).revisions, after.revisions);
});

test("DG-259: a converted catalog's own text of the upgrade entry is kept; the starter product binds it without a catalog write", async (t) => {
  if (!PRODUCTS_AND_UPGRADE)
    return t.skip(noPackContent("starter products bound to an upgrade entry"));
  const s = await stack(t);
  const { db, root, dir, drive, employee, adminGroup } = s;
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  // The release entry renamed: a file that does not validate is never converted.
  const ours = (await upgradeEntryBlock()).replace(...UPGRADE.rename);
  assert.notEqual(ours, await upgradeEntryBlock());
  const custom = await setUpgradeEntrySource(db, ours);
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  await convertCatalog(s, gail);
  const before = await vendorCatalogFile(db);
  assert.equal(before.text, custom);
  await addStarterProducts(root, dir);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  assert.deepEqual(
    await productDeliveries(db),
    Object.fromEntries(PRODUCT_KEYS.map((k) => [k, "delivered:published"])),
  );
  assert.deepEqual(await vendorCatalogFile(db), before);
  assert.deepEqual(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM audit WHERE details->>'from'='starter-products'",
      )
    ).rows[0].n,
    0,
  );
});

test("DG-259: a concurrent change to the upgrade vendor's catalog file skips the product of the upgrade entry without writing; the next administrator's Public read delivers it", async (t) => {
  if (!PRODUCTS_AND_UPGRADE)
    return t.skip(noPackContent("starter products bound to an upgrade entry"));
  const s = await stack(t);
  const { db, root, dir, drive, employee, adminGroup } = s;
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  await setUpgradeEntrySource(db);
  // The release carries the products from the start: the server reads its
  // starter files once, at the first Public read (the conversion's).
  await addStarterProducts(root, dir);
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  await convertCatalog(s, gail);
  const before = await vendorCatalogFile(db);
  // Another writer wins the race: the catalog file's next revision fails
  // as a duplicate (the store's `conflict`).
  await db.query(`CREATE FUNCTION dg259_conflict() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE unique_violation USING MESSAGE = 'dg259 concurrent catalog write'; END $$`);
  await db.query(
    `CREATE TRIGGER dg259_conflict BEFORE INSERT ON revisions FOR EACH ROW WHEN (NEW.document_id = '${before.id}'::uuid) EXECUTE FUNCTION dg259_conflict()`,
  );
  await drive(gail);
  const skipped = await productDeliveries(db);
  assert.equal(skipped[UPGRADE.productKey], undefined, JSON.stringify(skipped));
  assert.deepEqual(await vendorCatalogFile(db), before);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM folders f JOIN folders p ON p.id=f.parent_id WHERE f.name=$1",
        [UPGRADE.productFolder],
      )
    ).rows[0].n,
    0,
  );

  // The race is over: the next Public reads deliver it, once.
  await db.query("DROP TRIGGER dg259_conflict ON revisions");
  await db.query("DROP FUNCTION dg259_conflict()");
  for (
    let visit = 0;
    Object.values(await productDeliveries(db)).filter(
      (v) => v === "delivered:published",
    ).length < PRODUCT_KEYS.length;
    visit++
  ) {
    assert.ok(visit < 20, JSON.stringify(await productDeliveries(db)));
    assert.equal((await s.get(gail, "/api/v1/public")).status, 200);
  }
  const after = await vendorCatalogFile(db);
  assert.equal(after.revisions, before.revisions + 1);
  assert.equal(hasCatalogEntry(after.text, UPGRADE.entry), true);
  await assertStarterProductsPublished(db, gail.id);
});

// DG-259: the upgrade entry's audit rows the starter products wrote.
const starterProductAudits = async (db) =>
  (
    await db.query(
      "SELECT count(*)::int AS n FROM audit WHERE details->>'from'='starter-products'",
    )
  ).rows[0].n;

test("DG-259: a disabled starter seed publishes no upgrade entry: no starter files, or a Public read by someone who is not an administrator", async (t) => {
  if (!PRODUCTS_AND_UPGRADE)
    return t.skip(noPackContent("starter products bound to an upgrade entry"));
  const holder = {};
  const s = await stack(t, { seed: legacySeed(holder) });
  const { db, root, dir, drive, employee, adminGroup, identity, pgStore, get } =
    s;
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  // Converted before the entry shipped; the starter content completed
  // before the products did.
  const older = await setUpgradeEntrySource(db);
  const gail = await employee("Gail Admin", [groupId, adminGroup]),
    bob = await employee("Bob");
  await convertCatalog(s, gail);
  holder.root = await legacyRelease(root, dir);
  await addStarterProducts(root, dir);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  const before = await vendorCatalogFile(db);
  assert.equal(before.text, older);
  const counts = await contentCounts(db);

  // No starter files (a release without starter content): nothing is
  // pending, so nothing is delivered.
  const actor = await identity.authenticate({ sessionToken: gail.token });
  assert.deepEqual(
    await createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root: join(dir, "no-starter-content"),
    }).deliverNew({ actor }),
    { added: 0, skipped: "done" },
  );
  // Someone who is not an administrator reads Public: the seed does not run.
  assert.equal((await get(bob, "/api/v1/public")).status, 200);

  assert.deepEqual(await contentCounts(db), counts);
  assert.deepEqual(await vendorCatalogFile(db), before);
  assert.deepEqual(await productDeliveries(db), {});
  assert.equal(await starterProductAudits(db), 0);
});

test("DG-259: an already receipted tenant gets no upgrade entry: neither the startup correction nor the delivered starter products write the catalog again", async (t) => {
  if (!PRODUCTS_AND_UPGRADE)
    return t.skip(noPackContent("starter products bound to an upgrade entry"));
  const holder = {};
  const s = await stack(t, { seed: legacySeed(holder) });
  const { db, root, dir, drive, employee, adminGroup, get } = s;
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  // The startup correction's receipt is set: a restart leaves an
  // unconverted file without the entry as it is.
  assert.ok((await catalogReceipt(db)).at);
  const older = await setUpgradeEntrySource(db);
  const receipt = await catalogReceipt(db);
  assert.equal((await s.composed.seedCatalog()).seeded, false);
  assert.equal(await vendorSource(db), older);
  assert.deepEqual(await catalogReceipt(db), receipt);
  assert.deepEqual(await vendorUpgrades(db), []);

  // Converted; the starter products are recorded as delivered (an earlier
  // release delivered them): an administrator's Public reads publish nothing.
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  await convertCatalog(s, gail);
  holder.root = await legacyRelease(root, dir);
  await addStarterProducts(root, dir);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  for (const key of PRODUCT_KEYS)
    await db.query(
      "INSERT INTO starter_deliveries (tenant_id,item_key,state,outcome,delivered_at) VALUES ($1,$2,'delivered','baseline',clock_timestamp())",
      [tenantId, key],
    );
  const before = await vendorCatalogFile(db);
  assert.equal(before.text, older);
  // The legacy release's later starters are only recorded (`existing`,
  // `baseline`): no document, revision, publication or audit row.
  const { deliveries: _, ...counts } = await contentCounts(db);
  const products = await productDeliveries(db);
  for (let visit = 0; visit < 3; visit++)
    assert.equal((await get(gail, "/api/v1/public")).status, 200);
  const { deliveries: __, ...after } = await contentCounts(db);
  assert.deepEqual(after, counts);
  assert.deepEqual(await productDeliveries(db), products);
  assert.deepEqual(await vendorCatalogFile(db), before);
  assert.equal(await starterProductAudits(db), 0);
});

test("DG-259: the release's alias entry loses the upgrade entry's name as an alias, but a tenant's own alias entry keeps it through both the startup correction and the starter products", async (t) => {
  if (!PRODUCTS_AND_UPGRADE)
    return t.skip(noPackContent("starter products bound to an upgrade entry"));
  const aliasesOf = (text, key) => parseYaml(text)?.[key]?.aliases ?? [];
  const release = await readFile(packFile(UPGRADE.vendorFile), "utf8");
  const { aliasEntry, alias } = UPGRADE;
  assert.equal(aliasesOf(release, aliasEntry).includes(alias), false);
  assert.equal(parseYaml(release)[UPGRADE.entry].name, UPGRADE.name);
  // A tenant seeded from an older release: its alias entry has the alias
  // and the file has no upgrade entry.
  const OLD_ALIASES = UPGRADE.oldAliases;
  const NEW_ALIASES = UPGRADE.newAliases;
  async function olderTenant(db) {
    const without = await setUpgradeEntrySource(db);
    assert.ok(without.includes(NEW_ALIASES));
    const body = without.replace(NEW_ALIASES, OLD_ALIASES);
    await db.query(
      "UPDATE hosted_catalog_sources SET source_text=$2,revision=$3 WHERE tenant_id=$1 AND role='vendor' AND vendor=$4",
      [tenantId, body, sourceRevision(body), UPGRADE.vendor],
    );
    assert.equal(aliasesOf(body, aliasEntry).includes(alias), true);
    return body;
  }

  // Unconverted: the startup correction appends the upgrade entry only.
  const a = await stack(t);
  assert.equal((await a.composed.seedCatalog()).seeded, true);
  const oldA = await olderTenant(a.db);
  await a.db.query(
    "UPDATE hosted_catalog_versions SET official_cloud_entry_v1_at=NULL WHERE tenant_id=$1",
    [tenantId],
  );
  await a.composed.seedCatalog();
  const upgraded = await vendorSource(a.db);
  assert.equal(upgraded, `${oldA}${await upgradeEntryBlock()}`);
  assert.equal(aliasesOf(upgraded, aliasEntry).includes(alias), true);

  // Converted: the starter products' revision appends the upgrade entry only.
  const b = await stack(t);
  assert.equal((await b.composed.seedCatalog()).seeded, true);
  const oldB = await olderTenant(b.db);
  const gail = await b.employee("Gail Admin", [groupId, b.adminGroup]);
  await convertCatalog(b, gail);
  assert.equal((await vendorCatalogFile(b.db)).text, oldB);
  await addStarterProducts(b.root, b.dir);
  assert.equal((await b.drive(gail)).at(-1).json.state, "complete");
  const published = (await vendorCatalogFile(b.db)).text;
  assert.equal(published, `${oldB}${await upgradeEntryBlock()}`);
  assert.equal(aliasesOf(published, aliasEntry).includes(alias), true);
  assert.equal(
    (await productDeliveries(b.db))[UPGRADE.productKey],
    "delivered:published",
  );
});

// DG-259: the services a person creates a product from a catalog entry
// with, over the suite's database.
function fromCatalogServices(s) {
  const settings = { store: s.pgStore, tenantId };
  const administratorEvidence = s.groupSeam;
  const content = createContentServices({ ...settings, administratorEvidence });
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
  });
  // The composition's comparison with the release icons (product-catalog.mjs).
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    shippedIcon: shippedIconReader({
      loadEngine: () => import("../../.managed/content-engine.mjs"),
      releaseIcon: releaseIconReader(SHIPPED_ICON_ROOTS),
    }),
  });
  const projects = createProjectServices({
    ...settings,
    administratorEvidence,
    content,
    folders: createFolderServices({
      ...settings,
      directory: s.directory,
      administratorEvidence,
    }),
    reviewServices: review,
  });
  const images = createImageAssetServices({
    ...settings,
    administratorEvidence,
    contentServices: content,
    readServices: reads,
    byteStore: createDatabaseByteStore({ store: s.pgStore }),
  });
  return { content, reads, review, projects, images };
}
const publicProductsFolder = async (db) =>
  (await db.query("SELECT id FROM folders WHERE slot='public-products'"))
    .rows[0].id;
// The catalog entry a product is created from: the active pack's
// (`productEntry`), else a base entry with a built-in icon and no icon field,
// which exists under every pack.
const PRODUCT_ENTRY = EXPECT?.productEntry ?? {
  vendor: "aws",
  id: "lambda",
  help: "https://docs.aws.amazon.com/lambda/",
  icon: "aws/lambda.svg",
  iconRoot: "base",
};
// That entry with its built-in icon, as the create action reads it.
const answersEntry = async () => ({
  catalog: `catalog/${PRODUCT_ENTRY.vendor}/${PRODUCT_ENTRY.id}`,
  help: PRODUCT_ENTRY.help,
  icon: {
    bytes: new Uint8Array(
      await readFile(
        join(
          SHIPPED_ICON_ROOTS[PRODUCT_ENTRY.iconRoot === "pack" ? 1 : 0],
          PRODUCT_ENTRY.icon,
        ),
      ),
    ),
    declaredType: "image/svg+xml",
  },
});
// Proposes a document's head and approves it, as `actor`.
async function proposeAndApprove(review, actor, doc) {
  const proposal = await review.submit({
    actor,
    input: {
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: doc.headRevisionId,
      expectedPublicationId: doc.publicationId ?? null,
      summary: "DG-259 test.",
    },
    requestId: `it-${randomUUID()}`,
  });
  const current = await review.proposal({ actor, proposalId: proposal.id });
  return review.approve({
    actor,
    proposalId: proposal.id,
    input: {
      expectedPublicationId: doc.publicationId ?? null,
      submittedRevisionId: doc.headRevisionId,
      comment: "Approved.",
    },
    ifMatch: current.etag,
    idempotencyKey: randomUUID(),
    requestId: `it-${randomUUID()}`,
  });
}

test("DG-259: a failed icon step leaves a valid product without an icon reference that can be finished; a retry creates no second product", async (t) => {
  const s = await stack(t);
  // The release catalog its products bind (DG-258: a product names an entry that exists).
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  const { db, employee, drive, adminGroup, identity } = s;
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const { projects, images } = fromCatalogServices(s);
  const productsFolderId = await publicProductsFolder(db);
  const entry = await answersEntry();
  const input = {
    parentFolderId: productsFolderId,
    name: "Answers Trial",
    slug: "answers-trial",
  };
  let created;
  await assert.rejects(
    createProductFromCatalog({
      actor,
      input,
      entry,
      services: {
        projects,
        images: {
          createFromBytes: async () => {
            throw new StoreError("store-unavailable");
          },
        },
      },
      requestId: `it-${randomUUID()}`,
    }),
    (error) => {
      assert.equal(error.code, "store-unavailable");
      created = error.created;
      return true;
    },
  );
  assert.ok(created?.documentId, "the error names the created product");
  // The product is valid, names no icon and no entry yet; no icon document exists.
  const head = await projects.getProduct({
    actor,
    documentId: created.documentId,
  });
  assert.equal(head.value.product.defaults?.icon ?? null, null);
  assert.equal(head.value.product.catalog ?? null, null);
  const {
    rows: [headRow],
  } = await db.query(
    "SELECT convert_from(r.source_bytes,'UTF8') AS text,r.valid FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
    [created.documentId],
  );
  assert.equal(headRow.valid, true);
  assert.equal(inspectProfileDescriptor("product", headRow.text).valid, true);
  assert.doesNotMatch(headRow.text, /icon:|catalog:/);
  assert.deepEqual(await documentsTitled(db, "Answers Trial icon"), []);

  // A retry for the same entry is refused: the Public slug is taken.
  const before = await contentCounts(db);
  await assert.rejects(
    createProductFromCatalog({
      actor,
      input,
      entry,
      services: { projects, images },
      requestId: `it-${randomUUID()}`,
    }),
    { code: "product-slug-taken" },
  );
  assert.deepEqual(await contentCounts(db), before);
  assert.equal((await documentsTitled(db, "Answers Trial")).length, 1);

  // It stays editable: its maintainer finishes it.
  const finished = await finishProductFromCatalog({
    actor,
    product: created,
    name: input.name,
    entry,
    services: { projects, images },
    requestId: `it-${randomUUID()}`,
  });
  assert.equal(finished.icon, "own");
  const done = await projects.getProduct({
    actor,
    documentId: created.documentId,
  });
  assert.equal(
    done.value.product.defaults.icon.documentId,
    finished.iconDocumentId,
  );
  assert.equal(
    done.value.product.catalog.reference,
    `catalog/${PRODUCT_ENTRY.vendor}/${PRODUCT_ENTRY.id}`,
  );
});

test("DG-259: a product created from a catalog entry in Public is a draft naming its draft icon, without an error; publishing it publishes the icon with it (DG-315), without a catalog write for the entry's own icon", async (t) => {
  const s = await stack(t);
  // The release catalog its products bind (DG-258: a product names an entry that exists).
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  const { db, employee, drive, adminGroup, identity } = s;
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  // A converted catalog: a product's publication projects its icon into it.
  await convertCatalog(s, gail);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const { reads, review, projects, images } = fromCatalogServices(s);
  const head = (documentId) => reads.authoringDocument({ actor, documentId });

  // The create action's path: no publication step, no error.
  const made = await createProductFromCatalog({
    actor,
    input: {
      parentFolderId: await publicProductsFolder(db),
      name: "Answers Draft",
      slug: "answers-draft",
    },
    entry: await answersEntry(),
    services: { projects, images },
    requestId: `it-${randomUUID()}`,
  });
  assert.equal(made.icon, "own");
  assert.equal((await head(made.documentId)).publicationId, null);
  assert.equal((await head(made.iconDocumentId)).publicationId, null);
  const draft = await projects.getProduct({
    actor,
    documentId: made.documentId,
  });
  assert.equal(
    draft.value.product.defaults.icon.documentId,
    made.iconDocumentId,
  );
  assert.equal(
    draft.value.product.catalog.reference,
    `catalog/${PRODUCT_ENTRY.vendor}/${PRODUCT_ENTRY.id}`,
  );

  // Ruling 2026-10-31: its icon is the entry's shipped one, byte for byte,
  // so neither the icon's publication nor the product's gives the entry's
  // catalog file a revision.
  const catalogBefore = await vendorCatalogFile(db, PRODUCT_ENTRY.vendor);

  // DG-315 (owner decision 2026-11-05: a product is published with what it
  // contains): publishing the product publishes its draft icon with it, in
  // one approval, with no new save. Before, this was refused
  // (product-draft-default) until the icon was published and the product
  // saved again.
  await proposeAndApprove(review, actor, await head(made.documentId));
  assert.ok((await head(made.iconDocumentId)).publicationId);
  assert.ok((await head(made.documentId)).publicationId);
  assert.deepEqual(
    await vendorCatalogFile(db, PRODUCT_ENTRY.vendor),
    catalogBefore,
  );
  const published = await projects.getProduct({
    actor,
    documentId: made.documentId,
  });
  assert.equal(
    published.value.product.defaults.icon.documentId,
    made.iconDocumentId,
  );
});

test("DG-259: a product whose icon differs from the one its entry draws still projects it into the converted catalog, once", async (t) => {
  const s = await stack(t);
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  const { db, employee, drive, adminGroup, identity } = s;
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  await convertCatalog(s, gail);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const { content, reads, review, projects, images } = fromCatalogServices(s);
  const head = (documentId) => reads.authoringDocument({ actor, documentId });
  // The product entry, with an icon of its own instead of its shipped one.
  const shipped = await answersEntry();
  const bytes = new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#3a7"/></svg>',
  );
  assert.equal(
    Buffer.from(bytes).equals(Buffer.from(shipped.icon.bytes)),
    false,
  );
  const made = await createProductFromCatalog({
    actor,
    input: {
      parentFolderId: await publicProductsFolder(db),
      name: "Answers Other Icon",
      slug: "answers-other-icon",
    },
    entry: { ...shipped, icon: { bytes, declaredType: "image/svg+xml" } },
    services: { projects, images },
    requestId: `it-${randomUUID()}`,
  });
  assert.equal(made.icon, "own");
  const before = await vendorCatalogFile(db, PRODUCT_ENTRY.vendor);
  assert.equal(
    parseYaml(before.text)[PRODUCT_ENTRY.id].icon ?? null,
    null,
    "the entry draws its shipped icon",
  );
  // The icon's publication projects it (DG-258: an Image asset a Public
  // product draws); the product's own publication then finds it drawn.
  await proposeAndApprove(review, actor, await head(made.iconDocumentId));
  const current = await head(made.documentId);
  const {
    rows: [{ text }],
  } = await db.query(
    "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM revisions r WHERE r.id=$1",
    [current.headRevisionId],
  );
  await content.save({
    actor,
    documentId: made.documentId,
    input: {
      expectedRevisionId: current.headRevisionId,
      yaml: text,
      schemaVersion: "1",
      summary: "Pin the published icon.",
    },
    ifMatch: (await projects.getProduct({ actor, documentId: made.documentId }))
      .etag,
    requestId: `it-${randomUUID()}`,
  });
  await proposeAndApprove(review, actor, await head(made.documentId));
  assert.ok((await head(made.documentId)).publicationId);
  // One catalog revision: the entry now draws the product's own icon.
  const after = await vendorCatalogFile(db, PRODUCT_ENTRY.vendor);
  assert.equal(after.revisions, before.revisions + 1);
  assert.match(
    String(parseYaml(after.text)[PRODUCT_ENTRY.id].icon),
    /^custom\/[a-z0-9][a-z0-9-]*$/,
  );
});

// DG-323: a server whose corporate story design at an earlier version was published into Public › Templates (the
// releases before DG-323) starts the release that ships the current version. The first administrator's delivery
// moves that same document into Design › Story designs (its id, revisions and publications kept,
// never a new document), records the marker audit row once, and appends the shipped version. The starter story
// follows with no edit of its own. A second start does nothing, and a person who moves the design
// back to Templates afterwards is never overruled.
test("DG-323: an existing tenant's corporate story design is moved from Public > Templates to Design > Story designs, history kept, once", async (t) => {
  const holder = {};
  const s = await stack(t, { seed: legacySeed(holder) });
  const { db, root, dir, get, employee, drive, adminGroup, identity, pgStore } =
    s;
  holder.root = await legacyRelease(root, dir);
  const path = "templates/corporate.story-template.yaml";
  const shipped = nextRelease(await readFile(starterContentFile(path), "utf8"));
  assert.equal(versionOf(shipped), NEXT);
  const older = withVersion(shipped, EARLIER_MINOR);
  await writeFile(join(root, path), older);
  const deck = "templates/linear-deck.story.md";
  await copyFile(starterContentFile(deck), join(root, deck));
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  for (
    let visit = 0;
    !((await deliveries(db))[path] && (await deliveries(db))[deck]);
    visit++
  ) {
    assert.ok(visit < 10, JSON.stringify(await deliveries(db)));
    assert.equal((await get(gail, "/api/v1/public")).status, 200);
  }
  const [held, ...more] = await documentsTitled(db, "corporate");
  assert.deepEqual(more, []);
  // Where the releases before DG-323 placed it: directly in Public › Templates.
  const folderOf = async (slot) =>
    (await db.query("SELECT id FROM folders WHERE slot=$1", [slot])).rows[0].id;
  const templatesId = await folderOf("public-templates");
  await placedByOlderRelease(db, held.id, templatesId);
  assert.equal(
    (await documentsTitled(db, "corporate"))[0].slot,
    "public-templates",
  );
  const history = async () =>
    (
      await db.query(
        "SELECT (SELECT array_agg(id ORDER BY created_at, id) FROM revisions WHERE document_id=$1) AS revisions,(SELECT array_agg(id ORDER BY created_at, id) FROM publications WHERE document_id=$1) AS publications",
        [held.id],
      )
    ).rows[0];
  const earlier = await history();
  const markers = async () =>
    (
      await db.query(
        "SELECT resource_id,actor_id,details FROM audit WHERE action='admin.starter-design.move'",
      )
    ).rows;
  assert.deepEqual(await markers(), []);
  const versions = () =>
    pgStore
      .read((tx) => publishedTemplates(tx, "corporate"))
      .then((rows) => rows.map((p) => [p.documentId, p.version, p.current]));
  assert.deepEqual(await versions(), [[held.id, EARLIER_MINOR, true]]);
  const [story] = await documentsTitled(db, "Linear deck");
  const panel = async () => {
    const answer = await get(gail, `/api/v1/stories/${story.id}/template`);
    assert.equal(answer.status, 200, answer.body);
    return [answer.json.resolved?.version, answer.json.latest?.version];
  };
  assert.deepEqual(await panel(), [EARLIER_MINOR, EARLIER_MINOR]);

  // The release that ships the current version.
  await writeFile(join(root, path), shipped);
  const before = await contentCounts(db);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const restart = () =>
    createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root,
    });
  assert.deepEqual(await restart().deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  const after = await contentCounts(db);
  // A move and an append: no document, one revision, one publication, no delivery row.
  assert.deepEqual(
    [after.documents, after.revisions, after.publications, after.deliveries],
    [
      before.documents,
      before.revisions + 1,
      before.publications + 1,
      before.deliveries,
    ],
  );
  const [row, ...others] = await documentsTitled(db, "corporate");
  assert.deepEqual(others, []);
  assert.equal(row.id, held.id, "the same document, moved");
  assert.equal(row.slot, "design-stories");
  const kept = await history();
  assert.deepEqual(
    kept.revisions.slice(0, -1),
    earlier.revisions,
    "earlier revisions kept",
  );
  assert.deepEqual(
    kept.publications.slice(0, -1),
    earlier.publications,
    "earlier publications kept",
  );
  assert.deepEqual(await versions(), [
    [held.id, EARLIER_MINOR, false],
    [held.id, NEXT, true],
  ]);
  const [marker, ...moreMarkers] = await markers();
  assert.deepEqual(moreMarkers, []);
  assert.equal(marker.resource_id, held.id);
  assert.equal(marker.actor_id, gail.id);
  assert.deepEqual(marker.details, {
    path,
    fromFolderId: templatesId,
    toFolderId: await folderOf("design-stories"),
  });
  assert.deepEqual(await panel(), [NEXT, NEXT]);

  // A second start and another read change nothing.
  assert.deepEqual(await restart().deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal((await get(gail, "/api/v1/public")).status, 200);
  assert.deepEqual(await contentCounts(db), after);

  // Someone moves it back to Templates: the next start leaves it there.
  await placedIn(db, held.id, templatesId);
  const back = await contentCounts(db);
  assert.deepEqual(await restart().deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal(
    (await documentsTitled(db, "corporate"))[0].slot,
    "public-templates",
  );
  assert.deepEqual(await contentCounts(db), back);
  assert.equal((await markers()).length, 1);
});

// DG-323, ruled for live tenants: the corporate design delivered under its pre-rename key, at an
// older version, in Public › Templates. The start that ships the current version records the current key as
// existing, moves the same document to Design › Story designs (revisions and publications kept),
// marks it once and appends the shipped version. A later start does nothing, and a manual move back stands.
test("DG-323: a live tenant's pre-rename corporate design is moved to Design > Story designs and patched, history kept, once", async (t) => {
  const holder = {};
  const s = await stack(t, { seed: legacySeed(holder) });
  const { db, root, dir, get, employee, drive, adminGroup, identity, pgStore } =
    s;
  holder.root = await legacyRelease(root, dir);
  const formerPath = "templates/corporate.presentation-template.yaml";
  const path = "templates/corporate.story-template.yaml";
  const shipped = nextRelease(await readFile(starterContentFile(path), "utf8"));
  const older = withVersion(shipped, EARLIER_MINOR);
  assert.notEqual(older, shipped);
  await writeFile(join(root, formerPath), older);
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  assert.equal((await drive(gail)).at(-1).json.state, "complete");
  for (let visit = 0; !(await deliveries(db))[formerPath]; visit++) {
    assert.ok(visit < 10, JSON.stringify(await deliveries(db)));
    assert.equal((await get(gail, "/api/v1/public")).status, 200);
  }
  const [held, ...more] = await documentsTitled(db, "corporate");
  assert.deepEqual(more, []);
  const folderOf = async (slot) =>
    (await db.query("SELECT id FROM folders WHERE slot=$1", [slot])).rows[0].id;
  const templatesId = await folderOf("public-templates");
  // Where the release of its time placed it.
  await placedByOlderRelease(db, held.id, templatesId);
  const history = async () =>
    (
      await db.query(
        "SELECT (SELECT array_agg(id ORDER BY created_at, id) FROM revisions WHERE document_id=$1) AS revisions,(SELECT array_agg(id ORDER BY created_at, id) FROM publications WHERE document_id=$1) AS publications",
        [held.id],
      )
    ).rows[0];
  const earlier = await history();
  const markers = async () =>
    (
      await db.query(
        "SELECT resource_id,details FROM audit WHERE action='admin.starter-design.move'",
      )
    ).rows;
  const versions = () =>
    pgStore
      .read((tx) => publishedTemplates(tx, "corporate"))
      .then((rows) => rows.map((p) => [p.documentId, p.version, p.current]));
  assert.deepEqual(await versions(), [[held.id, EARLIER_MINOR, true]]);

  // The release that renamed the file and ships the current version.
  await rm(join(root, formerPath));
  await writeFile(join(root, path), shipped);
  const before = await contentCounts(db);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const restart = () =>
    createStarterContentServices({
      store: pgStore,
      tenantId,
      directory: s.directory,
      administratorEvidence: s.groupSeam,
      root,
    });
  const restarted = restart();
  for (let round = 0; !(await deliveries(db))[path]; round++) {
    assert.ok(round < 10, JSON.stringify(await deliveries(db)));
    assert.equal((await restarted.deliverNew({ actor })).added, 0);
  }
  assert.equal((await deliveries(db))[path], "delivered:existing");
  assert.equal((await deliveries(db))[formerPath], "delivered:published");
  const after = await contentCounts(db);
  assert.deepEqual(
    [after.documents, after.revisions, after.publications],
    [before.documents, before.revisions + 1, before.publications + 1],
  );
  const [row, ...others] = await documentsTitled(db, "corporate");
  assert.deepEqual(others, []);
  assert.equal(row.id, held.id, "the same document, moved");
  assert.equal(row.slot, "design-stories");
  const kept = await history();
  assert.deepEqual(kept.revisions.slice(0, -1), earlier.revisions);
  assert.deepEqual(kept.publications.slice(0, -1), earlier.publications);
  assert.deepEqual(await versions(), [
    [held.id, EARLIER_MINOR, false],
    [held.id, NEXT, true],
  ]);
  const [marker, ...moreMarkers] = await markers();
  assert.deepEqual(moreMarkers, []);
  assert.equal(marker.resource_id, held.id);
  assert.deepEqual(marker.details, {
    path: formerPath,
    fromFolderId: templatesId,
    toFolderId: await folderOf("design-stories"),
  });

  // A later start changes nothing.
  assert.deepEqual(await restart().deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  assert.deepEqual(await contentCounts(db), after);

  // Someone moves it back to Templates: the next start leaves it there.
  await placedIn(db, held.id, templatesId);
  assert.deepEqual(await restart().deliverNew({ actor }), {
    added: 0,
    skipped: "done",
  });
  assert.equal(
    (await documentsTitled(db, "corporate"))[0].slot,
    "public-templates",
  );
  assert.deepEqual(await contentCounts(db), after);
});

// The first default of each kind, as it was recorded.
const firstDefaults = async (db) =>
  (
    await db.query(
      "SELECT f.kind,d.title,f.actor_id FROM design_defaults f JOIN documents d ON d.id=f.document_id ORDER BY f.kind,f.created_at",
    )
  ).rows.map((row) => [row.kind, row.title, row.actor_id]);
const shippedDefaults = (actorId) => [
  ["document-design", "Plain", actorId],
  ["story-template", "corporate", actorId],
  ["theme", "Corporate", actorId],
];

// DG-323: an administrator who adds the starter content and goes straight to Design finds the
// defaults: a fresh run through to complete records all three itself, with no Public read.
test("DG-323: a fresh tenant's completed starter run records the theme, document design and story design defaults once, with no Public read", async (t) => {
  const s = await stack(t);
  await addStarterDesigns(s.root, s.dir, { story: true });
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  const gailActor = await s.identity.authenticate({ sessionToken: gail.token });
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  assert.deepEqual(await firstDefaults(s.db), shippedDefaults(gailActor.id));
  assert.deepEqual(
    (
      await s.db.query(
        "SELECT count(*)::int AS n,count(DISTINCT details->>'kind')::int AS kinds FROM audit WHERE action='admin.design-defaults.seed'",
      )
    ).rows[0],
    { n: 3, kinds: 3 },
  );
  // The delivery on a later Public read finds them all and adds none.
  assert.equal((await s.get(gail, "/api/v1/public")).status, 200);
  assert.deepEqual(await firstDefaults(s.db), shippedDefaults(gailActor.id));
});

// DG-323: a paused batch is not a complete run: it records no default. A default recorded by then
// stands when the run does complete; only the missing kinds are added.
test("DG-323: a paused starter batch records no default, and the completed run replaces none", async (t) => {
  const s = await stack(t, { batchItems: 1 });
  await addStarterDesigns(s.root, s.dir, { story: true });
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  const gailActor = await s.identity.authenticate({ sessionToken: gail.token });
  const first = await s.send(gail, "POST", s.PATH);
  assert.equal(first.status, 202, first.body);
  assert.deepEqual(await designCounts(s.db), { published: 3, defaults: 0 });
  // An administrator chose a document design while the run was paused.
  await s.db.query(
    "INSERT INTO design_defaults(id,tenant_id,kind,document_id,actor_id,request_id) SELECT gen_random_uuid(),$1,'document-design',d.id,$2,'chosen-in-the-pause' FROM documents d WHERE d.kind='document-design' AND d.title='Whitepaper'",
    [tenantId, gailActor.id],
  );
  assert.deepEqual(await designCounts(s.db), { published: 3, defaults: 1 });
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  assert.deepEqual(await firstDefaults(s.db), [
    ["document-design", "Whitepaper", gailActor.id],
    ...shippedDefaults(gailActor.id).slice(1),
  ]);
});

// DG-323: a failure recording the defaults is logged and leaves the run complete; the delivery on
// a Public read stays the fallback and writes them.
test("DG-323: a starter run whose defaults fail stays complete, and a Public read records them", async (t) => {
  const logs = [];
  const s = await stack(t, {
    logs,
    seed: (options, seed) =>
      seed({
        ...options,
        designSeed: async (run) => {
          if (run.defaults === false) return seedStarterDesigns(run);
          throw new StoreError("unavailable");
        },
      }),
  });
  await addStarterDesigns(s.root, s.dir, { story: true });
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  const gailActor = await s.identity.authenticate({ sessionToken: gail.token });
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  assert.equal((await s.get(gail, s.PATH)).json.state, "complete");
  assert.deepEqual(await firstDefaults(s.db), []);
  assert.deepEqual(
    logs.filter((e) => e.event === "starter-designs-failed"),
    [{ event: "starter-designs-failed", code: "unavailable" }],
  );
  for (let visit = 0; !(await firstDefaults(s.db)).length; visit++) {
    assert.ok(visit < 10, "a Public read records the defaults");
    assert.equal((await s.get(gail, "/api/v1/public")).status, 200);
  }
  assert.deepEqual(await firstDefaults(s.db), shippedDefaults(gailActor.id));
});

/**
 * DG-682: an installation seeded before DG-323, after a release that makes a default count only in
 * the Design area: the starter's published story design `held` is the tenant's default story design
 * and lies in Public › Templates, without the move's marker. Nothing here reads Public, which would
 * start the move by itself; `move` runs it, over `store` when given.
 */
async function storyDesignBeforeMove(t) {
  const s = await stack(t);
  await addStarterDesigns(s.root, s.dir, { story: true });
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  const actor = await s.identity.authenticate({ sessionToken: gail.token });
  const { db, pgStore } = s;
  const KEY = "templates/corporate.story-template.yaml";
  assert.equal((await deliveries(db))[KEY], "delivered:published");
  const [held, ...more] = await documentsTitled(db, "corporate");
  assert.deepEqual(more, []);
  const folderOf = async (slot) =>
    (await db.query("SELECT id FROM folders WHERE slot=$1", [slot])).rows[0].id;
  const templates = await folderOf("public-templates"),
    stories = await folderOf("design-stories"),
    // Another shared place everyone reads, outside the Design area.
    examples = await folderOf("public-examples");
  const settings = {
    store: pgStore,
    tenantId,
    administratorEvidence: s.groupSeam,
  };
  const home = (
    await createFolderServices({
      ...settings,
      directory: s.directory,
    }).ensurePersonalRoot({ actor, requestId: randomUUID() })
  ).value.id;
  await placedByOlderRelease(db, held.id, templates);
  const files = await readStarterContent(s.root);
  const moves = createMoveServices(settings);
  return {
    ...s,
    gail,
    actor,
    settings,
    KEY,
    held: held.id,
    templates,
    stories,
    examples,
    place: (folderId, id = held.id) => placedIn(db, id, folderId),
    beforeMove: () => placedByOlderRelease(db, held.id, templates),
    placeOf: async () =>
      (await db.query("SELECT folder_id FROM documents WHERE id=$1", [held.id]))
        .rows[0].folder_id,
    defaults: () => pgStore.read((tx) => tx.designRecords.defaults(tenantId)),
    async default() {
      return (await this.defaults())["story-template"];
    },
    generation: () =>
      pgStore.read((tx) => tx.designChanges.generation({ tenantId })),
    markers: async () =>
      (
        await db.query(
          "SELECT count(*)::int AS n FROM audit WHERE action=$1 AND resource_id=$2",
          [STORY_DESIGN_MOVE_AUDIT_ACTION, held.id],
        )
      ).rows[0].n,
    // The move as a start runs it: what it says of the one story design.
    move: async (store = pgStore) => {
      const { items } = await moveStarterStoryDesigns({
        ...settings,
        store,
        directory: s.directory,
        actor,
        files,
        folderIds: { templates },
      });
      assert.deepEqual(
        items.map((item) => item.path),
        [KEY],
      );
      return items[0].result;
    },
    // A person's move, as the browser makes it: preview, then commit.
    async moveByHand(destinationFolderId) {
      const preview = await moves.preview({
        actor,
        kind: "document",
        resourceId: held.id,
        destinationFolderId,
        requestId: randomUUID(),
      });
      await moves.commit({
        actor,
        kind: "document",
        resourceId: held.id,
        ifMatch: preview.sourceEtag,
        requestId: randomUUID(),
        input: {
          previewId: preview.id,
          destinationFolderId,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: true,
        },
      });
    },
    // The status of saving a new story that names no design.
    save: async () =>
      (
        await s.send(gail, "POST", "/api/v1/stories", {
          body: {
            folderId: home,
            title: `Story ${randomUUID()}`,
            yaml: "---\nkind: customer-pitch\ntitle: A story\ncustomer: Example\n---\n\n--- {#s-a layout=section}\n# A story\n",
          },
        })
      ).status,
    // The documents named by the design notices `run` sends.
    notices: async (run) => {
      const { last } = (
        await db.query(
          "SELECT coalesce(max(sequence),0)::text AS last FROM event_outbox",
        )
      ).rows[0];
      await run();
      return (
        await db.query(
          "SELECT resource_id FROM event_outbox WHERE type='design.changed' AND sequence>$1::bigint ORDER BY sequence",
          [last],
        )
      ).rows.map((row) => row.resource_id);
    },
    // A state to start from that the guards refuse as a change.
    fixture: async (sql, params) => {
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      const { rowCount } = await db.query(sql, params);
      await db.query("COMMIT");
      assert.equal(rowCount, 1);
    },
  };
}

// DG-682: until the starter has moved its story design, the design stays the default where it lies,
// so a story that names none still saves, also when a start's move has to wait (`waiting`) and the
// next start makes it. The waiting here is a real refusal: the design changes between the move's preview and its commit. (The lockout check cannot refuse this
// move: only diagrams, components, images and stories are used by other documents' pins.)
test("DG-682: the starter's story design is the default where it lies while its move waits, a story naming no design saves, and the next start moves it", async (t) => {
  const s = await storyDesignBeforeMove(t);
  assert.equal(await s.placeOf(), s.templates);
  assert.equal(await s.default(), s.held);
  assert.equal(await s.save(), 201);

  let changed = false;
  const raced = new Proxy(s.pgStore, {
    get(target, prop) {
      if (prop === "transaction")
        return async (...args) => {
          const previewed = await s.db.query(
            "SELECT 1 FROM move_previews WHERE resource_id=$1",
            [s.held],
          );
          if (!changed && previewed.rowCount) {
            changed = true;
            await s.fixture(
              "UPDATE documents SET version=version+1 WHERE id=$1",
              [s.held],
            );
          }
          return target.transaction(...args);
        };
      const value = target[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  assert.equal(await s.move(raced), "waiting");
  assert.ok(changed);
  assert.equal(await s.placeOf(), s.templates);
  assert.equal(await s.markers(), 0);
  assert.equal(await s.default(), s.held);
  assert.equal(await s.save(), 201);

  // The next start, with nothing in its way, moves it; the default stays the same.
  assert.equal(await s.move(), "moved");
  assert.equal(await s.placeOf(), s.stories);
  assert.equal(await s.markers(), 1);
  assert.equal(await s.default(), s.held);
  assert.equal(await s.save(), 201);
});

// DG-682: someone moved it elsewhere before the start: left alone, and still the default.
test("DG-682: the starter's story design that someone moved elsewhere stays the default there, and a story naming no design saves", async (t) => {
  const s = await storyDesignBeforeMove(t);
  await s.place(s.examples);
  assert.equal(await s.move(), "elsewhere");
  assert.equal(await s.placeOf(), s.examples);
  assert.equal(await s.markers(), 0);
  assert.equal(await s.default(), s.held);
  assert.equal(await s.save(), 201);
});

// DG-682: the move into the Design area changes no default, so nobody is told of a change, whether
// the start moves the design or a person does, and also when an older default already lies in the
// area. The marker ends the exception: from then on the design counts only inside the area.
test("DG-682: moving the starter's story design into Design announces no change of the default; once marked, it counts only inside the area", async (t) => {
  const s = await storyDesignBeforeMove(t);
  assert.deepEqual(
    await s.notices(async () => assert.equal(await s.move(), "moved")),
    [],
  );
  assert.equal(await s.placeOf(), s.stories);
  assert.equal(await s.markers(), 1);
  assert.equal(await s.default(), s.held);
  assert.equal(await s.save(), 201);

  // Marked and outside the area again: no default, so a story naming none is refused.
  await s.place(s.templates);
  assert.equal(await s.move(), "existing");
  assert.equal(await s.default(), null);
  assert.equal(await s.save(), 422);

  // An older default inside the area stands below the starter's design, which still counts before
  // its move: neither move changes the default.
  const lesser = (
    await createContentServices(s.settings).createTemplate({
      actor: s.actor,
      folderId: s.stories,
      title: "lesser",
      manifest: (
        await readFile(
          new URL(
            "../../tests/fixtures/design/corporate.story-template.yaml",
            import.meta.url,
          ),
          "utf8",
        )
      ).replace(/^template: corporate$/m, "template: lesser"),
      requestId: randomUUID(),
    })
  ).value.id;
  await s.db.query(
    "INSERT INTO design_defaults(id,tenant_id,kind,document_id,actor_id,request_id,created_at) VALUES(gen_random_uuid(),$1,'story-template',$2,$3,'chose-lesser','2026-01-01T00:00:00Z')",
    [tenantId, lesser, s.actor.id],
  );
  assert.equal(await s.default(), lesser);
  await s.beforeMove();
  assert.equal(await s.default(), s.held);
  assert.deepEqual(
    await s.notices(async () => assert.equal(await s.move(), "moved")),
    [],
  );
  assert.equal(await s.default(), s.held);
  await s.beforeMove();
  assert.deepEqual(await s.notices(() => s.moveByHand(s.stories)), []);
  assert.equal(await s.placeOf(), s.stories);
  assert.equal(await s.markers(), 0);
  assert.equal(await s.default(), s.held);

  // Only the marker is written: no document and no folder changes, and the generation still does,
  // since from here on moving the design out ends the default.
  const unmarked = await s.generation();
  assert.equal(await s.generation(), unmarked);
  await s.pgStore.transaction((tx) =>
    tx.audit.append({
      actorId: s.actor.id,
      action: STORY_DESIGN_MOVE_AUDIT_ACTION,
      resourceId: s.held,
      requestId: randomUUID(),
      details: {},
    }),
  );
  assert.notEqual(await s.generation(), unmarked);
  assert.equal(await s.default(), s.held);
  await s.place(s.templates);
  assert.equal(await s.default(), lesser);

  // Marked, it is a design like any other: moving it back in makes it the default, which is told.
  assert.deepEqual(await s.notices(() => s.moveByHand(s.stories)), [s.held]);
  assert.equal(await s.default(), s.held);
});

// DG-682: only the story design the starter itself published counts outside the area.
test("DG-682: a design the starter did not publish, and a shipped theme, count as the default only inside the Design area", async (t) => {
  const s = await storyDesignBeforeMove(t);
  assert.equal(await s.default(), s.held);
  for (const outcome of ["existing", "baseline"]) {
    await s.fixture(
      "UPDATE starter_deliveries SET outcome=$1 WHERE item_key=$2",
      [outcome, s.KEY],
    );
    assert.equal(await s.default(), null, outcome);
    assert.equal(await s.save(), 422, outcome);
  }
  // Published under the key before the story rename, with the current key `existing`, as an
  // upgraded installation has it: the starter's.
  await s.fixture(
    "INSERT INTO starter_deliveries(tenant_id,item_key,state,outcome,document_id,delivered_at) VALUES($1,'templates/corporate.presentation-template.yaml','delivered','published',$2,clock_timestamp())",
    [tenantId, s.held],
  );
  assert.equal(await s.default(), s.held);
  assert.equal(await s.save(), 201);
  // No delivery at all: a person's design of the same kind.
  await s.fixture(
    "DELETE FROM starter_deliveries WHERE item_key='templates/corporate.presentation-template.yaml'",
  );
  await s.fixture("DELETE FROM starter_deliveries WHERE item_key=$1", [s.KEY]);
  assert.equal(await s.default(), null);
  assert.equal(await s.save(), 422);
  // Inside the area it counts, like every design.
  await s.place(s.stories);
  assert.equal(await s.default(), s.held);

  // The shipped theme outside the area, even with a delivery that says published.
  const { theme } = await s.defaults();
  assert.ok(theme);
  await s.fixture(
    "INSERT INTO starter_deliveries(tenant_id,item_key,state,outcome,document_id,delivered_at) VALUES($1,'templates/corporate.theme.yaml','delivered','published',$2,clock_timestamp())",
    [tenantId, theme],
  );
  await s.place(s.templates, theme);
  assert.equal((await s.defaults()).theme, null);
});

/** What a starter's document holds now: its revisions, its proposals and its live revision. */
const draftFacts = (db, documentId) => ({
  revisions: async () =>
    (
      await db.query(
        "SELECT actor_id,convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE document_id=$1 ORDER BY created_at,id",
        [documentId],
      )
    ).rows,
  proposals: async () =>
    (
      await db.query(
        "SELECT id,status,author_id,decision_actor_id,submitted_revision_id FROM proposals WHERE target_document_id=$1 ORDER BY created_at,id",
        [documentId],
      )
    ).rows,
  live: async () =>
    (
      await db.query(
        "SELECT p.revision_id,r.actor_id FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
        [documentId],
      )
    ).rows,
});

/**
 * A starter run Gail lost after its first batch, with "Plain example" already created by her:
 * her lease has ended, so Hank may take the run over.
 */
async function lostRunWithDraft(t, yaml = yamlOf("Plain example")) {
  const s = await stack(t, { batchItems: 1 });
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    hank = await s.employee("Hank Admin", [groupId, s.adminGroup]);
  assert.equal((await s.send(gail, "POST", s.PATH)).status, 202);
  const settings = { store: s.pgStore, tenantId };
  const administratorEvidence = s.groupSeam;
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const actor = await s.identity.authenticate({ sessionToken: gail.token });
  const folderId = (
    await s.db.query("SELECT id FROM folders WHERE slot='public-examples'")
  ).rows[0].id;
  const doc = (
    await content.create({
      actor,
      input: {
        folderId,
        title: "Plain example",
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: `it-${randomUUID()}`,
    })
  ).value;
  await s.db.query(
    "UPDATE starter_content SET lease_expires_at=clock_timestamp()-interval '1 second'",
  );
  return {
    s,
    gail,
    hank,
    actor,
    review,
    doc,
    ...draftFacts(s.db, doc.id),
  };
}

const LATER = "templates/later.yaml";
/** The delivery claim an interrupted attempt left on `key`, naming `documentId`, its lease ended. */
const lostClaim = (s, key, documentId) =>
  s.pgStore.transaction(async (tx) => {
    const claim = await tx.starterDeliveries.claim({
      tenantId,
      key,
      now: Date.now() - 60000,
      leaseMs: 1,
    });
    assert.ok(claim);
    assert.equal(
      await tx.starterDeliveries.attach({
        tenantId,
        key,
        token: claim.token,
        documentId,
      }),
      true,
    );
  });
/**
 * A delivery lost after it created "Later" (a file this release added): the run is complete, Gail's
 * document waits unpublished in Public › Templates, and the claim naming it has ended. Each
 * `deliver()` is a new server process with Hank's first Public read.
 */
async function lostDeliveryWithDraft(t, yaml = yamlOf("Later")) {
  const s = await stack(t);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    hank = await s.employee("Hank Admin", [groupId, s.adminGroup]);
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  await writeFile(join(s.root, LATER), yamlOf("Later"));
  const settings = { store: s.pgStore, tenantId };
  const administratorEvidence = s.groupSeam;
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const actor = await s.identity.authenticate({ sessionToken: gail.token });
  const hankActor = await s.identity.authenticate({ sessionToken: hank.token });
  const folderId = (
    await s.db.query("SELECT id FROM folders WHERE slot='public-templates'")
  ).rows[0].id;
  const doc = (
    await content.create({
      actor,
      input: {
        folderId,
        title: "Later",
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: `it-${randomUUID()}`,
    })
  ).value;
  await lostClaim(s, LATER, doc.id);
  const deliver = (who = hankActor) =>
    createStarterContentServices({
      ...settings,
      directory: s.directory,
      administratorEvidence,
      root: s.root,
    }).deliverNew({ actor: who });
  const delivery = async () => (await deliveries(s.db))[LATER];
  return {
    s,
    gail,
    hank,
    actor,
    hankActor,
    review,
    doc,
    deliver,
    delivery,
    ...draftFacts(s.db, doc.id),
  };
}
const submitted = (review, actor, doc, summary) =>
  review.submit({
    actor,
    input: {
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: doc.headRevisionId,
      expectedPublicationId: null,
      summary,
    },
    requestId: `it-${randomUUID()}`,
  });

/** A new server process's first delivery as `actor`, with no Public read and so no catch-up. */
const deliverAlone = (s, actor, logs = null) =>
  createStarterContentServices({
    store: s.pgStore,
    tenantId,
    directory: s.directory,
    administratorEvidence: s.groupSeam,
    root: s.root,
    ...(logs ? { logger: (entry) => logs.push(entry) } : {}),
  }).deliverNew({ actor });
/** `who` decides proposal `proposalId`. */
const decided = async (review, who, proposalId, decision) =>
  review.decide({
    actor: who,
    proposalId,
    input: { decision, comment: "Not this." },
    ifMatch: (await review.proposal({ actor: who, proposalId })).etag,
    requestId: `it-${randomUUID()}`,
  });
/** `lostRunWithDraft`, with a proposal of the head in the starter's words a person decided. */
async function decidedStarter(t, decision) {
  const run = await lostRunWithDraft(t);
  const hankActor = await run.s.identity.authenticate({
    sessionToken: run.hank.token,
  });
  const first = await submitted(
    run.review,
    run.actor,
    run.doc,
    "Atlas starter content.",
  );
  await decided(
    run.review,
    decision === "withdraw" ? run.actor : hankActor,
    first.id,
    decision,
  );
  return {
    ...run,
    hankActor,
    first,
    text: yamlOf("Plain example"),
    path: "examples/plain.yaml",
  };
}

// The delivery path has its own call to the approval: it takes a lost delivery's document over as
// the run does, and adds no second document.
test("DG-323: a delivery resuming another administrator's unpublished starter saves its text as theirs and publishes it", async (t) => {
  const { s, gail, hank, deliver, delivery, revisions, proposals, live } =
    await lostDeliveryWithDraft(t);
  assert.deepEqual(await deliver(), { added: 1, skipped: null });
  const text = yamlOf("Later");
  assert.deepEqual(await revisions(), [
    { actor_id: gail.id, text },
    { actor_id: hank.id, text },
  ]);
  const [proposal, ...more] = await proposals();
  assert.deepEqual(more, []);
  assert.equal(proposal.status, "approved");
  assert.equal(proposal.author_id, hank.id);
  assert.deepEqual(
    (await live()).map((row) => row.actor_id),
    [hank.id],
  );
  assert.equal(await delivery(), "delivered:published");
  assert.equal((await documentsTitled(s.db, "Later")).length, 1);
  // A new process finds nothing left to do.
  assert.deepEqual(await deliver(), { added: 0, skipped: "done" });
});

// The delivery knows the starter's text: a proposal of other text in the starter's words stays open
// and its author's, at this start and the next.
test("DG-323: a delivery resuming a starter leaves a proposal of other text open, even in the starter's words", async (t) => {
  const edited = yamlOf(
    "Later",
    "  - id: mine\n    ref: catalog/aws/storage/simple-storage-service\n",
  );
  const {
    gail,
    actor,
    review,
    doc,
    deliver,
    delivery,
    revisions,
    proposals,
    live,
  } = await lostDeliveryWithDraft(t, edited);
  const proposal = await submitted(
    review,
    actor,
    doc,
    "Atlas starter content.",
  );
  for (const start of ["first start", "next start"]) {
    assert.deepEqual(await deliver(), { added: 0, skipped: null }, start);
    assert.deepEqual(await revisions(), [{ actor_id: gail.id, text: edited }]);
    assert.deepEqual(await proposals(), [
      {
        id: proposal.id,
        status: "submitted",
        author_id: gail.id,
        decision_actor_id: null,
        submitted_revision_id: doc.headRevisionId,
      },
    ]);
    assert.deepEqual(await live(), []);
    assert.equal(await delivery(), "delivering:null", start);
  }
});

// No proposal at all: another administrator's delivery must not fail on it at every Public read, and
// its author's must not publish it. The item is answered, so nothing repeats in that process.
test("DG-323: a delivery resuming a starter with other text and no proposal publishes nothing and does not fail", async (t) => {
  const edited = yamlOf(
    "Later",
    "  - id: mine\n    ref: catalog/aws/storage/simple-storage-service\n",
  );
  const { gail, actor, deliver, delivery, revisions, proposals, live } =
    await lostDeliveryWithDraft(t, edited);
  for (const who of [undefined, actor]) {
    assert.deepEqual(await deliver(who), { added: 0, skipped: null });
    assert.deepEqual(await revisions(), [{ actor_id: gail.id, text: edited }]);
    assert.deepEqual(await proposals(), []);
    assert.deepEqual(await live(), []);
    assert.equal(await delivery(), "delivering:null");
  }
});

// The fold's rule on the delivery path: a reviewer's decision stands at every delivery, and a person's
// publication ends the wait with that document recorded, nothing else written.
test("DG-323: a delivery does not propose a rejected starter again, and a person's publication ends the wait", async (t) => {
  const {
    gail,
    actor,
    hankActor,
    review,
    doc,
    deliver,
    delivery,
    revisions,
    proposals,
    live,
  } = await lostDeliveryWithDraft(t);
  const text = yamlOf("Later");
  const first = await submitted(review, actor, doc, "Atlas starter content.");
  await review.decide({
    actor: hankActor,
    proposalId: first.id,
    input: { decision: "reject", comment: "Not this." },
    ifMatch: (await review.proposal({ actor: hankActor, proposalId: first.id }))
      .etag,
    requestId: `it-${randomUUID()}`,
  });
  for (const start of ["first start", "next start"]) {
    assert.deepEqual(await deliver(), { added: 0, skipped: null }, start);
    assert.deepEqual(await revisions(), [{ actor_id: gail.id, text }]);
    assert.deepEqual(
      (await proposals()).map((p) => [p.id, p.status]),
      [[first.id, "rejected"]],
    );
    assert.deepEqual(await live(), []);
    assert.equal(await delivery(), "delivering:null", start);
  }
  const again = await submitted(review, actor, doc, "Proposed again.");
  await review.approve({
    actor: hankActor,
    proposalId: again.id,
    input: {
      expectedPublicationId: null,
      submittedRevisionId: doc.headRevisionId,
      comment: "Now it is fine.",
    },
    ifMatch: (await review.proposal({ actor: hankActor, proposalId: again.id }))
      .etag,
    idempotencyKey: randomUUID(),
    requestId: `it-${randomUUID()}`,
  });
  assert.deepEqual(await deliver(), { added: 1, skipped: null });
  assert.equal(await delivery(), "delivered:published");
  assert.deepEqual(await revisions(), [{ actor_id: gail.id, text }]);
  assert.equal((await proposals()).length, 2);
  assert.deepEqual(await live(), [
    { revision_id: doc.headRevisionId, actor_id: gail.id },
  ]);
});

// A linked starter's save names no selections: the new revision inherits the head's pins, so the
// takeover publishes what the seed would have, pinned to the part the run published.
test("DG-323: another administrator taking over an unpublished linked starter keeps its pin to the part", async (t) => {
  const s = await stack(t, { batchItems: 1 });
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    hank = await s.employee("Hank Admin", [groupId, s.adminGroup]);
  assert.equal((await s.send(gail, "POST", s.PATH)).status, 202);
  const [base] = await documentsTitled(s.db, "Base part");
  assert.ok(base?.publication_id, "the run's first batch published the part");
  const reference = "ws/components/base";
  const text = yamlOf("Uses base", `  - id: b\n    ref: ${reference}\n`);
  const settings = { store: s.pgStore, tenantId };
  const content = createContentServices({
    ...settings,
    administratorEvidence: s.groupSeam,
  });
  const actor = await s.identity.authenticate({ sessionToken: gail.token });
  const folderId = (
    await s.db.query("SELECT id FROM folders WHERE slot='public-templates'")
  ).rows[0].id;
  const doc = (
    await content.create({
      actor,
      input: {
        folderId,
        title: "Uses base",
        kind: "diagram",
        yaml: text,
        schemaVersion: "1",
        dependencySelections: [
          {
            kind: "diagram",
            reference,
            source: { type: "publication", publicationId: base.publication_id },
          },
        ],
      },
      requestId: `it-${randomUUID()}`,
    })
  ).value;
  await s.db.query(
    "UPDATE starter_content SET lease_expires_at=clock_timestamp()-interval '1 second'",
  );
  const done = (await s.drive(hank)).at(-1);
  assert.equal(done.status, 200, done.body);
  assert.deepEqual(done.json, { state: "complete", canAdd: false });

  const { revisions, proposals, live } = draftFacts(s.db, doc.id);
  assert.deepEqual(await revisions(), [
    { actor_id: gail.id, text },
    { actor_id: hank.id, text },
  ]);
  const [proposal, ...more] = await proposals();
  assert.deepEqual(more, []);
  assert.equal(proposal.status, "approved");
  assert.equal(proposal.author_id, hank.id);
  assert.deepEqual(
    (await live()).map((row) => row.actor_id),
    [hank.id],
  );
  const baseRevision = (
    await s.db.query("SELECT revision_id FROM publications WHERE id=$1", [
      base.publication_id,
    ])
  ).rows[0].revision_id;
  const pin = {
    reference,
    kind: "diagram",
    document_id: base.id,
    dependency_revision_id: baseRevision,
  };
  assert.deepEqual(
    (
      await s.db.query(
        "SELECT r.actor_id,x.reference,x.kind,x.document_id,x.dependency_revision_id FROM revisions r JOIN revision_dependencies x ON x.revision_id=r.id WHERE r.document_id=$1 AND x.reference=$2 ORDER BY r.created_at,r.id",
        [doc.id, reference],
      )
    ).rows,
    [
      { actor_id: gail.id, ...pin },
      { actor_id: hank.id, ...pin },
    ],
  );
});

/**
 * Gail's unfinished starter project: its card, and a part (`title`, from the shipped `file`) she
 * changed from the shipped text, or left as shipped with `change: ""`. Answers what a test checks
 * stayed as she left it.
 */
async function unfinishedAtlas(
  s,
  gail,
  {
    title = "About Atlas",
    file = "about.md",
    change = "\nEdited by a person.\n",
  } = {},
) {
  const { content, projects } = fromCatalogServices(s);
  const actor = await s.identity.authenticate({ sessionToken: gail.token });
  const created = await projects.createProject({
    actor,
    input: {
      parentFolderId: (
        await s.db.query("SELECT id FROM folders WHERE slot='public-projects'")
      ).rows[0].id,
      name: "Atlas",
      slug: "atlas",
      type: "software",
    },
    requestId: `it-${randomUUID()}`,
  });
  const edited = `${await readFile(join(s.root, "projects/atlas", file), "utf8")}${change}`;
  const part = (
    await content.create({
      actor,
      input: {
        folderId: created.value.folder.id,
        title,
        kind: "doc",
        yaml: edited,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: `it-${randomUUID()}`,
    })
  ).value;
  const projectId = created.value.document.id;
  const facts = draftFacts(s.db, part.id);
  // DG-317: the create stored every id-less heading with an id.
  const [{ text: stored }] = await facts.revisions();
  assertStoredWithIds(stored, edited);
  return {
    actor,
    projectId,
    part,
    text: stored,
    facts,
    untouched: async () => {
      assert.deepEqual(await facts.revisions(), [
        { actor_id: gail.id, text: stored },
      ]);
      assert.deepEqual(await facts.proposals(), []);
      assert.deepEqual(await facts.live(), []);
      assert.deepEqual(await draftFacts(s.db, projectId).live(), []);
    },
  };
}

/**
 * A plain reader reads the published project's About, published with `text`, and the project's
 * publication pins that publication.
 */
async function assertAboutShows(s, who, projectId, aboutId, text) {
  const resolved = await s.get(who, `/api/v1/projects/${projectId}`);
  assert.equal(resolved.status, 200, resolved.body);
  assert.equal(resolved.json.project.about.documentId, aboutId);
  const opened = await s.get(who, `/api/v1/documents/${aboutId}/published`);
  assert.equal(opened.status, 200, opened.body);
  const { rows } = await s.db.query(
    `SELECT convert_from(r.source_bytes,'UTF8') AS text, x.source_publication_id=a.publication_id AS pinned
       FROM documents a
       JOIN publications ap ON ap.id=a.publication_id
       JOIN revisions r ON r.id=ap.revision_id
       JOIN documents o ON o.id=$1
       JOIN publications op ON op.id=o.publication_id
       JOIN revision_dependencies x ON x.revision_id=op.revision_id AND x.reference=$2
      WHERE a.id=$3`,
    [projectId, `ws/${aboutId}`, aboutId],
  );
  assert.deepEqual(rows, [{ text, pinned: true }]);
}

// A project's Markdown parts have one shipped text: another text in one waits, and a start does not
// publish the project naming it. No Public read happens in these tests, so no catch-up ends the wait.
test("DG-323: a starter run leaves a starter project whose About holds other text unpublished", async (t) => {
  const s = await stack(t, { batchItems: 1 });
  await addAtlasProject(s.root, s.dir);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  assert.equal((await s.send(gail, "POST", s.PATH)).status, 202);
  assert.equal((await deliveries(s.db))[ATLAS_KEY], undefined);
  const { untouched } = await unfinishedAtlas(s, gail);
  const done = (await s.drive(gail)).at(-1);
  assert.equal(done.status, 200, done.body);
  assert.deepEqual(done.json, { state: "complete", canAdd: false });
  await untouched();
  assert.equal((await deliveries(s.db))[ATLAS_KEY], undefined);
});

test("DG-323: a delivery with no Public read leaves a starter project whose About holds other text unpublished, at each start", async (t) => {
  const s = await stack(t);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  await addAtlasProject(s.root, s.dir);
  const { actor, projectId, untouched } = await unfinishedAtlas(s, gail);
  await lostClaim(s, ATLAS_KEY, projectId);
  for (const start of ["first start", "next start"]) {
    assert.deepEqual(
      await createStarterContentServices({
        store: s.pgStore,
        tenantId,
        directory: s.directory,
        administratorEvidence: s.groupSeam,
        root: s.root,
      }).deliverNew({ actor }),
      { added: 0, skipped: null },
      start,
    );
    await untouched();
    assert.equal((await deliveries(s.db))[ATLAS_KEY], "delivering:null", start);
  }
});

// A released delivery holds no lease, so a Public read's catch-up publishes what the wait left. The
// file is finished first, so that is the whole project, showing the person's About.
test("DG-323: a Public read during a starter project's wait publishes the finished project with the person's About, and the next start leaves it", async (t) => {
  const s = await stack(t);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    bob = await s.employee("Bob");
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  const releases = await addAtlasProject(s.root, s.dir);
  const { actor, projectId, part, text } = await unfinishedAtlas(s, gail);
  await lostClaim(s, ATLAS_KEY, projectId);
  assert.equal((await s.get(gail, "/api/v1/public")).status, 200);
  await s.composed.publicCatchUpIdle();
  assert.equal((await deliveries(s.db))[ATLAS_KEY], "delivering:null");
  assert.deepEqual(await deliverAlone(s, actor), { added: 0, skipped: null });
  assert.equal((await deliveries(s.db))[ATLAS_KEY], "delivered:existing");
  await assertAtlasOnBoard(s, bob, releases, gail.id);
  await assertAboutShows(s, bob, projectId, part.id, text);
});

test("DG-323: a starter project waits on its releases part, its About already published, at each start", async (t) => {
  const s = await stack(t);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  await addAtlasProject(s.root, s.dir);
  const { actor, projectId, untouched } = await unfinishedAtlas(s, gail, {
    title: "Atlas releases",
    file: "releases.md",
  });
  await lostClaim(s, ATLAS_KEY, projectId);
  let published = null;
  for (const start of ["first start", "next start"]) {
    const logs = [];
    assert.deepEqual(
      await deliverAlone(s, actor, logs),
      { added: 0, skipped: null },
      start,
    );
    assert.deepEqual(
      logs.filter((entry) => entry.event === "starter-item-not-added"),
      [
        {
          event: "starter-item-not-added",
          path: ATLAS_KEY,
          result: "edited",
        },
      ],
      start,
    );
    await untouched();
    assert.equal((await deliveries(s.db))[ATLAS_KEY], "delivering:null", start);
    const [about, ...more] = await documentsTitled(s.db, "About Atlas");
    assert.deepEqual(more, [], start);
    assert.ok(about.publication_id, `${start}: the About is published`);
    assert.equal(about.publication_id, published ?? about.publication_id);
    published = about.publication_id;
  }
});

// A part on its shipped text with a decision against it: the part's own wait, in the project's words.
test("DG-323: a starter project waits on a part a person decided against, and proposes nothing", async (t) => {
  const s = await stack(t);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    hank = await s.employee("Hank Admin", [groupId, s.adminGroup]);
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  await addAtlasProject(s.root, s.dir);
  const { actor, projectId, part, text, facts } = await unfinishedAtlas(
    s,
    gail,
    { change: "" },
  );
  const { review } = fromCatalogServices(s);
  const first = await submitted(review, actor, part, "Atlas starter content.");
  await decided(
    review,
    await s.identity.authenticate({ sessionToken: hank.token }),
    first.id,
    "reject",
  );
  await lostClaim(s, ATLAS_KEY, projectId);
  const logs = [];
  assert.deepEqual(await deliverAlone(s, actor, logs), {
    added: 0,
    skipped: null,
  });
  assert.deepEqual(
    logs.filter((entry) => entry.event === "starter-item-not-added"),
    [
      {
        event: "starter-item-not-added",
        path: ATLAS_KEY,
        result: "decided",
      },
    ],
  );
  assert.deepEqual(await facts.revisions(), [{ actor_id: gail.id, text }]);
  assert.deepEqual(
    (await facts.proposals()).map((p) => [p.id, p.status]),
    [[first.id, "rejected"]],
  );
  assert.deepEqual(await facts.live(), []);
  assert.deepEqual(await draftFacts(s.db, projectId).live(), []);
  assert.equal((await deliveries(s.db))[ATLAS_KEY], "delivering:null");
});

test("DG-323: another administrator meeting a starter project's About with other text leaves it, and the project waits", async (t) => {
  const s = await stack(t);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    hank = await s.employee("Hank Admin", [groupId, s.adminGroup]);
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  await addAtlasProject(s.root, s.dir);
  const { projectId, untouched } = await unfinishedAtlas(s, gail);
  await lostClaim(s, ATLAS_KEY, projectId);
  const logs = [];
  assert.deepEqual(
    await deliverAlone(
      s,
      await s.identity.authenticate({ sessionToken: hank.token }),
      logs,
    ),
    { added: 0, skipped: null },
  );
  assert.deepEqual(
    logs.filter((entry) => entry.event === "starter-item-not-added"),
    [
      {
        event: "starter-item-not-added",
        path: ATLAS_KEY,
        result: "edited",
      },
    ],
  );
  await untouched();
  assert.equal((await documentsTitled(s.db, "About Atlas")).length, 1);
  assert.equal((await deliveries(s.db))[ATLAS_KEY], "delivering:null");
});

test("DG-323: a person publishing a starter project's waiting part lets the next start finish the project, with that text", async (t) => {
  const s = await stack(t);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    hank = await s.employee("Hank Admin", [groupId, s.adminGroup]),
    bob = await s.employee("Bob");
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  const releases = await addAtlasProject(s.root, s.dir);
  const { actor, projectId, part, text, facts } = await unfinishedAtlas(
    s,
    gail,
  );
  await lostClaim(s, ATLAS_KEY, projectId);
  assert.deepEqual(await deliverAlone(s, actor), { added: 0, skipped: null });
  assert.equal((await deliveries(s.db))[ATLAS_KEY], "delivering:null");

  const { review } = fromCatalogServices(s);
  const hankActor = await s.identity.authenticate({ sessionToken: hank.token });
  const proposal = await submitted(review, actor, part, "My own words.");
  await review.approve({
    actor: hankActor,
    proposalId: proposal.id,
    input: {
      expectedPublicationId: null,
      submittedRevisionId: part.headRevisionId,
      comment: "Fine.",
    },
    ifMatch: (
      await review.proposal({ actor: hankActor, proposalId: proposal.id })
    ).etag,
    idempotencyKey: randomUUID(),
    requestId: `it-${randomUUID()}`,
  });

  assert.deepEqual(await deliverAlone(s, actor), { added: 1, skipped: null });
  assert.equal((await deliveries(s.db))[ATLAS_KEY], "delivered:published");
  assert.deepEqual(await facts.revisions(), [{ actor_id: gail.id, text }]);
  assert.deepEqual(await facts.live(), [
    { revision_id: part.headRevisionId, actor_id: gail.id },
  ]);
  await assertAtlasOnBoard(s, bob, releases, gail.id);
  await assertAboutShows(s, bob, projectId, part.id, text);
});

// A run stopped between its submit and approval left an open proposal of this very head: the next
// run approves that one, by whichever administrator resumes, and adds no second one beside it.
test("DG-323: a starter interrupted between its submit and approval has that proposal approved, no stray one open", async (t) => {
  const { s, gail, hank, actor, review, doc, revisions, proposals, live } =
    await lostRunWithDraft(t);
  const proposal = await review.submit({
    actor,
    input: {
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: doc.headRevisionId,
      expectedPublicationId: null,
      summary: "Atlas starter content.",
    },
    requestId: `it-${randomUUID()}`,
  });
  const done = (await s.drive(hank)).at(-1);
  assert.equal(done.status, 200, done.body);
  assert.deepEqual(await proposals(), [
    {
      id: proposal.id,
      status: "approved",
      author_id: gail.id,
      decision_actor_id: hank.id,
      submitted_revision_id: doc.headRevisionId,
    },
  ]);
  assert.deepEqual(await revisions(), [
    { actor_id: gail.id, text: yamlOf("Plain example") },
  ]);
  assert.deepEqual(await live(), [
    { revision_id: doc.headRevisionId, actor_id: gail.id },
  ]);
});

// A proposal's revision must be its proposer's own, so Hank saves
// Gail's starter text again as his own revision instead of being refused at every start.
test("DG-323: another administrator taking over an unpublished starter saves its text as theirs and publishes it", async (t) => {
  const { s, gail, hank, revisions, proposals, live } =
    await lostRunWithDraft(t);
  const done = (await s.drive(hank)).at(-1);
  assert.equal(done.status, 200, done.body);
  assert.deepEqual(done.json, { state: "complete", canAdd: false });
  const text = yamlOf("Plain example");
  assert.deepEqual(await revisions(), [
    { actor_id: gail.id, text },
    { actor_id: hank.id, text },
  ]);
  const [proposal, ...more] = await proposals();
  assert.deepEqual(more, []);
  assert.equal(proposal.status, "approved");
  assert.equal(proposal.author_id, hank.id);
  assert.deepEqual(
    (await live()).map((row) => row.actor_id),
    [hank.id],
  );
});

// A draft whose text is not the starter's is a person's: the takeover does not replace it.
test("DG-323: a takeover leaves an unpublished draft with other text as its author wrote it", async (t) => {
  const edited = yamlOf(
    "Plain example",
    "  - id: mine\n    ref: catalog/aws/storage/simple-storage-service\n",
  );
  const { s, gail, hank, revisions, proposals, live } = await lostRunWithDraft(
    t,
    edited,
  );
  const done = (await s.drive(hank)).at(-1);
  assert.equal(done.status, 200, done.body);
  assert.deepEqual(done.json, { state: "complete", canAdd: false });
  assert.deepEqual(await revisions(), [{ actor_id: gail.id, text: edited }]);
  assert.deepEqual(await proposals(), []);
  assert.deepEqual(await live(), []);
});

// Her having written it does not make it the starter: without a proposal in the starter's words the
// head with other text is still hers: nothing is published, and a proposal of hers stays open.
for (const summary of [null, "My own words."])
  test(`DG-323: its author resuming a starter with other text and ${summary ? "a proposal in her own words" : "no proposal"} publishes nothing`, async (t) => {
    const edited = yamlOf(
      "Plain example",
      "  - id: mine\n    ref: catalog/aws/storage/simple-storage-service\n",
    );
    const { s, gail, actor, review, doc, revisions, proposals, live } =
      await lostRunWithDraft(t, edited);
    const proposal = summary
      ? await submitted(review, actor, doc, summary)
      : null;
    const done = (await s.drive(gail)).at(-1);
    assert.equal(done.status, 200, done.body);
    assert.deepEqual(done.json, { state: "complete", canAdd: false });
    assert.deepEqual(await revisions(), [{ actor_id: gail.id, text: edited }]);
    assert.deepEqual(
      await proposals(),
      proposal
        ? [
            {
              id: proposal.id,
              status: "submitted",
              author_id: gail.id,
              decision_actor_id: null,
              submitted_revision_id: doc.headRevisionId,
            },
          ]
        : [],
    );
    assert.deepEqual(await live(), []);
  });

// The starter's words on a proposal are no proof the seed wrote it: a head with other text stays
// its author's, undecided, whoever resumes the run and whichever words its proposal uses.
for (const resuming of ["another administrator", "its author"])
  test(`DG-323: ${resuming} resuming a starter leaves a proposal of other text open, even in the starter's words`, async (t) => {
    const edited = yamlOf(
      "Plain example",
      "  - id: mine\n    ref: catalog/aws/storage/simple-storage-service\n",
    );
    const { s, gail, hank, actor, review, doc, revisions, proposals, live } =
      await lostRunWithDraft(t, edited);
    const proposal = await review.submit({
      actor,
      input: {
        targetDocumentId: doc.id,
        submittedDocumentId: doc.id,
        submittedRevisionId: doc.headRevisionId,
        expectedPublicationId: null,
        summary: "Atlas starter content.",
      },
      requestId: `it-${randomUUID()}`,
    });
    const done = (await s.drive(resuming === "its author" ? gail : hank)).at(
      -1,
    );
    assert.equal(done.status, 200, done.body);
    assert.deepEqual(done.json, { state: "complete", canAdd: false });
    assert.deepEqual(await revisions(), [{ actor_id: gail.id, text: edited }]);
    assert.deepEqual(await proposals(), [
      {
        id: proposal.id,
        status: "submitted",
        author_id: gail.id,
        decision_actor_id: null,
        submitted_revision_id: doc.headRevisionId,
      },
    ]);
    assert.deepEqual(await live(), []);
  });

// Ruling on the fold, applied to a starter: a reviewer's decision against it stands. No start
// proposes it again, another administrator's takeover included, until it is published.
for (const [decision, status] of [
  ["reject", "rejected"],
  ["request-changes", "changes-requested"],
  ["withdraw", "withdrawn"],
])
  test(`DG-323: a starter proposal ${status} is not proposed again at the next start, and a person's publication ends the wait`, async (t) => {
    const {
      s,
      gail,
      hankActor,
      hank,
      actor,
      review,
      doc,
      first,
      text,
      path,
      revisions,
      proposals,
      live,
    } = await decidedStarter(t, decision);
    const unchanged = async () => {
      assert.deepEqual(await revisions(), [{ actor_id: gail.id, text }]);
      assert.deepEqual(
        (await proposals()).map((p) => [p.id, p.status, p.author_id]),
        [[first.id, status, gail.id]],
      );
      assert.deepEqual(await live(), []);
    };

    // The run ends complete, with the document as the reviewer left it.
    const done = (await s.drive(hank)).at(-1);
    assert.equal(done.status, 200, done.body);
    assert.deepEqual(done.json, { state: "complete", canAdd: false });
    await unchanged();

    // The delivery that follows finds that document and proposes nothing either. It runs alone:
    // a Public read would start the catch-up, whose outcome is the next test's.
    for (let visit = 0; !(await deliveries(s.db))[path]; visit++) {
      assert.ok(visit < 10, JSON.stringify(await deliveries(s.db)));
      await deliverAlone(s, hankActor);
    }
    assert.equal((await deliveries(s.db))[path], "delivered:existing");
    await unchanged();

    // A person proposes it again and a reviewer approves: published, nothing else written.
    const again = await submitted(review, actor, doc, "Proposed again.");
    const open = await review.proposal({
      actor: hankActor,
      proposalId: again.id,
    });
    await review.approve({
      actor: hankActor,
      proposalId: again.id,
      input: {
        expectedPublicationId: null,
        submittedRevisionId: doc.headRevisionId,
        comment: "Now it is fine.",
      },
      ifMatch: open.etag,
      idempotencyKey: randomUUID(),
      requestId: `it-${randomUUID()}`,
    });
    assert.deepEqual(await live(), [
      { revision_id: doc.headRevisionId, actor_id: gail.id },
    ]);
    assert.deepEqual(await revisions(), [{ actor_id: gail.id, text }]);
  });

// Public is readable by default (owner rule 2026-11-04), so a wait in Public ends at the one-time
// catch-up, a head a reviewer decided against included. The catch-up's publication is its own
// proposal, with no summary: it is not the starter proposed again.
for (const [decision, status] of [
  ["reject", "rejected"],
  ["request-changes", "changes-requested"],
  ["withdraw", "withdrawn"],
])
  test(`DG-323: a starter proposal ${status}, then a Public read: the catch-up publishes the author's text and the starter is not proposed again`, async (t) => {
    const { s, gail, hank, doc, first, text, path, revisions, live } =
      await decidedStarter(t, decision);
    assert.equal((await s.drive(hank)).at(-1).json.state, "complete");
    for (let visit = 0; !(await deliveries(s.db))[path]; visit++) {
      assert.ok(visit < 10, JSON.stringify(await deliveries(s.db)));
      assert.equal((await s.get(hank, "/api/v1/public")).status, 200);
    }
    await s.composed.publicCatchUpIdle();
    assert.equal((await deliveries(s.db))[path], "delivered:existing");
    assert.deepEqual(await live(), [
      { revision_id: doc.headRevisionId, actor_id: gail.id },
    ]);
    assert.deepEqual(await revisions(), [{ actor_id: gail.id, text }]);
    const { rows } = await s.db.query(
      "SELECT p.id,p.status,m.submission_summary,p.author_id FROM proposals p JOIN proposal_display_metadata m ON m.proposal_id=p.id WHERE p.target_document_id=$1 ORDER BY p.created_at,p.id",
      [doc.id],
    );
    assert.deepEqual(rows[0], {
      id: first.id,
      status,
      submission_summary: "Atlas starter content.",
      author_id: gail.id,
    });
    assert.deepEqual(
      rows
        .slice(1)
        .map((row) => [row.status, row.submission_summary, row.author_id]),
      [["approved", "", gail.id]],
    );
  });

// The title match of a first delivery does not ask whether the document it finds is published.
test("DG-323: a first delivery records a starter a completed run left with other text as existing, though it is unpublished", async (t) => {
  const edited = yamlOf(
    "Plain example",
    "  - id: mine\n    ref: catalog/aws/storage/simple-storage-service\n",
  );
  const { s, gail, hank, revisions, proposals, live } = await lostRunWithDraft(
    t,
    edited,
  );
  assert.equal((await s.drive(hank)).at(-1).json.state, "complete");
  const path = "examples/plain.yaml";
  assert.equal((await deliveries(s.db))[path], undefined);
  const hankActor = await s.identity.authenticate({ sessionToken: hank.token });
  assert.deepEqual(await deliverAlone(s, hankActor), {
    added: 0,
    skipped: null,
  });
  assert.equal((await deliveries(s.db))[path], "delivered:existing");
  assert.equal((await documentsTitled(s.db, "Plain example")).length, 1);
  assert.deepEqual(await revisions(), [{ actor_id: gail.id, text: edited }]);
  assert.deepEqual(await proposals(), []);
  assert.deepEqual(await live(), []);
});

// DG-337 (owner decision 2026-11-11): the Public page's starter check reads
// in the page's own read transaction, after the page, instead of in a
// transaction of its own (one policy lock and one session recheck less).
test("DG-337: a Public read checks the starter delivery in the page's own read transaction", async (t) => {
  const s = await stack(t);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]);
  const bob = await s.employee("Bob Reader");
  // The administrator's first read creates the Public area; starter
  // content is not complete, so a delivery stays pending for the process.
  assert.equal((await s.get(gail, "/api/v1/public")).status, 200);
  const before = await s.get(bob, "/api/v1/public");
  assert.equal(before.status, 200, before.body);
  // Every statement of Bob's next Public read, per connection and
  // transaction.
  const original = pg.Client.prototype.query;
  const open = new Map(),
    transactions = [];
  pg.Client.prototype.query = function (...args) {
    const text = String(args[0]?.text ?? args[0]);
    if (/^\s*BEGIN\b/i.test(text)) open.set(this, []);
    const current = open.get(this);
    if (current) {
      current.push(text);
      if (/^\s*(COMMIT|ROLLBACK)\b/i.test(text)) {
        transactions.push(current);
        open.delete(this);
      }
    }
    return original.apply(this, args);
  };
  let area;
  try {
    area = await s.get(bob, "/api/v1/public");
  } finally {
    pg.Client.prototype.query = original;
  }
  assert.equal(area.status, 200, area.body);
  assert.ok(Array.isArray(area.json.children?.items), area.body);
  assert.deepEqual(area.json, before.json);
  const starter = (q) => /FROM starter_content WHERE tenant_id=\$1$/.test(q);
  const checking = transactions.filter((q) => q.some(starter));
  assert.equal(checking.length, 1, JSON.stringify(transactions));
  const [page] = checking;
  const session = page.findIndex((q) => q.includes("LEFT JOIN sessions se"));
  const check = page.findIndex(starter);
  // The page's own transaction: its session recheck, the page's reads, then
  // the starter check, last before it ends.
  assert.ok(session > 0, JSON.stringify(page));
  assert.ok(check > session + 1, JSON.stringify(page));
  assert.ok(
    page.slice(session + 1, check).some((q) => q.includes("folders")),
    JSON.stringify(page),
  );
  assert.deepEqual(page.slice(check + 1), ["ROLLBACK"]);
});

test("a starter saved while a catalog file it pins is registered but not yet approved is published once that file is, instead of every later batch answering 409", async (t) => {
  const items = [];
  const refusals = [];
  const s = await stack(t, {
    seed: async (options, seed) => {
      try {
        const summary = await seed(options);
        items.push(...summary.items);
        return summary;
      } catch (error) {
        refusals.push({ code: error?.code, reference: error?.reference });
        throw error;
      }
    },
  });
  const {
    root,
    pgStore,
    db,
    drive,
    employee,
    adminGroup,
    composed,
    identity,
    store,
    get,
    PATH,
  } = s;
  const path = "examples/lakehouse-aws.yaml";
  await copyFile(starterContentFile(path), join(root, path));
  assert.equal((await composed.seedCatalog()).seeded, true);
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  const actor = await identity.authenticate({ sessionToken: gail.token });
  const convertOne = () => composed.convertCatalog({ actor, budgetMs: 0 });
  const unconverted = async () =>
    (
      await pgStore.read((tx) =>
        tx.hostedCatalog.unconvertedSources({ tenantId }),
      )
    ).map((source) => `${source.role}:${source.vendor}`);
  // The starter pins Snowflake's catalog file (catalog/snowflake/...).
  for (let n = 0; (await unconverted())[0] !== "vendor:snowflake"; n++) {
    assert.ok(n < 40, "Snowflake's catalog file is never the next to convert");
    await convertOne();
  }
  // Its conversion stops between registering the catalog document and approving it, as a
  // conversion cut short by its request does: the document is the registered holder, unpublished.
  const holder = async () =>
    (
      await db.query(
        "SELECT d.publication_id FROM catalog_registrations r JOIN documents d ON d.id = r.document_id WHERE r.role = 'vendor' AND r.vendor = 'snowflake'",
      )
    ).rows[0];
  const transaction = store.transaction;
  let cut = false;
  store.transaction = async (fn, options) => {
    if (cut) throw new StoreError("conflict");
    const result = await transaction(fn, options);
    const row = await holder();
    if (row && row.publication_id === null) cut = true;
    return result;
  };
  try {
    await convertOne();
  } finally {
    store.transaction = transaction;
  }
  assert.ok(cut, "the conversion registered Snowflake's catalog document");
  assert.equal((await holder()).publication_id, null);

  // The starter is created in that window and pins the unpublished file: not into Public yet.
  const first = await drive(gail);
  assert.equal(first.at(-1).status, 409, first.at(-1).body);
  assert.deepEqual(refusals, [
    {
      code: "dependency-unpublished",
      reference: "catalog/snowflake/compute/warehouse",
    },
  ]);

  // The next conversion finishes Snowflake's file, then the rest of the catalog.
  for (let n = 0; (await unconverted()).length > 0; n++) {
    assert.ok(n < 40, "the conversion never finished");
    await convertOne();
  }
  assert.ok(
    (await holder()).publication_id,
    "Snowflake's catalog file is published",
  );

  // The next batch publishes the starter.
  const second = await drive(gail);
  assert.equal(
    second.at(-1).status,
    200,
    `${second.at(-1).status} ${second.at(-1).body} ${JSON.stringify(refusals.slice(1))}`,
  );
  assert.equal(second.at(-1).json.state, "complete");
  assert.equal(items.find((item) => item.path === path)?.result, "published");
  assert.deepEqual((await get(gail, PATH)).json, {
    state: "complete",
    canAdd: false,
  });
  assert.equal(refusals.length, 1, JSON.stringify(refusals));
});

// DG-459: two starter products of the suite's own, bound to base entries every pack has:
// `lambda-starter` (aws/lambda) and inside it `glue-starter` (aws/glue). Neither has an icon.
const RENAMED_PARENT_KEY = "products/lambda-starter/product.yaml";
const RENAMED_CHILD_KEY = "products/lambda-starter/glue-starter/product.yaml";
async function addRenamableStarterProducts(root) {
  await mkdir(join(root, "products/lambda-starter/glue-starter"), {
    recursive: true,
  });
  await writeFile(
    join(root, RENAMED_PARENT_KEY),
    "name: Lambda Starter\nslug: lambda-starter\nsummary: The starter's Lambda product.\ncatalog: catalog/aws/lambda\nhelp: https://docs.aws.amazon.com/lambda/\n",
  );
  await writeFile(
    join(root, RENAMED_CHILD_KEY),
    "name: Glue Starter\nslug: glue-starter\nsummary: The starter's Glue product.\ncatalog: catalog/aws/glue\nhelp: https://docs.aws.amazon.com/glue/\n",
  );
}
// The Public product people renamed from the starter `lambda-starter`: published, it binds
// aws/lambda under another slug. Answers its document id.
async function renamedStarterProduct(s, who) {
  const actor = await s.identity.authenticate({ sessionToken: who.token });
  const { reads, review, projects, images } = fromCatalogServices(s);
  await createFolderServices({
    store: s.pgStore,
    tenantId,
    directory: s.directory,
    administratorEvidence: s.groupSeam,
  }).ensurePublicArea({ actor, requestId: `it-${randomUUID()}` });
  const made = await createProductFromCatalog({
    actor,
    input: {
      parentFolderId: await publicProductsFolder(s.db),
      name: "Lambda Cloud",
      slug: "lambda-cloud",
    },
    entry: {
      catalog: "catalog/aws/lambda",
      help: "https://docs.aws.amazon.com/lambda/",
      icon: null,
    },
    services: { projects, images },
    requestId: `it-${randomUUID()}`,
  });
  await proposeAndApprove(
    review,
    actor,
    await reads.authoringDocument({ actor, documentId: made.documentId }),
  );
  return made.documentId;
}
// The renamed product holds the starter's place; the sub-product is below it.
const RENAMED_TREE = [
  {
    slug: "lambda-cloud",
    catalog: "catalog/aws/lambda",
    icon: null,
    children: [
      {
        slug: "glue-starter",
        catalog: "catalog/aws/glue",
        icon: null,
        children: [],
      },
    ],
  },
];
const deliveredDocument = async (db, key) =>
  (
    await db.query(
      "SELECT document_id FROM starter_deliveries WHERE item_key=$1",
      [key],
    )
  ).rows[0]?.document_id ?? null;

// DG-459: people renamed a Public starter product (its slug changed). The run finds nothing under
// the starter slug and the create is refused (`product-catalog-bound`): that product is the
// starter, recorded `existing`, and the run completes with its design defaults. Before, the
// refusal stopped every run at that product, so no default was ever written.
test("DG-459: a starter run completes and records its design defaults when a renamed Public product already holds a starter product's entry", async (t) => {
  const s = await stack(t);
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  await addStarterDesigns(s.root, s.dir, { story: true });
  await addRenamableStarterProducts(s.root);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    bob = await s.employee("Bob");
  const gailActor = await s.identity.authenticate({ sessionToken: gail.token });
  const renamed = await renamedStarterProduct(s, gail);

  const last = (await s.drive(gail)).at(-1);
  assert.equal(last.status, 200, `${last.status} ${last.body}`);
  assert.equal(last.json.state, "complete");
  assert.deepEqual(await firstDefaults(s.db), shippedDefaults(gailActor.id));
  assert.deepEqual(await productDeliveries(s.db), {
    [RENAMED_CHILD_KEY]: "delivered:published",
    [RENAMED_PARENT_KEY]: "delivered:existing",
  });
  assert.equal(await deliveredDocument(s.db, RENAMED_PARENT_KEY), renamed);
  // No second Lambda product; the sub-product found its parent by the entry it binds.
  assert.deepEqual(await productTree(s, bob), RENAMED_TREE);
  assert.deepEqual(await documentsTitled(s.db, "Lambda Starter"), []);

  // A later Public read delivers nothing more (once the catalog is converted).
  await convertCatalog(s, gail);
  const before = await contentCounts(s.db);
  assert.equal((await s.get(gail, "/api/v1/public")).status, 200);
  assert.deepEqual(await contentCounts(s.db), before);
});

// DG-459: the same for the later-release delivery (`deliverNewStarters`) on an administrator's
// Public read: it records the renamed product `existing` instead of failing the read.
test("DG-459: a server whose starter content completed before the products shipped records a renamed Public product as the starter and delivers its sub-product", async (t) => {
  const holder = {};
  const s = await stack(t, { seed: legacySeed(holder) });
  assert.equal((await s.composed.seedCatalog()).seeded, true);
  holder.root = await legacyRelease(s.root, s.dir);
  await addRenamableStarterProducts(s.root);
  const gail = await s.employee("Gail Admin", [groupId, s.adminGroup]),
    bob = await s.employee("Bob");
  assert.equal((await s.drive(gail)).at(-1).json.state, "complete");
  const renamed = await renamedStarterProduct(s, gail);

  for (
    let visit = 0;
    Object.keys(await productDeliveries(s.db)).length < 2;
    visit++
  ) {
    assert.ok(visit < 20, JSON.stringify(await productDeliveries(s.db)));
    const area = await s.get(gail, "/api/v1/public");
    assert.equal(area.status, 200, area.body);
  }
  assert.deepEqual(await productDeliveries(s.db), {
    [RENAMED_CHILD_KEY]: "delivered:published",
    [RENAMED_PARENT_KEY]: "delivered:existing",
  });
  assert.equal(await deliveredDocument(s.db, RENAMED_PARENT_KEY), renamed);
  assert.deepEqual(await productTree(s, bob), RENAMED_TREE);
  assert.deepEqual(await documentsTitled(s.db, "Lambda Starter"), []);
});
