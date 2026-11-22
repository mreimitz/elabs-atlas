import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createViewServices } from "../../server/managed/view-services.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  viewRoutes,
  viewsAdapter,
} from "../../server/managed/routes/views.mjs";
import { changedSinceVisitTools } from "../../server/managed/mcp/stats-tools.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-379 (RS-33 contract 3 section 4) on PostgreSQL: changed since your last
 * visit. The previous view is the caller's latest user view that ended more
 * than 30 minutes before the current one began; when it read another revision
 * the answer names the heading ids whose sections differ. Nothing is shown
 * without a previous view, for the same revision, inside one opening, or for
 * the owner's own draft views; a reader is never answered from another
 * reader's views, and a document, publication or revision the caller cannot
 * open is not found. The route and the MCP tool give the same answer. Rows
 * are stamped with explicit timestamps, never by sleeping.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

const V1 =
  "# Guide {#guide}\n\nIntro.\n\n## Setup {#setup}\n\nOld steps.\n\n## Use {#use}\n\nSame.\n";
const V2 =
  "# Guide {#guide}\n\nIntro.\n\n## Setup {#setup}\n\nNew steps.\n\n## Use {#use}\n\nSame.\n\n## Limits {#limits}\n\nAdded.\n";

test("changed since your last visit on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_since_${randomUUID().replaceAll("-", "")}`;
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
  // Ann owns the guide, Pat and Dave own the folder, Eve, Bea, Rob, Kim and Lou read.
  const ann = await employee("Ann"),
    pat = await employee("Pat"),
    dave = await employee("Dave"),
    eve = await employee("Eve"),
    bea = await employee("Bea"),
    rob = await employee("Rob"),
    kim = await employee("Kim"),
    lou = await employee("Lou");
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
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const views = createViewServices({
    ...settings,
    administratorEvidence,
    directory,
    ...compatibility,
  });

  const grant = (tx, folderId, actor, role) =>
    tx.grants.add({
      folderId,
      tenantId,
      principalType: "user",
      objectId: actor.objectId,
      role,
    });
  const folder = (folderName, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: [pat.id, dave.id],
          accessMode: "restricted",
          audit: { actorId: pat.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          [pat, "folder-owner"],
          [dave, "folder-owner"],
          ...people,
        ])
          await grant(tx, f.id, actor, role);
        return f;
      },
      { policyMutation: true },
    );
  const desk = await folder("Desk", [
      [ann, "contributor"],
      [eve, "reader"],
      [bea, "reader"],
      [rob, "reader"],
      [kim, "reader"],
      [lou, "reader"],
    ]),
    vault = await folder("Vault", [[ann, "contributor"]]);
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const create = async (actor, folderId, title, text) =>
    (
      await content.create({
        actor,
        input: {
          folderId,
          title,
          kind: "doc",
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (actor, id, text) =>
    content.save({
      actor,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        reviewBasePublicationId: (await row(id)).publication_id,
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  async function publish(documentId, by) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
      actor: by,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    await review.approve({
      actor: dave,
      proposalId: proposal.id,
      input: {
        expectedPublicationId,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: dave, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return (await row(documentId)).publication_id;
  }
  const revisionText = async (revisionId) =>
    new TextDecoder().decode(
      (
        await db.query("SELECT source_bytes FROM revisions WHERE id=$1", [
          revisionId,
        ])
      ).rows[0].source_bytes,
    );

  // The guide, published twice; the second publication changes "setup" and
  // adds "limits". The secret is in a folder only Ann and its owners open.
  const guide = await create(ann, desk.id, "Guide", V1);
  const pub1 = await publish(guide.id, ann);
  const rev1 = (await row(guide.id)).head_revision_id;
  // A view of the guide's draft while only the first text was published: Ann's own.
  const annDraftAt = new Date(now - 4 * 86400000);
  await store.transaction((tx) =>
    views.record(tx, {
      viewerId: ann.id,
      documentId: guide.id,
      revisionId: rev1,
      channel: "user",
      source: "viewer",
      at: annDraftAt,
    }),
  );
  await save(ann, guide.id, V2);
  const pub2 = await publish(guide.id, ann);
  const rev2 = (await row(guide.id)).head_revision_id;
  assert.notEqual(rev1, rev2);
  // The ids written in the text are the ids stored (the save keeps them).
  assert.match(await revisionText(rev2), /## Limits \{#limits\}/);
  const secret = await create(ann, vault.id, "Secret", V1);
  await publish(secret.id, ann);

  const minutes = (n) => new Date(now - n * 60000);
  const days = (n) => new Date(now - n * 86400000);
  const record = (actor, input) =>
    store.transaction((tx) =>
      views.record(tx, {
        viewerId: actor.id,
        documentId: guide.id,
        channel: "user",
        source: "viewer",
        ...input,
      }),
    );
  // Eve read the first publication three days ago; Bea the second, two days ago.
  await record(eve, { publicationId: pub1, at: days(3) });
  await record(bea, { publicationId: pub2, at: days(2) });

  const table = compileRoutes([viewRoutes]);
  const adapter = viewsAdapter({ views });
  async function get(actor, documentId, query = "") {
    const path = `/api/v1/documents/${documentId}/changed-since-visit`;
    const route = table(path, "GET");
    assert.ok(route, path);
    const res = {
      setHeader() {},
      writeHead(status) {
        this.status = status;
      },
      end(body) {
        this.body = body;
      },
    };
    try {
      await route.handler({
        req: {
          method: "GET",
          url: `${path}${query}`,
          headersDistinct: {
            cookie: [`__Host-atlas_session=${"S".repeat(43)}`],
          },
        },
        res,
        params: { documentId },
        dependencies: {
          identity: { authenticate: async () => actor },
          viewStats: adapter,
        },
      });
      return { status: res.status, body: JSON.parse(res.body) };
    } catch (error) {
      return publicError(error);
    }
  }
  const nothing = (revisionId) => ({
    status: 200,
    body: { documentId: guide.id, revisionId, previous: null, changed: [] },
  });
  const changed = (revisionId, endedAt, ids) => ({
    status: 200,
    body: {
      documentId: guide.id,
      revisionId: rev2,
      previous: { revisionId, endedAt: endedAt.toISOString() },
      changed: ids,
    },
  });

  await t.test(
    "a reader who read the earlier revision sees the changed sections",
    async () => {
      assert.deepEqual(
        await get(eve, guide.id),
        changed(rev1, days(3), ["setup", "limits"]),
      );
      assert.deepEqual(
        await get(eve, guide.id, `?publicationId=${pub2}`),
        changed(rev1, days(3), ["setup", "limits"]),
      );
      // Asking records no view.
      const { rows } = await db.query(
        "SELECT count(*)::int AS n FROM asset_views WHERE viewer_id=$1",
        [eve.id],
      );
      assert.equal(rows[0].n, 1);
    },
  );

  await t.test(
    "another reader is answered from their own views only",
    async () => {
      // Bea read the second publication: same revision, nothing, though Eve read the first.
      assert.deepEqual(await get(bea, guide.id), nothing(rev2));
      // Rob has no view at all, though Eve and Bea have.
      assert.deepEqual(await get(rob, guide.id), nothing(rev2));
    },
  );

  await t.test(
    "no previous view and the same revision show nothing",
    async () => {
      // Dave, an author, has never viewed it; he is shown the head (the second text).
      assert.deepEqual(await get(dave, guide.id), nothing(rev2));
      await record(dave, { revisionId: rev2, at: days(1) });
      assert.deepEqual(await get(dave, guide.id), nothing(rev2));
      // An author shown the first revision, having read the second: the first has
      // no section the second lacks or changed for him to be pointed to.
      const first = await get(dave, guide.id, `?revisionId=${rev1}`);
      assert.equal(first.status, 200);
      assert.equal(first.body.revisionId, rev1);
      assert.deepEqual(first.body.previous, {
        revisionId: rev2,
        endedAt: days(1).toISOString(),
      });
      assert.deepEqual(first.body.changed, ["setup"]);
    },
  );

  await t.test("a view within 30 minutes is the same visit", async () => {
    // Pat opened the first publication 50 minutes ago and the second 25
    // minutes ago: one opening (re-opened within 30 minutes), no previous.
    await record(pat, { publicationId: pub1, at: minutes(50) });
    await record(pat, { publicationId: pub2, at: minutes(25) });
    assert.deepEqual(
      await get(pat, guide.id, `?publicationId=${pub2}`),
      nothing(rev2),
    );
    // A view that ended 20 minutes before the current one began is not yet
    // the previous one either (two rows, as a review view and a reader view).
    await db.query(
      `INSERT INTO asset_views (document_id, publication_id, revision_id, viewer_id,
                                channel, source, own, started_at, last_seen_at)
       VALUES ($1,$2,$3,$4,'user','review',false,$5,$5),
              ($1,$6,$7,$4,'user','viewer',false,$8,$9)`,
      [
        guide.id,
        pub1,
        rev1,
        rob.id,
        minutes(60),
        pub2,
        rev2,
        minutes(40),
        minutes(5),
      ],
    );
    assert.deepEqual(await get(rob, guide.id), nothing(rev2));
    // Once the earlier view ended more than 30 minutes before, it is.
    await db.query(
      "UPDATE asset_views SET started_at=$2, last_seen_at=$2 WHERE viewer_id=$1 AND source='review'",
      [rob.id, minutes(71)],
    );
    assert.deepEqual(
      await get(rob, guide.id),
      changed(rev1, minutes(71), ["setup", "limits"]),
    );
    // Pat's older view, from before the opening, is the previous one.
    await record(pat, { publicationId: pub1, at: days(5) });
    assert.deepEqual(
      await get(pat, guide.id, `?publicationId=${pub2}`),
      changed(rev1, days(5), ["setup", "limits"]),
    );
  });

  await t.test("the owner's own draft views show nothing", async () => {
    const { rows } = await db.query(
      "SELECT own, revision_id FROM asset_views WHERE viewer_id=$1",
      [ann.id],
    );
    assert.deepEqual(rows, [{ own: true, revision_id: rev1 }]);
    // Shown her draft (the head): nothing.
    assert.deepEqual(await get(ann, guide.id), nothing(rev2));
    // Shown the publication: her previous view was her own draft, nothing.
    assert.deepEqual(
      await get(ann, guide.id, `?publicationId=${pub2}`),
      nothing(rev2),
    );
  });

  await t.test(
    "what the caller cannot open is not found, and the input is checked",
    async () => {
      for (const [actor, id, query] of [
        // Eve cannot open the secret.
        [eve, secret.id, ""],
        // A reader opens the current publication only, never a revision or an old publication.
        [eve, guide.id, `?revisionId=${rev1}`],
        [eve, guide.id, `?publicationId=${pub1}`],
        // A publication or revision of another document.
        [
          dave,
          guide.id,
          `?revisionId=${(await row(secret.id)).head_revision_id}`,
        ],
        [
          dave,
          guide.id,
          `?publicationId=${(await row(secret.id)).publication_id}`,
        ],
        [eve, randomUUID(), ""],
      ]) {
        const answer = await get(actor, id, query);
        assert.equal(answer.status, 404, `${actor.displayName} ${query}`);
        assert.equal(answer.code, "not-found");
      }
      assert.equal(
        (await get(eve, guide.id, `?publicationId=${pub2}&revisionId=${rev2}`))
          .status,
        400,
      );
      await assert.rejects(
        views.changedSinceVisit({ actor: eve, documentId: secret.id }),
        { code: "not-found" },
      );
    },
  );

  await t.test(
    "an MCP read and an embed opening are never the previous view",
    async () => {
      const page = randomUUID();
      const mcp = (actor, input) =>
        record(actor, {
          channel: "mcp",
          source: undefined,
          apiKeyId: randomUUID(),
          tool: "publication_read",
          ...input,
        });
      // Kim reads the second text now; long before, an MCP client read the
      // first as her and she saw it embedded in another page.
      await record(kim, { publicationId: pub2, at: minutes(10) });
      await mcp(kim, { publicationId: pub1, at: minutes(60) });
      await record(kim, {
        publicationId: pub1,
        source: `embed:${page}`,
        at: minutes(50),
      });
      const { rows } = await db.query(
        "SELECT channel, source FROM asset_views WHERE viewer_id=$1 ORDER BY last_seen_at",
        [kim.id],
      );
      assert.deepEqual(
        rows.map((r) => [r.channel, r.source]),
        [
          ["mcp", null],
          ["user", `embed:${page}`],
          ["user", "viewer"],
        ],
      );
      assert.deepEqual(await get(kim, guide.id), nothing(rev2));
      // Her own direct reading of the first text is.
      await record(kim, { publicationId: pub1, at: days(2) });
      assert.deepEqual(
        await get(kim, guide.id),
        changed(rev1, days(2), ["setup", "limits"]),
      );

      // Lou read the first text 45 minutes ago, directly. An embed opening and
      // an MCP read of the guide in the last 30 minutes are not her current
      // view: they do not move the cutoff to before her reading.
      await record(lou, { publicationId: pub1, at: minutes(45) });
      for (const at of [minutes(20), minutes(5)]) {
        await record(lou, {
          publicationId: pub2,
          source: `embed:${page}`,
          at,
        });
        await mcp(lou, { publicationId: pub2, at });
      }
      assert.deepEqual(
        await get(lou, guide.id),
        changed(rev1, minutes(45), ["setup", "limits"]),
      );
    },
  );

  await t.test("the MCP tool gives the route's answer", async () => {
    const [definition] = changedSinceVisitTools({ tool: (d) => d, views });
    assert.deepEqual(
      await definition.run({
        actor: eve,
        args: { documentId: guide.id, publicationId: pub2 },
      }),
      (await get(eve, guide.id, `?publicationId=${pub2}`)).body,
    );
  });
});
