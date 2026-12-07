import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createRenderGrants } from "../../server/managed/render-grant.mjs";
import { planRenderPages } from "../../server/managed/render-jobs.mjs";
import {
  createRenderServiceClient,
  renderServiceConfigFrom,
} from "../../server/managed/render-service-client.mjs";
import { createStoryExports } from "../../server/managed/story-exports.mjs";
import { createExportRecords } from "../../server/managed/export-records.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createStoryResolution } from "../../server/managed/story-resolution.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { storyExportRoutes } from "../../server/managed/routes/story-exports.mjs";
import { exportRecordsAdapter } from "../../server/managed/routes/export-records.mjs";
import { storyManifestAdapter } from "../../server/managed/routes/story-manifest.mjs";
import { personalFolders } from "./personal-folders.mjs";
import { API_KEY_CREDENTIAL } from "../../server/managed/service-context.mjs";
import {
  createApiKeyAuthentication,
  createApiKeyServices,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import { createCredentialRevocations } from "../../server/managed/identity.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import {
  createMcpConnectGate,
  mcpBearerAuthentication,
} from "../../server/managed/mcp/connect.mjs";
import { createRateLimiter } from "../../server/managed/mcp/rate-limit.mjs";
import { originAllowed } from "../../server/managed/mcp/transport.mjs";
import { actorShaped } from "../../server/managed/routes/mcp.mjs";
import { domainReadAdapter } from "../../server/managed/composition.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import {
  createCursorCodec,
  createCursorPagination,
  parseCursorKeyring,
} from "../../server/managed/cursors.mjs";
import { createStoryRenderImages } from "../../server/managed/story-render-images.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";
import { findStarterContent, noPackContent } from "./helpers/active-pack.mjs";

// The `corporate` story template the stories name: the active pack's starter
// template (null when the pack seeds none, and the case skips).
const CORPORATE_TEMPLATE = findStarterContent(
  "templates/corporate.story-template.yaml",
);

/**
 * DG-226 on PostgreSQL: a render grant never outlives the credential or the access of the person
 * it was minted for. Each grant is minted for a real browser session or a real personal API key
 * and verified against the real store (`recheckCredential` in its own read): it is accepted
 * while the credential holds and refused with 401 (`invalid`, reason `person`) once the person
 * signed out, the key was revoked, the person was suspended or deleted, or their invitation was
 * cancelled. A store that cannot answer is 503 (`unavailable`), never an accepted grant.
 *
 * The second test drives the PDF and thumbnail routes end to end on PostgreSQL against a local
 * protocol v1 fake of the render service that reads as the grant's person: an export record
 * and its parts (each part's revision its publication's, the foreign key's assumption), the
 * audit naming the default route and the revision, `no-store`, a placeholder page with nothing
 * of a section the second person may not read, and 404 for a non-reader as for an unknown id.
 * Its last part (DG-227) opens a story verb render picture link with the person's session and with
 * a real personal API key (the key authentication and mcp.connect decision /mcp uses), then
 * closes it with a real folder policy change (404 for both) and a real key revocation (401).
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = "https://atlas.example.test";
const HOST = new URL(ORIGIN).host;
const keys = [{ id: "k1", key: Buffer.alloc(32, 7) }];
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const fixture = (file) =>
  readFileSync(
    new URL(`../../tests/fixtures/stories/${file}`, import.meta.url),
    "utf8",
  );

/** A manifest read as the person: one readable scene. Only `/api/session` is requested here. */
const manifestFor = () =>
  Object.freeze({
    story: randomUUID(),
    publicationId: randomUUID(),
    scenes: [
      {
        key: "a",
        status: "ok",
        documentId: randomUUID(),
        revisionId: randomUUID(),
      },
    ],
    sections: [],
  });

