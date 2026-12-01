/**
 * DG-500 on PostgreSQL: each search row stores the closure the policy walks
 * from its revision (migration 120), written at save, publish and repair,
 * and the search scope leaves out every row whose closure the caller cannot
 * read, so counts, the timeline and tag counts hold only documents the
 * caller may open, and the stage-none rule of DG-480 is gone.
 *
 * The conformance test runs, per caller and per set of limits, the search's
 * policy step (`searchCandidateLoad` of read-services.mjs, built here from
 * the same exported pieces: the facts loader, `effectiveFolderAccess`,
 * `draftAccess`, `effectiveDocumentAccess` and `evaluatePolicy`, whose
 * `traverse` walks the closure) and the scope SQL (`namedStatement` with the
 * caller's folder roles, as `folderRoles` decides them) over the same rows:
 * the SQL never keeps a row the policy denies, and every row it leaves out
 * that the policy keeps is listed.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import {
  createContentCompatibility,
  hashMetadata,
} from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import {
  FACTS_LIMITS,
  FACTS_READ_BUDGET,
  createFactsLoader,
} from "../../server/managed/facts.mjs";
import {
  draftAccess,
  effectiveDocumentAccess,
  effectiveFolderAccess,
  evaluatePolicy,
} from "../../server/managed/policy.mjs";
import {
  compileStatement,
  compiledQuery,
  namedStatement,
} from "../../server/managed/search-query.mjs";
import {
  backfillSearchText,
  indexPublication,
} from "../../server/managed/search-text.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const engine = await import("../../.managed/content-engine.mjs");
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
// The denials the search's policy step skips (read-services.mjs); any other
// failure fails the search closed, so its row is left out as well.
const SKIPPED = [
  "forbidden",
  "not-found",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
];

function call(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method: "GET", headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/**
 * A fresh database with Olivia and Dave owning four folders and Pat reading
 * `public`, contributing to `team`, owning `personal` and missing `secret`;
 * helpers to write diagrams, pins, publications and copies, and to serve
 * the search with given read settings.
 */
