// DG-336 / RS-28 section 5.4: the statement budget of the hosted read routes.
// Latency on the hosted server is statements x round trip (about 2.2 ms each
// in production), so every route that a page opens has a ceiling on the
// PostgreSQL statements one request sends. The suite seeds a representative
// workspace (about 200 folders, 100 documents with published revisions,
// projects with references, grants on restricted folders), reads each route
// over real HTTP as an employee who is not an administrator, and fails when a
// route sends more statements than its ceiling.
//
// Ceilings are today's measured count plus a margin (the larger of 3 and 5 %,
// rounded up) and only ever go down: a delivery that lowers a route's cost
// lowers its ceiling in the same change. Targets are RS-28 section 5.4's
// numbers. A row that reached its target is marked `enforced` (DG-337) and
// fails above the target itself; the others still fail only above their
// ceiling.
//
// Counting: the budget is the access log's `dbStatements` field, which the
// DG-336 counters add (`dbMs` is checked to be a plain integer). A spy on
// `pg.Client.prototype.query` counts what the process sends while one request
// runs (the requests are sequential, so it is that request's); every
// measurement asserts the two agree, and the last test does so on its own.
// The spy (statement-trace.mjs, shared with the write suite) also records
// the stack of every statement, so each route prints TRACE blocks: its
// statements grouped by source, with the code location of each repeated one.
//
// What the counts leave out: `identity.authenticate` is stubbed here (the
// cookie maps to a stored session). Production runs the real identity
// transaction on every request (identity.mjs, at least 5 statements plus a
// touch of the session when it is due), above the route rows. Every
// service still rechecks the session row, which is counted. The catalog
// version re-check (hosted-catalog-provider.mjs, 4 statements at most every
// 2 s) is pinned to an hour with the `catalogVersionCheckMs` seam so a count
// never depends on when the last check ran; its first read still happens
// inside the first of each route's three reads.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { indexPublication } from "../../server/managed/search-text.mjs";
import { sourceRevision } from "../../server/managed/repositories/hosted-catalog.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { counted, printTrace, traceOf } from "./statement-trace.mjs";
import {
  identityHarness,
  configInput,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";
import {
  BUDGET,
  CONDITIONAL_PAIRS,
  IDENTITY_BUDGET,
} from "./managed-statement-budget-rows.mjs";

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

// The budget rows (BUDGET, CONDITIONAL_PAIRS, IDENTITY_BUDGET) live in
// managed-statement-budget-rows.mjs (DG-339), so the contract's table is
// checked against them without a database; re-exported unchanged.
export { BUDGET, CONDITIONAL_PAIRS, IDENTITY_BUDGET };

/** The most frequent repeated statements of one measurement. */
const repeated = (m) =>
  [...m.statements]
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([sql, n]) => `${n} x ${sql}`)
    .join("\n");

/**
 * The one check every route goes through: throws, naming the route, its count
 * and its ceiling (and the top repeated statements), when `m.count` exceeds
 * `row.ceiling`.
 */
export function checkBudget(row, m) {
  if (row.enforced && m.count > row.target)
    throw new Error(
      `${row.route} sent ${m.count} statements; it reached its target of ${row.target} and must stay there.\nRepeated:\n${repeated(m)}`,
    );
  if (m.count > row.ceiling)
    throw new Error(
      `${row.route} sent ${m.count} statements; its ceiling is ${row.ceiling} (target ${row.target}).\nRepeated:\n${repeated(m)}`,
    );
}

/** See the header: the catalog version re-check never falls due mid-run. */
const CATALOG_CHECK_MS = 3600000;

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          const isJson = /^application\/json/.test(
            res.headers["content-type"] ?? "",
          );
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: bytes.toString(),
            json: isJson && bytes.length ? JSON.parse(bytes) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const RELEASES = [
  "---",
  "kind: release-notes",
  "title: Releases",
  "---",
  "",
  "## 1.0.0 - 2026-10-01",
  "",
  "- **New** First release",
  "",
].join("\n");

const plain = Buffer.from('diagram: "1"\nnodes: []\nedges: []\n');