test("a render grant is refused once its person's credential or access ends, on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_render_grant_${randomUUID().replaceAll("-", "")}`;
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
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  const grants = createRenderGrants({ keys, tenantId, origin: ORIGIN, store });

  /** A person with a real browser session, and the actor it authenticates. */
  async function sessionActor(displayName, extra = {}) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
        // As every sign-in stores it: a render grant admits only the groups
        // its session holds.
        eligibility: {
          checkedAt: new Date(now - 1),
          identityVersion: "1",
          groupIds: [],
        },
      }),
    );
    return {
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
      ...extra,
    };
  }
  /** A real personal API key of `actor`, and the actor it authenticates. */
  async function apiKeyActor(actor) {
    const key = await store.transaction((tx) =>
      tx.apiKeys.create({
        id: randomUUID(),
        tenantId,
        subjectId: actor.id,
        name: "render grant test",
        prefix: "atlas_abc123",
        secretHash: sha(opaque()),
        createdAt: new Date(now),
        expiresAt: null,
        evidence: {
          checkedAt: new Date(now),
          identityVersion: "1",
          groupIds: [],
        },
      }),
    );
    return {
      ...actor,
      credential: API_KEY_CREDENTIAL,
      sessionId: key.id,
      sessionVersion: String(key.version),
    };
  }
  const adminVersion = async (id) =>
    String(
      (await db.query("SELECT admin_version FROM subjects WHERE id=$1", [id]))
        .rows[0].admin_version,
    );
  const mint = (actor) =>
    grants.mint({ jobId: randomUUID(), actor, manifest: manifestFor() }).grant;
  const verify = (grant, via = grants) =>
    via.verify({ grant, method: "GET", target: "/api/session", host: HOST });
  const refused = (promise, status, reason) =>
    assert.rejects(promise, (error) => {
      assert.equal(error.status, status, `${error.code}:${error.reason}`);
      if (reason) assert.equal(error.reason, reason);
      return true;
    });
  const accepted = async (grant, actor) => {
    const { actor: verified, allowsSession } = await verify(grant);
    assert.equal(verified.id, actor.id);
    assert.equal(allowsSession, true);
    // Read-only from the start, whatever the credential allowed.
    assert.ok(verified.writableUntil < Date.now());
  };

  await t.test("signed out: the session's grant is refused", async () => {
    const ada = await sessionActor("Ada");
    const grant = mint(ada);
    await accepted(grant, ada);
    await store.transaction((tx) => tx.sessions.revoke({ id: ada.sessionId }));
    await refused(verify(grant), 401, "person");
  });

  await t.test("key revoked: the key's grant is refused", async () => {
    const ben = await sessionActor("Ben");
    const keyed = await apiKeyActor(ben);
    const grant = mint(keyed);
    await accepted(grant, keyed);
    // A key revocation is a policy write (`policyWrite`), as in api-keys.mjs.
    await store.transaction(
      (tx) =>
        tx.apiKeys.revoke({
          tenantId,
          subjectId: ben.id,
          id: keyed.sessionId,
          now: new Date(),
        }),
      { policyMutation: true },
    );
    await refused(verify(grant), 401, "person");
    // The person's own session is untouched by the key's revocation.
    await accepted(mint(ben), ben);
  });

  await t.test(
    "suspended: both the session's and the key's grants are refused",
    async () => {
      const cleo = await sessionActor("Cleo");
      const keyed = await apiKeyActor(cleo);
      const bySession = mint(cleo),
        byKey = mint(keyed);
      await accepted(bySession, cleo);
      await accepted(byKey, keyed);
      const by = (await sessionActor("Admin")).id;
      // As admin-services.mjs `applySuspension`: the database commits a suspension only with
      // every session of the person revoked and an audit row for the new administration version
      // in the same transaction (migration 009). Its keys end with it (`end_subject_api_keys`).
      await store.transaction(
        async (tx) => {
          const at = new Date();
          await tx.apiKeys.revokeAll({
            subjectId: cleo.id,
            now: at,
            reason: "suspension",
          });
          await tx.sessions.revokeAll({ subjectId: cleo.id, now: at });
          const version = await tx.administration.setSuspension({
            tenantId,
            id: cleo.id,
            expectedVersion: await adminVersion(cleo.id),
            suspension: { by, reason: "render grant test" },
          });
          await tx.audit.append({
            actorId: by,
            action: "admin.user.suspend",
            requestId: randomUUID(),
            resourceId: cleo.id,
            resourceVersion: version,
            details: { reason: "render grant test" },
          });
        },
        { policyMutation: true },
      );
      await refused(verify(bySession), 401, "person");
      await refused(verify(byKey), 401, "person");
    },
  );

  await t.test(
    "deleted: the grant of a person who no longer exists is refused",
    async () => {
      const dora = await sessionActor("Dora");
      const grant = mint(dora);
      await accepted(grant, dora);
      await db.query("BEGIN");
      await db.query("DELETE FROM sessions WHERE subject_id=$1", [dora.id]);
      await db.query("DELETE FROM subjects WHERE id=$1", [dora.id]);
      await db.query("COMMIT");
      await refused(verify(grant), 401, "person");
    },
  );

  await t.test(
    "invitation cancelled: an invited person's grant is refused",
    async () => {
      const by = (await sessionActor("Inviter")).id;
      const eve = await sessionActor("Eve", { eligibilityBasis: "invitation" });
      // Invitation changes commit only with an audit row for the new administration version in
      // the same transaction (migrations 009 and 020), as admin-services.mjs writes them.
      const administered = (action, change) =>
        store.transaction(
          async (tx) => {
            const { version } = await change(tx, await adminVersion(eve.id));
            await tx.audit.append({
              actorId: by,
              action,
              requestId: randomUUID(),
              resourceId: eve.id,
              resourceVersion: version,
              details: {},
            });
          },
          { policyMutation: true },
        );
      await administered("admin.user.invite", (tx, expectedVersion) =>
        tx.administration.invite({
          tenantId,
          id: eve.id,
          expectedVersion,
          invitedBy: by,
        }),
      );
      const grant = mint(eve);
      await accepted(grant, eve);
      // Eve's session is left live: the refusal comes from the cancelled invitation alone.
      await administered("admin.user.uninvite", (tx, expectedVersion) =>
        tx.administration.cancelInvitation({
          tenantId,
          id: eve.id,
          expectedVersion,
          cancelledBy: by,
        }),
      );
      await refused(verify(grant), 401, "person");
    },
  );

  await t.test(
    "store outage: a grant is 503 when its recheck cannot be read, never accepted",
    async () => {
      const finn = await sessionActor("Finn");
      const grant = mint(finn);
      await accepted(grant, finn);
      // The same database through a store whose connections are closed.
      const closed = createPostgresStore({
        connectionString: url.href,
        ssl: false,
      });
      await closed.close();
      const outage = createRenderGrants({
        keys,
        tenantId,
        origin: ORIGIN,
        store: closed,
      });
      await refused(verify(grant, outage), 503, "recheck-failed");
      // The person is still fine: the outage refused, it did not end access.
      await accepted(grant, finn);
    },
  );
});