async function fixture(t) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_closure_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  });

  const now = Date.now();
  const actors = new Map();
  const evidence = new Map();
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = opaque();
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(token),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    actors.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, name: displayName };
  }
  const olivia = await employee("Olivia"),
    dave = await employee("Dave"),
    pat = await employee("Pat");
  const PAT_ROLE = {
    public: "reader",
    team: "contributor",
    personal: "folder-owner",
    secret: null,
  };
  const folders = {};
  for (const [key, role] of Object.entries(PAT_ROLE))
    folders[key] = await store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: key,
          ownerIds: [
            olivia.actor.id,
            dave.actor.id,
            ...(role === "folder-owner" ? [pat.actor.id] : []),
          ],
          accessMode: "restricted",
          audit: {
            actorId: olivia.actor.id,
            action: "fixture",
            requestId: randomUUID(),
          },
        });
        for (const [who, r] of [
          [olivia, "folder-owner"],
          [dave, "folder-owner"],
          ...(role ? [[pat, role]] : []),
        ])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.actor.objectId,
            role: r,
          });
        return f;
      },
      { policyMutation: true },
    );

  const audit = (who = olivia) => ({
    actorId: who.actor.id,
    action: "search-closure.fixture",
    requestId: randomUUID(),
  });
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const yaml = (title, words) =>
    Buffer.from(
      `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: n1\n    title: ${title}\n    description: ${words}\n`,
    );
  /** A pin of `part` (its head, or `revision`), direct or through `via`. */
  const pin = (part, { revision, via, reference } = {}) => ({
    kind: "diagram",
    reference: reference ?? `ws/parts/${part.id}.yaml`,
    documentId: part.id,
    revisionId: revision?.id ?? part.revision,
    contentHash: `sha256:${sha(revision?.bytes ?? part.bytes)}`,
    authority: via
      ? {
          type: "publication",
          publicationId: via.publication,
          targetDocumentId: via.id,
        }
      : { type: "direct" },
  });
  /** A diagram written by the repository (the save path's writer). */
  async function create({
    folder,
    title,
    words = "",
    owner = olivia,
    visibility = "shared",
    dependencies,
    manifest,
    origin,
    kind = "diagram",
    catalogSource,
    bytes,
  }) {
    const sourceBytes = bytes ?? yaml(title, words);
    const created = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: folders[folder].id,
        ownerId: owner.actor.id,
        title,
        kind,
        visibility,
        ...(origin ? { origin } : {}),
        ...(catalogSource ? { catalogSource } : {}),
        revision: {
          sourceBytes,
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
          ...(dependencies ? { dependencies } : {}),
          ...(manifest ? { manifest } : {}),
        },
        audit: audit(owner),
      }),
    );
    const id = created.document?.id ?? created.id;
    return {
      id,
      title,
      revision: (await row(id)).head_revision_id,
      bytes: sourceBytes,
    };
  }
  /** A later revision of `doc` (a save). */
  async function append(doc, { words, dependencies, bytes }) {
    const d = await row(doc.id);
    const sourceBytes = bytes ?? yaml(doc.title, words);
    await store.transaction((tx) =>
      tx.documents.append({
        documentId: doc.id,
        expectedHeadRevisionId: d.head_revision_id,
        expectedVersion: String(d.version),
        revision: {
          sourceBytes,
          actorId: olivia.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
          ...(dependencies ? { dependencies } : {}),
        },
        audit: audit(),
      }),
    );
    return {
      ...doc,
      revision: (await row(doc.id)).head_revision_id,
      bytes: sourceBytes,
      first: { id: doc.revision, bytes: doc.bytes },
    };
  }
  /**
   * Published as approved, written directly (as the ranked suite does): the
   * review would refuse a closure the Public audience cannot read. A later
   * `number` publishes the same head again.
   */
  async function publish(doc, { number = 1 } = {}) {
    const { head_revision_id: revisionId } = await row(doc.id);
    const publication = await store.transaction(async (tx) => {
      const proposal = await tx.proposals.insert({
        tenantId,
        targetDocumentId: doc.id,
        submittedDocumentId: doc.id,
        submittedRevisionId: revisionId,
        expectedPublicationId: null,
        authorId: olivia.actor.id,
        submittedTitle: doc.title,
        submittedKind: "diagram",
        submissionSummary: "Fixture",
        audit: audit(dave),
      });
      await tx.query(
        "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
        [proposal.id, dave.actor.id],
      );
      await tx.audit.append({
        ...audit(dave),
        resourceId: proposal.id,
        resourceVersion: "2",
      });
      const published = await tx.publications.insert({
        tenantId,
        documentId: doc.id,
        number,
        revisionDocumentId: doc.id,
        revisionId,
        proposalId: proposal.id,
        authorId: olivia.actor.id,
        approverId: dave.actor.id,
        rendererVersion: CONTENT_RENDERER,
        audit: audit(dave),
      });
      await tx.query(
        "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
        [doc.id, published.id],
      );
      await tx.audit.append({
        ...audit(dave),
        resourceId: doc.id,
        resourceVersion: (await tx.documents.get(doc.id)).version,
      });
      await indexPublication(tx, doc.id, published.id);
      return published;
    });
    return { ...doc, publication: publication.id };
  }
  async function softDelete(doc) {
    const d = await row(doc.id);
    await store.transaction(
      (tx) =>
        tx.documents.softDelete({
          id: doc.id,
          expectedVersion: String(d.version),
          audit: audit(),
        }),
      { policyMutation: true },
    );
  }
  /** Pat's private copy of `source`'s publication in his own folder. */
  const copy = (source, title, words) =>
    create({
      folder: "personal",
      title,
      words,
      owner: pat,
      visibility: "private",
      origin: {
        sourceDocumentId: source.id,
        sourcePublicationId: source.publication,
        sourceRevisionId: source.revision,
      },
    });
  /** A pin the writers never accept (a cycle), with the triggers off. */
  async function forcePin(from, to) {
    await db.query("BEGIN");
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query(
      "INSERT INTO revision_dependencies(revision_id,reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning) VALUES($1,$2,'diagram',$3,$4,$5,'yaml-bytes')",
      [
        from.revision,
        `ws/forced/${to.id}.yaml`,
        to.id,
        to.revision,
        `sha256:${sha(to.bytes)}`,
      ],
    );
    await db.query("COMMIT");
    // The trigger recomputes a row whose closure is not its revision's:
    // every row, as a forced edge changes the closures that reach it.
    await db.query("UPDATE document_search_text SET closure_revision_id=NULL");
  }
  const closureOf = async (doc, source) =>
    (
      await db.query(
        "SELECT revision_id,closure_revision_id,closure_denied,closure_depth,closure_nodes,closure_bytes,closure_documents,closure_revisions,closure_targets,closure_sources FROM document_search_text WHERE document_id=$1 AND source=$2",
        [doc.id, source],
      )
    ).rows[0];

  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  /** The HTTP search with the read services' `readExtra` settings. */
  async function serve(readExtra = {}) {
    const composed = composeManagedServices({
      services: { store: null, identity: configInput, cursorKeys },
      seams: {
        store,
        loadEngine: () => engine,
        oidcConfigurationFactory: async () => {
          throw new Error("no provider in this suite");
        },
        directory,
        createContentServices: (config) =>
          createContentServices({ ...config, ...compatibility }),
        createReviewServices: (config) =>
          createReviewServices({ ...config, ...compatibility }),
        ...(Object.keys(readExtra).length
          ? {
              createReadServices: (config) =>
                createManagedReadServices({ ...config, ...readExtra }),
            }
          : {}),
      },
    });
    t.after(() => composed.close());
    const dir = await mkdtemp(join(tmpdir(), "atlas-managed-search-closure-"));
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
        identity: {
          ...composed.dependencies.identity,
          authenticateUnsafe(input) {
            return unsafeThenAuthenticate(this, input);
          },
          authenticate: async ({ sessionToken }) => {
            const actor = actors.get(sessionToken);
            if (!actor)
              throw Object.assign(new Error(), {
                name: "IdentityError",
                code: "authentication-required",
              });
            return actor;
          },
        },
      },
      logger: () => {},
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
    const port = server.address().port;
    /** One page of GET /api/v1/search, schema-checked. */
    return async (args, who) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(args))
        if (value !== undefined) params.set(key, String(value));
      const response = await call(port, `/api/v1/search?${params}`, {
        Cookie: `__Host-atlas_session=${who.token}`,
      });
      assert.equal(response.status, 200, response.body);
      validateManagedModel("SearchPage", response.json);
      return response.json;
    };
  }
  /** The start-up step: every row extracted and its closure stored. */
  async function built() {
    await backfillSearchText(store);
    assert.equal(
      (
        await db.query(
          "SELECT parts_built_at IS NOT NULL AS built FROM search_index_state",
        )
      ).rows[0].built,
      true,
    );
  }
  return {
    store,
    db,
    olivia,
    dave,
    pat,
    folders,
    pin,
    create,
    append,
    publish,
    softDelete,
    copy,
    forcePin,
    closureOf,
    serve,
    built,
  };
}

