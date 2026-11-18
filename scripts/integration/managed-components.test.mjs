/**
 * DG-110 step 1b on PostgreSQL through the mounted routes: component status,
 * matches, catalog link, replacement review and replace (per-document saves,
 * partial results), with reader refusals, stale revisions, cycles, a draft
 * dependency and private copies.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createComponentServices } from "../../server/managed/component-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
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

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-components-db-"));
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

function assertError(response, status, code, label = "") {
  assert.equal(response.status, status, `${label} ${response.body}`);
  assert.equal(response.json.code, code, `${label} ${response.body}`);
}

test("DG-110 hosted component lifecycle on PostgreSQL routes", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_components_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-components-engine-"),
  );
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

  const now = Date.now();
  const race = { target: null, run: async () => {} };
  // Which review budget the component services use: the default, two
  // candidate documents per page, or one millisecond per page; "counted" is
  // the default budget counting its read transactions in `reads`.
  const budget = { mode: "normal" };
  const reads = { count: 0 };
  const actors = new Map();
  const evidence = new Map();
  async function session(subject) {
    const token = opaque();
    const csrf = opaque();
    const row = await store.transaction((tx) =>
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
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: row.id,
      sessionVersion: String(row.version),
    };
    actors.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf, subject };
  }
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    return session(subject);
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    copier = await employee("Copier"),
    outsider = await employee("Outsider");
  const audit = () => ({
    actorId: owner.actor.id,
    action: "component-source.fixture",
    requestId: randomUUID(),
  });
  const grant = (folderId, who, role) =>
    store.transaction(
      (tx) =>
        tx.grants.add({
          folderId,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role,
        }),
      { policyMutation: true },
    );
  async function folder(folderName, grants) {
    const f = await store.transaction(
      (tx) =>
        tx.folders.create({
          audit: audit(),
          name: folderName,
          ownerIds: [owner.actor.id],
          accessMode: "restricted",
        }),
      { policyMutation: true },
    );
    for (const [who, role] of grants) await grant(f.id, who, role);
    return f;
  }
  const components = await folder("Components", [
    [owner, "folder-owner"],
    [author, "contributor"],
    [reader, "reader"],
    [copier, "contributor"],
  ]);
  const consumers = await folder("Consumers", [
    [owner, "folder-owner"],
    [author, "contributor"],
    [reader, "reader"],
  ]);
  const hidden = await folder("Hidden", [[owner, "folder-owner"]]);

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
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
      loadEngine: () => engine,
      // The race seam: after the replace validated `race.target`, a
      // concurrent save makes that one document's write fail.
      createComponentServices: (config) => {
        const make = (limits) =>
          createComponentServices({
            ...config,
            ...limits,
            contentServices: {
              ...config.contentServices,
              preparedCommands: {
                ...config.contentServices.preparedCommands,
                async prepareSave(args, options) {
                  const handle =
                    await config.contentServices.preparedCommands.prepareSave(
                      args,
                      options,
                    );
                  if (race.target && args.documentId === race.target)
                    await race.run();
                  return handle;
                },
              },
            },
          });
        const by = {
          normal: make({}),
          tiny: make({ reviewPageDocuments: 2 }),
          timed: make({ reviewPageMs: 1 }),
          counted: make({
            store: Object.assign(Object.create(config.store), {
              read(...args) {
                reads.count += 1;
                return config.store.read(...args);
              },
            }),
          }),
        };
        return Object.fromEntries(
          Object.keys(by.normal).map((method) => [
            method,
            (input) => by[budget.mode][method](input),
          ]),
        );
      },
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
        const actor = actors.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
  });

  const send = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        ...(method === "GET"
          ? {}
          : {
              Origin: ORIGIN,
              "X-CSRF-Token": who.csrf,
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text ?? ""),
            }),
        ...extra,
      },
      body: text,
    });
  };
  const get = (who, path) => send(who, "GET", path);
  const head = async (id) => {
    const d = await store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
    return {
      ...d,
      etag: aggregateEtag({
        tenantId,
        kind: "document",
        id,
        version: String(d.version),
      }),
    };
  };
  async function create(who, folderId, title, kind, yaml) {
    const response = await send(who, "POST", "/api/v1/documents", {
      folderId,
      title,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(response.status, 201, response.body);
    return response.json;
  }
  const save = async (who, id, fields) => {
    const d = await head(id);
    return send(
      who,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: d.headRevisionId,
        schemaVersion: "1",
        summary: "Saved",
        ...fields,
      },
      { "If-Match": d.etag },
    );
  };
  /** Submits a document's head and approves it as the folder owner. */
  async function publish(submitter, documentId, targetDocumentId) {
    const d = await head(documentId);
    const reviewBase = (
      await db.query(
        "SELECT review_base_publication_id FROM revisions WHERE id=$1",
        [d.headRevisionId],
      )
    ).rows[0].review_base_publication_id;
    const submitted = await send(submitter, "POST", "/api/v1/proposals", {
      targetDocumentId: targetDocumentId ?? documentId,
      submittedDocumentId: documentId,
      submittedRevisionId: d.headRevisionId,
      expectedPublicationId: reviewBase,
      summary: "Publish",
    });
    assert.equal(submitted.status, 201, submitted.body);
    const approved = await send(
      owner,
      "POST",
      `/api/v1/proposals/${submitted.json.id}/approve`,
      {
        expectedPublicationId: reviewBase,
        submittedRevisionId: d.headRevisionId,
        comment: "Approved",
      },
      {
        "If-Match": aggregateEtag({
          tenantId,
          kind: "proposal",
          id: submitted.json.id,
          version: "1",
        }),
        "Idempotency-Key": randomUUID(),
      },
    );
    assert.equal(approved.status, 201, approved.body);
    validateManagedModel("PublicPublication", approved.json);
    return approved.json;
  }
  const pins = async (revisionId) =>
    (
      await db.query(
        "SELECT reference,document_id,dependency_revision_id,source_publication_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM revision_dependencies) AS pins,(SELECT jsonb_agg(jsonb_build_array(id,head_revision_id,version) ORDER BY id) FROM documents) AS heads",
      )
    ).rows[0];

  const CATALOG = "catalog/aws/ai/sagemaker";
  const componentText = (extra = "") =>
    `diagram: "1"\ntitle: Acme Answers\ncomponent:\n  icon: aws/sagemaker\n  catalog: ${CATALOG}\nnodes:\n  - id: internal\n    title: Internal service\n${extra}`;
  const consumerText = `diagram: "1"\ntitle: Consumer\nnodes:\n  - id: one\n    ref: ${CATALOG} # keep comment\n    title: Custom title\n  - id: two\n    ref: ${CATALOG}\nflows:\n  - from: one\n    to: two\n    label: Retain connection\n`;
  const status = (who, id) => get(who, `/api/v1/documents/${id}/component`);
  const reviewPath = (id, cursor) =>
    `/api/v1/documents/${id}/component/replacements${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`;
  // The slowest review page answered, for the suite's diagnostics.
  const slowest = { ms: 0, pages: 0 };
  /** Every page of one review, following nextCursor; each page is checked. */
  async function reviewPages(who, id) {
    const pages = [];
    let cursor = null;
    do {
      const started = Date.now();
      const r = await get(who, reviewPath(id, cursor));
      slowest.ms = Math.max(slowest.ms, Date.now() - started);
      slowest.pages += 1;
      assert.equal(r.status, 200, r.body);
      validateManagedModel("ComponentReplacementReview", r.json);
      assert.equal(r.json.complete, r.json.nextCursor === null);
      pages.push(r.json);
      cursor = r.json.nextCursor;
      assert.ok(pages.length < 500, "the review ends");
    } while (cursor);
    return pages;
  }
  /**
   * The whole review as one response, as the browser shows it: every page,
   * documents and problems added up, with the last page's other fields. An
   * error page is answered as it is.
   */
  async function review(who, id) {
    const first = await get(who, reviewPath(id));
    if (first.status !== 200) return first;
    const pages = [first.json];
    while (pages.at(-1).nextCursor)
      pages.push(...(await reviewPagesFrom(who, id, pages.at(-1).nextCursor)));
    const json = {
      ...pages.at(-1),
      documents: pages.flatMap((p) => p.documents),
      problems: pages.flatMap((p) => p.problems),
    };
    return { status: 200, json, body: JSON.stringify(json) };
  }
  async function reviewPagesFrom(who, id, cursor) {
    const r = await get(who, reviewPath(id, cursor));
    assert.equal(r.status, 200, r.body);
    return [r.json];
  }
  const listed = (pages) =>
    pages.flatMap((p) => p.documents.map((d) => d.documentId));
  const replace = (who, id, body) =>
    send(who, "POST", `/api/v1/documents/${id}/component/replace`, body);
  const headYaml = async (id) =>
    (
      await db.query("SELECT source_bytes FROM revisions WHERE id=$1", [
        (await head(id)).headRevisionId,
      ])
    ).rows[0].source_bytes.toString("utf8");

  let latest = null;
  const component = await create(
    owner,
    components.id,
    "Acme Answers",
    "component",
    componentText(),
  );

  await t.test(
    "status follows draft, publication and later edits",
    async () => {
      let s = await status(author, component.id);
      assert.equal(s.status, 200, s.body);
      validateManagedModel("ComponentStatus", s.json);
      assert.equal(s.json.componentState, "draft");
      assert.equal(s.json.hasPublished, false);
      assert.equal(s.json.catalogRef, CATALOG);
      assert.equal(s.json.headRevisionId, component.headRevisionId);
      assert.ok(s.headers.etag);
      const pub = await publish(owner, component.id);
      s = await status(reader, component.id);
      assert.equal(s.json.componentState, "published");
      assert.equal(s.json.publicationId, pub.id);
      const edited = await save(owner, component.id, {
        yaml: componentText("# draft edit\n"),
        // A republication's revision is reconciled against the current one.
        reviewBasePublicationId: pub.id,
      });
      assert.equal(edited.status, 201, edited.body);
      s = await status(author, component.id);
      assert.equal(s.json.componentState, "draft");
      assert.equal(s.json.hasPublished, true);
      // A reader may read only the publication: status describes it, no head.
      s = await status(reader, component.id);
      assert.equal(s.status, 200, s.body);
      assert.equal(s.json.headRevisionId, null);
      assert.equal(s.json.componentState, "published");
      assert.equal(s.headers.etag, undefined);
      assertError(await status(outsider, component.id), 404, "not-found");
      assertError(await status(owner, randomUUID()), 404, "not-found");
      // Republish so later replacements use the current text.
      latest = await publish(owner, component.id);
    },
  );

  await t.test(
    "link writes the full catalog reference; readers and stale revisions are refused",
    async () => {
      const bare = await create(
        author,
        components.id,
        "Bare",
        "component",
        `diagram: "1"\ntitle: Bare\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`,
      );
      const path = `/api/v1/documents/${bare.id}/component/catalog-link`;
      const body = (rev) => ({ expectedRevisionId: rev, catalogRef: CATALOG });
      const d = await head(bare.id);
      const before = await counts();
      assertError(
        await send(reader, "POST", path, body(d.headRevisionId), {
          "If-Match": d.etag,
        }),
        404,
        "not-found",
      );
      assertError(
        await send(author, "POST", path, body(randomUUID()), {
          "If-Match": d.etag,
        }),
        412,
        "precondition-failed",
      );
      assertError(
        await send(author, "POST", path, body(d.headRevisionId)),
        428,
        "precondition-required",
      );
      assertError(
        await send(
          author,
          "POST",
          path,
          { ...body(d.headRevisionId), catalogRef: "catalog/aws/nope/none" },
          { "If-Match": d.etag },
        ),
        400,
        "invalid-request",
      );
      assert.deepEqual(await counts(), before);
      const linked = await send(author, "POST", path, body(d.headRevisionId), {
        "If-Match": d.etag,
      });
      assert.equal(linked.status, 200, linked.body);
      validateManagedModel("ComponentStatus", linked.json);
      assert.equal(linked.json.catalogRef, CATALOG);
      assert.equal(linked.json.componentState, "draft");
      assert.notEqual(linked.json.headRevisionId, d.headRevisionId);
      assert.equal(linked.headers.etag, (await head(bare.id)).etag);
      const yaml = await headYaml(bare.id);
      assert.match(yaml, new RegExp(`catalog: ${CATALOG}`));
      assert.match(yaml, /icon: aws\/sagemaker/);
      const audited = await db.query(
        "SELECT count(*)::int AS n FROM audit WHERE action='component.write'",
      );
      assert.ok(audited.rows[0].n >= 1);
      // The old If-Match is now stale.
      assertError(
        await send(author, "POST", path, body(linked.json.headRevisionId), {
          "If-Match": d.etag,
        }),
        412,
        "precondition-failed",
      );
    },
  );

  await t.test(
    "matches rank catalog suggestions by title and icon",
    async () => {
      const page = await get(
        author,
        `/api/v1/components/matches?view=shared-drafts&folderId=${components.id}`,
      );
      assert.equal(page.status, 200, page.body);
      validateManagedModel("ComponentMatchPage", page.json);
      const item = page.json.items.find(
        (i) => i.status.documentId === component.id,
      );
      // The catalog entry is labelled "Amazon SageMaker AI": a title that differs earns the icon
      // match alone (30).
      assert.equal(item.suggestions[0].name, CATALOG);
      assert.equal(item.suggestions[0].score, 30);
      // A title equal to the entry's label adds the title match (100 + 30).
      const titled = await create(
        author,
        components.id,
        "Amazon SageMaker AI",
        "component",
        componentText().replace(
          "title: Acme Answers",
          "title: Amazon SageMaker AI",
        ),
      );
      const titledPage = await get(
        author,
        `/api/v1/components/matches?view=shared-drafts&folderId=${components.id}`,
      );
      assert.equal(titledPage.status, 200, titledPage.body);
      const titledItem = titledPage.json.items.find(
        (i) => i.status.documentId === titled.id,
      );
      assert.equal(titledItem.suggestions[0].name, CATALOG);
      assert.equal(titledItem.suggestions[0].score, 130);
      const readerPage = await get(
        reader,
        `/api/v1/components/matches?view=shared-drafts&folderId=${components.id}`,
      );
      assert.equal(readerPage.status, 200, readerPage.body);
      assert.deepEqual(readerPage.json.items, []);
      assertError(
        await get(author, "/api/v1/components/matches"),
        400,
        "invalid-request",
      );
    },
  );

  // A published dependency B of A that contains A's catalog entry, a consumer,
  // and a document the author may not write.
  const dependency = await create(
    owner,
    components.id,
    "Dependency",
    "component",
    `diagram: "1"\ntitle: Dependency\nnodes:\n  - id: inner\n    ref: ${CATALOG}\n`,
  );
  const dependencyPub = await publish(owner, dependency.id);
  const withDependency = await save(owner, component.id, {
    yaml: componentText(`  - id: dep\n    ref: ws/components/dependency\n`),
    reviewBasePublicationId: latest.id,
    dependencySelections: [
      {
        kind: "diagram",
        reference: "ws/components/dependency",
        source: { type: "publication", publicationId: dependencyPub.id },
      },
    ],
  });
  assert.equal(withDependency.status, 201, withDependency.body);
  const currentPub = await publish(owner, component.id);
  const consumerDoc = await create(
    author,
    consumers.id,
    "Consumer",
    "diagram",
    consumerText,
  );
  const second = await create(
    author,
    consumers.id,
    "Second consumer",
    "diagram",
    consumerText,
  );
  const hiddenDoc = await create(
    owner,
    hidden.id,
    "Hidden consumer",
    "diagram",
    consumerText,
  );

  await t.test(
    "the review lists writable documents and never the component's closure",
    async () => {
      const r = await review(author, component.id);
      assert.equal(r.status, 200, r.body);
      validateManagedModel("ComponentReplacementReview", r.json);
      assert.equal(r.json.publicationId, currentPub.id);
      assert.equal(r.json.reference, `ws/${component.id}`);
      assert.equal(r.json.source, CATALOG);
      assert.equal(r.json.complete, true);
      const ids = r.json.documents.map((d) => d.documentId).sort();
      assert.deepEqual(ids, [consumerDoc.id, second.id].sort());
      // No cycle: the dependency holds the entry but is excluded; nothing
      // names the unwritable document.
      assert.equal(r.body.includes(dependency.id), false);
      assert.equal(r.body.includes(hiddenDoc.id), false);
      assert.equal(
        r.json.documents.find((d) => d.documentId === consumerDoc.id)
          .occurrences.length,
        2,
      );
      // A reader may read the publication but writes nothing: no candidates.
      const readerReview = await review(reader, component.id);
      assert.equal(readerReview.status, 200, readerReview.body);
      assert.deepEqual(readerReview.json.documents, []);
      assertError(await review(outsider, component.id), 404, "not-found");
      const unpublished = await create(
        owner,
        components.id,
        "Unpublished",
        "component",
        componentText(),
      );
      assertError(await review(owner, unpublished.id), 404, "not-found");
    },
  );

  await t.test(
    "replace keeps ids, edges, comments and overrides and pins the publication",
    async () => {
      const r = (await review(author, component.id)).json;
      const doc = r.documents.find((d) => d.documentId === consumerDoc.id);
      const body = {
        publicationId: r.publicationId,
        documents: [
          {
            documentId: doc.documentId,
            revisionId: doc.revisionId,
            keys: [doc.occurrences[0].key],
          },
        ],
      };
      const before = await counts();
      assertError(await replace(reader, component.id, body), 409, "conflict");
      assertError(
        await replace(author, component.id, {
          ...body,
          publicationId: dependencyPub.id,
        }),
        409,
        "conflict",
      );
      assertError(
        await replace(author, component.id, {
          ...body,
          documents: [{ ...body.documents[0], keys: ["nope:1"] }],
        }),
        409,
        "conflict",
      );
      assert.deepEqual(await counts(), before);
      const done = await replace(author, component.id, body);
      assert.equal(done.status, 200, done.body);
      validateManagedModel("ComponentReplaceResult", done.json);
      assert.deepEqual(done.json.failed, []);
      assert.equal(done.json.written[0].count, 1);
      const yaml = await headYaml(consumerDoc.id);
      assert.match(yaml, /# keep comment/);
      assert.match(yaml, /title: Custom title/);
      assert.match(yaml, /label: Retain connection/);
      assert.match(yaml, /- id: one\n/);
      assert.match(
        yaml,
        new RegExp(`ref: "ws/${component.id}" # keep comment`),
      );
      assert.match(yaml, new RegExp(`- id: two\\n    ref: ${CATALOG}\\n`));
      const headId = (await head(consumerDoc.id)).headRevisionId;
      assert.equal(headId, done.json.written[0].revisionId);
      assert.deepEqual(
        (await pins(headId)).find((p) => p.reference === `ws/${component.id}`),
        {
          reference: `ws/${component.id}`,
          document_id: component.id,
          dependency_revision_id: currentPub.revisionId,
          source_publication_id: currentPub.id,
        },
      );
      // The same selection again is stale.
      assertError(await replace(author, component.id, body), 409, "conflict");
      // The remaining occurrence reuses the existing pin.
      const again = (await review(author, component.id)).json.documents.find(
        (d) => d.documentId === consumerDoc.id,
      );
      assert.equal(again.occurrences.length, 1);
      const rest = await replace(author, component.id, {
        publicationId: r.publicationId,
        documents: [
          {
            documentId: again.documentId,
            revisionId: again.revisionId,
            keys: [again.occurrences[0].key],
          },
        ],
      });
      assert.equal(rest.status, 200, rest.body);
      assert.equal(rest.json.written[0].count, 1);
      const snap = await get(
        author,
        `/api/v1/documents/${consumerDoc.id}/revisions/${rest.json.written[0].revisionId}/snapshot`,
      );
      assert.equal(snap.status, 200, snap.body);
      const used = (snap.json.snapshot ?? snap.json).components.find(
        (c) => c.reference === `ws/${component.id}`,
      );
      assert.deepEqual(used.source, {
        documentId: component.id,
        revisionId: currentPub.revisionId,
        publicationId: currentPub.id,
      });
    },
  );

  await t.test(
    "a failed save is reported beside written documents",
    async () => {
      const r = (await review(author, component.id)).json;
      const doc = r.documents.find((d) => d.documentId === second.id);
      const third = await create(
        author,
        consumers.id,
        "Third consumer",
        "diagram",
        consumerText,
      );
      const r2 = (await review(author, component.id)).json;
      const thirdDoc = r2.documents.find((d) => d.documentId === third.id);
      race.target = second.id;
      race.run = async () => {
        const raced = await save(author, second.id, {
          yaml: consumerText + "# concurrent edit\n",
        });
        assert.equal(raced.status, 201, raced.body);
      };
      const result = await replace(author, component.id, {
        publicationId: r.publicationId,
        documents: [
          {
            documentId: thirdDoc.documentId,
            revisionId: thirdDoc.revisionId,
            keys: thirdDoc.occurrences.map((o) => o.key),
          },
          {
            documentId: doc.documentId,
            revisionId: doc.revisionId,
            keys: [doc.occurrences[1].key],
          },
        ],
      });
      race.target = null;
      assert.equal(result.status, 200, result.body);
      assert.deepEqual(
        result.json.written.map((w) => [w.documentId, w.count]),
        [[third.id, 2]],
      );
      assert.deepEqual(result.json.failed, [
        {
          documentId: second.id,
          code: "precondition-failed",
          error: "Precondition failed.",
        },
      ]);
      assert.match(await headYaml(second.id), /# concurrent edit/);
    },
  );

  await t.test(
    "a draft dependency blocks publication and a reader cannot publish",
    async () => {
      const draft = await create(
        author,
        components.id,
        "Draft dependency",
        "component",
        componentText(),
      );
      const user = await create(
        author,
        components.id,
        "User",
        "component",
        `diagram: "1"\ntitle: User\nnodes:\n  - id: d\n`,
      );
      const pinned = await save(author, user.id, {
        yaml: `diagram: "1"\ntitle: User\nnodes:\n  - id: d\n    ref: ws/components/draft\n`,
        dependencySelections: [
          {
            kind: "diagram",
            reference: "ws/components/draft",
            source: {
              type: "revision",
              documentId: draft.id,
              revisionId: draft.headRevisionId,
            },
          },
        ],
      });
      assert.equal(pinned.status, 201, pinned.body);
      const d = await head(user.id);
      const submitted = await send(author, "POST", "/api/v1/proposals", {
        targetDocumentId: user.id,
        submittedDocumentId: user.id,
        submittedRevisionId: d.headRevisionId,
        expectedPublicationId: null,
        summary: "Publish",
      });
      const before = await counts();
      if (submitted.status === 201) {
        const approved = await send(
          owner,
          "POST",
          `/api/v1/proposals/${submitted.json.id}/approve`,
          {
            expectedPublicationId: null,
            submittedRevisionId: d.headRevisionId,
            comment: "Approved",
          },
          {
            "If-Match": aggregateEtag({
              tenantId,
              kind: "proposal",
              id: submitted.json.id,
              version: "1",
            }),
            "Idempotency-Key": randomUUID(),
          },
        );
        // The publication audience proof refuses a pin to an unpublished
        // revision. The owner may read that draft, so the refusal names the
        // link (409) instead of the old, confusing not-found.
        assertError(approved, 409, "conflict");
        assert.equal(
          approved.json.error,
          "The proposal links ws/components/draft at a draft that is not published. Publish that version of ws/components/draft first, then approve again.",
        );
      } else assert.fail(`submission refused: ${submitted.body}`);
      assert.equal((await head(user.id)).publicationId, null);
      assert.equal((await counts()).revisions, before.revisions);

      // No leak: an approver who may not read the pinned draft learns
      // nothing about it. The author owns a diagram in Consumers that pins a
      // draft in a folder the author then loses; approving it stays 404.
      const drafts = await folder("Drafts", [
        [owner, "folder-owner"],
        [author, "contributor"],
      ]);
      const secret = await create(
        author,
        drafts.id,
        "Secret draft",
        "component",
        componentText(),
      );
      const mine = await create(
        author,
        consumers.id,
        "Mine",
        "diagram",
        `diagram: "1"\ntitle: Mine\nnodes:\n  - id: m\n`,
      );
      const linked = await save(author, mine.id, {
        yaml: `diagram: "1"\ntitle: Mine\nnodes:\n  - id: m\n    ref: ws/drafts/secret\n`,
        dependencySelections: [
          {
            kind: "diagram",
            reference: "ws/drafts/secret",
            source: {
              type: "revision",
              documentId: secret.id,
              revisionId: secret.headRevisionId,
            },
          },
        ],
      });
      assert.equal(linked.status, 201, linked.body);
      const m = await head(mine.id);
      const proposed = await send(author, "POST", "/api/v1/proposals", {
        targetDocumentId: mine.id,
        submittedDocumentId: mine.id,
        submittedRevisionId: m.headRevisionId,
        expectedPublicationId: null,
        summary: "Publish",
      });
      assert.equal(proposed.status, 201, proposed.body);
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [drafts.id, author.actor.objectId],
      );
      await db.query("UPDATE policy_state SET epoch=epoch+1");
      const refused = await send(
        author,
        "POST",
        `/api/v1/proposals/${proposed.json.id}/approve`,
        {
          expectedPublicationId: null,
          submittedRevisionId: m.headRevisionId,
          comment: "Approved",
        },
        {
          "If-Match": aggregateEtag({
            tenantId,
            kind: "proposal",
            id: proposed.json.id,
            version: "1",
          }),
          "Idempotency-Key": randomUUID(),
        },
      );
      assertError(refused, 404, "not-found");
      assert.doesNotMatch(refused.body, /secret|draft|ws\//i);
      assert.equal((await head(mine.id)).publicationId, null);
      // A reader may not submit a component for publication, even a
      // well-formed proposal of a reconciled head.
      const next = await save(owner, component.id, {
        yaml: (await headYaml(component.id)) + "# next\n",
        reviewBasePublicationId: currentPub.id,
      });
      assert.equal(next.status, 201, next.body);
      const r = await head(component.id);
      assertError(
        await send(reader, "POST", "/api/v1/proposals", {
          targetDocumentId: component.id,
          submittedDocumentId: component.id,
          submittedRevisionId: r.headRevisionId,
          expectedPublicationId: r.publicationId,
          summary: "Publish",
        }),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "a private copy of the component is never a replacement target",
    async () => {
      const copied = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId: currentPub.id,
      });
      assert.equal(copied.status, 201, copied.body);
      const edited = await save(author, copied.json.documentId, {
        yaml:
          (await headYaml(copied.json.documentId)) +
          `  - id: extra\n    ref: ${CATALOG}\n`,
      });
      assert.equal(edited.status, 201, edited.body);
      const r = await review(author, component.id);
      assert.equal(r.status, 200, r.body);
      assert.equal(r.body.includes(copied.json.documentId), false);
    },
  );

  // DG-110 follow-up: one review page per request, under a time and size budget.
  await t.test(
    "a tiny page budget pages the review and only the last page is complete",
    async () => {
      for (let i = 0; i < 7; i += 1)
        await create(
          author,
          consumers.id,
          `Bulk ${i}`,
          "diagram",
          consumerText,
        );
      budget.mode = "normal";
      const whole = await reviewPages(author, component.id);
      // Under machine load even the default budget may take more than one page.
      assert.equal(whole.at(-1).complete, true);
      const expected = listed(whole).sort();
      assert.ok(expected.length >= 7, expected.length);
      for (const mode of ["tiny", "timed"]) {
        budget.mode = mode;
        const pages = await reviewPages(author, component.id);
        // Each page reads at most its budget: two documents, or one past 1 ms.
        for (const p of pages)
          assert.ok(
            p.documents.length + p.problems.length <= (mode === "tiny" ? 2 : 1),
            `${mode}: ${JSON.stringify(p.documents.map((d) => d.title))}`,
          );
        assert.ok(pages.length >= Math.ceil(expected.length / 2), mode);
        assert.deepEqual(
          pages.map((p) => p.complete),
          pages.map((_, i) => i === pages.length - 1),
          mode,
        );
        const union = listed(pages);
        assert.equal(new Set(union).size, union.length, `${mode}: no repeats`);
        assert.deepEqual([...union].sort(), expected, mode);
        // The same documents, revisions and keys as the one-page review.
        const byId = new Map(
          pages.flatMap((p) => p.documents).map((d) => [d.documentId, d]),
        );
        for (const d of whole.flatMap((p) => p.documents))
          assert.deepEqual(byId.get(d.documentId), d, mode);
        assert.deepEqual(
          pages.flatMap((p) => p.problems),
          whole.flatMap((p) => p.problems),
          mode,
        );
        assert.ok(
          pages.every(
            (p) =>
              p.publicationId === whole[0].publicationId &&
              p.reference === whole[0].reference,
          ),
        );
      }
      budget.mode = "normal";
    },
  );

  // 2026-10-20: a document without an occurrence costs no write decision of
  // its own (a full policy load each), so a review over many reads in batches.
  await t.test(
    "documents without an occurrence are ruled out without a read each",
    async () => {
      budget.mode = "normal";
      const before = listed(await reviewPages(author, component.id)).sort();
      for (let i = 0; i < 24; i += 1)
        await create(
          author,
          consumers.id,
          `Plain ${i}`,
          "diagram",
          `diagram: "1"\ntitle: Plain ${i}\nnodes:\n  - id: one\n    title: One\n`,
        );
      budget.mode = "counted";
      reads.count = 0;
      const pages = await reviewPages(author, component.id);
      const counted = reads.count;
      budget.mode = "normal";
      assert.deepEqual(listed(pages).sort(), before);
      // Without the batch the 24 plain diagrams alone took 24 reads.
      assert.ok(counted < 24, `${counted} reads over ${pages.length} pages`);
    },
  );

  await t.test(
    "every page authorizes each document again; a reader's pages list nothing",
    async () => {
      budget.mode = "tiny";
      const authorPages = await reviewPages(author, component.id);
      assert.ok(authorPages.length > 1, authorPages.length);
      assert.equal(JSON.stringify(authorPages).includes(hiddenDoc.id), false);
      const ownerPages = await reviewPages(owner, component.id);
      assert.ok(ownerPages.length > 1, ownerPages.length);
      assert.ok(listed(ownerPages).includes(hiddenDoc.id));
      // A reader may write nothing; the copier writes only in the components
      // folder, never a consumer's document. Each review still completes.
      for (const who of [reader, copier]) {
        const pages = await reviewPages(who, component.id);
        assert.equal(pages.at(-1).complete, true);
        const shown = JSON.stringify(pages);
        for (const id of [consumerDoc.id, second.id, hiddenDoc.id])
          assert.equal(shown.includes(id), false, who.subject.displayName);
        if (who === reader)
          assert.deepEqual(
            pages.flatMap((p) => [...p.documents, ...p.problems]),
            [],
          );
      }
      assertError(
        await get(outsider, reviewPath(component.id)),
        404,
        "not-found",
      );
      budget.mode = "normal";
    },
  );

  await t.test(
    "a review cursor continues only for its session, component and publication",
    async () => {
      budget.mode = "tiny";
      const first = await get(author, reviewPath(component.id));
      assert.equal(first.status, 200, first.body);
      const cursor = first.json.nextCursor;
      assert.ok(cursor);
      const next = await get(author, reviewPath(component.id, cursor));
      assert.equal(next.status, 200, next.body);
      assert.equal(
        listed([first.json, next.json]).length,
        new Set(listed([first.json, next.json])).size,
      );
      const other = await create(
        owner,
        components.id,
        "Other component",
        "component",
        componentText(),
      );
      await publish(owner, other.id);
      const before = await counts();
      const again = await session(author.subject);
      for (const [who, id, label] of [
        [owner, component.id, "another person"],
        [outsider, component.id, "an outsider"],
        [again, component.id, "another session of the same person"],
        [author, other.id, "another component"],
        [author, randomUUID(), "an unknown document"],
      ])
        assertError(
          await get(who, reviewPath(id, cursor)),
          400,
          "invalid-cursor",
          label,
        );
      const tampered = `${cursor.slice(0, -4)}${cursor.endsWith("AAAA") ? "BBBB" : "AAAA"}`;
      assertError(
        await get(author, reviewPath(component.id, tampered)),
        400,
        "invalid-cursor",
      );
      assert.deepEqual(await counts(), before);
      // Published again: the old cursor names the previous publication.
      const republished = await publish(owner, component.id);
      assertError(
        await get(author, reviewPath(component.id, cursor)),
        400,
        "invalid-cursor",
      );
      const fresh = await reviewPages(author, component.id);
      assert.ok(fresh.every((p) => p.publicationId === republished.id));
      budget.mode = "normal";
    },
  );

  await t.test(
    "a policy change refuses the cursor and the new review drops the document",
    async () => {
      const revocable = await folder("Revocable", [
        [owner, "folder-owner"],
        [author, "contributor"],
      ]);
      const target = await create(
        owner,
        revocable.id,
        "Revocable consumer",
        "diagram",
        consumerText,
      );
      budget.mode = "normal";
      assert.ok(
        listed(await reviewPages(author, component.id)).includes(target.id),
      );
      budget.mode = "tiny";
      const first = await get(author, reviewPath(component.id));
      assert.ok(first.json.nextCursor);
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [revocable.id, author.actor.objectId],
      );
      await db.query("UPDATE policy_state SET epoch=epoch+1");
      assertError(
        await get(author, reviewPath(component.id, first.json.nextCursor)),
        400,
        "invalid-cursor",
      );
      const restarted = await reviewPages(author, component.id);
      assert.equal(JSON.stringify(restarted).includes(target.id), false);
      budget.mode = "normal";
    },
  );
  t.diagnostic(
    `slowest review page ${slowest.ms} ms of ${slowest.pages} paged requests`,
  );
});
