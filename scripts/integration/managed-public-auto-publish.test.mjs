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
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  chartReading,
  savesTableCharts,
} from "../tests/helpers/table-chart-saves.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import {
  MCP_PATH,
  flowAdapter,
  mcpAdapter,
} from "../../server/managed/routes/mcp.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";

/**
 * Public auto-publish on PostgreSQL (owner decision 2026-11-04: "public
 * folders and assets in there must be accessible by default for every
 * logged in user"), through the real composition and routes. Erin (an
 * administrator, who owns the Public area) creates a diagram in Public ›
 * Assets: Bob, an ordinary signed-in person, opens it at once, and the
 * document's publication is its head. Erin's next saves, sent as the
 * editor sends them (the entity tag of the last reply and the review base
 * the editor read when it opened the document), are published too, and Bob
 * reads the new text. Erin's product in
 * Public › Products opens for Bob. What owners left unpublished in Public
 * before (a draft, a published diagram saved since) is published on Erin's
 * first Public read, once, and not on Bob's. A create in Erin's own
 * Personal area stays an unpublished draft that Bob cannot open. A chart
 * that reads a table stays a draft in Public, and the answer says so over
 * HTTP and MCP (DG-593); a save refuses such a chart today
 * (`rows-not-loaded`), so the services here take it by `savesTableCharts`.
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
const DIAGRAM =
  'diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n  - id: a\n';
const DIAGRAM_2 =
  'diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n  - id: a\n  - id: b\n';
const DIAGRAM_3 =
  'diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n  - id: a\n  - id: b\n  - id: c\n';

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-public-auto-publish-db-"));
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

test("Public auto-publish on PostgreSQL: an owner's create and save in Public are readable by everyone", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_public_auto_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-public-auto-"));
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
  const apiKeys = new Map();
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
    const apiKey = `atlas_${randomBytes(48).toString("base64url")}`;
    apiKeys.set(apiKey, actor);
    return { actor, token, csrf, apiKey };
  }
  // Bob is an ordinary signed-in person; Erin is an administrator.
  const bob = await employee("Bob"),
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
    contentCompatibility: savesTableCharts(
      createContentCompatibility({ loadEngine }),
    ),
    catalogCompatibility: createCatalogCompatibility({ loadEngine }),
  };
  const folders = createFolderServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
    directory,
  });
  const logged = [];
  const publishAsked = [];
  let publicReview = null;
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    logger: (entry) => logged.push(entry),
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
      // DG-342: records each document the after-commit Public publish
      // was asked for, so a write outside Public can show it never asks.
      createReviewServices: (config) => {
        const review = createReviewServices({
          ...config,
          ...compatibility,
          loadEngine,
        });
        publicReview = review;
        return {
          ...review,
          publishPublicHead: (args) => {
            publishAsked.push(args.documentId);
            return review.publishPublicHead(args);
          },
        };
      },
    },
  });
  t.after(() => composed.close());
  const port = await serve(t, {
    ...composed.dependencies,
    mcp: mcpAdapter({
      ...composed.dependencies,
      allowedOrigins: [ORIGIN],
      flow: flowAdapter({ loadEngine }),
      appOrigin: ORIGIN,
      authenticateBearer: async (key) => {
        const actor = apiKeys.get(key);
        if (!actor) throw new IdentityError("authentication-required");
        return actor;
      },
    }),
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
  const postJson = (who, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: {
        ...cookie(who),
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      },
      body: text,
    });
  };
  const row = async (id) =>
    (
      await db.query(
        "SELECT d.id,d.publication_id,d.head_revision_id,d.version,p.revision_id AS published_revision_id FROM documents d LEFT JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
        [id],
      )
    ).rows[0];
  const documentEtag = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const createHttp = async (who, folderId, title, yaml, kind = "diagram") => {
    const response = await postJson(who, "/api/v1/documents", {
      folderId,
      title,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(response.status, 201, response.body);
    return response.json;
  };
  // As the editor saves: the head and entity tag of the last reply, and
  // the review base it read when it opened the document.
  const saveAsEditor = (who, id, { head, etag, base }, yaml) =>
    postJson(
      who,
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: head,
        yaml,
        schemaVersion: "1",
        summary: "Save",
        reviewBasePublicationId: base,
      },
      { "If-Match": etag },
    );

  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  const erinPersonal = (
    await folders.ensurePersonalArea({
      actor: erin.actor,
      requestId: randomUUID(),
    })
  ).value.id;

  let flow;
  await t.test(
    "a diagram an owner creates in Public is published at once and opens for every signed-in person",
    async () => {
      flow = await createHttp(erin, pub["public-assets"], "Flow", DIAGRAM);
      const created = await row(flow.id);
      assert.notEqual(created.publication_id, null);
      assert.equal(created.published_revision_id, created.head_revision_id);
      const opened = await getHttp(
        bob,
        `/api/v1/documents/${flow.id}/published`,
      );
      assert.equal(opened.status, 200, opened.body);
    },
  );

  await t.test("the owner's next save in Public is published too", async () => {
    const before = await row(flow.id);
    assert.equal(flow.publicationId, before.publication_id);
    const base = flow.publicationId;
    const first = await saveAsEditor(
      erin,
      flow.id,
      // A create replies without an entity tag; the editor then reads
      // the document, as published.
      { head: flow.headRevisionId, etag: await documentEtag(flow.id), base },
      DIAGRAM_2,
    );
    assert.equal(first.status, 201, first.body);
    const middle = await row(flow.id);
    assert.notEqual(middle.publication_id, before.publication_id);
    assert.equal(middle.published_revision_id, middle.head_revision_id);
    assert.equal(first.headers.etag, await documentEtag(flow.id));
    // The editor still holds the base it opened with.
    const second = await saveAsEditor(
      erin,
      flow.id,
      { head: first.json.id, etag: first.headers.etag, base },
      DIAGRAM_3,
    );
    assert.equal(second.status, 201, second.body);
    const after = await row(flow.id);
    assert.notEqual(after.publication_id, middle.publication_id);
    assert.equal(after.published_revision_id, after.head_revision_id);
    assert.deepEqual(
      logged.filter((e) => e.event === "public-auto-publish-failed"),
      [],
    );
    const opened = await getHttp(bob, `/api/v1/documents/${flow.id}/published`);
    assert.equal(opened.status, 200, opened.body);
    assert.match(opened.body, /- id: c/);
  });

  await t.test(
    "a product an owner creates in Public › Products opens for every signed-in person",
    async () => {
      const response = await postJson(erin, "/api/v1/products", {
        parentFolderId: pub["public-products"],
        name: "Acme Cloud",
        slug: "acme-cloud",
      });
      assert.equal(response.status, 201, response.body);
      const id = response.json.document.id;
      const made = await row(id);
      assert.equal(made.published_revision_id, made.head_revision_id);
      const opened = await getHttp(bob, `/api/v1/products/${id}`);
      assert.equal(opened.status, 200, opened.body);
    },
  );

  await t.test(
    "a change approved from a reader's Personal copy is written into the Public document, and the owner's next save keeps it",
    async () => {
      const source = await row(flow.id);
      const copied = await postJson(bob, "/api/v1/copies", {
        sourcePublicationId: source.publication_id,
      });
      assert.equal(copied.status, 201, copied.body);
      const copyId = copied.json.documentId;
      const copy = await row(copyId);
      const changed = DIAGRAM_3 + "  - id: d\n";
      const saved = await saveAsEditor(
        bob,
        copyId,
        {
          head: copy.head_revision_id,
          etag: await documentEtag(copyId),
          base: source.publication_id,
        },
        changed,
      );
      assert.equal(saved.status, 201, saved.body);
      const submitted = await postJson(bob, "/api/v1/proposals", {
        targetDocumentId: flow.id,
        submittedDocumentId: copyId,
        submittedRevisionId: saved.json.id,
        expectedPublicationId: source.publication_id,
        summary: "Add d.",
      });
      assert.equal(submitted.status, 201, submitted.body);
      const proposal = await getHttp(
        erin,
        `/api/v1/proposals/${submitted.json.id}`,
      );
      assert.equal(proposal.status, 200, proposal.body);
      const approved = await postJson(
        erin,
        `/api/v1/proposals/${submitted.json.id}/approve`,
        {
          expectedPublicationId: source.publication_id,
          submittedRevisionId: saved.json.id,
          comment: "",
        },
        { "If-Match": proposal.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(approved.status, 201, approved.body);
      // The Public document's own head is the approved content: what sits
      // in Public is what readers see.
      const after = await row(flow.id);
      assert.notEqual(after.head_revision_id, source.head_revision_id);
      assert.equal(after.published_revision_id, after.head_revision_id);
      const head = (
        await db.query(
          "SELECT convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id=$1",
          [after.head_revision_id],
        )
      ).rows[0].text;
      assert.equal(head, changed);
      // The copy is named "Flow (copy)"; approving its change keeps the
      // Public document's own title for readers.
      assert.equal(
        (await db.query("SELECT title FROM documents WHERE id=$1", [copyId]))
          .rows[0].title,
        "Flow (copy)",
      );
      const published = (
        await db.query(
          "SELECT m.title FROM publication_display_metadata m WHERE m.publication_id=$1",
          [after.publication_id],
        )
      ).rows[0];
      assert.equal(published.title, "Flow");
      assert.equal(
        (await db.query("SELECT title FROM documents WHERE id=$1", [flow.id]))
          .rows[0].title,
        "Flow",
      );
      const opened = await getHttp(
        bob,
        `/api/v1/documents/${flow.id}/published`,
      );
      assert.equal(opened.status, 200, opened.body);
      assert.match(opened.body, /- id: d/);
      // Erin's next save starts from that head and is published with it.
      const next = await saveAsEditor(
        erin,
        flow.id,
        {
          head: after.head_revision_id,
          etag: await documentEtag(flow.id),
          base: after.publication_id,
        },
        changed + "  - id: e\n",
      );
      assert.equal(next.status, 201, next.body);
      const reread = await getHttp(
        bob,
        `/api/v1/documents/${flow.id}/published`,
      );
      assert.match(reread.body, /- id: d/);
      assert.match(reread.body, /- id: e/);
    },
  );

  await t.test(
    "what owners left unpublished in Public before is published once, on an administrator's first Public read",
    async () => {
      // Services without the automatic publish write as owners did before
      // it: a new draft, and a published diagram saved since.
      const before = createContentServices({
        store,
        tenantId,
        clock: Date.now,
        administratorEvidence,
        ...compatibility,
      });
      const create = async (title) =>
        (
          await before.create({
            actor: erin.actor,
            input: {
              folderId: pub["public-assets"],
              title,
              kind: "diagram",
              yaml: DIAGRAM,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value;
      const hidden = await create("Hidden");
      assert.equal((await row(hidden.id)).publication_id, null);
      const published = await row(flow.id);
      await before.save({
        actor: erin.actor,
        documentId: flow.id,
        input: {
          expectedRevisionId: published.head_revision_id,
          yaml: DIAGRAM,
          schemaVersion: "1",
          summary: "Save",
          reviewBasePublicationId: published.publication_id,
        },
        ifMatch: await documentEtag(flow.id),
        requestId: randomUUID(),
      });
      const saved = await row(flow.id);
      assert.notEqual(saved.published_revision_id, saved.head_revision_id);
      const notYet = await getHttp(
        bob,
        `/api/v1/documents/${hidden.id}/published`,
      );
      assert.equal(notYet.status, 404, notYet.body);

      // Bob's Public read publishes nothing and leaves it for an
      // administrator's.
      assert.equal((await getHttp(bob, "/api/v1/public")).status, 200);
      assert.equal((await row(hidden.id)).publication_id, null);

      // A starter run that holds a live lease defers the catch-up: its
      // starters are drafts until the run approves them itself.
      const runToken = randomUUID();
      await db.query(
        "INSERT INTO starter_content(tenant_id,owner_id,state,lease_expires_at,run_token) VALUES($1,$2,'running',clock_timestamp()+interval '10 minutes',$3)",
        [tenantId, erin.actor.id, runToken],
      );
      assert.equal((await getHttp(erin, "/api/v1/public")).status, 200);
      assert.equal((await row(hidden.id)).publication_id, null);
      // GitHub #25: a run released or lapsed long ago (production's paused
      // 2026-10-12 run) keeps the state 'running' but no longer holds the
      // catch-up back.
      await db.query(
        "UPDATE starter_content SET run_token=NULL,lease_expires_at=clock_timestamp()-interval '1 minute' WHERE tenant_id=$1",
        [tenantId],
      );

      assert.equal((await getHttp(erin, "/api/v1/public")).status, 200);
      // Production incident 2026-11-07: the read answers at once; the
      // publishing finishes in the background.
      await composed.publicCatchUpIdle();
      const now = await row(hidden.id);
      assert.equal(now.published_revision_id, now.head_revision_id);
      const caughtUp = await row(flow.id);
      assert.equal(caughtUp.published_revision_id, caughtUp.head_revision_id);
      const opened = await getHttp(
        bob,
        `/api/v1/documents/${hidden.id}/published`,
      );
      assert.equal(opened.status, 200, opened.body);
      const catchUp = logged.filter((e) =>
        e.event?.startsWith("public-catch-up"),
      );
      assert.deepEqual(
        catchUp
          .filter((e) => e.event !== "public-catch-up-head")
          .map(({ durationMs, ...e }) =>
            e.event === "public-catch-up"
              ? { ...e, timed: Number.isInteger(durationMs) }
              : e,
          ),
        [
          { event: "public-catch-up-started", pending: 2 },
          { event: "public-catch-up", published: 2, failed: 0, timed: true },
        ],
      );
      // Production 2026-11-07: each head's try is logged, with its timing.
      assert.deepEqual(
        catchUp
          .filter((e) => e.event === "public-catch-up-head")
          .map(({ waitMs, durationMs, ...e }) => ({
            ...e,
            timed: Number.isInteger(waitMs) && Number.isInteger(durationMs),
          }))
          .sort((a, b) => (a.documentId < b.documentId ? -1 : 1)),
        [hidden.id, flow.id].sort().map((documentId) => ({
          event: "public-catch-up-head",
          documentId,
          outcome: "published",
          timed: true,
        })),
      );

      // Once per start: a later draft waits for its owner's next save.
      const later = await create("Later");
      assert.equal((await getHttp(erin, "/api/v1/public")).status, 200);
      await composed.publicCatchUpIdle();
      assert.equal((await row(later.id)).publication_id, null);
    },
  );

  // DG-593: a chart that reads a table. The table is a library table of Erin's own.
  const STAYED_DRAFT = {
    reason: "reads-table",
    message:
      "Saved as a draft. Saving does not publish a chart that has or reads a table yet.",
  };
  const CHART = CHART_STARTERS["chart-only"];
  const { id: figures } = await store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: erinPersonal,
      ownerId: erin.actor.id,
      title: "Figures",
      kind: "table",
      visibility: "shared",
      revision: {
        sourceBytes: Buffer.from(
          "table: 1\ntitle: Figures\none: item\ncolumns:\n  - { key: name, label: Name, type: text }\nviews:\n  - { id: all, name: All, kind: grid }\n",
        ),
        actorId: erin.actor.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: CONTENT_RENDERER,
      },
      audit: {
        actorId: erin.actor.id,
        action: "document.create",
        requestId: randomUUID(),
      },
    }),
  );
  const LINKED = chartReading(figures);
  const inAssets = (title, yaml) =>
    createHttp(erin, pub["public-assets"], title, yaml, "chart");
  /** Erin's save of `id`'s head, over HTTP. */
  const savesHead = async (id, yaml) => {
    const { head_revision_id: head, publication_id: base } = await row(id);
    const saved = await saveAsEditor(
      erin,
      id,
      { head, etag: await documentEtag(id), base },
      yaml,
    );
    assert.equal(saved.status, 201, saved.body);
    return saved.json;
  };
  const isPublished = async (id) => {
    const now = await row(id);
    assert.notEqual(now.publication_id, null);
    assert.equal(now.published_revision_id, now.head_revision_id);
  };

  // Case 48. Red when publishHeadIn (review-services.mjs) no longer calls `refuseTables`: the
  // chart's own check still refuses, with another code.
  await t.test(
    "DG-593: a library chart that reads a table is not published by its create or its save; a plain one is",
    async () => {
      const linked = await inAssets("Linked", LINKED);
      assert.equal((await row(linked.id)).publication_id, null);
      const saved = await savesHead(linked.id, `${LINKED}# Later\n`);
      const now = await row(linked.id);
      assert.equal(now.head_revision_id, saved.id);
      assert.equal(now.publication_id, null);
      assert.deepEqual(
        logged
          .filter(
            (e) =>
              e.event === "public-auto-publish-failed" &&
              e.documentId === linked.id,
          )
          .map(({ code }) => code),
        ["dependency-unpublished", "dependency-unpublished"],
      );
      const opened = await getHttp(
        bob,
        `/api/v1/documents/${linked.id}/published`,
      );
      assert.equal(opened.status, 404, opened.body);
      const plain = await inAssets("Plain", CHART);
      await isPublished(plain.id);
    },
  );

  // Case 49. Red when publishPublic (composition.mjs) only writes its log line and answers null.
  await t.test(
    "DG-593: the answer over HTTP says that the chart stayed a draft, and nothing when it was published",
    async () => {
      const linked = await inAssets("Linked, told", LINKED);
      assert.deepEqual(linked.stayedDraft, STAYED_DRAFT);
      const saved = await savesHead(linked.id, `${LINKED}# Later\n`);
      assert.deepEqual(saved.stayedDraft, STAYED_DRAFT);
      const read = await getHttp(erin, `/api/v1/documents/${linked.id}`);
      assert.equal(read.status, 200, read.body);
      assert.ok(!("stayedDraft" in read.json));

      const plain = await inAssets("Plain, silent", CHART);
      assert.ok(!("stayedDraft" in plain));
      const again = await savesHead(plain.id, `${CHART}# Later\n`);
      assert.ok(!("stayedDraft" in again));
      await isPublished(plain.id);

      // A request repeated with its key creates nothing and answers what is stored: no field.
      const key = { "Idempotency-Key": randomUUID() },
        body = {
          folderId: pub["public-assets"],
          title: "Asked twice",
          kind: "chart",
          yaml: LINKED,
          schemaVersion: "1",
          dependencySelections: [],
        };
      const first = await postJson(erin, "/api/v1/documents", body, key),
        second = await postJson(erin, "/api/v1/documents", body, key);
      assert.equal(first.status, 201, first.body);
      assert.deepEqual(first.json.stayedDraft, STAYED_DRAFT);
      assert.equal(second.json.id, first.json.id, second.body);
      assert.ok(!("stayedDraft" in second.json));
    },
  );

  // Case 51. Red when publishHeadIn (review-services.mjs) no longer calls `refuseTables`, as in
  // case 48. The start's own catch-up ran above, so this one is asked directly.
  await t.test(
    "DG-593: the catch-up publishes the plain draft and leaves the chart that reads a table",
    async () => {
      const before = createContentServices({
        store,
        tenantId,
        clock: Date.now,
        administratorEvidence,
        ...compatibility,
      });
      const draft = async (title, yaml) =>
        (
          await before.create({
            actor: erin.actor,
            input: {
              folderId: pub["public-assets"],
              title,
              kind: "chart",
              yaml,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          })
        ).value.id;
      const plain = await draft("Waiting, plain", CHART),
        linked = await draft("Waiting, linked", LINKED);
      const run = () =>
        publicReview.publishUnpublishedPublic({
          actor: erin.actor,
          requestId: randomUUID(),
        });
      const first = await run();
      assert.equal(first.skipped, null);
      await isPublished(plain);
      const left = await row(linked);
      assert.equal(left.publication_id, null);
      assert.equal(
        first.stuck.find(({ documentId }) => documentId === linked)?.error.code,
        "dependency-unpublished",
      );
      const was = await row(plain);
      const second = await run();
      assert.equal(second.published, 0);
      assert.deepEqual([await row(plain), await row(linked)], [was, left]);
    },
  );

  /** One call of the MCP tool `chart` as Erin: its answer. */
  const chartTool = async (args) => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "chart", arguments: args },
    });
    const response = await call(port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${erin.apiKey}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
    assert.equal(response.status, 200, response.body);
    const { result } = response.json;
    assert.ok(result?.content, response.body);
    assert.notEqual(result.isError, true, response.body);
    return JSON.parse(result.content[0].text);
  };
  const writesHead = async (documentId, text) =>
    chartTool({
      verb: "write",
      documentId,
      etag: await documentEtag(documentId),
      expectedRevisionId: (await row(documentId)).head_revision_id,
      text,
      editLive: true,
    });

  // Case 95. Red when the chart tool's write (mcp/chart-tools.mjs, `{ yaml: _yaml, ...revision }`)
  // answers only the revision's id.
  await t.test(
    "DG-593: the answer over MCP says it too, for a chart of the library and of a document",
    async () => {
      const made = await chartTool({
        verb: "create",
        folderId: pub["public-assets"],
        title: "Linked over MCP",
        text: LINKED,
        editLive: true,
      });
      assert.deepEqual(made.document.stayedDraft, STAYED_DRAFT);
      const { id } = made.document;
      const written = await writesHead(id, `${LINKED}# Later\n`);
      assert.deepEqual(written.revision.stayedDraft, STAYED_DRAFT);
      assert.equal((await row(id)).publication_id, null);

      const page = await createHttp(
        erin,
        pub["public-assets"],
        "Page",
        "# Page\n",
        "doc",
      );
      const own = (
        await chartTool({
          verb: "create",
          parentDocumentId: page.id,
          title: "Page chart",
          text: CHART,
          editLive: true,
        })
      ).document.id;
      await savesHead(page.id, `# Page\n\n::chart-asset{ref=ws/${own}}\n`);
      await isPublished(own);
      const before = await row(own);
      const changed = await writesHead(own, LINKED);
      assert.deepEqual(changed.revision.stayedDraft, STAYED_DRAFT);
      const now = await row(own);
      assert.equal(now.head_revision_id, changed.revision.id);
      assert.equal(now.publication_id, before.publication_id);
      // Plain again, it is published, and the answer says nothing.
      const plain = await writesHead(own, `${CHART}# Later\n`);
      assert.ok(!("stayedDraft" in plain.revision));
      await isPublished(own);
    },
  );

  await t.test(
    "a create in the owner's own Personal area stays an unpublished draft",
    async () => {
      const draft = await createHttp(erin, erinPersonal, "Sketch", DIAGRAM);
      assert.equal((await row(draft.id)).publication_id, null);
      const opened = await getHttp(
        bob,
        `/api/v1/documents/${draft.id}/published`,
      );
      assert.equal(opened.status, 404, opened.body);
    },
  );

  await t.test(
    "a create or save outside Public runs no auto-publish transaction; one in Public does (DG-342)",
    async () => {
      // The Public create and saves above each asked.
      assert.ok(publishAsked.includes(flow.id));
      const asked = publishAsked.length;
      const sketch = await createHttp(erin, erinPersonal, "Sketch 2", DIAGRAM);
      const saved = await saveAsEditor(
        erin,
        sketch.id,
        {
          head: sketch.headRevisionId,
          etag: await documentEtag(sketch.id),
          base: null,
        },
        DIAGRAM_2,
      );
      assert.equal(saved.status, 201, saved.body);
      assert.equal(
        publishAsked.length,
        asked,
        "no publish asked outside Public",
      );
      assert.equal((await row(sketch.id)).publication_id, null);
      // Back in Public, the next save asks and publishes again.
      const before = await row(flow.id);
      const again = await saveAsEditor(
        erin,
        flow.id,
        {
          head: before.head_revision_id,
          etag: await documentEtag(flow.id),
          base: before.publication_id,
        },
        DIAGRAM,
      );
      assert.equal(again.status, 201, again.body);
      assert.deepEqual(publishAsked.slice(asked), [flow.id]);
      const after = await row(flow.id);
      assert.equal(after.published_revision_id, after.head_revision_id);
    },
  );

  // DG-610: the workspace's brand settings, as an administrator saved them (both off is the
  // default); every case below leaves them off.
  const allowInPublic = (offBrandPublic, folderSystemsPublic = false) =>
    db.query(
      "INSERT INTO brand_settings(tenant_id,off_brand_public,folder_systems_public,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT (tenant_id) DO UPDATE SET off_brand_public=$2,folder_systems_public=$3,updated_by=$4,version=brand_settings.version+1,updated_at=clock_timestamp()",
      [tenantId, offBrandPublic, folderSystemsPublic, erin.actor.id],
    );
  const OFF = `brand: off\n${DIAGRAM_2}`;

  await t.test(
    "DG-610: an off-brand save in Public stays a draft; what readers see does not change",
    async () => {
      const made = await createHttp(
        erin,
        pub["public-assets"],
        "Off save",
        DIAGRAM,
      );
      const before = await row(made.id);
      assert.notEqual(before.publication_id, null);
      const saved = await saveAsEditor(
        erin,
        made.id,
        {
          head: before.head_revision_id,
          etag: await documentEtag(made.id),
          base: before.publication_id,
        },
        OFF,
      );
      assert.equal(saved.status, 201, saved.body);
      const after = await row(made.id);
      assert.equal(after.head_revision_id, saved.json.id);
      assert.equal(after.publication_id, before.publication_id);
      const seen = await getHttp(bob, `/api/v1/documents/${made.id}/published`);
      assert.equal(seen.status, 200, seen.body);
      assert.doesNotMatch(seen.body, /brand: off/);
    },
  );

  // DG-610: a team folder of Erin's own, outside Public. What is published in it keeps its
  // publication when it moves.
  const team = await store.transaction(
    async (tx) => {
      const made = await tx.folders.create({
        audit: {
          actorId: erin.actor.id,
          action: "public-move.fixture",
          requestId: randomUUID(),
        },
        name: "Erin's team",
        ownerIds: [erin.actor.id],
        accessMode: "restricted",
      });
      await tx.grants.add({
        folderId: made.id,
        tenantId,
        principalType: "user",
        objectId: erin.actor.objectId,
        role: "folder-owner",
      });
      return made;
    },
    { policyMutation: true },
  );
  // Outside a Personal area a new folder names its owners, each with a folder-owner grant.
  const erinOwns = { type: "user", tenantId, objectId: erin.actor.objectId };
  const folderIn = async (parentId, folderName) =>
    (
      await folders.create({
        actor: erin.actor,
        input: {
          parentId,
          name: folderName,
          accessMode: "inherited",
          owners: [erinOwns],
          grants: [{ principal: erinOwns, role: "folder-owner" }],
        },
        requestId: randomUUID(),
      })
    ).value.id;
  /** A diagram of Erin's in `folderId`, published where it is. */
  const publishedIn = async (folderId, title, yaml) => {
    const made = await createHttp(erin, folderId, title, yaml);
    const submitted = await postJson(erin, "/api/v1/proposals", {
      targetDocumentId: made.id,
      submittedDocumentId: made.id,
      submittedRevisionId: made.headRevisionId,
      expectedPublicationId: null,
      summary: "First version",
    });
    assert.equal(submitted.status, 201, submitted.body);
    const proposal = await getHttp(
      erin,
      `/api/v1/proposals/${submitted.json.id}`,
    );
    const approved = await postJson(
      erin,
      `/api/v1/proposals/${submitted.json.id}/approve`,
      {
        expectedPublicationId: null,
        submittedRevisionId: submitted.json.submittedRevisionId,
        comment: "",
      },
      { "If-Match": proposal.headers.etag, "Idempotency-Key": randomUUID() },
    );
    assert.equal(approved.status, 201, approved.body);
    assert.notEqual((await row(made.id)).publication_id, null);
    return made.id;
  };
  const moveOf = (kind, id, destinationFolderId = pub["public-assets"]) => ({
    preview: () =>
      postJson(erin, `/api/v1/${kind}/${id}/move-preview`, {
        destinationFolderId,
      }),
    commit: (p) =>
      postJson(
        erin,
        `/api/v1/${kind}/${id}/move`,
        {
          previewId: p.id,
          destinationFolderId: p.destinationFolderId,
          expectedDestinationEtag: p.destinationEtag,
          acknowledgeExposure: true,
        },
        { "If-Match": p.sourceEtag },
      ),
  });
  const placeOf = async (kind, id) =>
    (
      await db.query(
        kind === "folders"
          ? "SELECT parent_id AS place,version FROM folders WHERE id=$1"
          : "SELECT folder_id AS place,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const refusedMove = (response) => {
    assert.equal(response.status, 400, response.body);
    assert.equal(response.json.code, "invalid-request", response.body);
    assert.equal(response.json.rule, "off-brand-public", response.body);
  };

  // Red without the check in move-services.mjs: both moves answer 200, and the off-brand
  // diagram stands published in Public while the workspace does not allow it.
  await t.test(
    "DG-610: a published off-brand diagram, and a folder holding one, do not move into Public",
    async () => {
      const box = await folderIn(team.id, "Box"),
        deep = await folderIn(box, "Deep");
      const alone = await publishedIn(team.id, "Off alone", OFF);
      await publishedIn(deep, "Off below", OFF);
      for (const [kind, id] of [
        ["documents", alone],
        ["folders", box],
      ]) {
        const move = moveOf(kind, id),
          before = await placeOf(kind, id);
        refusedMove(await move.preview());
        // Previewed while it was allowed, moved after it was switched off.
        await allowInPublic(true);
        const previewed = await move.preview();
        assert.equal(previewed.status, 200, previewed.body);
        await allowInPublic(false);
        refusedMove(await move.commit(previewed.json));
        assert.deepEqual(await placeOf(kind, id), before);
        // Allowed again, the same preview moves it.
        await allowInPublic(true);
        const moved = await move.commit(previewed.json);
        await allowInPublic(false);
        assert.equal(moved.status, 200, moved.body);
        assert.equal((await placeOf(kind, id)).place, pub["public-assets"]);
      }
    },
  );

  await t.test(
    "DG-610: a publication made after the preview counts; an unpublished off-brand diagram moves",
    async () => {
      const box = await folderIn(team.id, "Later box");
      await createHttp(erin, box, "Off draft", OFF);
      const move = moveOf("folders", box),
        previewed = await move.preview();
      assert.equal(previewed.status, 200, previewed.body);
      const late = await folderIn(team.id, "Late box"),
        lateMove = moveOf("folders", late);
      const latePreview = await lateMove.preview();
      assert.equal(latePreview.status, 200, latePreview.body);
      await publishedIn(late, "Off since", OFF);
      const before = await placeOf("folders", late);
      refusedMove(await lateMove.commit(latePreview.json));
      assert.deepEqual(await placeOf("folders", late), before);
      const again = await move.preview();
      const moved = await move.commit(again.json);
      assert.equal(moved.status, 200, moved.body);
    },
  );

  const trash = async (kind, id) => {
    const etag =
      kind === "folders"
        ? (await getHttp(erin, `/api/v1/folders/${id}`)).headers.etag
        : await documentEtag(id);
    const deleted = await call(port, `/api/v1/${kind}/${id}`, {
      method: "DELETE",
      headers: {
        ...cookie(erin),
        Origin: ORIGIN,
        "X-CSRF-Token": erin.csrf,
        "If-Match": etag,
      },
    });
    assert.equal(deleted.status, 204, deleted.body);
  };

  // Red without the check of the Trash in brand-public.mjs: the move answers 200, and the
  // restore then leaves the off-brand diagram published in Public.
  await t.test(
    "DG-610: a folder holding a published off-brand diagram in a subfolder in the Trash does not move into Public",
    async () => {
      const box = await folderIn(team.id, "Trash box"),
        deep = await folderIn(box, "Trash deep"),
        off = await publishedIn(deep, "Off in the Trash", OFF);
      await trash("folders", deep);
      const move = moveOf("folders", box),
        before = await placeOf("folders", box);
      const refused = (response) => {
        assert.equal(response.status, 400, response.body);
        assert.equal(response.json.rule, "public-move-trashed", response.body);
      };
      refused(await move.preview());
      await allowInPublic(true);
      const previewed = await move.preview();
      assert.equal(previewed.status, 200, previewed.body);
      await allowInPublic(false);
      refused(await move.commit(previewed.json));
      assert.deepEqual(await placeOf("folders", box), before);
      // Restored, it is where it was, published, and outside Public.
      const entry = await getHttp(erin, `/api/v1/deleted-folders/${deep}`);
      assert.equal(entry.status, 200, entry.body);
      const restored = await postJson(
        erin,
        `/api/v1/folders/${deep}/restore-deleted`,
        {},
        { "If-Match": entry.headers.etag },
      );
      assert.equal(restored.status, 200, restored.body);
      assert.notEqual((await row(off)).publication_id, null);
      assert.equal((await placeOf("folders", box)).place, team.id);
      refusedMove(await move.preview());
      // What the refusal advises works: moved out of the folder, it no longer holds it back.
      const out = moveOf("folders", deep, team.id),
        outside = await out.commit((await out.preview()).json);
      assert.equal(outside.status, 200, outside.body);
      const moved = await move.commit((await move.preview()).json);
      assert.equal(moved.status, 200, moved.body);
      assert.equal((await placeOf("folders", box)).place, pub["public-assets"]);
    },
  );

  await t.test(
    "DG-673: a folder holding a published off-brand document in the Trash by itself does not move into Public",
    async () => {
      const box = await folderIn(team.id, "Lone box"),
        off = await publishedIn(box, "Off alone in the Trash", OFF);
      await trash("documents", off);
      const move = moveOf("folders", box),
        before = await placeOf("folders", box);
      const refused = (response) => {
        assert.equal(response.status, 400, response.body);
        assert.equal(response.json.rule, "public-move-trashed", response.body);
      };
      refused(await move.preview());
      await allowInPublic(true);
      const previewed = await move.preview();
      await allowInPublic(false);
      assert.equal(previewed.status, 200, previewed.body);
      refused(await move.commit(previewed.json));
      assert.deepEqual(await placeOf("folders", box), before);
    },
  );

  await t.test(
    "DG-610: what was in Public comes back from the Trash to its own place, off-brand or not",
    async () => {
      await allowInPublic(true);
      const kept = await createHttp(
        erin,
        pub["public-assets"],
        "Off kept",
        OFF,
      );
      await allowInPublic(false);
      const before = await row(kept.id);
      assert.notEqual(before.publication_id, null);
      const deleted = await call(port, `/api/v1/documents/${kept.id}`, {
        method: "DELETE",
        headers: {
          ...cookie(erin),
          Origin: ORIGIN,
          "X-CSRF-Token": erin.csrf,
          "If-Match": await documentEtag(kept.id),
        },
      });
      assert.equal(deleted.status, 204, deleted.body);
      const restored = await postJson(
        erin,
        `/api/v1/documents/${kept.id}/restore-deleted`,
        {},
        { "If-Match": await documentEtag(kept.id) },
      );
      assert.equal(restored.status, 200, restored.body);
      assert.equal(
        (await placeOf("documents", kept.id)).place,
        pub["public-assets"],
      );
      assert.equal((await row(kept.id)).publication_id, before.publication_id);
    },
  );
});