test("the writer stores each row's closure at save, publish and repair, transitive edges included", async (t) => {
  const f = await fixture(t);
  const { pin, create, append, publish, copy, closureOf, db } = f;
  // A chain: the host pins A, A pins B (both in Public, published).
  const b = await publish(
    await create({ folder: "public", title: "Part B", words: "beta" }),
  );
  const a = await publish(
    await create({
      folder: "public",
      title: "Part A",
      words: "alpha",
      dependencies: [pin(b)],
    }),
  );
  // The save path: the head row stores both parts, pairwise with the
  // revisions pinned, and the closure's size.
  const host = await create({
    folder: "public",
    title: "Chain host",
    words: "sedge",
    dependencies: [pin(a)],
  });
  const pairs = (c) =>
    c.closure_documents.map((id, i) => [id, c.closure_revisions[i]]);
  const expectPairs = [
    [a.id, a.revision],
    [b.id, b.revision],
  ].sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const saved = await closureOf(host, "head");
  assert.equal(saved.closure_revision_id, saved.revision_id);
  assert.equal(saved.closure_denied, false);
  assert.deepEqual(pairs(saved), expectPairs, "save: transitive pins");
  assert.equal(saved.closure_depth, 2);
  assert.equal(saved.closure_nodes, 3);
  assert.equal(
    Number(saved.closure_bytes),
    host.bytes.length + a.bytes.length + b.bytes.length,
  );
  assert.deepEqual(saved.closure_targets, []);
  // The publish path: the publication row has the same closure.
  const published = await publish(host);
  const pubRow = await closureOf(published, "publication");
  assert.equal(pubRow.closure_revision_id, host.revision);
  assert.deepEqual(pairs(pubRow), expectPairs, "publish: transitive pins");
  // A later save pins through a publication instead: the head row now
  // names the publication's target, the publication row keeps its own.
  const later = await append(published, {
    words: "sedge again",
    dependencies: [pin(a, { via: a })],
  });
  const head = await closureOf(later, "head");
  assert.equal(head.closure_revision_id, later.revision);
  assert.deepEqual(head.closure_targets, [a.id], "save: authority target");
  // A's own pin of B is direct, inside A's publication.
  assert.deepEqual(pairs(head), [[b.id, b.revision]]);
  assert.deepEqual(head.closure_sources, []);
  assert.deepEqual(
    pairs(await closureOf(published, "publication")),
    expectPairs,
  );
  // A copy: its source publication's target, and that target's pins.
  const copied = await copy(a, "Copy of A", "alpha copy");
  const copyRow = await closureOf(copied, "head");
  assert.deepEqual(copyRow.closure_targets, [a.id], "copy: its source");
  assert.deepEqual(pairs(copyRow), [[b.id, b.revision]]);
  // A catalog source is part of the closure as well.
  const hierarchyDescriptor = {
    format: "atlas-catalog-v1",
    role: "hierarchy",
    vendor: null,
  };
  const hierarchy = await create({
    folder: "secret",
    title: "Hierarchy",
    kind: "catalog-entry",
    catalogSource: hierarchyDescriptor,
    bytes: Buffer.from("catalog: hierarchy\n"),
  });
  const catalogued = await create({
    folder: "public",
    title: "Catalogued",
    words: "sedge",
    bytes: Buffer.from(
      'diagram: "1"\ntitle: Catalogued\nnodes:\n  - id: n1\n    title: Sedge\n    icon: catalog/lucide/cloud\n',
    ),
    manifest: catalogManifest(hierarchy, hierarchyDescriptor),
  });
  assert.deepEqual(
    pairs(await closureOf(catalogued, "head")),
    [[hierarchy.id, hierarchy.revision]],
    "save: catalog source",
  );

  // The repair: rows whose closure is stale (as migration 120 leaves every
  // row) get it again, and the part index waits for them.
  const before = (
    await db.query(
      "SELECT document_id,source,closure_revision_id,closure_denied,closure_depth,closure_nodes,closure_bytes,closure_documents,closure_revisions,closure_targets,closure_sources FROM document_search_text ORDER BY document_id,source",
    )
  ).rows;
  await db.query("BEGIN");
  await db.query("SET LOCAL session_replication_role = replica");
  await db.query(
    "UPDATE document_search_text SET closure_revision_id=NULL,closure_documents='{}',closure_revisions='{}',closure_targets='{}',closure_nodes=0,closure_depth=0,closure_bytes=0",
  );
  await db.query("UPDATE search_index_state SET parts_built_at=NULL");
  await db.query("COMMIT");
  const search = await f.serve();
  const waiting = await search({ query: "sedge" }, f.olivia);
  assert.equal(waiting.indexed, false, "the ranked search waits");
  await f.built();
  const after = (
    await db.query(
      "SELECT document_id,source,closure_revision_id,closure_denied,closure_depth,closure_nodes,closure_bytes,closure_documents,closure_revisions,closure_targets,closure_sources FROM document_search_text ORDER BY document_id,source",
    )
  ).rows;
  assert.deepEqual(after, before, "repair: the same closures again");
  const ready = await search({ query: "sedge" }, f.olivia);
  assert.equal(ready.indexed, true);
  // Olivia authors both: their head rows.
  assert.equal(ready.counts.all, 2, "the chain host and the catalogued one");
});

/** A version-2 manifest whose one entry takes `hierarchy` as its source. */
function catalogManifest(
  hierarchy,
  descriptor,
  authority = { type: "direct" },
) {
  const entry = { name: "lucide/cloud" };
  return {
    version: 2,
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "search-closure",
      slots: [{ descriptor, documentId: hierarchy.id }],
    },
    catalogSnapshots: [
      {
        reference: "catalog/lucide/cloud",
        requestedReferences: ["catalog/lucide/cloud"],
        catalogEntry: entry,
        metadataHash: `sha256:${hashMetadata(entry)}`,
        adapterVersion: "atlas-catalog-v1",
        iconIndexHash: `sha256:${"a".repeat(64)}`,
        provenance: "managed-catalog",
        sources: [
          {
            role: "hierarchy",
            vendor: null,
            documentId: hierarchy.id,
            revisionId: hierarchy.revision,
            contentHash: `sha256:${sha(hierarchy.bytes)}`,
            authority,
          },
        ],
      },
    ],
  };
}