/** The seeded workspace, its server and the measuring functions. */
async function workspace(t) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_budget_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  const adminGroup = randomUUID();
  const teamGroup = randomUUID();
  const sessions = new Map();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = randomUUID().replaceAll("-", "").padEnd(43, "x");
    const csrf = randomUUID().replaceAll("-", "").padEnd(43, "y");
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        csrfHash: createHash("sha256").update(csrf).digest("hex"),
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
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    sessions.set(token, actor);
    return { actor, token, csrf };
  }
  // Bob is the reader every route is measured for: an employee in a team
  // group, no administrator. Alice owns the shared trees, Erin administers
  // Public and the Catalog area.
  const alice = await employee("Alice", [teamGroup]);
  const bob = await employee("Bob", [teamGroup]);
  const erin = await employee("Erin", [adminGroup, teamGroup]);

  /**
   * A composition and an HTTP server over the same database: what one
   * replica is. A second one starts with empty caches, like a fresh process.
   */
  // DG-338: the composed content services (the last launch's), kept to make Image assets as
  // the upload does.
  let content = null;
  async function launch() {
    const h = identityHarness({ store });
    const composed = composeManagedServices({
      services: { store: null, identity: configInput, cursorKeys },
      seams: {
        store,
        createContentServices: (config) =>
          (content = createContentServices(config)),
        oidcConfigurationFactory: async () => {
          throw new Error("no provider in this suite");
        },
        directory: h.directory,
        catalogVersionCheckMs: CATALOG_CHECK_MS,
        administratorEvidence: (
          await import("../../server/managed/facts.mjs")
        ).createGroupAdministratorEvidence({
          tenantId,
          groupObjectId: adminGroup,
        }),
      },
    });
    t.after(() => composed.close());
    const log = [];
    const dir = await mkdtemp(join(tmpdir(), "atlas-budget-db-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await mkdir(join(dir, "dist"));
    await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
    await writeFile(
      join(dir, "dist/.atlas-managed-build.json"),
      '{"version":1,"mode":"managed"}',
    );
    const server = await createManagedServer({
      config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
      dependencies: {
        ...composed.dependencies,
        // The identity recheck itself is covered by managed-auth-routes; the
        // cookie maps to the stored session so every read service still
        // rechecks the real session row and evaluates real policy.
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
      },
      logger: (entry) => log.push(entry),
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
    const port = server.address().port;
    const get = (who, path, headers = {}) =>
      call(port, path, {
        headers: { Cookie: `__Host-atlas_session=${who.token}`, ...headers },
      });
    return { composed, log, port, get };
  }
  const main = await launch();
  const { composed, log, port, get } = main;

  const send = (who, method, path, payload, extra = {}) => {
    const text = JSON.stringify(payload);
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
  const ok = async (response, status = 200) => {
    assert.equal(response.status, status, response.body);
    return response.json;
  };

  const audit = (who) => ({
    actorId: who.actor.id,
    action: "budget.fixture",
    requestId: randomUUID(),
  });
  const principal = (who) =>
    typeof who === "string"
      ? { principalType: "group", objectId: who }
      : { principalType: "user", objectId: who.actor.objectId };

  /** Folders made together in one transaction; `specs` run in order. */
  async function folders(specs) {
    return store.transaction(
      async (tx) => {
        const made = [];
        for (const spec of specs) {
          const f = await tx.folders.create({
            audit: audit(spec.owner),
            name: spec.name,
            ownerIds: [spec.owner.actor.id],
            accessMode: spec.accessMode ?? "inherited",
            ...(spec.parentId ? { parentId: spec.parentId } : {}),
          });
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            ...principal(spec.owner),
            role: "folder-owner",
          });
          for (const [who, role] of spec.grants ?? [])
            await tx.grants.add({
              folderId: f.id,
              tenantId,
              ...principal(who),
              role,
            });
          made.push(f);
        }
        return made;
      },
      { policyMutation: true },
    );
  }

  // `fixedIds` documents get ids that sort before every random one, so a page
  // that lists by id is the same documents on every run.
  let fixed = 0;
  const createDoc = (tx, author, folderId, visibility, fixedIds) =>
    tx.documents.create({
      ...(fixedIds
        ? { id: `00000000-0000-4000-8000-${String(++fixed).padStart(12, "0")}` }
        : {}),
      folderId,
      ownerId: author.actor.id,
      title: `Document ${randomUUID().slice(0, 8)}`,
      kind: "diagram",
      visibility,
      revision: {
        actorId: author.actor.id,
        sourceBytes: plain,
        valid: true,
        schemaVersion: "1",
        rendererVersion: "fixture",
      },
      audit: audit(author),
    });

  /** Publishes the head revision of `doc` as its first publication. */
  async function publish(tx, owner, doc) {
    const p = await tx.proposals.insert({
      tenantId,
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: doc.headRevisionId,
      expectedPublicationId: null,
      authorId: owner.actor.id,
      submittedTitle: doc.title,
      submittedKind: doc.kind,
      submissionSummary: "Fixture",
      audit: audit(owner),
    });
    await tx.query(
      "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
      [p.id, owner.actor.id],
    );
    await tx.audit.append({
      ...audit(owner),
      resourceId: p.id,
      resourceVersion: "2",
    });
    const pub = await tx.publications.insert({
      tenantId,
      documentId: doc.id,
      number: 1,
      revisionDocumentId: doc.id,
      revisionId: doc.headRevisionId,
      proposalId: p.id,
      authorId: owner.actor.id,
      approverId: owner.actor.id,
      rendererVersion: "fixture",
      audit: audit(owner),
    });
    await tx.query(
      "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
      [doc.id, pub.id],
    );
    await indexPublication(tx, doc.id, pub.id);
    await tx.audit.append({
      ...audit(owner),
      resourceId: doc.id,
      resourceVersion: (await tx.documents.get(doc.id)).version,
    });
    return pub;
  }

  /** `n` documents of `author` over `folderIds` (round robin). */
  async function documents(
    author,
    folderIds,
    n,
    { published = false, visibility = "shared", fixedIds = false } = {},
  ) {
    const out = [];
    for (let done = 0; done < n; done += 25) {
      await store.transaction(async (tx) => {
        for (let i = done; i < Math.min(n, done + 25); i++) {
          const d = await createDoc(
            tx,
            author,
            folderIds[i % folderIds.length],
            visibility,
            fixedIds,
          );
          if (published) await publish(tx, author, d);
          out.push(d);
        }
      });
    }
    return out;
  }

  /** A Markdown document made through the real route. */
  const makeDoc = async (who, folderId, title, text) =>
    ok(
      await send(who, "POST", "/api/v1/documents", {
        folderId,
        title,
        kind: "doc",
        yaml: text,
        schemaVersion: "1",
        dependencySelections: [],
      }),
      201,
    );

  /**
   * DG-338: an Image asset of `who` in `folderId`, made through the composed content services
   * over a validated image object, as the upload route makes one.
   */
  async function makeImage(who, folderId, title) {
    const bytes = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#${randomUUID().slice(0, 6)}"/></svg>`,
    );
    const objectId = randomUUID(),
      objectKey = `image/${randomUUID()}`,
      hash = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    await store.transaction(async (tx) => {
      await tx.query(
        "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,$5,'validated')",
        [objectId, objectKey, hash, bytes.length, "image/svg+xml"],
      );
      await tx.query(
        "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
        [objectKey, bytes],
      );
    });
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

  return {
    store,
    composed,
    launch,
    alice,
    bob,
    erin,
    teamGroup,
    log,
    port,
    get,
    send,
    ok,
    folders,
    documents,
    publish,
    makeDoc,
    makeImage,
  };
}

/** The shape (see the file's header) of the seeded workspace. */
/**
 * DG-338 chips: a sub-product of Bob's in `parentFolderId` with an icon of its own, published
 * or a draft, in the sub-product's own folder (a product's default lies in its own folder), set
 * through the real product routes. Its document id.
 */
async function subProduct(w, parentFolderId, slug, published) {
  const { bob } = w;
  const sub = await w.ok(
    await w.send(bob, "POST", "/api/v1/products", {
      parentFolderId,
      name: `Part ${slug}`,
      slug,
    }),
    201,
  );
  const icon = await w.makeImage(
    bob,
    sub.folder.id,
    published ? "Published icon" : "Draft icon",
  );
  if (published) await w.store.transaction((tx) => w.publish(tx, bob, icon));
  const head = await w.ok(
    await w.get(bob, `/api/v1/products/${sub.document.id}`),
  );
  await w.ok(
    await w.send(
      bob,
      "PUT",
      `/api/v1/products/${sub.document.id}/defaults`,
      { kind: "icon", documentId: icon.id },
      { "If-Match": head.etag },
    ),
  );
  return sub.document.id;
}

async function seed(w) {
  const { alice, bob, erin, teamGroup } = w;
  const seeded = {};

  // Catalog: the release catalog seeded into the tenant as startup does, 50
  // more parts of a vendor "acme" written as a source file, and every file
  // converted to a published Catalog-area document by the administrator's
  // conversion, before any area is read (the first Public read converts once).
  assert.equal((await w.composed.seedCatalog()).seeded, true);
  const acmeText = [
    "# Atlas parts - acme",
    ...Array.from(
      { length: 50 },
      (_, i) =>
        `acme-part-${i}:\n  name: Acme part ${i}\n  icon: lucide/box\n  kind: service\n  curated: true`,
    ),
    "",
  ].join("\n");
  await w.store.transaction((tx) =>
    tx.hostedCatalog.writeSource({
      tenantId,
      role: "parts",
      vendor: "acme",
      text: acmeText,
      expectedRevision: sourceRevision(null),
      actorId: erin.actor.id,
    }),
  );
  const unconverted = () =>
    w.store.read((tx) => tx.hostedCatalog.unconvertedSources({ tenantId }));
  const sources = (await unconverted()).length;
  // The administrator's Public read converts a few files a visit; the same
  // conversion runs here to the end in one call.
  const converted = await w.composed.convertCatalog({
    actor: erin.actor,
    budgetMs: 600000,
  });
  assert.ok(converted.converted > 0, JSON.stringify(converted));
  assert.deepEqual(await unconverted(), []);

  // The areas, provisioned by their first read.
  const personalBob = (await w.ok(await w.get(bob, "/api/v1/personal"))).root;
  const personalAlice = (await w.ok(await w.get(alice, "/api/v1/personal")))
    .root;
  const publicArea = await w.ok(await w.get(erin, "/api/v1/public"));
  const catalogArea = await w.ok(await w.get(erin, "/api/v1/catalog-area"));

  // Personal: 30 folders of Bob's, and 4 of Alice's shared with Bob.
  const bobFolders = await w.folders(
    Array.from({ length: 30 }, (_, i) => ({
      name: `Mine ${i}`,
      owner: bob,
      parentId: personalBob.id,
    })),
  );
  await w.folders(
    Array.from({ length: 4 }, (_, i) => ({
      name: `Alice shares ${i}`,
      owner: alice,
      parentId: personalAlice.id,
      accessMode: "restricted",
      grants: [[bob, "reader"]],
    })),
  );

  // Public: 30 folders by an administrator, and 5 in the Catalog area.
  const publicFolders = await w.folders(
    Array.from({ length: 30 }, (_, i) => ({
      name: `Public ${i}`,
      owner: erin,
      parentId: publicArea.root.id,
    })),
  );
  await w.folders(
    Array.from({ length: 5 }, (_, i) => ({
      name: `Catalog ${i}`,
      owner: erin,
      parentId: catalogArea.root.id,
    })),
  );

  // Shared: six team roots of Alice's, 21 folders each. Four are open to the
  // team group, one makes Bob a contributor, one is Alice's alone. Inside,
  // one child of four is restricted to Bob and one is hidden from him.
  const teamFolders = [];
  const teamRoots = [];
  for (let team = 0; team < 6; team++) {
    const grants =
      team < 3
        ? [[teamGroup, "contributor"]]
        : team === 3
          ? [[bob, "contributor"]]
          : team === 4
            ? [[teamGroup, "contributor"]]
            : [];
    const [root] = await w.folders([
      {
        name: `Team ${team}`,
        owner: alice,
        accessMode: "restricted",
        grants,
      },
    ]);
    const children = await w.folders(
      Array.from({ length: 4 }, (_, i) => ({
        name: `Area ${team}.${i}`,
        owner: alice,
        parentId: root.id,
        ...(i === 0
          ? { accessMode: "restricted", grants: [[bob, "contributor"]] }
          : i === 1
            ? { accessMode: "restricted" }
            : {}),
      })),
    );
    const grandchildren = await w.folders(
      children.flatMap((child, c) =>
        Array.from({ length: 4 }, (_, i) => ({
          name: `Part ${team}.${c}.${i}`,
          owner: alice,
          parentId: child.id,
        })),
      ),
    );
    teamRoots.push(root);
    teamFolders.push({ root, children, grandchildren });
  }

  // Documents: 60 shared drafts in what Bob can read (the first five teams,
  // not their hidden children), 40 published in Public, 10 hidden drafts.
  const readable = teamFolders
    .slice(0, 5)
    .flatMap((t) => [
      t.root,
      t.children[0],
      t.children[2],
      t.children[3],
      ...t.grandchildren.filter((_, i) => i >= 8),
    ]);
  const drafts = await w.documents(
    alice,
    readable.map((f) => f.id),
    60,
    { fixedIds: true },
  );
  const published = await w.documents(
    erin,
    publicFolders.map((f) => f.id),
    40,
    { published: true },
  );
  await w.documents(
    alice,
    [teamFolders[5].root.id, teamFolders[0].children[1].id],
    10,
  );
  // A folder with 30 shared drafts and one with 30 private documents of
  // Bob's, so each folder listing the client sends returns a full page of 25.
  const folderDrafts = await w.documents(alice, [teamFolders[0].root.id], 30);
  const mineDocs = await w.documents(bob, [bobFolders[0].id], 30, {
    visibility: "private",
  });
  // The expensive realistic document: three folders deep, below a restricted
  // folder (Bob's own grant on it) and a team root (Bob's grant), with a
  // component it pins. Bob may edit it, so its lock can be read.
  const deepFolder = teamFolders[3].grandchildren[0];
  const part = await w.ok(
    await w.send(alice, "POST", "/api/v1/documents", {
      folderId: deepFolder.id,
      title: "Deep part",
      kind: "component",
      yaml: 'diagram: "1"\nnodes:\n  - id: part\nedges: []\n',
      schemaVersion: "1",
      dependencySelections: [],
    }),
    201,
  );
  const deep = await w.ok(
    await w.send(alice, "POST", "/api/v1/documents", {
      folderId: deepFolder.id,
      title: "Deep diagram",
      kind: "diagram",
      yaml: 'diagram: "1"\nnodes: [{id: a, ref: ws/components/deep}]\nedges: []\n',
      schemaVersion: "1",
      dependencySelections: [
        {
          kind: "diagram",
          reference: "ws/components/deep",
          source: {
            type: "revision",
            documentId: part.id,
            revisionId: part.headRevisionId,
          },
        },
      ],
    }),
    201,
  );

  // Projects: a published Public one and a Personal one of Bob's, each with
  // an about page, a releases document and related pages, set through the
  // real project route.
  const projects = [];
  async function project(who, parent, slug, related) {
    const created = await w.ok(
      await w.send(who, "POST", "/api/v1/projects", {
        parentFolderId: parent,
        name: `Project ${slug}`,
        slug,
        type: "software",
        summary: `Project ${slug}`,
      }),
      201,
    );
    const folderId = created.folder.id;
    const about = await w.makeDoc(who, folderId, "About", "# About\n");
    const releases = await w.makeDoc(who, folderId, "Releases", RELEASES);
    const read = await w.get(who, `/api/v1/projects/${created.document.id}`);
    await w.ok(read);
    const input = {
      about: `ws/${about.id}`,
      releases: `ws/${releases.id}`,
      ...(related.length ? { related: related.map((id) => `ws/${id}`) } : {}),
    };
    const put = await w.send(
      who,
      "PUT",
      `/api/v1/projects/${created.document.id}`,
      input,
      { "If-Match": read.json.etag },
    );
    await w.ok(put);
    projects.push({ id: created.document.id, who });
    return created;
  }
  const publicProjectsSlot = (
    await w.ok(await w.get(erin, "/api/v1/public"))
  ).children.items.find((f) => f.slot === "public-projects");
  for (let i = 0; i < 3; i++) {
    await project(
      erin,
      publicProjectsSlot.id,
      `pub-${i}`,
      [], // Public projects relate only what Public holds.
    );
  }
  const bobDocs = (
    await w.ok(
      await w.send(bob, "POST", "/api/v1/folders", {
        parentId: personalBob.id,
        name: "Documents",
        accessMode: "inherited",
        owners: [{ type: "user", tenantId, objectId: bob.actor.objectId }],
        grants: [
          {
            principal: { type: "user", tenantId, objectId: bob.actor.objectId },
            role: "folder-owner",
          },
        ],
      }),
      201,
    )
  ).id;
  for (let i = 0; i < 3; i++)
    await project(
      bob,
      bobDocs,
      `mine-${i}`,
      published.slice(i * 4, i * 4 + 4).map((d) => d.id),
    );

  // DG-338 D: a product of Bob's for the product page, its defaults set
  // through the real product routes. A default lies in the product's folder:
  // a draft illustration (read through its head revision) and a published
  // documentation page (read as its publication).
  const product = await w.ok(
    await w.send(bob, "POST", "/api/v1/products", {
      parentFolderId: bobDocs,
      name: "Budget product",
      slug: "budget-product",
    }),
    201,
  );
  // An illustration is a diagram of kind illustration, written as a fixture.
  const illustration = await w.store.transaction((tx) =>
    tx.documents.create({
      folderId: product.folder.id,
      ownerId: bob.actor.id,
      title: "Illustration",
      kind: "diagram",
      visibility: "shared",
      revision: {
        actorId: bob.actor.id,
        sourceBytes: Buffer.from('diagram: "2"\nkind: illustration\n'),
        valid: true,
        schemaVersion: "1",
        rendererVersion: "fixture",
      },
      audit: {
        actorId: bob.actor.id,
        action: "budget.fixture",
        requestId: randomUUID(),
      },
    }),
  );
  const documentation = await w.makeDoc(
    bob,
    product.folder.id,
    "Documentation",
    "# Documentation\n",
  );
  await w.store.transaction((tx) => w.publish(tx, bob, documentation));
  for (const [kind, documentId] of [
    ["illustration", illustration.id],
    ["documentation", documentation.id],
  ]) {
    const head = await w.ok(
      await w.get(bob, `/api/v1/products/${product.document.id}`),
    );
    await w.ok(
      await w.send(
        bob,
        "PUT",
        `/api/v1/products/${product.document.id}/defaults`,
        { kind, documentId },
        { "If-Match": head.etag },
      ),
    );
  }

  // DG-338 chips: two sub-products of the budget product, each with an icon of its own, one
  // published and one a draft, each in its own sub-product's folder. The last
  // project lists both as its products, so both pages decide their icons (`withIcons`).
  const subProducts = [];
  for (const [slug, published] of [
    ["budget-part-published", true],
    ["budget-part-draft", false],
  ])
    subProducts.push(await subProduct(w, product.folder.id, slug, published));
  const lastProject = projects[projects.length - 1].id;
  const projectHead = await w.ok(
    await w.get(bob, `/api/v1/projects/${lastProject}`),
  );
  await w.ok(
    await w.send(
      bob,
      "PUT",
      `/api/v1/projects/${lastProject}`,
      { products: subProducts.map((id) => `ws/${id}`) },
      { "If-Match": projectHead.etag },
    ),
  );

  return {
    productId: product.document.id,
    productFolderId: product.folder.id,
    ...seeded,
    bobFolders,
    drafts,
    published,
    folderDrafts,
    mineDocs,
    deep,
    deepFolder,
    sources,
    projects,
  };
}

test("statement budget of the hosted read routes", async (t) => {
  const w = await workspace(t);
  const s = await seed(w);
  const { bob } = w;

  const totals = (
    await w.store.transaction((tx) =>
      tx.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM documents) AS documents",
      ),
    )
  ).rows[0];
  assert.ok(totals.folders >= 190, `folders ${totals.folders}`);
  assert.ok(totals.documents >= 100, `documents ${totals.documents}`);

  const first = s.deep;
  let pageFolders = 0;
  const ids = [...s.drafts.map((d) => d.id), ...s.published.map((d) => d.id)];
  assert.equal(ids.length, 100);
  // The last project is Bob's, with an about page, releases and 4 related pages.
  const projectId = s.projects[s.projects.length - 1].id;
  const documentPath = (d) => `/api/v1/documents/${d.id}`;
  const shown = s.published[0];
  const shownPublication = (
    await w.store.transaction((tx) =>
      tx.query("SELECT publication_id FROM documents WHERE id=$1", [shown.id]),
    )
  ).rows[0].publication_id;
  assert.ok(shownPublication, "the shown document has a publication");
  const isObject = (where) => (j) =>
    assert.ok(j && typeof j === "object" && !Array.isArray(j), where);

  /**
   * The routes: what to read and what a real answer looks like. Each answer
   * is checked against the seeded data, so a refusal or an empty list fails
   * instead of measuring nothing.
   */
  const ROUTES = {
    personal: {
      path: "/api/v1/personal",
      check: (j) => assert.ok(j.children.items.length >= 20, "personal"),
    },
    public: {
      path: "/api/v1/public",
      check: (j) => assert.ok(j.children.items.length >= 30, "public"),
    },
    shared: {
      path: "/api/v1/shared",
      check: (j) => assert.ok(j.items.length >= 5, "shared"),
    },
    catalogArea: {
      path: "/api/v1/catalog-area",
      check: (j) => assert.ok(j.children.items.length >= 5, "catalog area"),
    },
    documentsShared: {
      path: `/api/v1/documents?view=shared-drafts&folderId=${s.folderDrafts[0].folderId}&limit=25`,
      check: (j) => assert.equal(j.items.length, 25, "shared-drafts page"),
    },
    documentsMine: {
      path: `/api/v1/documents?view=mine&folderId=${s.mineDocs[0].folderId}&limit=25`,
      check: (j) => assert.equal(j.items.length, 25, "mine page"),
    },
    documentsAll: {
      path: "/api/v1/documents?view=shared-drafts&limit=25",
      check: (j) => {
        assert.equal(j.items.length, 25, "documents page");
        // Listed by id: the first 25 of the seeded drafts, over many folders.
        assert.deepEqual(
          j.items.map((i) => i.id),
          s.drafts.slice(0, 25).map((d) => d.id),
        );
        pageFolders = new Set(j.items.map((i) => i.folderId)).size;
        assert.ok(pageFolders >= 10, `distinct folders ${pageFolders}`);
      },
    },
    projects: {
      path: "/api/v1/projects?limit=25",
      check: (j) => assert.ok(j.items.length >= 3, "projects"),
    },
    projectPage: {
      path: `/api/v1/projects/${projectId}`,
      check: (j) => {
        assert.ok(j.project.about?.documentId, "about reference");
        assert.ok(j.project.releases?.documentId, "releases reference");
        assert.ok(j.project.related?.length >= 4, "related references");
        // DG-338 D: a draft names its head revision, so its section reads it in one hop.
        assert.equal(j.project.about.status, "draft");
        assert.match(j.project.about.headRevisionId ?? "", /^[0-9a-f-]{36}$/);
        // DG-338 chips: both products' icons are decided, one published and one a draft.
        assert.deepEqual(j.project.products.map((p) => p.icon?.status).sort(), [
          "draft",
          "published",
        ]);
      },
    },
    projectPage304: { conditional: "projectPage" },
    productPage: {
      path: `/api/v1/products/${s.productId}`,
      check: (j) => {
        const { illustration, documentation } = j.product.defaults;
        assert.equal(illustration?.status, "draft", "illustration");
        assert.match(illustration.headRevisionId ?? "", /^[0-9a-f-]{36}$/);
        assert.equal(documentation?.status, "published", "documentation");
        assert.ok(documentation.publicationId, "documentation publication");
        assert.equal(documentation.headRevisionId, null);
        // DG-338 chips: both sub-products' icons are decided, one published and one a draft.
        assert.deepEqual(j.product.children.map((c) => c.icon?.status).sort(), [
          "draft",
          "published",
        ]);
      },
    },
    productPage304: { conditional: "productPage" },
    document: {
      path: documentPath(first),
      check: (j) => {
        assert.equal(j.id, first.id);
        assert.equal(j.folderId, s.deepFolder.id);
      },
    },
    revision: {
      path: `${documentPath(first)}/revisions/${first.headRevisionId}`,
      check: (j) => {
        assert.equal(j.id, first.headRevisionId);
        assert.equal(j.documentId, first.id);
      },
    },
    lock: {
      path: `${documentPath(s.deep)}/lock`,
      check: (j) => assert.equal(j.documentId, s.deep.id, "lock"),
    },
    views: {
      path: `/api/v1/stats/views?documentIds=${ids.join(",")}`,
      check: (j) => {
        assert.equal(j.items.length, 100, "views items");
        assert.deepEqual(
          j.items.map((i) => i.documentId).sort(),
          [...ids].sort(),
        );
      },
    },
    revision304: { conditional: "revision" },
    revisionSnapshot: {
      path: `${documentPath(first)}/revisions/${first.headRevisionId}/snapshot`,
      check: isObject("revision snapshot"),
    },
    revisionSnapshot304: { conditional: "revisionSnapshot" },
    published: {
      path: `${documentPath(shown)}/published`,
      check: isObject("published document"),
    },
    published304: { conditional: "published" },
    publicationSnapshot: {
      path: `/api/v1/publications/${shownPublication}/snapshot`,
      check: isObject("publication snapshot"),
    },
    publicationSnapshot304: { conditional: "publicationSnapshot" },
    design: {
      path: "/api/catalog/design",
      check: (j) => assert.ok(Array.isArray(j.pieces), "design state"),
    },
    design304: { conditional: "design" },
    catalogAll: {
      path: "/api/catalog/all",
      fresh: true,
      check: (j) => {
        const acme = j.entries.filter((e) => e.vendor === "acme");
        assert.equal(acme.length, 50, "seeded acme parts");
        assert.ok(j.entries.length >= 100, `entries ${j.entries.length}`);
        assert.equal(j.files.length, s.sources, "converted files");
      },
    },
  };

  // The session warms on first use. The catalog is not warmed: the first of
  // a route's three reads is the cold one a fresh process pays, and the
  // highest count is the route's measurement.
  await w.ok(await w.get(bob, "/api/v1/personal"));
  // Seeding may leave background work behind; let it finish first.
  await w.composed.publicCatchUpIdle();

  /** The `request-complete` entry of the request with this id. */
  async function completed(requestId, server) {
    for (let i = 0; i < 500; i++) {
      const entry = server.log.find(
        (e) => e.event === "request-complete" && e.requestId === requestId,
      );
      if (entry) return entry;
      // The entry is written when the response finishes, just after the
      // client has seen the end of the body.
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`no request-complete entry for ${requestId}`);
  }

  /**
   * One read as Bob: the log's own count of its statements (checked against
   * the spy's) and the answer.
   */
  async function read(path, server, headers = {}) {
    const m = await counted(() => server.get(bob, path, headers));
    const entry = await completed(m.result.headers["x-request-id"], server);
    return { ...m, entry, response: m.result };
  }

  async function measure(key) {
    if (ROUTES[key].conditional) return measureNotModified(key);
    const route = ROUTES[key];
    let worst = null;
    const passes = [];
    // A fresh route starts on a newly composed server over the same database:
    // empty caches, as a restarted replica has, so its first read is cold.
    const server = route.fresh ? await w.launch() : w;
    for (let pass = 0; pass < 3; pass++) {
      const m = await read(route.path, server);
      assert.equal(m.response.status, 200, `${key}: ${m.response.body}`);
      route.check(m.response.json);
      // The budget reads the access log; the spy must agree with it.
      assert.equal(m.entry.dbStatements, m.count, `${key}: log vs spy`);
      m.count = m.entry.dbStatements;
      passes.push(m.count);
      if (!worst || m.count > worst.count) worst = m;
    }
    return { ...worst, passes };
  }

  /**
   * DG-338: a conditional row. One unmeasured read takes the route's tag; then three reads
   * name it in If-None-Match and must each be a 304 with that tag and no body.
   */
  async function measureNotModified(key) {
    const route = ROUTES[ROUTES[key].conditional];
    const server = route.fresh ? await w.launch() : w;
    const full = await server.get(bob, route.path);
    assert.equal(full.status, 200, `${key}: ${full.body}`);
    route.check(full.json);
    const tag = full.headers.etag;
    assert.match(tag ?? "", /^"[a-f0-9]{64}"$/, `${key}: tag`);
    let worst = null;
    const passes = [];
    for (let pass = 0; pass < 3; pass++) {
      const m = await read(route.path, server, { "If-None-Match": tag });
      assert.equal(m.response.status, 304, `${key}: ${m.response.body}`);
      assert.equal(m.response.headers.etag, tag, `${key}: same tag`);
      assert.equal(m.response.body, "", `${key}: no body`);
      assert.equal(m.entry.dbStatements, m.count, `${key}: log vs spy`);
      m.count = m.entry.dbStatements;
      passes.push(m.count);
      if (!worst || m.count > worst.count) worst = m;
    }
    return { ...worst, passes };
  }

  const measured = new Map();
  await t.test("every route answers the seeded data", async () => {
    for (const row of BUDGET)
      measured.set(row.measure, await measure(row.measure));
    console.log(
      "BASELINE\n" +
        BUDGET.map(
          (row) =>
            `${row.route}\t${measured.get(row.measure).count}\t(passes ${measured.get(row.measure).passes.join("/")})\tceiling ${row.ceiling}\ttarget ${row.target}`,
        ).join("\n") +
        `\ndistinct folders on the no-folder page: ${pageFolders}`,
    );
    // Where each route's statements come from (statement-trace.mjs).
    for (const row of BUDGET)
      console.log(printTrace(row.route, measured.get(row.measure)));
  });

  await t.test("the trace groups every statement of a route", () => {
    for (const row of BUDGET) {
      const m = measured.get(row.measure);
      const groups = traceOf(m.records);
      const sum = [...groups.values()].reduce((n, g) => n + g.count, 0);
      assert.equal(sum, m.count, row.route);
      // Every transaction the request opened ended before it answered.
      for (const txn of m.transactions)
        assert.match(txn.end ?? "", /^(COMMIT|ROLLBACK)/, row.route);
    }
  });

  await t.test("DG-338: a 304 sends no more statements than its 200", () => {
    for (const [conditional, full] of Object.entries(CONDITIONAL_PAIRS)) {
      const notModified = measured.get(conditional).count;
      const answered = measured.get(full).count;
      assert.ok(
        notModified <= answered,
        `${conditional}: ${notModified} statements, its 200 ${answered}`,
      );
      // The design 304 reads the generation only: fewer than building the state.
      if (conditional === "design304")
        assert.ok(notModified < answered, `${conditional}: skips the state`);
    }
  });

  await t.test("no route sends more statements than its ceiling", () => {
    for (const row of BUDGET) checkBudget(row, measured.get(row.measure));
  });

  await t.test("a route over its ceiling fails, naming the route", () => {
    const row = { ...BUDGET[0], ceiling: 1 };
    assert.throws(
      () => checkBudget(row, measured.get(BUDGET[0].measure)),
      (error) =>
        error.message.includes(row.route) &&
        error.message.includes(String(measured.get(row.measure).count)) &&
        error.message.includes("ceiling is 1"),
    );
  });

  await t.test("a route that reached its target fails above it", () => {
    const row = BUDGET.find((r) => r.enforced);
    assert.ok(row, "at least one target is enforced");
    const m = measured.get(row.measure);
    assert.throws(
      () => checkBudget({ ...row, target: m.count - 1 }, m),
      (error) =>
        error.message.includes(row.route) &&
        error.message.includes(`target of ${m.count - 1}`),
    );
  });

  await t.test("every target is recorded below its ceiling", () => {
    for (const row of BUDGET) {
      assert.ok(Number.isInteger(row.target) && row.target > 0, row.route);
      assert.ok(
        row.ceiling >= row.target,
        `${row.route}: ceiling below target`,
      );
    }
  });

  // DG-338 chips: the product page's cost is fixed per page, not per sub-product or icon. Two
  // more sub-products with icons (one published, one a draft) leave its count where the two of
  // the seed put it. Measured as `measure` does (three reads, the highest counts), after every
  // other route was measured, so no other row sees them.
  await t.test(
    "DG-338: a product page listing four sub-products with icons sends what one listing two sends",
    async () => {
      for (const [slug, published] of [
        ["budget-part-published-2", true],
        ["budget-part-draft-2", false],
      ])
        await subProduct(w, s.productFolderId, slug, published);
      await w.composed.publicCatchUpIdle();
      const path = `/api/v1/products/${s.productId}`;
      let worst = 0;
      for (let pass = 0; pass < 3; pass++) {
        const m = await read(path, w);
        assert.equal(m.response.status, 200, m.response.body);
        assert.deepEqual(
          m.response.json.product.children.map((c) => c.icon?.status).sort(),
          ["draft", "draft", "published", "published"],
        );
        assert.equal(m.entry.dbStatements, m.count, "log vs spy");
        worst = Math.max(worst, m.count);
      }
      assert.equal(
        worst,
        measured.get("productPage").count,
        "four sub-products cost what two cost",
      );
    },
  );

  await t.test(
    "the access log's counters match the statements sent",
    async () => {
      const m = await read("/api/v1/documents?view=shared-drafts&limit=25", w);
      assert.equal(m.response.status, 200);
      assert.ok(m.count > 0);
      assert.equal(m.entry.dbStatements, m.count);
      assert.ok(Number.isInteger(m.entry.dbMs) && m.entry.dbMs >= 0);
      // A request that never reaches the database logs zeros (a JSON route: a
      // static GET the client closes early can end without a `finish`).
      const idle = await read("/api/version", w);
      assert.equal(idle.response.status, 200);
      assert.equal(idle.count, 0);
      assert.equal(idle.entry.dbStatements, 0);
      assert.equal(idle.entry.dbMs, 0);
    },
  );
});

test("statement budget of the identity transaction of one authenticated read", async (t) => {
  const w = await workspace(t);
  // The harness counts commits on `store.state` (managed-identity's wrapper).
  const state = { commits: 0 };
  const store = {
    state,
    read: (fn) => w.store.read(fn),
    ready: () => w.store.ready(),
    transaction: async (fn, options) => {
      const result = await w.store.transaction(fn, options);
      state.commits++;
      return result;
    },
  };
  const h = identityHarness({
    input: {
      absoluteSessionMs: 6 * 3600000,
      idleSessionMs: 3600000,
      sessionEvidenceReuseMs: 600000,
    },
    store,
  });
  // A real sign-in: the live directory check stores the session evidence.
  const signedIn = await h.login();
  const sessionToken = signedIn.cookies[0].value;
  // Within the idle slack: no touch is due, as on most requests.
  h.advance(10000);
  const m = await counted(() => h.identity.authenticate({ sessionToken }));
  assert.equal(typeof m.result?.id, "string", "the session authenticates");
  t.diagnostic(`${IDENTITY_BUDGET.route}: ${m.count} statements`);
  checkBudget(IDENTITY_BUDGET, m);
});
