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
import { FACTS_READ_BUDGET } from "../../server/managed/facts.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createReconcileServices } from "../../server/managed/reconcile-services.mjs";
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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Serves the real managed server (createManagedServer with the mounted route
 * table from routes/index.mjs) over the composed dependencies.
 */
async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-proposal-db-"));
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

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers.etag, undefined);
}

test("proposal routes on PostgreSQL: submit, self-approval, publication, decisions, idempotency, revocation", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_proposals_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-proposal-engine-"),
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
  const actors = new Map();
  const evidence = new Map();
  async function employee(displayName) {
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
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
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
    return { actor, token, csrf };
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const audit = () => ({
    actorId: owner.actor.id,
    action: "proposal-routes.fixture",
    requestId: randomUUID(),
  });
  async function folder(folderName, grants) {
    return store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: audit(),
          name: folderName,
          ownerIds: [owner.actor.id],
          accessMode: "restricted",
        });
        for (const [who, role] of grants)
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  }
  const shared = await folder("Shared", [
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
  // The real composition, once with default read budgets and once with read
  // services limited to a one-candidate page budget (at most four candidates
  // examined per page). Only the directory, the compatibility profiles and
  // that budget are seams; the composition builds the proposal adapter over
  // its own review and read services.
  const compose = (readBudget) => {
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
        ...(readBudget
          ? {
              createReadServices: (config) =>
                createManagedReadServices({ ...config, readBudget }),
            }
          : {}),
      },
    });
    t.after(() => composed.close());
    assert.equal(
      composed.dependencies.proposals.pagination,
      composed.dependencies.reads.pagination,
    );
    return {
      ...composed.dependencies,
      // Eligibility rechecks are covered by the auth-routes suites. Here the
      // cookie maps to the stored session; Origin and CSRF go through the
      // real composed identity against PostgreSQL, and every service
      // rechecks the session row and evaluates policy in its own
      // transactions.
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
    };
  };
  const serviceConfig = { store, tenantId, clock: Date.now };
  const content = createContentServices({ ...serviceConfig, ...compatibility });
  const port = await serve(t, compose());
  const tinyPort = await serve(
    t,
    compose({ ...FACTS_READ_BUDGET, candidates: 1 }),
  );

  const unsafe = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    "Content-Type": "application/json",
    ...extra,
  });
  const post = (who, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: unsafe(who, {
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      }),
      body: text,
    });
  };
  const get = (who, path, headers = {}) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}`, ...headers },
    });
  /** DG-338: a conditional read's 200 carries the strong tag of its body (snapshot tokens
   * numbered by first appearance), and asking again with it is 304 with no body, although
   * every answer writes fresh snapshot tokens. */
  const bodyTag = (text) => {
    const order = new Map();
    const numbered = text.replace(/"snapshot:[A-Za-z0-9_-]+"/g, (token) => {
      if (!order.has(token)) order.set(token, order.size);
      return `"snapshot:#${order.get(token)}"`;
    });
    return `"${createHash("sha256").update(numbered).digest("hex")}"`;
  };
  const notModified = async (who, path, answer) => {
    assert.equal(answer.headers.etag, bodyTag(answer.body), path);
    const again = await get(who, path, {
      "If-None-Match": answer.headers.etag,
    });
    assert.equal(again.status, 304, path);
    assert.equal(again.body, "", path);
    assert.equal(again.headers.etag, answer.headers.etag, path);
    assert.equal(again.headers["cache-control"], "no-store", path);
  };
  const submit = (who, body) => post(who, "/api/v1/proposals", body);
  const approve = (who, proposalId, body, ifMatch, key) =>
    post(who, `/api/v1/proposals/${proposalId}/approve`, body, {
      "If-Match": ifMatch,
      "Idempotency-Key": key,
    });
  const decide = (who, proposalId, body, ifMatch) =>
    post(who, `/api/v1/proposals/${proposalId}/decision`, body, {
      "If-Match": ifMatch,
    });
  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT jsonb_agg(jsonb_build_array(id,status,version) ORDER BY id) FROM proposals) AS proposals,(SELECT count(*)::int FROM publications) AS publications,(SELECT count(*)::int FROM idempotency_results) AS keys,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM event_outbox) AS events,(SELECT jsonb_agg(jsonb_build_array(id,head_revision_id,publication_id,version) ORDER BY id) FROM documents) AS documents",
      )
    ).rows[0];
  const yaml =
    '# Exact\r\ndiagram: "1"\nnodes:\n  - id: root # Ω  \nedges: []\n';
  const create = async (who, folderId, title) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind: "diagram",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const initial = (d, summary = "Initial publication") => ({
    targetDocumentId: d.id,
    submittedDocumentId: d.id,
    submittedRevisionId: d.headRevisionId,
    expectedPublicationId: null,
    summary,
  });
  const approval = (p, comment = "Approved") => ({
    expectedPublicationId: p.expectedPublicationId,
    submittedRevisionId: p.submittedRevisionId,
    comment,
  });
  const ids = async (who, path) => {
    const out = [];
    let cursor = null,
      pages = 0;
    do {
      const response = await get(
        who,
        `${path}${path.includes("?") ? "&" : "?"}limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      assert.equal(response.status, 200, response.body);
      // Count-safe: a page holds one item and a continuation appears only
      // when another readable item exists.
      assert.equal(response.json.items.length, 1, response.body);
      out.push(response.json.items[0]);
      cursor = response.json.nextCursor;
      pages++;
    } while (cursor);
    assert.equal(pages, out.length);
    return out;
  };

  const diagram = await create(owner, shared.id, "Shared diagram");
  let proposal, proposalEtag, publication;

  await t.test(
    "submit: an owner proposes the initial publication",
    async () => {
      const before = await snapshot();
      const refused = await post(owner, "/api/v1/proposals", initial(diagram), {
        Origin: "https://evil.example",
      });
      assertError(refused, 403, "csrf-invalid");
      assertError(
        await submit(owner, { ...initial(diagram), authorId: author.actor.id }),
        400,
        "invalid-request",
      );
      // A stranger cannot submit against a target it cannot read.
      assertError(await submit(stranger, initial(diagram)), 404, "not-found");
      assert.deepEqual(await snapshot(), before);

      const response = await submit(owner, initial(diagram));
      assert.equal(response.status, 201, response.body);
      assert.equal(response.headers.etag, undefined);
      validateManagedModel("Proposal", response.json);
      proposal = response.json;
      assert.equal(proposal.status, "submitted");
      assert.equal(proposal.authorId, owner.actor.id);
      assert.equal(proposal.expectedPublicationId, null);
    },
  );

  await t.test(
    "reads: proposal ETag, review and snapshot; 404 parity",
    async () => {
      const response = await get(owner, `/api/v1/proposals/${proposal.id}`);
      assert.equal(response.status, 200, response.body);
      validateManagedModel("ReviewProposal", response.json);
      assert.equal(response.json.status, "submitted");
      assert.equal(response.json.baseStatus, "current");
      proposalEtag = response.headers.etag;
      assert.equal(
        proposalEtag,
        aggregateEtag({
          tenantId,
          kind: "proposal",
          id: proposal.id,
          version: "1",
        }),
      );
      const review = await get(
        owner,
        `/api/v1/proposals/${proposal.id}/review`,
      );
      assert.equal(review.status, 200, review.body);
      validateManagedModel("Review", review.json);
      assert.equal(review.headers.etag, proposalEtag);
      assert.equal(review.json.base, null);
      assert.equal(
        review.json.access.capabilities["publication.approve"].allowed,
        true,
      );
      const snap = await get(
        owner,
        `/api/v1/proposals/${proposal.id}/snapshot`,
      );
      assert.equal(snap.status, 200, snap.body);
      validateManagedModel("RenderSnapshot", snap.json);
      // DG-338: the snapshot's tag is the tag of its body, not the proposal ETag (an
      // If-Match token the proposal and review reads carry).
      assert.notEqual(snap.headers.etag, proposalEtag);
      await notModified(
        owner,
        `/api/v1/proposals/${proposal.id}/snapshot`,
        snap,
      );
      // Snapshot IDs are opaque per response; everything else is the same
      // submitted snapshot the review shows.
      const withoutId = (s) => ({
        ...s,
        root: { ...s.root, snapshotId: null },
      });
      assert.deepEqual(withoutId(snap.json), withoutId(review.json.submitted));
      assert.equal(snap.json.root.revisionId, diagram.headRevisionId);

      // A reader of the folder, a stranger and an unknown ID: one 404.
      for (const who of [reader, stranger])
        for (const suffix of ["", "/review", "/snapshot"])
          assertError(
            await get(who, `/api/v1/proposals/${proposal.id}${suffix}`),
            404,
            "not-found",
          );
      assertError(
        await get(owner, `/api/v1/proposals/${randomUUID()}`),
        404,
        "not-found",
      );
      // Nothing is published yet.
      assertError(
        await get(reader, `/api/v1/documents/${diagram.id}/published`),
        404,
        "not-found",
      );
    },
  );

  await t.test("approve: refusals write nothing", async () => {
    const before = await snapshot();
    const body = approval(proposal);
    // A reader may read the folder but is no reviewer: same 404 as unknown.
    assertError(
      await approve(reader, proposal.id, body, proposalEtag, randomUUID()),
      404,
      "not-found",
    );
    assertError(
      await approve(stranger, proposal.id, body, proposalEtag, randomUUID()),
      404,
      "not-found",
    );
    assertError(
      await approve(owner, randomUUID(), body, proposalEtag, randomUUID()),
      404,
      "not-found",
    );
    // Stale If-Match.
    assertError(
      await approve(
        owner,
        proposal.id,
        body,
        aggregateEtag({
          tenantId,
          kind: "proposal",
          id: proposal.id,
          version: "2",
        }),
        randomUUID(),
      ),
      412,
      "precondition-failed",
    );
    // Missing headers.
    assertError(
      await post(owner, `/api/v1/proposals/${proposal.id}/approve`, body, {
        "Idempotency-Key": randomUUID(),
      }),
      428,
      "precondition-required",
    );
    assertError(
      await post(owner, `/api/v1/proposals/${proposal.id}/approve`, body, {
        "If-Match": proposalEtag,
      }),
      400,
      "invalid-request",
    );
    // The reviewed snapshot must be the submitted one.
    assertError(
      await approve(
        owner,
        proposal.id,
        { ...body, submittedRevisionId: randomUUID() },
        proposalEtag,
        randomUUID(),
      ),
      409,
      "conflict",
    );
    assert.deepEqual(await snapshot(), before);
  });

  await t.test(
    "G-REVOCATION grace: reads continue, approval is 503",
    async () => {
      const live = actors.get(owner.token);
      actors.set(owner.token, { ...live, writableUntil: Date.now() - 1 });
      try {
        const before = await snapshot();
        assert.equal(
          (await get(owner, `/api/v1/proposals/${proposal.id}`)).status,
          200,
        );
        assert.equal(
          (await get(owner, `/api/v1/proposals/${proposal.id}/review`)).status,
          200,
        );
        const refused = await approve(
          owner,
          proposal.id,
          approval(proposal),
          proposalEtag,
          randomUUID(),
        );
        assertError(refused, 503, "session-read-only");
        assert.equal(refused.headers["set-cookie"], undefined);
        assertError(
          await decide(
            owner,
            proposal.id,
            { decision: "reject", comment: "" },
            proposalEtag,
          ),
          503,
          "session-read-only",
        );
        assertError(
          await submit(owner, initial(diagram)),
          503,
          "session-read-only",
        );
        assert.deepEqual(await snapshot(), before);
      } finally {
        actors.set(owner.token, live);
      }
    },
  );

  const key = randomUUID();
  let approvedEtag;
  await t.test(
    "self-approval publishes atomically and is visible to readers",
    async () => {
      const before = await snapshot();
      const response = await post(
        owner,
        `/api/v1/proposals/${proposal.id}/approve`,
        approval(proposal),
        {
          "If-Match": proposalEtag,
          "Idempotency-Key": key,
          "X-Request-Id": "client-approval",
        },
      );
      assert.equal(response.status, 201, response.body);
      validateManagedModel("PublicPublication", response.json);
      publication = response.json;
      approvedEtag = response.headers.etag;
      assert.equal(
        approvedEtag,
        aggregateEtag({
          tenantId,
          kind: "proposal",
          id: proposal.id,
          version: "2",
        }),
      );
      // Author and approver are recorded separately even when identical.
      assert.equal(publication.author.id, owner.actor.id);
      assert.equal(publication.approver.id, owner.actor.id);
      assert.equal(publication.documentId, diagram.id);
      assert.equal(publication.revisionId, diagram.headRevisionId);
      assert.equal(publication.number, 1);

      const after = await snapshot();
      assert.equal(after.publications, before.publications + 1);
      assert.equal(after.keys, before.keys + 1);
      assert.equal((await record(diagram.id)).publicationId, publication.id);
      // Audit in the same transaction, under a server request ID.
      const audits = (
        await db.query(
          "SELECT action,request_id FROM audit WHERE action='publication.approve' AND resource_id IN ($1,$2,$3)",
          [proposal.id, publication.id, diagram.id],
        )
      ).rows;
      assert.ok(audits.length >= 1);
      for (const row of audits) {
        assert.match(row.request_id, UUID);
        assert.notEqual(row.request_id, "client-approval");
      }
      assert.equal(new Set(audits.map((row) => row.request_id)).size, 1);

      // The proposal is approved and its review reflects the decision.
      const read = await get(owner, `/api/v1/proposals/${proposal.id}`);
      assert.equal(read.json.status, "approved");
      assert.equal(read.json.decisionActor.id, owner.actor.id);
      assert.equal(read.headers.etag, approvedEtag);

      // Readers see the publication; strangers do not.
      const published = await get(
        reader,
        `/api/v1/documents/${diagram.id}/published`,
      );
      assert.equal(published.status, 200, published.body);
      validateManagedModel("PublishedDocument", published.json);
      await notModified(
        reader,
        `/api/v1/documents/${diagram.id}/published`,
        published,
      );
      const one = await get(reader, `/api/v1/publications/${publication.id}`);
      assert.equal(one.status, 200, one.body);
      assert.deepEqual(one.json, publication);
      const snap = await get(
        reader,
        `/api/v1/publications/${publication.id}/snapshot`,
      );
      assert.equal(snap.status, 200, snap.body);
      validateManagedModel("PublicationSnapshot", snap.json);
      await notModified(
        reader,
        `/api/v1/publications/${publication.id}/snapshot`,
        snap,
      );
      const history = await get(
        reader,
        `/api/v1/documents/${diagram.id}/publications`,
      );
      assert.equal(history.status, 200, history.body);
      validateManagedModel("PublicPublicationPage", history.json);
      assert.deepEqual(
        history.json.items.map((item) => item.id),
        [publication.id],
      );
      const library = await get(reader, "/api/v1/library");
      validateManagedModel("PublishedDocumentPage", library.json);
      assert.deepEqual(
        library.json.items.map((item) => item.id),
        [diagram.id],
      );
      for (const path of [
        `/api/v1/documents/${diagram.id}/published`,
        `/api/v1/publications/${publication.id}`,
        `/api/v1/publications/${publication.id}/snapshot`,
      ]) {
        assertError(await get(stranger, path), 404, "not-found");
        // DG-338: the reader's tags change nothing for a stranger.
        for (const tag of [published.headers.etag, snap.headers.etag, "*"])
          assertError(
            await get(stranger, path, { "If-None-Match": tag }),
            404,
            "not-found",
          );
      }
      // Publication history of an unreadable document is the same 404 as
      // an unknown one, before any publication candidate is read.
      for (const path of [
        `/api/v1/documents/${diagram.id}/publications`,
        `/api/v1/documents/${randomUUID()}/publications`,
      ])
        assertError(await get(stranger, path), 404, "not-found");
      assert.deepEqual((await get(stranger, "/api/v1/library")).json, {
        items: [],
        nextCursor: null,
      });
    },
  );

  await t.test("idempotent approval replay and payload mismatch", async () => {
    const before = await snapshot();
    // Same key, same body: the original result even though If-Match is now
    // stale, and nothing new is written.
    const replay = await approve(
      owner,
      proposal.id,
      approval(proposal),
      proposalEtag,
      key,
    );
    assert.equal(replay.status, 201, replay.body);
    assert.deepEqual(replay.json, publication);
    assert.equal(replay.headers.etag, approvedEtag);
    assert.deepEqual(await snapshot(), before);
    // Same key, different body: refused.
    assertError(
      await approve(
        owner,
        proposal.id,
        approval(proposal, "Different comment"),
        proposalEtag,
        key,
      ),
      409,
      "conflict",
    );
    // A new key cannot approve an already approved proposal again.
    assertError(
      await approve(
        owner,
        proposal.id,
        approval(proposal),
        approvedEtag,
        randomUUID(),
      ),
      409,
      "conflict",
    );
    // Another actor's key space never replays the owner's result.
    assertError(
      await approve(author, proposal.id, approval(proposal), proposalEtag, key),
      404,
      "not-found",
    );
    assert.deepEqual(await snapshot(), before);
  });

  await t.test(
    "a private-copy proposal is rejected without touching the shared diagram",
    async () => {
      const copy = (
        await content.copy({
          actor: author.actor,
          input: { sourcePublicationId: publication.id },
          requestId: randomUUID(),
        })
      ).value;
      const copied = await record(copy.documentId);
      const body = {
        targetDocumentId: diagram.id,
        submittedDocumentId: copied.id,
        submittedRevisionId: copied.headRevisionId,
        expectedPublicationId: publication.id,
        summary: "Suggested change",
      };
      // A wrong base is a conflict or invalid, never a silent rebase.
      assertError(
        await submit(author, { ...body, expectedPublicationId: null }),
        400,
        "invalid-request",
      );
      const submitted = await submit(author, body);
      assert.equal(submitted.status, 201, submitted.body);
      const p = submitted.json;
      assert.equal(p.submittedDocumentId, copied.id);
      // The author lists it as their own.
      const mine = await get(author, "/api/v1/proposals?view=mine");
      validateManagedModel("ReviewProposalPage", mine.json);
      assert.deepEqual(
        mine.json.items.map((item) => item.id),
        [p.id],
      );
      assert.deepEqual(
        (await get(author, "/api/v1/proposals?view=mine&status=approved")).json
          .items,
        [],
      );
      // The author is no reviewer of their own copy proposal.
      assert.deepEqual(
        (await get(author, "/api/v1/proposals?view=reviewable")).json,
        { items: [], nextCursor: null },
      );
      assert.ok(
        (await get(owner, "/api/v1/proposals?view=reviewable")).json.items.some(
          (item) => item.id === p.id,
        ),
      );
      // The owner reviews the copy's snapshot under proposal scope only.
      const ownerRead = await get(owner, `/api/v1/proposals/${p.id}`);
      assert.equal(ownerRead.status, 200, ownerRead.body);
      const etag = ownerRead.headers.etag;
      const review = await get(owner, `/api/v1/proposals/${p.id}/review`);
      assert.equal(review.status, 200, review.body);
      assert.equal(review.json.base.root.revisionId, publication.revisionId);
      assertError(
        await get(owner, `/api/v1/documents/${copied.id}`),
        404,
        "not-found",
      );

      const shared = await snapshot();
      // A stale If-Match on a decision.
      assertError(
        await decide(
          owner,
          p.id,
          { decision: "reject", comment: "" },
          aggregateEtag({ tenantId, kind: "proposal", id: p.id, version: "9" }),
        ),
        412,
        "precondition-failed",
      );
      // The author may not reject; only withdraw.
      assertError(
        await decide(author, p.id, { decision: "reject", comment: "" }, etag),
        404,
        "not-found",
      );
      assert.deepEqual(await snapshot(), shared);
      const rejected = await decide(
        owner,
        p.id,
        { decision: "reject", comment: "Not now" },
        etag,
      );
      assert.equal(rejected.status, 200, rejected.body);
      validateManagedModel("ReviewProposal", rejected.json);
      assert.equal(rejected.json.status, "rejected");
      assert.equal(rejected.json.decisionComment, "Not now");
      assert.notEqual(rejected.headers.etag, etag);
      assert.equal(
        rejected.headers.etag,
        (await get(owner, `/api/v1/proposals/${p.id}`)).headers.etag,
      );
      const target = await record(diagram.id);
      assert.equal(target.publicationId, publication.id);
      assert.deepEqual(
        (await snapshot()).documents,
        shared.documents,
        "rejection never modifies a document",
      );
      // A rejected proposal cannot be approved.
      assertError(
        await approve(
          owner,
          p.id,
          approval(p),
          rejected.headers.etag,
          randomUUID(),
        ),
        409,
        "conflict",
      );
    },
  );

  await t.test("restoring an old revision only makes a draft", async () => {
    const before = await record(diagram.id);
    const saved = await content.save({
      actor: owner.actor,
      documentId: diagram.id,
      input: {
        expectedRevisionId: before.headRevisionId,
        yaml: `${yaml}# later\n`,
        schemaVersion: "1",
        summary: "later",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: diagram.id,
        version: String(before.version),
      }),
      requestId: randomUUID(),
    });
    const restored = await post(
      owner,
      `/api/v1/documents/${diagram.id}/restore`,
      {
        revisionId: publication.revisionId,
        expectedRevisionId: saved.value.id,
        summary: "Back",
      },
      { "If-Match": saved.etag },
    );
    assert.equal(restored.status, 201, restored.body);
    const after = await record(diagram.id);
    assert.equal(after.headRevisionId, restored.json.id);
    assert.equal(after.publicationId, publication.id);
    const published = await get(
      reader,
      `/api/v1/documents/${diagram.id}/published`,
    );
    assert.equal(
      published.json.publication.id,
      publication.id,
      "the publication is unchanged by a restore",
    );
  });

  await t.test(
    "a diagram owner self-approves until their folder access is revoked",
    async () => {
      // The author owns this shared diagram (assigned diagram owner) as a
      // contributor of the folder, not as a folder owner.
      const own = await create(author, shared.id, "Author diagram");
      const submitted = await submit(author, initial(own, "Mine"));
      assert.equal(submitted.status, 201, submitted.body);
      const p = submitted.json;
      const read = await get(author, `/api/v1/proposals/${p.id}`);
      assert.equal(read.status, 200, read.body);
      const etag = read.headers.etag;

      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [shared.id, author.actor.objectId],
      );
      await db.query("UPDATE policy_state SET epoch=epoch+1");
      const before = await snapshot();
      assertError(
        await approve(author, p.id, approval(p), etag, randomUUID()),
        404,
        "not-found",
      );
      assertError(
        await get(author, `/api/v1/proposals/${p.id}`),
        404,
        "not-found",
      );
      assert.deepEqual(await snapshot(), before);

      // Restored access: the diagram owner approves their own proposal.
      await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: shared.id,
            tenantId,
            principalType: "user",
            objectId: author.actor.objectId,
            role: "contributor",
          }),
        { policyMutation: true },
      );
      const approved = await approve(
        author,
        p.id,
        approval(p),
        etag,
        randomUUID(),
      );
      assert.equal(approved.status, 201, approved.body);
      assert.equal(approved.json.author.id, author.actor.id);
      assert.equal(approved.json.approver.id, author.actor.id);
    },
  );

  await t.test(
    "lists are count-safe at limit=1: hidden publications and proposals add no pages",
    async () => {
      // Several hidden publications the reader cannot see.
      for (const n of [1, 2, 3]) {
        const d = await create(owner, hidden.id, `Hidden ${n}`);
        const s = await submit(owner, initial(d));
        assert.equal(s.status, 201, s.body);
        const r = await get(owner, `/api/v1/proposals/${s.json.id}`);
        const a = await approve(
          owner,
          s.json.id,
          approval(s.json),
          r.headers.etag,
          randomUUID(),
        );
        assert.equal(a.status, 201, a.body);
      }
      const readerLibrary = await ids(reader, "/api/v1/library");
      assert.equal(readerLibrary.length, 2);
      for (const item of readerLibrary)
        assert.ok(
          [diagram.id].includes(item.id) || item.owner.id === author.actor.id,
        );
      assert.equal((await ids(owner, "/api/v1/library")).length, 5);
      assert.equal(
        (await get(stranger, "/api/v1/library?limit=1")).json.nextCursor,
        null,
      );
      // Own proposals only: the reader has none and gets no continuation.
      assert.deepEqual(
        (await get(reader, "/api/v1/proposals?view=mine&limit=1")).json,
        { items: [], nextCursor: null },
      );
      const ownerProposals = await ids(owner, "/api/v1/proposals?view=mine");
      assert.equal(ownerProposals.length, 4);
      assert.ok(
        ownerProposals.every((item) => item.author.id === owner.actor.id),
      );
      // A policy change between pages invalidates the cursor.
      const first = await get(owner, "/api/v1/library?limit=1");
      await db.query("UPDATE policy_state SET epoch=epoch+1");
      assertError(
        await get(
          owner,
          `/api/v1/library?limit=1&cursor=${encodeURIComponent(first.json.nextCursor)}`,
        ),
        400,
        "invalid-cursor",
      );
    },
  );

  await t.test(
    "library filters: folderId and query narrow what the caller may read, never more",
    async () => {
      const empty = { items: [], nextCursor: null };
      const titles = (items) => items.map((i) => i.title).sort();
      // The owner reads both folders: a folder filter keeps exactly that
      // folder's publications of the unfiltered library.
      const all = await ids(owner, "/api/v1/library");
      for (const f of [shared, hidden]) {
        const inFolder = await ids(owner, `/api/v1/library?folderId=${f.id}`);
        assert.deepEqual(
          inFolder.map((i) => i.id).sort(),
          all
            .filter((i) => i.folderId === f.id)
            .map((i) => i.id)
            .sort(),
        );
      }
      assert.deepEqual(
        titles(await ids(owner, `/api/v1/library?folderId=${hidden.id}`)),
        ["Hidden 1", "Hidden 2", "Hidden 3"],
      );
      // query: the shown title contains the trimmed text, in any case; % and
      // _ are plain characters.
      assert.deepEqual(
        titles(await ids(owner, "/api/v1/library?query=%20hidden%202%20")),
        ["Hidden 2"],
      );
      assert.deepEqual(
        titles(
          await ids(
            owner,
            `/api/v1/library?folderId=${hidden.id}&query=HIDDEN`,
          ),
        ),
        ["Hidden 1", "Hidden 2", "Hidden 3"],
      );
      for (const text of ["%25", "Hidden_", "Hidden%25"])
        assert.deepEqual(
          (await get(owner, `/api/v1/library?query=${text}`)).json,
          empty,
          text,
        );
      // The reader: the hidden folder, and an unknown one, are 404 as its
      // folder read; a title search never finds a hidden publication nor
      // yields a continuation that would count one.
      for (const folderId of [hidden.id, randomUUID()])
        assertError(
          await get(reader, `/api/v1/library?folderId=${folderId}`),
          404,
          "not-found",
        );
      assert.deepEqual(
        (await get(reader, "/api/v1/library?query=Hidden&limit=1")).json,
        empty,
      );
      const readable = await ids(reader, "/api/v1/library");
      assert.deepEqual(
        (await ids(reader, `/api/v1/library?folderId=${shared.id}`))
          .map((i) => i.id)
          .sort(),
        readable.map((i) => i.id).sort(),
      );
      // The stranger reads neither folder and finds no title.
      assertError(
        await get(stranger, `/api/v1/library?folderId=${shared.id}`),
        404,
        "not-found",
      );
      assert.deepEqual(
        (await get(stranger, "/api/v1/library?query=diagram&limit=1")).json,
        empty,
      );
      // A continuation is bound to both filters.
      const first = await get(
        owner,
        `/api/v1/library?folderId=${hidden.id}&query=Hidden&limit=1`,
      );
      assert.equal(first.status, 200, first.body);
      assert.ok(first.json.nextCursor);
      const next = encodeURIComponent(first.json.nextCursor);
      for (const path of [
        `/api/v1/library?folderId=${shared.id}&query=Hidden&limit=1`,
        `/api/v1/library?folderId=${hidden.id}&query=Other&limit=1`,
        `/api/v1/library?folderId=${hidden.id}&limit=1`,
        "/api/v1/library?limit=1",
      ])
        assertError(
          await get(owner, `${path}&cursor=${next}`),
          400,
          "invalid-cursor",
        );
    },
  );

  await t.test(
    "racing approvals: one publication per base, duplicate keys serialize",
    async () => {
      const d = await create(owner, shared.id, "Raced diagram");
      const first = await submit(owner, initial(d, "First"));
      // DG-343: a revision is in at most one open proposal, so the second
      // proposal carries a later revision; both still propose the first
      // publication (no base), so they race for the same one.
      const proposed = await record(d.id);
      await content.save({
        actor: owner.actor,
        documentId: d.id,
        input: {
          expectedRevisionId: proposed.headRevisionId,
          yaml: `${yaml}# second\n`,
          schemaVersion: "1",
          summary: "second",
        },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: d.id,
          version: String(proposed.version),
        }),
        requestId: randomUUID(),
      });
      const later = await record(d.id);
      assert.notEqual(later.headRevisionId, d.headRevisionId);
      const second = await submit(owner, initial(later, "Second"));
      assert.equal(first.status, 201, first.body);
      assert.equal(second.status, 201, second.body);
      const etagOf = async (p) =>
        (await get(owner, `/api/v1/proposals/${p.id}`)).headers.etag;
      const [a, b] = [first.json, second.json];
      const [etagA, etagB] = [await etagOf(a), await etagOf(b)];
      const before = await snapshot();
      const raced = await Promise.all([
        approve(owner, a.id, approval(a), etagA, randomUUID()),
        approve(owner, b.id, approval(b), etagB, randomUUID()),
      ]);
      assert.deepEqual(
        raced.map((response) => response.status).sort(),
        [201, 409],
        raced.map((response) => response.body).join("\n"),
      );
      const after = await snapshot();
      assert.equal(after.publications, before.publications + 1);
      const winner = raced.find((response) => response.status === 201).json;
      assert.equal((await record(d.id)).publicationId, winner.id);
      // The loser is now stale against the new publication.
      const loser = raced[0].status === 201 ? b : a;
      const loserRead = await get(owner, `/api/v1/proposals/${loser.id}`);
      assert.equal(loserRead.json.status, "submitted");
      assert.equal(loserRead.json.baseStatus, "stale");

      // The same key sent twice at once publishes once; both answers agree.
      const next = await create(owner, shared.id, "Duplicate key diagram");
      const p = (await submit(owner, initial(next))).json;
      const etag = await etagOf(p);
      const sameKey = randomUUID();
      const beforeDuplicate = await snapshot();
      const duplicates = await Promise.all([
        approve(owner, p.id, approval(p), etag, sameKey),
        approve(owner, p.id, approval(p), etag, sameKey),
      ]);
      for (const response of duplicates)
        assert.equal(response.status, 201, response.body);
      assert.deepEqual(duplicates[0].json, duplicates[1].json);
      assert.equal(duplicates[0].headers.etag, duplicates[1].headers.etag);
      assert.equal(
        (await snapshot()).publications,
        beforeDuplicate.publications + 1,
      );
    },
  );

  await t.test(
    "publication history beyond the examine budget: unreadable is the same 404 as unknown",
    async () => {
      // Six publications of one hidden document, more than the four
      // candidates the tiny budget examines per page.
      let d = await create(owner, hidden.id, "Busy hidden diagram");
      const published = [];
      for (let n = 0; n < 6; n++) {
        if (n > 0) {
          const saved = await content.save({
            actor: owner.actor,
            documentId: d.id,
            input: {
              expectedRevisionId: d.headRevisionId,
              yaml: `${yaml}# ${n}\n`,
              schemaVersion: "1",
              summary: `Change ${n}`,
              reviewBasePublicationId: d.publicationId,
            },
            ifMatch: aggregateEtag({
              tenantId,
              kind: "document",
              id: d.id,
              version: String(d.version),
            }),
            requestId: randomUUID(),
          });
          assert.equal(saved.value.reviewBasePublicationId, d.publicationId);
          d = await record(d.id);
        }
        const s = await submit(owner, {
          targetDocumentId: d.id,
          submittedDocumentId: d.id,
          submittedRevisionId: d.headRevisionId,
          expectedPublicationId: d.publicationId,
          summary: `Publication ${n + 1}`,
        });
        assert.equal(s.status, 201, s.body);
        const r = await get(owner, `/api/v1/proposals/${s.json.id}`);
        const a = await approve(
          owner,
          s.json.id,
          approval(s.json),
          r.headers.etag,
          randomUUID(),
        );
        assert.equal(a.status, 201, a.body);
        published.push(a.json.id);
        d = await record(d.id);
      }
      const tiny = (who, path) =>
        call(tinyPort, path, {
          headers: { Cookie: `__Host-atlas_session=${who.token}` },
        });
      const unknown = await tiny(
        reader,
        `/api/v1/documents/${randomUUID()}/publications?limit=1`,
      );
      assertError(unknown, 404, "not-found");
      for (const who of [reader, stranger]) {
        const hiddenHistory = await tiny(
          who,
          `/api/v1/documents/${d.id}/publications?limit=1`,
        );
        assertError(hiddenHistory, 404, "not-found");
        assert.deepEqual(
          { ...hiddenHistory.json, requestId: null },
          { ...unknown.json, requestId: null },
        );
        assert.equal(hiddenHistory.json.nextCursor, undefined);
      }
      // The owner pages the whole history one item at a time.
      const seen = [];
      let cursor = null;
      do {
        const response = await tiny(
          owner,
          `/api/v1/documents/${d.id}/publications?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        assert.equal(response.status, 200, response.body);
        assert.equal(response.json.items.length, 1, response.body);
        seen.push(response.json.items[0].id);
        cursor = response.json.nextCursor;
      } while (cursor);
      assert.deepEqual(seen.sort(), published.sort());
    },
  );

  // DG-76 step 5 fixtures: documents with chosen YAML, saves, publications.
  const labelled =
    'diagram: "1"\nnodes:\n  - id: api\n    label: API\n  - id: db\n    label: Database\nedges: []\n';
  const createWith = async (who, folderId, title, text = labelled) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind: "diagram",
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const saveAs = async (who, documentId, text, extra = {}) => {
    const current = await record(documentId);
    return (
      await content.save({
        actor: who.actor,
        documentId,
        input: {
          expectedRevisionId: current.headRevisionId,
          yaml: text,
          schemaVersion: "1",
          summary: "Edit",
          ...extra,
        },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: documentId,
          version: String(current.version),
        }),
        requestId: randomUUID(),
      })
    ).value;
  };
  const proposalEtagOf = async (who, proposalId) => {
    const response = await get(who, `/api/v1/proposals/${proposalId}`);
    assert.equal(response.status, 200, response.body);
    return response.headers.etag;
  };
  const publish = async (who, documentId, expectedPublicationId) => {
    const current = await record(documentId);
    const s = await submit(who, {
      targetDocumentId: documentId,
      submittedDocumentId: documentId,
      submittedRevisionId: current.headRevisionId,
      expectedPublicationId,
      summary: "Publish",
    });
    assert.equal(s.status, 201, s.body);
    const a = await approve(
      who,
      s.json.id,
      approval(s.json),
      await proposalEtagOf(who, s.json.id),
      randomUUID(),
    );
    assert.equal(a.status, 201, a.body);
    return a.json;
  };
  const copyOf = async (who, sourcePublicationId) =>
    (
      await content.copy({
        actor: who.actor,
        input: { sourcePublicationId },
        requestId: randomUUID(),
      })
    ).value.documentId;
  const proposeCopy = async (who, targetId, copyId, expectedPublicationId) => {
    const copied = await record(copyId);
    const s = await submit(who, {
      targetDocumentId: targetId,
      submittedDocumentId: copyId,
      submittedRevisionId: copied.headRevisionId,
      expectedPublicationId,
      summary: "Suggested change",
    });
    assert.equal(s.status, 201, s.body);
    return s.json;
  };
  const reconcile = (who, proposalId, body, ifMatch) =>
    post(
      who,
      `/api/v1/proposals/${proposalId}/reconcile`,
      body,
      ifMatch === undefined ? {} : { "If-Match": ifMatch },
    );
  const withoutRequestId = (response) => ({
    status: response.status,
    body: { ...response.json, requestId: null },
  });
  const revokeShared = async (who) => {
    await db.query(
      "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
      [shared.id, who.actor.objectId],
    );
    await db.query("UPDATE policy_state SET epoch=epoch+1");
  };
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

  await t.test(
    "library filters: folderId and query keep the unfiltered authorization",
    async () => {
      const titles = (items) => items.map((item) => item.title).sort();
      const all = await ids(owner, "/api/v1/library");
      const inShared = await ids(
        owner,
        `/api/v1/library?folderId=${shared.id}`,
      );
      const inHidden = await ids(
        owner,
        `/api/v1/library?folderId=${hidden.id}`,
      );
      assert.equal(inShared.length + inHidden.length, all.length);
      assert.ok(inHidden.length >= 4);
      for (const item of inHidden) assert.match(item.title, /hidden/i);
      for (const item of inShared) assert.doesNotMatch(item.title, /hidden/i);
      // The reader's folder filter only narrows what they already read.
      assert.deepEqual(
        titles(await ids(reader, `/api/v1/library?folderId=${shared.id}`)),
        titles(await ids(reader, "/api/v1/library")),
      );
      // A folder the reader cannot read is the same 404 as an unknown one.
      const unknownFolder = await get(
        reader,
        `/api/v1/library?folderId=${randomUUID()}`,
      );
      assertError(unknownFolder, 404, "not-found");
      const hiddenFolder = await get(
        reader,
        `/api/v1/library?folderId=${hidden.id}&limit=1`,
      );
      assertError(hiddenFolder, 404, "not-found");
      assert.deepEqual(
        withoutRequestId(hiddenFolder),
        withoutRequestId(unknownFolder),
      );
      // Query matches authorized titles only, case-insensitively.
      assert.deepEqual(
        (await get(reader, "/api/v1/library?query=HIDDEN&limit=1")).json,
        { items: [], nextCursor: null },
      );
      assert.deepEqual(
        (await get(stranger, "/api/v1/library?query=diagram&limit=1")).json,
        { items: [], nextCursor: null },
      );
      assert.deepEqual(
        titles(await ids(owner, "/api/v1/library?query=HIDDEN")),
        titles(inHidden),
      );
      assert.deepEqual(
        titles(await ids(reader, "/api/v1/library?query=shared%20DIAGRAM")),
        ["Shared diagram"],
      );
      assert.deepEqual(
        titles(
          await ids(owner, `/api/v1/library?folderId=${hidden.id}&query=busy`),
        ),
        ["Busy hidden diagram"],
      );
      // Malformed filters and a cursor replayed under another filter.
      for (const path of [
        "/api/v1/library?query=",
        "/api/v1/library?folderId=nope",
        `/api/v1/library?query=${"x".repeat(257)}`,
      ])
        assertError(await get(owner, path), 400, "invalid-request");
      const first = await get(owner, "/api/v1/library?query=hidden&limit=1");
      assert.ok(first.json.nextCursor);
      assertError(
        await get(
          owner,
          `/api/v1/library?query=shared&limit=1&cursor=${encodeURIComponent(first.json.nextCursor)}`,
        ),
        400,
        "invalid-cursor",
      );
    },
  );

  await t.test(
    "reviewable proposals: current reviewers only, following owner and grant changes",
    async () => {
      const revA = await employee("Reviewer A"),
        revB = await employee("Reviewer B"),
        writer = await employee("Writer"),
        proposer = await employee("Proposer"),
        heir = await employee("Heir"),
        outsider = await employee("Outsider");
      const owned = (folderName, by, grants) =>
        store.transaction(
          async (tx) => {
            const f = await tx.folders.create({
              audit: { ...audit(), actorId: by.actor.id },
              name: folderName,
              ownerIds: [by.actor.id],
              accessMode: "restricted",
            });
            for (const [who, role] of [[by, "folder-owner"], ...grants])
              await tx.grants.add({
                folderId: f.id,
                tenantId,
                principalType: "user",
                objectId: who.actor.objectId,
                role,
              });
            return f;
          },
          { policyMutation: true },
        );
      const folderA = await owned("Folder A", revA, [
        [writer, "contributor"],
        [proposer, "contributor"],
        [heir, "contributor"],
      ]);
      const folderB = await owned("Folder B", revB, [[writer, "contributor"]]);
      const dA = await createWith(revA, folderA.id, "Reviewable A");
      const dB = await createWith(revB, folderB.id, "Reviewable B");
      // The writer is the assigned owner of dW (a reviewer by ownership).
      const dW = await createWith(writer, folderA.id, "Writer owned");
      // A proposal submits the submitter's own revision.
      const submitted = async (who, d) => {
        await saveAs(who, d.id, `${labelled}# ${who.actor.displayName}\n`);
        const s = await submit(who, initial(await record(d.id)));
        assert.equal(s.status, 201, s.body);
        return s.json.id;
      };
      const pA = await submitted(writer, dA);
      const pB = await submitted(writer, dB);
      const pW = await submitted(proposer, dW);
      const reviewable = async (who, extra = "") => {
        const response = await get(
          who,
          `/api/v1/proposals?view=reviewable${extra}`,
        );
        assert.equal(response.status, 200, response.body);
        validateManagedModel("ReviewProposalPage", response.json);
        return response.json.items.map((item) => item.id).sort();
      };
      assert.deepEqual(await reviewable(revA), [pA, pW].sort());
      assert.deepEqual(await reviewable(revB), [pB]);
      // Own proposals appear only where the actor may decide them.
      assert.deepEqual(await reviewable(writer), [pW]);
      assert.deepEqual(await reviewable(proposer), []);
      for (const who of [heir, outsider, reader, stranger])
        assert.deepEqual(
          (await get(who, "/api/v1/proposals?view=reviewable&limit=1")).json,
          { items: [], nextCursor: null },
        );
      // Count-safe one-item pages; the status filter defaults to submitted.
      assert.equal(
        (await ids(revA, "/api/v1/proposals?view=reviewable")).length,
        2,
      );
      assert.deepEqual(await reviewable(revA, "&status=approved"), []);

      // Owner change: the writer stops reviewing dW, the heir starts.
      const wEtag = await proposalEtagOf(writer, pW);
      const current = await record(dW.id);
      const body = JSON.stringify({
        owner: { type: "user", tenantId, objectId: heir.actor.objectId },
      });
      const moved = await call(port, `/api/v1/documents/${dW.id}/owner`, {
        method: "PUT",
        headers: unsafe(revA, {
          "Content-Length": Buffer.byteLength(body),
          "If-Match": aggregateEtag({
            tenantId,
            kind: "document",
            id: dW.id,
            version: String(current.version),
          }),
        }),
        body,
      });
      assert.equal(moved.status, 200, moved.body);
      assert.deepEqual(await reviewable(writer), []);
      assertError(
        await decide(writer, pW, { decision: "reject", comment: "" }, wEtag),
        404,
        "not-found",
      );
      assert.deepEqual(await reviewable(heir), [pW]);
      assert.deepEqual(await reviewable(revA), [pA, pW].sort());

      // Folder ownership handed over: reviewer A's folder-owner grant is
      // removed and reviewer B becomes folder A's owner. A loses folder A's
      // proposals (list and decision), B gains them.
      const aEtag = await proposalEtagOf(revA, pA);
      assert.deepEqual(await reviewable(revB), [pB]);
      const principal = (who) => ({
        type: "user",
        tenantId,
        objectId: who.actor.objectId,
      });
      await store.transaction(
        async (tx) => {
          const f = await tx.folders.get(folderA.id);
          await tx.folders.replacePolicy({
            id: folderA.id,
            expectedVersion: f.version,
            accessMode: "restricted",
            ownerIds: [revB.actor.id],
            grants: [
              [revB, "folder-owner"],
              [writer, "contributor"],
              [proposer, "contributor"],
              [heir, "contributor"],
            ].map(([who, role]) => ({ principal: principal(who), role })),
            tenantId,
            audit: audit(),
          });
        },
        { policyMutation: true },
      );
      assert.deepEqual(await reviewable(revA), []);
      assertError(
        await decide(revA, pA, { decision: "reject", comment: "" }, aEtag),
        404,
        "not-found",
      );
      assert.deepEqual(await reviewable(revB), [pA, pB, pW].sort());
      const decided = await decide(
        revB,
        pA,
        { decision: "reject", comment: "Not now" },
        await proposalEtagOf(revB, pA),
      );
      assert.equal(decided.status, 200, decided.body);
      assert.deepEqual(await reviewable(revB), [pB, pW].sort());
      assert.deepEqual(await reviewable(revB, "&status=rejected"), [pA]);
    },
  );

  await t.test(
    "stale proposal: approval refused, the author reconciles into a new private revision",
    async () => {
      const r = await createWith(owner, shared.id, "Reconcile diagram");
      const p1 = await publish(owner, r.id, null);
      const copyId = await copyOf(author, p1.id);
      await saveAs(
        author,
        copyId,
        labelled.replace("label: API", "label: Public API"),
      );
      const copied = await record(copyId);
      const p = await proposeCopy(author, r.id, copyId, p1.id);
      const authorEtag = await proposalEtagOf(author, p.id);
      // Not stale yet: reconcile is a conflict.
      assertError(
        await reconcile(
          author,
          p.id,
          { expectedRevisionId: copied.headRevisionId },
          authorEtag,
        ),
        409,
        "conflict",
      );
      // An upstream change is published meanwhile.
      await saveAs(
        owner,
        r.id,
        labelled.replace("label: Database", "label: Ledger"),
        {
          reviewBasePublicationId: p1.id,
        },
      );
      const p2 = await publish(owner, r.id, p1.id);
      const stale = await get(author, `/api/v1/proposals/${p.id}`);
      assert.equal(stale.json.baseStatus, "stale");
      assert.equal(stale.headers.etag, authorEtag);
      const ownerEtag = await proposalEtagOf(owner, p.id);
      const before = await snapshot();
      assertError(
        await approve(owner, p.id, approval(p), ownerEtag, randomUUID()),
        409,
        "conflict",
      );
      // Refusals write nothing.
      const body = { expectedRevisionId: copied.headRevisionId };
      assertError(
        await reconcile(author, p.id, body),
        428,
        "precondition-required",
      );
      assertError(
        await reconcile(owner, p.id, body, ownerEtag),
        404,
        "not-found",
      );
      assertError(
        await reconcile(author, randomUUID(), body, authorEtag),
        404,
        "not-found",
      );
      assertError(
        await reconcile(
          author,
          p.id,
          body,
          aggregateEtag({ tenantId, kind: "proposal", id: p.id, version: "9" }),
        ),
        412,
        "precondition-failed",
      );
      assertError(
        await reconcile(
          author,
          p.id,
          { expectedRevisionId: randomUUID() },
          authorEtag,
        ),
        409,
        "conflict",
      );
      assertError(
        await reconcile(author, p.id, { ...body, yaml: "x" }, authorEtag),
        400,
        "invalid-request",
      );
      assert.deepEqual(await snapshot(), before);

      const target = await record(r.id);
      const done = await reconcile(author, p.id, body, authorEtag);
      assert.equal(done.status, 200, done.body);
      assert.equal(done.headers.etag, undefined);
      validateManagedModel("ProposalReconciliation", done.json);
      assert.deepEqual(
        { ...done.json, revisionId: null },
        {
          proposalId: p.id,
          outcome: "reconciled",
          documentId: copyId,
          revisionId: null,
          ancestorPublicationId: p1.id,
          currentPublicationId: p2.id,
          conflicts: [],
          conflictsTruncated: false,
          requiresSubmission: true,
        },
      );
      const head = await record(copyId);
      assert.equal(head.headRevisionId, done.json.revisionId);
      assert.notEqual(head.headRevisionId, copied.headRevisionId);
      // The shared diagram, its publication and the proposal are unchanged.
      assert.deepEqual(await record(r.id), target);
      const after = await get(author, `/api/v1/proposals/${p.id}`);
      assert.equal(after.headers.etag, authorEtag);
      assert.equal(after.json.baseStatus, "stale");
      assert.equal(after.json.status, "submitted");
      const afterSnapshot = await snapshot();
      assert.deepEqual(afterSnapshot.proposals, before.proposals);
      assert.equal(afterSnapshot.publications, before.publications);

      // A retry answers the same revision without writing again.
      const retried = await reconcile(author, p.id, body, authorEtag);
      assert.equal(retried.status, 200, retried.body);
      assert.equal(retried.json.outcome, "already-reconciled");
      assert.equal(retried.json.revisionId, done.json.revisionId);
      assert.deepEqual(await snapshot(), afterSnapshot);

      // The result needs a fresh submission; it carries both changes.
      const fresh = await proposeCopy(author, r.id, copyId, p2.id);
      assert.equal(fresh.submittedRevisionId, done.json.revisionId);
      const review = await get(owner, `/api/v1/proposals/${fresh.id}/review`);
      assert.equal(review.status, 200, review.body);
      assert.match(review.json.submitted.root.yaml, /label: Public API/);
      assert.match(review.json.submitted.root.yaml, /label: Ledger/);
      const published = await approve(
        owner,
        fresh.id,
        approval(fresh),
        await proposalEtagOf(owner, fresh.id),
        randomUUID(),
      );
      assert.equal(published.status, 201, published.body);
    },
  );

  await t.test(
    "a publication landing between reconcile plan and save is 409 stale-base; a base on another document stays invalid",
    async () => {
      const r = await createWith(owner, shared.id, "Race diagram");
      const p1 = await publish(owner, r.id, null);
      const copyId = await copyOf(author, p1.id);
      await saveAs(
        author,
        copyId,
        labelled.replace("label: API", "label: Public API"),
      );
      const copied = await record(copyId);
      const p = await proposeCopy(author, r.id, copyId, p1.id);
      const authorEtag = await proposalEtagOf(author, p.id);
      await saveAs(
        owner,
        r.id,
        labelled.replace("label: Database", "label: Ledger"),
        { reviewBasePublicationId: p1.id },
      );
      const p2 = await publish(owner, r.id, p1.id);
      // The real services, with one seam: after the plan has read P2 as the
      // current publication, the owner publishes P3 before the save runs.
      const realReview = createReviewServices({
        ...serviceConfig,
        ...compatibility,
      });
      let p3;
      const racing = createReconcileServices({
        tenantId,
        reviewServices: {
          ...realReview,
          async reconcilePlan(args) {
            const plan = await realReview.reconcilePlan(args);
            assert.equal(plan.currentPublicationId, p2.id);
            await saveAs(
              owner,
              r.id,
              labelled.replace("label: Database", "label: Ledger v3"),
              { reviewBasePublicationId: p2.id },
            );
            p3 = await publish(owner, r.id, p2.id);
            return plan;
          },
        },
        readServices: createManagedReadServices(serviceConfig),
        contentServices: content,
      });
      await assert.rejects(
        racing.reconcile({
          actor: author.actor,
          proposalId: p.id,
          input: { expectedRevisionId: copied.headRevisionId },
          ifMatch: authorEtag,
          requestId: randomUUID(),
        }),
        (error) => error?.code === "stale-base",
      );
      assert.ok(p3);
      // Nothing was written to the copy.
      assert.equal(
        (await record(copyId)).headRevisionId,
        copied.headRevisionId,
      );
      // Reconciling again merges against P3.
      const done = await reconcile(
        author,
        p.id,
        { expectedRevisionId: copied.headRevisionId },
        authorEtag,
      );
      assert.equal(done.status, 200, done.body);
      assert.equal(done.json.outcome, "reconciled");
      assert.equal(done.json.currentPublicationId, p3.id);
      // A base that is another document's publication is invalid input.
      const other = await createWith(owner, shared.id, "Other diagram");
      const otherPublication = await publish(owner, other.id, null);
      await assert.rejects(
        saveAs(author, copyId, labelled, {
          reviewBasePublicationId: otherPublication.id,
        }),
        (error) => error?.code === "invalid-input",
      );
    },
  );

  await t.test(
    "reconcile conflicts are returned, never resolved; an author who lost read access gets 404",
    async () => {
      const r = await createWith(owner, shared.id, "Conflict diagram");
      const p1 = await publish(owner, r.id, null);
      const copyId = await copyOf(author, p1.id);
      await saveAs(
        author,
        copyId,
        labelled.replace("label: API", "label: Ours"),
      );
      const copied = await record(copyId);
      const p = await proposeCopy(author, r.id, copyId, p1.id);
      await saveAs(
        owner,
        r.id,
        labelled.replace("label: API", "label: Theirs"),
        {
          reviewBasePublicationId: p1.id,
        },
      );
      const p2 = await publish(owner, r.id, p1.id);
      const etag = await proposalEtagOf(author, p.id);
      const body = { expectedRevisionId: copied.headRevisionId };
      const before = await snapshot();
      const conflicted = await reconcile(author, p.id, body, etag);
      assert.equal(conflicted.status, 200, conflicted.body);
      validateManagedModel("ProposalReconciliation", conflicted.json);
      assert.equal(conflicted.json.outcome, "conflicts");
      assert.equal(conflicted.json.revisionId, null);
      assert.equal(conflicted.json.currentPublicationId, p2.id);
      assert.deepEqual(conflicted.json.conflicts, [
        {
          path: ["nodes", "api", "label"],
          base: "API\n",
          ours: "Ours\n",
          theirs: "Theirs\n",
        },
      ]);
      assert.deepEqual(await snapshot(), before);

      // Without read access to the current publication: the same 404 as an
      // unknown proposal, and nothing is written.
      const unknown = await reconcile(author, randomUUID(), body, etag);
      await revokeShared(author);
      try {
        const refused = await reconcile(author, p.id, body, etag);
        assertError(refused, 404, "not-found");
        assert.deepEqual(withoutRequestId(refused), withoutRequestId(unknown));
        assert.deepEqual(await snapshot(), before);
      } finally {
        await grant(shared.id, author, "contributor");
      }
    },
  );

  await t.test(
    "keep my version: a rebased proposal's reversion of upstream changes is visible to the reviewer",
    async () => {
      const r = await createWith(owner, shared.id, "Keep mine diagram");
      const p1 = await publish(owner, r.id, null);
      const copyId = await copyOf(author, p1.id);
      // Upstream renames the database after the author copied.
      await saveAs(
        owner,
        r.id,
        labelled.replace("label: Database", "label: Upstream ledger"),
        {
          reviewBasePublicationId: p1.id,
        },
      );
      const p2 = await publish(owner, r.id, p1.id);
      // DG-75 "keep my version": the same YAML, rebased onto the current
      // publication. The copy never had the upstream rename.
      const kept = await saveAs(author, copyId, labelled, {
        reviewBasePublicationId: p2.id,
      });
      assert.equal(kept.reviewBasePublicationId, p2.id);
      const p = await proposeCopy(author, r.id, copyId, p2.id);
      const review = await get(owner, `/api/v1/proposals/${p.id}/review`);
      assert.equal(review.status, 200, review.body);
      validateManagedModel("Review", review.json);
      assert.equal(review.json.proposal.baseStatus, "current");
      // The reviewer compares against the current publication, so the
      // reversion of the upstream rename is part of what they approve.
      assert.match(review.json.base.root.yaml, /label: Upstream ledger/);
      assert.match(review.json.submitted.root.yaml, /label: Database/);
      assert.match(review.json.comparison.exactYamlDiff, /Upstream ledger/);
      assert.match(review.json.comparison.exactYamlDiff, /label: Database/);
      assert.ok(
        review.json.comparison.changes.some(
          (change) => change.change === "changed",
        ),
        JSON.stringify(review.json.comparison.changes),
      );
    },
  );

  await t.test(
    "DG-281: proposal lists leave out the proposals of a deleted document and still answer 200",
    async () => {
      const deletion = createDeletionServices(serviceConfig);
      const remove = async (who, documentId) => {
        const current = await record(documentId);
        await deletion.deleteDocument({
          actor: who.actor,
          documentId,
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: documentId,
            version: String(current.version),
          }),
          requestId: randomUUID(),
        });
      };
      const listed = async (who, path) => {
        // Every page size: one and the default.
        const all = await get(who, path);
        assert.equal(all.status, 200, all.body);
        const paged = (await ids(who, path)).map((p) => p.id);
        assert.deepEqual(paged.sort(), all.json.items.map((p) => p.id).sort());
        return paged;
      };
      // A document whose owner later deletes it: its approved initial
      // publication and an author's open suggestion on it.
      const gone = await createWith(owner, shared.id, "Deleted target");
      const goneP1 = await publish(owner, gone.id, null);
      const goneCopy = await copyOf(author, goneP1.id);
      await saveAs(
        author,
        goneCopy,
        labelled.replace("label: API", "label: Doomed"),
        { reviewBasePublicationId: goneP1.id },
      );
      const toGone = await proposeCopy(author, gone.id, goneCopy, goneP1.id);
      // A suggestion whose copy its author later deletes.
      const kept = await createWith(owner, shared.id, "Kept target");
      const keptP1 = await publish(owner, kept.id, null);
      const droppedCopy = await copyOf(author, keptP1.id);
      await saveAs(
        author,
        droppedCopy,
        labelled.replace("label: API", "label: Dropped"),
        { reviewBasePublicationId: keptP1.id },
      );
      const fromDropped = await proposeCopy(
        author,
        kept.id,
        droppedCopy,
        keptP1.id,
      );
      // An unaffected open suggestion that must stay listed.
      const liveCopy = await copyOf(author, keptP1.id);
      await saveAs(
        author,
        liveCopy,
        labelled.replace("label: API", "label: Live"),
        { reviewBasePublicationId: keptP1.id },
      );
      const live = await proposeCopy(author, kept.id, liveCopy, keptP1.id);

      // The owner's approved initial publications, by their proposals.
      const approvedOn = async (documentId) =>
        (
          await db.query(
            "SELECT id FROM proposals WHERE target_document_id=$1 AND status='approved'",
            [documentId],
          )
        ).rows.map((r) => r.id);
      const [goneInitial] = await approvedOn(gone.id),
        [keptInitial] = await approvedOn(kept.id);
      assert.ok(goneInitial && keptInitial);
      const before = {
        mine: await listed(author, "/api/v1/proposals?view=mine"),
        reviewable: await listed(owner, "/api/v1/proposals?view=reviewable"),
        ownerMine: await listed(owner, "/api/v1/proposals?view=mine"),
      };
      assert.ok(before.mine.includes(toGone.id));
      assert.ok(before.mine.includes(fromDropped.id));
      assert.ok(before.reviewable.includes(toGone.id));
      assert.ok(before.ownerMine.includes(goneInitial));

      await remove(owner, gone.id);
      await remove(author, droppedCopy);

      const goneIds = [toGone.id, fromDropped.id, goneInitial];
      const without = (list) => list.filter((id) => !goneIds.includes(id));
      const mine = await listed(author, "/api/v1/proposals?view=mine");
      assert.deepEqual(mine.sort(), without(before.mine).sort());
      assert.ok(mine.includes(live.id));
      const reviewable = await listed(
        owner,
        "/api/v1/proposals?view=reviewable",
      );
      assert.deepEqual(reviewable.sort(), without(before.reviewable).sort());
      assert.ok(reviewable.includes(live.id));
      const ownerMine = await listed(owner, "/api/v1/proposals?view=mine");
      assert.deepEqual(ownerMine.sort(), without(before.ownerMine).sort());
      assert.ok(ownerMine.includes(keptInitial));
      // The single read of such a proposal stays the same 404 as an
      // unknown one, and the proposals themselves are left as they were.
      assertError(
        await get(author, `/api/v1/proposals/${toGone.id}`),
        404,
        "not-found",
      );
      const rows = (
        await db.query(
          "SELECT id,status FROM proposals WHERE id=ANY($1::uuid[]) ORDER BY id",
          [[toGone.id, fromDropped.id]],
        )
      ).rows;
      assert.deepEqual(
        rows.map((r) => r.status),
        ["submitted", "submitted"],
      );
      // Restoring the document from the trash lists its proposals again.
      const trashed = await store.read((tx) =>
        tx.readModels.documents.getDeletedProjectionRecord({
          tenantId,
          id: gone.id,
        }),
      );
      await deletion.restoreDeleted({
        actor: owner.actor,
        documentId: gone.id,
        input: {},
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: gone.id,
          version: String(trashed.version),
        }),
        requestId: randomUUID(),
      });
      const restored = await listed(author, "/api/v1/proposals?view=mine");
      assert.ok(restored.includes(toGone.id));
      assert.ok(!restored.includes(fromDropped.id));
    },
  );
});