test("a document with a readable pin is counted, one with an unreadable pin is not, in counts, timeline and tag counts", async (t) => {
  const f = await fixture(t);
  const { pin, create, publish, db } = f;
  const open = await publish(
    await create({ folder: "public", title: "Open part", words: "open" }),
  );
  const hidden = await create({
    folder: "secret",
    title: "Hidden part",
    words: "hidden",
  });
  const readable = await publish(
    await create({
      folder: "public",
      title: "Sedgewort readable",
      words: "sedgewort",
      dependencies: [pin(open)],
    }),
  );
  const unreadable = await publish(
    await create({
      folder: "public",
      title: "Sedgewort unreadable",
      words: "sedgewort",
      dependencies: [pin(hidden)],
    }),
  );
  for (const [doc, label] of [
    [readable, "Fenland"],
    [unreadable, "Mireland"],
  ])
    await db.query(
      "INSERT INTO document_tags(document_id,label,position) VALUES($1,$2,0)",
      [doc.id, label],
    );
  await f.built();
  const search = await f.serve();
  const pats = await search({ query: "sedgewort" }, f.pat);
  assert.deepEqual(
    pats.items.map((hit) => hit.id),
    [readable.id],
  );
  assert.equal(pats.stage, "all");
  assert.equal(pats.counts.all, 1, "the readable pin is counted");
  assert.equal(pats.counts.byKind.diagram, 1);
  for (const date of ["updated", "created"])
    assert.equal(
      pats.timeline[date].reduce((a, n) => a + n, 0),
      1,
      `the ${date} timeline holds the readable one`,
    );
  assert.deepEqual(
    pats.tagCounts.map((entry) => [entry.tag, entry.count]),
    [["Fenland", 1]],
    "only the readable one's tag",
  );
  // Dave reads the hidden part: both are his.
  const daves = await search({ query: "sedgewort" }, f.dave);
  assert.equal(daves.counts.all, 2);
  assert.deepEqual(daves.tagCounts.map((entry) => entry.tag).sort(), [
    "Fenland",
    "Mireland",
  ]);
});

test("without the stage-none rule: a page of stale rows, a denied window, a read-budget stop", async (t) => {
  const f = await fixture(t);
  const { pin, create, append, publish, db } = f;
  const open = await publish(
    await create({ folder: "public", title: "Open part", words: "open" }),
  );
  const hidden = await create({
    folder: "secret",
    title: "Hidden part",
    words: "hidden",
  });
  /**
   * A published diagram with a later head, whose publication row names the
   * head's revision: stale (A3), as when a save lands mid-search. Pat may
   * open it; the policy step only skips the row.
   */
  async function stale(title, words, padding = "") {
    const doc = await publish(
      await create({
        folder: "public",
        title,
        words: `${words} ${padding}`,
        dependencies: [pin(open)],
      }),
    );
    const later = await append(doc, {
      words: `${words} later`,
      dependencies: [pin(open)],
    });
    await db.query(
      "UPDATE document_search_text SET revision_id=$2 WHERE document_id=$1 AND source='publication'",
      [doc.id, later.revision],
    );
    return doc;
  }

  // 1. A first page of only stale rows keeps its stage and its counts: the
  // matches are documents Pat may open (DG-480 answered stage none).
  const rushes = [];
  for (let i = 0; i < 3; i++)
    rushes.push(await stale(`Rushwort ${i}`, "rushwort"));
  // 2. Seven newer matches whose pinned part Pat cannot read, beyond the
  // first page's window of six (limit 1 and the overfetch), and one older
  // readable match: the denied ones never reach the page.
  const older = await publish(
    await create({
      folder: "public",
      title: "Spikerush survey",
      words: "spikerush",
      dependencies: [pin(open)],
    }),
  );
  await db.query(
    "UPDATE document_search_text SET updated_at=now()-interval '30 days' WHERE document_id=$1",
    [older.id],
  );
  for (let i = 0; i < 7; i++)
    await publish(
      await create({
        folder: "public",
        title: "Spikerush survey",
        words: "spikerush",
        dependencies: [pin(hidden)],
      }),
    );
  // 3. Three stale matches of about 100 KB each with a read budget for one,
  // and three newer denied ones.
  for (let i = 0; i < 3; i++)
    await stale(`Bulrush ${i}`, "bulrush", "b ".repeat(50000));
  for (let i = 0; i < 3; i++)
    await publish(
      await create({
        folder: "public",
        title: `Bulrush hidden ${i}`,
        words: "bulrush",
        dependencies: [pin(hidden)],
      }),
    );
  await f.built();
  const search = await f.serve();

  const stalePage = await search({ query: "rushwort" }, f.pat);
  assert.deepEqual(stalePage.items, [], "A3 skips each stale row");
  assert.equal(stalePage.stage, "all", "the stage stays");
  assert.equal(stalePage.counts.all, 3, "the counts stay");
  assert.equal(
    stalePage.timeline.updated.reduce((a, n) => a + n, 0),
    3,
    "the timeline stays",
  );

  const window = await search({ query: "spikerush", limit: 1 }, f.pat);
  assert.deepEqual(
    window.items.map((hit) => hit.id),
    [older.id],
    "the readable match beyond the denied ones is on the first page",
  );
  assert.equal(window.stage, "all");
  assert.equal(window.counts.all, 1, "the denied ones are not counted");
  assert.equal(window.nextCursor ?? null, null);
  const daves = await search({ query: "spikerush", limit: 1 }, f.dave);
  assert.equal(daves.counts.all, 8, "Dave reads the hidden part");

  const tight = await f.serve({
    readBudget: { ...FACTS_READ_BUDGET, rawBytes: 150000 },
  });
  const stopped = await tight({ query: "bulrush" }, f.pat);
  assert.deepEqual(stopped.items, [], "no row of the stop survives");
  assert.equal(stopped.stage, "all", "the stage shows matches Pat may open");
  assert.equal(stopped.counts.all, 3, "only the three Pat may open");
  assert.ok(stopped.nextCursor, "the next page goes on after the stop");
});