test("a story's PDF and thumbnails render as their requester through the routes, on PostgreSQL", async (t) => {
  if (!CORPORATE_TEMPLATE)
    return t.skip(noPackContent("story template `corporate`"));
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_render_export_${randomUUID().replaceAll("-", "")}`;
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
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  // People with real browser sessions (as managed-story-manifest.test.mjs).
  const now = Date.now();
  const evidence = new Map();
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
        // As every sign-in stores it: a render grant admits only the groups
        // its session holds.
        eligibility: {
          checkedAt: new Date(now - 1),
          identityVersion: "1",
          groupIds: [],
        },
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
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  const alice = await employee("Alice"),
    carol = await employee("Carol"),
    dave = await employee("Dave"),
    frank = await employee("Frank");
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
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  await personalFolders(folders, { actor: alice, requestId: "p" });
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });

  /** A top-level restricted folder Alice and Dave own, with further grants. */
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [alice.id, dave.id],
          accessMode: "restricted",
          audit: { actorId: alice.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          [alice, "folder-owner"],
          [dave, "folder-owner"],
          ...people,
        ])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  // Team: Carol reads. Secret: the owners only. Brand: the template. Frank reads nothing.
  const team = await folder("Team", [[carol, "reader"]]),
    secret = await folder("Secret", []),
    brand = await folder("Brand", []);
  /** Team's grants replaced in one policy transaction: the owners plus `people`. */
  const teamPolicy = (people) =>
    store.transaction(
      async (tx) => {
        const current = await tx.folders.get(team.id);
        await tx.folders.replacePolicy({
          id: team.id,
          expectedVersion: current.version,
          accessMode: "restricted",
          ownerIds: [alice.id, dave.id],
          grants: [
            [alice, "folder-owner"],
            [dave, "folder-owner"],
            ...people,
          ].map(([who, role]) => ({
            principal: { tenantId, type: "user", objectId: who.objectId },
            role,
          })),
          tenantId,
          audit: {
            actorId: alice.id,
            action: "fixture",
            requestId: randomUUID(),
          },
        });
      },
      { policyMutation: true },
    );
  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  /** Publishes `documentId`'s head in place: Alice proposes, Dave approves. */
  const publish = async (documentId) => {
    const d = await record(documentId);
    const proposal = await review.submit({
      actor: alice,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: d.headRevisionId,
        expectedPublicationId: d.publicationId ?? null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    await review.approve({
      actor: dave,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: d.publicationId ?? null,
        submittedRevisionId: d.headRevisionId,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: dave, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    const published = await record(documentId);
    assert.ok(published.publicationId, "published");
    return published;
  };
  const template = (
    await content.createTemplate({
      actor: alice,
      folderId: brand.id,
      title: "Corporate",
      manifest: readFileSync(CORPORATE_TEMPLATE, "utf8"),
      requestId: randomUUID(),
    })
  ).value;
  await publish(template.id);
  /** A story text made valid for `corporate`: the customer field and a body per slide. */
  const valid = (text) =>
    text
      .replace(
        "template: corporate\n",
        "template: corporate\ncustomer: Fixture\n",
      )
      .replace(
        /^(--- \{#([\w-]+)\}\n# .*)$/gm,
        (_, heading, id) => `${heading}\n\nThe ${id} slide.`,
      );
  /** The first revision of a story (no create service for the kind until DG-227). */
  const story = async (folderId, title, text) => {
    const created = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: alice.id,
        title,
        kind: "story",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: alice.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: alice.id,
          action: "render-export.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return created.document?.id ?? created.id;
  };
  // The Secret library (owners only), published; the exported story in Team links its section
  // after one slide of its own, and is published (the print page reads `publication-live`).
  const secretLibrary = await story(
    secret.id,
    "Secret library",
    valid(fixture("linked-section-library.md")),
  );
  const libraryPublication = await publish(secretLibrary);
  const storyText = `---
kind: customer-pitch
template: corporate
title: Quarterly review
story:
  sections:
    - link: ws/${secretLibrary}#se-gov
      id: in-1
      title: "Part 1"
      exits: {}
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, in-1]
---

--- {#s-open}
# Opening
`;
  const storyId = await story(team.id, "Quarterly review", valid(storyText));
  const storyPublication = await publish(storyId);
  const publishedRevision = async (publicationId) =>
    (
      await db.query("SELECT revision_id FROM publications WHERE id=$1", [
        publicationId,
      ])
    ).rows[0].revision_id;
  assert.equal(
    await publishedRevision(storyPublication.publicationId),
    storyPublication.headRevisionId,
  );

  // The render service: a local fake speaking protocol v1. Like the real one it reads AS the
  // grant's person: it verifies the grant against the manifest read the print page makes and
  // plans the pages from the manifest that person may read.
  const grants = createRenderGrants({ keys, tenantId, origin: ORIGIN, store });
  const manifests = storyManifestAdapter({
    resolution: createStoryResolution({ ...settings, administratorEvidence }),
  });
  const TOKEN = opaque();
  const PDF = Buffer.from("%PDF-1.7\n% fake render\n");
  const png = (index) =>
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from(`page ${index}`),
    ]);
  const KIND = {
    slide: "slide",
    native: "static-fallback",
    placeholder: "placeholder",
  };
  const jobs = [];
  const service = createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/v1/jobs");
      assert.equal(req.headers.authorization, `Bearer ${TOKEN}`);
      assert.equal(body.contractVersion, 1);
      assert.equal(body.origin, ORIGIN);
      const page =
        /^\/#story\/([0-9a-f-]{36})(?:&route=([a-z][a-z0-9-]*))?&print-pdf&render(&draft)?(?:&scene=([a-z0-9/-]+))?$/.exec(
          body.pageUrl,
        );
      assert.ok(page, body.pageUrl);
      // `&draft` is the story's head (story verb render's `revision-live`).
      const view = page[3] ? "revision-live" : "publication-live";
      const { actor, claims } = await grants.verify({
        grant: body.grant,
        method: "GET",
        target: `/api/v1/stories/${page[1]}/manifest?view=${view}`,
        host: HOST,
      });
      // A revision grant's draft read is the route's: pinned to the sealed revision.
      const read =
        claims.rev === undefined
          ? manifests
          : (
              await import("../../server/managed/render-grant.mjs")
            ).pinnedStoryManifests(manifests, claims);
      const manifest = await read.manifest({
        actor,
        documentId: page[1],
        view,
      });
      // `&scene=<key>`: the print page draws that one scene (an off-route thumbnail);
      // `&route=<id>`: that route's pages, else the default route's.
      const plan = planRenderPages(manifest, {
        scenes: page[4] === undefined ? null : [page[4]],
        ...(page[2] === undefined ? {} : { route: page[2] }),
      });
      jobs.push({ body, actor, claims, manifest, plan });
      const base = {
        contractVersion: 1,
        jobId: body.jobId,
        rendererVersion: "fake-render/1",
        timings: {},
      };
      reply(
        200,
        body.kind === "pdf"
          ? {
              ...base,
              pdfBase64: PDF.toString("base64"),
              pageCount: plan.length,
            }
          : {
              ...base,
              pages: plan.map((p, index) => ({
                index,
                scene: p.key,
                kind: KIND[p.page],
                pngBase64: png(index).toString("base64"),
                width: body.width,
                height: Math.round((body.width * 9) / 16),
              })),
            },
      );
    } catch (error) {
      jobs.push({ error });
      reply(500, {});
    }
  });
  await new Promise((resolve) => service.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => service.close(resolve)));
  // DG-575: what a story's slides place is resolved as the requester before every job.
  const references = createDocumentResolution({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const storyExports = createStoryExports({
    manifests,
    references,
    renderGrants: grants,
    renderService: createRenderServiceClient({
      config: renderServiceConfigFrom({
        url: `http://127.0.0.1:${service.address().port}`,
        token: TOKEN,
      }),
    }),
    records: exportRecordsAdapter({
      records: createExportRecords({
        ...settings,
        administratorEvidence,
        ...compatibility,
      }),
    }),
  });
  assert.equal(storyExports.configured, true);

  // The routes, with an identity that knows one session token per person.
  const CSRF = "c".repeat(43);
  const sessions = new Map([
    ["A".repeat(43), alice],
    ["C".repeat(43), carol],
    ["F".repeat(43), frank],
  ]);
  const tokenOf = (actor) => [...sessions].find(([, who]) => who === actor)[0];
  const match = compileRoutes([storyExportRoutes]);
  const dependencies = {
    identity: {
      origin: ORIGIN,
      authenticate: async ({ sessionToken }) => {
        const who = sessions.get(sessionToken);
        if (!who) throw new IdentityError("authentication-required");
        return who;
      },
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      assertUnsafe: async ({ origin, csrfToken }) => {
        if (origin !== ORIGIN || csrfToken !== CSRF)
          throw new IdentityError("csrf-invalid");
      },
    },
    storyExports,
  };
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const path = requestPath(req.url);
    const route = path === null ? null : match(path, req.method);
    if (!route)
      return failure(req, res, 418, "unmatched", "No route.", requestId);
    try {
      await route.handler({
        req,
        res,
        requestId,
        dependencies,
        bodyLimit: 4096,
      });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      failure(req, res, mapped.status, mapped.code, mapped.message, requestId);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (path, actor, { method = "GET", body } = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: server.address().port,
          path,
          method,
          headers: {
            Cookie: `__Host-atlas_session=${tokenOf(actor)}`,
            ...(body === undefined
              ? {}
              : {
                  origin: ORIGIN,
                  "x-csrf-token": CSRF,
                  "content-type": "application/json",
                  "content-length": String(Buffer.byteLength(body)),
                }),
          },
          agent: false,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(chunks),
            }),
          );
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  const pdf = (id, actor, extra = {}) =>
    call(`/api/v1/stories/${id}/pdf`, actor, {
      method: "POST",
      body: JSON.stringify({ acknowledgeUngoverned: true, ...extra }),
    });
  const thumbnail = (id, actor, scene, revision) =>
    call(
      `/api/v1/stories/${id}/thumbnail?scene=${encodeURIComponent(scene)}${
        revision === undefined ? "" : `&revision=${revision}`
      }`,
      actor,
    );
  const errorCode = (response) =>
    JSON.parse(response.body.toString("utf8")).code;
  /** The last job the fake received: answered, and minted for `actor`. */
  const lastJob = (actor, kind) => {
    const job = jobs.at(-1);
    assert.equal(job.error, undefined, String(job.error?.stack));
    assert.equal(job.body.kind, kind);
    assert.equal(job.actor.id, actor.id, "the grant names the requester");
    assert.equal(job.actor.objectId, actor.objectId);
    assert.equal(job.manifest.story, storyId);
    return job;
  };
  const exportParts = async (exportId) =>
    (
      await db.query(
        `SELECT ep.status, ep.document_id, ep.revision_id, ep.publication_id,
                p.revision_id AS published_revision_id
           FROM export_parts ep LEFT JOIN publications p ON p.id=ep.publication_id
          WHERE ep.export_id=$1 ORDER BY ep.ordinal`,
        [exportId],
      )
    ).rows;
  const auditOf = async (exportId) =>
    (
      await db.query("SELECT action, details FROM audit WHERE resource_id=$1", [
        exportId,
      ])
    ).rows;

  await t.test(
    "Alice's PDF: an export record with its parts and audit",
    async () => {
      const response = await pdf(storyId, alice);
      assert.equal(response.status, 200, response.body.toString("utf8"));
      assert.equal(response.headers["content-type"], "application/pdf");
      assert.equal(response.headers["cache-control"], "no-store");
      assert.deepEqual(response.body, PDF);
      const job = lastJob(alice, "pdf");
      assert.deepEqual(
        job.plan.map((p) => [p.key, p.page]),
        [
          ["s-open", "slide"],
          ["in-1/s-why", "slide"],
          ["in-1/s-how", "slide"],
        ],
      );
      const exportId = response.headers["x-atlas-export-record"];
      assert.match(exportId, /^[0-9a-f-]{36}$/);
      const exported = (
        await db.query(
          "SELECT document_id, revision_id, publication_id, subject_id, format FROM exports WHERE id=$1",
          [exportId],
        )
      ).rows;
      assert.deepEqual(exported, [
        {
          document_id: storyId,
          revision_id: storyPublication.headRevisionId,
          publication_id: storyPublication.publicationId,
          subject_id: alice.id,
          format: "pdf",
        },
      ]);
      const parts = await exportParts(exportId);
      assert.deepEqual(
        parts.map((p) => [p.status, p.document_id, p.publication_id]),
        [
          ["published", storyId, storyPublication.publicationId],
          ["published", secretLibrary, libraryPublication.publicationId],
          ["published", secretLibrary, libraryPublication.publicationId],
        ],
      );
      // The foreign key's assumption: each part's revision is its publication's revision.
      for (const part of parts)
        assert.equal(part.revision_id, part.published_revision_id);
      assert.equal(parts[0].revision_id, storyPublication.headRevisionId);
      assert.equal(parts[1].revision_id, libraryPublication.headRevisionId);
      const audit = await auditOf(exportId);
      assert.equal(audit.length, 1);
      assert.equal(audit[0].action, "export.record");
      assert.equal(audit[0].details.route, "rt-main");
      assert.equal(
        audit[0].details.revisionId,
        storyPublication.headRevisionId,
      );
      assert.equal(
        audit[0].details.publicationId,
        storyPublication.publicationId,
      );
      assert.equal(audit[0].details.parts, 3);
      // DG-386: the story names no stamp, so its record names none.
      assert.equal(audit[0].details.stamp, null);
    },
  );

  await t.test(
    "Carol's PDF: the restricted section is one placeholder page",
    async () => {
      const response = await pdf(storyId, carol);
      assert.equal(response.status, 200, response.body.toString("utf8"));
      const job = lastJob(carol, "pdf");
      assert.deepEqual(job.plan, [
        job.plan[0],
        {
          key: "in-1",
          page: "placeholder",
          status: "restricted",
          fallback: "",
        },
      ]);
      assert.equal(job.plan[0].key, "s-open");
      // Nothing of the restricted target reaches the page: no title, no fallback, no id.
      const section = job.manifest.sections.find((s) => s.id === "in-1");
      assert.deepEqual(Object.keys(section).sort(), [
        "fallback",
        "id",
        "status",
      ]);
      assert.equal(section.fallback, "");
      const text = JSON.stringify(job.manifest);
      for (const leak of [
        secretLibrary,
        libraryPublication.publicationId,
        "Secret library",
        "Why governance",
        "How it works",
      ])
        assert.ok(!text.includes(leak), `no ${leak} of the restricted target`);
      const exportId = response.headers["x-atlas-export-record"];
      const parts = await exportParts(exportId);
      assert.deepEqual(
        parts.map((p) => [
          p.status,
          p.document_id,
          p.revision_id,
          p.publication_id,
        ]),
        [
          [
            "published",
            storyId,
            storyPublication.headRevisionId,
            storyPublication.publicationId,
          ],
          ["restricted", null, null, null],
        ],
      );
      const audit = await auditOf(exportId);
      assert.equal(audit[0].details.route, "rt-main");
      assert.equal(
        audit[0].details.revisionId,
        storyPublication.headRevisionId,
      );
      assert.equal(audit[0].details.parts, 2);
    },
  );

  await t.test("thumbnails: no-store, the requester's own page", async () => {
    const own = await thumbnail(storyId, alice, "in-1/s-why");
    assert.equal(own.status, 200, own.body.toString("utf8"));
    assert.equal(own.headers["content-type"], "image/png");
    assert.equal(own.headers["cache-control"], "no-store");
    assert.deepEqual(own.body, png(1));
    assert.equal(lastJob(alice, "png").body.width, 480);
    // Carol's page for the section is its placeholder, drawn under a grant naming Carol.
    const placeholder = await thumbnail(storyId, carol, "in-1");
    assert.equal(placeholder.status, 200, placeholder.body.toString("utf8"));
    assert.equal(placeholder.headers["cache-control"], "no-store");
    assert.deepEqual(placeholder.body, png(1));
    assert.deepEqual(lastJob(carol, "png").plan[1], {
      key: "in-1",
      page: "placeholder",
      status: "restricted",
      fallback: "",
    });
    // A scene of the restricted section is not a scene of Carol's story.
    const hidden = await thumbnail(storyId, carol, "in-1/s-why");
    assert.equal(hidden.status, 404);
  });

  await t.test(
    "a non-reader gets 404, the same as an unknown story",
    async () => {
      const count = jobs.length;
      const unknown = randomUUID();
      const answers = [
        await pdf(storyId, frank),
        await pdf(unknown, alice),
        await thumbnail(storyId, frank, "s-open"),
        await thumbnail(unknown, alice, "s-open"),
      ];
      for (const answer of answers) assert.equal(answer.status, 404);
      assert.equal(errorCode(answers[0]), errorCode(answers[1]));
      assert.equal(errorCode(answers[2]), errorCode(answers[3]));
      assert.equal(jobs.length, count, "no render job for a refused request");
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM exports WHERE subject_id=$1",
            [frank.id],
          )
        ).rows[0].n,
        0,
      );
    },
  );

  await t.test(
    "story verb render's picture link: a real key opens it, a real revocation closes it",
    async () => {
      // The pieces composition.mjs wires for the link (DG-227, owner decision 2026-11-07):
      // the read adapter over the policy-checked read and history services, the image links
      // sealed under the cursor keyring, and a personal API key checked exactly as /mcp
      // checks it (key authentication, then the mcp.connect decision) with the MCP adapter's
      // actor check, Origin rule and limiter. Only the directory answer is the fixture's.
      const identityConfig = validateIdentityConfig({
        ...configInput,
        evidenceMaxAgeMs: 300000,
      });
      const pepper = Buffer.alloc(32, 13);
      const credentialRevocations = registerApiKeyRevocation(
        createCredentialRevocations(),
      );
      const serviceConfig = { ...settings, administratorEvidence };
      const apiKeyServices = createApiKeyServices({
        ...serviceConfig,
        pepper,
        credentialRevocations,
      });
      const keyAuthentication = createApiKeyAuthentication({
        store,
        config: identityConfig,
        principals: directory,
        pepper,
        credentialRevocations,
        clock: Date.now,
      });
      const authenticateBearer = mcpBearerAuthentication({
        authenticateApiKey: keyAuthentication.authenticateApiKey,
        connect: createMcpConnectGate(serviceConfig).authorize,
      });
      const cursorKeys = parseCursorKeyring(`k1:${"A".repeat(43)}`);
      const reads = domainReadAdapter({
        tenantId,
        pagination: createCursorPagination(
          createCursorCodec({ keys: cursorKeys, clock: Date.now }),
        ),
        readServices: createManagedReadServices(serviceConfig),
        historyServices: createHistoryServices({
          ...serviceConfig,
          catalogCompatibility: compatibility.catalogCompatibility,
          contentServices: content,
        }),
      });
      const logs = [];
      const images = createStoryRenderImages({
        keys: cursorKeys,
        tenantId,
        origin: ORIGIN,
        exports: storyExports,
        reads,
        logger: (entry) => logs.push(entry),
      });
      // As mcpAdapter builds them (routes/mcp.mjs), with no allowed browser origin.
      const origins = new Set();
      dependencies.storyRenderImages = images;
      dependencies.renderImageKeys = Object.freeze({
        authenticate: (secret, { requestId }) =>
          authenticateBearer(secret, { requestId }),
        actorShaped: (actor) => actorShaped(actor, tenantId),
        originAllowed: (req) => originAllowed(req, origins),
        limiter: createRateLimiter({ clock: Date.now }),
      });

      // story verb render draws the head, an authoring read (as story verb read): a reader of a shared
      // folder has no draft access (policy.mjs draftAccess), so Carol becomes a contributor.
      await teamPolicy([[carol, "contributor"]]);
      // Carol creates a real key in her browser session.
      const created = await apiKeyServices.create({
        actor: carol,
        input: { name: "Render link", validity: "7d" },
        requestId: randomUUID(),
      });
      const keyActor = await authenticateBearer(created.secret, {
        requestId: randomUUID(),
      });
      assert.equal(keyActor.credential, API_KEY_CREDENTIAL);
      assert.equal(keyActor.id, carol.id);
      assert.equal(keyActor.sessionId, created.key.id);

      // story verb render as the key: one PNG job of the head, one link for the slide.
      const [link] = await images.render({
        actor: keyActor,
        storyId,
        width: 960,
        slides: ["s-open"],
      });
      assert.ok(
        link?.startsWith(
          `${ORIGIN}/api/v1/stories/${storyId}/render-image?token=`,
        ),
        String(link),
      );
      const job = lastJob(carol, "png");
      assert.match(job.body.pageUrl, /&draft$/);
      assert.equal(job.actor.credential, API_KEY_CREDENTIAL);
      // DG-575: the key's person may ask what the slides place (here nothing).
      assert.deepEqual(
        await references.slideReferences({
          actor: keyActor,
          documentId: storyId,
          revisionId: job.manifest.revisionId,
        }),
        [],
      );
      const rendered = jobs.length;

      const open = (credential) =>
        new Promise((resolve, reject) => {
          const target = new URL(link);
          const req = request(
            {
              host: "127.0.0.1",
              port: server.address().port,
              path: target.pathname + target.search,
              method: "GET",
              headers:
                credential === "cookie"
                  ? { Cookie: `__Host-atlas_session=${tokenOf(carol)}` }
                  : { Authorization: `Bearer ${created.secret}` },
              agent: false,
            },
            (res) => {
              const chunks = [];
              res.on("data", (chunk) => chunks.push(chunk));
              res.on("end", () =>
                resolve({
                  status: res.statusCode,
                  headers: res.headers,
                  body: Buffer.concat(chunks),
                }),
              );
            },
          );
          req.on("error", reject);
          req.end();
        });
      const refusals = () =>
        logs
          .filter((entry) => entry.event === "story-render-image-refused")
          .map((entry) => entry.reason);

      // While Carol may author in Team: her cookie and her key both open the link.
      for (const credential of ["cookie", "key"]) {
        const shown = await open(credential);
        assert.equal(shown.status, 200, shown.body.toString("utf8"));
        assert.equal(shown.headers["content-type"], "image/png");
        assert.equal(shown.headers["cache-control"], "no-store");
        assert.deepEqual(shown.body, png(0));
      }
      assert.equal(jobs.length, rendered, "a link never renders");
      assert.deepEqual(refusals(), []);

      // A real policy change: Team's owners replace its grants without Carol.
      await teamPolicy([]);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
            [team.id, carol.objectId],
          )
        ).rows[0].n,
        0,
      );
      // The same link is now 404 for both credentials, though the render is still kept.
      for (const credential of ["cookie", "key"]) {
        const gone = await open(credential);
        assert.equal(gone.status, 404, gone.body.toString("utf8"));
        assert.equal(errorCode(gone), "not-found");
        assert.equal(gone.headers["content-type"]?.includes("image"), false);
      }
      assert.deepEqual(refusals(), ["read-refused", "read-refused"]);
      assert.equal(jobs.length, rendered);

      // A real key revocation: the key is 401 with the /mcp challenge.
      assert.deepEqual(
        await apiKeyServices.revoke({
          actor: carol,
          keyId: created.key.id,
          requestId: randomUUID(),
        }),
        { revoked: true },
      );
      const revoked = await open("key");
      assert.equal(revoked.status, 401, revoked.body.toString("utf8"));
      assert.equal(revoked.headers["www-authenticate"], 'Bearer realm="atlas"');
      assert.equal(errorCode(revoked), "authentication-required");
      // The revocation refused the key before the link was looked at.
      assert.deepEqual(refusals(), ["read-refused", "read-refused"]);
    },
  );

  await t.test(
    "thumbnails of a revision: the head draft and an older revision for an author, 404 for a publication reader",
    async () => {
      // The story verb render subtest took Carol out of Team; she reads the publication again,
      // as the fixture made her: a publication reader, not a reader of the revisions.
      await teamPolicy([[carol, "reader"]]);
      // Alice saves a draft head with a slide the publication does not have.
      const published = storyPublication.headRevisionId;
      const draft = await store.transaction(async (tx) => {
        const d = await tx.documents.get(storyId);
        return tx.documents.append({
          documentId: storyId,
          expectedHeadRevisionId: d.headRevisionId,
          expectedVersion: d.version,
          revision: {
            sourceBytes: Buffer.from(
              valid(
                `${storyText.replace(
                  "stops: [s-open, in-1]",
                  "stops: [s-open, s-draft, in-1]",
                )}\n--- {#s-draft}\n# Draft\n\n--- {#s-extra}\n# Extra\n`,
              ),
            ),
            actorId: alice.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: {
            actorId: alice.id,
            action: "render-export.fixture",
            requestId: randomUUID(),
          },
        });
      });
      const head = draft.headRevisionId;
      assert.notEqual(head, published);
      assert.equal(
        (await record(storyId)).publicationId,
        storyPublication.publicationId,
        "the draft is not published",
      );

      // The head draft, by its own revision id, drawn from that revision under a grant
      // sealing it; the publication does not have the scene.
      const drawn = await thumbnail(storyId, alice, "s-draft", head);
      assert.equal(drawn.status, 200, drawn.body.toString("utf8"));
      assert.equal(drawn.headers["content-type"], "image/png");
      assert.equal(drawn.headers["cache-control"], "no-store");
      const job = lastJob(alice, "png");
      assert.equal(job.claims.rev, head);
      assert.equal(job.manifest.revisionId, head);
      assert.match(job.body.pageUrl, /&draft$/);
      assert.equal(
        (await thumbnail(storyId, alice, "s-draft")).status,
        404,
        "not a scene of the publication",
      );
      // A scene on no route of the draft is drawn alone, under its own revision grant.
      const extra = await thumbnail(storyId, alice, "s-extra", head);
      assert.equal(extra.status, 200, extra.body.toString("utf8"));
      assert.deepEqual(extra.body, png(0));
      const alone = lastJob(alice, "png");
      assert.equal(alone.claims.rev, head);
      assert.match(alone.body.pageUrl, /&draft&scene=s-extra$/);
      assert.deepEqual(
        alone.plan.map((p) => [p.key, p.page]),
        [["s-extra", "slide"]],
      );
      assert.equal(
        (await thumbnail(storyId, carol, "s-extra", head)).status,
        404,
        "a publication reader never reaches the draft's off-route scene",
      );

      // An older revision (here the published one): its own default route, its own picture.
      const count = jobs.length;
      assert.equal(
        (await thumbnail(storyId, alice, "s-draft", published)).status,
        404,
        "not a scene of the older revision",
      );
      const older = await thumbnail(storyId, alice, "s-open", published);
      assert.equal(older.status, 200, older.body.toString("utf8"));
      assert.equal(jobs.length, count + 1, "not the publication's kept page");
      assert.equal(lastJob(alice, "png").claims.rev, published);
      assert.equal(lastJob(alice, "png").manifest.revisionId, published);
      // The head's other scene is the head job's own kept page, not the older revision's.
      assert.equal(
        (await thumbnail(storyId, alice, "s-open", head)).status,
        200,
      );
      assert.equal(jobs.length, count + 1);

      // Carol reads the publication, not the revisions: the uniform 404, no job, no leak.
      const rendered = jobs.length;
      const unknown = await thumbnail(randomUUID(), carol, "s-open");
      assert.equal(unknown.status, 404);
      for (const [actor, revision] of [
        [carol, head],
        [carol, published],
        [frank, head],
        [alice, randomUUID()],
      ]) {
        const refused = await thumbnail(storyId, actor, "s-open", revision);
        assert.equal(refused.status, 404);
        assert.equal(errorCode(refused), errorCode(unknown));
        const text = refused.body.toString("utf8");
        for (const leak of [revision, storyId, "Quarterly review"])
          assert.ok(!text.includes(leak), `no ${leak} in the refusal`);
      }
      assert.equal(
        jobs.length,
        rendered,
        "no render job for a refused revision",
      );
      assert.equal(
        (await thumbnail(storyId, carol, "s-open")).status,
        200,
        "the publication is still hers",
      );
    },
  );

  await t.test(
    "PDF of a named route and of the head draft: recorded by route id, 409 once the head moves, 404 for a publication reader",
    async () => {
      // Alice saves a new head with a second route over the draft's off-route scene.
      const appendHead = (text) =>
        store.transaction(async (tx) => {
          const d = await tx.documents.get(storyId);
          return tx.documents.append({
            documentId: storyId,
            expectedHeadRevisionId: d.headRevisionId,
            expectedVersion: d.version,
            revision: {
              sourceBytes: Buffer.from(valid(text)),
              actorId: alice.id,
              valid: true,
              schemaVersion: "1",
              rendererVersion: CONTENT_RENDERER,
            },
            audit: {
              actorId: alice.id,
              action: "render-export.fixture",
              requestId: randomUUID(),
            },
          });
        });
      const draftText = `${storyText.replace(
        "stops: [s-open, in-1]",
        "stops: [s-open, s-draft, in-1]\n    - title: Extra\n      id: rt-extra\n      stops: [s-extra, s-open]",
      )}\n--- {#s-draft}\n# Draft\n\n--- {#s-extra}\n# Extra\n`;
      const head = (await appendHead(draftText)).headRevisionId;

      // The draft's named route, drawn from the head under a grant sealing it.
      const named = await pdf(storyId, alice, {
        route: "rt-extra",
        revisionId: head,
      });
      assert.equal(named.status, 200, named.body.toString("utf8"));
      assert.equal(named.headers["content-type"], "application/pdf");
      assert.equal(named.headers["cache-control"], "no-store");
      const job = lastJob(alice, "pdf");
      assert.equal(
        job.body.pageUrl,
        `/#story/${storyId}&route=rt-extra&print-pdf&render&draft`,
      );
      assert.equal(job.claims.rev, head);
      assert.equal(job.manifest.revisionId, head);
      assert.deepEqual(
        job.plan.map((p) => [p.key, p.page]),
        [
          ["s-extra", "slide"],
          ["s-open", "slide"],
        ],
      );
      const draftExport = named.headers["x-atlas-export-record"];
      assert.deepEqual(
        (
          await db.query(
            `SELECT document_id, revision_id, publication_id, publication_document_id,
                    source_kind, parts_view, format
               FROM exports WHERE id=$1`,
            [draftExport],
          )
        ).rows,
        [
          {
            document_id: storyId,
            revision_id: head,
            publication_id: null,
            publication_document_id: null,
            source_kind: "revision",
            parts_view: "live",
            format: "pdf",
          },
        ],
      );
      const parts = await exportParts(draftExport);
      assert.deepEqual(
        parts.map((p) => [
          p.status,
          p.document_id,
          p.revision_id,
          p.publication_id,
        ]),
        [
          ["draft", storyId, head, null],
          ["draft", storyId, head, null],
        ],
      );
      const audit = await auditOf(draftExport);
      assert.equal(audit.length, 1);
      assert.equal(audit[0].action, "export.record");
      assert.equal(audit[0].details.route, "rt-extra");
      assert.equal(audit[0].details.revisionId, head);
      assert.equal(audit[0].details.publicationId ?? null, null);

      // The draft's default route: recorded by its id, the page URL without `&route=`.
      const plain = await pdf(storyId, alice, { revisionId: head });
      assert.equal(plain.status, 200, plain.body.toString("utf8"));
      assert.equal(
        lastJob(alice, "pdf").body.pageUrl,
        `/#story/${storyId}&print-pdf&render&draft`,
      );
      assert.deepEqual(
        lastJob(alice, "pdf").plan.map((p) => p.key),
        ["s-open", "s-draft", "in-1/s-why", "in-1/s-how"],
      );
      assert.equal(
        (await auditOf(plain.headers["x-atlas-export-record"]))[0].details
          .route,
        "rt-main",
      );

      // The publication's own default route, named: a publication record, route rt-main.
      const published = await pdf(storyId, alice, { route: "rt-main" });
      assert.equal(published.status, 200, published.body.toString("utf8"));
      assert.equal(
        lastJob(alice, "pdf").body.pageUrl,
        `/#story/${storyId}&route=rt-main&print-pdf&render`,
      );
      const publishedExport = published.headers["x-atlas-export-record"];
      assert.deepEqual(
        (
          await db.query(
            "SELECT revision_id, publication_id, source_kind FROM exports WHERE id=$1",
            [publishedExport],
          )
        ).rows,
        [
          {
            revision_id: storyPublication.headRevisionId,
            publication_id: storyPublication.publicationId,
            source_kind: "publication",
          },
        ],
      );
      assert.equal(
        (await auditOf(publishedExport))[0].details.route,
        "rt-main",
      );

      const count = jobs.length;
      const recorded = async () =>
        Number(
          (
            await db.query(
              "SELECT count(*) AS n FROM exports WHERE document_id=$1",
              [storyId],
            )
          ).rows[0].n,
        );
      const records = await recorded();
      // A route only the draft has is not a route of the publication; nor is an unknown one.
      for (const extra of [
        { route: "rt-extra" },
        { route: "nope", revisionId: head },
      ]) {
        const unknown = await pdf(storyId, alice, extra);
        assert.equal(unknown.status, 422, JSON.stringify(extra));
        assert.equal(errorCode(unknown), "unknown-route");
      }
      // Carol reads the publication, not the draft: the unknown story's 404, no leak.
      const unknownStory = await pdf(randomUUID(), carol);
      for (const [actor, revisionId] of [
        [carol, head],
        [frank, head],
      ]) {
        const refused = await pdf(storyId, actor, { revisionId });
        assert.equal(refused.status, 404);
        assert.equal(errorCode(refused), errorCode(unknownStory));
        const text = refused.body.toString("utf8");
        for (const leak of [head, storyId, "Quarterly review", "rt-extra"])
          assert.ok(!text.includes(leak), `no ${leak} in the refusal`);
      }
      // Someone saves again: the draft Alice opened is no longer the head.
      await appendHead(`${draftText}\n--- {#s-later}\n# Later\n`);
      const moved = await pdf(storyId, alice, { revisionId: head });
      assert.equal(moved.status, 409, moved.body.toString("utf8"));
      assert.equal(errorCode(moved), "conflict");
      assert.equal(jobs.length, count, "no render job for a refused request");
      assert.equal(
        await recorded(),
        records,
        "no record for a refused request",
      );
    },
  );
});