test("conformance: per caller and limits, the scope SQL keeps no row the policy denies", async (t) => {
  const f = await fixture(t);
  const { pin, create, append, publish, softDelete, copy, forcePin, db } = f;
  const { store, olivia, dave, pat, folders } = f;
  // A folder with five grants: its read is past a node limit of four, so
  // under that limit it is unsettled for every caller.
  const extra = [];
  for (const displayName of ["Erin", "Frank"])
    extra.push(
      await store.transaction((tx) =>
        tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
      ),
    );
  folders.crowded = await store.transaction(
    async (tx) => {
      const folder = await tx.folders.create({
        name: "crowded",
        ownerIds: [olivia.actor.id, dave.actor.id],
        accessMode: "restricted",
        audit: {
          actorId: olivia.actor.id,
          action: "fixture",
          requestId: randomUUID(),
        },
      });
      for (const [objectId, role] of [
        [olivia.actor.objectId, "folder-owner"],
        [dave.actor.objectId, "folder-owner"],
        [pat.actor.objectId, "reader"],
        ...extra.map((s) => [s.objectId, "reader"]),
      ])
        await tx.grants.add({
          folderId: folder.id,
          tenantId,
          principalType: "user",
          objectId,
          role,
        });
      return folder;
    },
    { policyMutation: true },
  );
  const docs = new Map();
  const parts = new Set();
  const named = (key, doc) => (docs.set(doc.id, key), doc);
  const part = async (key, folder, options = {}) =>
    parts.add(key) &&
    named(
      key,
      await create({ folder, title: `Part ${key}`, words: "part", ...options }),
    );
  const host = async (key, folder, dependencies, options = {}) =>
    named(
      key,
      await create({
        folder,
        title: `Marshwort ${key}`,
        words: "marshwort",
        dependencies,
        ...options,
      }),
    );

  // The parts.
  const open = await publish(await part("open", "public"));
  const secret = await publish(await part("secret", "secret"));
  const gone = await publish(await part("gone", "public"));
  const draft = await part("draft", "public"); // never published
  const teamDraft = await part("team-draft", "team");
  const own = await part("own", "team", { visibility: "private" });
  const moved = await append(await publish(await part("moved", "public")), {
    words: "part later",
  });
  const leaf = await publish(await part("leaf", "public"));
  const middle = await publish(
    await part("middle", "public", { dependencies: [pin(leaf)] }),
  );
  const other = await publish(await part("other", "public"));
  const far = await publish(await part("far", "public"));
  const crowdedPart = await publish(await part("crowded-part", "crowded"));

  // The hosts, each published in Public unless named otherwise.
  const hosts = [
    ["plain", "public", []],
    ["open-pin", "public", [pin(open)]],
    ["secret-pin", "public", [pin(secret)]],
    ["deleted-pin", "public", [pin(gone)]],
    ["draft-pin", "public", [pin(draft)]],
    ["team-draft-pin", "public", [pin(teamDraft)]],
    ["private-pin", "public", [pin(own)]],
    ["old-revision-pin", "public", [pin(moved, { revision: moved.first })]],
    ["new-revision-pin", "public", [pin(moved)]],
    ["open-authority", "public", [pin(open, { via: open })]],
    ["secret-authority", "public", [pin(secret, { via: secret })]],
    ["chain", "public", [pin(middle)]],
    ["wide", "public", [pin(open), pin(other), pin(leaf), pin(far)]],
    ["team-secret-pin", "team", [pin(secret)]],
    ["crowded", "crowded", []],
    ["crowded-pin", "public", [pin(crowdedPart)]],
    ["busy", "public", []],
  ];
  const made = {};
  for (const [key, folder, dependencies] of hosts)
    made[key] = await host(key, folder, dependencies);
  for (const key of Object.keys(made))
    if (made[key] && !key.startsWith("team"))
      made[key] = await publish(made[key]);
  // Published five times: its publications are past a node limit of four,
  // and so are those of a host pinning it.
  for (const number of [2, 3, 4, 5])
    made.busy = await publish(made.busy, { number });
  made["busy-pin"] = await publish(
    await host("busy-pin", "public", [pin(made.busy)]),
  );
  await softDelete(gone);
  // Pat's copies: of a publication in a folder he reads, and of one in a
  // folder he cannot read.
  named("copy-open", await copy(open, "Marshwort copy-open", "marshwort"));
  named(
    "copy-secret",
    await copy(secret, "Marshwort copy-secret", "marshwort"),
  );
  // A cycle: a revision pinning itself, and two pinning each other.
  const self = await publish(await host("self-cycle", "public", []));
  await forcePin(self, self);
  const ping = await publish(await host("cycle-a", "public", []));
  const pong = await publish(await host("cycle-b", "public", [pin(ping)]));
  await forcePin(ping, pong);
  await f.built();

  // The rows compared: every document whose title holds the word.
  const ids = [...docs.entries()]
    .filter(([, key]) => !parts.has(key))
    .map(([id]) => id);
  const nameOf = (id) => docs.get(id) ?? id;

  /** `folderRoles` of read-services.mjs, as the search asks it. */
  async function rolesOf(tx, actor, now, limits) {
    const readable = [],
      drafts = [],
      unsettled = [];
    const folderIds = (
      await tx.query("SELECT id FROM folders ORDER BY id")
    ).rows.map((r) => r.id);
    for (const id of folderIds) {
      let access;
      try {
        const facts = await createFactsLoader({
          tenantId,
          limits,
          sharedReads: true,
        }).load(tx, {
          actor,
          now,
          action: "folder.read",
          resource: { kind: "folder", id },
          operation: {},
        });
        access = effectiveFolderAccess({ facts, actor, now, folderId: id });
      } catch {
        access = { allowed: false, code: "unavailable" };
      }
      if (access.allowed) {
        readable.push(id);
        if (draftAccess(access, { visibility: "shared" }, actor.id) !== null)
          drafts.push(id);
      } else if (!SKIPPED.includes(access.code)) {
        readable.push(id);
        drafts.push(id);
        unsettled.push(id);
      }
    }
    return { readable, drafts, unsettled };
  }
  /** The rows the scope SQL keeps for `who`, as `name:source`. */
  const sqlRows = (who, limits, words = ["marshwort"]) =>
    store.read(async (tx) => {
      const now = Date.now();
      const roles = await rolesOf(tx, who.actor, now, limits);
      const [compile, compileValues] = compileStatement(words, false);
      const q = compiledQuery(
        words,
        (await tx.query(compile, compileValues)).rows,
      );
      const [sql, values] = namedStatement({
        q,
        scope: { ...roles, actorId: who.actor.id, limits },
        filters: { sort: "updated" },
        page: { offset: 0, limit: 200 },
        now: new Date(now),
      });
      return (await tx.query(sql, values)).rows
        .filter((r) => r.document_id !== null)
        .map((r) => `${nameOf(r.document_id)}:${r.source}`)
        .sort();
    });
  /**
   * The search's policy step (`searchCandidateLoad`) for every host: the
   * folder, then the head for an author, else the current publication;
   * `name:source` when allowed, else `{name, code}`.
   */
  const policyRows = (who, limits, list = ids) =>
    store.read(async (tx) => {
      const now = Date.now();
      const actor = who.actor;
      const load = (action, resource) =>
        createFactsLoader({ tenantId, limits, sharedReads: true }).load(tx, {
          actor,
          now,
          action,
          resource,
          operation: {},
        });
      const found = await tx.readModels.documents.listCandidates({
        tenantId,
        ids: list,
        after: null,
        limit: list.length,
      });
      const allowed = [],
        denied = {};
      for (const c of found.items) {
        const decide = async () => {
          const place = { kind: "folder", id: c.folderId };
          const access = effectiveFolderAccess({
            facts: await load("folder.read", place),
            actor,
            now,
            folderId: c.folderId,
          });
          if (!access.allowed) return access;
          if (draftAccess(access, c, actor.id) !== null) {
            const head = {
              kind: "document",
              id: c.id,
              revisionId: c.headRevisionId,
            };
            const facts = await load("document.read", head);
            const decision = evaluatePolicy({
              facts,
              actor,
              now,
              action: "document.read",
              resource: head,
              operation: {},
            });
            if (!decision.allowed) return decision;
            const own = effectiveDocumentAccess({
              facts,
              actor,
              now,
              documentId: c.id,
            });
            if (
              !own.allowed ||
              draftAccess(own, facts.documents[c.id], actor.id) === null
            )
              return { allowed: false, code: "not-found" };
            return { allowed: true, source: "head" };
          }
          if (c.publicationId === null)
            return { allowed: false, code: "not-found" };
          const current = { kind: "publication", id: c.publicationId };
          const decision = evaluatePolicy({
            facts: await load("publication.read", current),
            actor,
            now,
            action: "publication.read",
            resource: current,
            operation: {},
          });
          return decision.allowed
            ? { allowed: true, source: "publication" }
            : decision;
        };
        let decision;
        try {
          decision = await decide();
        } catch (e) {
          decision = { allowed: false, code: e.code ?? "error" };
        }
        if (decision.allowed)
          allowed.push(`${nameOf(c.id)}:${decision.source}`);
        else denied[nameOf(c.id)] = decision.code;
      }
      return { allowed: allowed.sort(), denied };
    });

  const tight = {
    depth: { ...FACTS_LIMITS, maxClosureDepth: 1 },
    // The host and three parts fit (chain), five do not (wide). Fewer
    // leave the folder reads themselves past the limit.
    nodes: { ...FACTS_LIMITS, maxClosureNodes: 4 },
    bytes: {
      ...FACTS_LIMITS,
      // The plain host and one part fit; two parts do not.
      maxClosureBytes:
        (
          await db.query(
            "SELECT closure_bytes FROM document_search_text WHERE document_id=$1 AND source='publication'",
            [made["open-pin"].id],
          )
        ).rows[0].closure_bytes *
          1 +
        10,
    },
  };
  const report = [];
  for (const [label, limits] of [
    ["default", FACTS_LIMITS],
    ...Object.entries(tight),
  ])
    for (const who of [pat, dave, olivia]) {
      const sql = await sqlRows(who, limits);
      const policy = await policyRows(who, limits);
      const deniedAs = (r) => policy.denied[r.slice(0, r.lastIndexOf(":"))];
      report.push({
        label,
        who: who.name,
        sql,
        // No laxer row: every row in the scope is one the policy allows,
        // whether it would skip the rest or fail on them (a count, the
        // timeline and a tag count would still include it).
        laxer: sql
          .filter((r) => !policy.allowed.includes(r))
          .map((r) => `${r} ${deniedAs(r)}`),
        stricter: policy.allowed.filter((r) => !sql.includes(r)),
        denied: policy.denied,
      });
    }
  // The SQL only narrows: it never keeps a row the policy denies.
  assert.deepEqual(
    report
      .filter((r) => r.laxer.length)
      .map((r) => [r.label, r.who, r.laxer, r.denied]),
    [],
  );
  // Never stricter on these closures: each row the policy keeps is kept,
  // except the publication bound under the node limit (an upper bound of
  // the publications the policy loads).
  const bounded = (r) => r.startsWith("busy:") || r.startsWith("busy-pin:");
  assert.deepEqual(
    report
      .map((r) => [
        r.label,
        r.who,
        r.stricter.filter((s) => r.label !== "nodes" || !bounded(s)),
      ])
      .filter(([, , stricter]) => stricter.length),
    [],
  );
  const kept = (label, who) =>
    report.find((r) => r.label === label && r.who === who).sql;
  // What each caller finds, under the default limits.
  assert.deepEqual(kept("default", "Pat"), [
    "busy-pin:publication",
    "busy:publication",
    "chain:publication",
    "copy-open:head",
    "crowded-pin:publication",
    "crowded:publication",
    "old-revision-pin:publication",
    "open-authority:publication",
    "open-pin:publication",
    "plain:publication",
    "wide:publication",
  ]);
  const everyone = [
    "busy",
    "busy-pin",
    "chain",
    "crowded",
    "crowded-pin",
    "draft-pin",
    "new-revision-pin",
    "old-revision-pin",
    "open-authority",
    "open-pin",
    "plain",
    "secret-authority",
    "secret-pin",
    "team-draft-pin",
    "team-secret-pin",
    "wide",
  ];
  assert.deepEqual(
    kept("default", "Dave"),
    everyone.map((key) => `${key}:head`).sort(),
  );
  assert.deepEqual(
    kept("default", "Olivia"),
    [...everyone, "private-pin"].map((key) => `${key}:head`).sort(),
  );
  // Tight limits leave out the closures past them, for everyone.
  assert.ok(!kept("depth", "Dave").includes("chain:head"));
  assert.ok(kept("depth", "Dave").includes("open-pin:head"));
  assert.ok(!kept("nodes", "Dave").includes("wide:head"));
  assert.ok(kept("nodes", "Dave").includes("chain:head"));
  assert.ok(kept("nodes", "Dave").includes("open-pin:head"));
  assert.ok(!kept("bytes", "Dave").includes("wide:head"));
  assert.ok(kept("bytes", "Dave").includes("open-pin:head"));
  // The laxer cases: under the node limit, the crowded folder is unsettled
  // (its five grants are past it) and busy's five publications are past it.
  // The policy denies the crowded rows to everyone and the busy host's
  // pin to Pat; the scope leaves all four out for everyone.
  for (const r of report.filter((r) => r.label === "nodes")) {
    for (const key of ["crowded", "crowded-pin", "busy", "busy-pin"])
      assert.ok(!r.sql.some((s) => s.startsWith(`${key}:`)), `${key} ${r.who}`);
    for (const key of ["crowded", "crowded-pin"])
      assert.ok(r.denied[key], `the policy denies ${key} for ${r.who}`);
  }
  assert.ok(
    report.find((r) => r.label === "nodes" && r.who === "Pat").denied[
      "busy-pin"
    ],
    "the policy denies busy-pin for Pat",
  );
  // The cycles: denied for everyone by the policy, and never in the scope.
  for (const r of report)
    for (const key of ["self-cycle", "cycle-a", "cycle-b"]) {
      assert.ok(!r.sql.some((s) => s.startsWith(`${key}:`)), `${key} ${r.who}`);
      assert.ok(r.denied[key], `the policy denies ${key} for ${r.who}`);
    }

  // DG-503 round 2: the publication bound past its fast path, at a real
  // threshold. A part published 7 times is pinned by a host published 6
  // times and by one published twice (each time the same revision). A head
  // row names the host and the part; a publication row also names its own
  // document as the publication's target (`closure_targets`), so `most` is
  // 3 and under a node limit of 12 the threshold is 4: the part (7) and the
  // first host (6) are past it, and every row names the part, so all are
  // summed. The first host's rows sum 6 + 7 = 13 and 6 + 7 + 6 = 19 and it
  // is left out; the second's 2 + 7 = 9 and 2 + 7 + 2 = 11 and it is kept.
  // The policy agrees for a reader of published versions (Pat): reading the
  // pinned part's publication (`publishedFor`) loads every publication of
  // the host's and the part's revisions, 6 + 7 = 13 past 12, and 2 + 7 = 9
  // within it. It charges no publications to an author reading heads (Dave,
  // Olivia), so their first host is left out by the scope's bound only,
  // stricter than the policy, never laxer. Their own word keeps them out of
  // the rows compared above.
  const fen = [];
  const seven = await publish(await part("seven", "public"));
  for (const number of [2, 3, 4, 5, 6, 7]) await publish(seven, { number });
  for (const [key, times] of [
    ["seven-past", 6],
    ["seven-under", 2],
  ]) {
    let doc = named(
      key,
      await create({
        folder: "public",
        title: `Fenwort ${key}`,
        words: "fenwort",
        dependencies: [pin(seven)],
      }),
    );
    for (let number = 1; number <= times; number++)
      doc = await publish(doc, { number });
    fen.push(doc.id);
  }
  await f.built();
  const rowsNamed = (
    await db.query(
      "SELECT 1+max(cardinality(closure_documents)+cardinality(closure_targets)+cardinality(closure_sources)) AS most FROM document_search_text WHERE document_id=ANY($1::uuid[])",
      [fen],
    )
  ).rows[0];
  const limit = 12;
  // Past the fast path (7 times the most exceeds the limit), at threshold
  // 4: the part and the first host past it, the second host not.
  assert.equal(rowsNamed.most, 3);
  assert.ok(7 * rowsNamed.most > limit);
  assert.equal(Math.floor(limit / rowsNamed.most), 4);
  const limits = { ...FACTS_LIMITS, maxClosureNodes: limit };
  for (const who of [pat, dave, olivia]) {
    const source = who === pat ? "publication" : "head";
    const sql = await sqlRows(who, limits, ["fenwort"]);
    const policy = await policyRows(who, limits, fen);
    // The first host is left out, the second kept.
    assert.deepEqual(sql, [`seven-under:${source}`], who.name);
    // Never laxer than the policy: every kept row is one it allows.
    assert.deepEqual(
      sql.filter((r) => !policy.allowed.includes(r)),
      [],
      who.name,
    );
    if (who === pat) {
      // Exact for a reader: the policy denies the first host too, so the
      // scope leaves out nothing the policy allows.
      assert.ok(policy.denied["seven-past"], who.name);
      assert.deepEqual(
        policy.allowed.filter((r) => !sql.includes(r)),
        [],
        who.name,
      );
    } else {
      // For an author only the bound's own row is stricter.
      assert.deepEqual(
        policy.allowed.filter((r) => !sql.includes(r)),
        policy.allowed.includes("seven-past:head") ? ["seven-past:head"] : [],
        who.name,
      );
    }
  }
});

// DG-503: a search after a policy change (a grant revoked, a folder moved,
// an owner removed) answers from the new policy, though every cache of the
// warm server (the role map across requests, a transaction's shared reads
// and prefetch) held the old one: no stale allow, and nothing denied that
// the change did not deny.
test("a grant revoked, a folder moved and an owner removed are seen by the next search, with no stale allow", async (t) => {
  const f = await fixture(t);
  const { pin, create, publish, store, db, folders, olivia, dave, pat } = f;
  const policyChange = (work) =>
    store.transaction(
      async (tx) => {
        tx.policyWrite();
        await work(tx);
      },
      { policyMutation: true },
    );
  // An inherited folder under `public`: Pat reads it through public's grant.
  // Its owners hold their folder-owner grants, as the policy requires of
  // every owner (else the folder is unsettled and its rows left out).
  await policyChange(async (tx) => {
    folders.moving = await tx.folders.create({
      parentId: folders.public.id,
      name: "moving",
      ownerIds: [olivia.actor.id, dave.actor.id],
      accessMode: "inherited",
      audit: {
        actorId: olivia.actor.id,
        action: "fixture",
        requestId: randomUUID(),
      },
    });
    for (const who of [olivia, dave])
      await tx.grants.add({
        folderId: folders.moving.id,
        tenantId,
        principalType: "user",
        objectId: who.actor.objectId,
        role: "folder-owner",
      });
  });
  const part = await publish(
    await create({ folder: "public", title: "Open part", words: "open" }),
  );
  const docs = {
    public: await publish(
      await create({
        folder: "public",
        title: "Cattail public",
        words: "cattail",
      }),
    ),
    pinning: await publish(
      await create({
        folder: "team",
        title: "Cattail pinning",
        words: "cattail",
        dependencies: [pin(part)],
      }),
    ),
    moving: await publish(
      await create({
        folder: "moving",
        title: "Cattail moving",
        words: "cattail",
      }),
    ),
    personal: await publish(
      await create({
        folder: "personal",
        title: "Cattail personal",
        words: "cattail",
      }),
    ),
  };
  await f.built();
  const search = await f.serve();
  const found = async (who) => {
    const page = await search({ query: "cattail" }, who);
    const ids = page.items.map((hit) => hit.id).sort();
    if (!ids.length) {
      // Nothing in scope: the stage reveals no match and nothing is
      // counted (as in managed-search-ranked's Pat case).
      assert.equal(page.stage, "none");
      assert.equal(page.counts, undefined, "no counts");
      return ids;
    }
    assert.equal(page.stage, "all");
    assert.equal(page.counts.all, ids.length, "counted as found");
    return ids;
  };
  const expect = async (keys, label) => {
    const want = keys.map((k) => docs[k].id).sort();
    // Twice: the first search after the change, then a warm one.
    for (const round of ["first", "warm"])
      assert.deepEqual(await found(pat), want, `${label}, ${round} search`);
    assert.equal(
      (await found(dave)).length,
      4,
      `${label}: Dave, who owns every folder, still finds all four`,
    );
  };
  await expect(["public", "pinning", "moving", "personal"], "before");
  // A folder moved: `moving` now inherits from `secret`, which Pat misses.
  await policyChange(async (tx) => {
    const current = await tx.folders.get(folders.moving.id);
    await tx.folders.move({
      id: folders.moving.id,
      expectedVersion: current.version,
      parentId: folders.secret.id,
      audit: {
        actorId: olivia.actor.id,
        action: "folder.move",
        requestId: randomUUID(),
      },
    });
  });
  await expect(["public", "pinning", "personal"], "after the folder move");
  // A grant revoked: Pat no longer reads `public`, so neither its document
  // nor the one in `team` that pins a part there.
  await policyChange((tx) =>
    tx.query("DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2", [
      folders.public.id,
      pat.actor.objectId,
    ]),
  );
  await expect(["personal"], "after the grant is revoked");
  // An owner removed: Pat no longer owns `personal`.
  await policyChange(async (tx) => {
    await tx.query(
      "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
      [folders.personal.id, pat.actor.objectId],
    );
    await tx.query(
      "DELETE FROM folder_owners WHERE folder_id=$1 AND subject_id=$2",
      [folders.personal.id, pat.actor.id],
    );
  });
  await expect([], "after the owner is removed");
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM folder_owners WHERE subject_id=$1",
        [pat.actor.id],
      )
    ).rows[0].n,
    0,
  );
});

// DG-503: the policy step's set prefetch (`setSql`) walks the page's
// closure and reads each document of it by its key. On 20,000 documents the
// planner hashed the whole `documents` table for 25 candidates (about 8 ms
// of the 37 ms policy page, DG-480's timing).
test("the closure walk of the set prefetch reads documents by key, never by a scan", async (t) => {
  const f = await fixture(t);
  const { pin, create, publish, db } = f;
  const part = await publish(
    await create({ folder: "public", title: "Open part", words: "open" }),
  );
  const page = [];
  for (let i = 0; i < 5; i += 1)
    page.push(
      (
        await publish(
          await create({
            folder: "public",
            title: `Reed ${i}`,
            words: "reed",
            dependencies: [pin(part)],
          }),
        )
      ).id,
    );
  // Synthetic documents as the timing loads them (keys skipped for this
  // session only), so `documents` is the size the plan was measured at.
  await db.query("BEGIN");
  await db.query("SET LOCAL session_replication_role = replica");
  await db.query(
    `INSERT INTO documents(id,folder_id,owner_id,title,kind,visibility,head_revision_id,created_at,updated_at)
     SELECT gen_random_uuid(),$1::uuid,$2::uuid,'synthetic '||g,'diagram','shared',gen_random_uuid(),now(),now()
     FROM generate_series(1,20000) g`,
    [f.folders.public.id, f.olivia.actor.id],
  );
  await db.query("COMMIT");
  await db.query("ANALYZE");
  const { setSql } =
    await import("../../server/managed/repositories/read-models.mjs");
  const plan = (
    await db.query(
      `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) ${setSql(true, true)}`,
      [page, 1000, "2000000", String(4 * 1024 * 1024)],
    )
  ).rows
    .map((r) => r["QUERY PLAN"])
    .join("\n");
  t.diagnostic(`EXPLAIN set prefetch:\n${plan}`);
  assert.doesNotMatch(plan, /Seq Scan on documents/);
  assert.match(plan, /Index Scan using documents_pkey on documents t\b/);
  // The walk reached the part: six documents, each read once by key.
  const rows = (
    await db.query(setSql(true, true), [
      page,
      1000,
      "2000000",
      String(4 * 1024 * 1024),
    ])
  ).rows;
  assert.deepEqual(
    [...new Set(rows.map((r) => r.batch_document))].sort(),
    [...page, part.id].sort(),
  );
});
